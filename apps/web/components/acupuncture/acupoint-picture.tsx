/**
 * A square close-up of the dog with one acupuncture point circled, for the
 * lens of Meta Ray-Ban Display glasses (600 x 600). No hooks beyond the
 * drawings' own, so it can be rendered to a plain SVG string.
 */

import { CHANNEL_BY_ID, findMapPoint, marksInView, MAP_POINTS, type MapView } from "@/lib/acupuncture-map/points";
import { meridiansForView } from "@/lib/acupuncture-map/meridians";
import { pictureViews } from "@/lib/acupuncture-map/lookup";
import { DorsalDog, LateralDog, LookContext, MedialLegs, OuterLegs, VentralDog } from "./dog-anatomy";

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
  /** The point's mark the picture centres on. */
  x: number;
  y: number;
  box: { x: number; y: number; size: number };
}

/** Which view to draw and the square to crop, or null when the point is not drawn. */
export function acupointFrame(code: string): PictureFrame | null {
  const point = findMapPoint(code);
  if (!point) return null;
  const view = pictureViews(point)[0];
  if (!view) return null;
  const mark = marksInView(point, view)[0]!;
  const size = CROP[view];
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    view,
    x: mark.x,
    y: mark.y,
    box: {
      x: clamp(mark.x - size / 2, 1000 - size),
      y: clamp(mark.y - size / 2, 600 - size),
      size,
    },
  };
}

export function AcupointPicture({ code }: { code: string }) {
  const point = findMapPoint(code);
  const frame = acupointFrame(code);
  if (!point || !frame) return null;
  const { view, box } = frame;
  const scale = box.size / LENS_PICTURE_SIZE; // drawing units per lens pixel
  const color = CHANNEL_BY_ID.get(point.channel)?.color ?? "#111827";
  const others = MAP_POINTS.filter((p) => p.code !== point.code).flatMap((p) =>
    marksInView(p, view).map((m) => ({ m, color: CHANNEL_BY_ID.get(p.channel)?.color ?? "#444" })),
  );
  const marks = marksInView(point, view);
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={LENS_PICTURE_SIZE}
      height={LENS_PICTURE_SIZE}
      viewBox={`${box.x} ${box.y} ${box.size} ${box.size}`}
    >
      <rect x={box.x - 10} y={box.y - 10} width={box.size + 20} height={box.size + 20} fill="#fbf9f6" />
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
          <circle key={i} cx={m.x} cy={m.y} r={6 * scale} fill={c} stroke="#fff" strokeWidth={1.5 * scale} />
        ))}
      </g>
      {marks.map((m, i) => (
        <g key={i}>
          <circle cx={m.x} cy={m.y} r={34 * scale} fill="none" stroke="#111827" strokeWidth={6 * scale} />
          <circle cx={m.x} cy={m.y} r={34 * scale} fill="none" stroke="#facc15" strokeWidth={3 * scale} />
          <circle cx={m.x} cy={m.y} r={13 * scale} fill={color} stroke="#fff" strokeWidth={3 * scale} />
          {!point.locationSource && (
            <circle
              cx={m.x}
              cy={m.y}
              r={20 * scale}
              fill="none"
              stroke="#374151"
              strokeWidth={2 * scale}
              strokeDasharray={`${5 * scale} ${4 * scale}`}
            />
          )}
        </g>
      ))}
      <text
        x={Math.min(marks[0]!.x + 40 * scale, box.x + box.size - 150 * scale)}
        y={Math.max(marks[0]!.y - 40 * scale, box.y + 50 * scale)}
        fontSize={44 * scale}
        fontWeight={800}
        fontFamily="Helvetica, Arial, sans-serif"
        fill="#111827"
        stroke="#fbf9f6"
        strokeWidth={8 * scale}
        paintOrder="stroke"
      >
        {point.code}
      </text>
    </svg>
  );
}
