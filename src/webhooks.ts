/**
 * Signed status webhooks (contract U4 §4.1–§4.4).
 *
 * Outgoing deliveries are stored in the `webhook_deliveries` outbox, signed with
 * HMAC-SHA256 (`Unsent-Signature: v1=<hex>`), dispatched via `ctx.waitUntil`
 * after status changes, and retried by the cron `scheduled` handler.
 */
import type { Env, EmailRow } from './queue';
import {
  ConfigError,
  credentialKeys,
  decryptCredentials,
  encryptCredentials,
  hmacSha256Hex,
} from './crypto';
import { httpBudget, type RunBudget } from './retry';
import { isDisallowedHost } from './providers';
import { ROOT_KEY_ID } from './apiKeys';
import { receivedMailEnabled } from './inboundMail';

export const WEBHOOK_EVENTS = [
  'email.sent',
  'email.failed',
  'email.bounced',
  'email.complained',
  'email.delivered',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENTS)[number];

const WEBHOOK_EVENT_SET = new Set<string>(WEBHOOK_EVENTS);
const WEBHOOK_ID_RE = /^wh_[0-9a-f]{8,32}$/;
const MAX_URL_LENGTH = 2048;
const MAX_DESCRIPTION_LENGTH = 500;
const DELIVERY_TIMEOUT_MS = 10_000;
const ROTATION_GRACE_MS = 24 * 60 * 60 * 1000;
const DELIVERY_LEASE_MS = 30_000;
const MAX_ATTEMPTS = 7;
/**
 * Condition for status updates after a failure: a received-mail notice that another run has finished
 * meanwhile must not become pending again, because its payload is gone.
 */
const NOT_FINISHED_NOTICE = "(event_type <> 'email.received' OR status = 'pending')";
const MAX_RECEIVED_NOTICES_PER_RUN = 5;
const RECEIVED_NOTICE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const RECEIVED_NOTICE_CLEANUP_BATCH = 500;

// Backoff after attempts 1..6 (7 attempts total): ~1m, 5m, 30m, 2h, 6h, 12h
const RETRY_DELAYS_MS = [
  60_000,
  5 * 60_000,
  30 * 60_000,
  2 * 60 * 60_000,
  6 * 60 * 60_000,
  12 * 60 * 60_000,
];

export interface Webhook {
  id: string;
  url: string;
  events: string[];
  api_key_id: string | null;
  description: string | null;
  is_active: boolean;
  created_at: number;
  updated_at: number;
  last_success_at: number | null;
  last_failure_at: number | null;
}

interface WebhookRow {
  id: string;
  url: string;
  secret_encrypted: string;
  previous_secret_encrypted: string | null;
  previous_secret_expires_at: number | null;
  events_json: string;
  api_key_id: string | null;
  description: string | null;
  is_active: number;
  created_at: number;
  updated_at: number;
  last_success_at: number | null;
  last_failure_at: number | null;
}

interface WebhookDeliveryRow {
  id: number;
  webhook_id: string;
  event_id: string;
  event_type: string;
  payload_json: string;
  status: string;
  attempts: number;
  next_attempt_at: number;
  last_status: number | null;
  last_error: string | null;
  created_at: number;
  updated_at: number;
}

interface DueDeliveryRow extends WebhookDeliveryRow {
  url: string;
  secret_encrypted: string;
  previous_secret_encrypted: string | null;
  previous_secret_expires_at: number | null;
  webhook_is_active: number;
}

export interface WebhookProviderInfo {
  id: string | null;
  name: string;
  type: string;
}

export interface WebhookEmailEventDetail {
  kind?: 'hard' | 'soft' | 'unknown';
  recipient: string | null;
  reason?: string | null;
  provider_event: string;
  occurred_at: number;
}

export interface EmitEmailWebhookInput {
  type: WebhookEventType;
  email: EmailRow;
  status: string;
  attempts: number;
  fromEmail: string | null;
  provider: WebhookProviderInfo | null;
  providerMessageId: string | null;
  error?: string | null;
  /** For `email.failed`: the mail may have been accepted all the same. */
  deliveryUncertain?: boolean;
  event?: WebhookEmailEventDetail | null;
}

class WebhookUrlError extends Error {}
export class WebhookInputError extends Error {}

function randomHex(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Secret format: `whsec_` + 43 chars base64url (32 random bytes). */
function generateWebhookSecret(): string {
  return `whsec_${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
}

function allowPrivateWebhookUrls(env: Env): boolean {
  return (env.ALLOW_PRIVATE_WEBHOOK_URLS || '').trim().toLowerCase() === 'true';
}

function retryDelayMs(attemptIndex: number, env: Env): number {
  if (allowPrivateWebhookUrls(env) && env.WEBHOOK_RETRY_DELAY_MS) {
    const override = Number(env.WEBHOOK_RETRY_DELAY_MS);
    if (Number.isSafeInteger(override) && override >= 50 && override <= 60_000) {
      return override;
    }
  }
  return RETRY_DELAYS_MS[Math.min(attemptIndex, RETRY_DELAYS_MS.length - 1)];
}

export function validateWebhookUrl(value: unknown, env: Env): string {
  if (typeof value !== 'string') {
    throw new WebhookUrlError('"url" must be a valid URL string');
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new WebhookUrlError('"url" must be a valid URL (max 2048 characters)');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new WebhookUrlError('"url" is not a valid URL');
  }
  if (parsed.username || parsed.password) {
    throw new WebhookUrlError('"url" must not contain embedded credentials');
  }
  const allowPrivate = allowPrivateWebhookUrls(env);
  if (allowPrivate) {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new WebhookUrlError('"url" must use http:// or https://');
    }
    if (!parsed.hostname) {
      throw new WebhookUrlError('"url" must include a hostname');
    }
  } else {
    if (parsed.protocol !== 'https:') {
      throw new WebhookUrlError('"url" must use https://');
    }
    if (isDisallowedHost(parsed.hostname)) {
      throw new WebhookUrlError('"url" host is not allowed (SSRF protection)');
    }
  }
  return parsed.toString();
}

function parseEventsJson(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function validateEventsInput(value: unknown, defaultAll: boolean): WebhookEventType[] {
  if (value === undefined || value === null) {
    if (defaultAll) return [...WEBHOOK_EVENTS];
    throw new WebhookInputError('"events" must be a non-empty array of supported event types');
  }
  if (!Array.isArray(value) || value.length === 0) {
    throw new WebhookInputError('"events" must be a non-empty array of supported event types');
  }
  const out: WebhookEventType[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || !WEBHOOK_EVENT_SET.has(item)) {
      throw new WebhookInputError(`Unknown webhook event "${String(item)}". Supported: ${WEBHOOK_EVENTS.join(', ')}`);
    }
    if (!out.includes(item as WebhookEventType)) {
      out.push(item as WebhookEventType);
    }
  }
  return out;
}

async function validateApiKeyIdInput(value: unknown, db: D1Database): Promise<string | null> {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new WebhookInputError('"api_key_id" must be null, "root", or a valid managed key id');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed === ROOT_KEY_ID) return ROOT_KEY_ID;
  const row = await db.prepare('SELECT id FROM api_keys WHERE id = ?1').bind(trimmed).first<{ id: string }>();
  if (!row) {
    throw new WebhookInputError(`Unknown api_key_id "${trimmed}"`);
  }
  return row.id;
}

function validateDescriptionInput(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new WebhookInputError('"description" must be a string or null');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_DESCRIPTION_LENGTH || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new WebhookInputError(`"description" must be at most ${MAX_DESCRIPTION_LENGTH} characters without control characters`);
  }
  return trimmed;
}

function toWebhook(row: WebhookRow): Webhook {
  return {
    id: row.id,
    url: row.url,
    events: parseEventsJson(row.events_json),
    api_key_id: row.api_key_id,
    description: row.description,
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_success_at: row.last_success_at,
    last_failure_at: row.last_failure_at,
  };
}

function toDelivery(row: WebhookDeliveryRow) {
  return {
    id: row.id,
    webhook_id: row.webhook_id,
    event_id: row.event_id,
    event_type: row.event_type,
    status: row.status,
    attempts: row.attempts,
    next_attempt_at: row.next_attempt_at,
    last_status: row.last_status,
    last_error: row.last_error,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function decryptWebhookSecrets(
  row: Pick<WebhookRow, 'secret_encrypted' | 'previous_secret_encrypted' | 'previous_secret_expires_at'>,
  env: Env,
  now: number
): Promise<string[]> {
  const keys = credentialKeys(env);
  const current = await decryptCredentials(row.secret_encrypted, keys);
  if (typeof current.secret !== 'string' || !current.secret) {
    throw new ConfigError('Webhook secret could not be decrypted');
  }
  const secrets = [current.secret];
  if (
    row.previous_secret_encrypted &&
    row.previous_secret_expires_at &&
    row.previous_secret_expires_at > now
  ) {
    try {
      const prev = await decryptCredentials(row.previous_secret_encrypted, keys);
      if (typeof prev.secret === 'string' && prev.secret) {
        secrets.push(prev.secret);
      }
    } catch (err) {
      console.error('Could not decrypt previous webhook secret:', err);
    }
  }
  return secrets;
}

/**
 * Sign a webhook payload per CONTRACT §4.2:
 *   signed_payload = webhook_id + "." + timestamp + "." + raw_body
 *   signature      = lowercase hex HMAC-SHA256(key = full secret incl. "whsec_", msg = signed_payload)
 */
export async function signWebhookPayload(
  secrets: string[],
  eventId: string,
  timestampSec: number,
  rawBody: string
): Promise<string> {
  const signedPayload = `${eventId}.${timestampSec}.${rawBody}`;
  const parts: string[] = [];
  for (const secret of secrets) {
    const sig = await hmacSha256Hex(secret, signedPayload);
    parts.push(`v1=${sig}`);
  }
  return parts.join(' ');
}

async function deliverOnce(
  url: string,
  secrets: string[],
  eventId: string,
  rawBody: string,
  env: Env
): Promise<{ delivered: boolean; status: number | null; error: string | null }> {
  try {
    validateWebhookUrl(url, env);
  } catch (err: any) {
    return { delivered: false, status: null, error: err?.message || 'Invalid webhook URL' };
  }

  const timestampSec = Math.floor(Date.now() / 1000);
  const signatureHeader = await signWebhookPayload(secrets, eventId, timestampSec, rawBody);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Unsent-Webhook-Id': eventId,
        'Unsent-Webhook-Timestamp': String(timestampSec),
        'Unsent-Signature': signatureHeader,
        'User-Agent': 'Unsent-Webhooks/1',
      },
      body: rawBody,
      redirect: 'manual',
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });

    // Consume/cancel body so connections are released cleanly in Workers.
    try {
      await res.body?.cancel();
    } catch {}

    if (res.status >= 200 && res.status < 300) {
      return { delivered: true, status: res.status, error: null };
    }
    if (res.status >= 300 && res.status < 400) {
      return { delivered: false, status: res.status, error: `Redirect response (HTTP ${res.status}) not followed` };
    }
    return { delivered: false, status: res.status, error: `HTTP ${res.status}` };
  } catch (err: any) {
    const msg = err?.name === 'TimeoutError'
      ? `Request timed out after ${DELIVERY_TIMEOUT_MS / 1000}s`
      : (err?.message || String(err));
    return { delivered: false, status: null, error: msg.slice(0, 500) };
  }
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * The statements that put an email event into the `webhook_deliveries` outbox, one for each matching active
 * webhook. With `onlyIf` they do nothing unless the email matches this condition at that moment.
 */
export async function emailEventInserts(
  env: Env, input: EmitEmailWebhookInput, onlyIf?: { sql: string; values: unknown[] }
): Promise<D1PreparedStatement[]> {
  const { results: rows } = await env.DB.prepare('SELECT * FROM webhooks WHERE is_active = 1').all<WebhookRow>();
  const emailApiKeyId = input.email.api_key_id ?? null;
  const matching = rows.filter(w => {
    const events = parseEventsJson(w.events_json);
    if (!events.includes(input.type)) return false;
    if (w.api_key_id !== null && w.api_key_id !== emailApiKeyId) return false;
    return true;
  });

  if (matching.length === 0) return [];

  const now = Date.now();
  const eventId = `evt_${randomHex(16)}`;
  const to = parseJsonSafe<string[]>(input.email.to_json, [input.email.to_json]);
  const metadata = parseJsonSafe<Record<string, unknown>>((input.email as any).metadata_json, {});
  const priority = (input.email as any).priority || 'normal';

  const payload = {
    id: eventId,
    type: input.type,
    created_at: now,
    data: {
      email_id: input.email.id,
      status: input.status,
      idempotency_key: input.email.idempotency_key ?? null,
      metadata: metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {},
      api_key_id: emailApiKeyId,
      to,
      from: input.fromEmail,
      subject: input.email.subject,
      priority,
      attempts: input.attempts,
      provider: input.provider,
      provider_message_id: input.providerMessageId ?? null,
      error: input.error ?? null,
      ...(input.deliveryUncertain !== undefined ? { delivery_uncertain: input.deliveryUncertain } : {}),
      event: input.event ?? null,
    },
  };
  const payloadJson = JSON.stringify(payload);

  const condition = onlyIf?.values ?? [];
  const at = (n: number) => `?${condition.length + n}`;
  return matching.map((w) => env.DB.prepare(`
    INSERT INTO webhook_deliveries (
      webhook_id, event_id, event_type, payload_json, status,
      attempts, next_attempt_at, created_at, updated_at
    )
    SELECT ${at(1)}, ${at(2)}, ${at(3)}, ${at(4)}, 'pending', 0, ${at(5)}, ${at(5)}, ${at(5)}
    ${onlyIf ? `FROM emails WHERE ${onlyIf.sql}` : ''}
  `).bind(...condition, w.id, eventId, input.type, payloadJson, now));
}

/** Put an event that does not end a mail (opened, bounced, ...) into the outbox. Returns the number of rows. */
export async function emitEmailWebhook(env: Env, input: EmitEmailWebhookInput): Promise<number> {
  try {
    // Each step is repeated on its own: repeating both together could store the event under two IDs.
    const inserts = await emailEventInserts(env, input).catch((err) => {
      console.error('Reading the webhooks for an event failed, trying once more:', err);
      return emailEventInserts(env, input);
    });
    if (inserts.length > 0) {
      await env.DB.batch(inserts).catch((err) => {
        console.error('Storing an event for the webhooks failed, trying once more:', err);
        return env.DB.batch(inserts);
      });
    }
    return inserts.length;
  } catch (err) {
    console.error('Failed to store an event for the webhooks:', err);
    return 0;
  }
}

/**
 * Up to `limit` due deliveries, oldest first. Anyone can cause received-mail notices by sending mail,
 * so other events go first and notices take at most 5 of the places left. One place is kept for a
 * due notice, so that other events cannot hold notices back for ever either. Webhooks take turns with
 * the places for notices, so that the backlog of one does not delay the others; if there is only one
 * place, the oldest notice gets it. No notice is returned unless `withNotices` is set.
 */
async function findDueDeliveries(db: D1Database, now: number, limit: number, withNotices: boolean): Promise<DueDeliveryRow[]> {
  // Other events have no `turn` in their ORDER BY: SQLite then reads them in index order and stops at the
  // limit, instead of reading and sorting everything that is due.
  const due = (types: string, max: string, turn: string, order: string) => `SELECT * FROM (
    SELECT d.*, w.url, w.secret_encrypted, w.previous_secret_encrypted,
           w.previous_secret_expires_at, w.is_active AS webhook_is_active,
           ${turn} AS turn
    FROM webhook_deliveries d
    JOIN webhooks w ON w.id = d.webhook_id
    WHERE d.status = 'pending' AND d.next_attempt_at <= ?1 AND d.event_type ${types}
    ORDER BY ${order}d.next_attempt_at ASC, d.id ASC
    LIMIT ${max}
  )`;
  const { results } = await db.prepare(`
    ${due("<> 'email.received'", '?2', '0', '')}
    UNION ALL
    ${due("= 'email.received'", '?3', 'ROW_NUMBER() OVER (PARTITION BY d.webhook_id ORDER BY d.next_attempt_at, d.id)', 'turn ASC, ')}
    ORDER BY turn ASC, next_attempt_at ASC, id ASC
  `).bind(now, limit, withNotices ? MAX_RECEIVED_NOTICES_PER_RUN : 0).all<DueDeliveryRow>();
  const isNotice = (row: DueDeliveryRow) => row.event_type === 'email.received';
  const others = results.filter(row => !isNotice(row));
  const notices = results.filter(isNotice).slice(0, Math.max(1, limit - others.length));
  return [...others.slice(0, limit - notices.length), ...notices];
}

/** Fail and empty every waiting notice for received mail, so that none is sent after a later switch-on. */
async function failWaitingNotices(db: D1Database, now: number): Promise<void> {
  // `+status` and `created_at > 0` make SQLite use the index that holds received-mail rows only. By
  // status it would read every waiting event in each run.
  try {
    await db.prepare(`
      UPDATE webhook_deliveries
      SET status = 'failed', last_error = 'Received mail is switched off', payload_json = '', updated_at = ?1
      WHERE event_type = 'email.received' AND +status = 'pending' AND created_at > 0
    `).bind(now).run();
  } catch {
    // Tried again in the next run; other events still go out.
    console.error('Waiting received-mail notices could not be marked as failed');
  }
}

/**
 * Dispatch due pending webhook deliveries (bounded work per run).
 * Safe to invoke concurrently from `ctx.waitUntil` and `scheduled`: each row is
 * leased atomically before sending.
 */
export async function dispatchDueWebhookDeliveries(env: Env, budget: RunBudget = httpBudget()): Promise<number> {
  if (budget.webhookCalls <= 0) return 0;
  const now = Date.now();
  const withNotices = receivedMailEnabled(env);
  if (!withNotices) await failWaitingNotices(env.DB, now);
  let due: DueDeliveryRow[];
  try {
    due = await findDueDeliveries(env.DB, now, budget.webhookCalls, withNotices);
  } catch (err) {
    console.error('Failed to scan due webhook deliveries:', err);
    return 0;
  }

  let processed = 0;
  for (const row of due) {
    // Taken before the first await, because another dispatcher may share this budget.
    if (budget.webhookCalls <= 0) break;
    budget.webhookCalls--;
    const leaseNow = Date.now();
    const leaseUntil = leaseNow + DELIVERY_LEASE_MS;
    const claimed = await env.DB.prepare(`
      UPDATE webhook_deliveries
      SET next_attempt_at = ?1, updated_at = ?2
      WHERE id = ?3 AND status = 'pending' AND next_attempt_at = ?4
    `).bind(leaseUntil, leaseNow, row.id, row.next_attempt_at).run();
    if (!claimed.meta?.changes) {
      budget.webhookCalls++;
      continue;
    }

    processed++;

    if (row.webhook_is_active !== 1) {
      await env.DB.prepare(`
        UPDATE webhook_deliveries
        SET status = 'failed', last_error = 'Webhook disabled', updated_at = ?1
        WHERE id = ?2 AND ${NOT_FINISHED_NOTICE}
      `).bind(Date.now(), row.id).run();
      continue;
    }

    let secrets: string[];
    try {
      secrets = await decryptWebhookSecrets(row, env, leaseNow);
    } catch (err: any) {
      const doneAt = Date.now();
      const newAttempts = row.attempts + 1;
      const isFinal = newAttempts >= MAX_ATTEMPTS;
      const nextAt = isFinal ? doneAt : doneAt + retryDelayMs(row.attempts, env);
      await env.DB.prepare(`
        UPDATE webhook_deliveries
        SET status = ?1, attempts = ?2, next_attempt_at = ?3, last_status = NULL, last_error = ?4, updated_at = ?5
        WHERE id = ?6 AND ${NOT_FINISHED_NOTICE}
      `).bind(isFinal ? 'failed' : 'pending', newAttempts, nextAt, err?.message || 'Secret decryption failed', doneAt, row.id).run();
      continue;
    }

    const result = await deliverOnce(row.url, secrets, row.event_id, row.payload_json, env);
    const doneAt = Date.now();

    if (result.delivered) {
      // Notices for received mail are not kept once they have arrived.
      await env.DB.prepare(`
        UPDATE webhook_deliveries
        SET status = 'delivered', attempts = attempts + 1, last_status = ?1, last_error = NULL, updated_at = ?2,
            payload_json = CASE WHEN event_type = 'email.received' THEN '' ELSE payload_json END
        WHERE id = ?3
      `).bind(result.status, doneAt, row.id).run();
      await env.DB.prepare(
        'UPDATE webhooks SET last_success_at = ?1, updated_at = ?1 WHERE id = ?2'
      ).bind(doneAt, row.webhook_id).run();
    } else {
      const newAttempts = row.attempts + 1;
      const isFinal = newAttempts >= MAX_ATTEMPTS;
      const nextAt = isFinal ? doneAt : doneAt + retryDelayMs(row.attempts, env);
      await env.DB.prepare(`
        UPDATE webhook_deliveries
        SET status = ?1, attempts = ?2, next_attempt_at = ?3, last_status = ?4, last_error = ?5, updated_at = ?6
        WHERE id = ?7 AND ${NOT_FINISHED_NOTICE}
      `).bind(
        isFinal ? 'failed' : 'pending',
        newAttempts,
        nextAt,
        result.status,
        result.error,
        doneAt,
        row.id
      ).run();
      await env.DB.prepare(
        'UPDATE webhooks SET last_failure_at = ?1, updated_at = ?1 WHERE id = ?2'
      ).bind(doneAt, row.webhook_id).run();
    }
  }

  return processed;
}

/**
 * Delete notices for received mail that are older than 7 days, whatever their status. Rows of other
 * event types are kept. Bounded per run; the cron calls this every minute.
 */
export async function deleteOldReceivedMailNotices(env: Env): Promise<void> {
  await env.DB.prepare(`
    DELETE FROM webhook_deliveries WHERE id IN (
      SELECT id FROM webhook_deliveries
      WHERE event_type = 'email.received' AND created_at < ?1
      ORDER BY created_at LIMIT ?2
    )
  `).bind(Date.now() - RECEIVED_NOTICE_MAX_AGE_MS, RECEIVED_NOTICE_CLEANUP_BATCH).run();
}

// ── Admin endpoints (/api/webhooks*, admin session only) ───────────────────

type RouteResult = { status: number; body: Record<string, unknown> };

export async function readJsonObject(request: Request): Promise<Record<string, any>> {
  const body: unknown = await request.json();
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new WebhookInputError('JSON body must be an object');
  }
  return body as Record<string, any>;
}

/**
 * Handle /api/webhooks and /api/webhooks/{id}[/rotate-secret|/test|/deliveries].
 * Returns null when the request does not match these routes.
 * The caller must verify admin session before invoking.
 */
export async function handleWebhookAdminRoute(
  request: Request,
  url: URL,
  env: Env
): Promise<RouteResult | null> {
  const pathname = url.pathname;
  const isCollection = pathname === '/api/webhooks';
  const idMatch = pathname.match(/^\/api\/webhooks\/([^/]+)$/);
  const actionMatch = pathname.match(/^\/api\/webhooks\/([^/]+)\/(rotate-secret|test|deliveries)$/);

  if (!isCollection && !idMatch && !actionMatch) return null;

  try {
    // GET /api/webhooks
    if (isCollection && request.method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM webhooks ORDER BY created_at DESC, id ASC').all<WebhookRow>();
      return { status: 200, body: { webhooks: (rows.results || []).map(toWebhook) } };
    }

    // POST /api/webhooks
    if (isCollection && request.method === 'POST') {
      const body = await readJsonObject(request);
      const validUrl = validateWebhookUrl(body.url, env);
      const events = validateEventsInput(body.events, true);
      const apiKeyId = await validateApiKeyIdInput(body.api_key_id, env.DB);
      const description = validateDescriptionInput(body.description);

      const keys = credentialKeys(env);
      if (!keys.encryptionKey) {
        throw new ConfigError('ENCRYPTION_KEY is required to create webhooks (generate one with: openssl rand -hex 32)');
      }

      const secret = generateWebhookSecret();
      const secretEncrypted = await encryptCredentials({ secret }, keys);
      const now = Date.now();

      let id = '';
      for (let attempt = 0; attempt < 5 && !id; attempt++) {
        const candidate = `wh_${randomHex(8)}`;
        const res = await env.DB.prepare(`
          INSERT INTO webhooks (
            id, url, secret_encrypted, events_json, api_key_id, description,
            is_active, created_at, updated_at
          )
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)
          ON CONFLICT(id) DO NOTHING
          RETURNING id
        `).bind(candidate, validUrl, secretEncrypted, JSON.stringify(events), apiKeyId, description, now)
          .first<{ id: string }>();
        if (res) id = res.id;
      }
      if (!id) throw new Error('Could not allocate a webhook id');

      const row = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ?1').bind(id).first<WebhookRow>();
      return { status: 201, body: { webhook: toWebhook(row!), secret } };
    }

    // PATCH or DELETE /api/webhooks/{id}
    if (idMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const id = idMatch[1];
      const existing = WEBHOOK_ID_RE.test(id)
        ? await env.DB.prepare('SELECT * FROM webhooks WHERE id = ?1').bind(id).first<WebhookRow>()
        : null;
      if (!existing) return { status: 404, body: { error: 'Webhook not found', code: 'not_found' } };

      if (request.method === 'DELETE') {
        await env.DB.batch([
          env.DB.prepare('DELETE FROM inbound_addresses WHERE webhook_id = ?1').bind(id),
          env.DB.prepare('DELETE FROM webhook_deliveries WHERE webhook_id = ?1').bind(id),
          env.DB.prepare('DELETE FROM webhooks WHERE id = ?1').bind(id),
        ]);
        return { status: 200, body: { success: true } };
      }

      const body = await readJsonObject(request);
      const nextUrl = body.url !== undefined ? validateWebhookUrl(body.url, env) : existing.url;
      const nextEventsJson = body.events !== undefined
        ? JSON.stringify(validateEventsInput(body.events, false))
        : existing.events_json;
      const nextApiKeyId = body.api_key_id !== undefined
        ? await validateApiKeyIdInput(body.api_key_id, env.DB)
        : existing.api_key_id;
      const nextDescription = body.description !== undefined
        ? validateDescriptionInput(body.description)
        : existing.description;
      let nextActive = existing.is_active;
      if (body.is_active !== undefined) {
        if (typeof body.is_active !== 'boolean') {
          throw new WebhookInputError('"is_active" must be a boolean');
        }
        nextActive = body.is_active ? 1 : 0;
      }

      await env.DB.prepare(`
        UPDATE webhooks
        SET url = ?1, events_json = ?2, api_key_id = ?3, description = ?4, is_active = ?5, updated_at = ?6
        WHERE id = ?7
      `).bind(nextUrl, nextEventsJson, nextApiKeyId, nextDescription, nextActive, Date.now(), id).run();

      const updated = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ?1').bind(id).first<WebhookRow>();
      return { status: 200, body: { webhook: toWebhook(updated!) } };
    }

    // Sub-actions on /api/webhooks/{id}/*
    if (actionMatch) {
      const id = actionMatch[1];
      const action = actionMatch[2];
      const existing = WEBHOOK_ID_RE.test(id)
        ? await env.DB.prepare('SELECT * FROM webhooks WHERE id = ?1').bind(id).first<WebhookRow>()
        : null;
      if (!existing) return { status: 404, body: { error: 'Webhook not found', code: 'not_found' } };

      if (action === 'rotate-secret' && request.method === 'POST') {
        const keys = credentialKeys(env);
        if (!keys.encryptionKey) {
          throw new ConfigError('ENCRYPTION_KEY is required to rotate webhook secrets');
        }
        const secret = generateWebhookSecret();
        const secretEncrypted = await encryptCredentials({ secret }, keys);
        const now = Date.now();
        const expiresAt = now + ROTATION_GRACE_MS;

        await env.DB.prepare(`
          UPDATE webhooks
          SET previous_secret_encrypted = secret_encrypted,
              previous_secret_expires_at = ?1,
              secret_encrypted = ?2,
              updated_at = ?3
          WHERE id = ?4
        `).bind(expiresAt, secretEncrypted, now, id).run();

        const updated = await env.DB.prepare('SELECT * FROM webhooks WHERE id = ?1').bind(id).first<WebhookRow>();
        return { status: 200, body: { webhook: toWebhook(updated!), secret } };
      }

      if (action === 'test' && request.method === 'POST') {
        const now = Date.now();
        const eventId = `evt_${randomHex(16)}`;
        const payload = {
          id: eventId,
          type: 'webhook.test',
          created_at: now,
          data: { message: 'test' },
        };
        const rawBody = JSON.stringify(payload);
        const secrets = await decryptWebhookSecrets(existing, env, now);
        const result = await deliverOnce(existing.url, secrets, eventId, rawBody, env);
        const doneAt = Date.now();

        await env.DB.prepare(`
          INSERT INTO webhook_deliveries (
            webhook_id, event_id, event_type, payload_json, status,
            attempts, next_attempt_at, last_status, last_error, created_at, updated_at
          )
          VALUES (?1, ?2, 'webhook.test', ?3, ?4, 1, ?5, ?6, ?7, ?5, ?8)
        `).bind(
          existing.id,
          eventId,
          rawBody,
          result.delivered ? 'delivered' : 'failed',
          now,
          result.status,
          result.error,
          doneAt
        ).run();

        if (result.delivered) {
          await env.DB.prepare('UPDATE webhooks SET last_success_at = ?1, updated_at = ?1 WHERE id = ?2')
            .bind(doneAt, existing.id).run();
        } else {
          await env.DB.prepare('UPDATE webhooks SET last_failure_at = ?1, updated_at = ?1 WHERE id = ?2')
            .bind(doneAt, existing.id).run();
        }

        return {
          status: 200,
          body: {
            delivered: result.delivered,
            status: result.status,
            error: result.error,
          },
        };
      }

      if (action === 'deliveries' && request.method === 'GET') {
        const limitParam = url.searchParams.get('limit');
        const parsedLimit = limitParam ? parseInt(limitParam, 10) : 50;
        const limit = Number.isSafeInteger(parsedLimit) ? Math.min(200, Math.max(1, parsedLimit)) : 50;
        const rows = await env.DB.prepare(`
          SELECT * FROM webhook_deliveries
          WHERE webhook_id = ?1
          ORDER BY created_at DESC, id DESC
          LIMIT ?2
        `).bind(id, limit).all<WebhookDeliveryRow>();
        return { status: 200, body: { deliveries: (rows.results || []).map(toDelivery) } };
      }
    }
  } catch (err: any) {
    if (err instanceof WebhookUrlError) {
      return { status: 400, body: { error: err.message, code: 'invalid_webhook_url' } };
    }
    if (err instanceof WebhookInputError) {
      return { status: 400, body: { error: err.message, code: 'validation_error' } };
    }
    if (err instanceof SyntaxError) {
      return { status: 400, body: { error: 'Invalid JSON body', code: 'invalid_json' } };
    }
    if (err instanceof ConfigError) {
      console.error(`${request.method} ${pathname}: configuration error:`, err.message);
      return { status: 500, body: { error: 'Server misconfiguration', code: 'server_misconfigured', reason: err.message } };
    }
    console.error(`${request.method} ${pathname} failed:`, err);
    return { status: 500, body: { error: 'Internal server error', code: 'internal_error' } };
  }

  return null;
}
