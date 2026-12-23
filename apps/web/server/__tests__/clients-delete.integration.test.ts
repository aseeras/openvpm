import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../../../../packages/db/schema/index";

const { clientsRouter } = await import("../routers/clients");

const repoRoot = resolve(process.cwd(), "../..");
const describeWithPostgres =
  process.env.CLIENT_DELETE_DB_INTEGRATION === "1" ? describe : describe.skip;

type Db = ReturnType<typeof drizzle<typeof schema>>;

describeWithPostgres("client delete and restore PostgreSQL contract", () => {
  const databaseName = `openpims_client_delete_${randomUUID().replaceAll("-", "")}`;
  let adminSql: ReturnType<typeof postgres>;
  let ownerSql: ReturnType<typeof postgres> | undefined;
  let db: Db;
  const ids = {
    practice: "",
    admin: "",
    caller: "",
    callerPet: "",
    earlierPet: "",
    seen: "",
    seenPet: "",
  };

  const admin = () =>
    clientsRouter.createCaller({
      db,
      session: {
        user: {
          id: ids.admin,
          email: "admin@example.invalid",
          name: "Admin",
          role: "admin",
          practiceId: ids.practice,
        },
      },
    } as never);

  async function asOwner<T>(work: () => Promise<T>): Promise<T> {
    await ownerSql!`reset role`;
    try {
      return await work();
    } finally {
      await ownerSql!`set role openpims_app`;
    }
  }

  const deletedAt = async (table: typeof schema.clients | typeof schema.patients, id: string) =>
    asOwner(async () => {
      const [row] = await db
        .select({ deletedAt: table.deletedAt })
        .from(table)
        .where(eq(table.id, id));
      return row?.deletedAt ?? null;
    });

  beforeAll(async () => {
    const adminUrl = process.env.DATABASE_URL;
    if (!adminUrl) throw new Error("DATABASE_URL is required");
    if (!/^openpims_client_delete_[a-f0-9]+$/.test(databaseName)) {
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
    ownerSql = postgres(databaseUrl.toString(), { max: 1 });
    db = drizzle(ownerSql, { schema });

    const [practice] = await db
      .insert(schema.practices)
      .values({ name: "Synthetic Delete Clinic" })
      .returning({ id: schema.practices.id });
    ids.practice = practice!.id;
    await db
      .insert(schema.locations)
      .values({ practiceId: ids.practice, name: "Main Clinic", isPrimary: true });
    const [adminUser] = await db
      .insert(schema.users)
      .values({
        practiceId: ids.practice,
        email: `admin-${randomUUID()}@example.invalid`,
        passwordHash: "x",
        name: "Admin",
        role: "admin",
        isVeterinarian: true,
      })
      .returning({ id: schema.users.id });
    ids.admin = adminUser!.id;

    const [caller, seen] = await db
      .insert(schema.clients)
      .values([
        { practiceId: ids.practice, firstName: "Caller", lastName: "Synthetic" },
        { practiceId: ids.practice, firstName: "Seen", lastName: "Synthetic" },
      ])
      .returning({ id: schema.clients.id });
    ids.caller = caller!.id;
    ids.seen = seen!.id;

    const [callerPet, earlierPet, seenPet] = await db
      .insert(schema.patients)
      .values([
        { practiceId: ids.practice, clientId: ids.caller, name: "Clark", species: "canine" },
        {
          practiceId: ids.practice,
          clientId: ids.caller,
          name: "Removed Earlier",
          species: "canine",
          deletedAt: new Date("2026-01-01T00:00:00Z"),
        },
        { practiceId: ids.practice, clientId: ids.seen, name: "Bear", species: "canine" },
      ])
      .returning({ id: schema.patients.id });
    ids.callerPet = callerPet!.id;
    ids.earlierPet = earlierPet!.id;
    ids.seenPet = seenPet!.id;

    // Bear was seen: vitals taken during a finished visit are records to keep.
    const earlier = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [visit] = await db
      .insert(schema.appointments)
      .values({
        practiceId: ids.practice,
        patientId: ids.seenPet,
        clientId: ids.seen,
        doctorId: ids.admin,
        startTime: earlier,
        endTime: new Date(earlier.getTime() + 30 * 60 * 1000),
        status: "checked_out",
      })
      .returning({ id: schema.appointments.id });
    await db.insert(schema.vitalSigns).values({
      practiceId: ids.practice,
      patientId: ids.seenPet,
      appointmentId: visit!.id,
      recordedBy: ids.admin,
      heartRateBpm: 90,
    });

    await ownerSql`set role openpims_app`;
  }, 120_000);

  afterAll(async () => {
    if (ownerSql) await ownerSql.end();
    if (adminSql) {
      await adminSql.unsafe(`drop database if exists "${databaseName}" with (force)`);
      await adminSql.end();
    }
  });

  it("refuses a client whose pet has visit records, and changes nothing", async () => {
    await expect(
      admin().delete({ id: ids.seen, includePets: true }),
    ).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
      message: expect.stringContaining("Bear has visit or prescription records"),
    });
    expect(await deletedAt(schema.clients, ids.seen)).toBeNull();
    expect(await deletedAt(schema.patients, ids.seenPet)).toBeNull();
  });

  it("still requires includePets when the client has pets", async () => {
    await expect(admin().delete({ id: ids.caller })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  it("deletes a client with their pets, lists them, and restores exactly those pets", async () => {
    await expect(
      admin().delete({ id: ids.caller, includePets: true }),
    ).resolves.toEqual({ success: true, petsDeleted: 1 });

    const clientDeletedAt = await deletedAt(schema.clients, ids.caller);
    expect(clientDeletedAt).toBeInstanceOf(Date);
    expect(await deletedAt(schema.patients, ids.callerPet)).toEqual(clientDeletedAt);

    const listed = await admin().list({});
    expect(listed.items.map((client) => client.id)).not.toContain(ids.caller);
    const deletedList = await admin().listDeleted();
    expect(deletedList.map((client) => client.id)).toEqual([ids.caller]);

    await expect(admin().restore({ id: ids.caller })).resolves.toEqual({
      id: ids.caller,
      petsRestored: 1,
    });
    expect(await deletedAt(schema.clients, ids.caller)).toBeNull();
    expect(await deletedAt(schema.patients, ids.callerPet)).toBeNull();
    // A pet removed on its own before stays removed.
    expect(await deletedAt(schema.patients, ids.earlierPet)).toEqual(
      new Date("2026-01-01T00:00:00Z"),
    );
    expect(await admin().listDeleted()).toEqual([]);
  });
});
