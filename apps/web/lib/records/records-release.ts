import { createHash, randomBytes } from "node:crypto";
import {
  RECORDS_RELEASE_PATH,
  RECORDS_REQUEST_PATH,
  RECORDS_RELEASE_TOKEN_PATTERN,
} from "./records-release-policy";

export * from "./records-release-policy";

/**
 * Sending a copy of a patient's records to another veterinarian.
 *
 * Staff pick the files and the owner's signed "Medical records release"
 * consent; the recipient gets an emailed capability link to a no-login page
 * that lists just those files. Only a hash of the link token is stored.
 */

export function generateRecordsReleaseToken(): string {
  return randomBytes(32).toString("hex");
}

export function isRecordsReleaseTokenShape(value: string): boolean {
  return RECORDS_RELEASE_TOKEN_PATTERN.test(value);
}

export function hashRecordsReleaseToken(token: string): string {
  return createHash("sha256")
    .update("openvpm:records-release:v1:")
    .update(token)
    .digest("hex");
}

export function recordsReleaseUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${RECORDS_RELEASE_PATH}/${token}`;
}

export function hashRecordsRequestToken(token: string): string {
  return createHash("sha256")
    .update("openvpm:records-request:v1:")
    .update(token)
    .digest("hex");
}

export function recordsRequestUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${RECORDS_REQUEST_PATH}/${token}`;
}
