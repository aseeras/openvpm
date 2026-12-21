import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { locationMessaging, practices } from "@openpims/db";
import { createRouter, protectedProcedure, requireRole } from "../trpc";
import { isAgentConfigured } from "@/lib/agent/runner";
import {
  CHECK_IN_DAYS_RANGE,
  REBOOK_WEEKS_RANGE,
  REVIEW_DAYS_RANGE,
  safeReviewUrl,
  VISIT_FOLLOW_UP_TYPES_MAX_LENGTH,
  VISIT_FOLLOW_UP_URL_MAX_LENGTH,
  visitFollowUpSettingsFrom,
} from "@/lib/visit-follow-ups/settings";

const adminProcedure = protectedProcedure.use(requireRole("admin"));

const intRange = (range: { min: number; max: number }) =>
  z.number().int().min(range.min).max(range.max);

/**
 * Settings for automatic follow-ups after finished visits: a check-in a few
 * days later, a rebook reminder for chosen visit types, and a review request.
 */
export const visitFollowUpsRouter = createRouter({
  getSettings: adminProcedure.query(async ({ ctx }) => {
    const [practice] = await ctx.db
      .select({ settings: practices.settings })
      .from(practices)
      .where(and(eq(practices.id, ctx.practiceId), isNull(practices.deletedAt)))
      .limit(1);
    const [messaging] = await ctx.db
      .select({ enabled: locationMessaging.enabled })
      .from(locationMessaging)
      .where(
        and(
          eq(locationMessaging.practiceId, ctx.practiceId),
          isNull(locationMessaging.deletedAt),
        ),
      )
      .limit(1);
    return {
      ...visitFollowUpSettingsFrom(practice?.settings),
      aiConfigured: isAgentConfigured(),
      textingEnabled: messaging?.enabled === true,
    };
  }),

  updateSettings: adminProcedure
    .input(
      z
        .object({
          mode: z.enum(["off", "draft", "live"]),
          checkIn: z
            .object({
              enabled: z.boolean(),
              daysAfter: intRange(CHECK_IN_DAYS_RANGE),
            })
            .strict(),
          rebook: z
            .object({
              enabled: z.boolean(),
              weeksAfter: intRange(REBOOK_WEEKS_RANGE),
              visitTypes: z
                .string()
                .trim()
                .max(VISIT_FOLLOW_UP_TYPES_MAX_LENGTH),
            })
            .strict(),
          review: z
            .object({
              enabled: z.boolean(),
              url: z.string().trim().max(VISIT_FOLLOW_UP_URL_MAX_LENGTH),
              daysAfter: intRange(REVIEW_DAYS_RANGE),
            })
            .strict(),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const url = input.review.url ? safeReviewUrl(input.review.url) : "";
      if (input.review.url && !url) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "The review link must start with https://",
        });
      }
      if (input.review.enabled && !url) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Add your review link before turning on review requests.",
        });
      }
      const [current] = await ctx.db
        .select({ settings: practices.settings })
        .from(practices)
        .where(
          and(eq(practices.id, ctx.practiceId), isNull(practices.deletedAt)),
        )
        .limit(1);
      if (!current) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Practice not found" });
      }
      const previous = visitFollowUpSettingsFrom(current.settings);
      // Start counting visits from the moment follow-ups are turned on, so
      // owners of older visits never get a surprise message.
      const since =
        input.mode === "off"
          ? null
          : previous.mode === "off" || !previous.since
            ? new Date().toISOString()
            : previous.since;
      const value = {
        mode: input.mode,
        since,
        checkIn: input.checkIn,
        rebook: input.rebook,
        review: { ...input.review, url },
      };
      const [updated] = await ctx.db
        .update(practices)
        .set({
          settings: sql`coalesce(${practices.settings}, '{}'::jsonb) || ${JSON.stringify(
            { visitFollowUps: value },
          )}::jsonb`,
        })
        .where(
          and(eq(practices.id, ctx.practiceId), isNull(practices.deletedAt)),
        )
        .returning({ settings: practices.settings });
      if (!updated) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Practice not found" });
      }
      return visitFollowUpSettingsFrom(updated.settings);
    }),
});
