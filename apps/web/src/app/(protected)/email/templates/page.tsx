"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useOrgOptions } from "@/components/ui/targeting";
import { emailApi, apiErrorMessage } from "@/lib/api";
import type { EmailResourceVisibility, EmailTemplateOut } from "@/lib/types";

type RecipientSourceKind =
  | "survey_responses"
  | "unpaid_orders"
  | "class_representatives"
  | "position_holders"
  | "merchandise_winners"
  | "promotion_targets";

type VariableDefinition = {
  key: string;
  label: string;
  required: boolean;
  default_value: string;
};

type StarterTemplate = {
  id: string;
  name: string;
  description: string;
  source: RecipientSourceKind;
  subject: string;
  body: string;
  variables: string[];
  variableMapping?: Record<string, string>;
};

type TemplateContent = {
  subject?: unknown;
  integration?: { recipient_source?: unknown };
};

const SOURCE_LABELS: Record<RecipientSourceKind, string> = {
  survey_responses: "問卷填答",
  unpaid_orders: "未繳訂單",
  class_representatives: "班級代表",
  position_holders: "職位成員",
  merchandise_winners: "校商入選投稿",
  promotion_targets: "促銷指定對象",
};

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "screening",
    name: "儲幹書審說明",
    description: "依填答者資料帶入書審資訊。",
    source: "survey_responses",
    subject: "【儲幹招募】書審說明",
    body: "<p>{{ 姓名 }}同學您好：</p><p>我們已收到您的報名資料，班級：{{ 班級 }}，座號：{{ 座號 }}。</p><p>部門志願：{{ 部門第一志願 }}、{{ 部門第二志願 }}、{{ 部門第三志願 }}。</p><p>請留意後續面試通知。</p>",
    variables: ["班級", "座號", "部門第一志願", "部門第二志願", "部門第三志願"],
  },
  {
    id: "interview",
    name: "儲幹面試通知",
    description: "依問卷答案帶入志願與面試時段。",
    source: "survey_responses",
    subject: "【儲幹招募】面試通知",
    body: "<p>{{ 姓名 }}同學您好：</p><p>您的面試安排如下：</p><p>{{ 部門第一志願 }}：{{ 第一志願面試時間 }}</p><p>{{ 部門第二志願 }}：{{ 第二志願面試時間 }}</p><p>請依通知時間準時報到。</p>",
    variables: ["部門第一志願", "第一志願面試時間", "部門第二志願", "第二志願面試時間"],
  },
  {
    id: "accepted",
    name: "儲幹錄取通知",
    description: "依錄取答案帶入錄取部門。",
    source: "survey_responses",
    subject: "【儲幹招募】錄取通知",
    body: "<p>{{ 姓名 }}同學您好：</p><p>恭喜您錄取 {{ 錄取部門 }}，後續集合時間與資料將另行通知。</p>",
    variables: ["錄取部門"],
  },
  {
    id: "welcome-payment",
    name: "迎新報名成功暨繳費通知",
    description: "報名資料確認後，帶入費用與繳費方式。",
    source: "survey_responses",
    subject: "【迎新】報名成功與繳費通知",
    body: "<p>{{ 姓名 }}同學您好：</p><p>已收到您的迎新報名。應繳金額：{{ 應繳金額 }}。</p><p>繳費方式：{{ 繳費方式 }}</p><p>活動時間：{{ 活動時間 }}</p>",
    variables: ["應繳金額", "繳費方式", "活動時間"],
  },
  {
    id: "unpaid-order",
    name: "個人訂單催款",
    description: "帶入未繳訂單與待繳合計。",
    source: "unpaid_orders",
    subject: "商品訂單繳款提醒",
    body: "<p>{{ 姓名 }}同學您好：</p><p>以下訂單尚未記錄繳款：{{ 訂單明細 }}</p><p>待繳合計：{{ 待繳金額 }}，共 {{ 訂單數 }} 筆。</p>",
    variables: ["訂單明細", "待繳金額", "訂單數"],
    variableMapping: {
      訂單明細: "order_details",
      待繳金額: "unpaid_total",
      訂單數: "order_count",
    },
  },
  {
    id: "class-payment",
    name: "班代款項提醒",
    description: "帶入班級與尚未確認的金額。",
    source: "class_representatives",
    subject: "班級商品款項提醒",
    body: "<p>{{ 姓名 }}班代您好：</p><p>以下班級款項尚未由班聯確認：{{ 班級與未確認金額 }}</p><p>未確認合計：{{ 未確認合計 }}</p>",
    variables: ["班級與未確認金額", "未確認合計", "班級數"],
    variableMapping: {
      班級與未確認金額: "class_details",
      未確認合計: "unpaid_total",
      班級數: "class_count",
    },
  },
  {
    id: "meeting",
    name: "幹部會議通知",
    description: "依職位成員寄送會議資訊。",
    source: "position_holders",
    subject: "幹部會議通知",
    body: "<p>{{ 姓名 }}您好：</p><p>職位：{{ 職位 }}（{{ 部門 }}）</p><p>會議時間：{{ 會議時間 }}</p><p>地點：{{ 地點 }}</p><p>議程：{{ 議程 }}</p>",
    variables: ["職位", "部門", "會議時間", "地點", "議程"],
  },
  {
    id: "winner",
    name: "校商中選通知",
    description: "依入選投稿寄送中選品項。",
    source: "merchandise_winners",
    subject: "【校商】投稿入選通知",
    body: "<p>{{ 姓名 }}您好：</p><p>恭喜您的投稿品項「{{ 中選品項 }}」入選，後續安排將另行通知。</p>",
    variables: ["中選品項"],
  },
  {
    id: "model-tryout",
    name: "模特兒試鏡通知",
    description: "依投稿名單帶入報名品項。",
    source: "merchandise_winners",
    subject: "【校商】模特兒試鏡通知",
    body: "<p>{{ 姓名 }}您好：</p><p>邀請您參加「{{ 投稿品項 }}」模特兒試鏡，時間與地點將另行通知。</p>",
    variables: ["投稿品項"],
  },
  {
    id: "promotion-gift",
    name: "作者／模特兒贈品通知",
    description: "依促銷指定對象寄送優惠或贈品資訊。",
    source: "promotion_targets",
    subject: "校商指定優惠通知",
    body: "<p>您好：</p><p>您有一份指定優惠：{{ 優惠名稱 }}</p><p>{{ 優惠內容 }}</p>",
    variables: ["優惠名稱", "優惠內容"],
  },
];

function sourceLabel(content: EmailTemplateOut["content"]): string {
  const metadata = content as TemplateContent;
  const source = metadata.integration?.recipient_source;
  return typeof source === "string" && source in SOURCE_LABELS
    ? SOURCE_LABELS[source as RecipientSourceKind]
    : "未指定名單來源";
}

function templateSubject(content: EmailTemplateOut["content"]): string {
  const subject = (content as TemplateContent).subject;
  return typeof subject === "string" && subject ? subject : "無預設主旨";
}

function starterIdForTemplate(template: EmailTemplateOut): string | null {
  const integration = (template.content as TemplateContent).integration;
  const source = integration?.recipient_source;
  return STARTER_TEMPLATES.find((starter) =>
    starter.name === template.name && starter.source === source,
  )?.id ?? null;
}

function starterTemplatePayload(
  starter: StarterTemplate,
  visibility: EmailResourceVisibility,
  orgId: string,
) {
  const variableDefinitions = starter.variables.map((key) => ({
    key,
    label: starter.variableMapping?.[key] ?? key,
    required: false,
    default_value: "",
  }));
  return {
    name: starter.name,
    description: starter.description,
    visibility,
    org_id: visibility === "org" ? orgId : null,
    content: {
      subject: starter.subject,
      heading: "",
      body: starter.body,
      banner_image_url: "",
      banner_image_alt: "",
      card_rows: [],
      cta_label: "",
      cta_url: "",
      buttons: [],
      blocks: [],
      recipients: {
        user_ids: [], position_ids: [], org_ids: [], external_emails: [],
        include_all: false, include_school: false,
      },
      integration: {
        recipient_source: starter.source,
        variable_mapping: variableDefinitions.map(({ key, label }) => ({ key, label })),
      },
    },
    variable_definitions: variableDefinitions,
  };
}

export default function EmailTemplatesPage() {
  const orgs = useOrgOptions();
  const [rows, setRows] = useState<EmailTemplateOut[]>([]);
  const [templatesReady, setTemplatesReady] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [source, setSource] = useState<RecipientSourceKind | "">("");
  const [variables, setVariables] = useState<VariableDefinition[]>([]);
  const [starterId, setStarterId] = useState("");
  const [visibility, setVisibility] = useState<EmailResourceVisibility>("private");
  const [orgId, setOrgId] = useState("");
  const [busy, setBusy] = useState(false);

  const load = () =>
    emailApi
      .listTemplates()
      .then((items) => {
        setRows(items);
        setTemplatesReady(true);
      })
      .catch((e) => {
        setTemplatesReady(false);
        toast.error(apiErrorMessage(e, "載入範本失敗"));
      });

  useEffect(() => {
    void load();
  }, []);

  const resetForm = () => {
    setStarterId("");
    setName("");
    setDescription("");
    setSubject("");
    setBody("");
    setSource("");
    setVariables([]);
    setVisibility("private");
    setOrgId("");
  };

  const applyStarter = (id: string) => {
    setStarterId(id);
    const starter = STARTER_TEMPLATES.find((item) => item.id === id);
    if (!starter) return;
    setName(starter.name);
    setDescription(starter.description);
    setSubject(starter.subject);
    setBody(starter.body);
    setSource(starter.source);
    setVariables(starter.variables.map((key) => ({
      key,
      label: starter.variableMapping?.[key] ?? key,
      required: false,
      default_value: "",
    })));
  };

  const existingStarterIds = new Set(
    rows
      .filter((row) => row.visibility === visibility && (visibility !== "org" || row.org_id === orgId))
      .map(starterIdForTemplate)
      .filter((id): id is string => Boolean(id)),
  );
  const missingStarters = STARTER_TEMPLATES.filter((starter) => !existingStarterIds.has(starter.id));

  const createMissingStarters = async () => {
    if (!templatesReady || busy) return;
    if (visibility === "org" && !orgId) return toast.error("請先選擇共享組織");
    if (missingStarters.length === 0) return toast.info("常用範本都已建立");
    setBusy(true);
    let createdCount = 0;
    try {
      for (const starter of missingStarters) {
        const created = await emailApi.createTemplate(
          starterTemplatePayload(starter, visibility, orgId),
        );
        setRows((current) => [...current, created]);
        createdCount += 1;
      }
      toast.success(`已建立 ${createdCount} 個常用範本`);
    } catch (error) {
      await load();
      toast.error(`已建立 ${createdCount} 個範本，其餘建立失敗：${apiErrorMessage(error, "請重試")}`);
    } finally {
      setBusy(false);
    }
  };

  const updateVariable = (index: number, patch: Partial<VariableDefinition>) => {
    setVariables((current) => current.map((item, itemIndex) =>
      itemIndex === index ? { ...item, ...patch } : item,
    ));
  };

  const create = async () => {
    if (!name.trim()) return toast.error("請填寫範本名稱");
    if (visibility === "org" && !orgId) return toast.error("請選擇共享組織");
    const normalizedVariables = variables.map((item) => ({
      ...item,
      key: item.key.trim(),
      label: item.label.trim(),
    }));
    const keys = normalizedVariables.map((item) => item.key);
    if (normalizedVariables.some((item) => !item.key || !item.label) || new Set(keys).size !== keys.length) {
      return toast.error("請確認變數名稱與標籤皆已填寫，且名稱不重複");
    }
    setBusy(true);
    try {
      await emailApi.createTemplate({
        name: name.trim(),
        description: description.trim(),
        visibility,
        org_id: visibility === "org" ? orgId : null,
        content: {
          subject,
          heading: "",
          body,
          banner_image_url: "",
          banner_image_alt: "",
          card_rows: [],
          cta_label: "",
          cta_url: "",
          buttons: [],
          blocks: [],
          recipients: {
            user_ids: [], position_ids: [], org_ids: [], external_emails: [],
            include_all: false, include_school: false,
          },
          integration: {
            recipient_source: source || null,
            variable_mapping: normalizedVariables.map(({ key, label }) => ({ key, label })),
          },
        },
        variable_definitions: normalizedVariables,
      });
      resetForm();
      await load();
      toast.success("範本已建立");
    } catch (e) {
      toast.error(apiErrorMessage(e, "建立範本失敗"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">郵件範本</h1>
        <Link href="/email" className="btn btn-primary min-h-11">返回寄信</Link>
      </header>

      <section className="card space-y-4 p-4">
        <h2 className="text-sm font-semibold">新增範本</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>常用範本</span>
            <select className="input min-h-11 w-full" value={starterId} onChange={(event) => applyStarter(event.target.value)}>
              <option value="">空白範本</option>
              {STARTER_TEMPLATES.map((starter) => (
                <option key={starter.id} value={starter.id}>{starter.name}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>名單來源</span>
            <select className="input min-h-11 w-full" value={source} onChange={(event) => setSource(event.target.value as RecipientSourceKind | "")}>
              <option value="">未指定</option>
              {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>範本名稱</span>
            <input className="input min-h-11 w-full" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span>預設主旨</span>
            <input className="input min-h-11 w-full" value={subject} onChange={(event) => setSubject(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span>用途</span>
            <input className="input min-h-11 w-full" value={description} onChange={(event) => setDescription(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm md:col-span-2">
            <span>內文</span>
            <textarea className="input min-h-36 w-full" value={body} onChange={(event) => setBody(event.target.value)} />
          </label>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">變數</legend>
          {variables.map((variable, index) => (
            <div key={`${index}-${variable.key}`} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
              <label className="space-y-1 text-xs text-fg-muted!">
                <span>變數名稱</span>
                <input className="input min-h-11 w-full" value={variable.key} onChange={(event) => updateVariable(index, { key: event.target.value })} />
              </label>
              <label className="space-y-1 text-xs text-fg-muted!">
                <span>對應資料</span>
                <input className="input min-h-11 w-full" value={variable.label} onChange={(event) => updateVariable(index, { label: event.target.value })} />
              </label>
              <button
                type="button"
                className="btn btn-ghost min-h-11 self-end"
                aria-label={`移除變數 ${variable.key || index + 1}`}
                onClick={() => setVariables((current) => current.filter((_, itemIndex) => itemIndex !== index))}
              >
                移除
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-secondary min-h-11"
            onClick={() => setVariables((current) => [...current, { key: "", label: "", required: false, default_value: "" }])}
          >
            新增變數
          </button>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>分享方式</span>
            <select className="input min-h-11 w-full" value={visibility} onChange={(event) => setVisibility(event.target.value as EmailResourceVisibility)}>
              <option value="private">私人範本</option>
              <option value="org">組織共享範本</option>
            </select>
          </label>
          {visibility === "org" && (
            <label className="space-y-1 text-sm">
              <span>共享組織</span>
              <select className="input min-h-11 w-full" value={orgId} onChange={(event) => setOrgId(event.target.value)}>
                <option value="">選擇組織</option>
                {orgs.map((org) => <option key={org.value} value={org.value}>{org.label}</option>)}
              </select>
            </label>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border! p-3">
          <p className="text-xs text-fg-secondary!">
            一次建立尚未匯入的 {missingStarters.length} 種常用範本，使用上方選擇的分享方式。
          </p>
          <button
            type="button"
            className="btn btn-secondary min-h-11"
            disabled={busy || !templatesReady || (visibility === "org" && !orgId)}
            onClick={() => void createMissingStarters()}
          >
            {!templatesReady ? "載入範本中…" : busy ? "建立中…" : "建立尚未匯入的常用範本"}
          </button>
        </div>
        <button type="button" className="btn btn-primary min-h-11" disabled={busy} onClick={() => void create()}>
          {busy ? "建立中…" : "建立範本"}
        </button>
      </section>

      <section className="card overflow-hidden">
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-fg-muted!">尚無範本</p>
        ) : rows.map((row) => (
          <div key={row.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center" style={{ borderBottom: "1px solid var(--border)" }}>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{row.is_favorite ? "★ " : ""}{row.name}</p>
              <p className="text-xs text-fg-muted!">
                {row.visibility === "org" ? "組織共享" : "私人"} · {sourceLabel(row.content)} · v{row.current_version} · {templateSubject(row.content)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/email?template=${row.id}`} className="btn btn-secondary min-h-11">使用</Link>
              <button
                type="button"
                className="btn btn-ghost min-h-11"
                onClick={async () => {
                  await emailApi.updateTemplate(row.id, { is_favorite: !row.is_favorite });
                  await load();
                }}
              >
                {row.is_favorite ? "取消常用" : "設為常用"}
              </button>
              <button
                type="button"
                className="btn btn-ghost min-h-11"
                onClick={async () => {
                  await emailApi.deleteTemplate(row.id);
                  await load();
                }}
              >
                停用
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
