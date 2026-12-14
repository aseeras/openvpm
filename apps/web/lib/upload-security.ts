export const ALLOWED_UPLOAD_MIME_TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  // X-ray and other imaging files exported from another clinic's system.
  "application/dicom": ".dcm",
  // A zipped imaging study (for example a DICOM folder copied off a CD).
  "application/zip": ".zip",
  // Heart and lung sound recordings, for example from a digital stethoscope.
  "audio/wav": ".wav",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
} as const;

export type AllowedUploadMimeType = keyof typeof ALLOWED_UPLOAD_MIME_TYPES;
export const ALLOWED_IMAGE_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedImageUploadMimeType =
  (typeof ALLOWED_IMAGE_UPLOAD_MIME_TYPES)[number];

/**
 * File types accepted for patient documents (outside records, lab reports,
 * X-ray files). Imaging and archive files are stored for download only;
 * they are never rendered inline.
 */
export const PATIENT_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/dicom",
  "application/zip",
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
] as const;

/** Sound recordings (heart or lung sounds) a clinician can play back. */
export const AUDIO_UPLOAD_MIME_TYPES = [
  "audio/wav",
  "audio/mpeg",
  "audio/mp4",
] as const;

export function isAudioUploadMimeType(mimeType: string | null | undefined): boolean {
  return (AUDIO_UPLOAD_MIME_TYPES as readonly string[]).includes(mimeType ?? "");
}

/** What a pet owner may send through the client portal (no archives). */
export const PORTAL_RECORD_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/dicom",
] as const;

/** `accept` attribute for patient-document pickers. */
export const PATIENT_DOCUMENT_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp,.dcm,.dicom,application/dicom,.zip,application/zip,.wav,.mp3,.m4a,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/x-m4a";
/** `accept` attribute for the portal records picker. */
export const PORTAL_RECORD_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp,.dcm,.dicom,application/dicom";

const GENERIC_DECLARED_MIME_TYPES = new Set(["", "application/octet-stream"]);

/** Browser and OS spellings of the audio types we store. */
const AUDIO_MIME_ALIASES: Record<string, string> = {
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/mp3": "audio/mpeg",
  "audio/x-mp3": "audio/mpeg",
  "audio/mpeg3": "audio/mpeg",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
};

/**
 * Browsers label DICOM and ZIP files inconsistently: DICOM usually arrives
 * with no type at all (and files copied off an imaging CD often have no
 * extension), and Windows reports ZIPs as application/x-zip-compressed.
 * Map those to the canonical type so the byte-signature check can decide.
 * Pass the file bytes on the server to recognise extensionless DICOM.
 */
export function normalizeUploadMimeType(
  declaredMimeType: string,
  fileName: string,
  bytes?: Uint8Array,
): string {
  const declared = declaredMimeType.trim().toLowerCase();
  if (isAllowedUploadMimeType(declared)) return declared;
  if (
    declared === "application/x-zip-compressed" ||
    declared === "application/x-zip"
  ) {
    return "application/zip";
  }
  const audioAlias = AUDIO_MIME_ALIASES[declared];
  if (audioAlias) return audioAlias;
  if (!GENERIC_DECLARED_MIME_TYPES.has(declared)) return declaredMimeType;

  const name = fileName.trim().toLowerCase();
  if (name.endsWith(".dcm") || name.endsWith(".dicom")) {
    return "application/dicom";
  }
  if (name.endsWith(".zip")) return "application/zip";
  if (name.endsWith(".wav")) return "audio/wav";
  if (name.endsWith(".mp3")) return "audio/mpeg";
  if (name.endsWith(".m4a")) return "audio/mp4";
  if (bytes && detectUploadMimeType(bytes) === "application/dicom") {
    return "application/dicom";
  }
  return declaredMimeType;
}

export const ALLOWED_UPLOAD_CATEGORIES = [
  "patient-photos",
  "documents",
  "lab-results",
  "branding",
  "consents",
] as const;

export type AllowedUploadCategory = (typeof ALLOWED_UPLOAD_CATEGORIES)[number];

export function isAllowedUploadMimeType(
  mimeType: string
): mimeType is AllowedUploadMimeType {
  return Object.prototype.hasOwnProperty.call(
    ALLOWED_UPLOAD_MIME_TYPES,
    mimeType
  );
}

export function isAllowedImageUploadMimeType(
  mimeType: string
): mimeType is AllowedImageUploadMimeType {
  return (ALLOWED_IMAGE_UPLOAD_MIME_TYPES as readonly string[]).includes(
    mimeType
  );
}

export function isAllowedUploadCategory(
  category: string
): category is AllowedUploadCategory {
  return (ALLOWED_UPLOAD_CATEGORIES as readonly string[]).includes(category);
}

export function detectUploadMimeType(
  bytes: Uint8Array
): AllowedUploadMimeType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  // DICOM Part 10: a 128-byte preamble followed by the "DICM" prefix.
  if (
    bytes.length >= 132 &&
    bytes[128] === 0x44 &&
    bytes[129] === 0x49 &&
    bytes[130] === 0x43 &&
    bytes[131] === 0x4d
  ) {
    return "application/dicom";
  }

  // ZIP local file header. Empty archives (PK\x05\x06) are not useful.
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  ) {
    return "application/zip";
  }

  // WAV: a RIFF container whose form type is WAVE.
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return "audio/wav";
  }

  // MP3: an ID3 tag, or an MPEG audio frame sync with a valid layer.
  if (
    bytes.length >= 3 &&
    bytes[0] === 0x49 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x33
  ) {
    return "audio/mpeg";
  }
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1]! & 0xe0) === 0xe0 &&
    (bytes[1]! & 0x06) !== 0
  ) {
    return "audio/mpeg";
  }

  // M4A: an ISO media file ("ftyp" box) with an audio-capable brand.
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (M4A_BRANDS.has(brand)) return "audio/mp4";
  }

  return null;
}

/** ftyp major brands that phones and recorders use for AAC audio files. */
const M4A_BRANDS = new Set(["M4A ", "M4B ", "mp42", "mp41", "isom", "iso2", "dash"]);

export function uploadBytesMatchMimeType(
  declaredMimeType: string,
  bytes: Uint8Array
): declaredMimeType is AllowedUploadMimeType {
  return (
    isAllowedUploadMimeType(declaredMimeType) &&
    detectUploadMimeType(bytes) === declaredMimeType
  );
}

export function filenameFromObjectKey(key: string): string {
  return key.split("/").filter(Boolean).at(-1) ?? "download";
}

export function safeHeaderFilename(filename: string): string {
  const cleaned = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 180);
  return cleaned || "download";
}

export function contentDispositionForFile({
  filename,
  contentType,
  isPublic,
}: {
  filename: string;
  contentType?: string;
  isPublic: boolean;
}): string {
  const disposition =
    isPublic || contentType?.toLowerCase().startsWith("image/")
      ? "inline"
      : "attachment";
  return `${disposition}; filename="${safeHeaderFilename(filename)}"`;
}

/**
 * Short clinical videos (for example a 30-second gait video). Kept apart from
 * ALLOWED_UPLOAD_MIME_TYPES so only the surfaces that ask for a video accept
 * one.
 */
export const VIDEO_UPLOAD_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
] as const;
export type VideoUploadMimeType = (typeof VIDEO_UPLOAD_MIME_TYPES)[number];

export function isVideoUploadMimeType(
  mimeType: string | null | undefined,
): mimeType is VideoUploadMimeType {
  return (VIDEO_UPLOAD_MIME_TYPES as readonly string[]).includes(mimeType ?? "");
}

/**
 * Browsers label recordings with codec parameters ("video/webm;codecs=vp8")
 * or older names ("video/x-m4v"). Returns the canonical type, or the input
 * lowercased when it is not a video we store.
 */
export function normalizeVideoMimeType(declaredMimeType: string, fileName: string): string {
  const base = declaredMimeType.split(";")[0]!.trim().toLowerCase();
  if (isVideoUploadMimeType(base)) return base;
  if (base === "video/x-m4v") return "video/mp4";
  if (base === "" || base === "application/octet-stream") {
    const name = fileName.trim().toLowerCase();
    if (name.endsWith(".mp4") || name.endsWith(".m4v")) return "video/mp4";
    if (name.endsWith(".mov")) return "video/quicktime";
    if (name.endsWith(".webm")) return "video/webm";
  }
  return base;
}

/** Container read from the first bytes: ISO media (MP4/MOV) or WebM. */
export function detectVideoMimeType(bytes: Uint8Array): VideoUploadMimeType | null {
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }
  // WebM: an EBML header whose DocType is "webm".
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    const head = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 64)));
    return head.includes("webm") ? "video/webm" : null;
  }
  return null;
}

/**
 * MP4 and QuickTime share one container format and phones mix the labels,
 * so either label is accepted for either ISO media file.
 */
export function videoBytesMatchMimeType(
  mimeType: string,
  bytes: Uint8Array,
): mimeType is VideoUploadMimeType {
  if (!isVideoUploadMimeType(mimeType)) return false;
  const detected = detectVideoMimeType(bytes);
  if (!detected) return false;
  if (mimeType === "video/webm" || detected === "video/webm") {
    return mimeType === detected;
  }
  return true;
}
