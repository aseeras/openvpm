/**
 * Ailment tutorials for the acupuncture map.
 *
 * Each tutorial reproduces a protocol from a published veterinary source and
 * adapts it to the dog in front of the vet only where that source (or the
 * Merck Veterinary Manual's safety guidance) says how. Nothing here names a
 * drug or a dose: many integrative practices do not prescribe, and these are
 * acupuncture references only. All of it is clinical reference material for
 * the treating veterinarian's review, not a treatment order.
 */

import type { SourceId } from "./sources";

// ---------------------------------------------------------------------------
// The dog being treated
// ---------------------------------------------------------------------------

export type DogSize = "toy" | "small" | "medium" | "large" | "giant";
export type DogAge = "young" | "adult" | "senior";
export type HeadShape = "brachycephalic" | "mesocephalic" | "dolichocephalic";
export type DogCondition =
  | "pregnant"
  | "cancer"
  | "bleeding"
  | "immune"
  | "skinInfection"
  | "fearful"
  | "muscleAtrophy";

export interface DogProfile {
  size: DogSize;
  age: DogAge;
  headShape: HeadShape;
  conditions: DogCondition[];
  /** Elbow to carpus, used to turn cun into millimetres. */
  elbowToCarpusCm?: number;
}

export const DEFAULT_DOG: DogProfile = {
  size: "medium",
  age: "adult",
  headShape: "mesocephalic",
  conditions: [],
};

export const DOG_SIZES: ReadonlyArray<{ id: DogSize; label: string }> = [
  { id: "toy", label: "Toy (under 5 kg / 11 lb)" },
  { id: "small", label: "Small (5-10 kg / 11-22 lb)" },
  { id: "medium", label: "Medium (10-18 kg / 22-40 lb)" },
  { id: "large", label: "Large (18-40 kg / 40-88 lb)" },
  { id: "giant", label: "Giant (over 40 kg / 88 lb)" },
];

export const DOG_AGES: ReadonlyArray<{ id: DogAge; label: string }> = [
  { id: "young", label: "Young (under 1 year)" },
  { id: "adult", label: "Adult" },
  { id: "senior", label: "Senior (over 10 years)" },
];

export const HEAD_SHAPES: ReadonlyArray<{ id: HeadShape; label: string }> = [
  { id: "brachycephalic", label: "Short face (Pug, Bulldog)" },
  { id: "mesocephalic", label: "Medium face (Lab, Beagle)" },
  { id: "dolichocephalic", label: "Long face (Greyhound, Collie)" },
];

export const DOG_CONDITIONS: ReadonlyArray<{ id: DogCondition; label: string }> = [
  { id: "pregnant", label: "Pregnant" },
  { id: "cancer", label: "Cancer or a mass" },
  { id: "bleeding", label: "Bleeding disorder" },
  { id: "immune", label: "Weak immune system" },
  { id: "skinInfection", label: "Skin infection" },
  { id: "fearful", label: "Fearful, anxious or may bite" },
  { id: "muscleAtrophy", label: "Muscle loss (atrophy)" },
];

// ---------------------------------------------------------------------------
// Protocols
// ---------------------------------------------------------------------------

export interface ProtocolItem {
  /** Point codes as used on the map (findMapPoint) or in UNMAPPED_POINTS. */
  codes: string[];
  label: string;
  note?: string;
  /** Why this item is in the plan for this dog, when it was added by a rule. */
  addedBecause?: string;
  /** For spinal point sets: only the part between these two spaces is used. */
  spinalSpan?: [string, string];
  /** Two points joined by an electro-acupuncture lead in the source. */
  electro?: boolean;
  source: SourceId;
}

export interface Note {
  text: string;
  source?: SourceId;
  tone?: "info" | "warning";
}

export interface TutorialOption {
  id: string;
  label: string;
  kind: "single" | "multi";
  choices: ReadonlyArray<{ id: string; label: string }>;
  defaultValue: string[];
}

export type OptionValues = Record<string, string[]>;

export interface Tutorial {
  id: string;
  title: string;
  /** What owners call it. */
  plainName: string;
  summary: string;
  evidence: Note[];
  options: TutorialOption[];
  build: (opts: OptionValues, dog: DogProfile) => ProtocolItem[];
  dogNotes: (opts: OptionValues, dog: DogProfile) => Note[];
  session: Note[];
  steps: Note[];
  sources: SourceId[];
}

// ---------------------------------------------------------------------------
// Safety guidance that applies to every tutorial
// ---------------------------------------------------------------------------

export const GENERAL_SAFETY: readonly Note[] = [
  {
    text: "Acupuncture may be contraindicated if the dog cannot stay still enough for safe needling. High fear, anxiety or aggression can work against it: calm the dog first, or do not treat that day.",
    source: "merckRobinson",
    tone: "warning",
  },
  {
    text: "Coagulopathies and immune compromise may be contraindications, because needling could cause bleeding or local infection.",
    source: "merckRobinson",
    tone: "warning",
  },
  {
    text: "In dogs with cancer, avoid needling areas of neoplasia or tumor. Do not needle infected skin.",
    source: "merckRobinson",
    tone: "warning",
  },
  {
    text: "Pregnancy is often treated as a contraindication, although serious adverse effects have not been shown. Points marked \"Pregnancy caution\" are traditionally avoided.",
    source: "merckRobinson",
  },
  {
    text: "An extreme reaction during placement may mean the needle has entered a nerve: withdraw it at once. Dogs can swallow needles, so count needles in and out.",
    source: "merckRobinson",
  },
];

/** Safety notes that change with this dog's conditions and build. */
export function generalDogNotes(dog: DogProfile): Note[] {
  const notes: Note[] = [];
  const has = (c: DogCondition) => dog.conditions.includes(c);
  if (has("fearful")) {
    notes.push({
      text: "Fearful or aggressive dog: calm first or skip the session. See the \"Fear and stress at visits\" tutorial for calming points that have been studied.",
      source: "merckRobinson",
      tone: "warning",
    });
  }
  if (has("bleeding") || has("immune")) {
    notes.push({
      text: "Bleeding disorder or weak immune system: needling may cause bleeding or infection. Decide case by case whether to treat.",
      source: "merckRobinson",
      tone: "warning",
    });
  }
  if (has("cancer")) {
    notes.push({ text: "Cancer: leave out any point that sits over or near a mass.", source: "merckRobinson", tone: "warning" });
  }
  if (has("skinInfection")) {
    notes.push({ text: "Skin infection: leave out any point on infected skin.", source: "merckRobinson", tone: "warning" });
  }
  if (has("pregnant")) {
    notes.push({
      text: "Pregnant: points with a \"Pregnancy caution\" badge are traditionally avoided. Published evidence of serious harm is lacking, so this is the veterinarian's call.",
      source: "merckRobinson",
      tone: "warning",
    });
  }
  if (dog.headShape === "brachycephalic") {
    notes.push({
      text: "Short-faced dog: the more rounded the head, the harder the GV-20 depression is to feel, and the temporalis muscles usually do not meet on the midline.",
      source: "littlefield2019",
    });
  }
  if (dog.headShape === "dolichocephalic") {
    notes.push({
      text: "Long-faced dog: the temporalis muscles meet on the midline and form a mid-dorsal depression, and an external sagittal crest rises from the interparietal bone near GV-20.",
      source: "littlefield2019",
    });
  }
  if (dog.size === "toy" || dog.size === "small") {
    notes.push({
      text: "Small dog: depths are given in cun, so they shrink with the dog. Measure elbow to carpus below to see them in millimetres.",
      source: "jia2023",
    });
  }
  return notes;
}

// ---------------------------------------------------------------------------
// Tutorials
// ---------------------------------------------------------------------------

const one = (opts: OptionValues, id: string, fallback: string) => opts[id]?.[0] ?? fallback;

/** Vertebral spaces a thoracolumbar lesion can sit at, in order. */
export const SPINAL_SPACES = [
  "T7-T8", "T8-T9", "T9-T10", "T10-T11", "T11-T12", "T12-T13", "T13-L1",
  "L1-L2", "L2-L3", "L3-L4", "L4-L5", "L5-L6", "L6-L7", "L7-S1",
] as const;

/** Bladder association points by the vertebra they sit beside. */
const BL_BY_VERTEBRA: Record<string, string> = {
  T7: "BL-17", T10: "BL-18", T11: "BL-19", T12: "BL-20", T13: "BL-21",
  L1: "BL-22", L2: "BL-23", L5: "BL-25", L6: "BL-26",
};

export function localSpinalPlan(space: string): { range: string; span: [string, string]; blPoints: string[] } {
  const i = Math.max(0, SPINAL_SPACES.indexOf(space as (typeof SPINAL_SPACES)[number]));
  const from = SPINAL_SPACES[Math.max(0, i - 2)]!;
  const to = SPINAL_SPACES[Math.min(SPINAL_SPACES.length - 1, i + 2)]!;
  const vertebrae = new Set<string>();
  for (let k = Math.max(0, i - 1); k <= Math.min(SPINAL_SPACES.length - 1, i + 1); k++) {
    for (const v of SPINAL_SPACES[k]!.split("-")) vertebrae.add(v);
  }
  const blPoints = [...vertebrae].map((v) => BL_BY_VERTEBRA[v]).filter((v): v is string => Boolean(v));
  return { range: from === to ? from : `${from} to ${to}`, span: [from, to], blPoints };
}

const thoracolumbarDisc: Tutorial = {
  id: "thoracolumbar-disc",
  title: "Thoracolumbar disc disease (IVDD)",
  plainName: "Back pain, wobbly or paralyzed back legs",
  summary:
    "A published point selection for dogs with thoracolumbar disc herniation: local points at the lesion, distal points chosen by neurologic grade, and extra points for senior dogs and dogs with muscle loss.",
  evidence: [
    {
      text: "In 94 dogs treated with dry-needle acupuncture alone, 79.8% recovered; 83-85% of grade 2-4 dogs recovered. Deep pain perception was the most important factor in outcome. Most lesions were between T11 and L1.",
      source: "jia2023",
    },
    {
      text: "A prospective controlled study found electro-acupuncture added to standard treatment shortened the time to walking and to return of deep pain compared with standard treatment alone.",
      source: "hayashi2007",
    },
  ],
  options: [
    {
      id: "grade",
      label: "Neurologic grade",
      kind: "single",
      choices: [
        { id: "1", label: "1: Pain only, no deficits" },
        { id: "2", label: "2: Walking, with wobbliness or knuckling" },
        { id: "3", label: "3: Can't walk, still moves legs, deep pain present" },
        { id: "4", label: "4: Paralyzed, deep pain present" },
        { id: "5", label: "5: Paralyzed, no deep pain" },
      ],
      defaultValue: ["2"],
    },
    {
      id: "space",
      label: "Lesion level",
      kind: "single",
      choices: SPINAL_SPACES.map((s) => ({ id: s, label: s })),
      defaultValue: ["T13-L1"],
    },
  ],
  build(opts, dog) {
    const grade = Number(one(opts, "grade", "2"));
    const { range, span, blPoints } = localSpinalPlan(one(opts, "space", "T13-L1"));
    const items: ProtocolItem[] = [
      {
        codes: ["GV-2 to GV-9"],
        label: `Governing Vessel points at ${range}`,
        note: "The space at the lesion and two spaces either side. 0.3-0.5 cun, perpendicular.",
        spinalSpan: span,
        source: "jia2023",
      },
      {
        codes: blPoints.length > 0 ? blPoints : ["BL-23"],
        label: "Bladder line points at the same level",
        note: "Between the spinous processes, in the groove between longissimus dorsi and iliocostalis. 0.5-1.0 cun, perpendicular.",
        source: "jia2023",
      },
      {
        codes: ["Hua-tuo-jia-ji"],
        label: "Hua Tuo Jia Ji at the same level",
        note: "0.5 cun lateral to the Governing Vessel point. 0.5 cun, perpendicular.",
        spinalSpan: span,
        source: "jia2023",
      },
      { codes: ["Bai-hui", "KID-1", "BL-40", "BL-60"], label: "Used in every case", source: "jia2023" },
    ];
    if (grade >= 3) {
      items.push({ codes: ["Liu-feng"], label: "Grade 3 to 5", addedBecause: `Grade ${grade}`, source: "jia2023" });
    }
    if (grade >= 4) {
      items.push({
        codes: ["Er-yan", "Wei-jian", "BL-35", "GV-1"],
        label: "Grade 4 to 5 (urination and tail)",
        addedBecause: `Grade ${grade}`,
        source: "jia2023",
      });
    }
    if (dog.age === "senior") {
      items.push({
        codes: ["GV-17", "GV-20", "GB-20"],
        label: "Dogs over 10 years",
        addedBecause: "Senior dog",
        source: "jia2023",
      });
    }
    if (dog.conditions.includes("muscleAtrophy")) {
      items.push({ codes: ["ST-36"], label: "Muscle atrophy", addedBecause: "Muscle loss", source: "jia2023" });
    }
    return items;
  },
  dogNotes(opts, dog) {
    const grade = Number(one(opts, "grade", "2"));
    const notes: Note[] = [];
    if (grade === 5) {
      notes.push({
        text: "No deep pain: discuss surgical referral without delay. The success of surgery falls sharply once deep pain has been absent for more than 48 hours.",
        source: "jia2023",
        tone: "warning",
      });
    }
    if (dog.age === "senior") {
      notes.push({ text: "Older dogs recovered more slowly in this study.", source: "jia2023" });
    }
    return notes;
  },
  session: [
    { text: "Dry needles, 40 minutes per session, 2-3 sessions a week.", source: "jia2023" },
    { text: "Mild reinforcing and reducing technique at every point.", source: "jia2023" },
    { text: "How often the dog was treated mainly affected how soon it began to walk and whether urination recovered.", source: "jia2023" },
  ],
  steps: [
    { text: "Grade the dog (1-5) and test deep pain perception before every session. Record the grade so progress can be compared." },
    { text: "Find the lesion level from the exam or imaging, then select the local points at that level and two spaces either side.", source: "jia2023" },
    { text: "Add the distal points for every case, then the extra points this dog qualifies for (grade, age, muscle loss).", source: "jia2023" },
    { text: "Measure 1 cun on this dog (elbow to carpus is 12 cun) and needle to the published depth.", source: "jia2023" },
    { text: "Leave needles 40 minutes; re-grade at each visit.", source: "jia2023" },
  ],
  sources: ["jia2023", "hayashi2007", "merckRobinson"],
};

const cervicalDisc: Tutorial = {
  id: "cervical-disc",
  title: "Cervical disc disease and neck pain",
  plainName: "Neck pain, low head carriage, front-leg weakness",
  summary:
    "Points chosen by TCVM pattern for dogs with cervical intervertebral disc degeneration. Pick the pattern that fits the dog.",
  evidence: [
    {
      text: "In 82 dogs (70% small breed, mean age 10, most lesions C5-C7) the total effective rate was 79%; a follow-up prospective group reached 93%.",
      source: "liu2025",
    },
  ],
  options: [
    {
      id: "pattern",
      label: "TCVM pattern",
      kind: "single",
      choices: [
        { id: "stasis", label: "Qi stagnation with Blood stasis (acute, painful)" },
        { id: "deficiency", label: "Liver and Kidney deficiency (older, chronic, weak)" },
      ],
      defaultValue: ["stasis"],
    },
  ],
  build(opts) {
    if (one(opts, "pattern", "stasis") === "deficiency") {
      return [{ codes: ["BL-18", "BL-23", "BL-60", "KID-3"], label: "Liver and Kidney deficiency points", source: "liu2025" }];
    }
    return [
      {
        codes: ["Jing-jia-ji", "GB-20", "BL-10", "GV-17", "GV-14", "SI-3"],
        label: "Main points",
        note: "Jing Jia Ji (cervical Jia Ji) at the affected levels.",
        source: "liu2025",
      },
      { codes: ["LI-4"], label: "Matching point", source: "liu2025" },
    ];
  },
  dogNotes: () => [
    { text: "The authors kept sessions to fewer points on purpose, to avoid over-treating.", source: "liu2025" },
  ],
  session: [{ text: "Dry needles, 30 minutes per session, 2-3 sessions a week.", source: "liu2025" }],
  steps: [
    { text: "Grade the dog neurologically and decide the TCVM pattern from the history, tongue and pulse." },
    { text: "Place the points for that pattern; keep the number of needles modest.", source: "liu2025" },
    { text: "Leave needles 30 minutes and re-assess at each visit.", source: "liu2025" },
  ],
  sources: ["liu2025", "merckRobinson"],
};

const OA_JOINTS = [
  { id: "hip", label: "Hip", limb: "pelvic" },
  { id: "stifle", label: "Stifle (knee)", limb: "pelvic" },
  { id: "tarsus", label: "Tarsus (hock)", limb: "pelvic" },
  { id: "shoulder", label: "Shoulder", limb: "thoracic" },
  { id: "elbow", label: "Elbow", limb: "thoracic" },
  { id: "carpus", label: "Carpus (wrist)", limb: "thoracic" },
] as const;

const OA_BY_JOINT: Record<string, { electro: [string, string]; extra: string[] }> = {
  hip: { electro: ["GB-29", "GB-30"], extra: ["Jian-jiao", "GB-41"] },
  stifle: { electro: ["SP-10", "GB-34"], extra: ["SP-9", "GB-33", "KID-3"] },
  tarsus: { electro: ["BL-60", "LIV-3"], extra: ["ST-41", "ST-44", "SP-6"] },
  shoulder: { electro: ["TH-14", "LU-1"], extra: ["LI-15", "SI-3", "TH-3"] },
  elbow: { electro: ["LI-11", "LU-5"], extra: ["LI-10", "TH-10", "SI-8"] },
  carpus: { electro: ["PC-6", "LI-4"], extra: ["TH-5", "LU-7", "SI-3"] },
};

const osteoarthritis: Tutorial = {
  id: "osteoarthritis",
  title: "Osteoarthritis",
  plainName: "Arthritis, stiffness, hip dysplasia, sore joints",
  summary:
    "The joint-by-joint protocol from a randomized, placebo-controlled trial: core points for every dog, a set for front or back legs, and electro-acupuncture plus extra points over the worst joint.",
  evidence: [
    {
      text: "Objective measures (force plate gait, activity monitors, orthopedic scoring) did not improve with this protocol. Owners' own outcome scores did improve compared with baseline and with placebo.",
      source: "bakerMeuten2020",
    },
  ],
  options: [
    {
      id: "joints",
      label: "Affected joints (the first one picked gets electro-acupuncture)",
      kind: "multi",
      choices: OA_JOINTS.map((j) => ({ id: j.id, label: j.label })),
      defaultValue: ["hip"],
    },
  ],
  build(opts) {
    const joints = (opts.joints ?? ["hip"]).filter((j) => OA_BY_JOINT[j]);
    const limbs = new Set(joints.map((j) => OA_JOINTS.find((o) => o.id === j)?.limb));
    const items: ProtocolItem[] = [
      { codes: ["GV-20"], label: "Every dog, placed first", source: "bakerMeuten2020" },
      { codes: ["BL-11", "BL-23"], label: "Every dog", electro: true, source: "bakerMeuten2020" },
      { codes: ["GV-14", "Bai-hui"], label: "Every dog", electro: true, source: "bakerMeuten2020" },
    ];
    if (limbs.has("pelvic")) {
      items.push({
        codes: ["BL-40", "ST-36", "BL-54", "BL-60", "KID-3", "LIV-3"],
        label: "Back-leg arthritis",
        source: "bakerMeuten2020",
      });
    }
    if (limbs.has("thoracic")) {
      items.push({ codes: ["BL-13", "GB-21", "LI-4", "SI-9", "BL-10"], label: "Front-leg arthritis", source: "bakerMeuten2020" });
    }
    joints.forEach((j, index) => {
      const plan = OA_BY_JOINT[j]!;
      const label = OA_JOINTS.find((o) => o.id === j)?.label ?? j;
      if (index === 0) {
        items.push({
          codes: plan.electro,
          label: `${label}: electro-acupuncture over the worst joint`,
          note: "One side only (the most affected joint).",
          electro: true,
          source: "bakerMeuten2020",
        });
      }
      items.push({ codes: plan.extra, label: `${label}: extra points, both sides`, source: "bakerMeuten2020" });
    });
    return items;
  },
  dogNotes: () => [
    {
      text: "Some dogs do not tolerate many needles or electro-acupuncture; the authors note this protocol may be too much for some dogs and too little for others. Up to 3 extra points from myofascial palpation were allowed.",
      source: "bakerMeuten2020",
    },
  ],
  session: [
    { text: "Once a week for 4 weeks; owners noticed improvement 1 week after the last session.", source: "bakerMeuten2020" },
    { text: "Needles stay 15-20 minutes. Electro-acupuncture: 2 Hz for 5-10 minutes, then alternating 80 and 120 Hz for 5-10 minutes.", source: "bakerMeuten2020" },
    { text: "20-30 needles per dog, 0.22 x 15 mm, 0.22 x 30 mm or 0.25 x 30 mm, uncoated.", source: "bakerMeuten2020" },
  ],
  steps: [
    { text: "Place GV-20 first and check the dog accepts needling.", source: "bakerMeuten2020" },
    { text: "Place the remaining points in any order, rotating each needle while advancing to get needle grasp (De Qi).", source: "bakerMeuten2020" },
    { text: "Connect the electro-acupuncture leads between the paired points only after all needles are in.", source: "bakerMeuten2020" },
    { text: "Replace needles that fall out in the first 10 minutes. Stop if the dog shows discomfort.", source: "bakerMeuten2020" },
  ],
  sources: ["bakerMeuten2020", "merckRobinson"],
};

const nausea: Tutorial = {
  id: "nausea-vomiting",
  title: "Nausea and vomiting",
  plainName: "Nausea, vomiting, car sickness",
  summary:
    "Points studied for nausea and vomiting in dogs. Use alongside a work-up for the cause of the vomiting.",
  evidence: [
    {
      text: "A randomized, blinded, controlled trial in healthy dogs tested PC-6, ST-36 and LI-4 against morphine-induced nausea and vomiting.",
      source: "yue2021",
    },
    {
      text: "Electro-acupuncture at PC-6 reduced vasopressin-induced retching and vomiting in conscious dogs.",
      source: "pc6Vasopressin",
    },
  ],
  options: [],
  build: () => [{ codes: ["PC-6", "ST-36", "LI-4"], label: "Studied points", source: "yue2021" }],
  dogNotes: () => [],
  session: [{ text: "Check the paper for timing and needle retention before relying on it; it was run in healthy dogs given morphine, not in sick dogs.", source: "yue2021" }],
  steps: [
    { text: "Rule out a cause that needs other care first: vomiting can be a sign of serious illness." },
    { text: "Place PC-6 on both forelimbs, then ST-36 and LI-4.", source: "yue2021" },
  ],
  sources: ["yue2021", "pc6Vasopressin", "merckRobinson"],
};

const calming: Tutorial = {
  id: "fear-stress",
  title: "Fear and stress at visits",
  plainName: "Nervous, fearful or stressed during the exam",
  summary:
    "Calming points that have been studied in dogs. One study used larger dogs, the other small dogs, so the tutorial shows the one that matches this dog first.",
  evidence: [
    {
      text: "In 55 dogs over 40 lb, aqua-acupuncture at An-shen or GB-21 (both sides) lowered heart rate and stress behavior within 30 minutes, and was not worse than trazodone premedication.",
      source: "kintzKonegger2022",
    },
    {
      text: "In Miniature Schnauzers (4.2-6.1 kg), needling GV-20 or Yin Tang for 20 minutes produced measurable sedation on EEG.",
      source: "kimNam2006",
    },
  ],
  options: [
    {
      id: "approach",
      label: "Approach",
      kind: "single",
      choices: [
        { id: "auto", label: "Match this dog's size" },
        { id: "anshen", label: "An-shen or GB-21 (studied in dogs over 40 lb)" },
        { id: "gv20", label: "GV-20 or Yin Tang (studied in 4-6 kg dogs)" },
      ],
      defaultValue: ["auto"],
    },
  ],
  build(opts, dog) {
    let approach = one(opts, "approach", "auto");
    if (approach === "auto") approach = dog.size === "large" || dog.size === "giant" ? "anshen" : "gv20";
    if (approach === "anshen") {
      return [
        {
          codes: ["An-shen", "GB-21"],
          label: "An-shen or GB-21, both sides",
          note: "The study injected fluid at the point (aqua-acupuncture). Dry needling the same points is the veterinarian's choice.",
          source: "kintzKonegger2022",
        },
      ];
    }
    return [{ codes: ["GV-20", "Yin-tang"], label: "GV-20 or Yin Tang", note: "Needle left 20 minutes in the study.", source: "kimNam2006" }];
  },
  dogNotes(_opts, dog) {
    if (dog.size === "large" || dog.size === "giant") {
      return [{ text: "This dog is in the size range of the An-shen / GB-21 study (over 40 lb).", source: "kintzKonegger2022" }];
    }
    return [
      { text: "The An-shen / GB-21 study only enrolled dogs over 40 lb; the GV-20 / Yin Tang study used 4-6 kg dogs.", source: "kintzKonegger2022" },
    ];
  },
  session: [
    { text: "Effects were measured 30 minutes after treatment.", source: "kintzKonegger2022" },
    { text: "GV-20 / Yin Tang: 20 minutes; sedation faded once needles were removed.", source: "kimNam2006" },
  ],
  steps: [
    { text: "Place the calming point before the stressful part of the visit.", source: "kintzKonegger2022" },
    { text: "If the dog cannot be handled safely, do not needle that day.", source: "merckRobinson" },
  ],
  sources: ["kintzKonegger2022", "kimNam2006", "merckRobinson"],
};

const seizures: Tutorial = {
  id: "seizure-support",
  title: "Seizure support (adjunct only)",
  plainName: "Seizures, epilepsy, fly-biting episodes",
  summary:
    "Head points described for seizures and calming. Evidence is limited to anatomy reviews and single case reports, so treat this as an adjunct to the dog's regular seizure care, never a replacement.",
  evidence: [
    { text: "GV-20 is used as a sedation point and for epilepsy; Nao Shu is used for seizures; An-shen calms Shen and internal wind.", source: "littlefield2019" },
    { text: "A single case report described a Bichon Frise whose fly-biting seizures resolved with acupuncture including GV-20 and An-shen plus herbal medicine, so the acupuncture effect cannot be separated.", source: "koh2011" },
  ],
  options: [],
  build: () => [{ codes: ["GV-20", "Nao-shu", "An-shen"], label: "Head points", source: "littlefield2019" }],
  dogNotes: () => [
    {
      text: "Keep the dog under its primary veterinarian's seizure care. Do not stop or change anything that vet has prescribed.",
      tone: "warning",
    },
  ],
  session: [{ text: "No controlled study gives a schedule. The veterinarian sets the plan." }],
  steps: [
    { text: "Confirm the dog's seizure history and current care with the owner and primary vet." },
    { text: "Locate GV-20 on the midline between the ear tips, then An-shen and Nao Shu on each side.", source: "littlefield2019" },
  ],
  sources: ["littlefield2019", "koh2011", "merckRobinson"],
};

export const TUTORIALS: readonly Tutorial[] = [
  thoracolumbarDisc,
  cervicalDisc,
  osteoarthritis,
  nausea,
  calming,
  seizures,
];

export function findTutorial(id: string): Tutorial | undefined {
  return TUTORIALS.find((t) => t.id === id);
}

export function defaultOptions(t: Tutorial): OptionValues {
  return Object.fromEntries(t.options.map((o) => [o.id, [...o.defaultValue]]));
}

/** Every point code a tutorial can use, across all of its options. */
export function allTutorialCodes(t: Tutorial): string[] {
  const codes = new Set<string>();
  const dogs: DogProfile[] = [
    DEFAULT_DOG,
    { ...DEFAULT_DOG, age: "senior", size: "giant", conditions: ["muscleAtrophy"] },
  ];
  const combos: OptionValues[] = [defaultOptions(t)];
  for (const o of t.options) {
    for (const c of o.choices) combos.push({ ...defaultOptions(t), [o.id]: [c.id] });
    if (o.kind === "multi") combos.push({ ...defaultOptions(t), [o.id]: o.choices.map((c) => c.id) });
  }
  for (const dog of dogs) for (const opts of combos) for (const item of t.build(opts, dog)) item.codes.forEach((c) => codes.add(c));
  return [...codes];
}
