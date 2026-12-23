import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { files } from "@openpims/db";
import { rateLimit, rateLimitResponseHeaders } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import { findRecordsRequest } from "@/lib/records/records-release-access";
import {
  findActiveStoredFile,
  readStoredFileBody,
} from "@/lib/stored-file-read";
import { contentDispositionForFile } from "@/lib/upload-security";

export const dynamic = "force-dynamic";

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "Not found" },
    { status: 404, headers: { "Cache-Control": "private, no-store" } },
  );
}

/** The owner's signed records request, for the other clinic's files. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const limited = await rateLimit({
    key: `send-records-auth:ip:${clientIpFromRequest(request)}`,
    limit: 60,
    windowMs: 60 * 60 * 1000,
  });
  if (!limited.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: rateLimitResponseHeaders(60, limited) },
    );
  }
  const open = await findRecordsRequest(token);
  if (!open?.consentFileId) return notFound();
  const metadata = await findActiveStoredFile(
    open.practiceId,
    eq(files.id, open.consentFileId),
  );
  if (!metadata) return notFound();
  const obj = await readStoredFileBody(open.practiceId, metadata.fileKey, metadata);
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
      "Content-Type": "application/pdf",
      "Content-Disposition": contentDispositionForFile({
        filename: `${open.patientName.replace(/[^A-Za-z0-9]+/g, "_")}_records_authorization.pdf`,
        contentType: "application/octet-stream",
        isPublic: false,
      }),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
