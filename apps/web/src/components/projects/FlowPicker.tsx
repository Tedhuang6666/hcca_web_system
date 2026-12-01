"use client";

import { useEffect, useState } from "react";
import { apiErrorMessage, projectsApi } from "@/lib/api";
import type { ProjectTemplateOut } from "@/lib/types";

export type FlowChoice = { flow: string; anchor: string };

/** 關鍵日加減天數後的「12/19（六）」，跨日顯示起訖。 */
export function flowDate(anchor: string, offset: number, days: number): string {
  const day = (shift: number) => {
    const at = new Date(`${anchor}T12:00:00+08:00`);
    at.setUTCDate(at.getUTCDate() + shift);
    return at.toLocaleDateString("zh-TW", { month: "numeric", day: "numeric", weekday: "narrow", timeZone: "Asia/Taipei" });
  };
  return days > 1 ? `${day(offset)}–${day(offset + days - 1)}` : day(offset);
}

export function useFlows() {
  const [flows, setFlows] = useState<ProjectTemplateOut[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    projectsApi.templates().then(setFlows).catch(cause => setError(apiErrorMessage(cause, "無法載入流程範本")));
  }, []);
  return { flows, error };
}

export default function FlowPicker({ flows, value, onChange }: {
  flows: ProjectTemplateOut[]; value: FlowChoice; onChange: (value: FlowChoice) => void;
}) {
  const selected = flows.find(flow => flow.key === value.flow);
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-fg-primary!">流程</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {flows.map(flow => (
            <label key={flow.key}
              className={`flex min-h-11 cursor-pointer flex-col rounded-lg border px-3 py-2 ${value.flow === flow.key ? "border-[var(--primary)] bg-accent-soft!" : "border-border!"}`}>
              <span className="flex items-center gap-2 text-sm font-medium text-fg-primary!">
                <input type="radio" name="project-flow" value={flow.key} checked={value.flow === flow.key}
                  onChange={() => onChange({ ...value, flow: flow.key })} />
                {flow.label}
              </span>
              <span className="mt-0.5 pl-6 text-xs text-fg-muted!">{flow.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {selected && (
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span className="font-medium text-fg-primary!">{selected.anchor_label}</span>
            <input type="date" className="input min-h-11 w-full sm:w-56" value={value.anchor}
              onChange={event => onChange({ ...value, anchor: event.target.value })} />
          </label>
          {value.anchor && (
            <ol aria-label="排出的時程" className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
              {selected.milestones.map(item => (
                <li key={item.label} className="flex gap-3">
                  <span className="w-32 shrink-0 tabular-nums text-fg-muted!">{flowDate(value.anchor, item.offset_days, item.days)}</span>
                  <span className="text-fg-primary!">{item.label}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
