import { execFile } from 'node:child_process';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

export function getEnv() {
  const baseUrl = process.env.UNSENT_E2E_BASE_URL;
  if (!baseUrl) {
    throw new Error('UNSENT_E2E_BASE_URL is not set; run tests via scripts/run-server-tests.sh or npm run test:server');
  }
  const parsed = new URL(baseUrl);
  const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    port,
    sinkPort: port + 1000,
    apiKey: process.env.UNSENT_E2E_API_KEY || '',
    apiSecret: process.env.UNSENT_E2E_API_SECRET || '',
    from: process.env.UNSENT_E2E_FROM || 'noreply@e2e.test',
    mode: process.env.UNSENT_E2E_MODE || 'full',
    adminUser: process.env.UNSENT_E2E_ADMIN_USER || 'admin',
    adminPassword: process.env.UNSENT_E2E_ADMIN_PASSWORD || 'e2e-admin-password',
    mailsFile: process.env.UNSENT_E2E_MAILS_FILE || '',
    fakeProviderUrl: (process.env.UNSENT_E2E_FAKE_PROVIDER_URL || '').replace(/\/+$/, ''),
    providerRequestsFile: process.env.UNSENT_E2E_PROVIDER_REQUESTS_FILE || '',
  };
}

export async function apiRequest(method, path, opts = {}) {
  const env = getEnv();
  const headers = { Accept: 'application/json', ...(opts.headers || {}) };
  if (opts.token) {
    headers['Authorization'] = `Bearer ${opts.token}`;
  } else if (!opts.noAuth) {
    headers['X-API-Key'] = opts.apiKey ?? env.apiKey;
  }

  let bodyStr = undefined;
  if (opts.rawBody !== undefined) {
    bodyStr = opts.rawBody;
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  } else if (opts.body !== undefined) {
    bodyStr = JSON.stringify(opts.body);
    if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${env.baseUrl}${path}`, {
    method,
    headers,
    body: bodyStr,
    redirect: 'manual',
  });
  const rawText = await res.text();
  let data = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    data = rawText;
  }
  return { status: res.status, headers: res.headers, data, rawText };
}

export async function adminLogin() {
  const env = getEnv();
  const res = await apiRequest('POST', '/api/auth/login', {
    noAuth: true,
    body: { username: env.adminUser, password: env.adminPassword },
  });
  if (res.status !== 200 || !res.data?.token) {
    throw new Error(`Admin login failed (${res.status}): ${res.rawText}`);
  }
  return res.data.token;
}

export async function createProvider(token, payload) {
  const res = await apiRequest('POST', '/api/providers', {
    token,
    body: payload,
  });
  if (res.status !== 201 || !res.data?.provider) {
    throw new Error(`createProvider failed (${res.status}): ${res.rawText}`);
  }
  return res.data.provider;
}

export async function deleteProvider(token, id) {
  const res = await apiRequest('DELETE', `/api/providers?id=${encodeURIComponent(id)}`, {
    token,
  });
  if (res.status !== 200) {
    throw new Error(`deleteProvider(${id}) failed (${res.status}): ${res.rawText}`);
  }
  return res.data;
}

export function signPayload(rawBody, apiSecret) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString('hex');
  const bodyHash = createHash('sha256').update(rawBody, 'utf8').digest('hex');
  const sig = createHmac('sha256', apiSecret)
    .update(`${timestamp}\n${nonce}\n${bodyHash}`, 'utf8')
    .digest('hex');
  return {
    'X-Timestamp': timestamp,
    'X-Nonce': nonce,
    'X-Signature': `sha256=${sig}`,
  };
}

export async function signedSend(body, opts = {}) {
  const env = getEnv();
  const apiKey = opts.apiKey ?? env.apiKey;
  const apiSecret = opts.apiSecret ?? env.apiSecret;
  const rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  const sigHeaders = signPayload(rawBody, apiSecret);
  return apiRequest('POST', '/api/send', {
    noAuth: true,
    rawBody,
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': apiKey,
      ...sigHeaders,
      ...(opts.headers || {}),
    },
  });
}

export async function waitForEmailStatus(id, expected = ['sent', 'failed'], timeoutMs = 20000) {
  const allowed = Array.isArray(expected) ? expected : [expected];
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await apiRequest('GET', `/api/emails/${id}`);
    if (res.status === 200 && res.data?.email) {
      last = res.data.email;
      if (allowed.includes(last.status)) {
        return last;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(
    `Timed out waiting for email ${id} to reach ${allowed.join('|')} (last status: ${last?.status ?? 'unknown'}, error: ${last?.error ?? 'none'})`
  );
}

function readJsonLines(filePath) {
  if (!filePath || !existsSync(filePath)) return [];
  const raw = readFileSync(filePath, 'utf8');
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function readProviderRequests() {
  return readJsonLines(getEnv().providerRequestsFile);
}

export function clearProviderRequests() {
  const { providerRequestsFile } = getEnv();
  if (providerRequestsFile) writeFileSync(providerRequestsFile, '');
}

export function readSinkMails() {
  return readJsonLines(getEnv().mailsFile);
}

export function clearSinkMails() {
  const { mailsFile } = getEnv();
  if (mailsFile) writeFileSync(mailsFile, '');
}

export async function setFakeProviderControl(opts) {
  const { fakeProviderUrl } = getEnv();
  const res = await fetch(`${fakeProviderUrl}/_control`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  if (!res.ok) {
    throw new Error(`setFakeProviderControl failed (${res.status}): ${await res.text()}`);
  }
  return res.json();
}

/** Run SQL on the test worker's local D1 database, for states the API cannot create (such as pre-migration rows). */
export async function localD1(sql) {
  const dir = process.env.UNSENT_E2E_DIR;
  if (!dir) throw new Error('UNSENT_E2E_DIR is not set; start the worker with scripts/e2e-server.sh');
  const { stdout } = await promisify(execFile)(
    join(dir, 'server', 'node_modules', '.bin', 'wrangler'),
    ['d1', 'execute', 'reportary-email-db', '--local', '--persist-to', join(dir, 'state'), '--json', '--command', sql],
    { cwd: join(dir, 'server') }
  );
  return JSON.parse(stdout).at(-1).results;
}
