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

/** The usual reason when a clinician ticks "No home care needed". */
export const DEFAULT_NO_HOME_CARE_REASON =
  "No special home care needed after this visit.";
