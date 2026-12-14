"""Client-side validation for reply_to, headers, priority, metadata, and list filters."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Mapping, Optional, cast

from ._util import as_str, short, type_name, utf16_len
from .errors import UnsentValidationError
from .models import EmailPriority

MAX_REPLY_TO_LENGTH = 254
MAX_HEADER_VALUE_LENGTH = 998
MAX_LIST_ID_LENGTH = 255
MAX_METADATA_KEYS = 20
MAX_METADATA_VALUE_LENGTH = 256
MAX_METADATA_BYTES = 4096
MAX_METADATA_FILTERS = 5

PRIORITIES = frozenset({"high", "normal", "bulk"})

_HEADER_NAMES: Dict[str, str] = {
    "list-unsubscribe": "List-Unsubscribe",
    "list-unsubscribe-post": "List-Unsubscribe-Post",
    "list-id": "List-Id",
}
_ONE_CLICK = "List-Unsubscribe=One-Click"

MAILBOX_RE = re.compile(
    r'^[^\s@<>,;"()[\]\\\x00-\x1f\x7f\u0085]+@[^\s@<>,;"()[\]\\\x00-\x1f\x7f\u0085]+$'
)
_METADATA_KEY_RE = re.compile(r"[A-Za-z0-9_.-]{1,40}")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f\u0085\u2028\u2029]")
_HEADER_CONTROL_RE = re.compile(r"[\x00-\x08\x0a-\x1f\x7f\u0085\u2028\u2029]")
_LIST_ID_TAIL_RE = re.compile(r"[^\s<>]+")
_WS_OR_LT_RE = re.compile(r"[\s<]")


def _check_utf8(value: str, code: str, field: str) -> None:
    try:
        value.encode("utf-8")
    except UnicodeEncodeError:
        raise UnsentValidationError(
            f'"{field}" contains characters that cannot be encoded as UTF-8',
            code,
            field=field,
        ) from None


def validate_reply_to(value: Any) -> Optional[str]:
    """``reply_to``: one bare address, trimmed. ``None`` and blank strings mean no Reply-To."""
    if value is None:
        return None
    s = as_str(value)
    if s is None:
        raise UnsentValidationError(
            '"reply_to" must be a single email address string',
            "invalid_reply_to",
            field="reply_to",
        )
    # Reject control characters (including leading/trailing CR/LF) before stripping whitespace,
    # matching the server and JS SDK.
    if _CONTROL_RE.search(s.strip(" \t")) is not None:
        raise UnsentValidationError(
            '"reply_to" must not contain control characters, CR, or LF',
            "invalid_reply_to",
            field="reply_to",
        )
    t = s.strip()
    if not t:
        return None
    if len(t) > MAX_REPLY_TO_LENGTH or utf16_len(t) > MAX_REPLY_TO_LENGTH:
        raise UnsentValidationError(
            f'"reply_to" is longer than {MAX_REPLY_TO_LENGTH} characters',
            "invalid_reply_to",
            field="reply_to",
        )
    if not MAILBOX_RE.fullmatch(t):
        raise UnsentValidationError(
            f'"reply_to" must be one bare address like support@example.com '
            f"(no names, spaces, commas, quotes, <> or control characters), got {short(t)}",
            "invalid_reply_to",
            field="reply_to",
        )
    _check_utf8(t, "invalid_reply_to", "reply_to")
    return t


def _list_unsubscribe_has_https(value: str) -> Optional[bool]:
    """Scan ``<uri>, <uri>`` linearly (a URI may contain commas). Returns ``None`` when invalid."""
    n = len(value)
    i = 0
    has_https = False
    while True:
        while i < n and value[i] in (" ", "\t"):
            i += 1
        if i >= n or value[i] != "<":
            return None
        end = value.find(">", i + 1)
        if end < 0:
            return None
        uri = value[i + 1 : end]
        head = uri[:7].lower()
        is_https = head.startswith("https:")
        is_mailto = head == "mailto:"
        if not is_https and not is_mailto:
            return None
        if len(uri) <= (6 if is_https else 7) or _WS_OR_LT_RE.search(uri) is not None:
            return None
        if is_https:
            has_https = True
        i = end + 1
        while i < n and value[i] in (" ", "\t"):
            i += 1
        if i >= n:
            return has_https
        if value[i] != ",":
            return None
        i += 1


def _valid_list_id(value: str) -> bool:
    if len(value) > MAX_LIST_ID_LENGTH or utf16_len(value) > MAX_LIST_ID_LENGTH or not value.endswith(">"):
        return False
    lt = value.rfind("<")
    return lt >= 0 and _LIST_ID_TAIL_RE.fullmatch(value[lt + 1 : -1]) is not None


def validate_headers(value: Any) -> Optional[Dict[str, str]]:
    """Validate allowlisted ``headers`` and return canonicalized copies, or ``None`` when absent/empty."""
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise UnsentValidationError(
            '"headers" must be a mapping such as {"List-Unsubscribe": "<https://...>"}',
            "invalid_headers",
            field="headers",
        )
    out: Dict[str, str] = {}
    for raw_name, raw_val in value.items():
        name = as_str(raw_name)
        if name is None:
            raise UnsentValidationError(
                "Header names must be strings. Only List-Unsubscribe, List-Unsubscribe-Post and List-Id can be set.",
                "header_not_allowed",
                field="headers",
            )
        canonical = _HEADER_NAMES.get(name.lower())
        if canonical is None:
            raise UnsentValidationError(
                f"Header {short(name)} is not allowed. Only List-Unsubscribe, List-Unsubscribe-Post and List-Id can be set.",
                "header_not_allowed",
                field=f"headers.{name[:100]}",
            )
        if canonical in out:
            raise UnsentValidationError(
                f'"headers" contains {canonical} more than once (names are case-insensitive)',
                "invalid_headers",
                field="headers",
            )
        field = f"headers.{canonical}"
        val_s = as_str(raw_val)
        if val_s is None:
            raise UnsentValidationError(f'"{field}" must be a string', "invalid_header_value", field=field)
        # Check the raw value before stripping so leading/trailing CR/LF/NUL are rejected, matching server & JS SDK.
        if _HEADER_CONTROL_RE.search(val_s) is not None:
            raise UnsentValidationError(
                f'"{field}" contains a line break or control character',
                "invalid_header_value",
                field=field,
            )
        val = val_s.strip()
        if not val:
            raise UnsentValidationError(f'"{field}" must not be empty', "invalid_header_value", field=field)
        if len(val) > MAX_HEADER_VALUE_LENGTH or utf16_len(val) > MAX_HEADER_VALUE_LENGTH:
            raise UnsentValidationError(
                f'"{field}" is longer than {MAX_HEADER_VALUE_LENGTH} characters',
                "invalid_header_value",
                field=field,
            )
        _check_utf8(val, "invalid_header_value", field)
        out[canonical] = val

    if not out:
        return None

    unsub = out.get("List-Unsubscribe")
    has_https = False
    if unsub is not None:
        res = _list_unsubscribe_has_https(unsub)
        if res is None:
            raise UnsentValidationError(
                '"headers.List-Unsubscribe" must be one or more comma-separated <https:...> or <mailto:...> entries',
                "invalid_header_value",
                field="headers.List-Unsubscribe",
            )
        has_https = res

    post = out.get("List-Unsubscribe-Post")
    if post is not None:
        if post != _ONE_CLICK:
            raise UnsentValidationError(
                f'"headers.List-Unsubscribe-Post" must be exactly "{_ONE_CLICK}"',
                "invalid_header_value",
                field="headers.List-Unsubscribe-Post",
            )
        if not has_https:
            raise UnsentValidationError(
                '"headers.List-Unsubscribe-Post" needs a "List-Unsubscribe" header with an https: entry',
                "invalid_header_value",
                field="headers.List-Unsubscribe-Post",
            )

    list_id = out.get("List-Id")
    if list_id is not None and not _valid_list_id(list_id):
        raise UnsentValidationError(
            f'"headers.List-Id" must be at most {MAX_LIST_ID_LENGTH} characters and end in <list-id>, '
            'e.g. "Example News <news.example.com>"',
            "invalid_header_value",
            field="headers.List-Id",
        )

    return out


def validate_priority(value: Any) -> Optional[EmailPriority]:
    if value is None:
        return None
    p = as_str(value)
    if p is None or p not in PRIORITIES:
        raise UnsentValidationError(
            '"priority" must be "high", "normal" or "bulk"',
            "invalid_priority",
            field="priority",
        )
    return cast(EmailPriority, p)


def validate_metadata(value: Any) -> Optional[Dict[str, str]]:
    """Validate ``metadata`` (<=20 keys, <=256 chars/value, <=4096 bytes JSON)."""
    if value is None:
        return None
    if not isinstance(value, Mapping):
        raise UnsentValidationError(
            '"metadata" must be a mapping of string values',
            "invalid_metadata",
            field="metadata",
        )
    if len(value) == 0:
        return None
    if len(value) > MAX_METADATA_KEYS:
        raise UnsentValidationError(
            f'"metadata" has {len(value)} keys (maximum {MAX_METADATA_KEYS})',
            "invalid_metadata",
            field="metadata",
        )
    out: Dict[str, str] = {}
    for raw_key, raw_val in value.items():
        key = as_str(raw_key)
        if key is None or len(key) > 40 or _METADATA_KEY_RE.fullmatch(key) is None:
            key_hint = f"metadata.{key[:100]}" if key is not None else "metadata"
            shown = short(key) if key is not None else f"<{type_name(raw_key)}>"
            raise UnsentValidationError(
                f"metadata key {shown} is invalid: use 1-40 characters from A-Z a-z 0-9 _ . -",
                "invalid_metadata",
                field=key_hint,
            )
        field = f"metadata.{key}"
        val = as_str(raw_val)
        if val is None:
            raise UnsentValidationError(f'"{field}" must be a string', "invalid_metadata", field=field)
        if len(val) > MAX_METADATA_VALUE_LENGTH or utf16_len(val) > MAX_METADATA_VALUE_LENGTH:
            raise UnsentValidationError(
                f'"{field}" is longer than {MAX_METADATA_VALUE_LENGTH} characters',
                "invalid_metadata",
                field=field,
            )
        if _CONTROL_RE.search(val) is not None:
            raise UnsentValidationError(
                f'"{field}" contains a control character',
                "invalid_metadata",
                field=field,
            )
        out[key] = val

    try:
        encoded = json.dumps(out, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    except UnicodeEncodeError:
        raise UnsentValidationError(
            '"metadata" contains characters that cannot be encoded as UTF-8',
            "invalid_metadata",
            field="metadata",
        ) from None
    if len(encoded) > MAX_METADATA_BYTES:
        raise UnsentValidationError(
            f'"metadata" is {len(encoded)} bytes when serialized (maximum {MAX_METADATA_BYTES})',
            "invalid_metadata",
            field="metadata",
        )
    return out


def validate_priority_filter(value: Any) -> Optional[EmailPriority]:
    if value is None or value == "":
        return None
    p = as_str(value)
    if p is None or p not in PRIORITIES:
        raise UnsentValidationError('"priority" must be one of high, normal, bulk')
    return cast(EmailPriority, p)


def metadata_filter_query(value: Any) -> Dict[str, str]:
    """Convert ``metadata`` filter mapping into ``metadata.<key>=<value>`` query params."""
    query: Dict[str, str] = {}
    if value is None:
        return query
    if not isinstance(value, Mapping):
        raise UnsentValidationError('"metadata" filter must be a mapping of string values')
    if len(value) > MAX_METADATA_FILTERS:
        raise UnsentValidationError(
            f'"metadata" filter has {len(value)} keys (maximum {MAX_METADATA_FILTERS})'
        )
    for raw_key, raw_val in value.items():
        key = as_str(raw_key)
        if key is None or len(key) > 40 or _METADATA_KEY_RE.fullmatch(key) is None:
            shown = short(key) if key is not None else f"<{type_name(raw_key)}>"
            raise UnsentValidationError(
                f"metadata filter key {shown} is invalid: use 1-40 characters from A-Z a-z 0-9 _ . -"
            )
        val = as_str(raw_val)
        if val is None or not val or len(val) > MAX_METADATA_VALUE_LENGTH or utf16_len(val) > MAX_METADATA_VALUE_LENGTH:
            raise UnsentValidationError(
                f'metadata filter "{key}" must be a non-empty string of at most {MAX_METADATA_VALUE_LENGTH} characters'
            )
        _check_utf8(val, "validation_error", f"metadata.{key}")
        query[f"metadata.{key}"] = val
    return query
