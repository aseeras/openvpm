"use client";

import { useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { ChevronDown, ChevronRight, Copy, Dumbbell } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  EXERCISE_REVIEW_NOTE,
  ExerciseDetail,
  ExerciseFilters,
  StageBadge,
} from "@/components/home-exercises/exercise-picker";
import {
  EXERCISE_CATEGORIES,
  EXERCISE_GOAL_LABELS,
  EXERCISE_PLANS,
  EXERCISE_STAGE_LABELS,
  findExercise,
  formatExerciseHandout,
  searchExercises,
  type ExerciseCategory,
  type ExerciseGoal,
  type HomeExercise,
} from "@/lib/home-exercises/exercises";
import { EXERCISE_SOURCES } from "@/lib/home-exercises/sources";

/**
 * Home-exercise library: basic therapeutic exercises the veterinarian can
 * recommend to owners. Exercises are added to a visit from the closeout's
 * home-care step; this page is for browsing, previewing and copying a handout.
 */
export default function HomeExercisesPage() {
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed =
    role === "admin" || role === "veterinarian" || role === "technician";
  if (status === "loading") return null;
  if (!allowed) {
    return (
      <p className="text-sm text-muted-foreground">
        Home exercises are available to veterinarians, technicians and admins.
      </p>
    );
  }
  return <HomeExerciseLibrary />;
}

function HomeExerciseLibrary() {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<ExerciseCategory | null>(null);
  const [goal, setGoal] = useState<ExerciseGoal | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [open, setOpen] = useState<string[]>([]);

  const results = useMemo(
    () => searchExercises(query, { category, goal }),
    [query, category, goal],
  );

  const copyHandout = async () => {
    const exercises = chosen
      .map((id) => findExercise(id))
      .filter((exercise): exercise is HomeExercise => Boolean(exercise));
    try {
      await navigator.clipboard.writeText(formatExerciseHandout(exercises));
      toast.success("Handout copied. Paste it into a message or the visit's home care.");
    } catch {
      toast.error("Couldn't copy. Your browser blocked the clipboard.");
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
            <Dumbbell className="h-5 w-5" />
            Home exercises
          </h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            Basic therapeutic exercises to recommend to owners. In a visit,
            use <span className="font-medium">Add exercises</span> in the
            home-care step to put them in the owner&apos;s instructions.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={chosen.length === 0}
          onClick={() => void copyHandout()}
        >
          <Copy className="mr-2 h-4 w-4" />
          Copy handout{chosen.length ? ` (${chosen.length})` : ""}
        </Button>
      </div>

      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
        {EXERCISE_REVIEW_NOTE}
      </div>

      <ExerciseFilters
        query={query}
        setQuery={setQuery}
        category={category}
        setCategory={setCategory}
        goal={goal}
        setGoal={setGoal}
      />

      {EXERCISE_CATEGORIES.map((group) => {
        const items = results.filter((exercise) => exercise.category === group.id);
        if (items.length === 0) return null;
        return (
          <section key={group.id} className="space-y-2">
            <div>
              <h3 className="font-medium">{group.label}</h3>
              <p className="text-xs text-muted-foreground">{group.description}</p>
            </div>
            <ul className="grid items-start gap-2 md:grid-cols-2">
              {items.map((exercise) => {
                const isOpen = open.includes(exercise.id);
                return (
                  <li
                    key={exercise.id}
                    className="rounded-md border border-border bg-card p-3"
                    data-testid={`exercise-card-${exercise.id}`}
                  >
                    <div className="flex items-start gap-2">
                      <Checkbox
                        aria-label={`Choose ${exercise.name}`}
                        className="mt-1"
                        checked={chosen.includes(exercise.id)}
                        onChange={(event) =>
                          setChosen((current) =>
                            event.target.checked
                              ? [...current, exercise.id]
                              : current.filter((id) => id !== exercise.id),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 text-left"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setOpen((current) =>
                              isOpen
                                ? current.filter((id) => id !== exercise.id)
                                : [...current, exercise.id],
                            )
                          }
                        >
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 shrink-0" />
                          )}
                          <span className="font-medium">{exercise.name}</span>
                          <StageBadge exercise={exercise} />
                        </button>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {exercise.goals
                            .map((g) => EXERCISE_GOAL_LABELS[g])
                            .join(" · ")}
                        </p>
                        {isOpen ? (
                          <div className="mt-2 border-t border-border pt-2">
                            <ExerciseDetail exercise={exercise} />
                          </div>
                        ) : (
                          <p className="mt-1 text-sm">{exercise.purpose}</p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {results.length === 0 ? (
        <p className="text-sm text-muted-foreground">No exercises match.</p>
      ) : null}

      <section className="space-y-2">
        <div>
          <h3 className="font-medium">Home plans by region</h3>
          <p className="text-xs text-muted-foreground">
            Starting plans for the regions the manual covers. Adjust them to
            the dog and any surgeon&apos;s instructions. Choose a phase to tick
            its exercises above, then copy the handout.
          </p>
        </div>
        <ul className="grid gap-2 md:grid-cols-2">
          {EXERCISE_PLANS.map((plan) => (
            <li
              key={plan.id}
              className="rounded-md border border-border bg-card p-3 text-sm"
              data-testid={`exercise-plan-${plan.id}`}
            >
              <p className="font-medium">{plan.name}</p>
              <p className="text-xs text-muted-foreground">{plan.description}</p>
              <ul className="mt-2 space-y-2">
                {plan.phases.map((phase) => (
                  <li key={phase.stage}>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-xs font-medium"
                        title={EXERCISE_STAGE_LABELS[phase.stage]}
                      >
                        {phase.when}
                      </span>
                      <button
                        type="button"
                        className="text-xs text-primary underline-offset-2 hover:underline"
                        onClick={() =>
                          setChosen((current) => [
                            ...new Set([...current, ...phase.exerciseIds]),
                          ])
                        }
                      >
                        Choose these
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {phase.exerciseIds
                        .map((id) => findExercise(id)?.name ?? id)
                        .join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <details className="rounded-md border border-border p-3 text-xs">
        <summary className="cursor-pointer font-medium">References</summary>
        <ul className="mt-2 space-y-1">
          {Object.values(EXERCISE_SOURCES).map((source) => (
            <li key={source.id}>
              {source.url ? (
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {source.citation}
                </a>
              ) : (
                source.citation
              )}{" "}
              <span className="text-muted-foreground">({source.kind})</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
