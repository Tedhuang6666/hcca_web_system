"""預算項目與商品訂單分類的關聯操作。"""

from __future__ import annotations

import uuid

from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.finance import FinanceBudgetNode, FinanceBudgetOrderCategory
from api.models.shop import ProductCategory
from api.models.user import User
from api.schemas.finance import (
    BudgetNodeOrderCategoryMapOut,
    BudgetOrderCategoryLinksOut,
    BudgetOrderCategoryOptionOut,
)
from api.services import audit as audit_svc


class OrderCategoryMappingError(Exception):
    """保存預算項目商品分類對應時的領域錯誤。"""

    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


async def get_order_category_links(
    db: AsyncSession, budget_id: uuid.UUID
) -> BudgetOrderCategoryLinksOut:
    mapping_rows = (
        await db.execute(
            select(
                FinanceBudgetOrderCategory.node_id, FinanceBudgetOrderCategory.product_category_id
            )
            .where(FinanceBudgetOrderCategory.budget_id == budget_id)
            .order_by(
                FinanceBudgetOrderCategory.node_id, FinanceBudgetOrderCategory.product_category_id
            )
        )
    ).all()
    mapped_category_ids = {category_id for _, category_id in mapping_rows}
    category_rows = (
        await db.execute(
            select(ProductCategory.id, ProductCategory.name, ProductCategory.is_active)
            .where(
                or_(
                    ProductCategory.is_active.is_(True),
                    ProductCategory.id.in_(mapped_category_ids),
                )
            )
            .order_by(ProductCategory.sort_order, ProductCategory.created_at, ProductCategory.id)
        )
    ).all()
    category_ids_by_node: dict[uuid.UUID, list[uuid.UUID]] = {}
    for node_id, category_id in mapping_rows:
        category_ids_by_node.setdefault(node_id, []).append(category_id)
    return BudgetOrderCategoryLinksOut(
        categories=[
            BudgetOrderCategoryOptionOut(id=category_id, name=name, is_active=is_active)
            for category_id, name, is_active in category_rows
        ],
        mappings=[
            BudgetNodeOrderCategoryMapOut(node_id=node_id, category_ids=category_ids)
            for node_id, category_ids in category_ids_by_node.items()
        ],
    )


async def update_order_category_links(
    db: AsyncSession,
    *,
    budget_id: uuid.UUID,
    node_id: uuid.UUID,
    category_ids: list[uuid.UUID],
    user: User,
) -> BudgetNodeOrderCategoryMapOut:
    node_exists = await db.scalar(
        select(FinanceBudgetNode.id).where(
            FinanceBudgetNode.id == node_id,
            FinanceBudgetNode.budget_id == budget_id,
        )
    )
    if not node_exists:
        raise OrderCategoryMappingError(404, "預算項目不存在")
    if len(set(category_ids)) != len(category_ids):
        raise OrderCategoryMappingError(422, "商品分類不可重複")

    if category_ids:
        existing_categories = set(
            (
                await db.scalars(
                    select(ProductCategory.id).where(ProductCategory.id.in_(category_ids))
                )
            ).all()
        )
        if existing_categories != set(category_ids):
            raise OrderCategoryMappingError(422, "部分商品分類不存在")
        conflicts = await db.scalar(
            select(FinanceBudgetOrderCategory.id)
            .where(
                FinanceBudgetOrderCategory.budget_id == budget_id,
                FinanceBudgetOrderCategory.node_id != node_id,
                FinanceBudgetOrderCategory.product_category_id.in_(category_ids),
            )
            .limit(1)
        )
        if conflicts:
            raise OrderCategoryMappingError(409, "商品分類已對應到此預算的其他項目")

    await db.execute(
        delete(FinanceBudgetOrderCategory).where(
            FinanceBudgetOrderCategory.budget_id == budget_id,
            FinanceBudgetOrderCategory.node_id == node_id,
        )
    )
    db.add_all(
        FinanceBudgetOrderCategory(
            budget_id=budget_id,
            node_id=node_id,
            product_category_id=category_id,
        )
        for category_id in category_ids
    )
    try:
        await db.flush()
    except IntegrityError as exc:
        await db.rollback()
        raise OrderCategoryMappingError(409, "商品分類對應已更新，請重新載入後再試") from exc

    await audit_svc.record(
        db,
        entity_type="finance_budget_order_categories",
        entity_id=str(budget_id),
        action="finance.budget_order_categories_update",
        actor_id=str(user.id),
        actor_email=user.email,
        meta={"node_id": str(node_id), "category_ids": [str(item) for item in category_ids]},
        summary=f"更新預算項目訂單分類對應：{node_id}",
    )
    return BudgetNodeOrderCategoryMapOut(node_id=node_id, category_ids=category_ids)
