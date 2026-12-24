import { NextResponse } from "next/server";
import { alertOps } from "@/lib/alerts";
import { cronAuthError } from "@/lib/cron-auth";
import { reportCronHeartbeat } from "@/lib/cron-heartbeat";
import { runQuoContactSync } from "@/lib/messaging/quo-contacts";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Daily: copy clients into the Quo workspace as contacts, so Quo's call flow
 * can tell returning clients from new callers. Does nothing until a practice
 * turns it on (practices.settings.quoContacts.enabled).
 */
export async function GET(request: Request) {
  const authError = cronAuthError(request);
  if (authError) return authError;

  try {
    const { errors, ...result } = await runQuoContactSync();
    await reportCronHeartbeat({
      job: "quo-contacts",
      status: result.failed > 0 ? "degraded" : "ok",
      detail: `${result.created} added, ${result.updated} updated, ${result.removed} removed, ${result.unchanged} unchanged, ${result.failed} failed`,
      metrics: { ...result },
    });
    if (result.failed > 0) {
      void alertOps(
        "Quo contact sync had failures",
        `${result.failed} failed. ${errors.join(" | ")}`,
      );
    }
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    void alertOps("Quo contact sync failed", message);
    await reportCronHeartbeat({ job: "quo-contacts", status: "failed", detail: message });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
