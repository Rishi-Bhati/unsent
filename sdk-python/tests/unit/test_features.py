"""reply_to, headers, priority, metadata, list filters, senders(), queued_by_priority and new email fields."""

from __future__ import annotations

import datetime as dt

import pytest

from helpers import API_KEY, accepted, api_error, resp, verify_signed
from unsent import (
    EmailDetail,
    QueuedByPriority,
    Sender,
    SenderApiKey,
    SenderProvider,
    SendersResult,
    UnsentNotFoundError,
    UnsentPermissionError,
    UnsentRequestError,
    UnsentValidationError,
)

UTC = dt.timezone.utc
BASE_MSG = dict(to="a@b.co", subject="s", text="t")


def setup(flavor, handler=None, **extra):
    extra.setdefault("max_retries", 0)
    return flavor.make(handler or (lambda r, n: accepted()), **extra)


def row(**over):
    d = {
        "id": 9,
        "to": ["a@b.co"],
        "subject": "Hello",
        "html_body": "<p>Hi</p>",
        "text_body": "Hi",
        "from_email": "news@example.com",
        "from_name": "Example News",
        "status": "sent",
        "attempts": 1,
        "created_at": 1780000000000,
        "updated_at": 1780000005000,
        "attachments": [],
        "reply_to": "support@example.com",
        "headers": {"List-Id": "News <news.example.com>"},
        "priority": "high",
        "metadata": {"project": "acme", "category": "confirm"},
        "api_key_id": "key_1a2b3c4d",
        "provider_message_id": "4ef9",
    }
    d.update(over)
    return d


class TestSendNewOptions:
    def test_maps_new_options_to_wire_in_signed_body(self, flavor):
        m, c = setup(flavor)
        flavor.run(
            c.send(
                **BASE_MSG,
                reply_to="  Support@Example.com ",
                headers={
                    "List-Unsubscribe": "<https://example.com/u/abc>, <mailto:unsub@example.com?subject=abc>",
                    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
                    "List-Id": "Example News <news.example.com>",
                },
                priority="bulk",
                metadata={"instance": "bydel-1", "project": "acme"},
            )
        )
        req = m.calls[0]
        assert verify_signed(req) is True
        assert req.json["reply_to"] == "Support@Example.com"
        assert req.json["headers"] == {
            "List-Unsubscribe": "<https://example.com/u/abc>, <mailto:unsub@example.com?subject=abc>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            "List-Id": "Example News <news.example.com>",
        }
        assert req.json["priority"] == "bulk"
        assert req.json["metadata"] == {"instance": "bydel-1", "project": "acme"}

    def test_omits_fields_when_absent_none_or_empty(self, flavor):
        m, c = setup(flavor)
        flavor.run(c.send(**BASE_MSG))
        flavor.run(c.send(**BASE_MSG, reply_to="", headers={}, metadata={}))
        flavor.run(c.send(**BASE_MSG, reply_to=None, headers=None, priority=None, metadata=None))
        flavor.run(c.send(**BASE_MSG, reply_to="   "))
        for req in m.calls:
            for k in ("reply_to", "headers", "priority", "metadata"):
                assert k not in req.json
            assert sorted(req.json.keys()) == ["html", "idempotency_key", "subject", "text", "to"]

    def test_matches_header_names_case_insensitively_and_sends_canonical_casing(self, flavor):
        m, c = setup(flavor)
        flavor.run(
            c.send(
                **BASE_MSG,
                headers={
                    "LIST-ID": " News <news.example.com> ",
                    "list-unsubscribe": "<https://x.co/u>",
                    "List-UNSUBSCRIBE-post": "List-Unsubscribe=One-Click",
                },
            )
        )
        assert m.calls[0].json["headers"] == {
            "List-Id": "News <news.example.com>",
            "List-Unsubscribe": "<https://x.co/u>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }

    @pytest.mark.parametrize("priority", ["high", "normal", "bulk"])
    def test_sends_priority(self, flavor, priority):
        m, c = setup(flavor)
        flavor.run(c.send(**BASE_MSG, priority=priority))
        assert m.calls[0].json["priority"] == priority

    def test_reuses_body_and_keeps_new_fields_across_retries(self, flavor, fake_time):
        m, c = setup(
            flavor,
            lambda r, n: api_error(503, "internal_error") if n == 1 else accepted(),
            max_retries=2,
        )
        flavor.run(c.send(**BASE_MSG, reply_to="r@x.co", priority="high", metadata={"a": "b"}))
        assert len(m.calls) == 2
        assert m.calls[1].json["reply_to"] == "r@x.co"
        assert m.calls[1].json["priority"] == "high"
        assert m.calls[1].json["metadata"] == {"a": "b"}
        assert m.calls[1].json["idempotency_key"] == m.calls[0].json["idempotency_key"]

    def test_does_not_copy_new_fields_into_http_headers(self, flavor):
        m, c = setup(flavor)
        flavor.run(c.send(**BASE_MSG, reply_to="r@x.co", headers={"List-Id": "a <b.c>"}))
        for h in ("Reply-To", "List-Id", "List-Unsubscribe", "X-Priority"):
            assert not m.calls[0].has(h)


VALIDATION_CASES = [
    # reply_to
    ("reply_to: not a string", {"reply_to": 5}, "invalid_reply_to", "reply_to"),
    ("reply_to: list", {"reply_to": ["a@b.co"]}, "invalid_reply_to", "reply_to"),
    ("reply_to: dict", {"reply_to": {"email": "a@b.co"}}, "invalid_reply_to", "reply_to"),
    ("reply_to: no @", {"reply_to": "nobody"}, "invalid_reply_to", "reply_to"),
    ("reply_to: name + brackets", {"reply_to": "Me <a@b.co>"}, "invalid_reply_to", "reply_to"),
    ("reply_to: two addresses", {"reply_to": "a@b.co, c@d.co"}, "invalid_reply_to", "reply_to"),
    ("reply_to: space inside", {"reply_to": "a b@c.co"}, "invalid_reply_to", "reply_to"),
    ("reply_to: quotes", {"reply_to": '"a"@b.co'}, "invalid_reply_to", "reply_to"),
    ("reply_to: LF", {"reply_to": "a@b.co\nBcc: x@y.co"}, "invalid_reply_to", "reply_to"),
    ("reply_to: CR", {"reply_to": "a@b.co\rx"}, "invalid_reply_to", "reply_to"),
    ("reply_to: NUL", {"reply_to": "a@b.co\0x"}, "invalid_reply_to", "reply_to"),
    ("reply_to: control char", {"reply_to": "a\x07@b.co"}, "invalid_reply_to", "reply_to"),
    ("reply_to: 255 chars", {"reply_to": "a" * 243 + "@example.com"}, "invalid_reply_to", "reply_to"),
    # headers
    ("headers: list", {"headers": []}, "invalid_headers", "headers"),
    ("headers: string", {"headers": "List-Id: x <y.z>"}, "invalid_headers", "headers"),
    ("headers: int", {"headers": 1}, "invalid_headers", "headers"),
    ("headers: duplicate names differing in case", {"headers": {"List-Id": "a <b.c>", "list-id": "a <b.c>"}}, "invalid_headers", "headers"),
    ("headers: not allowed name", {"headers": {"X-Custom": "v"}}, "header_not_allowed", "headers.X-Custom"),
    ("headers: Subject", {"headers": {"Subject": "v"}}, "header_not_allowed", "headers.Subject"),
    ("headers: Bcc", {"headers": {"Bcc": "a@b.co"}}, "header_not_allowed", "headers.Bcc"),
    ("headers: name with CRLF", {"headers": {"List-Id\r\nBcc": "a@b.co"}}, "header_not_allowed", None),
    ("headers: non-str key", {"headers": {1: "v"}}, "header_not_allowed", "headers"),
    ("headers: non-string value", {"headers": {"List-Id": 5}}, "invalid_header_value", "headers.List-Id"),
    ("headers: null value", {"headers": {"List-Id": None}}, "invalid_header_value", "headers.List-Id"),
    ("headers: blank value", {"headers": {"List-Id": "   "}}, "invalid_header_value", "headers.List-Id"),
    ("headers: LF in value", {"headers": {"List-Id": "a <b.c>\nBcc: x@y.co"}}, "invalid_header_value", "headers.List-Id"),
    ("headers: CR in value", {"headers": {"List-Id": "a <b.c>\rx"}}, "invalid_header_value", "headers.List-Id"),
    ("headers: NUL in value", {"headers": {"List-Id": "a <b.c>\0x"}}, "invalid_header_value", "headers.List-Id"),
    ("headers: DEL in value", {"headers": {"List-Id": "a <b.c>\x7fx"}}, "invalid_header_value", "headers.List-Id"),
    ("headers: value over 998 chars", {"headers": {"List-Unsubscribe": f"<https://x.co/{'a' * 990}>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: no brackets", {"headers": {"List-Unsubscribe": "https://x.co/u"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: http not https", {"headers": {"List-Unsubscribe": "<http://x.co/u>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: other scheme", {"headers": {"List-Unsubscribe": "<javascript:alert(1)>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: empty URI", {"headers": {"List-Unsubscribe": "<https:>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: unterminated", {"headers": {"List-Unsubscribe": "<https://x.co/u"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: trailing comma", {"headers": {"List-Unsubscribe": "<https://x.co/u>,"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: junk between entries", {"headers": {"List-Unsubscribe": "<https://x.co/u> junk <mailto:a@b.co>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe: space in URI", {"headers": {"List-Unsubscribe": "<https://x.co/a b>"}}, "invalid_header_value", "headers.List-Unsubscribe"),
    ("List-Unsubscribe-Post: wrong value", {"headers": {"List-Unsubscribe": "<https://x.co/u>", "List-Unsubscribe-Post": "one-click"}}, "invalid_header_value", "headers.List-Unsubscribe-Post"),
    ("List-Unsubscribe-Post: without List-Unsubscribe", {"headers": {"List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}}, "invalid_header_value", "headers.List-Unsubscribe-Post"),
    ("List-Unsubscribe-Post: only mailto", {"headers": {"List-Unsubscribe": "<mailto:u@x.co>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}}, "invalid_header_value", "headers.List-Unsubscribe-Post"),
    ("List-Id: no <id>", {"headers": {"List-Id": "Example News"}}, "invalid_header_value", "headers.List-Id"),
    ("List-Id: empty <>", {"headers": {"List-Id": "News <>"}}, "invalid_header_value", "headers.List-Id"),
    ("List-Id: text after <id>", {"headers": {"List-Id": "News <a.b> tail"}}, "invalid_header_value", "headers.List-Id"),
    ("List-Id: space in id", {"headers": {"List-Id": "News <a b>"}}, "invalid_header_value", "headers.List-Id"),
    ("List-Id: over 255 chars", {"headers": {"List-Id": f"{'a' * 250} <a.b>"}}, "invalid_header_value", "headers.List-Id"),
    # priority
    ("priority: unknown", {"priority": "urgent"}, "invalid_priority", "priority"),
    ("priority: wrong case", {"priority": "HIGH"}, "invalid_priority", "priority"),
    ("priority: number", {"priority": 1}, "invalid_priority", "priority"),
    ("priority: empty string", {"priority": ""}, "invalid_priority", "priority"),
    ("priority: list", {"priority": ["high"]}, "invalid_priority", "priority"),
    # metadata
    ("metadata: list", {"metadata": []}, "invalid_metadata", "metadata"),
    ("metadata: string", {"metadata": "a=b"}, "invalid_metadata", "metadata"),
    ("metadata: 21 keys", {"metadata": {f"k{i}": "v" for i in range(21)}}, "invalid_metadata", "metadata"),
    ("metadata: bad key chars", {"metadata": {"a b": "v"}}, "invalid_metadata", "metadata.a b"),
    ("metadata: empty key", {"metadata": {"": "v"}}, "invalid_metadata", "metadata."),
    ("metadata: key 41 chars", {"metadata": {"k" * 41: "v"}}, "invalid_metadata", None),
    ("metadata: unicode key", {"metadata": {"ключ": "v"}}, "invalid_metadata", None),
    ("metadata: non-str key", {"metadata": {1: "v"}}, "invalid_metadata", "metadata"),
    ("metadata: number value", {"metadata": {"a": 1}}, "invalid_metadata", "metadata.a"),
    ("metadata: null value", {"metadata": {"a": None}}, "invalid_metadata", "metadata.a"),
    ("metadata: nested value", {"metadata": {"a": {"b": "c"}}}, "invalid_metadata", "metadata.a"),
    ("metadata: value 257 chars", {"metadata": {"a": "x" * 257}}, "invalid_metadata", "metadata.a"),
    ("metadata: control char in value", {"metadata": {"a": "x\ny"}}, "invalid_metadata", "metadata.a"),
    ("metadata: tab in value", {"metadata": {"a": "x\ty"}}, "invalid_metadata", "metadata.a"),
    ("metadata: over 4096 bytes", {"metadata": {f"key{i}": "x" * 256 for i in range(20)}}, "invalid_metadata", "metadata"),
    ("metadata: over 4096 bytes multibyte", {"metadata": {f"k{i}": "€" * 256 for i in range(6)}}, "invalid_metadata", "metadata"),
]


class TestSendValidationAndHints:
    @pytest.mark.parametrize("name,extra,code,field", VALIDATION_CASES, ids=[c[0] for c in VALIDATION_CASES])
    def test_rejects_client_side_without_request(self, flavor, name, extra, code, field):
        m, c = setup(flavor)
        err = flavor.raises(lambda: c.send(**BASE_MSG, **extra))
        assert isinstance(err, UnsentValidationError)
        assert err.code == code
        if field is not None:
            assert err.field == field
        assert m.calls == []

    def test_accepts_exact_limits(self, flavor):
        m, c = setup(flavor)
        reply_to = ("a" * 64 + "@" + "b" * 184 + ".co")[:254]
        meta = {f"k{i}": "v" for i in range(19)}
        meta["k" * 39 + "z"] = "x" * 256
        flavor.run(
            c.send(
                **BASE_MSG,
                reply_to=reply_to,
                headers={
                    "List-Unsubscribe": f"<https://x.co/{'a' * 100}>, <mailto:u@x.co?subject=a,b>",
                    "List-Id": f"{'x' * 243} <a.b>",
                },
                metadata=meta,
            )
        )
        assert len(m.calls) == 1

    def test_accepts_tab_in_header_value_and_unicode_in_metadata(self, flavor):
        m, c = setup(flavor)
        flavor.run(
            c.send(
                **BASE_MSG,
                headers={"List-Id": "News\tletter <a.b>"},
                metadata={"name": "Grüße 日本語 🎉"},
            )
        )
        assert m.calls[0].json["headers"]["List-Id"] == "News\tletter <a.b>"
        assert m.calls[0].json["metadata"]["name"] == "Grüße 日本語 🎉"

    def test_surfaces_server_side_field_and_hint(self, flavor):
        m, c = setup(
            flavor,
            lambda r, n: resp({"error": "Header not allowed", "code": "header_not_allowed", "field": "headers.X-Foo"}, 400),
        )
        err = flavor.raises(lambda: c.send(**BASE_MSG))
        assert isinstance(err, UnsentRequestError)
        assert err.status == 400 and err.code == "header_not_allowed" and err.field == "headers.X-Foo"
        assert err.hint is not None and "List-Unsubscribe" in err.hint

    def test_sender_not_allowed_hint(self, flavor):
        m, c = setup(flavor, lambda r, n: api_error(403, "sender_not_allowed", "Sender not allowed", "other@example.com"))
        err = flavor.raises(lambda: c.send(**BASE_MSG))
        assert isinstance(err, UnsentPermissionError)
        assert err.code == "sender_not_allowed"
        assert err.hint == "This API key may only send from its allowed from addresses; see GET /api/senders."
        assert "other@example.com" in str(err)

    @pytest.mark.parametrize(
        "code,needle",
        [
            ("invalid_reply_to", "reply_to"),
            ("invalid_headers", "headers"),
            ("invalid_header_value", "List-Unsubscribe"),
            ("invalid_priority", "priority"),
            ("invalid_metadata", "metadata"),
        ],
    )
    def test_hints_for_new_server_codes(self, flavor, code, needle):
        m, c = setup(flavor, lambda r, n: api_error(400, code, "Bad"))
        err = flavor.raises(lambda: c.send(**BASE_MSG))
        assert err.code == code and err.hint is not None and needle in err.hint

    def test_409_conflict_with_null_id_leaves_existing_email_id_none(self, flavor):
        from unsent import UnsentConflictError

        m, c = setup(
            flavor,
            lambda r, n: resp({"error": "Idempotency key was already used for a different email", "code": "idempotency_key_conflict", "id": None}, 409),
        )
        err = flavor.raises(lambda: c.send(**BASE_MSG, idempotency_key="shared-key"))
        assert isinstance(err, UnsentConflictError)
        assert err.code == "idempotency_key_conflict"
        assert err.existing_email_id is None

    def test_forbidden_and_server_misconfigured_error_mapping(self, flavor):
        from unsent import UnsentServerError

        _, c403 = setup(flavor, lambda r, n: api_error(403, "forbidden", "Forbidden"))
        err403 = flavor.raises(lambda: c403.status())
        assert isinstance(err403, UnsentPermissionError)
        assert err403.code == "forbidden" and "admin dashboard session" in err403.hint

        m500, c500 = setup(flavor, lambda r, n: api_error(500, "server_misconfigured", "Server misconfiguration"), max_retries=3)
        err500 = flavor.raises(lambda: c500.send(**BASE_MSG))
        assert isinstance(err500, UnsentServerError)
        assert err500.code == "server_misconfigured" and "missing configuration" in err500.hint
        assert len(m500.calls) == 1  # never retried


class TestListAndIterateFilters:
    def test_sends_priority_and_metadata_query_params(self, flavor):
        m, c = setup(flavor, lambda r, n: resp({"emails": [], "total": 0, "limit": 100, "offset": 0}))
        flavor.run(
            c.emails.list(
                priority="bulk",
                metadata={"project": "acme", "cat.egory-1_x": "a b&c=d"},
                status="sent",
            )
        )
        q = m.calls[0].query
        assert q == {
            "priority": "bulk",
            "metadata.project": "acme",
            "metadata.cat.egory-1_x": "a b&c=d",
            "status": "sent",
        }

    def test_omits_empty_metadata_filter(self, flavor):
        m, c = setup(flavor, lambda r, n: resp({"emails": [], "total": 0, "limit": 100, "offset": 0}))
        flavor.run(c.emails.list(metadata={}))
        assert m.calls[0].query == {}

    def test_iterate_keeps_filters_on_every_page(self, flavor):
        all_rows = [row(id=i + 1) for i in range(3)]

        def h(rec, n):
            off = int(rec.query.get("offset", 0))
            return resp({"emails": all_rows[off : off + 2], "total": 3, "limit": 2, "offset": off})

        m, c = setup(flavor, h)
        ids = [e.id for e in flavor.collect(c.emails.iterate(limit=2, priority="high", metadata={"project": "acme"}))]
        assert ids == [1, 2, 3]
        assert len(m.calls) == 2
        for call in m.calls:
            assert call.query["priority"] == "high"
            assert call.query["metadata.project"] == "acme"

    def test_accepts_exactly_5_metadata_filters(self, flavor):
        m, c = setup(flavor, lambda r, n: resp({"emails": [], "total": 0}))
        flavor.run(c.emails.list(metadata={"a": "1", "b": "2", "c": "3", "d": "4", "e": "5"}))
        assert len(m.calls[0].query) == 5

    @pytest.mark.parametrize(
        "opts",
        [
            {"priority": "urgent"},
            {"priority": 1},
            {"metadata": {"a": "1", "b": "2", "c": "3", "d": "4", "e": "5", "f": "6"}},
            {"metadata": {"a b": "x"}},
            {"metadata": {"a&priority": "x"}},
            {"metadata": {"": "x"}},
            {"metadata": {"k" * 41: "x"}},
            {"metadata": {1: "x"}},
            {"metadata": {"a": 1}},
            {"metadata": {"a": ""}},
            {"metadata": {"a": "x" * 257}},
            {"metadata": ["a"]},
            {"metadata": "a=b"},
        ],
    )
    def test_rejects_invalid_filters_without_request(self, flavor, opts):
        m, c = setup(flavor, lambda r, n: resp({"emails": [], "total": 0}))
        assert isinstance(flavor.raises(lambda: c.emails.list(**opts)), UnsentValidationError)
        if "offset" not in opts:
            with pytest.raises(UnsentValidationError):
                c.emails.iterate(**opts)
        assert m.calls == []

    def test_combines_priority_and_metadata_with_all_existing_list_filters(self, flavor):
        m, c = setup(flavor, lambda r, n: resp({"emails": [], "total": 0, "limit": 25, "offset": 5}))
        flavor.run(
            c.emails.list(
                limit=25,
                offset=5,
                status="queued",
                search="welcome",
                from_="2026-01-01",
                to="2026-01-31",
                sort="created_at_asc",
                priority="high",
                metadata={"project": "acme"},
            )
        )
        assert m.calls[0].query == {
            "limit": "25",
            "offset": "5",
            "status": "queued",
            "q": "welcome",
            "from": "2026-01-01",
            "to": "2026-01-31",
            "sort": "created_at_asc",
            "priority": "high",
            "metadata.project": "acme",
        }


class TestNewEmailMapping:
    def test_maps_list_rows(self, flavor):
        m, c = setup(flavor, lambda r, n: resp({"emails": [row()], "total": 1, "limit": 100, "offset": 0}))
        e = flavor.run(c.emails.list()).emails[0]
        assert e.reply_to == "support@example.com"
        assert e.headers == {"List-Id": "News <news.example.com>"}
        assert e.priority == "high"
        assert e.metadata == {"project": "acme", "category": "confirm"}
        assert e.api_key_id == "key_1a2b3c4d"
        assert e.provider_message_id == "4ef9"
        assert not hasattr(e, "events")

    def test_maps_detail_including_events(self, flavor):
        m, c = setup(
            flavor,
            lambda r, n: resp(
                {
                    "email": row(
                        events=[
                            {
                                "type": "bounced",
                                "recipient": "x@y.co",
                                "reason": "mailbox full",
                                "provider_event": "bounce",
                                "occurred_at": 1780000010000,
                                "received_at": 1780000011000,
                            },
                            {
                                "type": "delivered",
                                "recipient": "x@y.co",
                                "provider_event": "delivered",
                                "occurred_at": 1780000020000,
                                "received_at": 1780000021000,
                            },
                            "junk",
                        ]
                    )
                }
            ),
        )
        e = flavor.run(c.emails.get(9))
        assert isinstance(e, EmailDetail)
        assert len(e.events) == 3
        assert (e.events[0].type, e.events[0].recipient, e.events[0].reason, e.events[0].provider_event) == (
            "bounced",
            "x@y.co",
            "mailbox full",
            "bounce",
        )
        assert e.events[0].occurred_at == dt.datetime(2026, 5, 28, 20, 26, 50, tzinfo=UTC)
        assert e.events[0].received_at == dt.datetime(2026, 5, 28, 20, 26, 51, tzinfo=UTC)
        assert (e.events[1].type, e.events[1].reason) == ("delivered", None)
        assert (e.events[2].type, e.events[2].recipient) == ("", None)

    def test_defaults_sensibly_for_older_servers(self, flavor):
        old = row()
        for k in ("reply_to", "headers", "priority", "metadata", "api_key_id", "provider_message_id"):
            del old[k]
        m, c = setup(flavor, lambda r, n: resp({"email": old}))
        e = flavor.run(c.emails.get(9))
        assert (e.reply_to, e.headers, e.priority, e.metadata, e.api_key_id, e.provider_message_id, e.events) == (
            None,
            {},
            "normal",
            {},
            None,
            None,
            [],
        )

    def test_degrades_junk_values_and_tolerates_json_strings(self, flavor):
        m, c = setup(
            flavor,
            lambda r, n: resp(
                {
                    "email": row(
                        reply_to={"x": 1},
                        headers='{"List-Id":"a <b.c>","X":5}',
                        priority="urgent",
                        metadata={"ok": "v", "num": 1, "nested": {"a": 1}},
                        api_key_id=["x"],
                        provider_message_id=None,
                        events="nope",
                    )
                }
            ),
        )
        e = flavor.run(c.emails.get(9))
        assert e.reply_to is None
        assert e.headers == {"List-Id": "a <b.c>"}
        assert e.priority == "normal"
        assert e.metadata == {"ok": "v"}
        assert e.api_key_id is None
        assert e.provider_message_id is None
        assert e.events == []


class TestStatusQueuedByPriority:
    def test_maps_queued_by_priority_when_present(self, flavor):
        m, c = setup(
            flavor,
            lambda r, n: resp(
                {
                    "queued": 120,
                    "sending": 1,
                    "sent": 5000,
                    "failed": 3,
                    "queued_by_priority": {"high": 0, "normal": 20, "bulk": 100},
                }
            ),
        )
        s = flavor.run(c.status())
        assert (s.queued, s.sending, s.sent, s.failed) == (120, 1, 5000, 3)
        assert s.queued_by_priority == QueuedByPriority(high=0, normal=20, bulk=100)

    def test_leaves_none_for_older_servers_and_tolerates_junk(self, flavor):
        _, c1 = setup(flavor, lambda r, n: resp({"queued": 1, "sending": 0, "sent": 2, "failed": 0}))
        assert flavor.run(c1.status()).queued_by_priority is None

        _, c2 = setup(flavor, lambda r, n: resp({"queued": 1, "queued_by_priority": "x"}))
        assert flavor.run(c2.status()).queued_by_priority is None

        _, c3 = setup(flavor, lambda r, n: resp({"queued_by_priority": {"high": "x", "bulk": 4}}))
        assert flavor.run(c3.status()).queued_by_priority == QueuedByPriority(high=0, normal=0, bulk=4)


class TestSenders:
    WIRE = {
        "senders": [
            {
                "email": "news@example.com",
                "name": "Example News",
                "requires_provider_id": False,
                "providers": [
                    {
                        "id": "prov_abc123",
                        "name": "Resend main",
                        "type": "resend",
                        "routing_policy": "priority",
                        "is_default": True,
                        "priority": 1,
                        "daily_limit": 0,
                        "daily_sent_today": 12,
                    }
                ],
            },
            {
                "email": "fallback@example.com",
                "name": None,
                "requires_provider_id": True,
                "providers": [
                    {
                        "id": None,
                        "name": "Environment SMTP",
                        "type": "smtp",
                        "routing_policy": "direct_only",
                        "is_default": False,
                        "priority": None,
                        "daily_limit": 0,
                        "daily_sent_today": None,
                    }
                ],
            },
        ],
        "default_sender": "news@example.com",
        "api_key": {"id": "root", "label": "Environment key", "restricted": False},
    }

    def test_calls_get_senders_with_api_key_only_and_maps(self, flavor):
        m, c = setup(flavor, lambda r, n: resp(self.WIRE))
        r = flavor.run(c.senders())
        assert m.calls[0].method == "GET"
        assert m.calls[0].path == "/api/senders"
        assert m.calls[0].header("X-API-Key") == API_KEY
        assert not m.calls[0].has("X-Signature")
        assert r == SendersResult(
            senders=[
                Sender(
                    email="news@example.com",
                    name="Example News",
                    requires_provider_id=False,
                    providers=[
                        SenderProvider(
                            id="prov_abc123",
                            name="Resend main",
                            type="resend",
                            routing_policy="priority",
                            is_default=True,
                            priority=1,
                            daily_limit=0,
                            daily_sent_today=12,
                        )
                    ],
                ),
                Sender(
                    email="fallback@example.com",
                    name=None,
                    requires_provider_id=True,
                    providers=[
                        SenderProvider(
                            id=None,
                            name="Environment SMTP",
                            type="smtp",
                            routing_policy="direct_only",
                            is_default=False,
                            priority=None,
                            daily_limit=0,
                            daily_sent_today=None,
                        )
                    ],
                ),
            ],
            default_sender="news@example.com",
            api_key=SenderApiKey(id="root", label="Environment key", restricted=False),
        )

    def test_handles_empty_senders_and_restricted_key(self, flavor):
        _, c = setup(
            flavor,
            lambda r, n: resp(
                {"senders": [], "default_sender": None, "api_key": {"id": "key_1a2b3c4d", "label": "Bydel 1", "restricted": True}}
            ),
        )
        r = flavor.run(c.senders())
        assert r == SendersResult(
            senders=[],
            default_sender=None,
            api_key=SenderApiKey(id="key_1a2b3c4d", label="Bydel 1", restricted=True),
        )

    def test_tolerates_missing_parts_and_junk_entries(self, flavor):
        _, c = setup(
            flavor,
            lambda r, n: resp({"senders": [{"email": "a@b.co"}, 5, {"providers": [None, {"id": 3, "priority": "x", "daily_limit": "7"}]}]}),
        )
        r = flavor.run(c.senders())
        assert r.default_sender is None and r.api_key is None
        assert r.senders[0] == Sender(email="a@b.co", name=None, requires_provider_id=False, providers=[])
        assert r.senders[1] == Sender(email="", name=None, requires_provider_id=False, providers=[])
        assert r.senders[2].providers[1] == SenderProvider(
            id="3",
            name="",
            type="",
            routing_policy="priority",
            is_default=False,
            priority=None,
            daily_limit=7,
            daily_sent_today=None,
        )

    @pytest.mark.parametrize("payload", [[], {"senders": "x"}])
    def test_rejects_invalid_senders_shape(self, flavor, payload):
        _, c = setup(flavor, lambda r, n: resp(payload))
        assert flavor.raises(lambda: c.senders()).code == "invalid_response"

    def test_maps_errors_and_validates_per_call_options(self, flavor):
        _, c401 = setup(flavor, lambda r, n: api_error(401, "invalid_api_key"))
        err401 = flavor.raises(lambda: c401.senders())
        assert err401.status == 401 and err401.hint is not None and "api_key" in err401.hint

        _, c404 = setup(flavor, lambda r, n: api_error(404, "not_found"))
        assert isinstance(flavor.raises(lambda: c404.senders()), UnsentNotFoundError)

        _, c_empty = setup(flavor, lambda r, n: resp({}))
        assert flavor.run(c_empty.senders()) == SendersResult(senders=[], default_sender=None, api_key=None)

        _, c_ok = setup(flavor, lambda r, n: resp(self.WIRE))
        assert isinstance(flavor.raises(lambda: c_ok.senders(timeout=-1)), UnsentValidationError)
