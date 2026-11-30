"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CalendarCheck, Check, Link2, Loader2, Plus, Trash2, X } from "lucide-react";
import { agenciesApi, apiErrorMessage, documentsApi, emailApi, projectsApi, surveysApi } from "@/lib/api";
import type {
  AgencyManageOut, ProjectLinkCreate, ProjectMilestoneIn, ProjectOut, ProjectStepOut, ProjectUpdate, SurveyOut,
  SurveyResponseAdminItem,
} from "@/lib/types";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { emailDraftHref } from "@/components/surveys/SurveyFollowUpModals";
import { buildDocumentEmailDraft, buildEntryEmailDraft } from "@/components/documents/documentFollowUp";
import {
  LINK_META, STATUS_META, TYPE_META, formatDateTime, fromLocalInput, linkedIds, nameMatches, relativeTime, toLocalInput,
} from "@/components/projects/projectMeta";
import { useLinkCandidates } from "@/components/projects/useLinkCandidates";

const SurveyEmailModal = dynamic(
  () => import("@/components/surveys/SurveyFollowUpModals").then(module => module.SurveyEmailModal),
  { ssr: false },
);
const SurveyPositionModal = dynamic(
  () => import("@/components/surveys/SurveyFollowUpModals").then(module => module.SurveyPositionModal),
  { ssr: false },
);

type SurveyFlow = { kind: "email" | "positions"; stepId: string; survey: SurveyOut; responses: SurveyResponseAdminItem[] };

export default function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [project, setProject] = useState<ProjectOut | null>(null);
  const [error, setError] = useState("");
  const [busyStep, setBusyStep] = useState<string | null>(null);
  const [surveyFlow, setSurveyFlow] = useState<SurveyFlow | null>(null);
  const [pickerType, setPickerType] = useState("");
  const linksRef = useRef<HTMLElement>(null);

  const load = useCallback(() => {
    projectsApi.get(id).then(setProject).catch(cause => setError(apiErrorMessage(cause, "無法載入")));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const returnTo = project ? { href: `/projects/${project.id}`, label: project.title } : undefined;

  /** 草稿建立後：記錄到活動、完成步驟，再到寄信頁檢查。 */
  const afterDraft = useCallback(async (stepId: string, messageId: string) => {
    if (!project) return;
    await projectsApi.addLink(project.id, { target_type: "email_message", target_id: messageId }).catch(() => null);
    await projectsApi.setStepDone(project.id, stepId, true).catch(() => null);
  }, [project]);

  const createDraftForStep = async (step: ProjectStepOut, draft: Parameters<typeof emailApi.createMessage>[0]) => {
    const message = await emailApi.createMessage(draft);
    await afterDraft(step.id, message.id);
    toast.success("草稿已建立，檢查內容後再寄出");
    router.push(emailDraftHref(message.id, returnTo));
  };

  const linked = (type: string) => project?.links.filter(link => link.target_type === type) ?? [];

  const requireLink = (type: string, message: string) => {
    toast.info(message);
    setPickerType(type);
    linksRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const runStep = async (step: ProjectStepOut) => {
    if (!project) return;
    const go = (href: string) => router.push(href);
    setBusyStep(step.id);
    try {
      switch (step.action) {
        case "link_category":
          return requireLink("product_category", "選擇這個活動的商品分類，訂單就會算進這裡");
        case "announcement":
          return go("/announcements/new");
        case "survey":
          return go("/surveys/new");
        case "payment_reminder":
        case "class_payments":
          return go("/shop/council-orders");
        case "meeting_notice":
          return go("/documents/new?category=meeting_notice");
        case "meeting_record":
          return go("/documents/new?category=record");
        case "calendar_sync":
          return await syncCalendar(step);
        case "survey_email":
        case "survey_positions": {
          const survey = linked("survey")[0];
          if (!survey) return requireLink("survey", "先連結報名問卷");
          const [detail, responses] = await Promise.all([
            surveysApi.get(survey.target_id),
            surveysApi.responses(survey.target_id, { limit: 1000 }),
          ]);
          if (responses.length === 0) {
            toast.info("問卷還沒有人填答");
            return;
          }
          setSurveyFlow({ kind: step.action === "survey_email" ? "email" : "positions", stepId: step.id, survey: detail, responses });
          return;
        }
        case "document_email": {
          const document = linked("document")[0];
          if (!document) return requireLink("document", "先連結開會通知公文");
          const detail = await documentsApi.get(document.target_id);
          return await createDraftForStep(step, buildDocumentEmailDraft(detail, `${window.location.origin}/documents/${detail.id}`));
        }
        case "calendar_email": {
          const now = Date.now();
          const milestone = project.milestones.find(item => item.starts_at && new Date(item.starts_at).getTime() >= now)
            ?? project.milestones.find(item => item.starts_at);
          if (!milestone?.starts_at) {
            toast.info("先在時程填上日期");
            return;
          }
          return await createDraftForStep(step, buildEntryEmailDraft({
            title: `${project.title}｜${milestone.label}`,
            summary: project.description ?? null,
            occurred_on: null,
            end_on: null,
            starts_at: milestone.starts_at,
            location: milestone.location ?? project.location ?? null,
            link_url: null,
          }));
        }
        default:
          return;
      }
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "操作失敗"));
    } finally {
      setBusyStep(null);
    }
  };

  const syncCalendar = async (step?: ProjectStepOut) => {
    if (!project) return;
    if (!project.agency_id) {
      toast.info("先在時程選擇要同步的機關行事曆");
      return;
    }
    const result = await projectsApi.syncCalendar(project.id);
    if (step) await projectsApi.setStepDone(project.id, step.id, true);
    toast.success(`行事曆已更新：新增 ${result.created}、更新 ${result.updated}${result.skipped ? `，${result.skipped} 個沒有日期` : ""}（未公開）`);
    load();
  };

  if (error) {
    return (
      <div className="mx-auto max-w-4xl space-y-3">
        <Link href="/projects" className="inline-flex min-h-11 items-center gap-1 text-sm text-fg-muted!"><ArrowLeft size={14} aria-hidden /> 活動與事情</Link>
        <p role="alert" className="rounded-lg border border-border! bg-surface! p-4 text-sm text-danger!">{error}</p>
      </div>
    );
  }
  if (!project) {
    return <div className="flex justify-center py-16"><Loader2 size={24} className="animate-spin text-[var(--text-disabled)]" aria-label="載入中" /></div>;
  }

  return (
    <div className="mx-auto min-w-0 max-w-4xl space-y-5">
      <Link href="/projects" className="inline-flex min-h-11 items-center gap-1 text-sm text-fg-muted! no-underline">
        <ArrowLeft size={14} aria-hidden /> 活動與事情
      </Link>
      <Header project={project} onChange={setProject} onDeleted={() => router.push("/projects")} />
      <NowPanel project={project} busyStep={busyStep} onRun={step => void runStep(step)} />
      {project.orders && <OrdersCard project={project} />}
      <Milestones project={project} onChange={setProject} onSync={() => void syncCalendar().catch(cause => toast.error(apiErrorMessage(cause, "同步失敗")))} />
      <Steps project={project} busyStep={busyStep} onChange={setProject} onRun={step => void runStep(step)} />
      <Links ref={linksRef} project={project} onChange={setProject} pickerType={pickerType} setPickerType={setPickerType} />

      {surveyFlow?.kind === "email" && (
        <SurveyEmailModal
          surveyTitle={surveyFlow.survey.title}
          questions={surveyFlow.survey.questions}
          responses={surveyFlow.responses}
          onClose={() => setSurveyFlow(null)}
          onDraftCreated={messageId => afterDraft(surveyFlow.stepId, messageId)}
          returnTo={returnTo}
        />
      )}
      {surveyFlow?.kind === "positions" && (
        <SurveyPositionModal
          surveyTitle={surveyFlow.survey.title}
          questions={surveyFlow.survey.questions}
          responses={surveyFlow.responses}
          onClose={() => { setSurveyFlow(null); load(); }}
          onDraftCreated={messageId => afterDraft(surveyFlow.stepId, messageId)}
          returnTo={returnTo}
        />
      )}
    </div>
  );
}

function Header({ project, onChange, onDeleted }: { project: ProjectOut; onChange: (p: ProjectOut) => void; onDeleted: () => void }) {
  const [title, setTitle] = useState(project.title);
  const [description, setDescription] = useState(project.description ?? "");
  const [location, setLocation] = useState(project.location ?? "");
  const dirty = title !== project.title || description !== (project.description ?? "") || location !== (project.location ?? "");

  const save = async (body: Parameters<typeof projectsApi.update>[1]) => {
    try {
      onChange(await projectsApi.update(project.id, body));
      toast.success("已儲存");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "儲存失敗"));
    }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: `移除「${project.title}」？`, description: "連結的問卷、公告、訂單等資料不會被刪除。", danger: true, confirmLabel: "移除" }))) return;
    try {
      await projectsApi.remove(project.id);
      onDeleted();
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "移除失敗"));
    }
  };

  return (
    <section className="space-y-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4" aria-label="基本資料">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="名稱" maxLength={200} className="input min-h-11 min-w-0 flex-1 text-lg font-semibold" value={title} onChange={event => setTitle(event.target.value)} />
        <select aria-label="狀態" className="input min-h-11" value={project.status} onChange={event => void save({ status: event.target.value as ProjectUpdate["status"] })}>
          {Object.entries(STATUS_META).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}
        </select>
      </div>
      <p className="text-xs text-fg-muted!">
        {TYPE_META[project.project_type]?.label}
        {project.owner_name && `・負責人 ${project.owner_name}`}
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_16rem]">
        <label className="space-y-1 text-xs text-fg-muted!">
          <span>說明（會帶入通知信）</span>
          <textarea rows={2} maxLength={5000} className="input w-full" value={description} onChange={event => setDescription(event.target.value)} />
        </label>
        <label className="space-y-1 text-xs text-fg-muted!">
          <span>地點</span>
          <input maxLength={300} className="input min-h-11 w-full" value={location} onChange={event => setLocation(event.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className="btn btn-ghost min-h-11 text-danger!" onClick={() => void remove()}>
          <Trash2 size={14} aria-hidden /> 移除
        </button>
        <button type="button" className="btn btn-primary min-h-11" disabled={!dirty || !title.trim()}
          onClick={() => void save({ title: title.trim(), description: description || null, location: location || null })}>
          儲存基本資料
        </button>
      </div>
    </section>
  );
}

const ACTION_LABEL: Record<string, string> = {
  link_category: "選擇商品分類",
  announcement: "去發公告",
  survey: "去建立問卷",
  payment_reminder: "去催繳",
  class_payments: "去確認收款",
  meeting_notice: "去擬開會通知",
  meeting_record: "去寫會議紀錄",
  calendar_sync: "同步行事曆",
  survey_email: "選收件人並寫信",
  survey_positions: "指派職位",
  document_email: "產生通知信",
  calendar_email: "產生提醒信",
};

function NowPanel({ project, busyStep, onRun }: { project: ProjectOut; busyStep: string | null; onRun: (step: ProjectStepOut) => void }) {
  const step = project.steps.find(item => !item.done_at);
  const now = Date.now();
  const overdue = project.milestones.filter(item => item.starts_at && new Date(item.ends_at ?? item.starts_at).getTime() < now);
  const upcoming = project.next.milestone_label && project.next.milestone_at;
  const missingDates = project.milestones.filter(item => !item.starts_at).length;
  return (
    <section aria-label="現在要做的事" className="rounded-[var(--radius-lg)] border border-[var(--info-border)] bg-accent-soft! p-4">
      {step ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-fg-muted!">下一步</p>
            <p className="text-lg font-semibold text-fg-primary!">{step.label}</p>
          </div>
          {step.action && ACTION_LABEL[step.action] && (
            <button type="button" className="btn btn-primary min-h-11" disabled={busyStep === step.id} onClick={() => onRun(step)}>
              {busyStep === step.id ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}
              {ACTION_LABEL[step.action]}
            </button>
          )}
        </div>
      ) : (
        <p className="text-lg font-semibold text-fg-primary!">{project.steps.length ? "步驟都完成了" : "還沒有步驟"}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-fg-secondary!">
        {upcoming && <span>{project.next.milestone_label}：{relativeTime(project.next.milestone_at)}（{formatDateTime(project.next.milestone_at)}）</span>}
        {overdue.length > 0 && !upcoming && <span>最後一個日期已過，可以把狀態改成已完成</span>}
        {missingDates > 0 && <span className="text-warning!">{missingDates} 個時程還沒填日期</span>}
      </div>
    </section>
  );
}

function OrdersCard({ project }: { project: ProjectOut }) {
  const orders = project.orders!;
  const money = (value: number) => `NT$${value.toLocaleString("zh-TW")}`;
  return (
    <section aria-label="訂單" className="grid grid-cols-2 gap-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4 sm:grid-cols-4">
      <Stat label="有效訂單" value={`${orders.order_count} 筆`} />
      <Stat label="總金額" value={money(orders.total_amount)} />
      <Stat label="班聯已確認" value={money(orders.paid_amount)} />
      <Stat label="尚未確認" value={`${money(orders.unpaid_amount)}（${orders.unpaid_count} 筆）`} warn={orders.unpaid_count > 0} />
    </section>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <p className="text-xs text-fg-muted!">{label}</p>
      <p className={`mt-0.5 font-semibold tabular-nums ${warn ? "text-warning!" : "text-fg-primary!"}`}>{value}</p>
    </div>
  );
}

type MilestoneDraft = ProjectMilestoneIn & { key: string };

function Milestones({ project, onChange, onSync }: { project: ProjectOut; onChange: (p: ProjectOut) => void; onSync: () => void }) {
  const toDrafts = (source: ProjectOut) => source.milestones.map(item => ({
    key: item.id, id: item.id, label: item.label, starts_at: item.starts_at, ends_at: item.ends_at, location: item.location,
  }));
  const [rows, setRows] = useState<MilestoneDraft[]>(() => toDrafts(project));
  const [saving, setSaving] = useState(false);
  const [agencies, setAgencies] = useState<AgencyManageOut[] | null>(null);
  const milestonesKey = JSON.stringify(project.milestones);
  // 只在時程本身變動時重設，勾選步驟等其他更新不會清掉尚未儲存的時程
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setRows(toDrafts(project)); }, [milestonesKey]);
  useEffect(() => { agenciesApi.manageable().then(setAgencies).catch(() => setAgencies([])); }, []);

  const original = JSON.stringify(toDrafts(project));
  const dirty = JSON.stringify(rows) !== original;
  const update = (key: string, patch: Partial<MilestoneDraft>) =>
    setRows(current => current.map(row => row.key === key ? { ...row, ...patch } : row));

  const save = async () => {
    setSaving(true);
    try {
      onChange(await projectsApi.setMilestones(project.id, rows.map(row => ({ id: row.id, label: row.label, starts_at: row.starts_at, ends_at: row.ends_at, location: row.location }))));
      toast.success("時程已儲存");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "儲存失敗"));
    } finally {
      setSaving(false);
    }
  };

  const setAgency = async (agencyId: string) => {
    try {
      onChange(await projectsApi.update(project.id, { agency_id: agencyId || null }));
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "儲存失敗"));
    }
  };

  return (
    <section aria-label="時程" className="space-y-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4">
      <h2 className="text-base font-semibold text-fg-primary!">時程</h2>
      <ul className="space-y-2">
        {rows.map(row => (
          <li key={row.key} className="grid gap-2 rounded-lg border border-border! p-2 sm:grid-cols-[9rem_1fr_1fr_1fr_auto] sm:items-center">
            <input aria-label="名稱" maxLength={100} className="input min-h-11" value={row.label} onChange={event => update(row.key, { label: event.target.value })} />
            <input aria-label={`${row.label} 開始`} type="datetime-local" className="input min-h-11" value={toLocalInput(row.starts_at)}
              onChange={event => update(row.key, { starts_at: fromLocalInput(event.target.value) })} />
            <input aria-label={`${row.label} 結束（選填）`} type="datetime-local" className="input min-h-11" value={toLocalInput(row.ends_at)}
              disabled={!row.starts_at} onChange={event => update(row.key, { ends_at: fromLocalInput(event.target.value) })} />
            <input aria-label={`${row.label} 地點`} maxLength={300} className="input min-h-11" placeholder="地點" value={row.location ?? ""}
              onChange={event => update(row.key, { location: event.target.value || null })} />
            <button type="button" className="btn btn-ghost min-h-11" aria-label={`刪除 ${row.label}`}
              onClick={() => setRows(current => current.filter(item => item.key !== row.key))}>
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn btn-ghost min-h-11"
          onClick={() => setRows(current => [...current, { key: crypto.randomUUID(), label: "新時程", starts_at: null, ends_at: null, location: null }])}>
          <Plus size={14} aria-hidden /> 新增時程
        </button>
        <button type="button" className="btn btn-primary min-h-11" disabled={!dirty || saving || rows.some(row => !row.label.trim())} onClick={() => void save()}>
          {saving ? "儲存中…" : "儲存時程"}
        </button>
      </div>
      <div className="flex flex-wrap items-end gap-2 border-t border-border! pt-3">
        <label className="space-y-1 text-xs text-fg-muted!">
          <span>同步到行事曆</span>
          <select className="input min-h-11" value={project.agency_id ?? ""} onChange={event => void setAgency(event.target.value)} disabled={agencies === null}>
            <option value="">不同步</option>
            {(agencies ?? []).map(agency => <option key={agency.id} value={agency.id}>{agency.name}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-ghost min-h-11" disabled={!project.agency_id || dirty} onClick={onSync}
          title={dirty ? "先儲存時程" : undefined}>
          <CalendarCheck size={14} aria-hidden /> 同步
        </button>
        {project.milestones.some(item => item.calendar_entry_id) && (
          <span className="text-xs text-fg-muted!">{project.milestones.filter(item => item.calendar_entry_id).length} 個已在行事曆（未公開，可到行事曆後台公開）</span>
        )}
      </div>
    </section>
  );
}

function Steps({ project, busyStep, onChange, onRun }: {
  project: ProjectOut; busyStep: string | null; onChange: (p: ProjectOut) => void; onRun: (step: ProjectStepOut) => void;
}) {
  const [newStep, setNewStep] = useState("");
  const toggle = async (step: ProjectStepOut) => {
    try {
      onChange(await projectsApi.setStepDone(project.id, step.id, !step.done_at));
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "更新失敗"));
    }
  };
  const replace = async (steps: { id?: string; label: string; action?: string | null; done: boolean }[]) => {
    try {
      onChange(await projectsApi.setSteps(project.id, steps));
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "更新失敗"));
    }
  };
  const current = project.steps.map(step => ({ id: step.id, label: step.label, action: step.action, done: Boolean(step.done_at) }));
  // 第一個未完成的步驟已顯示在「下一步」，清單不重複放按鈕
  const nextStepId = project.steps.find(step => !step.done_at)?.id;

  return (
    <section aria-label="步驟" className="space-y-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4">
      <h2 className="text-base font-semibold text-fg-primary!">步驟</h2>
      <ol className="space-y-1.5">
        {project.steps.map(step => (
          <li key={step.id} className="flex flex-wrap items-center gap-2 rounded-lg px-1 py-1">
            <button type="button" role="checkbox" aria-checked={Boolean(step.done_at)} aria-label={`${step.label} 完成`}
              className={`flex h-11 w-11 items-center justify-center rounded-lg border ${step.done_at ? "border-success! bg-success-soft! text-success!" : "border-border!"}`}
              onClick={() => void toggle(step)}>
              {step.done_at && <Check size={16} aria-hidden />}
            </button>
            <span className={`min-w-0 flex-1 text-sm ${step.done_at ? "text-fg-muted! line-through" : "text-fg-primary!"}`}>{step.label}</span>
            {step.action && ACTION_LABEL[step.action] && !step.done_at && step.id !== nextStepId && (
              <button type="button" className="btn btn-ghost min-h-11 text-xs" disabled={busyStep === step.id} onClick={() => onRun(step)}>
                {ACTION_LABEL[step.action]}
              </button>
            )}
            <button type="button" className="btn btn-ghost min-h-11" aria-label={`刪除步驟 ${step.label}`}
              onClick={() => void replace(current.filter(item => item.id !== step.id))}>
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
      <form className="flex gap-2" onSubmit={event => {
        event.preventDefault();
        if (!newStep.trim()) return;
        void replace([...current, { label: newStep.trim(), action: null, done: false }]).then(() => setNewStep(""));
      }}>
        <input aria-label="新增步驟" maxLength={200} className="input min-h-11 min-w-0 flex-1" placeholder="新增步驟" value={newStep} onChange={event => setNewStep(event.target.value)} />
        <button type="submit" className="btn btn-ghost min-h-11" disabled={!newStep.trim()}><Plus size={14} aria-hidden /> 加入</button>
      </form>
    </section>
  );
}

type LinksProps = {
  project: ProjectOut; onChange: (p: ProjectOut) => void; pickerType: string; setPickerType: (type: string) => void;
  ref: React.Ref<HTMLElement>;
};

function Links({ project, onChange, pickerType, setPickerType, ref }: LinksProps) {
  const candidates = useLinkCandidates(true);
  const [pickerId, setPickerId] = useState("");
  const [busy, setBusy] = useState(false);

  const available = useMemo(
    () => (candidates ?? []).filter(item => !linkedIds(project, item.targetType).has(item.id)),
    [candidates, project],
  );
  const suggestions = useMemo(
    () => available.filter(item => nameMatches(project.title, item.title)).slice(0, 8),
    [available, project.title],
  );
  const options = available.filter(item => item.targetType === pickerType);

  const add = async (targetType: string, targetId: string) => {
    setBusy(true);
    try {
      onChange(await projectsApi.addLink(project.id, { target_type: targetType as ProjectLinkCreate["target_type"], target_id: targetId }));
      setPickerId("");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "連結失敗"));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (linkId: string) => {
    try {
      onChange(await projectsApi.removeLink(project.id, linkId));
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "取消連結失敗"));
    }
  };

  return (
    <section ref={ref} aria-label="相關資料" className="space-y-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4">
      <h2 className="text-base font-semibold text-fg-primary!">相關資料</h2>
      {project.links.length === 0 ? (
        <p className="text-sm text-fg-muted!">還沒有連結任何資料</p>
      ) : (
        <ul className="divide-y divide-[var(--border)]">
          {project.links.map(link => (
            <li key={link.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="w-16 shrink-0 text-xs text-fg-muted!">{LINK_META[link.target_type] ?? link.target_type}</span>
              {link.href ? (
                <Link href={link.href} className="min-w-0 flex-1 truncate text-sm text-fg-primary!">{link.title}</Link>
              ) : <span className="min-w-0 flex-1 truncate text-sm">{link.title}</span>}
              {link.detail && <span className="text-xs text-fg-muted!">{link.detail}</span>}
              <button type="button" className="btn btn-ghost min-h-11" aria-label={`取消連結 ${link.title}`} onClick={() => void remove(link.id)}>
                <X size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {suggestions.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-fg-muted!">名稱相符，可能是這個活動的資料</p>
          <div className="flex flex-wrap gap-2">
            {suggestions.map(item => (
              <button key={`${item.targetType}:${item.id}`} type="button" disabled={busy}
                className="btn btn-ghost min-h-11 text-xs" onClick={() => void add(item.targetType, item.id)}>
                <Link2 size={13} aria-hidden /> {LINK_META[item.targetType]}：{item.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid gap-2 border-t border-border! pt-3 sm:grid-cols-[9rem_1fr_auto]">
        <select aria-label="資料類型" className="input min-h-11" value={pickerType} onChange={event => { setPickerType(event.target.value); setPickerId(""); }}>
          <option value="">選擇類型</option>
          {Object.entries(LINK_META).filter(([type]) => type !== "email_message").map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select>
        <select aria-label="要連結的資料" className="input min-h-11" value={pickerId} disabled={!pickerType || candidates === null}
          onChange={event => setPickerId(event.target.value)}>
          <option value="">{candidates === null ? "載入中…" : options.length ? "選擇" : "沒有可連結的資料"}</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="button" className="btn btn-primary min-h-11" disabled={!pickerId || busy} onClick={() => void add(pickerType, pickerId)}>連結</button>
      </div>
    </section>
  );
}
