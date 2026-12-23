/**
 * Sending a copy of a patient's records to another veterinarian: limits and
 * link state shared by the server and the Send records dialog. Token
 * handling (server only) is in records-release.ts.
 */

/** Starter consent form that authorizes sending records to someone else. */
export const RECORDS_RELEASE_CONSENT_SLUG = "records-release";
export const RECORDS_RELEASE_TTL_DAYS = 14;
export const RECORDS_RELEASE_TTL_MS =
  RECORDS_RELEASE_TTL_DAYS * 24 * 60 * 60 * 1000;
export const RECORDS_RELEASE_MAX_FILES = 50;
export const RECORDS_RELEASE_MESSAGE_MAX_LENGTH = 2000;
export const RECORDS_RELEASE_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export const RECORDS_RELEASE_PATH = "/shared-records";

export type RecordsReleaseState = "active" | "expired" | "revoked";

export function recordsReleaseState(
  release: { expiresAt: Date; revokedAt: Date | null },
  now: Date = new Date(),
): RecordsReleaseState {
  if (release.revokedAt) return "revoked";
  return release.expiresAt.getTime() > now.getTime() ? "active" : "expired";
}

/** Distinct ids, first occurrence wins, so the recipient sees staff's order. */
export function uniqueFileIds(fileIds: readonly string[]): string[] {
  return [...new Set(fileIds)];
}

/**
 * Asking the pet's previous veterinarian for its records: the other clinic
 * gets a link to upload files straight into the chart.
 */
export const RECORDS_REQUEST_CONSENT_SLUG = "records-request";
export const RECORDS_REQUEST_TTL_DAYS = 30;
export const RECORDS_REQUEST_TTL_MS =
  RECORDS_REQUEST_TTL_DAYS * 24 * 60 * 60 * 1000;
export const RECORDS_REQUEST_PATH = "/send-records";
export { RECORDS_REQUEST_SOURCE_PREFIX } from "./file-kinds";
