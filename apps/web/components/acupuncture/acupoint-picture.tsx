/**
 * A square picture of the dog with acupuncture points circled, for the lens
 * of Meta Ray-Ban Display glasses (600 x 600): a close-up of one point, or,
 * for a picture key like "BL-23+GB-30+ST-36", the view that holds the most
 * of them with each circled and the rest named underneath. No hooks beyond
 * the drawings' own, so it can be rendered to a plain SVG string.
 */

import {
  CHANNEL_BY_ID,
  findMapPoint,
  marksInView,
  MAP_POINTS,
  type MapView,
} from "@/lib/acupuncture-map/points";
import { meridiansForView } from "@/lib/acupuncture-map/meridians";
import { pictureKeyCodes, pictureViews } from "@/lib/acupuncture-map/lookup";
import {
  DorsalDog,
  LateralDog,
  LookContext,
  MedialLegs,
  OuterLegs,
  VentralDog,
} from "./dog-anatomy";

export const LENS_PICTURE_SIZE = 600;

/** How much of the 1000 x 600 drawing a close-up shows, per view. */
const CROP: Record<MapView, number> = {
  legs: 360,
  lateral: 380,
  dorsal: 400,
  medial: 360,
  ventral: 400,
};

export interface PictureFrame {
  view: MapView;
  /** The points circled in this view. */
  codes: string[];
  /** Points of the key that are not in this view, named in a caption. */
  elsewhere: string[];
  /** The point's mark the picture centres on. */
  x: number;
  y: number;
  box: { x: number; y: number; size: number };
}

const VIEW_ORDER: MapView[] = [
  "lateral",
  "legs",
  "dorsal",
  "medial",
  "ventral",
];

/** Which view to draw and the square to crop, or null when no point in the key is drawn. */
export function acupointFrame(key: string): PictureFrame | null {
  if (key.includes("+")) return groupFrame(pictureKeyCodes(key));
  const point = findMapPoint(key);
  if (!point) return null;
  const view = pictureViews(point)[0];
  if (!view) return null;
  const mark = marksInView(point, view)[0]!;
  const size = CROP[view];
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    view,
    codes: [point.code],
    elsewhere: [],
    x: mark.x,
    y: mark.y,
    box: {
      x: clamp(mark.x - size / 2, 1000 - size),
      y: clamp(mark.y - size / 2, 600 - size),
      size,
    },
  };
}

/** A square that takes in every listed point's marks in the view that holds the most of them. */
function groupFrame(codes: string[]): PictureFrame | null {
  const points = codes
    .map((c) => findMapPoint(c))
    .filter((p): p is NonNullable<typeof p> => !!p);
  if (points.length === 0) return null;
  if (points.length === 1) return acupointFrame(points[0]!.code);
  let best: { view: MapView; inView: typeof points } | null = null;
  for (const view of VIEW_ORDER) {
    const inView = points.filter((p) => marksInView(p, view).length > 0);
    if (inView.length > (best?.inView.length ?? 0)) best = { view, inView };
  }
  if (!best) return null;
  const { view, inView } = best;
  const marks = inView.flatMap((p) => marksInView(p, view));
  const xs = marks.map((m) => m.x);
  const ys = marks.map((m) => m.y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  // Room round the rings and labels, and a little more at the bottom for the caption.
  const size = Math.min(
    Math.max(Math.max(maxX - minX, maxY - minY) + 180, CROP[view]),
    1000,
  );
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    view,
    codes: inView.map((p) => p.code),
    elsewhere: points.filter((p) => !inView.includes(p)).map((p) => p.code),
    x: cx,
    y: cy,
    box: {
      x: clamp(cx - size / 2, 1000 - size),
      // Taller than the drawing: centre it and let the background fill the rest.
      y: size >= 600 ? 300 - size / 2 : clamp(cy - size / 2, 600 - size),
      size,
    },
  };
}

type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Puts each label beside its point where it does not cover another label,
 * trying right and left, above and below, then further out.
 */
function placeLabels(
  items: Array<{ code: string; x: number; y: number }>,
  frame: { x: number; y: number; size: number },
  fontSize: number,
  gap: number,
  reserved: Box[] = [],
): Array<{ code: string; x: number; y: number }> {
  const taken: Box[] = [...reserved];
  const h = fontSize * 1.05;
  return items.map(({ code, x, y }) => {
    const w = fontSize * 0.62 * code.length;
    const fit = (bx: number, by: number): Box => ({
      x: Math.min(Math.max(bx, frame.x + 4), frame.x + frame.size - w - 4),
      y: Math.min(Math.max(by, frame.y + 4), frame.y + frame.size - h - 4),
      w,
      h,
    });
    let chosen: Box | null = null;
    for (let step = 0; step < 8 && !chosen; step += 1) {
      const out = gap + step * h * 0.9;
      const candidates = [
        fit(x + out, y - out - h * 0.4),
        fit(x + out, y + out - h * 0.6),
        fit(x - out - w, y - out - h * 0.4),
        fit(x - out - w, y + out - h * 0.6),
      ];
      chosen =
        candidates.find((c) => !taken.some((t) => overlaps(c, t))) ?? null;
    }
    const box = chosen ?? fit(x + gap, y - gap - h * 0.4);
    taken.push(box);
    return { code, x: box.x, y: box.y + h * 0.82 };
  });
}

export function AcupointPicture({ code }: { code: string }) {
  const frame = acupointFrame(code);
  if (!frame) return null;
  const targets = frame.codes.map((c) => findMapPoint(c)!).filter(Boolean);
  const point = targets[0];
  if (!point) return null;
  const { view, box } = frame;
  const scale = box.size / LENS_PICTURE_SIZE; // drawing units per lens pixel
  const others = MAP_POINTS.filter(
    (p) => !frame.codes.includes(p.code),
  ).flatMap((p) =>
    marksInView(p, view).map((m) => ({
      m,
      color: CHANNEL_BY_ID.get(p.channel)?.color ?? "#444",
    })),
  );
  const single = targets.length === 1;
  const ringR = (single ? 34 : 26) * scale;
  const dotR = (single ? 13 : 10) * scale;
  const fontSize = (single ? 44 : 30) * scale;
  // Points drawn as a row of marks (a range like GV-2 to GV-9, or the
  // Hua-tuo-jia-ji line) get small dots, not a ring at every mark.
  const many = (n: number) => !single && n > 2;
  const labels = single
    ? null
    : placeLabels(
        targets.map((p) => {
          const pm = marksInView(p, view);
          const mid = pm[Math.floor(pm.length / 2)]!;
          return { code: p.code, x: mid.x, y: mid.y };
        }),
        box,
        fontSize,
        ringR + 4 * scale,
        [
          ...(frame.elsewhere.length
            ? [{ x: box.x, y: box.y, w: box.size, h: 60 * scale }]
            : []),
          // Keep labels off the rings.
          ...targets.flatMap((p) => {
            const pm = marksInView(p, view);
            const r = many(pm.length) ? dotR : ringR;
            return pm.map((m) => ({
              x: m.x - r,
              y: m.y - r,
              w: 2 * r,
              h: 2 * r,
            }));
          }),
        ],
      );
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={LENS_PICTURE_SIZE}
      height={LENS_PICTURE_SIZE}
      viewBox={`${box.x} ${box.y} ${box.size} ${box.size}`}
    >
      <rect
        x={box.x - 10}
        y={box.y - 10}
        width={box.size + 20}
        height={box.size + 20}
        fill="#fbf9f6"
      />
      <LookContext.Provider value="chart">
        {view === "lateral" && <LateralDog landmarks />}
        {view === "legs" && <OuterLegs landmarks />}
        {view === "dorsal" && <DorsalDog landmarks />}
        {view === "medial" && <MedialLegs landmarks />}
        {view === "ventral" && <VentralDog landmarks />}
      </LookContext.Provider>
      <g opacity={0.45}>
        {meridiansForView(view).map((m, i) => (
          <path
            key={i}
            d={m.d}
            fill="none"
            stroke={m.color}
            strokeWidth={3 * scale}
            strokeDasharray={m.dashed ? `${8 * scale} ${5 * scale}` : undefined}
            strokeLinecap="round"
          />
        ))}
      </g>
      <g opacity={0.35}>
        {others.map(({ m, color: c }, i) => (
          <circle
            key={i}
            cx={m.x}
            cy={m.y}
            r={6 * scale}
            fill={c}
            stroke="#fff"
            strokeWidth={1.5 * scale}
          />
        ))}
      </g>
      {targets.map((p) => {
        const c = CHANNEL_BY_ID.get(p.channel)?.color ?? "#111827";
        const pm = marksInView(p, view);
        const first = pm[0]!;
        return (
          <g key={p.code}>
            {pm.map((m, i) =>
              many(pm.length) ? (
                <circle
                  key={i}
                  cx={m.x}
                  cy={m.y}
                  r={dotR * 0.8}
                  fill={c}
                  stroke="#facc15"
                  strokeWidth={3 * scale}
                />
              ) : (
                <g key={i}>
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r={ringR}
                    fill="none"
                    stroke="#111827"
                    strokeWidth={6 * scale}
                  />
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r={ringR}
                    fill="none"
                    stroke="#facc15"
                    strokeWidth={3 * scale}
                  />
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r={dotR}
                    fill={c}
                    stroke="#fff"
                    strokeWidth={3 * scale}
                  />
                  {!p.locationSource && (
                    <circle
                      cx={m.x}
                      cy={m.y}
                      r={ringR * 0.6}
                      fill="none"
                      stroke="#374151"
                      strokeWidth={2 * scale}
                      strokeDasharray={`${5 * scale} ${4 * scale}`}
                    />
                  )}
                </g>
              ),
            )}
            <text
              x={
                labels
                  ? labels.find((l) => l.code === p.code)!.x
                  : Math.min(
                      first.x + ringR + 6 * scale,
                      box.x + box.size - fontSize * 3.4,
                    )
              }
              y={
                labels
                  ? labels.find((l) => l.code === p.code)!.y
                  : Math.max(first.y - ringR, box.y + fontSize * 1.1)
              }
              fontSize={fontSize}
              fontWeight={800}
              fontFamily="Helvetica, Arial, sans-serif"
              fill="#111827"
              stroke="#fbf9f6"
              strokeWidth={8 * scale}
              paintOrder="stroke"
            >
              {p.code}
            </text>
          </g>
        );
      })}
      {frame.elsewhere.length > 0 && (
        <text
          x={box.x + 20 * scale}
          y={box.y + 44 * scale}
          fontSize={30 * scale}
          fontWeight={700}
          fontFamily="Helvetica, Arial, sans-serif"
          fill="#111827"
          stroke="#fbf9f6"
          strokeWidth={8 * scale}
          paintOrder="stroke"
        >
          {`Also: ${frame.elsewhere.join(", ")}`}
        </text>
      )}
    </svg>
  );
}
