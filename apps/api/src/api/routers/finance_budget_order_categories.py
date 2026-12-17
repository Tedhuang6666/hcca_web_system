"""預算項目與商品訂單分類的 API。"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException

from api.core.permission_codes import PermissionCode
from api.routers.finance_common import (
    CurrentUser,
    DbDep,
    require_budget_permission,
)
from api.schemas.finance import (
    BudgetNodeOrderCategoryMapOut,
    BudgetOrderCategoryLinksOut,
    BudgetOrderCategoryMapUpdate,
)
from api.services.finance_budget_order_categories import (
    OrderCategoryMappingError,
    get_order_category_links,
    update_order_category_links,
)

router = APIRouter()


@router.get(
    "/budgets/{budget_id}/order-category-links",
    response_model=BudgetOrderCategoryLinksOut,
    dependencies=[Depends(require_budget_permission(PermissionCode.FINANCE_VIEW))],
)
async def get_budget_order_category_links(
    budget_id: uuid.UUID, db: DbDep, _: CurrentUser
) -> BudgetOrderCategoryLinksOut:
    return await get_order_category_links(db, budget_id)


@router.put(
    "/budgets/{budget_id}/nodes/{node_id}/order-categories",
    response_model=BudgetNodeOrderCategoryMapOut,
    dependencies=[Depends(require_budget_permission(PermissionCode.FINANCE_BUDGET))],
)
async def update_budget_node_order_categories(
    budget_id: uuid.UUID,
    node_id: uuid.UUID,
    body: BudgetOrderCategoryMapUpdate,
    db: DbDep,
    user: CurrentUser,
) -> BudgetNodeOrderCategoryMapOut:
    try:
        return await update_order_category_links(
            db,
            budget_id=budget_id,
            node_id=node_id,
            category_ids=body.category_ids,
            user=user,
        )
    except OrderCategoryMappingError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
