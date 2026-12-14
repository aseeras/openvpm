"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Glasses,
  Loader2,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { CapturePhotos } from "@/components/records/capture-photos";
import { MODALITIES, type Modality } from "@/lib/holistic/tcm-reference";
import { findMapPoint } from "@/lib/acupuncture-map/points";
import {
  formatTcmWorkupAsText,
  TCM_WORKUP_MAX_PHOTOS,
  type TcmDiagnosticAssessment,
  type TcmPointPlan,
  type TcmWorkup,
} from "@/lib/holistic/tcm-workup-shared";
import {
  CLIENT_UPLOAD_TIMEOUT_MS,
  fetchWithClientTimeout,
} from "@/lib/client-fetch";
import {
  captureGlassesPhoto,
  glassesAvailable,
} from "@/lib/glasses/native-glasses";
import { useGlassesAction } from "@/lib/glasses/page-actions";
import { TongueReader } from "@/components/holistic/tongue-reader";

const MODALITY_STORAGE_KEY = "openvpm.holistic.modalities";
const PHOTO_MAX_EDGE_PX = 1600;

function readSavedModalities(): Modality[] {
  try {
    const raw = window.localStorage.getItem(MODALITY_STORAGE_KEY);
    if (!raw) return MODALITIES.map((m) => m.id);
    const ids = new Set(MODALITIES.map((m) => m.id));
    const saved = (JSON.parse(raw) as unknown[]).filter(
      (id): id is Modality => typeof id === "string" && ids.has(id as Modality),
    );
    return saved.length > 0 ? saved : MODALITIES.map((m) => m.id);
  } catch {
    return MODALITIES.map((m) => m.id);
  }
}

/** Shrink a camera photo to a JPEG the AI can read quickly. */
async function shrinkPhoto(file: File): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(
      1,
      PHOTO_MAX_EDGE_PX / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

export default function HolisticWorkupPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { data: session, status } = useSession();
  const role = session?.user?.role;
  const allowed = role === "admin" || role === "veterinarian";

  const patient = trpc.patients.getById.useQuery(
    { id: patientId },
    { enabled: !!patientId && allowed },
  );
  const photos = trpc.records.listCaptureFiles.useQuery(
    { patientId },
    { enabled: !!patientId && allowed, refetchInterval: 10_000 },
  );

  const [diagnosis, setDiagnosis] = useState("");
  const [complaint, setComplaint] = useState("");
  const [tongue, setTongue] = useState("");
  const [pulse, setPulse] = useState("");
  const [otherFindings, setOtherFindings] = useState("");
  const [modalities, setModalities] = useState<Modality[]>(() =>
    MODALITIES.map((m) => m.id),
  );
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [useCheckIn, setUseCheckIn] = useState(true);
  const checkIn = trpc.checkIns.latestSummaryForPatient.useQuery(
    { patientId },
    { enabled: !!patientId && allowed },
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [hasGlasses, setHasGlasses] = useState(false);
  const [glassesBusy, setGlassesBusy] = useState(false);
  const glassesBusyRef = useRef(false);

  useEffect(() => {
    setModalities(readSavedModalities());
    setHasGlasses(glassesAvailable());
  }, []);

  // When on, a glasses photo is read as a tongue photo as soon as it saves.
  const [glassesReadsTongue, setGlassesReadsTongue] = useState(false);
  const [tongueReadRequest, setTongueReadRequest] = useState<{
    photoId: string;
    nonce: number;
  } | null>(null);

  // In glasses mode, the capture button adds the photo to this workup (and
  // reads it as a tongue photo when that switch is on).
  useGlassesAction(
    "photo",
    () => takeGlassesPhoto(glassesReadsTongue ? "tongue" : "workup"),
    allowed,
  );

  const draft = trpc.holistic.draftWorkup.useMutation({
    onError: (err) => toast.error(err.message),
  });

  function toggleModality(id: Modality) {
    setModalities((current) => {
      const next = current.includes(id)
        ? current.filter((m) => m !== id)
        : MODALITIES.map((m) => m.id).filter((m) => m === id || current.includes(m));
      try {
        window.localStorage.setItem(MODALITY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Remembering the choice is a convenience only.
      }
      return next;
    });
  }

  function togglePhoto(id: string) {
    setSelectedPhotoIds((current) => {
      if (current.includes(id)) return current.filter((p) => p !== id);
      if (current.length >= TCM_WORKUP_MAX_PHOTOS) {
        toast.error(`Pick up to ${TCM_WORKUP_MAX_PHOTOS} photos.`);
        return current;
      }
      return [...current, id];
    });
  }

  async function handleTakePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(e.target.files ?? []);
    e.currentTarget.value = "";
    await uploadPhotos(chosen);
  }

  /** Returns the ids of the saved photos, or null when one failed. */
  async function uploadPhotos(chosen: File[]): Promise<string[] | null> {
    if (chosen.length === 0) return null;
    setUploading(true);
    try {
      for (const original of chosen) {
        const file = await shrinkPhoto(original);
        const body = new FormData();
        body.append("file", file);
        body.append("category", "patient-photos");
        body.append("purpose", "clinical");
        body.append("patientId", patientId);
        const res = await fetchWithClientTimeout(
          "/api/upload",
          {
            method: "POST",
            body,
            headers: { "Idempotency-Key": crypto.randomUUID() },
          },
          CLIENT_UPLOAD_TIMEOUT_MS,
        );
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) throw new Error(json.error ?? "Upload failed");
      }
      const before = new Set((photos.data ?? []).map((p) => p.id));
      const refreshed = await photos.refetch();
      const added = (refreshed.data ?? [])
        .filter((p) => !before.has(p.id))
        .map((p) => p.id);
      setSelectedPhotoIds((current) =>
        [...current, ...added].slice(0, TCM_WORKUP_MAX_PHOTOS),
      );
      toast.success(chosen.length === 1 ? "Photo added" : "Photos added");
      return added;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
      return null;
    } finally {
      setUploading(false);
    }
  }

  /** Save a tongue photo, add it to the workup, and read it right away. */
  async function addTonguePhoto(file: File): Promise<boolean> {
    const added = await uploadPhotos([file]);
    const photoId = added?.[0];
    if (!photoId) return false;
    setTongueReadRequest({ photoId, nonce: Date.now() });
    return true;
  }

  /** Returns what the glasses say back. */
  async function takeGlassesPhoto(
    use: "workup" | "tongue" = "workup",
  ): Promise<string> {
    if (glassesBusyRef.current) return "Still saving the last photo.";
    glassesBusyRef.current = true;
    setGlassesBusy(true);
    try {
      const result = await captureGlassesPhoto();
      if (result.status === "cancelled") return "Photo cancelled.";
      if (result.status === "error") {
        toast.error(result.message);
        return result.message;
      }
      if (use === "tongue") {
        // The reading takes a few seconds; it shows on the phone.
        return (await addTonguePhoto(result.file))
          ? "Tongue photo saved. Reading it now; see the phone."
          : "The photo didn't save. Check the phone.";
      }
      return (await uploadPhotos([result.file]))
        ? "Photo added to the workup."
        : "The photo didn't save. Check the phone.";
    } finally {
      glassesBusyRef.current = false;
      setGlassesBusy(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const hasCheckIn = useCheckIn && Boolean(checkIn.data?.summary);
    if (
      !diagnosis.trim() &&
      !complaint.trim() &&
      !tongue.trim() &&
      !pulse.trim() &&
      !otherFindings.trim() &&
      selectedPhotoIds.length === 0 &&
      !hasCheckIn
    ) {
      toast.error("Add a diagnosis, findings, or a photo first.");
      return;
    }
    if (modalities.length === 0) {
      toast.error("Pick at least one treatment option.");
      return;
    }
    setCopied(false);
    draft.mutate({
      patientId,
      conventionalDiagnosis: diagnosis,
      includeOwnerCheckIn: useCheckIn,
      presentingComplaint: complaint,
      tongue,
      pulse,
      otherFindings,
      modalities,
      photoIds: selectedPhotoIds,
    });
  }

  async function handleCopy(workup: TcmWorkup) {
    try {
      await navigator.clipboard.writeText(formatTcmWorkupAsText(workup));
      setCopied(true);
      toast.success("Copied. Paste it into the visit note.");
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  if (status !== "loading" && !allowed) {
    return (
      <p className="text-sm text-muted-foreground">
        Only veterinarians and admins can run a holistic workup.
      </p>
    );
  }

  const photoList = photos.data ?? [];
  const workup = draft.data;

  return (
    <div className="mx-auto max-w-4xl">
      <Button variant="ghost" size="sm" asChild className="mb-4">
        <Link href={`/patients/${encodeURIComponent(patientId)}`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to patient
        </Link>
      </Button>

      <h2 className="font-heading text-xl font-semibold">Holistic (TCVM) workup</h2>
      {patient.data && (
        <p className="text-sm text-muted-foreground">
          {patient.data.name}
          {patient.data.species ? ` · ${patient.data.species}` : ""}
          {patient.data.breed ? ` (${patient.data.breed})` : ""}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        An AI draft for the veterinarian to review. It does not change the
        record; copy what you keep into the visit note.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-6">
        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">Findings</h3>
          <label className="block space-y-1">
            <span className="text-sm font-medium">Your diagnosis (optional)</span>
            <span className="block text-xs text-muted-foreground">
              Leave blank to have the AI suggest possible diagnoses from
              everything else.
            </span>
            <Textarea
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              placeholder="e.g. Bilateral hip osteoarthritis, grade 2 lameness right hind"
              rows={2}
              maxLength={4000}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">History and presenting signs</span>
            <Textarea
              value={complaint}
              onChange={(e) => setComplaint(e.target.value)}
              placeholder="e.g. Stiff in the mornings, worse in cold weather, seeks warm spots, pants at night"
              rows={3}
              maxLength={4000}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-sm font-medium">Tongue</span>
              <Textarea
                value={tongue}
                onChange={(e) => setTongue(e.target.value)}
                placeholder="e.g. Pale, wet, slightly swollen"
                rows={2}
                maxLength={500}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm font-medium">Pulse</span>
              <Input
                value={pulse}
                onChange={(e) => setPulse(e.target.value)}
                placeholder="e.g. Deep, weak, slow on the right"
                maxLength={500}
              />
            </label>
          </div>
          <TongueReader
            patientId={patientId}
            photos={photoList}
            uploading={uploading}
            hasGlasses={hasGlasses}
            glassesBusy={glassesBusy}
            glassesReadsTongue={glassesReadsTongue}
            onGlassesReadsTongueChange={setGlassesReadsTongue}
            readRequest={tongueReadRequest}
            onTakePhoto={(file) => void addTonguePhoto(file)}
            onTakeGlassesPhoto={() => void takeGlassesPhoto("tongue")}
            onPhotoUsed={(photoId) =>
              setSelectedPhotoIds((current) =>
                current.includes(photoId)
                  ? current
                  : [...current, photoId].slice(0, TCM_WORKUP_MAX_PHOTOS),
              )
            }
            onUseLine={(line) => {
              setTongue(line);
              toast.success("Added to the Tongue box. Edit it before the workup.");
            }}
          />
          <label className="block space-y-1">
            <span className="text-sm font-medium">Other TCVM findings</span>
            <Textarea
              value={otherFindings}
              onChange={(e) => setOtherFindings(e.target.value)}
              placeholder="e.g. Sensitive at BL-23 and Bai-hui, cool ears and paws, constitution Earth"
              rows={2}
              maxLength={4000}
            />
          </label>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-base font-semibold">Photos</h3>
              <p className="text-xs text-muted-foreground">
                Tongue, gait, posture, coat, or skin. Pick up to {TCM_WORKUP_MAX_PHOTOS}.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={handleTakePhoto}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Camera className="mr-2 h-4 w-4" />
                )}
                Take or add photo
              </Button>
              {hasGlasses && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={uploading || glassesBusy}
                  onClick={() => void takeGlassesPhoto()}
                >
                  {glassesBusy ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Glasses className="mr-2 h-4 w-4" />
                  )}
                  Take with glasses
                </Button>
              )}
              <CapturePhotos patientId={patientId} />
            </div>
          </div>
          {photos.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading photos...</p>
          ) : photoList.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No photos on this patient yet. Photos are optional.
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {photoList.map((photo) => {
                const index = selectedPhotoIds.indexOf(photo.id);
                const selected = index !== -1;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => togglePhoto(photo.id)}
                    aria-pressed={selected}
                    aria-label={`${selected ? "Remove" : "Use"} ${photo.fileName}`}
                    className={`relative overflow-hidden rounded-lg border-2 ${
                      selected ? "border-primary" : "border-transparent opacity-80"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.fileUrl}
                      alt={photo.fileName}
                      className="aspect-square w-full object-cover"
                    />
                    {selected && (
                      <span className="absolute left-1 top-1 rounded-full bg-primary px-2 text-xs font-semibold text-primary-foreground">
                        {index + 1}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-heading text-base font-semibold">Owner check-in</h3>
            {checkIn.data?.summary && (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={useCheckIn}
                  onChange={(e) => setUseCheckIn(e.target.checked)}
                />
                Use in the workup
              </label>
            )}
          </div>
          {checkIn.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading...</p>
          ) : checkIn.data?.summary ? (
            <>
              <p className="text-xs text-muted-foreground">
                Owner-reported, submitted{" "}
                {new Date(checkIn.data.submittedAt).toLocaleDateString()}.
              </p>
              <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/40 p-3 font-sans text-xs">
                {checkIn.data.summary}
              </pre>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              No check-in from the owner yet.
            </p>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">Treatments we offer</h3>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {MODALITIES.map((m) => (
              <label key={m.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={modalities.includes(m.id)}
                  onChange={() => toggleModality(m.id)}
                />
                {m.label}
              </label>
            ))}
          </div>
        </section>

        <Button type="submit" disabled={draft.isPending || uploading}>
          {draft.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Sparkles className="mr-2 h-4 w-4" />
          )}
          {draft.isPending ? "Preparing workup..." : "Prepare workup"}
        </Button>
      </form>

      {workup && (
        <WorkupResult
          workup={workup}
          copied={copied}
          onCopy={() => void handleCopy(workup)}
        />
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

function PointList({ points }: { points: TcmPointPlan[] }) {
  if (points.length === 0) return null;
  return (
    <ul className="space-y-2">
      {points.map((p) => (
        <li key={p.code} className="text-sm">
          {findMapPoint(p.code) ? (
            <Link
              href={`/acupuncture?point=${encodeURIComponent(p.code)}`}
              className="font-semibold text-primary underline-offset-2 hover:underline"
              title="Show on the acupuncture map"
            >
              {p.code}
            </Link>
          ) : (
            <span className="font-semibold">{p.code}</span>
          )}{" "}
          {p.name}
          {p.pregnancyCaution && (
            <Badge variant="warning" className="ml-2">
              Pregnancy caution
            </Badge>
          )}
          {p.rationale && <span className="text-foreground">: {p.rationale}</span>}
          <span className="block text-xs text-muted-foreground">{p.location}</span>
        </li>
      ))}
    </ul>
  );
}

const LIKELIHOOD_VARIANT = {
  high: "success",
  moderate: "info",
  low: "outline",
} as const;

function DiagnosticSection({
  diagnostic,
}: {
  diagnostic: TcmDiagnosticAssessment;
}) {
  return (
    <Section title="AI diagnostic assessment">
      <p className="text-xs text-muted-foreground">
        Suggestions from the inputs above, for the veterinarian to confirm. Not
        a final diagnosis.
      </p>
      {diagnostic.redFlags.length > 0 && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <p className="font-semibold">Needs prompt attention</p>
          <ul className="ml-5 list-disc">
            {diagnostic.redFlags.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {diagnostic.impression && <p className="text-sm">{diagnostic.impression}</p>}
      {diagnostic.agreementWithVet && (
        <p className="text-sm">
          <span className="font-semibold">Compared with your diagnosis:</span>{" "}
          {diagnostic.agreementWithVet}
        </p>
      )}
      {diagnostic.differentials.length > 0 && (
        <ol className="space-y-2">
          {diagnostic.differentials.map((d, i) => (
            <li key={d.diagnosis} className="text-sm">
              <span className="font-semibold">
                {i + 1}. {d.diagnosis}
              </span>{" "}
              <Badge variant={LIKELIHOOD_VARIANT[d.likelihood]}>
                {d.likelihood} likelihood
              </Badge>
              {d.supporting.length > 0 && (
                <span className="block text-muted-foreground">
                  For: {d.supporting.join("; ")}
                </span>
              )}
              {d.against.length > 0 && (
                <span className="block text-muted-foreground">
                  Against: {d.against.join("; ")}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {diagnostic.recommendedDiagnostics.length > 0 && (
        <div className="text-sm">
          <p className="font-semibold">Suggested tests</p>
          <ul className="ml-5 list-disc">
            {diagnostic.recommendedDiagnostics.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

function WorkupResult({
  workup,
  copied,
  onCopy,
}: {
  workup: TcmWorkup;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className="mt-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-lg font-semibold">Draft workup</h2>
        <Button variant="outline" size="sm" onClick={onCopy}>
          {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
          {copied ? "Copied" : "Copy for visit note"}
        </Button>
      </div>

      {workup.diagnostic && <DiagnosticSection diagnostic={workup.diagnostic} />}

      <Section title="TCVM assessment">
        {workup.summary && <p className="text-sm">{workup.summary}</p>}
        {workup.patterns.map((p) => (
          <div key={p.name} className="text-sm">
            <span className="font-semibold">{p.name}</span>{" "}
            <Badge
              variant={p.confidence === "high" ? "success" : p.confidence === "moderate" ? "info" : "outline"}
            >
              {p.confidence} confidence
            </Badge>
            {p.evidence.length > 0 && (
              <ul className="ml-5 mt-1 list-disc text-muted-foreground">
                {p.evidence.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {workup.eightPrinciples && (
          <p className="text-sm text-muted-foreground">
            Eight principles:{" "}
            {[
              workup.eightPrinciples.yinYang,
              workup.eightPrinciples.interiorExterior,
              workup.eightPrinciples.hotCold,
              workup.eightPrinciples.excessDeficiency,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {workup.zangFu.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Zang-Fu: {workup.zangFu.join(", ")}
          </p>
        )}
        {workup.treatmentPrinciple && (
          <p className="text-sm">
            <span className="font-semibold">Treatment principle:</span>{" "}
            {workup.treatmentPrinciple}
          </p>
        )}
      </Section>

      {workup.photoFindings.length > 0 && (
        <Section title="What the photos show">
          <ul className="space-y-1 text-sm">
            {workup.photoFindings.map((f) => (
              <li key={`${f.photo}-${f.observation}`}>
                <span className="font-semibold">{f.photo}:</span> {f.observation}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {workup.acupuncture && (
        <Section title="Acupuncture">
          <PointList points={workup.acupuncture.points} />
          {workup.acupuncture.technique && (
            <p className="text-sm"><span className="font-semibold">Technique:</span> {workup.acupuncture.technique}</p>
          )}
          {workup.acupuncture.schedule && (
            <p className="text-sm"><span className="font-semibold">Schedule:</span> {workup.acupuncture.schedule}</p>
          )}
        </Section>
      )}

      {workup.laser && (
        <Section title="Laser therapy">
          <PointList points={workup.laser.points} />
          {workup.laser.areas.length > 0 && (
            <p className="text-sm"><span className="font-semibold">Areas:</span> {workup.laser.areas.join(", ")}</p>
          )}
          {workup.laser.dose && (
            <p className="text-sm"><span className="font-semibold">Dose:</span> {workup.laser.dose}</p>
          )}
          {workup.laser.schedule && (
            <p className="text-sm"><span className="font-semibold">Schedule:</span> {workup.laser.schedule}</p>
          )}
          {workup.laser.cautions && (
            <p className="text-sm text-amber-700"><span className="font-semibold">Cautions:</span> {workup.laser.cautions}</p>
          )}
        </Section>
      )}

      {workup.exercises.length > 0 && (
        <Section title="Therapeutic exercise">
          <ul className="space-y-2 text-sm">
            {workup.exercises.map((e) => (
              <li key={e.name}>
                <span className="font-semibold">{e.name}</span>
                {e.frequency && <span className="text-muted-foreground"> · {e.frequency}</span>}
                {e.instructions && <span className="block">{e.instructions}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {workup.herbs.length > 0 && (
        <Section title="Chinese herbal medicine">
          <ul className="space-y-3 text-sm">
            {workup.herbs.map((h) => (
              <li key={h.formula}>
                <span className="font-semibold">{h.formula}</span>
                {!h.inReference && (
                  <Badge variant="warning" className="ml-2">Not in reference list, verify</Badge>
                )}
                {h.rationale && <span className="block">{h.rationale}</span>}
                {h.dosing && <span className="block text-muted-foreground">Dosing: {h.dosing}</span>}
                {h.cautions && <span className="block text-amber-700">Cautions: {h.cautions}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {workup.food && (
        <Section title="Food therapy">
          {workup.food.energetics && <p className="text-sm">{workup.food.energetics}</p>}
          {workup.food.recommend.length > 0 && (
            <p className="text-sm"><span className="font-semibold">Recommend:</span> {workup.food.recommend.join(", ")}</p>
          )}
          {workup.food.avoid.length > 0 && (
            <p className="text-sm"><span className="font-semibold">Avoid:</span> {workup.food.avoid.join(", ")}</p>
          )}
          {workup.food.notes && <p className="text-sm text-muted-foreground">{workup.food.notes}</p>}
        </Section>
      )}

      {(workup.cautions.length > 0 || workup.droppedPoints.length > 0) && (
        <Section title="Cautions">
          <ul className="space-y-1 text-sm">
            {workup.cautions.map((c) => (
              <li key={c} className="flex gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                {c}
              </li>
            ))}
            {workup.droppedPoints.length > 0 && (
              <li className="text-muted-foreground">
                Left out points not in the reference list: {workup.droppedPoints.join(", ")}
              </li>
            )}
          </ul>
        </Section>
      )}

      {workup.followUp && (
        <Section title="Follow-up">
          <p className="text-sm">{workup.followUp}</p>
        </Section>
      )}
    </div>
  );
}
