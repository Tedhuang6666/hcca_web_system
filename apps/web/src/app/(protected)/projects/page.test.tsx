import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ProjectsPage from "./page";

const mocks = vi.hoisted(() => ({ push: vi.fn(), list: vi.fn(), create: vi.fn(), templates: vi.fn(), perms: new Set<string>() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/usePermissions", () => ({ usePermissions: () => ({ can: (code: string) => mocks.perms.has(code) }) }));
vi.mock("@/lib/api", () => ({
  apiErrorMessage: (_error: unknown, fallback: string) => fallback,
  projectsApi: { list: mocks.list, create: mocks.create, templates: mocks.templates },
}));

beforeEach(() => {
  mocks.perms = new Set(["project:manage"]);
  mocks.push.mockReset();
  mocks.list.mockReset().mockResolvedValue([{
    id: "p1", title: "聖誕傳情", project_type: "sale", status: "active", owner_name: "總召",
    steps_done: 2, steps_total: 5, updated_at: "2026-11-01T00:00:00Z",
    next: { step_label: "催繳款項", step_action: "payment_reminder", milestone_label: null, milestone_at: null },
  }]);
  mocks.create.mockReset().mockResolvedValue({ id: "new1" });
  mocks.templates.mockReset().mockResolvedValue([
    { key: "sale", project_type: "sale", label: "商品販售", hint: "", anchor_label: "發放日", milestones: [], steps: [] },
    {
      key: "ticketed", project_type: "registration", label: "售票活動（如舞會）", hint: "", anchor_label: "活動當天",
      milestones: [{ label: "門票販售", offset_days: -47, days: 10 }, { label: "活動當天", offset_days: 0, days: 1 }], steps: [],
    },
  ]);
});

describe("活動與事情列表", () => {
  it("shows each item's next step and progress", async () => {
    render(<ProjectsPage />);
    expect(await screen.findByText("催繳款項")).toBeInTheDocument();
    expect(screen.getByLabelText("完成 2 / 5 步")).toBeInTheDocument();
  });

  it("schedules a flow from the key date before creating", async () => {
    render(<ProjectsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "新增" }));
    fireEvent.change(screen.getByRole("textbox", { name: "名稱" }), { target: { value: "聯合舞會" } });
    fireEvent.click(await screen.findByRole("radio", { name: /售票活動/ }));
    fireEvent.change(screen.getByLabelText("活動當天"), { target: { value: "2026-12-19" } });
    expect(screen.getByRole("list", { name: "排出的時程" })).toHaveTextContent("11/2（一）–11/11（三）門票販售");
    fireEvent.click(screen.getByRole("button", { name: "建立" }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/projects/new1"));
    expect(mocks.create).toHaveBeenCalledWith({
      title: "聯合舞會", project_type: "registration", use_template: true, flow: "ticketed", anchor_date: "2026-12-19",
    });
  });

  it("hides creation from members without the permission", async () => {
    mocks.perms = new Set();
    render(<ProjectsPage />);
    await screen.findByText("聖誕傳情");
    expect(screen.queryByRole("button", { name: "新增" })).not.toBeInTheDocument();
  });
});
