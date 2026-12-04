"use client";

import Image from "next/image";
import { ImageOff, Loader2 } from "lucide-react";
import { useState } from "react";

export default function PublicEmblemImage({
  src,
  alt,
  width,
  height,
  sizes,
  priority,
  optimized,
  className,
}: {
  src: string;
  alt: string;
  width: number;
  height: number;
  sizes: string;
  priority: boolean;
  optimized: boolean;
  className?: string;
}) {
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = imageState?.src === src ? imageState.status : "loading";
  const markLoaded = () => setImageState({ src, status: "loaded" });
  const markFailed = () => setImageState({ src, status: "error" });

  return (
    <span className="public-emblem-frame" aria-busy={status === "loading"}>
      {optimized ? (
        <Image
          key={src}
          src={src}
          alt={status === "loaded" ? alt : ""}
          width={width}
          height={height}
          sizes={sizes}
          priority={priority}
          fetchPriority={priority ? "high" : "auto"}
          className={className}
          onLoad={markLoaded}
          onError={markFailed}
        />
      ) : (
        // 後台允許貼上任意圖片網址；未列入 Next Image 白名單時仍維持相容性。
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          src={src}
          alt={status === "loaded" ? alt : ""}
          width={width}
          height={height}
          loading={priority ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={priority ? "high" : "auto"}
          className={className}
          onLoad={markLoaded}
          onError={markFailed}
        />
      )}
      {status === "loading" && (
        <span className="public-emblem-image-state" role="status">
          <Loader2 size={15} className="animate-spin" aria-hidden="true" />
          <span className="sr-only">網站會徽載入中</span>
        </span>
      )}
      {status === "error" && (
        <span className="public-emblem-image-state" role="alert">
          <ImageOff size={15} aria-hidden="true" />
          <span className="sr-only">{alt || "網站會徽"}無法載入</span>
        </span>
      )}
    </span>
  );
}
