"""verify_webhook() tests (CONTRACT U4 §4.2; sdk/SPEC.md §9). Independent HMAC signing in tests."""

from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import time

import pytest

from unsent import (
    UnsentError,
    UnsentValidationError,
    UnsentWebhookError,
    WebhookBounceDetail,
    WebhookComplaintDetail,
    WebhookDeliveredDetail,
    WebhookEmailBounced,
    WebhookEmailComplained,
    WebhookEmailData,
    WebhookEmailDelivered,
    WebhookEmailFailed,
    WebhookEmailSent,
    WebhookProviderInfo,
    WebhookTest,
    WebhookTestData,
    WebhookUnknownEvent,
    verify_webhook,
)

UTC = dt.timezone.utc
SECRET = "whsec_dGVzdC1zZWNyZXQtZm9yLXVuc2VudC13ZWJob29rcw0"
NOW = 1_765_700_000  # seconds


def sign(secret: str, webhook_id: str, ts: object, body: bytes | str) -> str:
    body_bytes = body.encode("utf-8") if isinstance(body, str) else body
    msg = f"{webhook_id}.{ts}.".encode("utf-8") + body_bytes
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def payload_object(**over):
    obj = {
        "id": "evt_0123456789abcdef0123456789abcdef",
        "type": "email.sent",
        "created_at": 1_765_699_999_000,
        "data": {
            "email_id": 123,
            "status": "sent",
            "idempotency_key": "bydel:msg:42",
            "metadata": {"project": "acme", "category": "confirm"},
            "api_key_id": "key_1a2b3c4d",
            "to": ["user@example.org"],
            "from": "news@example.com",
            "subject": "Confirm your subscription",
            "priority": "high",
            "attempts": 1,
            "provider": {"id": "prov_abc123", "name": "Resend main", "type": "resend"},
            "provider_message_id": "4ef9",
            "error": None,
            "event": None,
        },
    }
    obj.update(over)
    return obj


def make_delivery(*, body: str | None = None, secret: str = SECRET, webhook_id: str = "evt_0123456789abcdef0123456789abcdef", ts: int = NOW, payload: dict | None = None):
    raw_body = body if body is not None else json.dumps(payload_object(**(payload or {})), separators=(",", ":"))
    headers = {
        "Unsent-Webhook-Id": webhook_id,
        "Unsent-Webhook-Timestamp": str(ts),
        "Unsent-Signature": f"v1={sign(secret, webhook_id, ts, raw_body)}",
        "Content-Type": "application/json",
    }
    return raw_body, headers


class TestSpecVector:
    # Keep in sync with sdk/SPEC.md §9.
    SECRET_VEC = "whsec_dGVzdC1zZWNyZXQtZm9yLXVuc2VudC13ZWJob29rcw0"
    ID_VEC = "evt_0123456789abcdef0123456789abcdef"
    TS_VEC = "1765700000"
    BODY_VEC = (
        '{"id":"evt_0123456789abcdef0123456789abcdef","type":"email.sent","created_at":1765699999000,'
        '"data":{"email_id":123,"status":"sent","idempotency_key":"bydel:msg:42","metadata":{"project":"acme"},'
        '"api_key_id":"key_1a2b3c4d","to":["user@example.org"],"from":"news@example.com",'
        '"subject":"Confirm your subscription","priority":"high","attempts":1,'
        '"provider":{"id":"prov_abc123","name":"Resend main","type":"resend"},'
        '"provider_message_id":"4ef9","error":null,"event":null}}'
    )
    SIG_VEC = "df6b1058a7ab817a59a66a1463f23e6774138e3869dfedb6f70eadeab9435125"

    def test_signature_matches_spec_vector(self):
        assert sign(self.SECRET_VEC, self.ID_VEC, self.TS_VEC, self.BODY_VEC) == self.SIG_VEC

    def test_verifies_and_parses_spec_vector(self):
        ev = verify_webhook(
            payload=self.BODY_VEC,
            headers={
                "unsent-webhook-id": self.ID_VEC,
                "unsent-webhook-timestamp": self.TS_VEC,
                "unsent-signature": f"v1={self.SIG_VEC}",
            },
            secret=self.SECRET_VEC,
            now=1_765_700_000,
        )
        assert ev == WebhookEmailSent(
            id=self.ID_VEC,
            type="email.sent",
            created_at=dt.datetime.fromtimestamp(1_765_699_999, tz=UTC),
            data=WebhookEmailData(
                email_id=123,
                status="sent",
                idempotency_key="bydel:msg:42",
                metadata={"project": "acme"},
                api_key_id="key_1a2b3c4d",
                to=["user@example.org"],
                from_="news@example.com",
                subject="Confirm your subscription",
                priority="high",
                attempts=1,
                provider=WebhookProviderInfo(id="prov_abc123", name="Resend main", type="resend"),
                provider_message_id="4ef9",
                error=None,
                event=None,
            ),
        )

    def test_rejects_spec_vector_with_one_changed_byte(self):
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(
                payload=self.BODY_VEC.replace('"attempts":1', '"attempts":2'),
                headers={
                    "Unsent-Webhook-Id": self.ID_VEC,
                    "Unsent-Webhook-Timestamp": self.TS_VEC,
                    "Unsent-Signature": f"v1={self.SIG_VEC}",
                },
                secret=self.SECRET_VEC,
                now=1_765_700_000,
            )
        assert ei.value.code == "invalid_webhook_signature"


class TestAccepting:
    def test_accepts_str_bytes_bytearray_and_memoryview(self):
        body, headers = make_delivery()
        raw_bytes = body.encode("utf-8")
        for payload in (body, raw_bytes, bytearray(raw_bytes), memoryview(raw_bytes)):
            ev = verify_webhook(payload, headers, SECRET, now=NOW)
            assert ev.type == "email.sent"

    def test_accepts_any_header_casing_and_list_values(self):
        body, headers = make_delivery()
        lower = {k.lower(): v for k, v in headers.items()}
        assert verify_webhook(body, lower, SECRET, now=NOW).type == "email.sent"
        upper = {k.upper(): [v] for k, v in headers.items()}
        assert verify_webhook(body, upper, SECRET, now=NOW).type == "email.sent"

    def test_accepts_http_message_and_starlette_headers(self):
        import email.message

        body, headers = make_delivery()
        msg = email.message.Message()
        for k, v in headers.items():
            msg[k] = v
        assert verify_webhook(body, msg, SECRET, now=NOW).type == "email.sent"
        starlette_headers = pytest.importorskip("starlette.datastructures").Headers(headers)
        assert verify_webhook(body, starlette_headers, SECRET, now=NOW).type == "email.sent"

    def test_verifies_non_ascii_body_byte_exactly(self):
        data = {**payload_object()["data"], "subject": "Grüße — 日本語 🎉"}
        body, headers = make_delivery(payload={"data": data})
        ev = verify_webhook(body, headers, SECRET, now=NOW)
        assert isinstance(ev, WebhookEmailSent) and ev.data.subject == "Grüße — 日本語 🎉"
        assert verify_webhook(body.encode("utf-8"), headers, SECRET, now=NOW).type == "email.sent"

    def test_sensitive_to_whitespace_pretty_print_fails(self):
        body, headers = make_delivery()
        pretty = json.dumps(json.loads(body), indent=2)
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(pretty, headers, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_signature"

    def test_accepts_multiple_v1_signatures_and_ignores_v2(self):
        body, headers = make_delivery()
        good = headers["Unsent-Signature"]
        bad = "v1=" + "0" * 64
        for sig_header in (
            f"{good} {bad}",
            f"{bad} {good}",
            f"{good}  {bad}",
            f"{bad}, {good}",
            f"v2=abc {bad} {good}",
        ):
            ev = verify_webhook(body, {**headers, "Unsent-Signature": sig_header}, SECRET, now=NOW)
            assert ev.type == "email.sent"

    def test_accepts_uppercase_hex_signature(self):
        body, headers = make_delivery()
        sig = "v1=" + headers["Unsent-Signature"][3:].upper()
        assert verify_webhook(body, {**headers, "Unsent-Signature": sig}, SECRET, now=NOW).type == "email.sent"

    def test_honors_tolerance_seconds_and_boundaries(self):
        for offset in (300, -300):
            b, h = make_delivery(ts=NOW + offset)
            assert verify_webhook(b, h, SECRET, now=NOW).type == "email.sent"
        b3600, h3600 = make_delivery(ts=NOW - 3600)
        assert verify_webhook(b3600, h3600, SECRET, tolerance_seconds=3600, now=NOW).type == "email.sent"
        b0, h0 = make_delivery(ts=NOW)
        assert verify_webhook(b0, h0, SECRET, tolerance_seconds=0, now=NOW).type == "email.sent"
        b1, h1 = make_delivery(ts=NOW + 1)
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b1, h1, SECRET, tolerance_seconds=0, now=NOW)
        assert ei.value.code == "webhook_timestamp_out_of_range"

    def test_uses_current_time_by_default_and_datetime_for_now(self):
        b, h = make_delivery(ts=int(time.time()))
        assert verify_webhook(b, h, SECRET).type == "email.sent"
        b2, h2 = make_delivery(ts=NOW)
        assert verify_webhook(b2, h2, SECRET, now=dt.datetime.fromtimestamp(NOW, tz=UTC)).type == "email.sent"
        assert verify_webhook(b2, h2, SECRET, now=dt.datetime.fromtimestamp(NOW, tz=UTC).replace(tzinfo=None)).type == "email.sent"


class TestRejecting:
    def test_rejects_tampered_body(self):
        b, h = make_delivery()
        for tampered in (b.replace('"high"', '"bulk"'), b + " "):
            with pytest.raises(UnsentWebhookError) as ei:
                verify_webhook(tampered, h, SECRET, now=NOW)
            assert ei.value.code == "invalid_webhook_signature"

    def test_rejects_wrong_secret_or_stripped_prefix(self):
        b, h = make_delivery(secret="whsec_other")
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, h, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_signature"

        b2, h2 = make_delivery()
        for wrong in ("whsec_other", SECRET[6:]):
            with pytest.raises(UnsentWebhookError) as ei2:
                verify_webhook(b2, h2, wrong, now=NOW)
            assert ei2.value.code == "invalid_webhook_signature"

    def test_rejects_changed_id_or_timestamp(self):
        b, h = make_delivery()
        with pytest.raises(UnsentWebhookError) as e1:
            verify_webhook(b, {**h, "Unsent-Webhook-Id": "evt_other"}, SECRET, now=NOW)
        assert e1.value.code == "invalid_webhook_signature"
        with pytest.raises(UnsentWebhookError) as e2:
            verify_webhook(b, {**h, "Unsent-Webhook-Timestamp": str(NOW + 1)}, SECRET, now=NOW)
        assert e2.value.code == "invalid_webhook_signature"

    def test_rejects_old_and_future_timestamps(self):
        for ts in (NOW - 301, NOW + 301, 1):
            b, h = make_delivery(ts=ts)
            with pytest.raises(UnsentWebhookError) as ei:
                verify_webhook(b, h, SECRET, now=NOW)
            assert ei.value.code == "webhook_timestamp_out_of_range"

    def test_rejects_when_all_multiple_signatures_are_wrong(self):
        b, h = make_delivery()
        hdr = f"v1={'a' * 64} v1={'b' * 64} v1={sign('whsec_x', 'evt_x', 1, 'x')}"
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, {**h, "Unsent-Signature": hdr}, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_signature"

    def test_caps_signature_candidates_at_10(self):
        b, h = make_delivery()
        good = h["Unsent-Signature"]
        ten_bad = " ".join(f"v1={i:064x}" for i in range(10))
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, {**h, "Unsent-Signature": f"{ten_bad} {good}"}, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_signature"

    def test_rejects_duplicate_webhook_id_headers_and_empty_signed_body(self):
        b, h = make_delivery()
        with pytest.raises(UnsentWebhookError) as e_dup:
            verify_webhook(b, {**h, "Unsent-Webhook-Id": ["evt_1", "evt_2"]}, SECRET, now=NOW)
        assert e_dup.value.code == "invalid_webhook_signature"

        b_empty, h_empty = make_delivery(body="")
        with pytest.raises(UnsentWebhookError) as e_empty:
            verify_webhook(b_empty, h_empty, SECRET, now=NOW)
        assert e_empty.value.code == "invalid_webhook_payload"

    @pytest.mark.parametrize(
        "mutator",
        [
            lambda h: h.pop("Unsent-Signature"),
            lambda h: h.pop("Unsent-Webhook-Id"),
            lambda h: h.pop("Unsent-Webhook-Timestamp"),
            lambda h: h.__setitem__("Unsent-Signature", ""),
            lambda h: h.__setitem__("Unsent-Signature", h["Unsent-Signature"][3:]),
            lambda h: h.__setitem__("Unsent-Signature", h["Unsent-Signature"].replace("v1=", "v2=")),
            lambda h: h.__setitem__("Unsent-Signature", "v1=abcd"),
            lambda h: h.__setitem__("Unsent-Signature", "v1=" + "z" * 64),
            lambda h: h.__setitem__("Unsent-Signature", "v1=" + "a" * 100_000),
            lambda h: h.__setitem__("Unsent-Signature", ["v1=" + "a" * 64] * 40),
            lambda h: h.__setitem__("Unsent-Webhook-Timestamp", "yesterday"),
            lambda h: h.__setitem__("Unsent-Webhook-Timestamp", "1765700000.5"),
            lambda h: h.__setitem__("Unsent-Webhook-Timestamp", "-1"),
            lambda h: h.__setitem__("Unsent-Webhook-Timestamp", "١٧٦٥٧٠٠٠٠٠"),
            lambda h: h.__setitem__("Unsent-Webhook-Id", ""),
            lambda h: h.__setitem__("Unsent-Webhook-Id", "evt 1"),
            lambda h: h.__setitem__("Unsent-Webhook-Id", "e" * 201),
        ],
    )
    def test_rejects_missing_or_malformed_headers(self, mutator):
        b, h = make_delivery()
        headers = dict(h)
        mutator(headers)
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, headers, SECRET, now=NOW)
        assert ei.value.code in ("invalid_webhook_signature", "webhook_timestamp_out_of_range")

    @pytest.mark.parametrize("body", ["not json", "[]", "{}", '{"id":"evt_1"}', '{"type":"email.sent"}', "null", "NaN"])
    def test_rejects_invalid_signed_payload(self, body):
        b, h = make_delivery(body=body)
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, h, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_payload"

    def test_rejects_invalid_utf8_bytes_as_invalid_webhook_payload(self):
        raw_bytes = b"\xff\xfe{"
        h = {
            "Unsent-Webhook-Id": "evt_1",
            "Unsent-Webhook-Timestamp": str(NOW),
            "Unsent-Signature": f"v1={sign(SECRET, 'evt_1', NOW, raw_bytes)}",
        }
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(raw_bytes, h, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_payload"

    def test_does_not_leak_secret_or_signature(self):
        b, h = make_delivery(secret="whsec_other")
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook(b, h, SECRET, now=NOW)
        err = ei.value
        assert SECRET not in str(err) and SECRET not in repr(err)
        assert h["Unsent-Signature"][3:] not in str(err)
        assert "whsec_" not in str(err) and "whsec_" not in repr(err)


class TestWrongUsage:
    @pytest.mark.parametrize(
        "overrides",
        [
            {"payload": {"id": "x"}},
            {"payload": 5},
            {"payload": None},
            {"secret": None},
            {"secret": ""},
            {"secret": 5},
            {"tolerance_seconds": -1},
            {"tolerance_seconds": float("nan")},
            {"tolerance_seconds": float("inf")},
            {"tolerance_seconds": True},
            {"tolerance_seconds": "300"},
            {"now": "now"},
            {"now": float("nan")},
            {"now": True},
            {"headers": None},
            {"headers": "x"},
        ],
    )
    def test_wrong_arguments_raise_validation_error(self, overrides):
        b, h = make_delivery()
        kw = {"payload": b, "headers": h, "secret": SECRET, "now": NOW, **overrides}
        with pytest.raises(UnsentValidationError):
            verify_webhook(**kw)

    def test_missing_headers_in_empty_mapping_is_webhook_error(self):
        with pytest.raises(UnsentWebhookError) as ei:
            verify_webhook("{}", {}, SECRET, now=NOW)
        assert ei.value.code == "invalid_webhook_signature"


class TestEventMapping:
    def _evt(self, event_type: str, **data_over):
        base_data = payload_object()["data"]
        base_data.update(data_over)
        b, h = make_delivery(payload={"type": event_type, "data": base_data})
        return verify_webhook(b, h, SECRET, now=NOW)

    def test_email_failed(self):
        ev = self._evt("email.failed", status="failed", attempts=3, error="SMTP 550", provider=None, provider_message_id=None)
        assert isinstance(ev, WebhookEmailFailed)
        assert (ev.data.status, ev.data.attempts, ev.data.error, ev.data.provider, ev.data.provider_message_id, ev.data.event) == (
            "failed",
            3,
            "SMTP 550",
            None,
            None,
            None,
        )

    def test_email_bounced(self):
        ev = self._evt(
            "email.bounced",
            event={
                "kind": "hard",
                "recipient": "u@example.org",
                "reason": "User unknown",
                "provider_event": "bounce",
                "occurred_at": 1_765_700_001_000,
            },
        )
        assert isinstance(ev, WebhookEmailBounced)
        assert ev.data.event == WebhookBounceDetail(
            kind="hard",
            recipient="u@example.org",
            reason="User unknown",
            provider_event="bounce",
            occurred_at=dt.datetime.fromtimestamp(1_765_700_001, tz=UTC),
        )

    def test_email_bounced_soft_and_unknown_fallbacks(self):
        soft = self._evt("email.bounced", event={"kind": "soft"})
        odd = self._evt("email.bounced", event={"kind": "weird"})
        none = self._evt("email.bounced", event=None)
        assert isinstance(soft, WebhookEmailBounced) and soft.data.event.kind == "soft"
        assert isinstance(odd, WebhookEmailBounced) and odd.data.event.kind == "unknown"
        assert isinstance(none, WebhookEmailBounced) and none.data.event == WebhookBounceDetail(
            kind="unknown",
            recipient=None,
            reason=None,
            provider_event=None,
            occurred_at=dt.datetime(1970, 1, 1, tzinfo=UTC),
        )

    def test_email_complained_and_delivered(self):
        c = self._evt(
            "email.complained",
            event={"recipient": "u@example.org", "reason": "abuse", "provider_event": "spamreport", "occurred_at": 1_765_700_002_000},
        )
        d = self._evt(
            "email.delivered",
            event={"recipient": "u@example.org", "provider_event": "delivered", "occurred_at": 1_765_700_003_000},
        )
        assert isinstance(c, WebhookEmailComplained) and c.data.event == WebhookComplaintDetail(
            recipient="u@example.org",
            reason="abuse",
            provider_event="spamreport",
            occurred_at=dt.datetime.fromtimestamp(1_765_700_002, tz=UTC),
        )
        assert isinstance(d, WebhookEmailDelivered) and d.data.event == WebhookDeliveredDetail(
            recipient="u@example.org",
            provider_event="delivered",
            occurred_at=dt.datetime.fromtimestamp(1_765_700_003, tz=UTC),
        )

    def test_webhook_test(self):
        b, h = make_delivery(payload={"type": "webhook.test", "data": {"message": "test"}})
        ev = verify_webhook(b, h, SECRET, now=NOW)
        assert ev == WebhookTest(
            id="evt_0123456789abcdef0123456789abcdef",
            type="webhook.test",
            created_at=dt.datetime.fromtimestamp(1_765_699_999, tz=UTC),
            data=WebhookTestData(message="test"),
        )

    def test_unknown_event_type_is_forward_compatible(self):
        b, h = make_delivery(payload={"type": "email.opened", "data": {"email_id": 1}})
        ev = verify_webhook(b, h, SECRET, now=NOW)
        assert ev == WebhookUnknownEvent(
            id="evt_0123456789abcdef0123456789abcdef",
            type="unknown",
            raw_type="email.opened",
            created_at=dt.datetime.fromtimestamp(1_765_699_999, tz=UTC),
            data={"email_id": 1},
        )

    def test_defaults_missing_or_junk_fields(self):
        ev = self._evt(
            "email.sent",
            email_id="x",
            status="weird",
            priority="urgent",
            to="x",
            metadata=[1],
            provider=5,
            subject={"a": 1},
        )
        assert isinstance(ev, WebhookEmailSent)
        assert (ev.data.email_id, ev.data.status, ev.data.priority, ev.data.to, ev.data.metadata, ev.data.provider, ev.data.subject) == (
            0,
            "queued",
            "normal",
            [],
            {},
            None,
            "",
        )
