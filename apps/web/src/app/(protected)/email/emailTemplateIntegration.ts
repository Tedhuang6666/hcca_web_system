import type {
  EmailComposePayload,
  EmailSourceReference,
  EmailTemplateOut,
  EmailVariableDefinition,
  RecipientSelector,
} from "@/lib/types";
import type { RecipientRow } from "./emailComposeConfig";
import { EMPTY_RECIPIENTS } from "./emailComposeConfig";

export type EmailTemplateIntegration = {
  recipientSource: string | null;
  variableMapping: { key: string; label: string }[];
};

export const RECIPIENT_SOURCE_LABELS: Record<string, string> = {
  survey_responses: "問卷填答",
  unpaid_orders: "未繳訂單",
  class_representatives: "班級代表",
  position_holders: "職位成員",
  merchandise_winners: "校商入選投稿",
  promotion_targets: "促銷指定對象",
};

export function getTemplateIntegration(content: unknown): EmailTemplateIntegration | null {
  if (!content || typeof content !== "object") return null;
  const raw = (content as { integration?: unknown }).integration;
  if (!raw || typeof raw !== "object") return null;
  const integration = raw as {
    recipient_source?: unknown;
    variable_mapping?: unknown;
  };
  const variableMapping = Array.isArray(integration.variable_mapping)
    ? integration.variable_mapping.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as { key?: unknown; label?: unknown };
        return typeof row.key === "string" && typeof row.label === "string"
          ? [{ key: row.key, label: row.label }]
          : [];
      })
    : [];
  return {
    recipientSource: typeof integration.recipient_source === "string"
      ? integration.recipient_source
      : null,
    variableMapping,
  };
}

export function getTemplateVariableDefinitions(template: EmailTemplateOut): EmailVariableDefinition[] {
  return Array.isArray(template.variable_definitions)
    ? template.variable_definitions as EmailVariableDefinition[]
    : [];
}

export function inferRecipientSourceKind(
  sourceRef: EmailSourceReference | null,
  variableKeys: string[],
): string | null {
  if (sourceRef && Object.prototype.hasOwnProperty.call(RECIPIENT_SOURCE_LABELS, sourceRef.kind)) {
    return sourceRef.kind;
  }
  const keys = new Set(variableKeys);
  if (keys.has("order_details") && keys.has("order_count")) return "unpaid_orders";
  if (keys.has("class_details") && keys.has("class_count")) return "class_representatives";
  if (keys.has("職位") && keys.has("部門")) return "position_holders";
  if (keys.has("中選品項") || keys.has("投稿品項")) return "merchandise_winners";
  if (keys.has("優惠名稱") && keys.has("優惠內容")) return "promotion_targets";
  return null;
}

export function getInitialTemplateVariableMapping(
  definitions: EmailVariableDefinition[],
  integration: EmailTemplateIntegration | null,
  rows: RecipientRow[],
): Record<string, string> {
  const availableKeys = new Set(rows.flatMap((row) => Object.keys(row.variables)));
  return Object.fromEntries(definitions.map((definition) => {
    const configuredKey = integration?.variableMapping.find((item) => item.key === definition.key)?.label;
    const sourceKey = configuredKey && availableKeys.has(configuredKey)
      ? configuredKey
      : availableKeys.has(definition.key)
        ? definition.key
        : "";
    return [definition.key, sourceKey];
  }));
}

export function mapRecipientRowsToTemplate(
  rows: RecipientRow[],
  definitions: EmailVariableDefinition[],
  mapping: Record<string, string>,
): RecipientRow[] {
  return rows.map((row) => ({
    ...row,
    variables: {
      ...row.variables,
      ...Object.fromEntries(definitions.map((definition) => {
        const sourceKey = mapping[definition.key];
        return [
          definition.key,
          sourceKey ? row.variables[sourceKey] ?? definition.default_value ?? "" : definition.default_value ?? "",
        ];
      })),
    },
  }));
}

export function deriveTemplateIntegrationState({
  sourceRef,
  sourceVariableKeys,
  recipientRows,
  platformTemplates,
  platformTemplateId,
  variableMapping,
}: {
  sourceRef: EmailSourceReference | null;
  sourceVariableKeys: string[];
  recipientRows: RecipientRow[];
  platformTemplates: EmailTemplateOut[];
  platformTemplateId: string;
  variableMapping: Record<string, string>;
}) {
  const selectedPlatformTemplate =
    platformTemplates.find((item) => item.id === platformTemplateId) ?? null;
  const selectedTemplateIntegration = selectedPlatformTemplate
    ? getTemplateIntegration(selectedPlatformTemplate.content)
    : null;
  const selectedTemplateVariables = selectedPlatformTemplate
    ? getTemplateVariableDefinitions(selectedPlatformTemplate)
    : [];
  const availableRecipientVariableKeys = sourceRef
    ? sourceVariableKeys
    : Array.from(new Set(recipientRows.flatMap((row) => Object.keys(row.variables))))
        .sort((a, b) => a.localeCompare(b, "zh-TW"));
  const linkedRecipientSourceKind = inferRecipientSourceKind(
    sourceRef,
    availableRecipientVariableKeys,
  );
  const selectedTemplateSourceMismatch = Boolean(
    linkedRecipientSourceKind
      && selectedTemplateIntegration?.recipientSource
      && selectedTemplateIntegration.recipientSource !== linkedRecipientSourceKind,
  );
  const sourceAwareTemplates = linkedRecipientSourceKind
    ? platformTemplates.filter((template) => {
        const source = getTemplateIntegration(template.content)?.recipientSource;
        return !source || source === linkedRecipientSourceKind;
      })
    : platformTemplates;
  const showTemplateVariableMapping = Boolean(
    selectedPlatformTemplate
      && selectedTemplateVariables.length > 0
      && availableRecipientVariableKeys.length > 0,
  );
  const missingRequiredTemplateMappings = selectedTemplateVariables.filter((definition) =>
    definition.required
      && !String(definition.default_value ?? "").trim()
      && !variableMapping[definition.key],
  );
  return {
    selectedPlatformTemplate,
    selectedTemplateIntegration,
    selectedTemplateVariables,
    availableRecipientVariableKeys,
    linkedRecipientSourceKind,
    selectedTemplateSourceMismatch,
    sourceAwareTemplates,
    showTemplateVariableMapping,
    missingRequiredTemplateMappings,
  };
}

export function hasRecipientSelection(selector: RecipientSelector): boolean {
  return selector.include_all
    || selector.include_school
    || (selector.user_ids?.length ?? 0) > 0
    || (selector.position_ids?.length ?? 0) > 0
    || (selector.org_ids?.length ?? 0) > 0
    || (selector.external_emails?.length ?? 0) > 0;
}

export function templateIntegrationError({
  sourceMismatch,
  expectedSource,
  mappingDirty,
  missingRequired,
  allowMissingRequiredMappings,
}: {
  sourceMismatch: boolean;
  expectedSource: string | undefined;
  mappingDirty: boolean;
  missingRequired: EmailVariableDefinition[];
  allowMissingRequiredMappings: boolean;
}): string | null {
  if (sourceMismatch) return `目前範本適用於${expectedSource}名單，請選擇符合來源的範本。`;
  if (mappingDirty) return "請先更新收件資料對應";
  if (!allowMissingRequiredMappings && missingRequired.length > 0) {
    return `請先對應必要欄位：${missingRequired.map((item) => item.label || item.key).join("、")}`;
  }
  return null;
}

export function buildPlatformTemplateContent(
  payload: EmailComposePayload,
  recipientSource: string | null,
  definitions: EmailVariableDefinition[],
  variableMapping: Record<string, string>,
): Partial<EmailComposePayload> & {
  integration: {
    recipient_source: string | null;
    variable_mapping: { key: string; label: string }[];
  };
} {
  return {
    ...payload,
    recipients: EMPTY_RECIPIENTS,
    recipient_variables: [],
    preview_variables: {},
    preview_recipient: null,
    template_id: null,
    recipient_list_id: null,
    integration: {
      recipient_source: recipientSource,
      variable_mapping: definitions
        .filter((definition) => definition.key.trim())
        .map((definition) => ({
          key: definition.key,
          label: variableMapping[definition.key] || definition.key,
        })),
    },
  };
}
