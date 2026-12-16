import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import StatsView from "./ShopStatsView";

const api = vi.hoisted(() => ({
  orderSummary: vi.fn(),
  listCategories: vi.fn(),
  listSeries: vi.fn(),
  recipientOptions: vi.fn(),
  listProductChoices: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  shopApi: {
    orderSummary: api.orderSummary,
    listCategories: api.listCategories,
    listSeries: api.listSeries,
  },
  classApi: { recipientOptions: api.recipientOptions },
  apiErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

vi.mock("@/lib/shop-admin-data", () => ({ listProductChoices: api.listProductChoices }));
vi.mock("@/components/shop/admin/ShopPrintReports", () => ({
  default: ({ filters }: { filters: object }) => (
    <output data-testid="report-filters">{JSON.stringify(filters)}</output>
  ),
}));

describe("ShopStatsView 商品篩選", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.orderSummary.mockResolvedValue({
      group_by: "user", rows: [], total_amount: 0, paid_amount: 0, unpaid_amount: 0,
    });
    api.listCategories.mockResolvedValue([]);
    api.listSeries.mockResolvedValue([]);
    api.recipientOptions.mockResolvedValue([]);
    api.listProductChoices.mockResolvedValue([
      { id: "backpack", name: "背包" },
      { id: "badge", name: "徽章" },
    ]);
  });

  it("以勾選的單品或多品同步篩選統計與列印報表", async () => {
    render(<StatsView />);
    fireEvent.click(await screen.findByRole("button", { name: "更多篩選" }));

    const backpack = await screen.findByRole("checkbox", { name: "背包" });
    const badge = screen.getByRole("checkbox", { name: "徽章" });
    fireEvent.click(backpack);
    await waitFor(() => {
      expect(api.orderSummary).toHaveBeenLastCalledWith(expect.objectContaining({
        product_ids: ["backpack"],
      }));
      expect(screen.getByTestId("report-filters")).toHaveTextContent('"product_ids":["backpack"]');
    });

    fireEvent.click(badge);
    await waitFor(() => {
      expect(api.orderSummary).toHaveBeenLastCalledWith(expect.objectContaining({
        product_ids: ["backpack", "badge"],
      }));
      expect(screen.getByTestId("report-filters")).toHaveTextContent('"product_ids":["backpack","badge"]');
    });
  });
});
