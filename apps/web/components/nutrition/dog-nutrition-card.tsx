"use client";

import { useEffect, useRef, useState } from "react";
import {
  foodPhotoFileName,
  shrinkFoodPhoto,
} from "@/lib/nutrition/food-label-photo";
import {
  labelKcalForType,
  type FoodLabelReading,
} from "@/lib/nutrition/food-label-shared";
import {
  AlertTriangle,
  Camera,
  Droplets,
  Leaf,
  Scale,
  TrendingDown,
  TrendingUp,
  Utensils,
} from "lucide-react";
import {
  DOG_FOOD_TYPES,
  DOG_TOXIC_FOODS,
  FOOD_THERAPY,
  TYPICAL_CAN_KCAL,
  dogNutritionPlan,
  estimatedIdealWeightKg,
  foodMatchesAllergy,
  foodTherapyPortions,
  formatPortion,
  gramsToOz,
  kgToLb,
  weightChangePlan,
  weightLossDailyKcal,
  type DogActivity,
  type DogFoodType,
  type DogFoodTypeInfo,
  type FoodEnergetic,
  type WeightDirection,
} from "@/lib/nutrition/dog-nutrition";

export type OwnerFoodPhoto = {
  id: string;
  fileName: string;
  fileUrl: string;
  createdAt: string | Date;
  /** True when the owner sent it in the portal. */
  fromOwner: boolean;
};

type Props = {
  petId: string;
  /** Reads a new photo (base64 JPEG) or a saved food photo (file id). */
  readPhoto: (input: { imageBase64?: string; fileId?: string }) => Promise<FoodLabelReading>;
  /** Saves a newly taken photo to the record. Returns false if it failed. */
  savePhoto?: (file: File) => Promise<boolean>;
  /** Food photos already on the record (owner-sent or clinic-taken). */
  savedPhotos?: OwnerFoodPhoto[];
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

/** "auto" follows the body condition score until the owner picks. */
type WeightChoice = "auto" | "none" | WeightDirection;

type Saved = {
  activity: DogActivity;
  foodType: DogFoodType;
  labelKcal: string;
  energetic: FoodEnergetic;
  weightPlan: WeightChoice;
  goalLb: string;
};

const DEFAULTS: Saved = {
  activity: "normal",
  foodType: "dry",
  labelKcal: "",
  energetic: "neutral",
  weightPlan: "auto",
  goalLb: "",
};

const ACTIVITY_OPTIONS: { value: DogActivity; label: string; hint: string }[] = [
  { value: "low", label: "Calm", hint: "Short walks, sleeps a lot" },
  { value: "normal", label: "Typical", hint: "Daily walks and play" },
  { value: "active", label: "Very active", hint: "Runs, hikes, sports" },
];

const FOOD_TYPE_ORDER: DogFoodType[] = [
  "dry",
  "canned",
  "mix",
  "fresh",
  "raw",
  "home_cooked",
];

const ENERGETIC_ORDER: FoodEnergetic[] = ["warming", "neutral", "cooling"];

const WEIGHT_OPTIONS: { value: "none" | WeightDirection; label: string }[] = [
  { value: "none", label: "Keep weight" },
  { value: "lose", label: "Lose weight" },
  { value: "gain", label: "Gain weight" },
];

const SIX_MONTHS_MS = 183 * 24 * 60 * 60 * 1000;
const LB_PER_KG = 2.20462;

function storageKey(petId: string) {
  return `nutrition-guide:${petId}`;
}

function choiceClass(selected: boolean) {
  return `rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
    selected
      ? "border-primary bg-primary/5 text-primary"
      : "border-gray-200 text-gray-700 hover:border-gray-300"
  }`;
}

function portionText(
  kcalLow: number,
  kcalHigh: number,
  unitKcal: number,
  unit: DogFoodTypeInfo["unit"],
) {
  const low = formatPortion(kcalLow / unitKcal, unit);
  const high = formatPortion(kcalHigh / unitKcal, unit);
  if (low === high) return `about ${low}`;
  return `${low.replace(/ \S+$/, "")} to ${high}`;
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function readSaved(raw: string | null): Saved {
  const saved = JSON.parse(raw ?? "null") as Partial<Saved> | null;
  if (!saved || typeof saved !== "object") return DEFAULTS;
  return {
    activity: ["low", "normal", "active"].includes(saved.activity as string)
      ? (saved.activity as DogActivity)
      : DEFAULTS.activity,
    foodType:
      saved.foodType && saved.foodType in DOG_FOOD_TYPES
        ? saved.foodType
        : DEFAULTS.foodType,
    labelKcal: typeof saved.labelKcal === "string" ? saved.labelKcal : "",
    energetic:
      saved.energetic && saved.energetic in FOOD_THERAPY
        ? saved.energetic
        : DEFAULTS.energetic,
    weightPlan: ["auto", "none", "lose", "gain"].includes(
      saved.weightPlan as string,
    )
      ? (saved.weightPlan as WeightChoice)
      : DEFAULTS.weightPlan,
    goalLb: typeof saved.goalLb === "string" ? saved.goalLb : "",
  };
}

export function DogNutritionCard({
  petId,
  readPhoto,
  savePhoto,
  savedPhotos = [],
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
  const [state, setState] = useState<Saved>(DEFAULTS);
  const [labelReading, setLabelReading] = useState<FoodLabelReading | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);
  const [labelBusy, setLabelBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [readingFileId, setReadingFileId] = useState<string | null>(null);

  // Remember the owner's answers on this device.
  useEffect(() => {
    try {
      setState(readSaved(window.localStorage.getItem(storageKey(petId))));
    } catch {
      // Private browsing or bad data: start fresh.
    }
  }, [petId]);

  function update(patch: Partial<Saved>) {
    setState((current) => {
      const next = { ...current, ...patch };
      try {
        window.localStorage.setItem(storageKey(petId), JSON.stringify(next));
      } catch {
        // Not saved; the guide still works.
      }
      return next;
    });
  }

  function applyReading(reading: FoodLabelReading) {
    if (!reading.readable) {
      setLabelError(
        reading.retakeTip ||
          "We couldn't see any food in that photo. Try again closer up, or type the calories in.",
      );
      return;
    }
    setLabelReading(reading);
    const value = labelKcalForType(reading);
    const keepMix = state.foodType === "mix" && reading.foodType === "dry";
    if (reading.foodType !== "unknown") {
      update({
        foodType: keepMix ? "mix" : reading.foodType,
        labelKcal: value !== null ? String(value) : "",
      });
    }
  }

  function readError(e: unknown) {
    setLabelError(
      e instanceof Error && e.message
        ? e.message
        : "We couldn't read that photo. Try again, or type the calories in.",
    );
  }

  async function onLabelPhoto(file: File | undefined) {
    if (!file) return;
    setLabelBusy(true);
    setLabelError(null);
    setLabelReading(null);
    setSavedNote(null);
    try {
      const photo = await shrinkFoodPhoto(file, foodPhotoFileName(petName));
      const [reading, saved] = await Promise.all([
        readPhoto({ imageBase64: photo.base64 }),
        savePhoto ? savePhoto(photo.file).catch(() => false) : Promise.resolve(null),
      ]);
      if (saved === true) setSavedNote("Photo saved to the patient's Documents.");
      if (saved === false) setSavedNote("The photo was read but could not be saved to the record.");
      applyReading(reading);
    } catch (e) {
      readError(e);
    } finally {
      setLabelBusy(false);
      if (photoInput.current) photoInput.current.value = "";
    }
  }

  async function onReadSaved(fileId: string) {
    setReadingFileId(fileId);
    setLabelError(null);
    setLabelReading(null);
    setSavedNote(null);
    try {
      applyReading(await readPhoto({ fileId }));
    } catch (e) {
      readError(e);
    } finally {
      setReadingFileId(null);
    }
  }

  const weightKg = latestWeight ? parseFloat(latestWeight.weightKg) : NaN;
  const base = { dob, sex, activity: state.activity };
  // With the body condition score: life stage, score and suggested goal.
  const plan = latestWeight
    ? dogNutritionPlan({ ...base, weightKg, bodyCondition })
    : null;
  // Plain maintenance at today's weight, for "Keep weight".
  const keepPlan = latestWeight
    ? dogNutritionPlan({ ...base, weightKg, bodyCondition: null })
    : null;
  const growing =
    plan?.lifeStage === "young_puppy" || plan?.lifeStage === "puppy";
  const weightIsOld =
    latestWeight &&
    Date.now() - new Date(latestWeight.recordedAt).getTime() > SIX_MONTHS_MS;
  const callLine = practicePhone
    ? `call ${practiceName} at ${practicePhone}`
    : `contact ${practiceName}`;
  const allergens = allergies.map((a) => a.allergen);

  // ---- Weight plan (adults only) ------------------------------------------
  const suggested: WeightDirection | null =
    plan && plan.goal !== "maintain" ? plan.goal : null;
  const direction: WeightDirection | null =
    !plan || growing
      ? null
      : state.weightPlan === "auto"
        ? suggested
        : state.weightPlan === "none"
          ? null
          : state.weightPlan;
  const bcsGoalKg = plan
    ? estimatedIdealWeightKg(weightKg, plan.bodyConditionOf9)
    : null;
  const defaultGoalKg =
    direction && bcsGoalKg !== null && suggested === direction
      ? bcsGoalKg
      : direction === "gain"
        ? weightKg * 1.1
        : weightKg * 0.9;
  const typedGoalLb = parseFloat(state.goalLb);
  const goalKg =
    Number.isFinite(typedGoalLb) && typedGoalLb > 0
      ? typedGoalLb / LB_PER_KG
      : defaultGoalKg;
  const changePlan = direction
    ? weightChangePlan(weightKg, goalKg, direction)
    : null;
  const gainPlan =
    changePlan?.direction === "gain"
      ? dogNutritionPlan({ ...base, weightKg: changePlan.goalKg, bodyCondition: null })
      : null;

  // ---- Daily calories -----------------------------------------------------
  let dailyLow = keepPlan?.dailyKcalLow ?? 0;
  let dailyHigh = keepPlan?.dailyKcalHigh ?? 0;
  if (changePlan?.direction === "lose") {
    dailyLow = dailyHigh = weightLossDailyKcal(changePlan.goalKg);
  } else if (gainPlan) {
    dailyLow = gainPlan.dailyKcalLow;
    dailyHigh = gainPlan.dailyKcalHigh;
  }
  const treatMax = Math.round((dailyHigh * 0.1) / 10) * 10;

  // ---- Food type and portion ----------------------------------------------
  const food = DOG_FOOD_TYPES[state.foodType];
  const labelValue = parseFloat(state.labelKcal);
  const hasLabel =
    Number.isFinite(labelValue) &&
    labelValue >= food.minKcalPerUnit &&
    labelValue <= food.maxKcalPerUnit;
  const perUnit = hasLabel ? labelValue : food.typicalKcalPerUnit;
  const portionLine =
    state.foodType === "mix"
      ? `${capitalize(portionText(dailyLow / 2, dailyHigh / 2, perUnit, "cup"))} of kibble + ${portionText(
          dailyLow / 2,
          dailyHigh / 2,
          TYPICAL_CAN_KCAL,
          "can",
        )} of canned a day`
      : `${capitalize(portionText(dailyLow, dailyHigh, perUnit, food.unit))} a day`;

  // ---- Food therapy --------------------------------------------------------
  const therapy = FOOD_THERAPY[state.energetic];
  const bowl = plan ? foodTherapyPortions((dailyLow + dailyHigh) / 2) : null;
  const perMeal = plan?.mealsPerDay === "2 meals" ? "half" : "a third";

  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600">
        Feeding guide for {petName}, figured from the chart&apos;s latest
        weight, body condition score, age and allergies, plus the activity
        and food you pick here. Numbers are starting estimates to adjust at
        recheck; the wording below is written so it can be shared with the
        owner.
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
              aria-pressed={state.activity === option.value}
              onClick={() => update({ activity: option.value })}
              className={choiceClass(state.activity === option.value)}
            >
              <span className="block font-medium">{option.label}</span>
              <span className="block text-xs text-gray-500">{option.hint}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {/* Food type */}
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-gray-900">
          What does {petName} eat?
        </legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FOOD_TYPE_ORDER.map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={state.foodType === type}
              onClick={() => update({ foodType: type, labelKcal: "" })}
              className={choiceClass(state.foodType === type)}
            >
              <span className="block font-medium">
                {DOG_FOOD_TYPES[type].label}
              </span>
              <span className="block text-xs text-gray-500">
                {DOG_FOOD_TYPES[type].hint}
              </span>
            </button>
          ))}
        </div>
        <div className="mt-3 rounded-lg border border-dashed border-primary/40 p-3 text-sm">
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void onLabelPhoto(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={labelBusy}
            onClick={() => photoInput.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 font-medium text-white transition-colors hover:bg-primary/90 disabled:cursor-wait disabled:opacity-70"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            {labelBusy ? "Looking at the photo..." : "Take a photo of the food"}
          </button>
          <p className="mt-1 text-xs text-gray-500">
            On a house call, photograph the package where it says
            &quot;Calorie Content&quot; (kcal), or, for food without a label,
            the food in {petName}&apos;s bowl from above. The food type and
            calories fill in below{savePhoto ? ", and the photo is saved to the patient's Documents" : ""}.
          </p>
          {savedNote && <p className="mt-1 text-xs text-gray-600">{savedNote}</p>}
          {savedPhotos.length > 0 && (
            <div className="mt-3">
              <p className="font-medium text-gray-900">
                Food photos on the record
              </p>
              <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {savedPhotos.map((photo) => (
                  <li
                    key={photo.id}
                    className="overflow-hidden rounded-lg border border-gray-200 bg-white"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.fileUrl}
                      alt={photo.fileName}
                      className="h-24 w-full object-cover"
                    />
                    <div className="p-2 text-xs">
                      <p className="text-gray-600">
                        {photo.fromOwner ? "From owner" : "Clinic"} ·{" "}
                        {formatDate(photo.createdAt)}
                      </p>
                      <button
                        type="button"
                        disabled={readingFileId !== null || labelBusy}
                        onClick={() => void onReadSaved(photo.id)}
                        className="mt-1 font-medium text-primary hover:underline disabled:opacity-60"
                      >
                        {readingFileId === photo.id ? "Reading..." : "Read this photo"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {labelError && (
            <p role="alert" className="mt-2 text-red-700">
              {labelError}
            </p>
          )}
          {labelReading && (
            <LabelReadingSummary
              reading={labelReading}
              petName={petName}
              allergens={allergies.map((a) => a.allergen)}
              dailyKcal={plan ? Math.round((dailyLow + dailyHigh) / 2) : null}
            />
          )}
        </div>
      </fieldset>

      {!plan ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
          <p className="font-medium text-gray-900">
            We need a weight to figure out portions
          </p>
          <p className="mt-1">
            Once {petName} is weighed at a visit, the daily calories and
            portions show up here. Until then, use the feeding chart on the
            food package and {callLine} with any questions.
          </p>
        </div>
      ) : (
        <>
          {/* Daily amount */}
          <section className="rounded-lg border border-primary/20 bg-primary/5 p-4">
            <h3 className="flex flex-wrap items-center gap-2 font-semibold text-gray-900">
              <Utensils className="h-4 w-4 text-primary" aria-hidden="true" />
              Daily food
              {changePlan && (
                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                  {changePlan.direction === "lose"
                    ? "Weight-loss plan"
                    : "Weight-gain plan"}
                </span>
              )}
            </h3>
            <p className="mt-2 text-2xl font-bold text-gray-900">
              {dailyLow === dailyHigh
                ? `About ${dailyLow}`
                : `${dailyLow}–${dailyHigh}`}{" "}
              <span className="text-base font-medium text-gray-600">
                calories a day
              </span>
            </p>
            <p className="mt-1 text-lg font-semibold text-primary">
              {state.foodType === "home_cooked" && bowl
                ? `About ${Math.round(gramsToOz(bowl.totalGrams))} oz of cooked food a day (see the food therapy bowl below)`
                : portionLine}
            </p>
            <p className="mt-1 text-sm text-gray-600">
              Split into {plan.mealsPerDay}. Treats and chews: under{" "}
              {treatMax} calories a day (about 10%).
            </p>

            {state.foodType !== "home_cooked" && (
              <label className="mt-4 block text-sm">
                <span className="font-medium text-gray-900">
                  Calories on the{" "}
                  {state.foodType === "mix" ? "kibble" : "food"} label
                </span>
                <span className="block text-xs text-gray-500">
                  {hasLabel
                    ? `Using your ${perUnit} ${food.labelUnit}.`
                    : `Look for "${food.labelUnit}" on the package. Until you enter it, we use a typical ${food.typicalKcalPerUnit} ${food.labelUnit}.`}
                  {state.foodType === "mix" &&
                    ` The canned half uses a typical ${TYPICAL_CAN_KCAL} kcal per 13 oz can.`}
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={food.minKcalPerUnit}
                  max={food.maxKcalPerUnit}
                  placeholder={`e.g. ${food.typicalKcalPerUnit}`}
                  value={state.labelKcal}
                  onChange={(e) => update({ labelKcal: e.target.value })}
                  className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>
            )}
          </section>

          {/* Weight */}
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
            {suggested === "lose" && (
              <p className="mt-2 text-amber-900">
                The body condition score shows {petName} is carrying some
                extra weight.
              </p>
            )}
            {suggested === "gain" && (
              <p className="mt-2 text-amber-900">
                The body condition score shows {petName} is on the thin side.
              </p>
            )}
            {growing ? (
              <p className="mt-2 text-gray-700">
                Puppies need a food labeled for growth (or &quot;all life
                stages&quot;). Large-breed puppies should eat a large-breed
                puppy food. Portions change fast as {petName} grows, so
                recheck after each weigh-in. Puppies don&apos;t diet: talk to
                your veterinarian about any weight worry.
              </p>
            ) : (
              <fieldset className="mt-3">
                <legend className="mb-2 font-medium text-gray-900">
                  Weight plan
                </legend>
                <div className="grid grid-cols-3 gap-2">
                  {WEIGHT_OPTIONS.map((option) => {
                    const selected = (direction ?? "none") === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          update({ weightPlan: option.value, goalLb: "" })
                        }
                        className={choiceClass(selected)}
                      >
                        <span className="block font-medium">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            {!growing && !direction && (
              <p className="mt-2 text-gray-700">
                You should be able to feel {petName}&apos;s ribs easily under a
                thin layer of fat and see a waist from above. If {petName} gains
                or loses weight, adjust by about 10% and check again in a few
                weeks.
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

          {/* Weight plan details */}
          {direction && (
            <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 text-sm">
              <h3 className="flex items-center gap-2 font-semibold text-gray-900">
                {direction === "lose" ? (
                  <TrendingDown className="h-4 w-4 text-amber-700" aria-hidden="true" />
                ) : (
                  <TrendingUp className="h-4 w-4 text-amber-700" aria-hidden="true" />
                )}
                {direction === "lose" ? "Weight-loss plan" : "Weight-gain plan"}
              </h3>
              <label className="mt-3 block">
                <span className="font-medium text-gray-900">Goal weight (lb)</span>
                <span className="block text-xs text-gray-500">
                  {bcsGoalKg !== null && suggested === direction
                    ? `Estimated healthy weight from the body condition score: about ${kgToLb(bcsGoalKg).toFixed(0)} lb.`
                    : `Ask us for a healthy goal weight. We start with 10% ${direction === "lose" ? "below" : "above"} today's weight.`}
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={1}
                  placeholder={kgToLb(defaultGoalKg).toFixed(0)}
                  value={state.goalLb}
                  onChange={(e) => update({ goalLb: e.target.value })}
                  className="mt-1 w-32 rounded-lg border border-gray-300 px-3 py-2 text-base focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                />
              </label>

              {!changePlan ? (
                <p className="mt-3 text-gray-700">
                  Enter a goal weight {direction === "lose" ? "below" : "above"}{" "}
                  {petName}&apos;s current {kgToLb(weightKg).toFixed(0)} lb to
                  see the plan.
                </p>
              ) : (
                <>
                  <p className="mt-3 text-gray-800">
                    Feed{" "}
                    <strong>
                      {dailyLow === dailyHigh
                        ? `about ${dailyLow}`
                        : `${dailyLow}–${dailyHigh}`}{" "}
                      calories a day
                    </strong>{" "}
                    (already used above) and aim to {direction} about 1% of
                    body weight a week. Reaching{" "}
                    {kgToLb(changePlan.goalKg).toFixed(0)} lb takes about{" "}
                    {changePlan.weeks} weeks.
                  </p>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-amber-200 text-gray-500">
                          <th className="pb-1 font-medium">Weigh-in</th>
                          <th className="pb-1 font-medium">Target</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-amber-100">
                        {changePlan.checkIns.map((c) => (
                          <tr key={c.week}>
                            <td className="py-1 text-gray-700">Week {c.week}</td>
                            <td className="py-1 font-medium text-gray-900">
                              {kgToLb(c.targetKg).toFixed(1)} lb
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {direction === "lose" ? (
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-gray-700">
                      <li>
                        Measure every meal with a kitchen scale or a level
                        measuring cup.
                      </li>
                      <li>
                        Count treats in the {treatMax}-calorie budget. Plain
                        green beans, carrot or cucumber slices make good
                        low-calorie treats.
                      </li>
                      <li>
                        Add 10 to 15 minutes of walking a day, building up
                        slowly.
                      </li>
                      <li>
                        If {petName} isn&apos;t losing after 4 weeks, or loses
                        faster than 2% a week, {callLine} and we&apos;ll adjust
                        the plan.
                      </li>
                    </ul>
                  ) : (
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-gray-700">
                      <li>
                        Raise the amount slowly, about 10% more every few days,
                        to avoid an upset stomach.
                      </li>
                      <li>
                        Add a third meal if {petName} can&apos;t finish bigger
                        portions.
                      </li>
                      <li>
                        Choose a food with good-quality protein; a spoon of
                        warm, wet or home-cooked food on top can help a picky
                        eater.
                      </li>
                      <li>
                        If {petName} isn&apos;t gaining after 4 weeks, or eats
                        well but keeps losing, {callLine}.
                      </li>
                    </ul>
                  )}
                  <p className="mt-3 font-medium text-amber-900">
                    {direction === "lose"
                      ? `Please ${callLine} before starting, so the plan fits ${petName}'s health.`
                      : `Weight loss can be a sign of illness, so please ${callLine} before starting a weight-gain plan.`}
                  </p>
                </>
              )}
            </section>
          )}

          {/* Food therapy */}
          <section className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 text-sm">
            <h3 className="flex items-center gap-2 font-semibold text-gray-900">
              <Leaf className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              Food therapy
            </h3>
            <p className="mt-2 text-gray-700">
              Holistic (Traditional Chinese Veterinary Medicine) food therapy
              picks foods by their warming or cooling nature to suit the dog.
              Pick what sounds most like {petName}; your veterinarian can tell
              you which fits best.
            </p>
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              {ENERGETIC_ORDER.map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={state.energetic === key}
                  onClick={() => update({ energetic: key })}
                  className={choiceClass(state.energetic === key)}
                >
                  <span className="block font-medium">
                    {FOOD_THERAPY[key].label}
                  </span>
                  <span className="block text-xs text-gray-500">
                    For dogs that {FOOD_THERAPY[key].forDogsThat}
                  </span>
                </button>
              ))}
            </div>

            {bowl && (
              <div className="mt-4">
                <p className="font-medium text-gray-900">
                  {state.foodType === "home_cooked"
                    ? `${petName}'s daily bowl`
                    : `If you cook for ${petName}, a day's bowl`}{" "}
                  (about {Math.round(gramsToOz(bowl.totalGrams))} oz, {perMeal}{" "}
                  per meal)
                </p>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    {
                      title: "Protein (half)",
                      grams: bowl.proteinGrams,
                      foods: therapy.proteins,
                      note: "Lean, cooked",
                    },
                    {
                      title: "Vegetables (a quarter)",
                      grams: bowl.vegetableGrams,
                      foods: therapy.vegetables,
                      note: "Cooked or finely chopped",
                    },
                    {
                      title: "Grains or starch (a quarter)",
                      grams: bowl.grainGrams,
                      foods: therapy.grains,
                      note: "Well cooked",
                    },
                  ].map((part) => (
                    <div
                      key={part.title}
                      className="rounded-lg border border-emerald-100 bg-white p-3"
                    >
                      <p className="font-medium text-gray-900">{part.title}</p>
                      <p className="text-emerald-800">
                        {part.grams} g ({Math.round(gramsToOz(part.grams))} oz) a
                        day
                      </p>
                      <ul className="mt-1 space-y-0.5 text-gray-700">
                        {part.foods.map((f) => {
                          const allergic = foodMatchesAllergy(f, allergens);
                          return (
                            <li key={f} className={allergic ? "text-red-700" : undefined}>
                              {allergic ? (
                                <>
                                  <span className="line-through">{f}</span>{" "}
                                  (allergy, skip)
                                </>
                              ) : (
                                f
                              )}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="mt-1 text-xs text-gray-500">{part.note}</p>
                    </div>
                  ))}
                </div>
                {state.foodType !== "home_cooked" && (
                  <p className="mt-2 text-gray-700">
                    Not cooking? Use these foods as a topper: swap up to 10% of{" "}
                    {petName}&apos;s daily calories (about{" "}
                    {Math.max(5, Math.round((dailyHigh * 0.1) / 1.7 / 5) * 5)} g
                    of the cooked protein) and feed a little less of the
                    regular food.
                  </p>
                )}
                <p className="mt-2 rounded-lg bg-white p-3 text-gray-700">
                  Home-cooked meals need a vitamin and mineral supplement and a
                  calcium source to be complete. Before feeding them long-term
                  {growing ? " (and always for puppies)" : ""}, ask your
                  veterinarian for a balanced recipe.
                </p>
              </div>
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
              weather or after exercise. Wet, fresh and home-cooked foods add
              water too. A sudden big change in thirst is worth a call.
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
          <p className="mt-1">{allergens.join(", ")}</p>
        </section>
      )}

      {/* Toxic foods */}
      <section className="rounded-lg border border-gray-200 p-4 text-sm">
        <h3 className="flex items-center gap-2 font-semibold text-gray-900">
          <AlertTriangle className="h-4 w-4 text-red-600" aria-hidden="true" />
          Never feed
        </h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-gray-700">
          {DOG_TOXIC_FOODS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-2 text-gray-700">
          If {petName} eats any of these, {callLine} or the ASPCA Animal Poison
          Control Center at (888) 426-4435 right away.
        </p>
      </section>

      <p className="text-xs text-gray-400">
        Calories use the standard resting energy formula and AAHA 2021
        nutrition guideline factors. Food therapy groupings follow common
        holistic (TCVM) teaching, which varies between sources. Every dog is
        different; adjust with your veterinarian&apos;s advice.
      </p>
    </div>
  );
}

const FOOD_TYPE_WORDS: Record<FoodLabelReading["foodType"], string> = {
  dry: "Dry kibble",
  canned: "Canned / wet",
  fresh: "Fresh / gently cooked",
  raw: "Raw",
  home_cooked: "Home-cooked",
  unknown: "Food type not clear",
};

function matchesAllergy(food: string, allergens: string[]) {
  const f = food.toLowerCase();
  return allergens.some((allergen) => {
    const a = allergen.toLowerCase().trim();
    return a.length > 2 && (f.includes(a) || a.includes(f));
  });
}

function LabelReadingSummary({
  reading,
  petName,
  allergens,
  dailyKcal,
}: {
  reading: FoodLabelReading;
  petName: string;
  allergens: string[];
  dailyKcal: number | null;
}) {
  const value = labelKcalForType(reading);
  const unit =
    reading.foodType === "dry"
      ? "kcal/cup"
      : reading.foodType === "canned"
        ? "kcal/can"
        : "kcal/oz";
  const foods =
    reading.source === "bowl"
      ? reading.items.map((item) => item.name)
      : reading.ingredients;
  const allergyHits = foods.filter((food) => matchesAllergy(food, allergens));
  const name = [reading.brand, reading.productName].filter(Boolean).join(" ");
  const share =
    reading.bowlKcal && dailyKcal
      ? Math.round((reading.bowlKcal / dailyKcal) * 100)
      : null;

  return (
    <div className="mt-3 rounded-lg bg-primary/5 p-3">
      {reading.source === "label" ? (
        <>
          <p className="font-medium text-gray-900">
            Read from the label{name ? `: ${name}` : ""}
          </p>
          <p className="text-gray-700">
            {[
              FOOD_TYPE_WORDS[reading.foodType],
              value !== null ? `${value} ${unit}` : null,
              reading.lifeStage || null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {value === null && (
            <p className="mt-1 text-amber-800">
              We couldn&apos;t find the calories.{" "}
              {reading.retakeTip ||
                "Take a photo of the Calorie Content line, or type it in below."}
            </p>
          )}
          {reading.kcalPerKg && reading.foodType === "dry" && value === null && (
            <p className="mt-1 text-gray-600">
              The label shows {reading.kcalPerKg} kcal/kg, but cups need the
              kcal/cup number.
            </p>
          )}
        </>
      ) : (
        <>
          <p className="font-medium text-gray-900">
            What we see in the bowl: {FOOD_TYPE_WORDS[reading.foodType]}
          </p>
          {reading.items.length > 0 && (
            <ul className="mt-1 space-y-0.5 text-gray-700">
              {reading.items.map((item, index) => (
                <li key={`${item.name}-${index}`}>
                  {item.name}
                  {item.grams ? ` · about ${item.grams} g` : ""}
                  {item.kcal ? ` · ${item.kcal} kcal` : ""}
                </li>
              ))}
            </ul>
          )}
          {reading.bowlKcal && (
            <p className="mt-1 font-medium text-gray-900">
              This bowl: roughly {reading.bowlKcal} calories
              {share !== null
                ? `, about ${share}% of ${petName}'s ${dailyKcal} a day`
                : ""}
              .
            </p>
          )}
          {value !== null && (
            <p className="text-gray-700">
              Estimated {value} kcal/oz, filled in below.
            </p>
          )}
          <p className="mt-1 text-xs text-gray-500">
            Portions from a photo are a rough guess ({reading.confidence}{" "}
            confidence). A kitchen scale is more accurate.
          </p>
        </>
      )}
      {reading.hazards.length > 0 && (
        <p className="mt-1 font-medium text-red-700">
          Not safe for dogs: {reading.hazards.join(", ")}. Remove it, and if{" "}
          {petName} already ate some, call us or poison control.
        </p>
      )}
      {allergyHits.length > 0 && (
        <p className="mt-1 font-medium text-red-700">
          This food has {allergyHits.join(", ")}, which matches {petName}
          &apos;s allergies on file.
        </p>
      )}
      <p className="mt-1 text-xs text-gray-500">
        Check it looks right. You can change anything below.
      </p>
    </div>
  );
}
