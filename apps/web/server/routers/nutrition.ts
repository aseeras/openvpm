import { z } from "zod";
import { and, desc, eq, isNotNull, isNull, like, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  createRouter,
  protectedProcedure,
  requireFeature,
  requireRole,
} from "../trpc";
import {
  clinicalRecordCorrections,
  files,
  patients,
  practices,
  vitalSigns,
} from "@openpims/db";
import { AgentNotConfiguredError } from "@/lib/agent/runner";
import { rateLimit } from "@/lib/rate-limit";
import { recordUsage } from "@/lib/billing/usage";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import {
  lockPracticeForExternalSideEffects,
  RECOVERY_HOLD_BLOCK_MESSAGE,
} from "@/lib/recovery-hold";
import { getObject } from "@/lib/s3";
import { detectUploadMimeType } from "@/lib/upload-security";
import { FOOD_PHOTO_DOCUMENT_TYPE } from "@/lib/records/file-kinds";
import {
  FOOD_LABEL_PHOTO_MAX_BYTES,
  FoodLabelUnavailableError,
  readFoodLabelPhoto,
} from "@/lib/nutrition/food-label-read";

const IMAGE_BASE64_MAX_LENGTH = Math.ceil((FOOD_LABEL_PHOTO_MAX_BYTES * 4) / 3) + 8;

function activePracticePredicate(practiceId: string) {
  return sql`exists (
    select 1
    from ${practices}
    where ${practices.id} = ${practiceId}
      and ${practices.deletedAt} is null
  )`;
}

function isReadableImage(
  mediaType: string | null,
): mediaType is "image/jpeg" | "image/png" | "image/webp" {
  return (
    mediaType === "image/jpeg" ||
    mediaType === "image/png" ||
    mediaType === "image/webp"
  );
}

async function findDog(db: any, practiceId: string, patientId: string) {
  const [patient] = await db
    .select({ id: patients.id, species: patients.species })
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
  return patient as { id: string; species: string };
}

/**
 * Nutrition page on a dog's chart: the facts the feeding guide needs that the
 * patient detail does not already carry, and reading a food or label photo
 * (owner-sent, or taken by the clinic on a house call).
 */
export const nutritionRouter = createRouter({
  facts: protectedProcedure
    .input(z.object({ patientId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      const practiceId = ctx.practiceId;
      await findDog(ctx.db, practiceId, input.patientId);

      const [[bodyCondition], [practice], foodPhotos] = await Promise.all([
        ctx.db
          .select({
            score: vitalSigns.bodyConditionScore,
            scale: vitalSigns.bodyConditionScale,
            recordedAt: vitalSigns.recordedAt,
          })
          .from(vitalSigns)
          .where(
            and(
              eq(vitalSigns.patientId, input.patientId),
              eq(vitalSigns.practiceId, practiceId),
              isNull(vitalSigns.deletedAt),
              isNotNull(vitalSigns.bodyConditionScore),
              sql`not exists (
                select 1
                from ${clinicalRecordCorrections} as bcs_correction
                where bcs_correction.practice_id = ${practiceId}
                  and bcs_correction.vital_sign_id = ${vitalSigns.id}
              )`,
            ),
          )
          .orderBy(desc(vitalSigns.recordedAt))
          .limit(1),
        ctx.db
          .select({ name: practices.name, phone: practices.phone })
          .from(practices)
          .where(eq(practices.id, practiceId))
          .limit(1),
        ctx.db
          .select({
            id: files.id,
            fileName: files.fileName,
            fileUrl: files.fileUrl,
            source: files.source,
            createdAt: files.createdAt,
          })
          .from(files)
          .where(
            and(
              eq(files.practiceId, practiceId),
              eq(files.entityType, "patient"),
              eq(files.entityId, input.patientId),
              eq(files.documentType, FOOD_PHOTO_DOCUMENT_TYPE),
              like(files.mimeType, "image/%"),
              eq(files.storageStatus, "available"),
              isNull(files.deletedAt),
            ),
          )
          .orderBy(desc(files.createdAt))
          .limit(24),
      ]);

      return {
        bodyCondition:
          bodyCondition && bodyCondition.score !== null
            ? {
                score: bodyCondition.score,
                scale: bodyCondition.scale,
                recordedAt: bodyCondition.recordedAt,
              }
            : null,
        practiceName: practice?.name?.trim() || "the clinic",
        practicePhone: practice?.phone ?? null,
        foodPhotos,
      };
    }),

  /**
   * Read one food photo: a package label (type and printed calories) or the
   * food itself (items and rough calories). Either a food photo already on
   * the dog's record, or a photo just taken in the browser. Nothing is saved
   * by this call.
   */
  readFoodPhoto: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician"))
    .use(requireFeature("agent"))
    .input(
      z
        .object({
          patientId: z.string().guid(),
          fileId: z.string().guid().optional(),
          imageBase64: z.string().min(100).max(IMAGE_BASE64_MAX_LENGTH).optional(),
        })
        .refine((v) => !!v.fileId !== !!v.imageBase64, {
          message: "Send a saved photo or a new photo.",
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const practiceId = ctx.practiceId;
      await findDog(ctx.db, practiceId, input.patientId);

      const limit = await rateLimit({
        key: `food-photo:${practiceId}:actor:${ctx.user.id}`,
        limit: 20,
        windowMs: 60_000,
      });
      if (!limit.success) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "Too many food photos at once. Wait a minute and try again.",
        });
      }

      let data: Uint8Array;
      if (input.fileId) {
        const [photo] = await ctx.db
          .select({ fileKey: files.fileKey, fileName: files.fileName })
          .from(files)
          .where(
            and(
              eq(files.id, input.fileId),
              eq(files.practiceId, practiceId),
              eq(files.entityType, "patient"),
              eq(files.entityId, input.patientId),
              eq(files.documentType, FOOD_PHOTO_DOCUMENT_TYPE),
              like(files.mimeType, "image/%"),
              eq(files.storageStatus, "available"),
              isNull(files.deletedAt),
            ),
          )
          .limit(1);
        if (!photo) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "That food photo is no longer on this patient's record.",
          });
        }
        const object = await getObject(photo.fileKey, {
          maxBytes: FOOD_LABEL_PHOTO_MAX_BYTES,
        });
        if (!object) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${photo.fileName} could not be read (it may be too large).`,
          });
        }
        data = object.body;
      } else {
        data = new Uint8Array(Buffer.from(input.imageBase64!, "base64"));
        if (data.length === 0 || data.length > FOOD_LABEL_PHOTO_MAX_BYTES) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "That photo couldn't be used. Try taking it again.",
          });
        }
      }
      const mediaType = detectUploadMimeType(data);
      if (!isReadableImage(mediaType)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Use a JPEG, PNG, or WebP photo.",
        });
      }

      if (!(await lockPracticeForExternalSideEffects(ctx.db, practiceId))) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: RECOVERY_HOLD_BLOCK_MESSAGE,
        });
      }
      const aiAccess = await readHostedAiAccess(ctx.db, practiceId);
      if (!aiAccess?.allowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: aiAccess?.message ?? "OpenVPM AI is not available.",
        });
      }

      try {
        const reading = await readFoodLabelPhoto({ data, mediaType });
        await recordUsage({ practiceId, kind: "ai_run" });
        return reading;
      } catch (e) {
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
        }
        if (e instanceof FoodLabelUnavailableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not read the food photo. Try again.",
        });
      }
    }),
});
