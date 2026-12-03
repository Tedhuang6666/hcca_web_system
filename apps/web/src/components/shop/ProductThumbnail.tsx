"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { uploadUrl } from "@/lib/config";
import ShopImage from "./ShopImage";

export default function ProductThumbnail({ url, size = 44, alt = "" }: {
  url: string | null | undefined;
  size?: number;
  alt?: string;
}) {
  const src = uploadUrl(url);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return (
      <div
        className="flex shrink-0 items-center justify-center rounded-lg"
        style={{
          width: size,
          height: size,
          background: "var(--bg-elevated)",
          border: "1px solid var(--border)",
        }}
        aria-hidden="true"
      >
        <svg
          width={size * 0.4}
          height={size * 0.4}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          style={{ color: "var(--text-disabled)" }}
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="9" cy="9" r="2" />
          <path d="m21 15-3.6-3.6a2 2 0 0 0-2.8 0L6 21" />
        </svg>
      </div>
    );
  }

  const loading = loadedSrc !== src;
  return (
    <div
      className="relative shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)]"
      style={{ width: size, height: size }}
      aria-busy={loading}
    >
      <ShopImage
        src={src}
        alt={alt}
        width={size}
        height={size}
        sizes={`${size}px`}
        loading="lazy"
        className={`h-full w-full object-cover ${loading ? "invisible" : ""}`}
        onLoad={() => setLoadedSrc(src)}
        onError={() => setFailedSrc(src)}
      />
      {loading && (
        <span
          role="status"
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-[var(--text-muted)]"
        >
          <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          <span className="sr-only">商品圖片載入中</span>
        </span>
      )}
    </div>
  );
}
