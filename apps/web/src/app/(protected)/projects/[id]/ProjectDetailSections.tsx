"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CalendarCheck, Check, Link2, Loader2, Pencil, Plus, Search, Trash2, Wand2, X } from "lucide-react";
import { agenciesApi, apiErrorMessage, projectsApi } from "@/lib/api";
import type {
  AgencyManageOut, ProjectLinkCreate, ProjectLinkOut, ProjectMilestoneIn, ProjectOut, ProjectStepOut, ProjectUpdate,
} from "@/lib/types";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { LoadingState } from "@/components/ui/LoadingState";
import Toggle from "@/components/ui/Toggle";
import {
  LINK_META, STATUS_META, TYPE_META, formatDate, formatDateTime, fromLocalInput, linkedIds, nameMatches, relativeTime, stepDone, toLocalInput,
} from "@/components/projects/projectMeta";
import { useLinkCandidates } from "@/components/projects/useLinkCandidates";
import FlowPicker, { useFlows, type FlowChoice } from "@/components/projects/FlowPicker";

export function Header({ project, onChange, onDeleted }: { project: ProjectOut; onChange: (p: ProjectOut) => void; onDeleted: () => void }) {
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
  merchandise_winners_email: "寄投稿中選通知",
  merchandise_tryout_email: "寄模特兒試鏡通知",
  survey_positions: "指派職位",
  document_email: "產生通知信",
  calendar_email: "產生提醒信",
  budget_node: "連結活動預算",
};

export function NowPanel({ project, busyStep, onRun }: { project: ProjectOut; busyStep: string | null; onRun: (step: ProjectStepOut) => void }) {
  const step = project.steps.find(item => !stepDone(item));
  const now = Date.now();
  const overdue = project.milestones.filter(item => item.starts_at && new Date(item.ends_at ?? item.starts_at).getTime() < now);
  const upcoming = project.next.milestone_label && project.next.milestone_at;
  const missingDates = project.timeline.length ? 0 : project.milestones.filter(item => !item.starts_at).length;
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

export function OrdersCard({ project }: { project: ProjectOut }) {
  const orders = project.orders!;
  const money = (value: number) => `NT$${value.toLocaleString("zh-TW")}`;
  return (
    <section aria-label="訂單" className="grid grid-cols-2 gap-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4 sm:grid-cols-3 xl:grid-cols-6">
      <Stat label="有效訂單" value={`${orders.order_count} 筆`} />
      <Stat label="總金額" value={money(orders.total_amount)} />
      <Stat label="優惠折抵" value={money(orders.discount_amount)} />
      <Stat label="已全額確認" value={money(orders.paid_amount)} />
      <Stat label="已收款" value={money(orders.received_amount)} />
      <Stat label="待收款" value={`${money(orders.unpaid_amount)}（${orders.unpaid_count} 筆）`} warn={orders.unpaid_count > 0} />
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

export function Milestones({ project, onChange }: { project: ProjectOut; onChange: (p: ProjectOut) => void }) {
  const toDrafts = (source: ProjectOut) => source.milestones.map(item => ({
    key: item.id, id: item.id, label: item.label, starts_at: item.starts_at, ends_at: item.ends_at,
    repeat_daily: item.repeat_daily, location: item.location,
  }));
  const [rows, setRows] = useState<MilestoneDraft[]>(() => toDrafts(project));
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(() => !project.milestones.some(item => item.starts_at) && project.timeline.length === 0);
  const [applying, setApplying] = useState(false);
  const [adopting, setAdopting] = useState(false);
  const adoptable = project.timeline.filter(item => item.source_type === "calendar_topic" || item.source_type === "agency_entry").length;
  const adopt = async () => {
    setAdopting(true);
    try {
      onChange(await projectsApi.adoptCalendar(project.id));
      toast.success("已搬進時程，之後在這裡改日期，行事曆會跟著更新");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "搬移失敗"));
    } finally {
      setAdopting(false);
    }
  };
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
      const saved = await projectsApi.setMilestones(project.id, rows.map(row => ({
        id: row.id, label: row.label, starts_at: row.starts_at, ends_at: row.ends_at,
        repeat_daily: row.repeat_daily, location: row.location,
      })));
      onChange(saved);
      setEditing(false);
      toast.success(saved.agency_id ? "時程已儲存，行事曆已更新" : "時程已儲存");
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
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-fg-primary!">時程</h2>
        {!editing && !applying && (
          <div className="flex flex-wrap gap-1">
            {adoptable > 0 && (
              <button type="button" className="btn btn-secondary min-h-11" disabled={adopting} onClick={() => void adopt()}>
                <CalendarCheck size={14} aria-hidden /> {adopting ? "搬移中…" : `行事曆項目搬進時程（${adoptable}）`}
              </button>
            )}
            <button type="button" className="btn btn-ghost min-h-11" onClick={() => setApplying(true)}>
              <Wand2 size={14} aria-hidden /> 套用流程
            </button>
            <button type="button" className="btn btn-ghost min-h-11" onClick={() => setEditing(true)}>
              <Pencil size={14} aria-hidden /> 編輯時程
            </button>
          </div>
        )}
      </div>
      {!editing && !applying && <Timeline project={project} onEdit={() => setEditing(true)} />}
      {applying && <ApplyFlow project={project} onDone={saved => { setApplying(false); if (saved) onChange(saved); }} />}
      {editing && <>
      <ul className="space-y-2">
        {rows.map(row => (
          <li key={row.key} className="grid gap-2 rounded-lg border border-border! p-2 lg:grid-cols-[9rem_1fr_1fr_10rem_1fr_auto] lg:items-center">
            <input aria-label="名稱" maxLength={100} className="input min-h-11" value={row.label} onChange={event => update(row.key, { label: event.target.value })} />
            <input aria-label={`${row.label} 開始`} type="datetime-local" className="input min-h-11" value={toLocalInput(row.starts_at)}
              onChange={event => update(row.key, { starts_at: fromLocalInput(event.target.value) })} />
            <input aria-label={`${row.label} 結束（選填）`} type="datetime-local" className="input min-h-11" value={toLocalInput(row.ends_at)}
              disabled={!row.starts_at} onChange={event => update(row.key, { ends_at: fromLocalInput(event.target.value) })} />
            <Toggle label="每天相同時段" ariaLabel={`${row.label} 每天相同時段`}
              checked={Boolean(row.repeat_daily)} disabled={!row.starts_at || !row.ends_at}
              onChange={repeat_daily => update(row.key, { repeat_daily })} />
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
          onClick={() => setRows(current => [...current, { key: crypto.randomUUID(), label: "新時程", starts_at: null, ends_at: null, repeat_daily: false, location: null }])}>
          <Plus size={14} aria-hidden /> 新增時程
        </button>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost min-h-11" onClick={() => { setRows(toDrafts(project)); setEditing(false); }}>取消</button>
          <button type="button" className="btn btn-primary min-h-11" disabled={!dirty || saving || rows.some(row => !row.label.trim())} onClick={() => void save()}>
            {saving ? "儲存中…" : "儲存時程"}
          </button>
        </div>
      </div>
      </>}
      <div className="flex flex-wrap items-end gap-2 border-t border-border! pt-3">
        <label className="space-y-1 text-xs text-fg-muted!">
          <span>同步到行事曆</span>
          <select className="input min-h-11" value={project.agency_id ?? ""} onChange={event => void setAgency(event.target.value)} disabled={agencies === null}>
            <option value="">不同步</option>
            {(agencies ?? []).map(agency => <option key={agency.id} value={agency.id}>{agency.name}</option>)}
          </select>
        </label>
        {project.milestones.some(item => item.calendar_entry_id) && (
          <span className="inline-flex min-h-11 items-center gap-1 text-xs text-fg-muted!">
            <CalendarCheck size={14} aria-hidden /> {project.milestones.filter(item => item.calendar_entry_id).length} 個已在行事曆
          </span>
        )}
      </div>
    </section>
  );
}

function ApplyFlow({ project, onDone }: { project: ProjectOut; onDone: (saved: ProjectOut | null) => void }) {
  const { flows, error } = useFlows();
  const [choice, setChoice] = useState<FlowChoice>({ flow: project.project_type, anchor: "" });
  const [busy, setBusy] = useState(false);
  const apply = async () => {
    setBusy(true);
    try {
      onDone(await projectsApi.applyFlow(project.id, { flow: choice.flow, anchor_date: choice.anchor || null }));
      toast.success("已套用流程，原本排好的日期沒有變動");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "套用失敗"));
      setBusy(false);
    }
  };
  if (error) return <p role="alert" className="text-sm text-danger!">{error}</p>;
  if (!flows) return <LoadingState title="正在載入活動時程" compact plain />;
  return (
    <div className="space-y-3">
      <FlowPicker flows={flows} value={choice} onChange={setChoice} />
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost min-h-11" onClick={() => onDone(null)}>取消</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={busy} onClick={() => void apply()}>
          {busy ? "套用中…" : "套用"}
        </button>
      </div>
    </div>
  );
}

/** 自訂時程與連結資料的日期排在同一條時間線，過去的淡化。 */
function Timeline({ project, onEdit }: { project: ProjectOut; onEdit: () => void }) {
  const now = Date.now();
  const entries = [
    ...project.milestones.flatMap(item => item.starts_at ? [{
      key: item.id, label: item.label, at: item.starts_at, end: item.ends_at,
      repeatDaily: item.repeat_daily, source: null as string | null, href: null as string | null, allDay: false,
    }] : []),
    ...project.timeline.map((item, index) => ({
      key: `auto-${index}`, label: item.label, at: item.starts_at, end: item.ends_at ?? null,
      repeatDaily: false, source: item.source_type, href: item.href ?? null, allDay: Boolean(item.all_day),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const undated = project.milestones.filter(item => !item.starts_at);
  return (
    <div className="space-y-2">
      {entries.length === 0 ? (
        <p className="text-sm text-fg-muted!">還沒有任何日期</p>
      ) : (
        <ol className="space-y-1">
          {entries.map(entry => {
            const past = new Date(entry.end ?? entry.at).getTime() < now;
            return (
              <li key={entry.key} className={`flex flex-wrap items-baseline gap-x-3 gap-y-0.5 rounded-lg px-1 py-1.5 text-sm ${past ? "text-fg-muted!" : "text-fg-primary!"}`}>
                <time dateTime={entry.at} className={`shrink-0 tabular-nums ${entry.repeatDaily ? "max-w-full" : "w-28"}`}>
                  {entry.repeatDaily && entry.end
                    ? `${formatDateTime(entry.at)}–${formatDateTime(entry.end)}（每日）`
                    : entry.allDay
                      ? entry.end ? `${formatDate(entry.at)}–${formatDate(entry.end)}` : formatDate(entry.at)
                      : formatDateTime(entry.at)}
                </time>
                {entry.href ? <Link href={entry.href} className="min-w-0 flex-1">{entry.label}</Link> : <span className="min-w-0 flex-1">{entry.label}</span>}
                <span className="text-xs text-fg-muted!">{entry.source ? LINK_META[entry.source] ?? entry.source : ""}{!past && `${entry.source ? "・" : ""}${relativeTime(entry.at)}`}</span>
              </li>
            );
          })}
        </ol>
      )}
      {undated.length > 0 && (
        <p className="text-xs text-fg-muted!">
          未定日期：{undated.map(item => item.label).join("、")}
          <button type="button" className="btn btn-ghost ml-1 min-h-11 text-xs" onClick={onEdit}>填日期</button>
        </p>
      )}
    </div>
  );
}

export function Steps({ project, busyStep, onChange, onRun }: {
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
  const nextStepId = project.steps.find(step => !stepDone(step))?.id;

  return (
    <section aria-label="步驟" className="space-y-3 rounded-[var(--radius-lg)] border border-border! bg-surface! p-4">
      <h2 className="text-base font-semibold text-fg-primary!">步驟</h2>
      <ol className="space-y-1.5">
        {project.steps.map(step => (
          <li key={step.id} className="flex flex-wrap items-center gap-2 rounded-lg px-1 py-1">
            <button type="button" role="checkbox" aria-checked={stepDone(step)} aria-label={`${step.label} 完成`}
              className={`flex h-11 w-11 items-center justify-center rounded-lg border ${stepDone(step) ? "border-success! bg-success-soft! text-success!" : "border-border!"}`}
              disabled={Boolean(step.auto_done)} onClick={() => void toggle(step)}>
              {stepDone(step) && <Check size={16} aria-hidden />}
            </button>
            <span className={`min-w-0 flex-1 text-sm ${stepDone(step) ? "text-fg-muted! line-through" : "text-fg-primary!"}`}>{step.label}</span>
            {step.auto_done && <span className="text-xs text-success!">已自動完成</span>}
            {step.action && ACTION_LABEL[step.action] && !stepDone(step) && step.id !== nextStepId && (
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

const LINK_ACTION: Record<string, string> = {
  survey: "寄信給填答者",
  document: "轉成寄信",
  product_category: "催繳",
  agency_entry: "寄提醒信",
};

type LinksProps = {
  project: ProjectOut; onChange: (p: ProjectOut) => void; pickerType: string; setPickerType: (type: string) => void;
  busyId: string | null; onAction: (link: ProjectLinkOut) => void;
  ref: React.Ref<HTMLElement>;
};

export function Links({ project, onChange, pickerType, setPickerType, busyId, onAction, ref }: LinksProps) {
  const { candidates, unavailable } = useLinkCandidates(true);
  const [finding, setFinding] = useState(false);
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
  const findRelated = async () => {
    setFinding(true);
    try {
      const updated = await projectsApi.discover(project.id);
      const added = updated.links.length - project.links.length;
      onChange(updated);
      toast.success(added > 0 ? `找到並連結 ${added} 筆相關資料` : "沒有找到新的相關資料");
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "搜尋失敗"));
    } finally {
      setFinding(false);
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
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-fg-primary!">相關資料</h2>
        <button type="button" className="btn btn-ghost min-h-11" disabled={finding} onClick={() => void findRelated()}>
          {finding ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Search size={14} aria-hidden />} 找出同名資料
        </button>
      </div>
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
              {LINK_ACTION[link.target_type] && (
                <button type="button" className="btn btn-ghost min-h-11 text-xs" disabled={busyId === link.id} onClick={() => onAction(link)}>
                  {busyId === link.id && <Loader2 size={13} className="animate-spin" aria-hidden />}
                  {LINK_ACTION[link.target_type]}
                </button>
              )}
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
          {Object.entries(LINK_META).filter(([type]) => type !== "agency_entry").map(([type, label]) => <option key={type} value={type}>{label}</option>)}
        </select>
        <select aria-label="要連結的資料" className="input min-h-11" value={pickerId} disabled={!pickerType || candidates === null}
          onChange={event => setPickerId(event.target.value)}>
          <option value="">{candidates === null ? "載入中…" : unavailable[pickerType] ?? (options.length ? "選擇" : "沒有可連結的資料")}</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="button" className="btn btn-primary min-h-11" disabled={!pickerId || busy} onClick={() => void add(pickerType, pickerId)}>連結</button>
      </div>
      {Object.keys(unavailable).length > 0 && (
        <ul className="space-y-0.5 text-xs text-warning!">
          {Object.entries(unavailable).map(([type, reason]) => <li key={type}>{LINK_META[type]}：{reason}</li>)}
        </ul>
      )}
    </section>
  );
}
