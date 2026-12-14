"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import {
  CHANNEL_BY_ID,
  marksInView,
  type MapPoint,
  type MapView,
} from "@/lib/acupuncture-map/points";
import { normalizePointCode } from "@/lib/holistic/tcm-reference";
import { cn } from "@/lib/utils";
import { meridiansForView } from "@/lib/acupuncture-map/meridians";
import { DorsalDog, LateralDog, LookContext, MedialLegs, OuterLegs, VentralDog, type DogLook } from "./dog-anatomy";

const FULL = { x: 0, y: 0, w: 1000, h: 600 };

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
  /** Side view only: show the superficial muscles. */
  showMuscles?: boolean;
  /** "chart": see-through dog with skeleton and channel lines; "model": white 3D model. */
  look?: DogLook;
  /** Draw the channel (meridian) lines. */
  showMeridians?: boolean;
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
  showMuscles = false,
  look = "chart",
  showMeridians = true,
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
  const meridians = useMemo(() => meridiansForView(view), [view]);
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
        <LookContext.Provider value={look}>
        {view === "lateral" && <LateralDog landmarks={showLandmarks} muscles={showMuscles} />}
        {view === "legs" && <OuterLegs landmarks={showLandmarks} muscles={showMuscles} />}
        {view === "dorsal" && <DorsalDog landmarks={showLandmarks} />}
        {view === "medial" && <MedialLegs landmarks={showLandmarks} />}
        {view === "ventral" && <VentralDog landmarks={showLandmarks} />}
        </LookContext.Provider>

        {showMeridians && (
          <g pointerEvents="none" opacity={hasHighlight ? 0.35 : 0.95}>
            {meridians.map((m, i) => (
              <path key={`c${i}`} d={m.d} fill="none" stroke="#ffffff" strokeOpacity={0.85} strokeWidth={5 * Math.max(0.55, scale)} strokeLinecap="round" strokeLinejoin="round" />
            ))}
            {meridians.map((m, i) => (
              <path
                key={`m${i}`}
                d={m.d}
                fill="none"
                stroke={m.color}
                strokeWidth={2.4 * Math.max(0.55, scale)}
                strokeDasharray={m.dashed ? `${6 * Math.max(0.55, scale)} ${4 * Math.max(0.55, scale)}` : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <title>{`${CHANNEL_BY_ID.get(m.channel)?.label ?? m.channel} channel (general course)`}</title>
              </path>
            ))}
          </g>
        )}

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
