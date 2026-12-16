# Changelog

## Unreleased

## 1.1.0 - 2026-12-16

- `send()` options: `replyTo`, allowlisted `headers` (`List-Unsubscribe`, `List-Unsubscribe-Post`, `List-Id`), `priority` (`high` | `normal` | `bulk`), and `metadata` (up to 20 string labels) with client-side validation matching the server's rules and error codes.
- `emails.list()` and `emails.iterate()` filters: `priority` and `metadata` (exact match, up to 5 keys).
- `senders()` method (`GET /api/senders`) returning active senders allowed for the current API key, default sender, and key metadata.
- `status()` now maps `queuedByPriority` when returned by the server.
- Email objects now include `replyTo`, `headers`, `priority`, `metadata`, `apiKeyId`, `providerMessageId`, and (on `emails.get()`) `events`.
- `verifyWebhook()` helper, `UnsentWebhookError`, and typed webhook event definitions (`email.sent`, `email.failed`, `email.bounced`, `email.complained`, `email.delivered`, `webhook.test`, and forward-compatible `unknown`).
- `health()` now exposes the server's optional `version` and `features` (`u1`…`u6`) when reported.
- Client-side `replyTo` / header validation now rejects CR/LF/NUL at the edges of a value, matching the server instead of trimming the control character away.
- `field` property on `UnsentError` and fix hints for `sender_not_allowed`, `invalid_reply_to`, `invalid_headers`, `header_not_allowed`, `invalid_header_value`, `invalid_priority`, and `invalid_metadata`.

## 1.0.0

Initial release.

- `Unsent` client with `send()`, `emails.send/get/list/iterate/wait`, `status()` and `health()`.
- Automatic HMAC signing and nonces for `signed`/`full` servers; works unchanged with `api-key-only`.
- Idempotency keys generated per send, with safe automatic retries (network errors, 408, 429, 5xx), backoff and `Retry-After`.
- Automatic correction of a skewed local clock.
- Attachments from `Uint8Array`, `Buffer`, `ArrayBuffer`, `Blob`/`File` or base64, plus `attachmentFromFile` for Node (`unsent-sdk/node`).
- Typed error hierarchy with stable codes and fix hints.
- Reject `/` and `;` in attachment filenames client-side to match the server's MIME parameter and path-separator rules.
- Zero dependencies; ESM and CommonJS; Node 20+, Bun, Deno, Cloudflare Workers, Vercel Edge.
