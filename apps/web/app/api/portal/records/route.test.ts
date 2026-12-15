import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const CLIENT_ID = "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a001";
const PRACTICE_ID = "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a002";
const PET_ID = "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a003";
const RECEIVER_ID = "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a004";
const IDEMPOTENCY_KEY = "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a005";

const mocks = vi.hoisted(() => {
  const selectResults: unknown[][] = [];
  const insertValues = vi.fn(async () => undefined);
  const select = vi.fn(() => {
    const result = selectResults.shift() ?? [];
    const builder = {
      from: vi.fn(() => builder),
      where: vi.fn(() => builder),
      orderBy: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      then: (resolve: (value: unknown[]) => unknown) =>
        Promise.resolve(result).then(resolve),
    };
    return builder;
  });
  const tx = {
    select,
    insert: vi.fn(() => ({ values: insertValues })),
  };
  return {
    tx,
    selectResults,
    insertValues,
    portalSessionTokenFromCookie: vi.fn((): string | null => "a".repeat(64)),
    resolvePortalSession: vi.fn(async (): Promise<unknown> => ({
      sessionId: "portal-session",
      client: {
        id: "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a001",
        practiceId: "5f0c1a52-1d7f-4b55-9a0e-6cc7b4a9a002",
        firstName: "Sam",
        lastName: "Owner",
        email: null,
        phone: null,
      },
    })),
    rateLimit: vi.fn(async () => ({
      success: true,
      remaining: 10,
      resetAt: new Date(Date.now() + 60_000),
    })),
    reserveManagedUpload: vi.fn(async (_tx: unknown, input: Record<string, unknown>) => ({
      ...input,
      id: "file-1",
      created: true,
      storageStatus: "pending_upload",
    })),
    putAndVerifyManagedUpload: vi.fn(async () => ({ status: "verified", evidence: {} })),
    finalizeManagedUploadManifest: vi.fn(async () => true),
    queueManagedUploadReplication: vi.fn(async () => undefined),
    markManagedUploadCorrupt: vi.fn(async () => true),
    queueInboxAlert: vi.fn(async () => undefined),
  };
});

vi.mock("@openpims/db/client", () => ({ db: {} }));
vi.mock("@/lib/tenant-db", () => ({
  withSystem: vi.fn(async (_db: unknown, fn: (tx: unknown) => unknown) => fn(mocks.tx)),
  withTenant: vi.fn(async (_db: unknown, _practiceId: string, fn: (tx: unknown) => unknown) =>
    fn(mocks.tx),
  ),
}));
vi.mock("@/lib/recovery-hold", () => ({
  lockPracticeForExternalSideEffects: vi.fn(async () => true),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: mocks.rateLimit,
  rateLimitResponseHeaders: vi.fn(() => ({})),
}));
vi.mock("@/lib/billing/plans", () => ({
  billingEnforced: vi.fn(() => false),
  hasHostedFullAccess: vi.fn(() => true),
}));
vi.mock("@/lib/portal/session", () => ({
  portalSessionTokenFromCookie: mocks.portalSessionTokenFromCookie,
  resolvePortalSession: mocks.resolvePortalSession,
}));
vi.mock("@/lib/communications/inbox-alert", () => ({
  queueInboxAlert: mocks.queueInboxAlert,
}));
vi.mock("@/lib/managed-file-upload", () => ({
  ManagedUploadConflictError: class extends Error {},
  reserveManagedUpload: mocks.reserveManagedUpload,
  putAndVerifyManagedUpload: mocks.putAndVerifyManagedUpload,
  finalizeManagedUploadManifest: mocks.finalizeManagedUploadManifest,
  queueManagedUploadReplication: mocks.queueManagedUploadReplication,
  markManagedUploadCorrupt: mocks.markManagedUploadCorrupt,
}));

const { POST } = await import("./route");

const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\nrecords");

function uploadRequest({
  file = new File([PDF_BYTES], "old-vet-records.pdf", { type: "application/pdf" }),
  patientId = PET_ID,
  headers = {},
  kind,
}: {
  file?: File;
  patientId?: string;
  headers?: Record<string, string>;
  kind?: string;
} = {}) {
  const body = new FormData();
  body.append("file", file);
  body.append("patientId", patientId);
  if (kind) body.append("kind", kind);
  body.append("note", "From our old vet");
  return new NextRequest("https://app.example.test/api/portal/records", {
    method: "POST",
    headers: { "Idempotency-Key": IDEMPOTENCY_KEY, ...headers },
    body,
  });
}

function queueHappyPath() {
  mocks.selectResults.push(
    [{ tier: "free", billingStatus: null, trialEndsAt: null }],
    [{ id: PET_ID, name: "Biscuit" }],
    [{ id: RECEIVER_ID }],
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.selectResults.length = 0;
});

describe("portal records upload", () => {
  it("requires a portal session", async () => {
    mocks.portalSessionTokenFromCookie.mockReturnValueOnce(null);
    expect((await POST(uploadRequest())).status).toBe(401);
    expect(mocks.reserveManagedUpload).not.toHaveBeenCalled();
  });

  it("refuses cross-origin posts", async () => {
    const response = await POST(
      uploadRequest({ headers: { origin: "https://evil.example.test" } }),
    );
    expect(response.status).toBe(403);
    expect(mocks.reserveManagedUpload).not.toHaveBeenCalled();
  });

  it("requires an idempotency key", async () => {
    const request = uploadRequest({ headers: { "Idempotency-Key": "nope" } });
    expect((await POST(request)).status).toBe(400);
  });

  it("refuses an expired session", async () => {
    mocks.resolvePortalSession.mockResolvedValueOnce(null);
    expect((await POST(uploadRequest())).status).toBe(401);
  });

  it("only accepts the owner's own pets", async () => {
    mocks.selectResults.push(
      [{ tier: "free", billingStatus: null, trialEndsAt: null }],
      [],
    );
    expect((await POST(uploadRequest())).status).toBe(404);
    expect(mocks.reserveManagedUpload).not.toHaveBeenCalled();
  });

  it("files the record in the pet's Documents and tells the clinic", async () => {
    queueHappyPath();
    const response = await POST(uploadRequest());
    expect(response.status).toBe(201);
    expect(mocks.reserveManagedUpload).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        practiceId: PRACTICE_ID,
        uploadedBy: RECEIVER_ID,
        category: "documents",
        source: `portal:${CLIENT_ID}`,
        entityType: "patient",
        entityId: PET_ID,
        patientId: PET_ID,
        mimeType: "application/pdf",
      }),
    );
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: CLIENT_ID,
        channel: "portal",
        direction: "inbound",
        subject: "Records sent in the portal for Biscuit",
        content: expect.stringContaining("From our old vet"),
      }),
    );
    expect(mocks.queueInboxAlert).toHaveBeenCalledTimes(1);
  });

  it("files an owner's food photo for the Nutrition page", async () => {
    queueHappyPath();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
    const response = await POST(
      uploadRequest({
        file: new File([jpeg], "Biscuit food photo.jpg", { type: "image/jpeg" }),
        kind: "food",
      }),
    );
    expect(response.status).toBe(201);
    expect(mocks.reserveManagedUpload).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({
        category: "documents",
        source: `portal:${CLIENT_ID}`,
        documentType: "food_photo",
        mimeType: "image/jpeg",
      }),
    );
    expect(mocks.insertValues).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: "Food photo sent in the portal for Biscuit",
        content: expect.stringContaining("Nutrition page"),
      }),
    );
  });

  it("only takes photos as food photos", async () => {
    queueHappyPath();
    expect((await POST(uploadRequest({ kind: "food" }))).status).toBe(400);
    expect(mocks.reserveManagedUpload).not.toHaveBeenCalled();
  });

  it("accepts an X-ray DICOM file with no browser type", async () => {
    queueHappyPath();
    const bytes = new Uint8Array(256);
    bytes.set(new TextEncoder().encode("DICM"), 128);
    const response = await POST(
      uploadRequest({ file: new File([bytes], "IM000001", { type: "" }) }),
    );
    expect(response.status).toBe(201);
    expect(mocks.reserveManagedUpload).toHaveBeenCalledWith(
      mocks.tx,
      expect.objectContaining({ mimeType: "application/dicom" }),
    );
  });

  it.each([
    new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "study.zip", { type: "application/zip" }),
    new File(["<html></html>"], "records.pdf", { type: "application/pdf" }),
    new File(["<svg></svg>"], "x.svg", { type: "image/svg+xml" }),
  ])("rejects archives and mismatched files from owners", async (file) => {
    queueHappyPath();
    expect((await POST(uploadRequest({ file }))).status).toBe(400);
    expect(mocks.reserveManagedUpload).not.toHaveBeenCalled();
  });

  it("does not message the clinic twice when a finished upload is retried", async () => {
    queueHappyPath();
    mocks.reserveManagedUpload.mockResolvedValueOnce({
      id: "file-1",
      created: false,
      storageStatus: "available",
    } as never);
    expect((await POST(uploadRequest())).status).toBe(200);
    expect(mocks.putAndVerifyManagedUpload).not.toHaveBeenCalled();
    expect(mocks.insertValues).not.toHaveBeenCalled();
  });
});
