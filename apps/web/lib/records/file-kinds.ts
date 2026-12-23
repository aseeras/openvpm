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
/** documentType for photos of a pet's food (or its label) sent by the owner. */
export const FOOD_PHOTO_DOCUMENT_TYPE = "food_photo";
/** Source prefix for files sent from a phone through a QR capture link. */
export const CAPTURE_SOURCE_PREFIX = "capture:";
/** Records another clinic uploaded through a records request link. */
export const RECORDS_REQUEST_SOURCE_PREFIX = "records-request:";
/** A photo or file a client texted to the clinic's number. The text
 * message's id follows the prefix, and stays after the file is charted. */
export const TEXTED_FILE_SOURCE_PREFIX = "text-message:";

export function textedFileSource(communicationId: string): string {
  return `${TEXTED_FILE_SOURCE_PREFIX}${communicationId}`;
}

/** Source written for files imported from the Eko Vet+ stethoscope app. */
export const EKO_VET_SOURCE = "eko_vet";
/** Source written for a clinician-reviewed AI cardiac workup saved as a PDF. */
export const CARDIAC_WORKUP_SOURCE = "ai_cardiac_workup";
/** Source written for a short gait and strength video recorded for a patient. */
export const GAIT_VIDEO_SOURCE = "gait_video";
/** Source written for a clinician-reviewed AI physical therapy plan saved as a PDF. */
export const GAIT_PT_PLAN_SOURCE = "ai_gait_pt_plan";
/** documentType set once a clinician has added an Eko report's findings to the chart. */
export const EKO_REPORT_REVIEWED_DOCUMENT_TYPE = "eko_report_reviewed";

/** Heart or lung sound recordings play in the browser. */
export function patientFileIsAudio(file: { mimeType: string | null }): boolean {
  return (
    file.mimeType === "audio/wav" ||
    file.mimeType === "audio/mpeg" ||
    file.mimeType === "audio/mp4"
  );
}

/** Clinical videos (for example a gait video) play in the browser. */
export function patientFileIsVideo(file: { mimeType: string | null }): boolean {
  return (
    file.mimeType === "video/mp4" ||
    file.mimeType === "video/quicktime" ||
    file.mimeType === "video/webm"
  );
}

/** A gait video recorded for the physical therapy plan. */
export function patientFileIsGaitVideo(file: {
  mimeType: string | null;
  source?: string | null;
}): boolean {
  return file.source === GAIT_VIDEO_SOURCE && patientFileIsVideo(file);
}

/** An Eko Vet+ PDF report whose findings a clinician can review into the chart. */
export function patientFileIsEkoReport(file: {
  mimeType: string | null;
  source?: string | null;
}): boolean {
  return file.source === EKO_VET_SOURCE && file.mimeType === "application/pdf";
}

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
  documentType?: string | null;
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
  else if (patientFileIsAudio(file)) what = "Sound recording";
  else if (patientFileIsVideo(file)) what = "Video";
  else if (file.source === EKO_VET_SOURCE && file.mimeType === "application/pdf") {
    what = "Stethoscope report";
  }
  else if (file.category === "lab-results") what = "Lab report";
  else if (file.category === "documents") what = "External record";
  else what = "Document";

  if (file.source === GAIT_VIDEO_SOURCE) {
    return "Gait and strength video";
  }
  if (file.source === GAIT_PT_PLAN_SOURCE) {
    return "Physical therapy plan · AI draft reviewed by a clinician";
  }
  if (file.source === CARDIAC_WORKUP_SOURCE) {
    return "Cardiac workup · AI draft reviewed by a clinician";
  }
  if (file.source === EKO_VET_SOURCE) {
    return `${what} · Eko Vet+ import`;
  }
  if (file.documentType === FOOD_PHOTO_DOCUMENT_TYPE) {
    return file.source?.startsWith(PORTAL_RECORD_SOURCE_PREFIX)
      ? "Food photo · Sent by owner in the portal"
      : "Food photo · Taken by the clinic";
  }
  if (file.source?.startsWith(PORTAL_RECORD_SOURCE_PREFIX)) {
    return `${what} · Sent by owner in the portal`;
  }
  if (file.source?.startsWith(CAPTURE_SOURCE_PREFIX) && file.category === "documents") {
    return `${what} · Phone capture`;
  }
  if (file.source?.startsWith(RECORDS_REQUEST_SOURCE_PREFIX)) {
    return `${what} · Sent by the previous clinic`;
  }
  if (file.source?.startsWith(TEXTED_FILE_SOURCE_PREFIX)) {
    return `${what} · Texted by owner`;
  }
  return what;
}
