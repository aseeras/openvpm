"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Glasses,
  Leaf,
  Loader2,
  ScanEye,
} from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  formatTongueReadingAsText,
  tongueChartLine,
  TONGUE_READ_CONTEXT_MAX_LENGTH,
  TONGUE_READING_RELIABILITY_NOTE,
  type TongueConfidence,
  type TonguePhotoQuality,
  type TongueReading,
} from "@/lib/holistic/tongue-read-shared";

type ChartPhoto = { id: string; fileName: string; fileUrl: string };

const CONFIDENCE_VARIANT: Record<TongueConfidence, "info" | "outline" | "success"> = {
  high: "success",
  moderate: "info",
  low: "outline",
};

const QUALITY: Record<
  TonguePhotoQuality,
  { label: string; variant: "success" | "info" | "warning" | "destructive" }
> = {
  good: { label: "Photo: good", variant: "success" },
  fair: { label: "Photo: fair", variant: "info" },
  poor: { label: "Photo: poor", variant: "warning" },
  unusable: { label: "Photo: can't read", variant: "destructive" },
};

/**
 * "Read tongue from photo" on the holistic workup. A new tongue photo (phone
 * camera or glasses) is saved to the chart and read straight away; a photo
 * already on the chart is read with one tap. The reading is a draft, with
 * herbal formulas to consider for the patterns it suggests (no doses): the
 * vet edits the one-line summary into the Tongue box before the workup.
 */
export function TongueReader({
  patientId,
  photos,
  uploading,
  hasGlasses,
  glassesBusy,
  glassesReadsTongue,
  onGlassesReadsTongueChange,
  readRequest,
  onTakePhoto,
  onTakeGlassesPhoto,
  onPhotoUsed,
  onUseLine,
}: {
  patientId: string;
  photos: ChartPhoto[];
  uploading: boolean;
  hasGlasses: boolean;
  glassesBusy: boolean;
  glassesReadsTongue: boolean;
  onGlassesReadsTongueChange: (on: boolean) => void;
  /** Set by the page after a tongue photo saves, to read it now. */
  readRequest: { photoId: string; nonce: number } | null;
  onTakePhoto: (file: File) => void;
  onTakeGlassesPhoto: () => void;
  onPhotoUsed: (photoId: string) => void;
  onUseLine: (line: string) => void;
}) {
  const [note, setNote] = useState("");
  const [readPhotoId, setReadPhotoId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const read = trpc.holistic.readTongue.useMutation({
    onError: (err) => toast.error(err.message),
  });

  function readPhoto(photoId: string) {
    if (read.isPending) return;
    setReadPhotoId(photoId);
    setCopied(false);
    onPhotoUsed(photoId);
    read.mutate({ patientId, photoId, note });
  }

  // Read a photo as soon as the page says it was saved as a tongue photo.
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!readRequest || readRequest.nonce === lastNonce.current) return;
    lastNonce.current = readRequest.nonce;
    readPhoto(readRequest.photoId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readRequest]);

  const readingPhoto = photos.find((p) => p.id === readPhotoId);
  const reading = read.data;

  async function copy(r: TongueReading) {
    try {
      await navigator.clipboard.writeText(formatTongueReadingAsText(r));
      setCopied(true);
      toast.success("Copied. Paste it into the visit note.");
    } catch {
      toast.error("Could not copy. Select the text and copy it instead.");
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium">
            <ScanEye className="h-4 w-4" />
            Read tongue from a photo (AI)
          </p>
          <p className="text-xs text-muted-foreground">
            Take a tongue photo and the AI describes colour, coat, shape and
            moisture, with possible patterns and herbs to consider. A draft for you to check.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={cameraRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              if (file) onTakePhoto(file);
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={uploading || read.isPending}
            onClick={() => cameraRef.current?.click()}
          >
            <Camera className="mr-2 h-4 w-4" />
            Take tongue photo
          </Button>
          {hasGlasses && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={uploading || glassesBusy || read.isPending}
              onClick={onTakeGlassesPhoto}
            >
              {glassesBusy ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Glasses className="mr-2 h-4 w-4" />
              )}
              Tongue with glasses
            </Button>
          )}
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">
          Anything that changes the tongue right now? (optional)
        </span>
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Panting after a walk, just drank, indoor light"
          maxLength={TONGUE_READ_CONTEXT_MAX_LENGTH}
        />
      </label>

      {hasGlasses && (
        <label className="flex items-center gap-2 text-xs">
          <Checkbox
            checked={glassesReadsTongue}
            onChange={(e) => onGlassesReadsTongueChange(e.target.checked)}
          />
          Hands-free photos are tongue photos (glasses capture button, or say "take a photo" in phone mode)
        </label>
      )}

      {photos.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">
            Or tap a photo already on the chart to read it:
          </p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {photos.slice(0, 12).map((photo) => (
              <button
                key={photo.id}
                type="button"
                disabled={read.isPending}
                onClick={() => readPhoto(photo.id)}
                aria-label={`Read tongue in ${photo.fileName}`}
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 ${
                  photo.id === readPhotoId ? "border-primary" : "border-transparent"
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photo.fileUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {read.isPending && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Reading the tongue...
        </p>
      )}

      {reading && !read.isPending && (
        <TongueReadingCard
          reading={reading}
          photo={readingPhoto}
          copied={copied}
          onCopy={() => void copy(reading)}
          onUseLine={() => onUseLine(tongueChartLine(reading))}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <p className="text-sm">
      <span className="font-semibold">{label}:</span> {value}
    </p>
  );
}

export function TongueReadingCard({
  reading,
  photo,
  copied,
  onCopy,
  onUseLine,
}: {
  reading: TongueReading;
  photo?: ChartPhoto;
  copied: boolean;
  onCopy: () => void;
  onUseLine: () => void;
}) {
  const quality = QUALITY[reading.photoQuality];
  const coat = [reading.coat.thickness, reading.coat.colour, reading.coat.distribution]
    .filter(Boolean)
    .join(", ");
  const line = tongueChartLine(reading);
  return (
    <div className="space-y-3 rounded-lg bg-muted/40 p-3">
      <div className="flex gap-3">
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo.fileUrl}
            alt="Tongue photo that was read"
            className="h-24 w-24 shrink-0 rounded-md object-cover"
          />
        )}
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={quality.variant}>{quality.label}</Badge>
            <span className="text-xs text-muted-foreground">
              AI draft. Check the tongue in person.
            </span>
          </div>
          {reading.photoIssues.length > 0 && (
            <ul className="ml-5 list-disc text-xs text-muted-foreground">
              {reading.photoIssues.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {reading.photoQuality === "unusable" ? (
        <p className="text-sm">
          The tongue can&apos;t be read from this photo.
          {reading.retakeTips.length > 0 && ` ${reading.retakeTips.join("; ")}.`}
        </p>
      ) : (
        <>
          {reading.pigmentNote && (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">
              <span className="font-semibold">Pigment:</span> {reading.pigmentNote}
            </p>
          )}
          <div className="space-y-1">
            <p className="text-sm">
              <span className="font-semibold">Colour:</span> {reading.body.colour || "not clear"}{" "}
              <Badge variant={CONFIDENCE_VARIANT[reading.body.colourConfidence]}>
                {reading.body.colourConfidence} confidence
              </Badge>
            </p>
            <Row label="Coat" value={coat} />
            <Row label="Shape" value={reading.body.shape} />
            <Row label="Moisture" value={reading.body.moisture} />
            <Row label="Other features" value={reading.body.features.join("; ")} />
          </div>

          {reading.patterns.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-semibold">
                Possible TCVM patterns (from the tongue only)
              </p>
              <ul className="space-y-1">
                {reading.patterns.map((p) => (
                  <li key={p.name} className="text-sm">
                    {p.name}{" "}
                    <Badge variant={CONFIDENCE_VARIANT[p.confidence]}>
                      {p.confidence} confidence
                    </Badge>
                    {p.why.length > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {p.why.join("; ")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {reading.herbs.length > 0 && (
            <div className="space-y-1 rounded-md border border-emerald-200 bg-emerald-50/60 p-2">
              <p className="flex items-center gap-1.5 text-sm font-semibold">
                <Leaf className="h-4 w-4 text-emerald-700" />
                Herbs to consider
              </p>
              <p className="text-xs text-muted-foreground">
                Suggestions for the veterinarian to review, not a prescription. No
                doses: confirm the pattern in person first and decide whether and how
                much to give.
              </p>
              <ul className="space-y-1.5">
                {reading.herbs.map((h) => (
                  <li key={h.formula} className="text-sm">
                    <span className="font-medium">{h.formula}</span>
                    {h.forPattern && (
                      <span className="text-muted-foreground"> for {h.forPattern}</span>
                    )}
                    {!h.inReference && (
                      <Badge variant="warning" className="ml-2">
                        Not on formula list
                      </Badge>
                    )}
                    {h.why && (
                      <span className="block text-xs text-muted-foreground">{h.why}</span>
                    )}
                    {h.cautions && (
                      <span className="block text-xs text-amber-800">
                        <span className="font-semibold">Cautions:</span> {h.cautions}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {reading.confounders.length > 0 && (
            <Row
              label="Could be throwing it off"
              value={reading.confounders.join("; ")}
            />
          )}
          {reading.uncertainty && (
            <p className="text-xs text-muted-foreground">{reading.uncertainty}</p>
          )}
          {reading.retakeTips.length > 0 && reading.photoQuality !== "good" && (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold">Better photo:</span>{" "}
              {reading.retakeTips.join("; ")}
            </p>
          )}
        </>
      )}

      <p className="flex gap-2 rounded-md border border-border bg-card p-2 text-xs text-muted-foreground">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
        {TONGUE_READING_RELIABILITY_NOTE}
      </p>

      <div className="flex flex-wrap gap-2">
        {line && reading.photoQuality !== "unusable" && (
          <Button type="button" size="sm" onClick={onUseLine}>
            Put in Tongue box
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={onCopy}>
          {copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}
          {copied ? "Copied" : "Copy for visit note"}
        </Button>
      </div>
    </div>
  );
}
