/**
 * Owner-facing daily feeding guide for dogs.
 *
 * Starting estimates only, from the standard resting energy requirement
 * (RER = 70 x kg^0.75) and the life-stage factors in the 2021 AAHA Nutrition
 * and Weight Management Guidelines (Box 1). Every dog differs, so the guide
 * tells owners to adjust by weight and body shape and to follow any feeding
 * plan their veterinarian gave them.
 */

export type DogActivity = "low" | "normal" | "active";

export type DogLifeStage =
  | "young_puppy" // under 4 months
  | "puppy" // 4 to 12 months
  | "adult"
  | "senior"; // 7 years and older

export type DogWeightGoal = "maintain" | "lose" | "gain";

export type DogBodyCondition = {
  score: number;
  scale: number; // 5 or 9
};

export type DogNutritionInput = {
  /** Most recent weight in kilograms. */
  weightKg: number;
  /** Date of birth, YYYY-MM-DD or a Date. Unknown is treated as adult. */
  dob: string | Date | null;
  sex: "male" | "female" | "male_neutered" | "female_spayed" | null;
  bodyCondition: DogBodyCondition | null;
  activity: DogActivity;
  now?: Date;
};

export type DogNutritionPlan = {
  lifeStage: DogLifeStage;
  ageMonths: number | null;
  goal: DogWeightGoal;
  /** Body condition on the 9-point scale, when known. */
  bodyConditionOf9: number | null;
  /** Weight the calories are figured for (estimated ideal weight when off target). */
  targetWeightKg: number;
  restingKcal: number;
  dailyKcalLow: number;
  dailyKcalHigh: number;
  /** Treats and chews should stay under this many calories a day. */
  treatKcalMax: number;
  mealsPerDay: string;
  waterMlPerDay: number;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function dogAgeMonths(
  dob: string | Date | null,
  now: Date = new Date(),
): number | null {
  if (!dob) return null;
  const birth =
    typeof dob === "string" ? new Date(`${dob.slice(0, 10)}T00:00:00Z`) : dob;
  if (Number.isNaN(birth.getTime())) return null;
  const days = (now.getTime() - birth.getTime()) / MS_PER_DAY;
  if (days < 0) return null;
  return days / 30.4375;
}

export function dogLifeStage(ageMonths: number | null): DogLifeStage {
  if (ageMonths === null) return "adult";
  if (ageMonths < 4) return "young_puppy";
  if (ageMonths < 12) return "puppy";
  if (ageMonths >= 84) return "senior";
  return "adult";
}

/** Converts a 5-point score to the 9-point scale (3/5 is ideal, like 5/9). */
export function bodyConditionOn9(bc: DogBodyCondition | null): number | null {
  if (!bc || !Number.isFinite(bc.score)) return null;
  if (bc.scale === 5) {
    if (bc.score < 1 || bc.score > 5) return null;
    return (bc.score - 1) * 2 + 1;
  }
  if (bc.scale === 9) {
    if (bc.score < 1 || bc.score > 9) return null;
    return bc.score;
  }
  return null;
}

export function restingEnergyKcal(weightKg: number): number {
  return 70 * Math.pow(weightKg, 0.75);
}

/** Round calories to the nearest 10 so the guide doesn't look falsely exact. */
function round10(value: number): number {
  return Math.round(value / 10) * 10;
}

/**
 * Builds the feeding guide, or null when there is no usable weight.
 */
export function dogNutritionPlan(
  input: DogNutritionInput,
): DogNutritionPlan | null {
  const { weightKg } = input;
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 120) {
    return null;
  }

  const ageMonths = dogAgeMonths(input.dob, input.now);
  const lifeStage = dogLifeStage(ageMonths);
  const bcs9 = bodyConditionOn9(input.bodyCondition);
  const growing = lifeStage === "young_puppy" || lifeStage === "puppy";

  // Weight goal from body condition (4-5/9 is ideal). Growing puppies are
  // never put on a weight-loss or weight-gain plan here: that is the
  // veterinarian's call.
  let goal: DogWeightGoal = "maintain";
  let targetWeightKg = weightKg;
  if (!growing && bcs9 !== null) {
    if (bcs9 >= 6) {
      goal = "lose";
      // Each point above 5/9 is roughly 10% over ideal weight.
      targetWeightKg = weightKg / (1 + 0.1 * (bcs9 - 5));
    } else if (bcs9 <= 3) {
      goal = "gain";
      // Each point below 4/9 is roughly 10% under ideal weight.
      targetWeightKg = weightKg / (1 - 0.1 * (4 - bcs9));
    }
  }

  const rer = restingEnergyKcal(targetWeightKg);
  const neutered =
    input.sex === "male_neutered" || input.sex === "female_spayed";

  let factorLow: number;
  let factorHigh: number;
  if (lifeStage === "young_puppy") {
    factorLow = factorHigh = 3.0;
  } else if (lifeStage === "puppy") {
    factorLow = factorHigh = 2.0;
  } else if (goal === "lose") {
    factorLow = factorHigh = 1.0;
  } else if (input.activity === "low") {
    // AAHA: inactive or obesity-prone adults.
    factorLow = 1.2;
    factorHigh = 1.4;
  } else if (input.activity === "active") {
    // Light work / very active dogs.
    factorLow = neutered ? 1.6 : 1.8;
    factorHigh = 2.0;
  } else if (neutered) {
    factorLow = 1.4;
    factorHigh = 1.6;
  } else {
    factorLow = 1.6;
    factorHigh = 1.8;
  }

  // Seniors tend to need less unless very active.
  if (lifeStage === "senior" && goal !== "lose" && input.activity !== "active") {
    factorLow = Math.min(factorLow, 1.2);
    factorHigh = Math.min(factorHigh, 1.4);
  }

  const dailyKcalLow = round10(rer * factorLow);
  const dailyKcalHigh = round10(rer * factorHigh);

  let mealsPerDay = "2 meals";
  if (ageMonths !== null && ageMonths < 6) mealsPerDay = "3 to 4 small meals";
  else if (growing) mealsPerDay = "2 to 3 meals";

  return {
    lifeStage,
    ageMonths,
    goal,
    bodyConditionOf9: bcs9,
    targetWeightKg,
    restingKcal: Math.round(rer),
    dailyKcalLow,
    dailyKcalHigh,
    treatKcalMax: round10(dailyKcalHigh * 0.1),
    mealsPerDay,
    // About 1 ounce per pound (60 ml/kg) of body weight a day.
    waterMlPerDay: Math.round((weightKg * 60) / 10) * 10,
  };
}

/** Foods that are dangerous for dogs, shown to every owner. */
export const DOG_TOXIC_FOODS: readonly string[] = [
  "Chocolate, coffee and caffeine",
  "Grapes, raisins and currants",
  "Onions, garlic, leeks and chives",
  "Xylitol (in sugar-free gum, candy, some peanut butters)",
  "Macadamia nuts",
  "Alcohol and raw yeast dough",
  "Cooked bones and fatty scraps (pancreatitis risk)",
];

export function kgToLb(kg: number): number {
  return kg * 2.20462;
}
