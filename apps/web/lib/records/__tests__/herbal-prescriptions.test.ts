import { describe, expect, it } from "vitest";
import {
  HERBAL_FORMULA_SUGGESTIONS,
  checkHerbalPrescription,
  findDrugName,
  isKnownHerbalFormula,
} from "@/lib/records/herbal-prescriptions";

describe("herbal-only prescriptions", () => {
  it("suggests the classical formula list", () => {
    expect(HERBAL_FORMULA_SUGGESTIONS).toContain("Du Huo Ji Sheng Tang");
    expect(HERBAL_FORMULA_SUGGESTIONS.length).toBeGreaterThan(20);
  });

  it("accepts known formulas without a confirmation", () => {
    expect(isKnownHerbalFormula("bu yang huan wu tang")).toBe(true);
    expect(isKnownHerbalFormula("Yu Ping Feng San")).toBe(true);
    expect(
      checkHerbalPrescription({
        medicationName: "Du Huo Ji Sheng Tang",
        herbalConfirmed: false,
      }),
    ).toEqual({ ok: true });
  });

  it("needs a confirmation for other herbal or supplement products", () => {
    const unconfirmed = checkHerbalPrescription({
      medicationName: "Turmeric golden paste",
      herbalConfirmed: false,
    });
    expect(unconfirmed.ok).toBe(false);
    expect(
      checkHerbalPrescription({
        medicationName: "Turmeric golden paste",
        herbalConfirmed: true,
      }),
    ).toEqual({ ok: true });
  });

  it("refuses drug and controlled-substance names even when confirmed", () => {
    for (const name of [
      "Tramadol 50 mg",
      "gabapentin",
      "Carprofen (Rimadyl)",
      "Prednisone",
      "Apoquel 16mg",
      "Potassium Bromide",
    ]) {
      const result = checkHerbalPrescription({
        medicationName: name,
        herbalConfirmed: true,
      });
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.reason).toBe("drug");
    }
  });

  it("matches whole words only", () => {
    // "Sheng" and other herb names must not trip a drug match.
    expect(findDrugName("Liu Wei Di Huang Wan")).toBeNull();
    expect(findDrugName("Si Wu Tang")).toBeNull();
    expect(findDrugName("Bromelain")).toBeNull();
  });
});
