"""依模組查詢寄信收件名單。"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.database import get_db
from api.core.permission_codes import PermissionCode
from api.dependencies.permissions import require_any
from api.models.shop import OrderStatus
from api.models.user import User
from api.schemas.email_platform import EmailRecipientVariableInput
from api.services.email_recipient_sources import (
    EmailRecipientSourceKind,
    list_recipient_source_rows,
)
from api.services.permission import get_user_permission_codes, get_user_permission_codes_for_org

router = APIRouter()

DbDep = Annotated[AsyncSession, Depends(get_db)]
EmailUser = Annotated[
    User,
    Depends(
        require_any(
            PermissionCode.EMAIL_SEND,
            PermissionCode.EMAIL_SEND_BULK,
            PermissionCode.ADMIN_ALL,
        )
    ),
]


async def _require_recipient_source_access(
    session: AsyncSession,
    user: User,
    kind: EmailRecipientSourceKind,
    *,
    org_id: uuid.UUID | None,
) -> None:
    if user.is_superuser:
        return
    codes = await get_user_permission_codes(session, user.id)
    if PermissionCode.ADMIN_ALL in codes:
        return

    if kind == "survey_responses":
        allowed = {PermissionCode.SURVEY_MANAGE}
    elif kind in {"unpaid_orders", "class_representatives"}:
        allowed = {
            PermissionCode.SHOP_MANAGE,
            PermissionCode.SHOP_MANAGE_ORDERS,
            PermissionCode.SHOP_VIEW_ALL,
            PermissionCode.FINANCE_VIEW,
        }
    elif kind == "position_holders":
        if org_id is None:
            raise HTTPException(status_code=422, detail="職位成員名單需要指定 org_id")
        org_codes = await get_user_permission_codes_for_org(session, user.id, org_id)
        if not org_codes.intersection(
            {PermissionCode.ORG_VIEW_MEMBERS, PermissionCode.ORG_MANAGE_POSITIONS}
        ):
            raise HTTPException(status_code=403, detail="需要此組織的成員檢視權限")
        return
    elif kind == "merchandise_winners":
        allowed = {
            PermissionCode.MERCHANDISE_SUBMISSION_VIEW,
            PermissionCode.MERCHANDISE_SUBMISSION_REVIEW,
            PermissionCode.MERCHANDISE_SUBMISSION_MANAGE,
            PermissionCode.SHOP_MANAGE,
        }
    elif kind == "promotion_targets":
        allowed = {PermissionCode.SHOP_MANAGE}
    else:
        allowed = set()

    if not allowed.intersection(codes):
        detail = "需要來源模組的檢視權限"
        if kind == "survey_responses":
            detail = "需要權限：survey:manage"
        raise HTTPException(status_code=403, detail=detail)


@router.get(
    "/recipient-sources/{kind}",
    response_model=list[EmailRecipientVariableInput],
    summary="依來源模組取得可帶入信件草稿的名單",
)
async def list_email_recipient_sources(
    kind: EmailRecipientSourceKind,
    session: DbDep,
    user: EmailUser,
    survey_id: uuid.UUID | None = Query(None),
    question_ids: list[uuid.UUID] = Query(default=[]),
    question_keys: list[str] = Query(default=[]),
    question_ranks: list[str] = Query(default=[]),
    filter_question_id: uuid.UUID | None = Query(None),
    filter_value: str | None = Query(None, max_length=500),
    category_id: uuid.UUID | None = Query(None),
    promotion_id: uuid.UUID | None = Query(None),
    grade: int | None = Query(None, ge=1, le=12),
    class_id: uuid.UUID | None = Query(None),
    product_id: uuid.UUID | None = Query(None),
    search: str | None = Query(None, max_length=100),
    status_filter: OrderStatus | None = Query(None, alias="status"),
    date_from: datetime | None = Query(None),
    date_to: datetime | None = Query(None),
    org_id: uuid.UUID | None = Query(None),
    position_ids: list[uuid.UUID] = Query(default=[]),
    item_id: uuid.UUID | None = Query(None),
    limit: int = Query(1000, ge=1, le=1000),
    offset: int = Query(0, ge=0),
) -> list[EmailRecipientVariableInput]:
    await _require_recipient_source_access(session, user, kind, org_id=org_id)
    try:
        rows = await list_recipient_source_rows(
            session,
            kind=kind,
            survey_id=survey_id,
            question_ids=question_ids,
            question_keys=question_keys,
            question_ranks=question_ranks,
            filter_question_id=filter_question_id,
            filter_value=filter_value,
            category_id=category_id,
            promotion_id=promotion_id,
            grade=grade,
            class_id=class_id,
            product_id=product_id,
            search=search,
            status=status_filter,
            date_from=date_from,
            date_to=date_to,
            org_id=org_id,
            position_ids=position_ids,
            item_id=item_id,
            limit=limit,
            offset=offset,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return [EmailRecipientVariableInput.model_validate(row) for row in rows]
