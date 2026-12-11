export const ALLOWED_UPLOAD_MIME_TYPES = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  // X-ray and other imaging files exported from another clinic's system.
  "application/dicom": ".dcm",
  // A zipped imaging study (for example a DICOM folder copied off a CD).
  "application/zip": ".zip",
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
] as const;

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
  "application/pdf,image/jpeg,image/png,image/webp,.dcm,.dicom,application/dicom,.zip,application/zip";
/** `accept` attribute for the portal records picker. */
export const PORTAL_RECORD_ACCEPT =
  "application/pdf,image/jpeg,image/png,image/webp,.dcm,.dicom,application/dicom";

const GENERIC_DECLARED_MIME_TYPES = new Set(["", "application/octet-stream"]);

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
  if (!GENERIC_DECLARED_MIME_TYPES.has(declared)) return declaredMimeType;

  const name = fileName.trim().toLowerCase();
  if (name.endsWith(".dcm") || name.endsWith(".dicom")) {
    return "application/dicom";
  }
  if (name.endsWith(".zip")) return "application/zip";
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

  return null;
}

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
