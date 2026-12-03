import type { RecipientRow } from "@/app/(protected)/email/emailComposeConfig";
import { LoaderCircle } from "lucide-react";

export function EmailLivePreview({
  recipientRows,
  previewRecipientIndex,
  onPreviewRecipientChange,
  previewHtml,
  previewError,
  previewLoading,
  subject,
}: {
  recipientRows: RecipientRow[];
  previewRecipientIndex: number;
  onPreviewRecipientChange: (index: number) => void;
  previewHtml: string;
  previewError: string;
  previewLoading: boolean;
  subject: string;
}) {
  return (
    <section className="card overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2">
        <span className="text-sm font-semibold">信件預覽</span>
        {recipientRows.length > 0 && (
          <select
            className="input max-w-64 py-1 text-xs"
            value={Math.min(previewRecipientIndex, recipientRows.length - 1)}
            onChange={(event) => onPreviewRecipientChange(Number(event.target.value))}
            aria-label="選擇預覽收件人"
          >
            {recipientRows.map((row, index) => (
              <option key={`${row.email}-${index}`} value={index}>
                {row.name || row.email || `第 ${index + 1} 列`}
                {row.name && row.email ? `（${row.email}）` : row.userId ? "（平台帳號）" : ""}
              </option>
            ))}
          </select>
        )}
      </div>
      {previewLoading && (
        <p
          className="flex min-h-10 items-center justify-center gap-2 px-4 py-2 text-sm text-[var(--text-muted)]"
          role="status"
          aria-live="polite"
        >
          <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
          {previewHtml ? "正在更新預覽…" : "正在產生預覽…"}
        </p>
      )}
      <div
        className="flex h-[520px] items-center justify-center text-sm text-[var(--text-muted)]"
        aria-busy={previewLoading}
      >
        {previewError ? (
          <p className="px-4 text-center" role="alert">{previewError}</p>
        ) : previewHtml ? (
          <iframe
            title="信件預覽"
            srcDoc={previewHtml}
            sandbox=""
            className="h-full w-full bg-white"
          />
        ) : previewLoading ? (
          <LoaderCircle size={24} className="animate-spin" aria-hidden="true" />
        ) : (
          <p role="status" className="px-4 text-center">
            {subject.trim() ? "目前沒有可預覽內容" : "填寫主旨後即可預覽"}
          </p>
        )}
      </div>
    </section>
  );
}
