import { NextRequest, NextResponse } from "next/server";
import { eq, sql } from "drizzle-orm";
import { db } from "@openpims/db/client";
import { communications, recordsRequests } from "@openpims/db";
import { withTenant } from "@/lib/tenant-db";
import { rateLimit, rateLimitResponseHeaders } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import { captureRateLimitKey } from "@/lib/consult/tokens";
import { readRequestBytesWithLimit } from "@/lib/request-body";
import {
  PATIENT_DOCUMENT_MAX_MB,
  UPLOAD_REQUEST_MAX_BYTES,
  uploadRequestContentLengthTooLarge,
} from "@/lib/upload-limits";
import { ManagedUploadConflictError } from "@/lib/managed-file-upload";
import { latestAssignedToForClient } from "@/lib/communications/assignment";
import { queueInboxAlert } from "@/lib/communications/inbox-alert";
import { findRecordsRequest } from "@/lib/records/records-release-access";
import { RECORDS_REQUEST_SOURCE_PREFIX } from "@/lib/records/records-release";
import { storeExternalRecordFile } from "@/lib/records/store-external-record";

export const dynamic = "force-dynamic";

const IP_LIMIT = 120;
const TOKEN_LIMIT = 300;
const WINDOW_MS = 60 * 60 * 1000;
const IDEMPOTENCY_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function json(body: unknown, status: number, headers?: HeadersInit) {
  const response = NextResponse.json(body, { status, headers });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Another clinic uploads one file for a records request. The file goes
 * straight into the pet's Documents, marked as sent through the request,
 * and the clinic's Inbox hears about it (at most once an hour per request).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  for (const [key, limit] of [
    [`send-records:ip:${clientIpFromRequest(req)}`, IP_LIMIT],
    [captureRateLimitKey("send-records", token), TOKEN_LIMIT],
  ] as const) {
    const result = await rateLimit({ key, limit, windowMs: WINDOW_MS });
    if (!result.success) {
      return json(
        { error: "Too many uploads. Please wait a few minutes." },
        429,
        rateLimitResponseHeaders(limit, result),
      );
    }
  }

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    return json({ error: "Missing upload id. Reload the page and try again." }, 400);
  }
  if (uploadRequestContentLengthTooLarge(req.headers)) {
    return json(
      { error: `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less. Send large records in parts.` },
      413,
    );
  }

  const request = await findRecordsRequest(token);
  if (!request) {
    return json({ error: "This upload link is no longer available." }, 404);
  }

  let formData: FormData;
  try {
    const body = await readRequestBytesWithLimit(req, UPLOAD_REQUEST_MAX_BYTES);
    if (!body.ok) {
      return json({ error: `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less.` }, 413);
    }
    const bounded = new ArrayBuffer(body.bytes.byteLength);
    new Uint8Array(bounded).set(body.bytes);
    formData = await new Request(req.url, {
      method: req.method,
      headers: req.headers,
      body: bounded,
    }).formData();
  } catch {
    return json({ error: "Invalid upload" }, 400);
  }
  const file = formData.get("file");
  if (!file || !(file instanceof File) || !file.name) {
    return json({ error: "Choose a file to upload." }, 400);
  }

  try {
    const stored = await storeExternalRecordFile({
      practiceId: request.practiceId,
      idempotencyKey,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      declaredMimeType: file.type,
      source: `${RECORDS_REQUEST_SOURCE_PREFIX}${request.id}`,
      target: { kind: "patient", patientId: request.patientId },
    });
    if (stored.status === "rejected") {
      return json(
        {
          error:
            stored.reason === "size"
              ? `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less. Send large records in parts.`
              : "Send a PDF, a photo (JPG, PNG, or WebP), a DICOM X-ray (.dcm), or a ZIP.",
        },
        400,
      );
    }
    if (stored.status === "no_receiver") {
      return json({ error: "The clinic can't receive files online right now. Please email them." }, 503);
    }
    if (stored.status === "unavailable") {
      return json({ error: "We couldn't confirm the upload. Please try again." }, 503, {
        "Retry-After": "5",
      });
    }

    if (stored.created) {
      const subject = `Records arriving for ${request.patientName}`;
      const content = [
        `${request.recipientName} is uploading ${request.patientName}'s records through your records request.`,
        `They are in ${request.patientName}'s Documents tab, marked as from ${request.recipientName}.`,
      ].join("\n");
      const postCommit: Array<() => Promise<void>> = [];
      await withTenant(db, request.practiceId, async (tx) => {
        await tx
          .update(recordsRequests)
          .set({
            uploadCount: sql`${recordsRequests.uploadCount} + 1`,
            lastUploadAt: new Date(),
          })
          .where(eq(recordsRequests.id, request.id));
        const hour = new Date().toISOString().slice(0, 13);
        const [inserted] = await tx
          .insert(communications)
          .values({
            practiceId: request.practiceId,
            clientId: request.clientId,
            channel: "portal",
            direction: "inbound",
            subject,
            content,
            status: "pending",
            assignedTo: latestAssignedToForClient(request.practiceId, request.clientId),
            dedupeKey: `records-request-upload:${request.id}:${hour}`,
          })
          .onConflictDoNothing()
          .returning({ id: communications.id });
        if (inserted) {
          await queueInboxAlert(
            { db: tx, postCommitEffect: (effect) => postCommit.push(() => effect(db)) },
            request.practiceId,
            { subject, content },
          );
        }
      });
      for (const effect of postCommit) {
        await effect().catch((err) => console.error("[send-records] alert", err));
      }
    }
    return json({ ok: true, fileName: file.name }, stored.created ? 201 : 200);
  } catch (err) {
    if (err instanceof ManagedUploadConflictError) {
      return json({ error: "That upload id was already used. Reload the page and try again." }, 409);
    }
    console.error("[send-records] upload failed");
    return json({ error: "Upload failed. Please try again." }, 500);
  }
}
