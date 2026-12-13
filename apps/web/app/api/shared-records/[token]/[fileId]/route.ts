import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { files } from "@openpims/db";
import { rateLimit, rateLimitResponseHeaders } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import { captureRateLimitKey } from "@/lib/consult/tokens";
import { findSharedRecords } from "@/lib/records/records-release-access";
import {
  findActiveStoredFile,
  readStoredFileBody,
} from "@/lib/stored-file-read";
import { contentDispositionForFile } from "@/lib/upload-security";

export const dynamic = "force-dynamic";

const IP_LIMIT = 120;
const TOKEN_LIMIT = 200;
const WINDOW_MS = 60 * 60 * 1000;

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "Not found" },
    { status: 404, headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * Download one file from a records-release link. The token must still be
 * active and the file must be one staff chose for this release.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; fileId: string }> },
) {
  const { token, fileId } = await params;

  for (const [key, limit] of [
    [`shared-records:ip:${clientIpFromRequest(request)}`, IP_LIMIT],
    [captureRateLimitKey("shared-records", token), TOKEN_LIMIT],
  ] as const) {
    const result = await rateLimit({ key, limit, windowMs: WINDOW_MS });
    if (!result.success) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429, headers: rateLimitResponseHeaders(limit, result) },
      );
    }
  }

  const shared = await findSharedRecords(token);
  const sharedFile = shared?.files.find((file) => file.id === fileId);
  if (!shared || !sharedFile) return notFound();

  const metadata = await findActiveStoredFile(
    shared.practiceId,
    eq(files.id, sharedFile.id),
  );
  if (!metadata) return notFound();
  const obj = await readStoredFileBody(
    shared.practiceId,
    metadata.fileKey,
    metadata,
  );
  if (obj.status !== "available") {
    return obj.status === "missing"
      ? notFound()
      : NextResponse.json(
          { error: "File temporarily unavailable" },
          { status: 503, headers: { "Cache-Control": "private, no-store" } },
        );
  }

  return new NextResponse(Buffer.from(obj.body), {
    headers: {
      "Content-Type": obj.contentType ?? "application/octet-stream",
      // Always a download: the file came from someone else's chart, so it is
      // never rendered on this origin.
      "Content-Disposition": contentDispositionForFile({
        filename: metadata.fileName,
        contentType: "application/octet-stream",
        isPublic: false,
      }),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
