import jsPDF from "jspdf";
import { formatCardiacWorkupAsText, type CardiacWorkup } from "./cardiac-workup-shared";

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
 * The reviewed cardiac workup as a PDF for the patient's Documents. The
 * header records who reviewed it and when, and that it began as an AI draft.
 */
export function buildCardiacWorkupPdf(input: {
  workup: CardiacWorkup;
  patientName: string;
  practiceName?: string | null;
  reviewerName: string;
  reviewedAt: Date;
  reportNames: string[];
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
  write("Cardiac workup", 18, "bold", 1);
  write(
    `${input.patientName}${input.practiceName ? ` - ${input.practiceName}` : ""}`,
    11,
    "normal",
    1,
  );
  doc.setTextColor(90, 90, 90);
  write(
    `Reviewed and saved by ${input.reviewerName} on ${input.reviewedAt.toLocaleString("en-US")}. ` +
      "This workup began as an AI draft built from the stethoscope report(s) and chart below; " +
      "AI murmur analysis is a screening aid, not a diagnosis.",
    9,
    "normal",
    1,
  );
  if (input.reportNames.length) {
    write(`Stethoscope reports: ${input.reportNames.join(", ")}`, 9, "normal", 4);
  }
  doc.setTextColor(30, 30, 30);

  for (const block of formatCardiacWorkupAsText(input.workup).split("\n\n")) {
    const [heading, ...body] = block.split("\n");
    write(heading ?? "", 11, "bold", 0.5);
    write(body.join("\n"), 10, "normal", 3);
  }
  return doc.output("blob");
}
