"use client";

import { useEffect, useState } from "react";
import { Inbox, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import {
  RECORDS_RELEASE_MESSAGE_MAX_LENGTH,
  RECORDS_REQUEST_TTL_DAYS,
} from "@/lib/records/records-release-policy";

function formatWhen(value: Date | string | null | undefined): string {
  if (!value) return "";
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * "Request records" button + dialog. Under the owner's signed records
 * request, the pet's previous clinic gets an email with a secure link that
 * shows the signed authorization and lets them upload files straight into
 * this chart. Every request is listed with whether files have arrived.
 */
export function RequestRecords({ patientId }: { patientId: string }) {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  const [consentId, setConsentId] = useState("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [message, setMessage] = useState("");

  const overview = trpc.recordsRequests.overview.useQuery(
    { patientId },
    { enabled: open },
  );
  const send = trpc.recordsRequests.send.useMutation({
    onSuccess: (result) => {
      void utils.recordsRequests.overview.invalidate({ patientId });
      if (!result.emailed) {
        toast.error(
          "The email could not be sent. Check the address and try again.",
        );
        return;
      }
      toast.success(`Request sent to ${result.sentTo}`);
      setRecipientName("");
      setRecipientEmail("");
      setMessage("");
    },
    onError: (err) => toast.error(err.message),
  });
  const revoke = trpc.recordsRequests.revoke.useMutation({
    onSuccess: () => {
      toast.success("Link stopped. It no longer opens.");
      void utils.recordsRequests.overview.invalidate({ patientId });
    },
    onError: (err) => toast.error(err.message),
  });

  const consents = overview.data?.consents ?? [];
  const requests = overview.data?.requests ?? [];
  useEffect(() => {
    if (!consentId && consents[0]) setConsentId(consents[0].id);
  }, [consentId, consents]);

  function handleSend() {
    if (!consentId) {
      toast.error("Choose the owner's signed records request first.");
      return;
    }
    if (!recipientName.trim() || !recipientEmail.trim()) {
      toast.error("Enter the previous clinic's name and email.");
      return;
    }
    send.mutate({
      patientId,
      consentRequestId: consentId,
      recipientName: recipientName.trim(),
      recipientEmail: recipientEmail.trim(),
      message: message.trim() || undefined,
    });
  }

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Inbox className="mr-2 h-4 w-4" />
        Request records
      </Button>

      {open && (
        <div
          className="fixed inset-0 z-[90] overflow-y-auto bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Request records"
        >
          <div className="flex min-h-full items-center justify-center">
            <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="font-heading text-base font-semibold">
                    Request records from the previous vet
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    They get an email with the owner&apos;s signed permission
                    and a secure link to upload files straight into this
                    chart. The link works for {RECORDS_REQUEST_TTL_DAYS} days.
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
                      htmlFor="request-consent"
                      className="mb-1 block text-sm font-medium"
                    >
                      Owner&apos;s permission
                    </label>
                    {consents.length === 0 ? (
                      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        The owner needs to sign a records request first. Close
                        this, tap Get signature, and choose &ldquo;Records
                        request to previous vet&rdquo;.
                      </p>
                    ) : (
                      <select
                        id="request-consent"
                        value={consentId}
                        onChange={(e) => setConsentId(e.target.value)}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      >
                        {consents.map((consent) => (
                          <option key={consent.id} value={consent.id}>
                            Signed by {consent.signerName ?? "owner"}{" "}
                            {formatWhen(consent.signedAt)}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="request-recipient-name"
                        className="mb-1 block text-sm font-medium"
                      >
                        Previous clinic or vet
                      </label>
                      <input
                        id="request-recipient-name"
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
                        htmlFor="request-recipient-email"
                        className="mb-1 block text-sm font-medium"
                      >
                        Their email
                      </label>
                      <input
                        id="request-recipient-email"
                        type="email"
                        maxLength={320}
                        placeholder="records@clinic.com"
                        value={recipientEmail}
                        onChange={(e) => setRecipientEmail(e.target.value)}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="request-message"
                      className="mb-1 block text-sm font-medium"
                    >
                      Note (optional)
                    </label>
                    <textarea
                      id="request-message"
                      rows={3}
                      maxLength={RECORDS_RELEASE_MESSAGE_MAX_LENGTH}
                      placeholder="Please include the hip X-rays from March. Thank you!"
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
                      onClick={handleSend}
                      disabled={send.isPending || consents.length === 0}
                    >
                      {send.isPending ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Inbox className="mr-2 h-4 w-4" />
                      )}
                      Send request
                    </Button>
                  </div>

                  {requests.length > 0 ? (
                    <div className="border-t border-border pt-4">
                      <h4 className="text-sm font-semibold">Requests sent</h4>
                      <ul className="mt-2 space-y-2">
                        {requests.map((request) => (
                          <li
                            key={request.id}
                            className="rounded-md border border-border px-3 py-2 text-sm"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate font-medium">
                                  {request.recipientName}
                                </p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {request.recipientEmail} ·{" "}
                                  {formatWhen(request.createdAt)}
                                  {request.senderName
                                    ? ` by ${request.senderName}`
                                    : ""}
                                </p>
                                <p className="text-xs text-muted-foreground">
                                  {request.emailStatus === "failed"
                                    ? "Email failed, not delivered"
                                    : request.uploadCount > 0
                                      ? `${request.uploadCount === 1 ? "1 file" : `${request.uploadCount} files`} received, last ${formatWhen(request.lastUploadAt)} (in Documents)`
                                      : request.firstOpenedAt
                                        ? `Opened ${formatWhen(request.firstOpenedAt)}, no files yet`
                                        : "Not opened yet"}
                                  {request.emailStatus === "sent"
                                    ? request.state === "revoked"
                                      ? " · Link stopped"
                                      : request.state === "expired"
                                        ? " · Link expired"
                                        : ` · Link works until ${formatWhen(request.expiresAt)}`
                                    : ""}
                                </p>
                              </div>
                              {request.state === "active" &&
                              request.emailStatus === "sent" ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={revoke.isPending}
                                  onClick={() =>
                                    revoke.mutate({ id: request.id })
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
