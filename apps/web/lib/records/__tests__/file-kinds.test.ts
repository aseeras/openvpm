import { describe, expect, it } from "vitest";
import {
  CONSENT_FILE_CATEGORY,
  PATIENT_PHOTO_CATEGORY,
  patientFileDescription,
  patientFileIsDownloadOnly,
  patientFileKind,
  patientFileLabel,
} from "../file-kinds";

describe("patientFileKind", () => {
  it("classifies capture photos as photos", () => {
    expect(
      patientFileKind({
        category: PATIENT_PHOTO_CATEGORY,
        mimeType: "image/jpeg",
      })
    ).toBe("photo");
  });

  it("classifies signed consent PDFs as consents, never photos", () => {
    expect(
      patientFileKind({
        category: CONSENT_FILE_CATEGORY,
        mimeType: "application/pdf",
      })
    ).toBe("consent");
  });

  it("keeps consents out of the photo bucket even with an image mime type", () => {
    // Category wins: a consent artifact stored as an image is still a consent.
    expect(
      patientFileKind({ category: CONSENT_FILE_CATEGORY, mimeType: "image/png" })
    ).toBe("consent");
  });

  it("classifies uncategorized images as photos", () => {
    expect(patientFileKind({ category: null, mimeType: "image/webp" })).toBe(
      "photo"
    );
  });

  it("classifies everything else as documents", () => {
    expect(
      patientFileKind({ category: null, mimeType: "application/pdf" })
    ).toBe("document");
    expect(patientFileKind({ category: "misc", mimeType: null })).toBe(
      "document"
    );
  });
});

describe("patientFileLabel", () => {
  it("labels signed consents with what was signed", () => {
    expect(
      patientFileLabel({
        category: CONSENT_FILE_CATEGORY,
        mimeType: "application/pdf",
        fileName: "signed-consent-1a2b3c4d.pdf",
        consentTitle: "Consent to treatment",
      })
    ).toBe("Consent to treatment");
  });

  it("falls back to the file name when there is no consent title", () => {
    expect(
      patientFileLabel({
        category: CONSENT_FILE_CATEGORY,
        mimeType: "application/pdf",
        fileName: "signed-consent-1a2b3c4d.pdf",
        consentTitle: null,
      })
    ).toBe("signed-consent-1a2b3c4d.pdf");
  });

  it("uses the file name for photos and documents", () => {
    expect(
      patientFileLabel({
        category: PATIENT_PHOTO_CATEGORY,
        mimeType: "image/jpeg",
        fileName: "wound-day-3.jpg",
      })
    ).toBe("wound-day-3.jpg");
  });
});

describe("external patient documents", () => {
  it.each(["documents", "lab-results"])("keeps scanned %s in Documents instead of Photos", (category) => {
    expect(patientFileKind({ category, mimeType: "image/png" })).toBe("document");
  });
});

describe("patientFileDescription", () => {
  it("says who sent an outside record and what kind of file it is", () => {
    expect(
      patientFileDescription({
        category: "documents",
        mimeType: "application/pdf",
        source: "portal:5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a001",
      })
    ).toBe("External record · Sent by owner in the portal");
    expect(
      patientFileDescription({
        category: "documents",
        mimeType: "application/dicom",
        source: "external_record",
      })
    ).toBe("X-ray / imaging file (DICOM)");
    expect(
      patientFileDescription({
        category: "documents",
        mimeType: "image/jpeg",
        source: "capture:5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a001",
      })
    ).toBe("External record · Phone capture");
    expect(
      patientFileDescription({ category: "lab-results", mimeType: "application/pdf" })
    ).toBe("Lab report");
    expect(
      patientFileDescription({
        category: CONSENT_FILE_CATEGORY,
        mimeType: "application/pdf",
        consentSignerName: "Sam Owner",
      })
    ).toBe("Signed consent · Signed by Sam Owner");
  });

  it("offers imaging and archive files as downloads only", () => {
    expect(patientFileIsDownloadOnly({ mimeType: "application/dicom" })).toBe(true);
    expect(patientFileIsDownloadOnly({ mimeType: "application/zip" })).toBe(true);
    expect(patientFileIsDownloadOnly({ mimeType: "application/pdf" })).toBe(false);
  });

  it("labels food photos by who took them", () => {
    expect(
      patientFileDescription({
        category: "documents",
        mimeType: "image/jpeg",
        source: "portal:abc",
        documentType: "food_photo",
      }),
    ).toBe("Food photo · Sent by owner in the portal");
    expect(
      patientFileDescription({
        category: "documents",
        mimeType: "image/jpeg",
        source: "external_record",
        documentType: "food_photo",
      }),
    ).toBe("Food photo · Taken by the clinic");
  });
});
