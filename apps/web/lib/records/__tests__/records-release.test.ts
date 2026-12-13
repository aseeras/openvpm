import { describe, expect, it } from "vitest";
import {
  generateRecordsReleaseToken,
  hashRecordsReleaseToken,
  isRecordsReleaseTokenShape,
  recordsReleaseState,
  recordsReleaseUrl,
  uniqueFileIds,
} from "../records-release";
import { hashConsentToken } from "@/lib/consult/tokens";

describe("records release links", () => {
  it("makes 256-bit tokens and stores only a domain-separated hash", () => {
    const token = generateRecordsReleaseToken();
    expect(isRecordsReleaseTokenShape(token)).toBe(true);
    expect(generateRecordsReleaseToken()).not.toBe(token);
    const hash = hashRecordsReleaseToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(token);
    // A consent-link hash of the same value never matches a records link.
    expect(hash).not.toBe(hashConsentToken(token));
  });

  it("rejects malformed tokens before any lookup", () => {
    expect(isRecordsReleaseTokenShape("abc")).toBe(false);
    expect(isRecordsReleaseTokenShape("G".repeat(64))).toBe(false);
  });

  it("builds the recipient URL from the app's base URL", () => {
    expect(recordsReleaseUrl("https://app.example.com/", "ab")).toBe(
      "https://app.example.com/shared-records/ab",
    );
  });

  it("is active until it expires or is stopped", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    const future = new Date("2026-12-20T12:00:00Z");
    expect(recordsReleaseState({ expiresAt: future, revokedAt: null }, now)).toBe("active");
    expect(recordsReleaseState({ expiresAt: now, revokedAt: null }, now)).toBe("expired");
    expect(recordsReleaseState({ expiresAt: future, revokedAt: now }, now)).toBe("revoked");
  });

  it("keeps staff's file order and drops repeats", () => {
    expect(uniqueFileIds(["b", "a", "b", "c"])).toEqual(["b", "a", "c"]);
  });
});
