import base64
import pickle
import threading

import pytest

from unsent import (
    CancelToken,
    UnsentAPIError,
    UnsentAuthenticationError,
    UnsentConfigError,
    UnsentConflictError,
    UnsentConnectionError,
    UnsentError,
    UnsentTimeoutError,
    UnsentValidationError,
    attachment_from_file,
)
from unsent._address import normalize_recipients, parse_address
from unsent._attachments import base64_size, to_wire_attachment
from unsent._core import backoff, parse_http_date, parse_retry_after
from unsent.errors import api_error_from_response


class TestParseAddress:
    @pytest.mark.parametrize(
        "given,expected",
        [
            ("a@b.co", {"email": "a@b.co"}),
            ("  a@b.co  ", {"email": "a@b.co"}),
            ("Name <a@b.co>", {"email": "a@b.co", "name": "Name"}),
            ('"Name" <a@b.co>', {"email": "a@b.co", "name": "Name"}),
            ('  "Doe, Jane"  <  j@x.co  >  ', {"email": "j@x.co", "name": "Doe, Jane"}),
            ("<a@b.co>", {"email": "a@b.co"}),
            ("Name <a@b.co", {"email": "Name <a@b.co"}),
            ('Na"me <a@b.co>', {"email": 'Na"me <a@b.co>'}),
            ("A <b> <c@d.co>", {"email": "A <b> <c@d.co>"}),
            ("Name <a b@c.co>", {"email": "Name <a b@c.co>"}),
            ("Name <>", {"email": "Name <>"}),
            ({"email": " a@b.co ", "name": " N "}, {"email": "a@b.co", "name": "N"}),
            ({"email": "a@b.co", "name": "  "}, {"email": "a@b.co"}),
            ({"email": "a@b.co", "name": None}, {"email": "a@b.co"}),
        ],
    )
    def test_cases(self, given, expected):
        assert parse_address(given, "from") == expected

    @pytest.mark.parametrize("bad", ["", "   ", 5, None, [], {"email": ""}, {"email": 5}, {"name": "x"}, {"email": "a@b.co", "name": 5}])
    def test_rejects(self, bad):
        with pytest.raises(UnsentValidationError):
            parse_address(bad, "from")


class TestNormalizeRecipients:
    def test_basic(self):
        assert normalize_recipients("a@b.co", "to", True) == ["a@b.co"]
        assert normalize_recipients(["a@b.co", " ", "c@d.co"], "to", True) == ["a@b.co", "c@d.co"]
        assert normalize_recipients(None, "cc", False) is None
        assert normalize_recipients([], "cc", False) is None
        assert normalize_recipients("  ", "cc", False) is None

    def test_exactly_100_is_allowed(self):
        assert len(normalize_recipients([f"u{i}@x.co" for i in range(100)], "to", True)) == 100

    def test_rejects_display_names_and_commas_matching_server_and_js_sdk(self):
        # SEC-10 parity: recipients must be bare addresses matching MAILBOX_RE (no names, <>, commas, or CR/LF).
        for bad in ("Jane <j@x.co>", "a@b.co,c@d.co", "a@b.co\r\n", "\na@b.co", "user with spaces@x.co"):
            with pytest.raises(UnsentValidationError):
                normalize_recipients(bad, "to", True)

    def test_validate_reply_to_and_headers_reject_leading_trailing_crlf(self):
        from unsent._validate import validate_headers, validate_reply_to

        for bad_rt in ("\nsupport@example.com", "support@example.com\r\n", "\rsupport@example.com"):
            with pytest.raises(UnsentValidationError) as exc_info:
                validate_reply_to(bad_rt)
            assert exc_info.value.code == "invalid_reply_to"

        for bad_hdr in ("\n<https://example.com/u>", "<https://example.com/u>\r\n"):
            with pytest.raises(UnsentValidationError) as exc_info:
                validate_headers({"List-Unsubscribe": bad_hdr})
            assert exc_info.value.code == "invalid_header_value"


class TestAttachments:
    def test_size_helper(self):
        for n in range(0, 50):
            assert base64_size(base64.b64encode(bytes(n)).decode()) == n

    def test_base64_text_is_whitespace_tolerant(self):
        w = to_wire_attachment({"filename": "a", "content": " aGVs\r\n bG8= "}, 0)
        assert w["content"] == "aGVsbG8="

    def test_filename_whitespace_is_trimmed_and_bad_chars_are_rejected(self):
        assert to_wire_attachment({"filename": "  ab.txt\r\n", "content": b"x"}, 0)["filename"] == "ab.txt"
        for bad in ("a\r\nb.txt\0", "a/b.txt", "../etc/passwd", "a;b.txt", "report.pdf; name=evil"):
            with pytest.raises(UnsentValidationError, match="must not contain quotes, backslashes, slashes, semicolons"):
                to_wire_attachment({"filename": bad, "content": b"x"}, 0)

    def test_path_content_points_at_the_helper(self, tmp_path):
        with pytest.raises(UnsentValidationError, match="attachment_from_file"):
            to_wire_attachment({"filename": "a", "content": tmp_path}, 0)

    def test_attachment_from_file_guesses_type_and_name(self, tmp_path):
        p = tmp_path / "pic.png"
        p.write_bytes(b"\x89PNG")
        a = attachment_from_file(p)
        assert (a.filename, a.content_type, a.content) == ("pic.png", "image/png", b"\x89PNG")
        b = attachment_from_file(p, filename="x.bin", content_type="application/x-y")
        assert (b.filename, b.content_type) == ("x.bin", "application/x-y")

    def test_attachment_from_file_rejects_non_regular_and_oversized_files(self, tmp_path):
        import os
        from unsent._attachments import MAX_FILE_BYTES

        # Non-regular file (FIFO) must be rejected without blocking
        if hasattr(os, "mkfifo"):
            fifo = tmp_path / "pipe.bin"
            os.mkfifo(fifo)
            with pytest.raises(UnsentValidationError) as exc_info:
                attachment_from_file(fifo)
            assert exc_info.value.code == "invalid_attachment"

        # Directory must also fail cleanly
        with pytest.raises((UnsentValidationError, OSError)):
            attachment_from_file(tmp_path)

        # Oversized file (> MAX_FILE_BYTES) must be rejected before reading into memory
        big = tmp_path / "big.bin"
        with open(big, "wb") as fh:
            fh.truncate(MAX_FILE_BYTES + 1)
        with pytest.raises(UnsentValidationError) as exc_info:
            attachment_from_file(big)
        assert exc_info.value.code == "payload_too_large"

    def test_failing_file_object_is_a_validation_error(self):
        class Boom:
            def read(self):
                raise OSError("disk")

        with pytest.raises(UnsentValidationError, match="could not be read"):
            to_wire_attachment({"filename": "a", "content": Boom()}, 0)

    def test_camel_case_dict_keys_are_accepted(self):
        w = to_wire_attachment({"filename": "a", "content": b"x", "contentType": "text/plain"}, 0)
        assert w["mimeType"] == "text/plain"


class TestRetryAfterParsing:
    @pytest.mark.parametrize("h,expected", [("0", 0.0), ("7", 7.0), (" 7 ", 7.0), ("1.5", 1.5), ("120", 60.0), ("99999999999999999999", 60.0)])
    def test_seconds(self, h, expected):
        assert parse_retry_after(h) == expected

    @pytest.mark.parametrize("h", [None, "", "abc", "-1", "1e3", "0x10", "inf", "nan", "1_0", "9" * 21, "x" * 500, "7 seconds"])
    def test_invalid_values_are_ignored(self, h):
        assert parse_retry_after(h) is None

    def test_http_date_in_the_past_is_zero(self):
        assert parse_retry_after("Mon, 01 Jun 2020 12:00:00 GMT") == 0.0

    def test_date_header(self):
        assert parse_http_date("Mon, 01 Jun 2026 12:00:00 GMT") == 1780315200.0
        assert parse_http_date("garbage") is None and parse_http_date(None) is None
        assert parse_http_date("Mon, 99 Foo 2026 99:99:99 GMT") is None

    def test_backoff_bounds(self):
        for attempt in range(0, 20):
            exp = min(8.0, 0.5 * 2**attempt)
            for _ in range(50):
                assert exp / 2 <= backoff(attempt) <= exp


class TestErrors:
    def test_hierarchy(self):
        for cls in (UnsentConfigError, UnsentValidationError, UnsentConnectionError, UnsentTimeoutError, UnsentAPIError, UnsentAuthenticationError):
            assert issubclass(cls, UnsentError)
        assert issubclass(UnsentTimeoutError, UnsentConnectionError)

    def test_picklable_with_all_fields(self):
        err = api_error_from_response(409, {"error": "dup", "code": "idempotency_key_conflict", "id": 5}, has_api_secret=True, retry_after=2.0, server_time=9.0)
        copy = pickle.loads(pickle.dumps(err))
        assert type(copy) is UnsentConflictError
        assert (copy.status, copy.code, copy.existing_email_id, copy.retry_after, copy.server_time, str(copy), copy.body) == (409, "idempotency_key_conflict", 5, 2.0, 9.0, "dup", err.body)
        for e in (UnsentValidationError("x", "invalid_idempotency_key"), UnsentTimeoutError("t"), UnsentConfigError("c")):
            c = pickle.loads(pickle.dumps(e))
            assert (type(c), c.code, str(c)) == (type(e), e.code, str(e))

    def test_cause_is_chained(self):
        cause = OSError("boom")
        assert UnsentConnectionError("x", cause=cause).__cause__ is cause

    def test_message_is_clipped_for_hostile_servers(self):
        err = api_error_from_response(500, {"error": "e" * 100000, "reason": "r" * 100000}, has_api_secret=False)
        assert len(str(err)) < 3000

    def test_repr_has_code(self):
        assert "code='x'" in repr(UnsentError("m", code="x"))
        assert "status=404" in repr(api_error_from_response(404, None, has_api_secret=False))


class TestCancelToken:
    def test_basics(self):
        t = CancelToken()
        seen = []
        remove = t.add_callback(lambda: seen.append("a"))
        t.add_callback(lambda: seen.append("b"))
        removed = t.add_callback(lambda: seen.append("c"))
        removed()
        assert not t.is_cancelled and t.wait(0.01) is False
        t.cancel()
        t.cancel()
        assert t.is_cancelled and t.wait(0) is True and seen == ["a", "b"]
        t.add_callback(lambda: seen.append("late"))
        assert seen[-1] == "late"
        remove()

    def test_a_failing_callback_does_not_block_the_others(self):
        t = CancelToken()
        seen = []

        def boom():
            raise RuntimeError("x")

        t.add_callback(boom)
        t.add_callback(lambda: seen.append(1))
        t.cancel()
        assert seen == [1]

    def test_wakes_waiters_from_another_thread(self):
        t = CancelToken()
        threading.Timer(0.05, t.cancel).start()
        assert t.wait(5) is True
