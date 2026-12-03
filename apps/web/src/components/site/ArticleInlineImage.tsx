"use client";

import { ImageOff, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export default function ArticleInlineImage({
  src,
  alt,
  width,
  caption,
}: {
  src: string;
  alt: string;
  width?: number;
  caption?: string;
}) {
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
    <figure className="article-markdown-image" aria-busy={status === "loading"}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={src}
        ref={imageRef}
        src={src}
        alt={alt}
        loading="lazy"
        width={width}
        style={{ width: width ? `${width}px` : undefined }}
        onLoad={() => setImageState({ src, status: "loaded" })}
        onError={() => setImageState({ src, status: "error" })}
      />
      {status !== "loaded" && (
        <span className="article-markdown-image-state" role="status">
          {status === "loading" ? (
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          ) : (
            <ImageOff size={15} aria-hidden="true" />
          )}
          <span>{status === "loading" ? "圖片載入中" : "圖片無法顯示"}</span>
        </span>
      )}
      {caption && <figcaption className="article-markdown-image-caption">{caption}</figcaption>}
    </figure>
  );
}
