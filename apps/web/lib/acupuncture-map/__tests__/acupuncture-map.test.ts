import { describe, expect, it } from "vitest";
import {
  MAP_POINTS,
  UNMAPPED_POINTS,
  cunFromForearm,
  cunTextToMm,
  MAP_VIEWS,
  findMapPoint,
  findUnmappedPoint,
  marksInView,
  spinalSpanX,
} from "../points";
import { SOURCES } from "../sources";
import {
  DEFAULT_DOG,
  GENERAL_SAFETY,
  TUTORIALS,
  allTutorialCodes,
  defaultOptions,
  findTutorial,
  generalDogNotes,
  localSpinalPlan,
  type DogProfile,
  type Note,
} from "../tutorials";
import { normalizePointCode } from "@/lib/holistic/tcm-reference";

const allNotes = (): Note[] => {
  const dogs: DogProfile[] = [
    DEFAULT_DOG,
    { ...DEFAULT_DOG, age: "senior", size: "toy", headShape: "brachycephalic", conditions: ["pregnant", "cancer", "bleeding", "fearful", "muscleAtrophy", "skinInfection"] },
  ];
  return [
    ...GENERAL_SAFETY,
    ...dogs.flatMap(generalDogNotes),
    ...TUTORIALS.flatMap((t) => [
      ...t.evidence,
      ...t.session,
      ...t.steps,
      ...dogs.flatMap((d) => t.dogNotes(defaultOptions(t), d)),
    ]),
  ];
};

describe("acupuncture map points", () => {
  it("has unique codes", () => {
    const keys = [...MAP_POINTS, ...UNMAPPED_POINTS].map((p) => normalizePointCode(p.code));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("draws every point inside the map", () => {
    for (const p of MAP_POINTS) {
      expect(p.marks.length, p.code).toBeGreaterThan(0);
      for (const m of p.marks) {
        expect(m.x, p.code).toBeGreaterThanOrEqual(0);
        expect(m.x, p.code).toBeLessThanOrEqual(1000);
        expect(m.y, p.code).toBeGreaterThanOrEqual(0);
        expect(m.y, p.code).toBeLessThanOrEqual(600);
      }
    }
  });

  it("only cites sources that exist", () => {
    for (const p of MAP_POINTS) {
      if (p.locationSource) expect(SOURCES[p.locationSource], p.code).toBeDefined();
      if (p.depth) expect(SOURCES[p.depth.source], p.code).toBeDefined();
    }
  });

  it("mirrors paired back points to both sides", () => {
    const bl23 = findMapPoint("BL-23")!;
    const marks = marksInView(bl23, "dorsal");
    expect(marks).toHaveLength(2);
    expect(marks[0]!.y + marks[1]!.y).toBe(600);
    expect(marksInView(findMapPoint("Bai-hui")!, "dorsal")).toHaveLength(1);
  });

  it("turns cun into millimetres from the forearm", () => {
    const cun = cunFromForearm(12)!; // 12 cm forearm -> 1 cm per cun
    expect(cun).toBe(1);
    expect(cunTextToMm("0.5-1.0 cun, perpendicular", cun)).toBe("5-10 mm");
    expect(cunTextToMm("0.5 cun", 1.5)).toBe("8 mm");
    expect(cunFromForearm(0)).toBeNull();
  });
});

describe("acupuncture tutorials", () => {
  it("only uses points that are on the map or listed as not yet mapped", () => {
    for (const t of TUTORIALS) {
      for (const code of allTutorialCodes(t)) {
        expect(findMapPoint(code) ?? findUnmappedPoint(code), `${t.id}: ${code}`).toBeDefined();
      }
    }
  });

  it("cites a source on every protocol item", () => {
    for (const t of TUTORIALS) {
      expect(t.sources.length).toBeGreaterThan(0);
      for (const item of t.build(defaultOptions(t), DEFAULT_DOG)) {
        expect(SOURCES[item.source], `${t.id}: ${item.label}`).toBeDefined();
      }
    }
  });

  it("never gives a drug dose", () => {
    const text = allNotes().map((n) => n.text).join("\n") +
      TUTORIALS.map((t) => t.summary + t.build(defaultOptions(t), DEFAULT_DOG).map((i) => i.note ?? "").join(" ")).join("\n");
    expect(text).not.toMatch(/\bmg\b|mg\/kg|\bml\b|tablet|capsule|\bdose\b/i);
  });

  it("adds the published extra points for grade, age and muscle loss (IVDD)", () => {
    const t = findTutorial("thoracolumbar-disc")!;
    const codes = (grade: string, dog: DogProfile) =>
      t.build({ grade: [grade], space: ["T13-L1"] }, dog).flatMap((i) => i.codes);
    expect(codes("2", DEFAULT_DOG)).not.toContain("Liu-feng");
    expect(codes("3", DEFAULT_DOG)).toContain("Liu-feng");
    expect(codes("4", DEFAULT_DOG)).toEqual(expect.arrayContaining(["Er-yan", "Wei-jian", "BL-35", "GV-1"]));
    expect(codes("2", { ...DEFAULT_DOG, age: "senior" })).toEqual(expect.arrayContaining(["GV-17", "GV-20", "GB-20"]));
    expect(codes("2", { ...DEFAULT_DOG, conditions: ["muscleAtrophy"] })).toContain("ST-36");
    expect(t.dogNotes({ grade: ["5"] }, DEFAULT_DOG).some((n) => n.tone === "warning")).toBe(true);
  });

  it("picks local spinal points around the lesion", () => {
    expect(localSpinalPlan("L2-L3")).toEqual({
      range: "T13-L1 to L4-L5",
      span: ["T13-L1", "L4-L5"],
      blPoints: expect.arrayContaining(["BL-22", "BL-23"]),
    });
    const [a, b] = spinalSpanX("T13-L1", "L4-L5")!;
    expect(a).toBeLessThan(b);
    expect(localSpinalPlan("T7-T8").range).toBe("T7-T8 to T9-T10");
  });

  it("puts electro-acupuncture only over the first joint picked (arthritis)", () => {
    const t = findTutorial("osteoarthritis")!;
    const items = t.build({ joints: ["stifle", "elbow"] }, DEFAULT_DOG);
    const electroJoint = items.filter((i) => i.electro && i.label.includes(":"));
    expect(electroJoint).toHaveLength(1);
    expect(electroJoint[0]!.codes).toEqual(["SP-10", "GB-34"]);
    const codes = items.flatMap((i) => i.codes);
    expect(codes).toEqual(expect.arrayContaining(["BL-40", "BL-13", "LI-10"]));
  });

  it("matches the calming points to the dog's size", () => {
    const t = findTutorial("fear-stress")!;
    const codes = (size: DogProfile["size"]) => t.build({ approach: ["auto"] }, { ...DEFAULT_DOG, size }).flatMap((i) => i.codes);
    expect(codes("giant")).toEqual(["An-shen", "GB-21"]);
    expect(codes("toy")).toEqual(["GV-20", "Yin-tang"]);
  });
});

describe("channel lines and outer legs view", () => {
  it("every point a channel line passes through is on the map", async () => {
    const { meridianCodes } = await import("../meridians");
    for (const code of meridianCodes()) expect(findMapPoint(code), code).toBeDefined();
  });

  it("draws lines on every view", async () => {
    const { meridiansForView } = await import("../meridians");
    for (const v of MAP_VIEWS) {
      const lines = meridiansForView(v.id);
      expect(lines.length, v.id).toBeGreaterThan(0);
      for (const l of lines) expect(l.d).toMatch(/^M [\d.-]+ [\d.-]+( C [\d. -]+)+$/);
    }
  });

  it("shows the side view's leg points, enlarged, on the outer legs view", () => {
    const st36 = findMapPoint("ST-36")!;
    const [m] = marksInView(st36, "legs");
    expect(m).toBeDefined();
    expect(m!.x).toBeGreaterThan(0);
    expect(m!.x).toBeLessThan(1000);
    expect(m!.y).toBeLessThan(600);
    // Head points are not on the legs view.
    expect(marksInView(findMapPoint("GV-20")!, "legs")).toHaveLength(0);
  });
});
