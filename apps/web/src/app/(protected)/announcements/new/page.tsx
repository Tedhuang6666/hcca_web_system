"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { announcementsApi, projectsApi, apiErrorMessage } from "@/lib/api";
import AnnouncementEditor from "@/components/announcements/AnnouncementEditor";
import AnnouncementAudiencePicker, {
  type AudienceValue,
} from "@/components/announcements/AnnouncementAudiencePicker";
import { contentFromMarkdown } from "@/components/announcements/announcementContent";
import { usePermissions } from "@/hooks/usePermissions";
import { useDraftAutosave } from "@/hooks/useDraftAutosave";
import { orgsApi } from "@/lib/api/orgs";
import type { OrgRead } from "@/lib/types";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "@/lib/datetime-local";

const DEFAULT_AUDIENCE: AudienceValue = {
  audience_type: "all",
  audience_org_ids: [],
  audience_user_ids: [],
};

type AnnouncementDraft = {
  title: string;
  markdown: string;
  orgId: string;
  publishedAt: string;
  expiresAt: string;
  isUrgent: boolean;
  urgentUntil: string;
  linkUrl: string;
  linkLabel: string;
  showOnEveryVisit: boolean;
};

export default function NewAnnouncementPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const projectId = searchParams.get("project_id") ?? "";
  const projectTitle = searchParams.get("project_title")?.slice(0, 200) ?? "";
  const projectOrgId = searchParams.get("project_org_id") ?? "";
  const sourceCategoryId = searchParams.get("source_category") ?? "";
  const sourceCategoryName = searchParams.get("category_name")?.slice(0, 200) ?? "";
  const sourceTitle = searchParams.get("title")?.slice(0, 200) ?? "";
  const sourceLinkUrl = searchParams.get("link_url") ?? "";
  const sourceLinkLabel = searchParams.get("link_label")?.slice(0, 60) ?? "";
  const sourceExpiresAt = searchParams.get("expires_at") ?? "";
  const hasFutureSourceExpiry = Number.isFinite(Date.parse(sourceExpiresAt))
    && Date.parse(sourceExpiresAt) > Date.now();
  const sourcePresetApplied = useRef(false);
  const { can } = usePermissions();
  const [title, setTitle] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [orgs, setOrgs] = useState<OrgRead[]>([]);
  const [orgId, setOrgId] = useState("");
  const [publishedAt, setPublishedAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const initialPublishedAt = useRef("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [urgentUntil, setUrgentUntil] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [showOnEveryVisit, setShowOnEveryVisit] = useState(false);
  const [audience, setAudience] = useState<AudienceValue>(DEFAULT_AUDIENCE);
  const [saving, setSaving] = useState(false);
  const canPublish = can("announcement:publish");
  const canUrgent = can("announcement:set_urgent");
  useEffect(() => {
    orgsApi.list({ active_only: true })
      .then((items) => {
        setOrgs(items);
        if (projectOrgId && items.some((org) => org.id === projectOrgId)) {
          setOrgId((current) => current || projectOrgId);
        }
      })
      .catch((error) => toast.error(apiErrorMessage(error, "載入公告機關失敗")));
  }, [projectOrgId]);
  useEffect(() => {
    const current = toDateTimeLocalValue(new Date().toISOString());
    initialPublishedAt.current = current;
    setPublishedAt((value) => value || current);
  }, []);
  useEffect(() => {
    if (!sourceCategoryId || sourcePresetApplied.current) return;
    sourcePresetApplied.current = true;
    setTitle(sourceTitle || `${sourceCategoryName}｜開放預購`);
    setMarkdown("商品已開放預購，歡迎選購。");
    const internalLink = sourceLinkUrl.startsWith("/") && !sourceLinkUrl.startsWith("//")
      ? sourceLinkUrl
      : "";
    setLinkUrl(internalLink);
    setLinkLabel(internalLink ? sourceLinkLabel || "前往預購" : "");
    setExpiresAt(hasFutureSourceExpiry ? toDateTimeLocalValue(sourceExpiresAt) : "");
  }, [hasFutureSourceExpiry, sourceCategoryId, sourceCategoryName, sourceExpiresAt, sourceLinkLabel, sourceLinkUrl, sourceTitle]);
  useEffect(() => {
    if (!projectId || !projectTitle || sourceCategoryId) return;
    setTitle(current => current || `${projectTitle}｜公告`);
  }, [projectId, projectTitle, sourceCategoryId]);
  const draftValue = useMemo<AnnouncementDraft>(() => ({
    title,
    markdown,
    orgId,
    publishedAt,
    expiresAt,
    isUrgent,
    urgentUntil,
    linkUrl,
    linkLabel,
    showOnEveryVisit,
  }), [expiresAt, isUrgent, linkLabel, linkUrl, markdown, orgId, publishedAt, showOnEveryVisit, title, urgentUntil]);
  const restoreDraft = useCallback((draft: AnnouncementDraft) => {
    setTitle(draft.title ?? "");
    setMarkdown(draft.markdown ?? "");
    setOrgId(draft.orgId ?? "");
    setPublishedAt(draft.publishedAt ?? "");
    setExpiresAt(draft.expiresAt ?? "");
    setIsUrgent(Boolean(draft.isUrgent));
    setUrgentUntil(draft.urgentUntil ?? "");
    setLinkUrl(draft.linkUrl ?? "");
    setLinkLabel(draft.linkLabel ?? "");
    setShowOnEveryVisit(Boolean(draft.showOnEveryVisit));
    toast.info("已復原未送出的公告草稿");
  }, []);
  const { clearDraft, flushDraft } = useDraftAutosave({
    key: sourceCategoryId
      ? `announcements:category:${sourceCategoryId}`
      : projectId ? `announcements:project:${projectId}` : "announcements:new",
    value: draftValue,
    onRestore: restoreDraft,
    isEmpty: useCallback((draft: AnnouncementDraft) => (
      !(draft.title ?? "").trim()
      && !(draft.markdown ?? "").trim()
      && !draft.orgId
      && (!draft.publishedAt || draft.publishedAt === initialPublishedAt.current)
      && !draft.expiresAt
      && !draft.isUrgent
      && !draft.urgentUntil
      && !draft.linkUrl
      && !draft.linkLabel
      && !draft.showOnEveryVisit
    ), []),
  });
  const save = async (publish: boolean) => {
    if (!title.trim()) {
      toast.error("請輸入公告標題");
      return;
    }
    const publishedAtIso = fromDateTimeLocalValue(publishedAt);
    const expiresAtIso = expiresAt ? fromDateTimeLocalValue(expiresAt) : null;
    if (!publishedAtIso) {
      toast.error("請設定公告時間");
      return;
    }
    if (expiresAt && !expiresAtIso) {
      toast.error("公告截止時間格式無效");
      return;
    }
    if (expiresAtIso && Date.parse(expiresAtIso) <= Date.parse(publishedAtIso)) {
      toast.error("公告截止時間須晚於公告時間");
      return;
    }
    if (audience.audience_type === "orgs" && audience.audience_org_ids.length === 0) {
      toast.error("對象為特定組織時，請至少選擇一個組織");
      return;
    }
    if (audience.audience_type === "members" && audience.audience_user_ids.length === 0) {
      toast.error("對象為特定成員時，請至少選擇一位成員");
      return;
    }
    setSaving(true);
    try {
      const created = await announcementsApi.create({
        title: title.trim(),
        content: contentFromMarkdown(markdown),
        org_id: orgId || null,
        published_at: publishedAtIso,
        expires_at: expiresAtIso,
        is_urgent: canUrgent ? isUrgent : false,
        urgent_until: canUrgent && isUrgent && urgentUntil
          ? new Date(urgentUntil).toISOString()
          : null,
        link_url: linkUrl.trim() || null,
        link_label: linkUrl.trim() ? linkLabel.trim() || null : null,
        show_on_every_visit: canUrgent && isUrgent && showOnEveryVisit,
        audience_type: audience.audience_type,
        audience_org_ids: audience.audience_org_ids,
        audience_user_ids: audience.audience_user_ids,
      });
      if (publish && canPublish) {
        await announcementsApi.publish(created.id);
      }
      let projectLinkError = "";
      if (projectId) {
        try {
          await projectsApi.addLink(projectId, { target_type: "announcement", target_id: created.id });
        } catch (linkError) {
          projectLinkError = apiErrorMessage(linkError, "無法連結活動");
        }
      }
      clearDraft();
      toast.success(publish && canPublish ? "公告已發布" : "公告草稿已建立");
      if (projectLinkError) toast.error(`公告已建立，但${projectLinkError}`);
      router.push(projectId && !projectLinkError
        ? `/projects/${encodeURIComponent(projectId)}`
        : `/announcements/${created.id}/edit`);
    } catch (e) {
      flushDraft();
      toast.error(apiErrorMessage(e, "建立公告失敗"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-xl font-semibold">新增公告</h1>
        <Link
          href={projectId ? `/projects/${encodeURIComponent(projectId)}` : "/announcements"}
          className="btn btn-ghost min-h-11 w-full justify-center sm:w-auto">
          {projectId ? "返回活動" : "取消"}
        </Link>
      </div>
      {projectId && (
        <p className="break-words text-sm text-fg-secondary!" role="status">
          {projectTitle ? `「${projectTitle}」活動的公告；` : "此活動的公告；"}儲存後會自動加入活動，發布仍由你決定。
        </p>
      )}
      {sourceCategoryName && (
        <p className="break-words text-sm text-fg-secondary!" role="status">
          已從「{sourceCategoryName}」帶入預購標題、訂購連結{hasFutureSourceExpiry ? "與截止時間" : ""}；檢查內容後再儲存草稿。
        </p>
      )}

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className="input min-h-11 w-full text-lg"
        placeholder="公告標題"
        maxLength={200}
      />

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold">公告資訊</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="min-w-0 space-y-1 text-sm">
            <span>公告機關</span>
            <select value={orgId} onChange={(event) => setOrgId(event.target.value)} className="input w-full">
              <option value="">全站公告</option>
              {orgs.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}
            </select>
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>公告時間</span>
            <input
              type="datetime-local"
              value={publishedAt}
              onChange={(event) => setPublishedAt(event.target.value)}
              className="input w-full"
              required
              step={60}
            />
            <span className="block text-xs text-fg-muted!">可回填之前公告的原始時間。</span>
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>公告截止時間（選填）</span>
            <input
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
              className="input w-full"
              step={60}
            />
          </label>
        </div>
      </section>

      <AnnouncementEditor
        value={markdown}
        onChange={setMarkdown}
        media={[]}
        canManageMedia={false}
      />

      <AnnouncementAudiencePicker onChange={setAudience} />

      <section className="card space-y-3 p-4">
        <div>
          <h2 className="text-sm font-semibold">行動連結</h2>
          <p className="mt-1 break-words text-xs text-fg-muted!">
            選填，支援站內路徑或完整 HTTP(S) 網址。
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <label className="min-w-0 space-y-1 text-sm">
            <span>連結網址</span>
            <input
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              className="input w-full"
              placeholder="https://example.com 或 /merchandise-submissions"
              maxLength={500}
            />
          </label>
          <label className="min-w-0 space-y-1 text-sm">
            <span>按鈕文字</span>
            <input
              value={linkLabel}
              onChange={(e) => setLinkLabel(e.target.value)}
              className="input w-full"
              placeholder="前往連結"
              maxLength={60}
              disabled={!linkUrl.trim()}
            />
          </label>
        </div>
      </section>


      {canUrgent && (
        <section className="card p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm">
              <input
                type="checkbox"
                checked={isUrgent}
                onChange={(e) => setIsUrgent(e.target.checked)}
              />
              設為重要公告
            </label>
            <label className="min-w-0 space-y-1 text-sm">
              <span>重要公告彈窗截止時間</span>
              <input
                type="datetime-local"
                value={urgentUntil}
                onChange={(e) => setUrgentUntil(e.target.value)}
                className="input sm:!w-64"
                disabled={!isUrgent}
              />
            </label>
          </div>
          <p className="mt-2 break-words text-xs text-fg-muted!">
            不設定截止時間時，重要公告會持續顯示到手動關閉。
          </p>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showOnEveryVisit}
              onChange={(e) => setShowOnEveryVisit(e.target.checked)}
              disabled={!isUrgent}
            />
            每次進入時顯示
          </label>
        </section>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn btn-secondary min-h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={() => save(false)}>
          儲存草稿
        </button>
        {canPublish && (
          <button type="button" className="btn btn-primary min-h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={() => save(true)}>
            發布
          </button>
        )}
      </div>
    </div>
  );
}
