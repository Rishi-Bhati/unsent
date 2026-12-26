import type { Env } from './queue';
import { getActiveProviders, type ProviderRecord } from './providers';
import { authenticateApiKey, managedKeySecret, type CallerIdentity } from './apiKeys';

import {
  bufToHex,
  hexToBuf,
  sha256Hex,
  hmacSha256Hex,
  timingSafeEqual,
  encryptCredentials,
  decryptCredentials,
} from './crypto';

export {
  bufToHex,
  hexToBuf,
  sha256Hex,
  hmacSha256Hex,
  timingSafeEqual,
  encryptCredentials,
  decryptCredentials,
};

// --- Public exports ---------------------------------------------------------

/**
 * Lightweight API-key-only check for read-only or admin endpoints
 */
export async function verifyApiKey(request: Request, env: Env): Promise<boolean> {
  if (!env.API_KEY) return false;
  const key = request.headers.get('X-API-Key');
  if (!key) return false;
  return timingSafeEqual(key, env.API_KEY);
}

/**
 * Stable machine-readable error codes for authentication failures. SDKs and API
 * clients branch on these; the human-readable `reason` text may change.
 */
export type AuthErrorCode =
  | 'invalid_api_key'
  | 'invalid_header'
  | 'timestamp_skew'
  | 'invalid_nonce'
  | 'missing_signature'
  | 'invalid_signature'
  | 'nonce_reused'
  | 'server_misconfigured';

export interface AuthResult {
  ok: boolean;
  reason?: string;
  code?: AuthErrorCode;
  explicitSenderEmail?: string;
  explicitProviderId?: string;
  matchedProvider?: ProviderRecord | null;
  /** True when the request passed HMAC signature verification (signed/full mode). */
  signed?: boolean;
  /** The API key that authenticated the request (root or managed); undefined for dashboard sessions. */
  identity?: CallerIdentity;
}

/**
 * Validate that an explicit sender email or provider ID belongs to an active,
 * configured provider in D1 (or matches env SMTP fallback).
 */
export async function validateSenderAuthorization(
  env: Env,
  senderEmail?: string,
  providerId?: string
): Promise<{ ok: boolean; reason?: string; provider?: ProviderRecord | null }> {
  // If neither is explicitly requested, authorization is approved (uses default / priority order)
  if (!senderEmail && !providerId) {
    return { ok: true, provider: null };
  }

  // A database failure must not turn a configured-provider request into an
  // environment-fallback request.
  const allActive = await getActiveProviders(env.DB);

  // If no providers are configured in D1 yet, check env fallback
  if (allActive.length === 0) {
    if (!providerId && senderEmail && env.SMTP_FROM_EMAIL && senderEmail.toLowerCase() === env.SMTP_FROM_EMAIL.toLowerCase()) {
      return { ok: true, provider: null };
    }
    if (!senderEmail && !providerId) {
      return { ok: true, provider: null };
    }
    return {
      ok: false,
      reason: `Unauthorized sender or provider. No providers matching "${senderEmail || providerId}" are configured.`,
    };
  }

  // Check explicit provider ID if supplied
  if (providerId) {
    const p = allActive.find(item => item.id === providerId);
    if (!p) {
      return {
        ok: false,
        reason: `Provider with ID "${providerId}" is not found or is inactive.`,
      };
    }
    if (senderEmail && p.from_email.toLowerCase() !== senderEmail.toLowerCase()) {
      return {
        ok: false,
        reason: `Sender email "${senderEmail}" does not match the configured address for provider "${providerId}" ("${p.from_email}").`,
      };
    }
    return { ok: true, provider: p };
  }

  // Check explicit sender email if supplied. The queue routes a sender-only email
  // through automatically selectable providers (not 'direct_only') for that address,
  // so approve only what it can actually deliver.
  if (senderEmail) {
    const matches = allActive.filter(item => item.from_email.toLowerCase() === senderEmail.toLowerCase());
    const p = matches.find(item => item.routing_policy !== 'direct_only');
    if (!p) {
      return {
        ok: false,
        reason: matches.length > 0
          ? `Sender email "${senderEmail}" is only configured on a direct_only provider; pass its provider_id to use it.`
          : `Sender email "${senderEmail}" is not configured in allowed active providers.`,
      };
    }
    return { ok: true, provider: p };
  }

  return { ok: true, provider: null };
}

/**
 * Full request verification for POST /api/send.
 *
 * Security levels (controlled by SECURITY_MODE env var):
 *  'api-key-only'  → Only checks X-API-Key header.
 *  'signed'        → Checks API key + timestamp (±3 min) + HMAC-SHA256 signature.
 *  'full' (default)→ All of the above + unique nonce stored in D1.
 *
 * Canonical message signed with HMAC-SHA256(API_SECRET, message):
 *   Standard:        timestamp + "\n" + nonce + "\n" + SHA256(request_body)
 *   Header-bound:    timestamp + "\n" + nonce + "\n" + qualifiers + "\n" + SHA256(request_body)
 *   qualifiers:     provider:<id>&email:<address> (omit absent qualifiers)
 */
export async function verifyRequest(
  request: Request,
  rawBody: string,
  env: Env
): Promise<AuthResult> {
  const mode = (env.SECURITY_MODE || 'full').trim().toLowerCase();
  if (!['api-key-only', 'signed', 'full'].includes(mode)) {
    return { ok: false, code: 'server_misconfigured', reason: 'Server misconfiguration: invalid SECURITY_MODE' };
  }

  const headerSender = request.headers.get('X-Sender-Email') || '';
  const headerProviderId = request.headers.get('X-Provider-Id') || '';
  if (headerProviderId && !/^[a-zA-Z0-9_-]{1,64}$/.test(headerProviderId)) {
    return { ok: false, code: 'invalid_header', reason: 'Invalid X-Provider-Id header format' };
  }
  // Keep the qualifier encoding unambiguous and reject control characters in
  // every authentication mode, including dashboard sessions.
  if (headerSender && (headerSender.length > 254 || !/^[^\s@<>\x00-\x1f\x7f]+@[^\s@<>\x00-\x1f\x7f]+$/.test(headerSender))) {
    return { ok: false, code: 'invalid_header', reason: 'Invalid X-Sender-Email header format' };
  }

  // ── Step 0: Dashboard authenticated session (Bearer token) ──────────────
  const authHeader = request.headers.get('Authorization') || '';
  const sessionToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : request.headers.get('X-Session-Token');

  if (sessionToken) {
    // API_KEY and API_SECRET are shared with API clients, so the session key must
    // depend on administrator-only credentials. With no admin password configured
    // there is no session key; the token is ignored and API-key auth applies.
    const candidateSecrets = await getValidSessionSecrets(env);
    for (const secret of candidateSecrets) {
      const session = await verifySessionToken(sessionToken, secret);
      if (session.ok) {
        return {
          ok: true,
          explicitSenderEmail: headerSender || undefined,
          explicitProviderId: headerProviderId || undefined,
        };
      }
    }
  }

  // ── Step 1: API key (all modes) ──────────────────────────────────────────
  if (!env.API_KEY) {
    return { ok: false, code: 'server_misconfigured', reason: 'Server misconfiguration: API_KEY not set' };
  }
  const identity = await authenticateApiKey(request, env);
  if (!identity) {
    return { ok: false, code: 'invalid_api_key', reason: 'Invalid API key' };
  }

  if (mode === 'api-key-only') {
    return {
      ok: true,
      explicitSenderEmail: headerSender || undefined,
      explicitProviderId: headerProviderId || undefined,
      identity,
    };
  }

  // ── Step 2: Timestamp check (±3 minutes = 180 seconds) ──────────────────
  const timestampStr = request.headers.get('X-Timestamp');
  if (!timestampStr || !/^\d+$/.test(timestampStr.trim())) {
    return { ok: false, code: 'timestamp_skew', reason: 'Invalid or missing X-Timestamp header (must be Unix epoch seconds)' };
  }
  const timestamp = parseInt(timestampStr.trim(), 10);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSec - timestamp) > 180) {
    return { ok: false, code: 'timestamp_skew', reason: 'Timestamp out of range (must be within ±3 minutes of server time in UTC)' };
  }

  // ── Step 3: Nonce presence & format (required in 'full' mode) ────────────
  const rawNonce = request.headers.get('X-Nonce') || '';
  if (mode === 'full' && !rawNonce) {
    return { ok: false, code: 'invalid_nonce', reason: 'Missing X-Nonce header (required in full security mode)' };
  }
  if (rawNonce && !/^[a-zA-Z0-9_-]{8,128}$/.test(rawNonce.trim())) {
    return { ok: false, code: 'invalid_nonce', reason: 'Invalid X-Nonce format (must be 8-128 alphanumeric characters, dashes, or underscores)' };
  }
  const nonce = rawNonce.trim();

  // ── Step 4: HMAC-SHA256 signature ────────────────────────────────────────
  // The root key signs with API_SECRET; a managed key signs with its own secret.
  let signingSecret = env.API_SECRET;
  if (identity.managed) {
    try {
      signingSecret = await managedKeySecret(identity, env);
    } catch (e) {
      console.error('Managed API key secret unavailable:', e);
      return { ok: false, code: 'server_misconfigured', reason: 'Server misconfiguration: API key secret cannot be read' };
    }
  }
  if (!signingSecret) {
    return { ok: false, code: 'server_misconfigured', reason: 'Server misconfiguration: API_SECRET not set' };
  }
  const signature = request.headers.get('X-Signature');
  if (!signature) {
    return { ok: false, code: 'missing_signature', reason: 'Missing X-Signature header' };
  }

  // Normalize signature: accept both "sha256=<hex>" and bare "<hex>" formats in any casing.
  const rawSig = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  const normalizedSig = rawSig.toLowerCase().trim();
  if (!/^[a-f0-9]{64}$/.test(normalizedSig)) {
    return { ok: false, code: 'invalid_signature', reason: 'Invalid signature format (must be SHA-256 hex string)' };
  }

  const bodyHash = await sha256Hex(rawBody);

  // Security model for provider routing headers:
  //   - If X-Provider-Id or X-Sender-Email are present → ONLY accept the header-bound
  //     canonical form. Accepting the standard form here would allow an attacker to inject
  //     provider headers onto a validly-signed request (MITM escalation).
  //   - If no routing headers → accept the standard canonical form only.
  let isValidSig = false;

  if (headerSender || headerProviderId) {
    // Header-bound: bind both routing headers deterministically when present
    const qualifiers = [];
    if (headerProviderId) qualifiers.push(`provider:${headerProviderId}`);
    if (headerSender) qualifiers.push(`email:${headerSender}`);
    const senderQualifier = qualifiers.join('&');
    const headerBoundMsg = timestampStr.trim() + '\n' + nonce + '\n' + senderQualifier + '\n' + bodyHash;
    const expectedSigHeader = await hmacSha256Hex(signingSecret, headerBoundMsg);
    isValidSig = timingSafeEqual(normalizedSig, expectedSigHeader);

    // Legacy raw qualifiers are safe only with exactly one routing header.
    // With both headers present, accepting either alone leaves the other unsigned.
    if (!isValidSig && !(headerSender && headerProviderId)) {
      const legacyQualifier = headerSender || headerProviderId;
      const legacyMsg = timestampStr.trim() + '\n' + nonce + '\n' + legacyQualifier + '\n' + bodyHash;
      const expectedSigLegacy = await hmacSha256Hex(signingSecret, legacyMsg);
      isValidSig = timingSafeEqual(normalizedSig, expectedSigLegacy);
    }
  } else {
    // Standard canonical: timestamp + "\n" + nonce + "\n" + bodyHash
    const standardMsg = timestampStr.trim() + '\n' + nonce + '\n' + bodyHash;
    const expectedSigStandard = await hmacSha256Hex(signingSecret, standardMsg);
    isValidSig = timingSafeEqual(normalizedSig, expectedSigStandard);
  }

  if (!isValidSig) {
    return { ok: false, code: 'invalid_signature', reason: 'Invalid signature (wrong API secret, or the headers or body changed after signing)' };
  }

  // ── Step 5: Atomic Nonce Replay Protection (full mode only) ─────────────
  if (mode !== 'full') {
    return {
      ok: true,
      explicitSenderEmail: headerSender || undefined,
      explicitProviderId: headerProviderId || undefined,
      signed: true,
      identity,
    };
  }

  const ttlSeconds = Number(env.NONCE_TTL_SECONDS || '300');
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 0 || ttlSeconds > 86400) {
    return { ok: false, code: 'server_misconfigured', reason: 'Server misconfiguration: invalid NONCE_TTL_SECONDS' };
  }
  const nonceExpiresAt = Math.max(nowSec, timestamp) + ttlSeconds + 180;

  // Nonce sweep runs asynchronously / opportunistically (non-blocking)
  try {
    await env.DB.prepare('DELETE FROM used_nonces WHERE expires_at < ?1')
      .bind(nowSec)
      .run();
  } catch (e) {
    console.error('Nonce sweep failed:', e);
  }

  // Atomic INSERT into used_nonces: relies on SQLite PRIMARY KEY constraint
  // to eliminate TOCTOU race conditions across concurrent worker threads.
  try {
    const insertRes = await env.DB.prepare(
      'INSERT INTO used_nonces (nonce, expires_at) VALUES (?1, ?2)'
    ).bind(nonce, nonceExpiresAt).run();

    if (!insertRes.success) {
      return { ok: false, code: 'nonce_reused', reason: 'Nonce already used (replay attack detected)' };
    }
  } catch (dbErr: any) {
    const errMsg = String(dbErr?.message || dbErr);
    if (errMsg.includes('UNIQUE') || errMsg.includes('constraint')) {
      return { ok: false, code: 'nonce_reused', reason: 'Nonce already used (replay attack detected)' };
    }
    throw dbErr;
  }

  return {
    ok: true,
    explicitSenderEmail: headerSender || undefined,
    explicitProviderId: headerProviderId || undefined,
    signed: true,
    identity,
  };
}

/**
 * Derive a dashboard-only signing key. API clients know API_SECRET, so domain
 * separation alone cannot prevent them from forging administrator sessions.
 * Binding the key to administrator credentials also revokes sessions on rotation.
 */
export async function getSessionSecret(env: Env): Promise<string | null> {
  const password = env.ADMIN_PASSWORD || env.DASHBOARD_PASSWORD;
  if (!env.API_SECRET || !password) return null;
  const username = (env.ADMIN_USERNAME || env.DASHBOARD_USERNAME || 'admin').trim();
  return hmacSha256Hex(env.API_SECRET, JSON.stringify(['unsent:session-key:v2', username, password]));
}

/**
 * Returns the secrets accepted for verifying dashboard session tokens.
 *
 * Only the key derived from the administrator credentials is accepted. Keys
 * derived from API_SECRET alone (the old `unsent:session:v1:` form and the raw
 * secret) were removed: every API client holds API_SECRET, so accepting them
 * let any client mint an administrator session.
 */
export async function getValidSessionSecrets(env: Env): Promise<string[]> {
  const derived = await getSessionSecret(env);
  return derived ? [derived] : [];
}

/**
 * Create a signed session token for authenticated dashboard sessions.
 * Token structure: base64(username:expiresAt) + "." + signature
 */
export async function createSessionToken(username: string, secret: string): Promise<string> {
  if (!secret || !username || username.length > 256) throw new Error('Invalid session configuration');
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000; // 24 hours
  const payload = `${username}:${expiresAt}`;
  const payloadB64 = btoa(String.fromCharCode(...new TextEncoder().encode(payload)));
  const sig = await hmacSha256Hex(secret, payload);
  return `${payloadB64}.${sig}`;
}

/**
 * Verify a signed dashboard session token.
 */
export async function verifySessionToken(
  token: string,
  secret: string
): Promise<{ ok: boolean; username?: string }> {
  if (!secret || !token || typeof token !== 'string' || token.length > 2048) return { ok: false };
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false };
  const [payloadB64, sig] = parts;
  if (!/^[a-fA-F0-9]{64}$/.test(sig)) return { ok: false };
  try {
    const payload = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(payloadB64), c => c.charCodeAt(0)));
    const colonIdx = payload.lastIndexOf(':');
    if (colonIdx === -1) return { ok: false };
    const username = payload.slice(0, colonIdx);
    const expiry = payload.slice(colonIdx + 1);
    const expiresAt = Number(expiry);
    if (!username || username.length > 256 || !/^\d+$/.test(expiry) || !Number.isSafeInteger(expiresAt) || Date.now() >= expiresAt) return { ok: false };

    const expectedSig = await hmacSha256Hex(secret, payload);
    if (!timingSafeEqual(sig.toLowerCase(), expectedSig.toLowerCase())) {
      return { ok: false };
    }
    return { ok: true, username };
  } catch {
    return { ok: false };
  }
}

/**
 * Verify username & password against env variables.
 * Fails closed if passwords are not configured.
 */
export async function verifyAdminCredentials(
  user: string,
  pass: string,
  env: Env
): Promise<boolean> {
  const expectedUser = env.ADMIN_USERNAME || env.DASHBOARD_USERNAME || 'admin';
  const expectedPass = env.ADMIN_PASSWORD || env.DASHBOARD_PASSWORD;

  if (!expectedPass) {
    console.error('Security critical: Neither ADMIN_PASSWORD nor DASHBOARD_PASSWORD is configured in Worker environment.');
    return false;
  }

  if (typeof user !== 'string' || typeof pass !== 'string' || !user || !pass || user.length > 256 || pass.length > 4096) return false;
  const userOk = timingSafeEqual(user.trim(), expectedUser.trim());
  // Password whitespace is significant and must not silently reduce entropy.
  const passOk = timingSafeEqual(pass, expectedPass);
  return userOk && passOk;
}
