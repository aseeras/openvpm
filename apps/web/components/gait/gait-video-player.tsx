"use client";

import { useEffect, useState } from "react";
import { Loader2, Play } from "lucide-react";

/**
 * Plays a stored clinical video. The file is fetched once and played from
 * memory, because Safari's video player needs byte-range responses that the
 * file route does not offer.
 */
export function GaitVideoPlayer({
  fileUrl,
  fileName,
  className,
}: {
  fileUrl: string;
  fileName: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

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
      setSrc(URL.createObjectURL(await response.blob()));
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  if (src) {
    return (
      <video
        controls
        playsInline
        muted
        autoPlay
        src={src}
        aria-label={`Play ${fileName}`}
        className={className ?? "mt-2 w-full max-w-md rounded-lg bg-black"}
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
