/**
 * Notices for received mail (Resend `email.received`, migration 0012).
 *
 * Resend reports mail to any address of the domain. Only mail to an address that an administrator
 * listed in `inbound_addresses` raises a notice, through the `webhook_deliveries` outbox. The notice
 * says which mail and which listed addresses, never who sent it or who else got it. For all other
 * mail nothing is stored or logged.
 */
import type { Env } from './queue';
import { sha256Hex } from './crypto';
import { hitRateLimit, undoRateLimitHit, type RateLimitHit } from './ratelimit';
import { WebhookInputError, readJsonObject } from './webhooks';

/** Off unless RECEIVED_MAIL_ENABLED is exactly 'true'. */
export function receivedMailEnabled(env: Env): boolean {
  return env.RECEIVED_MAIL_ENABLED === 'true';
}

const MAX_SUBJECT_CHARS = 512;
/** The id becomes part of an HTTP header (Unsent-Webhook-Id). */
const RESEND_EMAIL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Anyone can send mail to a listed address, so notices per signing entry and day (UTC) are limited. */
const MAX_NOTICES_PER_PROVIDER_PER_DAY = 500;
/** Lower than the limit above, so that mail to one address cannot use up the notices of all others. */
const MAX_NOTICES_PER_ADDRESS_PER_DAY = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Every received mail loads the entry's rows, so their number is limited. */
const MAX_ADDRESSES_PER_PROVIDER = 50;
const MAX_ADDRESS_LENGTH = 254;
/** One plain ASCII address. `*` is left out because it would look like a wildcard, which does not exist here. */
const ADDRESS_RE = /^[a-z0-9!#$%&'+/=?^_`{|}~.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

interface MatchRow {
  id: number;
  address: string;
  webhook_id: string;
  forward_subject: number;
}

/** One hit in the daily limit `bucket`, kept so that it can be given back. */
interface CountedHit {
  bucket: string;
  hit: RateLimitHit;
}

/**
 * The bare address of `mail@example.com` or `Name <mail@example.com>` in lower case, or null.
 * A display name can itself contain an address, quoted or not, so only the last `<...>` at the very
 * end counts. ASCII only: lower-casing must not turn a look-alike character into a plain letter.
 */
function bareAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const address = (text.endsWith('>') ? text.slice(text.lastIndexOf('<') + 1, -1) : text).trim();
  return /^[\x21-\x7e]+$/.test(address) ? address.toLowerCase() : null;
}

/** Every address the event names as a recipient. */
function recipientsOf(data: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const field of ['to', 'cc', 'bcc', 'received_for']) {
    const value = data[field];
    for (const item of Array.isArray(value) ? value : [value]) {
      const address = bareAddress(item);
      if (address) out.add(address);
    }
  }
  return out;
}

/** Cut to 512 characters without leaving half of a surrogate pair at the end. */
function cutSubject(subject: string): string {
  if (subject.length <= MAX_SUBJECT_CHARS) return subject;
  const last = subject.charCodeAt(MAX_SUBJECT_CHARS - 1);
  return subject.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_SUBJECT_CHARS - 1 : MAX_SUBJECT_CHARS);
}

/**
 * Queue one notice per webhook for a verified `email.received` event and return how many were added.
 * Above the daily limits notices are dropped, because an error would make Resend repeat the event and
 * could disable the webhook. Throws if the notices could not be stored: the caller must then ask
 * Resend to send the event again.
 */
export async function queueReceivedMailNotices(env: Env, providerId: string, event: any): Promise<number> {
  const data = event.data;
  if (!data || typeof data !== 'object') return 0;

  // Rows whose webhook is missing or switched off are left out, like webhooks for other events.
  const { results: rows } = await env.DB.prepare(`
    SELECT a.id, a.address, a.webhook_id, a.forward_subject
    FROM inbound_addresses a JOIN webhooks w ON w.id = a.webhook_id
    WHERE a.provider_id = ?1 AND a.is_active = 1 AND w.is_active = 1
    ORDER BY a.address
  `).bind(providerId).all<MatchRow>();
  if (rows.length === 0) return 0;

  const recipients = recipientsOf(data);
  const byWebhook = new Map<string, MatchRow[]>();
  for (const row of rows) {
    if (recipients.has(row.address)) byWebhook.set(row.webhook_id, [...(byWebhook.get(row.webhook_id) || []), row]);
  }
  if (byWebhook.size === 0) return 0;

  if (typeof data.email_id !== 'string' || !RESEND_EMAIL_ID_RE.test(data.email_id)) {
    console.warn('Received-mail event dropped: missing or unusable email id');
    return 0;
  }

  const now = Date.now();
  const receivedAt = [data.created_at, event.created_at]
    .map(value => (typeof value === 'string' ? Date.parse(value) : NaN))
    .find(Number.isFinite) ?? now;

  /** What was counted for each notice in `inserts`, in the same order. */
  const counted: CountedHit[][] = [];
  // Give back what was counted for a notice that was not stored: only notices use up the limits.
  const giveBack = (unused: CountedHit[][]) =>
    Promise.all(unused.flat().map(({ bucket, hit }) => undoRateLimitHit(env.DB, bucket, hit).catch(() => {})));
  /** Count one notice. False above the limit, which is logged once a day, so that a flood does not fill the log. */
  const countNotice = async (hits: CountedHit[], bucket: string, limit: number, subject: string): Promise<boolean> => {
    const hit = await hitRateLimit(env.DB, bucket, DAY_MS);
    if (hit.count === limit + 1) console.warn(`Received-mail notices dropped: daily limit for ${subject} reached`);
    if (hit.count > limit) return false;
    hits.push({ bucket, hit });
    return true;
  };

  const inserts: D1PreparedStatement[] = [];
  for (const [webhookId, matched] of byWebhook) {
    const hits: CountedHit[] = [];
    counted.push(hits);
    let providerFull = false;
    try {
      // The addresses come first, so that a dropped notice does not count for the provider. One address
      // below its limit is enough. The bucket has the row id: no address may end up in `rate_limits`.
      for (const row of matched) {
        await countNotice(hits, `inbound-address:${row.id}`, MAX_NOTICES_PER_ADDRESS_PER_DAY, 'one address');
      }
      if (hits.length > 0) {
        providerFull = !await countNotice(hits, `inbound:${providerId}`, MAX_NOTICES_PER_PROVIDER_PER_DAY, 'this provider');
      }
    } catch (err) {
      await giveBack(counted);
      throw err;
    }
    if (hits.length === 0 || providerFull) {
      await giveBack([counted.pop()!]);
      if (providerFull) break;
      continue;
    }
    const addresses = matched.map(row => row.address).sort();
    const hash = (await sha256Hex(addresses.join('\n'))).slice(0, 12);
    const eventId = `rcv_${data.email_id}_${hash}`;
    const withSubject = matched.every(row => row.forward_subject === 1) && typeof data.subject === 'string';
    const payload = {
      id: eventId,
      type: 'email.received',
      created_at: now,
      data: {
        provider_email_id: data.email_id,
        addresses,
        received_at: receivedAt,
        ...(withSubject ? { subject: cutSubject(data.subject) } : {}),
      },
    };
    // The conflict target is the partial index on waiting notices, so only a repeat is skipped.
    inserts.push(env.DB.prepare(`
      INSERT INTO webhook_deliveries (
        webhook_id, event_id, event_type, payload_json, status,
        attempts, next_attempt_at, created_at, updated_at
      )
      VALUES (?1, ?2, 'email.received', ?3, 'pending', 0, ?4, ?4, ?4)
      ON CONFLICT(webhook_id, event_id) WHERE event_type = 'email.received' AND status = 'pending'
      DO NOTHING
    `).bind(webhookId, eventId, JSON.stringify(payload), now));
  }
  // One transaction: after a failure nothing is stored, and the repeated event adds all of them.
  if (inserts.length === 0) return 0;
  let stored: D1Result[];
  try {
    stored = await env.DB.batch(inserts);
  } catch (err) {
    await giveBack(counted);
    throw err;
  }
  const unused = counted.filter((_, i) => !stored[i].meta?.changes);
  await giveBack(unused);
  return counted.length - unused.length;
}

/**
 * Remove the listed addresses of a provider entry. Used in the same batch that deletes the entry,
 * changes its type or creates it: ids can be reused, and a new entry must not take over old rows.
 */
export function deleteInboundAddressesOf(db: D1Database, providerId: string): D1PreparedStatement {
  return db.prepare('DELETE FROM inbound_addresses WHERE provider_id = ?1').bind(providerId);
}

// ── Admin endpoints (/api/inbound-addresses*, admin session only) ──────────

interface InboundAddressRow extends MatchRow {
  provider_id: string;
  is_active: number;
  created_at: number;
  updated_at: number;
}

type RouteResult = { status: number; body: Record<string, unknown> };

const NOT_FOUND: RouteResult = { status: 404, body: { error: 'Inbound address not found', code: 'not_found' } };

function toInboundAddress(row: InboundAddressRow) {
  return { ...row, forward_subject: row.forward_subject === 1, is_active: row.is_active === 1 };
}

function conflict(error: string): RouteResult {
  return { status: 409, body: { error, code: 'conflict' } };
}

function booleanInput(value: unknown, field: string): number | null {
  if (value === undefined) return null;
  if (typeof value !== 'boolean') throw new WebhookInputError(`"${field}" must be a boolean`);
  return value ? 1 : 0;
}

/**
 * The checked fields of a request body as column values; null where the body does not change a field.
 * An unchanged provider or webhook is not checked again, so an existing row can always be edited.
 */
async function parseInput(body: Record<string, any>, db: D1Database, existing?: InboundAddressRow) {
  let address: string | null = null;
  if (body.address !== undefined) {
    address = String(body.address).includes('<') ? null : bareAddress(body.address);
    if (!address || address.length > MAX_ADDRESS_LENGTH || !ADDRESS_RE.test(address)) {
      throw new WebhookInputError('"address" must be one plain email address (ASCII, no display name, no wildcard)');
    }
  }
  const newProvider = body.provider_id !== undefined && body.provider_id !== existing?.provider_id;
  if (newProvider) {
    const found = typeof body.provider_id === 'string'
      ? await db.prepare("SELECT events_from_provider_id AS main FROM providers WHERE id = ?1 AND type = 'resend'")
        .bind(body.provider_id).first<{ main: string | null }>()
      : null;
    if (!found) throw new WebhookInputError('"provider_id" must be the ID of an existing Resend provider');
    if (found.main) {
      throw new WebhookInputError(
        `This provider accepts events from "${found.main}", so received mail arrives there. Use "${found.main}" as "provider_id"`
      );
    }
  }
  const newWebhook = body.webhook_id !== undefined && body.webhook_id !== existing?.webhook_id;
  if (newWebhook) {
    const found = typeof body.webhook_id === 'string'
      && await db.prepare('SELECT id FROM webhooks WHERE id = ?1').bind(body.webhook_id).first();
    if (!found) throw new WebhookInputError('"webhook_id" must be the ID of an existing webhook');
  }
  return {
    address,
    providerId: (newProvider ? body.provider_id : null) as string | null,
    webhookId: (newWebhook ? body.webhook_id : null) as string | null,
    forwardSubject: booleanInput(body.forward_subject, 'forward_subject'),
    isActive: booleanInput(body.is_active, 'is_active'),
  };
}

/** Why writing these values (null: not changed) would be refused, for the row `id` (0 for a new one). */
async function findConflict(db: D1Database, address: string | null, providerId: string | null, id: number): Promise<RouteResult | null> {
  const row = await db.prepare(`
    SELECT (SELECT COUNT(*) FROM inbound_addresses WHERE address = ?1 AND id <> ?3) AS taken,
           (SELECT COUNT(*) FROM inbound_addresses WHERE provider_id = ?2 AND id <> ?3) AS used
  `).bind(address, providerId, id).first<{ taken: number; used: number }>();
  if (row!.taken) return conflict('This address is already listed');
  if (row!.used >= MAX_ADDRESSES_PER_PROVIDER) {
    return conflict(`A provider can have at most ${MAX_ADDRESSES_PER_PROVIDER} inbound addresses`);
  }
  return null;
}

/**
 * Handle /api/inbound-addresses and /api/inbound-addresses/{id}.
 * Returns null when the request does not match these routes.
 * The caller must verify admin session before invoking.
 */
export async function handleInboundAddressAdminRoute(
  request: Request,
  pathname: string,
  env: Env
): Promise<RouteResult | null> {
  const isCollection = pathname === '/api/inbound-addresses';
  const idMatch = pathname.match(/^\/api\/inbound-addresses\/([^/]+)$/);
  const db = env.DB;

  try {
    if (isCollection && request.method === 'GET') {
      const { results } = await db.prepare('SELECT * FROM inbound_addresses ORDER BY address').all<InboundAddressRow>();
      return { status: 200, body: { inbound_addresses: results.map(toInboundAddress) } };
    }

    if (isCollection && request.method === 'POST') {
      const input = await parseInput(await readJsonObject(request), db);
      if (!input.address || !input.providerId || !input.webhookId) {
        throw new WebhookInputError('"address", "provider_id" and "webhook_id" are required');
      }
      const refused = await findConflict(db, input.address, input.providerId, 0);
      if (refused) return refused;
      // Checked again in the statement itself, so that a request running at the same time cannot
      // leave a row for a deleted entry or webhook, or exceed the limit.
      const row = await db.prepare(`
        INSERT INTO inbound_addresses (address, provider_id, webhook_id, forward_subject, is_active, created_at, updated_at)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6
        WHERE EXISTS (SELECT 1 FROM providers WHERE id = ?2 AND type = 'resend' AND events_from_provider_id IS NULL)
          AND EXISTS (SELECT 1 FROM webhooks WHERE id = ?3)
          AND (SELECT COUNT(*) FROM inbound_addresses WHERE provider_id = ?2) < ?7
        ON CONFLICT(address) DO NOTHING
        RETURNING *
      `).bind(
        input.address, input.providerId, input.webhookId, input.forwardSubject ?? 0, input.isActive ?? 1,
        Date.now(), MAX_ADDRESSES_PER_PROVIDER
      ).first<InboundAddressRow>();
      if (!row) return conflict('Something changed at the same time. Try again');
      return { status: 201, body: { inbound_address: toInboundAddress(row) } };
    }

    if (idMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const id = /^[1-9]\d{0,14}$/.test(idMatch[1]) ? Number(idMatch[1]) : 0;
      if (request.method === 'DELETE') {
        const res = await db.prepare('DELETE FROM inbound_addresses WHERE id = ?1').bind(id).run();
        return res.meta?.changes ? { status: 200, body: { success: true } } : NOT_FOUND;
      }

      const existing = await db.prepare('SELECT * FROM inbound_addresses WHERE id = ?1').bind(id).first<InboundAddressRow>();
      if (!existing) return NOT_FOUND;
      const input = await parseInput(await readJsonObject(request), db, existing);
      const refused = await findConflict(db, input.address, input.providerId, id);
      if (refused) return refused;
      // Only the fields in the request are written. OR IGNORE skips the row if the address was taken meanwhile.
      const row = await db.prepare(`
        UPDATE OR IGNORE inbound_addresses
        SET address = COALESCE(?1, address), provider_id = COALESCE(?2, provider_id),
            webhook_id = COALESCE(?3, webhook_id), forward_subject = COALESCE(?4, forward_subject),
            is_active = COALESCE(?5, is_active), updated_at = ?6
        WHERE id = ?7
          AND (?2 IS NULL OR EXISTS (
            SELECT 1 FROM providers WHERE id = ?2 AND type = 'resend' AND events_from_provider_id IS NULL
          ))
          AND (?3 IS NULL OR EXISTS (SELECT 1 FROM webhooks WHERE id = ?3))
          AND (?2 IS NULL OR (SELECT COUNT(*) FROM inbound_addresses o WHERE o.provider_id = ?2 AND o.id <> ?7) < ?8)
        RETURNING *
      `).bind(
        input.address, input.providerId, input.webhookId, input.forwardSubject, input.isActive,
        Date.now(), id, MAX_ADDRESSES_PER_PROVIDER
      ).first<InboundAddressRow>();
      if (!row) return conflict('Something changed at the same time. Try again');
      return { status: 200, body: { inbound_address: toInboundAddress(row) } };
    }
  } catch (err: any) {
    if (err instanceof WebhookInputError) {
      return { status: 400, body: { error: err.message, code: 'validation_error' } };
    }
    if (err instanceof SyntaxError) {
      return { status: 400, body: { error: 'Invalid JSON body', code: 'invalid_json' } };
    }
    console.error(`${request.method} ${pathname} failed:`, err);
    return { status: 500, body: { error: 'Internal server error', code: 'internal_error' } };
  }

  return null;
}
