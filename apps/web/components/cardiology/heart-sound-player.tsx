"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Play } from "lucide-react";

/**
 * Plays a stored heart or lung sound. The file is fetched once and played
 * from memory, so playback works in every browser (Safari's media player
 * needs byte-range responses that the file route does not offer).
 */
export function HeartSoundPlayer({
  fileUrl,
  fileName,
}: {
  fileUrl: string;
  fileName: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    return () => {
      if (src) URL.revokeObjectURL(src);
    };
  }, [src]);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const response = await fetch(fileUrl, { credentials: "same-origin" });
      if (!response.ok) throw new Error("load failed");
      const blob = await response.blob();
      setSrc(URL.createObjectURL(blob));
      requestAnimationFrame(() => void audioRef.current?.play().catch(() => {}));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  if (src) {
    return (
      <audio
        ref={audioRef}
        controls
        src={src}
        aria-label={`Play ${fileName}`}
        className="h-8 w-full max-w-xs"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={() => void load()}
      disabled={loading}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:underline disabled:opacity-60"
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <Play className="h-3.5 w-3.5" />
      )}
      {error ? "Retry play" : "Play"}
    </button>
  );
}
