import { describe, expect, it } from "vitest";
import {
  ekoMurmurProblemDescription,
  ekoReportNameMismatch,
  formatEkoFindingsNote,
  parseEkoFindings,
} from "@/lib/records/eko-report";
import {
  formatCardiacWorkupAsText,
  parseCardiacWorkup,
  stripDoses,
} from "@/lib/cardiology/cardiac-workup-shared";
import { buildCardiacWorkupPrompt } from "@/lib/cardiology/cardiac-workup";
import {
  detectUploadMimeType,
  normalizeUploadMimeType,
  uploadBytesMatchMimeType,
} from "@/lib/upload-security";
import {
  CARDIAC_WORKUP_SOURCE,
  EKO_VET_SOURCE,
  patientFileDescription,
  patientFileIsAudio,
  patientFileIsEkoReport,
} from "@/lib/records/file-kinds";

describe("parseEkoFindings", () => {
  it("reads a fenced reply and converts Roman grades", () => {
    const findings = parseEkoFindings(
      '```json\n{"recordedOn":"2026-12-10","heartRateBpm":"132","murmur":"detected","murmurGrade":"III","murmurDetail":"systolic, left apex","aiResult":"Murmur suspected","rhythm":"","recordingSites":"mitral, aortic","otherFindings":"","patientNameOnReport":"Bear"}\n```',
    );
    expect(findings).toMatchObject({
      recordedOn: "2026-12-10",
      heartRateBpm: 132,
      murmur: "detected",
      murmurGrade: 3,
      aiResult: "Murmur suspected",
      patientNameOnReport: "Bear",
    });
  });

  it("drops impossible values instead of guessing", () => {
    const findings = parseEkoFindings(
      '{"recordedOn":"2026-02-31","heartRateBpm":900,"murmur":"maybe","murmurGrade":9}',
    )!;
    expect(findings.recordedOn).toBeNull();
    expect(findings.heartRateBpm).toBeNull();
    expect(findings.murmur).toBeNull();
    expect(findings.murmurGrade).toBeNull();
  });

  it("clears a grade when no murmur was heard", () => {
    expect(parseEkoFindings('{"murmur":"not_detected","murmurGrade":2}')!.murmurGrade).toBeNull();
  });

  it("returns null for a reply with no object", () => {
    expect(parseEkoFindings("I could not read it")).toBeNull();
  });
});

describe("Eko chart text", () => {
  const findings = parseEkoFindings(
    '{"recordedOn":"2026-12-10","heartRateBpm":132,"murmur":"detected","murmurGrade":3,"murmurDetail":"systolic, left apex","aiResult":"Murmur suspected"}',
  )!;

  it("names the reviewer, source file, and that AI is a screening aid", () => {
    const note = formatEkoFindingsNote(findings, { fileName: "bear-eko.pdf", reviewerName: "Dr. Blake" });
    expect(note).toContain("reviewed by Dr. Blake");
    expect(note).toContain("grade III/VI (systolic, left apex)");
    expect(note).toContain("screening aid, not a diagnosis");
    expect(note).toContain("Source file: bear-eko.pdf.");
  });

  it("builds a problem description", () => {
    expect(ekoMurmurProblemDescription(findings)).toBe("Heart murmur, grade III/VI (systolic, left apex)");
  });

  it("flags a report printed for a different pet", () => {
    expect(ekoReportNameMismatch("Bear", "Bear (demo)")).toBe(false);
    expect(ekoReportNameMismatch("Max", "Bear (demo)")).toBe(true);
    expect(ekoReportNameMismatch(null, "Bear")).toBe(false);
  });
});

describe("cardiac workup", () => {
  const reply = JSON.stringify({
    summary: "Grade III/VI left apical systolic murmur in an older small-breed dog.",
    stethoscopeFindings: ["Report 1: murmur suspected"],
    impression: "Most consistent with myxomatous mitral valve disease.",
    differentials: [{ diagnosis: "MMVD", likelihood: "high", supporting: ["breed"], against: [] }],
    staging: "Provisional ACVIM B1 vs B2; echocardiography needed.",
    recommendedDiagnostics: [{ test: "Echocardiogram", why: "confirm and stage", priority: "soon" }],
    redFlags: ["Sleeping respiratory rate over 40/min"],
    homeMonitoring: ["Count sleeping breaths daily"],
    referral: "Cardiology referral for echo.",
    medicationDiscussion: ["Pimobendan 0.25 mg/kg PO q12h if B2 is confirmed"],
    supportiveCare: ["Keep lean body condition"],
    recheck: "6 months",
    ownerSummary: "Bear has a heart murmur.",
    agreementWithVet: "Agrees.",
  });

  it("parses and strips any dose that slipped through", () => {
    const workup = parseCardiacWorkup(reply)!;
    expect(workup.differentials[0]!.likelihood).toBe("high");
    expect(workup.recommendedDiagnostics[0]!.priority).toBe("soon");
    expect(workup.medicationDiscussion[0]).not.toMatch(/0\.25|mg\/kg|q12h/);
    expect(workup.medicationDiscussion[0]).toContain("Pimobendan");
    const text = formatCardiacWorkupAsText(workup);
    expect(text).toContain("AI CARDIAC WORKUP (draft, for veterinarian review)");
    expect(text).toContain("Echocardiogram [soon]");
  });

  it("replaces a bracketed dose cleanly", () => {
    expect(stripDoses("Pimobendan if B2 (dose 0.25 mg/kg PO q12h)")).toBe(
      "Pimobendan if B2 [dose for the treating veterinarian]",
    );
  });

  it("leaves numbers without units alone", () => {
    expect(stripDoses("Recheck sleeping breaths over 40 per minute")).toBe(
      "Recheck sleeping breaths over 40 per minute",
    );
  });

  it("rejects an empty reply", () => {
    expect(parseCardiacWorkup("{}")).toBeNull();
  });

  it("puts chart context and the no-audio note in the prompt", () => {
    const prompt = buildCardiacWorkupPrompt({
      patient: { name: "Bear", species: "dog", breed: "Cavalier", sex: null, dob: "2014-01-01", weightKg: "8.2" },
      allergies: [],
      activeProblems: [],
      medications: [],
      vitals: [{ recordedAt: "2026-12-10", heartRateBpm: 132, respiratoryRateBpm: null, temperatureC: null, mucousMembrane: null, capillaryRefillSec: null, notes: "Eko Vet+ report" }],
      recentAssessments: [],
      reports: [{ label: "Report 1", fileName: "a.pdf", data: new Uint8Array() }],
    });
    expect(prompt).toContain("Breed: Cavalier");
    expect(prompt).toContain("HR 132 bpm");
    expect(prompt).toContain("Heart sound audio is not included");
    expect(prompt).toContain("The veterinarian has not entered an impression.");
  });
});

describe("audio uploads", () => {
  const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0]);
  const m4a = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]);

  it("recognises WAV, MP3, and M4A bytes without confusing WebP", () => {
    expect(detectUploadMimeType(wav)).toBe("audio/wav");
    expect(detectUploadMimeType(webp)).toBe("image/webp");
    expect(detectUploadMimeType(mp3)).toBe("audio/mpeg");
    expect(detectUploadMimeType(m4a)).toBe("audio/mp4");
    expect(uploadBytesMatchMimeType("audio/wav", mp3)).toBe(false);
  });

  it("normalises browser spellings and bare file names", () => {
    expect(normalizeUploadMimeType("audio/x-wav", "a.wav")).toBe("audio/wav");
    expect(normalizeUploadMimeType("audio/x-m4a", "a.m4a")).toBe("audio/mp4");
    expect(normalizeUploadMimeType("", "heart.mp3")).toBe("audio/mpeg");
  });

  it("labels Eko files and saved workups in Documents", () => {
    const sound = { category: "documents", mimeType: "audio/wav", source: EKO_VET_SOURCE };
    expect(patientFileIsAudio(sound)).toBe(true);
    expect(patientFileDescription(sound)).toBe("Sound recording · Eko Vet+ import");
    const pdf = { category: "documents", mimeType: "application/pdf", source: EKO_VET_SOURCE };
    expect(patientFileIsEkoReport(pdf)).toBe(true);
    expect(patientFileDescription(pdf)).toBe("Stethoscope report · Eko Vet+ import");
    expect(
      patientFileDescription({ category: "documents", mimeType: "application/pdf", source: CARDIAC_WORKUP_SOURCE }),
    ).toContain("Cardiac workup");
  });
});

import {
  ekoImportIdempotencyKey,
  matchEkoReport,
  petNameMatches,
  type MatchCandidate,
} from "@/lib/cardiology/eko-auto-import";

describe("automatic Eko filing", () => {
  const pet = (over: Partial<MatchCandidate>): MatchCandidate => ({
    patientId: "p1",
    patientName: "Bear",
    species: "canine",
    ownerFirstName: "Jordan",
    ownerLastName: "Smith",
    daysFromVisit: null,
    ...over,
  });

  it("matches on the first word of the pet name", () => {
    expect(petNameMatches("Bear", "Bear (demo)")).toBe(true);
    expect(petNameMatches("bear smith", "Bear")).toBe(true);
    expect(petNameMatches("Bearington", "Bear")).toBe(false);
  });

  it("files a report to the only patient with that name", () => {
    expect(matchEkoReport({ petName: "Bear", ownerName: null }, [pet({})])).toMatchObject({
      kind: "matched",
      patientId: "p1",
    });
  });

  it("uses the owner surname, then a nearby visit, to break ties", () => {
    const two = [pet({}), pet({ patientId: "p2", ownerLastName: "Lee" })];
    expect(matchEkoReport({ petName: "Bear", ownerName: "Kim Lee" }, two)).toMatchObject({ patientId: "p2" });
    const visit = [pet({ daysFromVisit: 0.2 }), pet({ patientId: "p2", ownerLastName: "Lee" })];
    expect(matchEkoReport({ petName: "Bear", ownerName: null }, visit)).toMatchObject({ patientId: "p1" });
  });

  it("never guesses between two equal candidates", () => {
    const two = [pet({}), pet({ patientId: "p2" })];
    expect(matchEkoReport({ petName: "Bear", ownerName: null }, two).kind).toBe("unmatched");
    expect(matchEkoReport({ petName: null, ownerName: null }, [pet({})]).kind).toBe("unmatched");
    expect(matchEkoReport({ petName: "Max", ownerName: null }, []).kind).toBe("unmatched");
  });

  it("gives the same idempotency key for the same file and phone", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const a = ekoImportIdempotencyKey("key-1", bytes);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(ekoImportIdempotencyKey("key-1", bytes)).toBe(a);
    expect(ekoImportIdempotencyKey("key-2", bytes)).not.toBe(a);
  });
});
