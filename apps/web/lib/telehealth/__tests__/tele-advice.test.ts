import { describe, expect, it } from "vitest";
import {
  isOutOfStateClient,
  isTeleAdviceType,
  licensureSettings,
  lowerFirstWord,
  needsLocationConfirmation,
  normalizeUsState,
  stateListLabel,
  teleAdviceConsentText,
  teleAdviceDisclaimer,
  videoAccessFor,
} from "../tele-advice";

const TYPE_A = "11111111-1111-4111-8111-111111111111";

const configured = licensureSettings({
  telehealth: {
    accepting: true,
    licensedStates: ["fl", "Georgia"],
    videoFirstStates: ["FL", "TX"],
    teleAdvice: { typeIds: [TYPE_A, "not-a-uuid"], requirePaidInvoice: true },
  },
});

describe("normalizeUsState", () => {
  it("accepts codes and names in any case", () => {
    expect(normalizeUsState("fl")).toBe("FL");
    expect(normalizeUsState(" Florida ")).toBe("FL");
    expect(normalizeUsState("N.Y.")).toBe(null);
    expect(normalizeUsState("Tex.")).toBe(null);
    expect(normalizeUsState("TX.")).toBe("TX");
    expect(normalizeUsState("")).toBe(null);
    expect(normalizeUsState(null)).toBe(null);
  });
});

describe("licensureSettings", () => {
  it("is unconfigured when missing or malformed", () => {
    for (const raw of [null, {}, { telehealth: "yes" }, { telehealth: { licensedStates: "FL" } }]) {
      const settings = licensureSettings(raw);
      expect(settings.licensedStates).toEqual([]);
      expect(settings.videoFirstStates).toEqual([]);
      expect(settings.teleAdvice).toEqual({ typeIds: [], requirePaidInvoice: false, label: "Tele-advice" });
    }
  });

  it("keeps video-first states inside the licensed states and drops bad ids", () => {
    expect(configured.licensedStates).toEqual(["FL", "GA"]);
    expect(configured.videoFirstStates).toEqual(["FL"]);
    expect(configured.teleAdvice).toEqual({ typeIds: [TYPE_A], requirePaidInvoice: true, label: "Tele-advice" });
    expect(isTeleAdviceType(configured, TYPE_A)).toBe(true);
    expect(isTeleAdviceType(configured, null)).toBe(false);
  });
});

describe("videoAccessFor", () => {
  const base = { settings: configured, established: false, clientState: null, hasTeleAdviceSession: false };

  it("keeps the in-person rule when nothing else applies", () => {
    expect(videoAccessFor(base)).toBe(null);
    expect(videoAccessFor({ ...base, settings: licensureSettings(null), clientState: "FL" })).toBe(null);
  });

  it("lets established pets and video-first states have telemedicine", () => {
    expect(videoAccessFor({ ...base, established: true })).toBe("telemedicine");
    expect(videoAccessFor({ ...base, clientState: "Florida" })).toBe("video_first");
    // Licensed but not a video-first state: in person first.
    expect(videoAccessFor({ ...base, clientState: "GA" })).toBe(null);
  });

  it("allows only education for a booked tele-advice session elsewhere", () => {
    expect(videoAccessFor({ ...base, clientState: "TX", hasTeleAdviceSession: true })).toBe("teleadvice");
  });

  it("asks for the pet's location only for pet-specific care", () => {
    expect(needsLocationConfirmation(configured, "video_first")).toBe(true);
    expect(needsLocationConfirmation(configured, "telemedicine")).toBe(true);
    expect(needsLocationConfirmation(configured, "teleadvice")).toBe(false);
    expect(needsLocationConfirmation(licensureSettings(null), "telemedicine")).toBe(false);
  });
});

describe("out of state", () => {
  it("flags only a known state outside the licensed ones", () => {
    expect(isOutOfStateClient(configured, "TX")).toBe(true);
    expect(isOutOfStateClient(configured, "fl")).toBe(false);
    expect(isOutOfStateClient(configured, null)).toBe(false);
    expect(isOutOfStateClient(licensureSettings(null), "TX")).toBe(false);
  });
});

describe("wording", () => {
  it("names the licensed states and the owner's state", () => {
    expect(stateListLabel(["FL"])).toBe("Florida");
    expect(stateListLabel(["FL", "GA", "AZ"])).toBe("Florida, Georgia and Arizona");
    const disclaimer = teleAdviceDisclaimer({ practiceName: "Sunny Paws", licensedStates: ["FL"] });
    expect(disclaimer).toContain("Sunny Paws tele-advice is general education, not veterinary care.");
    expect(disclaimer).toContain("licensed in Florida only");
    expect(disclaimer).toContain("emergency");
    expect(teleAdviceConsentText("TX")).toMatch(/I am located in Texas\.$/);
  });
});

describe("service name", () => {
  it("defaults to Tele-advice and accepts a practice's own name", () => {
    expect(licensureSettings({}).teleAdvice.label).toBe("Tele-advice");
    expect(
      licensureSettings({ telehealth: { teleAdvice: { label: "  Nationwide   Advice " } } })
        .teleAdvice.label,
    ).toBe("Nationwide Advice");
    for (const bad of ["", "   ", 42, "x".repeat(41)]) {
      expect(
        licensureSettings({ telehealth: { teleAdvice: { label: bad } } }).teleAdvice.label,
      ).toBe("Tele-advice");
    }
  });

  it("uses the name in the disclaimer, keeping a multi-word name's capitals", () => {
    expect(lowerFirstWord("Tele-advice")).toBe("tele-advice");
    expect(lowerFirstWord("Nationwide Advice")).toBe("Nationwide Advice");
    const disclaimer = teleAdviceDisclaimer({
      practiceName: "Sunny Paws",
      licensedStates: ["FL"],
      label: "Nationwide Advice",
    });
    expect(disclaimer).toContain("Sunny Paws Nationwide Advice is general education");
    expect(disclaimer).toContain("A Nationwide Advice session does not create");
    expect(disclaimer).not.toMatch(/tele-advice/i);
  });
});
