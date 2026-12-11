"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Check, Copy, HeartPulse, Loader2, Smartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HeartSoundPlayer } from "@/components/cardiology/heart-sound-player";
import { patientFileIsAudio } from "@/lib/records/file-kinds";

/**
 * Eko Vet+ reports: set up the phone's Share shortcut, and file any report
 * the shortcut could not match to exactly one patient.
 */
export default function EkoReportsPage() {
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed = role === "admin" || role === "veterinarian" || role === "technician";

  if (status !== "loading" && !allowed) {
    return <p className="text-sm text-muted-foreground">Only clinical staff can import stethoscope reports.</p>;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
          <HeartPulse className="h-5 w-5 text-rose-500" />
          Eko Vet+ reports
        </h2>
        <p className="text-sm text-muted-foreground">
          Reports shared from the Eko Vet+ app with the Send to clinic shortcut land
          in the matching patient&apos;s Documents for a vet to review. Anything that
          could not be matched waits here.
        </p>
      </div>
      {allowed && <UnfiledReports />}
      {allowed && <PhoneSetup />}
    </div>
  );
}

function UnfiledReports() {
  const utils = trpc.useUtils();
  const unfiled = trpc.cardiology.listUnfiledEkoReports.useQuery();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const search = trpc.patients.search.useQuery(
    { query },
    { enabled: query.trim().length >= 2 },
  );
  const assign = trpc.cardiology.assignEkoReport.useMutation({
    onSuccess: async (result, variables) => {
      toast.success(`Filed ${result.moved} file${result.moved === 1 ? "" : "s"}`);
      setSelected([]);
      setQuery("");
      await Promise.all([
        utils.cardiology.listUnfiledEkoReports.invalidate(),
        utils.records.listPatientFiles.invalidate({ patientId: variables.patientId }),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });
  const rows = unfiled.data ?? [];

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="unfiled-eko">
      <h3 className="font-heading text-base font-semibold">Unfiled reports ({rows.length})</h3>
      {unfiled.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing waiting. Every shared report was filed.</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {rows.map((file) => (
              <li key={file.id} className="flex flex-wrap items-center gap-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`Select ${file.fileName}`}
                  className="h-4 w-4 accent-primary"
                  checked={selected.includes(file.id)}
                  onChange={(e) =>
                    setSelected((current) =>
                      e.target.checked ? [...current, file.id] : current.filter((id) => id !== file.id),
                    )
                  }
                />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {file.fileName}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {new Date(file.createdAt).toLocaleString()}
                  </span>
                </span>
                {patientFileIsAudio(file) ? (
                  <HeartSoundPlayer fileUrl={file.fileUrl} fileName={file.fileName} />
                ) : (
                  <a href={file.fileUrl} target="_blank" rel="noreferrer" className="text-xs font-medium text-primary hover:underline">
                    View
                  </a>
                )}
              </li>
            ))}
          </ul>
          <div className="space-y-2 border-t border-border pt-3">
            <label className="block space-y-1 text-xs font-medium">
              <span className="block">File the selected reports to</span>
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search patient or owner name"
                disabled={selected.length === 0}
              />
            </label>
            {selected.length > 0 && (search.data ?? []).length > 0 && (
              <ul className="rounded-md border border-border">
                {(search.data ?? []).map((patient) => (
                  <li key={patient.id}>
                    <button
                      type="button"
                      disabled={assign.isPending}
                      onClick={() => assign.mutate({ fileIds: selected, patientId: patient.id })}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted"
                    >
                      <span>
                        <span className="font-medium">{patient.name}</span>
                        {patient.breed ? ` · ${patient.breed}` : ""}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {[patient.clientFirstName, patient.clientLastName].filter(Boolean).join(" ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function PhoneSetup() {
  const utils = trpc.useUtils();
  const keys = trpc.cardiology.listImportKeys.useQuery();
  const [name, setName] = useState("My iPhone");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const create = trpc.cardiology.createImportKey.useMutation({
    onSuccess: async (result) => {
      setNewKey(result.key);
      await utils.cardiology.listImportKeys.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const revoke = trpc.cardiology.revokeImportKey.useMutation({
    onSuccess: () => utils.cardiology.listImportKeys.invalidate(),
    onError: (error) => toast.error(error.message),
  });
  const endpoint = useMemo(
    () => (typeof window === "undefined" ? "/api/v1/eko-reports" : `${window.location.origin}/api/v1/eko-reports`),
    [],
  );

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-4" data-testid="eko-phone-setup">
      <div>
        <h3 className="flex items-center gap-2 font-heading text-base font-semibold">
          <Smartphone className="h-4 w-4" />
          Set up iPhone sharing
        </h3>
        <p className="text-xs text-muted-foreground">
          One-time setup per phone. Afterwards, in Eko Vet+ tap Share on a report, then
          Send to clinic. In Eko&apos;s share settings, leave patient information on so the
          report can be matched to the pet.
        </p>
      </div>

      {newKey ? (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/40">
          <p className="font-medium">Your phone key (shown once; it only imports Eko reports, as you)</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded bg-background px-2 py-1 text-xs" data-testid="eko-new-key">{newKey}</code>
            <Button type="button" size="sm" variant="outline" onClick={() => void copy("key", `Bearer ${newKey}`)}>
              {copied === "key" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
              Copy for the shortcut
            </Button>
          </div>
          <p className="text-xs">To get it to the phone, open this page on the phone and create the key there, or AirDrop the copied text.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-xs font-medium">
            <span className="block">Phone name</span>
            <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <Button type="button" size="sm" disabled={create.isPending || !name.trim()} onClick={() => create.mutate({ name })}>
            {create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create phone key
          </Button>
        </div>
      )}

      <ol className="ml-5 list-decimal space-y-1.5 text-sm">
        <li>On the iPhone, open the <span className="font-medium">Shortcuts</span> app, tap <span className="font-medium">+</span>, and name the shortcut <span className="font-medium">Send to clinic</span>.</li>
        <li>Tap the <span className="font-medium">ⓘ</span> button, turn on <span className="font-medium">Show in Share Sheet</span>, and set it to receive <span className="font-medium">Files</span> and <span className="font-medium">PDFs</span>.</li>
        <li>
          Add the action <span className="font-medium">Get Contents of URL</span> with this address{" "}
          <button type="button" className="text-primary hover:underline" onClick={() => void copy("url", endpoint)}>
            ({copied === "url" ? "copied" : "copy"})
          </button>
          : <code className="break-all text-xs">{endpoint}</code>
        </li>
        <li>Tap <span className="font-medium">Show More</span>: Method <span className="font-medium">POST</span>; add a header <code className="text-xs">Authorization</code> with the copied key text (it starts with <code className="text-xs">Bearer ovpm_</code>); Request Body <span className="font-medium">Form</span>; add a <span className="font-medium">File</span> field named <code className="text-xs">file</code> set to <span className="font-medium">Shortcut Input</span>.</li>
        <li>Add <span className="font-medium">Get Dictionary Value</span> for key <code className="text-xs">message</code>, then <span className="font-medium">Show Notification</span> with that value. The notification says which pet the report was filed to.</li>
        <li>Test it: in Eko Vet+, share a report and pick <span className="font-medium">Send to clinic</span>.</li>
      </ol>

      {(keys.data ?? []).length > 0 && (
        <div className="space-y-1 border-t border-border pt-3">
          <p className="text-xs font-medium">Your phones</p>
          <ul className="space-y-1">
            {(keys.data ?? []).map((key) => (
              <li key={key.id} className="flex items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate">
                  {key.name.replace(/^Eko import: /, "")}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {key.lastUsedAt ? `last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : "not used yet"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => revoke.mutate({ id: key.id })}
                  className="inline-flex items-center gap-1 text-xs font-medium text-destructive hover:underline"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Prefer uploading by hand? Use Import Eko Vet+ report on a patient&apos;s Documents tab, or the{" "}
        <Link href="/patients" className="text-primary hover:underline">patients list</Link>.
      </p>
    </section>
  );
}
