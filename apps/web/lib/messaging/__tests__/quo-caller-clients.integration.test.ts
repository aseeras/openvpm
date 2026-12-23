import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@openpims/db/client";
import {
  clients,
  communications,
  locationMessaging,
  locations,
  patients,
  practices,
  smsConsentEvents,
} from "@openpims/db";

const sendEmail = vi.hoisted(() =>
  vi.fn(async (_input: unknown) => ({ success: true })),
);
vi.mock("@/lib/email", () => ({ sendEmail }));

const { syncQuoCallerToClients, SMS_CALL_CONSENT } =
  await import("@/lib/messaging/quo-caller-clients");

const describeWithPostgres = process.env.QUO_CALLER_CLIENTS_DB_INTEGRATION
  ? describe
  : describe.skip;

describeWithPostgres("new callers become clients", () => {
  it("creates one client per new caller, records consent, and alerts once", async () => {
    const practiceId = randomUUID();
    const locationId = randomUUID();
    const phoneNumberId = `PN${randomUUID().slice(0, 8)}`;
    const callerPhone = `+1813555${String(Date.now()).slice(-4)}`;
    const existingPhone = `+1727555${String(Date.now()).slice(-4)}`;

    await db.insert(practices).values({
      id: practiceId,
      name: "Caller Test Clinic",
      settings: {
        callerClients: { enabled: true },
        inboxAlertEmail: "alerts@example.test",
      },
    });
    await db
      .insert(locations)
      .values({ id: locationId, practiceId, name: "Main", isPrimary: true });
    await db.insert(locationMessaging).values({
      practiceId,
      locationId,
      provider: "quo",
      messagingProfileId: phoneNumberId,
    });
    const [existing] = await db
      .insert(clients)
      .values({
        practiceId,
        firstName: "Old",
        lastName: "Client",
        phone: "(727) 555-" + existingPhone.slice(-4),
      })
      .returning({ id: clients.id });

    try {
      const callId = `AC${randomUUID().replace(/-/g, "")}`;
      // The inbox entry the webhook logged before the client existed.
      await db.insert(communications).values({
        practiceId,
        channel: "phone",
        direction: "inbound",
        subject: "AI agent call notes",
        content: "notes",
        status: "delivered",
        dedupeKey: `quo:summary:${callId}`,
      });
      const call = {
        callId,
        phoneNumberId,
        externalPhone: callerPhone,
        summary: ["Caller wants acupuncture for her dog."],
        nextSteps: [],
        details: [
          { name: "Caller name", value: "Jane Smith" },
          { name: "Email", value: "jane@example.test" },
          { name: "Pet name", value: "Biscuit" },
          { name: "Pet type", value: "dog" },
          { name: "OK to text", value: "yes" },
        ],
        occurredAt: new Date("2026-12-11T15:00:00Z"),
      };

      expect(await syncQuoCallerToClients(call)).toEqual({
        outcome: "created",
        consent: "granted",
      });
      // Quo retries and a second call from the same number never duplicate.
      expect((await syncQuoCallerToClients(call)).outcome).toBe(
        "existing_client",
      );
      expect(
        (
          await syncQuoCallerToClients({
            ...call,
            callId: `${callId}2`,
          })
        ).outcome,
      ).toBe("existing_client");

      const created = await db
        .select()
        .from(clients)
        .where(
          and(
            eq(clients.practiceId, practiceId),
            eq(clients.externalSource, "quo_call"),
          ),
        );
      expect(created).toHaveLength(1);
      const client = created[0]!;
      expect(client).toMatchObject({
        firstName: "Jane",
        lastName: "Smith",
        email: "jane@example.test",
        smsConsent: true,
        smsConsentSource: SMS_CALL_CONSENT.source,
        smsConsentDisclosure: SMS_CALL_CONSENT.snapshot,
      });
      expect(client.notes).toMatch(/^Needs review/);

      const pets = await db
        .select({ name: patients.name, species: patients.species })
        .from(patients)
        .where(eq(patients.clientId, client.id));
      expect(pets).toEqual([{ name: "Biscuit", species: "canine" }]);

      const [entry] = await db
        .select({ clientId: communications.clientId })
        .from(communications)
        .where(eq(communications.dedupeKey, `quo:summary:${callId}`));
      expect(entry?.clientId).toBe(client.id);

      const events = await db
        .select({ action: smsConsentEvents.action })
        .from(smsConsentEvents)
        .where(eq(smsConsentEvents.practiceId, practiceId));
      expect(events).toEqual([{ action: "granted" }]);
      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0]?.[0]).toMatchObject({
        to: "alerts@example.test",
        subject: "Caller Test Clinic: New client from a phone call: Jane Smith",
      });

      // An existing client who says no on a call stops getting texts.
      await db
        .update(clients)
        .set({
          smsConsent: true,
          smsConsentAt: new Date(),
          smsConsentSource: "staff_attested_form:v1",
          smsConsentDisclosure: "x",
        })
        .where(eq(clients.id, existing!.id));
      expect(
        await syncQuoCallerToClients({
          ...call,
          callId: `${callId}3`,
          externalPhone: existingPhone,
          details: [{ name: "Text message consent", value: "No thanks" }],
        }),
      ).toEqual({ outcome: "existing_client", consent: "revoked" });
      const [after] = await db
        .select({ smsConsent: clients.smsConsent })
        .from(clients)
        .where(eq(clients.id, existing!.id));
      expect(after?.smsConsent).toBe(false);
      expect(sendEmail).toHaveBeenCalledTimes(1);

      // A caller who gives the email of an existing client, from a number
      // not on file, is not merged into that client: the email may be
      // misheard or someone else's. They get their own flagged client, and
      // nothing is added to the existing record.
      const [known] = await db
        .insert(clients)
        .values({
          practiceId,
          firstName: "Sam",
          lastName: "Rivera",
          email: "known@example.test",
        })
        .returning({ id: clients.id });
      expect(
        await syncQuoCallerToClients({
          ...call,
          callId: `${callId}5`,
          externalPhone: "+16305550142",
          details: [
            { name: "First name", value: "Sam" },
            { name: "Last name", value: "Sam Rivera" },
            { name: "Email", value: "Known@Example.test" },
            { name: "Pet name", value: "Pepper" },
            { name: "Pet type", value: "Dog" },
            { name: "Pet sex", value: "male, neutered" },
            { name: "Pet age", value: "3 years" },
            { name: "OK to text", value: "Yes" },
          ],
        }),
      ).toMatchObject({ outcome: "created" });
      const [knownAfter] = await db
        .select({ phone: clients.phone, smsConsent: clients.smsConsent })
        .from(clients)
        .where(eq(clients.id, known!.id));
      expect(knownAfter?.phone ?? null).toBeNull();
      expect(knownAfter?.smsConsent ?? false).toBe(false);
      expect(
        await db
          .select({ id: patients.id })
          .from(patients)
          .where(eq(patients.clientId, known!.id)),
      ).toEqual([]);
      const [flagged] = await db
        .select({ id: clients.id, notes: clients.notes })
        .from(clients)
        .where(
          and(
            eq(clients.practiceId, practiceId),
            eq(clients.externalId, "+16305550142"),
          ),
        );
      expect(flagged?.id).not.toBe(known!.id);
      expect(flagged?.notes).toContain("Possible duplicate of Sam Rivera");

      // A caller whose client was removed ("Not using us") and who calls
      // again comes back as a new caller to follow up, once per call.
      await db
        .update(clients)
        .set({ deletedAt: new Date() })
        .where(eq(clients.id, client.id));
      // Replaying the call that made the removed client does not bring it back.
      expect((await syncQuoCallerToClients(call)).outcome).toBe(
        "already_created",
      );
      const again = { ...call, callId: `${callId}6` };
      expect((await syncQuoCallerToClients(again)).outcome).toBe("created");
      expect((await syncQuoCallerToClients(again)).outcome).toBe(
        "existing_client",
      );
      const returning = await db
        .select({ id: clients.id, deletedAt: clients.deletedAt })
        .from(clients)
        .where(
          and(
            eq(clients.practiceId, practiceId),
            eq(clients.externalId, `${callerPhone}#${callId}6`),
          ),
        );
      expect(returning).toHaveLength(1);
      expect(returning[0]!.deletedAt).toBeNull();

      // Without a name nothing is created.
      expect(
        (
          await syncQuoCallerToClients({
            ...call,
            callId: `${callId}4`,
            externalPhone: "+12125550100",
            summary: [],
            details: [{ name: "Reason", value: "Hours?" }],
          })
        ).outcome,
      ).toBe("not_enough_details");
    } finally {
      // SMS consent evidence is append-only, so this disposable practice and
      // its rows stay in the test database (every id is random).
    }
  });
});
