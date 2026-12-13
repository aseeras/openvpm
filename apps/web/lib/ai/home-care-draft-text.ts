import { CLOSEOUT_INSTRUCTIONS_MAX_LENGTH } from "@/lib/encounters/closeout-policy";

/**
 * Browser-safe helpers for the home-care AI draft. Kept apart from
 * home-care-draft.ts so the closeout form can use them without pulling in
 * the AI provider code.
 */

export const NEXT_VISIT_MAX_LENGTH = 500;

/**
 * The text that goes into the home-care box: the instructions, then the
 * suggested next visit as its own closing paragraph so the owner sees it.
 */
export function homeCareWithNextVisit(draft: {
  homeCare: string;
  nextVisit: string;
}): string {
  const homeCare = draft.homeCare.trim();
  const nextVisit = draft.nextVisit.trim();
  const combined = nextVisit
    ? `${homeCare}\n\nNext visit: ${nextVisit}`
    : homeCare;
  return combined.slice(0, CLOSEOUT_INSTRUCTIONS_MAX_LENGTH);
}

/**
 * Home-care text without a closing "Next visit: ..." paragraph. Used where
 * the next visit is shown on its own, so the owner does not read it twice.
 */
export function homeCareWithoutNextVisit(text: string): string {
  return text.replace(/(?:^|\n\s*\n)Next visit:[^\n]*\s*$/, "").trim();
}

/** The closing "Next visit: ..." text of the home-care box, if any. */
export function nextVisitFromHomeCare(text: string | null | undefined): string | null {
  const match = text?.match(/(?:^|\n\s*\n)Next visit:([^\n]*)\s*$/);
  return match ? match[1].trim() || null : null;
}

/** The usual reason when a clinician ticks "No home care needed". */
export const DEFAULT_NO_HOME_CARE_REASON =
  "No special home care needed after this visit.";

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  eight: 8,
};

/**
 * Reads the recheck interval out of a suggested next-visit sentence ("in
 * about 2 weeks", "in 1 to 2 weeks", "in a month"). Returns whole weeks, or
 * null when no interval is stated. For a range, the shorter end is used.
 */
export function weeksFromNextVisit(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text
    .toLowerCase()
    .match(/\b(\d{1,2}|a|an|one|two|three|four|five|six|eight)\s*(?:(?:-|to|or)\s*\S+\s*)?(week|month)s?\b/);
  if (!match) return null;
  const count = /^\d+$/.test(match[1]!)
    ? Number(match[1])
    : NUMBER_WORDS[match[1]!];
  if (!count) return null;
  const weeks = match[2] === "month" ? count * 4 : count;
  return weeks >= 1 && weeks <= 52 ? weeks : null;
}

/** Adds whole weeks to a YYYY-MM-DD date. */
export function addWeeksToDateInput(dateInput: string, weeks: number): string {
  const [year, month, day] = dateInput.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + weeks * 7));
  return date.toISOString().slice(0, 10);
}
