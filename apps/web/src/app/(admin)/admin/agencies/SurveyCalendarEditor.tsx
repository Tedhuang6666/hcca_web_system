"use client";

import { useEffect, useState } from "react";
import { Field, TextInput } from "@/components/site/PublicSiteAdminFields";
import { apiErrorMessage, surveysApi } from "@/lib/api";
import { taipeiDate, taipeiTime } from "@/lib/calendar";
import type { CalendarEventOut } from "@/lib/types";

function taipeiInput(value: string | null | undefined): string {
  return value ? `${taipeiDate(new Date(value))}T${taipeiTime(value)}` : "";
}

export default function SurveyCalendarEditor({ event, onClose, onSaved }: {
  event: CalendarEventOut; onClose: () => void; onSaved: () => void;
}) {
  const [, id, action] = event.id.split(":");
  const field = action === "開放填答" ? "opens_at" : "closes_at";
  const [value, setValue] = useState("");
  const [other, setOther] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    surveysApi.get(id).then((survey) => {
      if (!active) return;
      setValue(taipeiInput(survey[field]));
      setOther(field === "opens_at" ? survey.closes_at : survey.opens_at);
    }).catch((cause) => { if (active) setError(apiErrorMessage(cause, "無法載入問卷")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, field]);
  const save = async (submit: React.FormEvent) => {
    submit.preventDefault(); setError("");
    const moment = new Date(`${value}:00+08:00`);
    if (!Number.isFinite(moment.getTime()) || (other && (field === "opens_at" ? moment >= new Date(other) : moment <= new Date(other)))) {
      setError("開放時間必須早於截止時間。"); return;
    }
    setBusy(true);
    try {
      await surveysApi.update(id, { [field]: moment.toISOString() });
      onSaved();
    } catch (cause) { setError(apiErrorMessage(cause, "無法儲存問卷時間")); }
    finally { setBusy(false); }
  };
  return <form onSubmit={save} aria-label="編輯問卷時間" className="space-y-3 rounded-lg border border-[var(--border)] p-3">
    <h3 className="font-semibold">{event.title}</h3>
    {loading ? <p role="status">載入問卷中…</p> : <Field label={`${action}時間（台北時間）`}><TextInput required type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} /></Field>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <div className="flex gap-2"><button type="submit" className="btn btn-primary" disabled={loading || busy || !value}>儲存</button><button type="button" className="btn btn-secondary" onClick={onClose}>取消</button></div>
  </form>;
}
