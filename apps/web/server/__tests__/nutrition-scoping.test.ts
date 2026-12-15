import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROUTER = fileURLToPath(new URL("../routers/nutrition.ts", import.meta.url));

describe("nutrition router scoping", () => {
  const src = readFileSync(ROUTER, "utf8");
  const facts = src.slice(src.indexOf("  facts: protectedProcedure"), src.indexOf("  readFoodPhoto:"));
  const read = src.slice(src.indexOf("  readFoodPhoto:"));

  it("keeps the patient lookup inside the signed-in practice", () => {
    expect(src).toContain("eq(patients.practiceId, practiceId)");
    expect(src).toContain("isNull(patients.deletedAt)");
  });

  it("reads body condition only from this practice's uncorrected vitals", () => {
    expect(facts).toContain("eq(vitalSigns.practiceId, practiceId)");
    expect(facts).toContain("isNull(vitalSigns.deletedAt)");
    expect(facts).toContain("bcs_correction.vital_sign_id");
  });

  it("lists only this patient's available food photos", () => {
    expect(facts).toContain("eq(files.practiceId, practiceId)");
    expect(facts).toContain("eq(files.entityId, input.patientId)");
    expect(facts).toContain("eq(files.documentType, FOOD_PHOTO_DOCUMENT_TYPE)");
    expect(facts).toContain('eq(files.storageStatus, "available")');
  });

  it("limits photo reading to clinical roles with AI access, rate limited, nothing saved", () => {
    expect(read).toContain('requireRole("admin", "veterinarian", "technician")');
    expect(read).toContain('requireFeature("agent")');
    expect(read).toContain("rateLimit(");
    expect(read).toContain("readHostedAiAccess(ctx.db, practiceId)");
    expect(read).toContain("lockPracticeForExternalSideEffects");
    expect(read).toContain("detectUploadMimeType(data)");
    expect(read).toContain("eq(files.documentType, FOOD_PHOTO_DOCUMENT_TYPE)");
    expect(read).not.toContain(".insert(");
    expect(read).not.toContain("putObject");
  });
});
