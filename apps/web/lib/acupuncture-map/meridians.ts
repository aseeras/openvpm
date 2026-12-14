/**
 * Channel (meridian) lines drawn on the map.
 *
 * Each line joins the channel's own mapped points in order. Between points it
 * follows the body with a few waypoints (for example along the back or down
 * the leg), so it shows the general course of the channel only. Locate and
 * needle by each point's written location, not by the line.
 */

import { CHANNEL_BY_ID, findMapPoint, toLegView, type ChannelId, type MapView } from "./points";

type Step = string | readonly [number, number];

export interface MeridianLine {
  channel: ChannelId;
  /** Point codes and [x, y] waypoints, in the channel's direction of flow. */
  steps: readonly Step[];
  /** On the back and belly views, also draw the mirror image. */
  paired?: boolean;
}

/** Yin channels are dashed, yang channels solid, as on most teaching charts. */
const YIN: ReadonlySet<ChannelId> = new Set(["LU", "SP", "HT", "KID", "PC", "LIV", "CV"]);

const LATERAL: readonly MeridianLine[] = [
  {
    channel: "GV",
    steps: ["GV-1", [776, 230], "Bai-hui", [700, 207], "GV-4", [560, 212], [470, 206], "GV-14", [356, 172], [300, 149], "Da-feng-men", "GV-17", "GV-20", [196, 132], "Yin-tang", [140, 166], [110, 182], "GV-26"],
  },
  {
    channel: "BL",
    steps: ["BL-10", [356, 186], [420, 216], [520, 224], [620, 225], [700, 222], [760, 238], "BL-35", "BL-54", [798, 320], [790, 380], "BL-40", [772, 430], "BL-60", "BL-62", [792, 520], "BL-67"],
  },
  {
    channel: "GB",
    steps: ["GB-20", "GB-21", [450, 282], [560, 292], [660, 276], "GB-29", "GB-30", [762, 340], [736, 392], "GB-34", [740, 440], "GB-39", [776, 512], [786, 552]],
  },
  {
    channel: "ST",
    steps: ["ST-6", [262, 244], [302, 292], [342, 360], [432, 404], [560, 392], [660, 370], "ST-35", "ST-36", "ST-37", [762, 500], "ST-44"],
  },
  {
    channel: "LI",
    steps: [[376, 552], [382, 500], "LI-10", "LI-11", [352, 344], "LI-15", [300, 258], [238, 230], [160, 212], "LI-20"],
  },
  { channel: "TH", steps: [[400, 552], "TH-5", [414, 402], [396, 330], [350, 262], [300, 214], "TH-17"] },
  { channel: "SI", steps: ["SI-3", [412, 506], [418, 420], "SI-9", [330, 252], [270, 214]] },
  { channel: "HT", steps: [[416, 470], "HT-7", [404, 552]] },
  { channel: "LIV", steps: ["LIV-13", "LIV-14"] },
];

const DORSAL: readonly MeridianLine[] = [
  { channel: "GV", steps: ["Yin-tang", "GV-20", "GV-17", "Da-feng-men", "GV-14", "GV-4", "Bai-hui", "Wei-jian"] },
  {
    channel: "BL",
    paired: true,
    steps: ["BL-10", "BL-11", "BL-13", "BL-14", "BL-15", "BL-17", "BL-18", "BL-19", "BL-20", "BL-21", "BL-22", "BL-23", "BL-25", "BL-26", "BL-28", "BL-35"],
  },
  { channel: "GB", paired: true, steps: [[200, 264], "GB-20", [330, 252], "GB-21"] },
];

const MEDIAL: readonly MeridianLine[] = [
  { channel: "LU", steps: ["LU-7", [236, 300], [226, 160], [216, 40]] },
  { channel: "PC", steps: [[248, 470], "PC-6", [262, 260], [262, 40]] },
  { channel: "HT", steps: [[270, 470], [272, 300], [284, 160], [290, 40]] },
  { channel: "LI", steps: [[214, 512], "LI-4", [234, 420]] },
  { channel: "SP", steps: ["SP-3", [732, 440], "SP-6", [716, 320], "SP-9", "SP-10", [664, 120], [650, 40]] },
  { channel: "LIV", steps: [[714, 512], [724, 450], [722, 380], [700, 300], [684, 220], [668, 120], [662, 40]] },
  { channel: "KID", steps: ["KID-6", "KID-3", "KID-7", [762, 330], [756, 240], [760, 120], [764, 40]] },
];

const VENTRAL: readonly MeridianLine[] = [
  { channel: "CV", steps: [[836, 300], "CV-4", "CV-6", "CV-12", "CV-17", [405, 300], [300, 300], [60, 300]] },
  { channel: "KID", paired: true, steps: [[790, 282], [700, 280], [560, 278], "KID-27"] },
  { channel: "ST", paired: true, steps: [[790, 262], "ST-25", [560, 258], [470, 250], [420, 244]] },
  { channel: "LIV", paired: true, steps: [[780, 240], [700, 236], "LIV-13", "LIV-14"] },
];

const BY_VIEW: Record<Exclude<MapView, "legs">, readonly MeridianLine[]> = {
  lateral: LATERAL,
  dorsal: DORSAL,
  medial: MEDIAL,
  ventral: VENTRAL,
};

export interface DrawnMeridian {
  channel: ChannelId;
  color: string;
  dashed: boolean;
  d: string;
}

function resolve(step: Step, view: Exclude<MapView, "legs">): [number, number] | null {
  if (typeof step !== "string") return [step[0], step[1]];
  const p = findMapPoint(step);
  const mark = p?.marks.find((m) => m.view === view && (view === "lateral" || view === "medial" || m.y <= 300));
  return mark ? [mark.x, mark.y] : null;
}

/** A smooth curve through the points (Catmull-Rom as cubic Beziers). */
export function smoothPath(pts: ReadonlyArray<readonly [number, number]>): string {
  if (pts.length < 2) return "";
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = `M ${f(pts[0]![0])} ${f(pts[0]![1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${f(c1[0]!)} ${f(c1[1]!)} ${f(c2[0]!)} ${f(c2[1]!)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return d;
}

export function meridiansForView(view: MapView): DrawnMeridian[] {
  if (view === "legs") {
    // The legs view is the side view enlarged: map each line's points and
    // keep the parts that fall inside a leg window.
    return meridiansForView("lateral").flatMap((m) => {
      const line = LATERAL.find((l) => l.channel === m.channel);
      if (!line) return [];
      const pts = line.steps.map((s) => resolve(s, "lateral")).filter((p): p is [number, number] => p !== null);
      const runs: [number, number][][] = [];
      let run: [number, number][] = [];
      for (const [x, y] of pts) {
        const t = toLegView(x, y);
        if (t) run.push([t.x, t.y]);
        else if (run.length) {
          runs.push(run);
          run = [];
        }
      }
      if (run.length) runs.push(run);
      return runs.filter((r) => r.length >= 2).map((r) => ({ ...m, d: smoothPath(r) }));
    });
  }
  const out: DrawnMeridian[] = [];
  for (const line of BY_VIEW[view]) {
    const pts = line.steps.map((s) => resolve(s, view)).filter((p): p is [number, number] => p !== null);
    const base = { channel: line.channel, color: CHANNEL_BY_ID.get(line.channel)?.color ?? "#444", dashed: YIN.has(line.channel) };
    out.push({ ...base, d: smoothPath(pts) });
    if (line.paired) out.push({ ...base, d: smoothPath(pts.map(([x, y]) => [x, 600 - y] as [number, number])) });
  }
  return out;
}

/** Every point code a line refers to, for tests. */
export function meridianCodes(): string[] {
  return Object.values(BY_VIEW).flatMap((lines) => lines.flatMap((l) => l.steps.filter((s): s is string => typeof s === "string")));
}
