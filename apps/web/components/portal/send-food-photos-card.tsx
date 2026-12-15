"use client";

import { useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2 } from "lucide-react";
import { isRetryableUploadStatus } from "@/lib/managed-upload-attempt";
import { foodPhotoFileName, shrinkFoodPhoto } from "@/lib/nutrition/food-label-photo";

type SentPhoto = { name: string; status: "sending" | "sent" | "error"; message?: string };

/**
 * Owner-facing "Send us photos of the food" card on a pet's portal page.
 * Each photo is downsized in the browser and posted to /api/portal/records
 * as a food photo: it lands in the pet's Documents and on the clinic's
 * Nutrition page, with an inbox note, so the vet can work out food type and
 * portions.
 */
export function SendFoodPhotosCard({
  petId,
  petName,
}: {
  petId: string;
  petName: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [sent, setSent] = useState<SentPhoto[]>([]);
  const sending = sent.some((photo) => photo.status === "sending");

  function update(index: number, patch: Partial<SentPhoto>) {
    setSent((prev) => prev.map((photo, i) => (i === index ? { ...photo, ...patch } : photo)));
  }

  async function sendOne(original: File, index: number) {
    let file: File;
    try {
      file = (await shrinkFoodPhoto(original, foodPhotoFileName(petName))).file;
    } catch {
      update(index, { status: "error", message: "That photo couldn't be opened. Try another." });
      return;
    }
    const idempotencyKey = crypto.randomUUID();
    const body = new FormData();
    body.append("file", file);
    body.append("patientId", petId);
    body.append("kind", "food");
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
                : "That photo didn't send. Please try again.",
          });
          return;
        }
      } catch {
        if (attempt === 2) {
          update(index, {
            status: "error",
            message: "That photo didn't send. Check your connection and try again.",
          });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }

  function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []).slice(0, 6);
    event.target.value = "";
    if (chosen.length === 0) return;
    const start = sent.length;
    setSent((prev) => [
      ...prev,
      ...chosen.map((_, i) => ({ name: `Photo ${start + i + 1}`, status: "sending" as const })),
    ]);
    chosen.forEach((file, i) => void sendOne(file, start + i));
  }

  const sentCount = sent.filter((photo) => photo.status === "sent").length;

  return (
    <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="font-semibold text-gray-900">Send us photos of {petName}&apos;s food</h2>
      <p className="text-sm text-gray-500">
        Take a photo of the food bag or can (the side that says &quot;Calorie
        Content&quot;), or of {petName}&apos;s bowl from above if you make the
        food yourself. Your veterinarian uses them to plan how much to feed.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFiles}
        className="hidden"
      />
      <label className="mt-3 block text-sm">
        <span className="mb-1 block font-medium text-gray-700">
          Anything we should know? (optional)
        </span>
        <input
          type="text"
          value={note}
          maxLength={500}
          onChange={(event) => setNote(event.target.value)}
          placeholder="For example: 1 cup twice a day, plus chicken on top"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none"
        />
      </label>
      <button
        type="button"
        disabled={sending}
        onClick={() => inputRef.current?.click()}
        className="mt-3 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/90 disabled:opacity-60"
      >
        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
        {sending ? "Sending…" : "Take or choose food photos"}
      </button>

      {sent.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {sent.map((photo, index) => (
            <li key={`${photo.name}-${index}`} className="text-sm">
              <div className="flex items-center gap-2">
                {photo.status === "sending" && (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-gray-400" />
                )}
                {photo.status === "sent" && (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                )}
                {photo.status === "error" && (
                  <span className="h-4 w-4 shrink-0 text-center font-bold text-red-500">!</span>
                )}
                <span className="text-gray-700">{photo.name}</span>
              </div>
              {photo.message && <p className="ml-6 text-xs text-red-600">{photo.message}</p>}
            </li>
          ))}
        </ul>
      )}
      {sentCount > 0 && !sending && (
        <p className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          Thank you. The clinic has {sentCount === 1 ? "your photo" : `your ${sentCount} photos`}.
        </p>
      )}
    </div>
  );
}
