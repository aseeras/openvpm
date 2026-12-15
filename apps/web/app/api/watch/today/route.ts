import { NextRequest, NextResponse } from "next/server";
import { appRouter } from "@/server/routers/_app";
import { createTRPCContext } from "@/server/trpc";
import {
  WATCH_NO_STORE,
  watchError,
  watchFailure,
  watchRequestAllowed,
} from "@/lib/watch/route-helpers";

/** Today's visits for the staff Apple Watch app, in the practice's time zone. */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!watchRequestAllowed(req)) return watchError("This request isn't allowed.", 403);
  try {
    const ctx = await createTRPCContext({ req });
    if (!ctx.session?.user) {
      return watchError("Open ZenPaws VPM on your iPhone and sign in.", 401);
    }
    const day = await appRouter.createCaller(ctx).watch.today();
    return NextResponse.json(day, { headers: WATCH_NO_STORE });
  } catch (error) {
    return watchFailure(error, "today");
  }
}
