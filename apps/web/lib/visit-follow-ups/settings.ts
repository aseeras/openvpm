/**
 * Per-practice settings for automatic visit follow-ups, stored under
 * `practices.settings.visitFollowUps`. Everything defaults to off: a practice
 * opts in, and can start in "draft" mode where every follow-up waits in the
 * Inbox for staff to send.
 */

export type VisitFollowUpMode = "off" | "draft" | "live";

export interface VisitFollowUpSettings {
  mode: VisitFollowUpMode;
  /**
   * When follow-ups were turned on (ISO time). Only visits finished after
   * this get follow-ups, so turning the feature on never messages owners
   * about older visits.
   */
  since: string | null;
  checkIn: {
    enabled: boolean;
    /** Days after the finished visit. */
    daysAfter: number;
  };
  rebook: {
    enabled: boolean;
    /** Weeks after the finished visit, if nothing else is booked. */
    weeksAfter: number;
    /**
     * Comma-separated words matched against the visit type name
     * (case-insensitive). Only matching visits get a rebook reminder.
     */
    visitTypes: string;
  };
  review: {
    enabled: boolean;
    /** Where the owner leaves a review, e.g. a Google review link. */
    url: string;
    /** Days after the finished visit. */
    daysAfter: number;
  };
}

export const VISIT_FOLLOW_UP_URL_MAX_LENGTH = 500;
export const VISIT_FOLLOW_UP_TYPES_MAX_LENGTH = 200;

export const CHECK_IN_DAYS_RANGE = { min: 1, max: 14 } as const;
export const REBOOK_WEEKS_RANGE = { min: 1, max: 26 } as const;
export const REVIEW_DAYS_RANGE = { min: 1, max: 30 } as const;

export const DEFAULT_VISIT_FOLLOW_UP_SETTINGS: VisitFollowUpSettings = {
  mode: "off",
  since: null,
  checkIn: { enabled: true, daysAfter: 2 },
  rebook: { enabled: true, weeksAfter: 3, visitTypes: "acupuncture" },
  review: { enabled: false, url: "", daysAfter: 4 },
};

function intIn(
  value: unknown,
  range: { min: number; max: number },
  fallback: number,
): number {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= range.min &&
    value <= range.max
    ? value
    : fallback;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

/** Only https links are sent to clients. */
export function safeReviewUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim().slice(0, VISIT_FOLLOW_UP_URL_MAX_LENGTH);
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" && url.hostname.includes(".")
      ? trimmed
      : "";
  } catch {
    return "";
  }
}

export function visitTypeKeywords(visitTypes: string): string[] {
  return [
    ...new Set(
      visitTypes
        .split(",")
        .map((word) => word.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

export function visitFollowUpSettingsFrom(
  practiceSettings: unknown,
): VisitFollowUpSettings {
  const raw = record(record(practiceSettings).visitFollowUps);
  const defaults = DEFAULT_VISIT_FOLLOW_UP_SETTINGS;
  const checkIn = record(raw.checkIn);
  const rebook = record(raw.rebook);
  const review = record(raw.review);
  const url = safeReviewUrl(review.url);
  const since =
    typeof raw.since === "string" && !Number.isNaN(Date.parse(raw.since))
      ? new Date(raw.since).toISOString()
      : null;
  return {
    mode: raw.mode === "draft" || raw.mode === "live" ? raw.mode : "off",
    since,
    checkIn: {
      enabled:
        typeof checkIn.enabled === "boolean"
          ? checkIn.enabled
          : defaults.checkIn.enabled,
      daysAfter: intIn(
        checkIn.daysAfter,
        CHECK_IN_DAYS_RANGE,
        defaults.checkIn.daysAfter,
      ),
    },
    rebook: {
      enabled:
        typeof rebook.enabled === "boolean"
          ? rebook.enabled
          : defaults.rebook.enabled,
      weeksAfter: intIn(
        rebook.weeksAfter,
        REBOOK_WEEKS_RANGE,
        defaults.rebook.weeksAfter,
      ),
      visitTypes:
        typeof rebook.visitTypes === "string"
          ? rebook.visitTypes.trim().slice(0, VISIT_FOLLOW_UP_TYPES_MAX_LENGTH)
          : defaults.rebook.visitTypes,
    },
    review: {
      // A review request needs somewhere to send people.
      enabled: review.enabled === true && url !== "",
      url,
      daysAfter: intIn(
        review.daysAfter,
        REVIEW_DAYS_RANGE,
        defaults.review.daysAfter,
      ),
    },
  };
}
