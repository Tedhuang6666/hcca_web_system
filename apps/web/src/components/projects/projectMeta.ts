import type { ProjectOut, ProjectStepOut } from "@/lib/types";

export const TYPE_META: Record<string, { label: string; hint: string }> = {
  sale: { label: "商品販售", hint: "預購、催繳、班級收款、發放" },
  registration: { label: "活動報名", hint: "報名問卷、繳費通知、活動提醒" },
  recruitment: { label: "幹部招募", hint: "報名、書審、面試、錄取、召集" },
  meeting: { label: "會議", hint: "開會通知、行事曆、會議紀錄" },
  general: { label: "一般事務", hint: "自訂步驟與期限" },
};

export const STATUS_META: Record<string, { label: string; tone: string }> = {
  planning: { label: "籌備中", tone: "text-fg-muted!" },
  active: { label: "進行中", tone: "text-accent-text!" },
  completed: { label: "已完成", tone: "text-success!" },
  canceled: { label: "已取消", tone: "text-fg-muted!" },
};

export const LINK_META: Record<string, string> = {
  product_category: "商品分類",
  survey: "問卷",
  announcement: "公告",
  document: "公文",
  budget_node: "預算",
  email_message: "寄出的信",
  agency_entry: "行事曆",
  calendar_topic: "行事曆",
  calendar_feed: "內部行事曆",
};

/** 手動勾選或依連結資料判定完成都算完成。 */
export function stepDone(step: Pick<ProjectStepOut, "done_at" | "auto_done">): boolean {
  return Boolean(step.done_at || step.auto_done);
}

/** 「3 天後」「明天 14:00」「已過 2 天」這類人看得懂的時間。 */
export function relativeTime(value: string | null | undefined, now = new Date()): string {
  if (!value) return "";
  const at = new Date(value);
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  const time = at.toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Taipei" });
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `明天 ${time}`;
  if (days === -1) return `昨天 ${time}`;
  return days > 0 ? `${days} 天後` : `已過 ${-days} 天`;
}

function startOfDay(value: Date): number {
  const taipei = new Date(value.getTime() + 8 * 3_600_000);
  return Date.UTC(taipei.getUTCFullYear(), taipei.getUTCMonth(), taipei.getUTCDate());
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "";
  return new Date(value).toLocaleString("zh-TW", {
    month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit",
    hour12: false, timeZone: "Asia/Taipei",
  });
}

export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Taipei" });
}

/** datetime-local 欄位值（台北時間）與 ISO 互轉。 */
export function toLocalInput(value: string | null | undefined): string {
  if (!value) return "";
  const taipei = new Date(new Date(value).getTime() + 8 * 3_600_000);
  return taipei.toISOString().slice(0, 16);
}

export function fromLocalInput(value: string): string | null {
  return value ? new Date(`${value}:00+08:00`).toISOString() : null;
}

/** 名稱互相包含即視為同一個活動的資料，用於「建議連結」。 */
export function nameMatches(projectTitle: string, candidate: string): boolean {
  const normalize = (text: string) => text.replace(/[\s\-_｜|：:（）()【】「」]/g, "").toLowerCase();
  const a = normalize(projectTitle);
  const b = normalize(candidate);
  if (a.length < 2 || b.length < 2) return false;
  return a.includes(b) || b.includes(a);
}

export function linkedIds(project: ProjectOut, targetType: string): Set<string> {
  return new Set(project.links.filter(link => link.target_type === targetType).map(link => link.target_id));
}
