import type { ExerciseSourceId } from "./sources";

/**
 * Home-exercise library: basic therapeutic exercises a veterinarian can hand
 * to a dog's owner as part of a visit's home-care instructions.
 *
 * The descriptions are written in the practice's own plain words for owners.
 * The printed "Manual of Basic Therapeutic Exercise for the Dog" is listed as
 * a reference, but none of its text or pictures are reproduced. Each exercise
 * names where its method, dose and cautions were checked.
 *
 * Doses are cautious starting points. The veterinarian sets the real dose for
 * each dog and can edit the text after adding it to a visit. No exercise here
 * involves a medication or supplement.
 */

/**
 * Categories follow the sections of the practice's printed manual, "A Manual
 * of Basic Therapeutic Exercise for the Dog", so the library and the book
 * line up when the veterinarian looks something up.
 */
export type ExerciseCategory =
  | "motion"
  | "weight_bearing"
  | "balance"
  | "front_strength"
  | "rear_strength";

export const EXERCISE_CATEGORIES: Array<{
  id: ExerciseCategory;
  label: string;
  description: string;
}> = [
  {
    id: "motion",
    label: "Range of motion and comfort",
    description:
      "Gentle joint movement, stretches, massage, and cold or warm packs the owner does for the dog.",
  },
  {
    id: "weight_bearing",
    label: "Weight bearing",
    description:
      "Getting the dog to stand on and use a weak or sore leg, including supported and slow leash walks.",
  },
  {
    id: "balance",
    label: "Balance and weight shift",
    description:
      "Cushions, balance board, poles, circles and weaving, to build balance and body awareness.",
  },
  {
    id: "front_strength",
    label: "Front-leg strengthening",
    description: "Exercises that put more work on the front legs.",
  },
  {
    id: "rear_strength",
    label: "Back-leg strengthening",
    description: "Exercises that put more work on the back legs.",
  },
];

/** When in recovery an exercise usually fits. */
export type ExerciseStage = "early" | "building" | "advanced";

export const EXERCISE_STAGE_LABELS: Record<ExerciseStage, string> = {
  early: "Early: weak, sore or just after surgery",
  building: "Building: walking and getting stronger",
  advanced: "Advanced: strong and steady",
};

export type ExerciseGoal =
  | "arthritis"
  | "after_surgery"
  | "weak_or_down"
  | "senior"
  | "back_neck"
  | "front_legs"
  | "back_legs";

export const EXERCISE_GOAL_LABELS: Record<ExerciseGoal, string> = {
  arthritis: "Arthritis and stiff joints",
  after_surgery: "Recovery after surgery",
  weak_or_down: "Weak or down dogs",
  senior: "Senior dogs",
  back_neck: "Back and neck",
  front_legs: "Front legs",
  back_legs: "Back legs",
};

export interface HomeExercise {
  id: string;
  name: string;
  category: ExerciseCategory;
  stage: ExerciseStage;
  goals: ExerciseGoal[];
  /** One sentence, for the owner: why this helps. */
  purpose: string;
  /** What the owner needs, if anything. */
  equipment?: string;
  /** Short owner steps, in order. */
  steps: string[];
  /** Starting dose, written for the owner. */
  dose: string;
  /** How to make it harder once the dog does it easily. */
  progression?: string;
  /** When not to do it, or when to stop. */
  cautions: string[];
  /**
   * The section of the printed manual that covers this exercise, so the
   * veterinarian can look it up. Absent when the manual's table of contents
   * does not list it.
   */
  manualSection?: string;
  /** Open sources where the method, dose and cautions were checked. */
  sources: ExerciseSourceId[];
}

/** Lines added to every handout, whatever exercises are chosen. */
export const GENERAL_EXERCISE_RULES: string[] = [
  "Keep sessions short and calm, on a non-slip floor such as a rug or yoga mat.",
  "Use treats and praise. Stop while your dog is still happy, before they tire.",
  "Stop if your dog cries, pulls away, limps more, or seems sore the next day, and let us know.",
];

const S1_THERMAL = "Section 1: Thermal therapies";
const S2_1 = "Section 2.1: Limb range of motion";
const S2 = "Section 2.2: Weight bearing";
const S3 = "Section 2.3: Balance and weight shift training";
const S4F = "Section 2.4: Strengthening, front limb";
const S4R = "Section 2.4: Strengthening, rear limb";

export const HOME_EXERCISES: HomeExercise[] = [
  // Range of motion and comfort
  {
    id: "cold-pack",
    name: "Cold pack",
    category: "motion",
    stage: "early",
    goals: ["after_surgery", "arthritis"],
    purpose:
      "Eases swelling and soreness in the first few days after surgery, an injury, or a busy exercise day.",
    equipment:
      "A bag of frozen peas or a gel cold pack, and a thin towel or pillowcase.",
    steps: [
      "Let your dog lie on their side or in a comfortable position.",
      "Wrap the cold pack in the thin towel. Never put ice straight on the skin.",
      "Rest it gently on the sore area. Keep a surgery cut clean and dry.",
      "Check the skin every few minutes, then remove the pack.",
    ],
    dose: "About 10 minutes, 3 to 4 times a day, for the first 3 days unless we say otherwise.",
    cautions: [
      "Never longer than 20 minutes at a time.",
      "Skip it if your dog fights it or the skin looks very red or pale.",
    ],
    manualSection: S1_THERMAL,
    sources: ["postOpCold"],
  },
  {
    id: "warm-pack",
    name: "Warm pack",
    category: "motion",
    stage: "early",
    goals: ["arthritis", "senior", "after_surgery"],
    purpose:
      "Relaxes stiff muscles and joints, and is a good warm-up before stretching or exercises.",
    equipment: "A washcloth and warm water, or a microwavable warm pack.",
    steps: [
      "Soak the washcloth in warm water and wring it out so it is damp, not dripping.",
      "Test it on your own face or wrist. If it feels too hot for you, it is too hot for your dog.",
      "Hold it gently on the stiff area, with a towel layer if using a heat pack.",
      "Re-warm it when it cools.",
    ],
    dose: "10 to 15 minutes, 2 to 3 times a day, or just before stretches.",
    cautions: [
      "Do not use heat in the first 3 days after surgery or a new injury, or on a swollen, hot area.",
      "Never use a heating pad your dog can lie on unattended.",
    ],
    manualSection: S1_THERMAL,
    sources: ["asnaWarm"],
  },
  {
    id: "massage",
    name: "Gentle massage",
    category: "motion",
    stage: "early",
    goals: ["arthritis", "senior", "after_surgery", "back_neck"],
    purpose:
      "Relaxes tight muscles, improves comfort, and helps your dog enjoy being handled before exercises.",
    steps: [
      "Start with long, slow, flat-hand strokes from the head toward the tail, in the direction the fur grows.",
      "Move on to the large muscles of the neck, shoulders, thighs and back legs, using gentle circles with your fingertips.",
      "Stay beside the spine, not on top of it.",
      "Finish with a few more long, slow strokes.",
    ],
    dose: "5 to 10 minutes, once or twice a day.",
    cautions: [
      "Do not massage over a healing cut, an open wound, a lump, or a broken bone.",
      "Stop if your dog tenses, turns to look, or moves away.",
    ],
    sources: ["akcMassage"],
  },
  {
    id: "passive-range-of-motion",
    name: "Whole-leg range of motion",
    category: "motion",
    stage: "early",
    goals: ["after_surgery", "weak_or_down", "arthritis", "senior"],
    purpose:
      "Keeps joints moving and muscles from getting tight while your dog can't use a leg well.",
    steps: [
      "Have your dog lie on their side, relaxed, with the leg to be worked on top.",
      "Support the leg above and below the joint with both hands.",
      "Slowly bend the joint as far as it goes easily, then slowly straighten it as far as it goes easily.",
      "Work one joint at a time, starting at the toes and moving up the leg, unless we show you just one joint.",
    ],
    dose: "10 to 15 slow bends per joint, 2 to 3 times a day.",
    progression: "Hold the gentle stretch at the end of each bend for a slow count of 5.",
    cautions: [
      "Never force a joint past where it moves easily.",
      "Take extra care with the wrist and ankle; never bend them backward.",
      "Stop if your dog cries, pulls the leg away, or tenses up.",
    ],
    manualSection: S2_1,
    sources: ["wsuProm", "cbNonambulatory"],
  },
  {
    id: "rom-shoulder",
    name: "Shoulder range of motion",
    category: "motion",
    stage: "early",
    goals: ["front_legs", "after_surgery", "arthritis"],
    purpose: "Keeps the shoulder moving freely while your dog is using the leg less.",
    steps: [
      "Have your dog lie on their side with the leg to work on top. Hold the upper arm with one hand and support the elbow and forearm with the other.",
      "Forward and back: slowly move the whole leg forward toward the nose as far as it goes easily, then slowly back toward the tail.",
      "Out and in: only if we show you, lift the leg slightly away from the body and lower it back.",
      "Twisting: only if we show you, gently turn the upper arm a little in and out.",
    ],
    dose: "10 slow movements of each kind we showed you, 2 to 3 times a day.",
    cautions: [
      "Only the movements we show you; never force or twist hard.",
      "Stop if your dog cries, pulls the leg away, or tenses up.",
    ],
    manualSection: S2_1,
    sources: ["wsuProm", "millisDrumLevine"],
  },
  {
    id: "rom-elbow",
    name: "Elbow bending and straightening",
    category: "motion",
    stage: "early",
    goals: ["front_legs", "after_surgery", "arthritis"],
    purpose: "Keeps the elbow from getting stiff after surgery, an injury or with arthritis.",
    steps: [
      "Have your dog lie on their side with the leg to work on top.",
      "Hold the upper arm still with one hand, just above the elbow.",
      "With the other hand on the forearm, slowly bend the elbow so the paw moves up toward the shoulder, as far as it goes easily.",
      "Slowly straighten the elbow as far as it goes easily.",
    ],
    dose: "10 to 15 slow bends, 2 to 3 times a day.",
    cautions: ["Never force the elbow straight or bent.", "Stop if your dog pulls away or cries."],
    manualSection: S2_1,
    sources: ["wsuProm", "canapp2009"],
  },
  {
    id: "rom-forearm",
    name: "Forearm turning",
    category: "motion",
    stage: "early",
    goals: ["front_legs", "after_surgery"],
    purpose: "Keeps the forearm able to turn the paw in and out, which is often stiff after elbow problems.",
    steps: [
      "Have your dog lie on their side with the leg to work on top, elbow gently bent.",
      "Hold just below the elbow with one hand and the lower forearm near the wrist with the other.",
      "Slowly turn the lower forearm so the paw turns a little inward, then a little outward.",
    ],
    dose: "10 slow turns each way, 2 times a day, only if we show you.",
    cautions: ["Very small, gentle turns only.", "Only after we have shown you how."],
    manualSection: S2_1,
    sources: ["millisDrumLevine"],
  },
  {
    id: "rom-wrist",
    name: "Wrist bending and straightening",
    category: "motion",
    stage: "early",
    goals: ["front_legs", "after_surgery", "arthritis", "senior"],
    purpose: "Keeps the wrist (front ankle) moving smoothly.",
    steps: [
      "Have your dog lie on their side with the leg to work on top.",
      "Hold the forearm just above the wrist with one hand.",
      "With the other hand under the paw, slowly bend the wrist so the paw folds toward the back of the leg, as far as it goes easily.",
      "Slowly bring the paw back to a straight line with the leg.",
    ],
    dose: "10 to 15 slow bends, 2 to 3 times a day.",
    cautions: ["Never push the wrist backward past straight."],
    manualSection: S2_1,
    sources: ["wsuProm", "cbNonambulatory"],
  },
  {
    id: "rom-toes",
    name: "Toe bending and straightening",
    category: "motion",
    stage: "early",
    goals: ["weak_or_down", "after_surgery", "senior"],
    purpose: "Keeps the toes flexible and helps your dog feel and place the feet, on front or back paws.",
    steps: [
      "Hold the paw gently in one hand.",
      "With your other thumb and fingers, slowly curl the toes down, then gently spread and straighten them.",
      "Do each paw we show you.",
    ],
    dose: "10 slow curls, 2 to 3 times a day.",
    cautions: ["Be gentle around nails and any sore toes."],
    manualSection: S2_1,
    sources: ["cbNonambulatory"],
  },
  {
    id: "rom-hip",
    name: "Hip range of motion",
    category: "motion",
    stage: "early",
    goals: ["back_legs", "after_surgery", "arthritis", "senior"],
    purpose: "Keeps the hip moving freely while your dog is using the leg less.",
    steps: [
      "Have your dog lie on their side with the leg to work on top. Support the thigh with one hand and the knee and lower leg with the other.",
      "Forward and back: slowly move the whole leg forward toward the chest as far as it goes easily, then slowly back toward the tail.",
      "Out and in: only if we show you, lift the knee slightly up away from the body and lower it back.",
      "Twisting: only if we show you, gently turn the thigh a little in and out.",
    ],
    dose: "10 slow movements of each kind we showed you, 2 to 3 times a day.",
    cautions: [
      "Only the movements we show you, and never after a hip replacement or hip surgery unless we say.",
      "Stop if your dog cries, pulls the leg away, or tenses up.",
    ],
    manualSection: S2_1,
    sources: ["wsuProm", "agvpHip"],
  },
  {
    id: "rom-knee",
    name: "Knee bending and straightening",
    category: "motion",
    stage: "early",
    goals: ["back_legs", "after_surgery", "arthritis"],
    purpose: "Keeps the knee from getting stiff, especially after cruciate or kneecap surgery.",
    steps: [
      "Have your dog lie on their side with the leg to work on top.",
      "Hold the thigh just above the knee with one hand.",
      "With the other hand on the lower leg, slowly bend the knee so the paw moves up toward the tail, as far as it goes easily.",
      "Slowly straighten the knee as far as it goes easily.",
    ],
    dose: "10 to 15 slow bends, 2 to 3 times a day.",
    cautions: ["Never force the knee.", "Stop if your dog pulls away or cries."],
    manualSection: S2_1,
    sources: ["wsuProm", "ucahRehab"],
  },
  {
    id: "rom-hock",
    name: "Ankle (hock) bending and straightening",
    category: "motion",
    stage: "early",
    goals: ["back_legs", "after_surgery", "weak_or_down"],
    purpose: "Keeps the back ankle (hock) moving smoothly.",
    steps: [
      "Have your dog lie on their side with the leg to work on top.",
      "Hold the lower leg just above the ankle with one hand.",
      "With the other hand on the back paw, slowly bend the ankle so the paw moves up toward the knee, as far as it goes easily.",
      "Slowly straighten it back to a straight line.",
    ],
    dose: "10 to 15 slow bends, 2 to 3 times a day.",
    cautions: ["Never push the ankle past straight."],
    manualSection: S2_1,
    sources: ["wsuProm"],
  },
  {
    id: "hip-stretch",
    name: "Hip stretch",
    category: "motion",
    stage: "building",
    goals: ["arthritis", "back_legs", "senior"],
    purpose:
      "Gently stretches the front of the hip, which often gets tight in dogs with sore hips or knees.",
    steps: [
      "Warm up first with a short walk or a warm pack.",
      "With your dog lying on their side, hold the top back leg at the thigh, just above the knee.",
      "Slowly move the whole leg backward until you feel a gentle stretch, keeping the leg level.",
      "Hold, then slowly return the leg.",
    ],
    dose: "Hold for a slow count of 15 to 30, 3 to 5 times per leg, once or twice a day.",
    cautions: [
      "Stretch only after a warm-up, never cold.",
      "Not after hip surgery until we say it is safe.",
    ],
    sources: ["millisDrumLevine"],
  },
  {
    id: "cookie-stretches",
    name: "Treat stretches (cookie stretches)",
    category: "motion",
    stage: "early",
    goals: ["back_neck", "senior", "weak_or_down"],
    purpose:
      "Gently bends the neck and back side to side and up and down, and works the core muscles.",
    steps: [
      "Have your dog stand squarely (or lie on their chest if they can't stand yet).",
      "Hold a treat at your dog's nose and slowly move it toward one shoulder, then toward the hip.",
      "Let your dog take the treat at the end of the stretch, then repeat on the other side.",
      "You can also lure the nose down between the front legs, and up toward the ceiling.",
    ],
    dose: "5 stretches each way, 2 to 3 times a day.",
    progression: "Build up to 10 to 15 each way, holding for a slow count of 3.",
    cautions: [
      "Do not use this after neck or back surgery, or with a neck or back disc problem, unless we tell you to.",
      "Your dog's feet should stay still: move the treat slowly.",
    ],
    sources: ["ahvma2023"],
  },

  // Weight bearing
  {
    id: "assisted-standing",
    name: "Supported standing",
    category: "weight_bearing",
    stage: "early",
    goals: ["weak_or_down", "after_surgery", "senior"],
    purpose:
      "Lets a weak dog practice holding weight on all four legs, which keeps muscles working.",
    equipment: "A towel or sling under the belly, on a non-slip floor.",
    steps: [
      "Slide the towel under your dog's belly in front of the back legs.",
      "Lift gently so your dog stands with all four feet flat and square under the body.",
      "Hold just enough weight that your dog stays steady.",
      "Lower slowly when your dog starts to tire.",
    ],
    dose: "Stand for 30 seconds to 2 minutes, 3 to 4 times a day.",
    progression: "Hold less weight over time until your dog stands alone.",
    cautions: [
      "Make sure the feet land right side up, not knuckled over.",
      "Protect your own back: bend your knees when you lift.",
    ],
    sources: ["neuroRehab2010"],
  },
  {
    id: "sling-walk",
    name: "Sling-assisted walk",
    category: "weight_bearing",
    stage: "early",
    goals: ["weak_or_down", "after_surgery", "senior"],
    purpose: "Lets a weak dog walk safely and keep using all four legs.",
    equipment: "A towel or sling under the belly, and a short leash.",
    steps: [
      "Slide the towel or sling under the belly in front of the back legs.",
      "Lift only enough to keep your dog steady.",
      "Walk slowly on grass or a non-slip floor, letting your dog place each foot.",
    ],
    dose: "2 to 5 minutes, 3 to 4 times a day (including bathroom trips).",
    progression: "Hold less weight and walk a little longer as your dog gets steadier.",
    cautions: [
      "Watch that the feet land right side up, not knuckled over.",
      "Avoid stairs and slippery floors.",
    ],
    sources: ["neuroRehab2010"],
  },
  {
    id: "controlled-leash-walk",
    name: "Slow leash walks",
    category: "weight_bearing",
    stage: "early",
    goals: ["after_surgery", "arthritis", "senior", "back_legs", "front_legs"],
    purpose:
      "A slow walk makes your dog use every leg, unlike running or playing, and builds endurance.",
    equipment: "A short leash.",
    steps: [
      "Keep your dog on a short leash at your side.",
      "Walk slowly enough that your dog walks, never trots or pulls.",
      "Walk on even ground, such as a sidewalk or flat grass.",
    ],
    dose: "5 to 10 minutes, 2 to 3 times a day.",
    progression: "Add about 5 minutes per walk each week, if your dog is comfortable the next day.",
    cautions: [
      "No off-leash running, jumping, rough play or chasing until we say.",
      "Shorten the next walk if your dog limps more or is stiff the next morning.",
    ],
    sources: ["canapp2009"],
  },
  {
    id: "weight-shifting",
    name: "Weight shifting",
    category: "weight_bearing",
    stage: "early",
    goals: ["after_surgery", "arthritis", "back_legs", "front_legs"],
    purpose:
      "Encourages your dog to put weight on a weak or sore leg and improves balance.",
    steps: [
      "Have your dog stand squarely on a non-slip floor.",
      "Place your hands on both sides of the hips (or shoulders, for front legs).",
      "Gently rock the weight a little to one side, hold for a slow count of 3, then to the other side.",
      "You can also rock gently front to back.",
    ],
    dose: "5 to 10 slow rocks each way, 2 to 3 times a day.",
    progression: "Rock a little further, or hold each side a little longer.",
    cautions: ["Very small, slow pushes. Your dog should never stumble."],
    manualSection: S3,
    sources: ["agvpHip", "woofDoctorHind"],
  },
  {
    id: "three-leg-stand",
    name: "Three-leg stand",
    category: "weight_bearing",
    stage: "building",
    goals: ["after_surgery", "back_legs", "front_legs"],
    purpose:
      "Makes the other three legs, especially the weaker one, carry more weight and builds balance.",
    steps: [
      "Have your dog stand squarely on a non-slip floor.",
      "Gently lift one of the strong legs about an inch off the ground.",
      "Hold for a slow count of 3 to 5, then set it down.",
      "Repeat with the other legs as we show you.",
    ],
    dose: "5 lifts per leg, 1 to 2 times a day.",
    progression: "Hold longer, up to a slow count of 10.",
    cautions: [
      "Only start this once your dog is using the weak leg well when walking.",
    ],
    sources: ["wsava2014"],
  },
  {
    id: "two-leg-stand",
    name: "Two-leg stand",
    category: "weight_bearing",
    stage: "advanced",
    goals: ["back_legs", "front_legs", "after_surgery"],
    purpose:
      "Lifting one front leg and the opposite back leg makes the other two legs and the core work hard to keep balance.",
    steps: [
      "Have your dog stand squarely on a non-slip floor, with you kneeling beside them.",
      "Gently lift one front leg and the back leg on the other side, just off the ground.",
      "Hold for a slow count of 3, then set both down.",
      "Repeat with the other pair of legs.",
    ],
    dose: "3 to 5 lifts of each pair, once a day.",
    progression:
      "Hold a little longer, or once your dog is very steady, ask for a few slow steps while you support the lifted legs.",
    cautions: [
      "Only once your dog does the three-leg stand easily.",
      "Keep a hand ready to catch your dog if they wobble.",
    ],
    manualSection: S2,
    sources: [],
  },
  {
    id: "tight-circles",
    name: "Tight circles (spins)",
    category: "weight_bearing",
    stage: "building",
    goals: ["back_legs", "front_legs", "after_surgery"],
    purpose:
      "Turning in a small circle puts more weight on the inside legs, so circling toward the weak leg makes it work harder.",
    steps: [
      "With your dog on a short leash, walk slowly in a small circle, about the length of your dog across.",
      "Circle toward the weak side (weak leg on the inside) most of the time.",
      "Do a few circles the other way too, then rest.",
    ],
    dose: "3 to 5 circles each way, 1 to 2 times a day.",
    progression: "Make the circle a little smaller.",
    cautions: [
      "Walk, never spin fast; quick turns can twist a healing knee.",
    ],
    manualSection: S2,
    sources: [],
  },
  {
    id: "bootie-good-leg",
    name: "Sock or bootie on the good leg",
    category: "weight_bearing",
    stage: "building",
    goals: ["after_surgery", "back_legs", "front_legs"],
    purpose:
      "Something light on the good foot feels a little odd, so your dog shifts more weight onto the weaker leg.",
    equipment:
      "A dog bootie, a child's sock, or a soft hair scrunchie, on the GOOD leg (the one opposite the weak leg).",
    steps: [
      "Put the bootie or sock on the good foot, or slip the scrunchie loosely just above the paw.",
      "Walk your dog slowly on a leash or let them move around while you watch.",
      "Take it off at the end of the session.",
    ],
    dose: "5 to 10 minutes, 2 to 3 times a day, while you watch.",
    cautions: [
      "Never tight: you should slide a finger under a scrunchie easily.",
      "Never leave it on when you are not watching, and take it off if your dog chews it.",
    ],
    manualSection: S2,
    sources: [],
  },
  {
    id: "tape-good-paw",
    name: "Light tape on the good paw",
    category: "weight_bearing",
    stage: "building",
    goals: ["after_surgery", "back_legs", "front_legs"],
    purpose:
      "A small piece of tape on the good paw makes your dog lift and notice that foot, so the weaker leg carries more weight.",
    equipment: "Gentle paper or medical tape.",
    steps: [
      "Stick a short strip of tape lightly across the top of the GOOD paw, not around it.",
      "Walk your dog slowly or let them move around while you watch.",
      "Peel the tape off gently at the end of the session.",
    ],
    dose: "5 to 10 minutes, 1 to 2 times a day, while you watch.",
    cautions: [
      "Never wrap tape around the paw or leg.",
      "Take it off if your dog chews it, and never leave it on unattended.",
    ],
    manualSection: S2,
    sources: [],
  },

  // Balance and weight shift
  {
    id: "cushion-stand",
    name: "Standing and walking on cushions",
    category: "balance",
    stage: "building",
    goals: ["back_legs", "front_legs", "after_surgery", "senior"],
    purpose:
      "A soft surface makes the small balance muscles work harder, which helps steady joints.",
    equipment: "Firm couch cushions, a folded thick blanket, or an air mattress.",
    steps: [
      "Lay the cushions on the floor with no slippery edges.",
      "Guide your dog to stand with the front feet, or all four feet, on them.",
      "Stay beside your dog to steady them if needed. Reward for standing calmly.",
      "When your dog is steady, walk slowly across a row of cushions.",
    ],
    dose: "Stand for 30 seconds, 3 to 5 times, or 3 to 5 slow walks across, once or twice a day.",
    progression: "Add gentle weight shifting while your dog stands on the cushion.",
    cautions: ["Stay right beside your dog so they cannot fall off."],
    manualSection: S3,
    sources: ["wsava2014"],
  },
  {
    id: "balance-board",
    name: "Balance board",
    category: "balance",
    stage: "advanced",
    goals: ["back_legs", "front_legs", "after_surgery"],
    purpose:
      "A board that tips a little makes your dog keep adjusting, building balance and steady joints.",
    equipment:
      "A low balance or wobble board made for dogs, or a sturdy board on a rolled towel so it rocks only slightly.",
    steps: [
      "Hold the board steady with your hand or foot.",
      "Guide your dog to put the front feet on it (or the weak legs, as we show you).",
      "Let the board tip just a little, slowly, side to side, while your dog keeps balance.",
      "Reward, then let your dog step off.",
    ],
    dose: "3 to 5 sessions of 20 to 30 seconds, once a day.",
    progression:
      "Let the board move a little more, or have all four feet on two boards. We will tell you when.",
    cautions: [
      "Start with the board barely moving; your dog should never slip off.",
    ],
    manualSection: S3,
    sources: ["dvm360Exercise", "wsava2014"],
  },
  {
    id: "cavaletti",
    name: "Pole obstacle course (cavaletti)",
    category: "balance",
    stage: "building",
    goals: ["back_legs", "front_legs", "after_surgery", "arthritis"],
    purpose:
      "Stepping over low poles makes your dog lift and bend each leg, building joint motion, strength and coordination.",
    equipment:
      "4 to 6 broom handles or pool noodles laid flat on the ground, or poles set on low blocks.",
    steps: [
      "Lay the poles in a row, about one of your dog's normal walking steps apart. We can measure this with you at the visit.",
      "Walk your dog slowly over the poles on a short leash, straight down the middle.",
      "Turn around and walk back.",
    ],
    dose: "Walk over the poles 5 to 10 times, 1 to 2 times a day.",
    progression: "Raise the poles a little (to about wrist height) or add more poles.",
    cautions: [
      "Start with poles flat on the ground.",
      "Use poles that roll away if bumped, so your dog can't trip hard.",
    ],
    manualSection: S3,
    sources: ["agvpHip", "woofDoctorHind", "millisDrumLevine"],
  },
  {
    id: "figure-eights",
    name: "Circles and figure eights",
    category: "balance",
    stage: "building",
    goals: ["after_surgery", "back_legs", "front_legs", "senior"],
    purpose:
      "Turning in both directions shifts weight to each leg in turn and builds balance.",
    steps: [
      "Picture a large figure 8 on the ground, each loop about 10 to 15 feet across.",
      "Walk your dog slowly on a short leash around the figure 8.",
      "You can walk around two cones or chairs instead.",
    ],
    dose: "5 figure eights, 2 to 3 times a day.",
    progression: "Make the loops smaller, down to a few feet across.",
    cautions: ["Walk slowly; tight fast turns can twist a healing knee."],
    manualSection: S3,
    sources: ["ucahRehab"],
  },
  {
    id: "slalom",
    name: "Weaving through cones (slalom)",
    category: "balance",
    stage: "advanced",
    goals: ["back_legs", "front_legs", "back_neck"],
    purpose:
      "Weaving side to side bends the body both ways and shifts weight from leg to leg.",
    equipment: "5 or 6 cones, plant pots or water bottles in a straight line.",
    steps: [
      "Set the cones in a line, about 2 to 3 feet apart for a medium dog.",
      "Walk your dog slowly on a short leash, weaving in and out of the cones.",
      "Turn around and weave back.",
    ],
    dose: "3 to 5 passes, 1 to 2 times a day.",
    progression: "Move the cones a little closer together.",
    cautions: [
      "Keep it slow. Not with a neck or back disc problem unless we say.",
    ],
    manualSection: S3,
    sources: ["wsava2014"],
  },

  // Front-leg strengthening
  {
    id: "downhill",
    name: "Downhill walking",
    category: "front_strength",
    stage: "advanced",
    goals: ["front_legs"],
    purpose: "Walking down a slope puts more weight on the front legs.",
    steps: [
      "Find a gentle slope you can comfortably walk down yourself.",
      "Walk your dog slowly down it on a short leash, straight down.",
      "Walk back up (or around) and repeat.",
    ],
    dose: "2 to 5 trips down, once a day, as part of a walk.",
    progression: "Add more trips, or a slightly steeper slope.",
    cautions: [
      "Only when your dog walks well on flat ground.",
      "Slow and on a short leash: no pulling or trotting downhill.",
    ],
    manualSection: S4F,
    sources: ["canapp2009"],
  },
  {
    id: "wheelbarrow",
    name: "Wheelbarrowing",
    category: "front_strength",
    stage: "advanced",
    goals: ["front_legs"],
    purpose: "Moves weight onto the front legs to strengthen them.",
    steps: [
      "Stand behind your dog and lift the back end a few inches by supporting under the belly, just in front of the back legs.",
      "Hold for a slow count of 5, or let your dog take a few small steps forward on the front feet.",
      "Lower the back end gently.",
    ],
    dose: "3 to 5 repetitions, once a day.",
    progression: "Take a few more steps, up to about 10.",
    cautions: [
      "Not for dogs with sore front legs, neck or back problems, or large dogs you can't easily support.",
      "Lift only a few inches.",
    ],
    manualSection: S4F,
    sources: ["canapp2009"],
  },
  {
    id: "digging",
    name: "Digging for a treat",
    category: "front_strength",
    stage: "advanced",
    goals: ["front_legs"],
    purpose:
      "Digging works the shoulder and elbow muscles and is fun for most dogs.",
    equipment:
      "A sandbox, a patch of loose soil, or a pile of old blankets or towels.",
    steps: [
      "Let your dog watch you bury a treat or toy just under the surface.",
      "Encourage your dog to dig it out.",
      "Bury it again, a little deeper as your dog gets stronger.",
    ],
    dose: "1 to 2 minutes of digging, once a day.",
    cautions: [
      "Not soon after front-leg surgery, until we say.",
      "Check the paws and nails afterward.",
    ],
    manualSection: S4F,
    sources: [],
  },
  {
    id: "elevated-stepping",
    name: "High stepping over raised poles",
    category: "front_strength",
    stage: "advanced",
    goals: ["front_legs", "back_legs"],
    purpose:
      "Stepping over raised poles makes your dog lift the legs higher and bend the shoulders and elbows more.",
    equipment: "Poles or broom handles set on low blocks, books or cones.",
    steps: [
      "Set 4 to 6 poles about a step apart, raised to about the height of your dog's wrist.",
      "Walk your dog slowly over them on a short leash.",
      "Turn around and walk back.",
    ],
    dose: "5 passes, once a day.",
    progression: "Raise the poles a little, up to about elbow height.",
    cautions: [
      "Poles should fall off easily if bumped.",
      "Only after your dog does flat poles easily.",
    ],
    manualSection: S4F,
    sources: ["millisDrumLevine"],
  },
  {
    id: "side-stepping",
    name: "Side stepping",
    category: "front_strength",
    stage: "building",
    goals: ["front_legs", "back_legs"],
    purpose:
      "Stepping sideways works the muscles that hold the legs in toward the body, which are hard to train any other way.",
    steps: [
      "Stand beside your dog, facing the same way, or put your dog alongside a wall.",
      "With a treat at the nose and a gentle hand on the shoulder, guide your dog to step sideways a few feet (4 to 6 feet for a medium dog).",
      "Repeat in the other direction.",
    ],
    dose: "3 to 5 times each way, 1 to 2 times a day.",
    progression: "Go a little further each way.",
    cautions: ["Gentle guiding only; never push your dog over."],
    manualSection: S4F,
    sources: ["woofDoctorFore"],
  },
  {
    id: "crawl",
    name: "Crawling",
    category: "front_strength",
    stage: "advanced",
    goals: ["front_legs", "back_legs"],
    purpose:
      "Walking low to the ground makes the front and back legs bend deeply and work hard.",
    steps: [
      "Make a low tunnel: a broom handle across two chairs, a low table, or your own legs while you sit on the floor.",
      "With a treat at the nose, lure your dog from a down position to creep forward under it.",
      "Reward at the other side.",
    ],
    dose: "3 to 5 short crawls, once a day.",
    progression: "Make the tunnel a little longer or lower.",
    cautions: [
      "Not with a back or neck disc problem, or soon after shoulder or elbow surgery, unless we say.",
    ],
    manualSection: S4F,
    sources: [],
  },

  // Back-leg strengthening
  {
    id: "dancing",
    name: "Dancing (back-leg walking)",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs"],
    purpose:
      "Puts nearly all the weight on the back legs and stretches the front of the hips.",
    steps: [
      "Facing your dog, gently lift the front legs by holding under the chest or elbows.",
      "Take a few small steps backward so your dog walks forward on the back legs.",
      "Lower the front legs gently.",
    ],
    dose: "5 to 10 small steps, 1 to 2 times, once a day.",
    cautions: [
      "Only when we have cleared your dog for it, and never with a back or disc problem.",
      "Not for dogs too heavy for you to hold safely.",
    ],
    manualSection: S4R,
    sources: [],
  },
  {
    id: "tug-high",
    name: "Tug of war, held high",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs"],
    purpose:
      "Holding the toy at head height makes your dog sit back and pull with the back legs.",
    equipment: "A soft rope or tug toy.",
    steps: [
      "Let your dog take one end of the toy.",
      "Hold your end at about the height of your dog's head, so your dog leans back.",
      "Pull gently and steadily for a slow count of 3 to 5, then let your dog win.",
    ],
    dose: "5 gentle pulls, once a day.",
    cautions: [
      "Steady pulls only: never jerk, shake, or lift your dog off the ground.",
      "Not with neck problems, loose or sore teeth, or early after surgery unless we say.",
    ],
    manualSection: S4R,
    sources: ["tploSheet"],
  },
  {
    id: "sit-to-stand",
    name: "Sit-to-stand",
    category: "rear_strength",
    stage: "building",
    goals: ["back_legs", "arthritis", "after_surgery", "senior"],
    purpose:
      "Builds strength in the thigh and hip muscles, like a squat for people.",
    steps: [
      "Ask your dog to sit squarely, with both back legs tucked evenly under the body.",
      "If your dog sits leaning to one side, sit them beside a wall so the weak leg is next to it.",
      "Use a treat held just in front of the nose to lure your dog slowly up to stand.",
      "Pause, then ask for another square sit.",
    ],
    dose: "5 slow repetitions, 1 to 2 times a day.",
    progression: "Build up to 10 to 15 repetitions, 2 to 3 times a day.",
    cautions: [
      "Quality over number: stop when your dog starts sitting crooked or slowly.",
    ],
    manualSection: S4R,
    sources: ["cbOsteoarthritis", "agvpHip", "woofDoctorHind"],
  },
  {
    id: "walking-backward",
    name: "Walking backward",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs"],
    purpose:
      "Makes the back legs lift and reach, building strength and body awareness.",
    steps: [
      "Stand facing your dog in a hallway or beside a wall so they walk straight.",
      "Step slowly toward your dog so they take a few steps backward.",
      "Reward, then repeat.",
    ],
    dose: "3 to 5 steps, 3 times, once a day.",
    cautions: ["Go slowly; never push your dog backward."],
    manualSection: S4R,
    sources: [],
  },
  {
    id: "uphill",
    name: "Uphill walking",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs", "after_surgery"],
    purpose: "Walking up a slope makes the back legs push harder.",
    steps: [
      "Find a gentle slope you can comfortably walk up yourself.",
      "Walk your dog slowly up it on a short leash, straight up.",
      "Zigzag across the slope to make it easier at first.",
    ],
    dose: "2 to 5 trips up, once a day, as part of a walk.",
    progression: "Add more trips, or a slightly steeper slope.",
    cautions: ["Only when your dog is walking well on flat ground."],
    manualSection: S4R,
    sources: ["canapp2009", "ucahRehab"],
  },
  {
    id: "stairs",
    name: "Slow stair climbing",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs", "front_legs"],
    purpose:
      "Going up stairs strengthens the back legs and makes each leg bend more; coming down works the front legs.",
    steps: [
      "Use a short flight of carpeted or non-slip stairs.",
      "Keep your dog on a short leash at your side and climb one step at a time.",
      "Walk down slowly too, staying just below your dog.",
    ],
    dose: "1 to 2 trips up a short flight, once a day.",
    progression: "Add more trips, or go up more slowly.",
    cautions: [
      "Not until we say your dog is ready, especially after knee or hip surgery.",
      "No running or jumping up or down stairs.",
    ],
    manualSection: S4R,
    sources: ["millisDrumLevine"],
  },
  {
    id: "front-feet-up",
    name: "Front feet up",
    category: "rear_strength",
    stage: "advanced",
    goals: ["back_legs"],
    purpose: "Shifts weight onto the back legs to strengthen them.",
    equipment: "A low, stable step, about the height of your dog's wrist.",
    steps: [
      "Guide your dog to put only the front feet up on the step.",
      "Hold the position for a slow count of 5 to 10 while rewarding.",
      "Let your dog step down, then repeat.",
    ],
    dose: "5 repetitions, once a day.",
    progression: "Hold longer, or add a gentle weight shift side to side while up.",
    cautions: ["Use a step that won't slide or tip."],
    sources: ["wsava2014"],
  },
];

/**
 * Starting home plans by body region, matching the regions of the manual's
 * example home protocols. These are the practice's own plans built from the
 * exercises above: the veterinarian picks a phase and adjusts it to the dog
 * and to any surgeon's instructions.
 */
export interface ExercisePlan {
  id: string;
  name: string;
  description: string;
  phases: Array<{ stage: ExerciseStage; when: string; exerciseIds: string[] }>;
}

export const EXERCISE_PLANS: ExercisePlan[] = [
  {
    id: "shoulder",
    name: "Shoulder (after surgery or injury)",
    description: "Shoulder blade to elbow.",
    phases: [
      {
        stage: "early",
        when: "First 2 weeks",
        exerciseIds: ["cold-pack", "rom-shoulder", "rom-elbow", "massage", "controlled-leash-walk", "weight-shifting"],
      },
      {
        stage: "building",
        when: "Weeks 3 to 6",
        exerciseIds: ["controlled-leash-walk", "weight-shifting", "cushion-stand", "cavaletti", "side-stepping"],
      },
      {
        stage: "advanced",
        when: "After week 6, once cleared",
        exerciseIds: ["downhill", "elevated-stepping", "side-stepping", "wheelbarrow", "digging"],
      },
    ],
  },
  {
    id: "elbow",
    name: "Elbow (after surgery or injury)",
    description: "Lower upper arm to wrist.",
    phases: [
      {
        stage: "early",
        when: "First 2 weeks",
        exerciseIds: ["cold-pack", "rom-elbow", "rom-forearm", "rom-wrist", "controlled-leash-walk", "weight-shifting"],
      },
      {
        stage: "building",
        when: "Weeks 3 to 6",
        exerciseIds: ["controlled-leash-walk", "cavaletti", "figure-eights", "cushion-stand", "side-stepping"],
      },
      {
        stage: "advanced",
        when: "After week 6, once cleared",
        exerciseIds: ["downhill", "elevated-stepping", "digging", "wheelbarrow", "crawl"],
      },
    ],
  },
  {
    id: "hip",
    name: "Hip and pelvis (after surgery or injury)",
    description: "Hip joint and pelvis.",
    phases: [
      {
        stage: "early",
        when: "First 2 weeks",
        exerciseIds: ["cold-pack", "rom-hip", "rom-knee", "sling-walk", "controlled-leash-walk", "weight-shifting"],
      },
      {
        stage: "building",
        when: "Weeks 3 to 6",
        exerciseIds: ["sit-to-stand", "cavaletti", "figure-eights", "bootie-good-leg", "hip-stretch"],
      },
      {
        stage: "advanced",
        when: "After week 6, once cleared",
        exerciseIds: ["uphill", "stairs", "walking-backward", "dancing", "slalom"],
      },
    ],
  },
  {
    id: "stifle",
    name: "Knee (after surgery or injury)",
    description: "Lower thigh to ankle, e.g. after cruciate surgery.",
    phases: [
      {
        stage: "early",
        when: "First 2 weeks",
        exerciseIds: ["cold-pack", "rom-knee", "rom-hock", "rom-hip", "controlled-leash-walk", "weight-shifting"],
      },
      {
        stage: "building",
        when: "Weeks 3 to 8",
        exerciseIds: ["sit-to-stand", "cavaletti", "figure-eights", "three-leg-stand", "tape-good-paw"],
      },
      {
        stage: "advanced",
        when: "After week 8, once cleared",
        exerciseIds: ["uphill", "stairs", "tug-high", "walking-backward", "slalom"],
      },
    ],
  },
  {
    id: "senior",
    name: "Senior dog conditioning",
    description:
      "Keeping an older dog strong and moving. Set the goal with the owner first (for example: getting up easily, a daily walk, steps into the house).",
    phases: [
      {
        stage: "early",
        when: "Start here",
        exerciseIds: ["warm-pack", "massage", "passive-range-of-motion", "controlled-leash-walk", "cookie-stretches"],
      },
      {
        stage: "building",
        when: "After 2 to 4 weeks",
        exerciseIds: ["weight-shifting", "sit-to-stand", "cavaletti", "figure-eights", "cushion-stand"],
      },
      {
        stage: "advanced",
        when: "When strong and steady",
        exerciseIds: ["uphill", "side-stepping", "stairs", "three-leg-stand"],
      },
    ],
  },
];

export function findPlan(id: string): ExercisePlan | undefined {
  return EXERCISE_PLANS.find((plan) => plan.id === id);
}

export function findExercise(id: string): HomeExercise | undefined {
  return HOME_EXERCISES.find((exercise) => exercise.id === id);
}

/** Case-insensitive search across name, purpose and goals. */
export function searchExercises(
  query: string,
  filters: { category?: ExerciseCategory | null; goal?: ExerciseGoal | null } = {},
): HomeExercise[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return HOME_EXERCISES.filter((exercise) => {
    if (filters.category && exercise.category !== filters.category) return false;
    if (filters.goal && !exercise.goals.includes(filters.goal)) return false;
    if (words.length === 0) return true;
    const haystack = [
      exercise.name,
      exercise.purpose,
      ...exercise.goals.map((goal) => EXERCISE_GOAL_LABELS[goal]),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** One exercise as owner-facing plain text. */
export function formatExerciseForOwner(exercise: HomeExercise): string {
  const lines = [`${exercise.name}`, `Why: ${exercise.purpose}`];
  if (exercise.equipment) lines.push(`You need: ${exercise.equipment}`);
  lines.push("How:");
  exercise.steps.forEach((step, index) => lines.push(`  ${index + 1}. ${step}`));
  lines.push(`How much: ${exercise.dose}`);
  if (exercise.progression) lines.push(`When it gets easy: ${exercise.progression}`);
  for (const caution of exercise.cautions) lines.push(`Careful: ${caution}`);
  return lines.join("\n");
}

export const HOME_EXERCISES_HEADING = "Home exercises";

/** The block added to home-care instructions for the chosen exercises. */
export function formatExerciseHandout(exercises: HomeExercise[]): string {
  if (exercises.length === 0) return "";
  const parts = [
    `${HOME_EXERCISES_HEADING}:`,
    ...GENERAL_EXERCISE_RULES.map((rule) => `- ${rule}`),
    ...exercises.map(formatExerciseForOwner),
  ];
  return parts.join("\n\n").replace(/\n\n- /g, "\n- ");
}

/**
 * Adds the chosen exercises to what is already in the home-care box. Exercises
 * already in the text (same name line) are skipped so adding twice does not
 * duplicate them.
 */
export function appendExercisesToHomeCare(
  current: string,
  exercises: HomeExercise[],
): string {
  const existing = current.trim();
  const fresh = exercises.filter(
    (exercise) =>
      !new RegExp(`^${escapeRegExp(exercise.name)}$`, "m").test(existing),
  );
  if (fresh.length === 0) return current;
  if (existing.includes(`${HOME_EXERCISES_HEADING}:`)) {
    return `${existing}\n\n${fresh.map(formatExerciseForOwner).join("\n\n")}`;
  }
  const block = formatExerciseHandout(fresh);
  return existing ? `${existing}\n\n${block}` : block;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
