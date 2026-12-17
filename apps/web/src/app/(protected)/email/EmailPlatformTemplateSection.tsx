import type { EmailSourceReference, EmailTemplateOut, EmailVariableDefinition } from "@/lib/types";
import { RECIPIENT_SOURCE_LABELS } from "./emailTemplateIntegration";

type Props = {
  templates: EmailTemplateOut[];
  selectedTemplateId: string;
  onSelectTemplate: (id: string) => void;
  onSaveTemplate: () => void;
  sourceRef: EmailSourceReference | null;
  linkedSourceKind: string | null;
  selectedSourceMismatch: boolean;
  mappingLabel: string;
  showMapping: boolean;
  variables: EmailVariableDefinition[];
  availableVariableKeys: string[];
  variableMapping: Record<string, string>;
  onVariableMappingChange: (key: string, value: string) => void;
  missingRequired: EmailVariableDefinition[];
  mappingDirty: boolean;
  onApplyMapping: () => void;
};

export function EmailPlatformTemplateSection({
  templates,
  selectedTemplateId,
  onSelectTemplate,
  onSaveTemplate,
  sourceRef,
  linkedSourceKind,
  selectedSourceMismatch,
  mappingLabel,
  showMapping,
  variables,
  availableVariableKeys,
  variableMapping,
  onVariableMappingChange,
  missingRequired,
  mappingDirty,
  onApplyMapping,
}: Props) {
  return (
    <div className="space-y-2">
      <label className="mb-1 block text-xs font-medium text-fg-muted!">平台範本</label>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <select
          className="input min-w-0"
          value={selectedTemplateId}
          onChange={(event) => onSelectTemplate(event.target.value)}
        >
          <option value="">選擇私人或組織共享範本…</option>
          {templates.map((template) => (
            <option key={template.id} value={template.id}>
              {template.is_favorite ? "★ " : ""}
              {template.name}
              {template.visibility === "org" ? "（組織）" : ""}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onSaveTemplate}>
          另存平台範本
        </button>
      </div>
      {sourceRef && (
        <p className="text-xs text-fg-muted!">
          目前草稿關聯「{sourceRef.label || sourceRef.kind}」。
        </p>
      )}
      {linkedSourceKind && (
        <p className="text-xs text-fg-muted!">
          名單來源：{RECIPIENT_SOURCE_LABELS[linkedSourceKind]}；範本清單已依來源篩選。
        </p>
      )}
      {selectedSourceMismatch && (
        <p role="alert" className="text-xs text-danger!">
          目前範本與收件名單來源不符，請重新選擇範本。
        </p>
      )}
      {showMapping && (
        <fieldset className="space-y-3 rounded-lg border border-border! p-3">
          <legend className="px-1 text-xs font-medium text-fg-primary!">
            對應{mappingLabel}欄位
          </legend>
          <p className="text-xs text-fg-muted!">
            已依範本設定和相同欄位名稱預先對應。請核對變數要帶入的名單資料；未對應欄位會使用範本預設值。
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {variables.map((variable) => (
              <label key={variable.key} className="space-y-1 text-xs text-fg-muted!">
                <span>{variable.label || variable.key}{variable.required ? "（必要）" : ""}</span>
                <select
                  className="input min-h-11 w-full"
                  value={variableMapping[variable.key] ?? ""}
                  onChange={(event) => onVariableMappingChange(variable.key, event.target.value)}
                >
                  <option value="">使用範本預設值</option>
                  {availableVariableKeys.map((key) => <option key={key} value={key}>{key}</option>)}
                </select>
              </label>
            ))}
          </div>
          {missingRequired.length > 0 && (
            <p role="status" className="text-xs text-warning!">
              尚未對應必要欄位：{missingRequired.map((item) => item.label || item.key).join("、")}
            </p>
          )}
          {mappingDirty && (
            <button type="button" className="btn btn-secondary min-h-11" onClick={onApplyMapping}>
              更新收件資料對應
            </button>
          )}
        </fieldset>
      )}
    </div>
  );
}
