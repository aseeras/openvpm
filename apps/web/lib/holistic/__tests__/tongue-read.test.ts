import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/runner", () => ({ configuredModel: () => null }));

import {
  buildTongueReadPrompt,
  formatTongueReadingAsText,
  parseTongueReading,
  tongueChartLine,
  TONGUE_READ_SYSTEM_PROMPT,
  TONGUE_READING_RELIABILITY_NOTE,
} from "../tongue-read";

const GOOD_REPLY = {
  photoQuality: "good",
  photoIssues: ["Slight warm cast from indoor light"],
  retakeTips: ["Use daylight from a window, no flash"],
  pigmentNote: "",
  body: {
    colour: "Pale pink",
    colourConfidence: "high",
    shape: "Slightly swollen with tooth marks on the edges",
    moisture: "Wet",
    features: ["No cracks"],
  },
  coat: { colour: "white", thickness: "thin", distribution: "even" },
  patterns: [
    {
      name: "Spleen Qi deficiency with Damp",
      confidence: "high",
      why: ["Pale, swollen, tooth marks, wet", "Check pulse and appetite"],
    },
    { name: "Blood deficiency", confidence: "low", why: ["Pale body"] },
    { name: "Kidney Yang deficiency", confidence: "low", why: ["Pale, wet"] },
    { name: "Fourth pattern", confidence: "low", why: [] },
  ],
  confounders: ["Recent drink can make it look wetter"],
  chartLine: "Pale pink, slightly swollen with tooth marks, wet, thin white coat",
  uncertainty: "One photo under indoor light; confirm in person.",
};

describe("parseTongueReading", () => {
  it("reads a well-formed reply, even inside fences", () => {
    const reading = parseTongueReading(
      "```json\n" + JSON.stringify(GOOD_REPLY) + "\n```",
    );
    expect(reading).not.toBeNull();
    expect(reading!.body.colour).toBe("Pale pink");
    expect(reading!.coat.thickness).toBe("thin");
    expect(reading!.patterns).toHaveLength(3);
    expect(reading!.chartLine).toContain("tooth marks");
  });

  it("never lets a photo give a high-confidence pattern", () => {
    const reading = parseTongueReading(JSON.stringify(GOOD_REPLY))!;
    expect(reading.patterns[0].confidence).toBe("moderate");
    expect(reading.patterns.every((p) => p.confidence !== "high")).toBe(true);
  });

  it("drops to low confidence on a poor photo or pigmented tongue", () => {
    const poor = parseTongueReading(
      JSON.stringify({ ...GOOD_REPLY, photoQuality: "poor" }),
    )!;
    expect(poor.patterns.every((p) => p.confidence === "low")).toBe(true);
    expect(poor.body.colourConfidence).toBe("moderate");

    const pigmented = parseTongueReading(
      JSON.stringify({ ...GOOD_REPLY, pigmentNote: "Blue-black patches (Chow Chow)" }),
    )!;
    expect(pigmented.patterns.every((p) => p.confidence === "low")).toBe(true);
    expect(pigmented.body.colourConfidence).toBe("moderate");
  });

  it("returns no patterns when the photo can't be read", () => {
    const reading = parseTongueReading(
      JSON.stringify({
        photoQuality: "unusable",
        photoIssues: ["Tongue not in frame"],
        retakeTips: ["Hold the lip up and fill the frame with the tongue"],
        patterns: [{ name: "Heat", confidence: "moderate", why: [] }],
      }),
    )!;
    expect(reading.photoQuality).toBe("unusable");
    expect(reading.patterns).toEqual([]);
  });

  it("removes doses if any slip through", () => {
    const reading = parseTongueReading(
      JSON.stringify({
        ...GOOD_REPLY,
        uncertainty: "Consider Si Jun Zi Tang 0.5 g/10 kg BID",
      }),
    )!;
    expect(reading.uncertainty).not.toMatch(/0\.5 g/);
  });

  it("rejects replies with nothing usable", () => {
    expect(parseTongueReading("not json")).toBeNull();
    expect(parseTongueReading("{}")).toBeNull();
  });
});

describe("tongue reading text", () => {
  it("builds a chart line when the AI gave none", () => {
    const reading = parseTongueReading(
      JSON.stringify({ ...GOOD_REPLY, chartLine: "" }),
    )!;
    expect(tongueChartLine(reading)).toBe(
      "Pale pink, Slightly swollen with tooth marks on the edges, Wet, coat thin white",
    );
  });

  it("always carries the reliability note into the copied text", () => {
    const text = formatTongueReadingAsText(
      parseTongueReading(JSON.stringify(GOOD_REPLY))!,
    );
    expect(text).toContain("draft, for veterinarian review");
    expect(text).toContain(TONGUE_READING_RELIABILITY_NOTE);
    expect(text).toContain("Spleen Qi deficiency with Damp (moderate confidence)");
  });
});

describe("tongue prompt", () => {
  it("rules out treatment and asks for photo problems", () => {
    expect(TONGUE_READ_SYSTEM_PROMPT).toMatch(/Do NOT suggest treatment/);
    expect(TONGUE_READ_SYSTEM_PROMPT).toMatch(/white balance/);
    expect(TONGUE_READ_SYSTEM_PROMPT).toMatch(/Chow Chow/);
  });

  it("fences the vet's note as data", () => {
    const prompt = buildTongueReadPrompt({
      patient: { species: "canine", breed: "Labrador", dob: "2014-04-01" },
      note: "Panting after a walk",
      photo: { data: new Uint8Array(), mediaType: "image/jpeg" },
    });
    expect(prompt).toContain("<note>\nPanting after a walk\n</note>");
    expect(prompt).toContain("Breed: Labrador");
  });
});
