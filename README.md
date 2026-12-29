# Unsent

[![npm](https://img.shields.io/npm/v/unsent-sdk?label=npm)](https://www.npmjs.com/package/unsent-sdk)
[![PyPI](https://img.shields.io/pypi/v/unsent-sdk?label=PyPI)](https://pypi.org/project/unsent-sdk/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Report Issues Here](https://img.shields.io/badge/Report-Issues%20Here-orange?style=for-the-badge)](https://reportary.onrender.com/p/ux9b2b8F4pikYYwWBtPU5aCaB-4yT1ywXLPdU9k2EnQepHVsdO5EoSaUcehcwCEt/)

A self-hosted email API that runs on Cloudflare Workers and Cloudflare D1 (SQLite). You deploy it to your own Cloudflare account, connect one or more email providers, and send email from your apps through it with the `unsent-sdk` client for JavaScript, Python, Go, Ruby or Rust.

## What Is It

This service is a self-hosted, serverless email API and background queue worker. It accepts email requests via an authenticated HTTP API, stages them in a transactional SQLite database (Cloudflare D1), and asynchronously delivers them through configured email providers (SMTP, Resend, SendGrid, Mailgun, Postmark).

It includes an embedded, authenticated single-page administration dashboard for inspecting delivery logs, tracking queue health, and managing provider configurations.

## Why Is It

- Zero Infrastructure Cost: Runs within Cloudflare's free tier limits (100,000 Worker requests/day, 100,000 D1 writes/day, 5,000,000 D1 reads/day).
- Overload and Rate-Limit Protection: Serializes email delivery and pools SMTP connections to prevent rate-limit throttling and socket exhaustion on provider accounts.
- Automatic Multi-Provider Failover: Routes emails based on configured priority order and automatically fails over to backup providers if a primary provider refuses an email or hits its daily sending limit. An email with a `from` address uses only providers set up for that address. If no provider takes it, Unsent [tries again for about 23 hours](#when-sending-fails).
- Resilient Background Processing: Utilizes atomic database locks (`UPDATE ... RETURNING`) and self-healing cron fallbacks so that emails do not get lost or stuck in transit and are not sent twice. In rare cases an email can still arrive twice: see [When Sending Fails](#when-sending-fails).

## How to Install

### Let your AI agent set it up

Copy this prompt into your coding agent (Claude Code, Cursor, Codex and similar) from inside the project that should send email. The agent deploys Unsent to your Cloudflare account and connects your project to it. It asks you for the Cloudflare login and a few names along the way.

```text
Set up Unsent (https://github.com/Rishi-Bhati/unsent), a self-hosted email API on Cloudflare Workers, and connect this project to it.

1. Check that Node.js 18 or later and git are installed. Clone the repo into a folder outside this project and read its README.md before running anything.
2. Ask me to run `npx wrangler login` myself, and wait until `npx wrangler whoami` shows I am logged in.
3. Ask me for a Worker name (default "unsent"), an optional custom domain that is already on my Cloudflare account, and a dashboard username (default "admin"). Then run the installer from the clone without prompts:
   ./install.sh --yes --worker-name <name> --admin-user <user> [--domain <host>]
4. The installer saves the generated credentials in the clone's .env file. Never print API_SECRET, ENCRYPTION_KEY or ADMIN_PASSWORD in the chat. Tell me where the file is instead.
5. Check the deployment: GET https://<worker-url>/api/health must return JSON.
6. In this project, install the Unsent SDK for its language (npm install unsent-sdk or pip install unsent-sdk; see the Official SDKs section of the Unsent README for others). Add UNSENT_BASE_URL (the Worker URL), UNSENT_API_KEY (API_KEY from the clone's .env) and UNSENT_API_SECRET (API_SECRET from the same file) to this project's environment file, and make sure that file is git-ignored. Then add a minimal example of sending an email where this project needs it.
7. Tell me to open the dashboard at the Worker URL, sign in with ADMIN_USERNAME and ADMIN_PASSWORD from the clone's .env, add an email provider (SMTP, Resend, SendGrid, Mailgun or Postmark) and send a test email.
```

### Quick install (one command)

The installer checks your Node.js version, installs dependencies, creates the D1 database, applies migrations, generates your secrets, uploads them to Cloudflare and deploys the Worker.

```bash
curl -fsSL https://raw.githubusercontent.com/Rishi-Bhati/unsent/main/install.sh | bash
```

Or from a checkout you already have:

```bash
./install.sh
```

For production, pin a release tag instead of piping `main`. The `--ref` flag clones that tag:

```bash
curl -fsSL https://raw.githubusercontent.com/Rishi-Bhati/unsent/main/install.sh | bash -s -- --ref <tag>
```

Replace `<tag>` with a release tag from the repository's Releases or tags list. Choose one newer than 1.2.1: older releases were not made for this installer. `main` may contain unreleased changes.

It asks for the dashboard username, Worker name and (optionally) a custom domain and fallback SMTP account. Anything you skip takes a safe default. Useful flags:

| Flag | Effect |
|---|---|
| `--local-only` | Install dependencies and set up only the local dev database. No Cloudflare account needed. |
| `--skip-deploy` | Do everything except the final deploy, so you can review `.env` and `wrangler.toml` first. |
| `--yes` | Never prompt; accept every default. Non-secret values only. |
| `--worker-name NAME` | Worker name, default `unsent` (its URL becomes `https://NAME.<subdomain>.workers.dev`). |
| `--domain HOST` | Serve from a custom domain you already have on Cloudflare. Omit it for the `*.workers.dev` URL. |
| `--admin-user NAME` | Dashboard login name, default `admin`. |
| `--db-name NAME` | D1 database name, default `reportary-email-db`. |
| `--ref REF` | Git tag or branch to clone, default `main` (or the `REPO_REF` environment variable). Pin a release tag for production. |
| `--show-secrets` | Print the generated credentials at the end. Only works when run in a terminal. |

Secrets are generated with a CSPRNG and written to `.env` with mode `600`. An existing `.env` is never modified, and an existing D1 database is reused rather than duplicated, so the script is safe to re-run. `API_KEY`, `API_SECRET`, `ENCRYPTION_KEY` and `ADMIN_PASSWORD` are honoured if you export them first.

<a id="workers-dev-name"></a>If your Cloudflare account has never had a Worker, it may not have a `workers.dev` name yet, and the first deploy needs one unless you use a custom domain. In a terminal, `npm run deploy` asks for the name. With `--yes`, or when the installer is piped from `curl`, the deploy stops instead and prints a link: open it, choose a name, and run `./install.sh` again in the `unsent` folder. The name is part of your public URL and is shared by all Workers in the account.

Once it finishes, the generated credentials are saved in `.env`. Sign in to the dashboard with them. Pass `--show-secrets` to print them at the end as well.

### Manual install

Use these steps if you would rather do each part yourself, or if the script does not fit your environment.

#### Prerequisites

- Node.js 18 or later
- Cloudflare account
- Cloudflare Wrangler CLI (`npm install -g wrangler` or via `npx wrangler`)

#### Step 1: Clone and Install Dependencies

```bash
git clone https://github.com/Rishi-Bhati/unsent.git
cd unsent
cp wrangler.example.toml wrangler.toml
npm install
```

#### Step 2: Authenticate with Cloudflare

```bash
npx wrangler login
```

#### Step 3: Provision the D1 Database

```bash
npx wrangler d1 create reportary-email-db
```

Copy the generated `database_id` and update `wrangler.toml`:

```toml
[[d1_databases]]
binding = "DB"
database_name = "reportary-email-db"
database_id = "your-database-id-here"
```

#### Step 4: Apply Database Migrations

Apply database schemas to both local and production environments:

```bash
# Local development
npm run db:migrate:local

# Production
npm run db:migrate:prod
```

#### Step 5: Configure Environment Secrets

Create a `.env` file in the root directory:

```env
API_KEY=your_secure_api_key
API_SECRET=your_secure_hmac_secret
SECURITY_MODE=full
NONCE_TTL_SECONDS=300

# Server-only key for provider credentials at rest (openssl rand -hex 32). Never share it with API clients. Required before you can save provider credentials.
ENCRYPTION_KEY=generate_with_openssl_rand_hex_32

# Dashboard login requires these
ADMIN_USERNAME=admin
ADMIN_PASSWORD=your_dashboard_password

# Optional: hours that idempotency keys are remembered (default 24, range 1-720)
# IDEMPOTENCY_TTL_HOURS=24

# Optional fallback SMTP account, used when no provider in the dashboard can send.
# An email with a "from" address uses it only if that address is SMTP_FROM_EMAIL.
# SMTP_PORT must be 25, 465, 587 or 2525.
# Leave these commented out if you add your provider in the dashboard.
# SMTP_HOST=smtp.gmail.com
# SMTP_PORT=587
# SMTP_SECURE=false
# SMTP_STARTTLS=true
# SMTP_USERNAME=your_email@gmail.com
# SMTP_PASSWORD=your_app_password
# SMTP_FROM_EMAIL=your_email@gmail.com
# SMTP_FROM_NAME=Email Service
# SMTP_THROTTLE_DELAY_MS=1000
```

Keep a copy of `ENCRYPTION_KEY` somewhere safe. Without it the saved provider logins, API keys and webhook secrets in the database cannot be read again.

Optional settings, one line each:

- `PUBLIC_BASE_URL`: public base URL returned by `GET /api/keys` and shown in the dashboard code snippets (defaults to the request origin).
- `ALLOWED_ORIGINS`: comma-separated origins allowed to call the SDK and API-key endpoints from a browser. Unset allows any origin.
- `RECEIVED_MAIL_ENABLED`: `true` switches on [notices for received mail](#notices-for-received-mail). Off by default.
- `SEND_RATE_LIMIT_PER_MINUTE`: maximum `POST /api/send` requests per minute across all clients. Unset means unlimited.
- `ALLOW_LEGACY_CREDENTIAL_KEY`: `true` lets you save provider credentials without `ENCRYPTION_KEY`, using a key derived from `API_SECRET`. Not recommended.
- `ALLOW_PRIVATE_SMTP_HOST`: `true` allows the `SMTP_HOST` fallback to be a private or loopback address and to use any port. For local development only.

To run it on your own computer first, copy the settings to `.dev.vars` and start it. The dashboard is then at http://localhost:8787:

```bash
npm run secrets:deploy
npm run dev
```

Deploy secrets to Cloudflare:

```bash
npm run secrets:deploy -- --prod
```

#### Step 6: Deploy to Cloudflare Workers

```bash
npm run deploy
```

`npm run deploy` applies any pending D1 migrations to the production database before deploying, so the schema is always updated before the new code goes live.

If wrangler says that you need to register a `workers.dev` subdomain, see [the note above](#workers-dev-name).

Once deployed, your live service URL will be displayed in the terminal:
`https://<name in wrangler.toml>.<your-subdomain>.workers.dev`

### Send your first email

1. Open the service URL and sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from `.env`.
2. Under **Providers**, choose **Add a provider** and enter an account with an email service (Resend, SendGrid, Mailgun, Postmark or SMTP). The From address must be one that service lets you send from.
3. Open the menu next to the provider, choose **Send a test**, and send a test email to yourself.
4. Under **Keys**, choose **New key**. The signing secret is shown only once, so save it now.
5. Under **Docs**, copy the example for your language, put in the key and the secret, and run it. The email appears under **Emails**, first as **Queued** and shortly after as **Sent**.

## Upgrading

Run these steps in the checkout you deployed from, in this order. Pick a quiet moment: between the database update and the new code going live, and for longer if that deploy fails, the old code can answer sends with `500`. A send that got a `500` was not accepted and can be repeated.

1. Read the Upgrade notes for the release you are installing in [CHANGELOG.md](CHANGELOG.md), and the list at the end of this section.
2. Back up the database and your settings, outside the checkout. The backup contains the text of your emails, so keep it private. Without the `ENCRYPTION_KEY` from `.env`, the saved provider logins in it cannot be read.

   ```bash
   npx wrangler d1 export DB --remote --output=../unsent-backup.sql
   cp .env ../unsent-backup.env
   cp wrangler.toml ../unsent-backup.wrangler.toml
   ```

3. Get the new version. Releases up to 1.2.1 included a `wrangler.toml`, which newer ones do not, so when you leave one of those, set yours aside and put it back:

   ```bash
   git fetch --tags
   git checkout -- wrangler.toml   # only when you are on 1.2.1 or older
   git checkout <tag>
   cp ../unsent-backup.wrangler.toml wrangler.toml
   npm install
   ```

4. Update the database and deploy. This one command does both, in the right order:

   ```bash
   npm run deploy
   ```

5. Wait about half a minute, because Cloudflare can keep running the old code for a moment after a deploy. Then check it: `https://<your-service>/api/health` answers with `"status":"ok"`, you can sign in, and a test email arrives.

### If an upgrade goes wrong

- **The database update failed**: the new code was not deployed. Fix the reported problem and run `npm run deploy` again. Migrations that were already applied are skipped.
- **A migration stops halfway with `duplicate column name`**: SQLite cannot skip an `ALTER TABLE ... ADD COLUMN` that already ran, so re-running `0007`, `0010`, `0011` or `0013` after a partial run fails on that line. Run only the statements after the column that already exists (the `DROP INDEX IF EXISTS` and `CREATE INDEX IF NOT EXISTS` lines are safe to repeat), then verify the columns and indexes are in place.
- **The database was updated but the deploy failed**: run `npm run deploy` again soon, because the old code may not be able to send with the new database.
- **You want the old version back**: the database stays as it is, only the code goes back. Versions up to 1.2.1 need an index that migration `0010` removed, and without it every send fails with `500`. Put it back first:

  ```bash
  npx wrangler d1 execute DB --remote --command "CREATE UNIQUE INDEX IF NOT EXISTS idx_emails_idempotency_key ON emails(idempotency_key)"
  npx wrangler rollback
  ```

  This is refused if two API keys have used the same idempotency key. Remove the index again when you next upgrade, just before `npm run deploy`:

  ```bash
  npx wrangler d1 execute DB --remote --command "DROP INDEX IF EXISTS idx_emails_idempotency_key"
  ```

  An email that is being sent when you go back, or that waits for Resend's confirmation, can go out twice, or be shown as failed although it arrived: 1.2.1 does not know what happened to it.

- **The data itself is damaged**: load the backup into a new, empty database with the commands below, then put its name and ID into `wrangler.toml` and run `npm run deploy`. Everything since the backup is missing, and emails that were still queued in it are sent, even if they went out after the backup was made.

  ```bash
  npx wrangler d1 create unsent-restored
  npx wrangler d1 execute unsent-restored --remote --file=../unsent-backup.sql
  ```

### What changes for existing deployments

- Set `ENCRYPTION_KEY` before you save provider credentials, create managed API keys, or create webhooks. Without it, saving or creating fails with `500 server_misconfigured`.
- Migrations `0006_rate_limits.sql`, `0007_send_options.sql`, `0008_api_keys.sql`, `0009_webhooks.sql`, `0010_security_hardening.sql`, `0011_shared_resend_webhook.sql`, `0012_inbound_addresses.sql`, and `0013_expires_at.sql` are applied automatically by `npm run deploy` (and locally by `npm run db:migrate:local`). For a manual deploy, run `npm run db:migrate:prod` first.
- Browser apps that call the dashboard or admin endpoints from another origin stop working, because those endpoints send no CORS headers. The SDK endpoints are unaffected unless you set `ALLOWED_ORIGINS`.
- An email sent with a `from` address and no `provider_id` is delivered only by providers configured for that address, or by the `SMTP_HOST` fallback if the address is `SMTP_FROM_EMAIL`. If there is none, the email is refused or fails. It no longer goes out through a provider or fallback of another address. Add a provider for each address you send from, and a second one if you rely on failover. To use one particular provider, send its `provider_id`; a `from` address must then be the one configured for it.
- `POST /api/send` rejects some input that it used to clean up, with `400 validation_error`:
  - Each `to`, `cc` and `bcc` entry and the sender address must be one bare email address, without a display name, spaces, commas, quotes, `<>` or control characters.
  - Sender names must not contain `"`, `\`, `<`, `>` or control characters.
  - Attachment filenames must not contain `"`, `\`, `/`, `;` or control characters.
  - An attachment's `mimeType` must have the form `type/subtype`, such as `application/pdf`.
- If you use the `SMTP_HOST` fallback, its host must not be a private or loopback address, and `SMTP_PORT` must be 25, 465, 587 or 2525. Otherwise delivery through it fails. `ALLOW_PRIVATE_SMTP_HOST=true` lifts both limits, for local development only.
- `GET` requests with a wrong or revoked `X-API-Key` get the error code `invalid_api_key` instead of `unauthorized`. The status is still `401`, and requests without credentials still get `unauthorized`.
- During an outage an email is tried for about 23 hours instead of about two minutes, so `email.failed` comes later. Set `expires_in_seconds` for emails that are useless when late.
- After a timeout an email is no longer handed to another provider, because the first one may have it. See [When Sending Fails](#when-sending-fails).

## Critical Security Measures

1. Application-Level AES-256-GCM Envelope Encryption
Third-party credentials (SMTP passwords, Resend/SendGrid API keys, Postmark tokens), managed API key signing secrets, and webhook signing secrets stored in Cloudflare D1 are encrypted using AES-256-GCM with a key derived from `ENCRYPTION_KEY`, a server-only secret that is separate from the `API_SECRET` used by API clients. Records written before `ENCRYPTION_KEY` was set are re-encrypted automatically by the cron trigger. If `ENCRYPTION_KEY` is not set, saving provider credentials fails (unless `ALLOW_LEGACY_CREDENTIAL_KEY=true` is set, which derives the key from `API_SECRET` instead), and creating managed API keys or webhooks fails. Each record uses an independent 96-bit initialization vector (`IV`). Database backups and raw database dumps contain only ciphertext, never plaintext secrets. Decryption occurs solely in Worker memory during dispatch or verification.

2. HMAC-SHA256 Request Signing and Anti-Replay Protection
In `signed` and `full` security modes, API requests require HMAC-SHA256 signatures over a canonical string composed of the Unix timestamp, unique nonce and SHA-256 body hash. The method and path are not part of the signature. Timestamps are strictly verified within a +/- 3-minute window, and nonces are recorded in D1 to prevent replay and capture attacks.

3. Constant-Time Cryptographic Verification
All API key checks and signature comparisons utilize constant-time equality checks (`timingSafeEqual`) to prevent timing side-channel attacks.

4. Server-Side Request Forgery (SSRF) Prevention
All outbound network calls—including webhook deliveries—validate destination hosts and IP ranges against loopback, RFC 1918 private networks, broadcast addresses, and cloud provider metadata services (such as 169.254.169.254). Webhook URLs require `https://`, and redirects are not followed.

5. Header and Body Injection Prevention
Recipient and sender addresses, sender names, attachment filenames and MIME types that contain line breaks or other control characters are rejected with `400 validation_error`, and line breaks in the subject are replaced with spaces, to prevent email header injection. Secrets returned to the administration dashboard are masked (`••••••••`) before transmission.

6. Blind Copies Stay Blind
Blind-copied (`bcc`) recipients are delivered through the SMTP envelope only. The generated message carries no `BCC:` header, so its recipients cannot see the blind-copy list. `npm run test:bcc` verifies both halves of that guarantee: the bcc address is offered in `RCPT TO`, and it appears nowhere in the message. See `src/mailer.ts` for why the SMTP library is wrapped.

For the trust model (who can read what with each key) and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

## Send Options: Reply-To, Headers, Priority, and Metadata

`POST /api/send` accepts optional fields for replies, unsubscribe headers, queue prioritization, and structured labels. You can leave out any of them. If you are upgrading, other rules of this endpoint have changed: see [What changes for existing deployments](#what-changes-for-existing-deployments).

### Reply-To and Allowlisted Headers

- **`reply_to`**: a single bare email address (same rules as `to`: up to 254 characters, no display name, spaces, quotes, `<>`, commas, or control characters).
- **`headers`**: a JSON object limited to an allowlist of headers (matched case-insensitively, stored and sent with canonical casing): `List-Unsubscribe`, `List-Unsubscribe-Post`, and `List-Id`. Any other header returns `400 header_not_allowed`.

Example with RFC 8058 one-click unsubscribe:

```json
{
  "to": "subscriber@example.com",
  "from": "news@example.com",
  "subject": "Weekly digest",
  "html": "<p>This week's highlights.</p>",
  "reply_to": "support@example.com",
  "headers": {
    "List-Unsubscribe": "<https://example.com/unsubscribe/abc>, <mailto:unsubscribe@example.com?subject=unsubscribe>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    "List-Id": "Example News <news.example.com>"
  }
}
```

- `List-Unsubscribe` accepts one or more comma-separated `<https:...>` or `<mailto:...>` URIs.
- `List-Unsubscribe-Post` must be exactly `"List-Unsubscribe=One-Click"` and requires an `https:` entry in `List-Unsubscribe`.
- `List-Id` accepts optional free text ending in `<list-id>` (up to 255 characters).

`reply_to` and `headers` are delivered across every provider (SMTP, Resend, SendGrid, Mailgun, Postmark) and returned on `GET /api/emails` and `GET /api/emails/{id}`.

### Priority and Queue Order

- **`priority`**: `"high"`, `"normal"` (default), or `"bulk"` on `POST /api/send` (invalid values return `400 invalid_priority`).
- **Queue order**: the worker always picks the next eligible email by priority (`high`, then `normal`, then `bulk`). Within one priority, emails that were never tried come before those that wait for another try, and the oldest comes first. One of every five picks takes a waiting email first, so that these get their turn too. The worker re-selects after every send, so a `high`-priority email jumps ahead of an existing `bulk` backlog.
- **`GET /api/status`** returns `queued_by_priority: { "high": ..., "normal": ..., "bulk": ... }` alongside the total `queued`, `sending`, `sent`, and `failed` counts (global across all keys).
- **`GET /api/emails?priority=high|normal|bulk`** filters the list by priority.

### Time Limit

- **`expires_in_seconds`**: optional integer from 60 to 86400 on `POST /api/send` (invalid values return `400 invalid_expires_in_seconds`). No new try starts after that time: the email becomes `failed` with the error "Time limit reached". Use it for emails that are useless when late, such as sign-in codes.
- An email that a provider may already have accepted when the time is up is marked as uncertain instead (see [When Sending Fails](#when-sending-fails)).
- Email objects carry the time as `expires_at` (Unix time in milliseconds, `null` without a limit).

### Metadata and Filtering

- **`metadata`**: an optional JSON object with up to **20** keys (`^[A-Za-z0-9_.-]{1,40}$`), string values up to 256 characters (no control characters), and serialized JSON size up to 4096 bytes (`400 invalid_metadata` otherwise).
- Metadata is returned on `GET /api/emails`, `GET /api/emails/{id}`, and webhook payloads.
- Filter emails with exact, case-sensitive matches via query parameters:

```text
GET /api/emails?metadata.project=acme&metadata.category=confirm&priority=high
```

Up to 5 `metadata.<key>=<value>` filters can be combined (ANDed together) alongside `priority`, `status`, `q`, `from`, `to`, `sort`, `limit`, and `offset`.

## When Sending Fails

What happens next depends on the provider's answer:

| Answer | What Unsent does |
|---|---|
| Refused for now: rate limit, `500`, `503`, SMTP `4xx`, no connection, daily limit reached | Tries the next provider. If none takes the email, it waits and tries again: up to 10 tries in about 23 hours, with gaps of 30 s, 1 min, 2 min, 10 min, 30 min, 1 h, 3 h, 6 h and 12 h |
| Refused for good by every provider: other `4xx`, SMTP `5xx`, wrong credentials | Three tries, then `failed` |
| No clear answer: timeout, connection lost after the message was handed over, `502`, `504` | Does not hand the email to another provider, because this one may have it |

A `500` from a provider counts as refused, so an email that was accepted in spite of it can arrive twice.

After no clear answer:

- **Resend** is asked again with the same `Idempotency-Key` and the same content, which Resend does not send twice. The email stays `sending` for up to 23 hours until Resend confirms or refuses it. A refusal at this point does not show whether the first request was accepted, so the email then ends as uncertain.
- **SMTP, SendGrid, Mailgun and Postmark** offer no such protection, so the email ends as `failed` with `"delivery_uncertain": true`. The error says what happened. Check at the provider whether the email went out before you send it again.

While an email waits, its status is `queued` (or `sending` while Resend is asked), and `next_try_at` has the time of the next try. `GET /api/emails`, `GET /api/emails/{id}` and the `email.failed` webhook carry `delivery_uncertain`.

**On Cloudflare's free plan:** the plan allows [10 ms of CPU time per run](https://developers.cloudflare.com/workers/platform/limits/#cpu-time). A run with waiting email can use more: up to 121 ms in our test. In that test, on 27 December 2026, 500 emails waited during an outage of stand-in providers. Cloudflare stopped none of the 51 runs that sent them, and every email arrived once, the last one about 51 minutes after the outage. Cloudflare may apply the limit more strictly at another time. The paid plan allows 30 seconds per run by default.

### Send Again

A finally failed email can be put back into the queue with **Send again** under **Emails** in the dashboard, or with `POST /api/emails/{id}/send-again`, signed like `POST /api/send`:

```json
{ "updated_at": 1767225600000 }
```

`updated_at` is the value from the email you looked at, so a repeated request does not send twice. The answer is `202`, and the tries start again from the beginning. If the email fails again, `email.failed` is sent again with a new event ID. A managed API key can send only its own emails again.

If the email is uncertain at Resend, it goes to Resend under its old `Idempotency-Key` for up to 23 hours, so it does not arrive twice. This holds as long as the provider keeps the same Resend API key. After a refusal that Resend has stored under that key, Resend would only repeat the refusal, so a confirmed "Send again" uses a new key, and the email can then arrive twice.

| `409` code | Meaning |
|---|---|
| `delivery_uncertain` | The email may already have been delivered, or it failed under an older version that did not record this. Check at the provider, then repeat the request with `"confirm_uncertain": true` |
| `not_failed` | The email has not finally failed |
| `email_changed` | The email changed since you looked at it, for example because it was already sent again |
| `email_expired` | Its time limit is over |

## Discovering Active Senders (`GET /api/senders`)

`GET /api/senders` returns the `from` addresses the caller may currently send from, grouped by lowercased `email`:

- Authenticates with `X-API-Key` (root or managed key; unsigned, CORS-enabled like other SDK `GET` endpoints) or a dashboard session.
- Returns `senders` (each with `email`, `name`, `requires_provider_id`, and non-secret `providers` routing/daily-limit details), `default_sender`, and `api_key` (`{ id, label, restricted }`). Provider credentials and secrets are never included.
- Includes the `SMTP_*` fallback sender only when **no** D1 provider is active (once any D1 provider is active, the environment SMTP account is only a silent failover path).
- For a managed key with `allowed_from`, only matching addresses are returned.

## Multiple API Keys

The environment `API_KEY` and `API_SECRET` remain the unrestricted **root** key (`id: "root"`). From the dashboard (or the admin-only `/api/api-keys` endpoints, requiring `ENCRYPTION_KEY`), you can create **managed API keys** (`unk_...` key and `uns_...` HMAC secret, shown once on creation):

- **Labels and sender restrictions**: each key has a `label` (1–100 characters) and an optional `allowed_from` list of up to 50 bare addresses (`null` allows any active sender).
- **Signing**: in `signed` and `full` security modes, requests made with a managed key are signed with that key's `secret` using the same HMAC scheme as the root key.
- **Send rules**: when `allowed_from` is set, `from` (or the `from_email` of an explicit `provider_id`) must be in the list (`403 sender_not_allowed` otherwise). If both are omitted, the email is pinned to the key's first allowed address (`400 unauthorized_sender` if no active provider serves it).
- **Visibility**: managed keys see only the emails queued with that key on `GET /api/emails` and `GET /api/emails/{id}` (other emails return `404 not_found`). `GET /api/status` remains global (counts only), `GET /api/senders` is filtered to `allowed_from`, and admin endpoints (`/api/keys`, `/api/api-keys*`, `/api/webhooks*`, `/api/inbound-addresses*`, `/api/providers*`, `DELETE /api/emails/{id}`) return `403 forbidden`.

## Signed Webhooks and Provider Events

### Outgoing Webhooks

Configure webhook endpoints in the dashboard (or `/api/webhooks`, admin session only; requires `ENCRYPTION_KEY`). Each webhook chooses a `https://` URL, subscribed events (`email.sent`, `email.failed`, `email.bounced`, `email.complained`, `email.delivered`; default all), and an optional `api_key_id` filter (`null` for all emails, `"root"`, or `"key_..."`). `email.failed` fires only on final failure; interim retries do not emit it. Its `data.delivery_uncertain` is `true` if the provider may have accepted the email all the same.

Every delivery is `POST <url>` with JSON body and these headers:

- `Unsent-Webhook-Id`: `evt_<32 hex>`, or `rcv_...` for [received mail](#notices-for-received-mail) (constant across retries of the same event—use it to de-duplicate)
- `Unsent-Webhook-Timestamp`: Unix timestamp in seconds for this attempt
- `Unsent-Signature`: `v1=<hex>` (space-separated `v1=<new> v1=<old>` during the 24-hour window after `rotate-secret`)
- `User-Agent`: `Unsent-Webhooks/1`

Only if your `wrangler.toml` is from 1.2.1 or older and does not have the second flag below: a webhook to another Worker on the same `workers.dev` name as Unsent fails with `HTTP 404`, because Cloudflare blocks the call, although the same URL works from outside. Add the flag to `wrangler.toml`, then run `npm run deploy`:

```toml
compatibility_flags = [ "nodejs_compat", "global_fetch_strictly_public" ]
```

The signature is the lowercase hex HMAC-SHA256 of `<Unsent-Webhook-Id>.<Unsent-Webhook-Timestamp>.<raw_body>`, keyed with the full webhook secret string (including the `whsec_` prefix) as UTF-8. Reject timestamps outside ±300 seconds and compare signatures in constant time.

Example verification in Node.js (pass the exact raw request body):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export function verifyUnsentWebhook(rawBody, headers, secret, toleranceSeconds = 300) {
  const id = headers['unsent-webhook-id'];
  const timestamp = headers['unsent-webhook-timestamp'];
  const sigHeader = headers['unsent-signature'];
  if (!id || !timestamp || !sigHeader) return false;

  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > toleranceSeconds) {
    return false;
  }

  const expected = Buffer.from(
    createHmac('sha256', secret).update(`${id}.${timestamp}.${rawBody}`).digest('hex'),
    'utf8'
  );

  return sigHeader.split(/\s+/).some((part) => {
    if (!part.startsWith('v1=')) return false;
    const actual = Buffer.from(part.slice(3), 'utf8');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
}
```

**Retries**: any `2xx` status counts as delivered. Non-`2xx` responses, redirects (not followed), 10-second timeouts, or network errors are retried from the outbox via cron for up to 7 total attempts (~1 min, 5 min, 30 min, 2 h, 6 h, 12 h backoff).

### Inbound Provider Events

Point your email provider's webhook at `POST /api/provider-events/<provider_id>` (displayed for each provider in the dashboard). This endpoint takes no Unsent API key; instead it verifies the provider's own signature or credentials using optional fields stored encrypted on the provider:

| Provider type | Credential field(s) | Verification scheme |
|---|---|---|
| `resend` | `webhook_secret` (`whsec_...`) | Svix (`svix-id`, `svix-timestamp`, `svix-signature`, HMAC-SHA256) |
| `sendgrid` | `webhook_public_key` (base64 DER or PEM) | ECDSA P-256 (`X-Twilio-Email-Event-Webhook-Signature` + `-Timestamp`) |
| `mailgun` | `webhook_signing_key` | `signature.timestamp` + `signature.token` HMAC-SHA256 |
| `postmark` | `webhook_username`, `webhook_password` | HTTP Basic auth (constant-time compare) |
| `smtp` | — | Not supported (`401 invalid_signature`) |

Matched events (by `provider_message_id`, or by the `unsent_email_id` tag attached when sending) are saved on the email (`events` in `GET /api/emails/{id}` and in the dashboard) and forwarded to matching webhooks as `email.bounced`, `email.complained`, or `email.delivered`.

An event is recorded only for emails sent through the provider in the URL, or through a Resend provider linked to it as described next. Other events get the same `200` reply and are ignored. For Resend, the tag counts only when the event has no message ID or the email has none stored, so an event with a different message ID never matches by tag. If Resend accepted an email but Unsent missed the answer and sent it again, events for the first copy are therefore not recorded.

- **Failed attempts**: after 20 failed requests from one IP in 15 minutes, further failed ones get `429 rate_limited` with `Retry-After` instead of `401 invalid_signature`. Resend, SendGrid and Mailgun events with a valid signature are never limited. Postmark uses a password, so once the limit is reached its requests are refused without checking it.
- **Size**: a body over 1 MB is dropped with `200 {"received":0}`, for every provider ID. An error would only make the provider send the same body again. The Worker log shows a line for each dropped body.

#### One Resend webhook for several providers

A Resend webhook reports events for the whole Resend account. If several of your Unsent providers use the same Resend account (for example one per sender address), they can share one webhook:

1. Pick one of them as the main provider. In Resend, add a webhook for `email.bounced`, `email.complained` and `email.delivered` with the main provider's inbound URL, and save its signing secret on the main provider.
2. Edit each of the other providers and set **Also accept events from** to the main provider. They need no webhook or signing secret of their own.
3. Soon after linking, remove the other providers' old webhooks in Resend. While both exist, an event that arrives through both is normally stored and forwarded once, but in rare cases twice: if it is being processed while the link changes or the Worker is updated, or if its payload is over 4 KB and it first arrived before the link was added.

Things to know:

- Link only providers of the same Resend account. They may use different API keys. If you move a linked provider to another account, remove its link. If you move the main provider, remove the links of all providers that point to it.
- The link works in one direction and for one step: the main provider's webhook can report events for the linked provider, not the other way round, and links of links are not followed. Point every provider at the main one.
- Events of linked providers match on Resend's message ID only, never on the `unsent_email_id` tag. They are recorded and forwarded with the provider that sent the email, as if its own webhook had received them.
- A provider with addresses for [received mail](#notices-for-received-mail) cannot be linked. Move the addresses to the main provider or delete them first. If received mail is switched off, set `RECEIVED_MAIL_ENABLED` to `true` to do that.
- An inactive provider gets no events. If the main provider is inactive or deleted, events stop for all linked providers. Deleting it, or changing its type, also removes the links. A provider that changes type loses its own link too.
- Only Resend providers can be linked. In the API, the field is `events_from_provider_id` on `POST` and `PUT /api/providers` (admin session only): the main provider's ID, or `null` to remove the link.

### Notices for Received Mail

This is off by default. Set the variable `RECEIVED_MAIL_ENABLED` to `true` to switch it on. While it is off, `/api/inbound-addresses*` answers `404 received_mail_disabled`, the dashboard does not show the section, and received-mail events get `200 {"received":0}` and store nothing. Notices still waiting when you switch it off are not sent: the next run (every minute) marks them as failed and empties them, and they stay that way if you switch it on again.

If you receive mail with Resend, Unsent can tell your app when a mail for one of your addresses arrives. The notice says which mail it is and which of your addresses it was sent to. It does not contain the mail, so fetch that from Resend if you need it.

Resend reports mail to *every* address of the domain. Unsent acts only on the addresses you list. Mail to any other address gets the same `200` reply, and Unsent stores and logs nothing about it.

1. Create an outgoing webhook, or pick an existing one. It gets the notices whatever its event list and `api_key_id` filter say. You cannot subscribe to `email.received`, and no other webhook gets it.
2. List each address, in the dashboard under **Received mail** (on the **Keys** page) or through the API (admin session only):

   ```http
   POST /api/inbound-addresses
   { "address": "mail@example.com", "provider_id": "resend_main", "webhook_id": "wh_0123456789abcdef", "forward_subject": false }
   ```

   `provider_id` is the Resend provider whose inbound URL receives the event. `forward_subject` (default `false`) and `is_active` (default `true`) are optional. `GET /api/inbound-addresses` lists the rows, and `PATCH` and `DELETE /api/inbound-addresses/{id}` change or remove one.
3. Last, in Resend, add `email.received` to the webhook that already points at your provider's inbound URL (or create one, see [Inbound Provider Events](#inbound-provider-events)). Mail that arrives before its address is listed raises no notice.

The webhook then receives, signed like every other delivery:

```json
{
  "id": "rcv_f429a517-f9f0-49d4-97e3-649b5b074eac_81df589b1dce",
  "type": "email.received",
  "created_at": 1798192805250,
  "data": {
    "provider_email_id": "f429a517-f9f0-49d4-97e3-649b5b074eac",
    "addresses": ["mail@example.com"],
    "received_at": 1798192801126
  }
}
```

- `provider_email_id` is Resend's ID, not Unsent's `email_id`. `addresses` names only your listed addresses that belong to this webhook. Times are in milliseconds.
- `data.subject` (at most 512 characters) is there only if `forward_subject` is on for every address in the notice. The sender, other recipients, message ID and attachment details are never included.
- **Matching**: the whole address in `to`, `cc`, `bcc` or `received_for` must match; upper and lower case are the same. There are no wildcards, and `mail+tag@example.com` does not match `mail@example.com`. Addresses must be plain ASCII. A provider can have up to 50, and each address can be listed once.
- **Duplicates**: a repeated event adds no second notice while the first one still waits. After that, a repeat or a manual replay in Resend sends a notice with the same `id` again, so ignore IDs you have already handled.
- **Failures**: if Unsent cannot store a notice, it answers `503` and Resend sends the event again. Delivery to your webhook is retried like any other.
- **Limits**: about 200 notices per address and 500 per provider each day (UTC), because anyone can send mail to a public address. Above a limit, Unsent answers `200`, drops the notice and usually writes one line a day per limit to the Worker log. A mail to several of your addresses still raises a notice if one of them is below its limit. Many mails to one or two addresses leave notices for the others, but three or more busy addresses can use up the 500 of their provider. Other webhook events are sent first, and each run sends at most 5 notices, so many mails cannot hold up delivery events. Webhooks take turns with these 5 places, so one that is down does not hold up the others; five or more that are down can. If 19 or more other events are due, a run sends one notice, the oldest.
- **No notice** is raised while the address or the webhook is switched off, above a limit, or if the event is over 1 MB. Switching off a webhook also fails the notices that are still waiting for it.
- **Missed notices**: the mail is still in Resend. If your receiver was down for longer than the retries last (about 20 hours), or notices were dropped for one of the reasons above, replay the events in Resend once the cause is fixed. Events over 1 MB are dropped again.
- **Linked providers**: if a provider [accepts events from another one](#one-resend-webhook-for-several-providers), received mail arrives through the main provider, so list the address under that one. Unsent refuses an address under a linked provider, and refuses to link a provider that still has addresses.
- **Changes** to an address, including `forward_subject`, apply to new mail. Notices already waiting keep the settings they were made with, so a subject can still be sent for about 20 hours, and a failed notice keeps it until it is deleted.
- **Removed with its provider or webhook**: deleting the provider, changing its type, creating it again under the same ID, or deleting the webhook also deletes the listed addresses that use it. Mail to them then raises no notice until you list them again.
- **Kept for**: the stored notice is emptied once it has been delivered, and the entry in the webhook's delivery list disappears after 7 days, even if it was never delivered.
- The recipient fields come from the mail itself and can be forged, so a notice does not prove who sent the mail or that it is wanted.

## Idempotent Sends

`POST /api/send` accepts an optional idempotency key, so a request retried after a timeout or network error never sends the same email twice.

- Send it as the `idempotency_key` body field. In `signed` and `full` mode the body field is required, because it is covered by the HMAC signature and the header is not. In `api-key-only` mode and dashboard sessions the `Idempotency-Key` header also works. If both are present they must match.
- Keys are 1-255 printable ASCII characters without spaces (a UUID or `order-123:receipt` both work).
- An empty or whitespace-only key (an empty `idempotency_key` field, or an `Idempotency-Key` header that is present but empty) is rejected with `400` and code `invalid_idempotency_key`. It is not ignored.
- The first request returns `202` with the new email `id`. A repeat with the same key and the same message returns `200` with the original `id`, `"idempotent_replay": true`, and an `Idempotent-Replayed: true` header. When `reply_to`, `headers`, `priority`, `metadata`, or `expires_in_seconds` are provided, they are included in the fingerprint; replays of pre-upgrade requests without them still match.
- Idempotency keys are scoped per API key (the root key and dashboard sessions share one namespace): reusing a key with a different message returns `409` with code `idempotency_key_conflict`. Different API keys using the same key queue independent emails with no `409`.
- After an email has finally failed, repeating the request with the same key returns that failed email and does not send it again. Use [Send again](#send-again) instead of a new key: it knows whether the email may already have been delivered. A finally failed email always has three or more `attempts`.
- Each retry still needs a fresh `X-Nonce` and `X-Timestamp` in `signed`/`full` mode; only the idempotency key stays the same.
- Keys are remembered for 24 hours by default, counted from when the original email was created. Set `IDEMPOTENCY_TTL_HOURS` (1 to 720) to change this. After a key expires, sending with it creates a new email and the key moves to that email. An invalid `IDEMPOTENCY_TTL_HOURS` makes sends that carry a key fail with `500` and code `server_misconfigured`.

## Error Responses

Every error response has the same JSON shape:

```json
{ "error": "Unauthorized", "code": "invalid_signature", "reason": "Invalid signature (wrong API secret, or the headers or body changed after signing)" }
```

`error` is a readable message, `reason` adds detail when available, and `code` is stable, so branch on `code`:

| Status | Code | Meaning |
|---|---|---|
| 400 | `validation_error`, `invalid_json`, `invalid_idempotency_key`, `unauthorized_sender`, `invalid_reply_to`, `invalid_headers`, `header_not_allowed`, `invalid_header_value`, `invalid_priority`, `invalid_metadata`, `invalid_expires_in_seconds`, `invalid_webhook_url`, `bad_request` | The request is malformed, a send/webhook option failed validation, or the sender/provider is not configured |
| 401 | `invalid_api_key`, `invalid_header`, `timestamp_skew`, `invalid_nonce`, `missing_signature`, `invalid_signature`, `nonce_reused`, `unauthorized` | Authentication or inbound provider signature verification failed |
| 403 | `forbidden`, `sender_not_allowed` | Requires an admin dashboard session, or the sender is not in the managed API key's `allowed_from` list |
| 404 | `received_mail_disabled` | Notices for received mail are switched off on this server |
| 404 | `not_found` | Unknown route, email, webhook, API key, provider, or inbound address |
| 409 | `idempotency_key_conflict` | Idempotency key reused with different content by the same API key |
| 409 | `delivery_uncertain`, `not_failed`, `email_changed`, `email_expired` | The email cannot be [sent again](#send-again) like this |
| 409 | `conflict` | The inbound address is already listed, the provider has 50 already, or something changed at the same time |
| 413 | `payload_too_large` | Body or attachments exceed the size limits |
| 500 | `internal_error`, `server_misconfigured` | Server-side failure. Details are written to the Worker log only and are not returned in the response. Safe to retry with the same idempotency key |
| 502 | `provider_error` | The provider rejected a provider test from the dashboard (`POST /api/providers/test`). A general failure message is returned; details are written to the Worker log only |
| 503 | `storage_unavailable` | A notice for received mail could not be stored. The provider sends the event again |

## Official SDKs

Official clients handle request signing, nonces, idempotency keys, retries and attachments for you. Each implements the same contract ([`sdk/SPEC.md`](sdk/SPEC.md)), so behavior is identical across languages.

| Language | Install | Package |
|---|---|---|
| JavaScript / TypeScript | `npm install unsent-sdk` | [![npm](https://img.shields.io/npm/v/unsent-sdk)](https://www.npmjs.com/package/unsent-sdk) |
| Python | `pip install unsent-sdk` | [![PyPI](https://img.shields.io/pypi/v/unsent-sdk)](https://pypi.org/project/unsent-sdk/) |
| Go | `go get github.com/Rishi-Bhati/unsent/sdk-go@main` | Not tagged yet; installs from GitHub |
| Ruby | `gem 'unsent-sdk', git: 'https://github.com/Rishi-Bhati/unsent', glob: 'sdk-ruby/*.gemspec'` in your Gemfile | Not on RubyGems yet; installs from GitHub |
| Rust | `cargo add unsent-sdk --git https://github.com/Rishi-Bhati/unsent` | Not on crates.io yet; installs from GitHub |

All five SDKs read the same three environment variables: `UNSENT_BASE_URL` (your Worker URL), `UNSENT_API_KEY` and `UNSENT_API_SECRET` (the `API_KEY` and `API_SECRET` values from your `.env`).

### JavaScript / TypeScript

The [`sdk/`](sdk/README.md) folder contains `unsent-sdk`, with no dependencies, for Node, Bun, Deno, Cloudflare Workers and Next.js:

```ts
import { Unsent } from 'unsent-sdk';

const unsent = new Unsent(); // reads UNSENT_BASE_URL, UNSENT_API_KEY, UNSENT_API_SECRET
await unsent.send({ to: 'user@example.com', subject: 'Welcome', html: '<p>Hello!</p>' });
```

See the [SDK README](sdk/README.md) for the full guide.

### Python

[`sdk-python/`](sdk-python/README.md) — `pip install unsent-sdk`. Standard library only, sync and `asyncio` clients, plus a Django `EMAIL_BACKEND` and FastAPI helpers:

```python
from unsent import Unsent

unsent = Unsent()  # reads UNSENT_BASE_URL, UNSENT_API_KEY, UNSENT_API_SECRET
unsent.send(to="user@example.com", subject="Welcome", html="<p>Hello!</p>")
```

### Go

[`sdk-go/`](sdk-go/README.md) — standard library only, `context.Context` on every call, typed errors for `errors.As`/`errors.Is`:

```go
client, _ := unsent.NewFromEnv()
client.Send(ctx, unsent.SendParams{To: []string{"user@example.com"}, Subject: "Welcome", HTML: "<p>Hello!</p>"})
```

### Ruby

[`sdk-ruby/`](sdk-ruby/README.md) — install from GitHub with the Gemfile line above. No runtime dependencies, with an ActionMailer delivery method for Rails:

```ruby
client = Unsent::Client.new   # reads UNSENT_BASE_URL, UNSENT_API_KEY, UNSENT_API_SECRET
client.send_email(to: 'user@example.com', subject: 'Welcome', html: '<p>Hello!</p>')
```

### Rust

[`sdk-rust/`](sdk-rust/README.md) — `cargo add unsent-sdk --git https://github.com/Rishi-Bhati/unsent`. Async on tokio + reqwest (rustls), no `unsafe` code:

```rust
let client = unsent::Unsent::from_env()?;
client.emails().send(
    unsent::SendEmail::builder().to("user@example.com").subject("Welcome").html("<p>Hello!</p>"),
).await?;
```

## Running the Server Tests

Run the server integration suite against an isolated local environment:

```bash
npm run test:server
```

`scripts/run-server-tests.sh` (via `scripts/e2e-server.sh`) starts a local Wrangler Worker (`SECURITY_MODE=full`) backed by a fresh local D1 database with all migrations applied, a local SMTP sink (`scripts/smtp-sink.mjs`), and a fake HTTP provider server (`scripts/fake-provider.mjs`) simulating Resend, SendGrid, Mailgun, and Postmark. No real email is sent and no real provider or Cloudflare API calls are made.

Other checks:

```bash
npm run typecheck   # TypeScript check for src/
npm run test:bcc    # Verify blind-copy recipients never appear in message headers
```

## Report Issues

If you run into any issues or have feedback, please report them here:
[Report Issues & Feedback](https://reportary.onrender.com/p/ux9b2b8F4pikYYwWBtPU5aCaB-4yT1ywXLPdU9k2EnQepHVsdO5EoSaUcehcwCEt/)
