import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ recordAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/webhook-dispatcher", () => ({
  dispatchWebhookEvent: vi.fn(async () => undefined),
}));

const { clientsRouter } = await import("../routers/clients");

const PRACTICE_ID = "00000000-0000-0000-0000-0000000000aa";
const USER_ID = "00000000-0000-0000-0000-000000000001";
const CLIENT_ID = "00000000-0000-0000-0000-000000000002";
const NEEDS_REVIEW =
  "Needs review: created automatically from a phone call on Dec 14, 2026.\nReason for calling: hips";

function caller(db: Record<string, unknown>, role = "veterinarian") {
  return clientsRouter.createCaller({
    db,
    session: {
      user: {
        id: USER_ID,
        email: `${role}@example.com`,
        name: "Dr. Jennifer Blake",
        role,
        practiceId: PRACTICE_ID,
      },
    },
  } as never);
}

function createDb(selectResults: unknown[][], updatedRows: unknown[] = []) {
  const queue = [...selectResults];
  const select = vi.fn(() => {
    const result = queue.shift() ?? [];
    const builder: Record<string, unknown> = {
      from: vi.fn(() => builder),
      where: vi.fn(() => builder),
      orderBy: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      for: vi.fn(() => builder),
      then: (
        resolve: (value: unknown[]) => unknown,
        reject?: (error: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject),
    };
    return builder;
  });
  const sets: unknown[] = [];
  const update = vi.fn(() => ({
    set: vi.fn((value: unknown) => {
      sets.push(value);
      return {
        where: vi.fn(() => {
          const done = Promise.resolve(undefined);
          return Object.assign(done, {
            returning: vi.fn(async () => updatedRows),
          });
        }),
      };
    }),
  }));
  const db: Record<string, unknown> = {
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
    execute: vi.fn(async () => undefined),
    select,
    update,
  };
  return { db, sets };
}

afterEach(() => vi.clearAllMocks());

describe("keep or remove phone callers", () => {
  it("keeps a waiting caller and records who confirmed it", async () => {
    const { db, sets } = createDb([
      [{ id: CLIENT_ID, notes: NEEDS_REVIEW, externalSource: "quo_call" }],
      [{ timezone: "America/New_York" }],
    ]);
    await expect(caller(db).keepCaller({ id: CLIENT_ID })).resolves.toEqual({
      id: CLIENT_ID,
      kept: true,
    });
    expect(sets).toHaveLength(1);
    const notes = (sets[0] as { notes: string }).notes;
    expect(notes).toMatch(/^Kept: confirmed .* by Dr\. Jennifer Blake/);
    expect(notes).not.toMatch(/Needs review/);
    expect(notes).toContain("Reason for calling: hips");
  });

  it("does nothing when the client was already kept", async () => {
    const { db, sets } = createDb([
      [{ id: CLIENT_ID, notes: "Kept: confirmed", externalSource: "quo_call" }],
    ]);
    await expect(caller(db).keepCaller({ id: CLIENT_ID })).resolves.toEqual({
      id: CLIENT_ID,
      kept: false,
    });
    expect(sets).toHaveLength(0);
  });

  it("removes a waiting caller and the pet the phone assistant added", async () => {
    const { db, sets } = createDb(
      [
        [{ id: CLIENT_ID, notes: NEEDS_REVIEW, externalSource: "quo_call" }],
        [{ id: "pet-1", externalSource: "quo_call" }],
        [],
        [],
        [],
      ],
      [{ id: CLIENT_ID }],
    );
    await expect(caller(db).removeCaller({ id: CLIENT_ID })).resolves.toEqual({
      id: CLIENT_ID,
      removed: true,
    });
    expect(sets).toEqual([
      { deletedAt: expect.any(Date) },
      { deletedAt: expect.any(Date) },
    ]);
  });

  it("refuses to remove a client that did not come from a phone call", async () => {
    const { db, sets } = createDb([
      [{ id: CLIENT_ID, notes: NEEDS_REVIEW, externalSource: null }],
    ]);
    await expect(
      caller(db).removeCaller({ id: CLIENT_ID }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(sets).toHaveLength(0);
  });

  it("refuses to remove a caller once staff added a pet by hand", async () => {
    const { db, sets } = createDb([
      [{ id: CLIENT_ID, notes: NEEDS_REVIEW, externalSource: "quo_call" }],
      [{ id: "pet-2", externalSource: null }],
    ]);
    await expect(
      caller(db).removeCaller({ id: CLIENT_ID }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(sets).toHaveLength(0);
  });

  it("refuses to remove a caller with a visit on the schedule", async () => {
    const { db, sets } = createDb([
      [{ id: CLIENT_ID, notes: NEEDS_REVIEW, externalSource: "quo_call" }],
      [],
      [{ id: "appt-1" }],
    ]);
    await expect(
      caller(db).removeCaller({ id: CLIENT_ID }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(sets).toHaveLength(0);
  });

  it("does not let technicians or viewers decide", async () => {
    const { db } = createDb([]);
    await expect(
      caller(db, "technician").removeCaller({ id: CLIENT_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      caller(db, "viewer").keepCaller({ id: CLIENT_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lists only callers still waiting, with their pets and reason", async () => {
    const { db } = createDb([
      [
        {
          id: CLIENT_ID,
          firstName: "Pat",
          lastName: "Caller",
          phone: "(813) 555-0100",
          email: null,
          notes: NEEDS_REVIEW,
          externalSource: "quo_call",
          createdAt: new Date("2026-12-14T15:00:00Z"),
        },
      ],
      [{ clientId: CLIENT_ID, name: "Biscuit", species: "canine" }],
    ]);
    const rows = await caller(db).callersToReview();
    expect(rows).toEqual([
      expect.objectContaining({
        id: CLIENT_ID,
        reason: "hips",
        pets: [{ name: "Biscuit", species: "canine" }],
      }),
    ]);
  });
});
