"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  HeartPulse,
  Loader2,
  Save,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { EkoReportImport } from "@/components/cardiology/eko-report-import";
import { HeartSoundPlayer } from "@/components/cardiology/heart-sound-player";
import {
  CARDIAC_WORKUP_MAX_REPORTS,
  formatCardiacWorkupAsText,
  type CardiacWorkup,
} from "@/lib/cardiology/cardiac-workup-shared";
import { buildCardiacWorkupPdf } from "@/lib/cardiology/cardiac-workup-pdf";
import {
  CARDIAC_WORKUP_SOURCE,
  EKO_REPORT_REVIEWED_DOCUMENT_TYPE,
  EKO_VET_SOURCE,
  patientFileIsAudio,
  patientFileIsEkoReport,
} from "@/lib/records/file-kinds";
import { CLIENT_UPLOAD_TIMEOUT_MS, fetchWithClientTimeout } from "@/lib/client-fetch";

const LIKELIHOOD_VARIANT = {
  high: "success",
  moderate: "info",
  low: "outline",
} as const;

const PRIORITY_LABEL = { now: "Now", soon: "Soon", routine: "Routine" } as const;

export default function CardiacWorkupPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed = role === "admin" || role === "veterinarian";

  const patient = trpc.patients.getById.useQuery(
    { id: patientId },
    { enabled: !!patientId && allowed },
  );
  const filesQuery = trpc.records.listPatientFiles.useQuery(
    { patientId },
    { enabled: !!patientId && allowed },
  );
  const checkIn = trpc.checkIns.latestSummaryForPatient.useQuery(
    { patientId },
    { enabled: !!patientId && allowed },
  );

  const reports = useMemo(
    () => (filesQuery.data ?? []).filter((file) => patientFileIsEkoReport(file)),
    [filesQuery.data],
  );
  const sounds = useMemo(
    () =>
      (filesQuery.data ?? []).filter(
        (file) => file.source === EKO_VET_SOURCE && patientFileIsAudio(file),
      ),
    [filesQuery.data],
  );
  const [picked, setPicked] = useState<string[] | null>(null);
  // Default to the newest report until the clinician picks.
  const selected = picked ?? reports.slice(0, 1).map((r) => r.id);

  const [clinicalSigns, setClinicalSigns] = useState("");
  const [examFindings, setExamFindings] = useState("");
  const [impression, setImpression] = useState("");
  const [useCheckIn, setUseCheckIn] = useState(true);
  const [copied, setCopied] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedName, setSavedName] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const draft = trpc.cardiology.draftCardiacWorkup.useMutation({
    onMutate: () => {
      setReviewed(false);
      setSavedName(null);
    },
    onError: (error) => toast.error(error.message),
  });

  function toggleReport(id: string) {
    setPicked((current) => {
      const base = current ?? selected;
      if (base.includes(id)) return base.filter((x) => x !== id);
      if (base.length >= CARDIAC_WORKUP_MAX_REPORTS) {
        toast.error(`Pick up to ${CARDIAC_WORKUP_MAX_REPORTS} reports.`);
        return base;
      }
      return [...base, id];
    });
  }

  async function handleCopy(workup: CardiacWorkup) {
    try {
      await navigator.clipboard.writeText(formatCardiacWorkupAsText(workup));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  async function handleSave(workup: CardiacWorkup) {
    if (!reviewed || saving) return;
    setSaving(true);
    try {
      const reviewedAt = new Date();
      const pdf = buildCardiacWorkupPdf({
        workup,
        patientName: patient.data?.name ?? "Patient",
        reviewerName: session?.user?.name || "the clinician",
        reviewedAt,
        reportNames: reports.filter((r) => selected.includes(r.id)).map((r) => r.fileName),
      });
      const fileName = `cardiac-workup-${reviewedAt.toISOString().slice(0, 10)}.pdf`;
      const body = new FormData();
      body.append("file", new File([pdf], fileName, { type: "application/pdf" }));
      body.append("category", "documents");
      body.append("source", CARDIAC_WORKUP_SOURCE);
      body.append("patientId", patientId);
      const response = await fetchWithClientTimeout(
        "/api/upload",
        { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body },
        CLIENT_UPLOAD_TIMEOUT_MS,
      );
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(json.error ?? "Save failed");
      setSavedName(fileName);
      toast.success("Cardiac workup saved to Documents");
      void utils.records.listPatientFiles.invalidate({ patientId });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (status !== "loading" && !allowed) {
    return (
      <p className="text-sm text-muted-foreground">
        Only veterinarians and admins can run a cardiac workup.
      </p>
    );
  }

  const workup = draft.data;

  return (
    <div className="mx-auto max-w-4xl">
      <Button variant="ghost" size="sm" asChild className="mb-4">
        <Link href={`/patients/${encodeURIComponent(patientId)}`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to patient
        </Link>
      </Button>

      <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
        <HeartPulse className="h-5 w-5 text-rose-500" />
        Cardiac workup
      </h2>
      {patient.data && (
        <p className="text-sm text-muted-foreground">
          {patient.data.name}
          {patient.data.species ? ` · ${patient.data.species}` : ""}
          {patient.data.breed ? ` (${patient.data.breed})` : ""}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        An AI draft built from Eko Vet+ stethoscope reports and the chart, for
        the veterinarian to review. Nothing is saved until you review it and
        press Save to chart. It never gives drug doses.
      </p>

      <form
        className="mt-6 space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (selected.length === 0) {
            toast.error("Import or pick a stethoscope report first.");
            return;
          }
          draft.mutate({
            patientId,
            reportFileIds: selected,
            clinicalSigns: clinicalSigns || undefined,
            examFindings: examFindings || undefined,
            vetImpression: impression || undefined,
            includeOwnerCheckIn: useCheckIn,
          });
        }}
      >
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div>
            <h3 className="font-heading text-base font-semibold">Stethoscope reports</h3>
            <p className="text-xs text-muted-foreground">
              Pick up to {CARDIAC_WORKUP_MAX_REPORTS}. Comparing reports from different dates
              shows change over time.
            </p>
          </div>
          {filesQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading reports...</p>
          ) : reports.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No Eko reports on this patient yet. Import one below.
            </p>
          ) : (
            <ul className="space-y-2">
              {reports.map((report) => (
                <li key={report.id}>
                  <label className="flex items-center gap-3 text-sm">
                    <Checkbox
                      checked={selected.includes(report.id)}
                      onChange={() => toggleReport(report.id)}
                      aria-label={`Use ${report.fileName}`}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {report.fileName}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {report.documentDate ??
                          new Date(report.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                    {report.documentType === EKO_REPORT_REVIEWED_DOCUMENT_TYPE ? (
                      <Badge variant="success">Findings in chart</Badge>
                    ) : (
                      <Badge variant="warning">Not yet reviewed</Badge>
                    )}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {sounds.length > 0 && (
            <div className="space-y-1 border-t border-border pt-3">
              <p className="text-xs font-medium">Heart sounds (for you to listen to; the AI reads the reports only)</p>
              <ul className="space-y-1">
                {sounds.map((sound) => (
                  <li key={sound.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{sound.fileName}</span>
                    <HeartSoundPlayer fileUrl={sound.fileUrl} fileName={sound.fileName} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <EkoReportImport patientId={patientId} />
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">Your findings</h3>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Clinical signs and history</span>
            <Textarea
              value={clinicalSigns}
              onChange={(e) => setClinicalSigns(e.target.value)}
              placeholder="e.g. Soft cough at night for 2 weeks, tires on walks, sleeping breathing rate 28/min at home"
              rows={3}
              maxLength={4000}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Exam findings</span>
            <Textarea
              value={examFindings}
              onChange={(e) => setExamFindings(e.target.value)}
              placeholder="e.g. Pink gums, CRT under 2 s, femoral pulses strong and synchronous, lungs clear, RR 24"
              rows={3}
              maxLength={4000}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Your impression (optional)</span>
            <span className="block text-xs text-muted-foreground">
              Leave blank to have the AI suggest possible diagnoses from everything else.
            </span>
            <Textarea
              value={impression}
              onChange={(e) => setImpression(e.target.value)}
              placeholder="e.g. Suspect early mitral valve disease"
              rows={2}
              maxLength={4000}
            />
          </label>
          {checkIn.data?.summary && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={useCheckIn} onChange={(e) => setUseCheckIn(e.target.checked)} />
              Use the owner&apos;s check-in from{" "}
              {new Date(checkIn.data.submittedAt).toLocaleDateString()}
            </label>
          )}
        </section>

        <Button type="submit" disabled={draft.isPending || selected.length === 0}>
          {draft.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          {draft.isPending ? "Preparing workup..." : "Prepare cardiac workup"}
        </Button>
      </form>

      {workup && (
        <div className="mt-8 space-y-4" data-testid="cardiac-workup-result">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-semibold">
              Draft workup <Badge variant="warning">Needs vet review</Badge>
            </h2>
            <Button variant="outline" size="sm" onClick={() => void handleCopy(workup)}>
              {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
              {copied ? "Copied" : "Copy for visit note"}
            </Button>
          </div>

          {workup.redFlags.length > 0 && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              <p className="font-semibold">Needs prompt attention if present</p>
              <ul className="ml-5 list-disc">
                {workup.redFlags.map((flag) => (
                  <li key={flag}>{flag}</li>
                ))}
              </ul>
            </div>
          )}

          <Section title="Summary">
            <p className="text-sm">{workup.summary}</p>
            {workup.stethoscopeFindings.length > 0 && (
              <ul className="ml-5 list-disc text-sm">
                {workup.stethoscopeFindings.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Assessment">
            {workup.impression && <p className="text-sm">{workup.impression}</p>}
            {workup.agreementWithVet && (
              <p className="text-sm">
                <span className="font-semibold">Compared with your impression:</span>{" "}
                {workup.agreementWithVet}
              </p>
            )}
            {workup.differentials.length > 0 && (
              <ol className="space-y-2">
                {workup.differentials.map((d, i) => (
                  <li key={d.diagnosis} className="text-sm">
                    <span className="font-semibold">
                      {i + 1}. {d.diagnosis}
                    </span>{" "}
                    <Badge variant={LIKELIHOOD_VARIANT[d.likelihood]}>{d.likelihood} likelihood</Badge>
                    {d.supporting.length > 0 && (
                      <span className="block text-muted-foreground">For: {d.supporting.join("; ")}</span>
                    )}
                    {d.against.length > 0 && (
                      <span className="block text-muted-foreground">Against: {d.against.join("; ")}</span>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {workup.staging && (
              <p className="text-sm">
                <span className="font-semibold">Staging:</span> {workup.staging}
              </p>
            )}
          </Section>

          {workup.recommendedDiagnostics.length > 0 && (
            <Section title="Recommended diagnostics">
              <ul className="space-y-1.5 text-sm">
                {workup.recommendedDiagnostics.map((d) => (
                  <li key={d.test}>
                    <Badge variant={d.priority === "now" ? "warning" : "outline"}>
                      {PRIORITY_LABEL[d.priority]}
                    </Badge>{" "}
                    <span className="font-semibold">{d.test}</span>
                    {d.why && <span className="text-muted-foreground">: {d.why}</span>}
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Section title="Plan">
            <ListBlock title="Home monitoring" items={workup.homeMonitoring} />
            {workup.referral && (
              <p className="text-sm">
                <span className="font-semibold">Referral:</span> {workup.referral}
              </p>
            )}
            <ListBlock
              title="Medication topics for the treating veterinarian (no doses)"
              items={workup.medicationDiscussion}
            />
            <ListBlock title="Supportive care" items={workup.supportiveCare} />
            {workup.recheck && (
              <p className="text-sm">
                <span className="font-semibold">Recheck:</span> {workup.recheck}
              </p>
            )}
          </Section>

          {workup.ownerSummary && (
            <Section title="For the owner">
              <p className="text-sm">{workup.ownerSummary}</p>
            </Section>
          )}

          <section className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
            {savedName ? (
              <p className="flex items-center gap-2 text-sm text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4" />
                Saved to the patient&apos;s Documents as {savedName}.
              </p>
            ) : (
              <>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={reviewed}
                    onChange={(e) => setReviewed(e.target.checked)}
                    className="mt-0.5"
                  />
                  I have reviewed this AI draft and want it saved to the chart under my name.
                </label>
                <Button
                  type="button"
                  disabled={!reviewed || saving}
                  onClick={() => void handleSave(workup)}
                >
                  {saving ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save to chart
                </Button>
                <p className="text-xs text-muted-foreground">
                  Saves a PDF of this workup to Documents, marked as reviewed by you.
                  To edit the wording, copy it into the visit note instead.
                </p>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-xl border border-border bg-card p-4">
      <h3 className="font-heading text-base font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function ListBlock({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-semibold">{title}</p>
      <ul className="ml-5 list-disc">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
