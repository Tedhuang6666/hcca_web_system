"""公開網站排程 Celery 任務。"""

from __future__ import annotations

import asyncio

from api.core.celery_app import celery_app


@celery_app.task(
    name="api.services.site_tasks.sync_public_link_schedules",
    bind=True,
    max_retries=3,
    ignore_result=True,
)
def sync_public_link_schedules(self) -> None:  # noqa: ANN001
    """每 15 秒同步 Linktree 連結的排程狀態。"""

    async def _run() -> None:
        from api.core.database import task_session
        from api.services.site import sync_scheduled_link_statuses

        async with task_session() as session:
            try:
                await sync_scheduled_link_statuses(session)
                await session.commit()
            except Exception:
                await session.rollback()
                raise

    try:
        asyncio.run(_run())
    except Exception as exc:
        raise self.retry(exc=exc, countdown=15) from exc
