"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft } from "lucide-react";
import { LoadingState } from "@/components/ui/LoadingState";
import { apiErrorMessage, documentsApi, emailApi, projectsApi, surveysApi } from "@/lib/api";
import type { ProjectLinkOut, ProjectOut, ProjectStepOut, SurveyOut, SurveyResponseAdminItem } from "@/lib/types";
import { emailDraftHref } from "@/components/surveys/SurveyFollowUpModals";
import { buildDocumentEmailDraft, buildEntryEmailDraft } from "@/components/documents/documentFollowUp";
import {
  Header, Links, Milestones, NowPanel, OrdersCard, Steps,
} from "./ProjectDetailSections";

const SurveyEmailModal = dynamic(
  () => import("@/components/surveys/SurveyFollowUpModals").then(module => module.SurveyEmailModal),
  { ssr: false },
);
const SurveyPositionModal = dynamic(
  () => import("@/components/surveys/SurveyFollowUpModals").then(module => module.SurveyPositionModal),
  { ssr: false },
);

type SurveyFlow = { kind: "email" | "positions"; stepId?: string; survey: SurveyOut; responses: SurveyResponseAdminItem[] };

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
  const afterDraft = useCallback(async (stepId: string | undefined, messageId: string) => {
    if (!project) return;
    await projectsApi.addLink(project.id, { target_type: "email_message", target_id: messageId }).catch(() => null);
    if (stepId) await projectsApi.setStepDone(project.id, stepId, true).catch(() => null);
  }, [project]);

  const createDraft = async (stepId: string | undefined, draft: Parameters<typeof emailApi.createMessage>[0]) => {
    const message = await emailApi.createMessage(draft);
    await afterDraft(stepId, message.id);
    toast.success("草稿已建立，檢查內容後再寄出");
    router.push(emailDraftHref(message.id, returnTo));
  };

  const linked = (type: string) => project?.links.filter(link => link.target_type === type) ?? [];

  const openSurveyFlow = async (kind: SurveyFlow["kind"], surveyId: string, stepId?: string) => {
    const [detail, responses] = await Promise.all([
      surveysApi.get(surveyId),
      surveysApi.responses(surveyId, { limit: 1000 }),
    ]);
    if (responses.length === 0) {
      toast.info("問卷還沒有人填答");
      return;
    }
    setSurveyFlow({ kind, stepId, survey: detail, responses });
  };

  const documentDraft = async (documentId: string, stepId?: string) => {
    const detail = await documentsApi.get(documentId);
    await createDraft(stepId, buildDocumentEmailDraft(detail, `${window.location.origin}/documents/${detail.id}`));
  };

  const reminderDraft = async (label: string, startsAt: string, location: string | null, stepId?: string) => {
    await createDraft(stepId, buildEntryEmailDraft({
      title: label.startsWith(project?.title ?? "") ? label : `${project?.title}｜${label}`,
      summary: project?.description ?? null,
      occurred_on: null,
      end_on: null,
      starts_at: startsAt,
      location: location ?? project?.location ?? null,
      link_url: null,
    }));
  };

  /** 相關資料每一列的快捷操作。 */
  const runLinkAction = async (link: ProjectLinkOut) => {
    if (!project) return;
    setBusyStep(link.id);
    try {
      if (link.target_type === "survey") return await openSurveyFlow("email", link.target_id);
      if (link.target_type === "document") return await documentDraft(link.target_id);
      if (link.target_type === "product_category") {
        return router.push(
          `/shop/council-orders?tab=orders&category_id=${encodeURIComponent(link.target_id)}`,
        );
      }
      if (link.target_type === "agency_entry") {
        const item = project.timeline.find(entry => entry.source_type === "agency_entry" && entry.label === link.title);
        if (!item) return void toast.info("這個行事曆項目沒有日期");
        return await reminderDraft(item.label, item.starts_at, null);
      }
    } catch (cause) {
      toast.error(apiErrorMessage(cause, "操作失敗"));
    } finally {
      setBusyStep(null);
    }
  };

  const requireLink = (type: string, message: string) => {
    toast.info(message);
    setPickerType(type);
    linksRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const runStep = async (step: ProjectStepOut) => {
    if (!project) return;
    const go = (href: string) => router.push(href);
    const projectContextHref = (path: string, extra: Record<string, string> = {}) => {
      const params = new URLSearchParams({
        project_id: project.id,
        project_title: project.title,
        ...extra,
      });
      if (project.org_id) params.set("project_org_id", project.org_id);
      return `${path}?${params.toString()}`;
    };
    setBusyStep(step.id);
    try {
      switch (step.action) {
        case "link_category":
          return requireLink("product_category", "選擇這個活動的商品分類，訂單就會算進這裡");
        case "budget_node":
          return requireLink("budget_node", "選擇活動預算節點");
        case "announcement": {
          const existing = linked("announcement")[0];
          if (existing) return go(`/announcements/${encodeURIComponent(existing.target_id)}/edit`);
          return go(projectContextHref("/announcements/new"));
        }
        case "survey":
          return go(projectContextHref("/surveys/new"));
        case "merchandise_winners_email":
          return go(projectContextHref("/merchandise-submissions/admin", {
            project_step_id: step.id,
            project_action: "winner_email",
          }));
        case "merchandise_tryout_email":
          return go(projectContextHref("/merchandise-submissions/admin", {
            project_step_id: step.id,
            project_action: "model_tryout_email",
          }));
        case "payment_reminder":
        case "class_payments":
          return go("/shop/council-orders");
        case "meeting_notice":
        case "meeting_record": {
          const milestone = project.milestones.find(item => item.starts_at);
          const category = step.action === "meeting_notice" ? "meeting_notice" : "record";
          return go(projectContextHref("/documents/new", {
            category,
            ...(milestone?.starts_at ? { meeting_time: milestone.starts_at } : {}),
            ...(milestone?.location || project.location
              ? { meeting_location: milestone?.location || project.location || "" }
              : {}),
          }));
        }
        case "calendar_sync":
          return await syncCalendar(step);
        case "survey_email":
        case "survey_positions": {
          const survey = linked("survey")[0];
          if (!survey) return requireLink("survey", "先連結報名問卷");
          return await openSurveyFlow(step.action === "survey_email" ? "email" : "positions", survey.target_id, step.id);
        }
        case "document_email": {
          const document = linked("document")[0];
          if (!document) return requireLink("document", "先連結開會通知公文");
          return await documentDraft(document.target_id, step.id);
        }
        case "calendar_email": {
          const now = Date.now();
          const dated = [
            ...project.milestones.flatMap(item => item.starts_at ? [{ label: item.label, at: item.starts_at, location: item.location }] : []),
            ...project.timeline.map(item => ({ label: item.label, at: item.starts_at, location: null })),
          ].sort((a, b) => a.at.localeCompare(b.at));
          const target = dated.find(item => new Date(item.at).getTime() >= now) ?? dated.at(-1);
          if (!target) {
            toast.info("先在時程填上日期");
            return;
          }
          return await reminderDraft(target.label, target.at, target.location ?? null, step.id);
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

  const syncCalendar = async (step: ProjectStepOut) => {
    if (!project) return;
    if (!project.agency_id) {
      toast.info("先在時程選擇要同步的機關行事曆");
      return;
    }
    // 與手動新增的行事曆一致，同步後直接公開
    const result = await projectsApi.syncCalendar(project.id, true);
    await projectsApi.setStepDone(project.id, step.id, true);
    toast.success(`行事曆已更新：新增 ${result.created}、更新 ${result.updated}${result.skipped ? `，${result.skipped} 個沒有日期` : ""}`);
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
    return (
      <div className="flex justify-center py-16">
        <LoadingState title="正在載入專案" compact />
      </div>
    );
  }

  return (
    <div className="mx-auto min-w-0 max-w-4xl space-y-5">
      <Link href="/projects" className="inline-flex min-h-11 items-center gap-1 text-sm text-fg-muted! no-underline">
        <ArrowLeft size={14} aria-hidden /> 活動與事情
      </Link>
      <Header project={project} onChange={setProject} onDeleted={() => router.push("/projects")} />
      <NowPanel project={project} busyStep={busyStep} onRun={step => void runStep(step)} />
      {project.orders && <OrdersCard project={project} />}
      <Milestones project={project} onChange={setProject} />
      <Steps project={project} busyStep={busyStep} onChange={setProject} onRun={step => void runStep(step)} />
      <Links ref={linksRef} project={project} onChange={setProject} pickerType={pickerType} setPickerType={setPickerType}
        busyId={busyStep} onAction={link => void runLinkAction(link)} />

      {surveyFlow?.kind === "email" && (
        <SurveyEmailModal
          surveyId={surveyFlow.survey.id}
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
          surveyId={surveyFlow.survey.id}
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
