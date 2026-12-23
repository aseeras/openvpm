import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@openpims/db/client";
import {
  clients,
  consentRequests,
  files,
  patients,
  practices,
  recordsReleases,
  recordsRequests,
} from "@openpims/db";
import { withSystem } from "@/lib/tenant-db";
import {
  RECORDS_REQUEST_SOURCE_PREFIX,
  hashRecordsReleaseToken,
  hashRecordsRequestToken,
  isRecordsReleaseTokenShape,
  recordsReleaseState,
} from "@/lib/records/records-release";

export type SharedRecords = NonNullable<
  Awaited<ReturnType<typeof findSharedRecords>>
>;

/**
 * Resolve a records-release link for the no-login recipient page. Returns
 * null for any token that is malformed, unknown, revoked, expired, or whose
 * practice or patient is gone, so every failure looks the same. Files keep
 * the order staff chose; any since removed from the chart are left out.
 */
export async function findSharedRecords(token: string, now = new Date()) {
  if (!isRecordsReleaseTokenShape(token)) return null;
  return withSystem(db, async (tx) => {
    const [release] = await tx
      .select({
        id: recordsReleases.id,
        practiceId: recordsReleases.practiceId,
        patientId: recordsReleases.patientId,
        recipientName: recordsReleases.recipientName,
        message: recordsReleases.message,
        fileIds: recordsReleases.fileIds,
        createdAt: recordsReleases.createdAt,
        expiresAt: recordsReleases.expiresAt,
        revokedAt: recordsReleases.revokedAt,
        practiceName: practices.name,
        practicePhone: practices.phone,
        practiceEmail: practices.email,
        practiceTimezone: practices.timezone,
        patientName: patients.name,
        patientSpecies: patients.species,
        patientBreed: patients.breed,
        clientFirstName: clients.firstName,
        clientLastName: clients.lastName,
      })
      .from(recordsReleases)
      .innerJoin(
        practices,
        and(
          eq(practices.id, recordsReleases.practiceId),
          isNull(practices.deletedAt),
        ),
      )
      .innerJoin(
        patients,
        and(
          eq(patients.id, recordsReleases.patientId),
          eq(patients.practiceId, recordsReleases.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .innerJoin(
        clients,
        and(
          eq(clients.id, patients.clientId),
          eq(clients.practiceId, recordsReleases.practiceId),
        ),
      )
      .where(
        and(
          eq(recordsReleases.tokenHash, hashRecordsReleaseToken(token)),
          eq(recordsReleases.emailStatus, "sent"),
          isNull(recordsReleases.deletedAt),
        ),
      )
      .limit(1);
    if (!release || recordsReleaseState(release, now) !== "active") {
      return null;
    }

    const fileRows = await tx
      .select({
        id: files.id,
        fileName: files.fileName,
        mimeType: files.mimeType,
        fileSizeBytes: files.fileSizeBytes,
        documentDate: files.documentDate,
        createdAt: files.createdAt,
      })
      .from(files)
      .where(
        and(
          eq(files.practiceId, release.practiceId),
          eq(files.entityType, "patient"),
          eq(files.entityId, release.patientId),
          inArray(files.id, release.fileIds),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
        ),
      );
    const byId = new Map(fileRows.map((row) => [row.id, row]));
    const sharedFiles = release.fileIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    return { ...release, files: sharedFiles };
  });
}

/** Count an open of the records page; never blocks the page. */
export async function recordSharedRecordsOpen(releaseId: string, now = new Date()) {
  await withSystem(db, (tx) =>
    tx
      .update(recordsReleases)
      .set({
        firstOpenedAt: sql`coalesce(${recordsReleases.firstOpenedAt}, ${now.toISOString()}::timestamptz)`,
        lastOpenedAt: now,
        openCount: sql`${recordsReleases.openCount} + 1`,
      })
      .where(eq(recordsReleases.id, releaseId)),
  ).catch(() => {});
}

export type OpenRecordsRequest = NonNullable<
  Awaited<ReturnType<typeof findRecordsRequest>>
>;

/**
 * Resolve a records-request upload link. Null for any token that is
 * malformed, unknown, never emailed, stopped, expired, or whose practice or
 * patient is gone. Includes the files already uploaded through it.
 */
export async function findRecordsRequest(token: string, now = new Date()) {
  if (!isRecordsReleaseTokenShape(token)) return null;
  return withSystem(db, async (tx) => {
    const [request] = await tx
      .select({
        id: recordsRequests.id,
        practiceId: recordsRequests.practiceId,
        patientId: recordsRequests.patientId,
        recipientName: recordsRequests.recipientName,
        message: recordsRequests.message,
        createdAt: recordsRequests.createdAt,
        expiresAt: recordsRequests.expiresAt,
        revokedAt: recordsRequests.revokedAt,
        consentFileId: consentRequests.fileId,
        consentSignerName: consentRequests.signerName,
        consentSignedAt: consentRequests.signedAt,
        practiceName: practices.name,
        practicePhone: practices.phone,
        practiceEmail: practices.email,
        practiceTimezone: practices.timezone,
        patientName: patients.name,
        patientSpecies: patients.species,
        patientBreed: patients.breed,
        patientDob: patients.dob,
        clientId: clients.id,
        clientFirstName: clients.firstName,
        clientLastName: clients.lastName,
      })
      .from(recordsRequests)
      .innerJoin(
        practices,
        and(
          eq(practices.id, recordsRequests.practiceId),
          isNull(practices.deletedAt),
        ),
      )
      .innerJoin(
        patients,
        and(
          eq(patients.id, recordsRequests.patientId),
          eq(patients.practiceId, recordsRequests.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .innerJoin(
        clients,
        and(
          eq(clients.id, patients.clientId),
          eq(clients.practiceId, recordsRequests.practiceId),
        ),
      )
      .innerJoin(
        consentRequests,
        and(
          eq(consentRequests.id, recordsRequests.consentRequestId),
          eq(consentRequests.practiceId, recordsRequests.practiceId),
          eq(consentRequests.status, "signed"),
          isNull(consentRequests.deletedAt),
        ),
      )
      .where(
        and(
          eq(recordsRequests.tokenHash, hashRecordsRequestToken(token)),
          eq(recordsRequests.emailStatus, "sent"),
          isNull(recordsRequests.deletedAt),
        ),
      )
      .limit(1);
    if (!request || recordsReleaseState(request, now) !== "active") {
      return null;
    }
    const uploaded = await tx
      .select({
        id: files.id,
        fileName: files.fileName,
        createdAt: files.createdAt,
      })
      .from(files)
      .where(
        and(
          eq(files.practiceId, request.practiceId),
          eq(files.patientId, request.patientId),
          eq(files.source, `${RECORDS_REQUEST_SOURCE_PREFIX}${request.id}`),
          eq(files.storageStatus, "available"),
          isNull(files.deletedAt),
        ),
      )
      .orderBy(asc(files.createdAt))
      .limit(200);
    return { ...request, uploaded };
  });
}

export async function recordRecordsRequestOpen(requestId: string, now = new Date()) {
  await withSystem(db, (tx) =>
    tx
      .update(recordsRequests)
      .set({
        firstOpenedAt: sql`coalesce(${recordsRequests.firstOpenedAt}, ${now.toISOString()}::timestamptz)`,
      })
      .where(eq(recordsRequests.id, requestId)),
  ).catch(() => {});
}
