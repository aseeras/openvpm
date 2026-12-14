"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { AlertTriangle, BookOpen, ExternalLink, Info, MapPin, Search, Zap } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { DogModel } from "@/components/acupuncture/dog-model";
import type { DogLook } from "@/components/acupuncture/dog-anatomy";
import {
  CHANNELS,
  CHANNEL_BY_ID,
  MAP_POINTS,
  MAP_VIEWS,
  cunFromForearm,
  cunTextToMm,
  findMapPoint,
  findUnmappedPoint,
  marksInView,
  spinalSpanX,
  type ChannelId,
  type MapPoint,
  type MapView,
} from "@/lib/acupuncture-map/points";
import { SOURCES, sourceList, type SourceId } from "@/lib/acupuncture-map/sources";
import {
  DEFAULT_DOG,
  DOG_AGES,
  DOG_CONDITIONS,
  DOG_SIZES,
  GENERAL_SAFETY,
  HEAD_SHAPES,
  TUTORIALS,
  allTutorialCodes,
  defaultOptions,
  findTutorial,
  generalDogNotes,
  type DogProfile,
  type Note,
  type OptionValues,
  type ProtocolItem,
  type Tutorial,
} from "@/lib/acupuncture-map/tutorials";
import { normalizePointCode } from "@/lib/holistic/tcm-reference";
import { cn } from "@/lib/utils";

/**
 * Acupuncture map: an interactive dog model of canine acupuncture points,
 * plus tutorials by ailment that adapt to the dog being treated.
 * Clinical reference for veterinarians; every location and protocol names
 * its published source.
 */
export default function AcupuncturePage() {
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed = role === "admin" || role === "veterinarian";

  if (status === "loading") return null;
  if (!allowed) {
    return <p className="text-sm text-muted-foreground">The acupuncture map is available to veterinarians and admins.</p>;
  }
  return (
    <Suspense fallback={null}>
      <AcupunctureWorkspace />
    </Suspense>
  );
}

type Tab = "map" | "tutorials";

function AcupunctureWorkspace() {
  const params = useSearchParams();
  const initialPoint = params.get("point");
  const initialTutorial = params.get("tutorial");
  const [tab, setTab] = useState<Tab>(initialTutorial ? "tutorials" : "map");
  const [selected, setSelected] = useState<string | null>(
    initialPoint && (findMapPoint(initialPoint) || findUnmappedPoint(initialPoint)) ? initialPoint : null,
  );
  const [view, setView] = useState<MapView>(() => {
    const p = initialPoint ? findMapPoint(initialPoint) : undefined;
    return p?.marks[0]?.view ?? "lateral";
  });
  const [dog, setDog] = useState<DogProfile>(DEFAULT_DOG);
  const [tutorialId, setTutorialId] = useState(
    initialTutorial && findTutorial(initialTutorial) ? initialTutorial : TUTORIALS[0]!.id,
  );

  const selectPoint = (code: string) => {
    setSelected(code);
    const p = findMapPoint(code);
    if (p && marksInView(p, view).length === 0 && p.marks[0]) setView(p.marks[0].view);
  };

  return (
    <div className="mx-auto max-w-[1400px] space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
            <MapPin className="h-5 w-5 text-primary" />
            Acupuncture map
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Canine acupuncture points on an interactive dog, and step-by-step tutorials by ailment that adjust to the dog in
            front of you. Locations and protocols come from the published sources named on each item.
          </p>
        </div>
        <Badge variant="warning" className="gap-1 whitespace-nowrap">
          <AlertTriangle className="h-3 w-3" />
          Clinical reference: veterinarian to review
        </Badge>
      </div>

      <div className="inline-flex rounded-md bg-muted p-1" role="tablist">
        {(
          [
            { id: "map", label: "Point map", icon: MapPin },
            { id: "tutorials", label: "Tutorials by ailment", icon: BookOpen },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-sm font-medium",
              tab === t.id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
      </div>

      {tab === "map" ? (
        <MapTab view={view} setView={setView} selected={selected} onSelect={selectPoint} dog={dog} />
      ) : (
        <TutorialsTab
          tutorialId={tutorialId}
          setTutorialId={setTutorialId}
          dog={dog}
          setDog={setDog}
          selected={selected}
          onSelect={selectPoint}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Map tab
// ---------------------------------------------------------------------------

function MapTab({
  view,
  setView,
  selected,
  onSelect,
  dog,
}: {
  view: MapView;
  setView: (v: MapView) => void;
  selected: string | null;
  onSelect: (code: string) => void;
  dog: DogProfile;
}) {
  const [query, setQuery] = useState("");
  const [channel, setChannel] = useState<ChannelId | "all">("all");
  const [look, setLook] = useState<DogLook>("chart");
  const [showLabels, setShowLabels] = useState(true);
  const [showMeridians, setShowMeridians] = useState(true);
  const [showLandmarks, setShowLandmarks] = useState(false);
  const [showMuscles, setShowMuscles] = useState(false);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MAP_POINTS.filter((p) => {
      if (channel !== "all" && p.channel !== channel) return false;
      if (!q) return true;
      return [p.code, p.name, p.actions ?? "", p.location].some((s) => s.toLowerCase().includes(q));
    });
  }, [query, channel]);
  const visible = useMemo(
    () => (query || channel !== "all" ? new Set(matches.map((p) => normalizePointCode(p.code))) : undefined),
    [matches, query, channel],
  );
  const inView = matches.filter((p) => marksInView(p, view).length > 0);
  const elsewhere = matches.filter((p) => marksInView(p, view).length === 0);

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)_320px]">
      <aside className="order-3 space-y-3 lg:order-1">
        <div className="relative">
          <Search className="absolute left-2.5 top-3 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search points or uses (e.g. ST-36, hip, calming)"
            className="pl-8"
            aria-label="Search points"
          />
        </div>
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value as ChannelId | "all")}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          aria-label="Channel"
        >
          <option value="all">All channels</option>
          {CHANNELS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <PointList title={`On this view (${inView.length})`} points={inView} selected={selected} onSelect={onSelect} />
        {elsewhere.length > 0 && (
          <PointList title={`Other views (${elsewhere.length})`} points={elsewhere} selected={selected} onSelect={onSelect} muted />
        )}
      </aside>

      <section className="order-1 space-y-2 lg:order-2">
        <ViewSwitcher view={view} setView={setView} />
        <DogModel
          view={view}
          points={MAP_POINTS}
          selected={selected}
          visible={visible}
          showLabels={showLabels}
          showLandmarks={showLandmarks}
          showMuscles={showMuscles}
          look={look}
          showMeridians={showMeridians}
          onSelect={onSelect}
          className="aspect-[5/3] w-full"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1" role="group" aria-label="Look">
            {(["chart", "model"] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={look === l}
                onClick={() => setLook(l)}
                className={cn(
                  "rounded-md border px-2 py-0.5",
                  look === l ? "border-primary bg-primary/10 text-primary" : "border-border bg-background hover:bg-accent",
                )}
              >
                {l === "chart" ? "Chart" : "3D model"}
              </button>
            ))}
          </span>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={showMeridians} onChange={(e) => setShowMeridians(e.target.checked)} />
            Show channel lines
          </label>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
            Show all point names
          </label>
          <label className="flex items-center gap-1.5">
            <Checkbox checked={showLandmarks} onChange={(e) => setShowLandmarks(e.target.checked)} />
            Show skeleton and landmarks
          </label>
          {(view === "lateral" || view === "legs") && (
            <label className="flex items-center gap-1.5">
              <Checkbox checked={showMuscles} onChange={(e) => setShowMuscles(e.target.checked)} />
              Show muscles
            </label>
          )}
          <span className="flex items-center gap-1.5">
            <svg width="16" height="16" aria-hidden>
              <circle cx="8" cy="8" r="4.5" fill="#888" />
              <circle cx="8" cy="8" r="7" fill="none" stroke="#374151" strokeDasharray="2.5 2" />
            </svg>
            Dashed ring: location not yet checked against a cited source
          </span>
          <span>Drag to move, scroll or use + and - to zoom.</span>
          {showMeridians && (
            <span className="flex items-center gap-1.5">
              <svg width="34" height="10" aria-hidden>
                <line x1="1" x2="15" y1="5" y2="5" stroke="#6b7280" strokeWidth="2.4" />
                <line x1="19" x2="33" y1="5" y2="5" stroke="#6b7280" strokeWidth="2.4" strokeDasharray="4 3" />
              </svg>
              Channel lines: solid yang, dashed yin. They show each channel&apos;s general course between its
              mapped points; needle by the written location.
            </span>
          )}
        </div>
        <ChannelLegend />
      </section>

      <aside className="order-2 lg:order-3">
        <PointDetails code={selected} dog={dog} />
      </aside>
    </div>
  );
}

function ViewSwitcher({ view, setView, counts }: { view: MapView; setView: (v: MapView) => void; counts?: Record<MapView, number> }) {
  const hint = MAP_VIEWS.find((v) => v.id === view)?.hint;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-1">
        {MAP_VIEWS.map((v) => (
          <button
            key={v.id}
            onClick={() => setView(v.id)}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-medium",
              view === v.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent",
            )}
          >
            {v.label}
            {counts && counts[v.id] > 0 && (
              <span className="ml-1.5 rounded-full bg-primary px-1.5 text-[10px] text-primary-foreground">{counts[v.id]}</span>
            )}
          </button>
        ))}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ChannelLegend() {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {CHANNELS.map((c) => (
        <span key={c.id} className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
          {c.label}
        </span>
      ))}
    </div>
  );
}

function PointList({
  title,
  points,
  selected,
  onSelect,
  muted,
}: {
  title: string;
  points: readonly MapPoint[];
  selected: string | null;
  onSelect: (code: string) => void;
  muted?: boolean;
}) {
  const sel = selected ? normalizePointCode(selected) : null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul className={cn("max-h-72 space-y-0.5 overflow-y-auto pr-1 lg:max-h-[420px]", muted && "opacity-80")}>
        {points.map((p) => (
          <li key={p.code}>
            <button
              onClick={() => onSelect(p.code)}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-accent",
                sel === normalizePointCode(p.code) && "bg-primary/10 font-medium text-primary",
              )}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: CHANNEL_BY_ID.get(p.channel)?.color }} />
              <span className="font-semibold">{p.code}</span>
              <span className="truncate text-muted-foreground">{p.name}</span>
            </button>
          </li>
        ))}
        {points.length === 0 && <li className="px-2 text-sm text-muted-foreground">No points match.</li>}
      </ul>
    </div>
  );
}

function SourceBadge({ id }: { id: SourceId }) {
  const s = SOURCES[id];
  return (
    <a
      href={s.url}
      target="_blank"
      rel="noreferrer"
      title={s.citation}
      className="inline-flex items-center gap-0.5 rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100"
    >
      {s.short}
      <ExternalLink className="h-2.5 w-2.5" />
    </a>
  );
}

function usedInTutorials(code: string): Tutorial[] {
  const key = normalizePointCode(code);
  return TUTORIALS.filter((t) => allTutorialCodes(t).some((c) => normalizePointCode(c) === key));
}

function PointDetails({ code, dog }: { code: string | null; dog: DogProfile }) {
  if (!code) {
    return (
      <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
        <p className="flex items-center gap-1.5 font-medium text-foreground">
          <Info className="h-4 w-4" /> Tap a point
        </p>
        <p className="mt-1">Tap any dot on the dog, or pick a point from the list, to see where it is, how deep to needle and what it is used for.</p>
      </div>
    );
  }
  const p = findMapPoint(code);
  const unmapped = p ? undefined : findUnmappedPoint(code);
  if (!p && unmapped) {
    return (
      <div className="space-y-2 rounded-lg border border-border p-4">
        <p className="text-lg font-semibold">
          {unmapped.code} <span className="font-normal text-muted-foreground">{unmapped.name}</span>
        </p>
        <Badge variant="outline">{CHANNEL_BY_ID.get(unmapped.channel)?.label}</Badge>
        <p className="text-sm">{unmapped.note}</p>
        <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
          Not drawn on the map: its canine location is not in the sources cited here yet. Confirm it in your acupuncture atlas.
        </p>
      </div>
    );
  }
  if (!p) return null;
  const channel = CHANNEL_BY_ID.get(p.channel);
  const cun = dog.elbowToCarpusCm ? cunFromForearm(dog.elbowToCarpusCm) : null;
  const depthMm = p.depth && cun ? cunTextToMm(p.depth.text, cun) : null;
  const tutorials = usedInTutorials(p.code);
  return (
    <div className="space-y-3 rounded-lg border border-border p-4" data-testid="point-details">
      <div>
        <p className="text-lg font-semibold leading-tight">
          {p.code} <span className="font-normal text-muted-foreground">{p.name}</span>
        </p>
        <div className="mt-1 flex flex-wrap gap-1">
          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-white"
            style={{ backgroundColor: channel?.color }}
          >
            {channel?.label}
          </span>
          {p.series && <Badge variant="outline">Set of points</Badge>}
          {p.pregnancyCaution && <Badge variant="warning">Pregnancy caution</Badge>}
        </div>
      </div>
      <Field label="Location">
        <p>{p.location}</p>
        <div className="mt-1">
          {p.locationSource ? (
            <SourceBadge id={p.locationSource} />
          ) : (
            <span className="text-xs text-amber-800">From the app&apos;s TCVM reference list; not yet checked against a cited source.</span>
          )}
        </div>
      </Field>
      {p.depth && (
        <Field label="Depth">
          <p>
            {p.depth.text}
            {depthMm && <span className="font-medium"> (about {depthMm} on this dog)</span>}
          </p>
          <div className="mt-1">
            <SourceBadge id={p.depth.source} />
          </div>
          {!cun && <p className="mt-1 text-xs text-muted-foreground">Enter elbow-to-carpus length in Tutorials to see millimetres.</p>}
        </Field>
      )}
      {p.actions && (
        <Field label="Traditional uses">
          <p>{p.actions}</p>
        </Field>
      )}
      {tutorials.length > 0 && (
        <Field label="Used in tutorials">
          <ul className="list-inside list-disc">
            {tutorials.map((t) => (
              <li key={t.id}>{t.title}</li>
            ))}
          </ul>
        </Field>
      )}
      <ViewsFor point={p} />
    </div>
  );
}

function ViewsFor({ point }: { point: MapPoint }) {
  const views = MAP_VIEWS.map((v) => v.id).filter((v) => marksInView(point, v).length > 0);
  return (
    <p className="text-xs text-muted-foreground">
      Shown on: {views.map((v) => MAP_VIEWS.find((x) => x.id === v)?.label).join(", ")}
    </p>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="text-sm">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tutorials tab
// ---------------------------------------------------------------------------

function TutorialsTab({
  tutorialId,
  setTutorialId,
  dog,
  setDog,
  selected,
  onSelect,
}: {
  tutorialId: string;
  setTutorialId: (id: string) => void;
  dog: DogProfile;
  setDog: (d: DogProfile) => void;
  selected: string | null;
  onSelect: (code: string) => void;
}) {
  const tutorial = findTutorial(tutorialId) ?? TUTORIALS[0]!;
  return (
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <nav className="space-y-1" aria-label="Tutorials">
        {TUTORIALS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTutorialId(t.id)}
            className={cn(
              "block w-full rounded-md border px-3 py-2 text-left",
              t.id === tutorial.id ? "border-primary bg-primary/5" : "border-border hover:bg-accent",
            )}
          >
            <span className="block text-sm font-semibold">{t.title}</span>
            <span className="block text-xs text-muted-foreground">{t.plainName}</span>
          </button>
        ))}
        <p className="px-1 pt-2 text-xs text-muted-foreground">
          More ailments can be added as the practice chooses sources for them.
        </p>
      </nav>
      <TutorialView key={tutorial.id} tutorial={tutorial} dog={dog} setDog={setDog} selected={selected} onSelect={onSelect} />
    </div>
  );
}

function TutorialView({
  tutorial,
  dog,
  setDog,
  selected,
  onSelect,
}: {
  tutorial: Tutorial;
  dog: DogProfile;
  setDog: (d: DogProfile) => void;
  selected: string | null;
  onSelect: (code: string) => void;
}) {
  const [opts, setOpts] = useState<OptionValues>(() => defaultOptions(tutorial));
  const items = useMemo(() => tutorial.build(opts, dog), [tutorial, opts, dog]);
  const codes = useMemo(() => [...new Set(items.flatMap((i) => i.codes))], [items]);
  const highlighted = useMemo(() => new Set(codes.map(normalizePointCode)), [codes]);
  const highlightSpans = useMemo(() => {
    const spans = new Map<string, [number, number]>();
    for (const item of items) {
      const span = item.spinalSpan ? spinalSpanX(item.spinalSpan[0], item.spinalSpan[1]) : undefined;
      if (span) item.codes.forEach((c) => spans.set(normalizePointCode(c), span));
    }
    return spans;
  }, [items]);
  const counts = useMemo(() => {
    const c: Record<MapView, number> = { lateral: 0, legs: 0, dorsal: 0, medial: 0, ventral: 0 };
    for (const code of codes) {
      const p = findMapPoint(code);
      if (!p) continue;
      for (const v of MAP_VIEWS) if (marksInView(p, v.id).length > 0) c[v.id]++;
    }
    return c;
  }, [codes]);
  const bestView = (Object.entries(counts) as [MapView, number][]).sort((a, b) => b[1] - a[1])[0]![0];
  const [view, setView] = useState<MapView>(bestView);
  useEffect(() => setView(bestView), [bestView]);
  const notes = [...tutorial.dogNotes(opts, dog), ...generalDogNotes(dog)];
  const cun = dog.elbowToCarpusCm ? cunFromForearm(dog.elbowToCarpusCm) : null;

  const pick = (code: string) => {
    onSelect(code);
    const p = findMapPoint(code);
    if (p && marksInView(p, view).length === 0 && p.marks[0]) setView(p.marks[0].view);
  };

  return (
    <article className="space-y-5" data-testid="tutorial">
      <header className="space-y-1">
        <h3 className="font-heading text-lg font-semibold">{tutorial.title}</h3>
        <p className="text-sm text-muted-foreground">{tutorial.summary}</p>
      </header>

      <section className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-border p-4">
          <h4 className="text-sm font-semibold">1. This case</h4>
          {tutorial.options.map((o) => (
            <div key={o.id} className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{o.label}</p>
              {o.kind === "single" ? (
                <select
                  value={opts[o.id]?.[0]}
                  onChange={(e) => setOpts({ ...opts, [o.id]: [e.target.value] })}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                  aria-label={o.label}
                >
                  {o.choices.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {o.choices.map((c) => {
                    const on = opts[o.id]?.includes(c.id) ?? false;
                    return (
                      <button
                        key={c.id}
                        onClick={() => {
                          const cur = opts[o.id] ?? [];
                          const next = on ? cur.filter((x) => x !== c.id) : [...cur, c.id];
                          setOpts({ ...opts, [o.id]: next.length ? next : cur });
                        }}
                        className={cn(
                          "rounded-full border px-3 py-1 text-sm",
                          on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-accent",
                        )}
                        aria-pressed={on}
                      >
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
          {tutorial.options.length === 0 && <p className="text-sm text-muted-foreground">No case options for this tutorial.</p>}
        </div>

        <DogProfileForm dog={dog} setDog={setDog} cun={cun} />
      </section>

      {notes.length > 0 && (
        <section className="space-y-1.5">
          <h4 className="text-sm font-semibold">For this dog</h4>
          {notes.map((n, i) => (
            <NoteLine key={i} note={n} />
          ))}
        </section>
      )}

      <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">2. Points for this dog</h4>
          <ol className="space-y-2">
            {items.map((item, i) => (
              <ProtocolRow key={i} item={item} selected={selected} onPick={pick} cun={cun} />
            ))}
          </ol>
        </div>
        <div className="space-y-2 self-start xl:sticky xl:top-4">
          <ViewSwitcher view={view} setView={setView} counts={counts} />
          <DogModel
            view={view}
            points={MAP_POINTS}
            highlighted={highlighted}
            highlightSpans={highlightSpans}
            selected={selected}
            onSelect={pick}
            className="aspect-[5/3] w-full"
          />
          {selected && highlighted.has(normalizePointCode(selected)) && (
            <PointDetails code={selected} dog={dog} />
          )}
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <h4 className="text-sm font-semibold">3. Step by step</h4>
          <ol className="list-inside list-decimal space-y-1.5 text-sm">
            {tutorial.steps.map((s, i) => (
              <li key={i}>
                {s.text} {s.source && <SourceBadge id={s.source} />}
              </li>
            ))}
          </ol>
        </div>
        <div className="space-y-1.5">
          <h4 className="text-sm font-semibold">4. Session plan</h4>
          {tutorial.session.map((n, i) => (
            <NoteLine key={i} note={n} />
          ))}
        </div>
      </section>

      <section className="space-y-1.5">
        <h4 className="text-sm font-semibold">What the evidence says</h4>
        {tutorial.evidence.map((n, i) => (
          <NoteLine key={i} note={n} />
        ))}
      </section>

      <section className="space-y-1.5">
        <h4 className="text-sm font-semibold">Safety for every dog</h4>
        {GENERAL_SAFETY.map((n, i) => (
          <NoteLine key={i} note={n} />
        ))}
        <p className="text-xs text-muted-foreground">
          This tutorial covers acupuncture only. It does not recommend medications.
        </p>
      </section>

      <section className="space-y-1">
        <h4 className="text-sm font-semibold">Sources</h4>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {sourceList([...tutorial.sources, ...items.map((i) => i.source)]).map((s) => (
            <li key={s.id}>
              <a href={s.url} target="_blank" rel="noreferrer" className="underline hover:text-foreground">
                {s.citation}
              </a>{" "}
              <span className="italic">{s.kind}.</span>
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}

function ProtocolRow({
  item,
  selected,
  onPick,
  cun,
}: {
  item: ProtocolItem;
  selected: string | null;
  onPick: (code: string) => void;
  cun: number | null;
}) {
  const sel = selected ? normalizePointCode(selected) : null;
  return (
    <li className="rounded-md border border-border p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-sm font-medium">{item.label}</span>
        {item.electro && (
          <Badge variant="info" className="gap-1">
            <Zap className="h-3 w-3" /> Electro pair
          </Badge>
        )}
        {item.addedBecause && <Badge variant="secondary">Added: {item.addedBecause}</Badge>}
        <SourceBadge id={item.source} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {item.codes.map((code) => {
          const p = findMapPoint(code);
          const u = p ? undefined : findUnmappedPoint(code);
          const color = CHANNEL_BY_ID.get(p?.channel ?? u?.channel ?? "CLASSICAL")?.color;
          const depth = p?.depth && cun ? cunTextToMm(p.depth.text, cun) : null;
          return (
            <button
              key={code}
              onClick={() => onPick(code)}
              title={p ? p.location : u?.note}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm",
                sel === normalizePointCode(code) ? "border-foreground bg-foreground text-background" : "border-border hover:bg-accent",
                !p && "border-dashed",
              )}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
              <span className="font-semibold">{code}</span>
              {p?.pregnancyCaution && <span title="Pregnancy caution">⚠</span>}
              {depth && <span className="text-xs opacity-75">{depth}</span>}
              {!p && <span className="text-xs opacity-75">not on map</span>}
            </button>
          );
        })}
      </div>
      {item.note && <p className="mt-1.5 text-xs text-muted-foreground">{item.note}</p>}
    </li>
  );
}

function DogProfileForm({ dog, setDog, cun }: { dog: DogProfile; setDog: (d: DogProfile) => void; cun: number | null }) {
  const sel = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <h4 className="text-sm font-semibold">This dog</h4>
      <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
        <label className="space-y-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Size
          <select className={sel} value={dog.size} onChange={(e) => setDog({ ...dog, size: e.target.value as DogProfile["size"] })}>
            {DOG_SIZES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Age
          <select className={sel} value={dog.age} onChange={(e) => setDog({ ...dog, age: e.target.value as DogProfile["age"] })}>
            {DOG_AGES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Head shape
          <select
            className={sel}
            value={dog.headShape}
            onChange={(e) => setDog({ ...dog, headShape: e.target.value as DogProfile["headShape"] })}
          >
            {HEAD_SHAPES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {DOG_CONDITIONS.map((c) => (
          <label key={c.id} className="flex items-center gap-1.5 text-sm">
            <Checkbox
              checked={dog.conditions.includes(c.id)}
              onChange={(e) =>
                setDog({
                  ...dog,
                  conditions: e.target.checked ? [...dog.conditions, c.id] : dog.conditions.filter((x) => x !== c.id),
                })
              }
            />
            {c.label}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Elbow to carpus (cm)
          <Input
            type="number"
            inputMode="decimal"
            min={1}
            max={60}
            step={0.5}
            value={dog.elbowToCarpusCm ?? ""}
            onChange={(e) => {
              const v = Number(e.target.value);
              setDog({ ...dog, elbowToCarpusCm: e.target.value && v > 0 ? v : undefined });
            }}
            className="h-9 w-32"
          />
        </label>
        <p className="pb-2 text-sm">
          {cun ? (
            <>
              1 cun on this dog is about <span className="font-semibold">{(cun * 10).toFixed(1)} mm</span>.
            </>
          ) : (
            <span className="text-muted-foreground">Measure it to turn depths in cun into millimetres.</span>
          )}{" "}
          <SourceBadge id="jia2023" />
        </p>
      </div>
    </div>
  );
}

function NoteLine({ note }: { note: Note }) {
  return (
    <p
      className={cn(
        "flex items-start gap-2 rounded-md px-3 py-2 text-sm",
        note.tone === "warning" ? "bg-amber-50 text-amber-950" : "bg-muted/60",
      )}
    >
      {note.tone === "warning" ? (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      ) : (
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      )}
      <span>
        {note.text} {note.source && <SourceBadge id={note.source} />}
      </span>
    </p>
  );
}
