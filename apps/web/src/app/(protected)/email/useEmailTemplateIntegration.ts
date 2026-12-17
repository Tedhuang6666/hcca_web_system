import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { toast } from "sonner";
import type {
  EmailSourceReference,
  EmailTemplateOut,
} from "@/lib/types";
import type { RecipientRow } from "./emailComposeConfig";
import {
  deriveTemplateIntegrationState,
  mapRecipientRowsToTemplate,
  RECIPIENT_SOURCE_LABELS,
  templateIntegrationError,
} from "./emailTemplateIntegration";

export function useEmailTemplateIntegration({
  sourceRef,
  sourceVariableKeys,
  recipientRows,
  platformTemplates,
  platformTemplateId,
  variableMapping,
  mappingDirty,
  previewRecipientIndex,
  setRecipientRows,
  setPreviewVariables,
  setMappingDirty,
  setVariableMapping,
}: {
  sourceRef: EmailSourceReference | null;
  sourceVariableKeys: string[];
  recipientRows: RecipientRow[];
  platformTemplates: EmailTemplateOut[];
  platformTemplateId: string;
  variableMapping: Record<string, string>;
  mappingDirty: boolean;
  previewRecipientIndex: number;
  setRecipientRows: (rows: RecipientRow[]) => void;
  setPreviewVariables: (variables: Record<string, string>) => void;
  setMappingDirty: (dirty: boolean) => void;
  setVariableMapping: Dispatch<SetStateAction<Record<string, string>>>;
}) {
  const state = useMemo(() => deriveTemplateIntegrationState({
    sourceRef,
    sourceVariableKeys,
    recipientRows,
    platformTemplates,
    platformTemplateId,
    variableMapping,
  }), [
    sourceRef,
    sourceVariableKeys,
    recipientRows,
    platformTemplates,
    platformTemplateId,
    variableMapping,
  ]);
  const linkedSourceLabel = state.linkedRecipientSourceKind
    ? RECIPIENT_SOURCE_LABELS[state.linkedRecipientSourceKind]
    : null;
  const selectedTemplateSourceLabel = RECIPIENT_SOURCE_LABELS[
    state.selectedTemplateIntegration?.recipientSource ?? ""
  ] ?? state.selectedTemplateIntegration?.recipientSource;

  const ensureTemplateIntegrationReady = (allowMissingRequiredMappings = false) => {
    const error = templateIntegrationError({
      sourceMismatch: state.selectedTemplateSourceMismatch,
      expectedSource: RECIPIENT_SOURCE_LABELS[
        state.selectedTemplateIntegration?.recipientSource ?? ""
      ] ?? state.selectedTemplateIntegration?.recipientSource,
      mappingDirty,
      missingRequired: state.missingRequiredTemplateMappings,
      allowMissingRequiredMappings,
    });
    if (error) toast.error(error);
    return error === null;
  };

  const applyTemplateVariableMapping = () => {
    if (!state.selectedPlatformTemplate) return;
    const rows = mapRecipientRowsToTemplate(
      recipientRows,
      state.selectedTemplateVariables,
      variableMapping,
    );
    setRecipientRows(rows);
    setPreviewVariables(rows[previewRecipientIndex]?.variables ?? {});
    setMappingDirty(false);
    toast.success("收件資料對應已更新");
  };

  const onVariableMappingChange = (key: string, value: string) => {
    setVariableMapping((current) => ({ ...current, [key]: value }));
    setMappingDirty(true);
  };

  return {
    ...state,
    ensureTemplateIntegrationReady,
    applyTemplateVariableMapping,
    onVariableMappingChange,
    linkedSourceLabel,
    selectedTemplateSourceLabel,
  };
}
