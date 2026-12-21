import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../../../../packages/db/schema/index";

// Email delivery is outside this contract: record what would be sent.
const mail = vi.hoisted(() => ({
  sent: [] as Array<{ to: string; uploadUrl: string }>,
  fail: false,
}));

vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendRecordsRequestEmail: async (data: { to: string; uploadUrl: string }) => {
    if (mail.fail) return { success: false, error: "provider down" };
    mail.sent.push({ to: data.to, uploadUrl: data.uploadUrl });
    return { success: true, id: `msg_${mail.sent.length}` };
  },
}));

const { recordsRequestsRouter } = await import("../routers/records-requests");
const { textedFilesRouter } = await import("../routers/texted-files");
const { findRecordsRequest, recordRecordsRequestOpen } = await import(
  "@/lib/records/records-release-access"
);
const { textedFileSource } = await import("@/lib/records/file-kinds");

const repoRoot = resolve(process.cwd(), "../..");
const describeWithPostgres =
  process.env.RECORDS_RELEASE_DB_INTEGRATION === "1" ? describe : describe.skip;

type Db = ReturnType<typeof drizzle<typeof schema>>;

describeWithPostgres("records requests and texted files PostgreSQL contract", () => {
  const databaseName = `openpims_recreq_${randomUUID().replaceAll("-", "")}`;
  let adminSql: ReturnType<typeof postgres>;
  let ownerSql: ReturnType<typeof postgres> | undefined;
  let db: Db;
  const originalDatabaseUrl = process.env.DATABASE_URL;

  const ids = {
    practice: "",
    otherPractice: "",
    vet: "",
    otherVet: "",
    client: "",
    rusty: "",
    otherPet: "",
    form: "",
    consent: "",
    otherConsent: "",
    otherClient: "",
    otherClientPet: "",
    text: "",
    otherClientText: "",
  };

  const caller = (userId: string, practiceId: string, role = "veterinarian") => ({
    db,
    session: {
      user: {
        id: userId,
        email: "vet@example.invalid",
        name: "Dr. Synthetic",
        role,
        practiceId,
      },
    },
  }) as never;
  const staff = (userId: string, practiceId: string) =>
    recordsRequestsRouter.createCaller({
      db,
      session: {
        user: {
          id: userId,
          email: "vet@example.invalid",
          name: "Dr. Synthetic",
          role: "veterinarian",
          practiceId,
        },
      },
    } as never);
  const vet = () => staff(ids.vet, ids.practice);

  async function asOwner<T>(work: () => Promise<T>): Promise<T> {
    await ownerSql!`reset role`;
    try {
      return await work();
    } finally {
      await ownerSql!`set role openpims_app`;
    }
  }

  function fileRow(practiceId: string, patientId: string, name: string, category = "documents") {
    const key = `${practiceId}/${category}/${randomUUID()}.pdf`;
    return {
      practiceId,
      uploadedBy: practiceId === ids.practice ? ids.vet : ids.otherVet,
      fileName: name,
      fileKey: key,
      fileUrl: `/api/files/${key}`,
      mimeType: "application/pdf",
      category,
      entityType: "patient",
      entityId: patientId,
      patientId,
      storageStatus: "available" as const,
      checksumSha256: createHash("sha256").update(name).digest("hex"),
      fileSizeBytes: 1234,
      storageVerifiedAt: new Date(),
    };
  }

  function tokenFrom(url: string): string {
    return url.split("/send-records/")[1]!;
  }

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_URL;
    if (!adminUrl) throw new Error("DATABASE_URL is required");
    if (!/^openpims_recreq_[a-f0-9]+$/.test(databaseName)) {
      throw new Error("unsafe disposable database name");
    }
    const databaseUrl = new URL(adminUrl);
    databaseUrl.pathname = `/${databaseName}`;
    databaseUrl.search = "";
    databaseUrl.hash = "";

    adminSql = postgres(adminUrl, { max: 1 });
    await adminSql.unsafe(`create database "${databaseName}"`);
    for (const script of ["db:migrate", "db:rls"]) {
      execFileSync("pnpm", ["--filter", "@openpims/db", script], {
        cwd: repoRoot,
        env: { ...process.env, DATABASE_URL: databaseUrl.toString() },
        encoding: "utf8",
      });
    }
    // The no-login page reads through the shared system client.
    process.env.DATABASE_URL = databaseUrl.toString();
    ownerSql = postgres(databaseUrl.toString(), { max: 1 });
    db = drizzle(ownerSql, { schema });

    const [practice, otherPractice] = await db
      .insert(schema.practices)
      .values([
        { name: "Synthetic Records Clinic", email: "front@example.invalid" },
        { name: "Synthetic Other Clinic" },
      ])
      .returning({ id: schema.practices.id });
    ids.practice = practice!.id;
    ids.otherPractice = otherPractice!.id;

    const [vetUser, otherVetUser] = await db
      .insert(schema.users)
      .values([
        { practiceId: ids.practice, email: `vet-${randomUUID()}@example.invalid`, passwordHash: "x", name: "Dr. Synthetic", role: "veterinarian", isVeterinarian: true },
        { practiceId: ids.otherPractice, email: `vet-${randomUUID()}@example.invalid`, passwordHash: "x", name: "Dr. Elsewhere", role: "veterinarian", isVeterinarian: true },
      ])
      .returning({ id: schema.users.id });
    ids.vet = vetUser!.id;
    ids.otherVet = otherVetUser!.id;

    const [client] = await db
      .insert(schema.clients)
      .values({ practiceId: ids.practice, firstName: "Margaret", lastName: "Synthetic" })
      .returning({ id: schema.clients.id });
    ids.client = client!.id;
    const [otherClient] = await db
      .insert(schema.clients)
      .values({ practiceId: ids.practice, firstName: "Walter", lastName: "Synthetic" })
      .returning({ id: schema.clients.id });
    ids.otherClient = otherClient!.id;

    const [rusty, otherPet] = await db
      .insert(schema.patients)
      .values([
        { practiceId: ids.practice, clientId: ids.client, name: "Rusty", species: "canine" },
        { practiceId: ids.practice, clientId: ids.client, name: "Biscuit", species: "feline" },
      ])
      .returning({ id: schema.patients.id });
    ids.rusty = rusty!.id;
    ids.otherPet = otherPet!.id;
    const [otherClientPet] = await db
      .insert(schema.patients)
      .values({ practiceId: ids.practice, clientId: ids.otherClient, name: "Ziggy", species: "canine" })
      .returning({ id: schema.patients.id });
    ids.otherClientPet = otherClientPet!.id;

    const [text, otherClientText] = await db
      .insert(schema.communications)
      .values([
        { practiceId: ids.practice, clientId: ids.client, channel: "sms", direction: "inbound", content: "(Sent a photo or file.)", status: "delivered" },
        { practiceId: ids.practice, clientId: ids.otherClient, channel: "sms", direction: "inbound", content: "(Sent a photo or file.)", status: "delivered" },
      ])
      .returning({ id: schema.communications.id });
    ids.text = text!.id;
    ids.otherClientText = otherClientText!.id;

    const [form, treatForm] = await db
      .insert(schema.consentForms)
      .values([
        { practiceId: ids.practice, slug: "records-request", title: "Records request to previous vet", body: "Send records." },
        { practiceId: ids.practice, slug: "treatment", title: "Consent to treatment", body: "Treat." },
      ])
      .returning({ id: schema.consentForms.id });
    ids.form = form!.id;

    const [releaseFile, treatFile] = await db
      .insert(schema.files)
      .values([
        fileRow(ids.practice, ids.rusty, "records-release.pdf", "consents"),
        fileRow(ids.practice, ids.rusty, "treatment.pdf", "consents"),
      ])
      .returning({ id: schema.files.id });

    const signed = {
      practiceId: ids.practice,
      patientId: ids.rusty,
      status: "signed",
      signerName: "Margaret Synthetic",
      signedAt: new Date(),
      expiresAt: new Date(),
      bodyText: "Share records.",
    };
    // Signing is covered by the e-sign tests; seed already-signed releases
    // without replaying the PDF-evidence trigger.
    await ownerSql`set session_replication_role = replica`;
    const [consent, otherConsent] = await db
      .insert(schema.consentRequests)
      .values([
        { ...signed, formId: ids.form, title: "Records request to previous vet", fileId: releaseFile!.id },
        { ...signed, formId: treatForm!.id, title: "Consent to treatment", fileId: treatFile!.id },
      ])
      .returning({ id: schema.consentRequests.id });
    await ownerSql`set session_replication_role = origin`;
    ids.consent = consent!.id;
    ids.otherConsent = otherConsent!.id;

    // Everything below runs as the least-privilege application role.
    await ownerSql`set role openpims_app`;
  }, 120_000);

  afterAll(async () => {
    process.env.DATABASE_URL = originalDatabaseUrl;
    if (ownerSql) await ownerSql.end();
    if (adminSql) {
      await adminSql.unsafe(`drop database if exists "${databaseName}" with (force)`);
      await adminSql.end();
    }
  });

  beforeEach(() => {
    mail.sent.length = 0;
    mail.fail = false;
  });

  const sendInput = () => ({
    patientId: ids.rusty,
    consentRequestId: ids.consent,
    recipientName: "Bayside Animal Hospital",
    recipientEmail: "Records@Bayside.example",
    message: "New patient. Please send the last two years.",
  });

  function uploadedRow(requestId: string, name: string) {
    return {
      ...fileRow(ids.practice, ids.rusty, name),
      source: `records-request:${requestId}`,
    };
  }

  it("emails the previous clinic an upload link under the owner's signed request", async () => {
    const result = await vet().send(sendInput());
    expect(result).toMatchObject({ emailed: true, sentTo: "records@bayside.example" });
    expect(mail.sent).toHaveLength(1);
    const token = tokenFrom(mail.sent[0]!.uploadUrl);
    expect(token).toMatch(/^[0-9a-f]{64}$/);

    const [row] = await asOwner(() =>
      db.select().from(schema.recordsRequests).where(eq(schema.recordsRequests.id, result.id)),
    );
    expect(row!.tokenHash).not.toBe(token);
    expect(row!.emailStatus).toBe("sent");
    expect(row!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);

    const request = await findRecordsRequest(token);
    expect(request).toMatchObject({
      id: result.id,
      patientName: "Rusty",
      recipientName: "Bayside Animal Hospital",
      consentSignerName: "Margaret Synthetic",
    });
    expect(request?.uploaded).toEqual([]);

    // What the other clinic sends lands on this pet's chart.
    await asOwner(() =>
      db.insert(schema.files).values([
        uploadedRow(result.id, "history.pdf"),
        uploadedRow(result.id, "xray.dcm"),
      ]),
    );
    const after = await findRecordsRequest(token);
    expect(after?.uploaded.map((file) => file.fileName).sort()).toEqual([
      "history.pdf",
      "xray.dcm",
    ]);

    await recordRecordsRequestOpen(result.id);
    const overview = await vet().overview({ patientId: ids.rusty });
    expect(overview.consents.map((consent) => consent.id)).toEqual([ids.consent]);
    expect(overview.requests.find((r) => r.id === result.id)).toMatchObject({
      state: "active",
      senderName: "Dr. Synthetic",
    });
  });

  it("refuses without the owner's signed records request", async () => {
    await expect(
      vet().send({ ...sendInput(), consentRequestId: ids.otherConsent }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mail.sent).toHaveLength(0);
  });

  it("never opens a link whose email failed, was stopped, or expired", async () => {
    mail.fail = true;
    await vet().send(sendInput());
    mail.fail = false;
    const failedRows = await asOwner(() =>
      db.select().from(schema.recordsRequests).where(eq(schema.recordsRequests.emailStatus, "failed")),
    );
    expect(failedRows).toHaveLength(1);

    const result = await vet().send(sendInput());
    const token = tokenFrom(mail.sent[0]!.uploadUrl);
    expect(await findRecordsRequest(token)).not.toBeNull();
    await vet().revoke({ id: result.id });
    expect(await findRecordsRequest(token)).toBeNull();
    await expect(vet().revoke({ id: result.id })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const second = await vet().send(sendInput());
    const secondToken = tokenFrom(mail.sent[1]!.uploadUrl);
    await asOwner(() =>
      db
        .update(schema.recordsRequests)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.recordsRequests.id, second.id)),
    );
    expect(await findRecordsRequest(secondToken)).toBeNull();
    expect(await findRecordsRequest("0".repeat(64))).toBeNull();
    expect(await findRecordsRequest("not-a-token")).toBeNull();
  });

  it("keeps each clinic to its own requests and never deletes the log", async () => {
    await expect(
      staff(ids.otherVet, ids.otherPractice).overview({ patientId: ids.rusty }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      staff(ids.otherVet, ids.otherPractice).send(sendInput()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const deleteError = await db
      .delete(schema.recordsRequests)
      .then(() => null, (error: unknown) => error as { cause?: { code?: string } });
    expect(deleteError?.cause?.code).toBe("42501");
  });

  it("lists texted photos under their message and files them on the sender's pet", async () => {
    const texted = (communicationId: string, name: string) => {
      const row = fileRow(ids.practice, ids.rusty, name);
      return {
        ...row,
        mimeType: "image/jpeg",
        entityType: "communication",
        entityId: communicationId,
        patientId: null,
        source: textedFileSource(communicationId),
      };
    };
    const [photo, strangerPhoto] = await asOwner(() =>
      db
        .insert(schema.files)
        .values([texted(ids.text, "Texted photo 1.jpg"), texted(ids.otherClientText, "Texted photo 2.jpg")])
        .returning({ id: schema.files.id }),
    );
    const inbox = textedFilesRouter.createCaller(caller(ids.vet, ids.practice, "front_desk"));

    const listed = await inbox.byClient({ clientId: ids.client });
    expect(listed.pets.map((pet) => pet.name)).toEqual(["Biscuit", "Rusty"]);
    expect(listed.files).toEqual([
      expect.objectContaining({ id: photo!.id, communicationId: ids.text, onChart: false }),
    ]);

    // Only this client's own pets can receive it, and only once.
    await expect(
      inbox.addToChart({ fileId: photo!.id, patientId: ids.otherClientPet }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await inbox.addToChart({ fileId: photo!.id, patientId: ids.rusty });
    await expect(
      inbox.addToChart({ fileId: photo!.id, patientId: ids.otherPet }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    const [filed] = await asOwner(() =>
      db.select().from(schema.files).where(eq(schema.files.id, photo!.id)),
    );
    expect(filed).toMatchObject({ entityType: "patient", entityId: ids.rusty, patientId: ids.rusty });
    const relisted = await inbox.byClient({ clientId: ids.client });
    expect(relisted.files[0]).toMatchObject({ onChart: true, patientName: "Rusty" });

    // Another clinic sees none of it.
    const elsewhere = textedFilesRouter.createCaller(caller(ids.otherVet, ids.otherPractice));
    await expect(elsewhere.byClient({ clientId: ids.client })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      elsewhere.addToChart({ fileId: strangerPhoto!.id, patientId: ids.otherClientPet }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // A role without inbox access cannot file anything.
    const reader = textedFilesRouter.createCaller(caller(ids.vet, ids.practice, "viewer"));
    await expect(
      reader.addToChart({ fileId: strangerPhoto!.id, patientId: ids.otherClientPet }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
