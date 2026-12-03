"use client";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { toast } from "sonner";
import { announcementsApi } from "@/lib/api";
import type { AnnouncementMediaOut } from "@/lib/types";
import AnimatedFileUpload from "@/components/ui/AnimatedFileUpload";
const AnnouncementMarkdown = dynamic(() => import("./AnnouncementMarkdown"), {
  loading: () => <p role="status">正在載入預覽…</p>,
});

export default function AnnouncementEditor({
  value,
  onChange,
  announcementId,
  media,
  canManageMedia,
  onMediaUploaded,
}: {
  value: string;
  onChange: (value: string) => void;
  announcementId?: string;
  media: AnnouncementMediaOut[];
  canManageMedia: boolean;
  onMediaUploaded?: (media: AnnouncementMediaOut) => void;
}) {
  const [tab, setTab] = useState<"write" | "preview">("write");
  const [imageUrl, setImageUrl] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const [imageWidth, setImageWidth] = useState("720");
  const [showImageTools, setShowImageTools] = useState(false);

  const previewContent = useMemo(() => ({ markdown: value }), [value]);

  const insertImage = (url: string, filename?: string) => {
    const cleanUrl = url.trim();
    if (!cleanUrl) return;
    const alt = (imageAlt.trim() || filename || "公告圖片").replaceAll("|", "");
    const width = Number(imageWidth);
    const size = Number.isFinite(width) && width > 0 ? `|w=${Math.min(width, 1200)}` : "";
    const snippet = `\n\n![${alt}${size}](${cleanUrl})\n\n`;
    onChange(`${value}${snippet}`);
    setImageUrl("");
    setImageAlt("");
  };

  const uploadImage = async (file: File, reportProgress: (progress: number) => void) => {
    if (!announcementId || !canManageMedia) throw new Error("請先儲存公告草稿");
    return announcementsApi.uploadMedia(announcementId, file, reportProgress);
  };

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex w-full min-w-0 gap-1 sm:w-auto">
          {(["write", "preview"] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-pressed={tab === key}
              className={`btn btn-sm min-h-11 flex-1 sm:flex-none ${tab === key
                ? "border-[var(--border-strong)] bg-[var(--primary-dim)] text-[var(--primary-text)]"
                : ""}`}>
              {key === "write" ? "撰寫" : "預覽"}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowImageTools(v => !v)}
          className={`btn btn-sm min-h-11 w-full justify-center sm:w-auto ${showImageTools
            ? "border-[var(--border-strong)] bg-[var(--primary-dim)] text-[var(--primary-text)]"
            : ""}`}
        >
          {showImageTools ? "收合圖片" : "圖片"}
        </button>
      </div>

      {showImageTools && (
        <div className="grid gap-3 border-b border-[var(--border)] bg-[var(--bg-elevated)] p-4 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_110px_auto]">
          <input
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
            className="input min-h-11 w-full"
            placeholder="圖片 URL"
            aria-label="圖片 URL"
          />
          <input
            value={imageWidth}
            onChange={(e) => setImageWidth(e.target.value)}
            className="input min-h-11 w-full"
            inputMode="numeric"
            placeholder="寬度"
            aria-label="圖片寬度"
          />
          <button type="button" className="btn btn-secondary min-h-11 w-full justify-center" onClick={() => insertImage(imageUrl)}>
            插入圖片
          </button>
          <input
            value={imageAlt}
            onChange={(e) => setImageAlt(e.target.value)}
            className="input min-h-11 w-full sm:col-span-2 md:col-span-2"
            placeholder="圖片說明"
            aria-label="圖片說明"
          />
          <div className="min-w-0 sm:col-span-2 md:col-span-3">
            <AnimatedFileUpload
              accept="image/jpeg,image/png,image/gif,image/webp"
              label="拖曳圖片到這裡"
              hint="支援點擊選取或貼上圖片；上傳進度會直接揭露在縮圖上"
              disabled={!announcementId || !canManageMedia}
              onUpload={uploadImage}
              onUploaded={(uploaded) => {
                onMediaUploaded?.(uploaded);
                insertImage(uploaded.url, uploaded.filename);
                toast.success("圖片已插入公告");
              }}
            />
          </div>
          {(!announcementId || !canManageMedia) && (
            <p className="break-words text-xs text-[var(--text-muted)] sm:col-span-2 md:col-span-3">
              儲存公告草稿後，可從編輯頁使用本地上傳。
            </p>
          )}
          {media.length > 0 && (
            <div className="flex min-w-0 gap-2 overflow-x-auto sm:col-span-2 md:col-span-3">
              {media.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => insertImage(item.url, item.filename)}
                  className="min-h-11 max-w-full shrink-0 break-all rounded-md border border-[var(--border)] px-3 py-2 text-left text-xs text-[var(--text-secondary)]">
                  {item.filename}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "write" ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="input min-h-[300px] resize-y rounded-none border-0 bg-[var(--bg-surface)] font-mono text-sm sm:min-h-[430px]"
          placeholder={"支援 Markdown，例如：\n\n## 標題\n\n公告內容...\n\n![圖片說明|w=640](圖片網址)"}
        />
      ) : (
        <div className="min-h-[300px] p-4 sm:min-h-[430px] sm:p-5">
          <AnnouncementMarkdown content={previewContent} />
        </div>
      )}

    </div>
  );
}
