import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db } from "@openpims/db/client";
import type { Database } from "@openpims/db/client";
import { appointments, clients, patients } from "@openpims/db";
import { withTenant } from "@/lib/tenant-db";
import { checksumSha256Hex } from "@/lib/file-replication";
import {
  finalizeManagedUploadManifest,
  markManagedUploadCorrupt,
  putAndVerifyManagedUpload,
  queueManagedUploadReplication,
  reserveManagedUpload,
} from "@/lib/managed-file-upload";
import { lockPracticeForExternalSideEffects } from "@/lib/recovery-hold";
import { EKO_VET_SOURCE } from "@/lib/records/file-kinds";

/**
 * Automatic filing of reports shared from the Eko Vet+ app (through a phone
 * share-sheet shortcut). The PDF's pet and owner names pick the patient; a
 * report that does not match exactly one active patient is kept unfiled for
 * staff to assign. Nothing reaches the chart beyond Documents: the findings
 * still wait for a veterinarian's review.
 */

export interface MatchCandidate {
  patientId: string;
  patientName: string;
  species: string | null;
  ownerFirstName: string | null;
  ownerLastName: string | null;
  /** Days between the recording and this patient's nearest visit, if any. */
  daysFromVisit: number | null;
}

function words(value: string | null | undefined): string[] {
  return (value ?? "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** "Bear" matches "Bear (demo)"; "Bear Jr" matches "Bear". First word decides. */
export function petNameMatches(nameOnReport: string, chartName: string): boolean {
  const report = words(nameOnReport);
  const chart = words(chartName);
  if (!report.length || !chart.length) return false;
  return report[0] === chart[0];
}

function ownerMatches(ownerOnReport: string, candidate: MatchCandidate): boolean {
  const report = new Set(words(ownerOnReport));
  if (report.size === 0) return false;
  const last = words(candidate.ownerLastName);
  return last.length > 0 && last.every((w) => report.has(w));
}

export type MatchResult =
  | { kind: "matched"; patientId: string; reason: string }
  | { kind: "unmatched"; reason: string };

/**
 * Pick the patient a report belongs to, or none. Narrows by pet name, then
 * by owner surname, then by a visit within a day of the recording. Never
 * guesses between two remaining patients.
 */
export function matchEkoReport(
  report: { petName: string | null; ownerName: string | null },
  candidates: MatchCandidate[],
): MatchResult {
  if (!report.petName) {
    return { kind: "unmatched", reason: "The report has no pet name on it." };
  }
  let pool = candidates.filter((c) => petNameMatches(report.petName!, c.patientName));
  if (pool.length === 0) {
    return { kind: "unmatched", reason: `No patient named ${report.petName}.` };
  }
  if (pool.length > 1 && report.ownerName) {
    const byOwner = pool.filter((c) => ownerMatches(report.ownerName!, c));
    if (byOwner.length > 0) pool = byOwner;
  }
  if (pool.length > 1) {
    const nearVisit = pool.filter((c) => c.daysFromVisit !== null && c.daysFromVisit <= 1);
    if (nearVisit.length > 0) pool = nearVisit;
  }
  if (pool.length === 1) {
    return {
      kind: "matched",
      patientId: pool[0]!.patientId,
      reason: candidates.length === 1 ? "pet name" : "pet name, owner, and visit date",
    };
  }
  return {
    kind: "unmatched",
    reason: `${pool.length} patients are named ${report.petName}.`,
  };
}

/** Active patients whose first name word equals the report's, with owner and nearest visit. */
export async function loadMatchCandidates(
  tx: Database,
  practiceId: string,
  petName: string,
  recordedOn: string | null,
): Promise<MatchCandidate[]> {
  const first = words(petName)[0];
  if (!first) return [];
  const rows = await tx
    .select({
      patientId: patients.id,
      patientName: patients.name,
      species: patients.species,
      ownerFirstName: clients.firstName,
      ownerLastName: clients.lastName,
    })
    .from(patients)
    .leftJoin(
      clients,
      and(eq(clients.id, patients.clientId), eq(clients.practiceId, practiceId)),
    )
    .where(
      and(
        eq(patients.practiceId, practiceId),
        isNull(patients.deletedAt),
        sql`lower(${patients.name}) like ${`${first}%`}`,
      ),
    )
    .limit(50);
  const candidates = rows
    .filter((row) => petNameMatches(petName, row.patientName))
    .map((row) => ({ ...row, species: row.species as string | null, daysFromVisit: null as number | null }));
  if (candidates.length < 2) return candidates;

  const day = recordedOn ? new Date(`${recordedOn}T12:00:00Z`) : new Date();
  const from = new Date(day.getTime() - 2 * 86_400_000);
  const to = new Date(day.getTime() + 2 * 86_400_000);
  const visits = await tx
    .select({ patientId: appointments.patientId, startTime: appointments.startTime })
    .from(appointments)
    .where(
      and(
        eq(appointments.practiceId, practiceId),
        inArray(
          appointments.patientId,
          candidates.map((c) => c.patientId),
        ),
        gte(appointments.startTime, from),
        lte(appointments.startTime, to),
        isNull(appointments.deletedAt),
      ),
    );
  for (const candidate of candidates) {
    const days = visits
      .filter((v) => v.patientId === candidate.patientId)
      .map((v) => Math.abs(v.startTime.getTime() - day.getTime()) / 86_400_000);
    candidate.daysFromVisit = days.length ? Math.min(...days) : null;
  }
  return candidates;
}

/**
 * Same report shared twice from the same phone key maps to the same upload,
 * so a retry never files a duplicate.
 */
export function ekoImportIdempotencyKey(apiKeyId: string, bytes: Uint8Array): string {
  const hex = createHash("sha256")
    .update(`eko-import:${apiKeyId}:`)
    .update(checksumSha256Hex(bytes))
    .digest("hex");
  // Format as a version-5-style UUID (the managed upload requires a UUID).
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16)}${hex.slice(18, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

export interface StoredEkoFile {
  id: string;
  fileName: string;
  created: boolean;
}

/**
 * Store one Eko file through the same managed path as dashboard uploads:
 * reserve, write, verify, finalize, replicate. With a patient it lands in
 * that patient's Documents; without one it is kept unfiled for the practice.
 */
export async function storeEkoFile(input: {
  practiceId: string;
  userId: string;
  apiKeyId: string;
  patientId: string | null;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<StoredEkoFile | "recovery_hold" | "unavailable"> {
  const buffer = Buffer.from(input.bytes);
  const postCommit = { replicate: null as null | (() => Promise<boolean>) };
  const result = await withTenant(db, input.practiceId, async (leaseTx) => {
    if (!(await lockPracticeForExternalSideEffects(leaseTx, input.practiceId))) {
      return "recovery_hold" as const;
    }
    const reservation = await withTenant(db, input.practiceId, (tx) =>
      reserveManagedUpload(tx, {
        practiceId: input.practiceId,
        uploadedBy: input.userId,
        idempotencyKey: ekoImportIdempotencyKey(input.apiKeyId, input.bytes),
        fileName: input.fileName,
        mimeType: input.mimeType,
        fileSizeBytes: buffer.length,
        checksumSha256: checksumSha256Hex(buffer),
        category: "documents",
        source: EKO_VET_SOURCE,
        entityType: input.patientId ? "patient" : "practice",
        entityId: input.patientId ?? input.practiceId,
        patientId: input.patientId,
      }),
    );
    if (reservation.storageStatus === "available") {
      return { id: reservation.id, fileName: reservation.fileName, created: false };
    }
    const write = await putAndVerifyManagedUpload({ reservation, body: buffer });
    if (write.status === "unavailable") return "unavailable" as const;
    if (write.status === "corrupt") {
      await withTenant(db, input.practiceId, (tx) => markManagedUploadCorrupt(tx, reservation));
      return "unavailable" as const;
    }
    if (!(await finalizeManagedUploadManifest(leaseTx, reservation, write.evidence))) {
      throw new Error("Upload reservation disappeared before finalization");
    }
    postCommit.replicate = () => queueManagedUploadReplication(reservation, write.evidence);
    return { id: reservation.id, fileName: reservation.fileName, created: true };
  });
  await postCommit.replicate?.();
  return result;
}
