/**
 * Verification of webhooks sent by Unsent (CONTRACT U4 section 4.2; sdk/SPEC.md section 9).
 *
 * Every delivery carries `Unsent-Webhook-Id`, `Unsent-Webhook-Timestamp` (unix seconds) and `Unsent-Signature`
 * (`v1=<hex>`, several separated by spaces while a secret is being rotated). The signature is
 * `HMAC-SHA256(secret, id + "." + timestamp + "." + rawBody)` in lowercase hex.
 *
 * Works anywhere Web Crypto does: Node 20+, Bun, Deno, Cloudflare Workers and browsers.
 */
import { constantTimeEqual, hmacSha256Hex } from './crypto';
import { UnsentError, UnsentValidationError, UnsentWebhookError } from './errors';
import { isObject, num, status as toStatus, str, strOrNull, stringRecord, toDate } from './mapping';
import type { EmailPriority, EmailStatus } from './types';

/** Receivers should reject deliveries whose timestamp is further than this from their clock. */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

const MAX_SIGNATURE_HEADER = 4096;
const MAX_SIGNATURES = 10;
const MAX_HEADER_ID = 200;
const MAX_HEADER_VALUES = 32;
const HEX64_RE = /^[0-9a-f]{64}$/;
const TIMESTAMP_RE = /^\d{1,15}$/;
const ID_RE = /^[\x21-\x7e]+$/;
const encoder = new TextEncoder();

// ---------------------------------------------------------------------------------------------------------------
// Event types

/** The provider event behind an `email.bounced` event. */
export interface WebhookBounceDetail {
  /** `hard` (permanent), `soft` (temporary) or `unknown`. */
  kind: 'hard' | 'soft' | 'unknown';
  recipient: string | null;
  reason: string | null;
  /** The provider's raw event type. */
  providerEvent: string | null;
  occurredAt: Date;
}

/** The provider event behind an `email.complained` event. */
export interface WebhookComplaintDetail {
  recipient: string | null;
  reason: string | null;
  providerEvent: string | null;
  occurredAt: Date;
}

/** The provider event behind an `email.delivered` event. */
export interface WebhookDeliveredDetail {
  recipient: string | null;
  providerEvent: string | null;
  occurredAt: Date;
}

/** `data` of every `email.*` event. Never contains bodies, attachments or credentials. */
export interface WebhookEmailData<Event = null> {
  emailId: number;
  status: EmailStatus;
  idempotencyKey: string | null;
  /** The labels set at send time. `{}` when none. */
  metadata: Record<string, string>;
  /** `root`, `key_...` or `null`. */
  apiKeyId: string | null;
  to: string[];
  from: string | null;
  subject: string;
  priority: EmailPriority;
  attempts: number;
  /** The provider that handled the email; `null` when none was used. */
  provider: { id: string | null; name: string; type: string } | null;
  providerMessageId: string | null;
  /** The failure summary of `email.failed`. */
  error: string | null;
  /** The provider event for bounces, complaints and deliveries; `null` for `email.sent` and `email.failed`. */
  event: Event;
}

interface Envelope<T extends string, D> {
  /** `evt_...`. The same on every retry of the same event: use it to de-duplicate. */
  id: string;
  type: T;
  createdAt: Date;
  data: D;
}

export type WebhookEmailSent = Envelope<'email.sent', WebhookEmailData<null>>;
/** A final failure (attempts exhausted, or a permanent error). Interim failures are not reported. */
export type WebhookEmailFailed = Envelope<'email.failed', WebhookEmailData<null>>;
export type WebhookEmailBounced = Envelope<'email.bounced', WebhookEmailData<WebhookBounceDetail>>;
export type WebhookEmailComplained = Envelope<'email.complained', WebhookEmailData<WebhookComplaintDetail>>;
export type WebhookEmailDelivered = Envelope<'email.delivered', WebhookEmailData<WebhookDeliveredDetail>>;
/** Sent by the "test" button of a webhook in the dashboard. */
export type WebhookTest = Envelope<'webhook.test', { message: string }>;
/** An event type this SDK version does not know. `rawType` is the type string as sent, `data` the unparsed payload. */
export interface WebhookUnknownEvent {
  id: string;
  type: 'unknown';
  rawType: string;
  createdAt: Date;
  data: Record<string, unknown>;
}

/** A verified, parsed Unsent webhook event. Narrow on `type`. */
export type UnsentWebhookEvent =
  | WebhookEmailSent
  | WebhookEmailFailed
  | WebhookEmailBounced
  | WebhookEmailComplained
  | WebhookEmailDelivered
  | WebhookTest
  | WebhookUnknownEvent;

export type UnsentWebhookEventType = Exclude<UnsentWebhookEvent['type'], 'unknown'>;

export interface VerifyWebhookOptions {
  /**
   * The **raw** request body, exactly as received (`await request.text()`, `await request.arrayBuffer()` or the
   * unparsed Buffer). Re-serialized JSON does not match the signature.
   */
  payload: string | Uint8Array | ArrayBuffer;
  /** The request headers: a `Headers` object or a plain object (any casing; arrays are joined). */
  headers: Headers | Record<string, string | string[] | undefined>;
  /** The webhook secret shown once when the webhook was created or rotated, e.g. `whsec_...`, used as is. */
  secret: string;
  /** Reject deliveries whose timestamp is further than this from `now`. Default 300. */
  toleranceSeconds?: number;
  /** Override the current time (epoch ms or a `Date`), for tests. */
  now?: number | Date;
}

// ---------------------------------------------------------------------------------------------------------------
// Verification

function headerValue(headers: unknown, name: string): string | undefined {
  if (!headers || typeof headers !== 'object') return undefined;
  const get = (headers as { get?: unknown }).get;
  if (typeof get === 'function') {
    const v: unknown = (get as (n: string) => unknown).call(headers, name);
    return typeof v === 'string' ? v : undefined;
  }
  const rec = headers as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key.toLowerCase() !== name) continue;
    const v = rec[key];
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) {
      const len = v.length;
      if (typeof len !== 'number' || !Number.isInteger(len) || len < 0 || len > MAX_HEADER_VALUES) return undefined;
      const parts: string[] = [];
      let total = 0;
      for (let i = 0; i < len; i++) {
        const item: unknown = v[i];
        if (typeof item !== 'string') return undefined;
        total += item.length + (i > 0 ? 1 : 0);
        if (total > MAX_SIGNATURE_HEADER) return undefined;
        parts.push(item);
      }
      return parts.join(' ');
    }
    return undefined;
  }
  return undefined;
}

function payloadBytes(payload: unknown): Uint8Array {
  if (typeof payload === 'string') return encoder.encode(payload);
  if (payload instanceof Uint8Array) return payload;
  if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
  throw new UnsentValidationError(
    'verifyWebhook: "payload" must be the raw request body as a string, Uint8Array or ArrayBuffer (not parsed JSON)',
    'validation_error',
  );
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/**
 * Check an Unsent webhook delivery and return the parsed event.
 *
 * ```ts
 * const event = await verifyWebhook({ payload: await request.text(), headers: request.headers, secret: env.UNSENT_WEBHOOK_SECRET });
 * if (event.type === 'email.bounced') console.log(event.data.event.recipient);
 * ```
 *
 * Throws {@link UnsentWebhookError} (`invalid_webhook_signature`, `webhook_timestamp_out_of_range`,
 * `invalid_webhook_payload`) when the delivery must be rejected, and `UnsentValidationError` when called wrongly.
 * De-duplicate on `event.id`: Unsent retries a delivery with the same id until you answer 2xx.
 */
export async function verifyWebhook(options: VerifyWebhookOptions): Promise<UnsentWebhookEvent> {
  try {
    return await verify(options);
  } catch (err) {
    if (err instanceof UnsentError) throw err;
    throw new UnsentValidationError('verifyWebhook: invalid argument', 'validation_error', err);
  }
}

async function verify(options: VerifyWebhookOptions): Promise<UnsentWebhookEvent> {
  if (!options || typeof options !== 'object') throw new UnsentValidationError('verifyWebhook() needs an options object');
  const o = {
    payload: options.payload as unknown,
    headers: options.headers as unknown,
    secret: options.secret as unknown,
    toleranceSeconds: options.toleranceSeconds as unknown,
    now: options.now as unknown,
  };
  if (typeof o.secret !== 'string' || !o.secret) throw new UnsentValidationError('verifyWebhook: "secret" must be a non-empty string');
  const tolerance = o.toleranceSeconds === undefined ? DEFAULT_WEBHOOK_TOLERANCE_SECONDS : o.toleranceSeconds;
  if (typeof tolerance !== 'number' || !Number.isFinite(tolerance) || tolerance < 0) {
    throw new UnsentValidationError('verifyWebhook: "toleranceSeconds" must be a non-negative number');
  }
  const nowMs = o.now === undefined ? Date.now() : o.now instanceof Date ? o.now.getTime() : o.now;
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) throw new UnsentValidationError('verifyWebhook: "now" must be epoch milliseconds or a Date');
  const body = payloadBytes(o.payload);

  const id = headerValue(o.headers, 'unsent-webhook-id');
  const timestamp = headerValue(o.headers, 'unsent-webhook-timestamp');
  const signature = headerValue(o.headers, 'unsent-signature');
  if (id === undefined || timestamp === undefined || signature === undefined) {
    throw new UnsentWebhookError('Missing Unsent-Webhook-Id, Unsent-Webhook-Timestamp or Unsent-Signature header');
  }
  if (!id || id.length > MAX_HEADER_ID || !ID_RE.test(id)) throw new UnsentWebhookError('Invalid Unsent-Webhook-Id header');
  const ts = timestamp.trim();
  if (!TIMESTAMP_RE.test(ts)) throw new UnsentWebhookError('Invalid Unsent-Webhook-Timestamp header');
  if (Math.abs(nowMs / 1000 - Number(ts)) > tolerance) {
    throw new UnsentWebhookError(
      `The webhook timestamp is outside the allowed ${tolerance} s tolerance (replayed delivery or a wrong clock)`,
      'webhook_timestamp_out_of_range',
    );
  }
  if (signature.length > MAX_SIGNATURE_HEADER) throw new UnsentWebhookError('Invalid Unsent-Signature header');
  const candidates: string[] = [];
  for (const token of signature.split(/[\s,]+/)) {
    if (!token.startsWith('v1=')) continue; // other versions (v2=...) are ignored
    const hex = token.slice(3).toLowerCase();
    if (HEX64_RE.test(hex) && candidates.length < MAX_SIGNATURES) candidates.push(hex);
  }
  if (candidates.length === 0) throw new UnsentWebhookError('Unsent-Signature has no valid v1 signature');

  const expected = await hmacSha256Hex(o.secret, concat(encoder.encode(`${id}.${ts}.`), body));
  let ok = false;
  for (const c of candidates) ok = constantTimeEqual(expected, c) || ok; // no early exit
  if (!ok) throw new UnsentWebhookError('The webhook signature does not match. Check the secret and that the body is the raw, unmodified request body');

  return parseEvent(new TextDecoder().decode(body));
}

// ---------------------------------------------------------------------------------------------------------------
// Payload mapping

const bad = (what: string) => new UnsentWebhookError(`The webhook payload is invalid: ${what}`, 'invalid_webhook_payload');

function emailData(d: Record<string, unknown>): WebhookEmailData<unknown> {
  const p = d.priority;
  const prov = d.provider;
  return {
    emailId: num(d.email_id),
    status: toStatus(d.status),
    idempotencyKey: strOrNull(d.idempotency_key),
    metadata: stringRecord(d.metadata),
    apiKeyId: strOrNull(d.api_key_id),
    to: Array.isArray(d.to) ? d.to.filter((x): x is string => typeof x === 'string') : [],
    from: strOrNull(d.from),
    subject: str(d.subject),
    priority: p === 'high' || p === 'bulk' ? p : 'normal',
    attempts: num(d.attempts),
    provider: isObject(prov) ? { id: strOrNull(prov.id), name: str(prov.name), type: str(prov.type) } : null,
    providerMessageId: strOrNull(d.provider_message_id),
    error: strOrNull(d.error),
    event: null,
  };
}

function eventObject(v: unknown): Record<string, unknown> {
  return isObject(v) ? v : {};
}

function parseEvent(text: string): UnsentWebhookEvent {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad('the body is not JSON');
  }
  if (!isObject(raw)) throw bad('the body is not an object');
  const id = typeof raw.id === 'string' ? raw.id : '';
  const type = typeof raw.type === 'string' ? raw.type : '';
  if (!id || !type) throw bad('"id" or "type" is missing');
  const createdAt = toDate(raw.created_at);
  const data = isObject(raw.data) ? raw.data : {};

  switch (type) {
    case 'email.sent':
    case 'email.failed':
      return { id, type, createdAt, data: emailData(data) as WebhookEmailData<null> };
    case 'email.bounced': {
      const e = eventObject(data.event);
      const kind = e.kind === 'hard' || e.kind === 'soft' ? e.kind : 'unknown';
      const event: WebhookBounceDetail = {
        kind,
        recipient: strOrNull(e.recipient),
        reason: strOrNull(e.reason),
        providerEvent: strOrNull(e.provider_event),
        occurredAt: toDate(e.occurred_at),
      };
      return { id, type, createdAt, data: { ...emailData(data), event } as WebhookEmailData<WebhookBounceDetail> };
    }
    case 'email.complained': {
      const e = eventObject(data.event);
      const event: WebhookComplaintDetail = {
        recipient: strOrNull(e.recipient),
        reason: strOrNull(e.reason),
        providerEvent: strOrNull(e.provider_event),
        occurredAt: toDate(e.occurred_at),
      };
      return { id, type, createdAt, data: { ...emailData(data), event } as WebhookEmailData<WebhookComplaintDetail> };
    }
    case 'email.delivered': {
      const e = eventObject(data.event);
      const event: WebhookDeliveredDetail = {
        recipient: strOrNull(e.recipient),
        providerEvent: strOrNull(e.provider_event),
        occurredAt: toDate(e.occurred_at),
      };
      return { id, type, createdAt, data: { ...emailData(data), event } as WebhookEmailData<WebhookDeliveredDetail> };
    }
    case 'webhook.test':
      return { id, type, createdAt, data: { message: str(data.message) } };
    default:
      return { id, type: 'unknown', rawType: type, createdAt, data };
  }
}
