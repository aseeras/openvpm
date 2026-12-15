import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PORTAL_ROUTER = fileURLToPath(
  new URL("../routers/portal.ts", import.meta.url),
);

describe("portal public read scoping", () => {
  const src = readFileSync(PORTAL_ROUTER, "utf8");

  it("requires portal browser sessions while bounding legacy request input", () => {
    expect(src).toContain("const portalTokenCompatibilityInput = z");
    expect(src).toContain(".max(PORTAL_ACCESS_TOKEN_MAX_LENGTH)");
    expect(src).toContain("getClient: portalProcedure");
    expect(src).not.toContain("getClientByToken");
  });

  it("returns the active practice timezone with the portal client summary", () => {
    const clientSummary = src.slice(
      src.indexOf("  getClient: portalProcedure"),
      src.indexOf("  getPetDetail: portalProcedure"),
    );
    expect(clientSummary).toContain(
      "practicePortalProfile(ctx.db, client.practiceId)",
    );
    expect(clientSummary).toContain("timezone: practice.timezone");
    expect(clientSummary).toContain("practice,");
    expect(clientSummary).toContain("locations: appointmentLocations");
    expect(clientSummary).toContain("patients: clientPatients");
  });

  it("requires portal sessions to resolve the same active client and practice", () => {
    const sessionResolver = src.match(
      /async function getClientForPortalSession[\s\S]+?return client;/,
    )?.[0];
    expect(src).toContain("function activePracticeWhere");
    expect(sessionResolver).toContain("eq(clients.id, sessionClient.id)");
    expect(sessionResolver).toContain(
      "eq(clients.practiceId, sessionClient.practiceId)",
    );
    expect(sessionResolver).toContain("isNull(clients.deletedAt)");
    expect(sessionResolver).toContain("select({ id: practices.id })");
    expect(sessionResolver).toContain(
      "where(activePracticeWhere(sessionClient.practiceId))",
    );
  });

  it("requires an active practice before public portal writes", () => {
    const writeAccess = src.slice(
      src.indexOf("async function assertPortalWriteAccess"),
      src.indexOf("export const portalRouter"),
    );
    expect(writeAccess).toContain("where(activePracticeWhere(practiceId))");
    expect(writeAccess).toContain("throw invalidPortalLink()");
    expect(writeAccess).toContain("if (!billingEnforced()) return");
  });

  it("keeps appointments and invoices scoped to the token client's practice", () => {
    expect(src).toContain("eq(appointments.clientId, client.id)");
    expect(src).toContain("eq(appointments.practiceId, client.practiceId)");
    expect(src).toContain("isNull(appointments.deletedAt)");
    expect(src).toContain("eq(invoices.clientId, client.id)");
    expect(src).toContain("eq(invoices.practiceId, client.practiceId)");
    expect(src).toContain('ne(invoices.status, "draft")');
    expect(src).toContain("isNull(invoices.deletedAt)");
  });

  it("does not return internal appointment notes to portal clients", () => {
    const appointmentsBlock = src.slice(
      src.indexOf("  getAppointments: portalProcedure"),
      src.indexOf("  getMessages: portalProcedure"),
    );

    expect(appointmentsBlock).not.toContain("notes: appointments.notes");
    expect(appointmentsBlock).toContain("isClientRequest: sql<boolean>");
    expect(appointmentsBlock).toContain("[Portal request] %");
    expect(appointmentsBlock).toContain("[Online request] %");
  });

  it("keeps portal messages scoped to the token client's practice", () => {
    expect(src).toContain("getMessages: portalProcedure");
    expect(src).toContain("createMessage: portalProcedure");
    expect(src).toContain("eq(communications.clientId, client.id)");
    expect(src).toContain("eq(communications.practiceId, client.practiceId)");
    expect(src).toContain('eq(communications.channel, "portal")');
    expect(src).toContain("isNull(communications.deletedAt)");
  });

  it("keeps portal appointment and invoice patient display rows scoped to the token client", () => {
    const appointmentsPatientJoin = src.slice(
      src.indexOf("  getAppointments: portalProcedure"),
      src.indexOf("  getMessages: portalProcedure"),
    );
    expect(appointmentsPatientJoin).toContain(
      "eq(appointments.patientId, patients.id)",
    );
    expect(appointmentsPatientJoin).toContain(
      "eq(patients.clientId, client.id)",
    );
    expect(appointmentsPatientJoin).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(appointmentsPatientJoin).toContain("isNull(patients.deletedAt)");

    const invoicesPatientJoin = src.slice(
      src.indexOf("  getInvoices: portalProcedure"),
      src.indexOf("  getAppointmentTypes: portalProcedure"),
    );
    expect(invoicesPatientJoin).toContain(
      "eq(invoices.patientId, patients.id)",
    );
    expect(invoicesPatientJoin).toContain("eq(patients.clientId, client.id)");
    expect(invoicesPatientJoin).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(invoicesPatientJoin).toContain("isNull(patients.deletedAt)");
  });

  it("keeps portal invoice adjustment totals scoped through the token client invoice", () => {
    const invoicesBlock = src.slice(
      src.indexOf("  getInvoices: portalProcedure"),
      src.indexOf("  getAppointmentTypes: portalProcedure"),
    );
    const adjustmentLookup = invoicesBlock.match(
      /select sum\(\$\{invoiceAdjustments\.amount\}\)[\s\S]+?\$\{invoiceAdjustments\.deletedAt\} is null/,
    )?.[0];

    expect(adjustmentLookup).toContain(
      "where ${invoices.id} = ${invoiceAdjustments.invoiceId}",
    );
    expect(adjustmentLookup).toContain(
      "and ${invoices.clientId} = ${client.id}",
    );
    expect(adjustmentLookup).toContain(
      "and ${invoices.practiceId} = ${client.practiceId}",
    );
    expect(adjustmentLookup).toContain("and ${invoices.deletedAt} is null");
    expect(adjustmentLookup).toContain(
      "${invoiceAdjustments.deletedAt} is null",
    );
  });

  it("returns online payment availability with portal invoices", () => {
    expect(src).toContain(
      'import { stripeConfigured } from "@/lib/stripe-config"',
    );
    expect(src).toContain(
      'import { billingEnforced, hasHostedFullAccess } from "@/lib/billing/plans"',
    );
    expect(src).toContain("const hostedBillingEnforced = billingEnforced()");
    expect(src).toContain("stripeConfigured() &&");
    expect(src).toContain("hasHostedFullAccess(");
    expect(src).not.toContain("Boolean(process.env.STRIPE_SECRET_KEY)");
    expect(src).toContain("onlinePaymentsEnabled,");
  });

  it("returns the practice timezone with portal invoices for display", () => {
    expect(src).toContain("timezone: practices.timezone");
    expect(src).toContain("where(activePracticeWhere(client.practiceId))");
    expect(src).toContain("throw invalidPortalLink()");
    expect(src).toContain("const timezone = practice.timezone ?? null");
    expect(src).toContain("timezone,\n          onlinePaymentsEnabled");
  });

  it("keeps portal pet detail on active, non-deleted records", () => {
    expect(src).toContain("eq(patients.clientId, client.id)");
    expect(src).toContain("eq(patients.practiceId, client.practiceId)");
    expect(src).toContain('eq(patients.status, "active")');
    expect(src).toContain(
      "clientName: `${client.firstName} ${client.lastName}`",
    );
    expect(src).toContain("timezone: practice.timezone");
    expect(src).toContain("practice,\n        weights: [...recordedWeights");
    expect(src).toContain("isNull(patientWeights.deletedAt)");
    expect(src).toContain("isNull(patientAllergies.deletedAt)");
    expect(src).toContain("isNull(vaccinationRecords.deletedAt)");
    expect(src).toContain("isNull(prescriptions.deletedAt)");
    expect(src).toContain("lotNumber: vaccinationRecords.lotNumber");
    expect(src).toContain("manufacturer: vaccinationRecords.manufacturer");
  });

  it("adds visit-vitals weights and finalized visit summaries to pet detail", () => {
    const petDetail = src.slice(
      src.indexOf("  getPetDetail: portalProcedure"),
      src.indexOf("  getVaccinationCertificateData: portalProcedure"),
    );
    // Vitals weights: same patient and practice, not deleted, not corrected.
    expect(petDetail).toContain("eq(vitalSigns.patientId, patient.id)");
    expect(petDetail).toContain("eq(vitalSigns.practiceId, client.practiceId)");
    expect(petDetail).toContain("isNull(vitalSigns.deletedAt)");
    expect(petDetail).toContain("vital_correction.vital_sign_id");

    // Visit summaries: only this client's visits for this pet, and only
    // owner handoffs the clinic has finalized.
    const summaries = petDetail.slice(
      petDetail.indexOf(".from(visitCloseouts)"),
      petDetail.indexOf(".limit(50)"),
    );
    expect(summaries).toContain("eq(appointments.patientId, patient.id)");
    expect(summaries).toContain("eq(appointments.clientId, client.id)");
    expect(summaries).toContain("eq(visitCloseouts.practiceId, client.practiceId)");
    expect(summaries).toContain("isNull(visitCloseouts.deletedAt)");
    expect(summaries).toContain('"clinical_finalized"');
    expect(summaries).not.toContain('"draft"');

    // Owner-facing fields only: never SOAP notes, internal follow-up notes,
    // staff assignment or amendment drafts.
    const projection = petDetail.slice(
      petDetail.indexOf("appointmentId: visitCloseouts.appointmentId"),
      petDetail.indexOf(".from(visitCloseouts)"),
    );
    expect(projection).not.toContain("followUpNotes");
    expect(projection).not.toContain("followUpAssign");
    expect(projection).not.toContain("amendmentDraft");
    expect(projection).not.toContain("noChargeReason");
    expect(petDetail).not.toContain("soapNotes");
  });

  it("scopes the latest body condition score to this pet's practice vitals", () => {
    const petDetail = src.slice(
      src.indexOf("  getPetDetail: portalProcedure"),
      src.indexOf("  getVaccinationCertificateData: portalProcedure"),
    );
    const bcs = petDetail.slice(
      petDetail.indexOf("score: vitalSigns.bodyConditionScore"),
      petDetail.indexOf("const latestBodyCondition"),
    );
    expect(bcs).toContain("eq(vitalSigns.patientId, patient.id)");
    expect(bcs).toContain("eq(vitalSigns.practiceId, client.practiceId)");
    expect(bcs).toContain("isNull(vitalSigns.deletedAt)");
    expect(bcs).toContain("bcs_correction.vital_sign_id");
    expect(bcs).not.toContain("notes:");
  });

  it("reads food photos only for this client's own dogs, rate limited and not stored", () => {
    const foodLabel = src.slice(
      src.indexOf("  readFoodLabel: portalProcedure"),
      src.indexOf("  getAppointments: portalProcedure"),
    );
    expect(foodLabel).toContain('keyPrefix: "portal-food-label"');
    expect(foodLabel).toContain('portalRateLimitKey("portal-food-label", ctx.portalSessionId)');
    expect(foodLabel).toContain("eq(patients.clientId, client.id)");
    expect(foodLabel).toContain("eq(patients.practiceId, client.practiceId)");
    expect(foodLabel).toContain('eq(patients.species, "canine")');
    expect(foodLabel).toContain("detectUploadMimeType(data)");
    expect(foodLabel).toContain("readHostedAiAccess(ctx.db, client.practiceId)");
    expect(foodLabel).toContain("lockPracticeForExternalSideEffects");
    expect(foodLabel).not.toContain("putObject");
    expect(foodLabel).not.toContain(".insert(");
  });

  it("projects only client-facing patient fields from pet detail", () => {
    const petDetail = src.slice(
      src.indexOf("  getPetDetail: portalProcedure"),
      src.indexOf("  getVaccinationCertificateData: portalProcedure"),
    );
    const patientLookup = petDetail.slice(
      petDetail.indexOf("const [patient]"),
      petDetail.indexOf("if (!patient)"),
    );

    expect(patientLookup).toContain(
      "microchipNumber: patients.microchipNumber",
    );
    expect(patientLookup).not.toContain(".select()");
    expect(patientLookup).not.toContain("externalSource:");
    expect(patientLookup).not.toContain("importFingerprint:");
    expect(patientLookup).not.toContain("practiceId:");
    expect(patientLookup).not.toContain("clientId:");
  });

  it("returns bounded practice identity for portal vaccination certificates", () => {
    const profileHelper = src.match(
      /async function practicePortalProfile[\s\S]+?function formatPortalSlotTime/,
    )?.[0];
    expect(src).toContain("async function practicePortalProfile");
    expect(src).toContain("name: practices.name");
    expect(src).toContain("logoUrl: practices.logoUrl");
    expect(src).toContain("address: practices.address");
    expect(src).toContain("phone: practices.phone");
    expect(src).toContain("email: practices.email");
    expect(src).toContain("settings: practices.settings");
    expect(profileHelper).toContain("where(activePracticeWhere(practiceId))");
    expect(profileHelper).toContain("throw invalidPortalLink()");
    expect(profileHelper).toContain(
      'practice.name?.trim() || "Veterinary Practice"',
    );
    expect(profileHelper).toContain("logoUrl: practice.logoUrl ?? null");
    expect(profileHelper).toContain("normalizePortalBrandColor(");
    expect(profileHelper).not.toContain("practice?.name");
    expect(src).toContain(
      "const practice = await practicePortalProfile(ctx.db, client.practiceId)",
    );
  });

  it("returns bounded tenant branding without exposing practice settings", () => {
    const profileHelper = src.slice(
      src.indexOf("async function practicePortalProfile"),
      src.indexOf("function formatPortalSlotTime"),
    );
    const returnedProfile = profileHelper.slice(
      profileHelper.indexOf("return {"),
    );

    expect(returnedProfile).toContain("name:");
    expect(returnedProfile).toContain("logoUrl:");
    expect(returnedProfile).toContain("brandColor:");
    expect(returnedProfile).not.toContain("settings:");
  });

  it("scopes portal pet-detail child records through the token client patient", () => {
    const weightsBlock = src.match(
      /\.from\(patientWeights\)[\s\S]+?\.orderBy\(desc\(patientWeights\.recordedAt\)\)/,
    )?.[0];
    expect(weightsBlock).toContain(".innerJoin(");
    expect(weightsBlock).toContain("eq(patientWeights.patientId, patients.id)");
    expect(weightsBlock).toContain("eq(patients.id, input.patientId)");
    expect(weightsBlock).toContain("eq(patients.clientId, client.id)");
    expect(weightsBlock).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(weightsBlock).toContain(
      "inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES)",
    );
    expect(weightsBlock).toContain("isNull(patients.deletedAt)");

    const allergiesBlock = src.match(
      /\.from\(patientAllergies\)[\s\S]+?eq\(patientAllergies\.patientId, input\.patientId\)[\s\S]+?\)/,
    )?.[0];
    expect(allergiesBlock).toContain(".innerJoin(");
    expect(allergiesBlock).toContain(
      "eq(patientAllergies.patientId, patients.id)",
    );
    expect(allergiesBlock).toContain("eq(patients.id, input.patientId)");
    expect(allergiesBlock).toContain("eq(patients.clientId, client.id)");
    expect(allergiesBlock).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(allergiesBlock).toContain(
      "inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES)",
    );
    expect(allergiesBlock).toContain("isNull(patients.deletedAt)");
    expect(allergiesBlock).toContain("not exists (");
    expect(allergiesBlock).toContain(
      "allergy_correction.patient_allergy_id = ${patientAllergies.id}",
    );

    const vaccinationsBlock = src.match(
      /\.from\(vaccinationRecords\)[\s\S]+?\.orderBy\(desc\(vaccinationRecords\.administeredAt\)\)/,
    )?.[0];
    expect(vaccinationsBlock).toContain(".innerJoin(");
    expect(vaccinationsBlock).toContain(
      "eq(vaccinationRecords.patientId, patients.id)",
    );
    expect(vaccinationsBlock).toContain("eq(patients.id, input.patientId)");
    expect(vaccinationsBlock).toContain("eq(patients.clientId, client.id)");
    expect(vaccinationsBlock).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(vaccinationsBlock).toContain(
      "inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES)",
    );
    expect(vaccinationsBlock).toContain("isNull(patients.deletedAt)");

    const prescriptionsBlock = src.match(
      /\.from\(prescriptions\)[\s\S]+?eq\(prescriptions\.patientId, input\.patientId\)[\s\S]+?\)/,
    )?.[0];
    expect(prescriptionsBlock).toContain(".innerJoin(");
    expect(prescriptionsBlock).toContain(
      "eq(prescriptions.patientId, patients.id)",
    );
    expect(prescriptionsBlock).toContain("eq(patients.id, input.patientId)");
    expect(prescriptionsBlock).toContain("eq(patients.clientId, client.id)");
    expect(prescriptionsBlock).toContain(
      "eq(patients.practiceId, client.practiceId)",
    );
    expect(prescriptionsBlock).toContain(
      "inArray(patients.status, PORTAL_RECORD_PATIENT_STATUSES)",
    );
    expect(prescriptionsBlock).toContain("isNull(patients.deletedAt)");
  });

  it("keeps portal patient list and booking patient validation practice-scoped", () => {
    const patientPracticeFilters = src.match(
      /eq\(patients\.practiceId, client\.practiceId\)/g,
    );
    expect(patientPracticeFilters?.length).toBeGreaterThanOrEqual(3);
    const statusFilters = src.match(
      /eq\(patients\.status, "active"\)|inArray\(patients\.status, PORTAL_RECORD_PATIENT_STATUSES\)/g,
    );
    expect(statusFilters?.length).toBeGreaterThanOrEqual(3);
    // Records stay readable for inactive pets; deceased pets stay out, and
    // new requests (booking, adding a pet) still need an active pet.
    expect(src).toMatch(
      /PORTAL_RECORD_PATIENT_STATUSES: \("active" \| "inactive"\)\[\] = \[\s*"active",\s*"inactive",\s*\]/,
    );
    const requestBlock = src.slice(src.indexOf("requestAppointment: portalProcedure"));
    expect(requestBlock).toContain('eq(patients.status, "active")');
  });

  it("keeps portal doctor history tenant scoped after staff deactivation", () => {
    expect(src).toMatch(
      /leftJoin\(\s*users,\s*and\(\s*eq\(appointments\.doctorId, users\.id\),\s*eq\(users\.practiceId, client\.practiceId\),?\s*\),?\s*\)/s,
    );
    expect(src).not.toMatch(
      /eq\(appointments\.doctorId, users\.id\)[\s\S]{0,120}?isNull\(users\.deletedAt\)/s,
    );
  });

  it("returns the practice timezone with portal appointments for display", () => {
    expect(src).toContain(
      "const timezone = await practiceTimeZone(ctx.db, client.practiceId)",
    );
    expect(src).toContain("return rows.map((row) => ({");
    expect(src).toContain("...row,\n        timezone,");
  });
});
