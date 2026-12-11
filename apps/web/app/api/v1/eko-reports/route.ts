import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@openpims/db/client";
import { patients, users } from "@openpims/db";
import { authenticateApiKey, EKO_IMPORT_SCOPE } from "@/lib/api-auth";
import { withSystem, withTenant } from "@/lib/tenant-db";
import { readRequestBytesWithLimit } from "@/lib/request-body";
import {
  PATIENT_DOCUMENT_MAX_BYTES,
  PATIENT_DOCUMENT_MAX_MB,
} from "@/lib/upload-limits";
import {
  normalizeUploadMimeType,
  uploadBytesMatchMimeType,
} from "@/lib/upload-security";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import { recordUsage } from "@/lib/billing/usage";
import { rateLimit } from "@/lib/rate-limit";
import { readEkoReport } from "@/lib/ai/eko-report-read";
import { ManagedUploadConflictError } from "@/lib/managed-file-upload";
import {
  loadMatchCandidates,
  matchEkoReport,
  storeEkoFile,
  type MatchResult,
} from "@/lib/cardiology/eko-auto-import";
import type { EkoReportFindings } from "@/lib/records/eko-report";

export const dynamic = "force-dynamic";

/** One exam's share: the PDF plus a few sound files or images. */
const MAX_FILES = 8;
const EKO_TYPES = new Set([
  "application/pdf",
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
  "image/jpeg",
  "image/png",
]);
const CLINICAL_ROLES = new Set(["admin", "veterinarian", "technician"]);

function reply(message: string, status: number, extra: Record<string, unknown> = {}) {
  // `message` is what the phone shortcut shows; keep it short and plain.
  return NextResponse.json({ message, ...extra }, { status });
}

/**
 * POST /api/v1/eko-reports
 *
 * Receives what the Eko Vet+ app shares (PDF report, heart sound files,
 * images) from a staff member's phone shortcut, authenticated with their
 * personal import key. The PDF is read to find the pet and owner names; the
 * files are filed to the one matching patient, or kept unfiled for staff to
 * assign. Findings are never written to the chart here.
 */
export async function POST(req: Request) {
  const auth = await authenticateApiKey(req, EKO_IMPORT_SCOPE);
  if (!auth.ok) return auth.response;
  const { practiceId, apiKeyId, userId } = auth.ctx;
  if (!userId) {
    return reply("Use a personal Eko import key from Set up iPhone sharing.", 403);
  }
  const [user] = await withSystem(db, (tx) =>
    tx
      .select({ role: users.role })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.practiceId, practiceId), isNull(users.deletedAt)))
      .limit(1),
  );
  if (!user || !CLINICAL_ROLES.has(user.role)) {
    return reply("This import key's staff account is no longer active.", 403);
  }

  const limit = await rateLimit({
    key: `eko-auto-import:${apiKeyId}`,
    limit: 20,
    windowMs: 10 * 60_000,
  });
  if (!limit.success) return reply("Too many imports. Wait a few minutes.", 429);

  const body = await readRequestBytesWithLimit(req, MAX_FILES * PATIENT_DOCUMENT_MAX_BYTES + 1024 * 1024);
  if (!body.ok) return reply("The files are too large to send together.", 413);
  let form: FormData;
  try {
    const copy = new ArrayBuffer(body.bytes.byteLength);
    new Uint8Array(copy).set(body.bytes);
    form = await new Request(req.url, { method: "POST", headers: req.headers, body: copy }).formData();
  } catch {
    return reply("Send the files as a form upload.", 400);
  }

  const uploads: Array<{ fileName: string; mimeType: string; bytes: Uint8Array }> = [];
  for (const value of form.getAll("file")) {
    if (!(value instanceof File)) continue;
    const bytes = new Uint8Array(await value.arrayBuffer());
    const fileName = (value.name || "eko-report").slice(0, 255);
    const mimeType = normalizeUploadMimeType(value.type, fileName, bytes);
    if (bytes.length === 0) continue;
    if (bytes.length > PATIENT_DOCUMENT_MAX_BYTES) {
      return reply(`${fileName} is over ${PATIENT_DOCUMENT_MAX_MB} MB.`, 400);
    }
    if (!EKO_TYPES.has(mimeType) || !uploadBytesMatchMimeType(mimeType, bytes)) {
      return reply(`${fileName} is not a PDF, sound file, or image.`, 400);
    }
    uploads.push({ fileName, mimeType, bytes });
  }
  if (uploads.length === 0) return reply("No files were shared.", 400);
  if (uploads.length > MAX_FILES) return reply(`Share up to ${MAX_FILES} files at a time.`, 400);

  // Read the first PDF to learn whose report it is.
  const pdf = uploads.find((u) => u.mimeType === "application/pdf");
  let findings: EkoReportFindings | null = null;
  let match: MatchResult = {
    kind: "unmatched",
    reason: pdf ? "The report could not be read." : "No PDF report was shared.",
  };
  if (pdf) {
    const aiAccess = await withSystem(db, (tx) => readHostedAiAccess(tx, practiceId));
    if (aiAccess?.allowed) {
      try {
        findings = await readEkoReport(pdf.bytes);
        await recordUsage({ practiceId, kind: "ai_run" });
      } catch {
        findings = null;
      }
    }
    if (findings) {
      const candidates = findings.patientNameOnReport
        ? await withTenant(db, practiceId, (tx) =>
            loadMatchCandidates(tx, practiceId, findings!.patientNameOnReport!, findings!.recordedOn),
          )
        : [];
      match = matchEkoReport(
        { petName: findings.patientNameOnReport, ownerName: findings.ownerNameOnReport ?? null },
        candidates,
      );
    }
  }

  const patientId = match.kind === "matched" ? match.patientId : null;
  let stored = 0;
  try {
    for (const upload of uploads) {
      const result = await storeEkoFile({ practiceId, userId, apiKeyId, patientId, ...upload });
      if (result === "recovery_hold") {
        return reply("The clinic's records are paused for a data review. Try later.", 423);
      }
      if (result === "unavailable") {
        return reply("Storage is busy. Share the report again in a minute.", 503);
      }
      stored += 1;
    }
  } catch (error) {
    if (error instanceof ManagedUploadConflictError) {
      return reply("This report was already imported.", 200, { status: "duplicate" });
    }
    console.error("[eko-import] store failed");
    return reply("Import failed. Share the report again.", 500);
  }

  const origin = new URL(req.url).origin;
  if (patientId) {
    const [patient] = await withTenant(db, practiceId, (tx) =>
      tx
        .select({ name: patients.name })
        .from(patients)
        .where(and(eq(patients.id, patientId), eq(patients.practiceId, practiceId)))
        .limit(1),
    );
    return reply(
      `Filed ${stored} file${stored === 1 ? "" : "s"} to ${patient?.name ?? "the patient"}. A vet reviews the findings in Documents.`,
      201,
      { status: "filed", patientId, url: `${origin}/patients/${patientId}` },
    );
  }
  return reply(
    `Saved, but not filed: ${match.reason} Choose the patient in Unfiled Eko reports.`,
    202,
    { status: "unfiled", url: `${origin}/eko-reports` },
  );
}
