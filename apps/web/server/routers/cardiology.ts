import { z } from "zod";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import {
  apiKeys,
  clinicalRecordCorrections,
  files,
  patientAllergies,
  patients,
  practices,
  prescriptions,
  problemList,
  soapNotes,
  vitalSigns,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { AgentNotConfiguredError } from "@/lib/agent";
import { EKO_IMPORT_SCOPE, generateApiKey } from "@/lib/api-auth";
import { rateLimit } from "@/lib/rate-limit";
import { recordUsage } from "@/lib/billing/usage";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import {
  lockPracticeForExternalSideEffects,
  RECOVERY_HOLD_BLOCK_MESSAGE,
} from "@/lib/recovery-hold";
import { getObject } from "@/lib/s3";
import { checksumSha256Hex } from "@/lib/file-replication";
import { PATIENT_DOCUMENT_MAX_BYTES } from "@/lib/upload-limits";
import {
  EKO_REPORT_REVIEWED_DOCUMENT_TYPE,
  EKO_VET_SOURCE,
} from "@/lib/records/file-kinds";
import {
  EKO_MURMUR_STATUSES,
  EKO_TEXT_MAX_LENGTH,
  ekoMurmurProblemDescription,
  ekoReportNameMismatch,
  formatEkoFindingsNote,
  type EkoReportFindings,
} from "@/lib/records/eko-report";
import {
  VITALS_HEART_RATE_MAX_BPM,
  VITALS_NOTES_MAX_LENGTH,
} from "@/lib/records/vitals-policy";
import { EkoReportUnreadableError, readEkoReport } from "@/lib/ai/eko-report-read";
import { latestPatientCheckIn } from "@/lib/check-in/store";
import { formatCheckInForClinicalContext } from "@/lib/check-in/form";
import {
  CARDIAC_WORKUP_MAX_REPORTS,
  CARDIAC_WORKUP_TEXT_MAX_LENGTH,
  CardiacWorkupUnavailableError,
  draftCardiacWorkup,
} from "@/lib/cardiology/cardiac-workup";

/**
 * Digital stethoscope reports (Eko Vet+) and the AI cardiac workup.
 *
 * Eko has no API, so reports arrive as files the Vet+ app shares: a PDF and
 * heart sound recordings, uploaded to the patient's Documents with source
 * "eko_vet". AI reads the PDF into a draft the clinician edits; only their
 * confirmed values are written to the chart (vitals + optional problem).
 */

function activePracticePredicate(practiceId: string) {
  return sql`exists (
    select 1
    from ${practices}
    where ${practices.id} = ${practiceId}
      and ${practices.deletedAt} is null
  )`;
}

function optionalText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));
}

const findingText = z.string().trim().max(EKO_TEXT_MAX_LENGTH).default("");

const findingsInput = z.object({
  recordedOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  heartRateBpm: z.number().int().min(1).max(VITALS_HEART_RATE_MAX_BPM).nullable(),
  murmur: z.enum(EKO_MURMUR_STATUSES).nullable(),
  murmurGrade: z.number().int().min(1).max(6).nullable(),
  murmurDetail: findingText,
  aiResult: findingText,
  rhythm: findingText,
  recordingSites: findingText,
  otherFindings: findingText,
  patientNameOnReport: z.string().trim().max(EKO_TEXT_MAX_LENGTH).nullable(),
  ownerNameOnReport: z.string().trim().max(EKO_TEXT_MAX_LENGTH).nullish(),
});

async function loadPatient(db: Database, practiceId: string, patientId: string) {
  const [patient] = await db
    .select({
      name: patients.name,
      species: patients.species,
      breed: patients.breed,
      sex: patients.sex,
      dob: patients.dob,
    })
    .from(patients)
    .where(
      and(
        eq(patients.id, patientId),
        eq(patients.practiceId, practiceId),
        activePracticePredicate(practiceId),
        isNull(patients.deletedAt),
      ),
    )
    .limit(1);
  if (!patient) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found" });
  }
  return patient;
}

async function loadEkoReportFiles(
  db: Database,
  practiceId: string,
  patientId: string,
  fileIds: string[],
) {
  const rows = await db
    .select({
      id: files.id,
      fileName: files.fileName,
      fileKey: files.fileKey,
      checksumSha256: files.checksumSha256,
    })
    .from(files)
    .where(
      and(
        inArray(files.id, fileIds),
        eq(files.practiceId, practiceId),
        eq(files.entityType, "patient"),
        eq(files.entityId, patientId),
        eq(files.source, EKO_VET_SOURCE),
        eq(files.mimeType, "application/pdf"),
        eq(files.storageStatus, "available"),
        isNull(files.deletedAt),
      ),
    );
  if (rows.length !== fileIds.length) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "That stethoscope report is no longer on this patient's record.",
    });
  }
  return fileIds.map((id) => rows.find((row) => row.id === id)!);
}

async function readStoredPdf(row: {
  fileName: string;
  fileKey: string;
  checksumSha256: string | null;
}): Promise<Uint8Array> {
  const object = await getObject(row.fileKey, {
    maxBytes: PATIENT_DOCUMENT_MAX_BYTES,
  });
  if (
    !object ||
    (row.checksumSha256 && checksumSha256Hex(object.body) !== row.checksumSha256)
  ) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `${row.fileName} could not be read right now. Try again in a minute.`,
    });
  }
  return object.body;
}

/** Same gates as other AI drafts: recovery hold and hosted AI entitlement. */
async function assertAiAvailable(db: Database, practiceId: string) {
  if (!(await lockPracticeForExternalSideEffects(db, practiceId))) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: RECOVERY_HOLD_BLOCK_MESSAGE,
    });
  }
  const aiAccess = await readHostedAiAccess(db, practiceId);
  if (!aiAccess) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Practice not found" });
  }
  if (!aiAccess.allowed) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: aiAccess.message ?? "OpenVPM AI is not available.",
    });
  }
}

/** At most a few phones per person; each key is shown once. */
const MAX_IMPORT_KEYS_PER_USER = 5;

export const cardiologyRouter = createRouter({
  /** The signed-in staff member's own phone import keys (never the secret). */
  listImportKeys: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .query(({ ctx }) =>
      ctx.db
        .select({
          id: apiKeys.id,
          name: apiKeys.name,
          keyPrefix: apiKeys.keyPrefix,
          createdAt: apiKeys.createdAt,
          lastUsedAt: apiKeys.lastUsedAt,
        })
        .from(apiKeys)
        .where(
          and(
            eq(apiKeys.practiceId, ctx.practiceId),
            eq(apiKeys.userId, ctx.user.id),
            sql`${apiKeys.scopes} = ${JSON.stringify([EKO_IMPORT_SCOPE])}::jsonb`,
            isNull(apiKeys.deletedAt),
          ),
        )
        .orderBy(desc(apiKeys.createdAt)),
    ),

  /**
   * Issue a personal key for the phone shortcut. It can only import Eko
   * reports, acts as this staff member, and is returned exactly once.
   */
  createImportKey: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .input(z.object({ name: z.string().trim().min(1).max(80) }))
    .mutation(async ({ ctx, input }) => {
      const existing = await ctx.db
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(
          and(
            eq(apiKeys.practiceId, ctx.practiceId),
            eq(apiKeys.userId, ctx.user.id),
            isNull(apiKeys.deletedAt),
          ),
        );
      if (existing.length >= MAX_IMPORT_KEYS_PER_USER) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Remove an old phone before adding another.",
        });
      }
      const { raw, prefix, hash } = await generateApiKey();
      const [created] = await ctx.db
        .insert(apiKeys)
        .values({
          practiceId: ctx.practiceId,
          userId: ctx.user.id,
          name: `Eko import: ${input.name}`,
          scopes: [EKO_IMPORT_SCOPE],
          keyPrefix: prefix,
          keyHash: hash,
        })
        .returning({ id: apiKeys.id });
      return { id: created!.id, key: raw };
    }),

  revokeImportKey: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .input(z.object({ id: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const [revoked] = await ctx.db
        .update(apiKeys)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(apiKeys.id, input.id),
            eq(apiKeys.practiceId, ctx.practiceId),
            eq(apiKeys.userId, ctx.user.id),
            isNull(apiKeys.deletedAt),
          ),
        )
        .returning({ id: apiKeys.id });
      if (!revoked) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Key not found" });
      }
      return revoked;
    }),

  /** Eko files the phone shortcut could not match to one patient. */
  listUnfiledEkoReports: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .query(({ ctx }) =>
      ctx.db
        .select({
          id: files.id,
          fileName: files.fileName,
          fileUrl: files.fileUrl,
          mimeType: files.mimeType,
          createdAt: files.createdAt,
        })
        .from(files)
        .where(
          and(
            eq(files.practiceId, ctx.practiceId),
            eq(files.entityType, "practice"),
            eq(files.entityId, ctx.practiceId),
            eq(files.source, EKO_VET_SOURCE),
            eq(files.storageStatus, "available"),
            isNull(files.deletedAt),
          ),
        )
        .orderBy(desc(files.createdAt))
        .limit(100),
    ),

  /** File unfiled Eko files to a patient's Documents. */
  assignEkoReport: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .input(
      z.object({
        fileIds: z.array(z.string().guid()).min(1).max(20),
        patientId: z.string().guid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        await loadPatient(tx as unknown as Database, ctx.practiceId, input.patientId);
        const moved = await tx
          .update(files)
          .set({
            entityType: "patient",
            entityId: input.patientId,
            patientId: input.patientId,
            updatedAt: new Date(),
          })
          .where(
            and(
              inArray(files.id, input.fileIds),
              eq(files.practiceId, ctx.practiceId),
              eq(files.entityType, "practice"),
              eq(files.entityId, ctx.practiceId),
              eq(files.source, EKO_VET_SOURCE),
              isNull(files.deletedAt),
            ),
          )
          .returning({ id: files.id });
        if (moved.length !== new Set(input.fileIds).size) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Some of these files were already filed. Refresh and try again.",
          });
        }
        return { moved: moved.length };
      });
    }),

  /**
   * Read an Eko Vet+ PDF report into draft findings. Nothing is saved: the
   * clinician reviews and edits the values first.
   */
  readEkoReport: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .use(requireFeature("agent"))
    .input(z.object({ patientId: z.string().guid(), fileId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const patient = await loadPatient(ctx.db, ctx.practiceId, input.patientId);
      const [report] = await loadEkoReportFiles(ctx.db, ctx.practiceId, input.patientId, [
        input.fileId,
      ]);
      const limit = await rateLimit({
        key: `eko-report-read:${ctx.practiceId}:actor:${ctx.user.id}`,
        limit: 10,
        windowMs: 60_000,
      });
      if (!limit.success) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many reports at once. Wait a minute and try again.",
        });
      }
      const pdf = await readStoredPdf(report!);
      await assertAiAvailable(ctx.db, ctx.practiceId);
      try {
        const findings = await readEkoReport(pdf);
        await recordUsage({ practiceId: ctx.practiceId, kind: "ai_run" });
        return {
          findings,
          fileName: report!.fileName,
          nameMismatch: ekoReportNameMismatch(findings.patientNameOnReport, patient.name),
        };
      } catch (e) {
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
        }
        if (e instanceof EkoReportUnreadableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not read the report. Try again.",
        });
      }
    }),

  /**
   * Write the clinician-reviewed findings to the chart: a vitals entry
   * (heart rate plus a note naming the report and the reviewer) and,
   * when asked, a problem-list entry for the murmur.
   */
  saveEkoFindings: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .input(
      z.object({
        patientId: z.string().guid(),
        fileId: z.string().guid(),
        findings: findingsInput,
        addMurmurToProblemList: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const findings: EkoReportFindings = {
        ...input.findings,
        murmurGrade:
          input.findings.murmur === "not_detected" ? null : input.findings.murmurGrade,
      };
      if (input.addMurmurToProblemList && findings.murmur !== "detected") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Only a heard murmur can be added to the problem list.",
        });
      }
      return ctx.db.transaction(async (tx) => {
        const txDb = tx as unknown as Database;
        await loadPatient(txDb, ctx.practiceId, input.patientId);
        const [report] = await tx
          .select({ id: files.id, fileName: files.fileName, documentType: files.documentType })
          .from(files)
          .where(
            and(
              eq(files.id, input.fileId),
              eq(files.practiceId, ctx.practiceId),
              eq(files.entityType, "patient"),
              eq(files.entityId, input.patientId),
              eq(files.source, EKO_VET_SOURCE),
              eq(files.mimeType, "application/pdf"),
              isNull(files.deletedAt),
            ),
          )
          .for("update")
          .limit(1);
        if (!report) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "That stethoscope report is no longer on this patient's record.",
          });
        }
        if (report.documentType === EKO_REPORT_REVIEWED_DOCUMENT_TYPE) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "This report's findings are already in the chart.",
          });
        }

        const notes = formatEkoFindingsNote(findings, {
          fileName: report.fileName,
          reviewerName: ctx.user.name || "the clinician",
        }).slice(0, VITALS_NOTES_MAX_LENGTH);
        // Record the reading at the time it was taken when the report says
        // so (noon UTC keeps the calendar date in any US time zone).
        const recordedAt = findings.recordedOn
          ? new Date(`${findings.recordedOn}T12:00:00Z`)
          : new Date();
        if (recordedAt.getTime() > Date.now() + 36 * 60 * 60 * 1000) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "The recording date is in the future. Check the date.",
          });
        }

        const [vitals] = await tx
          .insert(vitalSigns)
          .values({
            practiceId: ctx.practiceId,
            patientId: input.patientId,
            recordedBy: ctx.user.id,
            recordedAt,
            heartRateBpm: findings.heartRateBpm,
            notes,
          })
          .returning({ id: vitalSigns.id });

        let problemId: string | null = null;
        if (input.addMurmurToProblemList) {
          const [problem] = await tx
            .insert(problemList)
            .values({
              practiceId: ctx.practiceId,
              patientId: input.patientId,
              description: ekoMurmurProblemDescription(findings),
              status: "active",
              onsetDate: findings.recordedOn,
            })
            .returning({ id: problemList.id });
          problemId = problem!.id;
        }

        await tx
          .update(files)
          .set({
            documentType: EKO_REPORT_REVIEWED_DOCUMENT_TYPE,
            documentDate: findings.recordedOn,
            title: "Eko Vet+ stethoscope report",
            updatedAt: new Date(),
          })
          .where(and(eq(files.id, report.id), eq(files.practiceId, ctx.practiceId)));

        return { vitalSignId: vitals!.id, problemId };
      });
    }),

  /**
   * AI cardiac workup from up to three Eko reports plus the chart and the
   * clinician's findings. Returns a draft only; saving is a separate,
   * explicit step (the reviewed workup is stored as a PDF in Documents).
   */
  draftCardiacWorkup: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      z.object({
        patientId: z.string().guid(),
        reportFileIds: z
          .array(z.string().guid())
          .min(1, "Pick at least one stethoscope report.")
          .max(CARDIAC_WORKUP_MAX_REPORTS),
        clinicalSigns: optionalText(CARDIAC_WORKUP_TEXT_MAX_LENGTH),
        examFindings: optionalText(CARDIAC_WORKUP_TEXT_MAX_LENGTH),
        vetImpression: optionalText(CARDIAC_WORKUP_TEXT_MAX_LENGTH),
        includeOwnerCheckIn: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const practiceId = ctx.practiceId;
      const patient = await loadPatient(ctx.db, practiceId, input.patientId);
      const reportIds = [...new Set(input.reportFileIds)];
      const reportRows = await loadEkoReportFiles(
        ctx.db,
        practiceId,
        input.patientId,
        reportIds,
      );
      const limit = await rateLimit({
        key: `cardiac-workup:${practiceId}:actor:${ctx.user.id}`,
        limit: 6,
        windowMs: 60_000,
      });
      if (!limit.success) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many workups at once. Wait a minute and try again.",
        });
      }

      const notCorrected = sql`not exists (
        select 1 from ${clinicalRecordCorrections}
        where ${clinicalRecordCorrections.practiceId} = ${practiceId}
          and ${clinicalRecordCorrections.vitalSignId} = ${vitalSigns.id}
      )`;
      const [allergies, problems, meds, assessments, vitals] = await Promise.all([
        ctx.db
          .select({ allergen: patientAllergies.allergen, severity: patientAllergies.severity })
          .from(patientAllergies)
          .where(
            and(
              eq(patientAllergies.patientId, input.patientId),
              sql`exists (
                select 1 from ${patients}
                where ${patients.id} = ${patientAllergies.patientId}
                  and ${patients.practiceId} = ${practiceId}
                  and ${patients.deletedAt} is null
              )`,
              sql`not exists (
                select 1 from ${clinicalRecordCorrections} as allergy_correction
                where allergy_correction.practice_id = ${practiceId}
                  and allergy_correction.patient_allergy_id = ${patientAllergies.id}
              )`,
              isNull(patientAllergies.deletedAt),
            ),
          ),
        ctx.db
          .select({ description: problemList.description, status: problemList.status })
          .from(problemList)
          .where(
            and(
              eq(problemList.patientId, input.patientId),
              eq(problemList.practiceId, practiceId),
              isNull(problemList.deletedAt),
            ),
          ),
        ctx.db
          .select({
            name: prescriptions.medicationName,
            dosage: prescriptions.dosage,
            frequency: prescriptions.frequency,
          })
          .from(prescriptions)
          .where(
            and(
              eq(prescriptions.patientId, input.patientId),
              eq(prescriptions.practiceId, practiceId),
              eq(prescriptions.status, "active"),
              isNull(prescriptions.deletedAt),
            ),
          )
          .limit(30),
        ctx.db
          .select({ assessment: soapNotes.assessment })
          .from(soapNotes)
          .where(
            and(
              eq(soapNotes.patientId, input.patientId),
              eq(soapNotes.practiceId, practiceId),
              eq(soapNotes.status, "finalized"),
              isNotNull(soapNotes.assessment),
              isNull(soapNotes.deletedAt),
            ),
          )
          .orderBy(desc(soapNotes.createdAt))
          .limit(3),
        ctx.db
          .select({
            recordedAt: vitalSigns.recordedAt,
            heartRateBpm: vitalSigns.heartRateBpm,
            respiratoryRateBpm: vitalSigns.respiratoryRateBpm,
            temperatureC: vitalSigns.temperatureC,
            weightKg: vitalSigns.weightKg,
            mucousMembrane: vitalSigns.mucousMembrane,
            capillaryRefillSec: vitalSigns.capillaryRefillSec,
            notes: vitalSigns.notes,
          })
          .from(vitalSigns)
          .where(
            and(
              eq(vitalSigns.patientId, input.patientId),
              eq(vitalSigns.practiceId, practiceId),
              isNull(vitalSigns.deletedAt),
              notCorrected,
            ),
          )
          .orderBy(desc(vitalSigns.recordedAt))
          .limit(8),
      ]);

      const reports = await Promise.all(
        reportRows.map(async (row, index) => ({
          label: `Report ${index + 1}`,
          fileName: row.fileName,
          data: await readStoredPdf(row),
        })),
      );
      const checkIn = input.includeOwnerCheckIn
        ? await latestPatientCheckIn(ctx.db, practiceId, input.patientId)
        : null;
      const checkInSummary = checkIn
        ? formatCheckInForClinicalContext(checkIn.answers)
        : "";

      await assertAiAvailable(ctx.db, practiceId);
      try {
        const workup = await draftCardiacWorkup({
          patient: {
            ...patient,
            weightKg: vitals.find((v) => v.weightKg != null)?.weightKg ?? null,
          },
          allergies,
          activeProblems: problems,
          medications: meds,
          vitals: vitals.map((v) => ({
            recordedAt: v.recordedAt.toISOString().slice(0, 10),
            heartRateBpm: v.heartRateBpm,
            respiratoryRateBpm: v.respiratoryRateBpm,
            temperatureC: v.temperatureC,
            mucousMembrane: v.mucousMembrane,
            capillaryRefillSec: v.capillaryRefillSec,
            notes: v.notes,
          })),
          recentAssessments: assessments
            .map((a) => (a.assessment ?? "").trim().slice(0, 600))
            .filter(Boolean),
          ownerCheckIn: checkInSummary
            ? {
                submittedAt: checkIn!.submittedAt.toISOString().slice(0, 10),
                summary: checkInSummary,
              }
            : undefined,
          clinicalSigns: input.clinicalSigns,
          examFindings: input.examFindings,
          vetImpression: input.vetImpression,
          reports,
        });
        await recordUsage({ practiceId, kind: "ai_run" });
        return workup;
      } catch (e) {
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
        }
        if (e instanceof CardiacWorkupUnavailableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not prepare the workup. Try again.",
        });
      }
    }),
});
