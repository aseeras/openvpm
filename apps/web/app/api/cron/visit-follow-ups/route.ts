import { NextResponse } from "next/server";
import { alertOps } from "@/lib/alerts";
import { cronAuthError } from "@/lib/cron-auth";
import { reportCronHeartbeat } from "@/lib/cron-heartbeat";
import { runVisitFollowUps } from "@/lib/visit-follow-ups/sweep";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Hourly: check-ins, rebook reminders, and review requests after finished
 * visits, for practices that turned visit follow-ups on.
 */
export async function GET(request: Request) {
  const authError = cronAuthError(request);
  if (authError) return authError;

  try {
    const result = await runVisitFollowUps();
    await reportCronHeartbeat({
      job: "visit-follow-ups",
      status: result.failed > 0 ? "degraded" : "ok",
      detail: `${result.sent} sent, ${result.drafted} drafted, ${result.heldForConcern} held, ${result.skipped} skipped, ${result.failed} failed`,
      metrics: { ...result },
    });
    if (result.failed > 0) {
      void alertOps(
        "Visit follow-ups had failures",
        `${result.failed} failed (${result.sent} sent, ${result.drafted} drafted).`,
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void alertOps("Visit follow-ups failed", message);
    await reportCronHeartbeat({
      job: "visit-follow-ups",
      status: "failed",
      detail: message,
    });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
