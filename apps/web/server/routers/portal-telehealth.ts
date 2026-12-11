import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  appointments,
  clients,
  invoices,
  patients,
  practices,
  telehealthTranscriptConsents,
  telehealthVisits,
  users,
} from "@openpims/db";
import type { Database } from "@openpims/db/client";
import { createRouter, portalProcedure } from "../trpc";
import { rateLimit } from "@/lib/rate-limit";
import { billingEnforced, hasHostedFullAccess } from "@/lib/billing/plans";
import {
  channelConnection,
  telehealthVideoConfigured,
  TelehealthVideoUnavailableError,
} from "@/lib/telehealth/kvs";
import {
  TRANSCRIPT_DISCLOSURE_VERSION,
  transcriptDisclosure,
} from "@/lib/telehealth/transcript";
import {
  establishedPatientPredicate,
  isEstablishedPatient,
  TELEHEALTH_NOTES_MAX_LENGTH,
  TELEHEALTH_REASONS,
  telehealthSettings,
} from "@/lib/telehealth/visits";
import {
  licensureSettings,
  needsLocationConfirmation,
  stateListLabel,
  teleAdviceDisclaimer,
  lowerFirstWord,
  TELE_ADVICE_JOIN_EARLY_MS,
  TELE_ADVICE_JOIN_LATE_MS,
  TELE_ADVICE_REASON,
  videoAccessFor,
  type LicensureSettings,
  type VideoAccess,
} from "@/lib/telehealth/tele-advice";

/**
 * Client side of video visits. Portal procedures run in a system-scoped
 * transaction, so every query here is pinned to the session's practice and
 * client explicitly.
 */

const OPEN_STATUSES = ["waiting", "in_call"] as const;

type PortalCtx = {
  db: Database;
  portalClient: { id: string; practiceId: string };
  portalSessionId: string;
};

async function limit(key: string, max: number, windowMs: number) {
  const result = await rateLimit({ key, limit: max, windowMs }).catch(() => ({
    success: false,
  }));
  if (!result.success) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "Too many requests. Please wait a moment or call the clinic.",
    });
  }
}

async function sessionClient(ctx: PortalCtx) {
  const [client] = await ctx.db
    .select({
      id: clients.id,
      practiceId: clients.practiceId,
      firstName: clients.firstName,
      lastName: clients.lastName,
      state: clients.state,
    })
    .from(clients)
    .innerJoin(
      practices,
      and(eq(practices.id, clients.practiceId), isNull(practices.deletedAt)),
    )
    .where(
      and(
        eq(clients.id, ctx.portalClient.id),
        eq(clients.practiceId, ctx.portalClient.practiceId),
        isNull(clients.deletedAt),
      ),
    )
    .limit(1);
  if (!client) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Invalid portal link" });
  }
  return client;
}

async function practiceVideoState(db: Database, practiceId: string) {
  const [practice] = await db
    .select({
      name: practices.name,
      logoUrl: practices.logoUrl,
      settings: practices.settings,
      tier: practices.subscriptionTier,
      billingStatus: practices.billingStatus,
      trialEndsAt: practices.trialEndsAt,
    })
    .from(practices)
    .where(and(eq(practices.id, practiceId), isNull(practices.deletedAt)))
    .limit(1);
  if (!practice) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Invalid portal link" });
  }
  const subscribed =
    !billingEnforced() ||
    hasHostedFullAccess(
      practice.tier,
      practice.billingStatus,
      practice.trialEndsAt,
    );
  return {
    name: practice.name,
    logoUrl: practice.logoUrl,
    configured: telehealthVideoConfigured() && subscribed,
    accepting: telehealthSettings(practice.settings).accepting,
    licensure: licensureSettings(practice.settings),
  };
}

type TeleAdviceSession = { appointmentId: string; paid: boolean };

/**
 * Booked education-only sessions the client can join now, by pet: a
 * tele-advice appointment that is not cancelled or finished and starts
 * within the join window around now. The earliest one wins per pet.
 */
async function teleAdviceSessionsByPet(
  db: Database,
  client: { id: string; practiceId: string },
  licensure: LicensureSettings,
  now: Date = new Date(),
): Promise<Map<string, TeleAdviceSession>> {
  const sessions = new Map<string, TeleAdviceSession>();
  if (licensure.teleAdvice.typeIds.length === 0) return sessions;
  const rows = await db
    .select({
      id: appointments.id,
      patientId: appointments.patientId,
    })
    .from(appointments)
    .where(
      and(
        eq(appointments.practiceId, client.practiceId),
        eq(appointments.clientId, client.id),
        inArray(appointments.typeId, licensure.teleAdvice.typeIds),
        inArray(appointments.status, ["scheduled", "confirmed", "checked_in", "in_exam"]),
        isNull(appointments.deletedAt),
        lt(
          appointments.startTime,
          new Date(now.getTime() + TELE_ADVICE_JOIN_EARLY_MS),
        ),
        gte(
          appointments.startTime,
          new Date(now.getTime() - TELE_ADVICE_JOIN_LATE_MS),
        ),
      ),
    )
    .orderBy(asc(appointments.startTime));
  if (rows.length === 0) return sessions;
  const paidRows = await db
    .select({ appointmentId: invoices.appointmentId })
    .from(invoices)
    .where(
      and(
        eq(invoices.practiceId, client.practiceId),
        inArray(
          invoices.appointmentId,
          rows.map((row) => row.id),
        ),
        eq(invoices.status, "paid"),
        isNull(invoices.deletedAt),
      ),
    );
  const paid = new Set(paidRows.map((row) => row.appointmentId));
  for (const row of rows) {
    if (!row.patientId || sessions.has(row.patientId)) continue;
    sessions.set(row.patientId, {
      appointmentId: row.id,
      paid: paid.has(row.id),
    });
  }
  return sessions;
}

async function openVisitForClient(
  db: Database,
  client: { id: string; practiceId: string },
) {
  const [visit] = await db
    .select({
      id: telehealthVisits.id,
      status: telehealthVisits.status,
      reason: telehealthVisits.reason,
      createdAt: telehealthVisits.createdAt,
      patientId: telehealthVisits.patientId,
      patientName: patients.name,
      patientPhotoUrl: patients.photoUrl,
      startedAt: telehealthVisits.startedAt,
      clinicianName: users.name,
      transcriptStatus: telehealthVisits.transcriptStatus,
    })
    .from(telehealthVisits)
    .innerJoin(patients, eq(patients.id, telehealthVisits.patientId))
    .leftJoin(users, eq(users.id, telehealthVisits.clinicianId))
    .where(
      and(
        eq(telehealthVisits.practiceId, client.practiceId),
        eq(telehealthVisits.clientId, client.id),
        inArray(telehealthVisits.status, [...OPEN_STATUSES]),
        isNull(telehealthVisits.deletedAt),
      ),
    )
    .orderBy(desc(telehealthVisits.createdAt))
    .limit(1);
  return visit ?? null;
}

export const portalTelehealthRouter = createRouter({
  /** Waiting-room state; the page polls this every few seconds. */
  status: portalProcedure.query(async ({ ctx }) => {
    await limit(
      `portal-telehealth-read:${ctx.portalSessionId}`,
      600,
      15 * 60 * 1000,
    );
    const client = await sessionClient(ctx);
    const practice = await practiceVideoState(ctx.db, client.practiceId);
    const pets = await ctx.db
      .select({
        id: patients.id,
        name: patients.name,
        species: patients.species,
        breed: patients.breed,
        photoUrl: patients.photoUrl,
        established: sql<boolean>`${establishedPatientPredicate(client.practiceId, patients.id)}`,
      })
      .from(patients)
      .where(
        and(
          eq(patients.practiceId, client.practiceId),
          eq(patients.clientId, client.id),
          eq(patients.status, "active"),
          isNull(patients.deletedAt),
        ),
      )
      .orderBy(asc(patients.name));

    const teleAdviceSessions = await teleAdviceSessionsByPet(
      ctx.db,
      client,
      practice.licensure,
    );
    const visit = await openVisitForClient(ctx.db, client);
    let ahead = 0;
    if (visit?.status === "waiting") {
      const [row] = await ctx.db
        .select({ total: count() })
        .from(telehealthVisits)
        .where(
          and(
            eq(telehealthVisits.practiceId, client.practiceId),
            eq(telehealthVisits.status, "waiting"),
            lt(telehealthVisits.createdAt, visit.createdAt),
            isNull(telehealthVisits.deletedAt),
          ),
        );
      ahead = row?.total ?? 0;
    }

    // So a client who was turned away, or whose visit just ended, is told so.
    const [lastClosed] = visit
      ? []
      : await ctx.db
          .select({
            id: telehealthVisits.id,
            status: telehealthVisits.status,
            declineReason: telehealthVisits.declineReason,
            reason: telehealthVisits.reason,
            startedAt: telehealthVisits.startedAt,
            endedAt: telehealthVisits.endedAt,
            patientName: patients.name,
            patientPhotoUrl: patients.photoUrl,
            clinicianName: users.name,
          })
          .from(telehealthVisits)
          .innerJoin(patients, eq(patients.id, telehealthVisits.patientId))
          .leftJoin(users, eq(users.id, telehealthVisits.clinicianId))
          .where(
            and(
              eq(telehealthVisits.practiceId, client.practiceId),
              eq(telehealthVisits.clientId, client.id),
              inArray(telehealthVisits.status, ["completed", "declined"]),
              gte(
                telehealthVisits.endedAt,
                new Date(Date.now() - 30 * 60 * 1000),
              ),
              isNull(telehealthVisits.deletedAt),
            ),
          )
          .orderBy(desc(telehealthVisits.endedAt))
          .limit(1);

    return {
      practiceName: practice.name,
      practiceLogoUrl: practice.logoUrl,
      lastClosed: lastClosed ?? null,
      configured: practice.configured,
      accepting: practice.accepting,
      reasons: TELEHEALTH_REASONS,
      teleAdviceReason: TELE_ADVICE_REASON,
      teleAdviceLabel: practice.licensure.teleAdvice.label,
      teleAdviceDisclaimer:
        practice.licensure.teleAdvice.typeIds.length > 0
          ? teleAdviceDisclaimer({
              practiceName: practice.name,
              licensedStates: practice.licensure.licensedStates,
              label: practice.licensure.teleAdvice.label,
            })
          : null,
      // Where pet-specific video care is allowed, for the owner's
      // "my pet is here during the visit" confirmation.
      licensedStatesLabel: stateListLabel(practice.licensure.licensedStates),
      pets: pets.map((pet) => {
        const session = teleAdviceSessions.get(pet.id) ?? null;
        const access = videoAccessFor({
          settings: practice.licensure,
          established: Boolean(pet.established),
          clientState: client.state,
          hasTeleAdviceSession: session !== null,
        });
        return {
          ...pet,
          // Kept for older pages: true when the pet can have any video visit.
          established: access !== null,
          access,
          hasTeleAdviceSession: session !== null,
          teleAdvicePaymentDue:
            session !== null &&
            practice.licensure.teleAdvice.requirePaidInvoice &&
            !session.paid,
          confirmLocation: needsLocationConfirmation(practice.licensure, access),
        };
      }),
      visit: visit
        ? {
            ...visit,
            ahead,
            // What the client is asked to agree to, when the vet asks.
            transcriptDisclosure:
              visit.transcriptStatus === "requested"
                ? transcriptDisclosure({
                    clinicianName: visit.clinicianName,
                    patientName: visit.patientName,
                    practiceName: practice.name,
                  })
                : null,
          }
        : null,
    };
  }),

  /** The client's answer to the veterinarian's transcript request. */
  answerTranscript: portalProcedure
    .input(z.object({ visitId: z.string().guid(), allow: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await limit(`portal-telehealth-transcript:${ctx.portalSessionId}`, 20, 60 * 60 * 1000);
      const client = await sessionClient(ctx);
      const practice = await practiceVideoState(ctx.db, client.practiceId);
      const [visit] = await ctx.db
        .select({
          id: telehealthVisits.id,
          status: telehealthVisits.status,
          transcriptStatus: telehealthVisits.transcriptStatus,
          patientName: patients.name,
          clinicianName: users.name,
        })
        .from(telehealthVisits)
        .innerJoin(patients, eq(patients.id, telehealthVisits.patientId))
        .leftJoin(users, eq(users.id, telehealthVisits.clinicianId))
        .where(
          and(
            eq(telehealthVisits.id, input.visitId),
            eq(telehealthVisits.practiceId, client.practiceId),
            eq(telehealthVisits.clientId, client.id),
            isNull(telehealthVisits.deletedAt),
          ),
        )
        .for("update", { of: telehealthVisits })
        .limit(1);
      if (!visit || visit.status !== "in_call" || visit.transcriptStatus !== "requested") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "There is no transcript request to answer.",
        });
      }
      await ctx.db.insert(telehealthTranscriptConsents).values({
        practiceId: client.practiceId,
        visitId: visit.id,
        clientId: client.id,
        action: input.allow ? "granted" : "declined",
        signerName: `${client.firstName} ${client.lastName}`.trim() || "Client",
        disclosureVersion: TRANSCRIPT_DISCLOSURE_VERSION,
        disclosure: transcriptDisclosure({
          clinicianName: visit.clinicianName,
          patientName: visit.patientName,
          practiceName: practice.name,
        }),
      });
      if (!input.allow) {
        await ctx.db
          .update(telehealthVisits)
          .set({ transcriptStatus: "declined" })
          .where(eq(telehealthVisits.id, visit.id));
        return { transcriptStatus: "declined" as const };
      }
      // The clinician's browser starts recording when it sees "active".
      await ctx.db
        .update(telehealthVisits)
        .set({ transcriptStatus: "active", transcriptError: null })
        .where(eq(telehealthVisits.id, visit.id));
      return { transcriptStatus: "active" as const };
    }),

  /** The client can stop the transcript at any time during the call. */
  stopTranscript: portalProcedure
    .input(z.object({ visitId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const client = await sessionClient(ctx);
      const [visit] = await ctx.db
        .select({
          id: telehealthVisits.id,
          transcriptStatus: telehealthVisits.transcriptStatus,
        })
        .from(telehealthVisits)
        .where(
          and(
            eq(telehealthVisits.id, input.visitId),
            eq(telehealthVisits.practiceId, client.practiceId),
            eq(telehealthVisits.clientId, client.id),
            isNull(telehealthVisits.deletedAt),
          ),
        )
        .for("update")
        .limit(1);
      if (!visit || visit.transcriptStatus !== "active") {
        return { transcriptStatus: visit?.transcriptStatus ?? "off" };
      }
      // The clinician's browser stops recording within a few seconds.
      await ctx.db
        .update(telehealthVisits)
        .set({ transcriptStatus: "stopped" })
        .where(eq(telehealthVisits.id, visit.id));
      return { transcriptStatus: "stopped" as const };
    }),

  /** Ask for a video visit and enter the waiting room. */
  request: portalProcedure
    .input(
      z.object({
        patientId: z.string().guid(),
        reason: z.union([z.enum(TELEHEALTH_REASONS), z.literal(TELE_ADVICE_REASON)]),
        notes: z.string().trim().max(TELEHEALTH_NOTES_MAX_LENGTH).optional(),
        /** The owner confirms the pet is in a licensed state for this call. */
        petInLicensedState: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await limit(
        `portal-telehealth-request:${ctx.portalSessionId}`,
        10,
        60 * 60 * 1000,
      );
      const client = await sessionClient(ctx);
      const practice = await practiceVideoState(ctx.db, client.practiceId);
      if (!practice.configured || !practice.accepting) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Video visits aren't available right now. Please call the clinic.",
        });
      }

      const [pet] = await ctx.db
        .select({ id: patients.id })
        .from(patients)
        .where(
          and(
            eq(patients.id, input.patientId),
            eq(patients.practiceId, client.practiceId),
            eq(patients.clientId, client.id),
            eq(patients.status, "active"),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);
      if (!pet) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Pet not found" });
      }
      const licensure = practice.licensure;
      let appointmentId: string | null = null;
      if (input.reason === TELE_ADVICE_REASON) {
        // Education only: needs a tele-advice session booked for about now.
        const session = (
          await teleAdviceSessionsByPet(ctx.db, client, licensure)
        ).get(pet.id);
        if (!session) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              `We don't see a ${lowerFirstWord(licensure.teleAdvice.label)} session booked for this pet right now. Please check the time on your confirmation or call the clinic.`,
          });
        }
        if (licensure.teleAdvice.requirePaidInvoice && !session.paid) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message:
              `Please pay for your ${lowerFirstWord(licensure.teleAdvice.label)} session first. You'll find it under Invoices in your portal.`,
          });
        }
        appointmentId = session.appointmentId;
      } else {
        const access: VideoAccess | null = videoAccessFor({
          settings: licensure,
          established: await isEstablishedPatient(
            ctx.db,
            client.practiceId,
            pet.id,
          ),
          clientState: client.state,
          hasTeleAdviceSession: false,
        });
        if (!access) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Video visits are for pets we've already seen in person. Please book an in-home first visit.",
          });
        }
        if (
          needsLocationConfirmation(licensure, access) &&
          input.petInLicensedState !== true
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `Please confirm your pet is in ${stateListLabel(licensure.licensedStates)} during the video visit.`,
          });
        }
      }
      if (await openVisitForClient(ctx.db, client)) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "You're already in the waiting room.",
        });
      }

      const [visit] = await ctx.db
        .insert(telehealthVisits)
        .values({
          practiceId: client.practiceId,
          clientId: client.id,
          patientId: pet.id,
          reason: input.reason,
          notes: input.notes ? input.notes : null,
          // A tele-advice visit opens its booked appointment when it starts.
          appointmentId,
        })
        .onConflictDoNothing()
        .returning({ id: telehealthVisits.id });
      if (!visit) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This pet is already in the waiting room.",
        });
      }
      return visit;
    }),

  /** Once the clinician has started the call, get this client's pass in. */
  join: portalProcedure
    .input(z.object({ visitId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      await limit(
        `portal-telehealth-join:${ctx.portalSessionId}`,
        // Signaling links are short-lived, so a long call refreshes a few times.
        60,
        60 * 60 * 1000,
      );
      const client = await sessionClient(ctx);
      const [visit] = await ctx.db
        .select({
          status: telehealthVisits.status,
          roomName: telehealthVisits.videoRoomName,
        })
        .from(telehealthVisits)
        .where(
          and(
            eq(telehealthVisits.id, input.visitId),
            eq(telehealthVisits.practiceId, client.practiceId),
            eq(telehealthVisits.clientId, client.id),
            isNull(telehealthVisits.deletedAt),
          ),
        )
        .limit(1);
      if (!visit || visit.status !== "in_call" || !visit.roomName?.startsWith("arn:")) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "The veterinarian hasn't started this visit yet.",
        });
      }
      try {
        // A fresh viewer id per join, so a reconnect replaces the old one.
        const connection = await channelConnection({
          channelArn: visit.roomName,
          role: "VIEWER",
          clientId: `client-${randomBytes(9).toString("hex")}`,
        });
        return { connection };
      } catch (error) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message:
            error instanceof TelehealthVideoUnavailableError
              ? error.message
              : "Could not connect the video call. Try again.",
        });
      }
    }),

  /** Leave the waiting room before the visit starts. */
  cancel: portalProcedure
    .input(z.object({ visitId: z.string().guid() }))
    .mutation(async ({ ctx, input }) => {
      const client = await sessionClient(ctx);
      const [visit] = await ctx.db
        .update(telehealthVisits)
        .set({ status: "cancelled", endedAt: new Date() })
        .where(
          and(
            eq(telehealthVisits.id, input.visitId),
            eq(telehealthVisits.practiceId, client.practiceId),
            eq(telehealthVisits.clientId, client.id),
            eq(telehealthVisits.status, "waiting"),
          ),
        )
        .returning({ id: telehealthVisits.id });
      return { cancelled: Boolean(visit) };
    }),
});
