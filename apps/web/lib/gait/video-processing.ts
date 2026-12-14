"use client";

import { GAIT_CLIP_SECONDS, GAIT_MAX_FRAMES } from "./pt-plan-shared";

/**
 * Browser-side work on a gait video, so the server never has to decode
 * video: take evenly spaced still frames for the AI, and make a smaller copy
 * of the first 30 seconds to keep on the chart (phone videos are often
 * 50-200 MB). Sound is dropped; only the dog's movement matters and the
 * room's conversation stays private.
 */

export interface GaitFrame {
  seconds: number;
  /** JPEG bytes, base64 without the data: prefix. */
  jpegBase64: string;
  /** For showing the frame strip on the page. */
  dataUrl: string;
}

const FRAME_MAX_EDGE = 768;
const FRAME_QUALITY = 0.78;
const COPY_MAX_EDGE = 720;
const SEEK_TIMEOUT_MS = 8000;

function waitFor(
  video: HTMLVideoElement,
  event: keyof HTMLMediaElementEventMap,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error(`Video ${event} timed out`));
    }, timeoutMs);
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("This video could not be read on this device."));
    };
    function cleanup() {
      window.clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener("error", onError);
    }
    video.addEventListener(event, onEvent, { once: true });
    video.addEventListener("error", onError, { once: true });
  });
}

/** Loads a video file or blob into a hidden, muted player. */
export async function openVideo(source: Blob): Promise<{
  video: HTMLVideoElement;
  url: string;
  duration: number;
  close: () => void;
}> {
  const url = URL.createObjectURL(source);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.preload = "auto";
  video.src = url;
  const close = () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  };
  try {
    if (video.readyState < 1) await waitFor(video, "loadedmetadata", 15_000);
    if (video.readyState < 2) await waitFor(video, "loadeddata", 15_000).catch(() => {});
    // Some browsers (iOS Safari) only paint seeked frames after one play.
    try {
      await video.play();
      video.pause();
    } catch {
      // Autoplay refused; seeking usually still works.
    }
  } catch (error) {
    close();
    throw error;
  }
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  if (!duration || !video.videoWidth) {
    close();
    throw new Error("This video has no picture or length. Record it again.");
  }
  return { video, url, duration, close };
}

function scaledSize(video: HTMLVideoElement, maxEdge: number) {
  const longest = Math.max(video.videoWidth, video.videoHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  // Even sizes keep video encoders happy.
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(video.videoWidth), height: even(video.videoHeight) };
}

async function seek(video: HTMLVideoElement, seconds: number): Promise<void> {
  if (Math.abs(video.currentTime - seconds) < 0.01) return;
  const done = waitFor(video, "seeked", SEEK_TIMEOUT_MS);
  video.currentTime = seconds;
  await done;
}

/** The part of the video that is used: the first 30 seconds. */
export function usedSeconds(duration: number): number {
  return Math.min(duration, GAIT_CLIP_SECONDS);
}

/** Evenly spaced still frames across the used part of the video. */
export async function extractGaitFrames(
  video: HTMLVideoElement,
  duration: number,
  onProgress?: (done: number, total: number) => void,
): Promise<GaitFrame[]> {
  const span = usedSeconds(duration);
  const count = Math.max(1, Math.min(GAIT_MAX_FRAMES, Math.floor(span / 0.5)));
  const { width, height } = scaledSize(video, FRAME_MAX_EDGE);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot read video frames.");

  const frames: GaitFrame[] = [];
  for (let index = 0; index < count; index += 1) {
    // Centre of each equal slice, never the very last instant.
    const seconds = Math.min(span - 0.05, ((index + 0.5) * span) / count);
    await seek(video, Math.max(0, seconds));
    context.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", FRAME_QUALITY);
    frames.push({
      seconds: Math.round(seconds * 10) / 10,
      dataUrl,
      jpegBase64: dataUrl.slice(dataUrl.indexOf(",") + 1),
    });
    onProgress?.(index + 1, count);
  }
  return frames;
}

const RECORDER_TYPES = [
  "video/mp4;codecs=avc1",
  "video/mp4",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
];

export function canMakeVideoCopy(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof HTMLCanvasElement.prototype.captureStream === "function" &&
    RECORDER_TYPES.some((type) => MediaRecorder.isTypeSupported(type))
  );
}

/**
 * Re-records the first 30 seconds at up to 720p without sound, sized to fit
 * `maxBytes`. Runs in real time (a 30-second clip takes about 30 seconds).
 */
export async function makeSmallVideoCopy(
  video: HTMLVideoElement,
  duration: number,
  maxBytes: number,
  onProgress?: (seconds: number, total: number) => void,
): Promise<{ blob: Blob; mimeType: string; extension: string }> {
  const span = usedSeconds(duration);
  const mimeType = RECORDER_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error("This browser cannot make a video copy.");
  // Leave room for container overhead; never above 2.5 Mbit/s.
  const bitsPerSecond = Math.round(
    Math.max(400_000, Math.min(2_500_000, (maxBytes * 8 * 0.8) / Math.max(span, 1))),
  );
  const { width, height } = scaledSize(video, COPY_MAX_EDGE);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot make a video copy.");

  await seek(video, 0);
  context.drawImage(video, 0, 0, width, height);
  const stream = canvas.captureStream(30);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: bitsPerSecond,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });

  let raf = 0;
  const draw = () => {
    context.drawImage(video, 0, 0, width, height);
    onProgress?.(Math.min(video.currentTime, span), span);
    if (video.currentTime >= span || video.ended) {
      finish();
      return;
    }
    raf = requestAnimationFrame(draw);
  };
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    video.pause();
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((track) => track.stop());
  };
  video.addEventListener("ended", finish, { once: true });

  recorder.start(1000);
  try {
    await video.play();
  } catch {
    finish();
    throw new Error("The video would not play to make a copy.");
  }
  raf = requestAnimationFrame(draw);
  // Safety stop in case the player stalls.
  const guard = window.setTimeout(finish, (span + 15) * 1000);
  await stopped;
  window.clearTimeout(guard);

  const baseType = mimeType.split(";")[0]!;
  const blob = new Blob(chunks, { type: baseType });
  if (blob.size === 0) throw new Error("The video copy came out empty.");
  return { blob, mimeType: baseType, extension: baseType === "video/mp4" ? "mp4" : "webm" };
}
