import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ActiveProjectsPanel from "./ActiveProjectsPanel";

const list = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({
  apiErrorMessage: (_error: unknown, fallback: string) => fallback,
  projectsApi: { list },
}));

beforeEach(() => list.mockReset());

describe("首頁活動區塊", () => {
  it("lists active projects with their next step", async () => {
    list.mockResolvedValue([{
      id: "p1", title: "聖誕傳情", project_type: "sale", status: "active", owner_name: null,
      steps_done: 1, steps_total: 4, updated_at: "2026-11-01T00:00:00Z",
      next: { step_label: "催繳款項", step_action: "payment_reminder", milestone_label: null, milestone_at: null },
    }]);
    render(<ActiveProjectsPanel />);
    expect(await screen.findByText("催繳款項")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /聖誕傳情/ })).toHaveAttribute("href", "/projects/p1");
  });

  it("offers creation when nothing is running", async () => {
    list.mockResolvedValue([]);
    render(<ActiveProjectsPanel />);
    expect(await screen.findByText("還沒有進行中的活動或事情")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "新增" })).toHaveAttribute("href", "/projects");
  });
});
