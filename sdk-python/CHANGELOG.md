# Changelog

## Unreleased

## 1.1.0 - 2026-12-16

- `send()` options on `Unsent` and `AsyncUnsent`: `reply_to`, allowlisted `headers` (`List-Unsubscribe`, `List-Unsubscribe-Post`, `List-Id`), `priority` (`"high"` | `"normal"` | `"bulk"`), and `metadata` (up to 20 string labels) with client-side validation matching the server's rules and error codes.
- `emails.list()` and `emails.iterate()` filters: `priority` and `metadata` (exact match, up to 5 keys).
- `senders()` method (`GET /api/senders`) returning `SendersResult` (active senders allowed for the current API key, `default_sender`, and `api_key` metadata).
- `status()` now maps `queued_by_priority` (`QueuedByPriority`) when returned by the server.
- `Email` and `EmailDetail` now include `reply_to`, `headers`, `priority`, `metadata`, `api_key_id`, `provider_message_id`, and (on `emails.get()`) `events` (`List[EmailEvent]`).
- `verify_webhook()` helper, `UnsentWebhookError`, and typed webhook event dataclasses (`WebhookEmailSent`, `WebhookEmailFailed`, `WebhookEmailBounced`, `WebhookEmailComplained`, `WebhookEmailDelivered`, `WebhookTest`, and forward-compatible `WebhookUnknownEvent`).
- `health()` now maps the optional server `version` and `features` (`u1`…`u6`) it reports; junk values are ignored and both are `None` on older servers.
- `field` attribute on `UnsentError` and fix hints for `sender_not_allowed`, `invalid_reply_to`, `invalid_headers`, `header_not_allowed`, `invalid_header_value`, `invalid_priority`, and `invalid_metadata`.

## 1.0.0

Initial release.

- `Unsent` (sync) and `AsyncUnsent` (asyncio) clients with `send()`, `emails.send/get/list/iterate/wait`, `status()` and `health()`.
- Automatic HMAC signing and nonces for `signed`/`full` servers; works unchanged with `api-key-only`.
- Idempotency keys generated per send, with safe automatic retries (network errors, timeouts, 408, 425, 429, 5xx), exponential backoff with jitter and `Retry-After`.
- Automatic correction of a skewed local clock (response `Date` header, or `GET /api/health`).
- Attachments from `bytes`/`bytearray`/`memoryview`, binary file objects, base64 strings or `attachment_from_file(path)`.
- Cooperative cancellation with `CancelToken`; cancelling closes the in-flight socket.
- Typed error hierarchy with stable codes and fix hints, never leaking credentials.
- Credentials echoed by a hostile server or proxy are replaced with `[REDACTED]` (raw, JSON-escaped and URL-encoded forms; only for credentials of 8+ characters) in redirect `Location` text, `err.body`, every error message/`code`/`reason` field, the HTTP status text and transport error details.
- Raised errors carry no SDK-internal traceback frames, whose locals hold the unredacted response, so tools that capture locals (Sentry, `pytest --showlocals`) cannot log an echoed credential.
- Server clock readings are only trusted between 2000-01-01 and 2200-01-01 (`Date` header and `/api/health` timestamp); out-of-range values never change the signing clock offset.
- Reject quotes, backslashes, `/`, `;` and control characters in attachment filenames client-side to match the server's MIME parameter and path-separator rules.
- Django `EMAIL_BACKEND` (`unsent.django.UnsentEmailBackend`) and FastAPI helpers (`unsent.fastapi`).
- Zero runtime dependencies; Python 3.9+; fully type-annotated (`py.typed`).
