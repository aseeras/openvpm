import jsPDF from "jspdf";
import { formatGaitPtPlanAsText, type GaitPtPlan } from "./pt-plan-shared";

const MARGIN = 18;
const PAGE_WIDTH = 210;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

/** The built-in PDF font is Latin-1 only; swap common symbols for ASCII. */
function latin1(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/→/g, "->")
    .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, "");
}

/**
 * The reviewed physical therapy plan as a PDF for the patient's Documents.
 * The header records who reviewed it and when, that it began as an AI draft,
 * and which video it was made from.
 */
export function buildGaitPtPlanPdf(input: {
  plan: GaitPtPlan;
  patientName: string;
  practiceName?: string | null;
  reviewerName: string;
  reviewedAt: Date;
  videoName: string | null;
}): Blob {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageHeight = doc.internal.pageSize.getHeight();
  let y = MARGIN;

  const write = (text: string, size: number, style: "normal" | "bold" = "normal", gap = 1.5) => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(latin1(text), CONTENT_WIDTH) as string[];
    const lineHeight = size * 0.45;
    for (const line of lines) {
      if (y + lineHeight > pageHeight - MARGIN) {
        doc.addPage();
        y = MARGIN;
      }
      doc.text(line, MARGIN, y);
      y += lineHeight;
    }
    y += gap;
  };

  doc.setTextColor(30, 30, 30);
  write("Physical therapy plan", 18, "bold", 1);
  write(
    `${input.patientName}${input.practiceName ? ` - ${input.practiceName}` : ""}`,
    11,
    "normal",
    1,
  );
  doc.setTextColor(90, 90, 90);
  write(
    `Reviewed and saved by ${input.reviewerName} on ${input.reviewedAt.toLocaleString("en-US")}. ` +
      "This plan began as an AI draft built from still frames of a short gait video, " +
      "the veterinarian's findings, and the chart. Video observations are not a diagnosis.",
    9,
    "normal",
    1,
  );
  write(
    input.videoName ? `Gait video: ${input.videoName}` : "Gait video: not saved to the chart",
    9,
    "normal",
    4,
  );
  doc.setTextColor(30, 30, 30);

  for (const block of formatGaitPtPlanAsText(input.plan).split("\n\n")) {
    const [heading, ...body] = block.split("\n");
    write(heading ?? "", 11, "bold", 0.5);
    write(body.join("\n"), 10, "normal", 3);
  }
  return doc.output("blob");
}
