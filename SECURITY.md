# Security Policy

## Reporting a vulnerability

Do not report security problems in a public issue, the general issue tracker, or the feedback form linked from the README.

Report them privately with GitHub's **Report a vulnerability** feature (private security advisories):

<https://github.com/Rishi-Bhati/unsent/security/advisories/new>

Include the affected version or commit, the steps to reproduce, and the impact as you understand it. The maintainer will reply in the advisory thread.

## Supported versions

Only the latest release is supported. That means the latest server release (see the tags and `CHANGELOG.md`) and the latest release of each SDK. Older versions do not get security fixes; upgrade to the latest release.

## Trust model

A deployment has one environment root key (`API_KEY` and `API_SECRET`) with full access, and optionally one or more **managed API keys** (`unk_...` + `uns_...`, created in the dashboard). Treat each holder of `API_KEY`/`API_SECRET` as fully trusted with all of the deployment's mail.

**Anyone holding the root `API_KEY` can read every email the deployment sent.** Managed keys can read only emails sent with that key (`GET /api/emails`, `GET /api/emails/:id`; other emails return `404`). The read endpoints, `GET /api/emails`, `GET /api/emails/:id`, `GET /api/logs`, `GET /api/status` (global counts only), and `GET /api/senders` (filtered to the key's `allowed_from` list; never returns credentials), authenticate with the API key alone. This holds even with `SECURITY_MODE=full`, because the SDKs send reads unsigned. Email results include:

- sender, recipients, `cc` and `bcc` lists, `reply_to`, allowlisted `headers`, `priority`, `metadata`, subject, HTML and text bodies, and delivery status and errors (from the list endpoints);
- attachment content and provider `events`, from `GET /api/emails/:id` (the list endpoint returns attachment metadata only).

**Only `POST /api/send` is HMAC-signed.** In `signed` and `full` modes the request must carry a timestamp, a nonce and a signature made with `API_SECRET` (for the root key) or the managed key's own `secret`. No other endpoint checks an API-key HMAC signature.

**An API key cannot do these things.** The following need an admin dashboard session, which is a login with `ADMIN_USERNAME` (or `DASHBOARD_USERNAME`) and `ADMIN_PASSWORD` (or `DASHBOARD_PASSWORD`):

- read `GET /api/keys`;
- list, create, update, or revoke managed API keys (`/api/api-keys*`);
- list, create, update, delete, test, inspect deliveries, or rotate secrets for webhooks (`/api/webhooks*`);
- list, create, update, delete or test providers (`/api/providers*`), which hold SMTP, provider API, and inbound webhook verification credentials;
- delete emails (`DELETE /api/emails/:id`).

**Provider credentials, managed API key secrets, and webhook secrets are encrypted with `ENCRYPTION_KEY`.** Clients hold `API_SECRET` (or their managed key's `secret`), so the key that protects stored secrets must be separate. Without `ENCRYPTION_KEY`, creating managed API keys or webhooks fails (`500 server_misconfigured`), and saving provider credentials fails unless `ALLOW_LEGACY_CREDENTIAL_KEY=true` is set (which falls back to a key derived from `API_SECRET`, which root clients hold).

**Webhooks and inbound provider events.** Outgoing webhook URLs must use `https://` and pass the SSRF guard (canonicalizing IPv4 forms and blocking loopback, private, link-local, metadata, and IPv6 literal hosts), and redirects are not followed. Outbound HTTP provider requests (`resend`, `sendgrid`, `mailgun`, `postmark`) also enforce a 15-second timeout and `redirect: 'manual'`, and Mailgun sending domains are validated against a strict DNS hostname pattern. `POST /api/provider-events/:provider_id` accepts unauthenticated inbound events only for **active** non-SMTP providers, authenticates each request using the provider's own signature or credentials (`webhook_secret` Svix HMAC-SHA256 for Resend, `webhook_public_key` ECDSA P-256 for SendGrid, `webhook_signing_key` HMAC-SHA256 for Mailgun, `webhook_username`/`webhook_password` Basic auth for Postmark with a 16-character minimum password length), matches only emails actually delivered through that provider (or through a Resend provider linked to it, see below), and deduplicates replays by provider event ID (using Mailgun's HMAC-signed `signature.token` rather than unsigned `event-data.id`). Unknown, inactive, or SMTP providers and failed signature checks all return a uniform `401 invalid_signature` to prevent provider ID enumeration, and failed attempts are rate-limited per client IP (20 failures per 15 minutes, then `429`; a failed request, or any Postmark request, gets `503` if the rate-limit store is unavailable). Resend, SendGrid and Mailgun requests are verified first and counted only if that fails, so other traffic from a shared sending IP cannot block valid events. Postmark's password could be guessed, so its requests are counted before the check and refused above the limit, even with the right password. A body over 1 MB is dropped with `200 {"received":0}` before any lookup, signature check or counting, whichever provider ID is used; reading stops at the limit even without a `Content-Length`. For Resend, the sequential `unsent_email_id` tag matches only when the event has no message ID or the email has none stored, because anyone who can send from the account can set the tag.

**Shared Resend webhook.** An administrator can link Resend provider B to Resend provider A (`events_from_provider_id` on B, admin session only), so that A's webhook may also report events for emails sent through B. An event signed for A then reaches an email of B only if all of these hold: A is active and its signature is valid, B is active and names A directly, both are Resend providers, the email was recorded as delivered through B (`delivered_provider_id`), and the event carries that email's exact Resend message ID. The sequential `unsent_email_id` and the name-based matching of older rows never apply across providers. Links are one-way, are not followed further than one step, and are removed when A is deleted, changes type in either direction, or its ID is created again. B loses its own link when B changes type. Unsent never compares credentials, so it cannot tell whether two linked providers really use the same account; that is the administrator's decision. If a link is wrong, or a linked provider later moves to another account, whoever holds A's signing secret could record a false event on an email of B, but only by knowing that email's Resend message ID. The ID is not guessable; it is visible to API keys that can read the email and to receivers of the outgoing webhooks. Linking is limited to Resend because its signature covers the whole request body and its webhooks belong to the account; Mailgun signs only a timestamp and token, Postmark uses a static password, and SendGrid has its own key per webhook and separate subusers.

**Quota enforcement and data deletion.** Provider daily send caps (`daily_limit`) are reserved atomically in D1 before dispatch (and released on failed send), and UTC midnight resets are guarded conditionally so concurrent workers cannot overshoot caps or overwrite newly incremented counts. Deleting an email via `DELETE /api/emails/:id` removes both the `emails` row and its associated `email_events` rows in a single D1 batch transaction.

**Known limitations and accepted risks.**
- **DNS rebinding (Cloudflare Workers):** Both SMTP host validation and outbound webhook URL validation check literal hostnames and canonicalized IP addresses before connecting, but Cloudflare Workers' `fetch()` / `connect()` APIs do not expose pre-connect DNS resolution. DNS-based SSRF / DNS rebinding (e.g., a public hostname resolving to a private IP) cannot be blocked in Worker code alone and relies on Cloudflare Workers egress controls and trusted admin configuration.
- **Dashboard CSP `'unsafe-inline'`:** The admin dashboard is served as a single self-contained HTML page (`src/dashboard.ts`), so its `Content-Security-Policy` retains `'unsafe-inline'` in `script-src` and `style-src` alongside hardened `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, and `frame-ancestors 'none'`. This is an accepted risk mitigated by escaping all rendered data (`esc()` / `.textContent`) and isolating email HTML previews inside sandboxed opaque-origin iframes.
- **Non-Cloudflare proxy IP headers:** Per-IP rate limiting on `POST /api/auth/login` and `POST /api/provider-events/:provider_id` uses Cloudflare's edge-set `CF-Connecting-IP` when present, falling back to `True-Client-IP` or the first `X-Forwarded-For` token (capped to 64 safe characters). Self-hosted deployments behind a non-Cloudflare reverse proxy must strip or overwrite client-supplied `True-Client-IP` and `X-Forwarded-For` headers at the proxy so callers cannot spoof rate-limit buckets.
- **Public repository configuration hygiene:** Live Cloudflare `account_id`, D1 `database_id`, and custom domains must live only in the gitignored local `wrangler.toml` (copied from `wrangler.example.toml`), and `GET /api/keys` derives `base_url` from `PUBLIC_BASE_URL` or the request origin.

### Recommended settings

- **`SECURITY_MODE=full`.** This is the default when the variable is unset. Set it explicitly so a later change cannot weaken signing unnoticed.
- **`ENCRYPTION_KEY`.** At least 32 characters, for example from `openssl rand -hex 32`. Required before you can save provider credentials, create managed API keys, or create webhooks. Keep a backup. Do not change it after records are stored, or they must be entered again.
- **`ADMIN_PASSWORD`.** Use a long random value. Dashboard login requires it, and there is no fallback to `API_SECRET`. The login endpoint limits failed attempts to 10 per client IP per 15 minutes.
- **`ALLOWED_ORIGINS`.** Set it to the origins of your web apps if browsers call the SDK or API-key endpoints. It only controls browser CORS. It does not stop a server-side client that holds the key, so it is not an access control.
- **`SEND_RATE_LIMIT_PER_MINUTE`.** Set a cap above your normal peak. It limits how fast a leaked key can send mail. It is unlimited when unset.
- **Keep the development and test overrides off in production.** `ALLOW_LEGACY_CREDENTIAL_KEY`, `ALLOW_PRIVATE_SMTP_HOST`, `ALLOW_PRIVATE_WEBHOOK_URLS`, `WEBHOOK_RETRY_DELAY_MS`, `TEST_PROVIDER_BASE_URL`, and `ALLOW_TEST_PROVIDER_BASE_URL` must stay unset outside local development and automated tests.

Keep `API_KEY` and `API_SECRET` (and any managed key credentials) on servers only. The JavaScript SDK refuses to run in a browser unless you pass `dangerouslyAllowBrowser: true`, and you should not do that with a deployment key.
