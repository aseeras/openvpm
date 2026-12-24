import { describe, expect, it, vi } from "vitest";

vi.mock("@openpims/db/client", () => ({ db: {} }));

const {
  applyQuoContactSync,
  clientExternalId,
  listSyncedQuoContacts,
  planQuoContactSync,
  quoContactForClient,
} = await import("../quo-contacts");

const base = {
  id: "11111111-1111-1111-1111-111111111111",
  firstName: "Maria",
  lastName: "Lopez",
  email: "maria@example.org",
  phone: "(813) 555-2368",
  externalSource: null,
  notes: null,
  isSeededDemo: false,
  petNames: ["Bella", "Max"],
};

describe("quoContactForClient", () => {
  it("builds a contact with the E.164 phone and pet names", () => {
    expect(quoContactForClient(base)).toEqual({
      externalId: clientExternalId(base.id),
      source: "openvpm",
      defaultFields: {
        firstName: "Maria",
        lastName: "Lopez",
        company: "Pets: Bella, Max",
        role: "Client",
        phoneNumbers: [{ name: "Phone", value: "+18135552368" }],
        emails: [{ name: "Email", value: "maria@example.org" }],
      },
    });
  });

  it("skips clients Quo cannot match or should not greet as returning", () => {
    expect(quoContactForClient({ ...base, phone: null })).toBeNull();
    expect(quoContactForClient({ ...base, phone: "12345" })).toBeNull();
    expect(quoContactForClient({ ...base, phone: "813-555-0142" })).toBeNull();
    expect(quoContactForClient({ ...base, isSeededDemo: true })).toBeNull();
    expect(quoContactForClient({ ...base, lastName: "Lopez (test)" })).toBeNull();
    expect(quoContactForClient({ ...base, petNames: ["Daisy (demo)"] })).toBeNull();
    expect(
      quoContactForClient({
        ...base,
        externalSource: "quo_call",
        notes: "Needs review: new caller",
      }),
    ).toBeNull();
  });

  it("keeps a reviewed phone caller and lists at most four pets", () => {
    const kept = quoContactForClient({
      ...base,
      externalSource: "quo_call",
      notes: "Kept: confirmed",
      email: null,
      petNames: ["A", "B", "C", "D", "E", "F"],
    });
    expect(kept?.defaultFields.company).toBe("Pets: A, B, C, D +2 more");
    expect(kept?.defaultFields.emails).toEqual([]);
  });
});

describe("planQuoContactSync", () => {
  const wanted = quoContactForClient(base)!;

  it("creates, updates, leaves alone and removes only its own contacts", () => {
    const plan = planQuoContactSync(
      [wanted, { ...wanted, externalId: clientExternalId("b") }, { ...wanted, externalId: clientExternalId("c") }],
      [
        { id: "q-b", externalId: clientExternalId("b"), source: "openvpm", defaultFields: { ...wanted.defaultFields, company: "Pets: Old" } },
        { id: "q-c", externalId: clientExternalId("c"), source: "openvpm", defaultFields: wanted.defaultFields },
        { id: "q-c2", externalId: clientExternalId("c"), source: "openvpm", defaultFields: wanted.defaultFields },
        { id: "q-gone", externalId: clientExternalId("gone"), source: "openvpm", defaultFields: {} },
        { id: "q-hand", externalId: null, source: "manual", defaultFields: {} },
        { id: "q-other", externalId: clientExternalId("x"), source: "csv", defaultFields: {} },
      ],
    );
    expect(plan.create.map((p) => p.externalId)).toEqual([wanted.externalId]);
    expect(plan.update.map((u) => u.id)).toEqual(["q-b"]);
    expect(plan.unchanged).toBe(1);
    expect(plan.remove.sort()).toEqual(["q-c2", "q-gone"]);
  });
});

describe("Quo API calls", () => {
  it("pages through synced contacts and sends create, update and delete", async () => {
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : undefined });
      expect((init.headers as Record<string, string>).Authorization).toBe("key");
      if (init.method === "GET") {
        const second = url.includes("pageToken=p2");
        return new Response(
          JSON.stringify({ data: [{ id: second ? "q2" : "q1", externalId: null, source: "openvpm", defaultFields: {} }], nextPageToken: second ? null : "p2" }),
          { status: 200 },
        );
      }
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ data: { id: "new" } }), { status: 200 });
    }) as unknown as typeof fetch;

    const listed = await listSyncedQuoContacts("key", fetchImpl);
    expect(listed.map((c) => c.id)).toEqual(["q1", "q2"]);
    expect(calls[0].url).toContain("/v1/contacts?");
    expect(calls[0].url).toContain("sources=openvpm");

    const wanted = quoContactForClient(base)!;
    const result = await applyQuoContactSync(
      "key",
      { create: [wanted], update: [{ id: "q1", payload: wanted }], remove: ["q2"], unchanged: 0 },
      fetchImpl,
    );
    expect(result).toMatchObject({ created: 1, updated: 1, removed: 1, failed: 0 });
    const writes = calls.slice(2);
    expect(writes.map((c) => c.method)).toEqual(["POST", "PATCH", "DELETE"]);
    expect(writes[0].body).toEqual(wanted);
    expect(writes[1].url).toMatch(/\/v1\/contacts\/q1$/);
    expect(writes[1].body).toEqual({ defaultFields: wanted.defaultFields });
  });

  it("counts a refused write as failed and keeps going", async () => {
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) =>
      init.method === "POST"
        ? new Response(JSON.stringify({ message: "bad" }), { status: 400 })
        : new Response(null, { status: 204 }),
    ) as unknown as typeof fetch;
    const wanted = quoContactForClient(base)!;
    const result = await applyQuoContactSync(
      "key",
      { create: [wanted], update: [], remove: ["q9"], unchanged: 0 },
      fetchImpl,
    );
    expect(result.created).toBe(0);
    expect(result.removed).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.errors[0]).toContain("HTTP 400");
  });
});
