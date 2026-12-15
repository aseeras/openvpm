import { z } from "zod";
import { ambulatoryWorkspaceSettings } from "@/lib/ambulatory-workspace";
import { eq, and, isNull, desc, sql, ne } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, portalProcedure, publicProcedure } from "../trpc";
import {
  clients,
  patients,
  patientWeights,
  patientAllergies,
  vaccinationRecords,
  prescriptions,
  appointments,
  appointmentTypes,
  invoiceAdjustments,
  invoices,
  communications,
  practices,
  locations,
  clinicalRecordCorrections,
  appointmentCheckIns,
  vitalSigns,
  visitCloseouts,
} from "@openpims/db";
import { users } from "@openpims/db";
import { rateLimit } from "@/lib/rate-limit";
import {
  appointmentCreatedWebhookPayload,
  dispatchAppointmentWebhookAfterCommit,
} from "@/lib/appointment-webhooks";
import { recordActivationAfterAppointmentCreated } from "@/lib/funnel-events-server";
import {
  assertSlotWithinPortalBookingHours,
  buildRequestedSlot,
  filterFutureOpenSlots,
  PORTAL_BOOKING_MAX_DURATION_MINUTES,
  PORTAL_BOOKING_MIN_DURATION_MINUTES,
  PORTAL_BOOKING_REASON_MAX_LENGTH,
  portalBookingWindow,
} from "@/lib/portal/booking";
import {
  findOpenSlotsAcrossWindows,
  intersectAvailabilityWindows,
  slotFitsAvailability,
} from "@/lib/scheduling/availability";
import { providerCoverageForDate } from "@/lib/scheduling/provider-availability";
import { billingEnforced, hasHostedFullAccess } from "@/lib/billing/plans";
import { getChargeableStripeConnectAccountId } from "@/lib/billing/payment-accounts";
import { clinicalDateInput } from "@/lib/records/clinical-inputs";
import {
  PORTAL_ACCESS_TOKEN_MAX_LENGTH,
  portalRateLimitKey,
} from "@/lib/portal/tokens";
import {
  centsToMoney,
  invoiceBalanceCents,
  moneyToCents,
} from "@/lib/billing/invoice-balance";
import {
  INVOICE_PAYMENT_TOKEN_MAX_LENGTH,
  verifyInvoicePaymentToken,
} from "@/lib/billing/invoice-payment-tokens";
import { COMMUNICATION_CONTENT_MAX_LENGTH } from "@/lib/communications/policy";
import { checkInIsOpen, checkInPath } from "@/lib/check-in/link";
import { appointmentRequestMessage } from "@/lib/booking/request-message";
import { latestAssignedToForClient } from "@/lib/communications/assignment";
import { queueInboxAlert } from "@/lib/communications/inbox-alert";
import { stripeConfigured } from "@/lib/stripe-config";
import { not, inArray, lt, gt } from "drizzle-orm";
import { gte, or, isNotNull } from "drizzle-orm";
import { formatDateInputForTimeZone } from "@/lib/date-input";
import {
  listActiveAppointmentLocations,
  resolveAppointmentLocation,
  takeAppointmentSchedulingLock,
} from "@/lib/scheduling/location";
import { normalizePortalBrandColor } from "@/lib/portal/branding";
import {
  FOOD_LABEL_PHOTO_MAX_BYTES,
  FoodLabelUnavailableError,
  readFoodLabelPhoto,
} from "@/lib/portal/food-label-read";
import { AgentNotConfiguredError } from "@/lib/agent/runner";
import { readHostedAiAccess } from "@/lib/billing/ai-access";
import { recordUsage } from "@/lib/billing/usage";
import { lockPracticeForExternalSideEffects } from "@/lib/recovery-hold";
import { detectUploadMimeType } from "@/lib/upload-security";
import { licensureSettings, lowerFirstWord } from "@/lib/telehealth/tele-advice";

/**
 * Tele-advice types are requested from the public form, which records the
 * owner's state and their agreement to the education-only terms.
 */
async function teleAdviceTypeIdsForPractice(
  db: any,
  practiceId: string,
): Promise<string[]> {
  const [practice] = await db
    .select({ settings: practices.settings })
    .from(practices)
    .where(eq(practices.id, practiceId))
    .limit(1);
  return licensureSettings(practice?.settings).teleAdvice.typeIds;
}
import {
  PATIENT_SPECIES,
  PATIENT_SPECIES_LABELS,
} from "@/lib/patients/species";

const portalBookingDateInput = clinicalDateInput("Booking date");
const portalBookingTimeInput = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, {
  message: "Booking time must be in 24-hour HH:MM format.",
});
const invoicePaymentTokenInput = z
  .string()
  .trim()
  .min(1)
  .max(INVOICE_PAYMENT_TOKEN_MAX_LENGTH);
// Transitional input compatibility only. Browser sessions are mandatory and
// this value is never used for authentication; current clients send no token.
const portalTokenCompatibilityInput = z
  .string()
  .trim()
  .min(1)
  .max(PORTAL_ACCESS_TOKEN_MAX_LENGTH)
  .optional();
const portalMessageContentInput = z
  .string()
  .trim()
  .min(1, "Message content is required")
  .max(
    COMMUNICATION_CONTENT_MAX_LENGTH,
    `Message content must be at most ${COMMUNICATION_CONTENT_MAX_LENGTH} characters.`,
  );
const PORTAL_READ_RATE_LIMIT = {
  limit: 120,
  windowMs: 15 * 60 * 1000,
  message:
    "Too many portal requests. Please try again later or call the clinic.",
};
const PORTAL_READ_IP_RATE_LIMIT = {
  limit: 300,
  windowMs: 15 * 60 * 1000,
  message:
    "Too many portal requests. Please try again later or call the clinic.",
};
const PORTAL_SLOTS_IP_RATE_LIMIT = {
  limit: 120,
  windowMs: 15 * 60 * 1000,
  message:
    "Too many availability requests. Please try again later or call the clinic.",
};
const PORTAL_BOOK_IP_RATE_LIMIT = {
  limit: 20,
  windowMs: 60 * 60 * 1000,
  message: "Too many requests. Please try again later or call the clinic.",
};
const PORTAL_MESSAGE_IP_RATE_LIMIT = {
  limit: 30,
  windowMs: 60 * 60 * 1000,
  message:
    "Too many portal messages. Please try again later or call the clinic.",
};
const PORTAL_PET_IP_RATE_LIMIT = {
  limit: 20,
  windowMs: 60 * 60 * 1000,
  message: "Too many requests. Please try again later or call the clinic.",
};
const PORTAL_PET_TOKEN_RATE_LIMIT = {
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Too many requests. Please try again later or call the clinic.",
};
/** Clients add their own first pets; larger households go through the clinic. */
export const PORTAL_SELF_ADDED_PET_LIMIT = 10;
const PORTAL_MESSAGE_TOKEN_RATE_LIMIT = {
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message:
    "Too many portal messages. Please try again later or call the clinic.",
};

function activePracticeWhere(practiceId: string) {
  return and(eq(practices.id, practiceId), isNull(practices.deletedAt));
}

function invalidPortalLink(): TRPCError {
  return new TRPCError({
    code: "NOT_FOUND",
    message: "Invalid portal link",
  });
}

async function assertPortalRateLimit(input: {
  key: string;
  limit: number;
  windowMs: number;
  message: string;
}) {
  try {
    const { success } = await rateLimit({
      key: input.key,
      limit: input.limit,
      windowMs: input.windowMs,
    });
    if (success) return;
  } catch (err) {
    console.error("[portal] rate limit failed:", err);
  }

  throw new TRPCError({
    code: "TOO_MANY_REQUESTS",
    message: input.message,
  });
}

async function assertPortalReadRateLimit(sessionId: string) {
  await assertPortalRateLimit({
    key: portalRateLimitKey("portal-read", sessionId),
    ...PORTAL_READ_RATE_LIMIT,
  });
}

async function assertPortalIpRateLimit(
  ip: string | null | undefined,
  input: {
    keyPrefix: string;
    limit: number;
    windowMs: number;
    message: string;
  },
) {
  const clientIp = ip || "unknown";
  await assertPortalRateLimit({
    key: `${input.keyPrefix}:ip:${clientIp}`,
    limit: input.limit,
    windowMs: input.windowMs,
    message: input.message,
  });
}

// Food label photos cost an AI call each: a few per hour is plenty for an
// owner setting up a feeding guide.
const PORTAL_FOOD_LABEL_IP_RATE_LIMIT = {
  limit: 30,
  windowMs: 60 * 60 * 1000,
  message: "Too many food label photos. Please type the calories in instead.",
};

const PORTAL_FOOD_LABEL_SESSION_RATE_LIMIT = {
  limit: 10,
  windowMs: 60 * 60 * 1000,
  message: "Too many food label photos. Please type the calories in instead.",
};

async function getClientForPortalSession(
  db: any,
  sessionClient: { id: string; practiceId: string },
) {
  const [client] = await db
    .select()
    .from(clients)
    .where(
      and(
        eq(clients.id, sessionClient.id),
        eq(clients.practiceId, sessionClient.practiceId),
        isNull(clients.deletedAt),
      ),
    )
    .limit(1);
  if (!client) throw invalidPortalLink();

  const [practice] = await db
    .select({ id: practices.id })
    .from(practices)
    .where(activePracticeWhere(sessionClient.practiceId))
    .limit(1);
  if (!practice) throw invalidPortalLink();
  return client;
}

async function practiceTimeZone(
  db: any,
  practiceId: string,
): Promise<string | null> {
  const [practice] = await db
    .select({ timezone: practices.timezone })
    .from(practices)
    .where(activePracticeWhere(practiceId))
    .limit(1);
  if (!practice) {
    throw invalidPortalLink();
  }
  return practice.timezone ?? null;
}

async function practiceTimeZoneAndTeleAdviceTypes(
  db: any,
  practiceId: string,
): Promise<{
  timezone: string | null;
  teleAdviceTypeIds: string[];
  teleAdviceLabel: string;
}> {
  const [practice] = await db
    .select({ timezone: practices.timezone, settings: practices.settings })
    .from(practices)
    .where(activePracticeWhere(practiceId))
    .limit(1);
  if (!practice) {
    throw invalidPortalLink();
  }
  const { teleAdvice } = licensureSettings(practice.settings);
  return {
    timezone: practice.timezone ?? null,
    teleAdviceTypeIds: teleAdvice.typeIds,
    teleAdviceLabel: teleAdvice.label,
  };
}

async function practicePortalProfile(db: any, practiceId: string) {
  const [practice] = await db
    .select({
      name: practices.name,
      logoUrl: practices.logoUrl,
      address: practices.address,
      phone: practices.phone,
      email: practices.email,
      timezone: practices.timezone,
      settings: practices.settings,
    })
    .from(practices)
    .where(activePracticeWhere(practiceId))
    .limit(1);

  if (!practice) {
    throw invalidPortalLink();
  }

  return {
    name: practice.name?.trim() || "Veterinary Practice",
    logoUrl: practice.logoUrl ?? null,
    brandColor: normalizePortalBrandColor(
      (practice.settings as { brandColor?: unknown } | null)?.brandColor,
    ),
    address: practice.address ?? null,
    phone: practice.phone ?? null,
    email: practice.email ?? null,
    timezone: practice.timezone ?? null,
    // Practices that never prescribe hide refill shortcuts in the portal.
    prescribesMedications: ambulatoryWorkspaceSettings(practice.settings)
      .prescribesMedications,
  };
}

function formatPortalSlotTime(date: Date, timeZone?: string | null): string {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        hour: "2-digit",
        minute: "2-digit",
      }).formatToParts(date);
      const hour = parts.find((part) => part.type === "hour")?.value;
      const minute = parts.find((part) => part.type === "minute")?.value;
      if (hour && minute) return `${hour}:${minute}`;
    } catch {
      // Fall back to the runtime's local time if a saved timezone is invalid.
    }
  }

  return `${String(date.getHours()).padStart(2, "0")}:${String(
    date.getMinutes(),
  ).padStart(2, "0")}`;
}

async function assertPortalWriteAccess(
  db: any,
  practiceId: string,
  action: "booking" | "messaging" = "booking",
) {
  const [practice] = await db
    .select({
      tier: practices.subscriptionTier,
      billingStatus: practices.billingStatus,
      trialEndsAt: practices.trialEndsAt,
    })
    .from(practices)
    .where(activePracticeWhere(practiceId))
    .limit(1);
  if (!practice) {
    throw invalidPortalLink();
  }
  if (!billingEnforced()) return;
  if (
    !hasHostedFullAccess(
      practice.tier,
      practice.billingStatus,
      practice.trialEndsAt,
    )
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        action === "messaging"
          ? "Portal messaging is unavailable until this practice's Cloud subscription is active."
          : "Online booking is unavailable until this practice's Cloud subscription is active.",
    });
  }
}


/**
 * Pets whose records an owner can read in the portal. A pet the clinic marks
 * inactive (moved away, no longer seen) keeps its history visible to the
 * owner; booking, video visits and refills stay limited to active pets.
 * Deceased pets stay out of the portal.
 */
const PORTAL_RECORD_PATIENT_STATUSES: ("active" | "inactive")[] = [
  "active",
  "inactive",
];

export const portalRouter = createRouter({
  getClient: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .query(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const [practice, appointmentLocations, clientPatients] =
        await Promise.all([
          practicePortalProfile(ctx.db, client.practiceId),
          listActiveAppointmentLocations(ctx.db, client.practiceId),
          ctx.db
            .select({
              id: patients.id,
              name: patients.name,
              species: patients.species,
              breed: patients.breed,
              dob: patients.dob,
              color: patients.color,
              sex: patients.sex,
              photoUrl: patients.photoUrl,
              status: patients.status,
            })
            .from(patients)
            .where(
              and(
                eq(patients.clientId, client.id),
                eq(patients.practiceId, client.practiceId),
                isNull(patients.deletedAt),
                inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              ),
            ),
        ]);

      return {
        id: client.id,
        firstName: client.firstName,
        lastName: client.lastName,
        email: client.email,
        phone: client.phone,
        timezone: practice.timezone,
        practice,
        locations: appointmentLocations,
        patients: clientPatients,
      };
    }),

  getPetDetail: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        patientId: z.string().guid(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const practice = await practicePortalProfile(ctx.db, client.practiceId);
      const practiceToday = formatDateInputForTimeZone(
        new Date(),
        practice.timezone,
      );

      const [patient] = await ctx.db
        .select({
          id: patients.id,
          name: patients.name,
          species: patients.species,
          breed: patients.breed,
          sex: patients.sex,
          dob: patients.dob,
          color: patients.color,
          microchipNumber: patients.microchipNumber,
          photoUrl: patients.photoUrl,
          status: patients.status,
        })
        .from(patients)
        .where(
          and(
            eq(patients.id, input.patientId),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);

      if (!patient) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Pet not found",
        });
      }

      const [
        recordedWeights,
        vitalWeights,
        visitSummaries,
        allergies,
        vaccinations,
        activeRx,
        bodyConditions,
      ] = await Promise.all([
        ctx.db
          .select({
            id: patientWeights.id,
            weightKg: patientWeights.weightKg,
            recordedAt: patientWeights.recordedAt,
          })
          .from(patientWeights)
          .innerJoin(
            patients,
            and(
              eq(patientWeights.patientId, patients.id),
              eq(patients.id, input.patientId),
              eq(patients.clientId, client.id),
              eq(patients.practiceId, client.practiceId),
              inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              isNull(patients.deletedAt),
            ),
          )
          .where(
            and(
              eq(patientWeights.patientId, input.patientId),
              isNull(patientWeights.deletedAt),
            ),
          )
          .orderBy(desc(patientWeights.recordedAt)),

        // Weights taken with visit vitals count as weight history too, the
        // same way the staff chart shows them. Vitals marked entered-in-error
        // are left out.
        ctx.db
          .select({
            id: vitalSigns.id,
            weightKg: vitalSigns.weightKg,
            recordedAt: vitalSigns.recordedAt,
          })
          .from(vitalSigns)
          .where(
            and(
              eq(vitalSigns.patientId, patient.id),
              eq(vitalSigns.practiceId, client.practiceId),
              isNull(vitalSigns.deletedAt),
              isNotNull(vitalSigns.weightKg),
              sql`not exists (
                select 1
                from ${clinicalRecordCorrections} as vital_correction
                where vital_correction.practice_id = ${client.practiceId}
                  and vital_correction.vital_sign_id = ${vitalSigns.id}
              )`,
            ),
          )
          .orderBy(desc(vitalSigns.recordedAt)),

        // Finalized owner handoffs (discharge instructions). Only the
        // owner-facing fields the clinic signed for the owner are returned;
        // SOAP notes and internal notes never reach the portal.
        ctx.db
          .select({
            appointmentId: visitCloseouts.appointmentId,
            visitStart: appointments.startTime,
            visitType: appointmentTypes.name,
            veterinarianName: visitCloseouts.clinicalFinalizerName,
            finalizedAt: visitCloseouts.clinicalFinalizedAt,
            diagnosisSummary: visitCloseouts.diagnosisSummary,
            dischargeInstructions: visitCloseouts.dischargeInstructions,
            warningSigns: visitCloseouts.warningSigns,
            medications: visitCloseouts.medicationSnapshot,
            followUpDisposition: visitCloseouts.followUpDisposition,
            followUpDueDate: visitCloseouts.followUpDueDate,
          })
          .from(visitCloseouts)
          .innerJoin(
            appointments,
            and(
              eq(appointments.id, visitCloseouts.appointmentId),
              eq(appointments.patientId, patient.id),
              eq(appointments.clientId, client.id),
              eq(appointments.practiceId, client.practiceId),
              isNull(appointments.deletedAt),
            ),
          )
          .leftJoin(
            appointmentTypes,
            eq(appointmentTypes.id, appointments.typeId),
          )
          .where(
            and(
              eq(visitCloseouts.practiceId, client.practiceId),
              isNull(visitCloseouts.deletedAt),
              inArray(visitCloseouts.status, [
                "clinical_finalized",
                "completed",
              ]),
              isNotNull(visitCloseouts.clinicalFinalizedAt),
            ),
          )
          .orderBy(desc(appointments.startTime))
          .limit(50),

        ctx.db
          .select({
            id: patientAllergies.id,
            allergen: patientAllergies.allergen,
            reaction: patientAllergies.reaction,
            severity: patientAllergies.severity,
          })
          .from(patientAllergies)
          .innerJoin(
            patients,
            and(
              eq(patientAllergies.patientId, patients.id),
              eq(patients.id, input.patientId),
              eq(patients.clientId, client.id),
              eq(patients.practiceId, client.practiceId),
              inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              isNull(patients.deletedAt),
            ),
          )
          .where(
            and(
              eq(patientAllergies.patientId, input.patientId),
              sql`not exists (
                select 1
                from ${clinicalRecordCorrections} as allergy_correction
                where allergy_correction.practice_id = ${client.practiceId}
                  and allergy_correction.patient_allergy_id = ${patientAllergies.id}
              )`,
              isNull(patientAllergies.deletedAt),
            ),
          ),

        ctx.db
          .select({
            id: vaccinationRecords.id,
            vaccineName: vaccinationRecords.vaccineName,
            lotNumber: vaccinationRecords.lotNumber,
            manufacturer: vaccinationRecords.manufacturer,
            administeredAt: vaccinationRecords.administeredAt,
            nextDueDate: vaccinationRecords.nextDueDate,
          })
          .from(vaccinationRecords)
          .innerJoin(
            patients,
            and(
              eq(vaccinationRecords.patientId, patients.id),
              eq(patients.id, input.patientId),
              eq(patients.clientId, client.id),
              eq(patients.practiceId, client.practiceId),
              inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              isNull(patients.deletedAt),
            ),
          )
          .where(
            and(
              eq(vaccinationRecords.patientId, input.patientId),
              eq(vaccinationRecords.practiceId, client.practiceId),
              isNull(vaccinationRecords.deletedAt),
              sql`not exists (
                select 1
                from clinical_record_corrections as vaccination_correction
                where vaccination_correction.practice_id = ${client.practiceId}
                  and vaccination_correction.vaccination_record_id = ${vaccinationRecords.id}
              )`,
            ),
          )
          .orderBy(desc(vaccinationRecords.administeredAt)),

        ctx.db
          .select({
            id: prescriptions.id,
            medicationName: prescriptions.medicationName,
            dosage: prescriptions.dosage,
            frequency: prescriptions.frequency,
            startDate: prescriptions.startDate,
            endDate: prescriptions.endDate,
            instructions: prescriptions.instructions,
            status: prescriptions.status,
            refillsRemaining: prescriptions.refillsRemaining,
          })
          .from(prescriptions)
          .innerJoin(
            patients,
            and(
              eq(prescriptions.patientId, patients.id),
              eq(patients.id, input.patientId),
              eq(patients.clientId, client.id),
              eq(patients.practiceId, client.practiceId),
              inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              isNull(patients.deletedAt),
            ),
          )
          .where(
            and(
              eq(prescriptions.patientId, input.patientId),
              eq(prescriptions.practiceId, client.practiceId),
              eq(prescriptions.status, "active"),
              or(
                isNull(prescriptions.endDate),
                gte(prescriptions.endDate, practiceToday),
              ),
              isNull(prescriptions.deletedAt),
            ),
          ),

        // Latest body condition score from visit vitals, used by the
        // owner-facing feeding guide to tell maintain from lose/gain.
        // Vitals marked entered-in-error are left out.
        ctx.db
          .select({
            score: vitalSigns.bodyConditionScore,
            scale: vitalSigns.bodyConditionScale,
            recordedAt: vitalSigns.recordedAt,
          })
          .from(vitalSigns)
          .where(
            and(
              eq(vitalSigns.patientId, patient.id),
              eq(vitalSigns.practiceId, client.practiceId),
              isNull(vitalSigns.deletedAt),
              isNotNull(vitalSigns.bodyConditionScore),
              sql`not exists (
                select 1
                from ${clinicalRecordCorrections} as bcs_correction
                where bcs_correction.practice_id = ${client.practiceId}
                  and bcs_correction.vital_sign_id = ${vitalSigns.id}
              )`,
            ),
          )
          .orderBy(desc(vitalSigns.recordedAt))
          .limit(1),
      ]);

      const latestBodyCondition = bodyConditions[0];

      return {
        ...patient,
        clientName: `${client.firstName} ${client.lastName}`,
        timezone: practice.timezone,
        practice,
        weights: [...recordedWeights, ...vitalWeights.flatMap((weight) =>
          weight.weightKg === null
            ? []
            : [{ ...weight, weightKg: weight.weightKg }],
        )].sort(
          (a, b) =>
            b.recordedAt.getTime() - a.recordedAt.getTime() ||
            a.id.localeCompare(b.id),
        ),
        visitSummaries: visitSummaries.map((summary) => ({
          ...summary,
          medications: summary.medications.map((medication) => ({
            medicationName: medication.medicationName,
            dosage: medication.dosage,
            frequency: medication.frequency,
            instructions: medication.instructions,
          })),
        })),
        allergies,
        vaccinations,
        prescriptions: activeRx,
        bodyCondition:
          latestBodyCondition && latestBodyCondition.score !== null
            ? {
                score: latestBodyCondition.score,
                scale: latestBodyCondition.scale,
                recordedAt: latestBodyCondition.recordedAt,
              }
            : null,
      };
    }),

  getVaccinationCertificateData: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        patientId: z.string().guid(),
        vaccinationRecordId: z.string().guid(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);

      const [practice, records] = await Promise.all([
        practicePortalProfile(ctx.db, client.practiceId),
        ctx.db
          .select({
            patientName: patients.name,
            species: patients.species,
            breed: patients.breed,
            sex: patients.sex,
            dob: patients.dob,
            color: patients.color,
            vaccinationRecordId: vaccinationRecords.id,
            vaccineName: vaccinationRecords.vaccineName,
            lotNumber: vaccinationRecords.lotNumber,
            manufacturer: vaccinationRecords.manufacturer,
            administeredAt: vaccinationRecords.administeredAt,
            nextDueDate: vaccinationRecords.nextDueDate,
          })
          .from(vaccinationRecords)
          .innerJoin(
            patients,
            and(
              eq(vaccinationRecords.patientId, patients.id),
              eq(patients.practiceId, client.practiceId),
              eq(patients.clientId, client.id),
              inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
              isNull(patients.deletedAt),
            ),
          )
          .where(
            and(
              eq(vaccinationRecords.id, input.vaccinationRecordId),
              eq(vaccinationRecords.patientId, input.patientId),
              eq(vaccinationRecords.practiceId, client.practiceId),
              isNull(vaccinationRecords.deletedAt),
              sql`not exists (
                select 1
                from clinical_record_corrections as vaccination_correction
                where vaccination_correction.practice_id = ${client.practiceId}
                  and vaccination_correction.vaccination_record_id = ${vaccinationRecords.id}
              )`,
            ),
          )
          .limit(1),
      ]);
      const record = records[0];
      if (!record) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Vaccination certificate is not available",
        });
      }

      return {
        practice,
        clientName: `${client.firstName} ${client.lastName}`.trim(),
        patient: {
          name: record.patientName,
          species: record.species,
          breed: record.breed,
          sex: record.sex,
          dob: record.dob,
          color: record.color,
        },
        vaccination: {
          id: record.vaccinationRecordId,
          vaccineName: record.vaccineName,
          lotNumber: record.lotNumber,
          manufacturer: record.manufacturer,
          administeredAt: record.administeredAt,
          nextDueDate: record.nextDueDate,
        },
      };
    }),

  /**
   * Reads a photo of the pet's food package (food type and the printed
   * calorie statement) to fill in the owner's feeding guide. The photo is
   * read once and not stored; nothing is written to the pet's record.
   */
  readFoodLabel: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        patientId: z.string().guid(),
        // Base64 JPEG/PNG/WebP, already downsized in the browser.
        imageBase64: z
          .string()
          .min(100)
          .max(Math.ceil((FOOD_LABEL_PHOTO_MAX_BYTES * 4) / 3) + 4),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-food-label",
        ...PORTAL_FOOD_LABEL_IP_RATE_LIMIT,
      });
      await assertPortalRateLimit({
        key: portalRateLimitKey("portal-food-label", ctx.portalSessionId),
        ...PORTAL_FOOD_LABEL_SESSION_RATE_LIMIT,
      });
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);

      const [patient] = await ctx.db
        .select({ id: patients.id })
        .from(patients)
        .where(
          and(
            eq(patients.id, input.patientId),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            eq(patients.species, "canine"),
            inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);
      if (!patient) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Pet not found" });
      }

      const data = Buffer.from(input.imageBase64, "base64");
      const mediaType = detectUploadMimeType(data);
      if (
        data.length === 0 ||
        data.length > FOOD_LABEL_PHOTO_MAX_BYTES ||
        (mediaType !== "image/jpeg" &&
          mediaType !== "image/png" &&
          mediaType !== "image/webp")
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "That photo couldn't be used. Try taking it again.",
        });
      }

      if (!(await lockPracticeForExternalSideEffects(ctx.db, client.practiceId))) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Reading food labels is unavailable right now. Please type the calories in.",
        });
      }
      const aiAccess = await readHostedAiAccess(ctx.db, client.practiceId);
      if (!aiAccess?.allowed) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Reading food labels is unavailable right now. Please type the calories in.",
        });
      }

      try {
        const reading = await readFoodLabelPhoto({
          data: new Uint8Array(data),
          mediaType,
        });
        await recordUsage({ practiceId: client.practiceId, kind: "ai_run" });
        return reading;
      } catch (e) {
        if (e instanceof AgentNotConfiguredError) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: "Reading food labels is unavailable right now. Please type the calories in.",
          });
        }
        if (e instanceof FoodLabelUnavailableError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "We couldn't read that photo. Try again, or type the calories in.",
        });
      }
    }),

  getAppointments: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .query(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const timezone = await practiceTimeZone(ctx.db, client.practiceId);

      const rows = await ctx.db
        .select({
          id: appointments.id,
          startTime: appointments.startTime,
          endTime: appointments.endTime,
          status: appointments.status,
          isClientRequest: sql<boolean>`coalesce(
            ${appointments.notes} like '[Portal request] %'
            or ${appointments.notes} like '[Online request] %',
            false
          )`,
          patientName: patients.name,
          patientSpecies: patients.species,
          doctorName: users.name,
          typeName: appointmentTypes.name,
          locationName: locations.name,
          locationId: appointments.locationId,
        })
        .from(appointments)
        .leftJoin(
          patients,
          and(
            eq(appointments.patientId, patients.id),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            isNull(patients.deletedAt),
          ),
        )
        .leftJoin(
          users,
          and(
            eq(appointments.doctorId, users.id),
            eq(users.practiceId, client.practiceId),
          ),
        )
        .leftJoin(
          appointmentTypes,
          and(
            eq(appointments.typeId, appointmentTypes.id),
            eq(appointmentTypes.practiceId, client.practiceId),
            isNull(appointmentTypes.deletedAt),
          ),
        )
        .leftJoin(
          locations,
          and(
            eq(appointments.locationId, locations.id),
            eq(locations.practiceId, client.practiceId),
          ),
        )
        .where(
          and(
            eq(appointments.clientId, client.id),
            eq(appointments.practiceId, client.practiceId),
            isNull(appointments.deletedAt),
          ),
        )
        .orderBy(desc(appointments.startTime));

      const checkIns = await ctx.db
        .select({ appointmentId: appointmentCheckIns.appointmentId })
        .from(appointmentCheckIns)
        .where(
          and(
            eq(appointmentCheckIns.practiceId, client.practiceId),
            eq(appointmentCheckIns.clientId, client.id),
            isNull(appointmentCheckIns.deletedAt),
          ),
        );
      const checkedIn = new Set(checkIns.map((row) => row.appointmentId));

      return rows.map((row) => ({
        ...row,
        timezone,
        checkInPath:
          row.patientName && checkInIsOpen(row) ? checkInPath(row.id) : null,
        checkInSubmitted: checkedIn.has(row.id),
      }));
    }),

  getMessages: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .query(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const timezone = await practiceTimeZone(ctx.db, client.practiceId);

      const items = await ctx.db
        .select({
          id: communications.id,
          direction: communications.direction,
          subject: communications.subject,
          content: communications.content,
          status: communications.status,
          readAt: communications.readAt,
          createdAt: communications.createdAt,
        })
        .from(communications)
        .where(
          and(
            eq(communications.clientId, client.id),
            eq(communications.practiceId, client.practiceId),
            eq(communications.channel, "portal"),
            isNull(communications.deletedAt),
          ),
        )
        .orderBy(desc(communications.createdAt));

      return {
        timezone,
        items,
      };
    }),

  createMessage: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        content: portalMessageContentInput,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-message",
        ...PORTAL_MESSAGE_IP_RATE_LIMIT,
      });
      await assertPortalRateLimit({
        key: portalRateLimitKey("portal-message", ctx.portalSessionId),
        ...PORTAL_MESSAGE_TOKEN_RATE_LIMIT,
      });

      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      await assertPortalWriteAccess(ctx.db, client.practiceId, "messaging");

      const [message] = await ctx.db
        .insert(communications)
        .values({
          practiceId: client.practiceId,
          clientId: client.id,
          channel: "portal",
          direction: "inbound",
          subject: `Portal message from ${client.firstName} ${client.lastName}`,
          content: input.content,
          status: "pending",
          assignedTo: latestAssignedToForClient(client.practiceId, client.id),
        })
        .returning({
          id: communications.id,
          direction: communications.direction,
          subject: communications.subject,
          content: communications.content,
          status: communications.status,
          createdAt: communications.createdAt,
        });

      if (!message) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not send portal message",
        });
      }

      await queueInboxAlert(ctx, client.practiceId, {
        subject: message.subject ?? "New portal message",
        content: input.content,
      });

      return {
        success: true,
        message,
      };
    }),

  /**
   * Lets a signed-in client put a pet on file themselves, so a new client can
   * go straight on to request a first visit instead of waiting for the clinic
   * to create the chart. Mirrors public booking, which also creates a patient
   * from a name and species; the clinic is told in the inbox to review it.
   */
  addPet: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        name: z.string().trim().min(1).max(128),
        species: z.enum(PATIENT_SPECIES),
        breed: z.string().trim().max(128).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-pet",
        ...PORTAL_PET_IP_RATE_LIMIT,
      });
      await assertPortalRateLimit({
        key: portalRateLimitKey("portal-pet", ctx.portalSessionId),
        ...PORTAL_PET_TOKEN_RATE_LIMIT,
      });

      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      await assertPortalWriteAccess(ctx.db, client.practiceId, "booking");

      const existingPets: Array<{ id: string; name: string }> = await ctx.db
        .select({ id: patients.id, name: patients.name })
        .from(patients)
        .where(
          and(
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            eq(patients.status, "active"),
            isNull(patients.deletedAt),
          ),
        );

      // A second tap, or a pet the clinic already added, reuses that chart.
      const sameName = existingPets.find(
        (pet) => pet.name.trim().toLowerCase() === input.name.toLowerCase(),
      );
      if (sameName) {
        return { success: true, patientId: sameName.id, created: false };
      }
      if (existingPets.length >= PORTAL_SELF_ADDED_PET_LIMIT) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Please message the clinic to add more pets to your account.",
        });
      }

      const breed = input.breed ? input.breed : null;
      const [pet] = await ctx.db
        .insert(patients)
        .values({
          practiceId: client.practiceId,
          clientId: client.id,
          name: input.name,
          species: input.species,
          breed,
        })
        .returning({ id: patients.id, name: patients.name });
      if (!pet) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Could not add your pet. Please try again or call the clinic.",
        });
      }

      // Tell the front desk so the new chart gets a look before the visit.
      await ctx.db.insert(communications).values({
        practiceId: client.practiceId,
        clientId: client.id,
        channel: "portal",
        direction: "inbound",
        subject: `New pet added in the portal: ${pet.name}`,
        content: [
          `Pet: ${pet.name}`,
          `Species: ${PATIENT_SPECIES_LABELS[input.species]}`,
          ...(breed ? [`Breed: ${breed}`] : []),
          `Added by ${client.firstName} ${client.lastName} in the client app. Please review the chart before the first visit.`,
        ].join("\n"),
        status: "pending",
        assignedTo: latestAssignedToForClient(client.practiceId, client.id),
      });

      return { success: true, patientId: pet.id, created: true };
    }),

  markMessagesRead: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .mutation(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);

      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const updated = await ctx.db
        .update(communications)
        .set({ status: "read", readAt: new Date() })
        .where(
          and(
            eq(communications.clientId, client.id),
            eq(communications.practiceId, client.practiceId),
            eq(communications.channel, "portal"),
            eq(communications.direction, "outbound"),
            isNull(communications.readAt),
            ne(communications.status, "read"),
            isNull(communications.deletedAt),
          ),
        )
        .returning({ id: communications.id });

      return {
        success: true,
        updated: updated.length,
      };
    }),

  getInvoicePayment: publicProcedure
    .input(z.object({ token: invoicePaymentTokenInput }))
    .query(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "invoice-payment-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(input.token);
      const credential = verifyInvoicePaymentToken(input.token);
      if (!credential) throw invalidPortalLink();

      const [row] = await ctx.db
        .select({
          id: invoices.id,
          status: invoices.status,
          total: invoices.total,
          paidAmount: invoices.paidAmount,
          adjustedAmount: sql<string>`coalesce((
            select sum(${invoiceAdjustments.amount})
            from ${invoiceAdjustments}
            where ${invoiceAdjustments.invoiceId} = ${invoices.id}
              and ${invoiceAdjustments.deletedAt} is null
          ), 0)`,
          dueDate: invoices.dueDate,
          createdAt: invoices.createdAt,
          isEstimate: invoices.isEstimate,
          clientFirstName: clients.firstName,
          practiceName: practices.name,
          practicePhone: practices.phone,
          practiceEmail: practices.email,
          currency: practices.currency,
          country: practices.country,
          timezone: practices.timezone,
          tier: practices.subscriptionTier,
          billingStatus: practices.billingStatus,
          trialEndsAt: practices.trialEndsAt,
        })
        .from(invoices)
        .innerJoin(
          clients,
          and(
            eq(clients.id, credential.clientId),
            eq(clients.practiceId, credential.practiceId),
            isNull(clients.deletedAt),
          ),
        )
        .innerJoin(
          practices,
          and(
            eq(practices.id, credential.practiceId),
            isNull(practices.deletedAt),
          ),
        )
        .where(
          and(
            eq(invoices.id, credential.invoiceId),
            eq(invoices.clientId, credential.clientId),
            eq(invoices.practiceId, credential.practiceId),
            isNull(invoices.deletedAt),
          ),
        )
        .limit(1);

      if (
        !row ||
        row.isEstimate ||
        row.status === "draft" ||
        row.status === "void"
      ) {
        throw invalidPortalLink();
      }

      const adjustedCents = moneyToCents(row.adjustedAmount);
      const balanceDue = centsToMoney(invoiceBalanceCents(row, adjustedCents));
      const hostedBillingEnforced = billingEnforced();
      const onlinePaymentsEnabled =
        Number(balanceDue) > 0 &&
        (row.status === "sent" || row.status === "overdue") &&
        stripeConfigured() &&
        (!hostedBillingEnforced ||
          (hasHostedFullAccess(
            row.tier,
            row.billingStatus,
            row.trialEndsAt,
            new Date(),
            hostedBillingEnforced,
          ) &&
            (await getChargeableStripeConnectAccountId(
              ctx.db,
              credential.practiceId,
            )) !== null));

      return {
        id: row.id,
        status: row.status,
        total: row.total,
        paidAmount: row.paidAmount,
        adjustedAmount: centsToMoney(adjustedCents),
        balanceDue,
        dueDate: row.dueDate,
        createdAt: row.createdAt,
        clientFirstName: row.clientFirstName,
        practiceName: row.practiceName,
        practicePhone: row.practicePhone,
        practiceEmail: row.practiceEmail,
        currency: row.currency ?? "usd",
        country: row.country ?? "US",
        timezone: row.timezone ?? null,
        onlinePaymentsEnabled,
        expiresAt: new Date(credential.expiresAt * 1000),
      };
    }),

  getInvoices: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .query(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);

      // Practice currency so the portal renders amounts in the right currency.
      const [practice] = await ctx.db
        .select({
          currency: practices.currency,
          country: practices.country,
          timezone: practices.timezone,
          tier: practices.subscriptionTier,
          billingStatus: practices.billingStatus,
          trialEndsAt: practices.trialEndsAt,
        })
        .from(practices)
        .where(activePracticeWhere(client.practiceId))
        .limit(1);
      if (!practice) {
        throw invalidPortalLink();
      }
      const currency = practice.currency ?? "usd";
      const country = practice.country ?? "US";
      const timezone = practice.timezone ?? null;
      const hostedBillingEnforced = billingEnforced();
      // On hosted, the portal Pay button additionally requires the practice's
      // Stripe Connect account — client money goes to the clinic, never to
      // the platform account. Mirrors the /api/portal/checkout gate.
      const onlinePaymentsEnabled =
        stripeConfigured() &&
        (!hostedBillingEnforced ||
          (hasHostedFullAccess(
            practice.tier,
            practice.billingStatus,
            practice.trialEndsAt,
            new Date(),
            hostedBillingEnforced,
          ) &&
            (await getChargeableStripeConnectAccountId(
              ctx.db,
              client.practiceId,
            )) !== null));

      const rows = await ctx.db
        .select({
          id: invoices.id,
          status: invoices.status,
          subtotal: invoices.subtotal,
          tax: invoices.tax,
          total: invoices.total,
          paidAmount: invoices.paidAmount,
          adjustedAmount: sql<string>`coalesce((
            select sum(${invoiceAdjustments.amount})
            from ${invoiceAdjustments}
            where ${invoiceAdjustments.invoiceId} = ${invoices.id}
              and exists (
                select 1
                from ${invoices}
                where ${invoices.id} = ${invoiceAdjustments.invoiceId}
                  and ${invoices.clientId} = ${client.id}
                  and ${invoices.practiceId} = ${client.practiceId}
                  and ${invoices.deletedAt} is null
              )
              and ${invoiceAdjustments.deletedAt} is null
          ), 0)`,
          dueDate: invoices.dueDate,
          createdAt: invoices.createdAt,
          isEstimate: invoices.isEstimate,
          patientName: patients.name,
        })
        .from(invoices)
        .leftJoin(
          patients,
          and(
            eq(invoices.patientId, patients.id),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            isNull(patients.deletedAt),
          ),
        )
        .where(
          and(
            eq(invoices.clientId, client.id),
            eq(invoices.practiceId, client.practiceId),
            ne(invoices.status, "draft"),
            isNull(invoices.deletedAt),
          ),
        )
        .orderBy(desc(invoices.createdAt));

      return rows.map((r) => {
        const adjustedCents = moneyToCents(r.adjustedAmount);
        return {
          ...r,
          adjustedAmount: centsToMoney(adjustedCents),
          balanceDue: centsToMoney(invoiceBalanceCents(r, adjustedCents)),
          currency,
          country,
          timezone,
          onlinePaymentsEnabled,
        };
      });
    }),

  /** Appointment types a client can choose from when booking. */
  getAppointmentTypes: portalProcedure
    .input(z.object({ token: portalTokenCompatibilityInput }))
    .query(async ({ ctx }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-read",
        ...PORTAL_READ_IP_RATE_LIMIT,
      });
      await assertPortalReadRateLimit(ctx.portalSessionId);
      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const teleAdviceTypeIds = await teleAdviceTypeIdsForPractice(
        ctx.db,
        client.practiceId,
      );
      const types = await ctx.db
        .select({
          id: appointmentTypes.id,
          name: appointmentTypes.name,
          durationMinutes: appointmentTypes.durationMinutes,
          requiresDoctor: appointmentTypes.requiresDoctor,
        })
        .from(appointmentTypes)
        .where(
          and(
            eq(appointmentTypes.practiceId, client.practiceId),
            isNull(appointmentTypes.deletedAt),
          ),
        )
        .orderBy(appointmentTypes.name);
      return types.filter(
        (type: { id: string }) => !teleAdviceTypeIds.includes(type.id),
      );
    }),

  /** Suggested open times on a date for the booking form (practice-wide). */
  availableSlots: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        date: portalBookingDateInput,
        durationMinutes: z
          .number()
          .int()
          .min(PORTAL_BOOKING_MIN_DURATION_MINUTES)
          .max(PORTAL_BOOKING_MAX_DURATION_MINUTES)
          .default(30),
        typeId: z.string().guid().optional(),
        locationId: z.string().guid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-slots",
        ...PORTAL_SLOTS_IP_RATE_LIMIT,
      });
      await assertPortalRateLimit({
        key: portalRateLimitKey("portal-slots", ctx.portalSessionId),
        limit: 60,
        windowMs: 15 * 60 * 1000,
        message:
          "Too many availability requests. Please try again later or call the clinic.",
      });

      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      const timezone = await practiceTimeZone(ctx.db, client.practiceId);
      const { dayStart, dayEnd } = portalBookingWindow(input.date, timezone);
      const location = await resolveAppointmentLocation(ctx.db, {
        practiceId: client.practiceId,
        locationId: input.locationId,
      });
      if (!location.ok) {
        throw new TRPCError({ code: location.code, message: location.message });
      }

      const [type] = input.typeId
        ? await ctx.db
            .select({
              id: appointmentTypes.id,
              durationMinutes: appointmentTypes.durationMinutes,
              requiresDoctor: appointmentTypes.requiresDoctor,
            })
            .from(appointmentTypes)
            .where(
              and(
                eq(appointmentTypes.id, input.typeId),
                eq(appointmentTypes.practiceId, client.practiceId),
                isNull(appointmentTypes.deletedAt),
              ),
            )
            .limit(1)
        : [null];
      if (input.typeId && !type) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Appointment type not found",
        });
      }
      const durationMinutes = type?.durationMinutes ?? input.durationMinutes;
      const coverage =
        type?.requiresDoctor === 1
          ? await providerCoverageForDate(ctx.db, {
              practiceId: client.practiceId,
              date: input.date,
              timezone,
              locationId: location.locationId,
            })
          : { configured: false as const, windows: [] };
      const windows = coverage.configured
        ? intersectAvailabilityWindows(coverage.windows, {
            start: dayStart,
            end: dayEnd,
          })
        : [{ start: dayStart, end: dayEnd }];
      if (windows.length === 0) return [];

      const busy = await ctx.db
        .select({
          startTime: appointments.startTime,
          endTime: appointments.endTime,
        })
        .from(appointments)
        .where(
          and(
            eq(appointments.practiceId, client.practiceId),
            eq(appointments.locationId, location.locationId),
            isNull(appointments.deletedAt),
            not(inArray(appointments.status, ["cancelled", "no_show"])),
            lt(appointments.startTime, dayEnd),
            gt(appointments.endTime, dayStart),
          ),
        );

      return filterFutureOpenSlots(
        findOpenSlotsAcrossWindows({
          windows,
          slotMinutes: durationMinutes,
          busy,
        }),
      ).map((s) => ({
        // 24h HH:MM in the practice timezone, matching the booking form input.
        time: formatPortalSlotTime(s.start, timezone),
        iso: s.start.toISOString(),
      }));
    }),

  requestAppointment: portalProcedure
    .input(
      z.object({
        token: portalTokenCompatibilityInput,
        patientId: z.string().guid(),
        typeId: z.string().guid(),
        locationId: z.string().guid().optional(),
        preferredDate: portalBookingDateInput,
        preferredTime: portalBookingTimeInput,
        reason: z.string().trim().min(1).max(PORTAL_BOOKING_REASON_MAX_LENGTH),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Throttle public booking per portal link to deter abuse.
      await assertPortalIpRateLimit(ctx.ip, {
        keyPrefix: "portal-book",
        ...PORTAL_BOOK_IP_RATE_LIMIT,
      });
      await assertPortalRateLimit({
        key: portalRateLimitKey("portal-book", ctx.portalSessionId),
        limit: 5,
        windowMs: 60 * 60 * 1000,
        message:
          "Too many requests. Please try again later or call the clinic.",
      });

      const client = await getClientForPortalSession(ctx.db, ctx.portalClient);
      await assertPortalWriteAccess(ctx.db, client.practiceId, "booking");
      const { timezone, teleAdviceTypeIds, teleAdviceLabel } =
        await practiceTimeZoneAndTeleAdviceTypes(ctx.db, client.practiceId);

      // Verify the patient belongs to this client.
      const [patient] = await ctx.db
        .select({ id: patients.id, name: patients.name })
        .from(patients)
        .where(
          and(
            eq(patients.id, input.patientId),
            eq(patients.clientId, client.id),
            eq(patients.practiceId, client.practiceId),
            eq(patients.status, "active"),
            isNull(patients.deletedAt),
          ),
        )
        .limit(1);

      if (!patient) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Pet not found" });
      }

      // Serialize portal and public requests for this practice before taking
      // the type row lock. The public procedure transaction holds both locks
      // through the conflict check and appointment insert.
      await takeAppointmentSchedulingLock(ctx.db, client.practiceId);
      const location = await resolveAppointmentLocation(ctx.db, {
        practiceId: client.practiceId,
        locationId: input.locationId,
      });
      if (!location.ok) {
        throw new TRPCError({ code: location.code, message: location.message });
      }
      const activeLocations = await listActiveAppointmentLocations(
        ctx.db,
        client.practiceId,
      );
      const selectedLocation = activeLocations.find(
        (candidate) => candidate.id === location.locationId,
      );
      if (!selectedLocation) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Location not found",
        });
      }

      // Every request must reference a verified active type in this practice.
      const [type] = await ctx.db
        .select({
          id: appointmentTypes.id,
          durationMinutes: appointmentTypes.durationMinutes,
          requiresDoctor: appointmentTypes.requiresDoctor,
        })
        .from(appointmentTypes)
        .where(
          and(
            eq(appointmentTypes.id, input.typeId),
            eq(appointmentTypes.practiceId, client.practiceId),
            isNull(appointmentTypes.deletedAt),
          ),
        )
        .for("share");
      if (!type) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Appointment type not found",
        });
      }
      if (teleAdviceTypeIds.includes(type.id)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            `Please request ${lowerFirstWord(teleAdviceLabel)} from the clinic's online request form, or call the clinic.`,
        });
      }
      const typeId = type.id;
      const durationMinutes = type.durationMinutes;

      let slot;
      try {
        slot = buildRequestedSlot({
          preferredDate: input.preferredDate,
          preferredTime: input.preferredTime,
          durationMinutes,
          timeZone: timezone,
        });
        assertSlotWithinPortalBookingHours(slot, input.preferredDate, timezone);
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Invalid date or time",
        });
      }
      if (type.requiresDoctor === 1) {
        const coverage = await providerCoverageForDate(ctx.db, {
          practiceId: client.practiceId,
          date: input.preferredDate,
          timezone,
          locationId: location.locationId,
        });
        if (
          coverage.configured &&
          !slotFitsAvailability(
            { start: slot.startTime, end: slot.endTime },
            coverage.windows,
          )
        ) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "That time is outside the clinic's provider coverage. Please choose another time.",
          });
        }
      }

      const [conflict] = await ctx.db
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.practiceId, client.practiceId),
            eq(appointments.locationId, location.locationId),
            isNull(appointments.deletedAt),
            not(inArray(appointments.status, ["cancelled", "no_show"])),
            lt(appointments.startTime, slot.endTime),
            gt(appointments.endTime, slot.startTime),
          ),
        )
        .limit(1);

      if (conflict) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "That time is no longer available. Please choose another time.",
        });
      }

      // Create the appointment as "scheduled" — staff confirm/adjust on the
      // calendar. Notes flag it as a portal request and capture the reason.
      const [appt] = await ctx.db
        .insert(appointments)
        .values({
          practiceId: client.practiceId,
          clientId: client.id,
          patientId: patient.id,
          typeId,
          locationId: location.locationId,
          startTime: slot.startTime,
          endTime: slot.endTime,
          status: "scheduled",
          notes: `[Portal request] ${input.reason}`,
        })
        .returning();
      await recordActivationAfterAppointmentCreated(
        ctx.db,
        client.practiceId,
        "portal.requestAppointment",
      );

      // Mirror into the communications inbox so front desk sees it there too.
      const requestSubject = `Appointment request for ${patient.name}`;
      const requestContent = appointmentRequestMessage({
        petName: patient.name,
        date: input.preferredDate,
        time: input.preferredTime,
        locationName: selectedLocation.name,
        locationCount: activeLocations.length,
        reason: input.reason,
      });
      await ctx.db.insert(communications).values({
        practiceId: client.practiceId,
        clientId: client.id,
        channel: "portal",
        direction: "inbound",
        subject: requestSubject,
        content: requestContent,
        status: "pending",
        assignedTo: latestAssignedToForClient(client.practiceId, client.id),
      });
      await queueInboxAlert(ctx, client.practiceId, {
        subject: requestSubject,
        content: `Client: ${client.firstName} ${client.lastName}\n${requestContent}`,
      });

      await dispatchAppointmentWebhookAfterCommit(
        ctx,
        client.practiceId,
        "appointment.created",
        appointmentCreatedWebhookPayload(appt!, "portal"),
      );

      return {
        success: true,
        appointmentId: appt!.id,
        checkInPath: checkInPath(appt!.id),
        message:
          "Your appointment request has been sent! The clinic will confirm your appointment.",
      };
    }),
});
