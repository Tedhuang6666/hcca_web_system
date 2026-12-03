import type { Ref } from "react";

import type { EmailVariableDefinition } from "@/lib/types";
import type { RecipientRow } from "@/app/(protected)/email/emailComposeConfig";

type InvalidRecipientRow = { row: RecipientRow; index: number };

type EmailRecipientDataTableProps = {
  pasteTableOpen: boolean;
  onPasteTableOpenChange: (open: boolean) => void;
  pasteTableText: string;
  onPasteTableTextChange: (value: string) => void;
  onImportPastedTable: () => void;
  variableDefinitions: EmailVariableDefinition[];
  onAddVariableDefinition: () => void;
  onUpdateVariableName: (index: number, value: string) => void;
  onRemoveVariable: (index: number) => void;
  recipientRows: RecipientRow[];
  invalidRecipientRows: InvalidRecipientRow[];
  recipientTableBottomRef: Ref<HTMLDivElement>;
  onAddRecipientRow: () => void;
  onUpdateRecipientRow: (index: number, patch: Partial<RecipientRow>) => void;
  onUpdateRecipientVariable: (index: number, key: string, value: string) => void;
  onRemoveRecipientRow: (index: number) => void;
};

export function EmailRecipientDataTable({
  pasteTableOpen,
  onPasteTableOpenChange,
  pasteTableText,
  onPasteTableTextChange,
  onImportPastedTable,
  variableDefinitions,
  onAddVariableDefinition,
  onUpdateVariableName,
  onRemoveVariable,
  recipientRows,
  invalidRecipientRows,
  recipientTableBottomRef,
  onAddRecipientRow,
  onUpdateRecipientRow,
  onUpdateRecipientVariable,
  onRemoveRecipientRow,
}: EmailRecipientDataTableProps) {
  return (
<div className="space-y-3 rounded-lg bg-[var(--bg-elevated)] p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-sm font-semibold text-[var(--text-secondary)]">
                    收件人資料表
                  </span>
                </div>
                <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
                  <button
                    type="button"
                    className="btn btn-ghost min-h-11 w-full sm:w-auto"
                    onClick={() => onPasteTableOpenChange(!pasteTableOpen)}
                  >
                    貼上表格
                  </button>
                  <button type="button" className="btn btn-ghost min-h-11 w-full sm:w-auto" onClick={onAddVariableDefinition}>
                    + 新增欄位
                  </button>
                </div>
              </div>
              {pasteTableOpen && (
                <div className="space-y-3 rounded-lg border border-[var(--border)] p-3 sm:p-4">
                  <p className="text-sm text-[var(--text-muted)]">
                    支援姓名、電子郵件地址與自訂欄位，資料會追加至現有表格。
                  </p>
                  <textarea
                    className="input min-h-28 w-full font-mono text-sm"
                    value={pasteTableText}
                    onChange={(event) => onPasteTableTextChange(event.target.value)}
                    placeholder={"電子郵件\t姓名\t錄取部門\t錄取部門數\nted981026@gmail.com\t黃丞廷\t資訊部\t1"}
                  />
                  <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                    <button type="button" className="btn btn-ghost min-h-11 w-full sm:w-auto" onClick={() => onPasteTableOpenChange(false)}>
                      取消
                    </button>
                    <button type="button" className="btn btn-primary min-h-11 w-full sm:w-auto" onClick={onImportPastedTable}>
                      匯入表格
                    </button>
                  </div>
                </div>
              )}
              <div className="max-w-full overflow-x-auto overscroll-x-contain rounded-lg border border-[var(--border)]">
                <table className="w-max min-w-full border-separate border-spacing-1">
                  <thead>
                    <tr className="text-left text-xs text-[var(--text-muted)]">
                      <th className="min-w-56 px-1">
                        電子郵件
                        <code className="ml-2 font-normal text-[var(--primary-text)]">
                          {"{{ 電子郵件 }}"}
                        </code>
                      </th>
                      <th className="min-w-40 px-1">
                        姓名
                        <code className="ml-2 font-normal text-[var(--primary-text)]">
                          {"{{ 姓名 }}"}
                        </code>
                      </th>
                      {variableDefinitions.map((variable, i) => (
                        <th key={i} className="min-w-52 px-1">
                          <div className="flex items-center gap-1">
                            <input
                              className="input !min-h-[44px] min-w-36 py-1 text-xs"
                              value={variable.key}
                              maxLength={64}
                              placeholder="欄位名稱"
                              aria-label={`第 ${i + 1} 個自訂欄位名稱`}
                              onChange={(event) => onUpdateVariableName(i, event.target.value)}
                            />
                            <button
                              type="button"
                              className="btn btn-ghost min-h-11 min-w-11"
                              aria-label={`移除欄位 ${variable.key || i + 1}`}
                              onClick={() => onRemoveVariable(i)}
                            >
                              ×
                            </button>
                          </div>
                          <code className="mt-1 block font-normal text-[var(--primary-text)]">
                            {variable.key ? `{{ ${variable.key} }}` : "輸入名稱後自動產生"}
                          </code>
                        </th>
                      ))}
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody>
                    {recipientRows.map((row, i) => (
                      <tr key={i}>
                        <td>
                          {row.userId ? (
                            <span className="inline-flex min-h-11 min-w-56 items-center px-3 text-sm text-[var(--text-secondary)]">
                              平台帳號收件人
                            </span>
                          ) : (
                            <input
                              className="input min-h-11 min-w-56"
                              type="email"
                              value={row.email}
                              placeholder="user@example.com"
                              style={{
                                borderColor:
                                  row.email.trim() &&
                                  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email.trim())
                                    ? "var(--danger)"
                                    : undefined,
                              }}
                              onChange={(e) => onUpdateRecipientRow(i, { email: e.target.value })}
                            />
                          )}
                        </td>
                        <td>
                          <input
                            className="input min-h-11 min-w-36"
                            value={row.name}
                            placeholder="王小明"
                            onChange={(e) => onUpdateRecipientRow(i, { name: e.target.value })}
                          />
                        </td>
                        {variableDefinitions.map((variable, variableIndex) => (
                          <td key={`${variableIndex}-${variable.key}`}>
                            <input
                              className="input min-h-11 min-w-40"
                              value={row.variables[variable.key] ?? ""}
                              placeholder={variable.key}
                              onChange={(e) =>
                                onUpdateRecipientVariable(i, variable.key, e.target.value)
                              }
                            />
                          </td>
                        ))}
                        <td>
                          <button
                            type="button"
                            className="btn btn-ghost min-h-11 min-w-11"
                            aria-label="移除此資料列"
                            onClick={() => onRemoveRecipientRow(i)}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {recipientRows.length === 0 && (
                <p className="py-3 text-center text-sm text-[var(--text-muted)]">
                  尚無資料，請新增第一列。
                </p>
              )}
              {invalidRecipientRows.length > 0 && (
                <p className="break-words text-sm text-[var(--danger)]">
                  有 {invalidRecipientRows.length} 列電子郵件格式錯誤，已以紅框標示。
                </p>
              )}
              <div ref={recipientTableBottomRef} className="flex justify-center border-t border-[var(--border)] pt-3">
                <button type="button" className="btn btn-secondary min-h-11 w-full sm:w-auto" onClick={onAddRecipientRow}>
                  + 新增資料列
                </button>
              </div>
            </div>
              );
}
