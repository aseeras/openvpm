import {
  findExercise,
  formatExerciseForOwner,
  GENERAL_EXERCISE_RULES,
  HOME_EXERCISES_HEADING,
} from "@/lib/home-exercises/exercises";

/**
 * AI physical therapy plan from a short gait and strength video: types,
 * parsing, and text formatting the browser can import. The AI call lives in
 * pt-plan.ts (server-only).
 *
 * The plan is a DRAFT for the veterinarian. It describes what the video
 * frames appear to show, says how sure it is, lists what to confirm in
 * person, and picks exercises only from the practice's home-exercise
 * library. It never gives medications.
 */

/** About 30 seconds of video is used; anything longer is cut there. */
export const GAIT_CLIP_SECONDS = 30;
/** Still frames taken from the clip for the AI (about one every 0.8 s). */
export const GAIT_MAX_FRAMES = 36;
/** Largest single frame the server accepts (a 768 px JPEG is ~40-90 KB). */
export const GAIT_FRAME_MAX_BYTES = 400 * 1024;
export const GAIT_TEXT_MAX_LENGTH = 4000;
export const GAIT_PLAN_MAX_PHASES = 3;
export const GAIT_PLAN_MAX_EXERCISES_PER_PHASE = 6;

/** What the clip shows, so the AI knows which views it is looking at. */
export const GAIT_VIEWS = [
  { id: "walk_away", label: "Walking away from the camera" },
  { id: "walk_toward", label: "Walking toward the camera" },
  { id: "walk_side", label: "Walking past, side view" },
  { id: "trot", label: "Trotting" },
  { id: "sit_to_stand", label: "Sit to stand" },
  { id: "down_to_stand", label: "Lying down to standing" },
  { id: "turns", label: "Tight turns or circles" },
  { id: "stairs", label: "Steps or stairs" },
  { id: "standing", label: "Standing still (posture, weight bearing)" },
] as const;
export type GaitView = (typeof GAIT_VIEWS)[number]["id"];

export type GaitConfidence = "high" | "moderate" | "low";
export type VideoUsability = "good" | "limited" | "unusable";

export interface GaitFinding {
  observation: string;
  /** "Left hind", "Right front", "Both hind", or "Whole body". */
  limb: string;
  confidence: GaitConfidence;
  /** Which frames show it, for example "Frames 4-9". */
  frames: string;
}

export interface PlanExercise {
  /** Id from the home-exercise library. */
  id: string;
  /** Dose for this dog, in owner words (reps, minutes, times a day). */
  dose: string;
  /** Why this exercise, for the veterinarian. */
  why: string;
}

export interface PlanPhase {
  name: string;
  when: string;
  /** How often the whole session is done, e.g. "Twice a day, 5 days a week". */
  frequency: string;
  exercises: PlanExercise[];
}

export interface GaitPtPlan {
  video: {
    usability: VideoUsability;
    notes: string;
    viewsSeen: string[];
  };
  summary: string;
  gaitFindings: GaitFinding[];
  strengthFindings: GaitFinding[];
  /** Areas to look at, each with what would confirm it. Not diagnoses. */
  areasToExamine: string[];
  agreementWithVet: string;
  /** Hands-on checks the veterinarian should do before starting. */
  confirmInPerson: string[];
  goals: string[];
  phases: PlanPhase[];
  avoid: string[];
  progressWhen: string;
  redFlags: string[];
  referral: string;
  /** When to recheck, including re-filming the same views to compare. */
  recheck: string;
  ownerSummary: string;
  /** What this video and the AI cannot tell. Always filled. */
  limitations: string[];
  /** Exercise ids the model named that are not in the library (removed). */
  droppedExercises: string[];
}

/** Said on every plan, whatever the model writes. */
export const GAIT_STANDING_LIMITATIONS = [
  "The AI looked at still frames taken about every second, not smooth video, so it cannot time steps or measure joint angles.",
  "Mild lameness is often not visible on a short phone video, even to specialists. A normal-looking video does not rule out pain or weakness.",
  "These are observations for the veterinarian to confirm with a hands-on orthopedic and neurologic exam. They are not a diagnosis.",
];

function str(value: unknown, max = 1200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function strList(value: unknown, maxItems = 12, max = 600): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => str(item, max))
    .filter(Boolean)
    .slice(0, maxItems);
}

function confidence(value: unknown): GaitConfidence {
  return value === "high" || value === "moderate" ? value : "low";
}

function usability(value: unknown): VideoUsability {
  return value === "good" || value === "unusable" ? value : "limited";
}

/**
 * A medicine or supplement dose never belongs in this plan (the practice
 * does not prescribe). Exercise doses are reps and minutes, so a line with
 * mg, mcg, mL or IU, or naming a common pain medicine, is dropped.
 */
const DRUG_DOSE_PATTERN =
  /\b\d+(?:\.\d+)?\s?(?:mg|mcg|µg|ml|mL|iu|IU|cc)\b|\bmg\/kg\b|\b(?:carprofen|meloxicam|gabapentin|grapiprant|firocoxib|deracoxib|robenacoxib|tramadol|amantadine|prednisone|prednisolone|librela|bedinvetmab|adequan|polysulfated|trazodone)\b/i;

export function mentionsDrugDose(text: string): boolean {
  return DRUG_DOSE_PATTERN.test(text);
}

function noDrugs(items: string[]): string[] {
  return items.filter((item) => !mentionsDrugDose(item));
}

function findings(value: unknown, maxItems: number): GaitFinding[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const record = (item ?? {}) as Record<string, unknown>;
      return {
        observation: str(record.observation, 600),
        limb: str(record.limb, 60) || "Whole body",
        confidence: confidence(record.confidence),
        frames: str(record.frames, 60),
      };
    })
    .filter((f) => f.observation && !mentionsDrugDose(f.observation))
    .slice(0, maxItems);
}

/** Validate the model's JSON reply. Returns null when unusable. */
export function parseGaitPtPlan(reply: string): GaitPtPlan | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const video = (record.video ?? {}) as Record<string, unknown>;

  const dropped = new Set<string>();
  const phases: PlanPhase[] = Array.isArray(record.phases)
    ? record.phases
        .slice(0, GAIT_PLAN_MAX_PHASES)
        .map((item) => {
          const phase = (item ?? {}) as Record<string, unknown>;
          const seen = new Set<string>();
          const exercises: PlanExercise[] = (
            Array.isArray(phase.exercises) ? phase.exercises : []
          )
            .map((raw) => {
              const entry = (raw ?? {}) as Record<string, unknown>;
              return {
                id: str(entry.id, 60),
                dose: str(entry.dose, 300),
                why: str(entry.why, 400),
              };
            })
            .filter((exercise) => {
              if (!exercise.id) return false;
              if (!findExercise(exercise.id)) {
                dropped.add(exercise.id);
                return false;
              }
              if (seen.has(exercise.id)) return false;
              seen.add(exercise.id);
              return true;
            })
            .map((exercise) =>
              mentionsDrugDose(`${exercise.dose} ${exercise.why}`)
                ? { ...exercise, dose: findExercise(exercise.id)!.dose, why: "" }
                : exercise,
            )
            .slice(0, GAIT_PLAN_MAX_EXERCISES_PER_PHASE);
          return {
            name: str(phase.name, 80),
            when: str(phase.when, 160),
            frequency: str(phase.frequency, 200),
            exercises,
          };
        })
        .filter((phase) => phase.exercises.length > 0)
    : [];

  const modelLimitations = noDrugs(strList(record.limitations, 8));
  const plan: GaitPtPlan = {
    video: {
      usability: usability(video.usability),
      notes: str(video.notes, 600),
      viewsSeen: strList(video.viewsSeen, 10, 80),
    },
    summary: mentionsDrugDose(str(record.summary)) ? "" : str(record.summary),
    gaitFindings: findings(record.gaitFindings, 12),
    strengthFindings: findings(record.strengthFindings, 10),
    areasToExamine: noDrugs(strList(record.areasToExamine, 8)),
    agreementWithVet: str(record.agreementWithVet, 800),
    confirmInPerson: noDrugs(strList(record.confirmInPerson, 10)),
    goals: noDrugs(strList(record.goals, 6)),
    phases,
    avoid: noDrugs(strList(record.avoid, 10)),
    progressWhen: mentionsDrugDose(str(record.progressWhen, 600))
      ? ""
      : str(record.progressWhen, 600),
    redFlags: noDrugs(strList(record.redFlags, 10)),
    referral: mentionsDrugDose(str(record.referral, 600)) ? "" : str(record.referral, 600),
    recheck: str(record.recheck, 600),
    ownerSummary: mentionsDrugDose(str(record.ownerSummary, 1500))
      ? ""
      : str(record.ownerSummary, 1500),
    limitations: [...GAIT_STANDING_LIMITATIONS, ...modelLimitations],
    droppedExercises: [...dropped].slice(0, 20),
  };

  if (!plan.summary && plan.gaitFindings.length === 0 && plan.phases.length === 0) {
    return null;
  }
  return plan;
}

const CONFIDENCE_WORD: Record<GaitConfidence, string> = {
  high: "high confidence",
  moderate: "moderate confidence",
  low: "low confidence",
};

function findingLine(f: GaitFinding): string {
  return `- ${f.limb}: ${f.observation} (${CONFIDENCE_WORD[f.confidence]}${f.frames ? `, ${f.frames}` : ""})`;
}

/** Plain-text version for the visit note or the saved PDF. */
export function formatGaitPtPlanAsText(plan: GaitPtPlan): string {
  const blocks: string[] = [];
  const push = (heading: string, lines: string[]) => {
    const body = lines.filter(Boolean);
    if (body.length) blocks.push([heading, ...body].join("\n"));
  };
  push("Video", [
    `Usable for gait review: ${plan.video.usability}`,
    plan.video.viewsSeen.length ? `Views: ${plan.video.viewsSeen.join(", ")}` : "",
    plan.video.notes,
  ]);
  push("Summary", [plan.summary]);
  push("Gait (what the frames appear to show)", plan.gaitFindings.map(findingLine));
  push("Strength and posture", plan.strengthFindings.map(findingLine));
  push("Areas to examine", plan.areasToExamine.map((l) => `- ${l}`));
  push("Compared with the veterinarian's findings", [plan.agreementWithVet]);
  push("Confirm in person before starting", plan.confirmInPerson.map((l) => `- ${l}`));
  push("Goals", plan.goals.map((l) => `- ${l}`));
  plan.phases.forEach((phase, index) => {
    push(
      `Phase ${index + 1}: ${phase.name}${phase.when ? ` (${phase.when})` : ""}`,
      [
        phase.frequency ? `How often: ${phase.frequency}` : "",
        ...phase.exercises.map((exercise) => {
          const item = findExercise(exercise.id);
          return `- ${item?.name ?? exercise.id}: ${exercise.dose || item?.dose || ""}${
            exercise.why ? ` (${exercise.why})` : ""
          }`;
        }),
      ],
    );
  });
  push("Avoid for now", plan.avoid.map((l) => `- ${l}`));
  push("Move to the next phase when", [plan.progressWhen]);
  push("Call or stop if", plan.redFlags.map((l) => `- ${l}`));
  push("Referral", [plan.referral]);
  push("Recheck", [plan.recheck]);
  push("For the owner", [plan.ownerSummary]);
  push("Limits of this video review", plan.limitations.map((l) => `- ${l}`));
  return blocks.join("\n\n");
}

/**
 * The owner handout for the plan's exercises, phase by phase, using the
 * library's owner wording with this dog's dose.
 */
export function formatGaitPlanOwnerHandout(plan: GaitPtPlan, petName: string): string {
  const parts = [
    `${HOME_EXERCISES_HEADING} for ${petName}:`,
    ...GENERAL_EXERCISE_RULES.map((rule) => `- ${rule}`),
  ];
  plan.phases.forEach((phase, index) => {
    const title = `Stage ${index + 1}${phase.when ? `, ${phase.when.toLowerCase()}` : ""}${
      phase.frequency ? `. ${phase.frequency}` : ""
    }`;
    parts.push(title);
    for (const entry of phase.exercises) {
      const exercise = findExercise(entry.id);
      if (!exercise) continue;
      parts.push(
        formatExerciseForOwner(
          entry.dose ? { ...exercise, dose: entry.dose } : exercise,
        ),
      );
    }
  });
  if (plan.redFlags.length) {
    parts.push(["Stop and call us if:", ...plan.redFlags.map((l) => `- ${l}`)].join("\n"));
  }
  return parts.join("\n\n").replace(/\n\n- /g, "\n- ");
}
