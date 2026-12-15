import type { MyDay } from "@/lib/agent/vet-tools";

/**
 * Shapes the day's visits for the staff Apple Watch app: short fields that
 * fit a small screen, plus the one status step the watch offers next
 * (arrived, start exam, finish), so the watch never has to know the clinic's
 * status rules.
 */

type MyDayVisit = MyDay["visits"][number];

export interface WatchNextStep {
  status: "checked_in" | "in_exam" | "checked_out";
  label: string;
}

export interface WatchVisit {
  id: string;
  time: string;
  /** ISO times, so the watch face can move on to the next visit by itself. */
  startsAt: string;
  endsAt: string;
  status: string;
  statusLabel: string;
  visitType: string | null;
  reason: string | null;
  patientName: string | null;
  patientLine: string | null;
  alerts: string[];
  clientName: string | null;
  phone: string | null;
  address: string | null;
  next: WatchNextStep | null;
}

export interface WatchDay {
  date: string;
  visits: WatchVisit[];
}

const STATUS_LABELS: Record<string, string> = {
  scheduled: "Scheduled",
  confirmed: "Confirmed",
  checked_in: "Arrived",
  in_exam: "In exam",
  checked_out: "Done",
  no_show: "No-show",
  cancelled: "Cancelled",
};

const SPECIES_LABELS: Record<string, string> = {
  canine: "Dog",
  feline: "Cat",
  avian: "Bird",
  rabbit: "Rabbit",
  reptile: "Reptile",
  equine: "Horse",
};

/** The next step a vet takes on a house call, if any. */
export function nextWatchStep(status: string): WatchNextStep | null {
  switch (status) {
    case "scheduled":
    case "confirmed":
      return { status: "checked_in", label: "Arrived" };
    case "checked_in":
      return { status: "in_exam", label: "Start exam" };
    case "in_exam":
      return { status: "checked_out", label: "Finish visit" };
    default:
      return null;
  }
}

function short(text: string | null | undefined, max: number): string | null {
  const clean = text?.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function watchVisit(visit: MyDayVisit): WatchVisit {
  const patient = visit.patient;
  const patientLine = patient
    ? [patient.species ? (SPECIES_LABELS[patient.species] ?? null) : null, patient.breed, patient.age].filter(Boolean).join(" · ") || null
    : null;
  const alerts = patient
    ? [
        ...patient.allergies.map((a) => `Allergy: ${a}`),
        ...patient.activeProblems.slice(0, 3),
      ].slice(0, 5)
    : [];
  return {
    id: visit.appointmentId,
    time: visit.time,
    startsAt: visit.startsAt,
    endsAt: visit.endsAt,
    status: visit.status,
    statusLabel: STATUS_LABELS[visit.status] ?? visit.status,
    visitType: visit.visitType ?? null,
    reason: short(visit.reasonOrNotes, 160),
    patientName: patient?.name ?? null,
    patientLine,
    alerts,
    clientName: visit.client?.name || null,
    phone: visit.client?.phone ?? null,
    address: visit.client?.address ?? null,
    next: nextWatchStep(visit.status),
  };
}

export function watchDay(day: MyDay): WatchDay {
  return { date: day.date, visits: day.visits.map(watchVisit) };
}
