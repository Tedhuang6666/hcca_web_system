import { getSystemInfoMarkdown } from "./systemInfoMarkdown";
import type { PublicSiteSettingsOut } from "./types";

export function parseJsonObject(value: string, label: string): Record<string, unknown> {
  if (!value.trim()) return {};
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} 必須是 JSON object`);
  }
  return parsed as Record<string, unknown>;
}

export function toLocalDateTimeInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 16);
}

export function toIsoDateTime(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function normalizeSettingsForEditor(settings: PublicSiteSettingsOut): PublicSiteSettingsOut {
  return { ...settings, system_info_md: getSystemInfoMarkdown(settings) };
}

/** 各分頁只儲存自己的欄位；回填伺服器結果時保留其他分頁尚未儲存的修改。 */
export function mergeSavedSettings(
  current: PublicSiteSettingsOut,
  saved: PublicSiteSettingsOut,
  keys: string[],
): PublicSiteSettingsOut {
  const normalized = normalizeSettingsForEditor(saved);
  const merged: Record<string, unknown> = { ...current };
  for (const key of keys) merged[key] = normalized[key as keyof PublicSiteSettingsOut];
  return merged as PublicSiteSettingsOut;
}
