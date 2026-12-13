// Small helpers for the managed-API-key and /api/senders tests.
// They talk to a worker started with:  eval "$(scripts/e2e-server.sh start <port>)"
// (the exported UNSENT_E2E_* variables name the base URL, the env root key and the admin login).
//
// Safety: tests never send through a real provider. Providers are created with dummy credentials,
// and emails are only queued while NO provider is active, so delivery always goes through the
// env SMTP fallback (the local sink). Run the files one after the other:
//   node --test --test-concurrency=1 test/server/keys.test.mjs test/server/senders.test.mjs
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const BASE = (process.env.UNSENT_E2E_BASE_URL || '').replace(/\/+$/, '');
export const ROOT_KEY = process.env.UNSENT_E2E_API_KEY || '';
export const ROOT_SECRET = process.env.UNSENT_E2E_API_SECRET || '';
export const ENV_FROM = process.env.UNSENT_E2E_FROM || 'noreply@e2e.test';
export const MAILS_FILE = process.env.UNSENT_E2E_MAILS_FILE || '';
// Optional second worker started in api-key-only mode (unsigned sends).
export const OPEN_BASE = (process.env.UNSENT_E2E_APIKEYONLY_URL || '').replace(/\/+$/, '');

export function requireServer() {
  if (!BASE || !ROOT_KEY || !ROOT_SECRET) {
    throw new Error('Start a worker first: eval "$(scripts/e2e-server.sh start 8850)"');
  }
}

/** Plain request. `auth`: { key } adds X-API-Key, { token } adds a dashboard Bearer token. */
export async function call(path, { method = 'GET', body, auth = {}, headers = {}, base = BASE } = {}) {
  const h = { ...headers };
  if (auth.key) h['X-API-Key'] = auth.key;
  if (auth.token) h['Authorization'] = `Bearer ${auth.token}`;
  let payload;
  if (body !== undefined) {
    payload = typeof body === 'string' ? body : JSON.stringify(body);
    h['Content-Type'] = 'application/json';
  }
  const res = await fetch(base + path, { method, headers: h, body: payload });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text, headers: res.headers };
}

export async function adminToken() {
  const res = await call('/api/auth/login', {
    method: 'POST',
    body: { username: process.env.UNSENT_E2E_ADMIN_USER || 'admin', password: process.env.UNSENT_E2E_ADMIN_PASSWORD || '' },
  });
  if (res.status !== 200 || !res.json?.token) throw new Error(`admin login failed: ${res.status} ${res.text}`);
  return res.json.token;
}

/** Sign POST /api/send per sdk/SPEC.md §2: HMAC-SHA256(secret, ts \n nonce [\n qualifiers] \n sha256(body)). */
export function signedHeaders({ key, secret }, rawBody, { senderEmail, providerId, nonce } = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const n = nonce || randomBytes(12).toString('hex');
  const bodyHash = createHash('sha256').update(rawBody).digest('hex');
  const qualifiers = [];
  if (providerId) qualifiers.push(`provider:${providerId}`);
  if (senderEmail) qualifiers.push(`email:${senderEmail}`);
  const msg = qualifiers.length ? `${ts}\n${n}\n${qualifiers.join('&')}\n${bodyHash}` : `${ts}\n${n}\n${bodyHash}`;
  const headers = {
    'X-API-Key': key,
    'X-Timestamp': ts,
    'X-Nonce': n,
    'X-Signature': createHmac('sha256', secret).update(msg).digest('hex'),
  };
  if (senderEmail) headers['X-Sender-Email'] = senderEmail;
  if (providerId) headers['X-Provider-Id'] = providerId;
  return headers;
}

export function rootCreds() { return { key: ROOT_KEY, secret: ROOT_SECRET }; }

let counter = 0;
export function uniqueSubject(label) { return `${label} ${Date.now().toString(36)}-${(counter++).toString(36)}-${randomBytes(3).toString('hex')}`; }

/** Signed POST /api/send. `creds` = { key, secret }; `secretOverride` signs with a different secret. */
export async function signedSend(creds, payload, opts = {}) {
  const body = { to: 'rcpt@example.com', subject: uniqueSubject('keys-test'), html: '<p>hello</p>', ...payload };
  const raw = JSON.stringify(body);
  const headers = signedHeaders({ key: creds.key, secret: opts.secretOverride || creds.secret }, raw, opts);
  const res = await call('/api/send', { method: 'POST', body: raw, headers: { ...headers, ...(opts.headers || {}) }, base: opts.base || BASE });
  return { ...res, subject: body.subject };
}

/** Unsigned POST /api/send (only works against a worker in api-key-only mode). */
export async function plainSend(key, payload, base = BASE) {
  const body = { to: 'rcpt@example.com', subject: uniqueSubject('keys-test'), html: '<p>hello</p>', ...payload };
  const res = await call('/api/send', { method: 'POST', body, auth: { key }, base });
  return { ...res, subject: body.subject };
}

export async function createKey(token, { label = 'test key', allowed_from } = {}) {
  const body = { label };
  if (allowed_from !== undefined) body.allowed_from = allowed_from;
  const res = await call('/api/api-keys', { method: 'POST', body, auth: { token } });
  if (res.status !== 201) throw new Error(`create key failed: ${res.status} ${res.text}`);
  return { ...res.json.api_key, key: res.json.key, secret: res.json.secret };
}

export async function revokeKey(token, id) {
  return call(`/api/api-keys/${id}`, { method: 'DELETE', auth: { token } });
}

export async function createProvider(token, p) {
  const res = await call('/api/providers', { method: 'POST', body: p, auth: { token } });
  if (res.status !== 201) throw new Error(`create provider failed: ${res.status} ${res.text}`);
  return res.json.provider;
}

export async function deleteProvider(token, id) {
  return call(`/api/providers?id=${encodeURIComponent(id)}`, { method: 'DELETE', auth: { token } });
}

/** Queued emails must never be handed to a real provider: refuse to queue while any provider is active. */
export async function assertNoActiveProviders(token) {
  const res = await call('/api/providers', { auth: { token } });
  const active = (res.json?.providers || []).filter(p => p.is_active);
  if (active.length > 0) {
    throw new Error(`refusing to continue: active providers exist (${active.map(p => p.id).join(', ')}); delete them first`);
  }
}

export async function waitForStatus(id, wanted, auth, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await call(`/api/emails/${id}`, { auth });
    last = res.json?.email;
    if (last && wanted.includes(last.status)) return last;
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`email ${id} did not reach ${wanted.join('/')}: last=${JSON.stringify(last && { status: last.status, error: last.error })}`);
}

/** Subjects of the messages the local SMTP sink has received. */
export function sinkSubjects() {
  if (!MAILS_FILE) return null;
  let text = '';
  try { text = readFileSync(MAILS_FILE, 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).map(line => {
    const raw = JSON.parse(line).raw || '';
    const m = raw.match(/^Subject: (.*)$/mi);
    return m ? m[1].trim() : '';
  });
}

/** Emails (as the root key sees them) whose subject matches. */
export async function emailsBySubject(subject) {
  const res = await call(`/api/emails?q=${encodeURIComponent(subject)}&limit=50`, { auth: { key: ROOT_KEY } });
  return (res.json?.emails || []).filter(e => e.subject === subject);
}

const FORBIDDEN_KEY_RE = /credential|password|passwd|secret|token|private/i;

/**
 * Recursively look for credential-ish key names and for known secret values anywhere in a JSON value.
 * `allowedKeys` lists key names that are fine at a given path (e.g. the contract's `api_key` identity object).
 */
export function findLeaks(value, secretValues, path = '$', allowed = new Set()) {
  const leaks = [];
  const visit = (v, p) => {
    if (typeof v === 'string') {
      for (const s of secretValues) if (s && v.includes(s)) leaks.push(`${p}: contains secret value`);
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, `${p}[${i}]`));
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        const kp = `${p}.${k}`;
        if (FORBIDDEN_KEY_RE.test(k) || (k === 'api_key' && typeof x === 'string')) {
          if (!allowed.has(kp)) leaks.push(`${kp}: credential-like key`);
        }
        visit(x, kp);
      }
    }
  };
  visit(value, path);
  return leaks;
}
