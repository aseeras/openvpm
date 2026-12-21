import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@openpims/db/client";
import { communications } from "@openpims/db";
import { withSystem } from "@/lib/tenant-db";
import { PATIENT_DOCUMENT_MAX_BYTES } from "@/lib/upload-limits";
import { textedFileSource } from "@/lib/records/file-kinds";
import { storeExternalRecordFile } from "@/lib/records/store-external-record";

/** Shown until the attachments are saved; replaced once they are. */
export const TEXTED_MEDIA_PENDING_TEXT =
  "(Sent a photo or attachment. Open it in Quo.)";
export const TEXTED_MEDIA_SAVED_TEXT = "(Sent a photo or file.)";

const MAX_MEDIA_PER_MESSAGE = 10;
const FETCH_TIMEOUT_MS = 20_000;

export type TextedMedia = { url: string; type: string | null };

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/dicom": "dcm",
};

/**
 * Attachment links from a Quo message: https only, and never a bare IP or
 * local host, so a forged or odd payload cannot point the server inward.
 */
export function textedMediaFromQuo(value: unknown): TextedMedia[] {
  if (!Array.isArray(value)) return [];
  const media: TextedMedia[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const raw = typeof record.url === "string" ? record.url.trim() : "";
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^[\d.]+$/.test(host) ||
      host.includes(":") ||
      url.username ||
      url.password
    ) {
      continue;
    }
    const type =
      typeof record.type === "string" && record.type.trim()
        ? record.type.trim().toLowerCase()
        : null;
    media.push({ url: url.toString(), type });
    if (media.length >= MAX_MEDIA_PER_MESSAGE) break;
  }
  return media;
}

/** Stable per attachment, so a re-delivered webhook saves nothing twice. */
export function textedMediaIdempotencyKey(
  providerMessageId: string,
  index: number,
): string {
  const hex = createHash("sha256")
    .update(`openvpm:quo-media:v1:${providerMessageId}:${index}`)
    .digest("hex");
  // Shape it as a version 4 UUID, as the files manifest requires.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `${((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

async function download(
  url: string,
): Promise<{ bytes: Uint8Array; type: string } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
    });
    if (!response.ok || !response.body) return null;
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > PATIENT_DOCUMENT_MAX_BYTES) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > PATIENT_DOCUMENT_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return {
      bytes,
      type: (response.headers.get("content-type") ?? "").split(";")[0]!.trim(),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Save the photos and files a client texted to the clinic, so staff can add
 * them to the right pet's chart from the Inbox. Runs after the webhook has
 * answered; failures leave the "open it in Quo" text in place.
 */
export async function saveTextedMedia(input: {
  dedupeKey: string;
  providerMessageId: string;
  media: TextedMedia[];
}): Promise<{ saved: number }> {
  const [message] = await withSystem(db, (tx) =>
    tx
      .select({
        id: communications.id,
        practiceId: communications.practiceId,
        content: communications.content,
        createdAt: communications.createdAt,
      })
      .from(communications)
      .where(
        and(
          eq(communications.dedupeKey, input.dedupeKey),
          isNull(communications.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!message) return { saved: 0 };

  const day = (message.createdAt ?? new Date()).toISOString().slice(0, 10);
  let saved = 0;
  for (const [index, item] of input.media.entries()) {
    const fetched = await download(item.url);
    if (!fetched) continue;
    const declaredType = item.type ?? fetched.type;
    const extension = EXTENSIONS[declaredType] ?? "bin";
    const stored = await storeExternalRecordFile({
      practiceId: message.practiceId,
      idempotencyKey: textedMediaIdempotencyKey(input.providerMessageId, index),
      fileName: `Texted ${declaredType.startsWith("image/") ? "photo" : "file"} ${day} ${index + 1}.${extension}`,
      bytes: fetched.bytes,
      declaredMimeType: declaredType,
      source: textedFileSource(message.id),
      target: { kind: "communication", communicationId: message.id },
    }).catch(() => null);
    if (stored?.status === "stored") saved += 1;
  }

  if (saved > 0 && message.content === TEXTED_MEDIA_PENDING_TEXT) {
    await withSystem(db, (tx) =>
      tx
        .update(communications)
        .set({ content: TEXTED_MEDIA_SAVED_TEXT, updatedAt: new Date() })
        .where(eq(communications.id, message.id)),
    );
  }
  console.log("[quo] texted media", {
    attachments: input.media.length,
    saved,
  });
  return { saved };
}
