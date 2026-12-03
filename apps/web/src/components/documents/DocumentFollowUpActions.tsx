"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Modal from "@/components/ui/Modal";
import EntryForm from "@/app/(admin)/admin/agencies/EntryForm";
import LinkToProjectAction from "@/components/projects/LinkToProjectAction";
import { agenciesApi, apiErrorMessage, emailApi } from "@/lib/api";
import type { AgencyCalendarTopicOut, AgencyManageOut, DocumentOut } from "@/lib/types";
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
        <p className="py-6 text-center text-sm text-fg-muted!">載入中…</p>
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
  const meeting = isMeetingDocument(doc);
  const documentUrl = typeof window !== "undefined"
    ? `${window.location.origin}/documents/${encodeURIComponent(doc.id)}`
    : `/documents/${encodeURIComponent(doc.id)}`;

  const createDraft = async () => {
    setCreating(true);
    try {
      const message = await emailApi.createMessage(buildDocumentEmailDraft(doc, documentUrl));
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
      {meeting && canCalendar && (
        <button type="button" onClick={() => setCalendarOpen(true)} className="btn btn-ghost text-sm gap-1.5">
          加入行事曆
        </button>
      )}
      {canEmail && <LinkToProjectAction targetType="document" targetId={doc.id} />}
      {calendarOpen && <CalendarModal doc={doc} documentUrl={documentUrl} onClose={() => setCalendarOpen(false)} />}
    </>
  );
}
