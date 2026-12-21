import { z } from "zod";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { TRPCError } from "@trpc/server";
import { createRouter, protectedProcedure, requireRole } from "../trpc";
import {
  clients,
  consentForms,
  consentRequests,
  emailSuppressions,
  files,
  patients,
  practices,
  recordsReleases,
  users,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { sendRecordsReleaseEmail } from "@/lib/email";
import {
  emailSuppressionSendBlockMessage,
  normalizeEmailSuppressionAddress,
} from "@/lib/email-suppression";
import { appBaseUrl } from "@/lib/app-url";
import {
  RECORDS_RELEASE_CONSENT_SLUG,
  RECORDS_RELEASE_MAX_FILES,
  RECORDS_RELEASE_MESSAGE_MAX_LENGTH,
  RECORDS_RELEASE_TTL_MS,
  generateRecordsReleaseToken,
  hashRecordsReleaseToken,
  recordsReleaseState,
  recordsReleaseUrl,
  uniqueFileIds,
} from "@/lib/records/records-release";

export type RecordsCtx = { db: Database; practiceId: string };

function activePracticePredicate(practiceId: string) {
  return sql`exists (
    select 1
    from ${practices}
    where ${practices.id} = ${practiceId}
      and ${practices.deletedAt} is null
  )`;
}

export async function loadPatient(ctx: RecordsCtx, patientId: string) {
  const [patient] = await ctx.db
    .select({
      id: patients.id,
      name: patients.name,
      species: patients.species,
      breed: patients.breed,
      clientId: clients.id,
      clientFirstName: clients.firstName,
      clientLastName: clients.lastName,
    })
    .from(patients)
    .innerJoin(
      clients,
      and(
        eq(clients.id, patients.clientId),
        eq(clients.practiceId, ctx.practiceId),
      ),
    )
    .where(
      and(
        eq(patients.id, patientId),
        eq(patients.practiceId, ctx.practiceId),
        activePracticePredicate(ctx.practiceId),
        isNull(patients.deletedAt),
      ),
    )
    .limit(1);
  if (!patient) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found" });
  }
  return patient;
}

/** Signed consents of one starter form on file for this patient, newest first. */
export async function listSignedConsents(
  ctx: RecordsCtx,
  patientId: string,
  slug: string,
) {
  return ctx.db
    .select({
      id: consentRequests.id,
      title: consentRequests.title,
      bodyText: consentRequests.bodyText,
      signerName: consentRequests.signerName,
      signedAt: consentRequests.signedAt,
      fileId: consentRequests.fileId,
    })
    .from(consentRequests)
    .innerJoin(
      consentForms,
      and(
        eq(consentForms.id, consentRequests.formId),
        eq(consentForms.practiceId, ctx.practiceId),
      ),
    )
    .where(
      and(
        eq(consentRequests.practiceId, ctx.practiceId),
        eq(consentRequests.patientId, patientId),
        eq(consentRequests.status, "signed"),
        eq(consentForms.slug, slug),
        isNull(consentRequests.deletedAt),
      ),
    )
    .orderBy(desc(consentRequests.signedAt))
    .limit(20);
}

const sendInput = z.object({
  patientId: z.string().guid(),
  consentRequestId: z.string().guid(),
  recipientName: z.string().trim().min(1).max(200),
  recipientEmail: z.string().trim().email().max(320),
  message: z
    .string()
    .trim()
    .max(RECORDS_RELEASE_MESSAGE_MAX_LENGTH)
    .optional()
    .transform((value) => (value ? value : undefined)),
  fileIds: z
    .array(z.string().guid())
    .min(1, "Choose at least one file to send.")
    .max(RECORDS_RELEASE_MAX_FILES),
});

export const recordsReleasesRouter = createRouter({
  /**
   * Everything the Send records dialog needs: the owner's signed releases
   * and this patient's records log (what was sent to whom, and opens).
   */
  overview: protectedProcedure
    .input(z.object({ patientId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      await loadPatient(ctx, input.patientId);
      const sender = alias(users, "records_release_sender");
      const [consents, releases] = await Promise.all([
        listSignedConsents(ctx, input.patientId, RECORDS_RELEASE_CONSENT_SLUG),
        ctx.db
          .select({
            id: recordsReleases.id,
            recipientName: recordsReleases.recipientName,
            recipientEmail: recordsReleases.recipientEmail,
            fileIds: recordsReleases.fileIds,
            createdAt: recordsReleases.createdAt,
            expiresAt: recordsReleases.expiresAt,
            emailStatus: recordsReleases.emailStatus,
            firstOpenedAt: recordsReleases.firstOpenedAt,
            lastOpenedAt: recordsReleases.lastOpenedAt,
            openCount: recordsReleases.openCount,
            revokedAt: recordsReleases.revokedAt,
            senderName: sender.name,
            consentSignerName: consentRequests.signerName,
            consentSignedAt: consentRequests.signedAt,
          })
          .from(recordsReleases)
          .leftJoin(
            sender,
            and(
              eq(sender.id, recordsReleases.sentBy),
              eq(sender.practiceId, ctx.practiceId),
            ),
          )
          .leftJoin(
            consentRequests,
            and(
              eq(consentRequests.id, recordsReleases.consentRequestId),
              eq(consentRequests.practiceId, ctx.practiceId),
            ),
          )
          .where(
            and(
              eq(recordsReleases.practiceId, ctx.practiceId),
              eq(recordsReleases.patientId, input.patientId),
              isNull(recordsReleases.deletedAt),
            ),
          )
          .orderBy(desc(recordsReleases.createdAt))
          .limit(50),
      ]);
      const now = new Date();
      return {
        consents,
        releases: releases.map((release) => ({
          ...release,
          fileCount: release.fileIds.length,
          state: recordsReleaseState(release, now),
        })),
      };
    }),

  /**
   * Email another veterinarian a secure, expiring link to the chosen files,
   * under the owner's signed records-release consent, and log it on the
   * chart. The link is only ever shown in the email.
   */
  send: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician", "front_desk"))
    .input(sendInput)
    .mutation(async ({ ctx, input }) => {
      const patient = await loadPatient(ctx, input.patientId);

      const consent = (await listSignedConsents(ctx, input.patientId, RECORDS_RELEASE_CONSENT_SLUG)).find(
        (row) => row.id === input.consentRequestId,
      );
      if (!consent) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Choose the owner's signed medical records release. Use Get signature to have the owner sign one first.",
        });
      }

      const fileIds = uniqueFileIds(input.fileIds);
      const chosenFiles = await ctx.db
        .select({ id: files.id })
        .from(files)
        .where(
          and(
            eq(files.practiceId, ctx.practiceId),
            eq(files.entityType, "patient"),
            eq(files.entityId, input.patientId),
            inArray(files.id, fileIds),
            eq(files.storageStatus, "available"),
            ne(files.category, "branding"),
            isNull(files.deletedAt),
          ),
        );
      if (chosenFiles.length !== fileIds.length) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "One of the chosen files is no longer in this patient's chart. Refresh and choose again.",
        });
      }

      const to = normalizeEmailSuppressionAddress(input.recipientEmail);
      if (!to) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Enter the other clinic's email address.",
        });
      }
      const [suppressed] = await ctx.db
        .select({ reason: emailSuppressions.reason })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.practiceId, ctx.practiceId),
            eq(emailSuppressions.email, to),
            isNull(emailSuppressions.deletedAt),
          ),
        )
        .limit(1);
      if (suppressed) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: emailSuppressionSendBlockMessage(suppressed.reason),
        });
      }

      const [practice] = await ctx.db
        .select({
          name: practices.name,
          phone: practices.phone,
          email: practices.email,
          timezone: practices.timezone,
        })
        .from(practices)
        .where(eq(practices.id, ctx.practiceId))
        .limit(1);
      const [sender] = await ctx.db
        .select({ name: users.name })
        .from(users)
        .where(
          and(eq(users.id, ctx.user.id), eq(users.practiceId, ctx.practiceId)),
        )
        .limit(1);

      const token = generateRecordsReleaseToken();
      const expiresAt = new Date(Date.now() + RECORDS_RELEASE_TTL_MS);
      const [release] = await ctx.db
        .insert(recordsReleases)
        .values({
          practiceId: ctx.practiceId,
          patientId: input.patientId,
          consentRequestId: consent.id,
          sentBy: ctx.user.id,
          recipientName: input.recipientName,
          recipientEmail: to,
          message: input.message ?? null,
          fileIds,
          tokenHash: hashRecordsReleaseToken(token),
          expiresAt,
        })
        .returning({ id: recordsReleases.id });

      const result = await sendRecordsReleaseEmail({
        to,
        recipientName: input.recipientName,
        patientName: patient.name,
        clientName: [patient.clientFirstName, patient.clientLastName]
          .filter(Boolean)
          .join(" "),
        practiceName: practice?.name ?? "Your colleagues",
        practicePhone: practice?.phone ?? undefined,
        practiceEmail: practice?.email ?? undefined,
        senderName: sender?.name ?? null,
        message: input.message ?? null,
        fileCount: fileIds.length,
        expiresOn: expiresAt.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: practice?.timezone?.trim() || undefined,
        }),
        recordsUrl: recordsReleaseUrl(appBaseUrl(), token),
        idempotencyKey: `records-release:${release!.id}`,
      }).catch(() => ({ success: false as const, id: undefined }));

      await ctx.db
        .update(recordsReleases)
        .set({
          emailStatus: result.success ? "sent" : "failed",
          providerMessageId: result.id ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(recordsReleases.id, release!.id),
            eq(recordsReleases.practiceId, ctx.practiceId),
          ),
        );

      if (!result.success) {
        // The failed attempt stays in the log; its link was never delivered.
        return { id: release!.id, sentTo: to, emailed: false as const };
      }
      return { id: release!.id, sentTo: to, emailed: true as const, expiresAt };
    }),

  /** Stop a records link early, e.g. sent to the wrong clinic. */
  revoke: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician", "front_desk"))
    .input(z.object({ id: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const [revoked] = await ctx.db
        .update(recordsReleases)
        .set({
          revokedAt: new Date(),
          revokedBy: ctx.user.id,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(recordsReleases.id, input.id),
            eq(recordsReleases.practiceId, ctx.practiceId),
            isNull(recordsReleases.revokedAt),
            isNull(recordsReleases.deletedAt),
          ),
        )
        .returning({ id: recordsReleases.id });
      if (!revoked) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That link was already stopped.",
        });
      }
      return revoked;
    }),
});
