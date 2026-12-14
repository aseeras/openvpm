/**
 * Points drawn on the interactive dog model.
 *
 * Names and traditional actions come from the Holistic workup's reference
 * list (lib/holistic/tcm-reference.ts) so the map and the AI workup always
 * agree on what a point is. Where a published source gives the location or
 * needling depth, that text replaces the reference text and the source is
 * named. Points without a cited location are drawn with a dashed ring and
 * labelled "not yet checked against a cited source".
 *
 * Map coordinates are for the dog drawn in components/acupuncture/dog-anatomy.tsx
 * (a 1000 x 600 box per view), placed against the bones and joints shown in
 * its skeleton layer. They are an orientation aid only: the written location
 * is what counts.
 */

import { ACUPOINTS, normalizePointCode, type Acupoint } from "@/lib/holistic/tcm-reference";
import type { SourceId } from "./sources";

export type MapView = "lateral" | "legs" | "medial" | "dorsal" | "ventral";

export const MAP_VIEWS: ReadonlyArray<{ id: MapView; label: string; hint: string }> = [
  { id: "lateral", label: "Side", hint: "Outer (lateral) side of the body and legs. Paired points are on both sides." },
  { id: "dorsal", label: "Back", hint: "Seen from above: Governing Vessel on the midline, Bladder line 1.5 cun out." },
  { id: "legs", label: "Outer legs", hint: "Close-up of the outer (lateral) side of the front and hind leg." },
  { id: "medial", label: "Inner legs", hint: "Inner (medial) side of the front and hind leg." },
  { id: "ventral", label: "Belly", hint: "Dog on its back: Conception Vessel on the midline, alarm points, paw pads." },
];

export type ChannelId =
  | "LU" | "LI" | "ST" | "SP" | "HT" | "SI" | "BL" | "KID"
  | "PC" | "TH" | "GB" | "LIV" | "GV" | "CV" | "CLASSICAL";

export const CHANNELS: ReadonlyArray<{ id: ChannelId; label: string; color: string }> = [
  { id: "LU", label: "Lung", color: "#64748b" },
  { id: "LI", label: "Large Intestine", color: "#0ea5e9" },
  { id: "ST", label: "Stomach", color: "#f59e0b" },
  { id: "SP", label: "Spleen", color: "#ca8a04" },
  { id: "HT", label: "Heart", color: "#e11d48" },
  { id: "SI", label: "Small Intestine", color: "#f43f5e" },
  { id: "BL", label: "Bladder", color: "#2563eb" },
  { id: "KID", label: "Kidney", color: "#1e3a8a" },
  { id: "PC", label: "Pericardium", color: "#be185d" },
  { id: "TH", label: "Triple Heater", color: "#db2777" },
  { id: "GB", label: "Gallbladder", color: "#16a34a" },
  { id: "LIV", label: "Liver", color: "#15803d" },
  { id: "GV", label: "Governing Vessel", color: "#7c3aed" },
  { id: "CV", label: "Conception Vessel", color: "#9333ea" },
  { id: "CLASSICAL", label: "Classical points", color: "#b45309" },
];

export const CHANNEL_BY_ID = new Map(CHANNELS.map((c) => [c.id, c]));

export interface MapMark {
  view: MapView;
  x: number;
  y: number;
}

export interface MapPoint {
  code: string;
  name: string;
  channel: ChannelId;
  location: string;
  /** Set when the location text comes from a published source. */
  locationSource?: SourceId;
  /** Needling depth as published, in cun. */
  depth?: { text: string; source: SourceId };
  actions?: string;
  pregnancyCaution?: boolean;
  /** True for a set of points (for example one at each vertebra). */
  series?: boolean;
  /**
   * Where to draw it. On the back and belly views, a paired point is drawn
   * on both sides of the midline (y and 600 - y).
   */
  marks: MapMark[];
}

/** A point named in a protocol whose location is not in our sources yet. */
export interface UnmappedPoint {
  code: string;
  name: string;
  channel: ChannelId;
  note: string;
}

function channelOf(code: string): ChannelId {
  const prefix = code.split("-")[0]?.toUpperCase() ?? "";
  const known: ChannelId[] = ["LU", "LI", "ST", "SP", "HT", "SI", "BL", "KID", "PC", "TH", "GB", "LIV", "GV", "CV"];
  return (known as string[]).includes(prefix) ? (prefix as ChannelId) : "CLASSICAL";
}

const REF = new Map<string, Acupoint>(ACUPOINTS.map((p) => [normalizePointCode(p.code), p]));

type PointInput = Partial<Omit<MapPoint, "code" | "marks">> & { marks: MapMark[] };

function point(code: string, input: PointInput): MapPoint {
  const ref = REF.get(normalizePointCode(code));
  const name = input.name ?? ref?.name;
  const location = input.location ?? ref?.location;
  if (!name || !location) throw new Error(`Acupuncture map point ${code} needs a name and location`);
  return {
    code,
    name,
    channel: input.channel ?? channelOf(code),
    location,
    locationSource: input.locationSource,
    depth: input.depth,
    actions: input.actions ?? ref?.actions,
    pregnancyCaution: input.pregnancyCaution ?? ref?.pregnancyCaution,
    series: input.series,
    marks: input.marks,
  };
}

// Dorsal-view spine geometry (dog seen from above, head on the left).
// Drawn at 1.25 times the side view's scale, so the head, neck and back keep
// their real proportions.
const T = (n: number) => 422 + (n - 1) * 20; // thoracic spinous processes T1-T13
const L = (n: number) => 682 + (n - 1) * 24; // lumbar L1-L7
const S1 = 846;
const TAIL_BASE = 896;
const CUN = 24; // pixels per cun on the back view
const BL_Y = 300 - 1.5 * CUN;
const lat = (x: number, y: number): MapMark => ({ view: "lateral", x, y });
const med = (x: number, y: number): MapMark => ({ view: "medial", x, y });
const dor = (x: number, y: number): MapMark => ({ view: "dorsal", x, y });
const ven = (x: number, y: number): MapMark => ({ view: "ventral", x, y });
const blAt = (x: number): MapMark => dor(x, BL_Y);

/** Back-view x position of a vertebra ("T7", "L2", "S1"). */
export function vertebraX(v: string): number | undefined {
  const m = v.match(/^([TLS])(\d{1,2})$/);
  if (!m) return undefined;
  const n = Number(m[2]);
  if (m[1] === "T" && n >= 1 && n <= 13) return T(n);
  if (m[1] === "L" && n >= 1 && n <= 7) return L(n);
  if (m[1] === "S" && n === 1) return S1;
  return undefined;
}

/** Back-view x span covering two vertebral spaces, e.g. ["T11-T12", "L2-L3"]. */
export function spinalSpanX(from: string, to: string): [number, number] | undefined {
  const xs = [...from.split("-"), ...to.split("-")].map(vertebraX).filter((x): x is number => x !== undefined);
  if (xs.length === 0) return undefined;
  return [Math.min(...xs) - 6, Math.max(...xs) + 6];
}

/** Back-view spine geometry, shared with the drawing. */
export const DORSAL_SPINE = {
  thoracic: Array.from({ length: 13 }, (_, i) => T(i + 1)),
  lumbar: Array.from({ length: 7 }, (_, i) => L(i + 1)),
  s1: S1,
  tailBase: TAIL_BASE,
  blY: BL_Y,
};

export const SPINE_LANDMARKS: ReadonlyArray<{ label: string; x: number }> = [
  { label: "C7-T1", x: T(1) },
  { label: "T7", x: T(7) },
  { label: "T13", x: T(13) },
  { label: "L2", x: L(2) },
  { label: "L7", x: L(7) },
];

export const MAP_POINTS: readonly MapPoint[] = [
  // ---- Head -------------------------------------------------------------
  point("GV-20", {
    location:
      "Depression on the dorsal midline of the head, on a line drawn from the tips of the ears level with the center of the ear canals (where the interparietal bone meets the parietal bones). Harder to feel in round-headed dogs.",
    locationSource: "littlefield2019",
    depth: { text: "0.5 cun, perpendicular or oblique", source: "jia2023" },
    marks: [lat(226, 128), dor(195, 300)],
  }),
  point("GV-17", {
    name: "Nao Hu",
    location: "On the dorsal midline at the level of the ear bases.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular or oblique", source: "jia2023" },
    actions: "Crossing point of the Governing Vessel and Bladder channels; used with GV-20 in older dogs",
    marks: [lat(241, 126), dor(214, 300)],
  }),
  point("Da-feng-men", { marks: [lat(254, 131), dor(231, 300)] }),
  point("Yin-tang", { marks: [lat(172, 146), dor(126, 300)] }),
  point("GV-26", {
    location: "In the philtrum at the level of the ventral limits of the nares.",
    locationSource: "littlefield2019",
    depth: { text: "0.3 cun", source: "littlefield2019" },
    marks: [lat(93, 211)],
  }),
  point("LI-20", { marks: [lat(101, 191)] }),
  point("ST-6", {
    name: "Jia Che",
    location: "Depression in the middle of the masseter muscle, just cranial to the angle of the mandible.",
    locationSource: "littlefield2020",
    actions: "Dental and mandibular pain, facial paralysis, head shaking",
    marks: [lat(226, 211)],
  }),
  point("Nao-shu", {
    name: "Nao Shu",
    location:
      "Over the temporalis muscle, about a third of the way from the base of the vertical ear canal to the lateral canthus of the eye.",
    locationSource: "littlefield2019",
    actions: "Brain association point; seizures and Shen disturbances",
    marks: [lat(236, 166)],
  }),
  point("An-shen", {
    location:
      "Midway between the dorsal and ventral borders of the ear base, in the large depression half-way between GB-20 and TH-17.",
    locationSource: "littlefield2019",
    marks: [lat(268, 180), dor(252, 300 - 34)],
  }),
  point("TH-17", {
    location:
      "Ventral to the ear, in the depression between the mandible and cranial to the mastoid process of the temporal bone.",
    locationSource: "littlefield2020",
    marks: [lat(256, 200)],
  }),
  point("GB-20", {
    location:
      "Depression between the occipital protuberance and the cranial edge of the wing of the atlas, one on each side.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular", source: "jia2023" },
    marks: [lat(281, 158), dor(266, 300 - 24)],
  }),
  point("Er-jian", { marks: [lat(268, 64)] }),

  // ---- Neck and shoulder ----------------------------------------------
  point("BL-10", { marks: [lat(296, 160), dor(284, 300 - 17)] }),
  point("Jing-jia-ji", {
    series: true,
    marks: [
      lat(300, 179), lat(318, 190), lat(337, 201), lat(355, 212), lat(373, 223),
      dor(300, 300 - 38), dor(326, 300 - 40), dor(352, 300 - 42), dor(378, 300 - 46),
    ],
  }),
  point("GV-14", { marks: [lat(404, 199), dor(T(1) - 10, 300)] }),
  point("GB-21", { marks: [lat(368, 243), dor(398, 300 - 64)] }),
  point("LI-15", { marks: [lat(338, 293)] }),
  point("SI-9", { marks: [lat(392, 320)] }),

  // ---- Thoracic limb ----------------------------------------------------
  point("LI-11", {
    location:
      "Lateral end of the cubital crease, half way between the biceps tendon and the lateral epicondyle of the humerus, with the elbow flexed.",
    locationSource: "cadaverPlacement2017",
    marks: [lat(383, 399)],
  }),
  point("LI-10", {
    location:
      "2 cun distal to LI-11 (about 1/6 of the distance from elbow to carpus), between the extensor carpi radialis and the common digital extensor muscles.",
    locationSource: "cadaverPlacement2017",
    marks: [lat(386, 417)],
  }),
  point("TH-5", { marks: [lat(398, 487)] }),
  point("HT-7", { marks: [lat(410, 503)] }),
  point("SI-3", { marks: [lat(398, 546)] }),
  point("PC-6", {
    location:
      "3 cun proximal to the transverse crease of the carpus, in the groove between the flexor carpi radialis and superficial digital flexor muscles, in the interosseous space.",
    locationSource: "cadaverPlacement2017",
    marks: [med(256, 372)],
  }),
  point("LU-7", { marks: [med(241, 402)] }),
  point("LI-4", { marks: [med(231, 460)] }),

  // ---- Back: Governing Vessel, Bladder line, classical points ------------
  point("GV-2 to GV-9", {
    name: "Governing Vessel spinal points",
    channel: "GV",
    location: "In the depression between two spinous processes, from T7 to S1. Use the level of the lesion and two spaces either side.",
    locationSource: "jia2023",
    depth: { text: "0.3-0.5 cun, perpendicular", source: "jia2023" },
    actions: "Local points for spinal pain and disc disease",
    series: true,
    marks: [7, 8, 9, 10, 11, 12].map((n) => dor((T(n) + T(n + 1)) / 2, 300))
      .concat([dor((T(13) + L(1)) / 2, 300)])
      .concat([1, 2, 3, 4, 5, 6].map((n) => dor((L(n) + L(n + 1)) / 2, 300))),
  }),
  point("GV-4", { marks: [lat(645, 210), dor((L(2) + L(3)) / 2, 300)] }),
  point("Hua-tuo-jia-ji", {
    location: "0.5 cun lateral to the Governing Vessel point at the same level, T1 through L7.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular", source: "jia2023" },
    series: true,
    marks: Array.from({ length: 13 }, (_, i) => dor(T(i + 1), 300 - 0.5 * CUN))
      .concat(Array.from({ length: 7 }, (_, i) => dor(L(i + 1), 300 - 0.5 * CUN))),
  }),
  point("BL-11", { marks: [blAt(T(1))] }),
  point("BL-13", { marks: [blAt(T(3))] }),
  point("BL-14", { marks: [blAt(T(4))] }),
  point("BL-15", { marks: [blAt(T(5))] }),
  point("BL-17", { marks: [blAt(T(7))] }),
  point("BL-18", { marks: [blAt(T(10))] }),
  point("BL-19", { marks: [blAt(T(11))] }),
  point("BL-20", { marks: [blAt(T(12))] }),
  point("BL-21", { marks: [blAt(T(13))] }),
  point("BL-22", { marks: [blAt(L(1))] }),
  point("BL-23", {
    location: "1.5 cun lateral to the caudal border of the dorsal spinous process of L2.",
    locationSource: "cadaverPlacement2017",
    depth: { text: "0.5-1.0 cun, perpendicular (Bladder line points)", source: "jia2023" },
    marks: [blAt(L(2))],
  }),
  point("BL-25", { marks: [blAt(L(5))] }),
  point("BL-26", { marks: [blAt(L(6))] }),
  point("BL-28", { marks: [dor(S1 + 22, 300 - 1.1 * CUN)] }),
  point("Bai-hui", {
    location: "On the dorsal midline between L7 and S1 (lumbosacral space).",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular", source: "jia2023" },
    marks: [lat(738, 217), dor((L(7) + S1) / 2, 300)],
  }),
  point("Shen-shu", { marks: [dor((L(7) + S1) / 2, BL_Y - 4)] }),
  point("Shen-peng", { marks: [dor((L(7) + S1) / 2 - 1.5 * CUN, BL_Y - 4)] }),
  point("Shen-jiao", { marks: [dor((L(7) + S1) / 2 + 1.5 * CUN, BL_Y - 4)] }),
  point("Er-yan", {
    name: "Er Yan",
    location: "On the sacral foramina, two on each side.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular", source: "jia2023" },
    actions: "Used for urinary dysfunction in dogs with severe disc disease",
    series: true,
    marks: [dor(S1 + 12, 300 - 0.6 * CUN), dor(S1 + 32, 300 - 0.5 * CUN)],
  }),
  point("BL-35", {
    name: "Hui Yang",
    location: "In the crease lateral to the tail base.",
    locationSource: "jia2023",
    depth: { text: "1.0 cun, perpendicular", source: "jia2023" },
    actions: "Urinary and fecal dysfunction, tail paralysis",
    marks: [lat(791, 247), dor(TAIL_BASE + 4, 300 - 0.8 * CUN)],
  }),
  point("GV-1", {
    location: "In the depression between the anus and the tail base.",
    locationSource: "jia2023",
    depth: { text: "0.5-1.0 cun, perpendicular", source: "jia2023" },
    marks: [lat(803, 263)],
  }),
  point("Wei-jian", {
    location: "At the tip of the tail.",
    locationSource: "jia2023",
    depth: { text: "0.1-0.3 cun, perpendicular", source: "jia2023" },
    marks: [lat(867, 397), dor(986, 300)],
  }),

  // ---- Trunk ------------------------------------------------------------
  point("LIV-13", { marks: [lat(551, 346), ven(598, 300 - 80)] }),
  point("LIV-14", { marks: [lat(470, 392), ven(505, 300 - 66)] }),
  point("KID-27", { marks: [ven(412, 300 - 24)] }),
  point("CV-17", { marks: [ven(462, 300)] }),
  point("CV-12", { marks: [ven(596, 300)] }),
  point("ST-25", { marks: [ven(640, 300 - 30)] }),
  point("CV-6", { marks: [ven(661, 300)] }),
  point("CV-4", { marks: [ven(682, 300)] }),

  // ---- Pelvic limb ------------------------------------------------------
  point("GB-29", { marks: [lat(721, 280)] }),
  point("GB-30", {
    location: "In a depression midway between the greater trochanter and the tuber ischii.",
    locationSource: "cadaverPlacement2017",
    marks: [lat(764, 289)],
  }),
  point("BL-54", { marks: [lat(769, 271)] }),
  point("BL-40", {
    location: "In the center of the popliteal crease.",
    locationSource: "jia2023",
    depth: { text: "1-1.5 cun, perpendicular", source: "jia2023" },
    marks: [lat(724, 405)],
  }),
  point("ST-35", { marks: [lat(689, 404)] }),
  point("GB-34", { marks: [lat(705, 418)] }),
  point("ST-36", {
    location: "Between the lateral aspect of the tibia and the fibula, at the height of the upper quarter of the leg.",
    locationSource: "jia2023",
    depth: { text: "0.5-1.0 cun, perpendicular", source: "jia2023" },
    marks: [lat(712, 428)],
  }),
  point("ST-37", { marks: [lat(744, 450)] }),
  point("ST-40", { marks: [lat(754, 434)] }),
  point("GB-39", { marks: [lat(766, 459)] }),
  point("BL-60", {
    location: "Lateral aspect, in the depression between the lateral malleolus of the fibula and the calcaneus.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, perpendicular", source: "jia2023" },
    marks: [lat(788, 467)],
  }),
  point("BL-62", { marks: [lat(780, 483)] }),
  point("LIV-3", { marks: [lat(771, 506)] }),
  point("ST-44", { marks: [lat(750, 553)] }),
  point("BL-67", { marks: [lat(793, 559)] }),
  point("Liu-feng", {
    location: "At the skin fold between the digits, three on each pelvic limb.",
    locationSource: "jia2023",
    depth: { text: "0.5 cun, oblique toward the sole", source: "jia2023" },
    series: true,
    marks: [lat(758, 562), lat(768, 563), lat(778, 563)],
  }),
  point("SP-10", { marks: [med(678, 222)] }),
  point("SP-9", { marks: [med(697, 282)] }),
  point("SP-6", { marks: [med(737, 375)] }),
  point("KID-7", { marks: [med(753, 388)] }),
  point("KID-3", { marks: [med(756, 414)] }),
  point("KID-6", { marks: [med(744, 432)] }),
  point("SP-3", { marks: [med(727, 500)] }),
  point("KID-1", {
    location: "Between the third and fourth metatarsals of the pelvic limb, underneath the pad.",
    locationSource: "jia2023",
    depth: { text: "0.5-1.0 cun, oblique toward the sole", source: "jia2023" },
    marks: [ven(862, 140)],
  }),
];

/**
 * Points that published protocols use but whose canine location is not in
 * the sources cited here yet. They are listed in tutorials, not drawn.
 */
export const UNMAPPED_POINTS: readonly UnmappedPoint[] = [
  { code: "GB-33", name: "Xi Yang Guan", channel: "GB", note: "Used for stifle arthritis (Baker-Meuten 2020)." },
  { code: "GB-41", name: "Zu Lin Qi", channel: "GB", note: "Used for hip arthritis (Baker-Meuten 2020)." },
  { code: "ST-41", name: "Jie Xi", channel: "ST", note: "Used for tarsal arthritis (Baker-Meuten 2020)." },
  { code: "LU-1", name: "Zhong Fu", channel: "LU", note: "Electro-acupuncture partner of TH-14 for shoulder arthritis (Baker-Meuten 2020)." },
  { code: "LU-5", name: "Chi Ze", channel: "LU", note: "Electro-acupuncture partner of LI-11 for elbow arthritis (Baker-Meuten 2020)." },
  { code: "SI-8", name: "Xiao Hai", channel: "SI", note: "Used for elbow arthritis (Baker-Meuten 2020)." },
  { code: "TH-3", name: "Zhong Zhu", channel: "TH", note: "Used for shoulder arthritis (Baker-Meuten 2020)." },
  { code: "TH-10", name: "Tian Jing", channel: "TH", note: "Used for elbow arthritis (Baker-Meuten 2020)." },
  { code: "TH-14", name: "Jian Liao", channel: "TH", note: "Electro-acupuncture partner of LU-1 for shoulder arthritis (Baker-Meuten 2020)." },
  { code: "Jian-jiao", name: "Jian Jiao", channel: "CLASSICAL", note: "Classical point used for hip arthritis (Baker-Meuten 2020)." },
];

const MAP_INDEX = new Map(MAP_POINTS.map((p) => [normalizePointCode(p.code), p]));
const UNMAPPED_INDEX = new Map(UNMAPPED_POINTS.map((p) => [normalizePointCode(p.code), p]));

export function findMapPoint(code: string): MapPoint | undefined {
  return MAP_INDEX.get(normalizePointCode(code));
}

export function findUnmappedPoint(code: string): UnmappedPoint | undefined {
  return UNMAPPED_INDEX.get(normalizePointCode(code));
}

/** Every mark to draw for a point in a view, mirrored for paired back and belly points. */
/**
 * The "Outer legs" view is the side view's front and hind leg, enlarged:
 * each window maps a box on the side view into a box on the legs view.
 */
export const LEG_WINDOWS: ReadonlyArray<{
  label: string;
  from: { x: number; y: number; w: number; h: number };
  to: { x: number; y: number };
  scale: number;
}> = [
  { label: "Left front leg, outer side", from: { x: 302, y: 262, w: 150, h: 312 }, to: { x: 150, y: 40 }, scale: 1.6 },
  { label: "Left hind leg, outer side", from: { x: 660, y: 212, w: 172, h: 362 }, to: { x: 600, y: 30 }, scale: 1.45 },
];

export function toLegView(x: number, y: number): MapMark | null {
  for (const w of LEG_WINDOWS) {
    const { from, to, scale } = w;
    if (x >= from.x && x <= from.x + from.w && y >= from.y && y <= from.y + from.h) {
      return { view: "legs", x: to.x + (x - from.x) * scale, y: to.y + (y - from.y) * scale };
    }
  }
  return null;
}

export function marksInView(p: MapPoint, view: MapView): MapMark[] {
  if (view === "legs") {
    return p.marks
      .filter((m) => m.view === "lateral")
      .map((m) => toLegView(m.x, m.y))
      .filter((m): m is MapMark => m !== null);
  }
  const own = p.marks.filter((m) => m.view === view);
  if (view !== "dorsal" && view !== "ventral") return own;
  return own.flatMap((m) => (Math.abs(m.y - 300) < 1 ? [m] : [m, { ...m, y: 600 - m.y }]));
}

/** 1 cun from the dog's own forelimb: elbow to carpus is 12 cun (Jia 2023). */
export function cunFromForearm(elbowToCarpusCm: number): number | null {
  if (!Number.isFinite(elbowToCarpusCm) || elbowToCarpusCm <= 0) return null;
  return elbowToCarpusCm / 12;
}

/** "0.5-1.0 cun" -> "4-8 mm" for a given cun length in cm. */
export function cunTextToMm(text: string, cunCm: number): string | null {
  const m = text.match(/(\d+(?:\.\d+)?)(?:\s*-\s*(\d+(?:\.\d+)?))?\s*cun/);
  if (!m) return null;
  const toMm = (v: string) => Math.round(Number(v) * cunCm * 10);
  return m[2] ? `${toMm(m[1]!)}-${toMm(m[2])} mm` : `${toMm(m[1]!)} mm`;
}
