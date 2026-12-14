"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Footprints,
  Loader2,
  Save,
  Sparkles,
  Upload,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { GaitVideoPlayer } from "@/components/gait/gait-video-player";
import {
  formatGaitPlanOwnerHandout,
  formatGaitPtPlanAsText,
  GAIT_CLIP_SECONDS,
  GAIT_TEXT_MAX_LENGTH,
  GAIT_VIEWS,
  type GaitConfidence,
  type GaitFinding,
  type GaitPtPlan,
  type GaitView,
} from "@/lib/gait/pt-plan-shared";
import { buildGaitPtPlanPdf } from "@/lib/gait/pt-plan-pdf";
import {
  canMakeVideoCopy,
  extractGaitFrames,
  makeSmallVideoCopy,
  openVideo,
  usedSeconds,
  type GaitFrame,
} from "@/lib/gait/video-processing";
import { findExercise } from "@/lib/home-exercises/exercises";
import {
  GAIT_PT_PLAN_SOURCE,
  GAIT_VIDEO_SOURCE,
  patientFileIsGaitVideo,
} from "@/lib/records/file-kinds";
import { isVideoUploadMimeType, normalizeVideoMimeType } from "@/lib/upload-security";
import { PATIENT_DOCUMENT_MAX_BYTES } from "@/lib/upload-limits";
import { CLIENT_UPLOAD_TIMEOUT_MS, fetchWithClientTimeout } from "@/lib/client-fetch";

const CONFIDENCE_VARIANT: Record<GaitConfidence, "success" | "info" | "outline"> = {
  high: "success",
  moderate: "info",
  low: "outline",
};

const USABILITY_TEXT = {
  good: "Video usable",
  limited: "Video partly usable",
  unusable: "Video not usable",
} as const;

type Stage =
  | { kind: "idle" }
  | { kind: "reading"; done: number; total: number }
  | { kind: "ready" }
  | { kind: "error"; message: string };

type SaveState =
  | { kind: "none" }
  | { kind: "saving"; seconds: number; total: number; uploading: boolean }
  | { kind: "saved"; fileId: string; fileName: string }
  | { kind: "not-saved"; message: string };

async function uploadDocument(
  patientId: string,
  file: File,
  source: string,
): Promise<{ id: string }> {
  const body = new FormData();
  body.append("file", file);
  body.append("category", "documents");
  body.append("source", source);
  body.append("patientId", patientId);
  const response = await fetchWithClientTimeout(
    "/api/upload",
    { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body },
    CLIENT_UPLOAD_TIMEOUT_MS,
  );
  const json = (await response.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!response.ok || !json.id) throw new Error(json.error ?? "Save failed");
  return { id: json.id };
}

export default function GaitPlanPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed = role === "admin" || role === "veterinarian";
  const utils = trpc.useUtils();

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
  const savedVideos = useMemo(
    () => (filesQuery.data ?? []).filter((file) => patientFileIsGaitVideo(file)),
    [filesQuery.data],
  );

  const recordInput = useRef<HTMLInputElement>(null);
  const chooseInput = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [frames, setFrames] = useState<GaitFrame[]>([]);
  const [clipSeconds, setClipSeconds] = useState(0);
  const [videoNote, setVideoNote] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ kind: "none" });

  const [views, setViews] = useState<GaitView[]>(["walk_away", "walk_toward", "walk_side", "sit_to_stand"]);
  const [diagnoses, setDiagnoses] = useState("");
  const [findings, setFindings] = useState("");
  const [goals, setGoals] = useState("");
  const [useCheckIn, setUseCheckIn] = useState(true);

  const [copied, setCopied] = useState<"note" | "owner" | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [savedPlanName, setSavedPlanName] = useState<string | null>(null);

  const draft = trpc.gait.draftPtPlan.useMutation({
    onMutate: () => {
      setReviewed(false);
      setSavedPlanName(null);
    },
    onError: (error) => toast.error(error.message),
  });

  const busy = stage.kind === "reading" || save.kind === "saving";
  const videoFileId = save.kind === "saved" ? save.fileId : undefined;
  const videoName = save.kind === "saved" ? save.fileName : null;

  /** Reads frames from a video and, for a new one, saves a small copy. */
  async function loadVideo(source: Blob, saved: { id: string; fileName: string } | null) {
    setFrames([]);
    setVideoNote(null);
    draft.reset();
    setSave(saved ? { kind: "saved", fileId: saved.id, fileName: saved.fileName } : { kind: "none" });
    setStage({ kind: "reading", done: 0, total: 1 });
    let opened: Awaited<ReturnType<typeof openVideo>> | null = null;
    try {
      opened = await openVideo(source);
      const span = usedSeconds(opened.duration);
      setClipSeconds(span);
      if (opened.duration > GAIT_CLIP_SECONDS + 1) {
        setVideoNote(
          `This video is ${Math.round(opened.duration)} seconds long. The first ${GAIT_CLIP_SECONDS} seconds are used.`,
        );
      }
      const taken = await extractGaitFrames(opened.video, opened.duration, (done, total) =>
        setStage({ kind: "reading", done, total }),
      );
      setFrames(taken);
      setStage({ kind: "ready" });
      if (!saved) await saveVideoCopy(source, opened);
    } catch (error) {
      setStage({
        kind: "error",
        message: error instanceof Error ? error.message : "This video could not be read.",
      });
    } finally {
      opened?.close();
    }
  }

  async function saveVideoCopy(
    original: Blob,
    opened: Awaited<ReturnType<typeof openVideo>>,
  ) {
    const date = new Date().toISOString().slice(0, 10);
    const total = usedSeconds(opened.duration);
    setSave({ kind: "saving", seconds: 0, total, uploading: false });
    try {
      let file: File;
      if (canMakeVideoCopy()) {
        const copy = await makeSmallVideoCopy(
          opened.video,
          opened.duration,
          PATIENT_DOCUMENT_MAX_BYTES,
          (seconds) => setSave({ kind: "saving", seconds, total, uploading: false }),
        );
        file = new File([copy.blob], `gait-video-${date}.${copy.extension}`, {
          type: copy.mimeType,
        });
      } else {
        const name = original instanceof File ? original.name : "video.mp4";
        const type = normalizeVideoMimeType(original.type, name);
        if (!isVideoUploadMimeType(type) || opened.duration > GAIT_CLIP_SECONDS + 1) {
          throw new Error("This browser cannot shorten the video, so it was not saved.");
        }
        file = new File([original], `gait-video-${date}.${name.split(".").pop() ?? "mp4"}`, { type });
      }
      if (file.size > PATIENT_DOCUMENT_MAX_BYTES) {
        throw new Error("The video is too large to save to the chart.");
      }
      setSave({ kind: "saving", seconds: total, total, uploading: true });
      const { id } = await uploadDocument(patientId, file, GAIT_VIDEO_SOURCE);
      setSave({ kind: "saved", fileId: id, fileName: file.name });
      void utils.records.listPatientFiles.invalidate({ patientId });
    } catch (error) {
      setSave({
        kind: "not-saved",
        message:
          (error instanceof Error ? error.message : "The video was not saved.") +
          " You can still prepare the plan from it.",
      });
    }
  }

  async function loadSavedVideo(file: { id: string; fileUrl: string; fileName: string }) {
    try {
      const response = await fetch(file.fileUrl, { credentials: "same-origin" });
      if (!response.ok) throw new Error("load failed");
      await loadVideo(await response.blob(), { id: file.id, fileName: file.fileName });
    } catch {
      toast.error("Could not open that video. Try again.");
    }
  }

  function onPicked(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) {
      toast.error("Pick a video file.");
      return;
    }
    void loadVideo(file, null);
  }

  function toggleView(id: GaitView) {
    setViews((current) =>
      current.includes(id) ? current.filter((v) => v !== id) : [...current, id],
    );
  }

  async function copyText(text: string, which: "note" | "owner") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  async function handleSavePlan(plan: GaitPtPlan) {
    if (!reviewed || savingPlan) return;
    setSavingPlan(true);
    try {
      const reviewedAt = new Date();
      const pdf = buildGaitPtPlanPdf({
        plan,
        patientName: patient.data?.name ?? "Patient",
        reviewerName: session?.user?.name || "the clinician",
        reviewedAt,
        videoName,
      });
      const fileName = `pt-plan-${reviewedAt.toISOString().slice(0, 10)}.pdf`;
      await uploadDocument(
        patientId,
        new File([pdf], fileName, { type: "application/pdf" }),
        GAIT_PT_PLAN_SOURCE,
      );
      setSavedPlanName(fileName);
      toast.success("Physical therapy plan saved to Documents");
      void utils.records.listPatientFiles.invalidate({ patientId });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSavingPlan(false);
    }
  }

  if (status !== "loading" && !allowed) {
    return (
      <p className="text-sm text-muted-foreground">
        Only veterinarians and admins can make a physical therapy plan.
      </p>
    );
  }

  const plan = draft.data;
  const petName = patient.data?.name ?? "your dog";

  return (
    <div className="mx-auto max-w-4xl">
      <Button variant="ghost" size="sm" asChild className="mb-4">
        <Link href={`/patients/${encodeURIComponent(patientId)}`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to patient
        </Link>
      </Button>

      <h2 className="flex items-center gap-2 font-heading text-xl font-semibold">
        <Footprints className="h-5 w-5 text-primary" />
        Gait video and PT plan
      </h2>
      {patient.data && (
        <p className="text-sm text-muted-foreground">
          {patient.data.name}
          {patient.data.species ? ` · ${patient.data.species}` : ""}
          {patient.data.breed ? ` (${patient.data.breed})` : ""}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        Film about {GAIT_CLIP_SECONDS} seconds of the dog moving. The AI looks at still frames from the
        video with your diagnoses and drafts a home exercise plan from the practice&apos;s exercise
        library, for you to review. It does not diagnose and never suggests medicines.
      </p>

      <form
        className="mt-6 space-y-6"
        onSubmit={(event) => {
          event.preventDefault();
          if (frames.length === 0 && !diagnoses.trim() && !findings.trim()) {
            toast.error("Add a video, or your diagnoses or findings, first.");
            return;
          }
          draft.mutate({
            patientId,
            videoFileId,
            views,
            vetDiagnoses: diagnoses || undefined,
            vetFindings: findings || undefined,
            goalsAndHome: goals || undefined,
            includeOwnerCheckIn: useCheckIn,
            clipSeconds,
            frames: frames.map(({ seconds, jpegBase64 }) => ({ seconds, jpegBase64 })),
          });
        }}
      >
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div>
            <h3 className="font-heading text-base font-semibold">1. Video</h3>
            <p className="text-xs text-muted-foreground">
              Good light, phone held sideways at the dog&apos;s height, whole dog in the picture, on a
              non-slip floor. In about {GAIT_CLIP_SECONDS} seconds: walk away, walk back, walk past
              side-on, then a sit to stand.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => recordInput.current?.click()} disabled={busy}>
              <Video className="mr-2 h-4 w-4" />
              Record video
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => chooseInput.current?.click()}
              disabled={busy}
            >
              <Upload className="mr-2 h-4 w-4" />
              Choose a video
            </Button>
            <input
              ref={recordInput}
              type="file"
              accept="video/*"
              capture="environment"
              className="hidden"
              onChange={onPicked}
              data-testid="gait-record-input"
            />
            <input
              ref={chooseInput}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              className="hidden"
              onChange={onPicked}
              data-testid="gait-choose-input"
            />
          </div>

          {savedVideos.length > 0 && (
            <div className="space-y-1 border-t border-border pt-3">
              <p className="text-xs font-medium">Gait videos on this patient</p>
              <ul className="space-y-2">
                {savedVideos.map((file) => (
                  <li key={file.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">
                      {file.fileName}
                      <span className="ml-2 text-xs text-muted-foreground">
                        {new Date(file.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                    <GaitVideoPlayer
                      fileUrl={file.fileUrl}
                      fileName={file.fileName}
                      className="basis-full mt-1 w-full max-w-sm rounded-lg bg-black"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void loadSavedVideo(file)}
                    >
                      Use this video
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {stage.kind === "reading" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Reading the video... {stage.done}/{stage.total} frames
            </p>
          )}
          {stage.kind === "error" && (
            <p className="text-sm text-red-700 dark:text-red-300">{stage.message}</p>
          )}
          {videoNote && <p className="text-xs text-muted-foreground">{videoNote}</p>}

          {frames.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">
                The AI will see these {frames.length} frames from {Math.round(clipSeconds)} seconds of
                video.
              </p>
              <div
                className="grid grid-cols-6 gap-1 sm:grid-cols-9"
                data-testid="gait-frame-strip"
              >
                {frames.map((frame, index) => (
                  <figure key={frame.seconds} className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={frame.dataUrl}
                      alt={`Frame ${index + 1}`}
                      className="aspect-video w-full rounded object-cover"
                    />
                    <figcaption className="absolute bottom-0 left-0 rounded-tr bg-black/60 px-1 text-[10px] text-white">
                      {index + 1}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </div>
          )}

          {save.kind === "saving" && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {save.uploading
                ? "Saving the video to the chart..."
                : `Making a smaller copy for the chart... ${Math.floor(save.seconds)}/${Math.round(save.total)} s`}
            </p>
          )}
          {save.kind === "saved" && (
            <p className="flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Video on the chart as {save.fileName} (Documents).
            </p>
          )}
          {save.kind === "not-saved" && (
            <p className="text-xs text-amber-800 dark:text-amber-200">{save.message}</p>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">2. What the video shows</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {GAIT_VIEWS.map((view) => (
              <label key={view.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={views.includes(view.id)}
                  onChange={() => toggleView(view.id)}
                />
                {view.label}
              </label>
            ))}
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">3. Your diagnoses and findings</h3>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Diagnoses</span>
            <span className="block text-xs text-muted-foreground">
              The problem list and recent visit assessments are included automatically.
            </span>
            <Textarea
              value={diagnoses}
              onChange={(e) => setDiagnoses(e.target.value)}
              placeholder="e.g. Bilateral hip osteoarthritis; left cranial cruciate repair (TPLO) 4 weeks ago"
              rows={2}
              maxLength={GAIT_TEXT_MAX_LENGTH}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Gait and strength findings</span>
            <Textarea
              value={findings}
              onChange={(e) => setFindings(e.target.value)}
              placeholder="e.g. Grade 2/5 left hind lameness at walk; thigh muscle loss left; sits with left leg kicked out; sore on hip extension"
              rows={3}
              maxLength={GAIT_TEXT_MAX_LENGTH}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Goals and home setup (optional)</span>
            <Textarea
              value={goals}
              onChange={(e) => setGoals(e.target.value)}
              placeholder="e.g. Get up from bed without help, two short walks a day. Tile floors, 3 steps to the yard, owner has 10 minutes twice a day"
              rows={2}
              maxLength={GAIT_TEXT_MAX_LENGTH}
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

        <Button type="submit" disabled={draft.isPending || stage.kind === "reading"}>
          {draft.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          {draft.isPending ? "Preparing plan..." : "Prepare PT plan"}
        </Button>
      </form>

      {plan && (
        <div className="mt-8 space-y-4" data-testid="gait-plan-result">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-semibold">
              Draft plan <Badge variant="warning">Needs vet review</Badge>
            </h2>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void copyText(formatGaitPtPlanAsText(plan), "note")}
              >
                {copied === "note" ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
                {copied === "note" ? "Copied" : "Copy for visit note"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void copyText(formatGaitPlanOwnerHandout(plan, petName), "owner")}
              >
                {copied === "owner" ? (
                  <Check className="mr-2 h-4 w-4" />
                ) : (
                  <ClipboardList className="mr-2 h-4 w-4" />
                )}
                {copied === "owner" ? "Copied" : "Copy owner exercise sheet"}
              </Button>
            </div>
          </div>

          {plan.redFlags.length > 0 && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              <p className="font-semibold">Stop the exercises and call if</p>
              <ul className="ml-5 list-disc">
                {plan.redFlags.map((flag) => (
                  <li key={flag}>{flag}</li>
                ))}
              </ul>
            </div>
          )}

          <Section title="What the video shows">
            <p className="text-sm">
              <Badge variant={plan.video.usability === "good" ? "success" : plan.video.usability === "limited" ? "info" : "warning"}>
                {USABILITY_TEXT[plan.video.usability]}
              </Badge>{" "}
              {plan.video.notes}
            </p>
            {plan.summary && <p className="text-sm">{plan.summary}</p>}
            <FindingList title="Gait" items={plan.gaitFindings} />
            <FindingList title="Strength and posture" items={plan.strengthFindings} />
          </Section>

          <Section title="For your exam">
            {plan.agreementWithVet && (
              <p className="text-sm">
                <span className="font-semibold">Compared with your findings:</span>{" "}
                {plan.agreementWithVet}
              </p>
            )}
            <ListBlock title="Areas to examine" items={plan.areasToExamine} />
            <ListBlock title="Confirm in person before starting" items={plan.confirmInPerson} />
            {plan.referral && (
              <p className="text-sm">
                <span className="font-semibold">Referral:</span> {plan.referral}
              </p>
            )}
          </Section>

          <Section title="Exercise plan">
            <ListBlock title="Goals" items={plan.goals} />
            {plan.phases.map((phase, index) => (
              <div key={`${phase.name}-${index}`} className="rounded-lg border border-border p-3">
                <p className="text-sm font-semibold">
                  Phase {index + 1}: {phase.name}
                  {phase.when && <span className="font-normal text-muted-foreground"> · {phase.when}</span>}
                </p>
                {phase.frequency && (
                  <p className="text-xs text-muted-foreground">How often: {phase.frequency}</p>
                )}
                <ul className="mt-2 space-y-1.5 text-sm">
                  {phase.exercises.map((entry) => {
                    const exercise = findExercise(entry.id);
                    return (
                      <li key={entry.id}>
                        <span className="font-medium">{exercise?.name ?? entry.id}</span>
                        {": "}
                        {entry.dose || exercise?.dose}
                        {entry.why && (
                          <span className="block text-xs text-muted-foreground">{entry.why}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            <ListBlock title="Avoid for now" items={plan.avoid} />
            {plan.progressWhen && (
              <p className="text-sm">
                <span className="font-semibold">Move up a phase when:</span> {plan.progressWhen}
              </p>
            )}
            {plan.recheck && (
              <p className="text-sm">
                <span className="font-semibold">Recheck:</span> {plan.recheck}
              </p>
            )}
            {plan.droppedExercises.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Left out (not in the exercise library): {plan.droppedExercises.join(", ")}
              </p>
            )}
          </Section>

          {plan.ownerSummary && (
            <Section title="For the owner">
              <p className="text-sm">{plan.ownerSummary}</p>
            </Section>
          )}

          <Section title="Limits of this review">
            <ul className="ml-5 list-disc text-sm text-muted-foreground">
              {plan.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Section>

          <section className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
            {savedPlanName ? (
              <p className="flex items-center gap-2 text-sm text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4" />
                Saved to the patient&apos;s Documents as {savedPlanName}.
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
                  disabled={!reviewed || savingPlan}
                  onClick={() => void handleSavePlan(plan)}
                >
                  {savingPlan ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="mr-2 h-4 w-4" />
                  )}
                  Save to chart
                </Button>
                <p className="text-xs text-muted-foreground">
                  Saves a PDF of this plan to Documents, marked as reviewed by you. To change the
                  exercises or doses, copy the owner sheet into the visit&apos;s home-care box and edit it
                  there.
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

function FindingList({ title, items }: { title: string; items: GaitFinding[] }) {
  if (items.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-semibold">{title}</p>
      <ul className="space-y-1">
        {items.map((item) => (
          <li key={`${item.limb}-${item.observation}`}>
            <Badge variant={CONFIDENCE_VARIANT[item.confidence]}>{item.confidence}</Badge>{" "}
            <span className="font-medium">{item.limb}:</span> {item.observation}
            {item.frames && <span className="text-xs text-muted-foreground"> ({item.frames})</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
