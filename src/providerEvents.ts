/**
 * Inbound provider bounce / complaint / delivery events (contract U4 §4.5).
 *
 * Route: POST /api/provider-events/{provider_id}
 * Authenticated by each provider's own signature scheme (no API key).
 */
import type { Env, EmailRow } from './queue';
import {
  credentialKeys,
  decryptCredentials,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqual,
} from './crypto';
import { getProviderById, type ProviderRecord } from './providers';
import {
  emitEmailWebhook,
  dispatchDueWebhookDeliveries,
  type WebhookEventType,
  type WebhookEmailEventDetail,
} from './webhooks';
import { queueReceivedMailNotices, receivedMailEnabled } from './inboundMail';
import {
  extractClientIp,
  hitRateLimit,
  undoRateLimitHit,
  retryAfterSeconds,
  type RateLimitHit,
} from './ratelimit';

const MAX_INBOUND_BODY_BYTES = 1024 * 1024; // 1 MB
const MAX_RAW_EVENT_BYTES = 4096;
const TIMESTAMP_TOLERANCE_SEC = 300; // 5 minutes
// Failed inbound webhook auth / unknown-provider attempts per client IP per window before 429.
const PROVIDER_EVENTS_MAX_FAILED_ATTEMPTS = 20;
const PROVIDER_EVENTS_WINDOW_MS = 15 * 60 * 1000;

interface NormalizedProviderEvent {
  type: 'bounced' | 'complained' | 'delivered';
  kind?: 'hard' | 'soft' | 'unknown';
  recipient: string | null;
  reason: string | null;
  providerEvent: string;
  providerEventId: string | null;
  occurredAt: number;
  providerMessageId: string | null;
  unsentEmailId: number | null;
  rawJson: string;
  /** Resend only: what happened, to whom and when, without the per-delivery svix-id. */
  content?: string;
}

type RouteResult = { status: number; body: Record<string, unknown>; headers?: Record<string, string> };

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function parsePositiveInt(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  const str = String(val).trim();
  if (!/^\d+$/.test(str)) return null;
  const n = Number(str);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function trimToMaxBytes(str: string, maxBytes: number): string {
  const enc = new TextEncoder();
  if (enc.encode(str).byteLength <= maxBytes) return str;
  // Slice conservatively by code units until within byte limit
  let out = str.slice(0, maxBytes);
  while (enc.encode(out).byteLength > maxBytes && out.length > 0) {
    out = out.slice(0, Math.max(0, out.length - 64));
  }
  return out;
}

function parseTimestampSec(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const ts = Number(trimmed);
  if (!Number.isSafeInteger(ts)) return null;
  return ts;
}

function isWithinTolerance(tsSec: number): boolean {
  const nowSec = Math.floor(Date.now() / 1000);
  return Math.abs(nowSec - tsSec) <= TIMESTAMP_TOLERANCE_SEC;
}

// ── Per-provider signature verification ────────────────────────────────────

/** Resend (Svix): HMAC-SHA256 with base64-decoded secret (after stripping `whsec_`). */
async function verifyResendSvix(request: Request, rawBody: string, creds: Record<string, any>): Promise<boolean> {
  const secretRaw = typeof creds.webhook_secret === 'string' ? creds.webhook_secret.trim() : '';
  if (!secretRaw) return false;

  const svixId = request.headers.get('svix-id') || '';
  const svixTimestamp = request.headers.get('svix-timestamp') || '';
  const svixSignature = request.headers.get('svix-signature') || '';
  if (!svixId || !svixTimestamp || !svixSignature) return false;

  const tsSec = parseTimestampSec(svixTimestamp);
  if (tsSec === null || !isWithinTolerance(tsSec)) return false;

  const b64Key = secretRaw.startsWith('whsec_') ? secretRaw.slice(6) : secretRaw;
  let keyBytes: Uint8Array<ArrayBuffer>;
  try {
    keyBytes = base64ToBytes(b64Key);
  } catch {
    return false;
  }
  if (keyBytes.length === 0) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signed = `${svixId}.${svixTimestamp}.${rawBody}`;
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signed));
  const expectedB64 = bytesToBase64(new Uint8Array(sigBuf));

  const tokens = svixSignature.trim().split(/\s+/);
  for (const token of tokens) {
    const comma = token.indexOf(',');
    if (comma === -1) continue;
    const version = token.slice(0, comma);
    const sig = token.slice(comma + 1);
    if (version === 'v1' && timingSafeEqual(sig, expectedB64)) {
      return true;
    }
  }
  return false;
}

/**
 * Convert an ASN.1 DER-encoded ECDSA signature `(SEQUENCE { INTEGER r, INTEGER s })`
 * to a 64-byte IEEE P1363 raw `r || s` signature for WebCrypto P-256 verification.
 * Returns null if not valid DER.
 */
function derToP1363P256(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der.length < 8 || der[0] !== 0x30) return null;
  let offset = 1;
  let seqLen = der[offset++];
  if (seqLen & 0x80) {
    const lenBytes = seqLen & 0x7f;
    if (lenBytes === 0 || lenBytes > 2 || offset + lenBytes > der.length) return null;
    seqLen = 0;
    for (let i = 0; i < lenBytes; i++) seqLen = (seqLen << 8) | der[offset++];
  }
  if (offset + seqLen !== der.length) return null;

  function readInt(): Uint8Array | null {
    if (offset + 2 > der.length || der[offset++] !== 0x02) return null;
    const len = der[offset++];
    if (len === 0 || offset + len > der.length) return null;
    let slice = der.subarray(offset, offset + len);
    offset += len;
    while (slice.length > 1 && slice[0] === 0x00) slice = slice.subarray(1);
    if (slice.length > 32) return null;
    const out = new Uint8Array(32);
    out.set(slice, 32 - slice.length);
    return out;
  }

  const r = readInt();
  const s = readInt();
  if (!r || !s || offset !== der.length) return null;
  const raw = new Uint8Array(new ArrayBuffer(64));
  raw.set(r, 0);
  raw.set(s, 32);
  return raw;
}

/** SendGrid: ECDSA P-256 SHA-256 over `timestamp + rawBody`. */
async function verifySendGridEcdsa(request: Request, rawBody: string, creds: Record<string, any>): Promise<boolean> {
  const pubKeyRaw = typeof creds.webhook_public_key === 'string' ? creds.webhook_public_key.trim() : '';
  if (!pubKeyRaw) return false;

  const sigHeader = request.headers.get('X-Twilio-Email-Event-Webhook-Signature') || '';
  const tsHeader = request.headers.get('X-Twilio-Email-Event-Webhook-Timestamp') || '';
  if (!sigHeader || !tsHeader) return false;

  const tsSec = parseTimestampSec(tsHeader);
  if (tsSec === null || !isWithinTolerance(tsSec)) return false;

  const strippedPem = pubKeyRaw
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');

  let spkiBytes: Uint8Array<ArrayBuffer>;
  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    spkiBytes = base64ToBytes(strippedPem);
    sigBytes = base64ToBytes(sigHeader);
  } catch {
    return false;
  }

  // SendGrid sends ASN.1 DER; WebCrypto expects 64-byte IEEE P1363. Accept either.
  const p1363 = sigBytes.length === 64 ? sigBytes : derToP1363P256(sigBytes);
  if (!p1363) return false;

  try {
    const pubKey = await crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    const data = new TextEncoder().encode(`${tsHeader}${rawBody}`);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, p1363, data);
  } catch {
    return false;
  }
}

/** Mailgun: HMAC-SHA256 hex of `signature.timestamp + signature.token`. */
async function verifyMailgunHmac(parsedBody: any, creds: Record<string, any>): Promise<boolean> {
  const signingKey = typeof creds.webhook_signing_key === 'string' ? creds.webhook_signing_key.trim() : '';
  if (!signingKey) return false;

  const sigObj = parsedBody?.signature;
  if (!sigObj || typeof sigObj !== 'object') return false;

  const timestamp = typeof sigObj.timestamp === 'string' || typeof sigObj.timestamp === 'number'
    ? String(sigObj.timestamp)
    : '';
  const token = typeof sigObj.token === 'string' ? sigObj.token : '';
  const signature = typeof sigObj.signature === 'string' ? sigObj.signature.trim().toLowerCase() : '';
  if (!timestamp || !token.trim() || !/^[a-f0-9]{64}$/.test(signature)) return false;

  const tsSec = parseTimestampSec(timestamp);
  if (tsSec === null || !isWithinTolerance(tsSec)) return false;

  const expected = await hmacSha256Hex(signingKey, `${timestamp}${token}`);
  return timingSafeEqual(signature, expected.toLowerCase());
}

/** Postmark: HTTP Basic auth with constant-time compare. */
function verifyPostmarkBasic(request: Request, creds: Record<string, any>): boolean {
  const expectedUser = typeof creds.webhook_username === 'string' ? creds.webhook_username : '';
  const expectedPass = typeof creds.webhook_password === 'string' ? creds.webhook_password : '';
  if (!expectedUser || !expectedPass) return false;

  const auth = request.headers.get('Authorization') || '';
  if (!auth.toLowerCase().startsWith('basic ')) return false;
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(base64ToBytes(auth.slice(6).trim()));
  } catch {
    return false;
  }
  const colon = decoded.indexOf(':');
  if (colon === -1) return false;
  const user = decoded.slice(0, colon);
  const pass = decoded.slice(colon + 1);
  // Always compare both so timing does not leak which half failed.
  const userOk = timingSafeEqual(user, expectedUser);
  const passOk = timingSafeEqual(pass, expectedPass);
  return userOk && passOk;
}

// ── Per-provider payload parsing ───────────────────────────────────────────

function parseResendEvents(payload: any, svixId: string): { received: number; events: NormalizedProviderEvent[] } {
  if (!payload || typeof payload !== 'object') return { received: 0, events: [] };
  const rawType = String(payload.type || '');
  const data = payload.data && typeof payload.data === 'object' ? payload.data : {};

  let type: NormalizedProviderEvent['type'] | null = null;
  let kind: NormalizedProviderEvent['kind'] | undefined;
  if (rawType === 'email.bounced') {
    type = 'bounced';
    const bType = String(data.bounce?.type || data.bounce_type || '').toLowerCase();
    kind = bType.includes('permanent') || bType.includes('hard')
      ? 'hard'
      : bType.includes('transient') || bType.includes('soft')
      ? 'soft'
      : 'unknown';
  } else if (rawType === 'email.complained') {
    type = 'complained';
  } else if (rawType === 'email.delivered') {
    type = 'delivered';
  }

  if (!type) return { received: 1, events: [] };

  let unsentId: number | null = null;
  if (Array.isArray(data.tags)) {
    const tag = data.tags.find((t: any) => t && t.name === 'unsent_email_id');
    unsentId = parsePositiveInt(tag?.value);
  } else if (data.tags && typeof data.tags === 'object') {
    unsentId = parsePositiveInt(data.tags.unsent_email_id);
  }

  const recipient = Array.isArray(data.to)
    ? (typeof data.to[0] === 'string' ? data.to[0] : null)
    : (typeof data.to === 'string' ? data.to : (typeof data.recipient === 'string' ? data.recipient : null));
  const reason = typeof data.bounce?.message === 'string'
    ? data.bounce.message
    : (typeof data.reason === 'string' ? data.reason : null);
  const occurredMs = Date.parse(payload.created_at || data.created_at || '');
  const providerMessageId = typeof data.email_id === 'string' && data.email_id.trim() ? data.email_id.trim() : null;
  const cleanSvixId = svixId.trim();
  const providerEventId = cleanSvixId ? `svix:${cleanSvixId}` : null;

  return {
    received: 1,
    events: [{
      type,
      kind,
      recipient,
      reason,
      providerEvent: rawType,
      providerEventId,
      occurredAt: Number.isFinite(occurredMs) ? occurredMs : Date.now(),
      providerMessageId,
      unsentEmailId: unsentId,
      rawJson: trimToMaxBytes(JSON.stringify(payload), MAX_RAW_EVENT_BYTES),
      // `to` holds the recipients this event is about, so keep the whole list: events for
      // different recipients of one email must stay separate.
      content: JSON.stringify([
        rawType, payload.created_at, data.email_id, data.to, data.bounce,
        data.created_at, data.recipient, data.reason, data.bounce_type,
      ]),
    }],
  };
}

function parseSendGridEvents(payload: any): { received: number; events: NormalizedProviderEvent[] } {
  const list = Array.isArray(payload) ? payload : (payload && typeof payload === 'object' ? [payload] : []);
  const events: NormalizedProviderEvent[] = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawType = String(item.event || '').toLowerCase();
    let type: NormalizedProviderEvent['type'] | null = null;
    let kind: NormalizedProviderEvent['kind'] | undefined;

    if (rawType === 'bounce' || rawType === 'dropped') {
      type = 'bounced';
      const sub = String(item.type || '').toLowerCase();
      kind = rawType === 'dropped' || sub === 'bounce' || sub === 'hard'
        ? 'hard'
        : sub === 'blocked' || sub === 'soft'
        ? 'soft'
        : 'unknown';
    } else if (rawType === 'spamreport') {
      type = 'complained';
    } else if (rawType === 'delivered') {
      type = 'delivered';
    }
    if (!type) continue;

    const providerMessageId = typeof item.sg_message_id === 'string' && item.sg_message_id.trim()
      ? item.sg_message_id.trim()
      : null;
    const unsentEmailId = parsePositiveInt(item.unsent_email_id ?? item.custom_args?.unsent_email_id);
    const occurredAt = typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
      ? Math.round(item.timestamp * 1000)
      : Date.now();
    const sgEventId = typeof item.sg_event_id === 'string' && item.sg_event_id.trim()
      ? `sg:${item.sg_event_id.trim()}`
      : `sg:${rawType}:${providerMessageId ?? unsentEmailId ?? ''}:${typeof item.email === 'string' ? item.email : ''}:${typeof item.timestamp === 'number' ? item.timestamp : ''}`;

    events.push({
      type,
      kind,
      recipient: typeof item.email === 'string' ? item.email : null,
      reason: typeof item.reason === 'string' ? item.reason : (typeof item.response === 'string' ? item.response : null),
      providerEvent: String(item.event || rawType),
      providerEventId: sgEventId,
      occurredAt,
      providerMessageId,
      unsentEmailId,
      rawJson: trimToMaxBytes(JSON.stringify(item), MAX_RAW_EVENT_BYTES),
    });
  }
  return { received: list.length, events };
}

function parseMailgunEvents(payload: any): { received: number; events: NormalizedProviderEvent[] } {
  const ev = payload?.['event-data'];
  if (!ev || typeof ev !== 'object') return { received: 0, events: [] };

  const rawType = String(ev.event || '').toLowerCase();
  let type: NormalizedProviderEvent['type'] | null = null;
  let kind: NormalizedProviderEvent['kind'] | undefined;

  if (rawType === 'failed' || rawType === 'bounced') {
    type = 'bounced';
    const sev = String(ev.severity || '').toLowerCase();
    kind = sev === 'permanent' ? 'hard' : sev === 'temporary' ? 'soft' : 'unknown';
  } else if (rawType === 'complained') {
    type = 'complained';
  } else if (rawType === 'delivered') {
    type = 'delivered';
  }

  if (!type) return { received: 1, events: [] };

  const msgId = ev.message?.headers?.['message-id'];
  const providerMessageId = typeof msgId === 'string' && msgId.trim() ? msgId.trim() : null;
  const unsentEmailId = parsePositiveInt(ev['user-variables']?.unsent_email_id);
  const deliveryStatus = ev['delivery-status'] && typeof ev['delivery-status'] === 'object' ? ev['delivery-status'] : {};
  const reason = typeof deliveryStatus.description === 'string' && deliveryStatus.description
    ? deliveryStatus.description
    : (typeof deliveryStatus.message === 'string' && deliveryStatus.message
      ? deliveryStatus.message
      : (typeof ev.reason === 'string' ? ev.reason : null));
  const occurredAt = typeof ev.timestamp === 'number' && Number.isFinite(ev.timestamp)
    ? Math.round(ev.timestamp * 1000)
    : Date.now();
  // Always deduplicate Mailgun webhooks on the HMAC-authenticated signature.token
  // rather than the unsigned event-data.id so a captured signature cannot be replayed
  // with mutated event-data.
  const mgToken = typeof payload?.signature?.token === 'string' ? payload.signature.token.trim() : '';
  const mgEventId = mgToken ? `mg:tok:${mgToken}` : null;

  return {
    received: 1,
    events: [{
      type,
      kind,
      recipient: typeof ev.recipient === 'string' ? ev.recipient : null,
      reason,
      providerEvent: String(ev.event || rawType),
      providerEventId: mgEventId,
      occurredAt,
      providerMessageId,
      unsentEmailId,
      rawJson: trimToMaxBytes(JSON.stringify(ev), MAX_RAW_EVENT_BYTES),
    }],
  };
}

function parsePostmarkEvents(payload: any): { received: number; events: NormalizedProviderEvent[] } {
  if (!payload || typeof payload !== 'object') return { received: 0, events: [] };
  const recordType = String(payload.RecordType || '');

  let type: NormalizedProviderEvent['type'] | null = null;
  let kind: NormalizedProviderEvent['kind'] | undefined;
  if (recordType === 'Bounce') {
    type = 'bounced';
    const bType = String(payload.Type || '').toLowerCase();
    kind = bType.includes('hard') ? 'hard' : (bType.includes('soft') || bType.includes('transient') ? 'soft' : 'unknown');
  } else if (recordType === 'SpamComplaint') {
    type = 'complained';
  } else if (recordType === 'Delivery') {
    type = 'delivered';
  }

  if (!type) return { received: 1, events: [] };

  const providerMessageId = typeof payload.MessageID === 'string' && payload.MessageID.trim()
    ? payload.MessageID.trim()
    : null;
  const unsentEmailId = parsePositiveInt(payload.Metadata?.unsent_email_id);
  const recipient = typeof payload.Email === 'string'
    ? payload.Email
    : (typeof payload.Recipient === 'string' ? payload.Recipient : null);
  const reason = typeof payload.Description === 'string' && payload.Description
    ? payload.Description
    : (typeof payload.Details === 'string' && payload.Details ? payload.Details : null);
  const rawTimestamp = String(payload.BouncedAt || payload.DeliveredAt || payload.ReceivedAt || '').trim();
  const occurredMs = Date.parse(rawTimestamp);
  const pmKeyId = payload.ID !== undefined && payload.ID !== null ? String(payload.ID).trim() : '';
  const providerEventId = `pm:${recordType}:${providerMessageId ?? unsentEmailId ?? ''}:${pmKeyId || rawTimestamp}:${recipient ?? ''}`;

  return {
    received: 1,
    events: [{
      type,
      kind,
      recipient,
      reason,
      providerEvent: recordType,
      providerEventId,
      occurredAt: Number.isFinite(occurredMs) ? occurredMs : Date.now(),
      providerMessageId,
      unsentEmailId,
      rawJson: trimToMaxBytes(JSON.stringify(payload), MAX_RAW_EVENT_BYTES),
    }],
  };
}

// ── Matching & persistence ─────────────────────────────────────────────────

async function findMatchingEmail(
  db: D1Database,
  provider: ProviderRecord,
  ev: NormalizedProviderEvent
): Promise<EmailRow | null> {
  // Only match emails actually delivered through this provider (SEC-01).
  // New sends record delivered_provider_id; fall back to provider_id / provider_used for pre-0010 rows.
  // provider_used is only a name, so it counts only while no other entry has the same name and type.
  const expectedProviderUsed = `${provider.name} (${provider.type})`;
  const providerScopeSql = `(
    delivered_provider_id = ?2
    OR (delivered_provider_id IS NULL AND provider_id = ?2 AND provider_used IS NOT NULL)
    OR (delivered_provider_id IS NULL AND provider_id IS NULL AND provider_used = ?3
        AND (SELECT COUNT(*) FROM providers WHERE name || ' (' || type || ')' = ?3) = 1)
  )`;

  if (ev.providerMessageId) {
    const candidates = new Set<string>([ev.providerMessageId]);
    if (provider.type === 'sendgrid') {
      const dotIdx = ev.providerMessageId.indexOf('.');
      if (dotIdx > 0) candidates.add(ev.providerMessageId.slice(0, dotIdx));
    } else if (provider.type === 'mailgun') {
      const stripped = ev.providerMessageId.replace(/^<|>$/g, '');
      candidates.add(stripped);
      candidates.add(`<${stripped}>`);
    }
    for (const candidate of candidates) {
      const row = await db.prepare(
        `SELECT * FROM emails WHERE provider_message_id = ?1 AND ${providerScopeSql} LIMIT 1`
      )
        .bind(candidate, provider.id, expectedProviderUsed)
        .first<EmailRow>();
      if (row) return row;
    }
  }

  if (ev.unsentEmailId !== null) {
    // The tag is a small sequential number that anyone sending from the account can set. For Resend,
    // whose message ids are exact, it must not override an id that belongs to another email.
    const row = await db.prepare(
      `SELECT * FROM emails WHERE id = ?1 AND ${providerScopeSql}
         AND (?4 IS NULL OR provider_message_id IS NULL)`
    )
      .bind(ev.unsentEmailId, provider.id, expectedProviderUsed, provider.type === 'resend' ? ev.providerMessageId : null)
      .first<EmailRow>();
    if (row) return row;
  }

  return null;
}

type EventEntry = Pick<ProviderRecord, 'id' | 'name' | 'type' | 'from_email' | 'events_from_provider_id'>;

/**
 * Find an email delivered through another Resend entry that an administrator linked to the
 * signing entry (events_from_provider_id), so one Resend webhook can serve several entries.
 *
 * Deliberately narrower than findMatchingEmail:
 * - only Resend's own message id matches. unsent_email_id is a small sequential number, and the
 *   pre-0010 fallbacks do not prove which entry sent the email;
 * - one hop: only entries that name the signer directly, never a link of a link;
 * - Resend only: its signature covers the whole body, and its webhooks belong to the account.
 */
async function findLinkedEmail(
  db: D1Database,
  signer: ProviderRecord,
  ev: NormalizedProviderEvent
): Promise<{ email: EmailRow; entry: EventEntry } | null> {
  if (signer.type !== 'resend' || !ev.providerMessageId) return null;
  const row = await db.prepare(
    `SELECT e.*, p.id AS entry_id, p.name AS entry_name, p.from_email AS entry_from_email
     FROM emails e JOIN providers p ON p.id = e.delivered_provider_id
     WHERE e.provider_message_id = ?1
       AND p.events_from_provider_id = ?2 AND p.type = 'resend' AND p.is_active = 1
     LIMIT 1`
  )
    .bind(ev.providerMessageId, signer.id)
    .first<EmailRow & { entry_id: string; entry_name: string; entry_from_email: string }>();
  return row && {
    email: row,
    entry: {
      id: row.entry_id,
      name: row.entry_name,
      type: 'resend',
      from_email: row.entry_from_email,
      events_from_provider_id: signer.id,
    },
  };
}

/**
 * Whether this Resend event is already stored on the email under another svix-id, around a change
 * of links: stored before the link existed (without a content_key, so compare the stored payload),
 * or stored while the entry was linked and arriving again after the link was removed.
 * For an entry that was never linked nothing can match, so it keeps deduplicating by svix-id only.
 */
async function isStoredAcrossLinkChange(
  db: D1Database,
  emailId: number,
  linked: boolean,
  ev: NormalizedProviderEvent,
  contentKey: string
): Promise<boolean> {
  const { results } = await db.prepare(
    `SELECT raw_json, content_key FROM email_events
     WHERE email_id = ?1 AND type = ?2 AND (content_key = ?3 OR (?4 = 1 AND content_key IS NULL))`
  )
    .bind(emailId, ev.type, contentKey, linked ? 1 : 0)
    .all<{ raw_json: string | null; content_key: string | null }>();
  return results.some((row) => {
    if (row.content_key) return true;
    try {
      return parseResendEvents(JSON.parse(row.raw_json || ''), '').events[0]?.content === ev.content;
    } catch {
      return false; // Payload was cut at MAX_RAW_EVENT_BYTES: cannot tell, so keep the event.
    }
  });
}

/**
 * The body text exactly as request.text() gives it, or null if it is over `maxBytes`.
 * Reads in chunks and stops at the limit, so a missing Content-Length cannot fill the memory.
 */
export async function readBodyUpTo(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null;
  if (!request.body) return '';

  const reader = (request.body as ReadableStream<Uint8Array>).getReader();
  // Copied into one growing buffer: a small chunk can be a view on a much larger one, so keeping the
  // chunks would hold far more memory than the bytes counted here.
  let bytes = new Uint8Array(Math.min(16384, maxBytes));
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const needed = total + value.byteLength;
    if (needed > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    if (needed > bytes.length) {
      const grown = new Uint8Array(Math.min(maxBytes, Math.max(bytes.length * 2, needed)));
      grown.set(bytes.subarray(0, total));
      bytes = grown;
    }
    bytes.set(value, total);
    total = needed;
  }

  // Only the received part, decoded by the runtime itself, so signatures are checked on the same
  // text as with request.text().
  return new Response(bytes.subarray(0, total)).text();
}

function invalidSignature(): RouteResult {
  return { status: 401, body: { error: 'Invalid webhook signature', code: 'invalid_signature' } };
}

/** Count a failed attempt for this IP; `refusal` is set above the limit or if the store is unavailable. */
async function countFailedAttempt(
  db: D1Database,
  bucket: string
): Promise<RateLimitHit | { refusal: RouteResult }> {
  let hit: RateLimitHit;
  try {
    hit = await hitRateLimit(db, bucket, PROVIDER_EVENTS_WINDOW_MS);
  } catch (e) {
    console.error('Provider-events rate limit unavailable:', e);
    return {
      refusal: { status: 503, body: { error: 'Service temporarily unavailable', code: 'rate_limit_unavailable' } },
    };
  }
  if (hit.count <= PROVIDER_EVENTS_MAX_FAILED_ATTEMPTS) return hit;
  return {
    refusal: {
      status: 429,
      body: { error: 'Too many failed webhook authentication attempts. Try again later.', code: 'rate_limited' },
      headers: { 'Retry-After': String(retryAfterSeconds(hit)) },
    },
  };
}

/** Check the provider's own signature or credentials. Never throws, so every failure is counted. */
async function verifyProviderRequest(
  request: Request,
  rawBody: string,
  parsedBody: any,
  provider: ProviderRecord,
  env: Env
): Promise<boolean> {
  if (provider.is_active !== 1) return false;
  try {
    const creds = await decryptCredentials(provider.credentials_json || '{}', credentialKeys(env));
    switch (provider.type) {
      case 'resend': return await verifyResendSvix(request, rawBody, creds);
      case 'sendgrid': return await verifySendGridEcdsa(request, rawBody, creds);
      case 'mailgun': return await verifyMailgunHmac(parsedBody, creds);
      case 'postmark': return verifyPostmarkBasic(request, creds);
      default: return false;
    }
  } catch {
    return false;
  }
}

/**
 * Handle POST /api/provider-events/{provider_id}.
 * Returns null if the path does not match.
 */
export async function handleProviderEventsRoute(
  request: Request,
  pathname: string,
  env: Env,
  ctx: ExecutionContext
): Promise<RouteResult | null> {
  const match = pathname.match(/^\/api\/provider-events\/([^/]+)$/);
  if (!match || request.method !== 'POST') return null;

  let providerId: string;
  try {
    providerId = decodeURIComponent(match[1]);
  } catch {
    return { status: 400, body: { error: 'Invalid provider ID encoding', code: 'bad_request' } };
  }

  // An oversized body is dropped with a 200: a retry would be just as large, and repeated failures can
  // make the provider disable the webhook. This comes before any lookup, so it says nothing about the entry.
  const rawBody = await readBodyUpTo(request, MAX_INBOUND_BODY_BYTES);
  if (rawBody === null) {
    console.warn('Provider event dropped: request body is over the size limit');
    return { status: 200, body: { received: 0 } };
  }

  // Unknown, inactive and SMTP entries, unreadable credentials and bad signatures all count as one failed
  // attempt and get the same reply, so callers cannot tell which entries exist.
  const provider = await getProviderById(env.DB, providerId);
  let parsedBody: any = null;
  if (provider?.type === 'mailgun') {
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      // Not JSON, so it has no signature: verification fails below.
    }
  }

  const rlBucket = `provider-events:${extractClientIp(request)}`;
  if (provider?.type === 'postmark') {
    // A password can be guessed, so count before checking it and take the hit back on success.
    const hit = await countFailedAttempt(env.DB, rlBucket);
    if ('refusal' in hit) return hit.refusal;
    if (!(await verifyProviderRequest(request, rawBody, parsedBody, provider, env))) return invalidSignature();
    try {
      await undoRateLimitHit(env.DB, rlBucket, hit);
    } catch (e) {
      console.error('Provider-events rate limit undo failed:', e);
    }
  } else if (!provider || !(await verifyProviderRequest(request, rawBody, parsedBody, provider, env))) {
    // Signatures cannot be guessed, so only failures are counted. Valid events are never refused
    // because of other traffic from the same IP, which all customers of a provider may share.
    const hit = await countFailedAttempt(env.DB, rlBucket);
    return 'refusal' in hit ? hit.refusal : invalidSignature();
  }

  if (parsedBody === null) {
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      return { status: 400, body: { error: 'Invalid JSON body', code: 'invalid_json' } };
    }
  }

  if (provider.type === 'resend' && parsedBody?.type === 'email.received') {
    if (!receivedMailEnabled(env)) return { status: 200, body: { received: 0 } };
    let queued: number;
    try {
      queued = await queueReceivedMailNotices(env, provider.id, parsedBody);
    } catch {
      // A lost notice means a lost mail, so make Resend send the event again. The error is not logged:
      // no part of a received mail may reach the log.
      console.error('Received-mail notice could not be stored; asked the provider to retry');
      return { status: 503, body: { error: 'Service temporarily unavailable', code: 'storage_unavailable' } };
    }
    if (queued > 0) ctx.waitUntil(dispatchDueWebhookDeliveries(env));
    // The same reply whether or not an address matched.
    return { status: 200, body: { received: 1 } };
  }

  const parsed =
    provider.type === 'resend' ? parseResendEvents(parsedBody, request.headers.get('svix-id') || '')
    : provider.type === 'sendgrid' ? parseSendGridEvents(parsedBody)
    : provider.type === 'mailgun' ? parseMailgunEvents(parsedBody)
    : parsePostmarkEvents(parsedBody);

  const now = Date.now();
  let enqueuedTotal = 0;

  for (const ev of parsed.events) {
    // `entry` is the one that delivered the email; it is recorded and reported whichever webhook signed.
    const own = await findMatchingEmail(env.DB, provider, ev);
    const match = own ? { email: own, entry: provider } : await findLinkedEmail(env.DB, provider, ev);
    if (!match) continue;
    const { email, entry } = match;

    // A linked entry can get one event through two webhooks, each with its own svix-id, so its
    // events are also deduplicated by content. Unlinked entries keep deduplicating by id only.
    const linked = Boolean(entry.events_from_provider_id);
    const eventKey = ev.content ? await sha256Hex(ev.content) : null;
    if (eventKey && await isStoredAcrossLinkChange(env.DB, email.id, linked, ev, eventKey)) continue;
    const contentKey = linked ? eventKey : null;

    const insertRes = await env.DB.prepare(`
      INSERT OR IGNORE INTO email_events (
        email_id, type, recipient, reason, provider_event,
        occurred_at, received_at, provider_id, raw_json, provider_event_id, content_key
      )
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
    `).bind(
      email.id,
      ev.type,
      ev.recipient,
      ev.reason,
      ev.providerEvent,
      ev.occurredAt,
      now,
      entry.id,
      ev.rawJson,
      ev.providerEventId,
      contentKey
    ).run();

    // Replay / duplicate delivery: return 200 without storing or forwarding again (SEC-03).
    // Both unique indexes are enforced by the insert itself, so simultaneous deliveries are safe.
    if ((insertRes.meta?.changes ?? 0) === 0) continue;

    const webhookType = `email.${ev.type}` as WebhookEventType;
    const eventDetail: WebhookEmailEventDetail =
      ev.type === 'bounced'
        ? {
            kind: ev.kind || 'unknown',
            recipient: ev.recipient,
            reason: ev.reason,
            provider_event: ev.providerEvent,
            occurred_at: ev.occurredAt,
          }
        : ev.type === 'complained'
        ? {
            recipient: ev.recipient,
            reason: ev.reason,
            provider_event: ev.providerEvent,
            occurred_at: ev.occurredAt,
          }
        : {
            recipient: ev.recipient,
            provider_event: ev.providerEvent,
            occurred_at: ev.occurredAt,
          };

    enqueuedTotal += await emitEmailWebhook(env, {
      type: webhookType,
      email,
      status: email.status,
      attempts: Math.max(1, email.attempts || 0),
      fromEmail: email.from_email || entry.from_email,
      provider: { id: entry.id, name: entry.name, type: entry.type },
      providerMessageId: email.provider_message_id || ev.providerMessageId,
      error: email.error ?? null,
      event: eventDetail,
    });
  }

  if (enqueuedTotal > 0) {
    ctx.waitUntil(dispatchDueWebhookDeliveries(env));
  }

  return { status: 200, body: { received: parsed.received } };
}
