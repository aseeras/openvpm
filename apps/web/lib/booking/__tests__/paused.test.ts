import { describe, expect, it } from "vitest";
import { pausedMessageFor } from "@/lib/booking/paused";
import {
  bookingPageConfigInput,
  parseBookingPageConfig,
} from "@/lib/booking/page-config";

describe("booking pause message", () => {
  it("is shown only while the page is unpublished", () => {
    const config = { pausedMessage: "We open in March." };
    expect(pausedMessageFor({ published: false, config })).toBe(
      "We open in March.",
    );
    expect(pausedMessageFor({ published: true, config })).toBeNull();
  });

  it("is off when empty, missing or malformed", () => {
    expect(pausedMessageFor({ published: false, config: {} })).toBeNull();
    expect(
      pausedMessageFor({ published: false, config: { pausedMessage: "   " } }),
    ).toBeNull();
    expect(
      pausedMessageFor({ published: false, config: { pausedMessage: 42 } }),
    ).toBeNull();
    expect(pausedMessageFor({ published: false, config: null })).toBeNull();
  });

  it("round-trips through the settings form and caps its length", () => {
    const parsed = parseBookingPageConfig({ pausedMessage: " Back soon " });
    expect(parsed.pausedMessage).toBe("Back soon");
    expect(bookingPageConfigInput.parse(parsed).pausedMessage).toBe("Back soon");
    expect(() =>
      bookingPageConfigInput.parse({ pausedMessage: "x".repeat(501) }),
    ).toThrow();
    expect(
      parseBookingPageConfig({ pausedMessage: "x".repeat(501) }).pausedMessage,
    ).toBe("");
  });
});
