import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db } from "@openpims/db/client";
import {
  appointments,
  appointmentTypes,
  clients,
  communications,
  locations,
  patients,
  practices,
} from "@openpims/db";

// Like the real sender: a row with the same dedupe key means "duplicate".
const sendClinicText = vi.hoisted(() =>
  vi.fn(async (input: { dedupeKey: string; body: string }) => {
    const { db: database } = await import("@openpims/db/client");
    const { communications: table } = await import("@openpims/db");
    const { eq: equals } = await import("drizzle-orm");
    const existing = await database
      .select({ id: table.id })
      .from(table)
      .where(equals(table.dedupeKey, input.dedupeKey))
      .limit(1);
    return { status: existing.length ? ("duplicate" as const) : ("sent" as const) };
  }),
);
const sendVisitFollowUpEmail = vi.hoisted(() =>
  vi.fn(async (_input: unknown) => ({ success: true, id: "email-1" })),
);
const classifyReplyMood = vi.hoisted(() =>
  vi.fn(async (_text: string) => "happy" as const),
);
vi.mock("@/lib/texting-assistant/assistant", () => ({ sendClinicText }));
vi.mock("@/lib/email", () => ({ sendVisitFollowUpEmail }));
vi.mock("../reply-mood", () => ({ classifyReplyMood }));

const { runVisitFollowUps } = await import("../sweep");

const describeWithPostgres = process.env.VISIT_FOLLOW_UPS_DB_INTEGRATION
  ? describe
  : describe.skip;

const DAY = 24 * 60 * 60 * 1000;
const TEST_CLINIC = "Follow-up Test Clinic";

describeWithPostgres("visit follow-up sweep", () => {
  it("drafts, sends, gates reviews on a happy reply, and never repeats", async () => {
    const practiceId = randomUUID();
    // 3 PM Eastern on a weekday: inside sending hours.
    const now = new Date("2027-03-10T19:00:00Z");
    const visitEnd = new Date(now.getTime() - 4 * DAY - 60_000);

    // Earlier runs of this test must not take part in this sweep.
    await db
      .update(practices)
      .set({ settings: {} })
      .where(eq(practices.name, TEST_CLINIC));
    await db.insert(practices).values({
      id: practiceId,
      name: TEST_CLINIC,
      phone: "(813) 341-3102",
      timezone: "America/New_York",
      settings: {
        visitFollowUps: {
          mode: "draft",
          since: new Date(now.getTime() - 30 * DAY).toISOString(),
          checkIn: { enabled: true, daysAfter: 2 },
          rebook: { enabled: true, weeksAfter: 3, visitTypes: "acupuncture" },
          review: {
            enabled: true,
            url: "https://g.page/r/test/review",
            daysAfter: 4,
          },
        },
      },
    });
    const locationId = randomUUID();
    await db
      .insert(locations)
      .values({ id: locationId, practiceId, name: "Main", isPrimary: true });
    const [type] = await db
      .insert(appointmentTypes)
      .values({ practiceId, name: "Follow-up acupuncture" })
      .returning({ id: appointmentTypes.id });
    const [client] = await db
      .insert(clients)
      .values({
        practiceId,
        firstName: "Melody",
        lastName: "Owner",
        phone: "(813) 341-0001",
        email: "melody@zenpaws.dev",
        smsConsent: true,
        smsConsentAt: new Date(),
        smsConsentSource: "staff_attested_form:v1",
        smsConsentDisclosure: "Texts about your pet's care.",
      })
      .returning({ id: clients.id });
    const [pet] = await db
      .insert(patients)
      .values({ practiceId, clientId: client!.id, name: "Bear", species: "canine" })
      .returning({ id: patients.id });
    const [deceasedPet] = await db
      .insert(patients)
      .values({
        practiceId,
        clientId: client!.id,
        name: "Old Sam",
        species: "canine",
        status: "deceased",
      })
      .returning({ id: patients.id });
    const [visit] = await db
      .insert(appointments)
      .values({
        practiceId,
        locationId,
        clientId: client!.id,
        patientId: pet!.id,
        typeId: type!.id,
        startTime: new Date(visitEnd.getTime() - 45 * 60_000),
        endTime: visitEnd,
        status: "checked_out",
      })
      .returning({ id: appointments.id });
    await db.insert(appointments).values({
      practiceId,
      locationId,
      clientId: client!.id,
      patientId: deceasedPet!.id,
      typeId: type!.id,
      startTime: new Date(visitEnd.getTime() - 45 * 60_000),
      endTime: visitEnd,
      status: "checked_out",
    });

    // Draft mode: the review is due (day 4) and the check-in is still within
    // its window (day 2 + 3 days), so both wait as drafts. No messages sent.
    const drafted = await runVisitFollowUps(now);
    expect(drafted).toMatchObject({ drafted: 2, sent: 0, failed: 0 });
    expect(sendClinicText).not.toHaveBeenCalled();
    const rows = await db
      .select({
        key: communications.dedupeKey,
        status: communications.status,
        subject: communications.subject,
      })
      .from(communications)
      .where(
        and(
          eq(communications.practiceId, practiceId),
          like(communications.dedupeKey, "followup:%"),
        ),
      );
    expect(rows.map((row) => row.key).sort()).toEqual([
      `followup:check_in:${visit!.id}`,
      `followup:review:${visit!.id}`,
    ]);
    expect(rows.every((row) => row.status === "draft")).toBe(true);
    expect(rows[0]!.subject).toContain("+18133410001");

    // Running again creates nothing new.
    const again = await runVisitFollowUps(now);
    expect(again.drafted).toBe(0);

    // Live mode, three weeks later: the rebook reminder goes out on its own.
    await db
      .update(practices)
      .set({
        settings: {
          visitFollowUps: {
            mode: "live",
            since: new Date(now.getTime() - 30 * DAY).toISOString(),
            checkIn: { enabled: true, daysAfter: 2 },
            rebook: { enabled: true, weeksAfter: 3, visitTypes: "acupuncture" },
            review: {
              enabled: true,
              url: "https://g.page/r/test/review",
              daysAfter: 4,
            },
          },
        },
      })
      .where(eq(practices.id, practiceId));
    const later = new Date(visitEnd.getTime() + 21 * DAY + 60_000);
    later.setUTCHours(19, 0, 0, 0);
    const live = await runVisitFollowUps(later);
    expect(live.sent).toBe(1);
    expect(sendClinicText).toHaveBeenCalledTimes(1);
    expect(sendClinicText.mock.calls[0]![0].dedupeKey).toBe(
      `followup:rebook:${visit!.id}`,
    );
    expect(sendClinicText.mock.calls[0]![0].body).toContain(
      "3 weeks since Bear's last session",
    );

    // A second, live visit: the review only goes out after a happy reply.
    const secondEnd = new Date(later.getTime() - 4 * DAY - 60_000);
    const [second] = await db
      .insert(appointments)
      .values({
        practiceId,
        locationId,
        clientId: client!.id,
        patientId: pet!.id,
        typeId: type!.id,
        startTime: new Date(secondEnd.getTime() - 45 * 60_000),
        endTime: secondEnd,
        status: "checked_out",
      })
      .returning({ id: appointments.id });
    // The first visit's review draft was discarded by staff.
    await db
      .update(communications)
      .set({ deletedAt: new Date() })
      .where(eq(communications.dedupeKey, `followup:review:${visit!.id}`));
    const checkInAt = new Date(secondEnd.getTime() + 2 * DAY);
    await db.insert(communications).values([
      {
        practiceId,
        clientId: client!.id,
        channel: "sms",
        direction: "outbound",
        status: "sent",
        content: "How is Bear doing?",
        dedupeKey: `followup:check_in:${second!.id}`,
        createdAt: checkInAt,
      },
      {
        practiceId,
        clientId: client!.id,
        channel: "sms",
        direction: "inbound",
        status: "read",
        content: "He's doing so much better, thank you!",
        createdAt: new Date(checkInAt.getTime() + 60 * 60_000),
      },
    ]);
    sendClinicText.mockClear();
    const reviewed = await runVisitFollowUps(later);
    expect(classifyReplyMood).toHaveBeenCalledWith(
      "He's doing so much better, thank you!",
    );
    expect(reviewed.sent).toBe(1);
    expect(
      sendClinicText.mock.calls.map((call) => call[0].dedupeKey),
    ).toContain(`followup:review:${second!.id}`);

    await db
      .update(practices)
      .set({ settings: {} })
      .where(eq(practices.id, practiceId));
  });
});
