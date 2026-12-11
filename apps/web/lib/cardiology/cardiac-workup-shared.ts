/**
 * AI cardiac workup types, parsing, and text formatting that the browser can
 * import. The AI call lives in cardiac-workup.ts (server-only).
 *
 * The workup is a DRAFT for a veterinarian: it weighs digital stethoscope
 * reports and the chart, suggests what to confirm, and never gives drug
 * doses. A clinician reviews it before it is saved to the chart.
 */

export const CARDIAC_WORKUP_MAX_REPORTS = 3;
export const CARDIAC_WORKUP_TEXT_MAX_LENGTH = 4000;

export type CardiacLikelihood = "high" | "moderate" | "low";
export type CardiacPriority = "now" | "soon" | "routine";

export interface CardiacDifferential {
  diagnosis: string;
  likelihood: CardiacLikelihood;
  supporting: string[];
  against: string[];
}

export interface CardiacDiagnosticStep {
  test: string;
  why: string;
  priority: CardiacPriority;
}

export interface CardiacWorkup {
  /** Two or three sentences: what the evidence shows overall. */
  summary: string;
  /** What the stethoscope reports show, one line each. */
  stethoscopeFindings: string[];
  impression: string;
  differentials: CardiacDifferential[];
  /** Possible disease stage (for example ACVIM) and what is needed to confirm it. */
  staging: string;
  recommendedDiagnostics: CardiacDiagnosticStep[];
  redFlags: string[];
  homeMonitoring: string[];
  /** When and why to refer to a cardiologist or the primary veterinarian. */
  referral: string;
  /** Medication topics to discuss with the treating veterinarian. No doses. */
  medicationDiscussion: string[];
  /** Non-drug supportive care (diet, exercise, integrative options). */
  supportiveCare: string[];
  recheck: string;
  /** Plain-language explanation the clinician can share with the owner. */
  ownerSummary: string;
  /** Whether the evidence supports the veterinarian's impression, if given. */
  agreementWithVet: string;
}

function str(value: unknown, max = 1200): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function strList(value: unknown, maxItems = 12): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => str(item, 600)).filter(Boolean).slice(0, maxItems);
}

function likelihood(value: unknown): CardiacLikelihood {
  return value === "high" || value === "low" ? value : "moderate";
}

function priority(value: unknown): CardiacPriority {
  return value === "now" || value === "soon" ? value : "routine";
}

/** Validate the model's JSON reply. Returns null when unusable. */
export function parseCardiacWorkup(reply: string): CardiacWorkup | null {
  const start = reply.indexOf("{");
  const end = reply.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const r = parsed as Record<string, unknown>;

  const differentials = Array.isArray(r.differentials)
    ? r.differentials
        .filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
        .map((d) => ({
          diagnosis: str(d.diagnosis, 200),
          likelihood: likelihood(d.likelihood),
          supporting: strList(d.supporting, 8),
          against: strList(d.against, 8),
        }))
        .filter((d) => d.diagnosis)
        .slice(0, 8)
    : [];
  const recommendedDiagnostics = Array.isArray(r.recommendedDiagnostics)
    ? r.recommendedDiagnostics
        .filter((d): d is Record<string, unknown> => !!d && typeof d === "object")
        .map((d) => ({
          test: str(d.test, 200),
          why: str(d.why, 600),
          priority: priority(d.priority),
        }))
        .filter((d) => d.test)
        .slice(0, 10)
    : [];

  const workup: CardiacWorkup = {
    summary: str(r.summary),
    stethoscopeFindings: strList(r.stethoscopeFindings),
    impression: str(r.impression),
    differentials,
    staging: str(r.staging),
    recommendedDiagnostics,
    redFlags: strList(r.redFlags),
    homeMonitoring: strList(r.homeMonitoring),
    referral: str(r.referral),
    medicationDiscussion: strList(r.medicationDiscussion).map(stripDoses),
    supportiveCare: strList(r.supportiveCare),
    recheck: str(r.recheck),
    ownerSummary: str(r.ownerSummary, 2000),
    agreementWithVet: str(r.agreementWithVet),
  };
  if (!workup.summary && !workup.impression && differentials.length === 0) {
    return null;
  }
  return workup;
}

/**
 * The prompt asks for no doses; this is the backstop. A line that still
 * carries a dose (for example "0.25 mg/kg") has the amount removed.
 */
export function stripDoses(line: string): string {
  return line
    .replace(
      /(?:\b(?:dose|dosed at|at)\s+)?\b\d+(?:[.,]\d+)?\s*(?:-|–|to)?\s*(?:\d+(?:[.,]\d+)?)?\s*(?:mg|mcg|µg|ug|g|ml|mL|IU|units?)(?:\s*\/\s*(?:kg|lb|m2|day|dose))?\b(?:\s*(?:PO|IV|IM|SC|SQ|q\s?\d+h|BID|TID|SID|q12h|q8h|q24h))*/gi,
      "[dose for the treating veterinarian]",
    )
    .replace(/\(\s*\[dose for the treating veterinarian\]\s*\)/g, "[dose for the treating veterinarian]")
    .trim();
}

const PRIORITY_LABEL: Record<CardiacPriority, string> = {
  now: "now",
  soon: "soon",
  routine: "routine",
};

/** Plain text for "Copy for visit note" and the saved PDF. */
export function formatCardiacWorkupAsText(workup: CardiacWorkup): string {
  const out: string[] = [];
  const push = (heading: string, lines: string[]) => {
    const body = lines.filter(Boolean);
    if (body.length > 0) out.push(`${heading}\n${body.join("\n")}`);
  };
  push("AI CARDIAC WORKUP (draft, for veterinarian review)", [workup.summary]);
  push("Stethoscope report findings", workup.stethoscopeFindings.map((l) => `- ${l}`));
  push("Impression", [workup.impression]);
  push(
    "Possible diagnoses",
    workup.differentials.map((d) => {
      const parts = [`- ${d.diagnosis} (${d.likelihood} likelihood)`];
      if (d.supporting.length) parts.push(`  For: ${d.supporting.join("; ")}`);
      if (d.against.length) parts.push(`  Against: ${d.against.join("; ")}`);
      return parts.join("\n");
    }),
  );
  push("Staging", [workup.staging]);
  push(
    "Recommended diagnostics",
    workup.recommendedDiagnostics.map(
      (d) => `- ${d.test} [${PRIORITY_LABEL[d.priority]}]${d.why ? `: ${d.why}` : ""}`,
    ),
  );
  push("Red flags", workup.redFlags.map((l) => `- ${l}`));
  push("Home monitoring", workup.homeMonitoring.map((l) => `- ${l}`));
  push("Referral", [workup.referral]);
  push(
    "Medication topics for the treating veterinarian (no doses)",
    workup.medicationDiscussion.map((l) => `- ${l}`),
  );
  push("Supportive care", workup.supportiveCare.map((l) => `- ${l}`));
  push("Recheck", [workup.recheck]);
  push("Agreement with the veterinarian's impression", [workup.agreementWithVet]);
  push("For the owner", [workup.ownerSummary]);
  return out.join("\n\n");
}
