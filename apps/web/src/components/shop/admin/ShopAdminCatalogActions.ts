import type { Dispatch, SetStateAction } from "react";
import { apiErrorMessage, shopApi } from "@/lib/api";
import { ApiError } from "@/lib/api-helpers";
import type { ProductCategoryOut, ProductOut, ProductSeriesOut } from "@/lib/types";
import { toast } from "sonner";

export async function listAllProducts(params: Record<string, string>): Promise<ProductOut[]> {
  const rows: ProductOut[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await shopApi.listProducts({ ...params, limit: "100", offset: String(offset) });
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

export function createClearAllOrdersAction({
  setClearingOrders,
  setClearOrdersOpen,
  refreshStats,
}: {
  setClearingOrders: Dispatch<SetStateAction<boolean>>;
  setClearOrdersOpen: Dispatch<SetStateAction<boolean>>;
  refreshStats: () => void;
}) {
  return async () => {
    setClearingOrders(true);
    try {
      const result = await shopApi.clearAllOrders();
      setClearOrdersOpen(false);
      refreshStats();
      if (result.deleted_order_count > 0) {
        toast.success(`已清除 ${result.deleted_order_count} 筆訂單，並回補庫存與優惠使用次數`);
      } else {
        toast.info("目前沒有商品訂單資料");
      }
    } catch (error) {
      toast.error(apiErrorMessage(error, "清除商品訂購資料失敗"));
    } finally {
      setClearingOrders(false);
    }
  };
}

type ShopAdminCatalogActionsParams = {
  cat: ProductCategoryOut | null;
  categories: ProductCategoryOut[];
  setCategories: Dispatch<SetStateAction<ProductCategoryOut[]>>;
  seriesList: ProductSeriesOut[];
  setSeriesList: Dispatch<SetStateAction<ProductSeriesOut[]>>;
  directProducts: ProductOut[];
  setDirectProducts: Dispatch<SetStateAction<ProductOut[]>>;
  products: ProductOut[];
  setProducts: Dispatch<SetStateAction<ProductOut[]>>;
  setOrderSaving: Dispatch<SetStateAction<boolean>>;
};

export function createShopAdminCatalogActions({
  cat,
  categories,
  setCategories,
  seriesList,
  setSeriesList,
  directProducts,
  setDirectProducts,
  products,
  setProducts,
  setOrderSaving,
}: ShopAdminCatalogActionsParams) {
  return {
    saveCategoryOrder: async (ordered: ProductCategoryOut[]) => {
      const previous = categories;
      setCategories(ordered);
      setOrderSaving(true);
      try {
        await shopApi.reorderCategories(ordered.map((category) => category.id));
        toast.success("主題順序已儲存");
      } catch (error) {
        setCategories(previous);
        toast.error(apiErrorMessage(error, "無法儲存主題順序，已還原畫面。"));
      } finally {
        setOrderSaving(false);
      }
    },
    saveSeriesOrder: async (ordered: ProductSeriesOut[]) => {
      if (!cat) return;
      const previous = seriesList;
      setSeriesList(ordered);
      setOrderSaving(true);
      try {
        await shopApi.reorderSeries(cat.id, ordered.map((item) => item.id));
        toast.success("系列順序已儲存");
      } catch (error) {
        setSeriesList(previous);
        toast.error(apiErrorMessage(error, "無法儲存系列順序，已還原畫面。"));
      } finally {
        setOrderSaving(false);
      }
    },
    saveProductOrder: async (
      parentType: "category" | "series",
      parentId: string,
      ordered: ProductOut[],
    ) => {
      const previous = parentType === "category" ? directProducts : products;
      if (parentType === "category") setDirectProducts(ordered);
      else setProducts(ordered);
      setOrderSaving(true);
      try {
        await shopApi.reorderProducts({
          parent_type: parentType,
          parent_id: parentId,
          product_ids: ordered.map((item) => item.id),
        });
        toast.success("商品順序已儲存");
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          try {
            const current = await listAllProducts(
              parentType === "category"
                ? { category_id: parentId }
                : { series_id: parentId },
            );
            const refreshed = parentType === "category"
              ? current.filter(
                (item) => item.series_id === null || item.series_id === undefined,
              )
              : current;
            if (parentType === "category") setDirectProducts(refreshed);
            else setProducts(refreshed);
            toast.info("商品清單已更新，請重新排序。");
          } catch (refreshError) {
            if (parentType === "category") setDirectProducts(previous);
            else setProducts(previous);
            toast.error(
              apiErrorMessage(refreshError, "商品清單已變動，請重新載入後再排序。"),
            );
          }
        } else {
          if (parentType === "category") setDirectProducts(previous);
          else setProducts(previous);
          toast.error(apiErrorMessage(error, "無法儲存商品順序，已還原畫面。"));
        }
      } finally {
        setOrderSaving(false);
      }
    },
  };
}
