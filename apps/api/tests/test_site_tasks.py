from datetime import UTC, datetime, timedelta

from api.core.celery_app import celery_app
from api.models.site import PublicLink
from api.services.site import sync_scheduled_link_statuses


def test_public_link_schedule_task_is_loaded_and_runs_every_15_seconds() -> None:
    task_name = "api.services.site_tasks.sync_public_link_schedules"
    schedule = celery_app.conf.beat_schedule["sync-public-link-schedules-every-15s"]

    assert "api.services.site_tasks" in celery_app.conf.include
    assert schedule["task"] == task_name
    assert schedule["schedule"] == 15.0


async def test_sync_scheduled_link_statuses_updates_boundaries_and_preserves_manual_pause(
    db_session,
) -> None:
    now = datetime(2026, 12, 1, 12, 0, tzinfo=UTC)
    starts_now = PublicLink(
        title="開始時間已到",
        url="https://example.com/start",
        is_active=False,
        starts_at=now - timedelta(seconds=1),
        ends_at=now + timedelta(hours=1),
    )
    starts_later = PublicLink(
        title="尚未開始",
        url="https://example.com/future",
        is_active=True,
        starts_at=now + timedelta(minutes=1),
    )
    ended = PublicLink(
        title="已到停用時間",
        url="https://example.com/ended",
        is_active=True,
        ends_at=now,
    )
    paused = PublicLink(
        title="手動暫停",
        url="https://example.com/paused",
        is_active=False,
        schedule_paused_manually=True,
        starts_at=now - timedelta(minutes=1),
        ends_at=now + timedelta(hours=1),
    )
    manual = PublicLink(
        title="手動連結",
        url="https://example.com/manual",
        is_active=False,
    )
    db_session.add_all([starts_now, starts_later, ended, paused, manual])
    await db_session.flush()

    changed = await sync_scheduled_link_statuses(db_session, now=now)

    assert changed == 3
    for link in (starts_now, starts_later, ended, paused, manual):
        await db_session.refresh(link)
    assert starts_now.is_active is True
    assert starts_later.is_active is False
    assert ended.is_active is False
    assert paused.is_active is False
    assert manual.is_active is False
    assert await sync_scheduled_link_statuses(db_session, now=now) == 0
