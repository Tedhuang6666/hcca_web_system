import type { EmailMessageCreate } from "@/lib/types";

/** 各模組「轉成寄信草稿」共用的預設值；收件人與內容由呼叫端覆寫。 */
export function emailDraft(fields: Partial<EmailMessageCreate> & Pick<EmailMessageCreate, "subject">): EmailMessageCreate {
  return {
    action: "draft",
    heading: "",
    preview_text: "",
    accent_color: "#111827",
    background_color: "#eef2f7",
    content_background_color: "#ffffff",
    body_line_height: 1.6,
    paragraph_spacing: 18,
    footer_text: "",
    show_system_footer: true,
    banner_image_url: "",
    banner_image_alt: "",
    body: "",
    card_rows: [],
    cta_label: "",
    cta_url: "",
    buttons: [],
    blocks: [],
    recipients: {
      user_ids: [],
      position_ids: [],
      org_ids: [],
      external_emails: [],
      include_all: false,
      include_school: false,
    },
    variable_definitions: [],
    conditional_rules: [],
    default_variables: {},
    recipient_variables: [],
    preview_variables: {},
    preview_recipient: null,
    template_id: null,
    recipient_list_id: null,
    attachment_ids: [],
    track_opens: true,
    track_clicks: true,
    ...fields,
  };
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] ?? char
  ));
}

export function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}
