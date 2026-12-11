/** Upper bound an operator may configure for one patient document. */
export const PATIENT_DOCUMENT_MAX_MB_CEILING = 50;
const PATIENT_DOCUMENT_DEFAULT_MAX_MB = 4;

/**
 * Patient documents (outside records, lab reports, X-ray files) default to
 * 4 MB so multipart requests stay below hosted function payload limits.
 * Self-hosted clinics, whose server has no such limit, can raise it with
 * NEXT_PUBLIC_PATIENT_DOCUMENT_MAX_MB (whole megabytes, 1 to 50). The value
 * is read at build time for the browser and at runtime on the server, so set
 * it before building.
 */
export function patientDocumentMaxMb(
  raw: string | undefined = process.env.NEXT_PUBLIC_PATIENT_DOCUMENT_MAX_MB,
): number {
  const parsed = Number.parseInt(raw?.trim() ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return PATIENT_DOCUMENT_DEFAULT_MAX_MB;
  }
  return Math.min(parsed, PATIENT_DOCUMENT_MAX_MB_CEILING);
}

export const PATIENT_DOCUMENT_MAX_MB = patientDocumentMaxMb();
export const PATIENT_DOCUMENT_MAX_BYTES = PATIENT_DOCUMENT_MAX_MB * 1024 * 1024;
export const UPLOAD_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Largest object any upload surface can store; bounds verification reads. */
export const STORED_FILE_MAX_BYTES = Math.max(
  UPLOAD_FILE_MAX_BYTES,
  PATIENT_DOCUMENT_MAX_BYTES,
);
export const UPLOAD_REQUEST_MAX_BYTES = STORED_FILE_MAX_BYTES + 512 * 1024;

export function uploadRequestContentLengthTooLarge(headers: Headers): boolean {
  const value = headers.get("content-length");
  if (!value) return false;

  const length = Number(value);
  return Number.isFinite(length) && length > UPLOAD_REQUEST_MAX_BYTES;
}
