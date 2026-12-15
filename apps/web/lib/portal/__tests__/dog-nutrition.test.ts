import { describe, expect, it } from "vitest";
import {
  DOG_FOOD_TYPES,
  FOOD_THERAPY,
  bodyConditionOn9,
  estimatedIdealWeightKg,
  foodMatchesAllergy,
  foodTherapyPortions,
  formatPortion,
  weightChangePlan,
  weightLossDailyKcal,
  dogLifeStage,
  dogNutritionPlan,
  restingEnergyKcal,
} from "../dog-nutrition";

const NOW = new Date("2026-12-15T12:00:00Z");

describe("dog nutrition guide", () => {
  it("uses RER = 70 x kg^0.75", () => {
    expect(Math.round(restingEnergyKcal(10))).toBe(394);
    expect(Math.round(restingEnergyKcal(1))).toBe(70);
  });

  it("gives a neutered adult 1.4-1.6 x RER", () => {
    const plan = dogNutritionPlan({
      weightKg: 10,
      dob: "2020-01-01",
      sex: "male_neutered",
      bodyCondition: { score: 5, scale: 9 },
      activity: "normal",
      now: NOW,
    })!;
    expect(plan.lifeStage).toBe("adult");
    expect(plan.goal).toBe("maintain");
    expect(plan.dailyKcalLow).toBe(550);
    expect(plan.dailyKcalHigh).toBe(630);
    expect(plan.treatKcalMax).toBe(60);
    expect(plan.mealsPerDay).toBe("2 meals");
  });

  it("gives an intact adult 1.6-1.8 x RER", () => {
    const plan = dogNutritionPlan({
      weightKg: 10,
      dob: "2022-06-01",
      sex: "female",
      bodyCondition: null,
      activity: "normal",
      now: NOW,
    })!;
    expect(plan.dailyKcalLow).toBe(630);
    expect(plan.dailyKcalHigh).toBe(710);
  });

  it("feeds overweight adults 1.0 x RER at the estimated ideal weight", () => {
    const plan = dogNutritionPlan({
      weightKg: 36,
      dob: "2019-03-01",
      sex: "female_spayed",
      bodyCondition: { score: 7, scale: 9 },
      activity: "normal",
      now: NOW,
    })!;
    expect(plan.goal).toBe("lose");
    expect(plan.targetWeightKg).toBeCloseTo(30, 5);
    expect(plan.dailyKcalLow).toBe(plan.dailyKcalHigh);
    expect(plan.dailyKcalLow).toBe(
      Math.round(restingEnergyKcal(30) / 10) * 10,
    );
  });

  it("reads 5-point body condition scores", () => {
    expect(bodyConditionOn9({ score: 3, scale: 5 })).toBe(5);
    expect(bodyConditionOn9({ score: 5, scale: 5 })).toBe(9);
    expect(bodyConditionOn9({ score: 1, scale: 5 })).toBe(1);
    expect(bodyConditionOn9({ score: 7, scale: 5 })).toBeNull();
  });

  it("flags thin adults for weight gain at a higher ideal weight", () => {
    const plan = dogNutritionPlan({
      weightKg: 18,
      dob: "2021-01-01",
      sex: "male_neutered",
      bodyCondition: { score: 2, scale: 9 },
      activity: "normal",
      now: NOW,
    })!;
    expect(plan.goal).toBe("gain");
    expect(plan.targetWeightKg).toBeCloseTo(22.5, 5);
  });

  it("uses growth factors for puppies and never a weight-loss plan", () => {
    const young = dogNutritionPlan({
      weightKg: 4,
      dob: "2026-10-01",
      sex: "male",
      bodyCondition: { score: 8, scale: 9 },
      activity: "normal",
      now: NOW,
    })!;
    expect(young.lifeStage).toBe("young_puppy");
    expect(young.goal).toBe("maintain");
    expect(young.dailyKcalLow).toBe(
      Math.round((restingEnergyKcal(4) * 3) / 10) * 10,
    );
    expect(young.mealsPerDay).toBe("3 to 4 small meals");

    const older = dogNutritionPlan({
      weightKg: 15,
      dob: "2026-04-01",
      sex: "female",
      bodyCondition: null,
      activity: "normal",
      now: NOW,
    })!;
    expect(older.lifeStage).toBe("puppy");
    expect(older.dailyKcalLow).toBe(
      Math.round((restingEnergyKcal(15) * 2) / 10) * 10,
    );
  });

  it("lowers calories for calm dogs and seniors, raises for active dogs", () => {
    const base = {
      weightKg: 20,
      sex: "male_neutered" as const,
      bodyCondition: null,
      now: NOW,
    };
    const calm = dogNutritionPlan({ ...base, dob: "2021-01-01", activity: "low" })!;
    const active = dogNutritionPlan({ ...base, dob: "2021-01-01", activity: "active" })!;
    const senior = dogNutritionPlan({ ...base, dob: "2016-01-01", activity: "normal" })!;
    const rer = restingEnergyKcal(20);
    expect(calm.dailyKcalHigh).toBe(Math.round((rer * 1.4) / 10) * 10);
    expect(active.dailyKcalHigh).toBe(Math.round((rer * 2.0) / 10) * 10);
    expect(senior.lifeStage).toBe("senior");
    expect(senior.dailyKcalHigh).toBe(Math.round((rer * 1.4) / 10) * 10);
  });

  it("treats unknown age as adult and refuses bad weights", () => {
    expect(dogLifeStage(null)).toBe("adult");
    const base = {
      dob: null,
      sex: null,
      bodyCondition: null,
      activity: "normal" as const,
    };
    expect(dogNutritionPlan({ ...base, weightKg: 0 })).toBeNull();
    expect(dogNutritionPlan({ ...base, weightKg: Number.NaN })).toBeNull();
    expect(dogNutritionPlan({ ...base, weightKg: 500 })).toBeNull();
  });
});


describe("food types", () => {
  it("offers every food type with a sane typical calorie value", () => {
    for (const info of Object.values(DOG_FOOD_TYPES)) {
      expect(info.typicalKcalPerUnit).toBeGreaterThanOrEqual(info.minKcalPerUnit);
      expect(info.typicalKcalPerUnit).toBeLessThanOrEqual(info.maxKcalPerUnit);
    }
  });

  it("formats cups and cans to the quarter and ounces to whole numbers", () => {
    expect(formatPortion(2.13, "cup")).toBe("2.25 cups");
    expect(formatPortion(1.02, "can")).toBe("1 can");
    expect(formatPortion(0.5, "cup")).toBe("0.5 cups");
    expect(formatPortion(16.4, "oz")).toBe("16 oz");
  });
});

describe("food therapy", () => {
  it("splits a home-cooked bowl half protein, a quarter veg, a quarter grain", () => {
    const bowl = foodTherapyPortions(612.5);
    // 0.5*1.7 + 0.25*0.3 + 0.25*1.2 = 1.225 kcal/g
    expect(bowl.totalGrams).toBe(500);
    expect(bowl.proteinGrams).toBe(250);
    expect(bowl.vegetableGrams).toBe(125);
    expect(bowl.grainGrams).toBe(125);
  });

  it("has warming, neutral and cooling food lists", () => {
    expect(FOOD_THERAPY.warming.proteins).toContain("Lamb");
    expect(FOOD_THERAPY.cooling.proteins).toContain("Rabbit");
    expect(FOOD_THERAPY.neutral.proteins).toContain("Beef");
  });

  it("flags foods that match an allergy on file", () => {
    expect(foodMatchesAllergy("Chicken", ["chicken protein"])).toBe(true);
    expect(foodMatchesAllergy("Whitefish (wild-caught)", ["Whitefish"])).toBe(true);
    expect(foodMatchesAllergy("Lamb", ["Chicken"])).toBe(false);
  });
});

describe("weight plans", () => {
  it("plans weight loss at about 1% a week with 2-week weigh-ins", () => {
    const plan = weightChangePlan(30, 27, "lose")!;
    expect(plan.direction).toBe("lose");
    expect(plan.weeks).toBe(11);
    expect(plan.checkIns.map((c) => c.week)).toEqual([2, 4, 6, 8, 10, 11]);
    expect(plan.checkIns[0]!.targetKg).toBeCloseTo(30 * 0.99 * 0.99, 5);
    expect(plan.checkIns.at(-1)!.targetKg).toBe(27);
    expect(weightLossDailyKcal(27)).toBe(Math.round(restingEnergyKcal(27) / 10) * 10);
  });

  it("plans weight gain at about 1% a week", () => {
    const plan = weightChangePlan(20, 22, "gain")!;
    expect(plan.direction).toBe("gain");
    expect(plan.weeks).toBe(10);
    expect(plan.checkIns[0]!.targetKg).toBeCloseTo(20 * 1.01 * 1.01, 5);
    expect(plan.checkIns.at(-1)!.targetKg).toBe(22);
  });

  it("rejects goals in the wrong direction and caps extreme goals at 30%", () => {
    expect(weightChangePlan(20, 22, "lose")).toBeNull();
    expect(weightChangePlan(20, 18, "gain")).toBeNull();
    expect(weightChangePlan(20, 5, "lose")!.goalKg).toBeCloseTo(14, 5);
    expect(weightChangePlan(20, 60, "gain")!.goalKg).toBeCloseTo(26, 5);
  });

  it("estimates a healthy weight from the body condition score", () => {
    expect(estimatedIdealWeightKg(33, 6)).toBeCloseTo(30, 5);
    expect(estimatedIdealWeightKg(18, 3)).toBeCloseTo(20, 5);
    expect(estimatedIdealWeightKg(20, 5)).toBeNull();
    expect(estimatedIdealWeightKg(20, null)).toBeNull();
  });
});
