import { confirmAction } from "@/components/ui/ConfirmDialog";

export const confirmCategoryDeletion = (name: string) =>
  confirmAction({
    title: `確定刪除商品分類「${name}」？分類下必須沒有系列或商品才能刪除。`,
    description: "分類只會在沒有系列或商品時刪除。",
    danger: true,
  });

export const confirmSeriesDeletion = (name: string) =>
  confirmAction({
    title: `確定刪除系列「${name}」？系列下必須沒有商品才能刪除。`,
    description: "系列只會在沒有商品時刪除。",
    danger: true,
  });

export const confirmProductDeletion = (name: string) =>
  confirmAction({
    title: `確定刪除商品「${name}」？已有訂單紀錄的商品無法刪除。`,
    description: "刪除後商品將從商店移除，無法復原。",
    danger: true,
  });
