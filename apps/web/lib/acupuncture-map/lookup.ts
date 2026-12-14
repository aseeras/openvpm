/**
 * Plain lookups over the acupuncture map's own data, for the assistant and
 * the smart-glasses mode: "where is stomach 36", "how deep is Bai Hui on a
 * 10 cm forearm", "walk me through the IVDD tutorial".
 *
 * Everything returned here is the map's cited text, with the source named,
 * so a spoken answer says the same as the screen.
 */

import {
  CHANNELS,
  MAP_POINTS,
  MAP_VIEWS,
  UNMAPPED_POINTS,
  cunFromForearm,
  cunTextToMm,
  findMapPoint,
  findUnmappedPoint,
  marksInView,
  type MapPoint,
  type MapView,
} from "./points";
import { SOURCES, sourceList, type SourceId } from "./sources";
import {
  DEFAULT_DOG,
  GENERAL_SAFETY,
  TUTORIALS,
  defaultOptions,
  generalDogNotes,
  type DogProfile,
  type DogSize,
  type DogAge,
  type Tutorial,
} from "./tutorials";

/** Spoken channel names, longest first so "large intestine" wins over "intestine". */
const CHANNEL_WORDS: ReadonlyArray<[string, string]> = [
  ["governing vessel", "GV"],
  ["conception vessel", "CV"],
  ["large intestine", "LI"],
  ["small intestine", "SI"],
  ["triple heater", "TH"],
  ["triple burner", "TH"],
  ["triple warmer", "TH"],
  ["san jiao", "TH"],
  ["gall bladder", "GB"],
  ["gallbladder", "GB"],
  ["pericardium", "PC"],
  ["governing", "GV"],
  ["conception", "CV"],
  ["stomach", "ST"],
  ["spleen", "SP"],
  ["bladder", "BL"],
  ["kidney", "KID"],
  ["liver", "LIV"],
  ["heart", "HT"],
  ["lung", "LU"],
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
};

/** "thirty six" -> 36, "36" -> 36. */
function spokenNumber(text: string): number | null {
  const digits = text.match(/\d{1,2}/);
  if (digits) return Number(digits[0]);
  let total = 0;
  let found = false;
  for (const word of text.split(/[\s-]+/)) {
    const n = NUMBER_WORDS[word];
    if (n !== undefined) {
      total += n;
      found = true;
    }
  }
  return found ? total : null;
}

function squash(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

type AnyPoint =
  | { kind: "mapped"; point: MapPoint }
  | { kind: "unmapped"; point: (typeof UNMAPPED_POINTS)[number] };

function byCode(code: string): AnyPoint | null {
  const mapped = findMapPoint(code);
  if (mapped) return { kind: "mapped", point: mapped };
  const unmapped = findUnmappedPoint(code);
  if (unmapped) return { kind: "unmapped", point: unmapped };
  return null;
}

/**
 * Finds a point from what someone typed or said: "ST-36", "st36",
 * "stomach 36", "stomach thirty six", "Zu San Li", "Bai Hui".
 */
export function resolvePoint(query: string): AnyPoint | null {
  const text = query.trim();
  if (!text) return null;
  const direct = byCode(text);
  if (direct) return direct;

  const lower = text.toLowerCase().replace(/[^a-z0-9\s-]/g, " ").replace(/\s+/g, " ").trim();

  // "S T 36", "st 36" and other spaced codes.
  const spacedCode = lower.match(/^([a-z](?:\s?[a-z]){1,2})\s?-?\s?(\d{1,2})$/);
  if (spacedCode) {
    const hit = byCode(`${spacedCode[1]!.replace(/\s/g, "")}-${spacedCode[2]}`);
    if (hit) return hit;
  }

  for (const [word, channel] of CHANNEL_WORDS) {
    const at = lower.indexOf(word);
    if (at < 0) continue;
    const n = spokenNumber(lower.slice(at + word.length));
    if (n !== null) {
      const hit = byCode(`${channel}-${n}`);
      if (hit) return hit;
    }
  }

  // Codes buried in a sentence: "where is st-36 on a big dog".
  const embedded = text.match(/\b(LU|LI|ST|SP|HT|SI|BL|KID|KI|PC|TH|TE|SJ|GB|LIV|LR|GV|CV)[\s-]?(\d{1,2})\b/i);
  if (embedded) {
    const hit = byCode(`${embedded[1]}-${embedded[2]}`);
    if (hit) return hit;
  }

  // Chinese names and classical point names ("Zu San Li", "Bai Hui", "Bai-hui").
  const key = squash(text);
  if (key.length >= 4) {
    const all: AnyPoint[] = [
      ...MAP_POINTS.map((point) => ({ kind: "mapped" as const, point })),
      ...UNMAPPED_POINTS.map((point) => ({ kind: "unmapped" as const, point })),
    ];
    const exact = all.find((p) => squash(p.point.name) === key || squash(p.point.code) === key);
    if (exact) return exact;
    const inside = all.find(
      (p) =>
        (squash(p.point.name).length >= 5 && key.includes(squash(p.point.name))) ||
        (squash(p.point.code).length >= 5 && key.includes(squash(p.point.code))),
    );
    if (inside) return inside;
  }
  return null;
}

/** A typical elbow-to-carpus length by size, only to give a rough mm range. */
const TYPICAL_FOREARM_CM: Record<DogSize, [number, number]> = {
  toy: [5, 7],
  small: [7, 10],
  medium: [10, 14],
  large: [14, 18],
  giant: [18, 23],
};

function citation(id: SourceId) {
  const s = SOURCES[id];
  return { id, short: s.short, citation: s.citation, url: s.url };
}

export interface PointAnswer {
  found: true;
  code: string;
  name: string;
  channel: string;
  /** False when the location is the reference text, not yet checked against a cited source. */
  locationCited: boolean;
  location: string;
  locationSource?: ReturnType<typeof citation>;
  depth?: {
    text: string;
    source: ReturnType<typeof citation>;
    /** Worked out from the dog's elbow-to-carpus length (12 cun). */
    mm?: string;
    /** A rough range from a typical forearm for the size, when no length was given. */
    roughMmForSize?: string;
  };
  actions?: string;
  pregnancyCaution: boolean;
  /** Map views the point is drawn on, best first. */
  views: string[];
  /** True when the point is in protocols but not drawn on the map yet. */
  notDrawn: boolean;
  note?: string;
  /** For the app: open the map on this point. */
  mapPath: string;
}

export interface PointLookupOptions {
  elbowToCarpusCm?: number;
  size?: DogSize;
}

/**
 * Map views in the order a picture should use them: the close-up leg view
 * for points on the leg itself, the side view for points on the body (the
 * leg windows also take in the hip and shoulder, where the side view gives
 * a better sense of place).
 */
export function pictureViews(point: MapPoint): MapView[] {
  const onLeg = point.marks.some((m) => m.view === "lateral" && m.y >= 300);
  const order: MapView[] = onLeg
    ? ["legs", "lateral", "dorsal", "medial", "ventral"]
    : ["lateral", "legs", "dorsal", "medial", "ventral"];
  return order.filter((v) => marksInView(point, v).length > 0);
}

/** Most points one lens picture circles. */
export const MAX_PICTURE_POINTS = 10;

/** True when the point has a mark on some view, so it can be pictured. */
export function isDrawnPoint(code: string): boolean {
  const point = findMapPoint(code);
  return !!point && pictureViews(point).length > 0;
}

/**
 * The key for a lens picture: one code ("ST-36"), or several joined with
 * "+" ("BL-23+GB-30+ST-36") for a picture with all of them circled. Only
 * drawn points, each once, in the order given.
 */
export function pictureKey(codes: ReadonlyArray<string>): string | null {
  const seen = new Set<string>();
  const keep: string[] = [];
  for (const raw of codes) {
    const point = findMapPoint(raw);
    if (!point || seen.has(point.code) || !isDrawnPoint(point.code)) continue;
    seen.add(point.code);
    keep.push(point.code);
    if (keep.length >= MAX_PICTURE_POINTS) break;
  }
  return keep.length ? keep.join("+") : null;
}

/** The drawn point codes in a picture key. */
export function pictureKeyCodes(key: string): string[] {
  return key
    .split("+")
    .map((c) => findMapPoint(c.trim())?.code)
    .filter((c): c is string => !!c && isDrawnPoint(c));
}

/**
 * Drawn points named in a piece of text, in the order they first appear:
 * codes ("ST-36", "BL 23") and point names of five letters or more ("Bai Hui").
 */
export function mentionedPoints(text: string): string[] {
  const found: Array<{ at: number; code: string }> = [];
  const codeRe = /\b(LU|LI|ST|SP|HT|SI|BL|KID|KI|PC|TH|TE|SJ|GB|LIV|LR|GV|CV)[\s-]?(\d{1,2})\b/gi;
  for (const m of text.matchAll(codeRe)) {
    const point = findMapPoint(`${m[1]}-${m[2]}`);
    if (point) found.push({ at: m.index ?? 0, code: point.code });
  }
  const lower = text.toLowerCase();
  // Where two points share a name (GV-20 and the lumbosacral Bai-hui are
  // both "Bai Hui"), the one whose code is the name wins.
  const plainName = (p: MapPoint) => p.name.replace(/\(.*?\)/g, "");
  const named = (p: MapPoint) => Number(squash(p.code) === squash(plainName(p)));
  const byName = [...MAP_POINTS].sort((a, b) => named(b) - named(a));
  for (const point of byName) {
    const name = plainName(point).toLowerCase().replace(/[^a-z]+/g, " ").trim();
    if (name.replace(/ /g, "").length < 5) continue;
    const pattern = new RegExp(`\\b${name.split(" ").join("[\\s-]?")}\\b`);
    const m = pattern.exec(lower);
    if (m && !found.some((f) => f.at === m.index)) found.push({ at: m.index, code: point.code });
  }
  found.sort((a, b) => a.at - b.at);
  const codes: string[] = [];
  for (const f of found) if (!codes.includes(f.code) && isDrawnPoint(f.code)) codes.push(f.code);
  return codes;
}

export function lookupPoint(
  query: string,
  options: PointLookupOptions = {},
): PointAnswer | { found: false; query: string; suggestions: string[] } {
  const hit = resolvePoint(query);
  if (!hit) {
    const key = squash(query).slice(0, 3);
    const suggestions = MAP_POINTS.filter((p) => key && squash(p.code).startsWith(key))
      .slice(0, 6)
      .map((p) => `${p.code} ${p.name}`);
    return { found: false, query, suggestions };
  }
  const channelLabel = (id: string) => CHANNELS.find((c) => c.id === id)?.label ?? id;
  if (hit.kind === "unmapped") {
    const p = hit.point;
    return {
      found: true,
      code: p.code,
      name: p.name,
      channel: channelLabel(p.channel),
      locationCited: false,
      location: "Not in the map's cited sources yet. Check the location in a veterinary acupuncture atlas.",
      pregnancyCaution: false,
      views: [],
      notDrawn: true,
      note: p.note,
      mapPath: `/acupuncture?point=${encodeURIComponent(p.code)}`,
    };
  }
  const p = hit.point;
  const cunCm = options.elbowToCarpusCm ? cunFromForearm(options.elbowToCarpusCm) : null;
  let depth: PointAnswer["depth"];
  if (p.depth) {
    depth = { text: p.depth.text, source: citation(p.depth.source) };
    if (cunCm) {
      depth.mm = cunTextToMm(p.depth.text, cunCm) ?? undefined;
    } else if (options.size) {
      const [lo, hi] = TYPICAL_FOREARM_CM[options.size];
      const low = cunTextToMm(p.depth.text, lo / 12);
      const high = cunTextToMm(p.depth.text, hi / 12);
      if (low && high) depth.roughMmForSize = `${low} (smaller) to ${high} (bigger) for a ${options.size} dog`;
    }
  }
  const views = pictureViews(p).map((v) => MAP_VIEWS.find((m) => m.id === v)?.label ?? v);
  return {
    found: true,
    code: p.code,
    name: p.name,
    channel: channelLabel(p.channel),
    locationCited: Boolean(p.locationSource),
    location: p.location,
    locationSource: p.locationSource ? citation(p.locationSource) : undefined,
    depth,
    actions: p.actions,
    pregnancyCaution: p.pregnancyCaution === true,
    views,
    notDrawn: false,
    mapPath: `/acupuncture?point=${encodeURIComponent(p.code)}`,
  };
}

// ---------------------------------------------------------------------------
// Tutorials
// ---------------------------------------------------------------------------

const TUTORIAL_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\b(ivdd|disc|disk|back pain|paraly|hind ?limb weak|back legs)/, "thoracolumbar-disc"],
  [/\b(neck|cervical)/, "cervical-disc"],
  [/\b(arthritis|osteoarthritis|stiff|hip|elbow|stifle|knee|joint|dysplasia)/, "osteoarthritis"],
  [/\b(nausea|vomit|car sick|carsick)/, "nausea-vomiting"],
  [/\b(fear|stress|anxi|calm|nervous)/, "fear-stress"],
  [/\b(seizure|epilep)/, "seizure-support"],
];

export function resolveTutorial(query: string): Tutorial | null {
  const text = query.toLowerCase();
  const byId = TUTORIALS.find((t) => t.id === text.trim());
  if (byId) return byId;
  // Neck wins over the general disc words when both are said.
  if (/\b(neck|cervical)/.test(text)) return TUTORIALS.find((t) => t.id === "cervical-disc") ?? null;
  for (const [pattern, id] of TUTORIAL_WORDS) {
    if (pattern.test(text)) return TUTORIALS.find((t) => t.id === id) ?? null;
  }
  return null;
}

export interface TutorialLookupOptions {
  size?: DogSize;
  age?: DogAge;
  elbowToCarpusCm?: number;
}

export function lookupTutorial(query: string, options: TutorialLookupOptions = {}) {
  const t = resolveTutorial(query);
  if (!t) {
    return {
      found: false as const,
      query,
      available: TUTORIALS.map((x) => `${x.title} (${x.plainName})`),
    };
  }
  const dog: DogProfile = {
    ...DEFAULT_DOG,
    size: options.size ?? DEFAULT_DOG.size,
    age: options.age ?? DEFAULT_DOG.age,
    elbowToCarpusCm: options.elbowToCarpusCm,
  };
  const opts = defaultOptions(t);
  const plan = t.build(opts, dog).map((item) => ({
    label: item.label,
    points: item.codes,
    note: item.note,
    addedBecause: item.addedBecause,
    electro: item.electro === true,
    source: SOURCES[item.source].short,
  }));
  const note = (n: { text: string; source?: SourceId }) =>
    n.source ? `${n.text} (${SOURCES[n.source].short})` : n.text;
  return {
    found: true as const,
    id: t.id,
    title: t.title,
    summary: t.summary,
    usedDefaults: t.options.map((o) => ({
      option: o.label,
      chosen: o.choices.filter((c) => opts[o.id]?.includes(c.id)).map((c) => c.label),
      otherChoices: o.choices.filter((c) => !opts[o.id]?.includes(c.id)).map((c) => c.label),
    })),
    steps: t.steps.map(note),
    plan,
    session: t.session.map(note),
    dogNotes: [...generalDogNotes(dog), ...t.dogNotes(opts, dog)].map(note),
    safety: GENERAL_SAFETY.map(note),
    sources: sourceList(t.sources).map((s) => s.short),
    mapPath: `/acupuncture?tutorial=${encodeURIComponent(t.id)}`,
  };
}

