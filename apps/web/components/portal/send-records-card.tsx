"use client";

import { useRef, useState } from "react";
import { CheckCircle2, FileUp, Loader2 } from "lucide-react";
import {
  PATIENT_DOCUMENT_MAX_BYTES,
  PATIENT_DOCUMENT_MAX_MB,
} from "@/lib/upload-limits";
import {
  normalizeUploadMimeType,
  PORTAL_RECORD_ACCEPT,
  PORTAL_RECORD_MIME_TYPES,
} from "@/lib/upload-security";
import { isRetryableUploadStatus } from "@/lib/managed-upload-attempt";

type SentFile = { name: string; status: "sending" | "sent" | "error"; message?: string };

/**
 * Owner-facing "Send us records" card on a pet's portal page. Each chosen
 * file is posted to /api/portal/records and lands in the pet's Documents
 * at the clinic, with an inbox note for the front desk.
 */
export function SendRecordsCard({
  petId,
  petName,
}: {
  petId: string;
  petName: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<SentFile[]>([]);
  const sending = sent.some((file) => file.status === "sending");

  function update(index: number, patch: Partial<SentFile>) {
    setSent((prev) => prev.map((file, i) => (i === index ? { ...file, ...patch } : file)));
  }

  async function sendOne(file: File, index: number) {
    const mimeType = normalizeUploadMimeType(file.type, file.name);
    const typeOk =
      mimeType === "" ||
      (PORTAL_RECORD_MIME_TYPES as readonly string[]).includes(mimeType);
    if (!typeOk || file.size === 0 || file.size > PATIENT_DOCUMENT_MAX_BYTES) {
      update(index, {
        status: "error",
        message: `Send a PDF, a photo, or an X-ray file (.dcm), up to ${PATIENT_DOCUMENT_MAX_MB} MB.`,
      });
      return;
    }
    const idempotencyKey = crypto.randomUUID();
    const body = new FormData();
    body.append("file", file);
    body.append("patientId", petId);
    if (note.trim()) body.append("note", note.trim());

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetch("/api/portal/records", {
          method: "POST",
          headers: { "Idempotency-Key": idempotencyKey },
          body,
          credentials: "same-origin",
        });
        if (response.ok) {
          update(index, { status: "sent" });
          return;
        }
        if (!isRetryableUploadStatus(response.status) || attempt === 2) {
          const detail = await response.json().catch(() => null);
          update(index, {
            status: "error",
            message:
              typeof detail?.error === "string"
                ? detail.error
                : "That file didn't send. Please try again.",
          });
          return;
        }
      } catch {
        if (attempt === 2) {
          update(index, {
            status: "error",
            message: "That file didn't send. Check your connection and try again.",
          });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }

  function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (chosen.length === 0) return;
    const start = sent.length;
    setSent((prev) => [
      ...prev,
      ...chosen.map((file) => ({ name: file.name, status: "sending" as const })),
    ]);
    chosen.forEach((file, i) => void sendOne(file, start + i));
  }

  const sentCount = sent.filter((file) => file.status === "sent").length;

  return (
    <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">Send us records or X-rays</h2>
          <p className="text-sm text-gray-500">
            Have records from another vet? Send them here and they go straight
            to {petName}&apos;s chart.
          </p>
        </div>
        {!open && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-primary/90"
          >
            <FileUp className="h-4 w-4" />
            Send records
          </button>
        )}
      </div>

      {open && (
        <div className="mt-4 space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-700">
              Anything we should know? (optional)
            </span>
            <input
              type="text"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
              placeholder="For example: X-rays from our old vet, March 2025"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
            />
          </label>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={PORTAL_RECORD_ACCEPT}
            onChange={handleFiles}
            className="hidden"
          />
          <button
            type="button"
            disabled={sending}
            onClick={() => inputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary/40 bg-primary/5 px-4 py-6 text-sm font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
          >
            {sending ? <Loader2 className="h-5 w-5 animate-spin" /> : <FileUp className="h-5 w-5" />}
            {sending ? "Sending…" : "Choose files or take a photo"}
          </button>
          <p className="text-xs text-gray-500">
            PDFs, photos of paper records, or X-ray files (.dcm). Up to{" "}
            {PATIENT_DOCUMENT_MAX_MB} MB each. Your vet can also email records
            to the clinic directly.
          </p>

          {sent.length > 0 && (
            <ul className="space-y-1.5">
              {sent.map((file, index) => (
                <li key={`${file.name}-${index}`} className="text-sm">
                  <div className="flex items-center gap-2">
                    {file.status === "sending" && (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gray-400" />
                    )}
                    {file.status === "sent" && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    )}
                    {file.status === "error" && (
                      <span className="h-4 w-4 shrink-0 text-center font-bold text-red-500">!</span>
                    )}
                    <span className="min-w-0 truncate text-gray-700">{file.name}</span>
                  </div>
                  {file.message && (
                    <p className="ml-6 text-xs text-red-600">{file.message}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {sentCount > 0 && !sending && (
            <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
              Thank you. The clinic has {sentCount === 1 ? "your file" : `your ${sentCount} files`}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
