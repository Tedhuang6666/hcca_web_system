export type QuickAction = {
  id: string;
  label: string;
  /** 額外搜尋字詞，讓「催款」「會議」等口語也能找到。 */
  keywords: string;
  href: string;
  iconKey: string;
  perms: string[];
};

/** 指令面板的「直接做事」項目；權限只決定是否顯示，實際檢查仍在後端。 */
export const QUICK_ACTIONS: QuickAction[] = [
  { id: "newProject", label: "新增活動或事情", keywords: "活動 事情 專案 販售 報名 招募 會議", href: "/projects", iconKey: "tasks", perms: ["project:manage"] },
  { id: "newDocument", label: "擬公文", keywords: "公文 發文 函 咨", href: "/documents/new", iconKey: "documents", perms: ["document:draft", "document:create"] },
  { id: "newMeetingNotice", label: "發開會通知", keywords: "會議 開會 通知單", href: "/documents/new?category=meeting_notice", iconKey: "documents", perms: ["document:draft", "document:create"] },
  { id: "newEmail", label: "寄信", keywords: "email 郵件 通知 信件", href: "/email", iconKey: "email", perms: ["email:send", "email:send_bulk"] },
  { id: "newAnnouncement", label: "發布公告", keywords: "公告 消息", href: "/announcements/new", iconKey: "announcement", perms: ["announcement:create"] },
  { id: "newSurvey", label: "建立問卷", keywords: "問卷 表單 報名 投票 招募", href: "/surveys/new", iconKey: "survey", perms: ["survey:create", "survey:manage"] },
  { id: "newRegulation", label: "新增法規", keywords: "法規 辦法 條例", href: "/regulations/new", iconKey: "regulations", perms: ["regulation:create"] },
  { id: "paymentReminder", label: "催繳款項", keywords: "催款 繳費 未繳 收款 訂單", href: "/shop/council-orders", iconKey: "shopOrders", perms: ["shop:view_all", "shop:manage_orders", "shop:manage"] },
  { id: "emailUnopened", label: "查看寄信成效", keywords: "開信 未開信 重寄 郵件紀錄", href: "/email/logs", iconKey: "email", perms: ["email:send", "email:send_bulk", "email:view_logs"] },
];

export function visibleQuickActions(can: (code: string) => boolean, query = ""): QuickAction[] {
  const q = query.trim().toLowerCase();
  return QUICK_ACTIONS.filter(action =>
    action.perms.some(can)
    && (!q || action.label.toLowerCase().includes(q) || action.keywords.toLowerCase().includes(q)));
}
