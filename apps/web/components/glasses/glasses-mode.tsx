"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { Glasses, Loader2, Mic, Smartphone, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { assistantHintsForPath } from "@/components/agent/assistant-launcher";
import {
  captureGlassesPhoto,
  glassesAvailable,
  glassesErrorMessage,
  glassesListen,
  glassesModeStatus,
  GLASSES_MODE_EVENT,
  GLASSES_MODE_OFF,
  readGlassesModeState,
  startGlassesMode,
  startPhoneMode,
  stopGlassesMode,
  type GlassesModeState,
} from "@/lib/glasses/native-glasses";
import { useGlassesAction } from "@/lib/glasses/page-actions";
import { installGlassesPictures } from "@/lib/glasses/lens-pictures";
import { uploadClinicalPhoto } from "@/lib/glasses/upload-photo";

// The map drawings load only once an answer has a point to show.
const AcupointPicture = dynamic(
  () => import("@/components/acupuncture/acupoint-picture").then((m) => m.AcupointPicture),
  { ssr: false },
);

/**
 * Glasses mode for the staff iPhone app. While it is on, the Meta glasses'
 * capture button saves a photo to the patient on screen, a long press (or
 * "Hey Meta, start ZenPaws") listens for a request such as "record visit" or
 * a question for the assistant, and replies play in the glasses. Meta Ray-Ban
 * Display glasses also show the reply on the lens. Hidden outside the app.
 *
 * Phone mode does the same without glasses: the Talk button and the phone's
 * microphone take the capture button's place, replies play on the phone's
 * speaker, "take a photo" opens the phone's camera, and an acupuncture
 * answer shows the point's picture here instead of on a lens.
 */
export function GlassesMode() {
  const pathname = usePathname();
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<GlassesModeState>(GLASSES_MODE_OFF);
  const [starting, setStarting] = useState<"glasses" | "phone" | null>(null);
  const hints = assistantHintsForPath(pathname);
  const appointment = trpc.appointments.getById.useQuery(
    { id: hints.appointmentId ?? "" },
    { enabled: available && state.active && Boolean(hints.appointmentId) },
  );
  const patientId = hints.patientId ?? appointment.data?.patientId ?? null;

  useEffect(() => {
    const isAvailable = glassesAvailable();
    setAvailable(isAvailable);
    if (!isAvailable) return;
    void glassesModeStatus().then(setState);
    const onChange = (event: Event) =>
      setState(readGlassesModeState((event as CustomEvent).detail));
    window.addEventListener(GLASSES_MODE_EVENT, onChange);
    // Pictures for the lens of Display glasses, such as an acupuncture
    // point the assistant was just asked about.
    const removePictures = installGlassesPictures();
    return () => {
      window.removeEventListener(GLASSES_MODE_EVENT, onChange);
      removePictures();
    };
  }, []);

  // Any page: the capture button saves a clinical photo to the patient on
  // screen. Pages with a better place for it (the holistic workup) take over.
  useGlassesAction(
    "photo",
    async () => {
      if (!patientId) return "Open a patient or a visit first, then take the photo.";
      const result = await captureGlassesPhoto();
      if (result.status === "cancelled") return "Photo cancelled.";
      if (result.status === "error") return result.message;
      try {
        await uploadClinicalPhoto(result.file, patientId);
        toast.success("Glasses photo saved to the chart");
        return "Photo saved to the chart.";
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed";
        toast.error(message);
        return "The photo didn't save. Check the phone.";
      }
    },
    available,
    true,
  );

  if (!available) return null;

  async function turnOn(device: "glasses" | "phone") {
    setStarting(device);
    try {
      setState(await (device === "phone" ? startPhoneMode() : startGlassesMode()));
    } catch (error) {
      toast.error(glassesErrorMessage(error));
    } finally {
      setStarting(null);
    }
  }

  async function turnOff() {
    try {
      setState(await stopGlassesMode());
    } catch {
      setState(GLASSES_MODE_OFF);
    }
  }

  async function talk() {
    try {
      setState(await glassesListen());
    } catch (error) {
      toast.error(glassesErrorMessage(error));
    }
  }

  if (!state.active) {
    const pill =
      "inline-flex items-center gap-2 px-3 py-2 text-sm font-medium disabled:opacity-60";
    return (
      <div className="fixed bottom-20 right-5 z-40 inline-flex divide-x divide-border overflow-hidden rounded-full border border-border bg-background shadow-md print:hidden">
        <button
          type="button"
          onClick={() => void turnOn("glasses")}
          disabled={starting !== null}
          className={pill}
          aria-label="Turn on glasses mode"
        >
          {starting === "glasses" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Glasses className="h-4 w-4" />}
          Glasses
        </button>
        {state.phoneSupported ? (
          <button
            type="button"
            onClick={() => void turnOn("phone")}
            disabled={starting !== null}
            className={pill}
            aria-label="Turn on phone mode: talk to ZenPaws without glasses"
          >
            {starting === "phone" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />}
            Phone
          </button>
        ) : null}
      </div>
    );
  }

  const status = state.listening
    ? "Listening..."
    : state.busy
      ? "Working on it..."
      : state.reply ??
        (state.buttons
          ? "Hold the capture button to talk, or press it for a photo."
          : "Tap the microphone to talk.");
  const showPicture = Boolean(state.picture) && !state.listening && !state.busy;
  const ModeIcon = state.phone ? Smartphone : Glasses;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 right-5 z-40 flex max-h-[calc(100dvh-7rem)] w-[min(22rem,calc(100vw-2.5rem))] items-start gap-2 overflow-y-auto rounded-2xl border border-primary/40 bg-background p-3 text-sm shadow-lg print:hidden"
    >
      <ModeIcon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {state.phone ? "Phone mode" : "Glasses mode"}
          {state.display ? " · lens on" : ""}
        </p>
        {state.heard && !state.listening ? (
          <p className="truncate text-xs text-muted-foreground">You said: {state.heard}</p>
        ) : null}
        <p
          className={
            state.phone || showPicture
              ? "whitespace-pre-line text-muted-foreground"
              : "line-clamp-3 text-muted-foreground"
          }
        >
          {status}
        </p>
        {showPicture && state.picture ? (
          <figure className="mt-2">
            <div className="overflow-hidden rounded-lg border border-border bg-[#fbf9f6] [&>svg]:h-auto [&>svg]:w-full">
              <AcupointPicture code={state.picture} />
            </div>
            <figcaption className="mt-1 text-xs text-muted-foreground">
              {state.picture.includes("+") ? "Points to use: " : ""}
              {state.picture.split("+").join(", ")}
            </figcaption>
          </figure>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => void talk()}
        disabled={state.listening || state.busy}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:opacity-50"
        aria-label={state.phone ? "Talk to ZenPaws" : "Talk to ZenPaws through the glasses"}
      >
        {state.listening || state.busy ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Mic className="h-4 w-4" />
        )}
      </button>
      <button
        type="button"
        onClick={() => void turnOff()}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent"
        aria-label={state.phone ? "Turn off phone mode" : "Turn off glasses mode"}
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
