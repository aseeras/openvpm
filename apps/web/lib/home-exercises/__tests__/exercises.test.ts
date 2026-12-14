import { describe, expect, it } from "vitest";
import {
  EXERCISE_CATEGORIES,
  EXERCISE_PLANS,
  GENERAL_EXERCISE_RULES,
  HOME_EXERCISES,
  HOME_EXERCISES_HEADING,
  appendExercisesToHomeCare,
  findExercise,
  formatExerciseForOwner,
  formatExerciseHandout,
  searchExercises,
} from "../exercises";
import { EXERCISE_SOURCES } from "../sources";

describe("home exercise library", () => {
  it("has unique ids and complete entries", () => {
    const ids = HOME_EXERCISES.map((exercise) => exercise.id);
    expect(new Set(ids).size).toBe(ids.length);
    const categories = new Set(EXERCISE_CATEGORIES.map((c) => c.id));
    for (const exercise of HOME_EXERCISES) {
      expect(categories.has(exercise.category)).toBe(true);
      expect(exercise.purpose.length).toBeGreaterThan(10);
      expect(exercise.steps.length).toBeGreaterThan(1);
      expect(exercise.dose).toMatch(/\d/);
      expect(exercise.cautions.length).toBeGreaterThan(0);
      expect(exercise.goals.length).toBeGreaterThan(0);
      for (const source of exercise.sources) {
        expect(EXERCISE_SOURCES[source]).toBeDefined();
      }
    }
  });

  it("has a reference for every exercise", () => {
    for (const exercise of HOME_EXERCISES) {
      expect(
        exercise.sources.length > 0 || Boolean(exercise.manualSection),
      ).toBe(true);
    }
  });

  it("covers every exercise in the manual's table of contents", () => {
    const inManual = [
      "cold-pack", "warm-pack",
      "rom-shoulder", "rom-elbow", "rom-forearm", "rom-wrist", "rom-toes",
      "rom-hip", "rom-knee", "rom-hock",
      "two-leg-stand", "tight-circles", "bootie-good-leg", "tape-good-paw",
      "cushion-stand", "balance-board", "cavaletti", "figure-eights", "slalom",
      "downhill", "wheelbarrow", "digging", "elevated-stepping", "side-stepping", "crawl",
      "dancing", "tug-high", "sit-to-stand", "walking-backward", "uphill", "stairs",
    ];
    for (const id of inManual) {
      expect(findExercise(id)?.manualSection, id).toBeTruthy();
    }
  });

  it("builds plans only from exercises in the library", () => {
    expect(EXERCISE_PLANS.map((plan) => plan.id)).toEqual([
      "shoulder", "elbow", "hip", "stifle", "senior",
    ]);
    for (const plan of EXERCISE_PLANS) {
      expect(plan.phases.map((phase) => phase.stage)).toEqual([
        "early", "building", "advanced",
      ]);
      for (const phase of plan.phases) {
        for (const id of phase.exerciseIds) {
          expect(findExercise(id), `${plan.id}: ${id}`).toBeDefined();
        }
      }
    }
  });

  it("never mentions medicines or supplements", () => {
    const text = JSON.stringify(HOME_EXERCISES).toLowerCase();
    expect(text).not.toMatch(
      /\b(medications?|medicines?|supplements?|pills?|tablets?|mg|drugs?)\b/,
    );
  });

  it("searches by words and filters by category and goal", () => {
    expect(searchExercises("sit").map((e) => e.id)).toContain("sit-to-stand");
    expect(searchExercises("", { category: "motion" }).every((e) => e.category === "motion")).toBe(true);
    const front = searchExercises("", { goal: "front_legs" });
    expect(front.map((e) => e.id)).toContain("wheelbarrow");
    expect(front.every((e) => e.goals.includes("front_legs"))).toBe(true);
    expect(searchExercises("arthritis").length).toBeGreaterThan(3);
  });

  it("formats an exercise for the owner", () => {
    const text = formatExerciseForOwner(findExercise("sit-to-stand")!);
    expect(text.split("\n")[0]).toBe("Sit-to-stand");
    expect(text).toContain("Why: ");
    expect(text).toContain("  1. ");
    expect(text).toContain("How much: 5 slow repetitions");
    expect(text).toContain("Careful: ");
  });

  it("builds a handout with general rules once", () => {
    const handout = formatExerciseHandout([
      findExercise("sit-to-stand")!,
      findExercise("cavaletti")!,
    ]);
    expect(handout.startsWith(`${HOME_EXERCISES_HEADING}:\n- `)).toBe(true);
    expect(handout).toContain(`- ${GENERAL_EXERCISE_RULES[2]}\n\nSit-to-stand`);
    expect(handout).toContain("\n\nPole obstacle course (cavaletti)\n");
    expect(formatExerciseHandout([])).toBe("");
  });

  it("appends to existing home care without duplicating", () => {
    const start = "- Keep Bear calm tonight.";
    const once = appendExercisesToHomeCare(start, [findExercise("sit-to-stand")!]);
    expect(once.startsWith(`${start}\n\n${HOME_EXERCISES_HEADING}:`)).toBe(true);
    const again = appendExercisesToHomeCare(once, [
      findExercise("sit-to-stand")!,
      findExercise("uphill")!,
    ]);
    expect(again.match(/^Sit-to-stand$/gm)).toHaveLength(1);
    expect(again.match(new RegExp(`${HOME_EXERCISES_HEADING}:`, "g"))).toHaveLength(1);
    expect(again).toContain("\n\nUphill walking\n");
    expect(appendExercisesToHomeCare(again, [findExercise("uphill")!])).toBe(again);
    expect(appendExercisesToHomeCare("", [findExercise("uphill")!])).toBe(
      formatExerciseHandout([findExercise("uphill")!]),
    );
  });
});
