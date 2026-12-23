import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@openpims/db/client";
import { users } from "@openpims/db";
import { withSystem, withTenant } from "@/lib/tenant-db";
import { checksumSha256Hex } from "@/lib/file-replication";
import {
  normalizeUploadMimeType,
  uploadBytesMatchMimeType,
} from "@/lib/upload-security";
import { PATIENT_DOCUMENT_MAX_BYTES } from "@/lib/upload-limits";
import {
  finalizeManagedUploadManifest,
  markManagedUploadCorrupt,
  putAndVerifyManagedUpload,
  queueManagedUploadReplication,
  reserveManagedUpload,
} from "@/lib/managed-file-upload";
import type { Database } from "@openpims/db/client";

/** What another clinic or a texting owner may send into a chart. */
export const EXTERNAL_RECORD_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/dicom",
  "application/zip",
] as const;
export const EXTERNAL_RECORD_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp,.dcm,.dicom,application/dicom,.zip,application/zip";

/** `files.uploaded_by` must name staff; records from outside credit the
 * practice's first admin or veterinarian, as owner portal uploads do. */
const RECEIVING_ROLES = ["admin", "veterinarian"] as const;

export type ExternalRecordTarget =
  | { kind: "patient"; patientId: string }
  /** Not yet on a chart: staff choose the pet from the Inbox. */
  | { kind: "communication"; communicationId: string };

export type StoreExternalRecordResult =
  | { status: "stored"; fileId: string; created: boolean; mimeType: string }
  | { status: "rejected"; reason: "type" | "size" }
  | { status: "no_receiver" }
  | { status: "unavailable" };

export async function practiceRecordReceiver(
  tx: Database,
  practiceId: string,
): Promise<string | null> {
  const [receiver] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.practiceId, practiceId),
        inArray(users.role, [...RECEIVING_ROLES]),
        isNull(users.deletedAt),
      ),
    )
    .orderBy(asc(users.createdAt), asc(users.id))
    .limit(1);
  return receiver?.id ?? null;
}

/**
 * Store a file that came from outside the clinic (another veterinarian's
 * upload, or a photo an owner texted) as a document: checked by content
 * type and size, written and verified in storage, then queued for the
 * replica. Retries with the same idempotency key return the same file.
 */
export async function storeExternalRecordFile(input: {
  practiceId: string;
  idempotencyKey: string;
  fileName: string;
  bytes: Uint8Array;
  declaredMimeType: string;
  source: string;
  target: ExternalRecordTarget;
}): Promise<StoreExternalRecordResult> {
  const buffer = Buffer.from(input.bytes);
  if (buffer.length === 0 || buffer.length > PATIENT_DOCUMENT_MAX_BYTES) {
    return { status: "rejected", reason: "size" };
  }
  const mimeType = normalizeUploadMimeType(
    input.declaredMimeType,
    input.fileName,
    buffer,
  );
  if (
    !(EXTERNAL_RECORD_MIME_TYPES as readonly string[]).includes(mimeType) ||
    !uploadBytesMatchMimeType(mimeType, buffer)
  ) {
    return { status: "rejected", reason: "type" };
  }

  const receiver = await withSystem(db, (tx) =>
    practiceRecordReceiver(tx, input.practiceId),
  );
  if (!receiver) return { status: "no_receiver" };

  const target =
    input.target.kind === "patient"
      ? {
          entityType: "patient" as const,
          entityId: input.target.patientId,
          patientId: input.target.patientId,
        }
      : {
          entityType: "communication" as const,
          entityId: input.target.communicationId,
          patientId: null,
        };
  const reservation = await withTenant(db, input.practiceId, (tx) =>
    reserveManagedUpload(tx, {
      practiceId: input.practiceId,
      uploadedBy: receiver,
      idempotencyKey: input.idempotencyKey,
      fileName: input.fileName.slice(0, 255),
      mimeType,
      fileSizeBytes: buffer.length,
      checksumSha256: checksumSha256Hex(buffer),
      category: "documents",
      source: input.source,
      ...target,
    }),
  );
  if (reservation.storageStatus === "available") {
    return { status: "stored", fileId: reservation.id, created: false, mimeType };
  }

  const writeResult = await putAndVerifyManagedUpload({
    reservation,
    body: buffer,
  });
  if (writeResult.status === "unavailable") return { status: "unavailable" };
  if (writeResult.status === "corrupt") {
    await withTenant(db, input.practiceId, (tx) =>
      markManagedUploadCorrupt(tx, reservation),
    );
    return { status: "unavailable" };
  }
  const finalized = await withTenant(db, input.practiceId, (tx) =>
    finalizeManagedUploadManifest(tx, reservation, writeResult.evidence),
  );
  if (!finalized) return { status: "unavailable" };
  await queueManagedUploadReplication(reservation, writeResult.evidence);
  return {
    status: "stored",
    fileId: reservation.id,
    created: reservation.created,
    mimeType,
  };
}
