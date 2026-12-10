# Security Policy

## Reporting a vulnerability

Do not report security problems in a public issue, the general issue tracker, or the feedback form linked from the README.

Report them privately with GitHub's **Report a vulnerability** feature (private security advisories):

<https://github.com/Rishi-Bhati/Serverless-email-service/security/advisories/new>

Include the affected version or commit, the steps to reproduce, and the impact as you understand it. The maintainer will reply in the advisory thread.

## Supported versions

Only the latest release is supported. That means the latest server release (see the tags and `CHANGELOG.md`) and the latest release of each SDK. Older versions do not get security fixes; upgrade to the latest release.

## Trust model

Unsent is single-tenant. One deployment has one `API_KEY` and one `API_SECRET`, and every client of that deployment shares them. Treat each holder of these values as fully trusted with the deployment's mail.

**Anyone holding `API_KEY` can read every email the deployment sent.** The read endpoints, `GET /api/emails`, `GET /api/emails/:id`, `GET /api/logs` and `GET /api/status`, authenticate with the API key alone. This holds even with `SECURITY_MODE=full`, because the SDKs send reads unsigned. The results include:

- sender, recipients, `cc` and `bcc` lists, subject, HTML and text bodies, and delivery status and errors (from the list endpoints);
- attachment content, from `GET /api/emails/:id` (the list endpoint returns attachment metadata only).

**Only `POST /api/send` is HMAC-signed.** In `signed` and `full` modes the request must carry a timestamp, a nonce and a signature made with `API_SECRET`. No other endpoint checks a signature.

**An API key cannot do these things.** The following need an admin dashboard session, which is a login with `ADMIN_USERNAME` (or `DASHBOARD_USERNAME`) and `ADMIN_PASSWORD` (or `DASHBOARD_PASSWORD`):

- read `GET /api/keys`;
- list, create, update, delete or test providers (`/api/providers*`), which hold SMTP and provider credentials;
- delete emails (`DELETE /api/emails/:id`).

**Provider credentials are encrypted with `ENCRYPTION_KEY`.** Clients hold `API_SECRET`, so the key that protects stored provider credentials must be a separate secret. Without `ENCRYPTION_KEY`, the server refuses to save provider credentials unless `ALLOW_LEGACY_CREDENTIAL_KEY=true` is set. That setting falls back to a key derived from `API_SECRET`, which clients also hold.

### Recommended settings

- **`SECURITY_MODE=full`.** This is the default when the variable is unset. Set it explicitly so a later change cannot weaken signing unnoticed.
- **`ENCRYPTION_KEY`.** At least 32 characters, for example from `openssl rand -hex 32`. Required before you can save provider credentials. Keep a backup. Do not change it after credentials are stored, or they must be entered again.
- **`ADMIN_PASSWORD`.** Use a long random value. Dashboard login requires it, and there is no fallback to `API_SECRET`. The login endpoint limits failed attempts to 10 per client IP per 15 minutes.
- **`ALLOWED_ORIGINS`.** Set it to the origins of your web apps if browsers call the SDK or API-key endpoints. It only controls browser CORS. It does not stop a server-side client that holds the key, so it is not an access control.
- **`SEND_RATE_LIMIT_PER_MINUTE`.** Set a cap above your normal peak. It limits how fast a leaked key can send mail. It is unlimited when unset.
- **Keep the development overrides off in production.** `ALLOW_LEGACY_CREDENTIAL_KEY` and `ALLOW_PRIVATE_SMTP_HOST` should be unset outside local development.

Keep `API_KEY` and `API_SECRET` on servers only. The JavaScript SDK refuses to run in a browser unless you pass `dangerouslyAllowBrowser: true`, and you should not do that with a deployment key.
