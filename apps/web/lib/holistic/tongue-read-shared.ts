/**
 * AI tongue reading from a photo: types, parsing, and text formatting that
 * the browser can import. The AI call lives in tongue-read.ts (server-only).
 *
 * The reading is a DRAFT for the veterinarian. It describes what the photo
 * shows (colour, coat, shape, moisture), suggests TCVM patterns with stated
 * uncertainty, says what in the photo may be misleading, and suggests
 * Chinese herbal formulas that fit those patterns for the vet to consider.
 * It never gives doses: the vet decides whether and how much to give.
 */

import { stripDoses } from "@/lib/cardiology/cardiac-workup-shared";
import { findFormula } from "./tcm-reference";

export type TongueConfidence = "high" | "moderate" | "low";
export type TonguePhotoQuality = "good" | "fair" | "poor" | "unusable";

export interface TonguePattern {
  name: string;
  confidence: TongueConfidence;
  /** What in the photo supports it. */
  why: string[];
}

/** A herbal formula the vet may consider. A suggestion, never a prescription. */
export interface TongueHerbSuggestion {
  formula: string;
  /** Which of the reading's patterns it is for. */
  forPattern: string;
  /** Why it fits that pattern. */
  why: string;
  /** Interactions, conditions, and things to check before giving it. */
  cautions: string;
  /** True when the formula is on the practice's reference list. */
  inReference: boolean;
}

export interface TongueReading {
  photoQuality: TonguePhotoQuality;
  /** Lighting, white balance, blur, angle, framing, and similar. */
  photoIssues: string[];
  /** How to take a better photo next time. */
  retakeTips: string[];
  /** Breed pigment (for example Chow Chow or Shar-Pei) that hides colour. */
  pigmentNote: string;
  body: {
    colour: string;
    colourConfidence: TongueConfidence;
    shape: string;
    moisture: string;
    features: string[];
  };
  coat: {
    colour: string;
    thickness: string;
    distribution: string;
  };
  patterns: TonguePattern[];
  /** Herbal formulas to consider for those patterns (at most three, no doses). */
  herbs: TongueHerbSuggestion[];
  /** Things outside the photo that change a tongue (panting, a drink, food). */
  confounders: string[];
  /** One line the vet can put in the workup's Tongue field after editing. */
  chartLine: string;
  /** The model's own statement of how far to trust this reading. */
  uncertainty: string;
}

export const TONGUE_READ_CONTEXT_MAX_LENGTH = 500;
export const TONGUE_CHART_LINE_MAX_LENGTH = 500;

/**
 * Shown with every reading. Kept in code, not left to the model, so the
 * warning is always there and always says the same thing.
 */
export const TONGUE_READING_RELIABILITY_NOTE =
  "Photo tongue reading is a rough guide, not a diagnosis. Colour changes with room light, flash, camera white balance, panting, exercise, excitement, a recent drink or meal, and breed pigment. Even trained people looking at the same tongue photos agree only fairly on body colour; coat is more consistent. The one study in dogs (Colorado State, 2009) found tongue signs may help as a first look but should not be relied on for diagnosis. Check the tongue in person, in daylight, and weigh it with the pulse, history, and exam.";

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function str(value: unknown, max = 300): string {
  return typeof value === "string" ? stripDoses(value.trim()).slice(0, max) : "";
}

function strList(value: unknown, maxItems = 6, maxLength = 300): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => str(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

const CONFIDENCE = new Set<TongueConfidence>(["high", "moderate", "low"]);
const QUALITY = new Set<TonguePhotoQuality>(["good", "fair", "poor", "unusable"]);

function confidence(value: unknown): TongueConfidence {
  const v = typeof value === "string" ? value.trim().toLowerCase() : "";
  return CONFIDENCE.has(v as TongueConfidence) ? (v as TongueConfidence) : "low";
}

/** Lower a confidence by one step (high -> moderate -> low). */
function capConfidence(
  value: TongueConfidence,
  ceiling: TongueConfidence,
): TongueConfidence {
  const order: TongueConfidence[] = ["low", "moderate", "high"];
  return order[Math.min(order.indexOf(value), order.indexOf(ceiling))]!;
}

/**
 * Parse the model's reply. Tolerant of fences and prose around the JSON,
 * strict about what reaches the screen. Returns null when unusable.
 */
export function parseTongueReading(text: string): TongueReading | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  const record = obj(parsed);
  if (!record) return null;

  const rawQuality =
    typeof record.photoQuality === "string"
      ? record.photoQuality.trim().toLowerCase()
      : "";
  const photoQuality: TonguePhotoQuality = QUALITY.has(
    rawQuality as TonguePhotoQuality,
  )
    ? (rawQuality as TonguePhotoQuality)
    : "fair";

  const body = obj(record.body) ?? {};
  const coat = obj(record.coat) ?? {};
  const pigmentNote = str(record.pigmentNote);

  // A photo is never strong evidence for a pattern. Cap confidence at
  // moderate, and at low when the photo is poor or the tongue is pigmented.
  const ceiling: TongueConfidence =
    photoQuality === "poor" || photoQuality === "unusable" || pigmentNote
      ? "low"
      : "moderate";

  const patterns: TonguePattern[] =
    photoQuality === "unusable" || !Array.isArray(record.patterns)
      ? []
      : record.patterns
          .map((raw) => {
            const item = obj(raw);
            return {
              name: str(item?.name, 120),
              confidence: capConfidence(confidence(item?.confidence), ceiling),
              why: strList(item?.why, 5),
            };
          })
          .filter((p) => p.name)
          .slice(0, 3);

  // Herbs only follow from a pattern the reading kept. No patterns (or an
  // unusable photo) means no herbs.
  const herbs: TongueHerbSuggestion[] =
    patterns.length === 0 || !Array.isArray(record.herbs)
      ? []
      : record.herbs
          .map((raw) => {
            const item = obj(raw);
            const name = str(item?.formula, 120);
            const known = name ? findFormula(name) : undefined;
            return {
              formula: known?.name ?? name,
              forPattern: str(item?.forPattern, 120),
              why: str(item?.why),
              cautions: [str(item?.cautions), known?.cautions ?? ""]
                .filter(Boolean)
                .filter((c, i, all) => all.indexOf(c) === i)
                .join(" "),
              inReference: Boolean(known),
            };
          })
          .filter((h) => h.formula)
          .filter(
            (h, i, all) =>
              all.findIndex((o) => o.formula.toLowerCase() === h.formula.toLowerCase()) === i,
          )
          .slice(0, 3);

  const reading: TongueReading = {
    photoQuality,
    photoIssues: strList(record.photoIssues, 6),
    retakeTips: strList(record.retakeTips, 4),
    pigmentNote,
    body: {
      colour: str(body.colour, 200),
      colourConfidence: capConfidence(
        confidence(body.colourConfidence),
        photoQuality === "good" && !pigmentNote ? "high" : "moderate",
      ),
      shape: str(body.shape, 200),
      moisture: str(body.moisture, 200),
      features: strList(body.features, 6, 200),
    },
    coat: {
      colour: str(coat.colour, 200),
      thickness: str(coat.thickness, 200),
      distribution: str(coat.distribution, 200),
    },
    patterns,
    herbs,
    confounders: strList(record.confounders, 6),
    chartLine: str(record.chartLine, TONGUE_CHART_LINE_MAX_LENGTH),
    uncertainty: str(record.uncertainty, 600),
  };

  const describesSomething =
    reading.body.colour ||
    reading.coat.colour ||
    reading.photoQuality === "unusable" ||
    reading.photoIssues.length > 0;
  return describesSomething ? reading : null;
}

/** The short line for the workup's Tongue field when the AI gave none. */
export function tongueChartLine(reading: TongueReading): string {
  if (reading.chartLine) return reading.chartLine;
  const parts = [
    reading.body.colour,
    reading.body.shape,
    reading.body.moisture,
    reading.coat.colour || reading.coat.thickness
      ? `coat ${[reading.coat.thickness, reading.coat.colour].filter(Boolean).join(" ")}`
      : "",
  ].filter(Boolean);
  return parts.join(", ").slice(0, TONGUE_CHART_LINE_MAX_LENGTH);
}

/** Plain text for "Copy" into the visit note. */
export function formatTongueReadingAsText(reading: TongueReading): string {
  const out: string[] = ["AI TONGUE READING FROM PHOTO (draft, for veterinarian review)"];
  out.push(`Photo quality: ${reading.photoQuality}`);
  if (reading.photoIssues.length > 0) {
    out.push(`Photo issues: ${reading.photoIssues.join("; ")}`);
  }
  if (reading.pigmentNote) out.push(`Pigment: ${reading.pigmentNote}`);
  const b = reading.body;
  if (b.colour) out.push(`Body colour: ${b.colour} (${b.colourConfidence} confidence)`);
  if (b.shape) out.push(`Shape: ${b.shape}`);
  if (b.moisture) out.push(`Moisture: ${b.moisture}`);
  if (b.features.length > 0) out.push(`Other features: ${b.features.join("; ")}`);
  const coat = [reading.coat.thickness, reading.coat.colour, reading.coat.distribution]
    .filter(Boolean)
    .join(", ");
  if (coat) out.push(`Coat: ${coat}`);
  if (reading.patterns.length > 0) {
    out.push("Possible TCVM patterns (tongue only):");
    for (const p of reading.patterns) {
      out.push(
        `- ${p.name} (${p.confidence} confidence)${p.why.length ? `: ${p.why.join("; ")}` : ""}`,
      );
    }
  }
  if (reading.herbs.length > 0) {
    out.push("Herbs to consider (suggestions for the veterinarian, no doses):");
    for (const h of reading.herbs) {
      const parts = [
        `- ${h.formula}${h.forPattern ? ` for ${h.forPattern}` : ""}`,
        h.why ? `: ${h.why}` : "",
        h.cautions ? ` Cautions: ${h.cautions}` : "",
        h.inReference ? "" : " (not on the practice formula list; check it)",
      ];
      out.push(parts.join(""));
    }
  }
  if (reading.confounders.length > 0) {
    out.push(`Could be misleading: ${reading.confounders.join("; ")}`);
  }
  if (reading.uncertainty) out.push(`Uncertainty: ${reading.uncertainty}`);
  out.push(`Note: ${TONGUE_READING_RELIABILITY_NOTE}`);
  return out.join("\n");
}
