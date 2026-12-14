/**
 * References behind the home-exercise library.
 *
 * The exercise wording in this library is the practice's own. These
 * references are where the exercises, doses and cautions were checked, so a
 * veterinarian can look them up. Nothing here replaces the treating
 * veterinarian's judgment for the dog in front of her.
 */

export type ExerciseSourceId =
  | "basicManual"
  | "canapp2009"
  | "neuroRehab2010"
  | "ahvma2023"
  | "wsuProm"
  | "cbNonambulatory"
  | "cbOsteoarthritis"
  | "agvpHip"
  | "woofDoctorHind"
  | "woofDoctorFore"
  | "wsava2014"
  | "dvm360Exercise"
  | "millisDrumLevine"
  | "tploSheet"
  | "ucahRehab"
  | "postOpCold"
  | "asnaWarm"
  | "akcMassage";

export interface ExerciseSource {
  id: ExerciseSourceId;
  /** Short label shown on badges. */
  short: string;
  citation: string;
  url?: string;
  /** What kind of reference this is, in plain words. */
  kind: string;
}

export const EXERCISE_SOURCES: Record<ExerciseSourceId, ExerciseSource> = {
  basicManual: {
    id: "basicManual",
    short: "Basic Therapeutic Exercise manual",
    citation:
      "Caywood D, Berryhill S, Himebaugh TM. A Manual of Basic Therapeutic Exercise for the Dog. Pfizer Animal Health, Veterinary Specialty Team.",
    kind: "Printed rehabilitation manual kept by the practice (not quoted; descriptions here are written in our own words)",
  },
  canapp2009: {
    id: "canapp2009",
    short: "Canapp 2009",
    citation:
      "Canapp SO Jr. Rehabilitation therapy for elbow disorders in dogs. Veterinary Surgery. 2009;38(2):301-307.",
    url: "https://doi.org/10.1111/j.1532-950X.2008.00496.x",
    kind: "Peer-reviewed review article",
  },
  neuroRehab2010: {
    id: "neuroRehab2010",
    short: "Neuro rehab review 2010",
    citation:
      "Physical rehabilitation of the canine neurologic patient. Veterinary Clinics of North America: Small Animal Practice. 2010 (PubMed 19942063).",
    url: "https://pubmed.ncbi.nlm.nih.gov/19942063/",
    kind: "Peer-reviewed review article",
  },
  ahvma2023: {
    id: "ahvma2023",
    short: "JAHVMA 2023",
    citation:
      "Physical rehabilitation article (owner home-exercise table). Journal of the American Holistic Veterinary Medical Association. 2023;72 (Fall):26.",
    url: "https://www.ahvma.org/wp-content/uploads/Vol-72-Physical-Rehab-TBI.pdf",
    kind: "Veterinary journal article",
  },
  wsuProm: {
    id: "wsuProm",
    short: "WSU VTH",
    citation:
      "Washington State University Veterinary Teaching Hospital. Passive range of motion exercises. 2021.",
    url: "https://hospital.vetmed.wsu.edu/2021/05/25/passive-range-of-motion-exercises/",
    kind: "Veterinary teaching hospital client page",
  },
  cbNonambulatory: {
    id: "cbNonambulatory",
    short: "Clinician's Brief (nonambulatory)",
    citation:
      "Rehabilitation for Nonambulatory, Hospitalized Dogs & Cats. Clinician's Brief.",
    url: "https://www.cliniciansbrief.com/article/rehabilitation-nonambulatory-hospitalized-dogs-cats",
    kind: "Veterinary continuing-education article",
  },
  cbOsteoarthritis: {
    id: "cbOsteoarthritis",
    short: "Clinician's Brief (osteoarthritis)",
    citation:
      "Essential Therapeutic Exercises for Dogs With Osteoarthritis. Clinician's Brief.",
    url: "https://www.cliniciansbrief.com/article/5-essential-therapeutic-exercises-dogs-osteoarthritis",
    kind: "Veterinary continuing-education article",
  },
  agvpHip: {
    id: "agvpHip",
    short: "AGVP hip handout",
    citation:
      "Canine Hip Dysplasia Rehabilitation. Client handout, AGVP veterinary practice. 2020.",
    url: "https://www.agvp.co.uk/wp-content/uploads/2020/12/AGVP-Canine-Hip-Dysplasia.pdf",
    kind: "Veterinary practice client handout",
  },
  woofDoctorHind: {
    id: "woofDoctorHind",
    short: "Woof Doctor handout",
    citation:
      "Rehab Exercises for Hindlimbs. Client handout, Woof Doctor veterinary practice. 2024.",
    url: "https://www.woofdoctor.vet/wp-content/uploads/2024/12/WDOW-Rehab-Exercises-for-Hindlimbs.pdf",
    kind: "Veterinary practice client handout",
  },
  woofDoctorFore: {
    id: "woofDoctorFore",
    short: "Woof Doctor forelimb handout",
    citation:
      "Rehab Exercises for Forelimbs. Client handout, Woof Doctor veterinary practice. 2025.",
    url: "https://www.woofdoctor.vet/wp-content/uploads/2025/03/WDOW-Rehab-Exercises-for-Forelimbs.pdf",
    kind: "Veterinary practice client handout",
  },
  wsava2014: {
    id: "wsava2014",
    short: "WSAVA 2014",
    citation:
      "Therapeutic Exercise in Veterinary Rehabilitation. WSAVA World Congress proceedings, 2014 (VIN).",
    url: "https://www.vin.com/apputil/content/defaultadv1.aspx?pId=12886&catId=57119&id=7054715",
    kind: "Veterinary congress proceedings",
  },
  dvm360Exercise: {
    id: "dvm360Exercise",
    short: "dvm360",
    citation: "Therapeutic exercise in veterinary rehabilitation. dvm360.",
    url: "https://www.dvm360.com/view/therapeutic-exercise-veterinary-rehabilitation",
    kind: "Veterinary continuing-education article",
  },
  millisDrumLevine: {
    id: "millisDrumLevine",
    short: "Millis, Drum & Levine",
    citation:
      "Millis DL, Drum M, Levine D. Therapeutic exercises: joint motion, strengthening, endurance, and speed exercises. In: Canine Rehabilitation and Physical Therapy. Elsevier.",
    url: "https://veteriankey.com/therapeutic-exercises-joint-motion-strengthening-endurance-and-speed-exercises/",
    kind: "Veterinary rehabilitation textbook chapter",
  },
  tploSheet: {
    id: "tploSheet",
    short: "TPLO/TTA physio sheet",
    citation:
      "Post-operative rehabilitation for dogs after TPLO or TTA. Owner information sheet, veterinary referral hospital.",
    url: "https://www.wm-referrals.com/images/content/factsheets/pet-owners/information-sheet-physiotherapy-after-TTA-and-TPLO.pdf",
    kind: "Veterinary referral hospital owner handout",
  },
  ucahRehab: {
    id: "ucahRehab",
    short: "UCAH rehab instructions",
    citation:
      "CCL and FHO rehabilitation instructions. Upper Canada Animal Hospital.",
    url: "https://www.ucah.ca/services/CCL-rehab-instructions",
    kind: "Veterinary hospital client instructions",
  },
  postOpCold: {
    id: "postOpCold",
    short: "Post-op instructions",
    citation:
      "Dog post-op instructions. Humane Society of Ventura County veterinary clinic.",
    url: "https://assets.nationbuilder.com/humanesocietyvc/pages/4068/attachments/original/1648580347/Dog_-_Post-Op_Instructions.pdf?1648580347",
    kind: "Veterinary clinic client handout",
  },
  asnaWarm: {
    id: "asnaWarm",
    short: "ASNA warm compress",
    citation:
      "Warm compress client handout. ASNA, published on ASPCApro.",
    url: "https://www.aspcapro.org/sites/default/files/asna_client_warm_compress_handout.pdf",
    kind: "Veterinary clinic client handout",
  },
  akcMassage: {
    id: "akcMassage",
    short: "AKC massage",
    citation:
      "Everything Dog Owners Need to Know About Canine Massage. American Kennel Club.",
    url: "https://www.akc.org/expert-advice/health/dog-massage/",
    kind: "Owner education article",
  },
};

export function exerciseSourceList(ids: ExerciseSourceId[]): ExerciseSource[] {
  return ids.map((id) => EXERCISE_SOURCES[id]);
}
