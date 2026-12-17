import { shopApi } from "@/lib/api";
import type {
  ProductOut,
  ShopDiscountType,
  ShopPromotionOut,
} from "@/lib/types";

export type PromotionForm = {
  target_category_ids: string[];
  name: string;
  target_identifiers: string;
  target_product_ids: string[];
  product_prices: Record<string, string>;
  code: string;
  discount_type: ShopDiscountType | "gift" | "category_free";
  discount_value: string;
  gift_quantity: string;
  min_order_price: string;
  min_quantity: string;
  max_uses: string;
  description: string;
  is_public: boolean;
};

export const emptyPromotionForm: PromotionForm = {
  target_category_ids: [],
  name: "",
  target_identifiers: "",
  target_product_ids: [],
  product_prices: {},
  code: "",
  discount_type: "percentage",
  discount_value: "10",
  gift_quantity: "1",
  min_order_price: "0",
  min_quantity: "1",
  max_uses: "",
  description: "",
  is_public: true,
};

export const PRODUCT_STATUS_LABEL: Record<ProductOut["status"], string> = {
  draft: "尚未上架",
  testing: "測試中",
  active: "上架中",
  sold_out: "售罄",
  cancelled: "已下架",
};

export async function listAllPromotionProducts(): Promise<ProductOut[]> {
  const products: ProductOut[] = [];
  let offset = 0;
  while (true) {
    const page = await shopApi.listProducts({ limit: "100", offset: String(offset) });
    products.push(...page);
    if (page.length < 100) return products;
    offset += page.length;
  }
}

export function isCategoryFreePromotion(promotion: ShopPromotionOut): boolean {
  return promotion.discount_type === "percentage" && promotion.discount_value === 100
    && (promotion.target_products?.length ?? 0) === 0
    && (promotion.target_category_ids?.length ?? 0) > 0
    && (promotion.target_users?.length ?? 0) > 0
    && promotion.code === null && promotion.max_uses === null
    && promotion.min_order_price === 0 && promotion.min_quantity === 1;
}
