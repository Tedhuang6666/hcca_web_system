from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.notification import Notification
from api.models.user import User
from api.services.outbox import _fan_out_admin_notification


async def test_admin_notification_fanout_batches_all_superusers(
    db_session: AsyncSession,
) -> None:
    users = [
        User(
            id=uuid.uuid4(),
            email=f"fanout-{uuid.uuid4().hex}@example.test",
            display_name="系統管理員",
            is_active=True,
            is_superuser=True,
        )
        for _ in range(501)
    ]
    regular_user = User(
        id=uuid.uuid4(),
        email=f"fanout-member-{uuid.uuid4().hex}@example.test",
        display_name="一般使用者",
        is_active=True,
        is_superuser=False,
    )
    db_session.add_all([*users, regular_user])
    await db_session.flush()

    await _fan_out_admin_notification(
        db_session,
        {"title": "模組恢復", "body": "服務已恢復", "link": "/admin"},
    )

    notified_user_ids = set(
        (
            await db_session.scalars(
                select(Notification.user_id).where(
                    Notification.user_id.in_([user.id for user in users] + [regular_user.id])
                )
            )
        ).all()
    )
    assert notified_user_ids == {user.id for user in users}
