"use client";

import { Plus } from "lucide-react";

import { Field, Select, TextArea, TextInput, Toggle } from "@/components/site/PublicSiteAdminFields";
import type { PublicOfficerCandidateOut, PublicOfficerProfileOut } from "@/lib/types";

export type OfficerProfileDraft = {
  user_position_id: string;
  display_name_override: string;
  title_override: string;
  bio: string;
  public_email: string;
  sort_order: number;
  is_featured: boolean;
  is_visible: boolean;
};

type OfficerAdminTabProps = {
  candidates: PublicOfficerCandidateOut[];
  profiles: PublicOfficerProfileOut[];
  officerDraft: OfficerProfileDraft;
  onOfficerDraftChange: (patch: Partial<OfficerProfileDraft>) => void;
  onCreateOfficerProfile: () => void;
  patchProfile: (profile: PublicOfficerProfileOut, body: Partial<PublicOfficerProfileOut>) => Promise<void>;
  deleteOfficerProfile: (profile: PublicOfficerProfileOut) => Promise<void>;
  displayError: (error: unknown, fallback: string) => void;
};

export default function OfficerAdminTab({
  candidates,
  profiles,
  officerDraft,
  onOfficerDraftChange,
  onCreateOfficerProfile,
  patchProfile,
  deleteOfficerProfile,
  displayError,
}: OfficerAdminTabProps) {
  const candidateByUserPosition = new Map(candidates.map((candidate) => [candidate.user_position_id, candidate]));

  return (
    <section key="officers" className="tab-panel-transition space-y-4">
      <div className={`grid gap-4 ${profiles.length > 0 ? "lg:grid-cols-[0.9fr_1.1fr]" : ""}`}>
        <div className="card space-y-4 p-5">
          <h2 className="font-semibold">單筆覆寫（進階）</h2>
          <p className="text-xs text-[var(--text-muted)]">
            公開幹部頁會<strong>自動列出當屆所有幹部</strong>，不需逐一新增。只有在你想覆寫顯示名稱／稱謂／簡介、調整排序、設為首頁精選，或<strong>隱藏</strong>某位成員時，才需要在此建立設定。
          </p>
          <Field label="幹部候選人">
            <Select value={officerDraft.user_position_id} onChange={(event) => onOfficerDraftChange({ user_position_id: event.target.value })}>
              <option value="">請選擇</option>
              {candidates.map((candidate) => (
                <option key={candidate.user_position_id} value={candidate.user_position_id}>
                  {candidate.display_name} / {candidate.org_name} / {candidate.position_name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="公開姓名覆寫">
              <TextInput value={officerDraft.display_name_override} onChange={(event) => onOfficerDraftChange({ display_name_override: event.target.value })} />
            </Field>
            <Field label="公開稱謂覆寫" hint="以「長」或「主席」結尾的職稱會以長級樣式顯示。">
              <TextInput value={officerDraft.title_override} onChange={(event) => onOfficerDraftChange({ title_override: event.target.value })} />
            </Field>
          </div>
          <Field label="公開簡介">
            <TextArea value={officerDraft.bio} onChange={(event) => onOfficerDraftChange({ bio: event.target.value })} />
          </Field>
          <Field label="公開 Email" hint="僅公開已允許顯示 Email 的帳號。">
            <TextInput value={officerDraft.public_email} onChange={(event) => onOfficerDraftChange({ public_email: event.target.value })} />
          </Field>
          <div className="flex flex-wrap gap-4">
            <Toggle label="顯示" checked={officerDraft.is_visible} onChange={(value) => onOfficerDraftChange({ is_visible: value })} />
            <Toggle label="首頁精選" checked={officerDraft.is_featured} onChange={(value) => onOfficerDraftChange({ is_featured: value })} />
          </div>
          <button type="button" onClick={onCreateOfficerProfile} className="btn btn-primary">
            <Plus size={16} aria-hidden /> 新增公開幹部
          </button>
        </div>
        <div className="space-y-3">
          {profiles.map((profile) => {
            const candidate = candidateByUserPosition.get(profile.user_position_id);
            return (
              <div key={profile.id} className="card p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <h3 className="font-semibold">{profile.display_name_override || candidate?.display_name || "未命名幹部"}</h3>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {profile.title_override || candidate?.position_name || "職位未載入"} / {candidate?.org_name ?? "既有任期"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => patchProfile(profile, { is_visible: !profile.is_visible }).catch((error) => displayError(error, "更新幹部失敗"))}>
                      {profile.is_visible ? "隱藏" : "顯示"}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => patchProfile(profile, { is_featured: !profile.is_featured }).catch((error) => displayError(error, "更新精選失敗"))}>
                      {profile.is_featured ? "取消精選" : "設為精選"}
                    </button>
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => deleteOfficerProfile(profile).catch((error) => displayError(error, "刪除幹部失敗"))}>
                      刪除
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
