"""Map the server's wire format to the SDK's dataclasses. Tolerant of malformed (hostile) responses."""

from __future__ import annotations

import datetime as _dt
import json
import math
from typing import Any, Dict, List, Optional, Union, cast

from ._attachments import base64_size
from ._util import is_int
from .errors import UnsentError
from .models import (
    AttachmentDetail,
    AttachmentInfo,
    Email,
    EmailDetail,
    EmailEvent,
    EmailPriority,
    FailoverAttempt,
    Sender,
    SenderApiKey,
    SenderProvider,
    SendersResult,
)

STATUSES = frozenset({"queued", "sending", "sent", "failed"})
_EPOCH = _dt.datetime(1970, 1, 1, tzinfo=_dt.timezone.utc)


def invalid_response(what: str) -> UnsentError:
    return UnsentError(
        f"Unexpected response from the server: {what}. Is base_url pointing at your Unsent deployment?",
        code="invalid_response",
    )


def as_number(value: Any) -> Union[int, float, None]:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, str):
        try:
            return float(value.strip())
        except ValueError:
            return None
    return None


def as_int(value: Any) -> Optional[int]:
    """JS ``Number(x)`` for ids and counters, but only for finite integral values."""
    n = as_number(value)
    if n is None:
        return None
    try:
        if isinstance(n, float):
            if not math.isfinite(n) or not n.is_integer():
                return None
            return int(n)
        return int(n)
    except (OverflowError, ValueError):
        return None


def to_date(ms: Any) -> _dt.datetime:
    n = as_number(ms)
    if n is None or not math.isfinite(n):
        return _EPOCH
    try:
        return _EPOCH + _dt.timedelta(milliseconds=n)
    except (OverflowError, ValueError):
        return _EPOCH


def str_list(value: Any) -> Optional[List[str]]:
    if not isinstance(value, list):
        return None
    return [x for x in value if isinstance(x, str)]


def opt_str(value: Any) -> Optional[str]:
    return value if isinstance(value, str) else None


def str_val(value: Any, fallback: str = "") -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float) and math.isfinite(value):
        return str(value)
    return fallback


def string_dict(value: Any) -> Dict[str, str]:
    """A JSON object (or JSON string holding one) of string values."""
    obj: Any = value
    if isinstance(value, str):
        try:
            obj = json.loads(value)
        except (ValueError, RecursionError):
            return {}
    if not isinstance(obj, dict):
        return {}
    return {k: v for k, v in obj.items() if isinstance(k, str) and isinstance(v, str)}


def priority_val(value: Any) -> EmailPriority:
    if value == "high":
        return "high"
    if value == "bulk":
        return "bulk"
    return "normal"


def _parse_failover(raw: Any) -> List[FailoverAttempt]:
    items: Any = raw
    if isinstance(raw, str):
        try:
            items = json.loads(raw)
        except (ValueError, RecursionError):
            return []
    if not isinstance(items, list):
        return []
    out: List[FailoverAttempt] = []
    for f in items:
        d: Dict[str, Any] = f if isinstance(f, dict) else {}

        def s(key: str) -> str:
            v = d.get(key)
            return v if isinstance(v, str) else ("" if v is None else str(v)[:500])

        out.append(
            FailoverAttempt(provider=s("provider"), type=s("type"), error=s("error"), timestamp=to_date(d.get("timestamp")))
        )
    return out


def _base(w: Dict[str, Any]) -> Dict[str, Any]:
    html = w.get("html_body") if isinstance(w.get("html_body"), str) else (w.get("body") if isinstance(w.get("body"), str) else "")
    tb = w.get("text_body")
    # The API falls back to the HTML body when no plain-text alternative was stored.
    text = tb if isinstance(tb, str) and tb and tb != html else None
    status = w.get("status")
    email_id = as_int(w.get("id"))
    if email_id is None:
        raise invalid_response("email without a numeric id")
    subject = w.get("subject")
    return dict(
        id=email_id,
        status=status if isinstance(status, str) and status in STATUSES else "queued",
        to=str_list(w.get("to")) or [],
        cc=str_list(w.get("cc")),
        bcc=str_list(w.get("bcc")),
        subject=subject if isinstance(subject, str) else "",
        html_body=html,
        text_body=text,
        from_email=opt_str(w.get("from_email")),
        from_name=opt_str(w.get("from_name")),
        provider_id=opt_str(w.get("provider_id")),
        provider_used=opt_str(w.get("provider_used")),
        failover_history=_parse_failover(w.get("failover_history")),
        idempotency_key=opt_str(w.get("idempotency_key")),
        attempts=as_int(w.get("attempts")) or 0,
        error=opt_str(w.get("error")),
        created_at=to_date(w.get("created_at")),
        updated_at=to_date(w.get("updated_at")),
        reply_to=opt_str(w.get("reply_to")),
        headers=string_dict(w.get("headers")),
        priority=priority_val(w.get("priority")),
        metadata=string_dict(w.get("metadata")),
        api_key_id=opt_str(w.get("api_key_id")),
        provider_message_id=opt_str(w.get("provider_message_id")),
    )


def _map_events(raw: Any) -> List[EmailEvent]:
    if not isinstance(raw, list):
        return []
    out: List[EmailEvent] = []
    for item in raw:
        d: Dict[str, Any] = item if isinstance(item, dict) else {}
        out.append(
            EmailEvent(
                type=str_val(d.get("type")),
                recipient=opt_str(d.get("recipient")),
                reason=opt_str(d.get("reason")),
                provider_event=opt_str(d.get("provider_event")),
                occurred_at=to_date(d.get("occurred_at")),
                received_at=to_date(d.get("received_at")),
            )
        )
    return out


def _attachment_list(w: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw = w.get("attachments")
    return [a if isinstance(a, dict) else {} for a in raw] if isinstance(raw, list) else []


def map_email(w: Any) -> Email:
    if not isinstance(w, dict):
        raise invalid_response("email is not an object")
    attachments: List[AttachmentInfo] = []
    for a in _attachment_list(w):
        size = a.get("size")
        content = a.get("content")
        if is_int(size) or (isinstance(size, float) and math.isfinite(size)):
            n = int(cast(float, size))
        elif isinstance(content, str):
            n = base64_size(content)
        else:
            n = 0
        fn = a.get("filename")
        attachments.append(AttachmentInfo(filename=fn if isinstance(fn, str) else "", mime_type=opt_str(a.get("mimeType")), size=n))
    return Email(**_base(w), attachments=attachments)


def map_email_detail(w: Any) -> EmailDetail:
    if not isinstance(w, dict):
        raise invalid_response("email is not an object")
    attachments: List[AttachmentDetail] = []
    for a in _attachment_list(w):
        content = a.get("content")
        content = content if isinstance(content, str) else ""
        fn = a.get("filename")
        attachments.append(
            AttachmentDetail(
                filename=fn if isinstance(fn, str) else "",
                mime_type=opt_str(a.get("mimeType")),
                size=base64_size(content),
                content=content,
            )
        )
    return EmailDetail(**_base(w), attachments=attachments, events=_map_events(w.get("events")))


def _map_sender_provider(raw: Any) -> SenderProvider:
    o: Dict[str, Any] = raw if isinstance(raw, dict) else {}
    pid_raw = o.get("id")
    if isinstance(pid_raw, str):
        pid: Optional[str] = pid_raw
    elif is_int(pid_raw):
        pid = str(pid_raw)
    else:
        pid = None
    return SenderProvider(
        id=pid,
        name=str_val(o.get("name")),
        type=str_val(o.get("type")),
        routing_policy=str_val(o.get("routing_policy"), "priority"),
        is_default=o.get("is_default") is True,
        priority=as_int(o.get("priority")),
        daily_limit=as_int(o.get("daily_limit")) or 0,
        daily_sent_today=as_int(o.get("daily_sent_today")),
    )


def _map_sender(raw: Any) -> Sender:
    o: Dict[str, Any] = raw if isinstance(raw, dict) else {}
    provs_raw = o.get("providers")
    providers = [_map_sender_provider(p) for p in provs_raw] if isinstance(provs_raw, list) else []
    return Sender(
        email=str_val(o.get("email")),
        name=opt_str(o.get("name")),
        requires_provider_id=o.get("requires_provider_id") is True,
        providers=providers,
    )


def map_senders_data(d: Any) -> SendersResult:
    if not isinstance(d, dict):
        raise invalid_response("senders response is not an object")
    raw_senders = d.get("senders")
    if raw_senders is not None and not isinstance(raw_senders, list):
        raise invalid_response("senders is not a list")
    senders = [_map_sender(s) for s in (raw_senders or [])]
    key_raw = d.get("api_key")
    api_key = (
        SenderApiKey(
            id=str_val(key_raw.get("id")),
            label=str_val(key_raw.get("label")),
            restricted=key_raw.get("restricted") is True,
        )
        if isinstance(key_raw, dict)
        else None
    )
    return SendersResult(
        senders=senders,
        default_sender=opt_str(d.get("default_sender")),
        api_key=api_key,
    )
