import { z } from "zod";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import {
  files,
  patients,
  practices,
  problemList,
  soapNotes,
  vitalSigns,
} from "@openpims/db";
import { AgentNotConfiguredError } from "@/lib/agent";
import { rateLimit } from "@/lib/rate-limit";
import { recordUsage } from "@/lib/billing/usage";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import {
  lockPracticeForExternalSideEffects,
  RECOVERY_HOLD_BLOCK_MESSAGE,
} from "@/lib/recovery-hold";
import { GAIT_VIDEO_SOURCE } from "@/lib/records/file-kinds";
import { detectUploadMimeType } from "@/lib/upload-security";
import { latestPatientCheckIn } from "@/lib/check-in/store";
import { formatCheckInForClinicalContext } from "@/lib/check-in/form";
import {
  draftGaitPtPlan,
  GAIT_CLIP_SECONDS,
  GAIT_FRAME_MAX_BYTES,
  GAIT_MAX_FRAMES,
  GAIT_TEXT_MAX_LENGTH,
  GAIT_VIEWS,
  GaitPtPlanUnavailableError,
  type GaitView,
} from "@/lib/gait/pt-plan";

const viewIds = GAIT_VIEWS.map((v) => v.id) as [GaitView, ...GaitView[]];
// Base64 is 4/3 of the bytes; allow a little for padding.
const FRAME_BASE64_MAX_LENGTH = Math.ceil((GAIT_FRAME_MAX_BYTES * 4) / 3) + 8;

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

export const gaitRouter = createRouter({
  /**
   * Draft a physical therapy plan from still frames of a short gait video
   * (taken in the browser from the recorded clip), the clinician's diagnoses
   * and findings, and the chart. Returns a draft only; nothing is written.
   */
  draftPtPlan: protectedProcedure
    .use(requireRole("admin", "veterinarian"))
    .use(requireFeature("agent"))
    .input(
      z.object({
        patientId: z.string().guid(),
        /** The saved gait video these frames came from, if it was saved. */
        videoFileId: z.string().guid().optional(),
        views: z.array(z.enum(viewIds)).max(viewIds.length).default([]),
        vetDiagnoses: optionalText(GAIT_TEXT_MAX_LENGTH),
        vetFindings: optionalText(GAIT_TEXT_MAX_LENGTH),
        goalsAndHome: optionalText(GAIT_TEXT_MAX_LENGTH),
        includeOwnerCheckIn: z.boolean().default(true),
        clipSeconds: z.number().min(0).max(GAIT_CLIP_SECONDS + 1),
        frames: z
          .array(
            z.object({
              seconds: z.number().min(0).max(GAIT_CLIP_SECONDS + 1),
              jpegBase64: z.string().min(16).max(FRAME_BASE64_MAX_LENGTH),
            }),
          )
          .max(GAIT_MAX_FRAMES),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const practiceId = ctx.practiceId;
      const [patient] = await ctx.db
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
            eq(patients.id, input.patientId),
            eq(patients.practiceId, practiceId),
            activePracticePredicate(practiceId),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);
      if (!patient) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found" });
      }

      if (input.frames.length === 0 && !input.vetFindings && !input.vetDiagnoses) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Add a video, or your diagnoses or findings, first.",
        });
      }

      const frames = input.frames.map((frame, index) => {
        const data = Buffer.from(frame.jpegBase64, "base64");
        if (
          data.length === 0 ||
          data.length > GAIT_FRAME_MAX_BYTES ||
          detectUploadMimeType(data) !== "image/jpeg"
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Video frame ${index + 1} is not a usable picture. Prepare the video again.`,
          });
        }
        return { seconds: frame.seconds, data: new Uint8Array(data) };
      });

      if (input.videoFileId) {
        const [video] = await ctx.db
          .select({ id: files.id })
          .from(files)
          .where(
            and(
              eq(files.id, input.videoFileId),
              eq(files.practiceId, practiceId),
              eq(files.entityType, "patient"),
              eq(files.entityId, input.patientId),
              eq(files.source, GAIT_VIDEO_SOURCE),
              isNull(files.deletedAt),
            ),
          )
          .limit(1);
        if (!video) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "That video is no longer on this patient's record.",
          });
        }
      }

      const limit = await rateLimit({
        key: `gait-pt-plan:${practiceId}:actor:${ctx.user.id}`,
        limit: 6,
        windowMs: 60_000,
      });
      if (!limit.success) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many plans at once. Wait a minute and try again.",
        });
      }

      const checkIn = input.includeOwnerCheckIn
        ? await latestPatientCheckIn(ctx.db, practiceId, input.patientId)
        : null;
      const checkInSummary = checkIn
        ? formatCheckInForClinicalContext(checkIn.answers)
        : "";

      const [problems, assessments, [latestVitals]] = await Promise.all([
        ctx.db
          .select({
            description: problemList.description,
            status: problemList.status,
          })
          .from(problemList)
          .where(
            and(
              eq(problemList.patientId, input.patientId),
              eq(problemList.practiceId, practiceId),
              isNull(problemList.deletedAt),
            ),
          ),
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
          .select({ weightKg: vitalSigns.weightKg })
          .from(vitalSigns)
          .where(
            and(
              eq(vitalSigns.patientId, input.patientId),
              eq(vitalSigns.practiceId, practiceId),
              isNotNull(vitalSigns.weightKg),
              isNull(vitalSigns.deletedAt),
            ),
          )
          .orderBy(desc(vitalSigns.recordedAt))
          .limit(1),
      ]);

      if (!(await lockPracticeForExternalSideEffects(ctx.db, practiceId))) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: RECOVERY_HOLD_BLOCK_MESSAGE,
        });
      }
      const aiAccess = await readHostedAiAccess(ctx.db, practiceId);
      if (!aiAccess) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Practice not found" });
      }
      if (!aiAccess.allowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: aiAccess.message ?? "OpenVPM AI is not available.",
        });
      }

      try {
        const plan = await draftGaitPtPlan({
          patient: { ...patient, weightKg: latestVitals?.weightKg ?? null },
          activeProblems: problems,
          recentAssessments: assessments
            .map((a) => (a.assessment ?? "").trim().slice(0, 600))
            .filter(Boolean),
          ownerCheckIn: checkInSummary
            ? {
                submittedAt: checkIn!.submittedAt.toISOString().slice(0, 10),
                summary: checkInSummary,
              }
            : undefined,
          vetDiagnoses: input.vetDiagnoses,
          vetFindings: input.vetFindings,
          goalsAndHome: input.goalsAndHome,
          views: [...new Set(input.views)],
          clipSeconds: input.clipSeconds,
          frames,
        });
        await recordUsage({ practiceId, kind: "ai_run" });
        return plan;
      } catch (e) {
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
        }
        if (e instanceof GaitPtPlanUnavailableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not prepare the plan. Try again.",
        });
      }
    }),
});
