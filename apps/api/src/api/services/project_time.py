"""Shared Taipei timezone constants for project services."""

from datetime import timedelta, timezone

TAIPEI_OFFSET = timedelta(hours=8)
TAIPEI = timezone(TAIPEI_OFFSET)
