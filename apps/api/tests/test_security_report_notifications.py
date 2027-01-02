"""網站回報通知摘要與冷卻視窗測試。"""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from api.services import notification
from api.services.notification_tasks import (
    _build_batch_message,
    _NotificationEmailBatch,
    _NotificationEmailItem,
    notification_email_batch_delay_seconds,
)


def test_security_report_email_batch_uses_fifteen_minute_cooldown() -> None:
    assert notification_email_batch_delay_seconds("security_report") == 15 * 60
    assert notification_email_batch_delay_seconds("petition_updated") == 5 * 60


@pytest.mark.asyncio
async def test_security_report_email_delivery_is_scheduled_after_cooldown(monkeypatch) -> None:
    user_id = uuid.uuid4()
    row = SimpleNamespace(user_id=user_id, type="security_report", email_queued_at=None)
    user = SimpleNamespace(
        id=user_id,
        is_active=True,
        email="it@school.edu",
        notification_preferences={
            "security_report": {"inapp": True, "email": True, "line": False, "discord": False},
            "__digest_frequency": "off",
        },
    )
    db = SimpleNamespace(get=AsyncMock(side_effect=[row, user]))
    schedule = Mock()
    monkeypatch.setattr(notification.send_notification_email_batch, "apply_async", schedule)

    await notification.deliver_notification(
        db, "notification.email_batch", {"notification_id": str(uuid.uuid4())}
    )

    schedule.assert_called_once_with(args=[str(user_id), "security_report"], countdown=900)


def test_security_report_email_batch_builds_a_bounded_summary() -> None:
    batch = _NotificationEmailBatch(
        user_id=uuid.uuid4(),
        email="it@school.edu",
        name="資訊幹部",
        notification_type="security_report",
        notification_ids=tuple(uuid.uuid4() for _ in range(24)),
        items=tuple(
            _NotificationEmailItem(f"網站回報 {index}", f"SR-20270102-{index:08}", None)
            for index in range(24)
        ),
    )

    subject, context = _build_batch_message(batch)

    assert subject == "【網站回報】24 則通知"
    assert "網站回報 19" in context["body_text"]
    assert "網站回報 20" not in context["body_text"]
    assert "另有 4 筆回報" in context["body_text"]
