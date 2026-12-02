"use client";

import { useState } from "react";
import type { PermissionCodeInfo } from "@/lib/types";

const TEMPLATES = [
  { id: "organization", name: "組織成員管理", codes: ["org:view_members", "org:manage_members"] },
  { id: "documents", name: "公文草稿", codes: ["document:draft", "document:edit"] },
  { id: "agency", name: "組織頁面維護", codes: ["agency:manage"] },
  { id: "activity", name: "活動管理", codes: ["project:manage"], scope: "可管理所有活動" },
  { id: "survey", name: "問卷管理", codes: ["survey:create", "survey:manage"], scope: "問卷管理權限不限單一活動" },
  { id: "orders", name: "商品訂單查閱", codes: ["shop:view_all"], scope: "可查看所有訂單" },
] as const;

export function PermissionTemplates({ selected, onChange, permCodes }: {
  selected: string[];
  onChange: (codes: string[]) => void;
  permCodes: PermissionCodeInfo[];
}) {
  const [id, setId] = useState("");
  const template = TEMPLATES.find((item) => item.id === id);
  const available = new Map(permCodes.map((item) => [item.code, item]));
  const missing = template?.codes.filter((code) => !available.has(code)) ?? [];
  const additions = template?.codes.filter((code) => !selected.includes(code)) ?? [];

  return (
    <div className="mb-4 space-y-3 border-b border-border! pb-4">
      <label className="block text-xs font-semibold text-fg-primary!">
        權限範本
        <select value={id} onChange={(event) => setId(event.target.value)}
          className="mt-1.5 min-h-11 w-full rounded-lg border border-border! bg-surface! px-3 text-sm text-fg-primary!">
          <option value="">選擇範本</option>
          {TEMPLATES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      {template && <div className="space-y-2 text-xs text-fg-secondary!">
        {"scope" in template && <p className="font-semibold text-warning!">{template.scope}</p>}
        <ul className="space-y-1">
          {template.codes.map((code) => <li key={code}>{available.get(code)?.label ?? code}{selected.includes(code) ? "（已選）" : ""}</li>)}
        </ul>
        {missing.length > 0 && <p role="alert">部分權限目前無法使用，請重新載入後再試。</p>}
        <button type="button" disabled={missing.length > 0 || additions.length === 0}
          onClick={() => onChange([...selected, ...additions])}
          className="min-h-11 rounded-lg border border-border-strong! px-3 font-medium text-fg-primary! disabled:cursor-not-allowed disabled:opacity-50">
          加入範本權限
        </button>
      </div>}
    </div>
  );
}
