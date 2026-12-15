import { protectedProcedure, createRouter, requireRole } from "../trpc";
import { loadMyDay } from "@/lib/agent/vet-tools";
import { watchDay } from "@/lib/watch/day";

/**
 * Data for the staff Apple Watch app (mobile/zenpaws-staff/ios/App/Watch).
 * The watch reads today's visits here and changes a visit's status through
 * the existing `appointments.updateStatus`, so the usual status rules,
 * roles and audit trail apply.
 */
export const watchRouter = createRouter({
  today: protectedProcedure
    .use(requireRole("admin", "veterinarian", "technician", "front_desk"))
    .query(async ({ ctx }) => {
      const day = await loadMyDay(
        { db: ctx.db, practiceId: ctx.practiceId, userId: ctx.user.id },
        {},
      );
      return watchDay(day);
    }),
});
