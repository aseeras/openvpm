/**
 * Pure rules for visit follow-ups: which messages are due for a finished
 * visit, and what they say. The sweep (sweep.ts) loads the data and sends.
 *
 * Every follow-up is a normal Communications row tagged by dedupe key
 *   followup:check_in:<appointment id>
 *   followup:rebook:<appointment id>
 *   followup:review:<appointment id>
 * so each one is created at most once per visit, whether it was sent, left
 * as a draft, or discarded by staff.
 */
import {
  visitTypeKeywords,
  type VisitFollowUpSettings,
} from "./settings";

export type FollowUpKind = "check_in" | "rebook" | "review";

export const FOLLOW_UP_KEY_PREFIX = "followup:";

export const FOLLOW_UP_KINDS: readonly FollowUpKind[] = [
  "check_in",
  "rebook",
  "review",
];

export function followUpDedupeKey(
  kind: FollowUpKind,
  appointmentId: string,
): string {
  return `${FOLLOW_UP_KEY_PREFIX}${kind}:${appointmentId}`;
}

export function followUpKindFromKey(
  key: string | null | undefined,
): FollowUpKind | null {
  if (!key?.startsWith(FOLLOW_UP_KEY_PREFIX)) return null;
  const kind = key.slice(FOLLOW_UP_KEY_PREFIX.length).split(":")[0];
  return FOLLOW_UP_KINDS.includes(kind as FollowUpKind)
    ? (kind as FollowUpKind)
    : null;
}

export const FOLLOW_UP_LABEL: Record<FollowUpKind, string> = {
  check_in: "check-in",
  rebook: "rebook reminder",
  review: "review request",
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** A follow-up that is this late is dropped instead of sent. */
export const FOLLOW_UP_STALE_AFTER_MS: Record<FollowUpKind, number> = {
  check_in: 3 * DAY_MS,
  rebook: 7 * DAY_MS,
  review: 7 * DAY_MS,
};

/** Only ask once a year for a review from the same client. */
export const REVIEW_REPEAT_AFTER_MS = 365 * DAY_MS;

/** Visits older than this are never looked at. */
export const FOLLOW_UP_LOOKBACK_MS = 60 * DAY_MS;

/** Friendly local sending hours: 10:00 through 18:59. */
export const SEND_START_HOUR = 10;
export const SEND_END_HOUR = 19;

export function localHour(now: Date, timeZone: string | null | undefined) {
  const zone = timeZone?.trim();
  if (!zone) return null;
  try {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone,
        hour: "2-digit",
        hour12: false,
      })
        .formatToParts(now)
        .find((part) => part.type === "hour")?.value ?? "",
    );
    return Number.isNaN(hour) ? null : hour % 24;
  } catch {
    return null;
  }
}

/** Unknown time zones fail closed (no sending). */
export function withinSendingHours(
  now: Date,
  timeZone: string | null | undefined,
): boolean {
  const hour = localHour(now, timeZone);
  return hour !== null && hour >= SEND_START_HOUR && hour < SEND_END_HOUR;
}

/** Names marked "(demo)" or "(test)" are sample records, never contacted. */
export function looksLikeSampleRecord(
  ...names: Array<string | null | undefined>
): boolean {
  return names.some((name) => /\((demo|test|sample)\)/i.test(name ?? ""));
}

export function matchesRebookVisitType(
  typeName: string | null | undefined,
  visitTypes: string,
): boolean {
  const name = typeName?.toLowerCase() ?? "";
  if (!name) return false;
  return visitTypeKeywords(visitTypes).some((word) => name.includes(word));
}

export interface FinishedVisit {
  visitEnd: Date;
  typeName: string | null;
  patientDeceased: boolean;
  /** The pet has another (not cancelled) visit starting after this one. */
  hasLaterVisit: boolean;
  /** The client was already asked for a review in the last year. */
  reviewAskedRecently: boolean;
}

export function followUpDueAt(
  kind: FollowUpKind,
  visitEnd: Date,
  settings: VisitFollowUpSettings,
): Date {
  const days =
    kind === "check_in"
      ? settings.checkIn.daysAfter
      : kind === "rebook"
        ? settings.rebook.weeksAfter * 7
        : settings.review.daysAfter;
  return new Date(visitEnd.getTime() + days * DAY_MS);
}

/**
 * Which follow-ups are due for one finished visit right now. Sending hours,
 * consent and channel are decided by the caller.
 */
export function dueFollowUps(
  visit: FinishedVisit,
  settings: VisitFollowUpSettings,
  now: Date,
): FollowUpKind[] {
  if (settings.mode === "off" || visit.patientDeceased) return [];
  const due: FollowUpKind[] = [];
  const isDue = (kind: FollowUpKind) => {
    const at = followUpDueAt(kind, visit.visitEnd, settings).getTime();
    return (
      now.getTime() >= at &&
      now.getTime() < at + FOLLOW_UP_STALE_AFTER_MS[kind]
    );
  };
  if (settings.checkIn.enabled && isDue("check_in")) due.push("check_in");
  if (
    settings.rebook.enabled &&
    !visit.hasLaterVisit &&
    matchesRebookVisitType(visit.typeName, settings.rebook.visitTypes) &&
    isDue("rebook")
  ) {
    due.push("rebook");
  }
  if (
    settings.review.enabled &&
    !visit.reviewAskedRecently &&
    isDue("review")
  ) {
    due.push("review");
  }
  return due;
}

// ---------------------------------------------------------------------------
// Message text
// ---------------------------------------------------------------------------

export interface FollowUpMessageInput {
  clientFirstName: string | null;
  patientName: string;
  practiceName: string;
  practicePhone: string | null;
  visitEnd: Date;
  timeZone: string;
  weeksAfter: number;
  reviewUrl: string;
  bookingUrl: string | null;
}

function greeting(firstName: string | null) {
  const name = firstName?.trim();
  return name ? `Hi ${name}` : "Hi";
}

function visitDay(date: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "long",
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return date.toDateString();
  }
}

export function followUpMessage(
  kind: FollowUpKind,
  input: FollowUpMessageInput,
): string {
  const hi = greeting(input.clientFirstName);
  const pet = input.patientName.trim() || "your pet";
  const call = input.practicePhone ? ` or call ${input.practicePhone}` : "";
  switch (kind) {
    case "check_in":
      return `${hi}, this is ${input.practiceName}. We're checking in on ${pet} after the visit on ${visitDay(
        input.visitEnd,
        input.timeZone,
      )}. How is ${pet} doing? Just reply here with any questions.`;
    case "rebook": {
      const weeks =
        input.weeksAfter === 1 ? "a week" : `${input.weeksAfter} weeks`;
      const online = input.bookingUrl
        ? ` You can also pick a time here: ${input.bookingUrl}`
        : "";
      return `${hi}, it's been ${weeks} since ${pet}'s last session with ${input.practiceName}. Would you like to book the next one? Reply here${call}.${online}`;
    }
    case "review":
      return `${hi}, thank you for trusting ${input.practiceName} with ${pet}! If you were happy with the visit, would you leave us a quick review? ${input.reviewUrl} It helps other pet owners find us.`;
  }
}

export function followUpEmailSubject(
  kind: FollowUpKind,
  patientName: string,
  practiceName: string,
): string {
  switch (kind) {
    case "check_in":
      return `How is ${patientName} doing?`;
    case "rebook":
      return `Time to book ${patientName}'s next session`;
    case "review":
      return `Thank you from ${practiceName}`;
  }
}

/** Communications subject; drafts carry the phone so Inbox "Send" can text it. */
export function followUpSubject(opts: {
  kind: FollowUpKind;
  patientName: string;
  to: string;
  draft: boolean;
  note?: string;
}): string {
  const base = `Visit follow-up (${FOLLOW_UP_LABEL[opts.kind]}) for ${opts.patientName} to ${opts.to}`;
  const note = opts.note ? ` [${opts.note}]` : "";
  return `${base}${opts.draft ? " (draft)" : ""}${note}`.slice(0, 255);
}

export function sentByStaffSubject(subject: string | null): string {
  const base = (subject ?? "Visit follow-up")
    .replace(/ \(draft\)/, "")
    .replace(/ \[[^\]]*\]$/, "");
  return `${base} (sent by staff)`.slice(0, 255);
}

/** Pull the email address back out of an email follow-up draft's subject. */
export function emailFromFollowUpSubject(subject: string | null) {
  return (
    subject?.match(/ to ([^\s@]+@[^\s@]+\.[^\s@)]+)(?=$|\s)/)?.[1] ?? null
  );
}
