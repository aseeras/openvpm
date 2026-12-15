import { HERBAL_FORMULAS, findFormula } from "@/lib/holistic/tcm-reference";

/**
 * Herbal-only prescribing.
 *
 * Some practices (for example acupuncture and TCVM practices) send patients
 * home with herbal formulas but never prescribe drugs or controlled
 * substances. In that mode the prescription form stays available, but every
 * entry must be an herbal formula or supplement, and names that look like a
 * drug are refused on the server.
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

export type HerbalPrescriptionCheck =
  | { ok: true }
  | { ok: false; reason: "drug"; drug: string; message: string }
  | { ok: false; reason: "unconfirmed"; message: string };

export const HERBAL_ONLY_NOTICE =
  "This practice prescribes herbal formulas and supplements only. No drugs or controlled substances.";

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
}): HerbalPrescriptionCheck {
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
