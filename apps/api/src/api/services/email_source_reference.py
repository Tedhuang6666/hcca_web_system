"""寄信來源資訊的安全轉換。"""

from collections.abc import Mapping

from api.schemas.email_platform import EmailSourceReference


def source_reference_from_context(context: Mapping[str, object]) -> EmailSourceReference | None:
    raw = context.get("_source_ref")
    if not raw:
        return None
    try:
        return EmailSourceReference.model_validate(raw)
    except (TypeError, ValueError):
        return None
