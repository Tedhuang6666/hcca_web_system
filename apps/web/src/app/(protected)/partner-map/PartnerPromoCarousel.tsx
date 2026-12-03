"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, LoaderCircle } from "lucide-react";
import { apiUrl } from "@/lib/config";

export type PartnerPromoImage = {
  id: string;
  image_url: string;
  filename?: string | null;
  sort_order?: number;
};

export default function PartnerPromoCarousel({
  images,
  businessName,
}: {
  images: PartnerPromoImage[];
  businessName: string;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [imageStatus, setImageStatus] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    updatePreference();
    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    setActiveIndex((current) => (images.length ? current % images.length : 0));
  }, [images.length]);

  const move = useCallback((delta: number) => {
    setActiveIndex((current) => {
      if (images.length <= 1) return 0;
      return (current + delta + images.length) % images.length;
    });
  }, [images.length]);

  useEffect(() => {
    if (images.length <= 1 || isPaused || prefersReducedMotion) return;
    const timer = window.setInterval(() => move(1), 5000);
    return () => window.clearInterval(timer);
  }, [images.length, isPaused, move, prefersReducedMotion]);

  if (!images.length) return null;
  const safeActiveIndex = activeIndex % images.length;
  const activeImage = images[safeActiveIndex];
  const activeImageSrc = apiUrl(activeImage.image_url);
  const activeImageStatus = imageStatus?.src === activeImageSrc ? imageStatus.status : "loading";
  const imageUnavailable = activeImageStatus !== "loaded";

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    touchStartX.current = event.changedTouches[0]?.clientX ?? null;
    setIsPaused(true);
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const startX = touchStartX.current;
    touchStartX.current = null;
    setIsPaused(false);
    if (startX === null) return;
    const endX = event.changedTouches[0]?.clientX;
    if (endX === undefined) return;
    const distance = endX - startX;
    if (Math.abs(distance) < 40) return;
    move(distance < 0 ? 1 : -1);
  };

  return (
    <section aria-label={`${businessName} 宣傳圖`}>
      <div
        className="relative touch-pan-y overflow-hidden rounded-lg border border-border! bg-elevated!"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onFocus={() => setIsPaused(true)}
        onBlur={() => setIsPaused(false)}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <a
          href={activeImageSrc}
          target="_blank"
          rel="noreferrer"
          aria-label={`開啟${businessName}宣傳圖 ${safeActiveIndex + 1}（另開分頁）`}
          className="relative block"
          aria-busy={activeImageStatus === "loading"}
        >
          <Image
            key={activeImage.id}
            src={activeImageSrc}
            alt={imageUnavailable ? "" : `${businessName} 宣傳圖 ${safeActiveIndex + 1}`}
            width={640}
            height={420}
            unoptimized
            loading="lazy"
            sizes="(min-width: 640px) 384px, calc(100vw - 2rem)"
            onLoad={() => setImageStatus({ src: activeImageSrc, status: "loaded" })}
            onError={() => setImageStatus({ src: activeImageSrc, status: "error" })}
            className={`h-52 w-full object-contain sm:h-64 ${imageUnavailable ? "invisible" : ""}`}
          />
          {imageUnavailable && (
            <span
              role="status"
              aria-live="polite"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-elevated! px-3 py-2 text-center text-xs text-fg-muted!"
            >
              {activeImageStatus === "loading" ? (
                <LoaderCircle size={20} className="animate-spin" aria-hidden="true" />
              ) : (
                <ImageOff size={20} className="text-danger!" aria-hidden="true" />
              )}
              {activeImageStatus === "loading" ? "宣傳圖載入中" : "宣傳圖載入失敗"}
            </span>
          )}
          <ExternalLink
            aria-hidden="true"
            size={15}
            className="absolute right-2 top-2 rounded bg-elevated! p-0.5 text-fg-primary!"
          />
        </a>
        {images.length > 1 && (
          <>
            <button
              type="button"
              className="absolute left-2 top-1/2 flex h-11 min-h-[44px] w-11 min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full border bg-black/55 text-white transition-colors hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2"
              onClick={() => move(-1)}
              aria-label="上一張宣傳圖"
            >
              <ChevronLeft size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="absolute right-2 top-1/2 flex h-11 min-h-[44px] w-11 min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full border bg-black/55 text-white transition-colors hover:bg-black/75 focus-visible:outline-2 focus-visible:outline-offset-2"
              onClick={() => move(1)}
              aria-label="下一張宣傳圖"
            >
              <ChevronRight size={20} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
      {images.length > 1 && (
        <div className="mt-2 flex items-center justify-center gap-1.5" role="tablist" aria-label="宣傳圖分頁">
          {images.map((image, index) => (
            <button
              key={image.id}
              type="button"
              role="tab"
              aria-selected={index === safeActiveIndex}
              aria-label={`第 ${index + 1} 張宣傳圖`}
              onClick={() => setActiveIndex(index)}
              className="flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span
                className={`h-2 w-2 rounded-full transition-colors ${index === safeActiveIndex ? "bg-accent" : "bg-border-strong"}`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
