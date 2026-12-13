import { describe, expect, it } from "vitest";
import { matchBookedService, normalizeServiceName } from "../booked-service";

const SERVICES = [
  { name: "Initial exam & first acupuncture", defaultPrice: "430.00" },
  { name: "Follow-up acupuncture", defaultPrice: "135.00" },
  { name: "Electroacupuncture (add-on)", defaultPrice: "30.00" },
];

describe("matchBookedService", () => {
  it("matches the booked visit type to the price-list service by name", () => {
    expect(matchBookedService("Follow-up acupuncture", SERVICES)?.defaultPrice).toBe(
      "135.00",
    );
    expect(
      matchBookedService("initial exam and first  acupuncture", SERVICES)
        ?.defaultPrice,
    ).toBe("430.00");
  });

  it("suggests nothing when there is no single exact match", () => {
    expect(matchBookedService("Acupuncture", SERVICES)).toBeNull();
    expect(matchBookedService(null, SERVICES)).toBeNull();
    expect(
      matchBookedService("Follow-up acupuncture", [...SERVICES, SERVICES[1]!]),
    ).toBeNull();
  });

  it("normalizes punctuation and ampersands", () => {
    expect(normalizeServiceName(" Rehab & Therapeutic-Exercise ")).toBe(
      "rehab and therapeutic exercise",
    );
  });
});
