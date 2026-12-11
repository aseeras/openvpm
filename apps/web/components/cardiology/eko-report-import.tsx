"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { HeartPulse, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { CLIENT_UPLOAD_TIMEOUT_MS, fetchWithClientTimeout } from "@/lib/client-fetch";
import { PATIENT_DOCUMENT_MAX_BYTES, PATIENT_DOCUMENT_MAX_MB } from "@/lib/upload-limits";
import { normalizeUploadMimeType } from "@/lib/upload-security";
import { EKO_VET_SOURCE } from "@/lib/records/file-kinds";
import { EkoFindingsReview } from "./eko-findings-review";

const EKO_ACCEPT =
  "application/pdf,.pdf,.wav,.mp3,.m4a,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/x-m4a,image/jpeg,image/png";
const EKO_TYPES = new Set([
  "application/pdf",
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
  "image/jpeg",
  "image/png",
]);

/**
 * Import what the Eko Vet+ app shares for one exam: the PDF report, the heart
 * sound recordings, and any murmur images. Everything is saved to the
 * patient's Documents; the PDF is then read with AI for review.
 */
export function EkoReportImport({ patientId }: { patientId: string }) {
  const { data: session } = useSession();
  const utils = trpc.useUtils();
  const inputRef = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<{ id: string; fileName: string } | null>(null);

  const role = session?.user?.role;
  // Clinical roles only: technicians import and check, veterinarians save.
  if (role !== "admin" && role !== "veterinarian" && role !== "technician") return null;
  const canSave = role === "admin" || role === "veterinarian";

  async function upload() {
    if (chosen.length === 0 || uploading) return;
    for (const file of chosen) {
      const type = normalizeUploadMimeType(file.type, file.name);
      if (!EKO_TYPES.has(type) || file.size === 0 || file.size > PATIENT_DOCUMENT_MAX_BYTES) {
        setError(
          `${file.name}: choose the Eko PDF report, WAV/MP3/M4A sound files, or JPG/PNG images, each up to ${PATIENT_DOCUMENT_MAX_MB} MB.`,
        );
        return;
      }
    }
    setUploading(true);
    setError(null);
    let firstPdf: { id: string; fileName: string } | null = null;
    let done = 0;
    try {
      for (const file of chosen) {
        const body = new FormData();
        body.append("file", file);
        body.append("category", "documents");
        body.append("source", EKO_VET_SOURCE);
        body.append("patientId", patientId);
        const response = await fetchWithClientTimeout(
          "/api/upload",
          { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body },
          CLIENT_UPLOAD_TIMEOUT_MS,
        );
        const json = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!response.ok || !json.id) {
          throw new Error(`${file.name}: ${json.error ?? "upload failed"}`);
        }
        done += 1;
        if (!firstPdf && normalizeUploadMimeType(file.type, file.name) === "application/pdf") {
          firstPdf = { id: json.id, fileName: file.name };
        }
      }
      toast.success(done === 1 ? "Eko file saved to Documents" : `${done} Eko files saved to Documents`);
      setChosen([]);
      if (inputRef.current) inputRef.current.value = "";
      if (firstPdf) setReport(firstPdf);
    } catch (e) {
      setError(
        `${e instanceof Error ? e.message : "Upload failed"}.${done > 0 ? ` ${done} file(s) were saved before this one.` : ""}`,
      );
    } finally {
      setUploading(false);
      void utils.records.listPatientFiles.invalidate({ patientId });
    }
  }

  return (
    <div className="rounded-lg border border-border bg-card p-4" data-testid="eko-import">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <HeartPulse className="h-4 w-4 text-rose-500" />
        Import Eko Vet+ stethoscope report
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">
        In the Eko Vet+ app, share the exam&apos;s PDF report and heart sound
        recordings (save them to Files on a phone), then pick them all here.
        The sounds play in the chart, and AI reads the report so you can check
        the findings before they go into Vitals.{" "}
        <Link href="/eko-reports" className="text-primary hover:underline">
          Set up one-tap sharing from the iPhone
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 space-y-1 text-xs font-medium">
          <span className="block">Report, sounds, and images</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={EKO_ACCEPT}
            disabled={uploading}
            className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-2"
            onChange={(event) => {
              setChosen(Array.from(event.target.files ?? []));
              setError(null);
            }}
          />
        </label>
        <Button type="button" size="sm" onClick={() => void upload()} disabled={chosen.length === 0 || uploading}>
          {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
          {uploading ? "Importing…" : "Import"}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {report && (
        <div className="mt-4 rounded-md border border-border bg-background p-3">
          <EkoFindingsReview
            key={report.id}
            patientId={patientId}
            fileId={report.id}
            fileName={report.fileName}
            canSave={canSave}
          />
        </div>
      )}
    </div>
  );
}
