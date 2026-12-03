"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Modal from "@/components/ui/Modal";
import { adminApi, apiErrorMessage, emailApi } from "@/lib/api";
import type {
  EmailTemplateOut,
  PositionSummary,
  SurveyQuestionOut,
  SurveyResponseAdminItem,
} from "@/lib/types";
import {
  answerableQuestions,
  buildFollowUpRecipients,
  buildSurveyEmailDraft,
  plainText,
  suggestPositionAssignments,
  surveyVariables,
  type FollowUpRecipient,
  type PositionAssignmentRow,
  type SurveyAnswerFilter,
} from "@/app/(public)/surveys/[id]/surveyFollowUp";

export type DraftContext = {
  /** 草稿建立後、跳轉前執行，例如把信件記錄到活動並完成步驟。 */
  onDraftCreated?: (messageId: string) => Promise<void> | void;
  /** 寄信頁顯示「回到…」用。 */
  returnTo?: { href: string; label: string };
};

type FollowUpProps = DraftContext & {
  surveyId: string;
  surveyTitle: string;
  questions: SurveyQuestionOut[];
  responses: SurveyResponseAdminItem[];
  onClose: () => void;
};

const OPTION_TYPES = new Set(["single", "multiple", "ranking"]);

type SurveyTemplateVariable = {
  key: string;
  label?: string;
  required?: boolean;
  default_value?: string;
};

type SurveyTemplateContent = {
  subject?: unknown;
  heading?: unknown;
  body?: unknown;
  integration?: {
    recipient_source?: unknown;
    variable_mapping?: { key: string; label: string }[];
  };
};

function todayIso(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function emailDraftHref(messageId: string, returnTo?: DraftContext["returnTo"]): string {
  const params = new URLSearchParams({ draft: messageId });
  if (returnTo) {
    params.set("from", returnTo.href);
    params.set("from_label", returnTo.label);
  }
  return `/email?${params.toString()}`;
}

export function useCreateDraft({ onDraftCreated, returnTo }: DraftContext = {}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const create = async (draft: Parameters<typeof emailApi.createMessage>[0]) => {
    setCreating(true);
    try {
      const message = await emailApi.createMessage(draft);
      await onDraftCreated?.(message.id);
      toast.success("草稿已建立，檢查內容後再寄出");
      router.push(emailDraftHref(message.id, returnTo));
    } catch (error) {
      toast.error(apiErrorMessage(error, "建立寄信草稿失敗"));
      setCreating(false);
    }
  };
  return { creating, create };
}

function RecipientPreview({ recipients }: { recipients: FollowUpRecipient[] }) {
  if (recipients.length === 0) return null;
  const unverified = recipients.filter(recipient => !recipient.user_id).length;
  const shown = recipients.slice(0, 3);
  return (
    <section aria-label="收件人預覽" className="space-y-2 rounded-lg border border-border! bg-surface! p-3">
      <p className="text-sm font-medium text-fg-primary!">
        {recipients.length} 位收件人
        {unverified > 0 && <span className="ml-2 text-xs text-warning!">{unverified} 位使用填答時提供的電子郵件地址，未經帳號驗證</span>}
      </p>
      <ul className="space-y-1.5">
        {shown.map(recipient => (
          <li key={recipient.responseId} className="text-xs text-fg-secondary!">
            <span className="font-medium text-fg-primary!">{recipient.name || recipient.email || "填答者"}</span>
            {!recipient.user_id && recipient.email && <span className="ml-1 text-fg-muted!">{recipient.email}</span>}
            {Object.entries(recipient.variables ?? {}).map(([key, value]) => (
              <span key={key} className="ml-2">{key}：{value.replace(/\\(.)/g, "$1") || "（空白）"}</span>
            ))}
          </li>
        ))}
        {recipients.length > shown.length && <li className="text-xs text-fg-muted!">還有 {recipients.length - shown.length} 位</li>}
      </ul>
    </section>
  );
}

export function SurveyEmailModal({ surveyId, surveyTitle, questions, responses, onClose, onDraftCreated, returnTo }: FollowUpProps) {
  const variables = useMemo(() => surveyVariables(questions), [questions]);
  const filterQuestions = useMemo(
    () => answerableQuestions(questions).filter(question => OPTION_TYPES.has(question.question_type)),
    [questions],
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [filterQuestionId, setFilterQuestionId] = useState("");
  const [filterValue, setFilterValue] = useState("");
  const [templates, setTemplates] = useState<EmailTemplateOut[] | null>(null);
  const [templateLoadError, setTemplateLoadError] = useState(false);
  const [templateReload, setTemplateReload] = useState(0);
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [templateMapping, setTemplateMapping] = useState<Record<string, string>>({});
  const [loadingRecipients, setLoadingRecipients] = useState(false);
  const { creating, create } = useCreateDraft({ onDraftCreated, returnTo });

  useEffect(() => {
    let active = true;
    setTemplates(null);
    setTemplateLoadError(false);
    emailApi.listTemplates()
      .then(rows => { if (active) setTemplates(rows); })
      .catch(() => {
        if (!active) return;
        setTemplates([]);
        setTemplateLoadError(true);
      });
    return () => { active = false; };
  }, [templateReload]);

  const surveyTemplates = useMemo(
    () => (templates ?? []).filter(template =>
      (template.content as SurveyTemplateContent).integration?.recipient_source === "survey_responses"),
    [templates],
  );
  const selectedTemplate = surveyTemplates.find(template => template.id === selectedTemplateId) ?? null;
  const templateContent = selectedTemplate?.content as SurveyTemplateContent | undefined;
  const templateVariables = (selectedTemplate?.variable_definitions ?? []) as SurveyTemplateVariable[];

  const selected = useMemo(
    () => variables.filter(variable => selectedKeys.has(variable.key)),
    [variables, selectedKeys],
  );
  const mappedKeys = new Set(Object.values(templateMapping).filter(Boolean));
  const sourceSelection = selectedTemplate
    ? variables.filter(variable => mappedKeys.has(variable.key))
    : selected;
  const { recipients, unreachable } = useMemo(() => {
    const filter: SurveyAnswerFilter = filterQuestionId && filterValue
      ? { questionId: filterQuestionId, value: filterValue }
      : null;
    return buildFollowUpRecipients(responses, questions, sourceSelection, filter);
  }, [responses, questions, sourceSelection, filterQuestionId, filterValue]);
  const filterOptions = filterQuestions.find(question => question.id === filterQuestionId)?.options ?? [];
  const missingRequiredVariables = selectedTemplate
    ? templateVariables.filter(variable => variable.required
      && !String(variable.default_value ?? "").trim()
      && !templateMapping[variable.key])
    : [];

  const toggle = (key: string) => setSelectedKeys(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });

  const selectTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const template = surveyTemplates.find(row => row.id === templateId);
    if (!template) {
      setTemplateMapping({});
      return;
    }
    const content = template.content as SurveyTemplateContent;
    const definitions = template.variable_definitions as SurveyTemplateVariable[];
    setTemplateMapping(Object.fromEntries(definitions.map(definition => {
      const hint = content.integration?.variable_mapping?.find(item => item.key === definition.key)?.label;
      const source = variables.find(variable => variable.key === hint)
        ?? variables.find(variable => variable.key === definition.key);
      return [definition.key, source?.key ?? ""];
    })));
  };

  const createSurveyDraft = async () => {
    if (loadingRecipients || creating) return;
    setLoadingRecipients(true);
    try {
      const sourceRows = await emailApi.recipientSources("survey_responses", {
        survey_id: surveyId,
        question_ids: sourceSelection.map(variable => variable.questionId),
        question_keys: sourceSelection.map(variable => variable.key),
        question_ranks: sourceSelection.map(variable => variable.rank ?? ""),
        filter_question_id: filterValue ? filterQuestionId : undefined,
        filter_value: filterValue || undefined,
      });
      const safeRows = sourceRows.map(row => ({
        ...row,
        variables: Object.fromEntries(
          Object.entries(row.variables ?? {}).map(([key, value]) => [key, plainText(value)]),
        ),
      }));
      if (safeRows.length === 0) {
        throw new Error("目前沒有可寄送的填答者。");
      }

      const draft = buildSurveyEmailDraft(surveyTitle, recipients, selectedTemplate ? [] : selected);
      draft.source_ref = { kind: "survey_responses", id: surveyId, label: surveyTitle };
      const recipientInputs = selectedTemplate
        ? safeRows.map(recipient => ({
            user_id: recipient.user_id,
            email: recipient.email,
            name: recipient.name,
            variables: Object.fromEntries(templateVariables.map(variable => [
              variable.key,
              templateMapping[variable.key]
                ? recipient.variables?.[templateMapping[variable.key]] ?? ""
                : variable.default_value ?? "",
            ])),
          }))
        : safeRows;

      if (selectedTemplate) {
        draft.subject = typeof templateContent?.subject === "string" ? templateContent.subject : draft.subject;
        draft.heading = typeof templateContent?.heading === "string" ? templateContent.heading : surveyTitle;
        draft.body = typeof templateContent?.body === "string" ? templateContent.body : draft.body;
        draft.template_id = selectedTemplate.id;
        draft.variable_definitions = templateVariables.map(variable => ({
          key: variable.key,
          label: variable.label || variable.key,
          required: Boolean(variable.required),
          default_value: variable.default_value ?? "",
        }));
        draft.default_variables = Object.fromEntries(templateVariables
          .filter(variable => variable.default_value)
          .map(variable => [variable.key, variable.default_value ?? ""]));
      }
      draft.recipients = {
        user_ids: recipientInputs.flatMap(recipient => recipient.user_id ? [recipient.user_id] : []),
        position_ids: [],
        org_ids: [],
        external_emails: recipientInputs.flatMap(
          recipient => !recipient.user_id && recipient.email ? [recipient.email] : [],
        ),
        include_all: false,
        include_school: false,
      };
      draft.recipient_variables = recipientInputs;
      draft.preview_variables = recipientInputs[0]?.variables ?? {};
      draft.preview_recipient = recipientInputs[0] ?? null;
      await create(draft);
    } catch (error) {
      toast.error(apiErrorMessage(error, "讀取問卷收件名單失敗"));
    } finally {
      setLoadingRecipients(false);
    }
  };

  return (
    <Modal
      title="寄信給填答者"
      size="xl"
      onClose={onClose}
      footer={(
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-fg-muted!" aria-live="polite">
            {unreachable > 0 ? `${unreachable} 份填答沒有聯絡方式，不會收到信` : ""}
          </span>
          <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>取消</button>
          <button
            type="button"
            className="btn btn-primary min-h-11"
            disabled={creating || loadingRecipients || recipients.length === 0 || missingRequiredVariables.length > 0}
            onClick={createSurveyDraft}
          >
            {loadingRecipients ? "整理收件名單中…" : creating ? "建立中…" : "建立寄信草稿"}
          </button>
        </div>
      )}
    >
      <div className="space-y-5">
        <div className="space-y-2">
          <label className="block space-y-1 text-xs text-fg-muted!">
            <span>套用問卷信件範本</span>
            <select
              className="input min-h-11 w-full"
              value={selectedTemplateId}
              disabled={templates === null}
              onChange={event => selectTemplate(event.target.value)}
            >
              <option value="">不使用範本，從空白內容建立</option>
              {surveyTemplates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
            </select>
          </label>
          {templates === null && <p className="text-xs text-fg-muted!" aria-live="polite">載入範本中…</p>}
          {templateLoadError && (
            <div role="status" className="flex flex-wrap items-center gap-2 text-xs text-warning!">
              <span>範本載入失敗，仍可建立空白草稿。</span>
              <button type="button" className="btn btn-ghost min-h-11" onClick={() => setTemplateReload(value => value + 1)}>
                重新載入
              </button>
            </div>
          )}
        </div>
        {filterQuestions.length > 0 && (
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium text-fg-primary!">收件對象</legend>
            <label className="space-y-1 text-xs text-fg-muted!">
              <span>依題目篩選</span>
              <select
                className="input min-h-11 w-full"
                value={filterQuestionId}
                onChange={event => { setFilterQuestionId(event.target.value); setFilterValue(""); }}
              >
                <option value="">全部填答者</option>
                {filterQuestions.map(question => (
                  <option key={question.id} value={question.id}>{question.question_text}</option>
                ))}
              </select>
            </label>
            {filterQuestionId && (
              <label className="space-y-1 text-xs text-fg-muted!">
                <span>選項</span>
                <select
                  className="input min-h-11 w-full"
                  value={filterValue}
                  onChange={event => setFilterValue(event.target.value)}
                >
                  <option value="">任一選項</option>
                  {filterOptions.map(option => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
            )}
          </fieldset>
        )}
        {selectedTemplate ? (
          <fieldset className="space-y-3">
            <legend className="mb-2 text-sm font-medium text-fg-primary!">對應範本變數與問卷題目</legend>
            <p className="text-xs text-fg-muted!">只會把你選定的答案帶入草稿；未對應的非必要欄位使用範本預設值。</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {templateVariables.map(variable => (
                <label key={variable.key} className="block space-y-1 text-xs text-fg-muted!">
                  <span>{variable.label || variable.key}{variable.required ? "（必要）" : ""}</span>
                  <select
                    className="input min-h-11 w-full"
                    value={templateMapping[variable.key] ?? ""}
                    onChange={event => setTemplateMapping(current => ({ ...current, [variable.key]: event.target.value }))}
                  >
                    <option value="">使用範本預設值</option>
                    {variables.map(source => <option key={source.key} value={source.key}>{source.key}</option>)}
                  </select>
                </label>
              ))}
            </div>
            {missingRequiredVariables.length > 0 && (
              <p role="alert" className="text-xs text-danger!">
                請對應必要欄位：{missingRequiredVariables.map(variable => variable.label || variable.key).join("、")}
              </p>
            )}
          </fieldset>
        ) : (
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-fg-primary!">帶入信件的答案</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {variables.map(variable => (
                <label key={variable.key} className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-fg-secondary!">
                  <input
                    type="checkbox"
                    checked={selectedKeys.has(variable.key)}
                    onChange={() => toggle(variable.key)}
                  />
                  <span className="min-w-0 break-words">{variable.key}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <RecipientPreview recipients={recipients} />
      </div>
    </Modal>
  );
}

export function SurveyPositionModal({ surveyId, surveyTitle, questions, responses, onClose, onDraftCreated, returnTo }: FollowUpProps) {
  const sourceQuestions = useMemo(() => answerableQuestions(questions), [questions]);
  const [positions, setPositions] = useState<PositionSummary[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [questionId, setQuestionId] = useState(
    () => (sourceQuestions.find(question => OPTION_TYPES.has(question.question_type)) ?? sourceQuestions[0])?.id ?? "",
  );
  const [startDate, setStartDate] = useState(todayIso);
  const [rows, setRows] = useState<PositionAssignmentRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [assigned, setAssigned] = useState<FollowUpRecipient[] | null>(null);
  const { creating, create } = useCreateDraft({ onDraftCreated, returnTo });

  useEffect(() => {
    adminApi.listPositions()
      .then(setPositions)
      .catch(error => setLoadError(apiErrorMessage(error, "無法載入職位")));
  }, []);

  useEffect(() => {
    if (positions) setRows(suggestPositionAssignments(responses, questions, questionId, positions));
  }, [positions, responses, questions, questionId]);

  const positionLabel = (id: string) => {
    const position = positions?.find(item => item.id === id);
    return position ? `${position.org_name} ${position.name}` : "";
  };
  const updateRow = (responseId: string, patch: Partial<PositionAssignmentRow>) =>
    setRows(current => current.map(row => row.responseId === responseId ? { ...row, ...patch } : row));
  const included = rows.filter(row => row.include && row.positionId);

  const confirm = async () => {
    setSaving(true);
    const succeeded: FollowUpRecipient[] = [];
    const failed: string[] = [];
    for (const row of included) {
      try {
        await adminApi.addUserPosition(row.userId, { position_id: row.positionId, start_date: startDate });
        succeeded.push({
          responseId: row.responseId,
          user_id: row.userId,
          name: row.name,
          variables: { 錄取職位: positionLabel(row.positionId) },
        });
      } catch (error) {
        failed.push(`${row.name}：${apiErrorMessage(error, "指派失敗")}`);
      }
    }
    setSaving(false);
    if (failed.length) toast.error(`${failed.length} 筆未完成：${failed.slice(0, 3).join("；")}`);
    if (succeeded.length) {
      toast.success(`已指派 ${succeeded.length} 位`);
      setAssigned(succeeded);
      const done = new Set(succeeded.map(item => item.responseId));
      setRows(current => current.map(row => done.has(row.responseId) ? { ...row, include: false } : row));
    }
  };

  const footer = assigned ? (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>完成</button>
      <button
        type="button"
        className="btn btn-primary min-h-11"
        disabled={creating}
        onClick={() => {
          const draft = buildSurveyEmailDraft(surveyTitle, assigned, [], [{ key: "錄取職位", label: "錄取職位" }]);
          draft.source_ref = { kind: "survey_responses", id: surveyId, label: surveyTitle };
          void create(draft);
        }}
      >
        {creating ? "建立中…" : `寄錄取通知給 ${assigned.length} 位`}
      </button>
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="mr-auto text-xs text-fg-muted!" aria-live="polite">將指派 {included.length} 位</span>
      <button type="button" className="btn btn-ghost min-h-11" onClick={onClose}>取消</button>
      <button
        type="button"
        className="btn btn-primary min-h-11"
        disabled={saving || included.length === 0 || !startDate}
        onClick={() => { void confirm(); }}
      >
        {saving ? "指派中…" : "確認指派"}
      </button>
    </div>
  );

  return (
    <Modal title="依填答指派職位" size="3xl" onClose={onClose} footer={footer}>
      {loadError ? (
        <p role="alert" className="text-sm text-danger!">{loadError}</p>
      ) : !positions ? (
        <p className="py-6 text-center text-sm text-fg-muted!">載入職位中…</p>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-xs text-fg-muted!">
              <span>依此題預選</span>
              <select className="input min-h-11 w-full" value={questionId} onChange={event => setQuestionId(event.target.value)}>
                {sourceQuestions.map(question => (
                  <option key={question.id} value={question.id}>{question.question_text}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs text-fg-muted!">
              <span>任期開始日</span>
              <input type="date" className="input min-h-11 w-full" value={startDate} onChange={event => setStartDate(event.target.value)} />
            </label>
          </div>
          {rows.length === 0 ? (
            <p className="py-6 text-center text-sm text-fg-muted!">沒有已登入帳號的填答者</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="text-left text-xs text-fg-muted!">
                    <th className="w-12 py-2 font-medium"><span className="sr-only">納入</span></th>
                    <th className="py-2 font-medium">填答者</th>
                    <th className="py-2 font-medium">答案</th>
                    <th className="py-2 font-medium">職位</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr key={row.responseId} className="border-t border-border!">
                      <td className="py-2">
                        <input
                          type="checkbox"
                          aria-label={`指派 ${row.name}`}
                          checked={row.include}
                          disabled={!row.positionId}
                          onChange={event => updateRow(row.responseId, { include: event.target.checked })}
                        />
                      </td>
                      <td className="py-2 text-fg-primary!">{row.name}</td>
                      <td className="py-2 text-fg-secondary!">{row.answer || "—"}</td>
                      <td className="py-2">
                        <select
                          className="input min-h-11 w-full"
                          aria-label={`${row.name} 的職位`}
                          value={row.positionId}
                          onChange={event => updateRow(row.responseId, {
                            positionId: event.target.value,
                            include: Boolean(event.target.value),
                          })}
                        >
                          <option value="">不指派</option>
                          {positions.map(position => (
                            <option key={position.id} value={position.id}>{position.org_name} {position.name}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
