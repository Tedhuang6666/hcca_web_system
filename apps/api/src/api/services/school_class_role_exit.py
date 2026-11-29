"""離開班級時撤銷班級職位與其衍生的議員職位。"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from api.core.clock import local_today
from api.models.org import Org, Position, UserPosition
from api.models.person import (
    Person,
    PersonAffiliation,
    PersonAffiliationKind,
    PersonAffiliationSource,
    PersonAffiliationStatus,
)
from api.models.school_class import ClassRoleBinding, ClassRoleKey

COUNCIL_ORG_NAMES = ("學生代表大會", "議會", "學生議會")
COUNCIL_REPRESENTATIVE_POSITION_NAME = "議員"


async def revoke_class_roles_on_exit(
    session: AsyncSession, class_id: uuid.UUID, user_id: uuid.UUID
) -> None:
    """離開班級時結束班級職位，以及由班代任命衍生的議員職位。"""
    today = local_today()
    cutoff = today - timedelta(days=1)
    bound_positions = (
        await session.execute(
            select(ClassRoleBinding.role_key, UserPosition)
            .join(UserPosition, UserPosition.position_id == ClassRoleBinding.position_id)
            .where(
                ClassRoleBinding.class_id == class_id,
                UserPosition.user_id == user_id,
                (UserPosition.end_date.is_(None)) | (UserPosition.end_date >= today),
            )
        )
    ).all()
    representative_starts = {
        up.start_date
        for role_key, up in bound_positions
        if role_key == ClassRoleKey.CLASS_REPRESENTATIVE
    }
    council_affiliations = []
    if representative_starts:
        other_representative_starts = set(
            (
                await session.scalars(
                    select(UserPosition.start_date)
                    .join(
                        ClassRoleBinding, ClassRoleBinding.position_id == UserPosition.position_id
                    )
                    .where(
                        ClassRoleBinding.class_id != class_id,
                        ClassRoleBinding.role_key == ClassRoleKey.CLASS_REPRESENTATIVE,
                        UserPosition.user_id == user_id,
                        (UserPosition.end_date.is_(None)) | (UserPosition.end_date >= today),
                    )
                )
            ).all()
        )
        legacy_starts = representative_starts - other_representative_starts
        council_positions = (
            select(Position.id)
            .join(Org, Org.id == Position.org_id)
            .where(
                Position.name == COUNCIL_REPRESENTATIVE_POSITION_NAME,
                Org.name.in_(COUNCIL_ORG_NAMES),
            )
        )
        origin_filters = [PersonAffiliation.class_id == class_id]
        if legacy_starts:
            origin_filters.append(
                (PersonAffiliation.class_id.is_(None))
                & (UserPosition.start_date.in_(legacy_starts))
            )
        council_affiliations = (
            await session.execute(
                select(PersonAffiliation, UserPosition)
                .join(Person, Person.id == PersonAffiliation.person_id)
                .join(UserPosition, UserPosition.id == PersonAffiliation.synced_user_position_id)
                .where(
                    Person.user_id == user_id,
                    PersonAffiliation.kind == PersonAffiliationKind.ORG_POSITION,
                    PersonAffiliation.source == PersonAffiliationSource.CLASS_WORKSPACE,
                    UserPosition.position_id.in_(council_positions),
                    UserPosition.user_id == user_id,
                    (UserPosition.end_date.is_(None)) | (UserPosition.end_date >= today),
                    or_(*origin_filters),
                )
            )
        ).all()

    positions_by_id = {up.id: up for _, up in bound_positions}
    affiliation_by_id = {affiliation.id: affiliation for affiliation, _ in council_affiliations}
    positions_by_id.update({position.id: position for _, position in council_affiliations})
    class_role_affiliations = await session.scalars(
        select(PersonAffiliation)
        .join(Person, Person.id == PersonAffiliation.person_id)
        .where(
            Person.user_id == user_id,
            PersonAffiliation.kind == PersonAffiliationKind.CLASS_ROLE,
            PersonAffiliation.class_id == class_id,
            PersonAffiliation.status != PersonAffiliationStatus.ENDED,
        )
    )
    affiliation_by_id.update(
        {affiliation.id: affiliation for affiliation in class_role_affiliations}
    )
    position_ids = set(positions_by_id)
    if position_ids:
        affiliations = await session.scalars(
            select(PersonAffiliation).where(
                PersonAffiliation.synced_user_position_id.in_(position_ids)
            )
        )
        for affiliation in affiliations:
            affiliation_by_id[affiliation.id] = affiliation

    end_date_by_position: dict[uuid.UUID, date] = {}
    for position in positions_by_id.values():
        if position.start_date > today:
            end_date_by_position[position.id] = position.start_date
            await session.delete(position)
        else:
            position.end_date = cutoff
            end_date_by_position[position.id] = cutoff
    for affiliation in affiliation_by_id.values():
        affiliation.status = PersonAffiliationStatus.ENDED
        end_date = end_date_by_position.get(affiliation.synced_user_position_id, cutoff)
        affiliation.end_date = max(affiliation.start_date, end_date)

    from api.core.cache import cache_invalidate
    from api.services.discord_bot import enqueue_role_sync

    await cache_invalidate(f"perm:{user_id}")
    await enqueue_role_sync(session, user_id)
