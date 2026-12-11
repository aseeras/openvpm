/**
 * Patient files land in one `files` table differentiated by `category`
 * (where the upload came from) and mime type. These helpers are the single
 * source of truth for sorting that bucket into what the UI treats as
 * photos, signed consents, and other documents.
 */

/** Category written by QR capture uploads and patient photo uploads. */
export const PATIENT_PHOTO_CATEGORY = "patient-photos";
/** Category written when a consent request is signed (signed PDF). */
export const CONSENT_FILE_CATEGORY = "consents";

export type PatientFileKind = "photo" | "consent" | "document";

export function patientFileKind(file: {
  category: string | null;
  mimeType: string | null;
}): PatientFileKind {
  if (file.category === CONSENT_FILE_CATEGORY) return "consent";
  // Scanned records remain documents, even when supplied as an image.
  if (file.category === "documents" || file.category === "lab-results") {
    return "document";
  }
  if (file.mimeType?.startsWith("image/")) return "photo";
  return "document";
}

/** Human label for a file row: signed consents show what was signed. */
export function patientFileLabel(file: {
  category: string | null;
  mimeType: string | null;
  fileName: string;
  consentTitle?: string | null;
}): string {
  if (patientFileKind(file) === "consent" && file.consentTitle) {
    return file.consentTitle;
  }
  return file.fileName;
}

/** Source prefix for records a pet owner sent through the client portal. */
export const PORTAL_RECORD_SOURCE_PREFIX = "portal:";
/** Source prefix for files sent from a phone through a QR capture link. */
export const CAPTURE_SOURCE_PREFIX = "capture:";

/** Imaging and archive files download; there is no in-browser viewer. */
export function patientFileIsDownloadOnly(file: {
  mimeType: string | null;
}): boolean {
  return (
    file.mimeType === "application/dicom" || file.mimeType === "application/zip"
  );
}

/** Short description under a non-photo file: what it is and who sent it. */
export function patientFileDescription(file: {
  category: string | null;
  mimeType: string | null;
  source?: string | null;
  consentSignerName?: string | null;
}): string {
  if (patientFileKind(file) === "consent") {
    return `Signed consent${
      file.consentSignerName ? ` · Signed by ${file.consentSignerName}` : ""
    }`;
  }
  let what: string;
  if (file.mimeType === "application/dicom") what = "X-ray / imaging file (DICOM)";
  else if (file.mimeType === "application/zip") what = "Imaging study (ZIP)";
  else if (file.category === "lab-results") what = "Lab report";
  else if (file.category === "documents") what = "External record";
  else what = "Document";

  if (file.source?.startsWith(PORTAL_RECORD_SOURCE_PREFIX)) {
    return `${what} · Sent by owner in the portal`;
  }
  if (file.source?.startsWith(CAPTURE_SOURCE_PREFIX) && file.category === "documents") {
    return `${what} · Phone capture`;
  }
  return what;
}
