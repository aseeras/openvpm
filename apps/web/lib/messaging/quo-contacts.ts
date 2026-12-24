import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { clients, patients, practices } from "@openpims/db";
import { db } from "@openpims/db/client";
import { hasReservedFixturePhone } from "@/lib/automated-reminder-policy";
import { callerNeedsReview } from "@/lib/clients/caller-review";
import { withSystem, withTenant } from "@/lib/tenant-db";
import { envValue } from "./env";
import { normalizeE164 } from "./phone";
import { QUO_API_BASE_URL } from "./quo";

/**
 * Copies the practice's clients into its Quo workspace as contacts.
 *
 * Quo can only tell a returning client from a new caller by whether the
 * calling number is a saved Quo contact (its call flow "Branch" step), and it
 * cannot look anything up in OpenVPM during a call. Keeping one Quo contact
 * per client lets the practice greet returning clients differently from new
 * callers.
 *
 * Only contacts this sync made (source "openvpm") are ever changed or
 * removed. A client who is deleted, loses their phone number, or is a phone
 * caller still waiting for staff review has no contact, so the caller hears
 * the new-caller path.
 *
 * Off until practices.settings.quoContacts.enabled is true.
 */

export const QUO_CONTACT_SOURCE = "openvpm";
const EXTERNAL_ID_PREFIX = "openvpm-client:";
const QUO_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 50;
const MAX_PET_NAMES = 4;

export interface QuoContactFields {
  firstName: string;
  lastName: string;
  company: string | null;
  role: string;
  phoneNumbers: Array<{ name: string; value: string }>;
  emails: Array<{ name: string; value: string }>;
}

export interface QuoContactPayload {
  externalId: string;
  source: string;
  defaultFields: QuoContactFields;
}

export interface SyncableClient {
  id: string;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  externalSource: string | null;
  notes: string | null;
  isSeededDemo: boolean;
  petNames: string[];
}

export interface QuoContactSyncResult {
  practices: number;
  clients: number;
  created: number;
  updated: number;
  removed: number;
  unchanged: number;
  failed: number;
}

export function clientExternalId(clientId: string): string {
  return `${EXTERNAL_ID_PREFIX}${clientId}`;
}

function isSampleName(value: string | null | undefined): boolean {
  return /\((demo|test|sample)\)/i.test(value ?? "");
}

/** The Quo contact a client should have, or null when it should have none. */
export function quoContactForClient(
  client: SyncableClient,
): QuoContactPayload | null {
  const phone = normalizeE164(client.phone);
  if (!phone || hasReservedFixturePhone(phone)) return null;
  if (client.isSeededDemo) return null;
  if (callerNeedsReview(client)) return null;
  if (
    isSampleName(client.firstName) ||
    isSampleName(client.lastName) ||
    client.petNames.some(isSampleName)
  ) {
    return null;
  }

  const pets = [...new Set(client.petNames.map((n) => n.trim()).filter(Boolean))];
  const shown = pets.slice(0, MAX_PET_NAMES);
  const more = pets.length - shown.length;
  const company = shown.length
    ? `Pets: ${shown.join(", ")}${more > 0 ? ` +${more} more` : ""}`
    : null;
  const email = client.email?.trim();

  return {
    externalId: clientExternalId(client.id),
    source: QUO_CONTACT_SOURCE,
    defaultFields: {
      firstName: client.firstName.trim(),
      lastName: client.lastName.trim(),
      company,
      role: "Client",
      phoneNumbers: [{ name: "Phone", value: phone }],
      emails: email ? [{ name: "Email", value: email }] : [],
    },
  };
}

export interface ExistingQuoContact {
  id: string;
  externalId: string | null;
  source: string | null;
  defaultFields: Partial<QuoContactFields>;
}

function sameList(
  a: Array<{ value: string }> | undefined,
  b: Array<{ value: string }>,
): boolean {
  const left = (a ?? []).map((x) => x.value).sort();
  const right = b.map((x) => x.value).sort();
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

export function contactNeedsUpdate(
  existing: ExistingQuoContact,
  wanted: QuoContactPayload,
): boolean {
  const have = existing.defaultFields ?? {};
  const want = wanted.defaultFields;
  return (
    (have.firstName ?? "") !== want.firstName ||
    (have.lastName ?? "") !== want.lastName ||
    (have.company ?? null) !== want.company ||
    (have.role ?? "") !== want.role ||
    !sameList(have.phoneNumbers, want.phoneNumbers) ||
    !sameList(have.emails, want.emails)
  );
}

export interface SyncPlan {
  create: QuoContactPayload[];
  update: Array<{ id: string; payload: QuoContactPayload }>;
  remove: string[];
  unchanged: number;
}

/**
 * Compares the wanted contacts with the Quo contacts this sync made earlier.
 * Contacts with another source (made by hand in Quo, or by Quo's AI) are
 * never touched.
 */
export function planQuoContactSync(
  wanted: QuoContactPayload[],
  existing: ExistingQuoContact[],
): SyncPlan {
  const ours = existing.filter(
    (c) =>
      c.source === QUO_CONTACT_SOURCE &&
      typeof c.externalId === "string" &&
      c.externalId.startsWith(EXTERNAL_ID_PREFIX),
  );
  const byExternalId = new Map<string, ExistingQuoContact[]>();
  for (const contact of ours) {
    const list = byExternalId.get(contact.externalId!) ?? [];
    list.push(contact);
    byExternalId.set(contact.externalId!, list);
  }

  const plan: SyncPlan = { create: [], update: [], remove: [], unchanged: 0 };
  const wantedIds = new Set<string>();
  for (const payload of wanted) {
    wantedIds.add(payload.externalId);
    const [first, ...duplicates] = byExternalId.get(payload.externalId) ?? [];
    plan.remove.push(...duplicates.map((c) => c.id));
    if (!first) plan.create.push(payload);
    else if (contactNeedsUpdate(first, payload)) {
      plan.update.push({ id: first.id, payload });
    } else plan.unchanged += 1;
  }
  for (const [externalId, contacts] of byExternalId) {
    if (!wantedIds.has(externalId)) plan.remove.push(...contacts.map((c) => c.id));
  }
  return plan;
}

// ── Quo API ────────────────────────────────────────────────────────────────

type Fetch = typeof fetch;

function apiBase(): string {
  return (envValue("QUO_API_BASE_URL") ?? QUO_API_BASE_URL).replace(/\/+$/, "");
}

async function quoRequest(
  apiKey: string,
  path: string,
  init: { method: string; body?: unknown },
  fetchImpl: Fetch,
): Promise<unknown> {
  const response = await fetchImpl(`${apiBase()}${path}`, {
    method: init.method,
    headers: {
      Authorization: apiKey,
      Accept: "application/json",
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(QUO_TIMEOUT_MS),
  });
  if (response.status === 204) return null;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const record = (payload ?? {}) as Record<string, unknown>;
    const detail = [record.title, record.message]
      .filter((p): p is string => typeof p === "string" && !!p)
      .join(" · ");
    throw new Error(`Quo ${init.method} ${path.split("?")[0]} failed: HTTP ${response.status}${detail ? ` (${detail})` : ""}`);
  }
  return payload;
}

export async function listSyncedQuoContacts(
  apiKey: string,
  fetchImpl: Fetch = fetch,
): Promise<ExistingQuoContact[]> {
  const found: ExistingQuoContact[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 200; page += 1) {
    const params = new URLSearchParams({ maxResults: String(PAGE_SIZE) });
    params.append("sources", QUO_CONTACT_SOURCE);
    if (pageToken) params.set("pageToken", pageToken);
    const payload = (await quoRequest(
      apiKey,
      `/v1/contacts?${params.toString()}`,
      { method: "GET" },
      fetchImpl,
    )) as { data?: ExistingQuoContact[]; nextPageToken?: string | null } | null;
    found.push(...(payload?.data ?? []));
    pageToken = payload?.nextPageToken ?? undefined;
    if (!pageToken) break;
  }
  return found;
}

export async function applyQuoContactSync(
  apiKey: string,
  plan: SyncPlan,
  fetchImpl: Fetch = fetch,
): Promise<{ created: number; updated: number; removed: number; failed: number; errors: string[] }> {
  const result = { created: 0, updated: 0, removed: 0, failed: 0, errors: [] as string[] };
  const attempt = async (fn: () => Promise<unknown>, onOk: () => void) => {
    try {
      await fn();
      onOk();
    } catch (error) {
      result.failed += 1;
      if (result.errors.length < 5) {
        result.errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  };
  for (const payload of plan.create) {
    await attempt(
      () => quoRequest(apiKey, "/v1/contacts", { method: "POST", body: payload }, fetchImpl),
      () => (result.created += 1),
    );
  }
  for (const { id, payload } of plan.update) {
    await attempt(
      () =>
        quoRequest(
          apiKey,
          `/v1/contacts/${encodeURIComponent(id)}`,
          { method: "PATCH", body: { defaultFields: payload.defaultFields } },
          fetchImpl,
        ),
      () => (result.updated += 1),
    );
  }
  for (const id of plan.remove) {
    await attempt(
      () => quoRequest(apiKey, `/v1/contacts/${encodeURIComponent(id)}`, { method: "DELETE" }, fetchImpl),
      () => (result.removed += 1),
    );
  }
  return result;
}

// ── Database ───────────────────────────────────────────────────────────────

async function loadEnabledPracticeIds(): Promise<string[]> {
  const rows = await withSystem(db, (tx) =>
    tx
      .select({ id: practices.id })
      .from(practices)
      .where(
        and(
          isNull(practices.deletedAt),
          sql`(${practices.settings} -> 'quoContacts' ->> 'enabled') = 'true'`,
        ),
      ),
  );
  return rows.map((row) => row.id);
}

export async function loadSyncableClients(practiceId: string): Promise<SyncableClient[]> {
  return withTenant(db, practiceId, async (tx) => {
    const clientRows = await tx
      .select({
        id: clients.id,
        firstName: clients.firstName,
        lastName: clients.lastName,
        email: clients.email,
        phone: clients.phone,
        externalSource: clients.externalSource,
        notes: clients.notes,
        isSeededDemo: sql<boolean>`coalesce(${practices.settings} -> 'demoData' -> 'clientIds', '[]'::jsonb) @> to_jsonb(${clients.id}::text)`,
      })
      .from(clients)
      .innerJoin(practices, eq(practices.id, clients.practiceId))
      .where(
        and(
          eq(clients.practiceId, practiceId),
          isNull(clients.deletedAt),
          sql`coalesce(${clients.phone}, '') <> ''`,
        ),
      )
      .orderBy(asc(clients.createdAt));
    if (clientRows.length === 0) return [];

    const petRows = await tx
      .select({ clientId: patients.clientId, name: patients.name })
      .from(patients)
      .where(
        and(
          eq(patients.practiceId, practiceId),
          isNull(patients.deletedAt),
          ne(patients.status, "deceased"),
          inArray(
            patients.clientId,
            clientRows.map((row) => row.id),
          ),
        ),
      )
      .orderBy(asc(patients.createdAt));
    const petsByClient = new Map<string, string[]>();
    for (const pet of petRows) {
      const list = petsByClient.get(pet.clientId) ?? [];
      list.push(pet.name);
      petsByClient.set(pet.clientId, list);
    }
    return clientRows.map((row) => ({
      ...row,
      isSeededDemo: Boolean(row.isSeededDemo),
      petNames: petsByClient.get(row.id) ?? [],
    }));
  });
}

/**
 * One Quo workspace per server (QUO_API_KEY), so the clients of every
 * practice that turned the sync on are combined into one wanted list.
 */
export async function runQuoContactSync(
  fetchImpl: Fetch = fetch,
): Promise<QuoContactSyncResult & { errors: string[] }> {
  const empty = { practices: 0, clients: 0, created: 0, updated: 0, removed: 0, unchanged: 0, failed: 0, errors: [] as string[] };
  const apiKey = envValue("QUO_API_KEY");
  if (!apiKey) return empty;
  const practiceIds = await loadEnabledPracticeIds();
  if (practiceIds.length === 0) return empty;

  const wanted: QuoContactPayload[] = [];
  let clientCount = 0;
  for (const practiceId of practiceIds) {
    const rows = await loadSyncableClients(practiceId);
    clientCount += rows.length;
    for (const row of rows) {
      const payload = quoContactForClient(row);
      if (payload) wanted.push(payload);
    }
  }

  const existing = await listSyncedQuoContacts(apiKey, fetchImpl);
  const plan = planQuoContactSync(wanted, existing);
  const applied = await applyQuoContactSync(apiKey, plan, fetchImpl);
  return {
    practices: practiceIds.length,
    clients: clientCount,
    unchanged: plan.unchanged,
    ...applied,
  };
}
