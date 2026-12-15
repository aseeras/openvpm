import { describe, expect, it } from "vitest";
import {
  callerNeedsReview,
  callerReasonFromNotes,
  keptCallerNotes,
  notesNeedCallerReview,
} from "../caller-review";
import { QUO_CALLER_CLIENT_SOURCE } from "@/lib/messaging/quo-caller-clients";

const CALLER_NOTES = [
  "Needs review: created automatically from a phone call on Dec 14, 2026. The AI phone agent took these details, so check the spelling.",
  "Reason for calling: Acupuncture for her senior dog's hips",
].join("\n");

describe("phone caller review", () => {
  it("uses the same source tag as the phone assistant", () => {
    expect(QUO_CALLER_CLIENT_SOURCE).toBe("quo_call");
  });

  it("treats only phone-assistant clients with a Needs review line as waiting", () => {
    expect(
      callerNeedsReview({ externalSource: "quo_call", notes: CALLER_NOTES }),
    ).toBe(true);
    expect(
      callerNeedsReview({ externalSource: null, notes: CALLER_NOTES }),
    ).toBe(false);
    expect(
      callerNeedsReview({
        externalSource: "quo_call",
        notes: "Kept: confirmed Dec 15, 2026 by Dr. Blake.",
      }),
    ).toBe(false);
    expect(callerNeedsReview({ externalSource: "quo_call", notes: null })).toBe(
      false,
    );
    expect(notesNeedCallerReview("Other note\n  needs review: later line")).toBe(
      true,
    );
    expect(notesNeedCallerReview("Mentions needs review: mid-line")).toBe(
      false,
    );
  });

  it("reads the reason for calling", () => {
    expect(callerReasonFromNotes(CALLER_NOTES)).toBe(
      "Acupuncture for her senior dog's hips",
    );
    expect(callerReasonFromNotes("Needs review: x")).toBeNull();
  });

  it("replaces the Needs review line with who kept the caller and keeps other notes", () => {
    const notes = keptCallerNotes(CALLER_NOTES, {
      confirmedBy: "Dr. Jennifer Blake",
      dateLabel: "Dec 15, 2026",
    });
    expect(notes).toBe(
      [
        "Kept: confirmed Dec 15, 2026 by Dr. Jennifer Blake that this caller will use our services.",
        "Reason for calling: Acupuncture for her senior dog's hips",
      ].join("\n"),
    );
    expect(notesNeedCallerReview(notes)).toBe(false);
    expect(
      keptCallerNotes("Needs review: x", { confirmedBy: null, dateLabel: "Dec 15, 2026" }),
    ).toBe("Kept: confirmed Dec 15, 2026 that this caller will use our services.");
  });
});
