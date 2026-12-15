import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MyDay } from "@/lib/agent/vet-tools";
import { nextWatchStep, watchDay } from "../day";

const visit: MyDay["visits"][number] = {
  appointmentId: "11111111-1111-4111-8111-111111111111",
  time: "9:00 AM–10:00 AM",
  startsAt: "2026-12-15T14:00:00.000Z",
  endsAt: "2026-12-15T15:00:00.000Z",
  status: "confirmed",
  visitType: "Acupuncture",
  veterinarian: "Dr. Vet",
  reasonOrNotes: "  Stiff   hind legs,\n slow on stairs ",
  client: {
    id: "22222222-2222-4222-8222-222222222222",
    name: "Pat Owner",
    phone: "+15555550100",
    address: "12 Palm Way, Tampa, FL 33601",
    directions: "https://www.google.com/maps/dir/?api=1&destination=x",
    notes: null,
  },
  patient: {
    id: "33333333-3333-4333-8333-333333333333",
    name: "Bear",
    species: "canine",
    breed: "Labrador",
    sex: "male",
    age: "11 y",
    allergies: ["chicken (mild)"],
    activeProblems: ["Hip arthritis"],
    vaccinesDueWithin30Days: [],
    chartLink: "/patients/33333333-3333-4333-8333-333333333333",
  },
  visitLink: "/encounters/11111111-1111-4111-8111-111111111111",
};

describe("watch day", () => {
  it("offers one next step for a house call, in order", () => {
    expect(nextWatchStep("scheduled")?.status).toBe("checked_in");
    expect(nextWatchStep("confirmed")?.label).toBe("Arrived");
    expect(nextWatchStep("checked_in")?.status).toBe("in_exam");
    expect(nextWatchStep("in_exam")?.status).toBe("checked_out");
    expect(nextWatchStep("checked_out")).toBeNull();
    expect(nextWatchStep("cancelled")).toBeNull();
  });

  it("keeps the fields a watch needs, short", () => {
    const day = watchDay({ date: "2026-12-15", timeZone: "America/New_York", visitCount: 1, visits: [visit] });
    expect(day.date).toBe("2026-12-15");
    const [v] = day.visits;
    expect(v).toMatchObject({
      id: visit.appointmentId,
      statusLabel: "Confirmed",
      startsAt: "2026-12-15T14:00:00.000Z",
      endsAt: "2026-12-15T15:00:00.000Z",
      reason: "Stiff hind legs, slow on stairs",
      patientName: "Bear",
      patientLine: "Dog · Labrador · 11 y",
      alerts: ["Allergy: chicken (mild)", "Hip arthritis"],
      clientName: "Pat Owner",
      phone: "+15555550100",
      address: "12 Palm Way, Tampa, FL 33601",
      next: { status: "checked_in", label: "Arrived" },
    });
  });

  it("shortens long notes", () => {
    const long = watchDay({
      date: "2026-12-15",
      timeZone: null,
      visitCount: 1,
      visits: [{ ...visit, reasonOrNotes: "x".repeat(400), patient: null, client: null }],
    }).visits[0];
    expect(long.reason?.length).toBe(160);
    expect(long.patientName).toBeNull();
    expect(long.alerts).toEqual([]);
  });

  it("watch endpoints need the native header, same origin and a signed-in staff member", () => {
    for (const path of ["app/api/watch/today/route.ts", "app/api/watch/visit-status/route.ts"]) {
      const route = readFileSync(path, "utf8");
      expect(route).toContain("watchRequestAllowed(req)");
      expect(route).toContain("ctx.session?.user");
    }
    const helpers = readFileSync("lib/watch/route-helpers.ts", "utf8");
    expect(helpers).toContain("isSameOriginRequest(req)");
    const status = readFileSync("app/api/watch/visit-status/route.ts", "utf8");
    expect(status).toContain("caller.appointments.updateStatus");
  });
});

describe("watch assistant", () => {
  it("runs the web app's assistant with follow-ups, and writes only after a tap on Yes", () => {
    const route = readFileSync("app/api/watch/ask/route.ts", "utf8");
    expect(route).toContain("watchRequestAllowed(req)");
    expect(route).toContain("agent.run(");
    expect(route).toContain("history: input.data.history");
    expect(route).toContain("allowWrites: approved");
    expect(route).toContain("call.error === WRITES_DISABLED_ERROR");
  });
});
