"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ExternalLink, ImageOff, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { API_BASE } from "@/lib/config";
import remarkBreaks from "@/lib/remarkBreaks";
import { markdownFromContent } from "./announcementContent";

function parseImageMeta(alt: string | undefined): {
  alt: string;
  width?: number;
  height?: number;
} {
  const raw = alt ?? "";
  const [label, ...parts] = raw.split("|").map((part) => part.trim());
  const meta = parts.join("|");
  const width = meta.match(/(?:^|[,; ])w=(\d{2,4})(?:px)?/i)?.[1];
  const height = meta.match(/(?:^|[,; ])h=(\d{2,4})(?:px)?/i)?.[1];
  return {
    alt: label,
    width: width ? Number(width) : undefined,
    height: height ? Number(height) : undefined,
  };
}

function AnnouncementImage({
  src,
  alt,
  width,
  height,
}: {
  src: string;
  alt: string;
  width?: number;
  height?: number;
}) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [imageState, setImageState] = useState<{
    src: string;
    status: "loaded" | "error";
  } | null>(null);
  const status = !src ? "error" : imageState?.src === src ? imageState.status : "loading";

  useEffect(() => {
    const image = imageRef.current;
    if (!src || !image?.complete) return;
    setImageState({ src, status: image.naturalWidth > 0 ? "loaded" : "error" });
  }, [src]);

  return (
    <span className="announcement-markdown-image" aria-busy={status === "loading"}>
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src}
          ref={imageRef}
          src={src}
          alt={status === "loaded" ? alt : ""}
          width={width}
          height={height}
          loading="lazy"
          decoding="async"
          onLoad={() => setImageState({ src, status: "loaded" })}
          onError={() => setImageState({ src, status: "error" })}
        />
      )}
      {status !== "loaded" && (
        <span
          className="announcement-markdown-image-state"
          role={status === "loading" ? "status" : "alert"}
        >
          {status === "loading" ? (
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
          ) : (
            <ImageOff size={16} aria-hidden="true" />
          )}
          <span>{status === "loading" ? "圖片載入中" : "圖片無法顯示"}</span>
          <span className="sr-only">：{alt}</span>
        </span>
      )}
    </span>
  );
}

export default function AnnouncementMarkdown({
  content,
  className = "",
}: {
  content: Record<string, unknown> | null | undefined;
  className?: string;
}) {
  const markdown = markdownFromContent(content);

  return (
    <div className={`announcement-markdown ${className}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
              <ExternalLink size={13} aria-hidden="true" className="ml-1 inline-block align-[-0.15em]" />
              <span className="sr-only">（另開分頁）</span>
            </a>
          ),
          img: ({ src, alt }) => {
            const meta = parseImageMeta(alt);
            const rawSrc = typeof src === "string" ? src : "";
            const resolvedSrc = rawSrc.startsWith("/uploads/") ? `${API_BASE}${rawSrc}` : rawSrc;
            return (
              <AnnouncementImage
                key={resolvedSrc}
                src={resolvedSrc}
                alt={meta.alt}
                width={meta.width}
                height={meta.height}
              />
            );
          },
        }}>
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
