import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { appRouter } from "@/server/routers/_app";
import { createTRPCContext } from "@/server/trpc";
import { readJsonRequestBody } from "@/lib/request-json";
import {
  WATCH_NO_STORE,
  watchError,
  watchFailure,
  watchRequestAllowed,
} from "@/lib/watch/route-helpers";

/**
 * Moves a visit one step from the staff Apple Watch app (arrived, start
 * exam, finish). Runs the same `appointments.updateStatus` as the schedule,
 * so its roles, status rules and visit close-out checks all apply.
 */
export const dynamic = "force-dynamic";

const body = z.object({
  id: z.string().guid(),
  status: z.enum(["checked_in", "in_exam", "checked_out"]),
});

export async function POST(req: NextRequest) {
  if (!watchRequestAllowed(req)) return watchError("This request isn't allowed.", 403);
  const parsed = await readJsonRequestBody(req);
  const input = parsed.ok ? body.safeParse(parsed.data) : null;
  if (!input?.success) return watchError("That visit change wasn't understood.", 400);
  try {
    const ctx = await createTRPCContext({ req });
    if (!ctx.session?.user) {
      return watchError("Open ZenPaws VPM on your iPhone and sign in.", 401);
    }
    const caller = appRouter.createCaller(ctx);
    await caller.appointments.updateStatus(input.data);
    return NextResponse.json({ ok: true }, { headers: WATCH_NO_STORE });
  } catch (error) {
    return watchFailure(error, "visitStatus");
  }
}
