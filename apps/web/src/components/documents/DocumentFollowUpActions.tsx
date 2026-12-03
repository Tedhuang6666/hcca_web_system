"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Modal from "@/components/ui/Modal";
import { LoadingState } from "@/components/ui/LoadingState";
import EntryForm from "@/app/(admin)/admin/agencies/EntryForm";
import LinkToProjectAction from "@/components/projects/LinkToProjectAction";
import { agenciesApi, apiErrorMessage, emailApi } from "@/lib/api";
import type { AgencyCalendarTopicOut, AgencyManageOut, DocumentOut, EmailPosition } from "@/lib/types";
import { buildDocumentEmailDraft, documentCalendarInitial, isMeetingDocument } from "./documentFollowUp";

type Props = {
  doc: DocumentOut;
  canEmail: boolean;
  canCalendar: boolean;
};

function CalendarModal({ doc, documentUrl, onClose }: { doc: DocumentOut; documentUrl: string; onClose: () => void }) {
  const [agencies, setAgencies] = useState<AgencyManageOut[] | null>(null);
  const [agencyId, setAgencyId] = useState("");
  const [topics, setTopics] = useState<AgencyCalendarTopicOut[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    agenciesApi.manageable()
      .then(list => {
        setAgencies(list);
        const own = list.find(agency => agency.org_id === doc.org_id) ?? (list.length === 1 ? list[0] : undefined);
        if (own) setAgencyId(own.id);
      })
      .catch(cause => setError(apiErrorMessage(cause, "無法載入可維護的機關")));
  }, [doc.org_id]);

  useEffect(() => {
    if (!agencyId) return;
    setTopics(null);
    agenciesApi.calendarTopics(agencyId)
      .then(setTopics)
      .catch(() => setTopics([]));
  }, [agencyId]);

  return (
    <Modal title="加入行事曆" size="2xl" onClose={onClose}>
      {error ? (
        <p role="alert" className="text-sm text-danger!">{error}</p>
      ) : !agencies ? (
        <div className="flex justify-center py-6">
          <LoadingState title="正在載入機關" compact plain />
        </div>
      ) : agencies.length === 0 ? (
        <p className="py-6 text-center text-sm text-fg-muted!">沒有可維護行事曆的機關</p>
      ) : (
        <div className="space-y-4">
          <label className="block space-y-1 text-xs text-fg-muted!">
            <span>機關</span>
            <select className="input min-h-11 w-full" value={agencyId} onChange={event => setAgencyId(event.target.value)}>
              <option value="">請選擇</option>
              {agencies.map(agency => <option key={agency.id} value={agency.id}>{agency.name}</option>)}
            </select>
          </label>
          {agencyId && topics && (
            <EntryForm
              key={agencyId}
              agencyId={agencyId}
              topics={topics}
              occurrence={null}
              initial={documentCalendarInitial(doc, documentUrl)}
              entryId={null}
              onDone={saved => { if (saved) onClose(); }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}

export function DocumentFollowUpActions({ doc, canEmail, canCalendar }: Props) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [positionSourceOpen, setPositionSourceOpen] = useState(false);
  const [positions, setPositions] = useState<EmailPosition[] | null>(null);
  const [positionIds, setPositionIds] = useState<string[]>([]);
  const [positionError, setPositionError] = useState("");
  const [positionReload, setPositionReload] = useState(0);
  const meeting = isMeetingDocument(doc);
  const documentUrl = typeof window !== "undefined"
    ? `${window.location.origin}/documents/${encodeURIComponent(doc.id)}`
    : `/documents/${encodeURIComponent(doc.id)}`;

  useEffect(() => {
    if (!positionSourceOpen) return;
    let current = true;
    setPositions(null);
    setPositionError("");
    if (!doc.org_id) {
      setPositionError("公文未指定機關，無法載入職位");
      return () => { current = false; };
    }
    emailApi.orgPositions(doc.org_id)
      .then(rows => { if (current) setPositions(rows); })
      .catch(error => {
        if (current) setPositionError(apiErrorMessage(error, "無法載入職位，請重試"));
      });
    return () => { current = false; };
  }, [positionSourceOpen, doc.org_id, positionReload]);

  const createDraft = async (selectedPositionIds: string[] = []) => {
    setCreating(true);
    try {
      const draft = buildDocumentEmailDraft(doc, documentUrl);
      draft.source_ref = { kind: "document", id: doc.id, label: doc.title };
      if (selectedPositionIds.length > 0) {
        if (!doc.org_id) throw new Error("公文未指定機關，無法取得職位成員。");
        const recipients = await emailApi.recipientSources("position_holders", {
          org_id: doc.org_id,
          position_ids: selectedPositionIds,
        });
        if (recipients.length === 0) throw new Error("所選職位目前沒有可寄送的成員。");
        draft.recipients = {
          user_ids: recipients.flatMap(recipient => recipient.user_id ? [recipient.user_id] : []),
          position_ids: [],
          org_ids: [],
          external_emails: [],
          include_all: false,
          include_school: false,
        };
        draft.variable_definitions = [
          { key: "職位", label: "職位", required: false, default_value: "" },
          { key: "部門", label: "部門", required: false, default_value: "" },
        ];
        draft.recipient_variables = recipients;
        draft.preview_variables = recipients[0]?.variables ?? {};
        draft.preview_recipient = recipients[0] ?? null;
      } else {
        draft.recipients = {
          user_ids: [],
          position_ids: [],
          org_ids: [],
          external_emails: [],
          include_all: false,
          include_school: false,
        };
      }
      const message = await emailApi.createMessage(draft);
      toast.success("寄信草稿已建立");
      router.push(`/email?draft=${encodeURIComponent(message.id)}`);
    } catch (error) {
      toast.error(apiErrorMessage(error, "建立寄信草稿失敗"));
      setCreating(false);
    }
  };

  return (
    <>
      {canEmail && (
        <button type="button" onClick={() => { void createDraft(); }} disabled={creating}
          className="btn btn-ghost text-sm gap-1.5 disabled:opacity-50">
          {creating ? "建立中…" : "轉成寄信草稿"}
        </button>
      )}
      {meeting && canEmail && (
        <button
          type="button"
          className="btn btn-ghost text-sm gap-1.5"
          aria-expanded={positionSourceOpen}
          onClick={() => setPositionSourceOpen(open => !open)}
        >
          {positionSourceOpen ? "收起職位選擇" : "選職位成員寄信"}
        </button>
      )}
      {meeting && canCalendar && (
        <button type="button" onClick={() => setCalendarOpen(true)} className="btn btn-ghost text-sm gap-1.5">
          加入行事曆
        </button>
      )}
      {canEmail && <LinkToProjectAction targetType="document" targetId={doc.id} />}
      {positionSourceOpen && (
        <section className="w-full basis-full space-y-3 rounded-lg border p-4 border-border!" aria-label="選擇會議通知收件職位">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-fg-primary!">收件職位</h3>
            {positions && positions.length > 0 && (
              <div className="flex gap-2">
                <button type="button" className="btn btn-ghost min-h-11 text-xs" onClick={() => setPositionIds(positions.map(position => position.id))}>
                  全選
                </button>
                <button type="button" className="btn btn-ghost min-h-11 text-xs" onClick={() => setPositionIds([])}>
                  清除
                </button>
              </div>
            )}
          </div>
          {positionError ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-danger!">
              <span>{positionError}</span>
              <button type="button" className="btn btn-ghost min-h-11" onClick={() => setPositionReload(value => value + 1)}>
                重新載入
              </button>
            </div>
          ) : positions === null ? (
            <p className="text-sm text-fg-muted!" aria-live="polite">載入職位中…</p>
          ) : positions.length === 0 ? (
            <p className="text-sm text-fg-muted!">此機關沒有可選職位</p>
          ) : (
            <>
              <fieldset className="grid gap-1 sm:grid-cols-2">
                <legend className="sr-only">收件職位</legend>
                {positions.map(position => (
                  <label key={position.id} className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-fg-secondary! hover:bg-elevated!">
                    <input
                      type="checkbox"
                      checked={positionIds.includes(position.id)}
                      onChange={event => setPositionIds(current => event.target.checked
                        ? [...new Set([...current, position.id])]
                        : current.filter(id => id !== position.id))}
                    />
                    <span>{position.name}</span>
                  </label>
                ))}
              </fieldset>
              <button
                type="button"
                className="btn btn-primary min-h-11"
                disabled={creating || positionIds.length === 0}
                onClick={() => { void createDraft(positionIds); }}
              >
                {creating ? "建立中…" : `建立草稿（${positionIds.length} 個職位）`}
              </button>
            </>
          )}
        </section>
      )}
      {calendarOpen && <CalendarModal doc={doc} documentUrl={documentUrl} onClose={() => setCalendarOpen(false)} />}
    </>
  );
}
