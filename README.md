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
- Automatic Multi-Provider Failover: Routes emails based on configured priority order and automatically fails over to backup providers if a primary provider fails or hits its daily sending limit.
- Resilient Background Processing: Utilizes atomic database locks (`UPDATE ... RETURNING`) and self-healing cron fallbacks to ensure emails are never lost, duplicated, or permanently stuck in transit.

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

Replace `<tag>` with a release tag from the repository's Releases or tags list. `main` may contain unreleased changes.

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

# Optional legacy/fallback SMTP credentials
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_STARTTLS=true
SMTP_USERNAME=your_email@gmail.com
SMTP_PASSWORD=your_app_password
SMTP_FROM_EMAIL=your_email@gmail.com
SMTP_FROM_NAME=Email Service
SMTP_THROTTLE_DELAY_MS=1000
```

Optional settings, one line each:

- `ALLOWED_ORIGINS`: comma-separated origins allowed to call the SDK and API-key endpoints from a browser. Unset allows any origin.
- `SEND_RATE_LIMIT_PER_MINUTE`: maximum `POST /api/send` requests per minute across all clients. Unset means unlimited.
- `ALLOW_LEGACY_CREDENTIAL_KEY`: `true` lets you save provider credentials without `ENCRYPTION_KEY`, using a key derived from `API_SECRET`. Not recommended.
- `ALLOW_PRIVATE_SMTP_HOST`: `true` allows the `SMTP_HOST` fallback to be a private or loopback address. For local development only.

Deploy secrets to Cloudflare:

```bash
npm run secrets:deploy -- --prod
```

#### Step 6: Deploy to Cloudflare Workers

```bash
npm run deploy
```

`npm run deploy` applies any pending D1 migrations to the production database before deploying, so the schema is always updated before the new code goes live.

Once deployed, your live service URL will be displayed in the terminal:
`https://<name in wrangler.toml>.<your-subdomain>.workers.dev`

## Upgrading

Before you upgrade an existing deployment, read the Upgrade notes for the release you are installing in [CHANGELOG.md](CHANGELOG.md). The main changes are:

- Set `ENCRYPTION_KEY` before you save provider credentials. Without it, saving fails with `500 server_misconfigured`.
- Migration `0006_rate_limits.sql` adds the `rate_limits` table. `npm run deploy` applies it. For a manual deploy, run `npm run db:migrate:prod` first.
- Browser apps that call the dashboard or admin endpoints from another origin stop working, because those endpoints send no CORS headers. The SDK endpoints are unaffected unless you set `ALLOWED_ORIGINS`.
- An email sent with `from_email` and no `provider_id` is delivered only by providers configured for that address. Add a provider for the address, or send with `provider_id`.

## Critical Security Measures

1. Application-Level AES-256-GCM Envelope Encryption
Third-party credentials (SMTP passwords, Resend/SendGrid API keys, Postmark tokens) stored in Cloudflare D1 are encrypted using AES-256-GCM with a key derived from `ENCRYPTION_KEY`, a server-only secret that is separate from the `API_SECRET` used by API clients. Records written before `ENCRYPTION_KEY` was set are re-encrypted automatically by the cron trigger. If `ENCRYPTION_KEY` is not set, saving provider credentials fails, unless `ALLOW_LEGACY_CREDENTIAL_KEY=true` is set, which derives the key from `API_SECRET` instead. Each record uses an independent 96-bit initialization vector (`IV`). Database backups and raw database dumps contain only ciphertext, never plaintext secrets. Decryption occurs solely in Worker memory during email dispatch.

2. HMAC-SHA256 Request Signing and Anti-Replay Protection
In `signed` and `full` security modes, API requests require HMAC-SHA256 signatures over a canonical string composed of the Unix timestamp, unique nonce and SHA-256 body hash. The method and path are not part of the signature. Timestamps are strictly verified within a +/- 3-minute window, and nonces are recorded in D1 to prevent replay and capture attacks.

3. Constant-Time Cryptographic Verification
All API key checks and signature comparisons utilize constant-time equality checks (`timingSafeEqual`) to prevent timing side-channel attacks.

4. Server-Side Request Forgery (SSRF) Prevention
All outbound network calls validate destination hosts and IP ranges against loopback, RFC 1918 private networks, broadcast addresses, and cloud provider metadata services (such as 169.254.169.254).

5. Header and Body Injection Prevention
Recipient, subject, and sender fields are sanitized against carriage return/newline (`CRLF`) characters to prevent email header injection. Secrets returned to the administration dashboard are masked (`••••••••`) before transmission.

6. Blind Copies Stay Blind
Blind-copied (`bcc`) recipients are delivered through the SMTP envelope only. The generated message carries no `BCC:` header, so its recipients cannot see the blind-copy list. `npm run test:bcc` verifies both halves of that guarantee: the bcc address is offered in `RCPT TO`, and it appears nowhere in the message. See `src/mailer.ts` for why the SMTP library is wrapped.

For the trust model (who can read what with each key) and how to report a vulnerability, see [SECURITY.md](SECURITY.md).

## Idempotent Sends

`POST /api/send` accepts an optional idempotency key, so a request retried after a timeout or network error never sends the same email twice.

- Send it as the `idempotency_key` body field. In `signed` and `full` mode the body field is required, because it is covered by the HMAC signature and the header is not. In `api-key-only` mode and dashboard sessions the `Idempotency-Key` header also works. If both are present they must match.
- Keys are 1-255 printable ASCII characters without spaces (a UUID or `order-123:receipt` both work).
- An empty or whitespace-only key (an empty `idempotency_key` field, or an `Idempotency-Key` header that is present but empty) is rejected with `400` and code `invalid_idempotency_key`. It is not ignored.
- The first request returns `202` with the new email `id`. A repeat with the same key and the same message returns `200` with the original `id`, `"idempotent_replay": true`, and an `Idempotent-Replayed: true` header.
- Reusing a key with a different message returns `409` with code `idempotency_key_conflict`.
- Each retry still needs a fresh `X-Nonce` and `X-Timestamp` in `signed`/`full` mode; only the idempotency key stays the same.
- Keys are remembered for 24 hours by default, counted from when the original email was created. Set `IDEMPOTENCY_TTL_HOURS` (1 to 720) to change this. After a key expires, sending with it creates a new email and the key moves to that email. An invalid `IDEMPOTENCY_TTL_HOURS` makes sends that carry a key fail with `500` and code `server_misconfigured`.

## Error Responses

Every error response has the same JSON shape:

```json
{ "error": "Unauthorized", "code": "invalid_signature", "reason": "Invalid signature (request headers or body may have been tampered with)" }
```

`error` is a readable message, `reason` adds detail when available, and `code` is stable, so branch on `code`:

| Status | Code | Meaning |
|---|---|---|
| 400 | `validation_error`, `invalid_json`, `invalid_idempotency_key`, `unauthorized_sender`, `bad_request` | The request is malformed or the sender/provider is not configured |
| 401 | `invalid_api_key`, `invalid_header`, `timestamp_skew`, `invalid_nonce`, `missing_signature`, `invalid_signature`, `nonce_reused`, `unauthorized` | Authentication failed |
| 403 | `forbidden` | Requires an admin dashboard session |
| 404 | `not_found` | Unknown route or email |
| 409 | `idempotency_key_conflict` | Idempotency key reused with different content |
| 413 | `payload_too_large` | Body or attachments exceed the size limits |
| 500 | `internal_error`, `server_misconfigured` | Server-side failure. Details are written to the Worker log only and are not returned in the response. Safe to retry with the same idempotency key |
| 502 | `provider_error` | The provider rejected a provider test from the dashboard (`POST /api/providers/test`). The provider's error message is returned |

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

Maintainers: see [RELEASING.md](RELEASING.md) for how each SDK is released.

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

## Report Issues

If you run into any issues or have feedback, please report them here:
[Report Issues & Feedback](https://reportary.onrender.com/p/ux9b2b8F4pikYYwWBtPU5aCaB-4yT1ywXLPdU9k2EnQepHVsdO5EoSaUcehcwCEt/)
