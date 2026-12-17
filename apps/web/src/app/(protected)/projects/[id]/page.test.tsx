import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ProjectDetailPage from "./page";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  info: vi.fn(),
  get: vi.fn(),
  addLink: vi.fn(),
  setStepDone: vi.fn(),
  createMessage: vi.fn(),
  emails: vi.fn(),
  categories: vi.fn(),
  surveys: vi.fn(),
  setMilestones: vi.fn(),
  syncCalendar: vi.fn(),
  discover: vi.fn(),
  adoptCalendar: vi.fn(),
  surveyGet: vi.fn(),
  surveyResponses: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "p1" }),
  useRouter: () => ({ push: mocks.push }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: mocks.info } }));
vi.mock("@/lib/api", () => ({
  apiErrorMessage: (_error: unknown, fallback: string) => fallback,
  projectsApi: {
    get: mocks.get,
    addLink: mocks.addLink,
    setStepDone: mocks.setStepDone,
    update: vi.fn(),
    setMilestones: mocks.setMilestones,
    setSteps: vi.fn(),
    removeLink: vi.fn(),
    syncCalendar: mocks.syncCalendar,
    adoptCalendar: mocks.adoptCalendar,
    discover: mocks.discover,
    remove: vi.fn(),
  },
  emailApi: { createMessage: mocks.createMessage, listMessages: mocks.emails },
  agenciesApi: { manageable: vi.fn().mockResolvedValue([]) },
  surveysApi: { get: mocks.surveyGet, responses: mocks.surveyResponses, list: mocks.surveys },
  documentsApi: { get: vi.fn(), list: vi.fn().mockResolvedValue([]) },
  shopApi: { listCategories: mocks.categories },
  announcementsApi: { list: vi.fn().mockResolvedValue([]) },
  financeApi: { listLedgers: vi.fn().mockResolvedValue([]) },
}));

const project = {
  id: "p1",
  title: "迎新",
  project_type: "registration",
  status: "active",
  description: "請穿運動服",
  location: "活動中心",
  org_id: null,
  owner_id: "u1",
  owner_name: "總召",
  agency_id: null,
  milestones: [
    { id: "m1", label: "活動當天", starts_at: "2099-11-08T01:00:00Z", ends_at: null, repeat_daily: false, location: null, calendar_entry_id: null },
    { id: "m2", label: "報名截止", starts_at: null, ends_at: null, repeat_daily: false, location: null, calendar_entry_id: null },
  ],
  steps: [
    { id: "s0", label: "建立報名問卷", action: "survey", done_at: null, auto_done: true },
    { id: "s1", label: "活動前提醒", action: "calendar_email", done_at: null, auto_done: false },
    { id: "s2", label: "活動成果紀錄", action: null, done_at: null, auto_done: false },
  ],
  links: [],
  timeline: [],
  orders: null,
  next: { milestone_label: "活動當天", milestone_at: "2099-11-08T01:00:00Z", step_label: "活動前提醒", step_action: "calendar_email" },
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
};

beforeEach(() => {
  mocks.push.mockReset();
  mocks.get.mockReset().mockResolvedValue(project);
  mocks.addLink.mockReset().mockResolvedValue(project);
  mocks.setStepDone.mockReset().mockResolvedValue(project);
  mocks.createMessage.mockReset().mockResolvedValue({ id: "msg1" });
  mocks.emails.mockReset().mockResolvedValue([{ id: "em1", subject: "迎新通知" }]);
  mocks.categories.mockReset().mockResolvedValue([{ id: "c1", name: "迎新" }, { id: "c2", name: "校慶商品" }]);
  mocks.setMilestones.mockReset().mockResolvedValue({ ...project, agency_id: "a1" });
  mocks.syncCalendar.mockReset().mockResolvedValue({ created: 1, updated: 0, skipped: 1 });
  mocks.discover.mockReset();
  mocks.info.mockReset();
  mocks.surveyGet.mockReset();
  mocks.surveyResponses.mockReset().mockResolvedValue([]);
  mocks.surveys.mockReset().mockResolvedValue([{ id: "sv1", title: "迎新報名表單" }]);
});

describe("活動頁", () => {
  it("shows what to do next and which dates are still missing", async () => {
    render(<ProjectDetailPage />);
    const now = await screen.findByRole("region", { name: "現在要做的事" });
    expect(now).toHaveTextContent("活動前提醒");
    expect(now).toHaveTextContent("1 個時程還沒填日期");
  });

  it("suggests same-name records and links them in one click", async () => {
    render(<ProjectDetailPage />);
    const suggestion = await screen.findByRole("button", { name: /問卷：迎新報名表單/ });
    expect(screen.queryByRole("button", { name: /校慶商品/ })).not.toBeInTheDocument();
    fireEvent.click(suggestion);
    await waitFor(() => expect(mocks.addLink).toHaveBeenCalledWith("p1", { target_type: "survey", target_id: "sv1" }));
  });

  it("suggests related emails from the activity", async () => {
    render(<ProjectDetailPage />);
    expect(await screen.findByRole("button", { name: /寄出的信：迎新通知/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("資料類型"), { target: { value: "email_message" } });
    expect(await screen.findByRole("option", { name: "迎新通知" })).toHaveValue("em1");
  });

  it("creates a reminder draft from the next milestone and records it on the project", async () => {
    render(<ProjectDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "產生提醒信" }));

    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    const draft = mocks.createMessage.mock.calls[0][0];
    expect(draft.subject).toBe("【活動通知】迎新｜活動當天");
    expect(draft.card_rows).toContainEqual({ label: "地點", value: "活動中心" });
    expect(mocks.addLink).toHaveBeenCalledWith("p1", { target_type: "email_message", target_id: "msg1" });
    expect(mocks.setStepDone).toHaveBeenCalledWith("p1", "s1", true);
    expect(mocks.push.mock.calls[0][0]).toBe("/email?draft=msg1&from=%2Fprojects%2Fp1&from_label=%E8%BF%8E%E6%96%B0");
  });

  it("leaves calendar syncing to the server when milestones are saved", async () => {
    render(<ProjectDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: /編輯時程/ }));
    fireEvent.change(screen.getByLabelText("報名截止 開始"), { target: { value: "2099-11-01T12:00" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存時程" }));
    await waitFor(() => expect(mocks.setMilestones).toHaveBeenCalled());
    expect(mocks.syncCalendar).not.toHaveBeenCalled();
  });

  it("moves tagged calendar items into the schedule with one click", async () => {
    const tagged = { ...project, timeline: [
      { label: "第一次部長會議", starts_at: "2099-09-15T04:00:00Z", ends_at: null, source_type: "calendar_topic", href: null, all_day: false },
    ] };
    mocks.get.mockResolvedValueOnce(tagged);
    mocks.adoptCalendar.mockResolvedValue({ ...project, timeline: [] });
    render(<ProjectDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: "行事曆項目搬進時程（1）" }));
    await waitFor(() => expect(mocks.adoptCalendar).toHaveBeenCalledWith("p1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /搬進時程/ })).not.toBeInTheDocument());
  });

  it("saves a two-day time slot that repeats on both days", async () => {
    mocks.get.mockResolvedValueOnce({
      ...project,
      milestones: project.milestones.map(item => item.id === "m1"
        ? { ...item, starts_at: null, ends_at: null }
        : item),
    });
    render(<ProjectDetailPage />);
    const startsAt = await screen.findByLabelText("活動當天 開始");
    fireEvent.change(startsAt, { target: { value: "2030-12-03T16:00" } });
    await waitFor(() => expect(startsAt).toHaveValue("2030-12-03T16:00"));
    const endsAt = screen.getByLabelText("活動當天 結束（選填）");
    fireEvent.change(endsAt, { target: { value: "2030-12-04T17:00" } });
    await waitFor(() => expect(endsAt).toHaveValue("2030-12-04T17:00"));
    fireEvent.click(screen.getByRole("switch", { name: "活動當天 每天相同時段" }));
    fireEvent.click(screen.getByRole("button", { name: "儲存時程" }));

    await waitFor(() => expect(mocks.setMilestones).toHaveBeenCalledOnce());
    expect(mocks.setMilestones.mock.calls[0][1][0]).toMatchObject({
      id: "m1",
      repeat_daily: true,
      starts_at: "2030-12-03T08:00:00.000Z",
      ends_at: "2030-12-04T09:00:00.000Z",
    });
  });

  it("treats steps finished by linked data as done and skips them", async () => {
    render(<ProjectDetailPage />);
    expect(await screen.findByRole("checkbox", { name: "建立報名問卷 完成" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("已自動完成")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "現在要做的事" })).toHaveTextContent("活動前提醒");
  });

  it("puts dates from linked records on the timeline", async () => {
    mocks.get.mockResolvedValue({
      ...project,
      timeline: [{ label: "迎新報名表單 截止", starts_at: "2099-10-01T15:59:00Z", ends_at: null, source_type: "survey", href: "/surveys/sv1" }],
    });
    render(<ProjectDetailPage />);
    const link = await screen.findByRole("link", { name: "迎新報名表單 截止" });
    expect(link).toHaveAttribute("href", "/surveys/sv1");
    expect(screen.getByRole("region", { name: "現在要做的事" })).not.toHaveTextContent("還沒填日期");
  });

  it("explains why a source cannot be linked", async () => {
    mocks.surveys.mockRejectedValue(new Error("closed"));
    render(<ProjectDetailPage />);
    expect(await screen.findByText(/問卷：無法載入/)).toBeInTheDocument();
  });

  it("finds same-name records on demand", async () => {
    mocks.discover.mockResolvedValue({ ...project, links: [{ id: "l1", target_type: "survey", target_id: "sv1", title: "迎新報名表單", href: "/surveys/sv1", detail: "開放中・3 份回覆" }] });
    render(<ProjectDetailPage />);
    fireEvent.click(await screen.findByRole("button", { name: /找出同名資料/ }));
    expect(await screen.findByRole("button", { name: "寄信給填答者" })).toBeInTheDocument();
    expect(mocks.discover).toHaveBeenCalledWith("p1");

    fireEvent.click(screen.getByRole("button", { name: "寄信給填答者" }));
    await waitFor(() => expect(mocks.surveyResponses).toHaveBeenCalledWith("sv1", { limit: 1000 }));
    expect(mocks.info).toHaveBeenCalledWith("問卷還沒有人填答");
  });
});
