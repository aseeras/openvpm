import { describe, expect, it } from "vitest";
import { doctorDisplayName } from "../doctor-name";

describe("doctorDisplayName", () => {
  it("adds Dr. to a plain name", () => {
    expect(doctorDisplayName("Jane Smith")).toBe("Dr. Jane Smith");
  });

  it("never doubles a title already in the staff name", () => {
    expect(doctorDisplayName("Dr. Jane Smith")).toBe("Dr. Jane Smith");
    expect(doctorDisplayName("dr Jane Smith")).toBe("dr Jane Smith");
    expect(doctorDisplayName("Doctor Jane")).toBe("Doctor Jane");
  });

  it("returns an empty string for no name", () => {
    expect(doctorDisplayName(null)).toBe("");
    expect(doctorDisplayName("  ")).toBe("");
  });
});
