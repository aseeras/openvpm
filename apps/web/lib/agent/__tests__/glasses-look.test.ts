import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRunContextPrompt } from "../runner";
import { AGENT_PHOTO_MAX_BASE64, isBase64Jpeg } from "../policy";

describe("glasses photo questions", () => {
  it("accept only base64 JPEG", () => {
    expect(isBase64Jpeg("/9j/4AAQSkZJRgABAQ==")).toBe(true);
    expect(isBase64Jpeg("iVBORw0KGgo=")).toBe(false); // PNG
    expect(isBase64Jpeg("/9j/<script>")).toBe(false);
    expect(isBase64Jpeg("")).toBe(false);
  });

  it("tell the model a photo is attached and keep advice cited and hands-on", () => {
    const prompt = buildRunContextPrompt({
      now: new Date("2026-12-14T12:00:00Z"),
      timeZone: "America/New_York",
      hints: { voice: true, voiceApproval: true, photo: true },
    });
    expect(prompt).toContain("smart glasses is attached");
    expect(prompt).toContain("lookup_acupuncture_point");
    expect(prompt).toContain("confirm by palpation");
    expect(prompt).toContain("No drugs");
  });

  it("say nothing about a photo when there is none", () => {
    const prompt = buildRunContextPrompt({
      now: new Date("2026-12-14T12:00:00Z"),
      timeZone: "America/New_York",
      hints: { voice: true },
    });
    expect(prompt).not.toContain("smart glasses is attached");
  });

  it("the voice endpoint takes a bounded JPEG photo and passes it on", () => {
    const route = readFileSync("app/api/assistant/ask/route.ts", "utf8");
    expect(route).toContain(".max(AGENT_PHOTO_MAX_BASE64)");
    expect(route).toContain(".refine(isBase64Jpeg)");
    expect(route).toContain("photo: input.data.photo");
    expect(AGENT_PHOTO_MAX_BASE64).toBeLessThanOrEqual(2_000_000);
  });
});
