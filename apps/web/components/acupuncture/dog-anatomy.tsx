/**
 * Drawings of the dog used by the acupuncture map.
 *
 * Each view is drawn in the same 1000 x 600 box as the point coordinates in
 * lib/acupuncture-map/points.ts. The body follows a medium-sized,
 * shepherd-type dog (erect ears so the head points stay visible), and the
 * optional skeleton layer puts the bones and joints that the point locations
 * are described from (scapula, acromion, epicondyles, greater trochanter,
 * tuber ischii, fibular head, malleoli, ribs, spinous processes) where they
 * sit under the skin. It is an orientation aid: the written location is what
 * counts.
 */

import { createContext, useContext, useId, type ReactNode } from "react";
import { DORSAL_SPINE, LEG_WINDOWS, SPINE_LANDMARKS } from "@/lib/acupuncture-map/points";

// A white, sculpted look, like a resin teaching model.
const COAT_TOP = "#fdfbf7";
const COAT_MID = "#f3eee6";
const COAT_LOW = "#e4dbcf";
const FAR = "#d8cfc3";
const OUTLINE = "#b3a491";
const DETAIL = "#a8957c";
const EAR_PINK = "#f1cfc6";
const DARK = "#3a2f25";
const PAD = "#5b4a3b";
const MODEL_BONE = "#fffaf0";
const MODEL_BONE_LINE = "#9a8a73";

/**
 * Two looks: "chart" is a see-through dog with the skeleton showing, like a
 * printed meridian chart; "model" is a white sculpted teaching model.
 */
export type DogLook = "chart" | "model";
export const LookContext = createContext<DogLook>("chart");
const useLook = () => useContext(LookContext);

const CHART_SKIN = "#b4c4d2";
const CHART_FAR = "#97abbe";
const CHART_OUTLINE = "#5d7387";

function useBoneColors() {
  return useLook() === "chart"
    ? { BONE: "#f3dfb2", BONE_LINE: "#b68d4c" }
    : { BONE: MODEL_BONE, BONE_LINE: MODEL_BONE_LINE };
}
const LABEL = "#6f5f4a";

type Pt = readonly [number, number];

function Coat({ id, from = 150, to = 560 }: { id: string; from?: number; to?: number }) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={0} y1={from} x2={0} y2={to}>
      <stop offset="0" stopColor={COAT_TOP} />
      <stop offset="0.55" stopColor={COAT_MID} />
      <stop offset="1" stopColor={COAT_LOW} />
    </linearGradient>
  );
}

/**
 * Soft 3D lighting: the shape's own outline is blurred into a height map and
 * lit from the upper left, so every view reads as a rounded, sculpted body.
 */
function Sculpt({ id, depth = 7 }: { id: string; depth?: number }) {
  return (
    <filter id={id} x="-5%" y="-5%" width="110%" height="115%" colorInterpolationFilters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation={depth} result="height" />
      <feDiffuseLighting in="height" surfaceScale={depth * 0.6} diffuseConstant={1} lightingColor="#ffffff" result="diffuse">
        <feDistantLight azimuth={235} elevation={48} />
      </feDiffuseLighting>
      {/* Lift the flat middle to full brightness so only the rounded edges shade. */}
      <feComponentTransfer in="diffuse" result="diffuseLift">
        <feFuncR type="linear" slope={1.3} intercept={0.08} />
        <feFuncG type="linear" slope={1.3} intercept={0.08} />
        <feFuncB type="linear" slope={1.3} intercept={0.08} />
      </feComponentTransfer>
      <feSpecularLighting in="height" surfaceScale={depth * 0.9} specularConstant={0.75} specularExponent={18} lightingColor="#ffffff" result="spec">
        <feDistantLight azimuth={235} elevation={42} />
      </feSpecularLighting>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn" />
      <feBlend in="SourceGraphic" in2="diffuseLift" mode="multiply" result="shaded" />
      <feComposite in="specIn" in2="shaded" operator="arithmetic" k1={0} k2={0.55} k3={1} k4={0} result="lit" />
      <feComposite in="lit" in2="SourceAlpha" operator="in" />
    </filter>
  );
}

/** A soft contact shadow under the body. */
function GroundShadow({ cx, cy, rx, ry = 10 }: { cx: number; cy: number; rx: number; ry?: number }) {
  const id = `shadow-${useId().replace(/:/g, "")}`;
  return (
    <g>
      <defs>
        <radialGradient id={id}>
          <stop offset="0" stopColor="#5b4a37" stopOpacity={0.32} />
          <stop offset="0.7" stopColor="#5b4a37" stopOpacity={0.12} />
          <stop offset="1" stopColor="#5b4a37" stopOpacity={0} />
        </radialGradient>
      </defs>
      <ellipse cx={cx} cy={cy} rx={rx} ry={ry * 1.6} fill={`url(#${id})`} />
    </g>
  );
}

/** A filled shape with its outline drawn underneath so overlaps merge cleanly. */
function Body({ paths, fill, filter }: { paths: string[]; fill: string; filter?: string }) {
  const look = useLook();
  if (look === "chart") {
    // See-through skin: one flat tint for the whole group, so overlaps merge.
    const tint = fill === FAR ? CHART_FAR : CHART_SKIN;
    return (
      <g strokeLinejoin="round" opacity={0.55}>
        <g>
          {paths.map((d, i) => (
            <path key={i} d={d} fill={CHART_OUTLINE} stroke={CHART_OUTLINE} strokeWidth={3} />
          ))}
        </g>
        <g>
          {paths.map((d, i) => (
            <path key={i} d={d} fill={tint} />
          ))}
        </g>
      </g>
    );
  }
  return (
    <g strokeLinejoin="round" filter={filter ? `url(#${filter})` : undefined}>
      <g>
        {paths.map((d, i) => (
          <path key={i} d={d} fill={OUTLINE} stroke={OUTLINE} strokeWidth={4} />
        ))}
      </g>
      <g>
        {paths.map((d, i) => (
          <path key={i} d={d} fill={fill} />
        ))}
      </g>
    </g>
  );
}

type GrooveMode = "line" | "shadow" | "light";
const GrooveContext = createContext<GrooveMode>("line");

/**
 * Surface lines drawn as sculpted grooves: a soft shadow on the lower right,
 * a thin highlight on the upper left, and a faint crease line.
 */
function Grooves({ children }: { children: ReactNode }) {
  const id = `groove-${useId().replace(/:/g, "")}`;
  if (useLook() === "chart") return <g pointerEvents="none" opacity={0.6}>{children}</g>;
  return (
    <g pointerEvents="none">
      <defs>
        <filter id={id} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation={2.2} />
        </filter>
      </defs>
      <g filter={`url(#${id})`} transform="translate(1.6 2)">
        <GrooveContext.Provider value="shadow">{children}</GrooveContext.Provider>
      </g>
      <g transform="translate(-1 -1)">
        <GrooveContext.Provider value="light">{children}</GrooveContext.Provider>
      </g>
      {children}
    </g>
  );
}

function Detail({ d, w = 1.5, o = 0.45 }: { d: string; w?: number; o?: number }) {
  const mode = useContext(GrooveContext);
  if (mode === "shadow") return <path d={d} fill="none" stroke="#6b5a45" strokeWidth={w * 3.2} strokeOpacity={Math.min(0.42, o * 0.8)} strokeLinecap="round" />;
  if (mode === "light") return <path d={d} fill="none" stroke="#ffffff" strokeWidth={w * 1.1} strokeOpacity={0.9} strokeLinecap="round" />;
  return <path d={d} fill="none" stroke={DETAIL} strokeWidth={w * 0.8} strokeOpacity={o * 0.7} strokeLinecap="round" />;
}

function Landmark({ x, y, label, anchor = "start", dy = -7 }: { x: number; y: number; label: string; anchor?: "start" | "end" | "middle"; dy?: number }) {
  const dx = anchor === "end" ? -7 : anchor === "start" ? 7 : 0;
  return (
    <g pointerEvents="none">
      <circle cx={x} cy={y} r={2.8} fill={LABEL} />
      <text x={x + dx} y={y + dy} fontSize={11} fill={LABEL} textAnchor={anchor} stroke="#fbf9f6" strokeWidth={3} paintOrder="stroke">
        {label}
      </text>
    </g>
  );
}

/* A bone: a rounded shaft between two joints, with knobbed ends. */
function LongBone({ a, b, w, ends = 1.5 }: { a: Pt; b: Pt; w: number; ends?: number }) {
  const { BONE, BONE_LINE } = useBoneColors();
  const [x1, y1] = a;
  const [x2, y2] = b;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={BONE_LINE} strokeWidth={w + 2.5} strokeLinecap="round" />
      <circle cx={x1} cy={y1} r={(w * ends) / 2 + 1.2} fill={BONE_LINE} />
      <circle cx={x2} cy={y2} r={(w * ends) / 2 + 1.2} fill={BONE_LINE} />
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={BONE} strokeWidth={w} strokeLinecap="round" />
      <circle cx={x1} cy={y1} r={(w * ends) / 2} fill={BONE} />
      <circle cx={x2} cy={y2} r={(w * ends) / 2} fill={BONE} />
    </g>
  );
}

function BonePath({ d, fill }: { d: string; fill?: string }) {
  const { BONE, BONE_LINE } = useBoneColors();
  return <path d={d} fill={fill ?? BONE} stroke={BONE_LINE} strokeWidth={1.4} strokeLinejoin="round" />;
}

function lerp(a: Pt, b: Pt, t: number): Pt {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/* ------------------------------------------------------------------ */
/* Side view                                                           */
/* ------------------------------------------------------------------ */

/** Joint and bony landmark positions on the side view. */
export const LATERAL = {
  noseTip: [86, 198] as Pt,
  eye: [182, 158] as Pt,
  occiput: [262, 140] as Pt,
  earTip: [268, 60] as Pt,
  withers: [408, 198] as Pt,
  scapulaTop: [418, 214] as Pt,
  acromion: [346, 286] as Pt,
  shoulder: [340, 300] as Pt,
  elbow: [396, 396] as Pt,
  olecranon: [414, 390] as Pt,
  carpus: [397, 505] as Pt,
  foreFetlock: [386, 546] as Pt,
  T13: [600, 212] as Pt,
  L7: [738, 210] as Pt,
  tuberCoxae: [706, 226] as Pt,
  hip: [736, 280] as Pt,
  tuberIschii: [792, 284] as Pt,
  stifle: [700, 398] as Pt,
  patella: [686, 390] as Pt,
  hock: [779, 470] as Pt,
  calcaneus: [800, 460] as Pt,
  hindFetlock: [768, 546] as Pt,
  tailBase: [784, 232] as Pt,
  tailTip: [868, 396] as Pt,
};

const L_NEAR_FORE =
  "M 430 212 C 450 262 450 322 430 362 C 420 378 418 392 416 404 C 411 432 409 470 411 500 " +
  "C 413 514 408 530 405 543 C 411 551 417 559 414 566 L 364 566 C 351 566 351 553 364 549 " +
  "C 375 545 380 534 382 520 C 384 506 382 494 382 480 C 380 452 378 426 376 407 " +
  "C 370 388 354 368 338 348 C 318 324 304 302 314 284 C 322 272 334 268 346 266 C 376 248 404 226 430 212 Z";

const L_NEAR_HIND =
  "M 700 222 C 746 224 792 242 810 284 C 824 330 810 378 794 418 C 787 438 798 450 804 460 " +
  "C 809 472 798 486 792 500 C 787 520 789 544 800 559 C 804 566 798 567 791 567 L 744 567 " +
  "C 732 566 734 553 746 549 C 758 545 763 534 765 520 C 767 502 769 488 766 476 " +
  "C 752 456 728 440 712 428 C 694 416 676 404 676 388 C 676 366 684 336 688 304 C 690 272 690 246 700 222 Z";

const L_TRUNK =
  "M 262 143 C 300 146 362 168 408 198 C 470 207 540 212 600 212 C 650 211 690 204 726 211 " +
  "C 756 217 778 226 796 241 C 812 258 815 292 802 318 C 780 342 722 352 690 360 " +
  "C 640 371 590 392 545 402 C 500 413 440 418 410 412 C 390 406 370 396 356 380 " +
  "C 336 356 316 330 308 304 C 302 282 286 262 268 252 C 256 246 246 240 240 232 L 262 143 Z";

const L_HEAD =
  "M 262 138 C 242 120 200 120 178 140 C 170 148 164 154 152 160 C 128 168 104 174 92 180 " +
  "C 80 186 79 204 90 210 C 106 216 120 222 140 228 C 168 238 214 242 240 234 " +
  "C 262 224 276 200 280 176 C 282 158 274 144 262 138 Z";

const L_EAR = "M 232 142 C 238 108 252 80 268 56 C 281 86 292 120 289 152 C 272 146 250 142 232 142 Z";
const L_EAR_INNER = "M 246 142 C 250 116 259 94 268 78 C 276 100 281 122 281 144 C 270 142 258 141 246 142 Z";

const L_TAIL =
  "M 780 228 C 816 238 842 270 854 310 C 864 344 870 372 874 394 C 876 404 866 406 862 396 " +
  "C 852 364 840 332 826 302 C 813 280 800 264 788 256 Z";

function LateralSkeleton() {
  const { BONE, BONE_LINE } = useBoneColors();
  const L = LATERAL;
  // Cervical vertebrae C1-C7 run below the crest of the neck.
  const cervical: Pt[] = Array.from({ length: 7 }, (_, i) => lerp([282, 168], [392, 234], i / 6));
  // Thoracic and lumbar bodies; spinous processes reach up to the topline.
  const thoracic: Pt[] = Array.from({ length: 13 }, (_, i) => lerp([408, 236], [600, 232], i / 12));
  const lumbar: Pt[] = Array.from({ length: 7 }, (_, i) => lerp([616, 230], [732, 228], i / 6));
  const caudal: Pt[] = Array.from({ length: 9 }, (_, i) => {
    const t = i / 8;
    return [790 + 72 * t + 6 * Math.sin(t * Math.PI), 240 + 150 * t * t + 10 * t] as Pt;
  });
  const spineTop = (x: number) => (x < 470 ? 202 + (x - 408) * 0.12 : 210);
  // Ribs 1-13: from the vertebral body, down and back, then forward to the
  // sternum (1-9), the costal arch (10-12) or free (13).
  const ribs = thoracic.map(([x, y], i) => {
    const n = i + 1;
    const bottom = n <= 9 ? 404 - (n <= 3 ? (4 - n) * 18 : 0) + (n > 6 ? -(n - 6) * 6 : 0) : 380 - (n - 9) * 18;
    const back = x + 8 + n * 1.6;
    const endX = n <= 9 ? 330 + n * 21 : x - 25 + (n - 10) * 6;
    const midY = (y + bottom) / 2 + 20;
    return `M ${x} ${y + 4} C ${back} ${midY - 40} ${back} ${midY + 30} ${endX} ${bottom}`;
  });
  return (
    <g opacity={useLook() === "chart" ? 0.95 : 0.72} pointerEvents="none">
      {/* skull and jaw */}
      <BonePath d="M 260 142 C 240 126 204 126 182 142 C 164 154 130 166 98 178 C 92 182 92 192 98 196 C 130 202 170 204 205 198 C 232 192 252 182 264 168 C 270 158 268 148 260 142 Z" />
      <circle cx={L.eye[0]} cy={L.eye[1]} r={11} fill="#f3ead9" stroke={BONE_LINE} strokeWidth={1.2} />
      <path d="M 194 176 C 214 172 238 172 256 178" fill="none" stroke={BONE_LINE} strokeWidth={4} strokeLinecap="round" />
      <BonePath d="M 104 220 C 140 226 190 232 228 228 C 240 226 246 218 248 206 C 250 198 242 194 238 202 C 232 212 222 214 206 214 C 170 214 132 212 104 210 C 98 212 98 218 104 220 Z" />
      {/* spine */}
      {cervical.map(([x, y], i) => (
        <rect key={`c${i}`} x={x - 8} y={y - 6} width={16} height={12} rx={4} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} transform={`rotate(31 ${x} ${y})`} />
      ))}
      {thoracic.map(([x, y], i) => (
        <g key={`t${i}`}>
          <line x1={x} y1={y} x2={x + (i < 10 ? 5 : 1)} y2={spineTop(x) + 4} stroke={BONE_LINE} strokeWidth={i < 4 ? 5 : 4} strokeLinecap="round" />
          <line x1={x} y1={y} x2={x + (i < 10 ? 5 : 1)} y2={spineTop(x) + 4} stroke={BONE} strokeWidth={i < 4 ? 3 : 2} strokeLinecap="round" />
          <rect x={x - 7} y={y - 5} width={13} height={11} rx={3} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
        </g>
      ))}
      {ribs.map((d, i) => (
        <path key={`r${i}`} d={d} fill="none" stroke={BONE_LINE} strokeWidth={i === 12 ? 2.5 : 3.5} strokeOpacity={0.75} strokeLinecap="round" />
      ))}
      <path d="M 320 322 C 380 398 450 410 520 404" fill="none" stroke={BONE_LINE} strokeWidth={5} strokeOpacity={0.6} strokeLinecap="round" />
      {lumbar.map(([x, y], i) => (
        <g key={`l${i}`}>
          <line x1={x} y1={y} x2={x - 3} y2={217} stroke={BONE_LINE} strokeWidth={5} strokeLinecap="round" />
          <rect x={x - 8} y={y - 6} width={16} height={12} rx={3} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
        </g>
      ))}
      <BonePath d="M 738 222 C 756 222 778 228 792 238 L 788 248 C 772 242 754 238 738 238 Z" />
      {caudal.map(([x, y], i) => (
        <circle key={`cd${i}`} cx={x} cy={y} r={5 - i * 0.35} fill={BONE} stroke={BONE_LINE} strokeWidth={1.1} />
      ))}
      {/* forelimb */}
      <BonePath d="M 396 206 L 458 222 C 430 250 382 280 354 300 C 342 304 334 296 338 286 C 352 260 372 230 396 206 Z" />
      <path d="M 430 214 L 348 288" stroke={BONE_LINE} strokeWidth={2} />
      <LongBone a={L.shoulder} b={L.elbow} w={11} ends={1.8} />
      <LongBone a={[397, 402]} b={L.carpus} w={9} />
      <path d="M 410 400 C 418 394 420 386 414 380" fill="none" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
      <LongBone a={[395, 512]} b={L.foreFetlock} w={6} />
      <path d="M 384 550 C 378 556 370 560 362 561" fill="none" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
      {/* pelvis and hind limb */}
      <BonePath d="M 694 224 C 706 216 722 218 728 228 L 746 270 C 760 276 784 276 798 280 C 802 290 796 298 786 296 C 768 292 748 292 734 292 C 726 290 724 282 728 276 L 698 236 C 692 232 692 228 694 224 Z" />
      <LongBone a={L.hip} b={L.stifle} w={12} ends={1.7} />
      <ellipse cx={L.patella[0]} cy={L.patella[1]} rx={5} ry={7} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
      <LongBone a={[704, 404]} b={L.hock} w={10} />
      <line x1={712} y1={410} x2={782} y2={462} stroke={BONE_LINE} strokeWidth={2.5} />
      <path d="M 778 470 L 800 458" stroke={BONE_LINE} strokeWidth={9} strokeLinecap="round" />
      <path d="M 778 470 L 800 458" stroke={BONE} strokeWidth={6} strokeLinecap="round" />
      <LongBone a={[776, 478]} b={L.hindFetlock} w={7} />
      <path d="M 766 550 C 760 556 752 560 744 561" fill="none" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
    </g>
  );
}

/* Superficial muscles of the side view, like the dissected side of a teaching
 * model. Each muscle gets fibers running in its own direction. Lower legs stay
 * white, as tendons and skin there. */
const MUSCLES: ReadonlyArray<{ name: string; d: string; angle: number }> = [
  { name: "Temporalis", angle: 20, d: "M 262 136 C 240 120 205 122 188 144 C 205 162 238 168 270 166 Z" },
  { name: "Levator nasolabialis", angle: -12, d: "M 182 146 C 150 158 112 170 94 182 C 100 198 140 208 194 204 C 196 184 192 164 182 146 Z" },
  { name: "Masseter", angle: 72, d: "M 198 190 C 216 180 246 186 256 202 C 258 216 250 228 234 232 C 212 230 198 214 198 190 Z" },
  { name: "Splenius and trapezius", angle: 28, d: "M 262 142 C 300 148 362 170 410 198 C 400 216 372 226 342 224 C 312 206 286 186 270 168 Z" },
  { name: "Brachiocephalicus", angle: 56, d: "M 272 170 C 290 205 312 245 340 280 C 352 272 352 252 340 230 C 322 205 298 180 272 170 Z" },
  { name: "Sternocephalicus", angle: 48, d: "M 238 232 C 262 248 290 276 312 304 C 326 298 322 280 304 262 C 286 246 262 234 238 232 Z" },
  { name: "Deltoid", angle: 62, d: "M 412 204 C 442 214 444 252 424 292 C 398 312 362 306 346 286 C 362 256 388 226 412 204 Z" },
  { name: "Triceps", angle: 82, d: "M 426 292 C 448 304 448 352 430 386 C 418 400 404 402 394 392 C 386 362 374 330 352 302 C 376 310 404 306 426 292 Z" },
  { name: "Biceps and brachialis", angle: 68, d: "M 340 290 C 356 330 372 368 384 400 C 372 400 354 386 338 362 C 324 338 318 310 340 290 Z" },
  { name: "Forearm extensors", angle: 88, d: "M 364 406 C 384 402 408 404 418 410 C 415 440 411 462 409 478 L 384 478 C 383 454 378 430 364 406 Z" },
  { name: "Latissimus dorsi", angle: 150, d: "M 432 212 C 500 212 570 214 612 214 C 590 262 540 318 466 352 C 446 318 446 262 432 212 Z" },
  { name: "Deep pectoral", angle: 168, d: "M 434 362 C 482 348 520 334 546 322 L 548 402 C 500 414 444 418 412 412 Z" },
  { name: "External oblique", angle: 128, d: "M 612 214 C 652 213 690 207 722 214 C 716 262 706 320 690 360 C 640 372 592 392 548 402 L 546 322 C 576 284 596 248 612 214 Z" },
  { name: "Gluteals", angle: 32, d: "M 702 222 C 742 222 786 238 802 262 C 790 282 760 286 736 280 C 716 270 702 250 702 222 Z" },
  { name: "Quadriceps and tensor fasciae latae", angle: 76, d: "M 692 250 C 716 270 732 302 736 340 C 726 370 706 390 682 392 C 680 360 688 320 692 250 Z" },
  { name: "Biceps femoris", angle: 80, d: "M 738 282 C 772 286 806 280 814 300 C 820 340 802 390 786 424 C 766 420 746 406 732 390 C 740 360 742 320 738 282 Z" },
  { name: "Gastrocnemius", angle: 66, d: "M 714 428 C 736 420 770 420 790 430 C 795 445 798 452 800 458 C 786 470 772 470 766 476 C 752 456 730 440 714 428 Z" },
];

const MUSCLE_BASE =
  "M 150 118 L 840 118 L 840 425 L 800 442 L 790 430 L 712 428 L 683 395 L 548 404 L 418 412 " +
  "L 409 478 L 384 478 L 364 406 L 300 300 L 240 236 L 198 214 L 150 206 Z";

function LateralMuscles() {
  const uid = useId().replace(/:/g, "");
  const clip = `muscle-clip-${uid}`;
  const angles = [...new Set([90, ...MUSCLES.map((m) => m.angle)])];
  return (
    <g pointerEvents="none">
      <defs>
        <clipPath id={clip}>
          {[L_TRUNK, L_HEAD, L_NEAR_FORE, L_NEAR_HIND].map((d, i) => (
            <path key={i} d={d} />
          ))}
        </clipPath>
        <linearGradient id={`${clip}-red`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0" stopColor="#d4404a" />
          <stop offset="1" stopColor="#a5232f" />
        </linearGradient>
        {angles.map((a) => (
          <pattern key={a} id={`${clip}-f${a}`} patternUnits="userSpaceOnUse" width={4} height={4} patternTransform={`rotate(${a})`}>
            <line x1={0} y1={0} x2={0} y2={4} stroke="#6f0f1a" strokeWidth={0.7} strokeOpacity={0.45} />
          </pattern>
        ))}
        <Sculpt id={`${clip}-3d`} depth={4} />
      </defs>
      <g clipPath={`url(#${clip})`}>
        {/* deeper muscle layer showing between the superficial muscles */}
        <path d={MUSCLE_BASE} fill="#8c1d28" />
        <path d={MUSCLE_BASE} fill={`url(#${clip}-f90)`} />
        <g filter={`url(#${clip}-3d)`}>
          {MUSCLES.map((m) => (
            <path key={m.name} d={m.d} fill={`url(#${clip}-red)`} stroke="#f4d9d4" strokeWidth={2.2} strokeLinejoin="round" />
          ))}
        </g>
        {MUSCLES.map((m) => (
          <path key={`f-${m.name}`} d={m.d} fill={`url(#${clip}-f${m.angle})`}>
            <title>{m.name}</title>
          </path>
        ))}
      </g>
    </g>
  );
}

export function LateralDog({ landmarks, muscles = false }: { landmarks: boolean; muscles?: boolean }) {
  const look = useLook();
  const uid = useId().replace(/:/g, "");
  const coat = `coat-${uid}`;
  const far = (dx: number, dy: number) => `translate(${dx} ${dy})`;
  const L = LATERAL;
  return (
    <g>
      <defs>
        <Coat id={coat} from={140} to={566} />
        <Sculpt id={`${coat}-3d`} />
      </defs>
      <GroundShadow cx={570} cy={567} rx={300} />
      {/* far legs, a little behind and darker */}
      <g transform={far(30, -3)}>
        <Body paths={[L_NEAR_FORE]} fill={FAR} filter={`${coat}-3d`} />
      </g>
      <g transform={far(14, -3)}>
        <Body paths={[L_NEAR_HIND]} fill={FAR} filter={`${coat}-3d`} />
      </g>
      <Body paths={[L_TAIL]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      <Body paths={[L_TRUNK, L_HEAD, L_EAR, L_NEAR_FORE, L_NEAR_HIND]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      {muscles && <LateralMuscles />}
      <path d={L_EAR_INNER} fill={EAR_PINK} opacity={0.9} />

      {/* surface anatomy: muscle borders, creases, face */}
      <Grooves>
        <Detail d="M 430 216 C 404 240 374 262 350 284" o={0.35} />
        <Detail d="M 342 288 C 366 300 398 314 420 338" o={0.35} />
        <Detail d="M 421 340 C 420 362 416 380 414 394" o={0.3} />
        <Detail d="M 378 410 C 386 404 396 402 408 404" o={0.35} />
        <Detail d="M 384 500 C 392 504 402 506 410 503" o={0.35} />
        <Detail d="M 378 556 L 380 566 M 390 554 L 394 566 M 402 552 L 406 565" o={0.5} w={1.3} />
        <Detail d="M 600 216 C 588 270 566 330 530 400" o={0.25} />
        <Detail d="M 700 230 C 730 250 770 280 790 300" o={0.3} />
        <Detail d="M 744 250 C 772 300 770 360 752 420" o={0.3} />
        <Detail d="M 690 398 C 700 406 712 410 724 412" o={0.35} />
        <Detail d="M 690 360 C 684 368 680 378 680 388" o={0.4} />
        <Detail d="M 412 392 C 418 384 420 376 418 368" o={0.35} />
        <Detail d="M 776 476 C 786 470 794 466 800 462" o={0.35} />
        <Detail d="M 758 556 L 760 566 M 770 554 L 773 566 M 782 553 L 786 566" o={0.5} w={1.3} />
        <Detail d="M 252 226 C 272 250 296 280 314 314" o={0.25} />
        <Detail d="M 198 188 C 218 180 242 186 254 200 C 256 214 248 224 234 230" o={0.35} />
        <Detail d="M 168 143 C 176 137 190 135 200 139" o={0.45} w={2} />
        <Detail d="M 98 212 C 122 220 150 224 176 222" o={0.6} />
        <Detail d="M 112 226 C 140 234 176 238 206 236" o={0.25} />
      </Grooves>
      <ellipse cx={L.eye[0]} cy={L.eye[1]} rx={7.5} ry={6} fill={DARK} />
      <circle cx={L.eye[0] - 2} cy={L.eye[1] - 2} r={1.8} fill="#fff" opacity={0.85} />
      <path d="M 84 188 C 80 196 82 206 92 208 C 98 206 100 196 96 188 C 92 184 87 184 84 188 Z" fill={DARK} />
      <ellipse cx={410} cy={560} rx={6} ry={4} fill={PAD} opacity={0.7} />
      <ellipse cx={796} cy={561} rx={6} ry={4} fill={PAD} opacity={0.7} />

      {(landmarks || look === "chart") && <LateralSkeleton />}
      {landmarks && (
        <g>
          <g opacity={0.95}>
            <Landmark x={L.occiput[0]} y={L.occiput[1]} label="Occiput" />
            <Landmark x={L.withers[0]} y={L.withers[1] + 4} label="C7-T1" dy={-9} />
            <Landmark x={L.T13[0]} y={L.T13[1]} label="T13" dy={-9} />
            <Landmark x={L.L7[0]} y={L.L7[1]} label="L7" dy={-9} />
            <Landmark x={L.acromion[0]} y={L.acromion[1]} label="Acromion" anchor="end" />
            <Landmark x={L.elbow[0]} y={L.elbow[1]} label="Elbow" anchor="end" dy={20} />
            <Landmark x={L.carpus[0]} y={L.carpus[1]} label="Carpus" anchor="end" dy={4} />
            <Landmark x={L.hip[0]} y={L.hip[1]} label="Hip" anchor="middle" dy={22} />
            <Landmark x={L.tuberIschii[0]} y={L.tuberIschii[1]} label="Tuber ischii" dy={4} />
            <Landmark x={L.stifle[0]} y={L.stifle[1]} label="Stifle" anchor="end" dy={-10} />
            <Landmark x={L.calcaneus[0]} y={L.calcaneus[1]} label="Hock" dy={4} />
          </g>
        </g>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Symmetric outlines for the back and belly views                     */
/* ------------------------------------------------------------------ */

type Seg = readonly [Pt, Pt, Pt]; // control 1, control 2, end point

/**
 * Closed outline from one half: starts on the midline at `start`, follows the
 * upper (y < 300) side through `segs` back to the midline, then returns along
 * the mirror image.
 */
function symmetric(start: Pt, segs: readonly Seg[], mid = 300): string {
  const m = ([x, y]: Pt): Pt => [x, 2 * mid - y];
  const f = ([x, y]: Pt) => `${x} ${y}`;
  let d = `M ${f(start)}`;
  for (const [c1, c2, p] of segs) d += ` C ${f(c1)} ${f(c2)} ${f(p)}`;
  for (let i = segs.length - 1; i >= 0; i--) {
    const [c1, c2] = segs[i]!;
    const prev = i === 0 ? start : segs[i - 1]![2];
    d += ` C ${f(m(c2))} ${f(m(c1))} ${f(m(prev))}`;
  }
  return d + " Z";
}

function mirrorY(d: string, mid = 300): string {
  // Mirror a path made only of absolute M/L/C/Z commands with x y pairs.
  const tokens = d.trim().split(/\s+/);
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/^[MLCZ]$/.test(t)) {
      out.push(t);
      i++;
      continue;
    }
    const x = tokens[i]!;
    const y = Number(tokens[i + 1]);
    out.push(x, String(2 * mid - y));
    i += 2;
  }
  return out.join(" ");
}

/* ------------------------------------------------------------------ */
/* Back view                                                           */
/* ------------------------------------------------------------------ */

const D_BODY = symmetric(
  [14, 300],
  [
    [[14, 290], [20, 284], [30, 282]], // nose
    [[56, 278], [82, 274], [104, 270]], // muzzle
    [[118, 266], [128, 258], [140, 254]], // stop, eyes
    [[160, 246], [184, 242], [204, 244]], // cheek, zygomatic arch
    [[222, 246], [234, 254], [244, 260]], // back of skull
    [[262, 261], [284, 261], [304, 260]], // poll
    [[336, 254], [366, 247], [392, 235]], // neck
    [[410, 223], [424, 211], [446, 206]], // shoulder
    [[486, 199], [534, 197], [574, 202]], // ribs, widest
    [[616, 206], [648, 211], [670, 218]], // last rib
    [[696, 230], [718, 240], [740, 240]], // waist
    [[770, 240], [796, 226], [818, 221]], // iliac wing
    [[846, 216], [872, 218], [890, 230]], // thigh
    [[904, 242], [910, 264], [906, 281]], // buttock
    [[904, 290], [904, 294], [906, 295]], // tail base
    [[936, 294], [966, 294], [988, 297]], // tail
    [[992, 298], [994, 300], [994, 300]], // tail tip
  ],
);

const D_EAR = "M 226 252 C 226 232 232 214 242 196 C 254 210 260 232 258 256 C 248 252 236 250 226 252 Z";
const D_EAR_INNER = "M 236 250 C 236 234 240 220 244 210 C 250 222 252 236 252 252 C 246 250 240 250 236 250 Z";
const D_HIND_PAW = "M 892 246 C 914 236 934 238 944 246 C 950 256 938 262 920 262 C 904 262 892 258 892 246 Z";
const D_FORE_PAW = "M 428 210 C 442 192 462 190 472 198 C 476 206 468 212 452 214 Z";

function DorsalSkeleton() {
  const { BONE, BONE_LINE } = useBoneColors();
  const { thoracic, lumbar, s1, tailBase } = DORSAL_SPINE;
  const verts = [...thoracic, ...lumbar];
  const ribs = thoracic.map((x, i) => {
    const n = i + 1;
    const out = n <= 2 ? 58 : n <= 9 ? 70 + Math.min(n, 6) * 1.2 : 72 - (n - 9) * 3;
    const back = x + 14 + n * 1.5;
    return `M ${x + 3} ${300 - 10} C ${x + 10} ${300 - out + 4} ${back} ${300 - out} ${back + 4} ${300 - out + 8}`;
  });
  const half = (
    <g>
      {ribs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke={BONE_LINE} strokeWidth={3} strokeOpacity={0.6} strokeLinecap="round" />
      ))}
      {/* scapula: dorsal border beside T1-T4, neck of the scapula toward the shoulder joint */}
      <BonePath d={`M ${thoracic[0]! - 8} 268 C ${thoracic[2]} 266 ${thoracic[4]} 266 ${thoracic[5]} 268 C ${thoracic[3]} 236 ${thoracic[0]! - 6} 230 400 238 C ${thoracic[0]! - 8} 248 ${thoracic[0]! - 10} 258 ${thoracic[0]! - 8} 268 Z`} />
      {/* ilium wing, acetabulum, ischium */}
      <BonePath d={`M ${lumbar[5]} 262 C ${lumbar[5]! + 2} 246 ${lumbar[6]! - 8} 240 ${lumbar[6]! + 2} 242 C ${s1 + 8} 244 ${s1 + 16} 250 ${s1 + 22} 252 C ${tailBase - 6} 254 ${tailBase + 6} 262 ${tailBase + 6} 276 C ${tailBase} 282 ${tailBase - 10} 280 ${tailBase - 16} 274 C ${s1 + 20} 268 ${s1} 274 ${lumbar[6]! + 6} 274 C ${lumbar[6]! - 4} 272 ${lumbar[5]! + 2} 270 ${lumbar[5]} 262 Z`} />
      <LongBone a={[s1 + 24, 250]} b={[s1 + 2, 228]} w={9} ends={1.6} />
    </g>
  );
  return (
    <g opacity={useLook() === "chart" ? 0.9 : 0.65} pointerEvents="none">
      {/* skull from above */}
      <BonePath d="M 30 300 C 30 290 50 284 100 280 C 140 276 156 258 186 252 C 214 250 236 262 248 280 C 252 292 252 308 248 320 C 236 338 214 350 186 348 C 156 342 140 324 100 320 C 50 316 30 310 30 300 Z" />
      <path d="M 150 262 C 176 250 210 252 222 262 M 150 338 C 176 350 210 348 222 338" fill="none" stroke={BONE_LINE} strokeWidth={3} />
      {/* neck vertebrae */}
      {Array.from({ length: 7 }, (_, i) => 262 + i * 22).map((x) => (
        <rect key={x} x={x} y={292} width={18} height={16} rx={4} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
      ))}
      {half}
      <g transform="translate(0 600) scale(1 -1)">{half}</g>
      {verts.map((x, i) => (
        <rect key={i} x={x - 7} y={293} width={14} height={14} rx={3} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
      ))}
      <BonePath d={`M ${s1 - 4} 290 L ${tailBase - 2} 294 L ${tailBase - 2} 306 L ${s1 - 4} 310 Z`} />
      {Array.from({ length: 6 }, (_, i) => tailBase + 6 + i * 15).map((x, i) => (
        <rect key={x} x={x} y={295 + i * 0.4} width={11} height={10 - i * 0.8} rx={3} fill={BONE} stroke={BONE_LINE} strokeWidth={1.1} />
      ))}
    </g>
  );
}

export function DorsalDog({ landmarks }: { landmarks: boolean }) {
  const look = useLook();
  const uid = useId().replace(/:/g, "");
  const coat = `coat-d-${uid}`;
  const { thoracic, lumbar, blY } = DORSAL_SPINE;
  const verts = [...thoracic, ...lumbar];
  return (
    <g>
      <defs>
        <radialGradient id={coat} gradientUnits="userSpaceOnUse" cx={560} cy={300} r={460} gradientTransform="translate(0 210) scale(1 0.3)">
          <stop offset="0" stopColor={COAT_TOP} />
          <stop offset="0.7" stopColor={COAT_MID} />
          <stop offset="1" stopColor={COAT_LOW} />
        </radialGradient>
        <Sculpt id={`${coat}-3d`} depth={9} />
      </defs>
      <Body paths={[D_HIND_PAW, mirrorY(D_HIND_PAW), D_FORE_PAW, mirrorY(D_FORE_PAW)]} fill={FAR} filter={`${coat}-3d`} />
      <Body paths={[D_BODY, D_EAR, mirrorY(D_EAR)]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      <path d={D_EAR_INNER} fill={EAR_PINK} opacity={0.9} />
      <path d={mirrorY(D_EAR_INNER)} fill={EAR_PINK} opacity={0.9} />
      <Grooves>
        {/* dorsal midline furrow, shoulder blades, last rib, iliac crests */}
        <Detail d={`M 250 300 L ${DORSAL_SPINE.tailBase} 300`} o={0.18} w={2} />
        <Detail d={`M ${thoracic[0]! - 8} 268 C ${thoracic[3]} 262 ${thoracic[5]} 262 ${thoracic[6]} 266`} o={0.3} />
        <Detail d={`M ${thoracic[0]! - 8} 332 C ${thoracic[3]} 338 ${thoracic[5]} 338 ${thoracic[6]} 334`} o={0.3} />
        <Detail d={`M ${thoracic[12]! + 6} 290 C ${thoracic[12]! + 14} 268 ${thoracic[12]! + 20} 248 ${thoracic[12]! + 14} 230`} o={0.22} />
        <Detail d={`M ${thoracic[12]! + 6} 310 C ${thoracic[12]! + 14} 332 ${thoracic[12]! + 20} 352 ${thoracic[12]! + 14} 370`} o={0.22} />
        <Detail d={`M ${lumbar[5]} 262 C ${lumbar[6]} 246 ${lumbar[6]! + 16} 242 ${lumbar[6]! + 30} 244`} o={0.35} />
        <Detail d={`M ${lumbar[5]} 338 C ${lumbar[6]} 354 ${lumbar[6]! + 16} 358 ${lumbar[6]! + 30} 356`} o={0.35} />
        <Detail d="M 120 262 C 150 254 180 252 206 256 M 120 338 C 150 346 180 348 206 344" o={0.3} />
      </Grooves>
      <ellipse cx={136} cy={262} rx={6} ry={4.5} fill={DARK} transform="rotate(-20 136 262)" />
      <ellipse cx={136} cy={338} rx={6} ry={4.5} fill={DARK} transform="rotate(20 136 338)" />
      <path d="M 14 300 C 14 290 20 286 28 287 C 32 292 32 308 28 313 C 20 314 14 310 14 300 Z" fill={DARK} />
      {(landmarks || look === "chart") && <DorsalSkeleton />}
      {landmarks && (
        <g>
          <g opacity={0.9} pointerEvents="none">
            <line x1={240} x2={994} y1={300} y2={300} stroke={LABEL} strokeDasharray="4 5" strokeWidth={1.1} />
            <line x1={thoracic[0]} x2={lumbar[6]} y1={blY} y2={blY} stroke="#2563eb" strokeOpacity={0.4} strokeDasharray="2 4" />
            <line x1={thoracic[0]} x2={lumbar[6]} y1={600 - blY} y2={600 - blY} stroke="#2563eb" strokeOpacity={0.4} strokeDasharray="2 4" />
            {verts.map((x) => (
              <line key={x} x1={x} x2={x} y1={294} y2={306} stroke={LABEL} strokeWidth={1} />
            ))}
            {SPINE_LANDMARKS.map((l) => (
              <g key={l.label}>
                <line x1={l.x} x2={l.x} y1={196} y2={232} stroke={LABEL} strokeWidth={1} strokeDasharray="2 2" />
                <text x={l.x} y={190} fontSize={12} fill={LABEL} textAnchor="middle">
                  {l.label}
                </text>
              </g>
            ))}
            <text x={600} y={418} fontSize={12} fill="#2563eb" fillOpacity={0.8} textAnchor="middle">
              Dotted blue: Bladder line, 1.5 cun from the midline
            </text>
          </g>
        </g>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Inner legs                                                          */
/* ------------------------------------------------------------------ */

export const MEDIAL = {
  foreElbow: [255, 230] as Pt,
  foreCarpus: [250, 420] as Pt,
  dewclaw: [218, 458] as Pt,
  hindStifle: [690, 262] as Pt,
  medialMalleolus: [748, 420] as Pt,
};

const M_FORE =
  "M 194 16 C 196 100 206 170 218 214 C 224 236 228 262 230 300 C 232 340 232 380 233 412 " +
  "C 233 432 228 446 226 462 C 224 480 214 496 204 506 C 196 514 198 524 210 524 L 270 524 " +
  "C 282 524 284 514 276 506 C 268 496 264 482 264 468 C 268 456 284 452 286 440 " +
  "C 287 430 278 424 272 414 C 272 380 276 330 280 290 C 284 262 294 246 292 228 " +
  "C 296 180 304 110 308 16 Z";

const M_HIND =
  "M 634 16 C 640 110 652 190 664 240 C 668 256 668 268 674 282 C 690 320 714 372 732 420 " +
  "C 734 438 726 452 720 470 C 716 486 708 500 700 510 C 694 518 698 526 710 526 L 760 526 " +
  "C 772 526 774 516 766 508 C 758 500 754 488 756 474 C 760 456 770 446 778 434 " +
  "C 786 420 786 404 778 392 C 770 370 768 330 760 300 C 752 280 748 268 750 252 " +
  "C 756 200 770 120 778 16 Z";

export function MedialLegs({ landmarks }: { landmarks: boolean }) {
  const look = useLook();
  const { BONE, BONE_LINE } = useBoneColors();
  const uid = useId().replace(/:/g, "");
  const coat = `coat-m-${uid}`;
  const M = MEDIAL;
  return (
    <g>
      <defs>
        <linearGradient id={coat} gradientUnits="userSpaceOnUse" x1={0} y1={30} x2={0} y2={530}>
          <stop offset="0" stopColor={COAT_TOP} />
          <stop offset="1" stopColor={COAT_MID} />
        </linearGradient>
        <linearGradient id={`${coat}-fade`} x1={0} y1={0} x2={0} y2={1}>
          <stop offset="0.15" stopColor="#fbf9f6" />
          <stop offset="1" stopColor="#fbf9f6" stopOpacity={0} />
        </linearGradient>
        <Sculpt id={`${coat}-3d`} depth={8} />
      </defs>
      <GroundShadow cx={240} cy={526} rx={62} ry={6} />
      <GroundShadow cx={735} cy={528} rx={62} ry={6} />
      {/* dewclaw on the inner side of the front paw */}
      <Body paths={["M 228 448 C 216 446 206 452 204 460 C 204 468 214 470 224 466 Z"]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      <Body paths={[M_FORE, M_HIND]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      <rect x={150} y={10} width={720} height={70} fill={`url(#${coat}-fade)`} />
      <Grooves>
        {/* elbow crease, forearm groove, carpal pad, toes */}
        <Detail d="M 222 222 C 240 232 262 236 290 232" o={0.35} />
        <Detail d="M 254 260 C 254 300 252 350 250 400" o={0.22} />
        <Detail d="M 233 414 C 244 420 258 420 272 414" o={0.35} />
        <Detail d="M 214 512 L 214 524 M 230 510 L 231 524 M 246 510 L 247 524" o={0.5} w={1.3} />
        <Detail d="M 664 244 C 690 254 718 256 750 252" o={0.3} />
        <Detail d="M 760 300 C 768 340 774 380 778 400" o={0.35} />
        <Detail d="M 730 420 C 744 426 760 426 776 420" o={0.3} />
        <Detail d="M 714 514 L 714 526 M 730 512 L 731 526 M 746 512 L 747 526" o={0.5} w={1.3} />
      </Grooves>
      <ellipse cx={282} cy={440} rx={7} ry={9} fill={PAD} opacity={0.8} />
      <ellipse cx={204} cy={462} rx={3} ry={2.2} fill={DARK} opacity={0.6} />
      <text x={250} y={570} fontSize={14} fill={LABEL} textAnchor="middle">
        Left front leg, inner side
      </text>
      <text x={720} y={570} fontSize={14} fill={LABEL} textAnchor="middle">
        Left hind leg, inner side
      </text>
      <text x={180} y={150} fontSize={11} fill={LABEL} textAnchor="end">front</text>
      <text x={318} y={150} fontSize={11} fill={LABEL}>back</text>
      <text x={630} y={150} fontSize={11} fill={LABEL} textAnchor="end">front</text>
      <text x={790} y={150} fontSize={11} fill={LABEL}>back</text>
      {(landmarks || look === "chart") && (
          <g opacity={look === "chart" ? 0.95 : 0.65} pointerEvents="none">
            <LongBone a={[250, 60]} b={M.foreElbow} w={13} ends={1.7} />
            <LongBone a={[252, 238]} b={M.foreCarpus} w={10} />
            <path d="M 268 236 C 280 230 286 222 284 212" fill="none" stroke={BONE_LINE} strokeWidth={7} strokeLinecap="round" />
            <LongBone a={[246, 432]} b={[238, 498]} w={7} />
            <path d="M 236 504 C 230 510 222 514 214 516" fill="none" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
            <LongBone a={[712, 60]} b={M.hindStifle} w={14} ends={1.7} />
            <LongBone a={[694, 272]} b={[742, 414]} w={11} />
            <path d="M 748 420 L 782 404" stroke={BONE_LINE} strokeWidth={10} strokeLinecap="round" />
            <path d="M 748 420 L 782 404" stroke={BONE} strokeWidth={7} strokeLinecap="round" />
            <LongBone a={[740, 430]} b={[726, 500]} w={8} />
            <path d="M 724 506 C 718 512 710 516 702 518" fill="none" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
          </g>
      )}
      {landmarks && (
        <g>
          <Landmark x={M.foreElbow[0]} y={M.foreElbow[1]} label="Elbow" />
          <Landmark x={M.foreCarpus[0]} y={M.foreCarpus[1]} label="Carpus" anchor="end" dy={16} />
          <Landmark x={M.dewclaw[0]} y={M.dewclaw[1]} label="Dewclaw" anchor="end" dy={4} />
          <Landmark x={M.hindStifle[0]} y={M.hindStifle[1]} label="Stifle" anchor="end" />
          <Landmark x={M.medialMalleolus[0]} y={M.medialMalleolus[1]} label="Medial malleolus" dy={22} />
        </g>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Belly view (dog on its back, head on the left)                      */
/* ------------------------------------------------------------------ */

export const VENTRAL = {
  manubrium: [405, 300] as Pt,
  xiphoid: [552, 300] as Pt,
  umbilicus: [640, 300] as Pt,
};

const V_BODY = symmetric(
  [38, 300],
  [
    [[38, 290], [42, 284], [52, 282]], // chin
    [[80, 276], [120, 268], [150, 262]], // lower jaw
    [[180, 252], [200, 240], [220, 236]], // cheeks
    [[238, 234], [252, 238], [264, 246]], // throat
    [[292, 254], [340, 256], [380, 250]], // neck
    [[402, 246], [416, 232], [432, 222]], // chest, front
    [[462, 208], [500, 204], [530, 205]], // chest, widest
    [[560, 206], [590, 208], [612, 214]], // last ribs
    [[642, 222], [690, 232], [720, 232]], // abdomen
    [[746, 232], [770, 226], [792, 226]], // flank
    [[810, 230], [822, 246], [830, 262]], // inner thigh
    [[838, 278], [850, 288], [860, 292]], // perineum
    [[890, 294], [920, 294], [942, 297]], // tail
    [[946, 298], [948, 300], [948, 300]], // tail tip
  ],
);

const V_FORE =
  "M 420 236 C 428 206 440 180 452 160 C 440 146 422 132 404 120 C 394 112 384 100 378 90 " +
  "C 372 78 380 66 394 66 C 410 66 420 74 424 86 C 428 98 436 108 446 116 " +
  "C 462 128 478 140 488 152 C 494 164 488 190 478 214 C 472 226 468 232 466 236 Z";

const V_HIND =
  "M 770 236 C 772 210 780 186 792 166 C 808 160 826 166 838 176 C 846 160 850 140 848 122 " +
  "C 846 108 856 96 868 96 C 882 96 892 106 890 120 C 888 140 880 160 872 178 " +
  "C 866 194 852 206 840 214 C 830 222 826 232 824 244 Z";

function Pads({ meta, digits, heart = false }: { meta: Pt; digits: Pt[]; heart?: boolean }) {
  const [mx, my] = meta;
  return (
    <g fill={PAD} opacity={0.85}>
      {heart ? (
        <path d={`M ${mx - 13} ${my - 4} C ${mx - 12} ${my - 14} ${mx + 12} ${my - 14} ${mx + 13} ${my - 4} C ${mx + 14} ${my + 6} ${mx + 4} ${my + 12} ${mx} ${my + 8} C ${mx - 4} ${my + 12} ${mx - 14} ${my + 6} ${mx - 13} ${my - 4} Z`} />
      ) : (
        <ellipse cx={mx} cy={my} rx={12} ry={9} />
      )}
      {digits.map(([x, y], i) => (
        <ellipse key={i} cx={x} cy={y} rx={5} ry={6} />
      ))}
    </g>
  );
}

export function VentralDog({ landmarks }: { landmarks: boolean }) {
  const look = useLook();
  const { BONE, BONE_LINE } = useBoneColors();
  const uid = useId().replace(/:/g, "");
  const coat = `coat-v-${uid}`;
  const V = VENTRAL;
  const nipples = [474, 528, 600, 676, 748];
  const legs = (
    <g>
      <Pads meta={[402, 82]} digits={[[384, 72], [394, 64], [407, 63], [417, 70]]} />
      <ellipse cx={440} cy={112} rx={6} ry={5} fill={PAD} opacity={0.85} />
      <Pads meta={[866, 140]} digits={[[851, 110], [862, 102], [875, 102], [886, 110]]} heart />
    </g>
  );
  return (
    <g>
      <defs>
        <radialGradient id={coat} gradientUnits="userSpaceOnUse" cx={560} cy={300} r={420} gradientTransform="translate(0 150) scale(1 0.5)">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.75" stopColor={COAT_TOP} />
          <stop offset="1" stopColor={COAT_MID} />
        </radialGradient>
        <Sculpt id={`${coat}-3d`} depth={9} />
      </defs>
      <Body paths={[V_FORE, mirrorY(V_FORE), V_HIND, mirrorY(V_HIND), V_BODY]} fill={`url(#${coat})`} filter={`${coat}-3d`} />
      {legs}
      <g transform="translate(0 600) scale(1 -1)">{legs}</g>
      <Grooves>
        <Detail d="M 405 300 L 552 300" o={0.2} w={2} />
        <Detail d="M 552 300 C 572 280 592 250 612 216 M 552 300 C 572 320 592 350 612 384" o={0.3} />
        <Detail d="M 60 296 C 110 292 160 288 210 282 M 60 304 C 110 308 160 312 210 318" o={0.25} />
        <Detail d="M 792 250 C 806 270 818 286 836 296 M 792 350 C 806 330 818 314 836 304" o={0.3} />
        <Detail d="M 452 164 C 462 156 474 154 484 158 M 452 436 C 462 444 474 446 484 442" o={0.3} />
      </Grooves>
      {nipples.map((x) => (
        <g key={x}>
          <circle cx={x} cy={256} r={3} fill="#c99a87" />
          <circle cx={x} cy={344} r={3} fill="#c99a87" />
        </g>
      ))}
      <path d={`M ${V.umbilicus[0] - 4} ${V.umbilicus[1]} L ${V.umbilicus[0] + 4} ${V.umbilicus[1]}`} stroke="#b08f74" strokeWidth={2} strokeLinecap="round" />
      {(landmarks || look === "chart") && (
          <g opacity={look === "chart" ? 0.9 : 0.6} pointerEvents="none">
            {Array.from({ length: 8 }, (_, i) => 405 + i * 19).map((x) => (
              <rect key={x} x={x} y={293} width={16} height={14} rx={4} fill={BONE} stroke={BONE_LINE} strokeWidth={1.2} />
            ))}
            <path d="M 552 300 L 566 300" stroke={BONE_LINE} strokeWidth={6} strokeLinecap="round" />
            {Array.from({ length: 9 }, (_, i) => 412 + i * 18).map((x, i) => (
              <path key={x} d={`M ${x + 4} 293 C ${x + 10} ${268 - i * 2} ${x + 16} ${246 - i * 3} ${x + 24 + i * 3} ${222 - i * 1.5}`} fill="none" stroke={BONE_LINE} strokeWidth={3} strokeOpacity={0.7} />
            ))}
            {Array.from({ length: 9 }, (_, i) => 412 + i * 18).map((x, i) => (
              <path key={`m${x}`} d={`M ${x + 4} 307 C ${x + 10} ${332 + i * 2} ${x + 16} ${354 + i * 3} ${x + 24 + i * 3} ${378 + i * 1.5}`} fill="none" stroke={BONE_LINE} strokeWidth={3} strokeOpacity={0.7} />
            ))}
            <BonePath d="M 790 270 C 800 262 822 262 834 272 L 836 328 C 822 338 800 338 790 330 C 796 316 798 284 790 270 Z" />
            <BonePath d="M 58 290 C 110 282 170 274 214 262 C 222 262 224 270 216 274 C 170 286 112 294 66 300 C 112 306 170 314 216 326 C 224 330 222 338 214 338 C 170 326 110 318 58 310 C 50 306 50 294 58 290 Z" />
          </g>
      )}
      {landmarks && (
        <g>
          <g opacity={0.95}>
            <line x1={400} x2={820} y1={300} y2={300} stroke={LABEL} strokeDasharray="4 5" strokeWidth={1.1} />
            <Landmark x={V.manubrium[0]} y={V.manubrium[1]} label="Manubrium" dy={24} />
            <Landmark x={V.xiphoid[0]} y={V.xiphoid[1]} label="Xiphoid" dy={24} />
            <Landmark x={V.umbilicus[0]} y={V.umbilicus[1]} label="Umbilicus" dy={24} />
            <text x={866} y={182} fontSize={11} fill={LABEL} textAnchor="middle">
              Hind paw pads
            </text>
          </g>
        </g>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Outer legs: the side view's legs, enlarged                          */
/* ------------------------------------------------------------------ */

export function OuterLegs({ landmarks, muscles = false }: { landmarks: boolean; muscles?: boolean }) {
  const uid = useId().replace(/:/g, "");
  return (
    <g>
      {LEG_WINDOWS.map((w, i) => {
        const { from, to, scale } = w;
        const clip = `legclip-${uid}-${i}`;
        return (
          <g key={w.label}>
            <defs>
              <clipPath id={clip}>
                <rect x={to.x} y={to.y} width={from.w * scale} height={from.h * scale} />
              </clipPath>
            </defs>
            <g clipPath={`url(#${clip})`}>
              <g transform={`translate(${to.x} ${to.y}) scale(${scale}) translate(${-from.x} ${-from.y})`}>
                <LateralDog landmarks={landmarks} muscles={muscles} />
              </g>
            </g>
            <text x={to.x + (from.w * scale) / 2} y={590} fontSize={14} fill={LABEL} textAnchor="middle">
              {w.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}
