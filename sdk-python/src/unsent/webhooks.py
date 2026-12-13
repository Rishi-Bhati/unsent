"""Verification of signed webhooks sent by Unsent (CONTRACT U4 §4.2; sdk/SPEC.md §9).

Every delivery carries ``Unsent-Webhook-Id``, ``Unsent-Webhook-Timestamp`` (unix seconds) and
``Unsent-Signature`` (``v1=<hex>``, space-separated while a secret is being rotated). The signature is
``HMAC-SHA256(secret, id + "." + timestamp + "." + raw_body)`` in lowercase hex.
"""

from __future__ import annotations

import dataclasses
import datetime as _dt
import hashlib
import hmac
import json
import math
import re
import time
from typing import Any, Dict, Generic, List, Literal, Mapping, Optional, TypeVar, Union

from ._core import _reject_constant
from ._mapping import STATUSES, as_int, opt_str, priority_val, str_list, str_val, string_dict, to_date
from ._util import as_str
from .errors import UnsentError, UnsentValidationError, UnsentWebhookError
from .models import EmailPriority

__all__ = [
    "DEFAULT_WEBHOOK_TOLERANCE_SECONDS",
    "UnsentWebhookEvent",
    "UnsentWebhookEventType",
    "WebhookBounceDetail",
    "WebhookComplaintDetail",
    "WebhookDeliveredDetail",
    "WebhookEmailBounced",
    "WebhookEmailComplained",
    "WebhookEmailData",
    "WebhookEmailDelivered",
    "WebhookEmailFailed",
    "WebhookEmailSent",
    "WebhookProviderInfo",
    "WebhookTest",
    "WebhookTestData",
    "WebhookUnknownEvent",
    "verify_webhook",
]

#: Receivers should reject deliveries whose timestamp is further than this from their clock.
DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300

_MAX_SIGNATURE_HEADER = 4096
_MAX_SIGNATURES = 10
_MAX_HEADER_ID = 200
_MAX_HEADER_VALUES = 32
_HEX64_RE = re.compile(r"[0-9a-f]{64}")
_TIMESTAMP_RE = re.compile(r"[0-9]{1,15}")
_ID_RE = re.compile(r"[\x21-\x7e]+")
_SIG_SPLIT_RE = re.compile(r"[\s,]+")

_EventT = TypeVar("_EventT")


# ------------------------------------------------------------------------------------------------
# Event types


@dataclasses.dataclass(frozen=True)
class WebhookBounceDetail:
    """The provider event behind an ``email.bounced`` webhook."""

    kind: Literal["hard", "soft", "unknown"]
    recipient: Optional[str]
    reason: Optional[str]
    provider_event: Optional[str]
    occurred_at: _dt.datetime


@dataclasses.dataclass(frozen=True)
class WebhookComplaintDetail:
    """The provider event behind an ``email.complained`` webhook."""

    recipient: Optional[str]
    reason: Optional[str]
    provider_event: Optional[str]
    occurred_at: _dt.datetime


@dataclasses.dataclass(frozen=True)
class WebhookDeliveredDetail:
    """The provider event behind an ``email.delivered`` webhook."""

    recipient: Optional[str]
    provider_event: Optional[str]
    occurred_at: _dt.datetime


@dataclasses.dataclass(frozen=True)
class WebhookProviderInfo:
    id: Optional[str]
    name: str
    type: str


@dataclasses.dataclass(frozen=True)
class WebhookEmailData(Generic[_EventT]):
    """``data`` of every ``email.*`` event. Never contains bodies, attachments or credentials."""

    email_id: int
    status: str
    idempotency_key: Optional[str]
    metadata: Dict[str, str]
    api_key_id: Optional[str]
    to: List[str]
    from_: Optional[str]
    subject: str
    priority: EmailPriority
    attempts: int
    provider: Optional[WebhookProviderInfo]
    provider_message_id: Optional[str]
    error: Optional[str]
    event: _EventT


@dataclasses.dataclass(frozen=True)
class WebhookTestData:
    message: str


@dataclasses.dataclass(frozen=True)
class WebhookEmailSent:
    id: str
    type: Literal["email.sent"]
    created_at: _dt.datetime
    data: WebhookEmailData[None]


@dataclasses.dataclass(frozen=True)
class WebhookEmailFailed:
    id: str
    type: Literal["email.failed"]
    created_at: _dt.datetime
    data: WebhookEmailData[None]


@dataclasses.dataclass(frozen=True)
class WebhookEmailBounced:
    id: str
    type: Literal["email.bounced"]
    created_at: _dt.datetime
    data: WebhookEmailData[WebhookBounceDetail]


@dataclasses.dataclass(frozen=True)
class WebhookEmailComplained:
    id: str
    type: Literal["email.complained"]
    created_at: _dt.datetime
    data: WebhookEmailData[WebhookComplaintDetail]


@dataclasses.dataclass(frozen=True)
class WebhookEmailDelivered:
    id: str
    type: Literal["email.delivered"]
    created_at: _dt.datetime
    data: WebhookEmailData[WebhookDeliveredDetail]


@dataclasses.dataclass(frozen=True)
class WebhookTest:
    id: str
    type: Literal["webhook.test"]
    created_at: _dt.datetime
    data: WebhookTestData


@dataclasses.dataclass(frozen=True)
class WebhookUnknownEvent:
    """An event type this SDK version does not know (forward-compatible)."""

    id: str
    type: Literal["unknown"]
    raw_type: str
    created_at: _dt.datetime
    data: Dict[str, Any]


UnsentWebhookEvent = Union[
    WebhookEmailSent,
    WebhookEmailFailed,
    WebhookEmailBounced,
    WebhookEmailComplained,
    WebhookEmailDelivered,
    WebhookTest,
    WebhookUnknownEvent,
]

UnsentWebhookEventType = Literal[
    "email.sent",
    "email.failed",
    "email.bounced",
    "email.complained",
    "email.delivered",
    "webhook.test",
]


# ------------------------------------------------------------------------------------------------
# Verification


def _header_value(headers: Any, target_lower: str) -> Optional[str]:
    matches: List[str] = []
    total_len = 0
    for raw_k, raw_v in headers.items():
        k = as_str(raw_k)
        if k is None or k.lower() != target_lower:
            continue
        if isinstance(raw_v, (list, tuple)):
            if len(raw_v) > _MAX_HEADER_VALUES:
                return None
            for item in raw_v:
                s = as_str(item)
                if s is None:
                    return None
                total_len += len(s) + (1 if matches else 0)
                if total_len > _MAX_SIGNATURE_HEADER or len(matches) >= _MAX_HEADER_VALUES:
                    return None
                matches.append(s)
        else:
            s = as_str(raw_v)
            if s is None:
                return None
            total_len += len(s) + (1 if matches else 0)
            if total_len > _MAX_SIGNATURE_HEADER or len(matches) >= _MAX_HEADER_VALUES:
                return None
            matches.append(s)
    if not matches:
        return None
    return " ".join(matches)


def _payload_bytes(payload: Any) -> bytes:
    if isinstance(payload, (bytes, bytearray, memoryview)):
        return bytes(payload)
    s = as_str(payload)
    if s is not None:
        try:
            return s.encode("utf-8")
        except UnicodeEncodeError:
            raise UnsentValidationError(
                'verify_webhook: "payload" contains characters that cannot be encoded as UTF-8'
            ) from None
    raise UnsentValidationError(
        'verify_webhook: "payload" must be the raw request body as str or bytes (not parsed JSON)'
    )


def verify_webhook(
    payload: Union[str, bytes, bytearray, memoryview],
    headers: Mapping[str, Any],
    secret: str,
    tolerance_seconds: float = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
    now: Union[float, int, _dt.datetime, None] = None,
) -> UnsentWebhookEvent:
    """Verify an Unsent webhook delivery and return the parsed event.

    ``payload`` must be the **raw** request body (``bytes`` or ``str``), never re-serialized JSON.
    ``headers`` may be any case-insensitive or plain mapping (such as ``request.headers`` or a ``dict``).
    ``secret`` is the full webhook secret string including ``whsec_``.
    ``tolerance_seconds`` defaults to 300 s. ``now`` overrides the current time (epoch seconds or ``datetime``).

    Raises :class:`UnsentWebhookError` (``invalid_webhook_signature``, ``webhook_timestamp_out_of_range``,
    ``invalid_webhook_payload``) when the delivery must be rejected, and :class:`UnsentValidationError`
    for invalid caller arguments.
    """
    try:
        return _verify(payload, headers, secret, tolerance_seconds, now)
    except UnsentError:
        raise
    except Exception as exc:
        raise UnsentValidationError(
            f"verify_webhook: invalid argument ({type(exc).__name__}); check the argument types"
        ) from exc


def _verify(
    payload: Any,
    headers: Any,
    secret: Any,
    tolerance_seconds: Any,
    now: Any,
) -> UnsentWebhookEvent:
    secret_s = as_str(secret)
    if secret_s is None or not secret_s:
        raise UnsentValidationError('verify_webhook: "secret" must be a non-empty string')
    try:
        secret_bytes = secret_s.encode("utf-8")
    except UnicodeEncodeError:
        raise UnsentValidationError('verify_webhook: "secret" must be valid UTF-8') from None

    if isinstance(tolerance_seconds, bool) or not isinstance(tolerance_seconds, (int, float)):
        raise UnsentValidationError('verify_webhook: "tolerance_seconds" must be a non-negative number')
    tol = float(tolerance_seconds)
    if not math.isfinite(tol) or tol < 0:
        raise UnsentValidationError('verify_webhook: "tolerance_seconds" must be a non-negative number')

    if now is None:
        now_s = time.time()
    elif isinstance(now, _dt.datetime):
        aware = now.replace(tzinfo=_dt.timezone.utc) if now.tzinfo is None else now
        now_s = aware.timestamp()
    elif not isinstance(now, bool) and isinstance(now, (int, float)) and math.isfinite(now):
        now_s = float(now)
    else:
        raise UnsentValidationError('verify_webhook: "now" must be epoch seconds or a datetime')

    body_bytes = _payload_bytes(payload)

    is_header_map = isinstance(headers, Mapping) or (
        not isinstance(headers, (str, bytes, bytearray, list, tuple, set))
        and callable(getattr(headers, "items", None))
    )
    if not is_header_map:
        raise UnsentValidationError('verify_webhook: "headers" must be a mapping')

    webhook_id = _header_value(headers, "unsent-webhook-id")
    timestamp_raw = _header_value(headers, "unsent-webhook-timestamp")
    signature_raw = _header_value(headers, "unsent-signature")
    if webhook_id is None or timestamp_raw is None or signature_raw is None:
        raise UnsentWebhookError("Missing Unsent-Webhook-Id, Unsent-Webhook-Timestamp or Unsent-Signature header")

    if not webhook_id or len(webhook_id) > _MAX_HEADER_ID or _ID_RE.fullmatch(webhook_id) is None:
        raise UnsentWebhookError("Invalid Unsent-Webhook-Id header")

    ts_str = timestamp_raw.strip()
    if _TIMESTAMP_RE.fullmatch(ts_str) is None:
        raise UnsentWebhookError("Invalid Unsent-Webhook-Timestamp header")

    ts_num = int(ts_str)
    if abs(now_s - ts_num) > tol:
        raise UnsentWebhookError(
            f"The webhook timestamp is outside the allowed {tolerance_seconds} s tolerance (replayed delivery or a wrong clock)",
            "webhook_timestamp_out_of_range",
        )

    if len(signature_raw) > _MAX_SIGNATURE_HEADER:
        raise UnsentWebhookError("Invalid Unsent-Signature header")

    candidates: List[str] = []
    for token in _SIG_SPLIT_RE.split(signature_raw):
        if not token.startswith("v1="):
            continue
        hex_sig = token[3:].lower()
        if _HEX64_RE.fullmatch(hex_sig) is not None and len(candidates) < _MAX_SIGNATURES:
            candidates.append(hex_sig)
    if not candidates:
        raise UnsentWebhookError("Unsent-Signature has no valid v1 signature")

    signed_payload = f"{webhook_id}.{ts_str}.".encode("utf-8") + body_bytes
    expected = hmac.new(secret_bytes, signed_payload, hashlib.sha256).hexdigest()

    ok = False
    for candidate in candidates:
        if hmac.compare_digest(expected, candidate):
            ok = True  # no early exit across candidates
    if not ok:
        raise UnsentWebhookError(
            "The webhook signature does not match. Check the secret and that the body is the raw, unmodified request body"
        )

    return _parse_event(body_bytes)


# ------------------------------------------------------------------------------------------------
# Payload mapping


def _bad_payload(what: str) -> UnsentWebhookError:
    return UnsentWebhookError(f"The webhook payload is invalid: {what}", "invalid_webhook_payload")


def _email_data(d: Dict[str, Any], event_detail: _EventT) -> WebhookEmailData[_EventT]:
    st_raw = d.get("status")
    status = st_raw if isinstance(st_raw, str) and st_raw in STATUSES else "queued"
    prov_raw = d.get("provider")
    provider = (
        WebhookProviderInfo(
            id=opt_str(prov_raw.get("id")),
            name=str_val(prov_raw.get("name")),
            type=str_val(prov_raw.get("type")),
        )
        if isinstance(prov_raw, dict)
        else None
    )
    return WebhookEmailData(
        email_id=as_int(d.get("email_id")) or 0,
        status=status,
        idempotency_key=opt_str(d.get("idempotency_key")),
        metadata=string_dict(d.get("metadata")),
        api_key_id=opt_str(d.get("api_key_id")),
        to=str_list(d.get("to")) or [],
        from_=opt_str(d.get("from")),
        subject=str_val(d.get("subject")),
        priority=priority_val(d.get("priority")),
        attempts=as_int(d.get("attempts")) or 0,
        provider=provider,
        provider_message_id=opt_str(d.get("provider_message_id")),
        error=opt_str(d.get("error")),
        event=event_detail,
    )


def _parse_event(body_bytes: bytes) -> UnsentWebhookEvent:
    try:
        text = body_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise _bad_payload("the body is not valid UTF-8") from None

    try:
        raw = json.loads(text, parse_constant=_reject_constant)
    except (ValueError, RecursionError):
        raise _bad_payload("the body is not JSON") from None

    if not isinstance(raw, dict):
        raise _bad_payload("the body is not an object")

    event_id = raw.get("id")
    event_type = raw.get("type")
    if not isinstance(event_id, str) or not event_id or not isinstance(event_type, str) or not event_type:
        raise _bad_payload('"id" or "type" is missing')

    created_at = to_date(raw.get("created_at"))
    data_raw = raw.get("data")
    data: Dict[str, Any] = data_raw if isinstance(data_raw, dict) else {}

    if event_type == "email.sent":
        return WebhookEmailSent(id=event_id, type="email.sent", created_at=created_at, data=_email_data(data, None))
    if event_type == "email.failed":
        return WebhookEmailFailed(id=event_id, type="email.failed", created_at=created_at, data=_email_data(data, None))
    if event_type == "email.bounced":
        ev_raw = data.get("event")
        ev = ev_raw if isinstance(ev_raw, dict) else {}
        kind_raw = ev.get("kind")
        kind: Literal["hard", "soft", "unknown"] = (
            "hard" if kind_raw == "hard" else "soft" if kind_raw == "soft" else "unknown"
        )
        bounce = WebhookBounceDetail(
            kind=kind,
            recipient=opt_str(ev.get("recipient")),
            reason=opt_str(ev.get("reason")),
            provider_event=opt_str(ev.get("provider_event")),
            occurred_at=to_date(ev.get("occurred_at")),
        )
        return WebhookEmailBounced(
            id=event_id, type="email.bounced", created_at=created_at, data=_email_data(data, bounce)
        )
    if event_type == "email.complained":
        ev_raw = data.get("event")
        ev = ev_raw if isinstance(ev_raw, dict) else {}
        complaint = WebhookComplaintDetail(
            recipient=opt_str(ev.get("recipient")),
            reason=opt_str(ev.get("reason")),
            provider_event=opt_str(ev.get("provider_event")),
            occurred_at=to_date(ev.get("occurred_at")),
        )
        return WebhookEmailComplained(
            id=event_id, type="email.complained", created_at=created_at, data=_email_data(data, complaint)
        )
    if event_type == "email.delivered":
        ev_raw = data.get("event")
        ev = ev_raw if isinstance(ev_raw, dict) else {}
        delivered = WebhookDeliveredDetail(
            recipient=opt_str(ev.get("recipient")),
            provider_event=opt_str(ev.get("provider_event")),
            occurred_at=to_date(ev.get("occurred_at")),
        )
        return WebhookEmailDelivered(
            id=event_id, type="email.delivered", created_at=created_at, data=_email_data(data, delivered)
        )
    if event_type == "webhook.test":
        return WebhookTest(
            id=event_id,
            type="webhook.test",
            created_at=created_at,
            data=WebhookTestData(message=str_val(data.get("message"))),
        )
    return WebhookUnknownEvent(
        id=event_id,
        type="unknown",
        raw_type=event_type,
        created_at=created_at,
        data=data,
    )
