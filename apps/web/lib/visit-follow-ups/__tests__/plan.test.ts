import { describe, expect, it } from "vitest";
import {
  dueFollowUps,
  emailFromFollowUpSubject,
  followUpDedupeKey,
  followUpKindFromKey,
  followUpMessage,
  followUpSubject,
  looksLikeSampleRecord,
  matchesRebookVisitType,
  sentByStaffSubject,
  withinSendingHours,
  type FinishedVisit,
} from "../plan";
import { phoneFromAssistantSubject } from "@/lib/texting-assistant/assistant";
import { parseReplyMood } from "../reply-mood";
import {
  DEFAULT_VISIT_FOLLOW_UP_SETTINGS,
  safeReviewUrl,
  visitFollowUpSettingsFrom,
  type VisitFollowUpSettings,
} from "../settings";
import { pickFollowUpChannel } from "../sweep";

const DAY = 24 * 60 * 60 * 1000;
const visitEnd = new Date("2027-02-01T16:00:00Z");

const on: VisitFollowUpSettings = {
  ...DEFAULT_VISIT_FOLLOW_UP_SETTINGS,
  mode: "live",
  since: "2027-01-01T00:00:00.000Z",
  review: { enabled: true, url: "https://g.page/r/abc/review", daysAfter: 4 },
};

const visit = (patch: Partial<FinishedVisit> = {}): FinishedVisit => ({
  visitEnd,
  typeName: "Follow-up acupuncture",
  patientDeceased: false,
  hasLaterVisit: false,
  reviewAskedRecently: false,
  ...patch,
});

const at = (ms: number) => new Date(visitEnd.getTime() + ms);

describe("visit follow-up settings", () => {
  it("defaults to off", () => {
    expect(visitFollowUpSettingsFrom(null)).toEqual(
      DEFAULT_VISIT_FOLLOW_UP_SETTINGS,
    );
    expect(visitFollowUpSettingsFrom({ visitFollowUps: "yes" }).mode).toBe(
      "off",
    );
  });

  it("keeps review requests off without a safe https link", () => {
    const parsed = visitFollowUpSettingsFrom({
      visitFollowUps: {
        mode: "live",
        review: { enabled: true, url: "http://example.com/review" },
      },
    });
    expect(parsed.review.enabled).toBe(false);
    expect(parsed.review.url).toBe("");
    expect(safeReviewUrl("javascript:alert(1)")).toBe("");
    expect(safeReviewUrl(" https://g.page/r/abc/review ")).toBe(
      "https://g.page/r/abc/review",
    );
  });

  it("clamps out-of-range numbers back to defaults", () => {
    const parsed = visitFollowUpSettingsFrom({
      visitFollowUps: {
        mode: "draft",
        checkIn: { enabled: true, daysAfter: 99 },
        rebook: { enabled: true, weeksAfter: 0, visitTypes: "acupuncture" },
      },
    });
    expect(parsed.checkIn.daysAfter).toBe(2);
    expect(parsed.rebook.weeksAfter).toBe(3);
  });
});

describe("dueFollowUps", () => {
  it("sends nothing before the check-in day", () => {
    expect(dueFollowUps(visit(), on, at(DAY))).toEqual([]);
  });

  it("is due on the check-in day and drops it once stale", () => {
    expect(dueFollowUps(visit(), on, at(2 * DAY + 60_000))).toEqual([
      "check_in",
    ]);
    expect(dueFollowUps(visit(), on, at(5 * DAY + 60_000))).not.toContain(
      "check_in",
    );
  });

  it("asks for a review after the configured days, once a year", () => {
    expect(dueFollowUps(visit(), on, at(4 * DAY + 60_000))).toContain(
      "review",
    );
    expect(
      dueFollowUps(
        visit({ reviewAskedRecently: true }),
        on,
        at(4 * DAY + 60_000),
      ),
    ).not.toContain("review");
  });

  it("reminds to rebook only matching visit types with nothing booked", () => {
    const when = at(21 * DAY + 60_000);
    expect(dueFollowUps(visit(), on, when)).toEqual(["rebook"]);
    expect(dueFollowUps(visit({ hasLaterVisit: true }), on, when)).toEqual([]);
    expect(
      dueFollowUps(visit({ typeName: "Telehealth recheck" }), on, when),
    ).toEqual([]);
  });

  it("never follows up on a deceased pet or when off", () => {
    const when = at(2 * DAY + 60_000);
    expect(dueFollowUps(visit({ patientDeceased: true }), on, when)).toEqual(
      [],
    );
    expect(dueFollowUps(visit(), { ...on, mode: "off" }, when)).toEqual([]);
  });

  it("matches visit types case-insensitively on any keyword", () => {
    expect(
      matchesRebookVisitType(
        "Initial exam & first ACUPUNCTURE",
        "rehab, acupuncture",
      ),
    ).toBe(true);
    expect(matchesRebookVisitType("Rehab & therapeutic exercise", "")).toBe(
      false,
    );
  });
});

describe("sending hours and sample records", () => {
  it("only sends 10 AM to 7 PM local time", () => {
    const zone = "America/New_York";
    expect(withinSendingHours(new Date("2027-02-03T14:30:00Z"), zone)).toBe(
      false,
    ); // 9:30 AM ET
    expect(withinSendingHours(new Date("2027-02-03T15:00:00Z"), zone)).toBe(
      true,
    ); // 10 AM ET
    expect(withinSendingHours(new Date("2027-02-04T00:00:00Z"), zone)).toBe(
      false,
    ); // 7 PM ET
    expect(withinSendingHours(new Date("2027-02-03T15:00:00Z"), null)).toBe(
      false,
    );
  });

  it("skips names marked demo or test", () => {
    expect(looksLikeSampleRecord("Bear (demo)")).toBe(true);
    expect(looksLikeSampleRecord("Rocky (Test)", "Casey")).toBe(true);
    expect(looksLikeSampleRecord("Bear", "Melody")).toBe(false);
  });
});

describe("follow-up messages", () => {
  const input = {
    clientFirstName: "Melody",
    patientName: "Bear",
    practiceName: "ZenPaws",
    practicePhone: "(813) 341-3102",
    visitEnd,
    timeZone: "America/New_York",
    weeksAfter: 3,
    reviewUrl: "https://g.page/r/abc/review",
    bookingUrl: "https://app.example.org/book/clinic",
  };

  it("writes a friendly check-in naming the pet and the visit day", () => {
    expect(followUpMessage("check_in", input)).toBe(
      "Hi Melody, this is ZenPaws. We're checking in on Bear after the visit on Monday, Feb 1. How is Bear doing? Just reply here with any questions.",
    );
  });

  it("offers reply, call, and online booking in the rebook reminder", () => {
    const text = followUpMessage("rebook", input);
    expect(text).toContain("3 weeks since Bear's last session");
    expect(text).toContain("call (813) 341-3102");
    expect(text).toContain("https://app.example.org/book/clinic");
  });

  it("includes the review link", () => {
    expect(followUpMessage("review", input)).toContain(
      "https://g.page/r/abc/review",
    );
  });
});

describe("follow-up keys and subjects", () => {
  it("round-trips the kind from the dedupe key", () => {
    const key = followUpDedupeKey("review", "appt-1");
    expect(key).toBe("followup:review:appt-1");
    expect(followUpKindFromKey(key)).toBe("review");
    expect(followUpKindFromKey("assistant:reply:1")).toBeNull();
  });

  it("keeps the phone readable for the Inbox Send button", () => {
    const subject = followUpSubject({
      kind: "check_in",
      patientName: "Bear",
      to: "+18135550123",
      draft: true,
    });
    expect(phoneFromAssistantSubject(subject)).toBe("+18135550123");
    expect(sentByStaffSubject(subject)).toBe(
      "Visit follow-up (check-in) for Bear to +18135550123 (sent by staff)",
    );
  });

  it("keeps the email address readable for email drafts", () => {
    const subject = followUpSubject({
      kind: "review",
      patientName: "Bear",
      to: "owner@zenpaws.dev",
      draft: true,
      note: "no reply to the check-in yet",
    });
    expect(emailFromFollowUpSubject(subject)).toBe("owner@zenpaws.dev");
    expect(sentByStaffSubject(subject)).toBe(
      "Visit follow-up (review request) for Bear to owner@zenpaws.dev (sent by staff)",
    );
  });
});

describe("pickFollowUpChannel", () => {
  const base = {
    clientPhone: "(813) 341-3102",
    smsConsent: true,
    preferredContactMethod: "phone",
    clientEmail: "owner@zenpaws.dev",
    emailSuppressed: false,
  };

  it("texts when the owner agreed to texts", () => {
    expect(pickFollowUpChannel(base)).toEqual({
      channel: "sms",
      to: "+18133413102",
    });
  });

  it("emails without text consent or when email is preferred", () => {
    expect(pickFollowUpChannel({ ...base, smsConsent: false })).toEqual({
      channel: "email",
      to: "owner@zenpaws.dev",
    });
    expect(
      pickFollowUpChannel({ ...base, preferredContactMethod: "email" }),
    ).toEqual({ channel: "email", to: "owner@zenpaws.dev" });
  });

  it("never uses fixture numbers, reserved domains or suppressed email", () => {
    expect(
      pickFollowUpChannel({
        ...base,
        clientPhone: "813-555-0123",
        clientEmail: "owner@example.com",
      }),
    ).toBeNull();
    expect(
      pickFollowUpChannel({
        ...base,
        smsConsent: false,
        emailSuppressed: true,
      }),
    ).toBeNull();
  });
});

describe("parseReplyMood", () => {
  it("reads the model's JSON and defaults to unclear", () => {
    expect(parseReplyMood('{"mood": "happy"}')).toBe("happy");
    expect(parseReplyMood('{"mood":"concern"}')).toBe("concern");
    expect(parseReplyMood("sure!")).toBe("unclear");
  });
});
