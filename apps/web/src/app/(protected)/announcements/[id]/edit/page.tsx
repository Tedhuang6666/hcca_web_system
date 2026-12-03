"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import { announcementsApi, apiErrorMessage } from "@/lib/api";
import type { AnnouncementMediaOut, AnnouncementOut } from "@/lib/types";
import AnnouncementEditor from "@/components/announcements/AnnouncementEditor";
import AnnouncementAudiencePicker, {
  type AudienceValue,
} from "@/components/announcements/AnnouncementAudiencePicker";
import { contentFromMarkdown, markdownFromContent } from "@/components/announcements/announcementContent";
import { usePermissions } from "@/hooks/usePermissions";
import { useDraftAutosave } from "@/hooks/useDraftAutosave";
import { confirmAction } from "@/components/ui/ConfirmDialog";
import { LoadingState } from "@/components/ui/LoadingState";
import { orgsApi } from "@/lib/api/orgs";
import type { OrgRead } from "@/lib/types";
import { fromDateTimeLocalValue, toDateTimeLocalValue } from "@/lib/datetime-local";

const DEFAULT_AUDIENCE: AudienceValue = {
  audience_type: "all",
  audience_org_ids: [],
  audience_user_ids: [],
};

type AnnouncementEditDraft = {
  title: string;
  markdown: string;
  orgId: string;
  publishedAt: string;
  expiresAt: string;
  linkUrl: string;
  linkLabel: string;
};

export default function EditAnnouncementPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can } = usePermissions();
  const [item, setItem] = useState<AnnouncementOut | null>(null);
  const [title, setTitle] = useState("");
  const [markdown, setMarkdown] = useState("");
  const [orgs, setOrgs] = useState<OrgRead[]>([]);
  const [orgId, setOrgId] = useState("");
  const [publishedAt, setPublishedAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [urgentUntil, setUrgentUntil] = useState("");
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [showOnEveryVisit, setShowOnEveryVisit] = useState(false);
  const [media, setMedia] = useState<AnnouncementMediaOut[]>([]);
  const [audience, setAudience] = useState<AudienceValue>(DEFAULT_AUDIENCE);
  const [saving, setSaving] = useState(false);

  const canEdit = can("announcement:edit");
  const canPublish = can("announcement:publish");
  const canUrgent = can("announcement:set_urgent");
  const canMedia = can("announcement:media_manage");
  const draftValue = useMemo<AnnouncementEditDraft>(
    () => ({ title, markdown, orgId, publishedAt, expiresAt, linkUrl, linkLabel }),
    [expiresAt, linkLabel, linkUrl, markdown, orgId, publishedAt, title],
  );
  const originalDraft = useMemo<AnnouncementEditDraft | null>(() => item ? ({
    title: item.title,
    markdown: markdownFromContent(item.content),
    orgId: item.org_id ?? "",
    publishedAt: toDateTimeLocalValue(item.published_at ?? item.created_at),
    expiresAt: toDateTimeLocalValue(item.expires_at),
    linkUrl: item.link_url ?? "",
    linkLabel: item.link_label ?? "",
  }) : null, [item]);
  const restoreDraft = useCallback((draft: AnnouncementEditDraft) => {
    setTitle(draft.title ?? "");
    setMarkdown(draft.markdown ?? "");
    setOrgId(draft.orgId ?? "");
    setPublishedAt(draft.publishedAt ?? "");
    setExpiresAt(draft.expiresAt ?? "");
    setLinkUrl(draft.linkUrl ?? "");
    setLinkLabel(draft.linkLabel ?? "");
    toast.info("已復原未儲存的公告編輯草稿");
  }, []);
  const { clearDraft, flushDraft } = useDraftAutosave({
    key: `announcements:${id}:edit`,
    value: draftValue,
    onRestore: restoreDraft,
    enabled: Boolean(item),
    isEmpty: useCallback((draft: AnnouncementEditDraft) => {
      if (!originalDraft) return true;
      return JSON.stringify(draft) === JSON.stringify(originalDraft);
    }, [originalDraft]),
  });

  useEffect(() => {
    announcementsApi.get(id)
      .then((data) => {
        setItem(data);
        setTitle(data.title);
        setMarkdown(markdownFromContent(data.content));
        setOrgId(data.org_id ?? "");
        setPublishedAt(toDateTimeLocalValue(data.published_at ?? data.created_at));
        setExpiresAt(toDateTimeLocalValue(data.expires_at));
        setIsUrgent(data.is_urgent);
        setUrgentUntil(toDateTimeLocalValue(data.urgent_until));
        setLinkUrl(data.link_url ?? "");
        setLinkLabel(data.link_label ?? "");
        setShowOnEveryVisit(data.show_on_every_visit);
        setMedia(data.media);
      })
      .catch((e) => toast.error(apiErrorMessage(e, "載入公告失敗")));
  }, [id]);

  useEffect(() => {
    orgsApi.list({ active_only: true })
      .then(setOrgs)
      .catch((error) => toast.error(apiErrorMessage(error, "載入公告機關失敗")));
  }, []);

  const saveContent = async () => {
    if (!canEdit || !item) return;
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
      const updated = await announcementsApi.update(item.id, {
        title: title.trim(),
        content: contentFromMarkdown(markdown),
        org_id: orgId || null,
        published_at: publishedAtIso,
        expires_at: expiresAtIso,
        link_url: linkUrl.trim() || null,
        link_label: linkUrl.trim() ? linkLabel.trim() || null : null,
        audience_type: audience.audience_type,
        audience_org_ids: audience.audience_org_ids,
        audience_user_ids: audience.audience_user_ids,
      });
      setItem(updated);
      clearDraft();
      toast.success("公告已儲存");
    } catch (e) {
      flushDraft();
      toast.error(apiErrorMessage(e, "儲存失敗"));
    } finally {
      setSaving(false);
    }
  };

  const saveUrgent = async () => {
    if (!canUrgent || !item) return;
    setSaving(true);
    try {
      const updated = await announcementsApi.setUrgent(item.id, {
        is_urgent: isUrgent,
        urgent_until: fromDateTimeLocalValue(urgentUntil),
        show_on_every_visit: isUrgent && showOnEveryVisit,
      });
      setItem(updated);
      toast.success("重要公告設定已更新");
    } catch (e) {
      toast.error(apiErrorMessage(e, "更新重要公告設定失敗"));
    } finally {
      setSaving(false);
    }
  };

  const togglePublish = async () => {
    if (!canPublish || !item) return;
    setSaving(true);
    try {
      const updated = item.is_published
        ? await announcementsApi.unpublish(item.id)
        : await announcementsApi.publish(item.id);
      setItem(updated);
      toast.success(updated.is_published ? "公告已發布" : "公告已取消發布");
    } catch (e) {
      toast.error(apiErrorMessage(e, "發布狀態更新失敗"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!canEdit || !item || !(await confirmAction({
      title: "確定刪除這則公告？",
      description: "公告將從系統移除，刪除後無法復原。",
      danger: true,
    }))) return;
    setSaving(true);
    try {
      await announcementsApi.delete(item.id);
      toast.success("公告已刪除");
      router.push("/announcements");
    } catch (e) {
      toast.error(apiErrorMessage(e, "刪除失敗"));
      setSaving(false);
    }
  };

  if (!item) {
    return (
      <div className="flex justify-center py-20">
        <LoadingState title="正在載入公告" compact />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold">編輯公告</h1>
          <p className="mt-1 break-words text-sm text-fg-muted!">
            {item.is_published ? "已發布" : "草稿"} · 公告人：{item.author_name || "未命名"}
          </p>
        </div>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          <Link href={`/announcements/${item.id}`} className="btn btn-ghost min-h-11 w-full justify-center sm:w-auto">查看</Link>
          {canPublish && (
            <button type="button" className="btn btn-secondary min-h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={togglePublish}>
              {item.is_published ? "取消發布" : "發布"}
            </button>
          )}
          {canEdit && (
            <button type="button" className="btn btn-danger-ghost min-h-11 w-full justify-center sm:w-auto" disabled={saving} onClick={remove}>
              刪除
            </button>
          )}
        </div>
      </div>

      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        className="input min-h-11 w-full text-lg"
        placeholder="公告標題"
        maxLength={200}
        disabled={!canEdit}
      />

      {canEdit && (
        <section className="card space-y-3 p-4">
          <h2 className="text-sm font-semibold">公告資訊</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="min-w-0 space-y-1 text-sm">
              <span>公告機關</span>
              <select value={orgId} onChange={(event) => setOrgId(event.target.value)} className="input w-full">
                <option value="">全站公告</option>
                {item.org_id && !orgs.some((org) => org.id === item.org_id) && (
                  <option value={item.org_id}>{item.org_name || "已停用機關"}</option>
                )}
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
                disabled={!canEdit}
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
                disabled={!canEdit}
              />
            </label>
          </div>
        </section>
      )}

      <AnnouncementEditor
        value={markdown}
        onChange={setMarkdown}
        announcementId={item.id}
        media={media}
        canManageMedia={canMedia}
        onMediaUploaded={(uploaded) => setMedia((current) => [...current, uploaded])}
      />

      {canEdit && (
        <section className="card space-y-3 p-4">
          <div>
            <h2 className="text-sm font-semibold">行動連結</h2>
            <p className="mt-1 break-words text-xs text-fg-muted!">
              支援站內路徑或完整 HTTP(S) 網址。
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
      )}

      {canEdit && (
        <>
          <AnnouncementAudiencePicker
            initialType={item.audience_type}
            initialOrgs={item.audience_orgs}
            initialMembers={item.audience_members}
            onChange={setAudience}
          />
        </>
      )}

      {canUrgent && (
        <section className="card p-4">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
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
            <button type="button" className="btn btn-secondary min-h-11 w-full shrink-0 justify-center lg:w-auto" disabled={saving} onClick={saveUrgent}>
              更新重要公告設定
            </button>
          </div>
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
        <button type="button" className="btn btn-primary min-h-11 w-full justify-center sm:w-auto" disabled={!canEdit || saving} onClick={saveContent}>
          儲存內容
        </button>
      </div>
    </div>
  );
}
