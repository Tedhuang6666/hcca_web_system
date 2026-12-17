import { useState } from "react";
import Image from "next/image";
import { ImageOff, LoaderCircle } from "lucide-react";
import { uploadUrl } from "@/lib/config";

type Props = {
  src: string;
  width: number;
  height: number;
  frameClassName: string;
  imageClassName: string;
  loadingLabel: string;
  failureLabel: string;
  sizes: string;
  showStatusText: boolean;
};

export function PartnerDetailImage({
  src,
  width,
  height,
  frameClassName,
  imageClassName,
  loadingLabel,
  failureLabel,
  sizes,
  showStatusText,
}: Props) {
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = imageState?.src === src ? imageState.status : "loading";

  return (
    <div
      className={["relative shrink-0 overflow-hidden bg-elevated!", frameClassName].join(" ")}
      aria-busy={status === "loading"}
    >
      <Image
        src={uploadUrl(src)}
        alt=""
        width={width}
        height={height}
        unoptimized
        sizes={sizes}
        onLoad={() => setImageState({ src, status: "loaded" })}
        onError={() => setImageState({ src, status: "error" })}
        className={[imageClassName, status === "loaded" ? "" : "invisible"].join(" ")}
      />
      {status !== "loaded" && (
        <span
          role="status"
          aria-live="polite"
          className="absolute inset-0 flex items-center justify-center gap-2 text-fg-muted!"
        >
          {status === "loading"
            ? <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
            : <ImageOff size={18} aria-hidden="true" />}
          {showStatusText ? (
            <span className="text-xs">{status === "loading" ? loadingLabel : failureLabel}</span>
          ) : (
            <span className="sr-only">{status === "loading" ? loadingLabel : failureLabel}</span>
          )}
        </span>
      )}
    </div>
  );
}
