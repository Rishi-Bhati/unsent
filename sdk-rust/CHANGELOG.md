# Changelog

## 1.0.0 - 2026-12-29

Initial release.

- `Unsent::builder()` / `Unsent::from_env()` / `Unsent::from_vars(..)` client with `send`, `Emails::send/get/get_with/list/iterate/wait/wait_with`, `status` and `health`, all `async fn` on tokio.
- Automatic HMAC signing and nonces for `signed`/`full` servers; works unchanged with `api-key-only`.
- Idempotency keys generated per send, with safe automatic retries (network errors, timeouts, 408, 425, 429, 5xx), exponential backoff with jitter and `Retry-After` (capped at 60 s).
- Automatic correction of a skewed local clock (response `Date` header, or `GET /api/health`), remembered for later signatures.
- Attachments from bytes, base64 strings or a file path (`Attachment::from_bytes` / `from_base64` / `from_path`).
- One `Error` enum with stable `code()`s and fix hints, plus `status()`, `reason()`, `hint()`, `body()`, `existing_email_id()`, `retry_after()`, `is_retryable()`, `is_timeout()` and `is_aborted()`.
- Cooperative cancellation through `CancellationToken`; dropping a future also cancels.
- Credentials are never printed: the `Secret` type, `Debug` on the client, builder and errors, and redaction of server-provided text.
- Redirects are never followed; oversized responses are refused before they are read.
- Async on tokio with `reqwest`/rustls, no `unsafe` code (`#![forbid(unsafe_code)]`), `#[non_exhaustive]` error enum. Rust 1.89+. Safe to share and clone between tasks.
- `Debug` on `TransportRequest` redacts credential-bearing header values (`X-API-Key`, `X-Signature`, `X-Nonce`, `Authorization`, ...) and prints only the body length, so `{:?}` logging cannot leak the API key.
- Reject quotes, backslashes, `/`, `;` and control characters in attachment filenames client-side to match the server's MIME parameter and path-separator rules.
- The learned clock offset ignores server times outside 2000-01-01..2200-01-01, for both the `Date` header and the `/api/health` timestamp; a hostile server can no longer poison request timestamps.
