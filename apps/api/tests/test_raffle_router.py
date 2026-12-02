"""抽獎路由：同一 token 重複抽獎回傳原結果、重設留下稽核紀錄。"""

from __future__ import annotations

import asyncio
import secrets
import uuid
from collections.abc import Callable

from httpx import AsyncClient
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncSession, async_sessionmaker

from api.models.audit_log import AuditLog
from api.models.raffle import RaffleEvent, RafflePrize, RaffleSession, RaffleStatus
from api.models.user import User
from api.schemas.raffle import RaffleDrawRequest
from api.services import raffle as raffle_service


async def _open_event(ac: AsyncClient) -> str:
    created = await ac.post(
        "/raffles",
        json={
            "title": "校慶抽獎",
            "access_code": "86428642",
            "prizes": [{"tier": "Z", "name": "參加獎", "total_quantity": None}],
        },
    )
    assert created.status_code == 201, created.text
    event_id = created.json()["id"]
    opened = await ac.patch(f"/raffles/{event_id}", json={"status": "open"})
    assert opened.status_code == 200, opened.text
    return event_id


async def test_second_draw_with_same_token_returns_original_result(
    client: AsyncClient,
    admin_user: User,
    authed_client_factory: Callable[[User], AsyncClient],
) -> None:
    await _open_event(authed_client_factory(admin_user))
    joined = await client.post("/raffles/join", json={"access_code": "86428642"})
    token = joined.json()["session_token"]

    first = await client.post(
        "/raffles/draw", json={"session_token": token, "idempotency_key": "first-draw-key"}
    )
    second = await client.post(
        "/raffles/draw", json={"session_token": token, "idempotency_key": "second-draw-key"}
    )

    assert first.status_code == 200
    assert second.status_code == 200
    assert second.json()["id"] == first.json()["id"]


async def test_same_raffle_session_concurrent_draws_return_one_result(
    db_session: AsyncSession,
) -> None:
    bind = db_session.bind
    assert isinstance(bind, AsyncConnection)
    if bind.dialect.name != "postgresql":
        import pytest

        pytest.skip("需要 PostgreSQL row locks")

    factory = async_sessionmaker(bind.engine, expire_on_commit=False)
    event_id = uuid.uuid4()
    session_id = uuid.uuid4()
    token = secrets.token_urlsafe(32)
    async with factory() as setup:
        setup.add(
            RaffleEvent(
                id=event_id,
                event_code=f"r-{uuid.uuid4().hex[:30]}",
                title="併發測試抽獎",
                access_code_hash=raffle_service._hash("test-code"),
                access_code_hint="••••",
                status=RaffleStatus.OPEN,
                draw_count=0,
                reserve_released=True,
                prizes=[
                    RafflePrize(
                        tier="Z",
                        name="參加獎",
                        total_quantity=None,
                        remaining_quantity=None,
                        sort_order=0,
                    )
                ],
            )
        )
        setup.add(
            RaffleSession(
                id=session_id,
                event_id=event_id,
                token_hash=raffle_service._hash(token),
                has_drawn=False,
            )
        )
        await setup.commit()

    try:

        async def draw_once(key: str) -> uuid.UUID:
            async with factory() as session:
                draw = await raffle_service.draw(
                    session,
                    RaffleDrawRequest(session_token=token, idempotency_key=key),
                )
                await session.commit()
                return draw.id

        results = await asyncio.wait_for(
            asyncio.gather(draw_once("concurrent-key-1"), draw_once("concurrent-key-2")),
            timeout=5,
        )
        assert results[0] == results[1]
    finally:
        async with factory() as cleanup:
            await cleanup.execute(delete(RaffleEvent).where(RaffleEvent.id == event_id))
            await cleanup.commit()


async def test_activation_rejects_short_access_code(
    authed_client_factory: Callable[[User], AsyncClient], admin_user: User
) -> None:
    response = await authed_client_factory(admin_user).post(
        "/raffles",
        json={"access_code": "8642", "prizes": [{"tier": "Z", "name": "參加獎"}]},
    )

    assert response.status_code == 422


async def test_activation_salts_access_code(
    authed_client_factory: Callable[[User], AsyncClient],
    admin_user: User,
    db_session: AsyncSession,
) -> None:
    response = await authed_client_factory(admin_user).post(
        "/raffles",
        json={"access_code": "  12345678  ", "prizes": [{"tier": "Z", "name": "參加獎"}]},
    )

    assert response.status_code == 201, response.text
    event = await db_session.get(RaffleEvent, uuid.UUID(response.json()["id"]))
    assert event is not None
    assert event.access_code_salt is not None
    assert event.access_code_hash != raffle_service._hash("12345678")
    assert event.access_code_hash == raffle_service._hash_access_code(
        "12345678", event.access_code_salt
    )


async def test_legacy_access_code_is_rehashed_after_successful_join(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    event = RaffleEvent(
        event_code=f"r-{uuid.uuid4().hex[:30]}",
        title="舊版抽獎",
        access_code_hash=raffle_service._hash("2468"),
        access_code_hint="••••",
        status=RaffleStatus.OPEN,
        draw_count=0,
        reserve_released=True,
        prizes=[
            RafflePrize(
                tier="Z",
                name="參加獎",
                total_quantity=None,
                remaining_quantity=None,
                sort_order=0,
            )
        ],
    )
    db_session.add(event)
    await db_session.commit()
    previous_hash = event.access_code_hash

    response = await client.post("/raffles/join", json={"access_code": "2468"})

    assert response.status_code == 200, response.text
    await db_session.refresh(event)
    assert event.access_code_salt is not None
    assert event.access_code_hash != previous_hash
    assert event.access_code_hash == raffle_service._hash_access_code(
        "2468", event.access_code_salt
    )


async def test_reset_keeps_cleared_draws_in_audit_log(
    client: AsyncClient,
    db_session: AsyncSession,
    admin_user: User,
    authed_client_factory: Callable[[User], AsyncClient],
) -> None:
    admin = authed_client_factory(admin_user)
    event_id = await _open_event(admin)
    token = (await client.post("/raffles/join", json={"access_code": "86428642"})).json()[
        "session_token"
    ]
    await client.post(
        "/raffles/draw", json={"session_token": token, "idempotency_key": "reset-draw-key"}
    )

    reset = await admin.post(f"/raffles/{event_id}/reset")

    assert reset.status_code == 200
    entry = await db_session.scalar(
        select(AuditLog).where(AuditLog.action == "raffle.reset", AuditLog.entity_id == event_id)
    )
    assert entry is not None
    assert len(entry.meta["previous_draws"]) == 1
