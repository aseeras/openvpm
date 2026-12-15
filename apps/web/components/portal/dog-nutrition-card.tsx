"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Droplets, Scale, Utensils } from "lucide-react";
import {
  DOG_TOXIC_FOODS,
  dogNutritionPlan,
  kgToLb,
  type DogActivity,
} from "@/lib/portal/dog-nutrition";

type Props = {
  petId: string;
  petName: string;
  sex: "male" | "female" | "male_neutered" | "female_spayed" | null;
  dob: string | null;
  latestWeight: { weightKg: string; recordedAt: string | Date } | null;
  bodyCondition: {
    score: number;
    scale: number;
    recordedAt: string | Date;
  } | null;
  allergies: { id: string; allergen: string }[];
  practiceName: string;
  practicePhone: string | null;
  formatDate: (d: string | Date) => string;
};

const ACTIVITY_OPTIONS: { value: DogActivity; label: string; hint: string }[] = [
  { value: "low", label: "Calm", hint: "Short walks, sleeps a lot" },
  { value: "normal", label: "Typical", hint: "Daily walks and play" },
  { value: "active", label: "Very active", hint: "Runs, hikes, sports" },
];

const SIX_MONTHS_MS = 183 * 24 * 60 * 60 * 1000;

function storageKey(petId: string) {
  return `portal-nutrition:${petId}`;
}

function cups(kcal: number, kcalPerCup: number): string {
  const value = kcal / kcalPerCup;
  // Nearest quarter cup.
  const quarters = Math.round(value * 4) / 4;
  return quarters.toFixed(2).replace(/\.?0+$/, "");
}

export function DogNutritionCard({
  petId,
  petName,
  sex,
  dob,
  latestWeight,
  bodyCondition,
  allergies,
  practiceName,
  practicePhone,
  formatDate,
}: Props) {
  const [activity, setActivity] = useState<DogActivity>("normal");
  const [kcalPerCup, setKcalPerCup] = useState("");

  // Remember the owner's answers on this device.
  useEffect(() => {
    try {
      const saved = JSON.parse(
        window.localStorage.getItem(storageKey(petId)) ?? "null",
      ) as { activity?: DogActivity; kcalPerCup?: string } | null;
      if (saved?.activity && ["low", "normal", "active"].includes(saved.activity)) {
        setActivity(saved.activity);
      }
      if (typeof saved?.kcalPerCup === "string") setKcalPerCup(saved.kcalPerCup);
    } catch {
      // Private browsing or bad data: start fresh.
    }
  }, [petId]);

  function save(next: { activity: DogActivity; kcalPerCup: string }) {
    try {
      window.localStorage.setItem(storageKey(petId), JSON.stringify(next));
    } catch {
      // Not saved; the guide still works.
    }
  }

  const weightKg = latestWeight ? parseFloat(latestWeight.weightKg) : NaN;
  const plan = latestWeight
    ? dogNutritionPlan({
        weightKg,
        dob,
        sex,
        bodyCondition,
        activity,
      })
    : null;
  const weightIsOld =
    latestWeight &&
    Date.now() - new Date(latestWeight.recordedAt).getTime() > SIX_MONTHS_MS;
  const perCup = parseFloat(kcalPerCup);
  const hasPerCup = Number.isFinite(perCup) && perCup >= 100 && perCup <= 1000;
  const callLine = practicePhone
    ? `call ${practiceName} at ${practicePhone}`
    : `contact ${practiceName}`;

  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600">
        A starting point for how much to feed {petName}, figured from{" "}
        {petName}&apos;s weight, age and activity. If your veterinarian gave you
        a specific diet or feeding plan, follow that instead.
      </p>

      {/* Activity */}
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-gray-900">
          How active is {petName}?
        </legend>
        <div className="grid grid-cols-3 gap-2">
          {ACTIVITY_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={activity === option.value}
              onClick={() => {
                setActivity(option.value);
                save({ activity: option.value, kcalPerCup });
              }}
              className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                activity === option.value
                  ? "border-primary bg-primary/5 text-primary"
                  : "border-gray-200 text-gray-700 hover:border-gray-300"
              }`}
            >
              <span className="block font-medium">{option.label}</span>
              <span className="block text-xs text-gray-500">{option.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {!plan ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
          <p className="font-medium text-gray-900">
            We need a weight to figure out portions
          </p>
          <p className="mt-1">
            Once {petName} is weighed at a visit, the daily calories and cups
            show up here. Until then, use the feeding chart on the food bag
            and {callLine} with any questions.
          </p>
        </div>
      ) : (
        <>
          {/* Daily amount */}
          <section className="rounded-lg border border-primary/20 bg-primary/5 p-4">
            <h3 className="flex items-center gap-2 font-semibold text-gray-900">
              <Utensils className="h-4 w-4 text-primary" aria-hidden="true" />
              Daily food
            </h3>
            <p className="mt-2 text-2xl font-bold text-gray-900">
              {plan.dailyKcalLow === plan.dailyKcalHigh
                ? `About ${plan.dailyKcalLow}`
                : `${plan.dailyKcalLow}–${plan.dailyKcalHigh}`}{" "}
              <span className="text-base font-medium text-gray-600">
                calories a day
              </span>
            </p>
            {hasPerCup && (
              <p className="mt-1 text-lg font-semibold text-primary">
                {plan.dailyKcalLow === plan.dailyKcalHigh
                  ? `About ${cups(plan.dailyKcalLow, perCup)}`
                  : `${cups(plan.dailyKcalLow, perCup)} to ${cups(plan.dailyKcalHigh, perCup)}`}{" "}
                cups a day
              </p>
            )}
            <p className="mt-1 text-sm text-gray-600">
              Split into {plan.mealsPerDay}. Treats and chews: under{" "}
              {plan.treatKcalMax} calories a day (about 10%).
            </p>

            <label className="mt-4 block text-sm">
              <span className="font-medium text-gray-900">
                Calories per cup of {petName}&apos;s food
              </span>
              <span className="block text-xs text-gray-500">
                Printed on the bag as &quot;kcal/cup&quot;. Enter it to see cups.
              </span>
              <input
                type="number"
                inputMode="numeric"
                min={100}
                max={1000}
                placeholder="e.g. 380"
                value={kcalPerCup}
                onChange={(e) => {
                  setKcalPerCup(e.target.value);
                  save({ activity, kcalPerCup: e.target.value });
                }}
                className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </label>
          </section>

          {/* Weight goal */}
          <section className="rounded-lg border border-gray-200 p-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold text-gray-900">
              <Scale className="h-4 w-4 text-primary" aria-hidden="true" />
              Weight
            </h3>
            <p className="mt-2 text-gray-700">
              Based on {weightKg.toFixed(1)} kg ({kgToLb(weightKg).toFixed(1)} lb)
              {latestWeight ? `, weighed ${formatDate(latestWeight.recordedAt)}` : ""}
              {bodyCondition && plan.bodyConditionOf9 !== null
                ? ` and a body condition score of ${bodyCondition.score}/${bodyCondition.scale} (${formatDate(bodyCondition.recordedAt)})`
                : ""}
              .
            </p>
            {plan.goal === "lose" && (
              <p className="mt-2 rounded-lg bg-amber-50 p-3 text-amber-900">
                {petName} is carrying some extra weight. These calories aim for
                a slow, safe loss toward about{" "}
                {kgToLb(plan.targetWeightKg).toFixed(0)} lb. Weigh every 2–4
                weeks and aim for about 1–2% of body weight a week. Please{" "}
                {callLine} before starting a weight-loss plan.
              </p>
            )}
            {plan.goal === "gain" && (
              <p className="mt-2 rounded-lg bg-amber-50 p-3 text-amber-900">
                {petName} is on the thin side. These calories are for a healthy
                weight of about {kgToLb(plan.targetWeightKg).toFixed(0)} lb.
                Please {callLine} so we can check why before adding food.
              </p>
            )}
            {plan.goal === "maintain" && (
              <p className="mt-2 text-gray-700">
                You should be able to feel {petName}&apos;s ribs easily under a
                thin layer of fat and see a waist from above. If {petName} gains
                or loses weight, adjust by about 10% and check again in a few
                weeks.
              </p>
            )}
            {(plan.lifeStage === "young_puppy" || plan.lifeStage === "puppy") && (
              <p className="mt-2 text-gray-700">
                Puppies need a food labeled for growth (or &quot;all life
                stages&quot;). Large-breed puppies should eat a large-breed
                puppy food. Portions change fast as {petName} grows, so
                recheck after each weigh-in.
              </p>
            )}
            {plan.lifeStage === "senior" && (
              <p className="mt-2 text-gray-700">
                Older dogs often need fewer calories but good-quality protein
                to keep muscle. Tell us about any change in appetite, thirst or
                weight.
              </p>
            )}
            {weightIsOld && (
              <p className="mt-2 text-gray-500">
                This weight is more than six months old. A new weigh-in will
                make the guide more accurate.
              </p>
            )}
          </section>

          {/* Water */}
          <section className="rounded-lg border border-gray-200 p-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold text-gray-900">
              <Droplets className="h-4 w-4 text-primary" aria-hidden="true" />
              Water
            </h3>
            <p className="mt-2 text-gray-700">
              Fresh water all day. Most dogs drink about{" "}
              {Math.round(plan.waterMlPerDay / 29.57)} oz (
              {(plan.waterMlPerDay / 1000).toFixed(1)} liters) a day, more in hot
              weather or after exercise. A sudden big change in thirst is
              worth a call.
            </p>
          </section>
        </>
      )}

      {/* Allergies on file */}
      {allergies.length > 0 && (
        <section className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="font-semibold">
            Check labels for {petName}&apos;s allergies on file
          </p>
          <p className="mt-1">
            {allergies.map((a) => a.allergen).join(", ")}
          </p>
        </section>
      )}

      {/* Toxic foods */}
      <section className="rounded-lg border border-gray-200 p-4 text-sm">
        <h3 className="flex items-center gap-2 font-semibold text-gray-900">
          <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden="true" />
          Never feed
        </h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-700">
          {DOG_TOXIC_FOODS.map((food) => (
            <li key={food}>{food}</li>
          ))}
        </ul>
        <p className="mt-2 text-gray-700">
          If {petName} eats any of these, {callLine} or the ASPCA Animal Poison
          Control Center at (888) 426-4435 right away.
        </p>
      </section>

      <p className="text-xs text-gray-400">
        Estimates use the standard resting energy formula and AAHA 2021
        nutrition guideline factors. Every dog is different; adjust with your
        veterinarian&apos;s advice.
      </p>
    </div>
  );
}
