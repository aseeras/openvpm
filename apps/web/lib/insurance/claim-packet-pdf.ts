import jsPDF from "jspdf";

/**
 * Pet insurance claim packet: one PDF an owner can upload to their insurer.
 *
 * Page 1 is the veterinary section most insurers ask for (pet, owner,
 * policy, condition treated, itemized charges, vet attestation). The
 * visit notes for the invoice date follow, since insurers ask for medical
 * records with each claim.
 */

export interface ClaimPacketNote {
  date: string;
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  authorName?: string | null;
}

export interface ClaimPacketData {
  practiceName: string;
  practicePhone?: string;
  practiceEmail?: string;
  veterinarianName?: string;
  insurerName: string;
  policyNumber?: string;
  clientName: string;
  patientName: string;
  species?: string;
  breed?: string;
  sex?: string;
  dob?: string;
  microchip?: string;
  invoiceDate: string;
  invoiceNumber?: string;
  conditionTreated: string;
  firstSignsDate?: string;
  treatmentSummary?: string;
  items: Array<{ description: string; quantity: number; total: string }>;
  total: string;
  paidAmount: string;
  notes: ClaimPacketNote[];
  generatedDate: string;
}

const MARGIN = 18;
const PAGE_WIDTH = 210;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const TEAL: [number, number, number] = [13, 148, 136];
const DARK: [number, number, number] = [40, 40, 40];
const GRAY: [number, number, number] = [110, 110, 110];

function ensureSpace(doc: jsPDF, y: number, needed: number): number {
  if (y + needed > doc.internal.pageSize.getHeight() - 18) {
    doc.addPage();
    return MARGIN;
  }
  return y;
}

function sectionTitle(doc: jsPDF, y: number, title: string): number {
  y = ensureSpace(doc, y, 14);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...TEAL);
  doc.text(title.toUpperCase(), MARGIN, y);
  doc.setDrawColor(220, 220, 220);
  doc.setLineWidth(0.3);
  doc.line(MARGIN, y + 1.8, PAGE_WIDTH - MARGIN, y + 1.8);
  return y + 7;
}

function labelValueRows(
  doc: jsPDF,
  y: number,
  rows: Array<[string, string | undefined]>
): number {
  const colWidth = CONTENT_WIDTH / 2;
  const visible = rows.filter(([, value]) => value && value.trim());
  for (let i = 0; i < visible.length; i += 2) {
    y = ensureSpace(doc, y, 10);
    for (let col = 0; col < 2; col++) {
      const row = visible[i + col];
      if (!row) continue;
      const x = MARGIN + col * colWidth;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(...GRAY);
      doc.text(row[0], x, y);
      doc.setFontSize(10);
      doc.setTextColor(...DARK);
      const value = doc.splitTextToSize(row[1] ?? "", colWidth - 4)[0] ?? "";
      doc.text(value, x, y + 4.5);
    }
    y += 10;
  }
  return y;
}

function paragraph(doc: jsPDF, y: number, text: string, size = 10): number {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(size);
  doc.setTextColor(...DARK);
  const lines: string[] = doc.splitTextToSize(text, CONTENT_WIDTH);
  const lineHeight = size * 0.45;
  for (const line of lines) {
    y = ensureSpace(doc, y, lineHeight + 1);
    doc.text(line, MARGIN, y);
    y += lineHeight;
  }
  return y + 1.5;
}

export function generateClaimPacketPdf(data: ClaimPacketData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "letter" });
  let y = MARGIN;

  // Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...DARK);
  doc.text(data.practiceName, MARGIN, y + 2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...GRAY);
  const contact = [data.practicePhone, data.practiceEmail]
    .filter(Boolean)
    .join("  ·  ");
  if (contact) doc.text(contact, MARGIN, y + 7);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...TEAL);
  doc.text("PET INSURANCE CLAIM", PAGE_WIDTH - MARGIN, y + 2, {
    align: "right",
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...GRAY);
  doc.text("Veterinary section and records", PAGE_WIDTH - MARGIN, y + 7, {
    align: "right",
  });
  y += 16;

  y = sectionTitle(doc, y, "Policy and pet");
  y = labelValueRows(doc, y, [
    ["Insurance company", data.insurerName],
    ["Policy number", data.policyNumber],
    ["Policy holder (owner)", data.clientName],
    ["Pet name", data.patientName],
    ["Species / breed", [data.species, data.breed].filter(Boolean).join(" / ")],
    ["Sex", data.sex],
    ["Date of birth", data.dob],
    ["Microchip", data.microchip],
  ]);

  y = sectionTitle(doc, y + 2, "Visit and condition treated");
  y = labelValueRows(doc, y, [
    ["Date of service", data.invoiceDate],
    ["Invoice", data.invoiceNumber],
    ["First signs noticed", data.firstSignsDate],
    ["Treating veterinarian", data.veterinarianName],
  ]);
  doc.setFontSize(8);
  doc.setTextColor(...GRAY);
  doc.text("Condition / diagnosis", MARGIN, y);
  y = paragraph(doc, y + 4.5, data.conditionTreated.trim());
  y += 2;
  if (data.treatmentSummary?.trim()) {
    doc.setFontSize(8);
    doc.setTextColor(...GRAY);
    doc.text("Treatment given", MARGIN, y);
    y = paragraph(doc, y + 4.5, data.treatmentSummary.trim());
  }

  // Itemized charges
  y = sectionTitle(doc, y + 2, "Itemized charges");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...GRAY);
  doc.text("Description", MARGIN, y);
  doc.text("Qty", PAGE_WIDTH - MARGIN - 32, y, { align: "right" });
  doc.text("Amount", PAGE_WIDTH - MARGIN, y, { align: "right" });
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...DARK);
  for (const item of data.items) {
    const lines: string[] = doc.splitTextToSize(
      item.description || "Service",
      CONTENT_WIDTH - 50
    );
    y = ensureSpace(doc, y, lines.length * 4.5 + 2);
    doc.text(lines, MARGIN, y);
    doc.text(String(item.quantity), PAGE_WIDTH - MARGIN - 32, y, {
      align: "right",
    });
    doc.text(item.total, PAGE_WIDTH - MARGIN, y, { align: "right" });
    y += lines.length * 4.5 + 1.5;
  }
  doc.setDrawColor(220, 220, 220);
  doc.line(PAGE_WIDTH - MARGIN - 70, y, PAGE_WIDTH - MARGIN, y);
  y += 5;
  doc.setFont("helvetica", "bold");
  doc.text("Total", PAGE_WIDTH - MARGIN - 32, y, { align: "right" });
  doc.text(data.total, PAGE_WIDTH - MARGIN, y, { align: "right" });
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.text("Paid by owner", PAGE_WIDTH - MARGIN - 32, y, { align: "right" });
  doc.text(data.paidAmount, PAGE_WIDTH - MARGIN, y, { align: "right" });
  y += 8;

  // Attestation
  y = sectionTitle(doc, y, "Veterinarian statement");
  y = paragraph(
    doc,
    y,
    "I examined this pet and the treatment listed above was medically recommended and performed by a licensed veterinarian. The attached records are true copies of the medical record for this visit.",
    9
  );
  y = ensureSpace(doc, y + 8, 14);
  doc.setDrawColor(150, 150, 150);
  doc.line(MARGIN, y, MARGIN + 85, y);
  doc.line(MARGIN + 105, y, PAGE_WIDTH - MARGIN, y);
  doc.setFontSize(8);
  doc.setTextColor(...GRAY);
  doc.text(
    `Signature${data.veterinarianName ? ` (${data.veterinarianName})` : ""}`,
    MARGIN,
    y + 4
  );
  doc.text("Date", MARGIN + 105, y + 4);

  // Records
  doc.addPage();
  y = MARGIN;
  y = sectionTitle(doc, y, `Medical records: ${data.patientName}`);
  if (data.notes.length === 0) {
    y = paragraph(
      doc,
      y,
      "No finalized visit notes were found for this date. Attach the visit record before sending the claim."
    );
  }
  for (const note of data.notes) {
    y = ensureSpace(doc, y, 16);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...DARK);
    doc.text(
      `Visit ${note.date}${note.authorName ? `  ·  ${note.authorName}` : ""}`,
      MARGIN,
      y
    );
    y += 5.5;
    const sections: Array<[string, string | undefined]> = [
      ["History (S)", note.subjective],
      ["Exam (O)", note.objective],
      ["Assessment (A)", note.assessment],
      ["Plan / treatment (P)", note.plan],
    ];
    for (const [label, text] of sections) {
      if (!text?.trim()) continue;
      y = ensureSpace(doc, y, 10);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(...GRAY);
      doc.text(label, MARGIN, y);
      y = paragraph(doc, y + 4, text.trim(), 9);
    }
    y += 4;
  }

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...GRAY);
    doc.text(
      `${data.practiceName} · Claim packet for ${data.patientName} · Made ${data.generatedDate} · Page ${page} of ${pages}`,
      PAGE_WIDTH / 2,
      doc.internal.pageSize.getHeight() - 9,
      { align: "center" }
    );
  }

  return doc;
}
