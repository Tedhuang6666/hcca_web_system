"""即時開票事件流服務測試。"""

import uuid

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.models.audit_log import AuditLog
from api.models.election import BallotBoxStatus, Election, ElectionStatus, VoteEvent
from api.models.user import User
from api.routers import elections as election_router
from api.schemas.election import (
    BallotBoxCreate,
    CandidateCreate,
    CandidateMemberCreate,
    ElectionCreate,
    VoteEventCreate,
)
from api.services import election as election_svc


async def _create_live_election(db: AsyncSession) -> tuple[User, Election]:
    user = User(
        id=uuid.uuid4(),
        email="counter@example.com",
        display_name="開票員",
        is_active=True,
    )
    db.add(user)
    await db.commit()
    election = await election_svc.create_election(
        db,
        ElectionCreate(
            title="第 40 屆班聯會選舉",
            candidates=[
                CandidateCreate(
                    name="主席 王小明、 副主席 李小華",
                    number=1,
                    members=[
                        CandidateMemberCreate(position="主席", name="王小明", sort_order=0),
                        CandidateMemberCreate(position="副主席", name="李小華", sort_order=1),
                    ],
                ),
                CandidateCreate(name="候選人 B", number=2, color="#dc2626"),
            ],
            ballot_boxes=[BallotBoxCreate(name="一年級票匭", expected_total_votes=100)],
        ),
        user.id,
    )
    await election_svc.set_election_status(
        db,
        election.id,
        ElectionStatus.LIVE,
        actor_id=user.id,
        actor_email=user.email,
    )
    await election_svc.set_ballot_box_status(
        db,
        election.id,
        election.ballot_boxes[0].id,
        BallotBoxStatus.COUNTING,
    )
    return user, election


async def test_create_election_preserves_candidate_member_order(
    db_session: AsyncSession,
) -> None:
    _, election = await _create_live_election(db_session)

    assert [(member.position, member.name) for member in election.candidates[0].members] == [
        ("主席", "王小明"),
        ("副主席", "李小華"),
    ]

    summary = await election_svc.get_live_summary(db_session, election.id)

    assert summary is not None
    assert [member.name for member in summary.candidates[0].members] == ["王小明", "李小華"]


async def test_list_public_elections_excludes_drafts_and_private_elections(
    db_session: AsyncSession,
) -> None:
    user = User(
        id=uuid.uuid4(),
        email="public-election-list@example.com",
        display_name="公開選舉測試",
        is_active=True,
    )
    db_session.add(user)
    await db_session.commit()

    async def create(title: str, *, is_public: bool) -> Election:
        return await election_svc.create_election(
            db_session,
            ElectionCreate(
                title=title,
                is_public=is_public,
                candidates=[CandidateCreate(name="候選人", number=1)],
                ballot_boxes=[BallotBoxCreate(name="第一票匭", expected_total_votes=10)],
            ),
            user.id,
        )

    public_live = await create("公開開票", is_public=True)
    await election_svc.set_election_status(
        db_session,
        public_live.id,
        ElectionStatus.LIVE,
        actor_id=user.id,
        actor_email=user.email,
    )
    await create("公開草稿", is_public=True)
    private_live = await create("非公開開票", is_public=False)
    await election_svc.set_election_status(
        db_session,
        private_live.id,
        ElectionStatus.LIVE,
        actor_id=user.id,
        actor_email=user.email,
    )

    elections = await election_svc.list_public_elections(db_session)

    assert [election.id for election in elections] == [public_live.id]


async def test_election_status_change_is_audited_with_actor_and_transition(
    db_session: AsyncSession,
) -> None:
    user, election = await _create_live_election(db_session)

    logs = list(
        (
            await db_session.scalars(
                select(AuditLog).where(
                    AuditLog.entity_type == "election",
                    AuditLog.entity_id == str(election.id),
                    AuditLog.action == "election.status_change",
                )
            )
        ).all()
    )

    assert len(logs) == 1
    assert logs[0].actor_id == str(user.id)
    assert logs[0].meta == {"from_status": "draft", "to_status": "live"}


async def test_vote_event_commits_before_realtime_broadcast(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    user, election = await _create_live_election(db_session)
    commit_count = 0
    broadcast_commit_counts: list[int] = []
    original_commit = db_session.commit

    async def tracked_commit() -> None:
        nonlocal commit_count
        await original_commit()
        commit_count += 1

    async def assert_committed(_session: AsyncSession, _election_id: uuid.UUID) -> None:
        broadcast_commit_counts.append(commit_count)

    monkeypatch.setattr(db_session, "commit", tracked_commit)
    monkeypatch.setattr(election_router, "_broadcast_summary", assert_committed)

    result = await election_router.add_vote_event(
        election.id,
        VoteEventCreate(
            ballot_box_id=election.ballot_boxes[0].id,
            candidate_id=election.candidates[0].id,
            delta=1,
        ),
        db_session,
        user,
    )

    assert result.delta == 1
    assert broadcast_commit_counts == [1]

    await election_router.reverse_vote_event(
        election.id,
        result.id,
        db_session,
        user,
    )

    assert broadcast_commit_counts == [1, 2]


async def test_vote_events_are_aggregated_and_reversed_without_deletion(
    db_session: AsyncSession,
) -> None:
    user, election = await _create_live_election(db_session)
    candidate = election.candidates[0]
    box = election.ballot_boxes[0]

    original = await election_svc.add_vote_event(
        db_session,
        election.id,
        VoteEventCreate(ballot_box_id=box.id, candidate_id=candidate.id, delta=5),
        user.id,
    )
    await election_svc.reverse_vote_event(db_session, election.id, original.id, user.id)

    summary = await election_svc.get_live_summary(db_session, election.id)
    event_count = await db_session.scalar(
        select(func.count()).select_from(VoteEvent).where(VoteEvent.election_id == election.id)
    )

    assert summary is not None
    assert summary.total_votes == 0
    assert event_count == 2


async def test_vote_event_cannot_make_tally_negative(db_session: AsyncSession) -> None:
    user, election = await _create_live_election(db_session)

    with pytest.raises(ValueError, match="不可小於 0"):
        await election_svc.add_vote_event(
            db_session,
            election.id,
            VoteEventCreate(
                ballot_box_id=election.ballot_boxes[0].id,
                candidate_id=election.candidates[0].id,
                delta=-1,
                reason="錯誤更正",
            ),
            user.id,
        )


async def test_locked_ballot_box_rejects_new_events(db_session: AsyncSession) -> None:
    user, election = await _create_live_election(db_session)
    await election_svc.set_ballot_box_status(
        db_session,
        election.id,
        election.ballot_boxes[0].id,
        BallotBoxStatus.LOCKED,
    )

    with pytest.raises(ValueError, match="未開放記票"):
        await election_svc.add_vote_event(
            db_session,
            election.id,
            VoteEventCreate(
                ballot_box_id=election.ballot_boxes[0].id,
                candidate_id=election.candidates[0].id,
                delta=1,
            ),
            user.id,
        )


async def test_tie_at_seat_cutoff_is_flagged_instead_of_resolved_by_number(
    db_session: AsyncSession,
) -> None:
    user, election = await _create_live_election(db_session)
    box = election.ballot_boxes[0]
    for candidate in election.candidates:
        await election_svc.add_vote_event(
            db_session,
            election.id,
            VoteEventCreate(ballot_box_id=box.id, candidate_id=candidate.id, delta=10),
            user.id,
        )

    summary = await election_svc.get_live_summary(db_session, election.id)

    assert summary is not None
    assert election.seats == 1
    assert all(candidate.tied_at_cutoff for candidate in summary.candidates)
    assert not any(candidate.is_elected for candidate in summary.candidates)


async def test_clear_leader_is_not_flagged_as_tie(db_session: AsyncSession) -> None:
    user, election = await _create_live_election(db_session)
    box = election.ballot_boxes[0]
    first, second = election.candidates
    for candidate, votes in ((first, 12), (second, 10)):
        await election_svc.add_vote_event(
            db_session,
            election.id,
            VoteEventCreate(ballot_box_id=box.id, candidate_id=candidate.id, delta=votes),
            user.id,
        )

    summary = await election_svc.get_live_summary(db_session, election.id)

    assert summary is not None
    assert not any(candidate.tied_at_cutoff for candidate in summary.candidates)


async def test_public_live_summary_hides_draft_elections(db_session: AsyncSession, client) -> None:
    user = User(email="draft-owner@example.com", display_name="選委", is_active=True)
    db_session.add(user)
    await db_session.commit()
    draft = await election_svc.create_election(
        db_session,
        ElectionCreate(
            title="尚未公布的選舉",
            candidates=[CandidateCreate(name="候選人 A", number=1)],
            ballot_boxes=[BallotBoxCreate(name="票匭", expected_total_votes=10)],
        ),
        user.id,
    )
    assert draft.status == ElectionStatus.DRAFT.value

    response = await client.get(f"/elections/public/{draft.id}/live")
    await election_svc.set_election_status(
        db_session,
        draft.id,
        ElectionStatus.LIVE,
        actor_id=user.id,
        actor_email=user.email,
    )
    live = await client.get(f"/elections/public/{draft.id}/live")

    assert response.status_code == 404
    assert live.status_code == 200
