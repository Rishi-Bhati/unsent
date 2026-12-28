import { type Env, processQueue } from './queue';
import { cronBudget, isUncertain, nextTryAt, publicHistory } from './retry';
import { renderDashboard } from './dashboard';
import {
  verifyRequest,
  validateSenderAuthorization,
  createSessionToken,
  verifySessionToken,
  verifyAdminCredentials,
  getSessionSecret,
  getValidSessionSecrets,
  type AuthResult,
} from './auth';
import { encryptCredentials, decryptCredentials, sha256Hex, credentialKeys, ConfigError } from './crypto';
import {
  getAllProviders,
  getProviderById,
  sanitizeProvider,
  sendEmailViaProvider,
  getTodayUtc,
  reencryptLegacyCredentials,
  MAILGUN_DOMAIN_RE,
  type ProviderRecord,
  type ProviderType,
  type RoutingPolicy,
  type EmailAttachment,
} from './providers';
import {
  isValidMailbox,
  isValidDisplayName,
  isValidAttachmentFilename,
  isValidMimeType,
  MAX_RECIPIENT_LENGTH,
  MAX_SENDER_LENGTH,
} from './validation';
import { authenticateApiKey, applyKeySenderRules, handleApiKeyAdminRoute, type CallerIdentity } from './apiKeys';
import { buildSenders } from './senders';
import { sendAgain } from './sendAgain';
import { extractClientIp, hitRateLimit, undoRateLimitHit, retryAfterSeconds, type RateLimitHit } from './ratelimit';
import {
  SendOptionError,
  parseSendOptions,
  appendSendOptionsToFingerprint,
  parseEmailListFilters,
  parseJsonRecord,
  normalizePriorityValue,
} from './sendOptions';
import { handleWebhookAdminRoute, deleteOldReceivedMailNotices, dispatchDueWebhookDeliveries } from './webhooks';
import { deleteInboundAddressesOf, handleInboundAddressAdminRoute, receivedMailEnabled } from './inboundMail';
import { handleProviderEventsRoute, readBodyUpTo } from './providerEvents';
import { SERVER_VERSION, SERVER_FEATURES } from './version';

// D1 caps a single row at 2,000,000 bytes, and attachments are stored inline in the
// emails row, so the request ceiling only needs to be slightly above that.
const MAX_SEND_BODY_BYTES = 3 * 1024 * 1024;
const MAX_SEND_AGAIN_BODY_BYTES = 4096;
const MAX_STORED_EMAIL_BYTES = 1_900_000;
const MAX_EMAIL_BODY_CHARS = 900_000;
const MAX_RECIPIENTS_PER_FIELD = 100;
const MAX_PROVIDER_CREDENTIALS_CHARS = 16_384;
const MAX_ATTACHMENTS = 20;
const MAX_ATTACHMENT_FILENAME_LEN = 255;
// Printable ASCII without spaces; long enough for UUIDs and composite keys like "order-123:receipt".
const IDEMPOTENCY_KEY_RE = /^[\x21-\x7e]{1,255}$/;

/** Thrown for bad client input; mapped to 400 `validation_error` instead of 500. */
class ValidationError extends Error {}

/**
 * Coerce a client-supplied scalar to a string. Objects and arrays are rejected,
 * because String() on them either yields "[object Object]" or throws (e.g. a
 * non-callable `toString`), which would otherwise surface as a 500.
 */
function asText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  throw new ValidationError(`"${field}" must be a string`);
}

function parseBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new ValidationError(`Numeric value must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

/** Escape text for interpolation into HTML. */
function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// Helper to parse recipients into normalized JSON string for D1 storage.
// A string is split on commas (legacy form); every resulting entry, and every
// array entry, must be one bare mailbox (same rules as the SDKs).
function parseRecipient(field: any, fieldName: string): string {
  if (!field) return '[]';
  let list: string[] = [];
  if (Array.isArray(field)) {
    list = field.map(x => (typeof x === 'object' && x ? asText(x.email, 'email') || '' : asText(x, 'recipient') || ''));
  } else if (typeof field === 'object') {
    list = [asText(field.email, 'email') || ''];
  } else if (typeof field === 'string') {
    list = field.split(',');
  } else {
    throw new ValidationError('Invalid recipient format');
  }

  const cleanList = list
    .map(s => s.trim())
    .filter(Boolean);

  if (cleanList.length === 0) {
    throw new ValidationError('No valid recipient addresses provided');
  }
  if (cleanList.length > MAX_RECIPIENTS_PER_FIELD) {
    throw new ValidationError(`Too many recipients (maximum ${MAX_RECIPIENTS_PER_FIELD} per field)`);
  }
  if (cleanList.some(address => address.length > MAX_RECIPIENT_LENGTH)) {
    throw new ValidationError(`Recipient address is too long (maximum ${MAX_RECIPIENT_LENGTH} characters)`);
  }
  const invalid = cleanList.find(address => !isValidMailbox(address, MAX_RECIPIENT_LENGTH));
  if (invalid !== undefined) {
    throw new ValidationError(
      `"${fieldName}" contains an invalid address: ${JSON.stringify(invalid.slice(0, 100))}. Use one bare address per entry (no spaces, commas, quotes, <> or control characters).`
    );
  }

  return JSON.stringify(cleanList);
}

// Failed dashboard logins allowed per client IP per window before 429 rate_limited.
const LOGIN_MAX_FAILED_ATTEMPTS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const SEND_WINDOW_MS = 60 * 1000;

/**
 * CORS. Only the API-key endpoints the SDKs call are offered to other origins:
 * POST /api/send and GET /api/{health,status,senders,emails,emails/:id,logs,logs/:id}.
 * Dashboard and admin endpoints (/api/auth/*, /api/keys, /api/providers*,
 * DELETE /api/emails/:id) are same-origin only and never get CORS headers.
 *
 * ALLOWED_ORIGINS (optional): comma-separated list of origins, e.g.
 * "https://app.example.com,https://admin.example.com". When set, the API-key
 * endpoints echo only a matching Origin instead of "*".
 */
const CORS_ALLOW_HEADERS =
  'Content-Type, Authorization, X-Session-Token, X-API-Key, X-Timestamp, X-Nonce, X-Signature, X-Sender-Email, X-Provider-Id, Idempotency-Key';

function isCrossOriginApiRoute(pathname: string, method: string): boolean {
  if (pathname === '/api/send') return method === 'POST';
  if (
    pathname === '/api/health' || pathname === '/api/status' || pathname === '/api/senders' ||
    pathname === '/api/emails' || pathname === '/api/logs' ||
    /^\/api\/(?:emails|logs)\/\d+$/.test(pathname)
  ) {
    return method === 'GET';
  }
  return false;
}

function normalizeOrigin(origin: string): string {
  return origin.trim().toLowerCase().replace(/\/+$/, '');
}

/** Parsed ALLOWED_ORIGINS, or null when unset (or "*"), meaning any origin. */
function allowedOrigins(env: Env): Set<string> | null {
  const list = (env.ALLOWED_ORIGINS || '').split(',').map(normalizeOrigin).filter(Boolean);
  if (list.length === 0 || list.includes('*')) return null;
  return new Set(list);
}

/** Add CORS headers to an /api/* response according to the rules above. */
function applyCors(request: Request, env: Env, response: Response): Response {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/')) return response;

  const isPreflight = request.method === 'OPTIONS';
  const method = isPreflight
    ? (request.headers.get('Access-Control-Request-Method') || '').trim().toUpperCase()
    : request.method;
  const allowed = allowedOrigins(env);

  const res = new Response(response.body, response);
  if (allowed) res.headers.append('Vary', 'Origin');
  if (!isCrossOriginApiRoute(url.pathname, method)) return res;

  let allowOrigin: string | null = '*';
  if (allowed) {
    const origin = request.headers.get('Origin');
    allowOrigin = origin && allowed.has(normalizeOrigin(origin)) ? origin : null;
  }
  if (!allowOrigin) return res;

  res.headers.set('Access-Control-Allow-Origin', allowOrigin);
  res.headers.set('Access-Control-Expose-Headers', 'Idempotent-Replayed, Retry-After');
  if (isPreflight) {
    res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.headers.set('Access-Control-Allow-Headers', CORS_ALLOW_HEADERS);
    res.headers.set('Access-Control-Max-Age', '86400');
  }
  return res;
}

/** SEND_RATE_LIMIT_PER_MINUTE: max POST /api/send requests per minute across all clients; unset or 0 = unlimited. */
function sendRateLimitPerMinute(env: Env): number {
  const raw = (env.SEND_RATE_LIMIT_PER_MINUTE || '').trim();
  if (!raw) return 0;
  const limit = Number(raw);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > 1_000_000) {
    throw new ConfigError('SEND_RATE_LIMIT_PER_MINUTE must be an integer between 0 and 1000000');
  }
  return limit;
}

function rateLimitedResponse(hit: RateLimitHit, error: string): Response {
  const retryAfter = retryAfterSeconds(hit);
  return jsonResponse({ error, code: 'rate_limited' }, 429, { 'Retry-After': String(retryAfter) });
}

/** The refusal for a request that wants to send but is not signed properly or comes too often; null if it may. */
async function refuseSend(env: Env, authResult: AuthResult, context: string): Promise<Response | null> {
  if (!authResult.ok) {
    if (authResult.code === 'server_misconfigured') {
      // The detail names missing secrets/settings; keep it out of unauthenticated responses.
      console.error(`${context} rejected:`, authResult.reason);
      return jsonResponse({ error: 'Server misconfiguration', code: 'server_misconfigured' }, 500);
    }
    return jsonResponse(
      { error: 'Unauthorized', code: authResult.code || 'unauthorized', reason: authResult.reason },
      401
    );
  }

  // Optional global send rate limit, counted only for authenticated requests.
  const sendLimit = sendRateLimitPerMinute(env);
  if (sendLimit > 0) {
    const sendHit = await hitRateLimit(env.DB, 'send:global', SEND_WINDOW_MS);
    if (sendHit.count > sendLimit) {
      return rateLimitedResponse(sendHit, `Send rate limit exceeded (${sendLimit} per minute). Retry after the Retry-After interval.`);
    }
  }
  return null;
}

// Default machine-readable code for error responses that do not set a more specific one.
const DEFAULT_ERROR_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  429: 'rate_limited',
};

/**
 * JSON response helper. Every error body has the shape `{ error, code, reason? }`:
 * `error` is a human-readable message, `code` is a stable identifier clients can
 * branch on, and `reason` (optional) carries extra detail.
 */
function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  if (status >= 400 && data && typeof data === 'object' && !Array.isArray(data) && !('code' in data)) {
    data = { ...data, code: DEFAULT_ERROR_CODES[status] || (status >= 500 ? 'internal_error' : 'error') };
  }
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...extraHeaders,
      'Content-Type': 'application/json',
      // API responses include message bodies, delivery logs, and (for the
      // authenticated credential endpoint) secrets. Do not retain them in
      // browser or intermediary caches.
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

/**
 * Map an exception to a response without leaking internals: client input errors
 * become 400s with their message, everything else is logged and returned as a
 * generic 500.
 */
function errorResponse(err: unknown, context: string, opts: { adminDetail?: boolean } = {}): Response {
  if (err instanceof SendOptionError) {
    return jsonResponse(
      {
        error: err.message,
        code: err.code,
        ...(err.field ? { field: err.field } : {}),
        ...(err.reason ? { reason: err.reason } : {}),
      },
      400
    );
  }
  if (err instanceof ValidationError) {
    return jsonResponse({ error: err.message, code: 'validation_error' }, 400);
  }
  if (err instanceof SyntaxError) {
    return jsonResponse({ error: 'Invalid JSON body', code: 'invalid_json' }, 400);
  }
  if (err instanceof ConfigError) {
    console.error(`${context}: configuration error:`, err.message);
    // Admin-session routes may see the detail (which setting to fix); it names no secret values.
    return jsonResponse(
      opts.adminDetail
        ? { error: 'Server misconfiguration', code: 'server_misconfigured', reason: err.message }
        : { error: 'Server misconfiguration', code: 'server_misconfigured' },
      500
    );
  }
  console.error(`${context} failed:`, err);
  return jsonResponse({ error: 'Internal server error', code: 'internal_error' }, 500);
}

/** How long an idempotency key is remembered, in milliseconds (IDEMPOTENCY_TTL_HOURS, default 24). */
function idempotencyTtlMs(env: Env): number {
  const raw = env.IDEMPOTENCY_TTL_HOURS;
  const hours = raw === undefined || raw === '' ? 24 : Number(raw);
  if (!Number.isFinite(hours) || hours < 1 || hours > 720) {
    throw new ConfigError('IDEMPOTENCY_TTL_HOURS must be a number between 1 and 720');
  }
  return hours * 60 * 60 * 1000;
}

const POSTMARK_WEBHOOK_PASSWORD_MIN_LENGTH = 16;

function validateProviderCredentials(type: ProviderType, creds: Record<string, any>): string | null {
  if (type === 'mailgun' && creds.domain !== undefined && creds.domain !== null && creds.domain !== '') {
    if (typeof creds.domain !== 'string' || !MAILGUN_DOMAIN_RE.test(creds.domain.trim())) {
      return 'Invalid Mailgun domain format (must be a valid DNS hostname)';
    }
  }
  if (type === 'postmark') {
    if (creds.webhook_username !== undefined && creds.webhook_username !== null && creds.webhook_username !== '') {
      if (typeof creds.webhook_username !== 'string' || /[\r\n\0:]/.test(creds.webhook_username)) {
        return 'Postmark webhook_username must be a string without colons or control characters';
      }
    }
    if (creds.webhook_password !== undefined && creds.webhook_password !== null && creds.webhook_password !== '') {
      if (typeof creds.webhook_password !== 'string' || /[\r\n\0]/.test(creds.webhook_password)) {
        return 'Postmark webhook_password must be a string without control characters';
      }
      if (creds.webhook_password.length < POSTMARK_WEBHOOK_PASSWORD_MIN_LENGTH) {
        return `Postmark webhook_password must be at least ${POSTMARK_WEBHOOK_PASSWORD_MIN_LENGTH} characters`;
      }
    }
  }
  return null;
}

/**
 * Validate the optional `events_from_provider_id` of a provider: the other Resend entry whose
 * webhook may also report events for this one (see findLinkedEmail). null or '' removes the link.
 */
async function parseEventsFromProviderId(
  value: unknown,
  entry: { id: string; type: ProviderType },
  db: D1Database
): Promise<string | null> {
  if (value === undefined || value === null || value === '') return null;
  if (entry.type !== 'resend') {
    throw new ValidationError('"events_from_provider_id" is only supported for Resend providers');
  }
  const target = typeof value === 'string' && value !== entry.id
    ? await db.prepare("SELECT id FROM providers WHERE id = ?1 AND type = 'resend'").bind(value).first<{ id: string }>()
    : null;
  if (!target) {
    throw new ValidationError('"events_from_provider_id" must be the ID of another existing Resend provider');
  }
  return target.id;
}

/**
 * Remove links to `id`. Used when that entry is deleted, changes type (to or from Resend), or is
 * created: provider IDs can be reused, and a new entry must not inherit links made to an old one.
 */
function unlinkEventsFrom(db: D1Database, id: string): D1PreparedStatement {
  return db.prepare('UPDATE providers SET events_from_provider_id = NULL WHERE events_from_provider_id = ?1').bind(id);
}

const handlers = {
  async route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // 1. Dashboard UI — publicly accessible
    if (
      (url.pathname === '/' || url.pathname === '/dashboard' || url.pathname === '/index.html') &&
      (request.method === 'GET' || request.method === 'HEAD')
    ) {
      return new Response(request.method === 'HEAD' ? null : renderDashboard(receivedMailEnabled(env)), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Frame-Options': 'DENY',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
          'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
          'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
          'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://cloudflareinsights.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none';",
        },
      });
    }

    // 2. CORS preflight (Access-Control-* headers are added by applyCors)
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
      });
    }

    // 2b. GET /api/health — Telemetry and uptime probe
    if (url.pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({
        status: 'ok',
        runtime: 'cf_worker',
        d1: 'bound',
        timestamp: Date.now(),
        version: SERVER_VERSION,
        features: SERVER_FEATURES,
      });
    }

    // 2c. POST /api/auth/login — Dashboard administrator authentication
    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      try {
        // Count the attempt before checking it (atomic, so parallel guesses are
        // counted too) and take it back if the login succeeds, so only failures
        // accumulate. Keyed per client IP, so other clients' failures never block
        // a legitimate administrator. A rate-limit store failure is logged and
        // does not block login: the password check still applies.
        // On Cloudflare Workers, CF-Connecting-IP is set by the edge and cannot be spoofed.
        // Fall back to True-Client-IP / first X-Forwarded-For entry only when CF-Connecting-IP
        // is absent (e.g. non-Cloudflare reverse proxies or local dev) to avoid collapsing all
        // clients into a single 'unknown' bucket.
        const clientIp = extractClientIp(request);
        const loginBucket = `login:${clientIp}`;
        let loginHit: RateLimitHit | null = null;
        try {
          loginHit = await hitRateLimit(env.DB, loginBucket, LOGIN_WINDOW_MS);
        } catch (e) {
          console.error('Login rate limit unavailable:', e);
        }
        if (loginHit && loginHit.count > LOGIN_MAX_FAILED_ATTEMPTS) {
          return rateLimitedResponse(loginHit, 'Too many failed login attempts. Try again later.');
        }

        const body: any = await request.json();
        const username = String(body.username || '');
        const password = String(body.password || '');

        const valid = await verifyAdminCredentials(username, password, env);
        if (!valid) {
          return jsonResponse({ error: 'Invalid username or password' }, 401);
        }
        if (loginHit) {
          try {
            await undoRateLimitHit(env.DB, loginBucket, loginHit);
          } catch (e) {
            console.error('Login rate limit undo failed:', e);
          }
        }

        // Sessions are signed only with the key derived from the admin credentials.
        // There is deliberately no API_SECRET-only fallback: API clients hold API_SECRET.
        const sessionSecret = await getSessionSecret(env);
        if (!sessionSecret) {
          return jsonResponse({ error: 'Server misconfiguration: session secrets not set' }, 500);
        }

        const token = await createSessionToken(username, sessionSecret);
        return jsonResponse({
          success: true,
          token,
          username,
          expires_in: 86400,
        });
      } catch (err: any) {
        return errorResponse(err, 'POST /api/auth/login');
      }
    }

    // 3. POST /api/send — Queue an email for sending
    if (url.pathname === '/api/send' && request.method === 'POST') {
      try {
        const declaredLength = Number(request.headers.get('content-length') || '');
        if (Number.isFinite(declaredLength) && declaredLength > MAX_SEND_BODY_BYTES) {
          return jsonResponse({ error: 'Request body is too large' }, 413);
        }
        const rawBody = await request.text();
        if (new TextEncoder().encode(rawBody).byteLength > MAX_SEND_BODY_BYTES) {
          return jsonResponse({ error: 'Request body is too large' }, 413);
        }

        const authResult = await verifyRequest(request, rawBody, env);
        const refusal = await refuseSend(env, authResult, 'POST /api/send');
        if (refusal) return refusal;

        let body: any;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return jsonResponse({ error: 'Invalid JSON body', code: 'invalid_json' }, 400);
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          return jsonResponse({ error: 'JSON body must be an object', code: 'validation_error' }, 400);
        }

        // Optional idempotency key, as the `idempotency_key` body field or the
        // `Idempotency-Key` header. The header is outside the HMAC canonical string,
        // so on signature-verified requests the key must be in the (signed) body;
        // otherwise an in-path party could attach or swap a key on a signed request.
        const hasHeaderIdemKey = request.headers.has('Idempotency-Key');
        const hasBodyIdemKey = body.idempotency_key !== undefined && body.idempotency_key !== null;
        if (hasBodyIdemKey && typeof body.idempotency_key !== 'string') {
          return jsonResponse({ error: '"idempotency_key" must be a string', code: 'invalid_idempotency_key' }, 400);
        }
        const headerIdemKey = (request.headers.get('Idempotency-Key') || '').trim();
        const bodyIdemKey = hasBodyIdemKey ? String(body.idempotency_key).trim() : '';
        // An empty key (often an unset variable on the client) would silently disable
        // deduplication, so reject it rather than ignore it.
        if ((hasHeaderIdemKey && !headerIdemKey) || (hasBodyIdemKey && !bodyIdemKey)) {
          return jsonResponse({ error: 'Idempotency key must not be empty', code: 'invalid_idempotency_key' }, 400);
        }
        if (headerIdemKey && bodyIdemKey && headerIdemKey !== bodyIdemKey) {
          return jsonResponse({ error: 'Idempotency-Key header and "idempotency_key" body field differ', code: 'invalid_idempotency_key' }, 400);
        }
        if (headerIdemKey && !bodyIdemKey && authResult.signed) {
          return jsonResponse({
            error: 'Signed requests must send the idempotency key in the "idempotency_key" body field so it is covered by the signature',
            code: 'invalid_idempotency_key',
          }, 400);
        }
        const idempotencyKey = bodyIdemKey || headerIdemKey || null;
        if (idempotencyKey && !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
          return jsonResponse({ error: 'Idempotency key must be 1-255 printable ASCII characters without spaces', code: 'invalid_idempotency_key' }, 400);
        }

        // Validate basic fields
        if (!body.to || (typeof body.to === 'string' && !body.to.trim())) {
          return jsonResponse({ error: 'Missing recipient "to" field', code: 'validation_error' }, 400);
        }
        if (!body.subject || (typeof body.subject === 'string' && !body.subject.trim())) {
          return jsonResponse({ error: 'Missing "subject" field', code: 'validation_error' }, 400);
        }

        // Sanitize subject against CRLF header injection and limit length
        const cleanSubject = (asText(body.subject, 'subject') || '').replace(/[\r\n\0]+/g, ' ').trim().slice(0, 1000);
        if (!cleanSubject) {
          return jsonResponse({ error: 'Invalid or empty "subject" field', code: 'validation_error' }, 400);
        }

        // Accept both 'html' (advertised in docs) and 'body' (legacy) field names
        const htmlBodyValue = body.html ?? body.body;
        if (typeof htmlBodyValue !== 'string' || !htmlBodyValue.trim()) {
          return jsonResponse({ error: 'Missing "html" (or "body") field', code: 'validation_error' }, 400);
        }
        if (htmlBodyValue.length > MAX_EMAIL_BODY_CHARS) {
          return jsonResponse({ error: 'Email body is too large' }, 413);
        }
        const htmlBody = htmlBodyValue;

        // Optional plain-text alternative body
        let textBody: string | null = null;
        if (body.text !== undefined && body.text !== null) {
          if (typeof body.text !== 'string') {
            return jsonResponse({ error: '"text" field must be a string', code: 'validation_error' }, 400);
          }
          if (body.text.length > MAX_EMAIL_BODY_CHARS) {
            return jsonResponse({ error: '"text" body is too large' }, 413);
          }
          textBody = body.text.trim() || null;
        }

        // Optional attachments
        let attachmentsJson: string | null = null;
        if (body.attachments !== undefined && body.attachments !== null) {
          if (!Array.isArray(body.attachments)) {
            return jsonResponse({ error: '"attachments" must be an array', code: 'validation_error' }, 400);
          }
          if (body.attachments.length > MAX_ATTACHMENTS) {
            return jsonResponse({ error: `Too many attachments (max ${MAX_ATTACHMENTS})`, code: 'validation_error' }, 400);
          }
          const cleanAttachments: EmailAttachment[] = [];
          for (let i = 0; i < body.attachments.length; i++) {
            const att = body.attachments[i];
            if (!att || typeof att !== 'object' || Array.isArray(att)) {
              return jsonResponse({ error: `attachments[${i}] must be an object`, code: 'validation_error' }, 400);
            }
            if (typeof att.filename !== 'string' || !att.filename.trim()) {
              return jsonResponse({ error: `attachments[${i}].filename is required`, code: 'validation_error' }, 400);
            }
            if (att.filename.length > MAX_ATTACHMENT_FILENAME_LEN) {
              return jsonResponse({ error: `attachments[${i}].filename exceeds ${MAX_ATTACHMENT_FILENAME_LEN} characters`, code: 'validation_error' }, 400);
            }
            if (typeof att.content !== 'string') {
              return jsonResponse({ error: `attachments[${i}].content must be a non-empty base64 string`, code: 'validation_error' }, 400);
            }
            // Tolerate line-wrapped base64 (e.g. output of the `base64` CLI)
            const cleanContent = att.content.replace(/\s+/g, '');
            if (!cleanContent || cleanContent.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(cleanContent)) {
              return jsonResponse({ error: `attachments[${i}].content must be valid base64`, code: 'validation_error' }, 400);
            }
            const cleanFilename = att.filename.trim();
            if (!isValidAttachmentFilename(cleanFilename)) {
              return jsonResponse({ error: `attachments[${i}].filename must not contain quotes, backslashes, slashes, semicolons or control characters`, code: 'validation_error' }, 400);
            }
            if (att.mimeType !== undefined && att.mimeType !== null && typeof att.mimeType !== 'string') {
              return jsonResponse({ error: `attachments[${i}].mimeType must be a string`, code: 'validation_error' }, 400);
            }
            const cleanMime = att.mimeType ? att.mimeType.trim() : undefined;
            if (cleanMime && !isValidMimeType(cleanMime)) {
              return jsonResponse({ error: `attachments[${i}].mimeType must be a MIME type such as "application/pdf" (at most 127 characters)`, code: 'validation_error' }, 400);
            }
            cleanAttachments.push({ filename: cleanFilename, content: cleanContent, mimeType: cleanMime || undefined });
          }
          attachmentsJson = cleanAttachments.length > 0 ? JSON.stringify(cleanAttachments) : null;
        }

        const encoder = new TextEncoder();
        const storedBytes = encoder.encode(htmlBody).byteLength
          + (textBody ? encoder.encode(textBody).byteLength : 0)
          + (attachmentsJson ? encoder.encode(attachmentsJson).byteLength : 0);
        if (storedBytes > MAX_STORED_EMAIL_BYTES) {
          return jsonResponse({
            error: 'Email is too large: body + base64 attachments must total under ~1.9 MB (about 1.4 MB of raw attachment data)',
          }, 413);
        }

        // Determine sender email & name
        let senderEmail: string | undefined = authResult.explicitSenderEmail;
        let senderName: string | undefined;

        if (body.from) {
          if (typeof body.from === 'object') {
            senderEmail = senderEmail || asText(body.from.email, 'from.email');
            senderName = asText(body.from.name, 'from.name');
          } else if (typeof body.from === 'string') {
            senderEmail = senderEmail || body.from;
          }
        }
        if (body.from_email) senderEmail = senderEmail || asText(body.from_email, 'from_email');
        if (body.from_name) senderName = senderName || asText(body.from_name, 'from_name');

        // Sender fields are written into the From header, so reject (rather than
        // repair) anything that could break out of `"Name" <email>`.
        if (senderName) {
          senderName = senderName.trim().slice(0, 200);
          if (!isValidDisplayName(senderName)) {
            return jsonResponse({ error: 'Sender name must not contain quotes, backslashes, angle brackets or control characters', code: 'validation_error' }, 400);
          }
        }
        if (senderEmail) {
          senderEmail = senderEmail.trim();
          if (!isValidMailbox(senderEmail, MAX_SENDER_LENGTH)) {
            return jsonResponse({ error: 'Sender email must be one bare email address', code: 'validation_error' }, 400);
          }
        }

        const explicitProviderId = authResult.explicitProviderId
          || asText(body.provider_id, 'provider_id')
          || asText(body.provider, 'provider')
          || undefined;
        if (explicitProviderId && explicitProviderId.length > 255) {
          return jsonResponse({ error: '"provider_id" is too long', code: 'validation_error' }, 400);
        }

        // Managed key with an allowed_from list: 403 before anything is validated or queued.
        const keyRule = await applyKeySenderRules(env, authResult.identity, senderEmail, explicitProviderId);
        if (keyRule.forbidden) return jsonResponse(keyRule.forbidden, 403);
        senderEmail = keyRule.senderEmail;

        // Security check: validate that explicit sender or provider is authorized
        const senderAuth = await validateSenderAuthorization(env, senderEmail, explicitProviderId);
        if (!senderAuth.ok) {
          return jsonResponse(
            { error: 'Unauthorized Sender/Provider', code: 'unauthorized_sender', reason: senderAuth.reason },
            400
          );
        }

        const hasCc = body.cc && (!Array.isArray(body.cc) || body.cc.length > 0) && (typeof body.cc !== 'string' || body.cc.trim());
        const hasBcc = body.bcc && (!Array.isArray(body.bcc) || body.bcc.length > 0) && (typeof body.bcc !== 'string' || body.bcc.trim());
        const toJSON  = parseRecipient(body.to, 'to');
        const ccJSON  = hasCc ? parseRecipient(body.cc, 'cc') : null;
        const bccJSON = hasBcc ? parseRecipient(body.bcc, 'bcc') : null;
        const sendOpts = parseSendOptions(body);

        // Fingerprint of the normalized message, so a reused idempotency key with
        // different content is rejected instead of silently returning the old email.
        const idempotencyHash = idempotencyKey
          ? await sha256Hex(JSON.stringify(appendSendOptionsToFingerprint([
              toJSON, ccJSON, bccJSON, cleanSubject, htmlBody, textBody, attachmentsJson,
              senderEmail || null, senderName || null, explicitProviderId || null,
            ], sendOpts)))
          : null;

        // Resolve before writing, so a bad IDEMPOTENCY_TTL_HOURS fails the request cleanly.
        const idempotencyCutoff = idempotencyKey ? Date.now() - idempotencyTtlMs(env) : 0;

        // Scope idempotency keys per API key owner (root key and dashboard sessions share 'root').
        const idempotencyOwner = authResult.identity?.id ?? 'root';

        // ON CONFLICT makes the key check atomic: of two concurrent requests with the
        // same key and owner, exactly one inserts and the others fall through to the lookup below.
        const insertEmail = () => env.DB.prepare(`
          INSERT INTO emails (
            to_json, cc_json, bcc_json, subject, body, text_body, attachments_json,
            from_email, from_name, provider_id, status,
            attempts, created_at, updated_at, idempotency_key, idempotency_hash, api_key_id,
            reply_to, headers_json, priority, priority_rank, metadata_json, expires_at
          )
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'queued', 0, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)
          ON CONFLICT(COALESCE(api_key_id, 'root'), idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
          RETURNING id
        `)
          .bind(
            toJSON,
            ccJSON,
            bccJSON,
            cleanSubject,
            htmlBody,
            textBody,
            attachmentsJson,
            senderEmail || null,
            senderName || null,
            explicitProviderId || null,
            Date.now(),
            Date.now(),
            idempotencyKey,
            idempotencyHash,
            authResult.identity?.id ?? null,
            sendOpts.replyTo,
            sendOpts.headersJson,
            sendOpts.priority,
            sendOpts.priorityRank,
            sendOpts.metadataJson,
            sendOpts.expiresInSeconds ? Date.now() + sendOpts.expiresInSeconds * 1000 : null
          )
          .first<{ id: number }>();

        let insertResult = await insertEmail();

        // The key is held by another email owned by this same API key. Replay it, reject it,
        // or, if that email's key has expired (or the email was deleted meanwhile), release it
        // and retry. Bounded so a pathological race cannot loop forever.
        for (let attempt = 0; !insertResult && idempotencyKey && attempt < 3; attempt++) {
          const existing = await env.DB.prepare(
            `SELECT id, status, provider_id, idempotency_hash, created_at, api_key_id
             FROM emails
             WHERE COALESCE(api_key_id, 'root') = ?1 AND idempotency_key = ?2`
          ).bind(idempotencyOwner, idempotencyKey).first<{ id: number; status: string; provider_id: string | null; idempotency_hash: string | null; created_at: number; api_key_id: string | null }>();

          if (!existing) {
            insertResult = await insertEmail();
            continue;
          }
          if (existing.created_at < idempotencyCutoff) {
            // Conditional on the key so a concurrent release-and-insert is not undone.
            await env.DB.prepare(
              `UPDATE emails SET idempotency_key = NULL, idempotency_hash = NULL
               WHERE id = ?1 AND COALESCE(api_key_id, 'root') = ?2 AND idempotency_key = ?3`
            ).bind(existing.id, idempotencyOwner, idempotencyKey).run();
            insertResult = await insertEmail();
            continue;
          }
          if (existing.idempotency_hash !== idempotencyHash) {
            // The id is part of the SDK wire contract (sdk/SPEC.md: existing_email_id is
            // read from `id` in 409 bodies). Because idempotency keys are scoped per API key
            // owner, `existing` always belongs to this caller's own namespace.
            return jsonResponse({
              error: 'Idempotency key was already used for a different email',
              code: 'idempotency_key_conflict',
              id: existing.id,
            }, 409);
          }
          return jsonResponse(
            {
              success: true,
              id: existing.id,
              status: existing.status,
              idempotency_key: idempotencyKey,
              idempotent_replay: true,
              message: 'Email was already queued with this idempotency key',
              targetProvider: existing.provider_id || 'Automatic Priority / Default',
            },
            200,
            { 'Idempotent-Replayed': 'true' }
          );
        }
        if (!insertResult) {
          throw new Error('Failed to insert email into D1 database');
        }

        ctx.waitUntil(processQueue(env));

        return jsonResponse(
          {
            success: true,
            id: insertResult.id,
            status: 'queued',
            idempotency_key: idempotencyKey,
            idempotent_replay: false,
            message: 'Email successfully queued for sending',
            targetProvider: explicitProviderId || (senderAuth.provider ? senderAuth.provider.name : 'Automatic Priority / Default'),
          },
          202
        );
      } catch (err: any) {
        // Internal details (D1 errors, stack traces) stay in the Worker logs.
        return errorResponse(err, 'POST /api/send');
      }
    }

    // 3b. POST /api/provider-events/{provider_id} — Inbound provider bounce/complaint/delivery events (no API key)
    if (url.pathname.startsWith('/api/provider-events/') && request.method === 'POST') {
      try {
        const eventRoute = await handleProviderEventsRoute(request, url.pathname, env, ctx);
        if (eventRoute) return jsonResponse(eventRoute.body, eventRoute.status, eventRoute.headers);
      } catch (err: any) {
        return errorResponse(err, 'POST /api/provider-events');
      }
    }

    let isAdminSession = false;
    let apiIdentity: CallerIdentity | null = null; // set when an API key (root or managed) authenticated the request

    // 4. Authenticate all other /api/* endpoints
    // Accepts either:
    // - Dashboard session: Authorization: Bearer <sessionToken> or X-Session-Token
    // - Programmatic API Client: X-API-Key
    //
    // Read endpoints (GET /api/emails*, /api/status) deliberately accept the API key
    // alone, even in SECURITY_MODE=full: every SDK (sdk/SPEC.md, "Other calls") sends
    // GETs unsigned. Requiring HMAC on reads (a REQUIRE_SIGNED_READS option) needs SDK
    // changes first, and a new canonical string that binds the method and path:
    // today's `timestamp\nnonce\nsha256(body)` would let a signature captured from an
    // empty-body request verify on any other path.
    if (url.pathname.startsWith('/api/')) {
      let authorized = false;

      // Check Bearer session token first (from dashboard username/password login)
      const authHeader = request.headers.get('Authorization') || '';
      const sessionToken = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : request.headers.get('X-Session-Token');

      if (sessionToken) {
        const candidateSecrets = await getValidSessionSecrets(env);
        for (const secret of candidateSecrets) {
          const session = await verifySessionToken(sessionToken, secret);
          if (session.ok) {
            authorized = true;
            isAdminSession = true;
            break;
          }
        }
      }

      // Check programmatic API Key (for external API scripts / developers)
      if (!authorized) {
        apiIdentity = await authenticateApiKey(request, env);
        authorized = apiIdentity !== null;
      }

      if (!authorized) {
        return jsonResponse(
          {
            error: 'Unauthorized: Invalid credentials or expired session',
            ...(request.headers.has('X-API-Key') ? { code: 'invalid_api_key' } : {}),
          },
          401
        );
      }
    }

    // 4a. Managed API keys (admin session only; API keys get 403 forbidden)
    if (url.pathname === '/api/api-keys' || url.pathname.startsWith('/api/api-keys/')) {
      if (!isAdminSession) {
        return jsonResponse({ error: 'Forbidden: Admin session required to manage API keys', code: 'forbidden' }, 403);
      }
      const keyRoute = await handleApiKeyAdminRoute(request, url.pathname, env);
      if (keyRoute) return jsonResponse(keyRoute.body, keyRoute.status);
    }

    // 4a1. Webhooks (admin session only; API keys get 403 forbidden)
    if (url.pathname === '/api/webhooks' || url.pathname.startsWith('/api/webhooks/')) {
      if (!isAdminSession) {
        return jsonResponse({ error: 'Forbidden: Admin session required to manage webhooks', code: 'forbidden' }, 403);
      }
      const webhookRoute = await handleWebhookAdminRoute(request, url, env);
      if (webhookRoute) return jsonResponse(webhookRoute.body, webhookRoute.status);
    }

    // 4a1b. Addresses that raise a notice for received mail (admin session only; API keys get 403 forbidden)
    if (url.pathname === '/api/inbound-addresses' || url.pathname.startsWith('/api/inbound-addresses/')) {
      if (!receivedMailEnabled(env)) {
        return jsonResponse({ error: 'Received mail is switched off on this server (RECEIVED_MAIL_ENABLED)', code: 'received_mail_disabled' }, 404);
      }
      if (!isAdminSession) {
        return jsonResponse({ error: 'Forbidden: Admin session required to manage inbound addresses', code: 'forbidden' }, 403);
      }
      const inboundRoute = await handleInboundAddressAdminRoute(request, url.pathname, env);
      if (inboundRoute) return jsonResponse(inboundRoute.body, inboundRoute.status);
    }

    // 4a2. GET /api/senders — From addresses the caller may send from
    if (url.pathname === '/api/senders' && request.method === 'GET') {
      try {
        return jsonResponse(await buildSenders(env, apiIdentity));
      } catch (err: any) {
        return errorResponse(err, 'GET /api/senders');
      }
    }

    // 4b. GET /api/keys — Securely return environment keys and configuration for authenticated sessions
    if (url.pathname === '/api/keys' && request.method === 'GET') {
      try {
        if (!isAdminSession) {
          return jsonResponse(
            { error: 'Forbidden: Admin session required to view API credentials' },
            403
          );
        }

        const configuredBaseUrl = (env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
        const baseUrl = configuredBaseUrl || url.origin;

        return jsonResponse({
          api_key: env.API_KEY || '',
          api_secret: env.API_SECRET || '',
          security_mode: env.SECURITY_MODE || 'full',
          base_url: baseUrl,
        });
      } catch (err: any) {
        return errorResponse(err, 'GET /api/keys');
      }
    }

    // 5. GET /api/status — Queue statistics
    if (url.pathname === '/api/status' && request.method === 'GET') {
      try {
        const stats = await env.DB.prepare(
          'SELECT status, COUNT(*) as count FROM emails GROUP BY status'
        ).all<{ status: string; count: number }>();

        const result = { queued: 0, sending: 0, sent: 0, failed: 0 };
        stats.results.forEach(row => {
          if (row.status in result) {
            result[row.status as keyof typeof result] = row.count;
          }
        });

        const prioStats = await env.DB.prepare(
          "SELECT priority, COUNT(*) as count FROM emails WHERE status = 'queued' GROUP BY priority"
        ).all<{ priority: string | null; count: number }>();
        const queued_by_priority = { high: 0, normal: 0, bulk: 0 };
        for (const row of prioStats.results || []) {
          queued_by_priority[normalizePriorityValue(row.priority)] += row.count;
        }

        return jsonResponse({ ...result, queued_by_priority });
      } catch (err: any) {
        return errorResponse(err, 'GET /api/status');
      }
    }

    // 6. GET /api/logs & GET /api/emails — List emails with pagination, search, status & date filtering
    if ((url.pathname === '/api/logs' || url.pathname === '/api/emails') && request.method === 'GET') {
      try {
        const limitParam = url.searchParams.get('limit');
        const offsetParam = url.searchParams.get('offset');
        const statusParam = url.searchParams.get('status');
        const qParam = url.searchParams.get('q') || url.searchParams.get('search');
        const fromParam = url.searchParams.get('from');
        const toParam = url.searchParams.get('to');
        const sortParam = url.searchParams.get('sort') || 'updated_at_desc';

        let limit = 100;
        if (limitParam !== null) {
          if (!/^\d+$/.test(limitParam)) {
            return jsonResponse({ error: '"limit" must be a positive integer', code: 'validation_error' }, 400);
          }
          const parsedLimit = Number(limitParam);
          if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
            return jsonResponse({ error: '"limit" must be a positive integer', code: 'validation_error' }, 400);
          }
          limit = Math.min(200, parsedLimit);
        }

        let offset = 0;
        if (offsetParam !== null) {
          if (!/^\d+$/.test(offsetParam)) {
            return jsonResponse({ error: '"offset" must be a non-negative integer', code: 'validation_error' }, 400);
          }
          const parsedOffset = Number(offsetParam);
          if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0) {
            return jsonResponse({ error: '"offset" must be a non-negative integer', code: 'validation_error' }, 400);
          }
          offset = parsedOffset;
        }

        // Attachment content is left out of the list response; only metadata is returned.
        // The dashboard fetches /api/emails/:id when a file is downloaded.
        let query = `SELECT id, to_json, cc_json, bcc_json, subject, body, text_body,
          (SELECT json_group_array(json_object(
             'filename', json_extract(a.value, '$.filename'),
             'mimeType', json_extract(a.value, '$.mimeType'),
             'size', length(json_extract(a.value, '$.content')) * 3 / 4
               - (length(json_extract(a.value, '$.content')) - length(rtrim(json_extract(a.value, '$.content'), '=')))
           )) FROM json_each(emails.attachments_json) AS a) AS attachments_meta,
          from_email, from_name, provider_id, provider_used, provider_message_id, failover_history, idempotency_key, api_key_id,
          reply_to, headers_json, priority, metadata_json, status, attempts, error, expires_at, created_at, updated_at FROM emails`;
        const conditions: string[] = [];
        const bindings: any[] = [];
        const { priority: priorityFilter, metadataFilters } = parseEmailListFilters(url.searchParams);

        // A managed API key only sees the emails it sent.
        if (apiIdentity?.managed) {
          conditions.push(`api_key_id = ?${bindings.length + 1}`);
          bindings.push(apiIdentity.id);
        }

        if (statusParam && ['queued', 'sending', 'sent', 'failed'].includes(statusParam)) {
          conditions.push(`status = ?${bindings.length + 1}`);
          bindings.push(statusParam);
        }

        if (priorityFilter) {
          conditions.push(`priority = ?${bindings.length + 1}`);
          bindings.push(priorityFilter);
        }

        for (const mf of metadataFilters) {
          const pathIdx = bindings.length + 1;
          const valIdx = bindings.length + 2;
          conditions.push(`json_extract(metadata_json, ?${pathIdx}) = ?${valIdx}`);
          bindings.push(`$."${mf.key}"`, mf.value);
        }

        if (fromParam && fromParam.trim()) {
          const fromTs = Date.parse(fromParam.trim() + 'T00:00:00Z');
          if (!isNaN(fromTs)) {
            conditions.push(`created_at >= ?${bindings.length + 1}`);
            bindings.push(fromTs);
          }
        }

        if (toParam && toParam.trim()) {
          const toTs = Date.parse(toParam.trim() + 'T23:59:59.999Z');
          if (!isNaN(toTs)) {
            conditions.push(`created_at <= ?${bindings.length + 1}`);
            bindings.push(toTs);
          }
        }

        if (qParam && qParam.trim()) {
          // Match the search text literally: escape the LIKE wildcards and the escape character.
          const likeTerm = `%${qParam.trim().replace(/[\\%_]/g, '\\$&')}%`;
          const n = bindings.length + 1;
          conditions.push(`(${['subject', 'to_json', 'from_email', 'provider_used', 'body', 'error'].map(col => `${col} LIKE ?${n} ESCAPE '\\'`).join(' OR ')})`);
          bindings.push(likeTerm);
        }

        if (conditions.length > 0) {
          query += ` WHERE ` + conditions.join(' AND ');
        }

        let orderBy = 'updated_at DESC';
        if (sortParam === 'updated_at_asc') orderBy = 'updated_at ASC';
        else if (sortParam === 'created_at_desc') orderBy = 'created_at DESC';
        else if (sortParam === 'created_at_asc') orderBy = 'created_at ASC';
        else if (sortParam === 'attempts_desc') orderBy = 'attempts DESC';

        query += ` ORDER BY ${orderBy}`;
        query += ` LIMIT ?${bindings.length + 1} OFFSET ?${bindings.length + 2}`;
        bindings.push(limit, offset);

        const logs = await env.DB.prepare(query).bind(...bindings).all();

        let countQuery = `SELECT COUNT(*) as total FROM emails`;
        if (conditions.length > 0) {
          countQuery += ` WHERE ` + conditions.join(' AND ');
        }
        const countBindings = bindings.slice(0, -2);
        const countResult = await env.DB.prepare(countQuery).bind(...countBindings).first<{ total: number }>();
        const total = countResult?.total || 0;

        const formatted = (logs.results || []).map((row: any) => {
          let to: string[] = [];
          let cc = undefined;
          let bcc = undefined;
          let attachments: any[] = [];
          try { to = JSON.parse(row.to_json); } catch { to = [row.to_json]; }
          try { if (row.cc_json) cc = JSON.parse(row.cc_json); } catch {}
          try { if (row.bcc_json) bcc = JSON.parse(row.bcc_json); } catch {}
          try { if (row.attachments_meta) attachments = JSON.parse(row.attachments_meta); } catch {}
          const { attachments_meta, headers_json, metadata_json, ...rest } = row;
          return {
            ...rest,
            failover_history: publicHistory(row.failover_history),
            delivery_uncertain: isUncertain(row),
            next_try_at: nextTryAt(row),
            to,
            cc,
            bcc,
            reply_to: row.reply_to ?? null,
            headers: parseJsonRecord(headers_json),
            priority: normalizePriorityValue(row.priority),
            metadata: parseJsonRecord(metadata_json),
            html_body: row.body,
            text_body: row.text_body || row.body,
            attachments,
            attachment_count: attachments.length,
            error_message: row.error,
          };
        });

        return jsonResponse({
          emails: formatted,
          results: formatted,
          total,
          limit,
          offset,
        });
      } catch (err: any) {
        return errorResponse(err, 'GET /api/emails');
      }
    }

    // POST /api/emails/:id/send-again — Queue a finally failed email once more
    const sendAgainMatch = url.pathname.match(/^\/api\/emails\/(\d+)\/send-again$/);
    if (sendAgainMatch && request.method === 'POST') {
      try {
        const rawBody = await readBodyUpTo(request, MAX_SEND_AGAIN_BODY_BYTES);
        if (rawBody === null) {
          return jsonResponse({ error: 'Request body is too large' }, 413);
        }
        if (!isAdminSession) {
          // It sends a mail, so an API key has to sign it as it signs POST /api/send.
          const refusal = await refuseSend(env, await verifyRequest(request, rawBody, env), 'POST /api/emails/:id/send-again');
          if (refusal) return refusal;
        }
        let body: any;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return jsonResponse({ error: 'Invalid JSON body', code: 'invalid_json' }, 400);
        }
        const answer = await sendAgain(env, Number(sendAgainMatch[1]), body, apiIdentity?.managed ? apiIdentity.id : null);
        if (answer.status === 202) ctx.waitUntil(processQueue(env));
        return jsonResponse(answer.body, answer.status);
      } catch (err: any) {
        return errorResponse(err, 'POST /api/emails/:id/send-again');
      }
    }

    // Single email detail or deletion: /api/emails/:id or /api/logs/:id
    const emailIdMatch = url.pathname.match(/^\/api\/(?:emails|logs)\/(\d+)$/);
    if (emailIdMatch) {
      const emailId = parseInt(emailIdMatch[1], 10);
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT * FROM emails WHERE id = ?1').bind(emailId).first<any>();
        if (!row || (apiIdentity?.managed && row.api_key_id !== apiIdentity.id)) return jsonResponse({ error: 'Email not found' }, 404);
        let to: string[] = [];
        try { to = JSON.parse(row.to_json); } catch { to = [row.to_json]; }
        let cc = null;
        if (row.cc_json) { try { cc = JSON.parse(row.cc_json); } catch { cc = [row.cc_json]; } }
        let bcc = null;
        if (row.bcc_json) { try { bcc = JSON.parse(row.bcc_json); } catch { bcc = [row.bcc_json]; } }
        let attachments: any[] = [];
        if (row.attachments_json) { try { attachments = JSON.parse(row.attachments_json); } catch {} }
        const eventsRes = await env.DB.prepare(
          'SELECT type, recipient, reason, provider_event, occurred_at, received_at FROM email_events WHERE email_id = ?1 ORDER BY received_at ASC, id ASC'
        ).bind(emailId).all();
        const { attachments_json, idempotency_hash, headers_json, metadata_json, priority_rank, delivered_provider_id, ...rest } = row;
        return jsonResponse({
          email: {
            ...rest,
            failover_history: publicHistory(row.failover_history),
            delivery_uncertain: isUncertain(row),
            next_try_at: nextTryAt(row),
            provider_message_id: row.provider_message_id ?? null,
            events: eventsRes.results || [],
            to,
            cc,
            bcc,
            reply_to: row.reply_to ?? null,
            headers: parseJsonRecord(headers_json),
            priority: normalizePriorityValue(row.priority),
            metadata: parseJsonRecord(metadata_json),
            html_body: row.body,
            text_body: row.text_body || row.body,
            attachments,
            attachment_count: attachments.length,
            error_message: row.error,
          },
        });
      }
      if (request.method === 'DELETE') {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to delete emails' }, 403);
        }
        await env.DB.batch([
          env.DB.prepare('DELETE FROM email_events WHERE email_id = ?1').bind(emailId),
          env.DB.prepare('DELETE FROM emails WHERE id = ?1').bind(emailId),
        ]);
        return jsonResponse({ success: true, message: `Email ${emailId} deleted` });
      }
    }

    // ── 7. Provider Management Endpoints ─────────────────────────────────────

    // GET /api/providers — List all configured providers
    if (url.pathname === '/api/providers' && request.method === 'GET') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to view providers' }, 403);
        }
        const rawProviders = await getAllProviders(env.DB);
        const keys = credentialKeys(env);
        const providers = await Promise.all(rawProviders.map(p => sanitizeProvider(p, keys)));
        return jsonResponse({ providers, count: providers.length });
      } catch (err: any) {
        return errorResponse(err, 'GET /api/providers');
      }
    }

    // POST /api/providers — Add new provider
    if (url.pathname === '/api/providers' && request.method === 'POST') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to manage providers' }, 403);
        }
        const body: any = await request.json();

        if (!body.name || !body.type || !body.from_email || !body.credentials) {
          return jsonResponse(
            { error: 'Missing required fields: name, type, from_email, credentials' },
            400
          );
        }

        const validTypes: ProviderType[] = ['smtp', 'resend', 'sendgrid', 'mailgun', 'postmark'];
        if (!validTypes.includes(body.type)) {
          return jsonResponse(
            { error: `Invalid type "${body.type}". Supported: ${validTypes.join(', ')}` },
            400
          );
        }

        if (typeof body.name !== 'string' || typeof body.from_email !== 'string') {
          return jsonResponse({ error: 'Provider name and from_email must be strings' }, 400);
        }
        const cleanName = body.name.trim();
        const cleanFromEmail = body.from_email.replace(/[\r\n\0]+/g, '').trim();
        const cleanFromName = body.from_name ? String(body.from_name).trim() : null;
        if (!cleanName || cleanName.length > 200) {
          return jsonResponse({ error: 'Provider name must be between 1 and 200 characters' }, 400);
        }
        if (!isValidMailbox(cleanFromEmail)) {
          return jsonResponse({ error: 'Invalid provider from_email address' }, 400);
        }
        if (cleanFromName && (cleanFromName.length > 200 || !isValidDisplayName(cleanFromName))) {
          return jsonResponse({ error: 'Provider from_name must be at most 200 characters, without quotes, backslashes, angle brackets or control characters' }, 400);
        }

        const id = (body.id || `${body.type}_${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
        const existing = await getProviderById(env.DB, id);
        if (existing) {
          return jsonResponse({ error: `Provider ID "${id}" already exists.` }, 400);
        }

        const priority = parseBoundedInteger(body.priority, 1, 0, 1_000_000);
        const validPolicies: RoutingPolicy[] = ['priority', 'direct_only', 'last_resort'];
        const routingPolicy: RoutingPolicy = (body.routing_policy && validPolicies.includes(body.routing_policy))
          ? body.routing_policy
          : 'priority';
        const isDefault = body.is_default ? 1 : 0;
        const dailyLimit = parseBoundedInteger(body.daily_limit, 0, 0, 10_000_000);
        const isActive = body.is_active !== false && body.is_active !== 0 ? 1 : 0;
        
        // Encrypt credentials JSON using AES-256-GCM before writing to D1 database
        const credsToEncrypt = typeof body.credentials === 'string' ? JSON.parse(body.credentials) : body.credentials;
        if (!credsToEncrypt || typeof credsToEncrypt !== 'object' || Array.isArray(credsToEncrypt)) {
          return jsonResponse({ error: 'Provider credentials must be a JSON object' }, 400);
        }
        if (JSON.stringify(credsToEncrypt).length > MAX_PROVIDER_CREDENTIALS_CHARS) {
          return jsonResponse({ error: 'Provider credentials payload is too large' }, 413);
        }
        const credErr = validateProviderCredentials(body.type, credsToEncrypt);
        if (credErr) {
          return jsonResponse({ error: credErr, code: 'validation_error' }, 400);
        }
        const eventsFrom = await parseEventsFromProviderId(body.events_from_provider_id, { id, type: body.type }, env.DB);
        const credsJson = await encryptCredentials(credsToEncrypt, credentialKeys(env));
        
        const now = Date.now();
        const today = getTodayUtc();

        // If setting this as default, unset existing defaults
        if (isDefault === 1) {
          await env.DB.prepare('UPDATE providers SET is_default = 0 WHERE is_default = 1').run();
        }

        await env.DB.batch([unlinkEventsFrom(env.DB, id), deleteInboundAddressesOf(env.DB, id), env.DB.prepare(`
          INSERT INTO providers (
            id, name, type, credentials_json, from_email, from_name,
            priority, routing_policy, is_default, daily_limit, daily_sent_count, last_reset_date,
            is_active, created_at, updated_at, events_from_provider_id
          )
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, ?14, ?15)
        `).bind(
          id,
          cleanName,
          body.type,
          credsJson,
          cleanFromEmail,
          cleanFromName,
          priority,
          routingPolicy,
          isDefault,
          dailyLimit,
          today,
          isActive,
          now,
          now,
          eventsFrom
        )]);

        const created = await getProviderById(env.DB, id);
        return jsonResponse(
          { success: true, message: 'Provider created successfully', provider: created ? await sanitizeProvider(created, credentialKeys(env)) : null },
          201
        );
      } catch (err: any) {
        return errorResponse(err, 'POST /api/providers', { adminDetail: isAdminSession });
      }
    }

    // PUT /api/providers — Update provider
    if (url.pathname === '/api/providers' && request.method === 'PUT') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to manage providers' }, 403);
        }
        const body: any = await request.json();
        const id = body.id || url.searchParams.get('id');

        if (!id) {
          return jsonResponse({ error: 'Missing provider "id"' }, 400);
        }

        const existing = await getProviderById(env.DB, id);
        if (!existing) {
          return jsonResponse({ error: `Provider "${id}" not found` }, 404);
        }

        const validTypes: ProviderType[] = ['smtp', 'resend', 'sendgrid', 'mailgun', 'postmark'];
        if (body.type !== undefined && !validTypes.includes(body.type)) {
          return jsonResponse(
            { error: `Invalid type "${body.type}". Supported: ${validTypes.join(', ')}` },
            400
          );
        }

        if (body.name !== undefined && typeof body.name !== 'string') {
          return jsonResponse({ error: 'Provider name must be a string' }, 400);
        }
        if (body.from_email !== undefined && typeof body.from_email !== 'string') {
          return jsonResponse({ error: 'Provider from_email must be a string' }, 400);
        }

        const name = body.name !== undefined ? body.name.trim() : existing.name;
        const type = body.type !== undefined ? body.type : existing.type;
        const fromEmail = body.from_email !== undefined ? body.from_email.replace(/[\r\n\0]+/g, '').trim() : existing.from_email;
        const fromName = body.from_name !== undefined ? (body.from_name ? String(body.from_name).trim() : null) : existing.from_name;
        const priority = parseBoundedInteger(body.priority, existing.priority, 0, 1_000_000);
        const dailyLimit = parseBoundedInteger(body.daily_limit, existing.daily_limit, 0, 10_000_000);
        const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : existing.is_active;
        const isDefault = body.is_default !== undefined ? (body.is_default ? 1 : 0) : existing.is_default;
        if (!name || name.length > 200) {
          return jsonResponse({ error: 'Provider name must be between 1 and 200 characters' }, 400);
        }
        if (!isValidMailbox(fromEmail)) {
          return jsonResponse({ error: 'Invalid provider from_email address' }, 400);
        }
        if (body.from_name !== undefined && fromName && (fromName.length > 200 || !isValidDisplayName(fromName))) {
          return jsonResponse({ error: 'Provider from_name must be at most 200 characters, without quotes, backslashes, angle brackets or control characters' }, 400);
        }

        let credsJson = existing.credentials_json;
        if (body.credentials) {
          let oldCreds: any = {};
          try {
            oldCreds = await decryptCredentials(existing.credentials_json, credentialKeys(env));
          } catch (decryptErr) {
            console.warn(
              `PUT /api/providers: failed to decrypt existing credentials for provider "${id}"; falling back to empty object:`,
              decryptErr
            );
          }

          let newCreds: any = typeof body.credentials === 'string' ? JSON.parse(body.credentials) : body.credentials;
          if (!newCreds || typeof newCreds !== 'object' || Array.isArray(newCreds)) {
            return jsonResponse({ error: 'Provider credentials must be a JSON object' }, 400);
          }
          if (JSON.stringify(newCreds).length > MAX_PROVIDER_CREDENTIALS_CHARS) {
            return jsonResponse({ error: 'Provider credentials payload is too large' }, 413);
          }
          if (newCreds.password === '••••••••' || newCreds.password === '') {
            newCreds.password = oldCreds.password;
          }
          if (typeof newCreds.api_key === 'string' && newCreds.api_key.includes('••••••••')) {
            newCreds.api_key = oldCreds.api_key;
          }
          if (typeof newCreds.server_token === 'string' && newCreds.server_token.includes('••••••••')) {
            newCreds.server_token = oldCreds.server_token;
          }
          for (const field of ['webhook_secret', 'webhook_signing_key', 'webhook_password', 'webhook_public_key']) {
            if (newCreds[field] === '••••••••' || (typeof newCreds[field] === 'string' && newCreds[field].includes('••••••••'))) {
              newCreds[field] = oldCreds[field];
            }
          }

          const merged = { ...oldCreds, ...newCreds };
          const credErr = validateProviderCredentials(type, merged);
          if (credErr) {
            return jsonResponse({ error: credErr, code: 'validation_error' }, 400);
          }
          credsJson = await encryptCredentials(merged, credentialKeys(env));
        }

        const validPolicies: RoutingPolicy[] = ['priority', 'direct_only', 'last_resort'];
        const routingPolicy: RoutingPolicy = (body.routing_policy !== undefined && validPolicies.includes(body.routing_policy))
          ? body.routing_policy
          : (existing.routing_policy || 'priority');
        // A type change ends links in both directions, and an entry that is not Resend has none.
        // Otherwise the link is written only when requested, so an unrelated save cannot bring back
        // one that was removed since `existing` was read.
        const typeChanged = type !== existing.type;
        const dropLinks = typeChanged || type !== 'resend';
        const writeEventsFrom = body.events_from_provider_id !== undefined || dropLinks;
        const eventsFrom = await parseEventsFromProviderId(body.events_from_provider_id, { id, type }, env.DB);

        // Received mail of a linked entry arrives through the main one, so its own addresses would
        // never raise a notice. A type change removes them anyway.
        const linking = eventsFrom !== null && !typeChanged && eventsFrom !== existing.events_from_provider_id;
        // While received mail is switched off, the section and its endpoints are not there.
        const hasAddresses = new ValidationError(receivedMailEnabled(env)
          ? 'This provider still has addresses under Received Mail. Move them to the main provider or delete them before you link it'
          : 'This provider still has addresses under Received Mail, which is switched off. Set RECEIVED_MAIL_ENABLED to true, then move them to the main provider or delete them before you link it'
        );
        if (linking && await env.DB.prepare('SELECT 1 FROM inbound_addresses WHERE provider_id = ?1').bind(id).first()) {
          throw hasAddresses;
        }

        if (isDefault === 1 && existing.is_default !== 1) {
          await env.DB.prepare('UPDATE providers SET is_default = 0 WHERE is_default = 1').run();
        }

        const update = env.DB.prepare(`
          UPDATE providers
          SET name = ?1, type = ?2, credentials_json = ?3, from_email = ?4,
              from_name = ?5, priority = ?6, routing_policy = ?7, is_default = ?8, daily_limit = ?9,
              is_active = ?10, updated_at = ?11,
              events_from_provider_id = CASE WHEN ?12 = 1 THEN ?13 ELSE events_from_provider_id END
          WHERE id = ?14
            AND (?15 = 0 OR NOT EXISTS (SELECT 1 FROM inbound_addresses WHERE provider_id = ?14))
        `).bind(
          name,
          type,
          credsJson,
          fromEmail,
          fromName,
          priority,
          routingPolicy,
          isDefault,
          dailyLimit,
          isActive,
          Date.now(),
          writeEventsFrom ? 1 : 0,
          eventsFrom,
          id,
          linking ? 1 : 0
        );
        const [saved] = await env.DB.batch(dropLinks
          ? [update, unlinkEventsFrom(env.DB, id), deleteInboundAddressesOf(env.DB, id)]
          : [update]);
        // An address was added since the check above.
        if (linking && !saved.meta?.changes) throw hasAddresses;

        const updated = await getProviderById(env.DB, id);
        return jsonResponse({
          success: true,
          message: 'Provider updated successfully',
          provider: updated ? await sanitizeProvider(updated, credentialKeys(env)) : null,
        });
      } catch (err: any) {
        return errorResponse(err, 'PUT /api/providers', { adminDetail: isAdminSession });
      }
    }

    // DELETE /api/providers — Delete provider
    if (url.pathname === '/api/providers' && request.method === 'DELETE') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to manage providers' }, 403);
        }
        const id = url.searchParams.get('id');
        if (!id) {
          return jsonResponse({ error: 'Missing "id" query parameter' }, 400);
        }

        await env.DB.batch([
          unlinkEventsFrom(env.DB, id),
          deleteInboundAddressesOf(env.DB, id),
          env.DB.prepare('DELETE FROM providers WHERE id = ?1').bind(id),
        ]);
        return jsonResponse({
          success: true,
          message: `Provider "${id}" deleted successfully`,
        });
      } catch (err: any) {
        return errorResponse(err, 'DELETE /api/providers');
      }
    }

    // POST /api/providers/set-default — Set default provider
    if (url.pathname === '/api/providers/set-default' && request.method === 'POST') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to manage providers' }, 403);
        }
        const body: any = await request.json();
        const id = body.id;
        if (!id) {
          return jsonResponse({ error: 'Missing provider "id"' }, 400);
        }

        const existing = await getProviderById(env.DB, id);
        if (!existing) {
          return jsonResponse({ error: `Provider "${id}" not found` }, 404);
        }
        if (existing.is_active !== 1) {
          return jsonResponse({ error: `Provider "${id}" is inactive. Cannot set as default.` }, 400);
        }

        await env.DB.prepare('UPDATE providers SET is_default = 0').run();
        await env.DB.prepare('UPDATE providers SET is_default = 1, updated_at = ?1 WHERE id = ?2')
          .bind(Date.now(), id).run();

        return jsonResponse({ success: true, message: `Provider "${id}" set as default.` });
      } catch (err: any) {
        return errorResponse(err, 'POST /api/providers/set-default');
      }
    }

    // POST /api/providers/test — Test provider connectivity and dispatch
    if (url.pathname === '/api/providers/test' && request.method === 'POST') {
      try {
        if (!isAdminSession) {
          return jsonResponse({ error: 'Forbidden: Admin session required to test providers' }, 403);
        }
        const body: any = await request.json();
        const id = body.id || body.provider_id;
        const testTo = String(body.to || body.from_email || 'test@example.com').trim();
        if (!isValidMailbox(testTo, MAX_RECIPIENT_LENGTH)) {
          return jsonResponse({ error: 'Test recipient must be one bare email address', code: 'validation_error' }, 400);
        }

        let provider: ProviderRecord | null = null;

        if (id) {
          provider = await getProviderById(env.DB, id);
        }

        if (!provider && body.type && body.credentials && body.from_email) {
          const validTypes: ProviderType[] = ['smtp', 'resend', 'sendgrid', 'mailgun', 'postmark'];
          if (!validTypes.includes(body.type)) {
            return jsonResponse({ error: `Invalid provider type "${body.type}". Supported: ${validTypes.join(', ')}` }, 400);
          }

          provider = {
            id: 'temp_test',
            name: body.name || 'Ad-hoc Test Provider',
            type: body.type,
            credentials_json: typeof body.credentials === 'string' ? body.credentials : JSON.stringify(body.credentials),
            from_email: body.from_email.replace(/[\r\n\0]+/g, '').trim(),
            from_name: body.from_name ? body.from_name.replace(/[\r\n\0]+/g, '').trim() : 'ESET Mail Tester',
            priority: 1,
            is_default: 0,
            daily_limit: 0,
            daily_sent_count: 0,
            last_reset_date: getTodayUtc(),
            is_active: 1,
            created_at: Date.now(),
            updated_at: Date.now(),
          };
        }

        if (!provider) {
          return jsonResponse({ error: 'Provider not found or missing test credentials.' }, 400);
        }

        const testMsg = {
          to: [testTo],
          subject: `Test verification from ${provider.name} (${provider.type.toUpperCase()})`,
          body: `<h1>ESET Mail Provider Test</h1><p>Congratulations! Your email provider <b>${escapeHtml(provider.name)}</b> (${escapeHtml(provider.type)}) is configured correctly and working seamlessly.</p><p>Timestamp: ${new Date().toISOString()}</p>`,
          fromEmail: provider.from_email,
          fromName: provider.from_name || undefined,
        };

        // Resolved outside the provider try block so a server misconfiguration is
        // reported as such, not as a provider failure.
        const keys = credentialKeys(env);
        let result: { messageId?: string };
        try {
          result = await sendEmailViaProvider(provider, testMsg, null, keys, env);
        } catch (sendErr: any) {
          // Raw socket/SMTP/API errors can reveal internal network details (e.g. when
          // probing hosts), so they stay in the Worker log.
          console.error(`POST /api/providers/test: provider "${provider.id}" failed:`, sendErr?.message || String(sendErr));
          return jsonResponse(
            {
              error: 'Provider test failed. Check the provider host, credentials and sender address; the details are in the Worker log.',
              code: 'provider_error',
            },
            502
          );
        }
        return jsonResponse({
          success: true,
          message: `Test email sent successfully via "${provider.name}" (${provider.type}).`,
          messageId: result.messageId,
        });
      } catch (err: any) {
        return errorResponse(err, 'POST /api/providers/test');
      }
    }

    // Catch-all 404
    return jsonResponse({ error: 'Not Found' }, 404);
  },

  // 8. Cron trigger entrypoint
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    console.log('Cron trigger activated. Running queue processor...');
    const budget = cronBudget();
    ctx.waitUntil(processQueue(env, budget));
    ctx.waitUntil(dispatchDueWebhookDeliveries(env, budget).catch(err => {
      console.error('Scheduled webhook dispatch failed:', err);
    }));
    ctx.waitUntil(deleteOldReceivedMailNotices(env).catch(err => {
      console.error('Clean-up of old received-mail notices failed:', err);
    }));
    // Move provider credentials off the API_SECRET-derived key once ENCRYPTION_KEY is set.
    ctx.waitUntil((async () => {
      try {
        await reencryptLegacyCredentials(env.DB, credentialKeys(env));
      } catch (err) {
        console.error('Credential re-encryption failed:', err);
      }
    })());
  },
};

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    let response: Response;
    try {
      response = await handlers.route(request, env, ctx);
    } catch (err) {
      // Last-resort guard for routes without their own handler, so an uncaught
      // exception never returns the platform's error page or internal details.
      response = errorResponse(err, `${request.method} ${new URL(request.url).pathname}`);
    }
    return applyCors(request, env, response);
  },
  scheduled: handlers.scheduled,
};
