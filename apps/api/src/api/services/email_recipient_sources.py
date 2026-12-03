"""Build email recipient rows from existing, permission-scoped module data."""

from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any, Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from api.models.merchandise_submission import (
    MerchandiseSubmissionItem,
    MerchandiseSubmissionStatus,
)
from api.models.org import Org, Position, UserPosition
from api.models.shop import OrderStatus, ShopPromotion
from api.models.survey import SurveyAnswer
from api.models.user import User
from api.services import merchandise_submission as submission_svc
from api.services import school_class as class_svc
from api.services import shop as shop_svc
from api.services import survey as survey_svc
from api.services.permission import local_today

EmailRecipientSourceKind = Literal[
    "survey_responses",
    "unpaid_orders",
    "class_representatives",
    "position_holders",
    "merchandise_winners",
    "promotion_targets",
]


def _answer_text(answer: SurveyAnswer | None) -> str:
    if answer is None:
        return ""
    if answer.answer_text is not None:
        return answer.answer_text
    value: Any = answer.answer_json
    if isinstance(value, list):
        return "、".join(str(item) for item in value if item is not None)
    if isinstance(value, dict):
        return "；".join(f"{key}：{item}" for key, item in value.items() if item is not None)
    return "" if value is None else str(value)


def _page(rows: list[dict[str, object]], *, limit: int, offset: int) -> list[dict[str, object]]:
    return rows[offset : offset + limit]


def _money(amount: int) -> str:
    return f"NT${amount:,}"


_EMAIL_PATTERN = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


async def _survey_recipients(
    session: AsyncSession,
    *,
    survey_id: uuid.UUID,
    question_ids: list[uuid.UUID],
    question_keys: list[str],
    question_ranks: list[str],
    filter_question_id: uuid.UUID | None,
    filter_value: str | None,
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    survey = await survey_svc.get_survey(session, survey_id)
    if survey is None:
        raise LookupError("找不到此問卷")

    questions_by_id = {question.id: question for question in survey.questions}
    selected_ids = set(question_ids)
    if not selected_ids.issubset(questions_by_id):
        raise ValueError("選取的變數題目不屬於此問卷")
    if question_keys and len(question_keys) != len(question_ids):
        raise ValueError("問卷題目與變數名稱數量不一致")
    if question_ranks and len(question_ranks) != len(question_ids):
        raise ValueError("問卷題目與順位數量不一致")
    for rank_text in question_ranks:
        if rank_text and (not rank_text.isdigit() or int(rank_text) < 1):
            raise ValueError("問卷順位必須是正整數")
    if filter_question_id is not None and filter_question_id not in questions_by_id:
        raise ValueError("篩選題目不屬於此問卷")

    responses = []
    response_offset = 0
    response_page_size = 1000
    while True:
        page = await survey_svc.list_responses(
            session, survey, limit=response_page_size, offset=response_offset
        )
        responses.extend(page)
        if len(page) < response_page_size:
            break
        response_offset += len(page)

    rows: list[dict[str, object]] = []
    seen_identities: set[str] = set()
    normalized_filter = filter_value.strip().casefold() if filter_value else None
    for response in responses:
        answers_by_question = {answer.question_id: answer for answer in response.answers}
        if filter_question_id is not None and normalized_filter is not None:
            filter_answer = answers_by_question.get(filter_question_id)
            raw_options = filter_answer.answer_json if filter_answer is not None else None
            filter_values = (
                {str(value).strip().casefold() for value in raw_options if value is not None}
                if isinstance(raw_options, list)
                else set()
            )
            filter_text = filter_answer.answer_text if filter_answer is not None else None
            if filter_text:
                filter_values.add(filter_text.strip().casefold())
            if normalized_filter not in filter_values:
                continue

        email: str | None = None
        identity = f"user:{response.respondent_id}" if response.respondent_id else ""
        if not response.respondent_id:
            email = (response.respondent_email or "").strip()
            if not email and response.respondent is not None:
                email = (response.respondent.email or "").strip()
            if not email:
                for question in survey.questions:
                    if question.validation_rule != "email":
                        continue
                    candidate = _answer_text(answers_by_question.get(question.id)).strip()
                    if _EMAIL_PATTERN.fullmatch(candidate):
                        email = candidate
                        break
            if email and not _EMAIL_PATTERN.fullmatch(email):
                email = None
            identity = f"email:{email.casefold()}" if email else ""
        if not identity or identity in seen_identities:
            continue
        seen_identities.add(identity)

        variables: dict[str, str] = {}
        for index, question_id in enumerate(question_ids):
            question = questions_by_id[question_id]
            key = (
                question_keys[index].strip() or question.question_text
                if question_keys
                else question.question_text
            )
            rank_text = question_ranks[index] if question_ranks else ""
            answer = answers_by_question.get(question_id)
            if rank_text:
                rank = int(rank_text)
                answer_value = answer.answer_json if answer is not None else None
                if not isinstance(answer_value, list) or rank > len(answer_value):
                    value = ""
                else:
                    value = str(answer_value[rank - 1])
            else:
                value = _answer_text(answer)
            variables[key] = value
        rows.append(
            {
                "user_id": response.respondent_id,
                "email": email if response.respondent_id is None else None,
                "name": response.respondent.display_name
                if response.respondent is not None
                else None,
                "variables": variables,
            }
        )

    return _page(rows, limit=limit, offset=offset)


async def _unpaid_order_recipients(
    session: AsyncSession,
    *,
    category_id: uuid.UUID | None,
    promotion_id: uuid.UUID | None,
    grade: int | None,
    class_id: uuid.UUID | None,
    product_id: uuid.UUID | None,
    search: str | None,
    status: OrderStatus | None,
    date_from: datetime | None,
    date_to: datetime | None,
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    if status not in (None, OrderStatus.PENDING, OrderStatus.CONFIRMED):
        raise ValueError("取消或退款訂單不適用繳款提醒")

    grouped: dict[uuid.UUID, dict[str, object]] = {}
    order_offset = 0
    page_size = 500
    while True:
        orders = await shop_svc.list_orders(
            session,
            category_id=category_id,
            product_id=product_id,
            grade=grade,
            class_ids=[class_id] if class_id else None,
            search=search,
            status=status,
            is_paid=False,
            is_class_collected=False,
            date_from=date_from,
            date_to=date_to,
            limit=page_size,
            offset=order_offset,
        )
        for order in orders:
            if (
                order.user_id is None
                or order.user is None
                or order.assistance_scope == "sheet_import"
                or order.test_product_id is not None
                or order.is_paid
                or order.is_class_collected
                or order.total_price <= 0
                or order.status not in (OrderStatus.PENDING, OrderStatus.CONFIRMED)
            ):
                continue
            if (
                promotion_id is not None
                and order.promotion_id != promotion_id
                and not any(row.promotion_id == promotion_id for row in order.applied_promotions)
            ):
                continue

            recipient = grouped.setdefault(
                order.user_id,
                {
                    "user_id": order.user_id,
                    "email": order.user.email,
                    "name": order.user.display_name or "同學",
                    "amount": 0,
                    "order_count": 0,
                    "details": [],
                },
            )
            recipient["amount"] = int(recipient["amount"]) + order.total_price
            recipient["order_count"] = int(recipient["order_count"]) + 1
            details = recipient["details"]
            if isinstance(details, list):
                category_name = order.category.name if order.category else "商品訂單"
                details.append(
                    f"{order.serial_number}（{category_name}，{_money(order.total_price)}）"
                )
        if len(orders) < page_size:
            break
        order_offset += len(orders)

    rows: list[dict[str, object]] = []
    for recipient in grouped.values():
        details = recipient["details"]
        rows.append(
            {
                "user_id": recipient["user_id"],
                "email": recipient["email"],
                "name": recipient["name"],
                "variables": {
                    "order_details": "；".join(details) if isinstance(details, list) else "",
                    "unpaid_total": _money(int(recipient["amount"])),
                    "order_count": str(recipient["order_count"]),
                },
            }
        )
    rows.sort(key=lambda row: (str(row.get("name") or ""), str(row.get("user_id") or "")))
    return _page(rows, limit=limit, offset=offset)


async def _class_representative_recipients(
    session: AsyncSession,
    *,
    category_id: uuid.UUID | None,
    grade: int | None,
    class_id: uuid.UUID | None,
    product_id: uuid.UUID | None,
    status: OrderStatus | None,
    date_from: datetime | None,
    date_to: datetime | None,
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    summary = await shop_svc.order_summary(
        session,
        group_by="class",
        category_id=category_id,
        grade=grade,
        class_id=class_id,
        product_id=product_id,
        status=status,
        is_paid=False,
        date_from=date_from,
        date_to=date_to,
    )
    unpaid_by_class = {
        row.key: row for row in summary.rows if row.key != "none" and row.unpaid_amount > 0
    }
    targets = await class_svc.list_class_representative_recipients(session)
    target_user_ids = {
        target["user_id"] for target in targets if isinstance(target.get("user_id"), uuid.UUID)
    }
    users = (
        list((await session.scalars(select(User).where(User.id.in_(target_user_ids)))).all())
        if target_user_ids
        else []
    )
    users_by_id = {user.id: user for user in users}

    grouped: dict[uuid.UUID, dict[str, object]] = {}
    for target in targets:
        target_user_id = target.get("user_id")
        class_id_value = target.get("class_id")
        if not isinstance(target_user_id, uuid.UUID) or not isinstance(class_id_value, uuid.UUID):
            continue
        unpaid_class = unpaid_by_class.get(str(class_id_value))
        if unpaid_class is None:
            continue
        user = users_by_id.get(target_user_id)
        recipient = grouped.setdefault(
            target_user_id,
            {
                "user_id": target_user_id,
                "email": user.email if user else None,
                "name": target.get("user_name") or "班代",
                "total": 0,
                "details": [],
                "class_ids": set(),
            },
        )
        class_ids = recipient["class_ids"]
        if not isinstance(class_ids, set) or class_id_value in class_ids:
            continue
        class_ids.add(class_id_value)
        recipient["total"] = int(recipient["total"]) + unpaid_class.unpaid_amount
        details = recipient["details"]
        if isinstance(details, list):
            details.append(
                f"{unpaid_class.label}：{_money(unpaid_class.unpaid_amount)}"
                f"（{unpaid_class.order_count} 筆）"
            )

    rows: list[dict[str, object]] = []
    for recipient in grouped.values():
        details = recipient["details"]
        class_ids = recipient["class_ids"]
        rows.append(
            {
                "user_id": recipient["user_id"],
                "email": recipient["email"],
                "name": recipient["name"],
                "variables": {
                    "class_details": "；".join(details) if isinstance(details, list) else "",
                    "unpaid_total": _money(int(recipient["total"])),
                    "class_count": str(len(class_ids)) if isinstance(class_ids, set) else "0",
                },
            }
        )
    rows.sort(key=lambda row: (str(row.get("name") or ""), str(row.get("user_id") or "")))
    return _page(rows, limit=limit, offset=offset)


async def _position_holder_recipients(
    session: AsyncSession,
    *,
    org_id: uuid.UUID,
    position_ids: list[uuid.UUID],
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    org = await session.get(Org, org_id)
    if org is None:
        raise LookupError("找不到此組織")

    positions_query = select(Position).where(Position.org_id == org_id)
    if position_ids:
        positions_query = positions_query.where(Position.id.in_(set(position_ids)))
    positions = list((await session.scalars(positions_query.order_by(Position.name))).all())
    if position_ids and {position.id for position in positions} != set(position_ids):
        raise LookupError("部分職位不屬於此組織")
    if not positions:
        return []

    today = local_today()
    result = await session.execute(
        select(UserPosition, User, Position)
        .join(User, User.id == UserPosition.user_id)
        .join(Position, Position.id == UserPosition.position_id)
        .where(
            Position.id.in_({position.id for position in positions}),
            UserPosition.start_date <= today,
            (UserPosition.end_date.is_(None)) | (UserPosition.end_date >= today),
            User.is_active.is_(True),
        )
        .order_by(User.display_name, Position.name)
    )
    grouped: dict[uuid.UUID, dict[str, object]] = {}
    for _, user, position in result.all():
        recipient = grouped.setdefault(
            user.id,
            {
                "user_id": user.id,
                "email": user.email,
                "name": user.display_name,
                "positions": set(),
            },
        )
        recipient_positions = recipient["positions"]
        if isinstance(recipient_positions, set):
            recipient_positions.add(position.name)

    rows = [
        {
            "user_id": recipient["user_id"],
            "email": recipient["email"],
            "name": recipient["name"],
            "variables": {
                "職位": "、".join(sorted(recipient["positions"]))
                if isinstance(recipient["positions"], set)
                else "",
                "部門": org.name,
            },
        }
        for recipient in grouped.values()
    ]
    return _page(rows, limit=limit, offset=offset)


async def _merchandise_winner_recipients(
    session: AsyncSession,
    *,
    item_id: uuid.UUID | None,
    search: str | None,
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    if item_id is not None and await session.get(MerchandiseSubmissionItem, item_id) is None:
        raise LookupError("找不到投稿品項")
    submissions = await submission_svc.list_submissions(
        session, status=MerchandiseSubmissionStatus.APPROVED
    )
    grouped: dict[uuid.UUID, dict[str, object]] = {}
    normalized_search = search.strip().casefold() if search else ""
    for submission in submissions:
        if (item_id is not None and submission.item_id != item_id) or not submission.user.is_active:
            continue
        if normalized_search and not any(
            normalized_search in value.casefold()
            for value in (
                submission.user.display_name or "",
                submission.user.email or "",
                submission.user.student_id or "",
            )
        ):
            continue
        recipient = grouped.setdefault(
            submission.user.id,
            {
                "user_id": submission.user.id,
                "email": submission.user.email,
                "name": submission.user.display_name,
                "items": set(),
            },
        )
        item_names = recipient["items"]
        if isinstance(item_names, set):
            item_names.add(submission.item.name)
    rows = [
        {
            "user_id": recipient["user_id"],
            "email": recipient["email"],
            "name": recipient["name"],
            "variables": {
                "中選品項": "、".join(sorted(recipient["items"]))
                if isinstance(recipient["items"], set)
                else "",
                "投稿品項": "、".join(sorted(recipient["items"]))
                if isinstance(recipient["items"], set)
                else "",
            },
        }
        for recipient in grouped.values()
    ]
    rows.sort(key=lambda row: (str(row.get("name") or ""), str(row.get("user_id") or "")))
    return _page(rows, limit=limit, offset=offset)


async def _promotion_target_recipients(
    session: AsyncSession,
    *,
    promotion_id: uuid.UUID,
    limit: int,
    offset: int,
) -> list[dict[str, object]]:
    result = await session.execute(
        select(ShopPromotion)
        .where(ShopPromotion.id == promotion_id)
        .options(
            selectinload(ShopPromotion.target_user),
            selectinload(ShopPromotion.target_users),
            selectinload(ShopPromotion.student_id_targets),
        )
    )
    promotion = result.scalar_one_or_none()
    if promotion is None:
        raise LookupError("找不到此促銷")

    users_by_id = {user.id: user for user in promotion.target_users}
    if promotion.target_user is not None:
        users_by_id[promotion.target_user.id] = promotion.target_user
    student_ids = {target.student_id for target in promotion.student_id_targets}
    if student_ids:
        matched_users = await session.scalars(
            select(User).where(User.student_id.in_(student_ids), User.is_active.is_(True))
        )
        users_by_id.update({user.id: user for user in matched_users.all()})

    content = promotion.description.strip() if promotion.description else ""
    rows = [
        {
            "user_id": user.id,
            "email": user.email,
            "name": user.display_name,
            "variables": {
                "優惠名稱": promotion.name,
                "優惠內容": content or promotion.name,
            },
        }
        for user in users_by_id.values()
        if user.is_active
    ]
    rows.sort(key=lambda row: (str(row.get("name") or ""), str(row.get("user_id") or "")))
    return _page(rows, limit=limit, offset=offset)


async def list_recipient_source_rows(
    session: AsyncSession,
    *,
    kind: EmailRecipientSourceKind,
    survey_id: uuid.UUID | None = None,
    question_ids: list[uuid.UUID] | None = None,
    question_keys: list[str] | None = None,
    question_ranks: list[str] | None = None,
    filter_question_id: uuid.UUID | None = None,
    filter_value: str | None = None,
    category_id: uuid.UUID | None = None,
    promotion_id: uuid.UUID | None = None,
    grade: int | None = None,
    class_id: uuid.UUID | None = None,
    product_id: uuid.UUID | None = None,
    search: str | None = None,
    status: OrderStatus | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    org_id: uuid.UUID | None = None,
    position_ids: list[uuid.UUID] | None = None,
    item_id: uuid.UUID | None = None,
    limit: int = 1000,
    offset: int = 0,
) -> list[dict[str, object]]:
    """Return only the selected source rows in the compose screen's recipient format."""
    if kind == "survey_responses":
        if survey_id is None:
            raise ValueError("問卷名單需要指定 survey_id")
        return await _survey_recipients(
            session,
            survey_id=survey_id,
            question_ids=question_ids or [],
            question_keys=question_keys or [],
            question_ranks=question_ranks or [],
            filter_question_id=filter_question_id,
            filter_value=filter_value,
            limit=limit,
            offset=offset,
        )
    if kind == "unpaid_orders":
        return await _unpaid_order_recipients(
            session,
            category_id=category_id,
            promotion_id=promotion_id,
            grade=grade,
            class_id=class_id,
            product_id=product_id,
            search=search,
            status=status,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
    if kind == "class_representatives":
        if promotion_id is not None:
            raise ValueError("班代催款名單不支援促銷篩選")
        if status not in (None, OrderStatus.PENDING, OrderStatus.CONFIRMED):
            raise ValueError("取消或退款訂單不適用繳款提醒")
        return await _class_representative_recipients(
            session,
            category_id=category_id,
            grade=grade,
            class_id=class_id,
            product_id=product_id,
            status=status,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
    if kind == "position_holders":
        if org_id is None:
            raise ValueError("職位成員名單需要指定 org_id")
        return await _position_holder_recipients(
            session,
            org_id=org_id,
            position_ids=position_ids or [],
            limit=limit,
            offset=offset,
        )
    if kind == "merchandise_winners":
        return await _merchandise_winner_recipients(
            session, item_id=item_id, search=search, limit=limit, offset=offset
        )
    if kind == "promotion_targets":
        if promotion_id is None:
            raise ValueError("促銷對象名單需要指定 promotion_id")
        return await _promotion_target_recipients(
            session, promotion_id=promotion_id, limit=limit, offset=offset
        )
    raise ValueError("不支援的名單來源")
