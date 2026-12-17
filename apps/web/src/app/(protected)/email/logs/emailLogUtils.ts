import type {
  EmailComposePayload,
  EmailMessageDetailOut,
  EmailSourceReference,
} from "@/lib/types";

/** 從訊息詳情重建預覽用 payload，呼叫 /email/preview 取得與實寄一致的品牌 HTML。 */
export function detailToPreviewPayload(d: EmailMessageDetailOut): EmailComposePayload {
  return {
    subject: d.subject,
    heading: d.heading,
    preview_text: d.preview_text,
    accent_color: d.accent_color,
    background_color: d.background_color,
    content_background_color: d.content_background_color,
    body_line_height: d.body_line_height,
    paragraph_spacing: d.paragraph_spacing,
    footer_text: d.footer_text,
    show_system_footer: d.show_system_footer,
    body: d.body,
    banner_image_url: d.banner_image_url,
    banner_image_alt: d.banner_image_alt,
    card_rows: d.card_rows as EmailComposePayload["card_rows"],
    cta_label: d.cta_label,
    cta_url: d.cta_url,
    buttons: d.buttons as EmailComposePayload["buttons"],
    blocks: d.blocks as EmailComposePayload["blocks"],
    recipients: d.recipient_spec as EmailComposePayload["recipients"],
    variable_definitions: d.variable_definitions as EmailComposePayload["variable_definitions"],
    conditional_rules: d.conditional_rules,
    default_variables: d.default_variables as EmailComposePayload["default_variables"],
    recipient_variables: d.recipient_variables as EmailComposePayload["recipient_variables"],
    preview_variables: d.default_variables as EmailComposePayload["preview_variables"],
    preview_recipient: null,
    track_opens: d.track_opens,
    track_clicks: d.track_clicks,
  };
}

export function sourceHref(source: EmailSourceReference): string | null {
  switch (source.kind) {
    case "document":
      return `/documents/${encodeURIComponent(source.id)}`;
    case "promotion_targets":
      return "/shop/admin?view=promotions";
    case "product_category":
      return "/shop/admin";
    case "survey_responses":
      return `/surveys/${encodeURIComponent(source.id)}`;
    case "unpaid_orders": {
      const query = new URLSearchParams({ tab: "orders", category_id: source.id });
      return `/shop/council-orders?${query.toString()}`;
    }
    case "class_representatives": {
      const query = new URLSearchParams({ tab: "summary", category_id: source.id });
      return `/shop/council-orders?${query.toString()}`;
    }
    case "position_holders":
      return "/admin/permissions";
    case "merchandise_winners":
      return "/merchandise-submissions/admin";
    default:
      return null;
  }
}
