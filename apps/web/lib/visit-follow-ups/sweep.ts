import { and, asc, eq, gt, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  appointments,
  appointmentTypes,
  bookingPages,
  clients,
  communications,
  emailSuppressions,
  patients,
  practices,
} from "@openpims/db";
import { db } from "@openpims/db/client";
import { appBaseUrl } from "@/lib/app-url";
import {
  hasReservedEmailDomain,
  hasReservedFixturePhone,
} from "@/lib/automated-reminder-policy";
import { sendVisitFollowUpEmail } from "@/lib/email";
import { normalizeEmailSuppressionAddress } from "@/lib/email-suppression";
import { normalizeE164 } from "@/lib/messaging/phone";
import { withSystem, withTenant } from "@/lib/tenant-db";
import { sendClinicText } from "@/lib/texting-assistant/assistant";
import {
  dueFollowUps,
  emailFromFollowUpSubject,
  FOLLOW_UP_LOOKBACK_MS,
  followUpDedupeKey,
  followUpEmailSubject,
  followUpKindFromKey,
  followUpMessage,
  followUpSubject,
  looksLikeSampleRecord,
  REVIEW_REPEAT_AFTER_MS,
  sentByStaffSubject,
  withinSendingHours,
  type FollowUpKind,
} from "./plan";
import { classifyReplyMood } from "./reply-mood";
import { visitFollowUpSettingsFrom, type VisitFollowUpSettings } from "./settings";

export const VISIT_FOLLOW_UP_SMS_SOURCE = "visit_follow_up";

export interface VisitFollowUpRunResult {
  practices: number;
  outsideHours: number;
  visits: number;
  sent: number;
  drafted: number;
  /** Review requests not made because the owner's reply raised a concern. */
  heldForConcern: number;
  /** Duplicates, sample records, or clients with no way to reach them. */
  skipped: number;
  failed: number;
}

type Channel = "sms" | "email";

type PracticeRow = {
  id: string;
  name: string;
  phone: string | null;
  timezone: string | null;
  settings: unknown;
};

async function loadEnabledPractices(): Promise<PracticeRow[]> {
  return withSystem(db, (tx) =>
    tx
      .select({
        id: practices.id,
        name: practices.name,
        phone: practices.phone,
        timezone: practices.timezone,
        settings: practices.settings,
      })
      .from(practices)
      .where(
        and(
          isNull(practices.deletedAt),
          eq(practices.recoveryHold, false),
          sql`${practices.settings} -> 'visitFollowUps' ->> 'mode' in ('draft', 'live')`,
        ),
      ),
  );
}

async function bookingUrlFor(practiceId: string): Promise<string | null> {
  const [page] = await withTenant(db, practiceId, (tx) =>
    tx
      .select({ slug: bookingPages.slug })
      .from(bookingPages)
      .where(
        and(
          eq(bookingPages.practiceId, practiceId),
          eq(bookingPages.published, true),
          isNull(bookingPages.deletedAt),
        ),
      )
      .limit(1),
  );
  if (!page) return null;
  try {
    return `${appBaseUrl()}/book/${encodeURIComponent(page.slug)}`;
  } catch {
    return null;
  }
}

async function loadFinishedVisits(
  practiceId: string,
  from: Date,
  now: Date,
) {
  const reviewSince = new Date(now.getTime() - REVIEW_REPEAT_AFTER_MS);
  return withTenant(db, practiceId, (tx) =>
    tx
      .select({
        id: appointments.id,
        endTime: appointments.endTime,
        clientId: clients.id,
        clientFirstName: clients.firstName,
        clientLastName: clients.lastName,
        clientEmail: clients.email,
        clientPhone: clients.phone,
        preferredContactMethod: clients.preferredContactMethod,
        smsConsent: clients.smsConsent,
        patientName: patients.name,
        patientStatus: patients.status,
        typeName: appointmentTypes.name,
        emailSuppressed: sql<boolean>`${emailSuppressions.id} is not null`,
        isSeededDemo: sql<boolean>`
          coalesce(${practices.settings} -> 'demoData' -> 'clientIds', '[]'::jsonb)
            @> to_jsonb(${appointments.clientId}::text)
          or coalesce(${practices.settings} -> 'demoData' -> 'appointmentIds', '[]'::jsonb)
            @> to_jsonb(${appointments.id}::text)
        `,
        hasLaterVisit: sql<boolean>`exists (
          select 1 from appointments later
          where later.practice_id = ${appointments.practiceId}
            and later.patient_id = ${appointments.patientId}
            and later.id <> ${appointments.id}
            and later.start_time > ${appointments.endTime}
            and later.status not in ('cancelled', 'no_show')
            and later.deleted_at is null
        )`,
        reviewAskedRecently: sql<boolean>`exists (
          select 1 from communications asked
          where asked.practice_id = ${appointments.practiceId}
            and asked.client_id = ${appointments.clientId}
            and asked.dedupe_key like 'followup:review:%'
            and asked.deleted_at is null
            and asked.created_at >= ${reviewSince.toISOString()}::timestamptz
        )`,
      })
      .from(appointments)
      .innerJoin(practices, eq(practices.id, appointments.practiceId))
      .innerJoin(
        patients,
        and(
          eq(patients.id, appointments.patientId),
          eq(patients.practiceId, appointments.practiceId),
          isNull(patients.deletedAt),
        ),
      )
      .innerJoin(
        clients,
        and(
          eq(clients.id, appointments.clientId),
          eq(clients.practiceId, appointments.practiceId),
          isNull(clients.deletedAt),
        ),
      )
      .leftJoin(
        appointmentTypes,
        and(
          eq(appointmentTypes.id, appointments.typeId),
          eq(appointmentTypes.practiceId, appointments.practiceId),
        ),
      )
      .leftJoin(
        emailSuppressions,
        and(
          eq(emailSuppressions.practiceId, appointments.practiceId),
          sql`${emailSuppressions.email} = lower(trim(${clients.email}))`,
          isNull(emailSuppressions.deletedAt),
        ),
      )
      .where(
        and(
          eq(appointments.practiceId, practiceId),
          eq(appointments.status, "checked_out"),
          isNull(appointments.deletedAt),
          gte(appointments.endTime, from),
          lte(appointments.endTime, now),
        ),
      )
      .orderBy(asc(appointments.endTime)),
  );
}

type VisitRow = Awaited<ReturnType<typeof loadFinishedVisits>>[number];

/** Text when the client said yes to texts; otherwise email, if we have one. */
export function pickFollowUpChannel(visit: {
  clientPhone: string | null;
  smsConsent: boolean | null;
  preferredContactMethod: string | null;
  clientEmail: string | null;
  emailSuppressed: boolean;
}): { channel: Channel; to: string } | null {
  const phone = normalizeE164(visit.clientPhone);
  const smsOk =
    Boolean(phone) &&
    visit.smsConsent === true &&
    !hasReservedFixturePhone(visit.clientPhone);
  const email = normalizeEmailSuppressionAddress(visit.clientEmail);
  const emailOk =
    Boolean(email) &&
    !visit.emailSuppressed &&
    !hasReservedEmailDomain(email);
  if (smsOk && (visit.preferredContactMethod !== "email" || !emailOk)) {
    return { channel: "sms", to: phone! };
  }
  if (emailOk) return { channel: "email", to: email! };
  return null;
}

/**
 * For a review request in live mode: did the owner answer the check-in, and
 * how did it sound? Only a happy reply lets the request go out on its own.
 */
async function reviewGate(
  practiceId: string,
  visit: VisitRow,
): Promise<{ decision: "send" | "draft" | "hold"; note?: string }> {
  const replies = await withTenant(db, practiceId, async (tx) => {
    const [checkIn] = await tx
      .select({ createdAt: communications.createdAt })
      .from(communications)
      .where(
        and(
          eq(communications.practiceId, practiceId),
          eq(communications.dedupeKey, followUpDedupeKey("check_in", visit.id)),
          inArray(communications.status, ["sent", "delivered", "read"]),
          isNull(communications.deletedAt),
        ),
      )
      .limit(1);
    if (!checkIn) return null;
    return tx
      .select({ content: communications.content })
      .from(communications)
      .where(
        and(
          eq(communications.practiceId, practiceId),
          eq(communications.clientId, visit.clientId),
          eq(communications.direction, "inbound"),
          inArray(communications.channel, ["sms", "email", "portal"]),
          gt(communications.createdAt, checkIn.createdAt),
          isNull(communications.deletedAt),
        ),
      )
      .orderBy(asc(communications.createdAt))
      .limit(5);
  });
  if (replies === null) return { decision: "draft", note: "no check-in was sent" };
  const text = replies
    .map((reply) => reply.content?.trim() ?? "")
    .filter(Boolean)
    .join("\n");
  if (!text) return { decision: "draft", note: "no reply to the check-in yet" };
  const mood = await classifyReplyMood(text);
  if (mood === "happy") return { decision: "send" };
  if (mood === "concern") {
    return { decision: "hold", note: "owner's reply raised a concern" };
  }
  return { decision: "draft", note: "owner's reply was not clearly happy" };
}

async function saveFollowUpRow(opts: {
  practiceId: string;
  clientId: string;
  channel: Channel;
  subject: string;
  content: string;
  dedupeKey: string;
  status: "draft" | "pending";
  /** Store as already removed: a decision record, never sent. */
  removed?: boolean;
}): Promise<string | null> {
  const [row] = await withTenant(db, opts.practiceId, (tx) =>
    tx
      .insert(communications)
      .values({
        practiceId: opts.practiceId,
        clientId: opts.clientId,
        channel: opts.channel,
        direction: "outbound",
        subject: opts.subject,
        content: opts.content,
        status: opts.status,
        dedupeKey: opts.dedupeKey,
        ...(opts.removed ? { deletedAt: new Date() } : {}),
      })
      .onConflictDoNothing({ target: communications.dedupeKey })
      .returning({ id: communications.id }),
  );
  return row?.id ?? null;
}

async function finishEmailRow(
  practiceId: string,
  id: string,
  result: { success: boolean; id?: string; error?: string },
  subject: string,
) {
  await withTenant(db, practiceId, (tx) =>
    tx
      .update(communications)
      .set({
        status: result.success ? "sent" : "failed",
        ...(result.id ? { providerMessageId: result.id } : {}),
        ...(result.success
          ? {}
          : {
              subject: `${subject} (not sent: ${(result.error ?? "send failed").slice(0, 120)})`.slice(
                0,
                255,
              ),
            }),
      })
      .where(
        and(
          eq(communications.id, id),
          eq(communications.practiceId, practiceId),
          eq(communications.status, "pending"),
        ),
      ),
  );
}

async function sendLive(opts: {
  practice: PracticeRow;
  visit: VisitRow;
  kind: FollowUpKind;
  channel: Channel;
  to: string;
  body: string;
}): Promise<"sent" | "duplicate" | "failed"> {
  const { practice, visit, kind } = opts;
  const dedupeKey = followUpDedupeKey(kind, visit.id);
  const subject = followUpSubject({
    kind,
    patientName: visit.patientName,
    to: opts.to,
    draft: false,
  });
  if (opts.channel === "sms") {
    const result = await sendClinicText({
      practiceId: practice.id,
      to: opts.to,
      body: opts.body,
      clientId: visit.clientId,
      subject,
      dedupeKey,
      sourceId: dedupeKey,
      source: VISIT_FOLLOW_UP_SMS_SOURCE,
    });
    return result.status;
  }
  const id = await saveFollowUpRow({
    practiceId: practice.id,
    clientId: visit.clientId,
    channel: "email",
    subject,
    content: opts.body,
    dedupeKey,
    status: "pending",
  });
  if (!id) return "duplicate";
  let result: { success: boolean; id?: string; error?: string };
  try {
    result = await sendVisitFollowUpEmail({
      to: opts.to,
      subject: followUpEmailSubject(kind, visit.patientName, practice.name),
      text: opts.body,
      practiceName: practice.name,
      practicePhone: practice.phone ?? undefined,
    });
  } catch (error) {
    result = {
      success: false,
      error: error instanceof Error ? error.message : "send failed",
    };
  }
  await finishEmailRow(practice.id, id, result, subject);
  return result.success ? "sent" : "failed";
}

async function runPractice(
  practice: PracticeRow,
  settings: VisitFollowUpSettings,
  now: Date,
  totals: VisitFollowUpRunResult,
) {
  if (!settings.since) return;
  const from = new Date(
    Math.max(
      new Date(settings.since).getTime(),
      now.getTime() - FOLLOW_UP_LOOKBACK_MS,
    ),
  );
  if (from > now) return;
  const timeZone = practice.timezone?.trim() || "America/New_York";
  const visits = await loadFinishedVisits(practice.id, from, now);
  totals.visits += visits.length;
  const bookingUrl =
    settings.rebook.enabled && visits.length > 0
      ? await bookingUrlFor(practice.id)
      : null;
  const reviewAskedThisRun = new Set<string>();

  for (const visit of visits) {
    const due = dueFollowUps(
      {
        visitEnd: visit.endTime,
        typeName: visit.typeName,
        patientDeceased: visit.patientStatus === "deceased",
        hasLaterVisit: visit.hasLaterVisit,
        reviewAskedRecently: visit.reviewAskedRecently,
      },
      settings,
      now,
    );
    if (due.length === 0) continue;
    if (
      visit.isSeededDemo ||
      looksLikeSampleRecord(
        visit.patientName,
        visit.clientFirstName,
        visit.clientLastName,
      )
    ) {
      totals.skipped += due.length;
      continue;
    }
    const target = pickFollowUpChannel(visit);
    if (!target) {
      totals.skipped += due.length;
      continue;
    }

    for (const kind of due) {
      try {
        if (kind === "review") {
          if (reviewAskedThisRun.has(visit.clientId)) {
            totals.skipped++;
            continue;
          }
          reviewAskedThisRun.add(visit.clientId);
        }
        const body = followUpMessage(kind, {
          clientFirstName: visit.clientFirstName,
          patientName: visit.patientName,
          practiceName: practice.name,
          practicePhone: practice.phone,
          visitEnd: visit.endTime,
          timeZone,
          weeksAfter: settings.rebook.weeksAfter,
          reviewUrl: settings.review.url,
          bookingUrl,
        });

        let decision: "send" | "draft" | "hold" =
          settings.mode === "live" ? "send" : "draft";
        let note: string | undefined;
        if (kind === "review" && settings.mode === "live") {
          // Skip the AI check if this visit's review was already handled.
          const [existing] = await withTenant(db, practice.id, (tx) =>
            tx
              .select({ id: communications.id })
              .from(communications)
              .where(
                and(
                  eq(communications.practiceId, practice.id),
                  eq(
                    communications.dedupeKey,
                    followUpDedupeKey(kind, visit.id),
                  ),
                ),
              )
              .limit(1),
          );
          if (existing) {
            totals.skipped++;
            continue;
          }
          ({ decision, note } = await reviewGate(practice.id, visit));
        }

        if (decision === "send") {
          const outcome = await sendLive({
            practice,
            visit,
            kind,
            channel: target.channel,
            to: target.to,
            body,
          });
          if (outcome === "sent") totals.sent++;
          else if (outcome === "failed") totals.failed++;
          else totals.skipped++;
          continue;
        }

        const saved = await saveFollowUpRow({
          practiceId: practice.id,
          clientId: visit.clientId,
          channel: target.channel,
          subject: followUpSubject({
            kind,
            patientName: visit.patientName,
            to: target.to,
            draft: decision === "draft",
            note,
          }),
          content: body,
          dedupeKey: followUpDedupeKey(kind, visit.id),
          status: "draft",
          removed: decision === "hold",
        });
        if (!saved) totals.skipped++;
        else if (decision === "hold") totals.heldForConcern++;
        else totals.drafted++;
      } catch (error) {
        console.error(
          `[visit-follow-ups] ${kind} for appointment ${visit.id} failed`,
          error,
        );
        totals.failed++;
      }
    }
  }
}

/**
 * Hourly sweep: for every practice that turned follow-ups on, send (or
 * draft) the check-ins, rebook reminders, and review requests that are due.
 * Nothing goes out outside 10 AM to 7 PM in the practice's time zone.
 */
export async function runVisitFollowUps(
  now: Date = new Date(),
): Promise<VisitFollowUpRunResult> {
  const totals: VisitFollowUpRunResult = {
    practices: 0,
    outsideHours: 0,
    visits: 0,
    sent: 0,
    drafted: 0,
    heldForConcern: 0,
    skipped: 0,
    failed: 0,
  };
  for (const practice of await loadEnabledPractices()) {
    const settings = visitFollowUpSettingsFrom(practice.settings);
    if (settings.mode === "off") continue;
    totals.practices++;
    if (!withinSendingHours(now, practice.timezone)) {
      totals.outsideHours++;
      continue;
    }
    try {
      await runPractice(practice, settings, now, totals);
    } catch (error) {
      console.error(
        `[visit-follow-ups] practice ${practice.id} sweep failed`,
        error,
      );
      totals.failed++;
    }
  }
  return totals;
}

// ---------------------------------------------------------------------------
// Staff sending a drafted follow-up from the Inbox
// ---------------------------------------------------------------------------

/**
 * Send a follow-up draft (text or email), optionally edited. Returns null
 * when the row is not a follow-up draft, so the caller can fall back.
 */
export async function sendFollowUpDraft(opts: {
  practiceId: string;
  draft: {
    id: string;
    clientId: string | null;
    channel: string;
    subject: string | null;
    content: string | null;
    dedupeKey: string | null;
  };
  content?: string;
  to: string | null;
}): Promise<{ status: "sent" | "duplicate" | "failed"; error?: string } | null> {
  const kind = followUpKindFromKey(opts.draft.dedupeKey);
  if (!kind) return null;
  const body = (opts.content ?? opts.draft.content ?? "").trim();
  if (!body) return { status: "failed", error: "The message is empty." };
  const subject = sentByStaffSubject(opts.draft.subject);

  if (opts.draft.channel === "sms") {
    if (!opts.to) return { status: "failed", error: "No phone number." };
    return sendClinicText({
      practiceId: opts.practiceId,
      to: opts.to,
      body,
      clientId: opts.draft.clientId,
      subject,
      dedupeKey: opts.draft.dedupeKey!,
      draftId: opts.draft.id,
      sourceId: opts.draft.dedupeKey!,
      source: VISIT_FOLLOW_UP_SMS_SOURCE,
    });
  }

  const to = emailFromFollowUpSubject(opts.draft.subject);
  if (!to) return { status: "failed", error: "No email address." };
  const [practice] = await withTenant(db, opts.practiceId, (tx) =>
    tx
      .select({ name: practices.name, phone: practices.phone })
      .from(practices)
      .where(eq(practices.id, opts.practiceId))
      .limit(1),
  );
  const [suppressed] = await withTenant(db, opts.practiceId, (tx) =>
    tx
      .select({ id: emailSuppressions.id })
      .from(emailSuppressions)
      .where(
        and(
          eq(emailSuppressions.practiceId, opts.practiceId),
          eq(emailSuppressions.email, to.toLowerCase()),
          isNull(emailSuppressions.deletedAt),
        ),
      )
      .limit(1),
  );
  if (suppressed) {
    return {
      status: "failed",
      error: "This email address bounced or unsubscribed.",
    };
  }
  const [claimed] = await withTenant(db, opts.practiceId, (tx) =>
    tx
      .update(communications)
      .set({ status: "pending", content: body, subject, createdAt: new Date() })
      .where(
        and(
          eq(communications.id, opts.draft.id),
          eq(communications.practiceId, opts.practiceId),
          eq(communications.status, "draft"),
          isNull(communications.deletedAt),
        ),
      )
      .returning({ id: communications.id }),
  );
  if (!claimed) return { status: "duplicate" };
  let result: { success: boolean; id?: string; error?: string };
  try {
    result = await sendVisitFollowUpEmail({
      to,
      subject: followUpEmailSubject(
        kind,
        patientFromSubject(opts.draft.subject),
        practice?.name ?? "",
      ),
      text: body,
      practiceName: practice?.name ?? "",
      practicePhone: practice?.phone ?? undefined,
    });
  } catch (error) {
    result = {
      success: false,
      error: error instanceof Error ? error.message : "send failed",
    };
  }
  await finishEmailRow(opts.practiceId, claimed.id, result, subject);
  return result.success
    ? { status: "sent" }
    : { status: "failed", error: result.error ?? "send failed" };
}

function patientFromSubject(subject: string | null): string {
  return subject?.match(/\) for (.+?) to /)?.[1] ?? "your pet";
}
