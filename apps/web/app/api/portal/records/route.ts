import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  communications,
  patients,
  practices,
  users,
} from "@openpims/db";
import { db } from "@openpims/db/client";
import { withSystem, withTenant } from "@/lib/tenant-db";
import { lockPracticeForExternalSideEffects } from "@/lib/recovery-hold";
import { rateLimit, rateLimitResponseHeaders } from "@/lib/rate-limit";
import { clientIpFromRequest } from "@/lib/request-ip";
import { isSameOriginRequest } from "@/lib/request-origin";
import { readRequestBytesWithLimit } from "@/lib/request-body";
import { billingEnforced, hasHostedFullAccess } from "@/lib/billing/plans";
import { checksumSha256Hex } from "@/lib/file-replication";
import { portalRateLimitKey } from "@/lib/portal/tokens";
import {
  portalSessionTokenFromCookie,
  resolvePortalSession,
} from "@/lib/portal/session";
import {
  normalizeUploadMimeType,
  PORTAL_RECORD_MIME_TYPES,
  uploadBytesMatchMimeType,
} from "@/lib/upload-security";
import {
  PATIENT_DOCUMENT_MAX_BYTES,
  PATIENT_DOCUMENT_MAX_MB,
  UPLOAD_REQUEST_MAX_BYTES,
  uploadRequestContentLengthTooLarge,
} from "@/lib/upload-limits";
import {
  FOOD_PHOTO_DOCUMENT_TYPE,
  PORTAL_RECORD_SOURCE_PREFIX,
} from "@/lib/records/file-kinds";
import { latestAssignedToForClient } from "@/lib/communications/assignment";
import { queueInboxAlert } from "@/lib/communications/inbox-alert";
import {
  finalizeManagedUploadManifest,
  ManagedUploadConflictError,
  markManagedUploadCorrupt,
  putAndVerifyManagedUpload,
  queueManagedUploadReplication,
  reserveManagedUpload,
} from "@/lib/managed-file-upload";

export const dynamic = "force-dynamic";

/**
 * Lets a signed-in pet owner send outside records (old clinic records, lab
 * results, X-ray images or DICOM files) to the clinic from the client portal.
 *
 * Auth is the portal session cookie, same-origin only, mirroring the portal
 * checkout route. Files land in the pet's Documents as external records with
 * source `portal:<clientId>` so staff can see the owner sent them, and the
 * clinic gets an inbox item (and the inbox alert email, if one is set).
 *
 * `files.uploaded_by` must name a staff account; portal uploads record the
 * practice's longest-standing admin (or veterinarian) as the receiving
 * account. The source column, not uploaded_by, says who actually sent it.
 */

const SESSION_LIMIT = 20;
const SESSION_WINDOW_MS = 60 * 60 * 1000;
const IP_LIMIT = 60;
const IP_WINDOW_MS = 60 * 60 * 1000;
const MAX_FILE_NAME_LENGTH = 255;
const MAX_NOTE_LENGTH = 500;
const RECEIVING_ROLES = ["admin", "veterinarian"] as const;
const IDEMPOTENCY_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PORTAL_PATIENT_STATUSES: ("active" | "inactive")[] = [
  "active",
  "inactive",
];

function json(body: unknown, status: number, headers?: HeadersInit) {
  const response = NextResponse.json(body, { status, headers });
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  return response;
}

function rateLimited(limit: number, result: { remaining: number; resetAt: Date }) {
  return json(
    { error: "Too many uploads. Please wait a while and try again." },
    429,
    rateLimitResponseHeaders(limit, result),
  );
}

export async function POST(req: NextRequest) {
  const sessionToken = portalSessionTokenFromCookie(req.headers.get("cookie"));
  if (!sessionToken) {
    return json({ error: "Please sign in again." }, 401);
  }
  if (!isSameOriginRequest(req)) {
    return json({ error: "Invalid request origin" }, 403);
  }
  if (uploadRequestContentLengthTooLarge(req.headers)) {
    return json(
      { error: `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less.` },
      413,
    );
  }
  const idempotencyKey = req.headers.get("idempotency-key")?.trim() ?? "";
  if (!IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey)) {
    return json(
      { error: "A canonical UUID Idempotency-Key header is required" },
      400,
    );
  }

  try {
    const ipResult = await rateLimit({
      key: `portal-records:ip:${clientIpFromRequest(req)}`,
      limit: IP_LIMIT,
      windowMs: IP_WINDOW_MS,
    });
    if (!ipResult.success) return rateLimited(IP_LIMIT, ipResult);
    const sessionResult = await rateLimit({
      key: portalRateLimitKey("portal-records", sessionToken),
      limit: SESSION_LIMIT,
      windowMs: SESSION_WINDOW_MS,
    });
    if (!sessionResult.success) return rateLimited(SESSION_LIMIT, sessionResult);
  } catch {
    return rateLimited(SESSION_LIMIT, {
      remaining: 0,
      resetAt: new Date(Date.now() + SESSION_WINDOW_MS),
    });
  }

  const postCommit: Array<() => Promise<void>> = [];

  try {
    const response = await withSystem(db, async (systemTx) => {
      const portal = await resolvePortalSession(systemTx, sessionToken);
      if (!portal) {
        return json({ error: "Please sign in again." }, 401);
      }
      const client = portal.client;

      const [practice] = await systemTx
        .select({
          tier: practices.subscriptionTier,
          billingStatus: practices.billingStatus,
          trialEndsAt: practices.trialEndsAt,
        })
        .from(practices)
        .where(
          and(eq(practices.id, client.practiceId), isNull(practices.deletedAt)),
        )
        .limit(1);
      if (!practice) {
        return json({ error: "Please sign in again." }, 401);
      }
      if (
        billingEnforced() &&
        !hasHostedFullAccess(
          practice.tier,
          practice.billingStatus,
          practice.trialEndsAt,
        )
      ) {
        return json(
          { error: "Sending records is unavailable right now. Please call the clinic." },
          403,
        );
      }
      if (!(await lockPracticeForExternalSideEffects(systemTx, client.practiceId))) {
        return json(
          { error: "The clinic is doing maintenance. Please try again soon." },
          503,
          { "Retry-After": "30" },
        );
      }

      // ---------- Parse multipart form data ----------
      let formData: FormData;
      try {
        const body = await readRequestBytesWithLimit(req, UPLOAD_REQUEST_MAX_BYTES);
        if (!body.ok) {
          return json(
            { error: `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less.` },
            413,
          );
        }
        const boundedBody = new ArrayBuffer(body.bytes.byteLength);
        new Uint8Array(boundedBody).set(body.bytes);
        formData = await new Request(req.url, {
          method: req.method,
          headers: req.headers,
          body: boundedBody,
        }).formData();
      } catch {
        return json({ error: "Invalid form data" }, 400);
      }

      const file = formData.get("file");
      const patientId = formData.get("patientId");
      const noteValue = formData.get("note");
      // "food": photos of the pet's food or its label, for the clinic's
      // nutrition review. Photos only.
      const isFoodPhoto = formData.get("kind") === "food";
      const note =
        typeof noteValue === "string"
          ? noteValue.replace(/\s+/g, " ").trim().slice(0, MAX_NOTE_LENGTH)
          : "";
      if (typeof patientId !== "string" || !UUID_PATTERN.test(patientId)) {
        return json({ error: "Choose which pet these records are for." }, 400);
      }
      if (!file || !(file instanceof File)) {
        return json({ error: "Choose a file to send." }, 400);
      }
      if (!file.name || file.name.length > MAX_FILE_NAME_LENGTH) {
        return json(
          { error: "File name must be between 1 and 255 characters" },
          400,
        );
      }
      if (file.size === 0 || file.size > PATIENT_DOCUMENT_MAX_BYTES) {
        return json(
          {
            error: `Files must be ${PATIENT_DOCUMENT_MAX_MB} MB or less. Send large records in parts.`,
          },
          400,
        );
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const mimeType = normalizeUploadMimeType(file.type, file.name, buffer);
      if (
        !(PORTAL_RECORD_MIME_TYPES as readonly string[]).includes(mimeType) ||
        !uploadBytesMatchMimeType(mimeType, buffer)
      ) {
        return json(
          {
            error:
              "Send a PDF, a photo (JPG, PNG, or WebP), or an X-ray file (.dcm).",
          },
          400,
        );
      }
      if (isFoodPhoto && !mimeType.startsWith("image/")) {
        return json({ error: "Send a photo (JPG, PNG, or WebP) of the food." }, 400);
      }

      const [pet] = await systemTx
        .select({ id: patients.id, name: patients.name })
        .from(patients)
        .where(
          and(
            eq(patients.id, patientId),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            inArray(patients.status, PORTAL_PATIENT_STATUSES),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);
      if (!pet) {
        return json({ error: "That pet was not found on your account." }, 404);
      }

      const [receiver] = await systemTx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.practiceId, client.practiceId),
            inArray(users.role, [...RECEIVING_ROLES]),
            isNull(users.deletedAt),
          ),
        )
        .orderBy(asc(users.createdAt), asc(users.id))
        .limit(1);
      if (!receiver) {
        return json(
          { error: "The clinic can't receive files online yet. Please email them instead." },
          503,
        );
      }

      const checksumSha256 = checksumSha256Hex(buffer);
      const reservation = await withTenant(db, client.practiceId, (tx) =>
        reserveManagedUpload(tx, {
          practiceId: client.practiceId,
          uploadedBy: receiver.id,
          idempotencyKey,
          fileName: file.name,
          mimeType,
          fileSizeBytes: buffer.length,
          checksumSha256,
          category: "documents",
          source: `${PORTAL_RECORD_SOURCE_PREFIX}${client.id}`,
          documentType: isFoodPhoto ? FOOD_PHOTO_DOCUMENT_TYPE : null,
          entityType: "patient",
          entityId: pet.id,
          patientId: pet.id,
        }),
      );

      if (reservation.storageStatus === "available") {
        return json({ ok: true, fileId: reservation.id }, 200);
      }

      const writeResult = await putAndVerifyManagedUpload({
        reservation,
        body: buffer,
      });
      if (writeResult.status === "unavailable") {
        return json(
          { error: "We couldn't confirm the upload yet. Please try again." },
          503,
          { "Retry-After": "5" },
        );
      }
      if (writeResult.status === "corrupt") {
        await withTenant(db, client.practiceId, (tx) =>
          markManagedUploadCorrupt(tx, reservation),
        );
        return json(
          { error: "The upload didn't come through cleanly. Please try again." },
          503,
          { "Retry-After": "5" },
        );
      }

      await withTenant(db, client.practiceId, async (tx) => {
        if (
          !(await finalizeManagedUploadManifest(tx, reservation, writeResult.evidence))
        ) {
          throw new Error("Portal record reservation disappeared before finalization");
        }
        // Tell the clinic in the inbox. A file already finalized returned
        // early above, so a retried upload does not repeat the message.
        const subject = isFoodPhoto
          ? `Food photo sent in the portal for ${pet.name}`
          : `Records sent in the portal for ${pet.name}`;
        const content = [
          isFoodPhoto
            ? `${client.firstName} ${client.lastName} sent a photo of ${pet.name}'s food: ${file.name}`
            : `${client.firstName} ${client.lastName} sent a file for ${pet.name}: ${file.name}`,
          ...(note ? [`Their note: ${note}`] : []),
          isFoodPhoto
            ? "It is in the pet's Documents tab and on the pet's Nutrition page, where it can be read for food type and calories."
            : "It is in the pet's Documents tab, marked as sent by the owner.",
        ].join("\n");
        await tx.insert(communications).values({
          practiceId: client.practiceId,
          clientId: client.id,
          channel: "portal",
          direction: "inbound",
          subject,
          content,
          status: "pending",
          assignedTo: latestAssignedToForClient(client.practiceId, client.id),
        });
        await queueInboxAlert(
          {
            db: tx,
            postCommitEffect: (effect) => {
              postCommit.push(() => effect(db));
            },
          },
          client.practiceId,
          { subject, content },
        );
      });

      await queueManagedUploadReplication(reservation, writeResult.evidence);

      return json(
        { ok: true, fileId: reservation.id },
        reservation.created ? 201 : 200,
      );
    });

    for (const effect of postCommit) {
      await effect().catch((err) => console.error("[portal-records] alert", err));
    }
    return response;
  } catch (err) {
    if (err instanceof ManagedUploadConflictError) {
      return json({ error: err.message }, 409);
    }
    console.error("[portal-records] upload failed");
    return json({ error: "Upload failed. Please try again." }, 500);
  }
}
