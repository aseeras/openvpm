"use client";

import { useMemo, useState } from "react";
import { Dumbbell, ExternalLink, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  EXERCISE_CATEGORIES,
  EXERCISE_GOAL_LABELS,
  EXERCISE_PLANS,
  EXERCISE_STAGE_LABELS,
  findExercise,
  searchExercises,
  type ExerciseCategory,
  type ExerciseGoal,
  type HomeExercise,
} from "@/lib/home-exercises/exercises";
import { EXERCISE_SOURCES } from "@/lib/home-exercises/sources";
import { cn } from "@/lib/utils";

const STAGE_TONE: Record<HomeExercise["stage"], "info" | "secondary" | "warning"> = {
  early: "info",
  building: "secondary",
  advanced: "warning",
};

export const EXERCISE_REVIEW_NOTE =
  "Organised like the Basic Therapeutic Exercise for the Dog manual and written in the practice's own words, checked against open veterinary rehab sources. Draft wording for the veterinarian to review; adjust the dose for each dog before signing.";

/** Buttons that tick a whole phase of a regional home plan. */
export function PlanPhaseButtons(props: {
  onPick: (exerciseIds: string[], label: string) => void;
}) {
  const [planId, setPlanId] = useState(EXERCISE_PLANS[0]!.id);
  const plan = EXERCISE_PLANS.find((p) => p.id === planId) ?? EXERCISE_PLANS[0]!;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label htmlFor="exercise-plan" className="font-medium">
        Start from a plan:
      </label>
      <select
        id="exercise-plan"
        value={planId}
        onChange={(event) => setPlanId(event.target.value)}
        className="h-8 rounded-md border border-border bg-background px-2 text-xs"
      >
        {EXERCISE_PLANS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {plan.phases.map((phase) => (
        <Button
          key={phase.stage}
          type="button"
          size="sm"
          variant="outline"
          className="h-8 px-2 text-xs"
          title={EXERCISE_STAGE_LABELS[phase.stage]}
          onClick={() =>
            props.onPick(phase.exerciseIds, `${plan.name}: ${phase.when}`)
          }
        >
          {phase.when}
        </Button>
      ))}
    </div>
  );
}

/** Full detail for one exercise, as the owner will read it, plus sources. */
export function ExerciseDetail({ exercise }: { exercise: HomeExercise }) {
  return (
    <div className="space-y-2 text-sm">
      <p>{exercise.purpose}</p>
      {exercise.equipment ? (
        <p>
          <span className="font-medium">You need:</span> {exercise.equipment}
        </p>
      ) : null}
      <ol className="list-decimal space-y-1 pl-5">
        {exercise.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>
        <span className="font-medium">How much:</span> {exercise.dose}
      </p>
      {exercise.progression ? (
        <p>
          <span className="font-medium">When it gets easy:</span>{" "}
          {exercise.progression}
        </p>
      ) : null}
      <ul className="space-y-1">
        {exercise.cautions.map((caution) => (
          <li
            key={caution}
            className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs"
          >
            Careful: {caution}
          </li>
        ))}
      </ul>
      {exercise.manualSection ? (
        <p className="pt-1 text-xs text-muted-foreground">
          In the Basic Therapeutic Exercise manual: {exercise.manualSection}
        </p>
      ) : null}
      {exercise.sources.length === 0 ? (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Not yet checked against an open source. Our wording from the
          manual&apos;s topic; please review the method and dose.
        </p>
      ) : null}
      <div
        className={cn(
          "flex flex-wrap gap-1 pt-1 text-xs text-muted-foreground",
          exercise.sources.length === 0 && "hidden",
        )}
      >
        <span>Checked against:</span>
        {exercise.sources.map((id) => {
          const source = EXERCISE_SOURCES[id];
          return source.url ? (
            <a
              key={id}
              href={source.url}
              target="_blank"
              rel="noreferrer"
              title={source.citation}
              className="inline-flex items-center gap-0.5 underline underline-offset-2"
            >
              {source.short}
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span key={id} title={source.citation} className="italic">
              {source.short}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export function ExerciseFilters(props: {
  query: string;
  setQuery: (value: string) => void;
  category: ExerciseCategory | null;
  setCategory: (value: ExerciseCategory | null) => void;
  goal: ExerciseGoal | null;
  setGoal: (value: ExerciseGoal | null) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          aria-label="Search exercises"
          value={props.query}
          onChange={(event) => props.setQuery(event.target.value)}
          placeholder="Search: sit, hips, balance, after surgery..."
          className="pl-8"
        />
      </div>
      <div className="flex flex-wrap gap-1">
        <FilterChip
          active={props.category === null}
          onClick={() => props.setCategory(null)}
        >
          All types
        </FilterChip>
        {EXERCISE_CATEGORIES.map((category) => (
          <FilterChip
            key={category.id}
            active={props.category === category.id}
            onClick={() =>
              props.setCategory(
                props.category === category.id ? null : category.id,
              )
            }
          >
            {category.label}
          </FilterChip>
        ))}
      </div>
      <div className="flex flex-wrap gap-1">
        {(Object.keys(EXERCISE_GOAL_LABELS) as ExerciseGoal[]).map((goal) => (
          <FilterChip
            key={goal}
            subtle
            active={props.goal === goal}
            onClick={() => props.setGoal(props.goal === goal ? null : goal)}
          >
            {EXERCISE_GOAL_LABELS[goal]}
          </FilterChip>
        ))}
      </div>
    </div>
  );
}

function FilterChip(props: {
  active: boolean;
  subtle?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={props.active}
      onClick={props.onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        props.active
          ? "border-primary bg-primary text-primary-foreground"
          : props.subtle
            ? "border-border text-muted-foreground hover:bg-muted"
            : "border-border hover:bg-muted",
      )}
    >
      {props.children}
    </button>
  );
}

export function StageBadge({ exercise }: { exercise: HomeExercise }) {
  return (
    <Badge variant={STAGE_TONE[exercise.stage]} title={EXERCISE_STAGE_LABELS[exercise.stage]}>
      {exercise.stage === "early"
        ? "Early"
        : exercise.stage === "building"
          ? "Building"
          : "Advanced"}
    </Badge>
  );
}

/**
 * Inline picker for the visit closeout: choose exercises and add them, in
 * owner wording, to the home-care instructions the veterinarian signs.
 */
export function HomeExercisePicker(props: {
  onAdd: (exercises: HomeExercise[]) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ExerciseCategory | null>(null);
  const [goal, setGoal] = useState<ExerciseGoal | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);

  const results = useMemo(
    () => searchExercises(query, { category, goal }),
    [query, category, goal],
  );
  const chosenExercises = useMemo(
    () =>
      chosen
        .map((id) => findExercise(id))
        .filter((exercise): exercise is HomeExercise => Boolean(exercise)),
    [chosen],
  );

  return (
    <div
      className="mt-2 space-y-3 rounded-md border border-border bg-muted/20 p-3"
      data-testid="home-exercise-picker"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium">
            <Dumbbell className="h-4 w-4" />
            Add home exercises
          </p>
          <p className="text-xs text-muted-foreground">{EXERCISE_REVIEW_NOTE}</p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 px-2"
          aria-label="Close exercise picker"
          onClick={props.onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      <PlanPhaseButtons
        onPick={(ids) => setChosen((current) => [...new Set([...current, ...ids])])}
      />
      <ExerciseFilters
        query={query}
        setQuery={setQuery}
        category={category}
        setCategory={setCategory}
        goal={goal}
        setGoal={setGoal}
      />
      <ul className="max-h-80 space-y-1 overflow-y-auto pr-1">
        {results.length === 0 ? (
          <li className="text-sm text-muted-foreground">No exercises match.</li>
        ) : null}
        {results.map((exercise) => {
          const checked = chosen.includes(exercise.id);
          const open = openId === exercise.id;
          return (
            <li
              key={exercise.id}
              className={cn(
                "rounded-md border bg-background px-3 py-2",
                checked ? "border-primary" : "border-border",
              )}
            >
              <div className="flex items-start gap-2">
                <Checkbox
                  id={`exercise-${exercise.id}`}
                  className="mt-0.5"
                  checked={checked}
                  onChange={(event) =>
                    setChosen((current) =>
                      event.target.checked
                        ? [...current, exercise.id]
                        : current.filter((id) => id !== exercise.id),
                    )
                  }
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={`exercise-${exercise.id}`}
                      className="cursor-pointer text-sm font-medium"
                    >
                      {exercise.name}
                    </label>
                    <StageBadge exercise={exercise} />
                    <button
                      type="button"
                      className="ml-auto text-xs text-primary underline-offset-2 hover:underline"
                      onClick={() => setOpenId(open ? null : exercise.id)}
                    >
                      {open ? "Hide" : "Preview"}
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {exercise.purpose} {exercise.dose}
                  </p>
                  {open ? (
                    <div className="mt-2 border-t border-border pt-2">
                      <ExerciseDetail exercise={exercise} />
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {chosen.length === 0
            ? "Tick the exercises for this dog."
            : `${chosen.length} chosen`}
        </span>
        <Button
          type="button"
          size="sm"
          disabled={chosen.length === 0}
          onClick={() => {
            props.onAdd(chosenExercises);
            setChosen([]);
            props.onClose();
          }}
        >
          Add to home care
        </Button>
      </div>
    </div>
  );
}
