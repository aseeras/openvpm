import { describe, expect, it } from "vitest";
import {
  acupunctureCoverageLabel,
  findKnownInsurer,
  KNOWN_INSURERS,
} from "../insurers";
import { generateClaimPacketPdf } from "../claim-packet-pdf";

describe("findKnownInsurer", () => {
  it("matches names and aliases regardless of case and punctuation", () => {
    expect(findKnownInsurer("embrace")?.name).toBe("Embrace");
    expect(findKnownInsurer("Healthy-Paws")?.name).toBe("Healthy Paws");
    expect(findKnownInsurer("ASPCA")?.name).toBe("ASPCA Pet Health Insurance");
  });

  it("matches a plan name that starts with the insurer name", () => {
    expect(findKnownInsurer("Trupanion Medical Insurance")?.acupuncture).toBe(
      "add_on"
    );
  });

  it("returns null for unknown or empty names", () => {
    expect(findKnownInsurer("Acme Pet Co")).toBeNull();
    expect(findKnownInsurer("")).toBeNull();
    expect(findKnownInsurer(null)).toBeNull();
  });

  it("only links to https insurer sites", () => {
    for (const insurer of KNOWN_INSURERS) {
      expect(insurer.claimsUrl.startsWith("https://")).toBe(true);
    }
  });

  it("labels every coverage level", () => {
    expect(acupunctureCoverageLabel("included")).toMatch(/covers/);
    expect(acupunctureCoverageLabel(null)).toMatch(/unknown/);
  });
});

describe("generateClaimPacketPdf", () => {
  it("builds a vet section page plus a records page", () => {
    const doc = generateClaimPacketPdf({
      practiceName: "Example Mobile Vet",
      practicePhone: "(555) 555-0100",
      veterinarianName: "Dr. Example",
      insurerName: "Embrace",
      policyNumber: "EMB-123",
      clientName: "Pat Owner",
      patientName: "Rex",
      species: "Dog",
      breed: "Labrador",
      invoiceDate: "Dec 20, 2026",
      conditionTreated: "Hip osteoarthritis",
      treatmentSummary: "Acupuncture, 8 points",
      items: [
        { description: "Acupuncture session", quantity: 1, total: "$150.00" },
        { description: "House call fee", quantity: 1, total: "$60.00" },
      ],
      total: "$210.00",
      paidAmount: "$210.00",
      notes: [
        {
          date: "Dec 20, 2026",
          subjective: "Stiff after rest.",
          assessment: "Hip osteoarthritis.",
          plan: "Acupuncture weekly x4.",
          authorName: "Dr. Example",
        },
      ],
      generatedDate: "Dec 21, 2026",
    });
    expect(doc.getNumberOfPages()).toBe(2);
    const bytes = doc.output("arraybuffer");
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });
});
