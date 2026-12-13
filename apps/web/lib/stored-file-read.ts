import { and, eq, isNull, type SQL } from "drizzle-orm";
import { db } from "@openpims/db/client";
import { fileObjectReplicas, files, practices } from "@openpims/db";
import {
  FILE_REPLICA_TARGET,
  normalizeS3VersionId,
  readPrimaryObject,
  readReplicaObject,
} from "@/lib/s3";
import { withSystem } from "@/lib/tenant-db";
import { STORED_FILE_MAX_BYTES } from "@/lib/upload-limits";
import {
  checksumSha256Hex,
  schedulePrimaryRepair,
} from "@/lib/file-replication";

export type StoredFileMetadata = NonNullable<
  Awaited<ReturnType<typeof findActiveStoredFile>>
>;

/**
 * Manifest row for one live, stored file in a live practice, plus its
 * replica evidence. `where` narrows the match (by key, or by id); the
 * practice, soft-delete and practice-alive checks always apply.
 */
export async function findActiveStoredFile(practiceId: string, where: SQL) {
  const [file] = await withSystem(db, (tx) =>
    tx
      .select({
        id: files.id,
        fileKey: files.fileKey,
        fileName: files.fileName,
        mimeType: files.mimeType,
        category: files.category,
        checksumSha256: files.checksumSha256,
        fileSizeBytes: files.fileSizeBytes,
        storageStatus: files.storageStatus,
        replicaObjectKey: fileObjectReplicas.objectKey,
        replicaObjectVersionId: fileObjectReplicas.objectVersionId,
        replicaChecksumSha256: fileObjectReplicas.checksumSha256,
        replicaFileSizeBytes: fileObjectReplicas.fileSizeBytes,
        replicaStatus: fileObjectReplicas.status,
      })
      .from(files)
      .innerJoin(
        practices,
        and(eq(practices.id, files.practiceId), isNull(practices.deletedAt)),
      )
      .leftJoin(
        fileObjectReplicas,
        and(
          eq(fileObjectReplicas.fileId, files.id),
          eq(fileObjectReplicas.practiceId, files.practiceId),
          eq(fileObjectReplicas.replicaTarget, FILE_REPLICA_TARGET),
          isNull(fileObjectReplicas.deletedAt),
        ),
      )
      .where(
        and(eq(files.practiceId, practiceId), isNull(files.deletedAt), where),
      )
      .limit(1),
  );

  return file ?? null;
}

export type StoredFileReadResult =
  | { status: "available"; body: Uint8Array; contentType: string | undefined }
  | { status: "missing" }
  | { status: "unavailable" };

/**
 * Read a stored file's bytes, verifying them against the manifest. When the
 * primary copy is missing or corrupt, a verified replica is served and a
 * primary repair is scheduled.
 */
export async function readStoredFileBody(
  practiceId: string,
  key: string,
  metadata: Omit<StoredFileMetadata, "fileKey" | "category">,
): Promise<StoredFileReadResult> {
  if (
    metadata.storageStatus === "pending_upload" ||
    metadata.storageStatus === "cleanup_pending"
  ) {
    return { status: "missing" };
  }
  const primary = await readPrimaryObject(key, {
    maxBytes: STORED_FILE_MAX_BYTES,
  });
  const primaryMatchesManifest =
    primary.status === "available" &&
    (!metadata.checksumSha256 ||
      (primary.body.byteLength === metadata.fileSizeBytes &&
        checksumSha256Hex(primary.body) === metadata.checksumSha256));
  if (primaryMatchesManifest && primary.status === "available") {
    return {
      status: "available",
      body: primary.body,
      contentType: primary.contentType,
    };
  }

  let replicaFallbackState:
    | "not_attempted"
    | "available"
    | "missing"
    | "failed"
    | "corrupt" = "not_attempted";
  const replicaObjectVersionId = normalizeS3VersionId(
    metadata.replicaObjectVersionId,
  );

  if (
    metadata.replicaStatus === "available" &&
    metadata.replicaObjectKey &&
    replicaObjectVersionId
  ) {
    const expectedChecksum =
      metadata.checksumSha256 ?? metadata.replicaChecksumSha256;
    const expectedSize =
      metadata.fileSizeBytes ?? metadata.replicaFileSizeBytes;
    if (expectedChecksum && expectedSize != null) {
      const replica = await readReplicaObject(metadata.replicaObjectKey, {
        maxBytes: STORED_FILE_MAX_BYTES,
        versionId: replicaObjectVersionId,
      });
      if (
        replica.status === "available" &&
        normalizeS3VersionId(replica.versionId) === replicaObjectVersionId &&
        replica.body.byteLength === expectedSize &&
        checksumSha256Hex(replica.body) === expectedChecksum
      ) {
        const observedState =
          primary.status === "missing"
            ? "missing"
            : primary.status === "available"
              ? "corrupt"
              : "failed";
        await schedulePrimaryRepair({
          practiceId,
          fileId: metadata.id,
          fileKey: key,
          checksumSha256: metadata.checksumSha256,
          fileSizeBytes: metadata.fileSizeBytes,
          storageStatus: metadata.storageStatus,
          observedState,
        });
        return {
          status: "available",
          body: replica.body,
          contentType: replica.contentType,
        };
      }
      replicaFallbackState =
        replica.status === "available" ? "corrupt" : replica.status;
    }
  }

  const definitiveMissing =
    primary.status === "missing" &&
    (replicaFallbackState === "not_attempted" ||
      replicaFallbackState === "missing");
  return definitiveMissing ? { status: "missing" } : { status: "unavailable" };
}
