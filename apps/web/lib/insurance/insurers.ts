/**
 * Common US pet insurers and what their plans say about acupuncture and
 * other complementary care. Used to help staff spot whether an owner's
 * policy is likely to reimburse an acupuncture visit.
 *
 * Coverage changes by plan, state and year. This list is a starting hint
 * only: the owner's own policy wording is what counts. Last reviewed
 * December 2026.
 */

export type AcupunctureCoverage = "included" | "add_on" | "check_plan";

export interface KnownInsurer {
  name: string;
  /** Extra spellings staff might type. Matched case-insensitively. */
  aliases: string[];
  acupuncture: AcupunctureCoverage;
  note: string;
  /** Where the owner signs in to file a claim. */
  claimsUrl: string;
  /** True when the insurer can pay the clinic directly at checkout. */
  directPayToClinic?: boolean;
}

export const KNOWN_INSURERS: readonly KnownInsurer[] = [
  {
    name: "Fetch",
    aliases: ["fetch pet insurance", "fetch by the dodo"],
    acupuncture: "included",
    note: "Acupuncture and sick-visit exam fees are in the base plan.",
    claimsUrl: "https://www.fetchpet.com/",
  },
  {
    name: "Embrace",
    aliases: ["embrace pet insurance"],
    acupuncture: "included",
    note: "Covered when a vet prescribes it for a covered condition.",
    claimsUrl: "https://www.embracepetinsurance.com/",
  },
  {
    name: "Healthy Paws",
    aliases: ["healthypaws", "healthy paws pet insurance"],
    acupuncture: "included",
    note: "Covered when recommended and done by a licensed vet. Exam fees are not covered.",
    claimsUrl: "https://www.healthypawspetinsurance.com/",
  },
  {
    name: "Pumpkin",
    aliases: ["pumpkin pet insurance"],
    acupuncture: "included",
    note: "Covered when a vet prescribes and performs it.",
    claimsUrl: "https://www.pumpkin.care/",
  },
  {
    name: "ASPCA Pet Health Insurance",
    aliases: ["aspca", "aspca pet insurance"],
    acupuncture: "included",
    note: "Alternative therapies such as acupuncture are part of the plan.",
    claimsUrl: "https://www.aspcapetinsurance.com/",
  },
  {
    name: "Spot",
    aliases: ["spot pet insurance"],
    acupuncture: "included",
    note: "Alternative therapy coverage includes acupuncture.",
    claimsUrl: "https://spotpet.com/",
  },
  {
    name: "Pets Best",
    aliases: ["petsbest", "pets best insurance"],
    acupuncture: "included",
    note: "Acupuncture is covered. Herbal and holistic remedies are excluded.",
    claimsUrl: "https://www.petsbest.com/",
  },
  {
    name: "Trupanion",
    aliases: ["trupanion pet insurance"],
    acupuncture: "add_on",
    note: "Only with the Recovery and Complementary Care add-on. Trupanion can pay the clinic directly at checkout.",
    claimsUrl: "https://www.trupanion.com/",
    directPayToClinic: true,
  },
  {
    name: "Lemonade",
    aliases: ["lemonade pet insurance"],
    acupuncture: "add_on",
    note: "Only with the physical therapy add-on.",
    claimsUrl: "https://www.lemonade.com/pet",
  },
  {
    name: "Figo",
    aliases: ["figo pet insurance"],
    acupuncture: "check_plan",
    note: "Depends on the plan and add-ons. Ask the owner to check their policy.",
    claimsUrl: "https://figopetinsurance.com/",
  },
  {
    name: "Nationwide",
    aliases: ["nationwide pet insurance", "nationwide pet"],
    acupuncture: "check_plan",
    note: "Depends on the plan. Ask the owner to check their policy.",
    claimsUrl: "https://www.petinsurance.com/",
  },
];

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Finds a known insurer by the name staff typed, or null. */
export function findKnownInsurer(
  providerName: string | null | undefined
): KnownInsurer | null {
  if (!providerName) return null;
  const typed = normalize(providerName);
  if (!typed) return null;
  for (const insurer of KNOWN_INSURERS) {
    const names = [insurer.name, ...insurer.aliases].map(normalize);
    if (names.includes(typed)) return insurer;
  }
  // Loose match: "Embrace Accident & Illness" still finds Embrace.
  for (const insurer of KNOWN_INSURERS) {
    const name = normalize(insurer.name);
    if (typed.startsWith(`${name} `)) return insurer;
  }
  return null;
}

export function acupunctureCoverageLabel(
  coverage: AcupunctureCoverage | null
): string {
  switch (coverage) {
    case "included":
      return "Usually covers acupuncture";
    case "add_on":
      return "Acupuncture only with an add-on";
    case "check_plan":
      return "Acupuncture depends on the plan";
    default:
      return "Acupuncture coverage unknown";
  }
}
