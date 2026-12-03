"use client";

import Image from "next/image";
import { ImageOff, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

type ArticleCoverImageProps = {
  src: string;
  alt: string;
  className: string;
  sizes: string;
  priority?: boolean;
};

export default function ArticleCoverImage({
  src,
  alt,
  className,
  sizes,
  priority = false,
}: ArticleCoverImageProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = imageState?.src === src ? imageState.status : "loading";

  useEffect(() => {
    const image = imageRef.current;
    if (!image?.complete) return;
    setImageState({ src, status: image.naturalWidth > 0 ? "loaded" : "error" });
  }, [src]);

  return (
    <div className={className} aria-busy={status === "loading"}>
      <Image
        key={src}
        ref={imageRef}
        src={src}
        alt={status === "loaded" ? alt : ""}
        fill
        unoptimized
        priority={priority}
        sizes={sizes}
        onLoad={() => setImageState({ src, status: "loaded" })}
        onError={() => setImageState({ src, status: "error" })}
        className={status === "loaded" ? "" : "invisible"}
      />
      {status !== "loaded" && (
        <span className="public-article-cover-state" role="status">
          {status === "loading" ? (
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
          ) : (
            <ImageOff size={18} aria-hidden="true" />
          )}
          <span>{status === "loading" ? "封面圖片載入中" : "封面圖片無法顯示"}</span>
        </span>
      )}
    </div>
  );
}
