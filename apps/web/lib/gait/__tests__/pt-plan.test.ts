import { describe, expect, it } from "vitest";
import {
  buildGaitPtPlanPrompt,
  buildExerciseLibraryText,
  formatGaitPlanOwnerHandout,
  formatGaitPtPlanAsText,
  GAIT_STANDING_LIMITATIONS,
  mentionsDrugDose,
  parseGaitPtPlan,
  type GaitPtPlanContext,
} from "../pt-plan";

const reply = {
  video: { usability: "limited", notes: "Side view is far away.", viewsSeen: ["Walking away", "Sit to stand"] },
  summary: "Bear shifts weight off the left hind and sits with that leg out.",
  gaitFindings: [
    { observation: "Shorter stance on the left hind", limb: "Left hind", confidence: "moderate", frames: "Frames 3-8" },
    { observation: "Give carprofen 2 mg/kg", limb: "Whole body", confidence: "high", frames: "" },
  ],
  strengthFindings: [
    { observation: "Sits with left hind kicked out", limb: "Left hind", confidence: "high", frames: "Frames 30-33" },
  ],
  areasToExamine: ["Left stifle: drawer and tibial thrust", "Start meloxicam"],
  agreementWithVet: "Fits the left cruciate repair.",
  confirmInPerson: ["Thigh circumference both hind legs"],
  goals: ["Rise from bed without help"],
  phases: [
    {
      name: "Gentle start",
      when: "Weeks 1 to 2",
      frequency: "Twice a day",
      exercises: [
        { id: "controlled-leash-walk", dose: "5 minutes, 3 times a day", why: "Builds use of the leg" },
        { id: "made-up-exercise", dose: "10 reps", why: "" },
        { id: "controlled-leash-walk", dose: "duplicate", why: "" },
        { id: "sit-to-stand", dose: "5 reps with 100 mg supplement", why: "" },
      ],
    },
    { name: "Empty", when: "", frequency: "", exercises: [{ id: "nope" }] },
  ],
  avoid: ["Stairs and jumping"],
  progressWhen: "Walks 10 minutes without limping more",
  redFlags: ["Not using the leg at all"],
  referral: "",
  recheck: "In 2 weeks; film the same views",
  ownerSummary: "Bear is favoring his left back leg.",
  limitations: ["Dog left the frame in the side view"],
};

describe("parseGaitPtPlan", () => {
  const plan = parseGaitPtPlan(`Here you go:\n${JSON.stringify(reply)}\nThanks`)!;

  it("keeps only library exercises, without duplicates", () => {
    expect(plan.phases).toHaveLength(1);
    expect(plan.phases[0]!.exercises.map((e) => e.id)).toEqual([
      "controlled-leash-walk",
      "sit-to-stand",
    ]);
    expect(plan.droppedExercises).toEqual(["made-up-exercise", "nope"]);
  });

  it("drops anything with a medicine or dose", () => {
    expect(plan.gaitFindings.map((f) => f.observation)).toEqual([
      "Shorter stance on the left hind",
    ]);
    expect(plan.areasToExamine).toEqual(["Left stifle: drawer and tibial thrust"]);
    // A drug dose in an exercise line falls back to the library dose.
    expect(plan.phases[0]!.exercises[1]!.dose).not.toContain("mg");
    expect(formatGaitPtPlanAsText(plan)).not.toMatch(/carprofen|meloxicam|mg/i);
  });

  it("always states the limits of a video review", () => {
    expect(plan.limitations.slice(0, GAIT_STANDING_LIMITATIONS.length)).toEqual(
      GAIT_STANDING_LIMITATIONS,
    );
    expect(plan.limitations).toContain("Dog left the frame in the side view");
  });

  it("rejects replies without JSON or content", () => {
    expect(parseGaitPtPlan("no json")).toBeNull();
    expect(parseGaitPtPlan("{}")).toBeNull();
  });

  it("builds an owner handout with this dog's doses", () => {
    const handout = formatGaitPlanOwnerHandout(plan, "Bear");
    expect(handout).toContain("Home exercises for Bear:");
    expect(handout).toContain("How much: 5 minutes, 3 times a day");
    expect(handout).toContain("Stop and call us if:");
  });
});

describe("mentionsDrugDose", () => {
  it("spots doses and pain medicines but not exercise doses", () => {
    expect(mentionsDrugDose("2 mg/kg twice daily")).toBe(true);
    expect(mentionsDrugDose("gabapentin at night")).toBe(true);
    expect(mentionsDrugDose("5 reps, 3 times a day")).toBe(false);
    expect(mentionsDrugDose("10 minutes walking")).toBe(false);
  });
});

describe("buildGaitPtPlanPrompt", () => {
  const context: GaitPtPlanContext = {
    patient: { name: "Bear", species: "Dog", breed: "Labrador", sex: "MN", dob: "2014-03-01", weightKg: 34 },
    activeProblems: [{ description: "Hip osteoarthritis", status: "active" }],
    recentAssessments: [],
    vetDiagnoses: "Left CCL repair 4 weeks ago",
    views: ["walk_away", "sit_to_stand"],
    clipSeconds: 30,
    frames: [{ seconds: 0.4, data: new Uint8Array([0xff, 0xd8, 0xff]) }],
  };

  it("includes the diagnoses, the views, and the exercise library", () => {
    const prompt = buildGaitPtPlanPrompt(context);
    expect(prompt).toContain("Left CCL repair 4 weeks ago");
    expect(prompt).toContain("Walking away from the camera; Sit to stand");
    expect(prompt).toContain("- sit-to-stand:");
    expect(prompt).toContain("1 still frames attached");
  });

  it("says when there is no video", () => {
    expect(buildGaitPtPlanPrompt({ ...context, frames: [] })).toContain(
      "No video frames are attached",
    );
  });

  it("lists every library exercise", () => {
    expect(buildExerciseLibraryText()).toContain("- controlled-leash-walk:");
  });
});

import {
  detectVideoMimeType,
  normalizeVideoMimeType,
  videoBytesMatchMimeType,
} from "@/lib/upload-security";

function bytes(text: string, prefix: number[] = []): Uint8Array {
  return new Uint8Array([...prefix, ...Array.from(text, (c) => c.charCodeAt(0))]);
}

describe("gait video uploads", () => {
  const mp4 = bytes("ftypisom\0\0\0\0", [0, 0, 0, 0x20]);
  const mov = bytes("ftypqt  \0\0\0\0", [0, 0, 0, 0x14]);
  const webm = bytes("\x42\x86\x81\x01\x42\x82\x84webm", [0x1a, 0x45, 0xdf, 0xa3]);

  it("recognises MP4, MOV and WebM containers", () => {
    expect(detectVideoMimeType(mp4)).toBe("video/mp4");
    expect(detectVideoMimeType(mov)).toBe("video/quicktime");
    expect(detectVideoMimeType(webm)).toBe("video/webm");
    expect(detectVideoMimeType(bytes("%PDF-1.7"))).toBeNull();
  });

  it("accepts MP4 and MOV labels for either ISO file but not WebM swaps", () => {
    expect(videoBytesMatchMimeType("video/quicktime", mp4)).toBe(true);
    expect(videoBytesMatchMimeType("video/mp4", mov)).toBe(true);
    expect(videoBytesMatchMimeType("video/webm", webm)).toBe(true);
    expect(videoBytesMatchMimeType("video/mp4", webm)).toBe(false);
    expect(videoBytesMatchMimeType("application/pdf", mp4)).toBe(false);
  });

  it("normalises recorder and phone labels", () => {
    expect(normalizeVideoMimeType("video/webm;codecs=vp8", "a.webm")).toBe("video/webm");
    expect(normalizeVideoMimeType("video/x-m4v", "a.m4v")).toBe("video/mp4");
    expect(normalizeVideoMimeType("", "IMG_0001.MOV")).toBe("video/quicktime");
  });
});
