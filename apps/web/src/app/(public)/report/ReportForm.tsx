"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Send } from "lucide-react";

import { apiErrorMessage, securityReportsApi } from "@/lib/api";
import type {
  SecurityReportFormOut,
  SecurityReportKind,
  SecurityReportOptionOut,
  SecurityReportOut,
  SecurityReportSeverity,
} from "@/lib/types";

const FALLBACK_KINDS: SecurityReportOptionOut[] = [
  { value: "vulnerability", label: "安全漏洞" },
  { value: "bug", label: "功能錯誤" },
  { value: "other", label: "其他問題" },
];

const FALLBACK_SEVERITIES: SecurityReportOptionOut[] = [
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
  { value: "critical", label: "重大" },
];

const EMPTY_FORM = {
  kind: "bug" as SecurityReportKind,
  severity: "medium" as SecurityReportSeverity,
  title: "",
  description: "",
  steps_to_reproduce: "",
  page_url: "",
  contact_name: "",
  contact_email: "",
};

function optional(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export default function ReportForm() {
  const [options, setOptions] = useState<SecurityReportFormOut>({
    kinds: FALLBACK_KINDS,
    severities: FALLBACK_SEVERITIES,
  });
  const [values, setValues] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState<SecurityReportOut | null>(null);

  useEffect(() => {
    let cancelled = false;
    securityReportsApi
      .form()
      .then((data) => {
        if (!cancelled) setOptions(data);
      })
      .catch(() => {
        // 表單選項載入失敗時沿用內建選項，仍可送出回報。
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function update<K extends keyof typeof values>(key: K, value: (typeof values)[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const report = await securityReportsApi.submit({
        kind: values.kind,
        severity: values.severity,
        title: values.title.trim(),
        description: values.description.trim(),
        steps_to_reproduce: optional(values.steps_to_reproduce),
        page_url: optional(values.page_url),
        contact_name: optional(values.contact_name),
        contact_email: optional(values.contact_email),
      });
      setSubmitted(report);
      setValues(EMPTY_FORM);
    } catch (err) {
      setError(apiErrorMessage(err, "送出失敗，請稍後再試"));
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <section className="card p-6 sm:p-8" aria-live="polite">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 shrink-0 text-[var(--success)]" size={22} aria-hidden />
          <div>
            <h2 className="text-lg font-semibold">已收到回報</h2>
            <p className="mt-2 text-sm leading-7 text-[var(--text-secondary)]">
              回報編號 <strong className="font-mono">{submitted.reference_code}</strong>
              ，資訊幹部會盡快處理。
            </p>
            <button
              type="button"
              className="btn btn-secondary mt-4"
              onClick={() => setSubmitted(null)}
            >
              再回報一筆
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <form className="card space-y-5 p-6 sm:p-8" onSubmit={handleSubmit}>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">問題類型</span>
          <select
            className="input w-full"
            value={values.kind}
            onChange={(event) => update("kind", event.target.value as SecurityReportKind)}
            disabled={submitting}
          >
            {options.kinds.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          <span className="mb-1 block font-medium">嚴重程度</span>
          <select
            className="input w-full"
            value={values.severity}
            onChange={(event) =>
              update("severity", event.target.value as SecurityReportSeverity)
            }
            disabled={submitting}
          >
            {options.severities.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">標題</span>
        <input
          className="input w-full"
          value={values.title}
          onChange={(event) => update("title", event.target.value)}
          maxLength={200}
          required
          disabled={submitting}
        />
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">問題描述</span>
        <textarea
          className="input w-full min-h-32"
          value={values.description}
          onChange={(event) => update("description", event.target.value)}
          minLength={10}
          maxLength={5000}
          required
          disabled={submitting}
        />
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">重現步驟（選填）</span>
        <textarea
          className="input w-full min-h-24"
          value={values.steps_to_reproduce}
          onChange={(event) => update("steps_to_reproduce", event.target.value)}
          maxLength={5000}
          disabled={submitting}
        />
      </label>

      <label className="block text-sm">
        <span className="mb-1 block font-medium">發生頁面（選填）</span>
        <input
          className="input w-full"
          value={values.page_url}
          onChange={(event) => update("page_url", event.target.value)}
          maxLength={500}
          placeholder="https://..."
          disabled={submitting}
        />
      </label>

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">聯絡名稱（選填）</span>
          <input
            className="input w-full"
            value={values.contact_name}
            onChange={(event) => update("contact_name", event.target.value)}
            maxLength={100}
            disabled={submitting}
          />
        </label>

        <label className="block text-sm">
          <span className="mb-1 block font-medium">聯絡 Email（選填）</span>
          <input
            type="email"
            className="input w-full"
            value={values.contact_email}
            onChange={(event) => update("contact_email", event.target.value)}
            maxLength={254}
            disabled={submitting}
          />
        </label>
      </div>

      <p className="text-xs leading-6 text-[var(--text-muted)]">
        請勿填寫密碼、驗證碼或其他敏感資料。
      </p>

      {error ? (
        <p className="text-sm text-[var(--danger)]" role="alert">
          {error}
        </p>
      ) : null}

      <button type="submit" className="btn btn-primary" disabled={submitting}>
        <Send size={16} aria-hidden />
        {submitting ? "送出中…" : "送出回報"}
      </button>
    </form>
  );
}
