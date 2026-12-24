import { HERBAL_FORMULAS, findFormula } from "@/lib/holistic/tcm-reference";

/**
 * Herbal-only prescribing.
 *
 * Some practices (for example acupuncture and TCVM practices) send patients
 * home with herbal formulas but never prescribe drugs or controlled
 * substances. In that mode the prescription form stays available, but every
 * entry must be an herbal formula or supplement, and names that look like a
 * drug are refused on the server.
 *
 * The one exception is a short list of non-controlled injectables (vitamin
 * B12 and Adequan) that the doctor gives during a visit. Those can be
 * recorded on that visit, but not as a stand-alone prescription.
 */

/** Classical formula names offered as suggestions in the prescription form. */
export const HERBAL_FORMULA_SUGGESTIONS: readonly string[] = HERBAL_FORMULAS.map(
  (formula) => formula.name,
);

export function isKnownHerbalFormula(name: string): boolean {
  return findFormula(name.trim()) !== undefined;
}

/**
 * Drug and controlled-substance names commonly used in veterinary practice.
 * Not exhaustive: it catches obvious mistakes. The prescriber still confirms
 * that anything not on the formula list is an herbal or supplement product.
 */
const DRUG_NAMES: readonly string[] = [
  // Controlled substances (DEA schedules II-V) and common sedatives.
  "acepromazine", "alfaxalone", "alprazolam", "buprenorphine", "buprenex",
  "butorphanol", "codeine", "dexmedetomidine", "diazepam", "euthasol",
  "fentanyl", "gabapentin", "hydrocodone", "hydromorphone", "ketamine",
  "lorazepam", "methadone", "midazolam", "morphine", "oxycodone",
  "oxymorphone", "pentobarbital", "phenobarbital", "pregabalin", "propofol",
  "telazol", "tiletamine", "tramadol", "trazodone", "zolazepam", "zenalpha",
  "sileo", "simbadol", "testosterone", "stanozolol", "phentermine",
  // NSAIDs and pain medicine.
  "carprofen", "rimadyl", "meloxicam", "metacam", "grapiprant", "galliprant",
  "robenacoxib", "onsior", "firocoxib", "previcox", "deracoxib", "deramaxx",
  "amantadine", "aspirin", "ibuprofen", "naproxen", "acetaminophen",
  "librela", "bedinvetmab", "solensia", "frunevetmab", "adequan",
  "polysulfated",
  // Steroids, immune and allergy medicine.
  "prednisone", "prednisolone", "dexamethasone", "methylprednisolone",
  "triamcinolone", "budesonide", "cyclosporine", "atopica", "oclacitinib",
  "apoquel", "ilunocitinib", "zenrelia", "lokivetmab", "cytopoint",
  "azathioprine", "mycophenolate", "leflunomide",
  // Antibiotics and antiparasitics.
  "amoxicillin", "clavamox", "clavulanate", "cephalexin", "cefpodoxime",
  "simplicef", "cefovecin", "convenia", "doxycycline", "minocycline",
  "enrofloxacin", "baytril", "marbofloxacin", "zeniquin", "pradofloxacin",
  "metronidazole", "clindamycin", "azithromycin", "trimethoprim",
  "sulfamethoxazole", "chloramphenicol", "fenbendazole", "ivermectin",
  "milbemycin", "selamectin", "moxidectin", "fluralaner", "afoxolaner",
  "sarolaner", "lotilaner", "praziquantel", "pyrantel",
  // Heart, kidney, hormone, GI, seizure and behavior medicine.
  "pimobendan", "vetmedin", "enalapril", "benazepril", "furosemide",
  "spironolactone", "amlodipine", "telmisartan", "atenolol", "diltiazem",
  "digoxin", "sotalol", "methimazole", "levothyroxine", "insulin",
  "vetsulin", "trilostane", "vetoryl", "mitotane", "desmopressin",
  "phenylpropanolamine", "proin", "diethylstilbestrol", "estriol",
  "maropitant", "cerenia", "ondansetron", "metoclopramide", "sucralfate",
  "levetiracetam", "keppra", "zonisamide", "potassium bromide", "fluoxetine",
  "clomipramine", "sertraline", "selegiline", "mirtazapine", "capromorelin",
  "entyce", "elura", "chlorambucil", "lomustine", "toceranib", "palladia",
  "cyclophosphamide", "doxorubicin", "vincristine",
];

function normalize(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
}

/** Returns the drug name found in the text, or null. */
export function findDrugName(medicationName: string): string | null {
  const haystack = normalize(medicationName);
  for (const drug of DRUG_NAMES) {
    if (haystack.includes(` ${drug} `)) return drug;
  }
  return null;
}

/**
 * Non-controlled injectables an herbal-only practice may still give during a
 * visit. Matching keeps digits so "B12" and "B-12" are recognized.
 */
const VISIT_INJECTABLES: readonly { label: string; terms: readonly string[] }[] = [
  {
    label: "Vitamin B12",
    terms: ["vitamin b12", "vitamin b 12", "cyanocobalamin", "cobalamin", "b12", "b 12"],
  },
  {
    label: "Adequan",
    terms: ["polysulfated glycosaminoglycan", "adequan canine", "adequan", "psgag"],
  },
];

export const VISIT_INJECTABLE_LABELS: readonly string[] = VISIT_INJECTABLES.map(
  (item) => item.label,
);

function normalizeWithDigits(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

/** Returns the visit injectable named in the text ("Vitamin B12", "Adequan"), or null. */
export function findVisitInjectable(medicationName: string): string | null {
  const haystack = normalizeWithDigits(medicationName);
  for (const item of VISIT_INJECTABLES) {
    if (item.terms.some((term) => haystack.includes(` ${term} `))) {
      return item.label;
    }
  }
  return null;
}

/** The text with every visit-injectable name removed, to check what is left. */
function withoutVisitInjectables(medicationName: string): string {
  let text = normalizeWithDigits(medicationName);
  const terms = VISIT_INJECTABLES.flatMap((item) => item.terms).sort(
    (a, b) => b.length - a.length,
  );
  for (const term of terms) {
    text = text.split(` ${term} `).join("  ");
  }
  return text;
}

export type HerbalPrescriptionCheck =
  | { ok: true; visitInjectable?: string }
  | { ok: false; reason: "drug"; drug: string; message: string }
  | { ok: false; reason: "visit-only"; injectable: string; message: string }
  | { ok: false; reason: "unconfirmed"; message: string };

export const HERBAL_ONLY_NOTICE =
  "This practice prescribes herbal formulas and supplements only. No drugs or controlled substances. Vitamin B12 and Adequan given during a visit can be recorded on that visit.";

export const HERBAL_CONFIRMATION_LABEL =
  "I confirm this is an herbal formula or supplement, not a drug or controlled substance.";

/**
 * Server and form check for a practice that prescribes herbs only.
 * Known classical formulas pass; anything else needs the prescriber's
 * confirmation, and names that look like a drug are always refused.
 */
export function checkHerbalPrescription(input: {
  medicationName: string;
  herbalConfirmed: boolean;
  /** True when the entry is recorded on a visit (it has an appointment). */
  onVisit?: boolean;
}): HerbalPrescriptionCheck {
  const injectable = findVisitInjectable(input.medicationName);
  if (injectable) {
    const otherDrug = findDrugName(withoutVisitInjectables(input.medicationName));
    if (otherDrug) {
      return {
        ok: false,
        reason: "drug",
        drug: otherDrug,
        message: `"${otherDrug}" looks like a drug. This practice prescribes herbal formulas and supplements only.`,
      };
    }
    if (input.onVisit) return { ok: true, visitInjectable: injectable };
    return {
      ok: false,
      reason: "visit-only",
      injectable,
      message: `${injectable} can only be recorded on a visit, as given during that visit.`,
    };
  }

  const drug = findDrugName(input.medicationName);
  if (drug) {
    return {
      ok: false,
      reason: "drug",
      drug,
      message: `"${drug}" looks like a drug. This practice prescribes herbal formulas and supplements only.`,
    };
  }
  if (isKnownHerbalFormula(input.medicationName) || input.herbalConfirmed) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: "unconfirmed",
    message:
      "Confirm this is an herbal formula or supplement before saving.",
  };
}
