import { closeMailer, sendOverSmtp, type WorkerMailer } from './mailer';
import { DeliveryError, classifyHttpStatus } from './retry';
import { decryptCredentials, encryptCredentials, isCurrentCredentialEnvelope, type CredentialKeys } from './crypto';
import { assertDeliverableMessage, formatMailbox, safeDisplayName } from './validation';

export type ProviderType = 'smtp' | 'resend' | 'sendgrid' | 'mailgun' | 'postmark';

export interface SmtpCredentials {
  host: string;
  port: number | string;
  secure?: boolean | string;
  starttls?: boolean | string;
  username: string;
  password: string;
  auth_type?: 'plain' | 'login';
  throttle_delay_ms?: number | string;
}

export interface ResendCredentials {
  api_key: string;
}

export interface SendGridCredentials {
  api_key: string;
}

export interface MailgunCredentials {
  api_key: string;
  domain: string;
  region?: 'us' | 'eu';
}

export interface PostmarkCredentials {
  server_token: string;
}

export type ProviderCredentials =
  | SmtpCredentials
  | ResendCredentials
  | SendGridCredentials
  | MailgunCredentials
  | PostmarkCredentials
  | Record<string, any>;

export type RoutingPolicy = 'priority' | 'direct_only' | 'last_resort';

export interface ProviderRecord {
  id: string;
  name: string;
  type: ProviderType;
  credentials_json: string;
  from_email: string;
  from_name: string | null;
  priority: number;
  routing_policy?: RoutingPolicy;
  is_default: number;
  daily_limit: number;
  daily_sent_count: number;
  last_reset_date: string;
  is_active: number;
  /** Resend only: also accept events signed by this other entry's webhook (migration 0011). */
  events_from_provider_id?: string | null;
  created_at: number;
  updated_at: number;
}

export interface EmailAttachment {
  filename: string;
  content: string;   // base64-encoded file bytes
  mimeType?: string; // optional; auto-detected from extension if omitted
}

export interface EmailMessage {
  emailId?: number;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;       // HTML body (or plain-text if html not provided)
  text?: string;      // Optional plain-text alternative (multipart/alternative)
  fromEmail?: string;
  fromName?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: EmailAttachment[];
  /** Resend only: repeats under the same key are not sent twice. */
  idempotencyKey?: string;
}

export interface SendResult {
  success: boolean;
  providerId: string;
  providerName: string;
  providerType: ProviderType;
  messageId?: string;
  error?: string;
}

/**
 * Returns current UTC date string YYYY-MM-DD
 */
export function getTodayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Validate that an outbound network host is not an internal/private IP or cloud metadata service (SSRF prevention).
 *
 * Note on DNS rebinding: Cloudflare Workers `fetch()` / `connect()` do not expose pre-connect DNS
 * resolution, so this function validates the literal host/IP only and cannot prevent DNS-based SSRF
 * or DNS rebinding (e.g. a public domain resolving to a private IP). Do not attempt DNS resolution here.
 */
export function isDisallowedHost(host: string): boolean {
  if (!host) return true;
  const raw = host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!raw || raw.length > 253 || /[\s/@\\]/.test(raw)) return true;
  if (raw === 'localhost' || raw === '0.0.0.0' || raw === '::1' || raw === '::') return true;
  if (raw === 'metadata' || raw === 'metadata.google.internal' || raw === 'instance-data') return true;
  if (raw.endsWith('.internal') || raw.endsWith('.local') || raw.endsWith('.localhost')) return true;

  // Reject all IPv6 literals (including loopback, link-local, unique-local, and IPv4-mapped IPv6
  // such as ::ffff:127.0.0.1 or ::ffff:7f00:1) as well as host:port strings.
  if (raw.includes(':')) return true;

  // Canonicalize non-standard IPv4 notations (octal e.g. 0177.0.0.1, hex e.g. 0x7f.0.0.1,
  // shorthand e.g. 127.1 / 10.1 / 169.254.43518, single decimal/hex integer e.g. 2130706433)
  // via the WHATWG URL parser before checking private/reserved IPv4 ranges.
  let h = raw;
  try {
    h = new URL(`http://${raw}`).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return true;
  }
  if (!h || h.length > 253 || h.includes(':')) return true;
  if (h === 'localhost' || h === '0.0.0.0') return true;
  if (h === 'metadata' || h === 'metadata.google.internal' || h === 'instance-data') return true;
  if (h.endsWith('.internal') || h.endsWith('.local') || h.endsWith('.localhost')) return true;

  // Integer/hex/octal IP representations that did not canonicalize to dotted-decimal.
  if (/^(?:0x[0-9a-f]+|\d+)$/.test(h)) return true;

  const ipv4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (ipv4) {
    const octets = ipv4.slice(1).map(Number);
    if (octets.some(o => o > 255)) return true;
    const [a, b] = octets;
    if (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    ) return true;
  }

  if (!/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(h)) return true;

  return false;
}

/**
 * Sanitizes provider record so secrets (API keys, passwords) are masked
 * when returning data over APIs or displaying in dashboard.
 */
export async function sanitizeProvider(p: ProviderRecord, keys: CredentialKeys): Promise<Record<string, any>> {
  let creds: any = {};
  try {
    creds = await decryptCredentials(p.credentials_json || '{}', keys);
  } catch (decryptErr) {
    console.warn(`sanitizeProvider: failed to decrypt credentials for provider "${p.id}":`, decryptErr);
    creds = {};
  }

  const maskedCreds: Record<string, any> = { ...creds };
  if (maskedCreds.password) {
    maskedCreds.password = '••••••••';
  }
  if (maskedCreds.api_key) {
    const key = String(maskedCreds.api_key);
    maskedCreds.api_key = key.length > 12 ? `${key.slice(0, 3)}••••••••` : '••••••••';
  }
  if (maskedCreds.server_token) {
    const token = String(maskedCreds.server_token);
    maskedCreds.server_token = token.length > 12 ? `${token.slice(0, 3)}••••••••` : '••••••••';
  }
  for (const field of ['webhook_secret', 'webhook_signing_key', 'webhook_password', 'webhook_public_key']) {
    if (maskedCreds[field]) {
      maskedCreds[field] = '••••••••';
    }
  }

  return {
    id: p.id,
    name: p.name,
    type: p.type,
    from_email: p.from_email,
    from_name: p.from_name,
    priority: p.priority,
    routing_policy: p.routing_policy || 'priority',
    is_default: p.is_default === 1,
    daily_limit: p.daily_limit,
    daily_sent_count: p.daily_sent_count,
    daily_remaining: p.daily_limit > 0 ? Math.max(0, p.daily_limit - p.daily_sent_count) : null,
    last_reset_date: p.last_reset_date,
    is_active: p.is_active === 1,
    events_from_provider_id: p.events_from_provider_id ?? null,
    created_at: p.created_at,
    updated_at: p.updated_at,
    credentials: maskedCreds,
  };
}

/**
 * Fetch all providers from D1 (for administration / dashboard)
 */
export async function getAllProviders(db: D1Database): Promise<ProviderRecord[]> {
  const result = await db.prepare(
    `SELECT * FROM providers ORDER BY is_default DESC, priority ASC, id ASC`
  ).all<ProviderRecord>();
  return result.results || [];
}

/**
 * Reset a provider's daily count when its stored UTC date is earlier than `today` (never backward).
 * If another request updated the row first, refresh the in-memory count and date from the database.
 */
async function resetDailyQuotaIfNeeded(db: D1Database, p: ProviderRecord, today: string): Promise<void> {
  if (p.last_reset_date && p.last_reset_date >= today) return;

  const res = await db.prepare(
    `UPDATE providers SET daily_sent_count = 0, last_reset_date = ?1, updated_at = ?2 WHERE id = ?3 AND (last_reset_date IS NULL OR last_reset_date < ?1)`
  ).bind(today, Date.now(), p.id).run();
  if ((res.meta?.changes ?? 0) > 0) {
    p.daily_sent_count = 0;
    p.last_reset_date = today;
    return;
  }

  const current = await db.prepare(
    `SELECT daily_sent_count, last_reset_date FROM providers WHERE id = ?1`
  ).bind(p.id).first<{ daily_sent_count: number; last_reset_date: string }>();
  if (current) {
    p.daily_sent_count = current.daily_sent_count;
    p.last_reset_date = current.last_reset_date;
  }
}

/**
 * Fetch active providers, automatically checking & resetting daily quotas if day changed
 */
export async function getActiveProviders(db: D1Database): Promise<ProviderRecord[]> {
  const today = getTodayUtc();
  const providers = await getAllProviders(db);
  const active = providers.filter(p => p.is_active === 1);

  for (const p of active) {
    await resetDailyQuotaIfNeeded(db, p, today);
  }

  return active;
}

/**
 * Find provider by ID
 */
export async function getProviderById(db: D1Database, id: string): Promise<ProviderRecord | null> {
  const p = await db.prepare(
    `SELECT * FROM providers WHERE id = ?1`
  ).bind(id).first<ProviderRecord>();

  if (!p) return null;

  await resetDailyQuotaIfNeeded(db, p, getTodayUtc());
  return p;
}

/**
 * Find active provider by from_email
 */
export async function getActiveProviderByEmail(db: D1Database, fromEmail: string): Promise<ProviderRecord | null> {
  const normalized = fromEmail.trim().toLowerCase();
  const active = await getActiveProviders(db);
  return active.find(p => p.from_email.trim().toLowerCase() === normalized) || null;
}

/**
 * Atomically reserve 1 unit of daily send quota before dispatching an email.
 * Returns the provider's `last_reset_date` when reserved so a failed attempt can
 * only release quota for the same UTC day.
 */
export async function reserveProviderDailyQuotaWithDate(
  db: D1Database,
  providerId: string
): Promise<{ reserved: true; resetDate: string | null } | { reserved: false }> {
  const row = await db.prepare(
    `UPDATE providers
     SET daily_sent_count = daily_sent_count + 1, updated_at = ?1
     WHERE id = ?2 AND (daily_limit <= 0 OR daily_sent_count < daily_limit)
     RETURNING last_reset_date`
  ).bind(Date.now(), providerId).first<{ last_reset_date: string | null }>();
  if (!row) return { reserved: false };
  return { reserved: true, resetDate: row.last_reset_date };
}

/**
 * Atomically reserve 1 unit of daily send quota before dispatching an email.
 * Returns true if quota was reserved (unlimited or under daily_limit), false if exhausted.
 */
export async function reserveProviderDailyQuota(db: D1Database, providerId: string): Promise<boolean> {
  return (await reserveProviderDailyQuotaWithDate(db, providerId)).reserved;
}

/**
 * Release 1 unit of previously reserved daily send quota after a failed send attempt.
 * Matches `reservedDate` (`last_reset_date`) so a send started before 00:00 UTC never
 * lowers the next day's count.
 */
export async function releaseProviderDailyQuota(
  db: D1Database,
  providerId: string,
  reservedDate: string | null
): Promise<void> {
  await db.prepare(
    `UPDATE providers
     SET daily_sent_count = MAX(0, daily_sent_count - 1), updated_at = ?1
     WHERE id = ?2 AND last_reset_date IS ?3`
  ).bind(Date.now(), providerId, reservedDate).run();
}

/**
 * Increment daily sent count for a provider
 */
export async function incrementProviderDailySent(db: D1Database, providerId: string): Promise<void> {
  await db.prepare(
    `UPDATE providers SET daily_sent_count = daily_sent_count + 1, updated_at = ?1 WHERE id = ?2`
  ).bind(Date.now(), providerId).run();
}

/** Strict DNS hostname pattern for Mailgun sending domains (rejects '.' / '..' path segments). */
export const MAILGUN_DOMAIN_RE =
  /^(?=.{1,253}$)[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;

const PROVIDER_HTTP_TIMEOUT_MS = 15_000;

export interface ProviderTestEnv {
  ALLOW_PRIVATE_SMTP_HOST?: string;
  TEST_PROVIDER_BASE_URL?: string;
  ALLOW_TEST_PROVIDER_BASE_URL?: string;
}

/**
 * Tests-only override for HTTP provider endpoints. Active only when
 * ALLOW_TEST_PROVIDER_BASE_URL === 'true', TEST_PROVIDER_BASE_URL is set,
 * and its hostname is loopback (127.0.0.1 or localhost).
 */
function resolveTestProviderBaseUrl(testEnv?: ProviderTestEnv): string | null {
  if (!testEnv || testEnv.ALLOW_TEST_PROVIDER_BASE_URL !== 'true' || !testEnv.TEST_PROVIDER_BASE_URL) {
    return null;
  }
  try {
    const parsed = new URL(testEnv.TEST_PROVIDER_BASE_URL.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost') return null;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** The first usable text among the fields of a provider's error answer. */
function firstText(...candidates: unknown[]): string {
  return candidates.find((c): c is string => typeof c === 'string' && c.trim() !== '') ?? 'Unknown error';
}

const textOrNothing = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

/** The JSON object in an answer; `{}` if it can't be read or is something else. */
async function readJsonObject(res: Response): Promise<Record<string, any>> {
  const parsed = await res.json().catch(() => null);
  return parsed && typeof parsed === 'object' ? parsed as Record<string, any> : {};
}

/** POST to a provider's API. Throws a DeliveryError `unknown` if there is no answer. */
async function callProviderApi(label: string, url: string, headers: Record<string, string>, body: BodyInit): Promise<Response> {
  // Built outside the `try`: an invalid header value fails here, before anything is sent.
  const request = new Request(url, {
    method: 'POST',
    headers,
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(PROVIDER_HTTP_TIMEOUT_MS),
  });
  let res: Response;
  try {
    res = await fetch(request);
  } catch (err: any) {
    throw new DeliveryError('unknown', err?.name === 'TimeoutError'
      ? `${label} did not answer within ${PROVIDER_HTTP_TIMEOUT_MS / 1000} seconds`
      : `No answer from ${label}: ${err?.message || String(err)}`);
  }
  if (res.status >= 300 && res.status < 400) {
    throw new DeliveryError('permanent', `${label} API returned unexpected redirect (${res.status})`);
  }
  return res;
}

export interface ProviderSendResult {
  success: boolean;
  messageId?: string;
  /** SMTP only: the open connection, for the next mail. */
  mailerInstance?: WorkerMailer;
}

/**
 * Send an email via a specific provider record. Every failure is a DeliveryError that says whether the
 * provider may have accepted the mail. After an SMTP failure `sharedMailer` is closed.
 */
export async function sendEmailViaProvider(
  provider: ProviderRecord,
  message: EmailMessage,
  sharedMailer: WorkerMailer | null,
  keys: CredentialKeys,
  testEnv?: ProviderTestEnv
): Promise<ProviderSendResult> {
  try {
    return await deliver(provider, message, sharedMailer, keys, testEnv);
  } catch (err: any) {
    // Everything around the provider call itself throws a DeliveryError, so this is a problem with our own
    // data (credentials, addresses, settings): nothing was sent, and trying again changes nothing.
    if (err instanceof DeliveryError) throw err;
    await closeMailer(sharedMailer);
    throw new DeliveryError('permanent', err?.message || String(err));
  }
}

async function deliver(
  provider: ProviderRecord,
  message: EmailMessage,
  sharedMailer: WorkerMailer | null,
  keys: CredentialKeys,
  testEnv?: ProviderTestEnv
): Promise<ProviderSendResult> {
  const testBaseUrl = resolveTestProviderBaseUrl(testEnv);
  const allowPrivateSmtp = (testEnv?.ALLOW_PRIVATE_SMTP_HOST || '').trim().toLowerCase() === 'true';
  let creds: any = {};
  try {
    creds = await decryptCredentials(provider.credentials_json || '{}', keys);
  } catch (err: any) {
    throw new Error(`Invalid or undecryptable credentials for provider "${provider.name}": ${err.message}`);
  }

  const senderEmail = (message.fromEmail || provider.from_email || '').trim();
  // Display names are validated at ingress; this also neutralizes rows stored earlier.
  const senderName = safeDisplayName(message.fromName || provider.from_name || '');
  assertDeliverableMessage({ ...message, fromEmail: senderEmail });
  const cleanSubject = (message.subject || '').replace(/[\r\n\0]+/g, ' ').trim();

  // Determine body parts. Both html and text may coexist (multipart/alternative).
  const isHtml = message.body.trim().startsWith('<') || message.body.toLowerCase().includes('html');
  const htmlBody: string | undefined = isHtml ? message.body : undefined;
  const textBody: string | undefined = message.text || (!isHtml ? message.body : undefined);

  const attachments = message.attachments && message.attachments.length > 0
    ? message.attachments
    : undefined;

  switch (provider.type) {
    case 'smtp': {
      if (!creds.host || (!allowPrivateSmtp && isDisallowedHost(creds.host))) {
        throw new Error(`SSRF protection: Prohibited or invalid host "${creds.host || ''}"`);
      }
      const port = parseInt(String(creds.port || 587), 10);
      const ALLOWED_SMTP_PORTS = [25, 465, 587, 2525];
      if (allowPrivateSmtp) {
        if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
          throw new Error(`Invalid SMTP port ${port}`);
        }
      } else if (!ALLOWED_SMTP_PORTS.includes(port)) {
        throw new Error(`SSRF protection: Port ${port} is not an allowed SMTP port (allowed: ${ALLOWED_SMTP_PORTS.join(', ')})`);
      }
      const mailer = await sendOverSmtp({
        host: creds.host,
        port,
        secure: creds.secure === true || creds.secure === 'true',
        startTls: creds.starttls !== false && creds.starttls !== 'false',
        credentials: {
          username: creds.username,
          password: creds.password,
        },
        authType: (creds.auth_type as any) || 'plain',
        socketTimeoutMs: 15000,
        responseTimeoutMs: 15000,
      }, {
        from: { name: senderName, email: senderEmail },
        to: message.to,
        cc: message.cc && message.cc.length ? message.cc : undefined,
        bcc: message.bcc && message.bcc.length ? message.bcc : undefined,
        reply: message.replyTo || undefined,
        headers: message.headers ? { ...message.headers } : undefined,
        subject: cleanSubject,
        text: textBody,
        html: htmlBody,
        attachments: attachments
          ? attachments.map(a => ({ filename: a.filename, content: a.content, mimeType: a.mimeType }))
          : undefined,
      }, sharedMailer);

      return { success: true, mailerInstance: mailer };
    }

    case 'resend': {
      const apiKey = creds.api_key;
      if (!apiKey) throw new Error('Missing Resend API Key');

      const formattedFrom = formatMailbox(senderName, senderEmail);
      const resendUrl = testBaseUrl ? `${testBaseUrl}/resend/emails` : 'https://api.resend.com/emails';
      const res = await callProviderApi('Resend', resendUrl, {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
        // Repeats must be the same byte for byte: Resend refuses another body under a known key.
      }, JSON.stringify({
        from: formattedFrom,
        to: message.to,
        cc: message.cc && message.cc.length ? message.cc : undefined,
        bcc: message.bcc && message.bcc.length ? message.bcc : undefined,
        reply_to: message.replyTo || undefined,
        headers: message.headers && Object.keys(message.headers).length ? message.headers : undefined,
        subject: cleanSubject,
        text: textBody,
        html: htmlBody,
        attachments: attachments
          ? attachments.map(a => ({ filename: a.filename, content: a.content }))
          : undefined,
        tags: message.emailId !== undefined
          ? [{ name: 'unsent_email_id', value: String(message.emailId) }]
          : undefined,
      }));

      const resBody = await readJsonObject(res);
      if (!res.ok) {
        const errorText = firstText(resBody.message, resBody.error, `Resend API Error ${res.status}: ${res.statusText}`);
        if (res.status === 409 && (typeof resBody.name !== 'string' || resBody.name === 'concurrent_idempotent_requests')) {
          throw new DeliveryError('unknown', errorText);
        }
        if (res.status === 409 && resBody.name === 'invalid_idempotent_request') {
          throw new DeliveryError('unknown', errorText, false);
        }
        const kind = classifyHttpStatus(res.status);
        // Resend stores a refusal under the Idempotency-Key and gives it again, unless the API key itself was refused.
        const apiKeyRefused = res.status === 401 || (res.status === 403 && resBody.name !== 'validation_error');
        throw new DeliveryError(kind, errorText, kind !== 'permanent' || apiKeyRefused);
      }

      return { success: true, messageId: textOrNothing(resBody.id) };
    }

    case 'sendgrid': {
      const apiKey = creds.api_key;
      if (!apiKey) throw new Error('Missing SendGrid API Key');

      const personalizations: any = {
        to: message.to.map(e => ({ email: e })),
      };
      if (message.cc && message.cc.length) {
        personalizations.cc = message.cc.map(e => ({ email: e }));
      }
      if (message.bcc && message.bcc.length) {
        personalizations.bcc = message.bcc.map(e => ({ email: e }));
      }
      if (message.emailId !== undefined) {
        personalizations.custom_args = { unsent_email_id: String(message.emailId) };
      }

      const content: Array<{ type: string; value: string }> = [];
      if (textBody) content.push({ type: 'text/plain', value: textBody });
      if (htmlBody) content.push({ type: 'text/html', value: htmlBody });
      if (!content.length) content.push({ type: 'text/plain', value: message.body });

      const payload: any = {
        personalizations: [personalizations],
        from: { email: senderEmail, ...(senderName ? { name: senderName } : {}) },
        subject: cleanSubject,
        content,
      };
      if (message.replyTo) {
        payload.reply_to = { email: message.replyTo };
      }
      if (message.headers && Object.keys(message.headers).length) {
        payload.headers = message.headers;
      }

      if (attachments) {
        payload.attachments = attachments.map(a => ({
          filename: a.filename,
          content: a.content,
          type: a.mimeType || 'application/octet-stream',
          disposition: 'attachment',
        }));
      }

      const sendgridUrl = testBaseUrl ? `${testBaseUrl}/sendgrid/v3/mail/send` : 'https://api.sendgrid.com/v3/mail/send';
      const res = await callProviderApi('SendGrid', sendgridUrl, {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      }, JSON.stringify(payload));

      if (!res.ok) {
        const { errors } = await readJsonObject(res);
        const details = Array.isArray(errors) ? errors.map((e: any) => e?.message).filter(Boolean).join(', ') : '';
        throw new DeliveryError(
          classifyHttpStatus(res.status),
          firstText(details, `SendGrid API Error ${res.status}: ${res.statusText}`)
        );
      }

      const sgMessageId = res.headers.get('X-Message-Id') || undefined;
      return { success: true, messageId: sgMessageId };
    }

    case 'mailgun': {
      const apiKey = creds.api_key;
      const domain = creds.domain;
      const region = creds.region || 'us';
      if (!apiKey || !domain) throw new Error('Missing Mailgun API Key or Domain');
      if (typeof domain !== 'string' || !MAILGUN_DOMAIN_RE.test(domain)) {
        throw new Error('Invalid Mailgun domain format');
      }

      const host = region === 'eu' ? 'api.eu.mailgun.net' : 'api.mailgun.net';
      const endpoint = testBaseUrl
        ? `${testBaseUrl}/mailgun/v3/${encodeURIComponent(domain)}/messages`
        : `https://${host}/v3/${encodeURIComponent(domain)}/messages`;

      const formData = new FormData();
      formData.append('from', formatMailbox(senderName, senderEmail));
      message.to.forEach(r => formData.append('to', r));
      if (message.cc) message.cc.forEach(r => formData.append('cc', r));
      if (message.bcc) message.bcc.forEach(r => formData.append('bcc', r));
      formData.append('subject', cleanSubject);
      if (message.replyTo) formData.append('h:Reply-To', message.replyTo);
      if (message.headers) {
        for (const [k, v] of Object.entries(message.headers)) {
          formData.append(`h:${k}`, v);
        }
      }
      if (htmlBody) formData.append('html', htmlBody);
      if (textBody) formData.append('text', textBody);
      if (!htmlBody && !textBody) formData.append('text', message.body);
      if (message.emailId !== undefined) formData.append('v:unsent_email_id', String(message.emailId));

      if (attachments) {
        for (const att of attachments) {
          // Decode base64 to binary
          const binaryStr = atob(att.content);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
          const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' });
          formData.append('attachment', blob, att.filename);
        }
      }

      const basicAuth = btoa(`api:${apiKey}`);
      const res = await callProviderApi('Mailgun', endpoint, {
        'Authorization': `Basic ${basicAuth}`,
      }, formData);

      const resBody = await readJsonObject(res);
      if (!res.ok) {
        throw new DeliveryError(
          classifyHttpStatus(res.status),
          firstText(resBody.message, `Mailgun API Error ${res.status}: ${res.statusText}`)
        );
      }

      return { success: true, messageId: textOrNothing(resBody.id) };
    }

    case 'postmark': {
      const serverToken = creds.server_token;
      if (!serverToken) throw new Error('Missing Postmark Server Token');

      const payload: any = {
        From: formatMailbox(senderName, senderEmail),
        To: message.to.join(', '),
        Cc: message.cc && message.cc.length ? message.cc.join(', ') : undefined,
        Bcc: message.bcc && message.bcc.length ? message.bcc.join(', ') : undefined,
        ReplyTo: message.replyTo || undefined,
        Headers: message.headers && Object.keys(message.headers).length
          ? Object.entries(message.headers).map(([Name, Value]) => ({ Name, Value }))
          : undefined,
        Subject: cleanSubject,
        HtmlBody: htmlBody,
        TextBody: textBody,
      };

      if (attachments) {
        payload.Attachments = attachments.map(a => ({
          Name: a.filename,
          Content: a.content,
          ContentType: a.mimeType || 'application/octet-stream',
        }));
      }
      if (message.emailId !== undefined) {
        payload.Metadata = { unsent_email_id: String(message.emailId) };
      }

      const postmarkUrl = testBaseUrl ? `${testBaseUrl}/postmark/email` : 'https://api.postmarkapp.com/email';
      const res = await callProviderApi('Postmark', postmarkUrl, {
        'X-Postmark-Server-Token': serverToken,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      }, JSON.stringify(payload));

      const resBody = await readJsonObject(res);
      if (!res.ok) {
        throw new DeliveryError(
          classifyHttpStatus(res.status),
          firstText(resBody.Message, `Postmark API Error ${res.status}: ${res.statusText}`)
        );
      }

      return { success: true, messageId: textOrNothing(resBody.MessageID) };
    }

    default:
      throw new Error(`Unsupported provider type "${provider.type}"`);
  }
}

/**
 * Re-encrypt provider credentials that are not yet in the current (ENCRYPTION_KEY)
 * envelope: v1/legacy records encrypted with an API_SECRET-derived key, and old
 * unencrypted records. Runs from the cron trigger; a no-op without ENCRYPTION_KEY.
 * Each row is updated only if it has not changed since it was read.
 */
export async function reencryptLegacyCredentials(
  db: D1Database,
  keys: CredentialKeys
): Promise<{ migrated: number; failed: number }> {
  if (!keys.encryptionKey) return { migrated: 0, failed: 0 };
  const rows = await db.prepare('SELECT id, credentials_json FROM providers').all<{ id: string; credentials_json: string }>();
  let migrated = 0;
  let failed = 0;
  for (const row of rows.results || []) {
    if (isCurrentCredentialEnvelope(row.credentials_json)) continue;
    try {
      const creds = await decryptCredentials(row.credentials_json || '{}', keys);
      const reencrypted = await encryptCredentials(creds, keys);
      const res = await db.prepare(
        'UPDATE providers SET credentials_json = ?1, updated_at = ?2 WHERE id = ?3 AND credentials_json = ?4'
      ).bind(reencrypted, Date.now(), row.id, row.credentials_json).run();
      if (res.meta?.changes) migrated++;
    } catch (err) {
      failed++;
      console.error(`Could not re-encrypt credentials for provider "${row.id}":`, err);
    }
  }
  if (migrated) console.log(`Re-encrypted credentials for ${migrated} provider(s) with ENCRYPTION_KEY.`);
  return { migrated, failed };
}
