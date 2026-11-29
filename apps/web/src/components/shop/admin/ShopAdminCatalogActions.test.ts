import type { Dispatch, SetStateAction } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-helpers";
import { shopApi } from "@/lib/api";
import type { ProductOut } from "@/lib/types";
import { createShopAdminCatalogActions } from "./ShopAdminCatalogActions";

const api = vi.hoisted(() => ({
  listProducts: vi.fn(),
  reorderProducts: vi.fn(),
}));
const toast = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  success: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  shopApi: api,
  apiErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));
vi.mock("sonner", () => ({ toast }));

const product = (id: string, seriesId: string | null = null): ProductOut => ({
  id,
  name: id,
  description: null,
  image_url: null,
  price: 10,
  original_price: null,
  stock_quantity: 1,
  is_unlimited: false,
  max_quantity_per_user: null,
  remaining_quantity_for_user: null,
  purchase_allowed: true,
  purchase_restriction: null,
  status: "draft",
  version: 1,
  category_id: "category",
  series_id: seriesId,
  sort_order: 0,
  created_by: "user",
  sale_start: null,
  sale_end: null,
  effective_sale_end: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  variant_groups: [],
  media: [],
  size_chart: null,
});

describe("ShopAdminCatalogActions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("reloads the current direct products when the server reports a stale order", async () => {
    const original = product("original");
    const latest = product("latest");
    const seriesProduct = product("series-product", "series");
    let currentProducts = [original];
    const setDirectProducts: Dispatch<SetStateAction<ProductOut[]>> = (next) => {
      currentProducts = typeof next === "function" ? next(currentProducts) : next;
    };

    vi.mocked(shopApi.reorderProducts).mockRejectedValueOnce(
      new ApiError(409, "商品清單已變動，請重新載入後再排序。"),
    );
    vi.mocked(shopApi.listProducts).mockResolvedValueOnce([latest, seriesProduct]);

    const actions = createShopAdminCatalogActions({
      cat: null,
      categories: [],
      setCategories: () => undefined,
      seriesList: [],
      setSeriesList: () => undefined,
      directProducts: currentProducts,
      setDirectProducts,
      products: [],
      setProducts: () => undefined,
      setOrderSaving: () => undefined,
    });

    await actions.saveProductOrder("category", "category", [original]);

    expect(shopApi.listProducts).toHaveBeenCalledExactlyOnceWith({
      category_id: "category",
      limit: "100",
      offset: "0",
    });
    expect(currentProducts).toEqual([latest]);
    expect(toast.info).toHaveBeenCalledWith("商品清單已更新，請重新排序。");
  });
});
