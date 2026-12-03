"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Download,
  Lock,
  RefreshCcw,
  ShieldOff,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";

import Combobox, { type ComboboxOption } from "@/components/ui/Combobox";
import { useUserSearch } from "@/components/ui/targeting";
import { usePermissions } from "@/hooks/usePermissions";
import { usePrompt } from "@/components/ui/ConfirmDialog";
import AnimatedDownloadButton from "@/components/ui/AnimatedDownloadButton";
import {
  privacyApi,
  privacyRequestsApi,
  type PrivacyExportFile,
  type PrivacyExportResult,
  type PrivacyRequestOut,
  type PrivacyRequestStatus, apiErrorMessage } from "@/lib/api";

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export default function PrivacyPage() {
  const { can } = usePermissions();
  const canHandlePrivacy = can("system:privacy");
  const prompt = usePrompt();
  const [userId, setUserId] = useState("");
  const [selectedUser, setSelectedUser] = useState<ComboboxOption | null>(null);
  const { results: userSearchResults, search: searchUsers } = useUserSearch();
  const [busy, setBusy] = useState(false);
  const [exports, setExports] = useState<PrivacyExportFile[]>([]);
  const [lastExport, setLastExport] = useState<PrivacyExportResult | null>(null);
  const [requests, setRequests] = useState<PrivacyRequestOut[]>([]);
  const [requestBusy, setRequestBusy] = useState<string | null>(null);
  const userSearchOptions = userSearchResults.map((option) => ({
    ...option,
    description: [option.description, option.value].filter(Boolean).join(" · "),
  }));
  const userOptions = selectedUser
    ? [selectedUser, ...userSearchOptions.filter((option) => option.value !== selectedUser.value)]
    : userSearchOptions;

  const loadExports = useCallback(async () => {
    try {
      const items = await privacyApi.listExports();
      setExports(items);
    } catch (e) {
      toast.error(apiErrorMessage(e, "讀取匯出列表失敗"));
    }
  }, []);

  const loadRequests = useCallback(async () => {
    try {
      setRequests(await privacyRequestsApi.listAdmin());
    } catch (e) {
      toast.error(apiErrorMessage(e, "讀取個資請求失敗"));
    }
  }, []);

  useEffect(() => {
    if (canHandlePrivacy) {
      void loadExports();
      void loadRequests();
    }
  }, [canHandlePrivacy, loadExports, loadRequests]);

  const onExport = async () => {
    const uid = userId.trim();
    if (!uid) {
      toast.error("請填入使用者 UUID");
      return;
    }
    setBusy(true);
    try {
      const result = await privacyApi.exportUser(uid);
      setLastExport(result);
      toast.success(
        `已生成：${result.file_path}（${fmtSize(result.size_bytes)}，${result.file_count} 個檔）`,
      );
      await loadExports();
    } catch (e) {
      toast.error(apiErrorMessage(e, "匯出失敗"));
    } finally {
      setBusy(false);
    }
  };

  const onAnonymize = async () => {
    const uid = userId.trim();
    if (!uid) {
      toast.error("請填入使用者 UUID");
      return;
    }
    const confirm1 = await prompt({
      title: "假名化使用者？",
      description: `使用者 ${uid} 的姓名、電子郵件地址、電話與頭像等個人資料會被去識別化，並停用帳號。既有稽核紀錄、公文、簽核與訂單保留；此動作不可逆。`,
      inputLabel: "請輸入「假名化」以確認",
      required: true,
      confirmLabel: "執行假名化",
      danger: true,
    });
    if (confirm1?.trim() !== "假名化") {
      toast.info("已取消");
      return;
    }
    setBusy(true);
    try {
      const result = await privacyApi.anonymizeUser(uid, "假名化");
      toast.success(`完成，更新 ${result.fields_updated.length} 個欄位`);
    } catch (e) {
      toast.error(apiErrorMessage(e, "假名化失敗"));
    } finally {
      setBusy(false);
    }
  };

  const updateRequest = async (
    id: string,
    status: PrivacyRequestStatus,
    response_message?: string | null,
  ) => {
    setRequestBusy(id);
    try {
      const row = await privacyRequestsApi.updateAdmin(id, { status, response_message });
      setRequests((items) => items.map((item) => (item.id === id ? row : item)));
      toast.success("已更新請求狀態");
    } catch (e) {
      toast.error(apiErrorMessage(e, "更新失敗"));
    } finally {
      setRequestBusy(null);
    }
  };

  if (!canHandlePrivacy) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <section
          className="rounded-lg border p-8 text-center"
          style={{ background: "var(--bg-surface)", borderColor: "var(--border)" }}>
          <Lock className="mx-auto mb-3 text-[var(--danger)]" size={32} aria-hidden />
          <h1 className="text-xl font-semibold text-[var(--text-primary)]">
            需要個資處理權限
          </h1>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl p-4 md:p-6">
      <header className="mb-5">
        <h1 className="text-2xl font-bold text-[var(--text-primary)]">個資匯出與假名化</h1>
        <p className="mt-1 max-w-3xl text-xs text-[var(--text-muted)]">
          執行前請確認已驗證當事人身分。
        </p>
      </header>

      <section
        className="mb-6 rounded-lg border bg-[var(--bg-surface)] p-4"
        style={{ borderColor: "var(--border)" }}>
        <h2 className="mb-3 text-sm font-semibold text-[var(--text-primary)]">選擇當事人</h2>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium" style={{ color: "var(--text-muted)" }}>
              依姓名或電子郵件地址搜尋
            </span>
            <Combobox
              value={selectedUser?.value ?? ""}
              onChange={(value) => {
                setSelectedUser(userOptions.find((option) => option.value === value) ?? null);
                setUserId(value);
              }}
              onSearch={searchUsers}
              options={userOptions}
              placeholder="輸入至少 2 個字搜尋使用者"
              ariaLabel="依姓名或電子郵件地址搜尋當事人"
              clearable
              className="w-full max-w-xl"
              inputStyle={{ fontSize: "16px" }}
            />
            {selectedUser && (
              <p className="break-all text-xs" style={{ color: "var(--text-muted)" }}>
                UUID：<code>{selectedUser.value}</code>
              </p>
            )}
          </div>
          <details>
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--text-secondary)]">
              直接輸入 UUID
            </summary>
            <label className="mt-2 block space-y-1.5">
              <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                當事人 UUID
              </span>
              <input
                type="text"
                value={userId}
                onChange={(e) => {
                  setUserId(e.target.value);
                  setSelectedUser(null);
                }}
                placeholder="00000000-0000-0000-0000-000000000000"
                className="input w-full min-w-0 font-mono text-base"
                aria-label="當事人 UUID"
                aria-describedby="privacy-user-uuid-hint"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={36}
              />
              <span id="privacy-user-uuid-hint" className="block text-xs text-[var(--text-muted)]">
                UUID 從 <code>/admin/permissions</code> 中找對應使用者的「ID」欄位複製。
              </span>
            </label>
          </details>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button
              type="button"
              className="btn btn-primary min-h-11 w-full justify-center sm:w-auto"
              disabled={busy || !userId.trim()}
              onClick={onExport}>
              <Download size={14} aria-hidden />
              匯出全部資料 ZIP
            </button>
            <button
              type="button"
              className="btn btn-danger min-h-11 w-full justify-center sm:w-auto"
              disabled={busy || !userId.trim()}
              onClick={onAnonymize}>
              <ShieldOff size={14} aria-hidden />
              假名化（不可逆）
            </button>
          </div>
        </div>
        {lastExport && (
          <div className="mt-3 rounded-md border border-[var(--success)] bg-[var(--success-dim)] p-3 text-xs">
            <UserCheck size={14} aria-hidden className="mr-1 inline" />
            匯出成功：<code>{lastExport.file_path}</code>（{fmtSize(lastExport.size_bytes)}，
            {lastExport.file_count} 個檔，{new Date(lastExport.generated_at).toLocaleString()}）
          </div>
        )}
      </section>

      <section
        className="mb-6 rounded-lg border bg-[var(--bg-surface)]"
        style={{ borderColor: "var(--border)" }}>
        <header className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">已生成的匯出檔</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={loadExports}>
            <RefreshCcw size={14} aria-hidden />
            重新整理
          </button>
        </header>
        {exports.length === 0 ? (
          <p className="p-6 text-center text-sm text-[var(--text-muted)]">尚無匯出檔。</p>
        ) : (
          <div
            className="max-w-full overflow-x-auto overscroll-x-contain"
            role="region"
            aria-label="個資匯出檔清單，可左右捲動查看欄位"
            tabIndex={0}>
            <table className="w-full min-w-[44rem] text-xs">
              <thead className="text-[var(--text-secondary)]">
                <tr className="border-b border-[var(--border)]">
                  <th className="px-3 py-2 text-left">檔名</th>
                  <th className="px-3 py-2 text-right">大小</th>
                  <th className="px-3 py-2 text-right">生成時間</th>
                  <th className="px-3 py-2 text-right">下載</th>
                </tr>
              </thead>
              <tbody>
                {exports.map((f) => (
                  <tr key={f.filename} className="border-b border-[var(--border)]">
                    <td className="px-3 py-2 font-mono text-xs">{f.filename}</td>
                    <td className="px-3 py-2 text-right">{fmtSize(f.size_bytes)}</td>
                    <td className="px-3 py-2 text-right">
                      {new Date(f.modified_at).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <AnimatedDownloadButton
                        href={privacyApi.exportDownloadUrl(f.filename)}
                        className="btn-sm btn-primary inline-flex"
                        filename={f.filename}
                        label="下載" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section
        className="mb-6 rounded-lg border bg-[var(--bg-surface)]"
        style={{ borderColor: "var(--border)" }}>
        <header className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">使用者個資權利請求</h2>
          <button type="button" className="btn btn-ghost btn-sm" onClick={loadRequests}>
            <RefreshCcw size={14} aria-hidden />
            重新整理
          </button>
        </header>
        {requests.length === 0 ? (
          <p className="p-6 text-center text-sm text-[var(--text-muted)]">目前沒有待處理請求。</p>
        ) : (
          <ul>
            {requests.map((item) => (
              <li
                key={item.id}
                className="border-b border-[var(--border)] px-4 py-4 last:border-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {item.subject}
                    </p>
                    <p className="mt-1 font-mono text-xs text-[var(--text-muted)]">
                      user={item.user_id} · type={item.request_type} · status={item.status}
                    </p>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      IP {item.submitted_ip_address ?? "—"} · UA{" "}
                      <span className="break-all">{item.submitted_user_agent ?? "—"}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-sm btn-secondary"
                      disabled={requestBusy === item.id || item.status === "in_review"}
                      onClick={() => updateRequest(item.id, "in_review")}>
                      標記審查
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-primary"
                      disabled={requestBusy === item.id || item.status === "completed"}
                      onClick={() => {
                        void (async () => {
                          const msg = await prompt({
                            title: "完成個資請求？",
                            inputLabel: "回覆給使用者的處理說明",
                            defaultValue: item.response_message ?? "",
                            required: true,
                            confirmLabel: "完成請求",
                          });
                          if (msg !== null) await updateRequest(item.id, "completed", msg);
                        })();
                      }}>
                      完成
                    </button>
                    <button
                      type="button"
                      className="btn-sm btn-danger-ghost"
                      disabled={requestBusy === item.id || item.status === "rejected"}
                      onClick={() => {
                        void (async () => {
                          const msg = await prompt({
                            title: "駁回個資請求？",
                            inputLabel: "駁回原因",
                            defaultValue: item.response_message ?? "",
                            required: true,
                            confirmLabel: "駁回請求",
                            danger: true,
                          });
                          if (msg !== null) await updateRequest(item.id, "rejected", msg);
                        })();
                      }}>
                      駁回
                    </button>
                  </div>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm text-[var(--text-secondary)]">
                  {item.description}
                </p>
                {item.response_message && (
                  <p className="mt-2 rounded-md bg-[var(--bg-hover)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                    回覆：{item.response_message}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <div
        className="flex items-start gap-2 rounded-md border px-4 py-3 text-xs"
        style={{
          background: "var(--warning-dim)",
          borderColor: "var(--warning-border)",
          color: "var(--warning)",
        }}
        role="status">
        <AlertTriangle size={14} aria-hidden className="mt-0.5 flex-shrink-0" />
        <span>
          匯出 ZIP 含完整 PII，請以加密方式交付（壓縮加密 + 密碼分開傳遞）。
          下載動作均寫入 <code>/audit-logs</code>。假名化操作不可復原。
        </span>
      </div>
    </div>
  );
}
