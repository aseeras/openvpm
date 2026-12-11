import { describe, expect, it } from "vitest";
import {
  patientDocumentMaxMb,
  STORED_FILE_MAX_BYTES,
  UPLOAD_FILE_MAX_BYTES,
  UPLOAD_REQUEST_MAX_BYTES,
  uploadRequestContentLengthTooLarge,
} from "../upload-limits";

describe("upload request limits", () => {
  it("rejects oversized content-length headers", () => {
    expect(
      uploadRequestContentLengthTooLarge(
        new Headers({
          "content-length": String(UPLOAD_REQUEST_MAX_BYTES + 1),
        })
      )
    ).toBe(true);
    expect(
      uploadRequestContentLengthTooLarge(
        new Headers({
          "content-length": String(UPLOAD_REQUEST_MAX_BYTES),
        })
      )
    ).toBe(false);
  });
});

describe("patient document size setting", () => {
  it("defaults to 4 MB and accepts whole megabytes up to 50", () => {
    expect(patientDocumentMaxMb(undefined)).toBe(4);
    expect(patientDocumentMaxMb("")).toBe(4);
    expect(patientDocumentMaxMb("nonsense")).toBe(4);
    expect(patientDocumentMaxMb("0")).toBe(4);
    expect(patientDocumentMaxMb("25")).toBe(25);
    expect(patientDocumentMaxMb(" 25 ")).toBe(25);
    expect(patientDocumentMaxMb("500")).toBe(50);
  });

  it("lets every stored file be read back and fit in one request", () => {
    expect(STORED_FILE_MAX_BYTES).toBeGreaterThanOrEqual(UPLOAD_FILE_MAX_BYTES);
    expect(UPLOAD_REQUEST_MAX_BYTES).toBeGreaterThan(STORED_FILE_MAX_BYTES);
  });
});
