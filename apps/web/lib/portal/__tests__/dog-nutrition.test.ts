import { describe, expect, it } from "vitest";
import {
  bodyConditionOn9,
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
