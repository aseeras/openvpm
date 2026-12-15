import { NextResponse } from "next/server";
import { TRPCError } from "@trpc/server";
import { isSameOriginRequest } from "@/lib/request-origin";

/**
 * Shared rules for the staff Apple Watch endpoints. The watch sends the
 * staff member's sign-in cookie (handed over by the iPhone app) plus the
 * native-client header, which a browser form on another site cannot set.
 */
export const WATCH_CLIENT_HEADER = "x-openvpm-client";
export const WATCH_NO_STORE = { "Cache-Control": "private, no-store, max-age=0" };

export function watchRequestAllowed(req: Request): boolean {
  return Boolean(req.headers.get(WATCH_CLIENT_HEADER)) && isSameOriginRequest(req);
}

export function watchError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: WATCH_NO_STORE });
}

const STATUS_FOR_CODE: Partial<Record<TRPCError["code"], number>> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  BAD_REQUEST: 400,
  CONFLICT: 409,
  PRECONDITION_FAILED: 412,
  TOO_MANY_REQUESTS: 429,
};

/** Turns a failure into a short message that fits on the watch. */
export function watchFailure(error: unknown, label: string) {
  if (error instanceof TRPCError) {
    const status = STATUS_FOR_CODE[error.code] ?? 500;
    if (status === 401) return watchError("Open ZenPaws VPM on your iPhone and sign in.", 401);
    if (status === 403) return watchError(error.message || "Your login can't do that.", 403);
    if (status === 429) return watchError("Too many requests. Try again in a minute.", 429);
    if (status < 500) return watchError(error.message || "That didn't work.", status);
  }
  console.error(`[watch.${label}] failed`);
  return watchError("Something went wrong. Try again.", 500);
}
