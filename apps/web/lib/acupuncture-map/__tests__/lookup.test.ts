import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { MAP_POINTS } from "../points";
import { lookupPoint, lookupTutorial, pictureKey, pictureKeyCodes, resolvePoint, resolveTutorial } from "../lookup";
import { AcupointPicture, acupointFrame } from "@/components/acupuncture/acupoint-picture";
import { ACUPUNCTURE_TOOLS, answerPicture } from "@/lib/agent/acupuncture-tools";
import { AGENT_TOOLS } from "@/lib/agent/tools";
import type { AgentToolContext } from "@/lib/agent/tool-kit";

describe("resolvePoint", () => {
  it.each([
    ["ST-36", "ST-36"],
    ["st36", "ST-36"],
    ["ST 36", "ST-36"],
    ["S T 36", "ST-36"],
    ["stomach 36", "ST-36"],
    ["Stomach thirty six", "ST-36"],
    ["where is stomach 36 on a big dog", "ST-36"],
    ["Zu San Li", "ST-36"],
    ["bai hui", "Bai-hui"],
    ["Governing Vessel 20", "GV-20"],
    ["large intestine 4", "LI-4"],
    ["kidney 3", "KID-3"],
    ["KI3", "KID-3"],
    ["what does gb 34 do", "GB-34"],
  ])("finds %s", (query, code) => {
    expect(resolvePoint(query)?.point.code).toBe(code);
  });

  it("finds points that are used in protocols but not drawn", () => {
    expect(resolvePoint("GB-33")).toMatchObject({ kind: "unmapped" });
  });

  it("returns null for something that is not a point", () => {
    expect(resolvePoint("banana")).toBeNull();
  });
});

describe("lookupPoint", () => {
  it("gives the cited location and source", () => {
    const answer = lookupPoint("GV-20");
    expect(answer).toMatchObject({ found: true, code: "GV-20", locationCited: true });
    if (!answer.found) throw new Error("not found");
    expect(answer.locationSource?.short).toBeTruthy();
    expect(answer.depth?.text).toContain("cun");
  });

  it("turns depth into millimetres from the forearm length", () => {
    const answer = lookupPoint("GV-20", { elbowToCarpusCm: 12 });
    if (!answer.found) throw new Error("not found");
    // 0.5 cun at 1 cm per cun
    expect(answer.depth?.mm).toBe("5 mm");
  });

  it("gives only a rough range from the size", () => {
    const answer = lookupPoint("GV-20", { size: "large" });
    if (!answer.found) throw new Error("not found");
    expect(answer.depth?.mm).toBeUndefined();
    expect(answer.depth?.roughMmForSize).toContain("large dog");
  });

  it("says when a point is not drawn and has no cited location", () => {
    const answer = lookupPoint("TH-14");
    expect(answer).toMatchObject({ found: true, notDrawn: true, locationCited: false });
  });

  it("suggests nothing it cannot find", () => {
    expect(lookupPoint("xyz-99")).toMatchObject({ found: false });
  });
});

describe("tutorials", () => {
  it.each([
    ["IVDD", "thoracolumbar-disc"],
    ["neck pain from a disc", "cervical-disc"],
    ["hip arthritis", "osteoarthritis"],
    ["car sickness", "nausea-vomiting"],
    ["nervous at the exam", "fear-stress"],
    ["seizures", "seizure-support"],
  ])("finds %s", (query, id) => {
    expect(resolveTutorial(query)?.id).toBe(id);
  });

  it("returns steps, a plan and sources for the dog", () => {
    const t = lookupTutorial("IVDD", { size: "large", age: "senior" });
    if (!t.found) throw new Error("not found");
    expect(t.steps.length).toBeGreaterThan(0);
    expect(t.plan.length).toBeGreaterThan(0);
    expect(t.sources.length).toBeGreaterThan(0);
    expect(t.safety.length).toBeGreaterThan(0);
  });
});

describe("lens picture", () => {
  it("has a frame for every drawn point, inside the drawing", () => {
    for (const p of MAP_POINTS) {
      const frame = acupointFrame(p.code);
      expect(frame, p.code).not.toBeNull();
      const { box } = frame!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.size).toBeLessThanOrEqual(1000);
      expect(box.y + box.size).toBeLessThanOrEqual(600);
    }
  });

  it("uses the close-up leg view for a leg point", () => {
    expect(acupointFrame("ST-36")?.view).toBe("legs");
  });

  it("renders a 600 x 600 SVG with the point's code", () => {
    const svg = renderToStaticMarkup(createElement(AcupointPicture, { code: "ST-36" }));
    expect(svg).toContain('width="600"');
    expect(svg).toContain(">ST-36</text>");
  });

  it("draws nothing for an unknown or undrawn point", () => {
    expect(acupointFrame("TH-14")).toBeNull();
    expect(renderToStaticMarkup(createElement(AcupointPicture, { code: "nope" }))).toBe("");
  });
});

describe("assistant tools", () => {
  const ctx = (role: string): AgentToolContext => ({
    db: {} as AgentToolContext["db"],
    practiceId: "p",
    userId: "u",
    staffUser: { id: "u", name: "Dr. Example", role },
  });
  const lookup = ACUPUNCTURE_TOOLS.find((t) => t.name === "lookup_acupuncture_point")!;

  it("are registered, read-only and for signed-in staff", () => {
    const names = AGENT_TOOLS.map((t) => t.name);
    expect(names).toContain("lookup_acupuncture_point");
    expect(names).toContain("get_acupuncture_tutorial");
    for (const t of ACUPUNCTURE_TOOLS) {
      expect(t.readOnly).toBe(true);
      expect(t.requiresStaffUser).toBe(true);
    }
  });

  it("answer veterinarians and admins only", async () => {
    await expect(lookup.execute({ point: "ST-36" }, ctx("veterinarian"))).resolves.toMatchObject({ found: true });
    await expect(lookup.execute({ point: "ST-36" }, ctx("admin"))).resolves.toMatchObject({ found: true });
    await expect(lookup.execute({ point: "ST-36" }, ctx("receptionist"))).rejects.toThrow(/veterinarians/);
  });

  it("picture the points an answer is about on the lens", () => {
    expect(
      answerPicture([
        { name: "lookup_acupuncture_point", result: { found: true, code: "ST-36" } },
        { name: "lookup_acupuncture_point", result: { found: true, code: "TH-14", notDrawn: true } },
        { name: "lookup_acupuncture_point", error: "nope" },
      ]),
    ).toBe("ST-36");
    expect(
      answerPicture([
        { name: "lookup_acupuncture_point", result: { found: true, code: "ST-36" } },
        { name: "lookup_acupuncture_point", result: { found: true, code: "GB-30" } },
      ]),
    ).toBe("ST-36+GB-30");
    // A treatment plan wins over single lookups and shows all of its drawn points.
    const plan = lookupTutorial("hip arthritis");
    if (!plan.found) throw new Error("no plan");
    const key = answerPicture([
      { name: "lookup_acupuncture_point", result: { found: true, code: "ST-36" } },
      { name: "get_acupuncture_tutorial", result: plan },
    ]);
    expect(key).toContain("+");
    expect(pictureKeyCodes(key!).length).toBeGreaterThan(1);
    // No tool used: points the answer names.
    expect(answerPicture([], "Try Bai Hui and ST 36, then GB-30.")).toBe("Bai-hui+ST-36+GB-30");
    expect(answerPicture([{ name: "get_my_day", result: {} }], "You have three visits.")).toBeNull();
  });

  it("draw a plan picture with every point circled or named", () => {
    const plan = lookupTutorial("thoracolumbar IVDD");
    if (!plan.found) throw new Error("no plan");
    const key = pictureKey(plan.plan.flatMap((p) => p.points))!;
    const frame = acupointFrame(key)!;
    expect(frame).not.toBeNull();
    expect([...frame.codes, ...frame.elsewhere].sort()).toEqual(pictureKeyCodes(key).sort());
    const svg = renderToStaticMarkup(createElement(AcupointPicture, { code: key }));
    for (const code of frame.codes) expect(svg).toContain(`>${code}<`);
  });
});
