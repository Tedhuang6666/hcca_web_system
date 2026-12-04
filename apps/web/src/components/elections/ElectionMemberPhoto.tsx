"use client";

import { ImageOff, LoaderCircle } from "lucide-react";
import { useState } from "react";

import { uploadUrl } from "@/lib/config";

export default function ElectionMemberPhoto({
  src,
  name,
  className,
  iconSize = 14,
}: {
  src: string;
  name: string;
  className: string;
  iconSize?: number;
}) {
  const imageSrc = uploadUrl(src);
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = !imageSrc
    ? "error"
    : imageState?.src === imageSrc ? imageState.status : "loading";

  return (
    <span
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full border border-border! bg-elevated! ${className}`}
      aria-busy={status === "loading"}
    >
      {imageSrc && (
        // Candidate photos use uploaded runtime storage URLs.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageSrc}
          alt={status === "loaded" ? name : ""}
          onLoad={() => setImageState({ src: imageSrc, status: "loaded" })}
          onError={() => setImageState({ src: imageSrc, status: "error" })}
          className={`absolute inset-0 h-full w-full object-cover ${status === "loaded" ? "" : "invisible"}`}
        />
      )}
      {status !== "loaded" && (
        <span
          role="status"
          aria-live="polite"
          className="absolute inset-0 grid place-items-center text-fg-muted!"
        >
          {status === "loading"
            ? <LoaderCircle size={iconSize} className="animate-spin" aria-hidden="true" />
            : <ImageOff size={iconSize} aria-hidden="true" />}
          <span className="sr-only">
            {status === "loading" ? `正在載入${name}照片` : `${name}照片無法載入`}
          </span>
        </span>
      )}
    </span>
  );
}
