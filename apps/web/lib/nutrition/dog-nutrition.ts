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

// ---------------------------------------------------------------------------
// Food type: how the daily calories turn into a scoopable amount.
// ---------------------------------------------------------------------------

export type DogFoodType =
  | "dry"
  | "canned"
  | "mix"
  | "fresh"
  | "raw"
  | "home_cooked";

export type DogFoodTypeInfo = {
  label: string;
  hint: string;
  /** What the owner reads off the label, e.g. "kcal/cup". */
  labelUnit: string;
  /** Unit the portion is shown in. */
  unit: "cup" | "can" | "oz";
  /** Typical calories per unit when the owner hasn't entered the label value. */
  typicalKcalPerUnit: number;
  minKcalPerUnit: number;
  maxKcalPerUnit: number;
};

export const DOG_FOOD_TYPES: Record<DogFoodType, DogFoodTypeInfo> = {
  dry: {
    label: "Dry kibble",
    hint: "Measured in cups",
    labelUnit: "kcal/cup",
    unit: "cup",
    typicalKcalPerUnit: 375,
    minKcalPerUnit: 200,
    maxKcalPerUnit: 700,
  },
  canned: {
    label: "Canned / wet",
    hint: "13 oz cans",
    labelUnit: "kcal/can",
    unit: "can",
    typicalKcalPerUnit: 425,
    minKcalPerUnit: 100,
    maxKcalPerUnit: 900,
  },
  mix: {
    label: "Kibble + canned",
    hint: "Half and half",
    labelUnit: "kcal/cup",
    unit: "cup",
    typicalKcalPerUnit: 375,
    minKcalPerUnit: 200,
    maxKcalPerUnit: 700,
  },
  fresh: {
    label: "Fresh / gently cooked",
    hint: "Store-bought, by weight",
    labelUnit: "kcal/oz",
    unit: "oz",
    typicalKcalPerUnit: 40,
    minKcalPerUnit: 15,
    maxKcalPerUnit: 120,
  },
  raw: {
    label: "Raw",
    hint: "Commercial raw, by weight",
    labelUnit: "kcal/oz",
    unit: "oz",
    typicalKcalPerUnit: 50,
    minKcalPerUnit: 15,
    maxKcalPerUnit: 120,
  },
  home_cooked: {
    label: "Home-cooked",
    hint: "Food therapy recipe",
    labelUnit: "",
    unit: "oz",
    // Mixed home-cooked bowl (see FOOD_THERAPY_SPLIT): about 35 kcal/oz.
    typicalKcalPerUnit: 35,
    minKcalPerUnit: 15,
    maxKcalPerUnit: 120,
  },
};

/** Typical calories in one 13 oz can, used for the canned half of a mix. */
export const TYPICAL_CAN_KCAL = DOG_FOOD_TYPES.canned.typicalKcalPerUnit;

/** Rounds to the nearest quarter for cups/cans, or whole ounces. */
export function roundPortion(value: number, unit: DogFoodTypeInfo["unit"]): number {
  if (unit === "oz") return Math.max(0, Math.round(value));
  return Math.round(value * 4) / 4;
}

export function formatPortion(value: number, unit: DogFoodTypeInfo["unit"]): string {
  const rounded = roundPortion(value, unit);
  const text =
    unit === "oz" ? String(rounded) : rounded.toFixed(2).replace(/\.?0+$/, "");
  const word =
    unit === "cup" ? "cup" : unit === "can" ? "can" : "oz";
  return unit === "oz" ? `${text} oz` : `${text} ${word}${rounded === 1 ? "" : "s"}`;
}

// ---------------------------------------------------------------------------
// Food therapy (Traditional Chinese Veterinary Medicine food energetics).
// Holistic sources group foods as warming, neutral or cooling; lists vary
// between sources, so only foods most sources agree on are used here, and
// the owner is told to confirm the pattern with their veterinarian.
// ---------------------------------------------------------------------------

export type FoodEnergetic = "warming" | "neutral" | "cooling";

export type FoodTherapyInfo = {
  label: string;
  /** Plain-language signs that point to this kind of bowl. */
  forDogsThat: string;
  proteins: string[];
  vegetables: string[];
  grains: string[];
};

export const FOOD_THERAPY: Record<FoodEnergetic, FoodTherapyInfo> = {
  warming: {
    label: "Warming",
    forDogsThat:
      "seek warm spots, have cool ears or paws, tire easily, or are older and stiff in cold weather",
    proteins: ["Chicken", "Lamb", "Venison"],
    vegetables: ["Pumpkin or winter squash", "Carrots", "Green beans"],
    grains: ["Oats", "Sweet potato"],
  },
  neutral: {
    label: "Balanced (neutral)",
    forDogsThat: "show no clear warm or cool signs, or you aren't sure",
    proteins: ["Beef", "Eggs"],
    vegetables: ["Carrots", "Green beans", "Zucchini"],
    grains: ["White rice", "Potato"],
  },
  cooling: {
    label: "Cooling",
    forDogsThat:
      "seek cool floors, pant a lot, have red or itchy skin, or feel hot to the touch",
    proteins: ["Rabbit", "Duck", "Whitefish (wild-caught)"],
    vegetables: ["Celery", "Spinach", "Broccoli", "Cucumber"],
    grains: ["Barley", "Millet"],
  },
};

/**
 * Share of the cooked bowl by weight, and the rough energy density of each
 * part (kcal per gram, cooked). A common holistic home-cooked split.
 */
export const FOOD_THERAPY_SPLIT = {
  protein: { share: 0.5, kcalPerGram: 1.7 },
  vegetables: { share: 0.25, kcalPerGram: 0.3 },
  grains: { share: 0.25, kcalPerGram: 1.2 },
} as const;

const GRAMS_PER_OZ = 28.35;

export type FoodTherapyPortions = {
  totalGrams: number;
  proteinGrams: number;
  vegetableGrams: number;
  grainGrams: number;
};

/** Grams of each part of a home-cooked bowl for the given daily calories. */
export function foodTherapyPortions(dailyKcal: number): FoodTherapyPortions {
  const s = FOOD_THERAPY_SPLIT;
  const kcalPerGram =
    s.protein.share * s.protein.kcalPerGram +
    s.vegetables.share * s.vegetables.kcalPerGram +
    s.grains.share * s.grains.kcalPerGram;
  const totalGrams = dailyKcal / kcalPerGram;
  return {
    totalGrams: Math.round(totalGrams),
    proteinGrams: Math.round(totalGrams * s.protein.share),
    vegetableGrams: Math.round(totalGrams * s.vegetables.share),
    grainGrams: Math.round(totalGrams * s.grains.share),
  };
}

export function gramsToOz(grams: number): number {
  return grams / GRAMS_PER_OZ;
}

/** True when an allergy on file names this food (e.g. "Chicken" vs "chicken protein"). */
export function foodMatchesAllergy(food: string, allergens: string[]): boolean {
  const word = food.toLowerCase().split(/[\s(]/)[0] ?? "";
  if (!word) return false;
  return allergens.some((a) => a.toLowerCase().includes(word));
}

// ---------------------------------------------------------------------------
// Weight plans for adult dogs: lose or gain.
// AAHA 2021: for loss, feed about 1.0 x RER at the goal weight and aim for
// about 1-2% of body weight a week; for gain, feed maintenance calories for
// the goal weight. Recheck every 2-4 weeks either way.
// ---------------------------------------------------------------------------

export type WeightDirection = "lose" | "gain";

export type WeightCheckIn = {
  week: number;
  targetKg: number;
};

export type WeightChangePlan = {
  direction: WeightDirection;
  startKg: number;
  goalKg: number;
  /** Planned change per week, fraction of current weight. */
  weeklyRate: number;
  weeks: number;
  checkIns: WeightCheckIn[];
};

export const WEIGHT_CHANGE_WEEKLY_RATE = 0.01;

/**
 * Week-by-week targets from today's weight to the goal, at about 1% a week.
 * Goals are capped at 30% below or 30% above today's weight.
 */
export function weightChangePlan(
  startKg: number,
  goalKg: number,
  direction: WeightDirection,
): WeightChangePlan | null {
  if (
    !Number.isFinite(startKg) ||
    !Number.isFinite(goalKg) ||
    startKg <= 0 ||
    goalKg <= 0
  ) {
    return null;
  }
  if (direction === "lose" && goalKg >= startKg) return null;
  if (direction === "gain" && goalKg <= startKg) return null;
  const goal =
    direction === "lose"
      ? Math.max(goalKg, startKg * 0.7)
      : Math.min(goalKg, startKg * 1.3);
  const rate = WEIGHT_CHANGE_WEEKLY_RATE;
  const step = direction === "lose" ? 1 - rate : 1 + rate;
  const weeks = Math.max(2, Math.ceil(Math.log(goal / startKg) / Math.log(step)));
  const checkIns: WeightCheckIn[] = [];
  for (let week = 2; week < weeks; week += 2) {
    const planned = startKg * Math.pow(step, week);
    checkIns.push({
      week,
      targetKg: direction === "lose" ? Math.max(goal, planned) : Math.min(goal, planned),
    });
  }
  checkIns.push({ week: weeks, targetKg: goal });
  return { direction, startKg, goalKg: goal, weeklyRate: rate, weeks, checkIns };
}

/** Daily calories for a weight-loss plan: 1.0 x RER at the goal weight. */
export function weightLossDailyKcal(goalKg: number): number {
  return round10(restingEnergyKcal(goalKg));
}

/**
 * Estimated healthy weight from body condition: each point above 5/9 is
 * about 10% over, each point below 4/9 about 10% under.
 */
export function estimatedIdealWeightKg(
  weightKg: number,
  bcs9: number | null,
): number | null {
  if (bcs9 === null) return null;
  if (bcs9 >= 6) return weightKg / (1 + 0.1 * (bcs9 - 5));
  if (bcs9 <= 3) return weightKg / (1 - 0.1 * (4 - bcs9));
  return null;
}
