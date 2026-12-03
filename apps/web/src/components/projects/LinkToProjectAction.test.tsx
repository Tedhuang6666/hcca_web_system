import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { projectsApi } from "@/lib/api";
import LinkToProjectAction from "./LinkToProjectAction";

vi.mock("@/lib/api", () => ({
  apiErrorMessage: (_cause: unknown, fallback: string) => fallback,
  projectsApi: {
    addLink: vi.fn(),
    list: vi.fn(),
  },
}));

const project = {
  id: "project-1",
  title: "迎新活動",
  project_type: "registration",
  status: "active",
  agency_id: "agency-1",
  owner_name: "總召",
  steps_done: 0,
  steps_total: 0,
  next: { milestone_label: null, milestone_at: null, step_label: null, step_action: null },
  updated_at: "2026-12-01T00:00:00Z",
};

const projectOut = {
  ...project,
  description: null,
  location: null,
  org_id: null,
  owner_id: "user-1",
  milestones: [],
  steps: [],
  links: [],
  timeline: [],
  orders: null,
  created_at: "2026-12-01T00:00:00Z",
};

describe("LinkToProjectAction", () => {
  beforeEach(() => {
    vi.mocked(projectsApi.list).mockReset();
    vi.mocked(projectsApi.addLink).mockReset();
  });

  it("只顯示同機關活動，並從來源資料建立連結", async () => {
    const user = userEvent.setup();
    vi.mocked(projectsApi.list).mockResolvedValue([
      project,
      { ...project, id: "project-2", agency_id: "agency-2", title: "其他機關" },
      { ...project, id: "project-3", agency_id: null, title: "尚未指定機關" },
    ]);
    vi.mocked(projectsApi.addLink).mockResolvedValue(projectOut);

    render(<LinkToProjectAction targetType="survey" targetId="survey-1" agencyId="agency-1" />);
    await user.click(screen.getByRole("button", { name: "加入活動" }));

    const picker = await screen.findByRole("combobox", { name: "選擇要關聯的活動" });
    expect(picker).toHaveTextContent("迎新活動・進行中");
    expect(picker).toHaveTextContent("尚未指定機關・進行中");
    expect(picker).not.toHaveTextContent("其他機關");

    await user.selectOptions(picker, "project-1");
    await user.click(screen.getByRole("button", { name: "確認加入" }));

    await waitFor(() => expect(projectsApi.addLink).toHaveBeenCalledWith("project-1", {
      target_type: "survey",
      target_id: "survey-1",
    }));
    expect(screen.getByRole("status")).toHaveTextContent("已加入活動");
    expect(screen.getByRole("link", { name: "迎新活動" })).toHaveAttribute("href", "/projects/project-1");
  });

  it("載入失敗時保留重試入口", async () => {
    vi.mocked(projectsApi.list).mockRejectedValue(new Error("offline"));
    render(<LinkToProjectAction targetType="announcement" targetId="announcement-1" />);

    fireEvent.click(screen.getByRole("button", { name: "加入活動" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("無法載入活動");
    expect(screen.getByRole("button", { name: "重試載入" })).toBeInTheDocument();
  });
});
