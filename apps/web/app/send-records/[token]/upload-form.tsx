"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Loader2, Upload, XCircle } from "lucide-react";

type Row = {
  key: string;
  name: string;
  state: "waiting" | "uploading" | "done" | "failed";
  error?: string;
};

/** Pick one or more files; each uploads on its own, with its own retry id. */
export function RecordsUploadForm({
  token,
  accept,
  maxMb,
  alreadyUploaded,
}: {
  token: string;
  accept: string;
  maxMb: number;
  alreadyUploaded: string[];
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const filesRef = useRef(new Map<string, File>());

  function update(key: string, patch: Partial<Row>) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  }

  async function uploadOne(key: string) {
    const file = filesRef.current.get(key);
    if (!file) return;
    update(key, { state: "uploading", error: undefined });
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch(
        `/api/send-records/${encodeURIComponent(token)}`,
        { method: "POST", headers: { "Idempotency-Key": key }, body },
      );
      if (response.ok) {
        update(key, { state: "done" });
        return;
      }
      const detail = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      update(key, {
        state: "failed",
        error: detail?.error ?? "Upload failed. Please try again.",
      });
    } catch {
      update(key, {
        state: "failed",
        error: "Connection lost. Please try again.",
      });
    }
  }

  async function handleChosen(list: FileList | null) {
    if (!list || list.length === 0 || busy) return;
    const added: Row[] = [];
    for (const file of Array.from(list)) {
      const key = crypto.randomUUID();
      filesRef.current.set(key, file);
      added.push({ key, name: file.name, state: "waiting" });
    }
    setRows((current) => [...current, ...added]);
    if (inputRef.current) inputRef.current.value = "";
    setBusy(true);
    for (const row of added) await uploadOne(row.key);
    setBusy(false);
  }

  return (
    <div className="mt-6">
      <h2 className="text-sm font-semibold text-gray-900">Upload records</h2>
      <p className="mt-1 text-xs text-gray-500">
        PDF, JPG, PNG, WebP, DICOM (.dcm), or ZIP, up to {maxMb} MB each. You
        can choose several files at once.
      </p>
      <label className="mt-3 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-teal-600/40 bg-teal-50/40 px-4 py-6 text-sm font-medium text-teal-800 hover:bg-teal-50">
        <Upload className="h-6 w-6" aria-hidden="true" />
        {busy ? "Uploading..." : "Choose files to upload"}
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={accept}
          disabled={busy}
          className="sr-only"
          onChange={(event) => void handleChosen(event.target.files)}
        />
      </label>

      {rows.length > 0 || alreadyUploaded.length > 0 ? (
        <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200 text-sm">
          {alreadyUploaded.map((name, index) => (
            <li key={`prev-${index}`} className="flex items-center gap-2 px-4 py-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
              <span className="truncate">{name}</span>
              <span className="ml-auto shrink-0 text-xs text-gray-500">Received</span>
            </li>
          ))}
          {rows.map((row) => (
            <li key={row.key} className="flex items-center gap-2 px-4 py-2">
              {row.state === "done" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-600" aria-hidden="true" />
              ) : row.state === "failed" ? (
                <XCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              ) : (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gray-400" aria-hidden="true" />
              )}
              <span className="min-w-0">
                <span className="block truncate">{row.name}</span>
                {row.error ? (
                  <span className="block text-xs text-red-700">{row.error}</span>
                ) : null}
              </span>
              <span className="ml-auto shrink-0 text-xs text-gray-500">
                {row.state === "done" ? (
                  "Received"
                ) : row.state === "failed" ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void uploadOne(row.key)}
                    className="font-medium text-teal-700 underline"
                  >
                    Try again
                  </button>
                ) : row.state === "uploading" ? (
                  "Uploading..."
                ) : (
                  "Waiting"
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {rows.some((row) => row.state === "done") && !busy ? (
        <p className="mt-3 text-sm text-teal-800">
          Thank you. The clinic has been notified. You can add more files any
          time until the link expires.
        </p>
      ) : null}
    </div>
  );
}
