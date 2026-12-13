/**
 * Managed API keys (contract U6).
 *
 * The env `API_KEY` (+ `API_SECRET`) stays the unrestricted "root" key. Managed keys live in
 * the `api_keys` table: Unsent stores a SHA-256 hash of the key (never the key itself) and the
 * key's HMAC signing secret encrypted with ENCRYPTION_KEY, in the same envelope as provider
 * credentials. The key and secret are shown once, when the key is created.
 */
import type { Env } from './queue';
import {
  ConfigError,
  credentialKeys,
  decryptCredentials,
  encryptCredentials,
  sha256Hex,
  timingSafeEqual,
} from './crypto';
import { isValidMailbox } from './validation';
import { getProviderById } from './providers';

export const ROOT_KEY_ID = 'root';
export const ROOT_KEY_LABEL = 'Environment key';

const MAX_LABEL_LENGTH = 100;
const MAX_ALLOWED_FROM = 50;
/** `last_used_at` is refreshed at most this often per key, to keep reads write-free most of the time. */
const LAST_USED_REFRESH_MS = 60_000;

const KEY_FORMAT_RE = /^unk_[0-9a-f]{40}$/;
const KEY_ID_RE = /^key_[0-9a-f]{8}$/;

/** Who is calling with an API key. Dashboard sessions have no identity (they are unrestricted admins). */
export interface CallerIdentity {
  /** 'root' for the env key, 'key_<8 hex>' for a managed key. */
  id: string;
  label: string;
  /** True for managed keys: they only see their own emails and no admin endpoints. */
  managed: boolean;
  /** Lowercase from addresses this key may send as; null = any active sender. Always null for root. */
  allowedFrom: string[] | null;
  /** True when this key is limited to an allowed_from list. */
  restricted: boolean;
  /** Encrypted HMAC secret of a managed key (decrypted on demand by `managedKeySecret`). */
  secretEncrypted?: string;
}

export interface ApiKey {
  id: string;
  label: string;
  key_prefix: string;
  allowed_from: string[] | null;
  is_active: boolean;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
}

interface ApiKeyRow {
  id: string;
  label: string;
  key_hash: string;
  key_prefix: string;
  secret_encrypted: string;
  allowed_from_json: string | null;
  is_active: number;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
}

/** Bad client input for the key endpoints; mapped to 400 `validation_error`. */
export class ApiKeyInputError extends Error {}

export function rootIdentity(): CallerIdentity {
  return { id: ROOT_KEY_ID, label: ROOT_KEY_LABEL, managed: false, allowedFrom: null, restricted: false };
}

function parseAllowedFrom(json: string | null): string[] | null {
  if (!json) return null;
  try {
    const list = JSON.parse(json);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

function toApiKey(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    label: row.label,
    key_prefix: row.key_prefix,
    allowed_from: parseAllowedFrom(row.allowed_from_json),
    is_active: row.is_active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_used_at: row.last_used_at,
  };
}

function randomHex(bytes: number): string {
  const buf = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
}

// ── Authentication ──────────────────────────────────────────────────────────

/**
 * Resolve the X-API-Key header to a caller: the env key (root, timing-safe compare) or an
 * active managed key found by the hash of the presented key. Returns null for a missing,
 * unknown, revoked or inactive key.
 */
export async function authenticateApiKey(request: Request, env: Env): Promise<CallerIdentity | null> {
  const presented = request.headers.get('X-API-Key');
  if (!presented) return null;
  if (env.API_KEY && timingSafeEqual(presented, env.API_KEY)) return rootIdentity();
  if (!KEY_FORMAT_RE.test(presented)) return null;

  const row = await env.DB.prepare('SELECT * FROM api_keys WHERE key_hash = ?1 AND is_active = 1')
    .bind(await sha256Hex(presented))
    .first<ApiKeyRow>();
  if (!row) return null;

  const now = Date.now();
  if (row.last_used_at === null || now - row.last_used_at >= LAST_USED_REFRESH_MS) {
    try {
      await env.DB.prepare('UPDATE api_keys SET last_used_at = ?1 WHERE id = ?2').bind(now, row.id).run();
    } catch (e) {
      console.error('api key last_used_at update failed:', e);
    }
  }

  const allowedFrom = parseAllowedFrom(row.allowed_from_json);
  return {
    id: row.id,
    label: row.label,
    managed: true,
    allowedFrom,
    restricted: allowedFrom !== null,
    secretEncrypted: row.secret_encrypted,
  };
}

/** The HMAC signing secret of a managed key. Throws ConfigError when it cannot be decrypted. */
export async function managedKeySecret(identity: CallerIdentity, env: Env): Promise<string> {
  if (!identity.secretEncrypted) throw new ConfigError('API key has no signing secret');
  const creds = await decryptCredentials(identity.secretEncrypted, credentialKeys(env));
  if (typeof creds.secret !== 'string' || !creds.secret) throw new ConfigError('API key secret could not be read');
  return creds.secret;
}

// ── Sender rules (U6 send rules) ────────────────────────────────────────────

export interface KeySenderDecision {
  /** Sender address to carry on (a restricted key without `from` is pinned to its first allowed address). */
  senderEmail: string | undefined;
  /** Set when the send must be rejected with 403 sender_not_allowed. */
  forbidden?: { error: string; code: 'sender_not_allowed'; reason: string };
}

function notAllowed(address: string): KeySenderDecision['forbidden'] {
  return {
    error: 'Sender not allowed for this API key',
    code: 'sender_not_allowed',
    reason: `"${address}" is not in this API key's allowed_from list.`,
  };
}

/**
 * Apply a managed key's `allowed_from` list to a send. Effective from address: `from` if given;
 * else the `from_email` of the explicit provider; else the key's first allowed address.
 * An explicit provider is allowed only if its `from_email` is in the list. Unrestricted callers
 * (root key, managed key without a list, dashboard sessions) pass through unchanged.
 */
export async function applyKeySenderRules(
  env: Env,
  identity: CallerIdentity | null | undefined,
  senderEmail: string | undefined,
  providerId: string | undefined
): Promise<KeySenderDecision> {
  if (!identity || !identity.restricted || !identity.allowedFrom) return { senderEmail };
  const allowed = new Set(identity.allowedFrom.map(a => a.toLowerCase()));

  if (senderEmail && !allowed.has(senderEmail.toLowerCase())) {
    return { senderEmail, forbidden: notAllowed(senderEmail) };
  }
  if (providerId) {
    const provider = await getProviderById(env.DB, providerId);
    // An unknown provider is reported by the regular sender validation (unauthorized_sender).
    if (provider && !allowed.has(provider.from_email.toLowerCase())) {
      return { senderEmail, forbidden: notAllowed(provider.from_email) };
    }
    return { senderEmail };
  }
  if (!senderEmail) {
    // No from and no provider: pin the email to the key's first allowed address, so the
    // default provider's address can never be used by a key that is not allowed to send as it.
    const first = identity.allowedFrom[0];
    return first ? { senderEmail: first } : { senderEmail, forbidden: notAllowed('(default sender)') };
  }
  return { senderEmail };
}

// ── Admin endpoints (/api/api-keys*, admin session only) ───────────────────

type Result = { status: number; body: Record<string, unknown> };

function parseLabel(value: unknown): string {
  if (typeof value !== 'string') throw new ApiKeyInputError('"label" must be a string of 1-100 characters');
  const label = value.trim();
  if (!label || label.length > MAX_LABEL_LENGTH || /[\x00-\x1f\x7f\u0085\u2028\u2029]/.test(label)) {
    throw new ApiKeyInputError('"label" must be 1-100 characters without control characters');
  }
  return label;
}

/** `null`/absent = any active sender; otherwise 1-50 bare addresses, stored lowercase and de-duplicated. */
function parseAllowedFromInput(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_ALLOWED_FROM) {
    throw new ApiKeyInputError(`"allowed_from" must be null or an array of 1-${MAX_ALLOWED_FROM} email addresses`);
  }
  const out: string[] = [];
  for (const item of value) {
    const address = typeof item === 'string' ? item.trim() : '';
    if (!address || !isValidMailbox(address)) {
      throw new ApiKeyInputError('"allowed_from" entries must be bare email addresses');
    }
    const lower = address.toLowerCase();
    if (!out.includes(lower)) out.push(lower);
  }
  return out;
}

async function readJsonObject(request: Request): Promise<Record<string, any>> {
  const body: unknown = await request.json();
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ApiKeyInputError('JSON body must be an object');
  }
  return body as Record<string, any>;
}

/**
 * Handle /api/api-keys and /api/api-keys/{id}. Returns null when the request is not for these
 * routes. The caller must have checked that this is an admin session.
 */
export async function handleApiKeyAdminRoute(request: Request, pathname: string, env: Env): Promise<Result | null> {
  const idMatch = pathname.match(/^\/api\/api-keys\/([^/]+)$/);
  const isCollection = pathname === '/api/api-keys';
  if (!isCollection && !idMatch) return null;

  try {
    if (isCollection && request.method === 'GET') {
      const rows = await env.DB.prepare('SELECT * FROM api_keys ORDER BY created_at DESC, id ASC').all<ApiKeyRow>();
      return { status: 200, body: { api_keys: (rows.results || []).map(toApiKey) } };
    }

    if (isCollection && request.method === 'POST') {
      const body = await readJsonObject(request);
      const label = parseLabel(body.label);
      const allowedFrom = parseAllowedFromInput(body.allowed_from);

      const keys = credentialKeys(env);
      if (!keys.encryptionKey) {
        throw new ConfigError('ENCRYPTION_KEY is required to create API keys (generate one with: openssl rand -hex 32)');
      }

      const key = `unk_${randomHex(20)}`;
      const secret = `uns_${randomHex(32)}`;
      const secretEncrypted = await encryptCredentials({ secret }, keys);
      const keyHash = await sha256Hex(key);
      const now = Date.now();

      let id = '';
      for (let attempt = 0; attempt < 5 && !id; attempt++) {
        const candidate = `key_${randomHex(4)}`;
        const res = await env.DB.prepare(`
          INSERT INTO api_keys (id, label, key_hash, key_prefix, secret_encrypted, allowed_from_json, is_active, created_at, updated_at)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7)
          ON CONFLICT(id) DO NOTHING
          RETURNING id
        `).bind(candidate, label, keyHash, key.slice(0, 12), secretEncrypted, allowedFrom ? JSON.stringify(allowedFrom) : null, now)
          .first<{ id: string }>();
        if (res) id = res.id;
      }
      if (!id) throw new Error('Could not allocate an API key id');

      const row = await env.DB.prepare('SELECT * FROM api_keys WHERE id = ?1').bind(id).first<ApiKeyRow>();
      return { status: 201, body: { api_key: toApiKey(row!), key, secret } };
    }

    if (idMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const id = idMatch[1];
      const existing = KEY_ID_RE.test(id)
        ? await env.DB.prepare('SELECT * FROM api_keys WHERE id = ?1').bind(id).first<ApiKeyRow>()
        : null;
      if (!existing) return { status: 404, body: { error: 'API key not found', code: 'not_found' } };

      if (request.method === 'DELETE') {
        // The row is removed (the key stops working); its emails keep their api_key_id.
        await env.DB.prepare('DELETE FROM api_keys WHERE id = ?1').bind(id).run();
        return { status: 200, body: { success: true } };
      }

      const body = await readJsonObject(request);
      const label = body.label !== undefined ? parseLabel(body.label) : existing.label;
      let allowedJson = existing.allowed_from_json;
      if (body.allowed_from !== undefined) {
        const allowedFrom = parseAllowedFromInput(body.allowed_from);
        allowedJson = allowedFrom ? JSON.stringify(allowedFrom) : null;
      }
      let isActive = existing.is_active;
      if (body.is_active !== undefined) {
        if (typeof body.is_active !== 'boolean') throw new ApiKeyInputError('"is_active" must be a boolean');
        isActive = body.is_active ? 1 : 0;
      }
      await env.DB.prepare('UPDATE api_keys SET label = ?1, allowed_from_json = ?2, is_active = ?3, updated_at = ?4 WHERE id = ?5')
        .bind(label, allowedJson, isActive, Date.now(), id).run();
      const row = await env.DB.prepare('SELECT * FROM api_keys WHERE id = ?1').bind(id).first<ApiKeyRow>();
      return { status: 200, body: { api_key: toApiKey(row!) } };
    }
  } catch (err: any) {
    if (err instanceof ApiKeyInputError) return { status: 400, body: { error: err.message, code: 'validation_error' } };
    if (err instanceof SyntaxError) return { status: 400, body: { error: 'Invalid JSON body', code: 'invalid_json' } };
    if (err instanceof ConfigError) {
      console.error(`${request.method} ${pathname}: configuration error:`, err.message);
      return { status: 500, body: { error: 'Server misconfiguration', code: 'server_misconfigured', reason: err.message } };
    }
    console.error(`${request.method} ${pathname} failed:`, err);
    return { status: 500, body: { error: 'Internal server error', code: 'internal_error' } };
  }
  return null;
}
