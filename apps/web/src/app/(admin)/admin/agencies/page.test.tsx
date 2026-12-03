import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AgencyAdminPage from "./page";
import { taipeiDate } from "@/lib/calendar";

const mocks = vi.hoisted(() => ({
  perms: new Set<string>(),
  manageable: vi.fn(),
  update: vi.fn(),
  adminUpdate: vi.fn(),
  entries: vi.fn(),
  createEntry: vi.fn(),
  calendarTopics: vi.fn(),
  calendar: vi.fn(),
  createCalendarTopic: vi.fn(),
  surveyGet: vi.fn(),
  surveyUpdate: vi.fn(),
  googleStatus: vi.fn(),
  googleRead: vi.fn(),
  googleUpdate: vi.fn(),
  googleDisconnect: vi.fn(),
  announcementsList: vi.fn(),
  updateEntry: vi.fn(),
  updateEntryOccurrence: vi.fn(),
  orgs: vi.fn(),
  push: vi.fn(),
  projectGet: vi.fn(),
  setMilestones: vi.fn(),
  createProject: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));

vi.mock("@/hooks/usePermissions", () => ({
  usePermissions: () => ({
    canAny: (...codes: string[]) => codes.some((code) => mocks.perms.has(code)),
    isReady: true,
  }),
}));
vi.mock("@/lib/api", () => ({
  agenciesApi: {
    manageable: mocks.manageable,
    update: mocks.update,
    adminUpdate: mocks.adminUpdate,
    entries: mocks.entries,
    createEntry: mocks.createEntry,
    calendarTopics: mocks.calendarTopics,
    calendar: mocks.calendar,
    googleCalendarStatus: mocks.googleStatus,
    readGoogleCalendarEvent: mocks.googleRead,
    updateGoogleCalendarEvent: mocks.googleUpdate,
    disconnectGoogleCalendar: mocks.googleDisconnect,
    createCalendarTopic: mocks.createCalendarTopic,
    updateEntry: mocks.updateEntry,
    updateEntryOccurrence: mocks.updateEntryOccurrence,
  },
  orgsApi: { list: mocks.orgs },
  surveysApi: { get: mocks.surveyGet, update: mocks.surveyUpdate },
  announcementsApi: { list: mocks.announcementsList },
  projectsApi: {
    list: async () => [{ id: "p1", title: "聖誕傳情" }],
    get: mocks.projectGet, setMilestones: mocks.setMilestones, create: mocks.createProject,
  },
  apiErrorMessage: (_: unknown, fallback: string) => fallback,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const agency = {
  id: "a1", slug: "student-union", branch: "executive", name: "學生會", tagline: null, org_id: "o1",
  intro_md: "介紹", mandate_md: null, contact_md: null, google_calendar_ics_url: null, is_published: true, sort_order: 0,
  updated_at: "2026-11-28T00:00:00Z", org_name: "學生會", can_admin: false,
};

beforeEach(() => {
  mocks.perms = new Set(["agency:manage"]);
  mocks.manageable.mockReset().mockResolvedValue([agency]);
  mocks.update.mockReset().mockResolvedValue(agency);
  mocks.adminUpdate.mockReset();
  mocks.entries.mockReset().mockResolvedValue([]);
  mocks.createEntry.mockReset().mockImplementation(async (_id: string, body: object) => ({
    ...body, id: "e1", agency_id: "a1", updated_at: "2026-11-28T00:00:00Z",
  }));
  mocks.calendarTopics.mockReset().mockResolvedValue([]);
  mocks.push.mockReset();
  mocks.setMilestones.mockReset();
  mocks.projectGet.mockReset();
  mocks.createProject.mockReset();
  mocks.calendar.mockReset().mockResolvedValue([]);
  mocks.surveyGet.mockReset();
  mocks.surveyUpdate.mockReset();
  mocks.googleStatus.mockReset();
  mocks.googleRead.mockReset();
  mocks.googleUpdate.mockReset();
  mocks.googleDisconnect.mockReset();
  mocks.announcementsList.mockReset();
  mocks.createCalendarTopic.mockReset();
  mocks.updateEntry.mockReset().mockImplementation(async (_id: string, _entryId: string, body: object) => ({
    ...body, kind: "event", id: "e1", agency_id: "a1", updated_at: "2026-11-28T00:00:00Z",
  }));
  mocks.updateEntryOccurrence.mockReset().mockImplementation(async (_id: string, _entryId: string, _day: string, body: object) => ({
    ...body, kind: "event", id: "child", agency_id: "a1", updated_at: "2026-11-28T00:00:00Z",
  }));
  mocks.orgs.mockReset().mockResolvedValue([]);
});

describe("機關專頁維護", () => {
  it("edits a linked Google calendar occurrence after the user connects", async () => {
    const today = taipeiDate(new Date());
    mocks.calendar.mockResolvedValue([{ id: "google:test:1", source: "google", agency_id: "a1", date: today,
      title: "Google 幹會", source_name: "學生會", google_uid: "event@example.test", google_original_start: today }]);
    mocks.googleStatus.mockResolvedValue({ connected: true, email: "calendar@example.test" });
    mocks.googleRead.mockResolvedValue({ etag: '"v1"', title: "Google 幹會", date: today, end_date: today });
    mocks.googleUpdate.mockResolvedValue(undefined);
    render(<AgencyAdminPage />);
    const agenda = await screen.findByRole("region", { name: "本月日程" });
    fireEvent.click(await within(agenda).findByRole("button", { name: "編輯 Google 日程「Google 幹會」" }));
    const form = await screen.findByRole("form", { name: "編輯 Google 日程" });
    fireEvent.change(within(form).getByLabelText("標題"), { target: { value: "改期幹會" } });
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.googleUpdate).toHaveBeenCalledWith("a1", expect.objectContaining({
      uid: "event@example.test", original_start: today, current_date: today, etag: '"v1"', title: "改期幹會",
    })));
  });
  it("edits a survey deadline from the calendar using the survey permission", async () => {
    const today = taipeiDate(new Date());
    mocks.perms.add("survey:manage");
    mocks.calendar.mockResolvedValue([{ id: "survey:survey1:截止填答", source: "survey", date: today, title: "問卷　截止填答", source_name: "問卷" }]);
    mocks.surveyGet.mockResolvedValue({ opens_at: null, closes_at: `${today}T12:00:00+08:00` });
    mocks.surveyUpdate.mockResolvedValue({});
    render(<AgencyAdminPage />);
    const agenda = await screen.findByRole("region", { name: "本月日程" });
    fireEvent.click(await within(agenda).findByRole("button", { name: "編輯問卷時間「問卷　截止填答」" }));
    const dateInput = await screen.findByLabelText("截止填答時間（台北時間）");
    fireEvent.change(dateInput, { target: { value: `${today}T15:00` } });
    fireEvent.submit(screen.getByRole("form", { name: "編輯問卷時間" }));
    await waitFor(() => expect(mocks.surveyUpdate).toHaveBeenCalledWith("survey1", { closes_at: new Date(`${today}T15:00:00+08:00`).toISOString() }));
  });
  it("edits a single occurrence without updating the entire monthly series", async () => {
    const today = taipeiDate(new Date());
    mocks.entries.mockResolvedValue([{ id: "series", agency_id: "a1", kind: "event", title: "每月幹會",
      occurred_on: today, repeat_rule: "monthly_date", excluded_dates: [], show_on_calendar: true, is_published: true,
      updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(await within(calendar).findByRole("button", { name: "編輯「每月幹會」" }));
    fireEvent.click(screen.getByRole("button", { name: `只修改 ${today}` }));
    fireEvent.change(screen.getByLabelText("標題"), { target: { value: "本月幹會" } });
    fireEvent.submit(screen.getByRole("form", { name: "編輯項目" }));
    await waitFor(() => expect(mocks.updateEntryOccurrence).toHaveBeenCalledWith("a1", "series", today, expect.objectContaining({ title: "本月幹會" })));
    expect(mocks.updateEntry).not.toHaveBeenCalled();
  });

  it("creates a shared topic and attaches it to a calendar entry", async () => {
    mocks.createCalendarTopic.mockImplementation(async (_id: string, body: object) => ({ ...body, id: "topic", agency_id: "a1" }));
    render(<AgencyAdminPage />);
    fireEvent.click(await screen.findByText("活動主題與相關連結"));
    fireEvent.click(screen.getByRole("button", { name: "新增主題" }));
    fireEvent.change(screen.getByLabelText("主題名稱"), { target: { value: "聖誕傳情" } });
    fireEvent.click(screen.getByRole("button", { name: "新增連結" }));
    fireEvent.change(screen.getByLabelText("連結名稱 1"), { target: { value: "販售頁" } });
    fireEvent.change(screen.getByLabelText("連結網址 1"), { target: { value: "/shop/christmas" } });
    await screen.findByRole("option", { name: "聖誕傳情" });
    fireEvent.change(screen.getByLabelText("對應活動"), { target: { value: "p1" } });
    fireEvent.click(screen.getByLabelText("公開到網站行事曆"));
    fireEvent.submit(screen.getByRole("form", { name: "新增日程主題" }));
    await waitFor(() => expect(mocks.createCalendarTopic).toHaveBeenCalledWith("a1", {
      name: "聖誕傳情", project_id: "p1", is_public: false, links: [{ label: "販售頁", url: "/shop/christmas" }],
    }));
    expect(await screen.findByText(/僅內部/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `${taipeiDate(new Date())} 加到活動` }));
    expect(await screen.findByRole("option", { name: "聖誕傳情" })).toBeInTheDocument();
  });
  it("links a public announcement without exposing restricted announcements", async () => {
    mocks.announcementsList.mockResolvedValue([
      { id: "public", title: "現場加購提醒", audience_type: "all" },
      { id: "private", title: "內部公告", audience_type: "org" },
    ]);
    mocks.createCalendarTopic.mockImplementation(async (_id: string, body: object) => ({ ...body, id: "topic", agency_id: "a1" }));
    render(<AgencyAdminPage />);
    fireEvent.click(await screen.findByText("活動主題與相關連結"));
    fireEvent.click(screen.getByRole("button", { name: "新增主題" }));
    fireEvent.change(screen.getByLabelText("主題名稱"), { target: { value: "聖誕傳情" } });
    fireEvent.click(screen.getByRole("button", { name: "選擇既有公告" }));
    const select = await screen.findByLabelText("選擇公開公告");
    expect(within(select).queryByRole("option", { name: "內部公告" })).toBeNull();
    expect(screen.getByRole("link", { name: "建立公告（另開分頁）" })).toHaveAttribute("href", "/announcements/new");
    fireEvent.change(select, { target: { value: "public" } });
    fireEvent.submit(screen.getByRole("form", { name: "新增日程主題" }));
    await waitFor(() => expect(mocks.createCalendarTopic).toHaveBeenCalledWith("a1", {
      name: "聖誕傳情", project_id: null, is_public: true, links: [{ label: "現場加購提醒", url: "/announcements/public" }],
    }));
  });
  it("creates and edits a calendar entry from its date", async () => {
    const today = taipeiDate(new Date());
    mocks.entries.mockResolvedValue([{ id: "e1", agency_id: "a1", kind: "event", title: "例會", occurred_on: today,
      show_on_calendar: true, is_published: false, updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(await within(calendar).findByRole("button", { name: `編輯「例會」` }));
    expect(screen.getByLabelText("日期")).toHaveValue(today);
    fireEvent.change(screen.getByLabelText("標題"), { target: { value: "定期例會" } });
    fireEvent.submit(screen.getByRole("form", { name: "編輯項目" }));
    await waitFor(() => expect(mocks.updateEntry).toHaveBeenCalledWith("a1", "e1", expect.objectContaining({ title: "定期例會", occurred_on: today })));
  });

  it("adds a date to an activity's schedule instead of a loose calendar entry", async () => {
    const today = taipeiDate(new Date());
    mocks.projectGet.mockResolvedValue({ id: "p1", milestones: [
      { id: "m1", label: "預購期間", starts_at: "2026-11-01T04:00:00Z", ends_at: null, repeat_daily: false, location: null },
    ] });
    mocks.setMilestones.mockResolvedValue({});
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(within(calendar).getByRole("button", { name: `${today} 加到活動` }));
    const form = await screen.findByRole("form", { name: `${today} 加到活動` });
    await within(form).findByRole("option", { name: "聖誕傳情" });
    fireEvent.change(within(form).getByLabelText("這一天要做什麼"), { target: { value: "卡片分類" } });
    fireEvent.submit(form);
    await waitFor(() => expect(mocks.setMilestones).toHaveBeenCalledWith("p1", [
      expect.objectContaining({ id: "m1", label: "預購期間" }),
      { label: "卡片分類", starts_at: new Date(`${today}T12:00:00+08:00`).toISOString() },
    ]));
    expect(mocks.createEntry).not.toHaveBeenCalled();
  });

  it("opens the activity when a calendar item belongs to one", async () => {
    const today = taipeiDate(new Date());
    mocks.calendarTopics.mockResolvedValue([{ id: "t1", agency_id: "a1", name: "聖誕傳情", links: [], project_id: "p1", is_public: true }]);
    mocks.entries.mockResolvedValue([{ id: "e2", agency_id: "a1", kind: "event", title: "傳情投遞", occurred_on: today,
      topic_id: "t1", show_on_calendar: true, is_published: true, updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(await within(calendar).findByRole("button", { name: "開啟「傳情投遞」所屬活動" }));
    expect(mocks.push).toHaveBeenCalledWith("/projects/p1");
  });

  it("shows the selected organization's dated entries even when they are not on the public calendar", async () => {
    const today = taipeiDate(new Date());
    mocks.entries.mockResolvedValue([{ id: "internal", agency_id: "a1", kind: "event", title: "幹部會議",
      occurred_on: today, end_on: null, repeat_rule: null, excluded_dates: [], show_on_calendar: false,
      is_published: false, updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);

    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    const edit = await within(calendar).findByRole("button", { name: "編輯「幹部會議」" });
    fireEvent.click(edit);
    expect(await screen.findByLabelText("日期")).toHaveValue(today);
  });

  it("lets the user add a dated event when existing entries fail to load", async () => {
    const today = taipeiDate(new Date());
    mocks.entries.mockRejectedValue(new Error("network"));
    render(<AgencyAdminPage />);

    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    const add = within(calendar).getByRole("button", { name: `${today} 加到活動` });
    expect(add).not.toBeDisabled();
    fireEvent.click(add);
    expect(await screen.findByRole("form", { name: `${today} 加到活動` })).toBeInTheDocument();
  });

  it("blocks users without agency or site permission before loading data", () => {
    mocks.perms = new Set();
    render(<AgencyAdminPage />);
    expect(screen.getByText("需要組織頁面與行事曆維護權限")).toBeInTheDocument();
    expect(mocks.manageable).not.toHaveBeenCalled();
  });

  it("lets an org maintainer edit content without structural fields", async () => {
    render(<AgencyAdminPage />);
    const name = await screen.findByLabelText("名稱");
    expect(screen.queryByLabelText("網址代稱")).toBeNull();
    expect(screen.queryByRole("button", { name: /新增機關/ })).toBeNull();
    expect(mocks.orgs).toHaveBeenCalled();

    fireEvent.change(name, { target: { value: "學生會（第 30 屆）" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledOnce());
    expect(mocks.update.mock.calls[0][1]).toMatchObject({
      name: "學生會（第 30 屆）", tagline: null, google_calendar_ics_url: null,
    });
    expect(mocks.adminUpdate).not.toHaveBeenCalled();
  });

  it("creates an entry of the selected kind and flags calendar items without a date", async () => {
    const savedEntry = {
      id: "e1", agency_id: "a1", kind: "achievement", title: "校慶園遊會",
      occurred_on: "2026-11-08", show_on_calendar: true, is_published: false,
      time_slots: [], updated_at: "2026-11-28T00:00:00Z",
    };
    mocks.entries.mockResolvedValueOnce([]).mockResolvedValue([savedEntry]);
    mocks.createEntry.mockResolvedValue(savedEntry);
    render(<AgencyAdminPage />);
    fireEvent.click(await screen.findByRole("tab", { name: /活動成果/ }));
    fireEvent.click(screen.getByRole("button", { name: "新增活動成果" }));

    const form = screen.getByRole("form", { name: "新增活動成果" });
    fireEvent.change(screen.getByLabelText("標題"), { target: { value: "校慶園遊會" } });
    fireEvent.click(screen.getByLabelText("顯示於首頁行事曆"));
    expect(screen.getByText("需要日期才會出現在行事曆")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("日期"), { target: { value: "2026-11-08" } });
    expect(screen.queryByText("需要日期才會出現在行事曆")).toBeNull();
    fireEvent.change(screen.getByLabelText("附件或 Google 雲端連結"), {
      target: { value: "https://docs.google.com/document/d/abc/edit" },
    });
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.createEntry).toHaveBeenCalledOnce());
    expect(mocks.createEntry.mock.calls[0]).toEqual(["a1", expect.objectContaining({
      kind: "achievement",
      title: "校慶園遊會",
      occurred_on: "2026-11-08",
      show_on_calendar: true,
      is_published: false,
      link_url: "https://docs.google.com/document/d/abc/edit",
      summary: null,
    })]);
    expect(await screen.findByText("校慶園遊會")).toBeInTheDocument();
  });

  it("saves multiple same-day time slots and member-only emphasis", async () => {
    const today = taipeiDate(new Date());
    mocks.entries.mockResolvedValue([{ id: "e1", agency_id: "a1", kind: "event", title: "舊日程", occurred_on: today,
      show_on_calendar: true, is_published: true, time_slots: [], updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(await within(calendar).findByRole("button", { name: "編輯「舊日程」" }));

    const titleInput = await screen.findByLabelText("標題");
    const form = titleInput.closest("form");
    if (!form) throw new Error("找不到重要日程表單");
    fireEvent.change(titleInput, { target: { value: "議會會議" } });
    fireEvent.click(screen.getByLabelText("指定時間（台北時間）"));
    fireEvent.change(screen.getByLabelText("1 開始時間"), { target: { value: "12:00" } });
    fireEvent.change(screen.getByLabelText("1 結束時間"), { target: { value: "13:00" } });
    fireEvent.click(screen.getByRole("button", { name: "新增時段" }));
    fireEvent.change(screen.getByLabelText("2 開始時間"), { target: { value: "16:00" } });
    fireEvent.change(screen.getByLabelText("2 結束時間"), { target: { value: "17:00" } });
    fireEvent.click(screen.getByLabelText("顯示於首頁跑馬燈"));
    fireEvent.change(screen.getByLabelText("醒目程度"), { target: { value: "agency_members" } });
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.updateEntry).toHaveBeenCalledOnce());
    expect(mocks.updateEntry.mock.calls[0]).toEqual(["a1", "e1", expect.objectContaining({
      title: "議會會議",
      starts_at: new Date(`${today}T12:00:00+08:00`).toISOString(),
      ends_at: new Date(`${today}T13:00:00+08:00`).toISOString(),
      time_slots: [
        { start_time: "12:00", end_time: "13:00" },
        { start_time: "16:00", end_time: "17:00" },
      ],
      show_on_calendar: true,
      show_in_ticker: false,
      emphasis_audience: "agency_members",
    })]);
  });

  it("saves the same time slots on every day of a multi-day event", async () => {
    const today = taipeiDate(new Date());
    const nextDayDate = new Date(`${today}T00:00:00Z`);
    nextDayDate.setUTCDate(nextDayDate.getUTCDate() + 1);
    const nextDay = nextDayDate.toISOString().slice(0, 10);
    mocks.entries.mockResolvedValue([{ id: "e1", agency_id: "a1", kind: "event", title: "舊日程", occurred_on: today,
      show_on_calendar: true, is_published: true, time_slots: [], updated_at: "2026-11-28T00:00:00Z" }]);
    render(<AgencyAdminPage />);
    const calendar = await screen.findByRole("table", { name: "日程月曆" });
    fireEvent.click(await within(calendar).findByRole("button", { name: "編輯「舊日程」" }));

    const titleInput = await screen.findByLabelText("標題");
    const form = titleInput.closest("form");
    if (!form) throw new Error("找不到重要日程表單");
    fireEvent.change(titleInput, { target: { value: "跨日活動" } });
    fireEvent.change(screen.getByLabelText("結束日期"), { target: { value: nextDay } });
    fireEvent.click(screen.getByLabelText("指定時間（台北時間）"));
    fireEvent.click(screen.getByLabelText("每天相同時段"));
    fireEvent.change(screen.getByLabelText("1 開始時間"), { target: { value: "16:00" } });
    fireEvent.change(screen.getByLabelText("1 結束時間"), { target: { value: "17:00" } });
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.updateEntry).toHaveBeenCalledOnce());
    expect(mocks.updateEntry.mock.calls[0]).toEqual(["a1", "e1", expect.objectContaining({
      title: "跨日活動",
      occurred_on: today,
      end_on: nextDay,
      starts_at: new Date(`${today}T16:00:00+08:00`).toISOString(),
      ends_at: new Date(`${nextDay}T17:00:00+08:00`).toISOString(),
      time_slots: [{ start_time: "16:00", end_time: "17:00" }],
    })]);
  });

  it("shows structural fields and org binding to site admins", async () => {
    mocks.perms = new Set(["site:manage"]);
    mocks.manageable.mockResolvedValue([{ ...agency, can_admin: true }]);
    mocks.orgs.mockResolvedValue([{ id: "o1", name: "學生會" }, { id: "o2", name: "學生議會" }]);
    render(<AgencyAdminPage />);
    expect(await screen.findByLabelText("網址代稱")).toHaveValue("student-union");
    expect(screen.getByRole("button", { name: /新增機關/ })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole("option", { name: "學生議會" }).length).toBeGreaterThan(0));
  });

  it("shows the linked organization's descendants without including other agencies", async () => {
    mocks.orgs.mockResolvedValue([
      { id: "o1", name: "學生會", parent_id: null },
      { id: "o2", name: "活動部", parent_id: "o1" },
      { id: "o3", name: "活動組", parent_id: "o2" },
      { id: "o4", name: "其他機關", parent_id: null },
    ]);
    render(<AgencyAdminPage />);
    const tree = await screen.findByRole("region", { name: "組織架構" });
    expect(await within(tree).findByRole("link", { name: "活動部" })).toHaveAttribute("href", "/orgs/o2");
    expect(within(tree).getByRole("link", { name: "活動組" })).toBeInTheDocument();
    expect(within(tree).queryByText("其他機關")).toBeNull();
  });
});
