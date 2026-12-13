"use client";

import { useEffect, useState } from "react";
import { Loader2, Send, X } from "lucide-react";
import { toast } from "sonner";
import type { jsPDF } from "jspdf";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  CLIENT_UPLOAD_TIMEOUT_MS,
  fetchWithClientTimeout,
} from "@/lib/client-fetch";
import { patientFileLabel } from "@/lib/records/file-kinds";
import {
  RECORDS_RELEASE_MAX_FILES,
  RECORDS_RELEASE_MESSAGE_MAX_LENGTH,
  RECORDS_RELEASE_TTL_DAYS,
} from "@/lib/records/records-release-policy";

type BuildRecordsPdf = () => Promise<{ doc: jsPDF; fileName: string }>;

const FULL_RECORD = "full-record";

function formatWhen(value: Date | string | null | undefined): string {
  if (!value) return "";
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Upload the freshly made records PDF to the chart and return its file id. */
async function uploadRecordsPdf(
  patientId: string,
  doc: jsPDF,
  fileName: string,
  idempotencyKey: string,
): Promise<string> {
  const body = new FormData();
  body.append(
    "file",
    new File([doc.output("blob")], fileName, { type: "application/pdf" }),
  );
  body.append("category", "documents");
  body.append("patientId", patientId);
  const response = await fetchWithClientTimeout(
    "/api/upload",
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body,
    },
    CLIENT_UPLOAD_TIMEOUT_MS,
  );
  const detail = (await response.json().catch(() => null)) as {
    id?: string;
    error?: string;
  } | null;
  if (!response.ok || !detail?.id) {
    throw new Error(
      detail?.error ?? "The records PDF could not be saved. Please try again.",
    );
  }
  return detail.id;
}

/**
 * "Send records" button + dialog. Staff pick the owner's signed records
 * release, the other clinic, and the files; the other clinic gets an email
 * with a secure link that works for a limited time. Every send is listed on
 * the chart with whether it was opened, and can be stopped early.
 */
export function SendRecords({
  patientId,
  buildRecordsPdf,
}: {
  patientId: string;
  buildRecordsPdf: BuildRecordsPdf;
}) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [consentId, setConsentId] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set([FULL_RECORD]),
  );
  const [sending, setSending] = useState(false);
  const [uploadKey, setUploadKey] = useState(() => crypto.randomUUID());

  const overview = trpc.recordsReleases.overview.useQuery(
    { patientId },
    { enabled: open },
  );
  const chartFiles = trpc.records.listPatientFiles.useQuery(
    { patientId },
    { enabled: open },
  );
  const send = trpc.recordsReleases.send.useMutation();
  const revoke = trpc.recordsReleases.revoke.useMutation({
    onSuccess: () => {
      toast.success("Link stopped. It no longer opens.");
      void utils.recordsReleases.overview.invalidate({ patientId });
    },
    onError: (err) => toast.error(err.message),
  });

  const consents = overview.data?.consents ?? [];
  useEffect(() => {
    if (!consentId && consents[0]) setConsentId(consents[0].id);
  }, [consentId, consents]);

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function reset() {
    setRecipientName("");
    setRecipientEmail("");
    setMessage("");
    setSelected(new Set([FULL_RECORD]));
    setUploadKey(crypto.randomUUID());
  }

  async function handleSend() {
    if (sending) return;
    if (!consentId) {
      toast.error("Choose the owner's signed records release first.");
      return;
    }
    if (!recipientName.trim() || !recipientEmail.trim()) {
      toast.error("Enter the other clinic's name and email.");
      return;
    }
    if (selected.size === 0) {
      toast.error("Choose at least one file to send.");
      return;
    }
    setSending(true);
    try {
      const fileIds = [...selected].filter((id) => id !== FULL_RECORD);
      if (selected.has(FULL_RECORD)) {
        const { doc, fileName } = await buildRecordsPdf();
        const recordFileId = await uploadRecordsPdf(
          patientId,
          doc,
          fileName,
          uploadKey,
        );
        fileIds.unshift(recordFileId);
      }
      const result = await send.mutateAsync({
        patientId,
        consentRequestId: consentId,
        recipientName: recipientName.trim(),
        recipientEmail: recipientEmail.trim(),
        message: message.trim() || undefined,
        fileIds,
      });
      void utils.recordsReleases.overview.invalidate({ patientId });
      void utils.records.listPatientFiles.invalidate({ patientId });
      if (!result.emailed) {
        toast.error(
          "The email could not be sent. Check the address and try again.",
        );
        return;
      }
      toast.success(`Records sent to ${result.sentTo}`);
      reset();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Records could not be sent.",
      );
    } finally {
      setSending(false);
    }
  }

  const files = (chartFiles.data ?? []).filter(
    (file) => file.category !== "branding",
  );
  const releases = overview.data?.releases ?? [];

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Send className="mr-2 h-4 w-4" />
        Send records
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-[90] overflow-y-auto bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Send records"
        >
          <div className="flex min-h-full items-center justify-center">
            <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-heading text-base font-semibold">
                    Send records to another vet
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    They get an email with a secure link that works for{" "}
                    {RECORDS_RELEASE_TTL_DAYS} days.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close"
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {overview.isLoading ? (
                <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading...
                </div>
              ) : overview.error ? (
                <p className="mt-6 text-sm text-destructive">
                  {overview.error.message}
                </p>
              ) : (
                <div className="mt-4 space-y-4">
                  <div>
                    <label
                      htmlFor="records-consent"
                      className="mb-1 block text-sm font-medium"
                    >
                      Owner&apos;s permission
                    </label>
                    {consents.length === 0 ? (
                      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        The owner needs to sign a Medical records release
                        first. Close this, tap Get signature, and choose
                        &ldquo;Medical records release&rdquo;.
                      </p>
                    ) : (
                      <select
                        id="records-consent"
                        value={consentId}
                        onChange={(e) => setConsentId(e.target.value)}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      >
                        {consents.map((consent) => (
                          <option key={consent.id} value={consent.id}>
                            {consent.title} · signed by{" "}
                            {consent.signerName ?? "owner"}{" "}
                            {formatWhen(consent.signedAt)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="records-recipient-name"
                        className="mb-1 block text-sm font-medium"
                      >
                        Clinic or vet
                      </label>
                      <input
                        id="records-recipient-name"
                        type="text"
                        maxLength={200}
                        placeholder="Bayside Animal Hospital"
                        value={recipientName}
                        onChange={(e) => setRecipientName(e.target.value)}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="records-recipient-email"
                        className="mb-1 block text-sm font-medium"
                      >
                        Their email
                      </label>
                      <input
                        id="records-recipient-email"
                        type="email"
                        maxLength={320}
                        placeholder="records@clinic.com"
                        value={recipientEmail}
                        onChange={(e) => setRecipientEmail(e.target.value)}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <fieldset>
                    <legend className="mb-1 text-sm font-medium">
                      What to send
                    </legend>
                    <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                      <label className="flex items-start gap-2 rounded px-1 py-1 text-sm hover:bg-muted/50">
                        <Checkbox
                          className="mt-0.5"
                          checked={selected.has(FULL_RECORD)}
                          onChange={() => toggle(FULL_RECORD)}
                        />
                        <span>
                          <span className="font-medium">
                            Full medical records (PDF)
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            Every signed visit note, vitals, vaccines,
                            problems, allergies, and a list of the files
                            below. Made fresh and saved to Documents.
                          </span>
                        </span>
                      </label>
                      {chartFiles.isLoading ? (
                        <p className="px-1 py-1 text-xs text-muted-foreground">
                          Loading files...
                        </p>
                      ) : (
                        files.map((file) => (
                          <label
                            key={file.id}
                            className="flex items-start gap-2 rounded px-1 py-1 text-sm hover:bg-muted/50"
                          >
                            <Checkbox
                              className="mt-0.5"
                              checked={selected.has(file.id)}
                              onChange={() => toggle(file.id)}
                            />
                            <span className="min-w-0">
                              <span className="block truncate">
                                {patientFileLabel(file)}
                              </span>
                              <span className="block text-xs text-muted-foreground">
                                {formatWhen(file.documentDate ?? file.createdAt)}
                              </span>
                            </span>
                          </label>
                        ))
                      )}
                    </div>
                    {selected.size > RECORDS_RELEASE_MAX_FILES ? (
                      <p className="mt-1 text-xs text-destructive">
                        Choose up to {RECORDS_RELEASE_MAX_FILES} files.
                      </p>
                    ) : null}
                  </fieldset>

                  <div>
                    <label
                      htmlFor="records-message"
                      className="mb-1 block text-sm font-medium"
                    >
                      Note (optional)
                    </label>
                    <textarea
                      id="records-message"
                      rows={3}
                      maxLength={RECORDS_RELEASE_MESSAGE_MAX_LENGTH}
                      placeholder="Referral for cardiology consult. Thank you!"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setOpen(false)}
                    >
                      Close
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void handleSend()}
                      disabled={
                        sending ||
                        consents.length === 0 ||
                        selected.size === 0 ||
                        selected.size > RECORDS_RELEASE_MAX_FILES
                      }
                    >
                      {sending ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="mr-2 h-4 w-4" />
                      )}
                      Send records
                    </Button>
                  </div>

                  {releases.length > 0 ? (
                    <div className="border-t border-border pt-4">
                      <h4 className="text-sm font-semibold">Records sent</h4>
                      <ul className="mt-2 space-y-2">
                        {releases.map((release) => (
                          <li
                            key={release.id}
                            className="rounded-md border border-border px-3 py-2 text-sm"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-medium">
                                  {release.recipientName}
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {release.recipientEmail} ·{" "}
                                  {release.fileCount === 1
                                    ? "1 file"
                                    : `${release.fileCount} files`}{" "}
                                  · {formatWhen(release.createdAt)}
                                  {release.senderName
                                    ? ` by ${release.senderName}`
                                    : ""}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {release.emailStatus === "failed"
                                    ? "Email failed, not delivered"
                                    : release.state === "revoked"
                                      ? "Link stopped"
                                      : release.state === "expired"
                                        ? "Link expired"
                                        : `Link works until ${formatWhen(release.expiresAt)}`}
                                  {release.firstOpenedAt
                                    ? ` · Opened ${formatWhen(release.firstOpenedAt)}`
                                    : release.emailStatus === "sent"
                                      ? " · Not opened yet"
                                      : ""}
                                </p>
                              </div>
                              {release.state === "active" &&
                              release.emailStatus === "sent" ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={revoke.isPending}
                                  onClick={() =>
                                    revoke.mutate({ id: release.id })
                                  }
                                >
                                  Stop link
                                </Button>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
