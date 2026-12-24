import { describe, expect, it } from "vitest";
import {
  HERBAL_FORMULA_SUGGESTIONS,
  checkHerbalPrescription,
  findDrugName,
  findVisitInjectable,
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

describe("visit injectables in herbal-only mode", () => {
  it("recognizes vitamin B12 and Adequan spellings", () => {
    for (const name of ["Vitamin B12 1000 mcg/mL", "B-12", "cyanocobalamin", "Vit B12 aquapuncture"]) {
      expect(findVisitInjectable(name), name).toBe("Vitamin B12");
    }
    for (const name of ["Adequan Canine 100 mg/mL", "polysulfated glycosaminoglycan", "PSGAG"]) {
      expect(findVisitInjectable(name), name).toBe("Adequan");
    }
    expect(findVisitInjectable("Du Huo Ji Sheng Tang")).toBeNull();
  });

  it("allows B12 and Adequan on a visit without the herbal confirmation", () => {
    expect(
      checkHerbalPrescription({ medicationName: "Vitamin B12", herbalConfirmed: false, onVisit: true }),
    ).toEqual({ ok: true, visitInjectable: "Vitamin B12" });
    expect(
      checkHerbalPrescription({ medicationName: "Adequan Canine", herbalConfirmed: false, onVisit: true }),
    ).toEqual({ ok: true, visitInjectable: "Adequan" });
  });

  it("refuses B12 and Adequan outside a visit", () => {
    const result = checkHerbalPrescription({ medicationName: "Adequan", herbalConfirmed: true });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("visit-only");
  });

  it("still refuses other drugs written next to them", () => {
    const result = checkHerbalPrescription({
      medicationName: "Adequan and carprofen",
      herbalConfirmed: true,
      onVisit: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok && result.reason === "drug") expect(result.drug).toBe("carprofen");
    expect(
      checkHerbalPrescription({ medicationName: "Tramadol", herbalConfirmed: true, onVisit: true }).ok,
    ).toBe(false);
  });
});
