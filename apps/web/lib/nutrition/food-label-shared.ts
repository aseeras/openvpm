/**
 * Reading a food photo for the owner's feeding guide: either a package
 * label (food type and printed calorie statement) or, when there is no
 * label, the food itself in a bowl (what it looks like and a rough portion
 * and calorie estimate). Types and parsing the browser can import; the AI
 * call lives in food-label-read.ts (server-only).
 *
 * The result only pre-fills the feeding guide. The owner sees what was read
 * and can change it; nothing is saved to the pet's record.
 */

import type { DogFoodType } from "./dog-nutrition";

export type LabelFoodType = Exclude<DogFoodType, "mix"> | "unknown";

export type FoodPhotoGroup = "protein" | "vegetable" | "grain" | "kibble" | "other";

export interface FoodPhotoItem {
  name: string;
  group: FoodPhotoGroup;
  /** Rough estimate from the photo. */
  grams: number | null;
  kcal: number | null;
}

export interface FoodLabelReading {
  /** False when no food (label or bowl) could be read. */
  readable: boolean;
  /** "label": a package label was read. "bowl": food without a label. */
  source: "label" | "bowl";
  brand: string;
  productName: string;
  foodType: LabelFoodType;
  /** Calories as printed, per measuring cup (dry food). */
  kcalPerCup: number | null;
  /** Calories as printed, per can or tray (wet food). */
  kcalPerCan: number | null;
  /** Calories as printed, per kilogram (any food). */
  kcalPerKg: number | null;
  /** Life stage claim: growth, adult, all life stages, senior. */
  lifeStage: string;
  /** First ingredients that could be read, in label order. */
  ingredients: string[];
  /** Bowl photos: foods seen, with rough portions. */
  items: FoodPhotoItem[];
  /** Bowl photos: rough calories for everything in the photo. */
  bowlKcal: number | null;
  /** Bowl photos: how much to trust the estimate. */
  confidence: "moderate" | "low";
  /** Foods seen that are dangerous for dogs (onion, grapes, cooked bones). */
  hazards: string[];
  /** What to do for a better photo, when something was missing. */
  retakeTip: string;
}

/**
 * Calories per ounce estimated from a bowl photo (sum of item calories over
 * sum of item grams), or null when the photo gave no usable portions.
 */
export function bowlKcalPerOz(reading: FoodLabelReading): number | null {
  if (reading.source !== "bowl") return null;
  let grams = 0;
  let kcal = 0;
  for (const item of reading.items) {
    if (item.grams && item.kcal) {
      grams += item.grams;
      kcal += item.kcal;
    }
  }
  if (grams < 20 || kcal <= 0) return null;
  const perOz = Math.round((kcal / grams) * 28.35);
  return perOz >= 15 && perOz <= 120 ? perOz : null;
}

/**
 * The value for the feeding guide's calorie box: printed on a label, or for
 * fresh or raw food in a bowl, a rough per-ounce estimate.
 */
export function labelKcalForType(reading: FoodLabelReading): number | null {
  if (reading.source === "bowl") {
    return reading.foodType === "fresh" || reading.foodType === "raw"
      ? bowlKcalPerOz(reading)
      : null;
  }
  switch (reading.foodType) {
    case "dry":
      return reading.kcalPerCup;
    case "canned":
      return reading.kcalPerCan;
    case "fresh":
    case "raw":
    case "home_cooked":
      // Guide uses kcal per ounce for foods fed by weight.
      return reading.kcalPerKg ? Math.round(reading.kcalPerKg / 35.274) : null;
    default:
      return null;
  }
}

// Model image limit is about 5 MB of base64; photos are downsized in the browser.
export const FOOD_LABEL_PHOTO_MAX_BYTES = 3.5 * 1024 * 1024;

const FOOD_TYPES: LabelFoodType[] = [
  "dry",
  "canned",
  "fresh",
  "raw",
  "home_cooked",
  "unknown",
];

function text(value: unknown, max = 120): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function kcal(value: unknown, min: number, max: number): number | null {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? parseFloat(value.replace(/,/g, ""))
        : NaN;
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Math.round(n);
}

/** Parses the model's JSON reply; null when it isn't usable. */
export function parseFoodLabelReading(raw: string): FoodLabelReading | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const foodType = FOOD_TYPES.includes(data.foodType as LabelFoodType)
    ? (data.foodType as LabelFoodType)
    : "unknown";
  const ingredients = Array.isArray(data.ingredients)
    ? data.ingredients
        .map((i) => text(i, 60))
        .filter(Boolean)
        .slice(0, 12)
    : [];
  const groups: FoodPhotoGroup[] = ["protein", "vegetable", "grain", "kibble", "other"];
  const items: FoodPhotoItem[] = Array.isArray(data.items)
    ? data.items
        .filter((i): i is Record<string, unknown> => !!i && typeof i === "object")
        .map((i) => ({
          name: text(i.name, 60),
          group: groups.includes(i.group as FoodPhotoGroup)
            ? (i.group as FoodPhotoGroup)
            : "other",
          grams: kcal(i.grams, 1, 3000),
          kcal: kcal(i.kcal, 1, 5000),
        }))
        .filter((i) => i.name)
        .slice(0, 12)
    : [];
  const hazards = Array.isArray(data.hazards)
    ? data.hazards.map((h) => text(h, 80)).filter(Boolean).slice(0, 6)
    : [];
  const reading: FoodLabelReading = {
    readable: data.readable === true,
    source: data.source === "bowl" ? "bowl" : "label",
    brand: text(data.brand),
    productName: text(data.productName, 160),
    foodType,
    kcalPerCup: kcal(data.kcalPerCup, 150, 800),
    kcalPerCan: kcal(data.kcalPerCan, 30, 1500),
    kcalPerKg: kcal(data.kcalPerKg, 500, 7000),
    lifeStage: text(data.lifeStage, 60),
    ingredients,
    items,
    bowlKcal: kcal(data.bowlKcal, 1, 8000),
    confidence: data.confidence === "moderate" ? "moderate" : "low",
    hazards,
    retakeTip: text(data.retakeTip, 200),
  };
  return reading;
}
