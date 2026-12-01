from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy.exc import OperationalError

from api.core import database
from api.core.celery_app import celery_app
from api.models.site import PublicLink
from api.services import site as site_service
from api.services.site import sync_scheduled_link_statuses
from api.services.site_tasks import sync_public_link_schedules


def test_public_link_schedule_task_is_loaded_and_runs_every_15_seconds() -> None:
    task_name = "api.services.site_tasks.sync_public_link_schedules"
    schedule = celery_app.conf.beat_schedule["sync-public-link-schedules-every-15s"]

    assert "api.services.site_tasks" in celery_app.conf.include
    assert schedule["task"] == task_name
    assert schedule["schedule"] == 15.0


@pytest.mark.parametrize(
    "error",
    [
        OperationalError("SELECT 1", {}, OSError("database unavailable")),
        OSError("database unavailable"),
    ],
)
def test_public_link_schedule_task_rolls_back_and_retries_database_errors(
    monkeypatch: pytest.MonkeyPatch, error: Exception
) -> None:
    class Session:
        rolled_back = False

        async def rollback(self) -> None:
            self.rolled_back = True

    session = Session()
    retries: list[tuple[Exception, int]] = []

    @asynccontextmanager
    async def task_session():
        yield session

    async def fail_sync(_session) -> None:
        raise error

    class RetryRequested(Exception):
        pass

    def retry(_task, *, exc: Exception, countdown: int) -> None:
        retries.append((exc, countdown))
        raise RetryRequested

    monkeypatch.setattr(database, "task_session", task_session)
    monkeypatch.setattr(site_service, "sync_scheduled_link_statuses", fail_sync)
    task = sync_public_link_schedules._get_current_object()
    monkeypatch.setattr(type(task), "retry", retry)

    with pytest.raises(RetryRequested):
        task.run()

    assert session.rolled_back
    assert retries == [(error, 15)]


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
