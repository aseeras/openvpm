import { z } from "zod";
import { and, desc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { TRPCError } from "@trpc/server";
import { createRouter, protectedProcedure, requireRole } from "../trpc";
import {
  emailSuppressions,
  practices,
  recordsRequests,
  users,
} from "@openpims/db";
import { sendRecordsRequestEmail } from "@/lib/email";
import {
  emailSuppressionSendBlockMessage,
  normalizeEmailSuppressionAddress,
} from "@/lib/email-suppression";
import { appBaseUrl } from "@/lib/app-url";
import {
  RECORDS_RELEASE_MESSAGE_MAX_LENGTH,
  RECORDS_REQUEST_CONSENT_SLUG,
  RECORDS_REQUEST_TTL_MS,
  generateRecordsReleaseToken,
  hashRecordsRequestToken,
  recordsReleaseState,
  recordsRequestUrl,
} from "@/lib/records/records-release";
import { listSignedConsents, loadPatient } from "./records-releases";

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
});

export const recordsRequestsRouter = createRouter({
  /** The owner's signed records requests, and every request sent so far. */
  overview: protectedProcedure
    .input(z.object({ patientId: z.string().guid() }))
    .query(async ({ ctx, input }) => {
      await loadPatient(ctx, input.patientId);
      const sender = alias(users, "records_request_sender");
      const [consents, requests] = await Promise.all([
        listSignedConsents(ctx, input.patientId, RECORDS_REQUEST_CONSENT_SLUG),
        ctx.db
          .select({
            id: recordsRequests.id,
            recipientName: recordsRequests.recipientName,
            recipientEmail: recordsRequests.recipientEmail,
            createdAt: recordsRequests.createdAt,
            expiresAt: recordsRequests.expiresAt,
            emailStatus: recordsRequests.emailStatus,
            firstOpenedAt: recordsRequests.firstOpenedAt,
            uploadCount: recordsRequests.uploadCount,
            lastUploadAt: recordsRequests.lastUploadAt,
            revokedAt: recordsRequests.revokedAt,
            senderName: sender.name,
          })
          .from(recordsRequests)
          .leftJoin(
            sender,
            and(
              eq(sender.id, recordsRequests.sentBy),
              eq(sender.practiceId, ctx.practiceId),
            ),
          )
          .where(
            and(
              eq(recordsRequests.practiceId, ctx.practiceId),
              eq(recordsRequests.patientId, input.patientId),
              isNull(recordsRequests.deletedAt),
            ),
          )
          .orderBy(desc(recordsRequests.createdAt))
          .limit(50),
      ]);
      const now = new Date();
      return {
        consents,
        requests: requests.map((request) => ({
          ...request,
          state: recordsReleaseState(request, now),
        })),
      };
    }),

  /**
   * Email the previous clinic a secure link to upload this pet's records,
   * with the owner's signed request shown as the authorization.
   */
  send: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician", "front_desk"))
    .input(sendInput)
    .mutation(async ({ ctx, input }) => {
      const patient = await loadPatient(ctx, input.patientId);
      const consent = (
        await listSignedConsents(ctx, input.patientId, RECORDS_REQUEST_CONSENT_SLUG)
      ).find((row) => row.id === input.consentRequestId);
      if (!consent) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Choose the owner's signed records request. Use Get signature to have the owner sign one first.",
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
      const expiresAt = new Date(Date.now() + RECORDS_REQUEST_TTL_MS);
      const [created] = await ctx.db
        .insert(recordsRequests)
        .values({
          practiceId: ctx.practiceId,
          patientId: input.patientId,
          consentRequestId: consent.id,
          sentBy: ctx.user.id,
          recipientName: input.recipientName,
          recipientEmail: to,
          message: input.message ?? null,
          tokenHash: hashRecordsRequestToken(token),
          expiresAt,
        })
        .returning({ id: recordsRequests.id });

      const species = patient.species
        ? patient.species.charAt(0).toUpperCase() + patient.species.slice(1)
        : null;
      const result = await sendRecordsRequestEmail({
        to,
        recipientName: input.recipientName,
        patientName: patient.name,
        patientDescription:
          [species, patient.breed].filter(Boolean).join(", ") || null,
        clientName: [patient.clientFirstName, patient.clientLastName]
          .filter(Boolean)
          .join(" "),
        practiceName: practice?.name ?? "Your colleagues",
        practicePhone: practice?.phone ?? undefined,
        practiceEmail: practice?.email ?? undefined,
        senderName: sender?.name ?? null,
        message: input.message ?? null,
        expiresOn: expiresAt.toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
          timeZone: practice?.timezone?.trim() || undefined,
        }),
        uploadUrl: recordsRequestUrl(appBaseUrl(), token),
        idempotencyKey: `records-request:${created!.id}`,
      }).catch(() => ({ success: false as const, id: undefined }));

      await ctx.db
        .update(recordsRequests)
        .set({
          emailStatus: result.success ? "sent" : "failed",
          providerMessageId: result.id ?? null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(recordsRequests.id, created!.id),
            eq(recordsRequests.practiceId, ctx.practiceId),
          ),
        );

      if (!result.success) {
        return { id: created!.id, sentTo: to, emailed: false as const };
      }
      return { id: created!.id, sentTo: to, emailed: true as const, expiresAt };
    }),

  /** Stop an upload link early. */
  revoke: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician", "front_desk"))
    .input(z.object({ id: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const [revoked] = await ctx.db
        .update(recordsRequests)
        .set({
          revokedAt: new Date(),
          revokedBy: ctx.user.id,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(recordsRequests.id, input.id),
            eq(recordsRequests.practiceId, ctx.practiceId),
            isNull(recordsRequests.revokedAt),
            isNull(recordsRequests.deletedAt),
          ),
        )
        .returning({ id: recordsRequests.id });
      if (!revoked) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "That link was already stopped.",
        });
      }
      return revoked;
    }),
});
