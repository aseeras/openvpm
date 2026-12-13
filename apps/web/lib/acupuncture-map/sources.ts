/**
 * Published sources behind the acupuncture map and its tutorials.
 *
 * Every point location, depth, protocol and safety note in this feature
 * names one of these ids. Anything that does not is shown in the app as
 * "not yet checked against a cited source" so a veterinarian can tell the
 * two apart at a glance. Nothing here is a substitute for the treating
 * veterinarian's training and judgment.
 */

export type SourceId =
  | "jia2023"
  | "liu2025"
  | "bakerMeuten2020"
  | "yue2021"
  | "pc6Vasopressin"
  | "kintzKonegger2022"
  | "kimNam2006"
  | "littlefield2019"
  | "littlefield2020"
  | "cadaverPlacement2017"
  | "merckRobinson"
  | "hayashi2007"
  | "koh2011"
  | "shmalberg2015";

export interface Source {
  id: SourceId;
  /** Short label shown on badges, e.g. "Jia 2023". */
  short: string;
  citation: string;
  url: string;
  /** What kind of evidence this is, in plain words. */
  kind: string;
}

export const SOURCES: Record<SourceId, Source> = {
  jia2023: {
    id: "jia2023",
    short: "Jia 2023",
    citation:
      "Jia Q, Wang Y, Pang H, Fan K, Xie H, Lin J. Retrospective study of acupuncture treatment for canine thoracolumbar intervertebral disc herniation. One Health Advances. 2023;1:22.",
    url: "https://doi.org/10.1186/s44280-023-00022-y",
    kind: "Retrospective clinical study, 94 dogs (open access)",
  },
  liu2025: {
    id: "liu2025",
    short: "Liu 2025",
    citation:
      "Liu W, Pang H, Jia Q, Shiau D-S, Wang Y, Xie H, Hao Z. Acupuncture treatment for cervical intervertebral disc degeneration in canines: a retrospective study. One Health Advances. 2025.",
    url: "https://doi.org/10.1186/s44280-025-00076-0",
    kind: "Retrospective study, 82 dogs, plus a small prospective follow-up (open access)",
  },
  bakerMeuten2020: {
    id: "bakerMeuten2020",
    short: "Baker-Meuten 2020",
    citation:
      "Baker-Meuten A, Wendland T, Shamir SK, Hess AM, Duerr FM. Evaluation of acupuncture for the treatment of pain associated with naturally-occurring osteoarthritis in dogs: a prospective, randomized, placebo-controlled, blinded clinical trial. BMC Veterinary Research. 2020;16:357.",
    url: "https://doi.org/10.1186/s12917-020-02567-1",
    kind: "Randomized, placebo-controlled crossover trial, 32 dogs (open access)",
  },
  yue2021: {
    id: "yue2021",
    short: "Yue 2021",
    citation:
      "Yue I, Shiau DS, Xie H, Ma A. A randomized, blinded, controlled, clinical trial investigating the mitigation effect of acupuncture points PC-6, ST-36 and LI-4 on morphine induced nausea and vomiting in healthy dogs. Am J Trad Chin Vet Med. 2021;16(1):11-18.",
    url: "https://doi.org/10.59565/001c.84317",
    kind: "Randomized controlled trial in healthy dogs (open access)",
  },
  pc6Vasopressin: {
    id: "pc6Vasopressin",
    short: "PC-6 emesis study",
    citation:
      "Effects of acupuncture on vasopressin-induced emesis in conscious dogs. PubMed 15458968.",
    url: "https://pubmed.ncbi.nlm.nih.gov/15458968/",
    kind: "Experimental study in dogs",
  },
  kintzKonegger2022: {
    id: "kintzKonegger2022",
    short: "Kintz Konegger 2022",
    citation:
      "Kintz Konegger A. Comparison between aqua-acupuncture and trazodone on mitigation of fear, anxiety and stress in healthy dogs during routine veterinary examination. Am J Trad Chin Vet Med. 2022;17(1):27-35.",
    url: "https://doi.org/10.59565/001c.83389",
    kind: "Clinical study, 55 dogs over 40 lb (open access)",
  },
  kimNam2006: {
    id: "kimNam2006",
    short: "Kim & Nam 2006",
    citation:
      "Kim M-S, Nam T-C. Electroencephalography (EEG) spectral edge frequency for assessing the sedative effect of acupuncture in dogs. J Vet Med Sci. 2006;68(4):409-411.",
    url: "https://doi.org/10.1292/jvms.68.409",
    kind: "Small experimental study, Miniature Schnauzers 4.2-6.1 kg",
  },
  littlefield2019: {
    id: "littlefield2019",
    short: "Littlefield 2019",
    citation:
      "Littlefield MA. Anatomic review of ten important canine acupuncture points located on the head: Part I. Am J Trad Chin Vet Med. 2019;14(2):55-66.",
    url: "https://doi.org/10.59565/001c.120183",
    kind: "Anatomy review (open access)",
  },
  littlefield2020: {
    id: "littlefield2020",
    short: "Littlefield 2020",
    citation:
      "Littlefield MA. Anatomic review of ten important canine acupuncture points located on the head: Part II. Am J Trad Chin Vet Med. 2020;15(1):57-66.",
    url: "https://doi.org/10.59565/001c.120184",
    kind: "Anatomy review (open access)",
  },
  cadaverPlacement2017: {
    id: "cadaverPlacement2017",
    short: "Point placement 2017",
    citation:
      "Comparison of point placement by veterinary professionals with different levels of acupuncture training in a canine cadaver model. J Acupunct Meridian Stud. 2017. Table 1, anatomical descriptions of point locations.",
    url: "https://doi.org/10.1016/j.jams.2017.08.002",
    kind: "Cadaver study of point location accuracy",
  },
  merckRobinson: {
    id: "merckRobinson",
    short: "Merck Vet Manual",
    citation:
      "Robinson NG. Acupuncture in veterinary patients. Merck Veterinary Manual, professional version. Reviewed 2022, updated 2024.",
    url: "https://www.merckvetmanual.com/therapeutics/integrative-complementary-and-alternative-veterinary-medicine/acupuncture-in-veterinary-patients",
    kind: "Veterinary reference text",
  },
  hayashi2007: {
    id: "hayashi2007",
    short: "Hayashi 2007",
    citation:
      "Hayashi AM, Matera JM, Fonseca Pinto ACB. Evaluation of electroacupuncture treatment for thoracolumbar intervertebral disk disease in dogs. J Am Vet Med Assoc. 2007;231(6):913-918.",
    url: "https://doi.org/10.2460/javma.231.6.913",
    kind: "Prospective controlled study, 50 dogs",
  },
  koh2011: {
    id: "koh2011",
    short: "Koh 2011",
    citation:
      "Koh R. Treatment of \"fly-biting\" seizures with acupuncture and Chinese herbal medicine in a Bichon Frise dog. Am J Trad Chin Vet Med. 2011.",
    url: "https://odc.ocom.edu/s/jai/item/7144",
    kind: "Single case report",
  },
  shmalberg2015: {
    id: "shmalberg2015",
    short: "Shmalberg 2015",
    citation:
      "Shmalberg J, Memon MA. A retrospective analysis of 5,195 patient treatment sessions in an integrative veterinary medicine service: patient characteristics, presenting complaints, and therapeutic interventions. Vet Med Int. 2015.",
    url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC4699059/",
    kind: "Retrospective review of an integrative medicine service (open access)",
  },
};

export function sourceList(ids: readonly SourceId[]): Source[] {
  return [...new Set(ids)].map((id) => SOURCES[id]);
}
