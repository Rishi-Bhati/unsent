# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.0.0] - 2026-12-29

### Upgrade notes

This is a major version because some setups that work with 1.2.1 need a change. Check these before you upgrade:

- **You have not set `ENCRYPTION_KEY`** (see 1.2.0): set it. Without it, creating or updating provider credentials, creating managed API keys, creating webhooks, or rotating webhook secrets fails with `500 server_misconfigured`. `ALLOW_LEGACY_CREDENTIAL_KEY=true` restores the old fallback for provider credentials only and is not recommended.
- **Your apps send with a `from` address and no `provider_id`**: only providers configured for that address deliver the email now, or the `SMTP_HOST` fallback if the address is `SMTP_FROM_EMAIL`. If there is none, the email is refused or fails. In 1.2.1, providers of other addresses were used when the address had no active provider left except `direct_only` ones, and the `SMTP_HOST` fallback was used for any address when the providers failed. Add a provider for each address you send from, and a second one if you rely on failover. A `direct_only` provider must be targeted with `provider_id`.
- **Your apps rely on the server repairing their input**: `POST /api/send` now answers `400 validation_error` to addresses, sender names, attachment filenames and MIME types it used to clean up. The rules are in the Security section below.
- **A browser app on another origin calls the dashboard or admin endpoints**: it stops working, because these endpoints send no CORS headers. The SDK endpoints still allow any origin unless `ALLOWED_ORIGINS` is set.
- **Your `SMTP_HOST` fallback points at a private or loopback address, or `SMTP_PORT` is not 25, 465, 587 or 2525**: delivery through it now fails. Use a public mail server and one of these ports. Set `ALLOW_PRIVATE_SMTP_HOST=true` only for local development.
- **A client checks for the error code `unauthorized`** on `GET` requests: a wrong or revoked `X-API-Key` now gets `invalid_api_key`, still with status `401`.

The new fields of `POST /api/send` are optional, and the env `API_KEY`/`API_SECRET` pair keeps full root access.

For every upgrade:

- Follow the new step-by-step guide under "Upgrading" in the README: it covers the backup, the order and going back.
- Leaving 1.2.1 or older: `git checkout` refuses to replace a `wrangler.toml` you edited, because those releases included the file. Copy it out of the checkout first and put it back afterwards.
- Versions up to 1.2.1 cannot send with the updated database (every `POST /api/send` answers `500`), because migration `0010` replaces an index they need. `wrangler rollback` alone is therefore not enough: put the index back first, as described in the README.
- Apply migrations `0006_rate_limits.sql`, `0007_send_options.sql`, `0008_api_keys.sql`, `0009_webhooks.sql`, `0010_security_hardening.sql`, `0011_shared_resend_webhook.sql`, `0012_inbound_addresses.sql`, and `0013_expires_at.sql` (`npm run deploy` applies them automatically; for a manual setup run `npm run db:migrate:prod`, or `npm run db:migrate:local` for local dev).
- Apply `0012_inbound_addresses.sql` before the new Worker code runs and before you add `email.received` to a Resend webhook. Without the table, and with `RECEIVED_MAIL_ENABLED=true`, every received-mail event is answered with `503`. List the addresses first and switch on `email.received` last. If you roll back to an older version, check or empty the `inbound_addresses` table before you deploy this one again: the older version does not remove the addresses of a provider that is deleted or created again.
- New installs have the flag `global_fetch_strictly_public` in `wrangler.toml`, so that webhooks also reach another Worker on the same `workers.dev` name. Your own `wrangler.toml` is not changed by an upgrade: add the flag to `compatibility_flags` if you need that.
- During an outage an email is now tried for about 23 hours instead of about two minutes, so your app hears of the failure later. Set `expires_in_seconds` for emails that are useless when late.
- After a timeout an email is no longer handed to a second provider, because the first one may have it. It is marked as uncertain instead, or with Resend confirmed under the same idempotency key.
- Note on SDK parity: `sdk/` (TypeScript, `1.1.0`) and `sdk-python/` (Python, `1.1.0`) support the new U1–U6 fields, senders endpoint, and webhook verification (`sdk/CHANGELOG.md`, `sdk-python/CHANGELOG.md`); `sdk-go`, `sdk-ruby`, and `sdk-rust` do not support the new fields yet.

### Security

- **SEC-01**: Inbound provider events (`POST /api/provider-events/{provider_id}`) now reject inactive providers with `401 invalid_signature` and only match emails actually delivered through that receiving provider (via `delivered_provider_id` / `provider_id` / `provider_used`); unmatched events are neither stored nor forwarded.
- **SEC-02**: `isDisallowedHost` canonicalizes non-standard IPv4 notations (octal, hex, shorthand such as `127.1`/`10.1`, single integer, and IPv4-mapped IPv6) before applying private-range SSRF checks on SMTP hosts and webhook URLs.
- **SEC-03**: Inbound provider webhooks are deduplicated by `(provider_id, provider_event_id)` (`svix-id`, `sg_event_id`, Mailgun event `id`/signature `token`, or Postmark `RecordType`/`MessageID`/timestamp) via a unique index in migration `0010_security_hardening.sql`; replays return `200` without storing duplicate events or re-forwarding webhooks.
- **SEC-04**: Idempotency keys are scoped per API key owner (`COALESCE(api_key_id, 'root')`) in migration `0010_security_hardening.sql`. Different API keys using the same `idempotency_key` now queue independent emails with no cross-key `409` or existence oracle (root key and dashboard sessions share the `'root'` namespace).
- **SEC-05**: Invalid or non-numeric `limit`/`offset` query parameters on `GET /api/emails` and `GET /api/logs` now return `400 validation_error` instead of `500`.
- **SEC-06**: Tightened dashboard `Content-Security-Policy` with `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, and `frame-ancestors 'none'`.
- **SEC-07**: Python SDK FastAPI `add_exception_handlers` returns generic client-safe messages plus `exc.code` for 5xx/connection/timeout errors instead of exposing `str(exc)` (details are logged server-side).
- **SEC-08**: `install.sh` validates `--admin-user` against `^[A-Za-z0-9._@-]{1,64}$` and rejects newlines/control characters in all values written to `.env`.
- **SEC-09**: `timingSafeEqual` compares strings without an early length-mismatch return.
- **SEC-10**: Python SDK `attachment_from_file` verifies regular-file type (`S_ISREG`) and enforces the raw file size cap (`MAX_FILE_BYTES`) on the opened file descriptor before reading; `_validate.py` and `_address.py` now reject leading/trailing CR/LF and enforce `MAILBOX_RE` in parity with the server and JS SDK.
- **SEC-11**: Login rate-limit IP extraction falls back to `True-Client-IP` / `X-Forwarded-For` when `CF-Connecting-IP` is absent; credential-decrypt fallbacks are logged; `env.SMTP_PORT` is validated against allowed SMTP ports unless `ALLOW_PRIVATE_SMTP_HOST=true`.
- `POST /api/emails/{id}/send-again` bounds request body size before signature verification.
- Webhook URLs are enforced by the SSRF guard: only `https://` URLs targeting public hosts are accepted (private, loopback, link-local, and metadata hosts are rejected with `400 invalid_webhook_url`), and redirects are not followed during delivery.
- Inbound provider events (`POST /api/provider-events/{provider_id}`) verify each provider's own signature or credentials (Resend Svix HMAC-SHA256, SendGrid ECDSA P-256, Mailgun HMAC-SHA256, Postmark HTTP Basic auth); missing credentials or failed verification return `401 invalid_signature`.
- Test-only environment flags `TEST_PROVIDER_BASE_URL`, `ALLOW_TEST_PROVIDER_BASE_URL`, `ALLOW_PRIVATE_WEBHOOK_URLS`, and `WEBHOOK_RETRY_DELAY_MS` must never be set in production.
- `POST /api/auth/login` allows 10 failed attempts per client IP (`CF-Connecting-IP`) per 15 minutes, then returns `429 rate_limited` with `Retry-After`. Successful logins are not counted, and failures from one IP do not block others. Counters are kept in a new D1 table, `rate_limits` (migration `0006_rate_limits.sql`), with expired windows swept automatically.
- New optional `SEND_RATE_LIMIT_PER_MINUTE` caps authenticated `POST /api/send` requests per minute across all clients and returns `429 rate_limited` with `Retry-After`. The SDKs already retry 429 for keyed sends. Unset (the default) means unlimited, as before.
- CORS: `Access-Control-Allow-Origin` is sent only on the endpoints the SDKs call (`POST /api/send` and `GET` `/api/health`, `/api/status`, `/api/senders`, `/api/emails`, `/api/emails/:id`, `/api/logs`, `/api/logs/:id`). Dashboard and admin endpoints (`/api/auth/*`, `/api/keys`, `/api/api-keys*`, `/api/webhooks*`, `/api/providers*`, `DELETE /api/emails/:id`) get no CORS headers. The new optional `ALLOWED_ORIGINS` (comma-separated) limits the SDK endpoints to matching origins. `Retry-After` is now exposed to browsers.
- `POST /api/send` validates header-bound input the same way as the TypeScript SDK and returns `400 validation_error` instead of silently repairing it: every `to`/`cc`/`bcc` entry and the sender email must be one bare address (no spaces, commas, quotes, `<>`, control characters or U+2028/U+2029); sender display names may not contain `"`, `\`, `<`, `>` or control characters; attachment filenames may not contain `"`, `\`, `/`, `;` or control characters; and `mimeType` must be a `type/subtype` MIME type. Provider `from_name` is validated the same way. Queued messages are checked again at delivery, and display names are RFC 5322 quoted for Resend, Mailgun and Postmark.
- An email with `from_email` and no `provider_id` is delivered only by active, non-`direct_only` providers configured for that address (or the `SMTP_*` fallback when the address equals `SMTP_FROM_EMAIL`); otherwise it fails with a clear error. If no such provider was left, it used to go to the providers of other addresses, and the `SMTP_*` fallback was used for any address. Sender authorization no longer approves an address that only a `direct_only` provider has unless `provider_id` targets it.
- New provider credentials are not encrypted with the `API_SECRET`-derived key any more when `ENCRYPTION_KEY` is unset (see Upgrade notes). Existing v1 records still decrypt.
- The `SMTP_HOST` environment fallback gets the same SSRF host check as SMTP providers (opt out with `ALLOW_PRIVATE_SMTP_HOST=true`).
- `POST /api/providers/test` returns a generic failure message instead of raw socket, SMTP or provider API errors. The detail is written to the Worker log.
- `GET /api/emails?q=` matches `%`, `_` and `\` literally. The provider test email HTML-escapes the provider name.
- `install.sh`: stop printing `.env` credentials by default (add `--show-secrets`, allowed only on a TTY), validate worker/database names, custom domains, UUIDs, and account IDs, pass values safely to Node (`process.argv` / `JSON.stringify` for `wrangler.toml`), write `.env` atomically with restored `umask`, and add `REPO_REF` / `--ref` to pin the cloned git ref.
- `deploy-secrets.js`: prefer `node_modules/.bin/wrangler` before `npx wrangler`, preserve `.env` value whitespace (stripping only trailing `\r` and matching outer quotes), and exit non-zero listing failed secret key names when any upload fails.

### Added

- **Longer retries**: an email that providers refuse for now (rate limit, server error, no connection, daily limit) is tried up to 10 times in about 23 hours. A waiting email is `queued`, and email objects have the time of the next try in `next_try_at`. An email that every provider refuses for good still fails after three tries.
- **Send again**: a finally failed email can be put back into the queue from the dashboard logs or with `POST /api/emails/{id}/send-again`. If it may already have been delivered, Unsent asks for confirmation first (`409 delivery_uncertain`). Resend then gets the old `Idempotency-Key` again, or a new one if it has stored a refusal under the old one.
- **`delivery_uncertain`** on email objects and in `email.failed`: `true` if the provider may have accepted the failed email.
- **`expires_in_seconds`** on `POST /api/send` (60 to 86400): no new try starts after this time, and the email fails with "Time limit reached". Email objects have `expires_at`. Needs migration `0013_expires_at.sql`, which also adds smaller indexes for the queue.
- **U1 (`reply_to` and allowlisted `headers`)**: `POST /api/send` accepts optional `reply_to` (single bare address) and allowlisted `headers` (`List-Unsubscribe`, `List-Unsubscribe-Post`, `List-Id`, matched case-insensitively and sent with canonical casing), delivered across all providers and returned on email objects (`400 invalid_reply_to`, `invalid_headers`, `header_not_allowed`, `invalid_header_value`).
- **U2 (`GET /api/senders`)**: lists active senders grouped by lowercased `email`, `default_sender`, `requires_provider_id`, and `api_key` metadata without exposing credentials.
- **U3 (`priority` and queue order)**: `POST /api/send` accepts `priority` (`"high" | "normal" | "bulk"`; `400 invalid_priority` otherwise). The queue worker selects the next eligible email by priority then `created_at` ascending (re-selecting after each send). `GET /api/status` adds `queued_by_priority`, and `GET /api/emails` accepts `priority=`.
- **U4 (signed status webhooks and inbound provider events)**:
  - Admin webhook management (`/api/webhooks`, `/api/webhooks/{id}`, `/rotate-secret`, `/test`, `/deliveries`), HMAC-SHA256 signed deliveries (`Unsent-Webhook-Id`, `Unsent-Webhook-Timestamp`, `Unsent-Signature: v1=...`), 24-hour secret rotation overlap, and outbox retries (7 attempts up to 12 h) for `email.sent`, `email.failed`, `email.bounced`, `email.complained`, `email.delivered`, and `webhook.test`.
  - Inbound `POST /api/provider-events/{provider_id}` for Resend, SendGrid, Mailgun, and Postmark bounces, spam complaints, and deliveries (stored in `email_events`, exposed on `GET /api/emails/{id}` as `events`, and forwarded to matching webhooks). Emails also record `provider_message_id`.
- **Shared Resend webhook**: Resend providers that use the same Resend account can share one webhook. Set `events_from_provider_id` on a provider (dashboard: **Also accept events from**, or `POST`/`PUT /api/providers`, admin session only) to the provider whose webhook is set up in Resend; events for emails sent through the linked provider are then recorded and forwarded as if its own webhook had received them. Links are explicit, one-way and one step deep, and match on Resend's message ID only. An event that arrives through both webhooks is stored and forwarded once, even with different `svix-id` values. Existing URLs, secrets and unlinked providers work as before. Adds migration `0011_shared_resend_webhook.sql`.
- **Notices for received mail** (off unless `RECEIVED_MAIL_ENABLED=true`): Resend can now send `email.received` to a provider's inbound URL. When a mail arrives for an address an administrator listed (in the dashboard or with `/api/inbound-addresses`, admin session only), Unsent sends a signed `email.received` notice to one chosen webhook, with Resend's email ID and the matched addresses. The subject is included only if switched on. The sender, other recipients and attachment details are never stored or sent, and mail to any other address leaves no trace. Without listed addresses nothing changes, and existing webhooks do not get the new event. At most 200 notices per address and 500 per provider are sent each day, after other webhook events. Stored notices are emptied on delivery and deleted after 7 days. After a switch-off, waiting notices are emptied and marked as failed instead of being sent. Adds migration `0012_inbound_addresses.sql`.
- **U5 (`metadata`)**: `POST /api/send` accepts optional `metadata` (up to 20 keys, string values up to 256 chars, up to 4096 bytes JSON; `400 invalid_metadata` otherwise). Returned on email objects and webhook payloads, and filterable via `GET /api/emails?metadata.<key>=<value>` (exact, case-sensitive match; up to 5 filters ANDed).
- **U6 (multiple API keys)**: admin-only `/api/api-keys*` endpoints to create, update, and revoke managed API keys (`unk_...` + `uns_...`) with `label` and optional `allowed_from` sender restrictions (`403 sender_not_allowed`). Managed keys sign requests with their own `secret`, see only their own emails on `GET /api/emails*`, and get `403 forbidden` on admin endpoints; emails record `api_key_id`.
- Migrations `0007_send_options.sql`, `0008_api_keys.sql`, and `0009_webhooks.sql`.
- Server integration test suite (`npm run test:server`, `scripts/run-server-tests.sh`, `scripts/e2e-server.sh`, `scripts/fake-provider.mjs`, `test/server/`) running against a local Wrangler Worker, local SMTP sink, and fake HTTP providers.
- `sdk/`: the official JavaScript/TypeScript client, `unsent-sdk` 1.0.0 (see `sdk/CHANGELOG.md`). It does not change the server, the API, or the database.
- `sdk-python/`, `sdk-go/`, `sdk-ruby/` and `sdk-rust/`: official Python, Go, Ruby and Rust clients, each version 1.0.0, implementing the same contract as `sdk/SPEC.md` (see each SDK's `CHANGELOG.md`). They contain a Django `EMAIL_BACKEND` and FastAPI helpers (Python) and an ActionMailer delivery method (Ruby). They do not change the server, the API, or the database.
- `sdk/TEST_PLAN.md` and `sdk/SECURITY_TEST_REPORT.md`: the TypeScript SDK's threat model, test plan and security results.

### Changed

- An email is not sent a second time after a timeout, a lost connection or a cut-off Worker. Each try is recorded before it starts. Resend is asked again with the same `Idempotency-Key`; with other providers the email ends as `failed` and uncertain.
- Within one priority, new emails go before those that wait for another try, so a provider that is down does not hold up the others. One of every five picks still takes a waiting email first.
- One queue run makes at most 25 provider tries and 20 webhook calls together, to stay within Cloudflare's limit of 50 outside requests. The rest follows in the next run.
- `email.failed` is also sent when an email fails because its recipients cannot be read.
- The dashboard has a redesigned shell and sign-in, a **Home** overview answering whether mail is going out, **Emails** with search, status tabs and a side panel (showing whether an email waits for its next try, waits for confirmation, or ended as uncertain), **Providers** listed in delivery order with **Move up** / **Move down**, redesigned **Keys**, **Webhooks** and **Received mail** screens, a **Docs** view with connection box, examples, collapsible full reference and templates, dialog focus and Escape guards, and a 20-second timeout on `GET` requests.
- The public product page (`site/`) is redesigned with self-hosted Archivo and JetBrains Mono fonts (SIL OFL 1.1) and uses `context.Background()` in the Go send sample.
- The README documents how to recover if a migration stops halfway with `duplicate column name`.
- Inbound Resend, SendGrid and Mailgun events with a valid signature are no longer rate-limited: only failed requests count, so bad requests or a burst from a shared IP cannot block valid events. Postmark requests are still counted before the password check.
- Inbound event bodies over 1 MB are dropped with `200 {"received":0}` instead of `413 payload_too_large`, which made providers retry and could get the webhook disabled. Reading now stops at the limit, also without a `Content-Length`.
- A Resend event whose message ID differs from the one stored on an email no longer matches that email by its `unsent_email_id` tag.
- Inbound events no longer match an email from before migration `0010` by provider name when two providers have the same name and type, because the name does not show which of them sent it. Emails sent since then are not affected.
- Passing an unknown, inactive, or revoked `X-API-Key` on `GET` endpoints now returns `401` with `code: "invalid_api_key"` (requests with no credentials still return `401 unauthorized`).
- Idempotency keys are scoped per API key owner (`COALESCE(api_key_id, 'root')`): two different API keys using the same `idempotency_key` queue independent emails with no cross-key `409` or oracle, while same-key replays and conflicts keep their existing behavior. Optional send fields (`reply_to`, `headers`, `priority`, `metadata`) are included in the idempotency fingerprint only when present.
- `GET /api/senders` lists the `SMTP_*` fallback sender only when no D1 provider is active (once a D1 provider is active, the environment SMTP account is only a silent failover path).

### Fixed

- A provider's daily send count can no longer be reset twice across UTC midnight, and releasing a reserved quota after a failed attempt is tied to the UTC date that was reserved so it does not decrement the new day's count.
- **Home** checks the Env SMTP fallback against the shared `provider_used` constant so it matches the value written by the queue worker.
- `install.sh`, when run again: it keeps a custom domain and the chosen Cloudflare account, writes `routes` above the first table (below one, Wrangler ignored it), picks the database with exactly the given name, and `--local-only` writes `.dev.vars` so you can sign in locally. `--ref` also switches a clone that already exists.
- `--db-name` works: the migration scripts in `package.json` use the binding `DB` instead of the default database name, so installing and `npm run deploy` no longer fail with another name.
- Dashboard: clearer wording for errors, attempts and times, the whole deliveries table fits its dialog, and scrollbars follow the dark theme.
- Blind-copied recipients were disclosed in the delivered message. `worker-mailer` 1.2.x writes a literal `BCC:` header into the SMTP message containing every blind recipient, so anyone receiving (or later reading) the email could see the bcc list. `src/mailer.ts` now owns the `worker-mailer` import and disables the one method that emits that header; delivery is unchanged, because blind recipients are still offered in the SMTP `RCPT TO` envelope. Add `npm run test:bcc` (`scripts/test-bcc.mjs`) as a regression test. It asserts the bcc address reaches the envelope but appears in no header, and it fails if the shim is removed. `scripts/smtp-sink.mjs` now also records envelope recipients (`rcpt`).
- Dashboard messages (toasts) no longer cover the tabs or buttons, go away when you change tab, wrap long text, and stay longer when they are long or report an error. Long web and email addresses now break after `/`, `.`, `-` and similar characters instead of in the middle of a word.

## [1.2.1] - 2026-11-03

This release changes only the API documentation built into the dashboard. It has no API or server behavior changes, no migration, and no new settings.

### Changed

- The dashboard API reference documents `idempotency_key` (body field) and the `Idempotency-Key` header (api-key-only mode only), the 200 idempotent replay and 409 conflict responses, the new 202 response fields, the `{ error, code, reason }` error shape, and a full error-code table. It also has a Retries section. It says to retry network errors and 5xx responses with the same key and a fresh timestamp, nonce and signature, and not to retry other 4xx responses.
- Code examples (cURL, TypeScript, Python, Go, and the Next.js route handler and server action) send an `idempotency_key`. The TypeScript, Python, and Next.js examples include the error `code` in the error they raise or log. The cURL and Go examples print the response body instead.
- The reusable TypeScript `sendEmail()` helper retries network errors and 5xx responses up to 3 times with backoff. It keeps one idempotency key across attempts (generated if not supplied), re-signs each attempt, and accepts `attachments`.

### Fixed

- `DELETE /api/emails/:id` was documented as needing only an API key. It requires an admin dashboard session, and an API key alone gets `403 forbidden`.
- Examples no longer send `reply_to` or `metadata`, which the API does not support and silently ignores. This applies to the TypeScript helper, the Next.js route handler, and the Next.js provider routing example.
- The Next.js route handler example no longer returns internal error messages to the browser. It logs them on the server and returns a generic message.

## [1.2.0] - 2026-11-03

### Upgrade notes

**Recommended:** Set a separate encryption key for provider credentials. This release has no database migration.

1. Generate a key with `openssl rand -hex 32`. It must be at least 32 characters.
2. Add `ENCRYPTION_KEY=...` to `.env`.
3. Run `npx wrangler secret put ENCRYPTION_KEY` or `npm run secrets:deploy -- --prod`.
4. Run `npm run deploy`.

Within a minute, the cron trigger re-encrypts existing provider credentials to the new format. No downtime is required.

**Caution:** once provider credentials have been re-encrypted, they can only be decrypted with this `ENCRYPTION_KEY`. Do not remove or change it afterwards. If it is lost or changed, provider credentials must be re-entered in the dashboard. Keep a backup of it.

Other changes that may affect clients:

- `POST /api/providers/test` returns 502 `provider_error` instead of 400 when the provider rejects the test. Clients that branch on that status must be updated.
- Login with a malformed JSON body returns "Invalid JSON body" (400 `invalid_json`). Previously the parser message was returned.
- Idempotency keys now expire after 24 hours by default. Review any client that relies on a key never expiring.

### Security

- Provider credentials were encrypted with a key derived from `API_SECRET`. Every API client holds `API_SECRET` for request signing, so a client holding `API_SECRET` and a copy of the database could decrypt stored SMTP passwords and provider API keys. Rotating `API_SECRET` also made stored credentials unreadable. Set the new `ENCRYPTION_KEY` secret to use a separate key (see Added).
- Internal error details are no longer returned in any API response. All endpoints (login, keys, status, emails list, providers list, create, update, delete, set-default, and test) return `Internal server error` with code `internal_error` for unexpected failures. The detail is written to the Worker log. In 1.1.0 this applied only to `POST /api/send`.

### Added

- Optional `ENCRYPTION_KEY` secret for provider credential encryption. It is server-only, is never given to API clients, and must be at least 32 characters.
  - When set, new and updated credentials are written in envelope version v2, keyed from `ENCRYPTION_KEY`.
  - Existing records stay readable. Records in envelope version v1 (keyed from `API_SECRET`) and older unencrypted records are re-encrypted to v2 by the cron trigger, which runs every minute. A row is overwritten only if it has not changed since it was read.
  - When `ENCRYPTION_KEY` is not set, behavior is unchanged (v1, keyed from `API_SECRET`) and the Worker logs a warning. Setting it is strongly recommended.
- New error code `provider_error` with status 502, returned by `POST /api/providers/test` when the provider rejects the test.

### Changed

- Idempotency keys expire. They are remembered for 24 hours by default, counted from when the original email was created. The period is configurable with `IDEMPOTENCY_TTL_HOURS` (a number from 1 to 720). After expiry, a request with the same key creates a new email, and the key moves to that email. The old email keeps its record but no longer holds the key. Concurrent requests with an expired key still produce exactly one new email. Previously, keys were held until the email was deleted.
- An invalid `IDEMPOTENCY_TTL_HOURS` makes sends that carry an idempotency key fail with 500 `server_misconfigured`. Sends without a key are not affected.
- If `ENCRYPTION_KEY` is set but shorter than 32 characters, provider endpoints return 500 `server_misconfigured`, with the detail written only to the Worker log. Sends routed through providers fail with that configuration error. Sends are still accepted and queued.
- Malformed JSON bodies return 400 `invalid_json` with the message "Invalid JSON body". Login previously returned "Authentication failed: <parser message>".
- Invalid numeric fields on provider create and update (`priority`, `daily_limit`) return 400 `validation_error` with a readable message.
- Unexpected database errors on provider create, update, and set-default return 500 instead of 400.
- `POST /api/providers/test`: when the provider rejects the test (connection or authentication failure), the response is 502 `provider_error` with the message `Provider test failed: <provider's error>`. Previously this was 400. The endpoint requires an admin session, and the provider's error is shown because it is the purpose of the test.
- A last-resort handler wraps every route, so an uncaught exception returns the standard JSON error instead of the platform error page.

## [1.1.0] - 2026-11-03

### Upgrade notes

**Required:** Apply the new database migration before deploying the new Worker code.

1. `npm run deploy` now applies pending migrations automatically, because it runs `npm run db:migrate:prod` before `wrangler deploy`. If you deploy with `wrangler deploy` directly, or through another pipeline, run `npm run db:migrate:prod` before deploying the new code. Otherwise every `POST /api/send` and `GET /api/emails` request fails with a 500 because the new columns do not exist yet.
2. Dashboard login now requires `ADMIN_PASSWORD` (or `DASHBOARD_PASSWORD`) to be set. There is no fallback to `API_SECRET` anymore.
3. Clients that branch on HTTP status must be updated. Internal failures on `POST /api/send` are now 500 (previously 400), and server misconfiguration is now 500 (previously 401).

### Security

- Fixed: any API client holding `API_SECRET` could forge an administrator dashboard session token. Session tokens signed with the raw `API_SECRET`, or with the legacy key `unsent:session:v1:<API_SECRET>`, were accepted. Because every API client is given `API_SECRET` to sign requests, a client could mint an admin token and read credentials via `GET /api/keys`, manage providers, and delete emails. Now only tokens signed with the key derived from `API_SECRET` plus the admin username and password are accepted. Severity: high. Existing sessions created through the legacy path stop working; normal dashboard logins are unaffected.
- Login no longer falls back to an `API_SECRET`-derived signing key when no admin password is configured. If no admin password is set, Bearer tokens are ignored and requests fall through to API-key authentication.
- Internal error details (database messages) are no longer returned in `POST /api/send` error responses. They are logged in the Worker instead.
- Server misconfiguration responses on `POST /api/send` (500 `server_misconfigured`) no longer include a `reason` that names the missing secret or setting, because these responses are returned before authentication. The detail is written to the Worker log instead.
- On signature-verified requests (`SECURITY_MODE` `signed` or `full`), the idempotency key must be sent in the signed request body, because the `Idempotency-Key` header is not covered by the HMAC signature.

### Added

- Idempotent sends on `POST /api/send`. Pass `idempotency_key` in the JSON body (works in all modes), or the `Idempotency-Key` header (api-key-only mode and dashboard sessions only). Keys are 1-255 printable ASCII characters without spaces. If both the header and the body are sent, they must match.
  - First request: 202 with the new email `id`.
  - Repeat with the same key and the same message: 200 with the original `id`, `"idempotent_replay": true`, and response header `Idempotent-Replayed: true`. No second email is queued.
  - Same key with a different message: 409 with code `idempotency_key_conflict`.
  - Safe under concurrent requests, enforced by a unique database index.
- Migration `0005_idempotency.sql`: adds `idempotency_key` and `idempotency_hash` columns to `emails` and a unique index on `idempotency_key`. Existing rows are unaffected.
- `idempotency_key` is returned by `GET /api/emails` and `GET /api/emails/:id`.
- `POST /api/send` success responses now also include `status`, `idempotency_key`, and `idempotent_replay`.
- Every error response now has the shape `{ "error": "...", "code": "...", "reason": "..." }`, where `reason` is optional. `code` is stable and intended for programmatic handling. Codes by HTTP status:

| Status | Codes |
|--------|-------|
| 400 | `validation_error`, `invalid_json`, `invalid_idempotency_key`, `unauthorized_sender`, `bad_request` |
| 401 | `invalid_api_key`, `invalid_header`, `timestamp_skew`, `invalid_nonce`, `missing_signature`, `invalid_signature`, `nonce_reused`, `unauthorized` |
| 403 | `forbidden` |
| 404 | `not_found` |
| 409 | `idempotency_key_conflict` |
| 413 | `payload_too_large` |
| 500 | `internal_error`, `server_misconfigured` |

- README sections "Idempotent Sends" and "Error Responses".

### Changed

- `npm run deploy` now runs `npm run db:migrate:prod` before `wrangler deploy`, so pending migrations are applied automatically. Running `wrangler deploy` directly still skips migrations.
- `POST /api/send`: internal failures return 500 `internal_error` instead of 400. Invalid recipient input still returns 400 `validation_error`.
- `POST /api/send`: server misconfiguration (missing `API_KEY` or `API_SECRET`, invalid `SECURITY_MODE` or `NONCE_TTL_SECONDS`) returns 500 `server_misconfigured` instead of 401.
- `POST /api/send`: an empty or whitespace-only idempotency key is rejected with 400 `invalid_idempotency_key`. Previously an empty key was ignored, which disabled deduplication without warning. This applies to an empty `idempotency_key` body field and to an `Idempotency-Key` header that is present but empty.
- The human-readable `error` field and its text are unchanged, so existing clients and the dashboard keep working.
- CORS now allows the `Idempotency-Key` request header and exposes the `Idempotent-Replayed` response header.

### Fixed

- `POST /api/send`: malformed field types that previously caused a 500 now return 400 `validation_error`, so clients do not retry requests that can never succeed. This applies when `subject`, `from.email`, `from.name`, `from_email`, `from_name`, a recipient entry or its `email`, `provider_id` or `provider`, or an attachment's `mimeType` is an object or array rather than a string. Numbers are still accepted where they were before (for example, a numeric subject). A `provider_id` longer than 255 characters is rejected with 400.

## [1.0.0] - 2026-09-23

Initial release.

### Added

- Multi-provider delivery via SMTP, Resend, SendGrid, Mailgun, and Postmark, with priority failover and daily sending limits.
- Provider routing policies (`priority`, `direct_only`, `last_resort`) and multi-provider targeting. Explicit fallbacks are guarded.
- D1-backed send queue with atomic locking and cron-based self-healing.
- Attachments and plain-text bodies in sends.
- Admin dashboard with username/password login, a Detailed Logs tab with search, pagination, and expandable entries, an email inspection drawer with previews, a Report Issue button, and view routing persisted in the URL hash and across page refreshes.
- API documentation hub with multi-language quickstarts, email template examples, and a simplified API docs page.

### Security

- HMAC-SHA256 request signing with timestamp verification and D1-backed nonce replay protection.
- AES-256-GCM encryption of stored provider credentials.
- Constant-time comparisons for secrets.
- SSRF protection on outbound provider calls.
- CRLF sanitization of header values to prevent header injection.
- Dashboard output escaping fixes, and unified session-token authentication for the dashboard.
- Hardening pass across the queue and API that resolved concurrency and logic bugs.

[2.0.0]: https://github.com/Rishi-Bhati/unsent/compare/v1.2.1...v2.0.0
[1.2.1]: https://github.com/Rishi-Bhati/unsent/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/Rishi-Bhati/unsent/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Rishi-Bhati/unsent/compare/e53e5ba...v1.1.0
[1.0.0]: https://github.com/Rishi-Bhati/unsent/tree/e53e5ba
