import type { PetitionCaseOut } from "@/lib/types";
import { PetitionStatusBadge } from "@/components/ui/StatusBadge";

export function PetitionConfidentialBlocked({ item }: { item: PetitionCaseOut }) {
  return (
    <section
      className="space-y-4 rounded-lg border border-[var(--warning-border)] bg-[var(--warning-dim)] p-4 sm:p-5"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="wrap-anywhere text-sm text-[var(--text-muted)]">案件 #{item.case_number}</p>
          <h2 className="mt-1 break-words text-lg font-semibold text-[var(--text-primary)]">
            此案件已被設為密件
          </h2>
        </div>
        <div className="self-start">
          <PetitionStatusBadge status={item.status} />
        </div>
      </div>
      <p className="break-words text-sm leading-6 text-[var(--text-secondary)]">
        你可以確認此案件存在，但目前沒有查看案件內容的權限。
      </p>
      <div className="space-y-1 rounded-lg border border-[var(--warning-border)] bg-[var(--bg-surface)] p-4">
        <p className="text-xs font-medium text-[var(--warning)]">設為密件的原因</p>
        <p className="break-words whitespace-pre-wrap text-sm leading-6 text-[var(--text-primary)]">
          {item.confidential_reason || "未提供密件原因。"}
        </p>
      </div>
      <p className="text-xs text-[var(--text-muted)]">
        完整內容僅陳情人本人、該案指派承辦人與網站擁有者可查看。
      </p>
    </section>
  );
}
