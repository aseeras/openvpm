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
  sent: [] as Array<{ to: string; recordsUrl: string; fileCount: number }>,
  fail: false,
}));

vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendRecordsReleaseEmail: async (data: {
    to: string;
    recordsUrl: string;
    fileCount: number;
  }) => {
    if (mail.fail) return { success: false, error: "provider down" };
    mail.sent.push({
      to: data.to,
      recordsUrl: data.recordsUrl,
      fileCount: data.fileCount,
    });
    return { success: true, id: `msg_${mail.sent.length}` };
  },
}));

const { recordsReleasesRouter } = await import("../routers/records-releases");
const { findSharedRecords, recordSharedRecordsOpen } = await import(
  "@/lib/records/records-release-access"
);

const repoRoot = resolve(process.cwd(), "../..");
const describeWithPostgres =
  process.env.RECORDS_RELEASE_DB_INTEGRATION === "1" ? describe : describe.skip;

type Db = ReturnType<typeof drizzle<typeof schema>>;

describeWithPostgres("records releases PostgreSQL contract", () => {
  const databaseName = `openpims_records_${randomUUID().replaceAll("-", "")}`;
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
    xray: "",
    lab: "",
    otherPetFile: "",
  };

  const staff = (userId: string, practiceId: string) =>
    recordsReleasesRouter.createCaller({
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
    return url.split("/shared-records/")[1]!;
  }

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_URL;
    if (!adminUrl) throw new Error("DATABASE_URL is required");
    if (!/^openpims_records_[a-f0-9]+$/.test(databaseName)) {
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

    const [rusty, otherPet] = await db
      .insert(schema.patients)
      .values([
        { practiceId: ids.practice, clientId: ids.client, name: "Rusty", species: "canine" },
        { practiceId: ids.practice, clientId: ids.client, name: "Biscuit", species: "feline" },
      ])
      .returning({ id: schema.patients.id });
    ids.rusty = rusty!.id;
    ids.otherPet = otherPet!.id;

    const [form, treatForm] = await db
      .insert(schema.consentForms)
      .values([
        { practiceId: ids.practice, slug: "records-release", title: "Medical records release", body: "Share records." },
        { practiceId: ids.practice, slug: "treatment", title: "Consent to treatment", body: "Treat." },
      ])
      .returning({ id: schema.consentForms.id });
    ids.form = form!.id;

    const [xray, lab, otherPetFile] = await db
      .insert(schema.files)
      .values([
        fileRow(ids.practice, ids.rusty, "chest-xray.pdf"),
        fileRow(ids.practice, ids.rusty, "bloodwork.pdf", "lab-results"),
        fileRow(ids.practice, ids.otherPet, "biscuit.pdf"),
      ])
      .returning({ id: schema.files.id });
    ids.xray = xray!.id;
    ids.lab = lab!.id;
    ids.otherPetFile = otherPetFile!.id;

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
        { ...signed, formId: ids.form, title: "Medical records release", fileId: releaseFile!.id },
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
    message: "Referral for a cardiology consult.",
    fileIds: [ids.lab, ids.xray, ids.lab],
  });

  it("sends the chosen files under a signed records release and logs it", async () => {
    const result = await vet().send(sendInput());
    expect(result).toMatchObject({ emailed: true, sentTo: "records@bayside.example" });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({ to: "records@bayside.example", fileCount: 2 });

    const token = tokenFrom(mail.sent[0]!.recordsUrl);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const [row] = await asOwner(() =>
      db.select().from(schema.recordsReleases).where(eq(schema.recordsReleases.id, result.id)),
    );
    // Only a hash of the link is stored; the file order is staff's.
    expect(row!.tokenHash).not.toBe(token);
    expect(row!.fileIds).toEqual([ids.lab, ids.xray]);
    expect(row!.emailStatus).toBe("sent");
    expect(row!.sentBy).toBe(ids.vet);

    const shared = await findSharedRecords(token);
    expect(shared?.patientName).toBe("Rusty");
    expect(shared?.files.map((file) => file.fileName)).toEqual([
      "bloodwork.pdf",
      "chest-xray.pdf",
    ]);

    await recordSharedRecordsOpen(shared!.id);
    await recordSharedRecordsOpen(shared!.id);
    const overview = await vet().overview({ patientId: ids.rusty });
    expect(overview.consents.map((consent) => consent.id)).toEqual([ids.consent]);
    const logged = overview.releases.find((release) => release.id === result.id);
    expect(logged).toMatchObject({
      recipientName: "Bayside Animal Hospital",
      fileCount: 2,
      openCount: 2,
      state: "active",
      senderName: "Dr. Synthetic",
      consentSignerName: "Margaret Synthetic",
    });
    expect(logged?.firstOpenedAt).toBeInstanceOf(Date);
  });

  it("refuses without the owner's signed records release", async () => {
    await expect(
      vet().send({ ...sendInput(), consentRequestId: ids.otherConsent }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mail.sent).toHaveLength(0);
  });

  it("refuses files from another pet's chart", async () => {
    await expect(
      vet().send({ ...sendInput(), fileIds: [ids.xray, ids.otherPetFile] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mail.sent).toHaveLength(0);
  });

  it("keeps a failed email in the log with a link that never opens", async () => {
    const before = await vet().overview({ patientId: ids.rusty });
    mail.fail = true;
    const result = await vet().send(sendInput());
    expect(result.emailed).toBe(false);
    const after = await vet().overview({ patientId: ids.rusty });
    expect(after.releases).toHaveLength(before.releases.length + 1);
    expect(after.releases.find((release) => release.id === result.id)?.emailStatus).toBe("failed");
  });

  it("stops a link early and hides it from expired or revoked use", async () => {
    const result = await vet().send(sendInput());
    const token = tokenFrom(mail.sent[0]!.recordsUrl);
    expect(await findSharedRecords(token)).not.toBeNull();

    await vet().revoke({ id: result.id });
    expect(await findSharedRecords(token)).toBeNull();
    await expect(vet().revoke({ id: result.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const overview = await vet().overview({ patientId: ids.rusty });
    expect(overview.releases.find((release) => release.id === result.id)?.state).toBe("revoked");

    const second = await vet().send(sendInput());
    const secondToken = tokenFrom(mail.sent[1]!.recordsUrl);
    await asOwner(() =>
      db
        .update(schema.recordsReleases)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(schema.recordsReleases.id, second.id)),
    );
    expect(await findSharedRecords(secondToken)).toBeNull();
    expect(await findSharedRecords("0".repeat(64))).toBeNull();
    expect(await findSharedRecords("not-a-token")).toBeNull();
  });

  it("keeps each clinic to its own records and never deletes the log", async () => {
    await expect(
      staff(ids.otherVet, ids.otherPractice).overview({ patientId: ids.rusty }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      staff(ids.otherVet, ids.otherPractice).send(sendInput()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const deleteError = await db
      .delete(schema.recordsReleases)
      .then(() => null, (error: unknown) => error as { cause?: { code?: string } });
    expect(deleteError?.cause?.code).toBe("42501");
  });
});
