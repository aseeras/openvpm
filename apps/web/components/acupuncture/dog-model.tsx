"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import {
  CHANNEL_BY_ID,
  SPINE_LANDMARKS,
  marksInView,
  type MapPoint,
  type MapView,
} from "@/lib/acupuncture-map/points";
import { normalizePointCode } from "@/lib/holistic/tcm-reference";
import { cn } from "@/lib/utils";

const FULL = { x: 0, y: 0, w: 1000, h: 600 };
const SKIN = "#eadfce";
const SKIN_FAR = "#d9c8ae";
const OUTLINE = "#a38d6f";

type Shape =
  | { kind: "path"; d: string; fill?: string }
  | { kind: "line"; points: [number, number][]; width: number; fill?: string }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill?: string };

function Silhouette({ shapes }: { shapes: Shape[] }) {
  const render = (s: Shape, i: number, outline: boolean) => {
    const color = outline ? OUTLINE : s.fill ?? SKIN;
    if (s.kind === "line") {
      return (
        <polyline
          key={i}
          points={s.points.map((p) => p.join(",")).join(" ")}
          fill="none"
          stroke={color}
          strokeWidth={s.width + (outline ? 5 : 0)}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    if (s.kind === "ellipse") {
      return (
        <ellipse
          key={i}
          cx={s.cx}
          cy={s.cy}
          rx={s.rx}
          ry={s.ry}
          fill={color}
          stroke={outline ? OUTLINE : "none"}
          strokeWidth={outline ? 5 : 0}
        />
      );
    }
    return <path key={i} d={s.d} fill={color} stroke={outline ? OUTLINE : "none"} strokeWidth={outline ? 5 : 0} strokeLinejoin="round" />;
  };
  // Two passes: a darker, slightly larger copy underneath gives one clean
  // outline around the merged shapes.
  return (
    <g>
      <g>{shapes.map((s, i) => render(s, i, true))}</g>
      <g>{shapes.map((s, i) => render(s, i, false))}</g>
    </g>
  );
}

function Landmark({ x, y, label, anchor = "start" }: { x: number; y: number; label: string; anchor?: "start" | "end" | "middle" }) {
  return (
    <g pointerEvents="none">
      <circle cx={x} cy={y} r={3} fill="#8b7a63" />
      <text x={x + (anchor === "end" ? -6 : anchor === "start" ? 6 : 0)} y={y - 6} fontSize={11} fill="#7c6b55" textAnchor={anchor}>
        {label}
      </text>
    </g>
  );
}

function LateralDog({ landmarks }: { landmarks: boolean }) {
  const shapes: Shape[] = [
    { kind: "line", points: [[432, 298], [442, 410], [434, 503], [418, 545]], width: 34, fill: SKIN_FAR },
    { kind: "ellipse", cx: 410, cy: 553, rx: 26, ry: 10, fill: SKIN_FAR },
    { kind: "line", points: [[688, 288], [662, 405], [722, 478], [714, 548]], width: 36, fill: SKIN_FAR },
    { kind: "ellipse", cx: 704, cy: 554, rx: 24, ry: 9, fill: SKIN_FAR },
    { kind: "line", points: [[790, 214], [850, 200], [905, 165]], width: 18 },
    {
      kind: "path",
      d: "M 360 215 C 430 188, 610 192, 765 205 C 812 212, 822 262, 805 305 C 790 345, 730 352, 690 340 C 640 345, 580 395, 470 420 C 400 432, 335 400, 322 340 C 315 290, 325 240, 360 215 Z",
    },
    { kind: "path", d: "M 245 138 C 300 128, 350 168, 392 205 L 335 318 C 300 300, 262 250, 232 228 Z" },
    { kind: "ellipse", cx: 222, cy: 172, rx: 72, ry: 54 },
    { kind: "path", d: "M 170 138 L 92 158 Q 60 168 62 190 Q 64 214 92 219 L 182 228 Z" },
    { kind: "path", d: "M 238 134 L 283 60 L 296 150 Z" },
    { kind: "line", points: [[352, 268], [380, 410]], width: 58 },
    { kind: "line", points: [[380, 410], [373, 503], [358, 545]], width: 30 },
    { kind: "ellipse", cx: 350, cy: 552, rx: 30, ry: 11 },
    { kind: "line", points: [[745, 258], [700, 408]], width: 92 },
    { kind: "line", points: [[700, 408], [772, 478], [764, 545]], width: 34 },
    { kind: "ellipse", cx: 755, cy: 553, rx: 28, ry: 10 },
  ];
  return (
    <g>
      <line x1={40} x2={960} y1={566} y2={566} stroke="#e7e1d8" strokeWidth={2} />
      <Silhouette shapes={shapes} />
      <ellipse cx={70} cy={182} rx={10} ry={8} fill="#3f3529" />
      <circle cx={158} cy={160} r={6} fill="#3f3529" />
      <path d="M 92 212 Q 130 222 176 220" stroke="#8b7a63" strokeWidth={2} fill="none" />
      {landmarks && (
        <g opacity={0.9}>
          <path d="M 284 146 C 330 160, 365 185, 392 203 C 450 192, 610 192, 765 205 L 800 214" stroke="#8b7a63" strokeDasharray="4 5" fill="none" strokeWidth={1.5} />
          <path d="M 395 212 L 445 216 L 346 296 Z" stroke="#8b7a63" strokeDasharray="3 4" fill="none" strokeWidth={1.2} />
          <Landmark x={392} y={203} label="C7-T1" />
          <Landmark x={600} y={194} label="T13" />
          <Landmark x={745} y={203} label="L7" />
          <Landmark x={346} y={296} label="Shoulder" anchor="end" />
          <Landmark x={380} y={410} label="Elbow" anchor="end" />
          <Landmark x={373} y={503} label="Carpus" anchor="end" />
          <Landmark x={735} y={266} label="Hip" />
          <Landmark x={700} y={408} label="Stifle" anchor="end" />
          <Landmark x={772} y={478} label="Hock" />
          <Landmark x={285} y={146} label="Occiput" />
        </g>
      )}
    </g>
  );
}

function DorsalDog({ landmarks }: { landmarks: boolean }) {
  const mirror = (pts: [number, number][]) => pts.map(([x, y]) => [x, 600 - y] as [number, number]);
  const foreleg: [number, number][] = [[330, 190], [352, 135], [362, 100]];
  const hindleg: [number, number][] = [[860, 205], [890, 150], [900, 115]];
  const shapes: Shape[] = [
    { kind: "line", points: foreleg, width: 40, fill: SKIN_FAR },
    { kind: "line", points: mirror(foreleg), width: 40, fill: SKIN_FAR },
    { kind: "line", points: hindleg, width: 44, fill: SKIN_FAR },
    { kind: "line", points: mirror(hindleg), width: 44, fill: SKIN_FAR },
    { kind: "line", points: [[900, 300], [940, 300], [978, 300]], width: 14 },
    {
      kind: "path",
      d: "M 265 300 C 265 210, 300 178, 360 175 C 470 180, 560 205, 650 205 C 750 205, 830 178, 872 200 C 902 220, 912 270, 912 300 C 912 330, 902 380, 872 400 C 830 422, 750 395, 650 395 C 560 395, 470 420, 360 425 C 300 422, 265 390, 265 300 Z",
    },
    { kind: "path", d: "M 170 258 C 210 250, 250 246, 290 238 L 290 362 C 250 354, 210 350, 170 342 Z" },
    { kind: "ellipse", cx: 140, cy: 300, rx: 64, ry: 54 },
    { kind: "ellipse", cx: 64, cy: 300, rx: 46, ry: 26 },
    { kind: "path", d: "M 158 252 L 200 206 L 196 262 Z" },
    { kind: "path", d: "M 158 348 L 200 394 L 196 338 Z" },
  ];
  const verts = Array.from({ length: 13 }, (_, i) => 280 + i * 27).concat(Array.from({ length: 7 }, (_, i) => 630 + i * 33));
  return (
    <g>
      <Silhouette shapes={shapes} />
      <ellipse cx={22} cy={300} rx={8} ry={10} fill="#3f3529" />
      <circle cx={98} cy={278} r={5} fill="#3f3529" />
      <circle cx={98} cy={322} r={5} fill="#3f3529" />
      {landmarks && (
        <g opacity={0.9} pointerEvents="none">
          <line x1={150} x2={978} y1={300} y2={300} stroke="#8b7a63" strokeDasharray="4 5" strokeWidth={1.2} />
          <line x1={280} x2={880} y1={267} y2={267} stroke="#2563eb" strokeOpacity={0.35} strokeDasharray="2 4" />
          <line x1={280} x2={880} y1={333} y2={333} stroke="#2563eb" strokeOpacity={0.35} strokeDasharray="2 4" />
          {verts.map((x) => (
            <line key={x} x1={x} x2={x} y1={293} y2={307} stroke="#8b7a63" strokeWidth={1} />
          ))}
          {SPINE_LANDMARKS.map((l) => (
            <g key={l.label}>
              <line x1={l.x} x2={l.x} y1={222} y2={262} stroke="#8b7a63" strokeWidth={1} strokeDasharray="2 2" />
              <text x={l.x} y={216} fontSize={12} fill="#7c6b55" textAnchor="middle">
                {l.label}
              </text>
            </g>
          ))}
          <text x={590} y={448} fontSize={12} fill="#2563eb" fillOpacity={0.75} textAnchor="middle">
            Dotted blue: Bladder line, 1.5 cun from the midline
          </text>
          <path d="M 290 222 L 362 210 L 338 268 Z" stroke="#8b7a63" strokeDasharray="3 4" fill="none" strokeWidth={1.2} />
          <path d="M 290 378 L 362 390 L 338 332 Z" stroke="#8b7a63" strokeDasharray="3 4" fill="none" strokeWidth={1.2} />
        </g>
      )}
    </g>
  );
}

function MedialLegs({ landmarks }: { landmarks: boolean }) {
  const shapes: Shape[] = [
    { kind: "line", points: [[250, 50], [255, 230]], width: 60 },
    { kind: "line", points: [[255, 230], [250, 420], [240, 500]], width: 32 },
    { kind: "ellipse", cx: 232, cy: 515, rx: 32, ry: 11 },
    { kind: "ellipse", cx: 224, cy: 456, rx: 9, ry: 7 },
    { kind: "line", points: [[702, 50], [690, 260]], width: 84 },
    { kind: "line", points: [[690, 260], [745, 420], [737, 505]], width: 34 },
    { kind: "ellipse", cx: 730, cy: 518, rx: 30, ry: 10 },
  ];
  return (
    <g>
      <Silhouette shapes={shapes} />
      <text x={250} y={575} fontSize={14} fill="#7c6b55" textAnchor="middle">Front leg, inner side</text>
      <text x={720} y={575} fontSize={14} fill="#7c6b55" textAnchor="middle">Hind leg, inner side</text>
      {landmarks && (
        <g>
          <Landmark x={255} y={230} label="Elbow" />
          <Landmark x={250} y={420} label="Carpus" />
          <Landmark x={222} y={456} label="Dewclaw" anchor="end" />
          <Landmark x={690} y={260} label="Stifle" anchor="end" />
          <Landmark x={745} y={420} label="Medial malleolus" />
        </g>
      )}
    </g>
  );
}

function VentralDog({ landmarks }: { landmarks: boolean }) {
  const mirror = (pts: [number, number][]) => pts.map(([x, y]) => [x, 600 - y] as [number, number]);
  const fore: [number, number][] = [[430, 210], [462, 150], [478, 110]];
  const hind: [number, number][] = [[765, 215], [830, 170], [858, 145]];
  const shapes: Shape[] = [
    { kind: "line", points: fore, width: 34 },
    { kind: "line", points: mirror(fore), width: 34 },
    { kind: "line", points: hind, width: 38 },
    { kind: "line", points: mirror(hind), width: 38 },
    { kind: "ellipse", cx: 482, cy: 100, rx: 16, ry: 20 },
    { kind: "ellipse", cx: 482, cy: 500, rx: 16, ry: 20 },
    { kind: "ellipse", cx: 864, cy: 136, rx: 20, ry: 24 },
    { kind: "ellipse", cx: 864, cy: 464, rx: 20, ry: 24 },
    { kind: "line", points: [[805, 300], [880, 300], [940, 300]], width: 14 },
    {
      kind: "path",
      d: "M 380 300 C 380 230, 415 205, 470 205 C 560 208, 600 225, 660 228 C 720 225, 790 210, 810 245 C 822 272, 822 328, 810 355 C 790 390, 720 375, 660 372 C 600 375, 560 392, 470 395 C 415 395, 380 370, 380 300 Z",
    },
    { kind: "path", d: "M 270 262 C 320 252, 360 248, 400 244 L 400 356 C 360 352, 320 348, 270 338 Z" },
    { kind: "ellipse", cx: 215, cy: 300, rx: 74, ry: 52 },
    { kind: "ellipse", cx: 120, cy: 300, rx: 62, ry: 28 },
  ];
  return (
    <g>
      <Silhouette shapes={shapes} />
      <ellipse cx={864} cy={140} rx={8} ry={10} fill="#c9a98a" />
      <ellipse cx={864} cy={460} rx={8} ry={10} fill="#c9a98a" />
      {landmarks && (
        <g opacity={0.9}>
          <line x1={400} x2={800} y1={300} y2={300} stroke="#8b7a63" strokeDasharray="4 5" strokeWidth={1.2} />
          <Landmark x={405} y={300} label="Manubrium" />
          <Landmark x={552} y={300} label="Xiphoid" />
          <Landmark x={640} y={300} label="Umbilicus" />
          <text x={864} y={186} fontSize={11} fill="#7c6b55" textAnchor="middle">Hind paw pad</text>
        </g>
      )}
    </g>
  );
}

export interface DogModelProps {
  view: MapView;
  points: readonly MapPoint[];
  selected?: string | null;
  /** Points to emphasise (a tutorial's protocol). Others are dimmed. */
  highlighted?: ReadonlySet<string>;
  /** For highlighted point sets on the back view, the x span actually used. */
  highlightSpans?: ReadonlyMap<string, [number, number]>;
  /** Points that match the current search or channel filter. */
  visible?: ReadonlySet<string>;
  showLabels?: boolean;
  showLandmarks?: boolean;
  onSelect?: (code: string) => void;
  className?: string;
}

export function DogModel({
  view,
  points,
  selected,
  highlighted,
  highlightSpans,
  visible,
  showLabels = false,
  showLandmarks = true,
  onSelect,
  className,
}: DogModelProps) {
  const [box, setBox] = useState(FULL);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; box: typeof FULL; moved: boolean } | null>(null);

  useEffect(() => setBox(FULL), [view]);

  const zoom = useCallback((factor: number, cx?: number, cy?: number) => {
    setBox((b) => {
      const w = Math.min(FULL.w, Math.max(160, b.w * factor));
      const h = (w / FULL.w) * FULL.h;
      const fx = cx ?? b.x + b.w / 2;
      const fy = cy ?? b.y + b.h / 2;
      const x = fx - ((fx - b.x) / b.w) * w;
      const y = fy - ((fy - b.y) / b.h) * h;
      return clampBox({ x, y, w, h });
    });
  }, []);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const pt = toSvg(el, e.clientX, e.clientY);
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, pt.x, pt.y);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoom]);

  const viewPoints = useMemo(
    () =>
      points
        .map((p) => ({ p, marks: marksInView(p, view), key: normalizePointCode(p.code) }))
        .filter((x) => x.marks.length > 0),
    [points, view],
  );
  const selectedKey = selected ? normalizePointCode(selected) : null;
  const hasHighlight = Boolean(highlighted && highlighted.size > 0);
  const scale = box.w / FULL.w; // keep dots the same size on screen when zoomed

  // Draw dimmed points first so emphasised ones sit on top.
  const ordered = [...viewPoints].sort((a, b) => rank(a.key) - rank(b.key));
  function rank(key: string) {
    if (key === selectedKey) return 3;
    if (highlighted?.has(key)) return 2;
    if (visible && !visible.has(key)) return 0;
    return 1;
  }

  return (
    <div className={cn("relative overflow-hidden rounded-lg border border-border bg-[#fbf9f6]", className)}>
      <svg
        ref={svgRef}
        viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`}
        className="block h-full w-full touch-none select-none"
        role="img"
        aria-label={`Dog acupuncture map, ${view} view`}
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, box, moved: false };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          const el = svgRef.current;
          if (!d || !el) return;
          const rect = el.getBoundingClientRect();
          const dx = ((e.clientX - d.x) / rect.width) * d.box.w;
          const dy = ((e.clientY - d.y) / rect.height) * d.box.h;
          if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) {
            if (!d.moved) el.setPointerCapture(e.pointerId);
            d.moved = true;
          }
          if (d.moved) setBox(clampBox({ ...d.box, x: d.box.x - dx, y: d.box.y - dy }));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {view === "lateral" && <LateralDog landmarks={showLandmarks} />}
        {view === "dorsal" && <DorsalDog landmarks={showLandmarks} />}
        {view === "medial" && <MedialLegs landmarks={showLandmarks} />}
        {view === "ventral" && <VentralDog landmarks={showLandmarks} />}

        {ordered.map(({ p, marks, key }) => {
          const color = CHANNEL_BY_ID.get(p.channel)?.color ?? "#444";
          const isSel = key === selectedKey;
          const isHi = highlighted?.has(key) ?? false;
          const filteredOut = visible ? !visible.has(key) : false;
          const dim = (hasHighlight && !isHi && !isSel) || filteredOut;
          const r = (p.series ? 5.5 : 8) * Math.max(0.55, scale) * (isHi || isSel ? 1.35 : 1);
          const label = showLabels || isSel || isHi;
          return (
            <g
              key={p.code}
              data-point={p.code}
              opacity={dim ? 0.22 : 1}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                onSelect?.(p.code);
              }}
            >
              <title>{`${p.code} ${p.name}${p.locationSource ? "" : " (location not yet checked against a cited source)"}`}</title>
              {marks.map((m, i) => {
                const span = view === "dorsal" ? highlightSpans?.get(key) : undefined;
                const outside = Boolean(span && (m.x < span[0] || m.x > span[1]));
                return (
                <g key={i} opacity={outside ? 0.25 : 1}>
                  <circle cx={m.x} cy={m.y} r={r * (p.series ? 1.2 : 1.6)} fill="transparent" />
                  {isSel && <circle cx={m.x} cy={m.y} r={r + 6 * scale} fill="none" stroke="#111827" strokeWidth={2.5 * scale} />}
                  {isHi && !isSel && !outside && (
                    <circle cx={m.x} cy={m.y} r={r + 5 * scale} fill="none" stroke={color} strokeOpacity={0.45} strokeWidth={4 * scale} />
                  )}
                  <circle
                    cx={m.x}
                    cy={m.y}
                    r={r}
                    fill={color}
                    stroke="#fff"
                    strokeWidth={1.8 * scale}
                  />
                  {!p.locationSource && (
                    <circle cx={m.x} cy={m.y} r={r + 2.5 * scale} fill="none" stroke="#374151" strokeWidth={1.1 * scale} strokeDasharray={`${2.5 * scale} ${2 * scale}`} />
                  )}
                  {label && i === 0 && (
                    <text
                      x={m.x + r + 4 * scale}
                      y={m.y - r - 2 * scale}
                      fontSize={12 * Math.max(0.6, scale)}
                      fontWeight={isSel ? 700 : 600}
                      fill="#111827"
                      stroke="#fbf9f6"
                      strokeWidth={3 * scale}
                      paintOrder="stroke"
                    >
                      {p.code}
                    </text>
                  )}
                </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      <div className="absolute right-2 top-2 flex flex-col gap-1">
        <ZoomButton label="Zoom in" onClick={() => zoom(1 / 1.4)}>
          <Plus className="h-4 w-4" />
        </ZoomButton>
        <ZoomButton label="Zoom out" onClick={() => zoom(1.4)}>
          <Minus className="h-4 w-4" />
        </ZoomButton>
        <ZoomButton label="Reset view" onClick={() => setBox(FULL)}>
          <RotateCcw className="h-4 w-4" />
        </ZoomButton>
      </div>
    </div>
  );
}

function ZoomButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex h-8 w-8 items-center justify-center rounded-md border border-border bg-white/90 text-foreground shadow-sm hover:bg-accent"
    >
      {children}
    </button>
  );
}

function clampBox(b: typeof FULL): typeof FULL {
  const x = Math.min(Math.max(b.x, FULL.x - b.w * 0.25), FULL.w - b.w * 0.75);
  const y = Math.min(Math.max(b.y, FULL.y - b.h * 0.25), FULL.h - b.h * 0.75);
  return { ...b, x, y };
}

function toSvg(el: SVGSVGElement, clientX: number, clientY: number) {
  const pt = el.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = el.getScreenCTM();
  return ctm ? pt.matrixTransform(ctm.inverse()) : { x: 500, y: 300 };
}
