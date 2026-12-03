"use client";

import { useState } from "react";
import { ImageOff, Loader2 } from "lucide-react";
import Image from "next/image";
import { uploadUrl } from "@/lib/config";

type SafeImagePreviewProps = {
  url: string;
  alt: string;
  className: string;
  height: number;
};

export default function SafeImagePreview({
  url,
  alt,
  className,
  height,
}: SafeImagePreviewProps) {
  const src = uploadUrl(url);
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);

  if (!src) return null;

  const status = imageState?.src === src ? imageState.status : "loading";
  const imageUnavailable = status !== "loaded";

  return (
    <div
      className="relative inline-flex max-w-full overflow-hidden rounded-lg"
      aria-busy={status === "loading"}
    >
      <Image
        src={src}
        alt={imageUnavailable ? "" : alt}
        width={640}
        height={height}
        unoptimized
        onLoad={() => setImageState({ src, status: "loaded" })}
        onError={() => setImageState({ src, status: "error" })}
        className={`${className} max-w-full ${imageUnavailable ? "invisible" : ""}`}
      />
      {status === "loading" && (
        <span
          role="status"
          className="absolute inset-0 flex items-center justify-center gap-2 bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-secondary)]"
        >
          <Loader2 size={16} className="shrink-0 animate-spin" aria-hidden="true" />
          圖片載入中
        </span>
      )}
      {status === "error" && (
        <span
          role="status"
          aria-live="polite"
          className="absolute inset-0 flex items-center justify-center gap-2 bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-secondary)]"
        >
          <ImageOff size={16} className="shrink-0 text-[var(--danger)]" aria-hidden="true" />
          圖片載入失敗
        </span>
      )}
    </div>
  );
}
