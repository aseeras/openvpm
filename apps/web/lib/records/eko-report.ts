/**
 * Findings read from an Eko Vet+ digital stethoscope report (PDF), and the
 * chart note built from them once a clinician has reviewed them.
 *
 * Eko has no public API: the Vet+ app shares a PDF report plus sound files.
 * The PDF is read with AI into this shape, shown to the clinician as an
 * editable form, and only written to the chart when they confirm it. AI
 * murmur analysis (for example CANINEBEAT) is a screening aid, not a
 * diagnosis, and the note says so.
 */
import {
  VITALS_HEART_RATE_MAX_BPM,
  VITALS_HEART_RATE_MIN_BPM,
} from "./vitals-policy";

export const EKO_MURMUR_STATUSES = ["detected", "not_detected", "unclear"] as const;
export type EkoMurmurStatus = (typeof EKO_MURMUR_STATUSES)[number];

/** Free-text fields are short on purpose: they summarise a one-page report. */
export const EKO_TEXT_MAX_LENGTH = 500;

export interface EkoReportFindings {
  /** Date the recording was made, YYYY-MM-DD. */
  recordedOn: string | null;
  heartRateBpm: number | null;
  murmur: EkoMurmurStatus | null;
  /** Murmur grade on the 1–6 scale. */
  murmurGrade: number | null;
  /** Timing, location, character (for example "systolic, left apex"). */
  murmurDetail: string;
  /** The report's AI analysis result, in its own words. */
  aiResult: string;
  rhythm: string;
  recordingSites: string;
  otherFindings: string;
  /** Pet name printed on the report, used to catch a report filed on the wrong pet. */
  patientNameOnReport: string | null;
  /** Owner name printed on the report, used to tell same-named pets apart. */
  ownerNameOnReport?: string | null;
}

export function emptyEkoFindings(): EkoReportFindings {
  return {
    recordedOn: null,
    heartRateBpm: null,
    murmur: null,
    murmurGrade: null,
    murmurDetail: "",
    aiResult: "",
    rhythm: "",
    recordingSites: "",
    otherFindings: "",
    patientNameOnReport: null,
  };
}

function text(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, EKO_TEXT_MAX_LENGTH)
    : "";
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(`${match[0]}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10) === match[0] ? match[0] : null;
}

function wholeNumber(value: unknown, min: number, max: number): number | null {
  const number =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(number)) return null;
  const rounded = Math.round(number);
  return rounded >= min && rounded <= max ? rounded : null;
}

const ROMAN_GRADES: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
};

function murmurGrade(value: unknown): number | null {
  if (typeof value === "string") {
    const roman = /^\s*(VI|IV|V|I{1,3})\b/i.exec(value);
    if (roman) return ROMAN_GRADES[roman[1]!.toUpperCase()] ?? null;
  }
  return wholeNumber(value, 1, 6);
}

/**
 * Validate the model's JSON reply. Tolerates fences and prose around the
 * object; drops any value outside its allowed range rather than guessing.
 * Returns null when no object is found.
 */
export function parseEkoFindings(reply: string): EkoReportFindings | null {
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
  const record = parsed as Record<string, unknown>;
  const murmur = (EKO_MURMUR_STATUSES as readonly unknown[]).includes(record.murmur)
    ? (record.murmur as EkoMurmurStatus)
    : null;
  const grade = murmurGrade(record.murmurGrade);
  const name = text(record.patientNameOnReport);
  const owner = text(record.ownerNameOnReport);
  return {
    recordedOn: isoDate(record.recordedOn),
    heartRateBpm: wholeNumber(
      record.heartRateBpm,
      Math.max(VITALS_HEART_RATE_MIN_BPM, 1),
      VITALS_HEART_RATE_MAX_BPM,
    ),
    murmur,
    // A grade without a detected murmur is contradictory; keep it only
    // when the report says a murmur was heard.
    murmurGrade: murmur === "not_detected" ? null : grade,
    murmurDetail: text(record.murmurDetail),
    aiResult: text(record.aiResult),
    rhythm: text(record.rhythm),
    recordingSites: text(record.recordingSites),
    otherFindings: text(record.otherFindings),
    patientNameOnReport: name || null,
    ownerNameOnReport: owner || null,
  };
}

/** Loose name comparison: "Bear (demo)" on the chart matches "Bear" on the report. */
export function ekoReportNameMismatch(
  nameOnReport: string | null,
  chartName: string,
): boolean {
  if (!nameOnReport) return false;
  const simplify = (value: string) =>
    value
      .toLowerCase()
      .replace(/\([^)]*\)/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const report = simplify(nameOnReport);
  const chart = simplify(chartName);
  if (!report || !chart) return false;
  return !(
    report === chart ||
    report.split(" ").includes(chart.split(" ")[0]!) ||
    chart.split(" ").includes(report.split(" ")[0]!)
  );
}

const MURMUR_LABELS: Record<EkoMurmurStatus, string> = {
  detected: "Murmur heard",
  not_detected: "No murmur heard",
  unclear: "Murmur unclear",
};

export function ekoMurmurLabel(status: EkoMurmurStatus): string {
  return MURMUR_LABELS[status];
}

const GRADE_ROMAN = ["", "I", "II", "III", "IV", "V", "VI"];

/**
 * The text saved with the heart rate in the patient's vitals. It names the
 * source file and states that the clinician reviewed it, so anyone reading
 * the chart knows where each value came from.
 */
export function formatEkoFindingsNote(
  findings: EkoReportFindings,
  source: { fileName: string; reviewerName: string },
): string {
  const lines: string[] = [
    `Eko Vet+ digital stethoscope report${findings.recordedOn ? ` (${findings.recordedOn})` : ""}, reviewed by ${source.reviewerName}.`,
  ];
  if (findings.murmur) {
    let murmur = MURMUR_LABELS[findings.murmur];
    if (findings.murmur !== "not_detected" && findings.murmurGrade) {
      murmur += `, grade ${GRADE_ROMAN[findings.murmurGrade]}/VI`;
    }
    if (findings.murmurDetail) murmur += ` (${findings.murmurDetail})`;
    lines.push(`Murmur: ${murmur}.`);
  } else if (findings.murmurDetail) {
    lines.push(`Murmur: ${findings.murmurDetail}.`);
  }
  if (findings.rhythm) lines.push(`Rhythm: ${findings.rhythm}.`);
  if (findings.recordingSites) lines.push(`Recording sites: ${findings.recordingSites}.`);
  if (findings.aiResult) {
    lines.push(
      `AI analysis on report: ${findings.aiResult} (screening aid, not a diagnosis).`,
    );
  }
  if (findings.otherFindings) lines.push(`Other: ${findings.otherFindings}.`);
  lines.push(`Source file: ${source.fileName}.`);
  return lines.join("\n").replace(/\.\./g, ".");
}

/** Problem list wording when the clinician chooses to add the murmur. */
export function ekoMurmurProblemDescription(findings: EkoReportFindings): string {
  let description = "Heart murmur";
  if (findings.murmurGrade) {
    description += `, grade ${GRADE_ROMAN[findings.murmurGrade]}/VI`;
  }
  if (findings.murmurDetail) description += ` (${findings.murmurDetail})`;
  return description.slice(0, 500);
}
