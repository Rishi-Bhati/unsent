// Managed API keys (contract U6). Needs a worker from scripts/e2e-server.sh (full security mode):
//   eval "$(scripts/e2e-server.sh start 8850)"
//   node --test --test-concurrency=1 test/server/keys.test.mjs
// Optional: UNSENT_E2E_APIKEYONLY_URL = a second worker started with mode api-key-only (unsigned sends).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE, ROOT_KEY, ENV_FROM, OPEN_BASE,
  requireServer, call, adminToken, signedSend, plainSend, rootCreds, createKey, revokeKey,
  createProvider, deleteProvider, assertNoActiveProviders, waitForStatus, sinkSubjects, emailsBySubject,
  uniqueSubject,
} from './keys-helpers.mjs';

requireServer();

let token;
const createdKeys = [];
const createdProviders = [];
const mk = async (opts) => { const k = await createKey(token, opts); createdKeys.push(k.id); return k; };

before(async () => {
  token = await adminToken();
  await assertNoActiveProviders(token);
});

after(async () => {
  for (const id of createdKeys) await revokeKey(token, id);
  for (const id of createdProviders) await deleteProvider(token, id);
});

describe('creating and listing keys', () => {
  test('create returns key and secret once; list never shows them', async () => {
    const res = await call('/api/api-keys', { method: 'POST', auth: { token }, body: { label: 'Bydel instance 1', allowed_from: ['Noreply@E2E.test', 'noreply@e2e.test', 'other@example.com'] } });
    assert.equal(res.status, 201);
    createdKeys.push(res.json.api_key.id);
    const { api_key: k, key, secret } = res.json;
    assert.match(key, /^unk_[0-9a-f]{40}$/);
    assert.match(secret, /^uns_[0-9a-f]{64}$/);
    assert.match(k.id, /^key_[0-9a-f]{8}$/);
    assert.equal(k.key_prefix, key.slice(0, 12));
    assert.equal(k.label, 'Bydel instance 1');
    assert.deepEqual(k.allowed_from, ['noreply@e2e.test', 'other@example.com'], 'lowercased and de-duplicated');
    assert.equal(k.is_active, true);
    assert.equal(k.last_used_at, null);
    assert.deepEqual(Object.keys(k).sort(), ['allowed_from', 'created_at', 'id', 'is_active', 'key_prefix', 'label', 'last_used_at', 'updated_at']);

    const list = await call('/api/api-keys', { auth: { token } });
    assert.equal(list.status, 200);
    assert.ok(list.json.api_keys.some(x => x.id === k.id));
    for (const needle of [key, secret, 'key_hash', 'secret_encrypted', 'secret"', '"key"']) {
      assert.ok(!list.text.includes(needle), `list must not contain ${needle.slice(0, 8)}…`);
    }
  });

  test('input validation', async () => {
    const bad = [
      { label: '' },
      { label: 'x'.repeat(101) },
      { label: 'ctl\u0007char' },
      { label: 5 },
      { label: 'ok', allowed_from: [] },
      { label: 'ok', allowed_from: 'a@b.test' },
      { label: 'ok', allowed_from: ['not an address'] },
      { label: 'ok', allowed_from: ['a@b.test, c@d.test'] },
      { label: 'ok', allowed_from: Array.from({ length: 51 }, (_, i) => `a${i}@b.test`) },
    ];
    for (const body of bad) {
      const res = await call('/api/api-keys', { method: 'POST', auth: { token }, body });
      assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
      assert.equal(res.json.code, 'validation_error');
    }
    const res = await call('/api/api-keys', { method: 'POST', auth: { token }, body: '{nope' });
    assert.equal(res.status, 400);
  });

  test('patch label, allowed_from (and clearing it) and is_active', async () => {
    const k = await mk({ label: 'patch me', allowed_from: ['a@example.com'] });
    let res = await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { label: 'renamed', allowed_from: ['B@example.com'] } });
    assert.equal(res.status, 200);
    assert.equal(res.json.api_key.label, 'renamed');
    assert.deepEqual(res.json.api_key.allowed_from, ['b@example.com']);
    res = await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { allowed_from: null, is_active: false } });
    assert.equal(res.json.api_key.allowed_from, null);
    assert.equal(res.json.api_key.is_active, false);
    res = await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { is_active: 'no' } });
    assert.equal(res.status, 400);
    res = await call(`/api/api-keys/key_00000000`, { method: 'PATCH', auth: { token }, body: { label: 'x' } });
    assert.equal(res.status, 404);
    assert.equal(res.json.code, 'not_found');
    res = await call(`/api/api-keys/key_00000000`, { method: 'DELETE', auth: { token } });
    assert.equal(res.status, 404);
  });

  test('last_used_at is set on first use', async () => {
    const k = await mk({ label: 'last used' });
    const before = (await call('/api/api-keys', { auth: { token } })).json.api_keys.find(x => x.id === k.id);
    assert.equal(before.last_used_at, null);
    const res = await call('/api/status', { auth: { key: k.key } });
    assert.equal(res.status, 200);
    const after = (await call('/api/api-keys', { auth: { token } })).json.api_keys.find(x => x.id === k.id);
    assert.equal(typeof after.last_used_at, 'number');
  });
});

describe('authentication with a managed key', () => {
  test('signed send in full mode works and is recorded against the key', async () => {
    const k = await mk({ label: 'signer' });
    const res = await signedSend(k, {});
    assert.equal(res.status, 202, res.text);
    assert.equal(res.json.success, true);
    const email = await waitForStatus(res.json.id, ['sent', 'failed'], { key: k.key });
    assert.equal(email.status, 'sent', email.error);
    assert.equal(email.api_key_id, k.id);
    const subjects = sinkSubjects();
    if (subjects) assert.ok(subjects.includes(res.subject), 'the SMTP sink received the message');
  });

  test('wrong secret, root secret, unknown key and unsigned requests are rejected', async () => {
    const k = await mk({ label: 'strict' });
    const wrong = await signedSend(k, {}, { secretOverride: 'uns_' + '0'.repeat(64) });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.code, 'invalid_signature');

    // The root API_SECRET must not sign for a managed key.
    const rootSecret = await signedSend(k, {}, { secretOverride: rootCreds().secret });
    assert.equal(rootSecret.status, 401);
    assert.equal(rootSecret.json.code, 'invalid_signature');

    // And the managed secret must not sign for the root key.
    const swapped = await signedSend({ key: ROOT_KEY, secret: k.secret }, {});
    assert.equal(swapped.status, 401);
    assert.equal(swapped.json.code, 'invalid_signature');

    const unknown = await signedSend({ key: 'unk_' + 'a'.repeat(40), secret: k.secret }, {});
    assert.equal(unknown.status, 401);
    assert.equal(unknown.json.code, 'invalid_api_key');

    const garbage = await signedSend({ key: 'not-a-key', secret: k.secret }, {});
    assert.equal(garbage.status, 401);
    assert.equal(garbage.json.code, 'invalid_api_key');

    const unsigned = await call('/api/send', { method: 'POST', auth: { key: k.key }, body: { to: 'a@example.com', subject: 's', html: '<p>x</p>' } });
    assert.equal(unsigned.status, 401);
    assert.ok(['timestamp_skew', 'invalid_nonce', 'missing_signature'].includes(unsigned.json.code), unsigned.text);
  });

  test('inactive and revoked keys get 401 invalid_api_key on every endpoint; reactivating restores access', async () => {
    const k = await mk({ label: 'revocable' });
    assert.equal((await signedSend(k, {})).status, 202);

    await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { is_active: false } });
    const send = await signedSend(k, {});
    assert.equal(send.status, 401);
    assert.equal(send.json.code, 'invalid_api_key');
    const get = await call('/api/emails', { auth: { key: k.key } });
    assert.equal(get.status, 401);
    assert.equal(get.json.code, 'invalid_api_key');

    await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { is_active: true } });
    assert.equal((await signedSend(k, {})).status, 202);

    const del = await revokeKey(token, k.id);
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { success: true });
    const after = await signedSend(k, {});
    assert.equal(after.status, 401);
    assert.equal(after.json.code, 'invalid_api_key');
    const gone = (await call('/api/api-keys', { auth: { token } })).json.api_keys;
    assert.ok(!gone.some(x => x.id === k.id));

    // Its emails keep api_key_id and stay visible to the root key.
    const rootView = (await call('/api/emails?limit=200', { auth: { key: ROOT_KEY } })).json.emails;
    assert.ok(rootView.some(e => e.api_key_id === k.id));
  });
});

describe('env root key behaviour is unchanged', () => {
  test('signed send with the env key works and records api_key_id "root"', async () => {
    const res = await signedSend(rootCreds(), {});
    assert.equal(res.status, 202, res.text);
    const email = await waitForStatus(res.json.id, ['sent', 'failed'], { key: ROOT_KEY });
    assert.equal(email.status, 'sent', email.error);
    assert.equal(email.api_key_id, 'root');
  });

  test('wrong env key, wrong signature and missing signature are still rejected', async () => {
    const badKey = await signedSend({ key: 'e2e-key-wrong-00000', secret: rootCreds().secret }, {});
    assert.equal(badKey.status, 401);
    assert.equal(badKey.json.code, 'invalid_api_key');
    const badSig = await signedSend(rootCreds(), {}, { secretOverride: 'nope' });
    assert.equal(badSig.status, 401);
    assert.equal(badSig.json.code, 'invalid_signature');
    const none = await call('/api/send', { method: 'POST', auth: { key: ROOT_KEY }, body: { to: 'a@example.com', subject: 's', html: '<p>x</p>' } });
    assert.equal(none.status, 401);
  });

  test('GET with a wrong key is 401 invalid_api_key; without any credentials 401 unauthorized', async () => {
    const wrong = await call('/api/emails', { auth: { key: 'bogus' } });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.code, 'invalid_api_key');
    const none = await call('/api/emails');
    assert.equal(none.status, 401);
    assert.equal(none.json.code, 'unauthorized');
  });

  test('root key can still read emails and status; admin endpoints stay admin-only', async () => {
    assert.equal((await call('/api/emails', { auth: { key: ROOT_KEY } })).status, 200);
    assert.equal((await call('/api/status', { auth: { key: ROOT_KEY } })).status, 200);
    assert.equal((await call('/api/providers', { auth: { key: ROOT_KEY } })).status, 403);
    assert.equal((await call('/api/keys', { auth: { key: ROOT_KEY } })).status, 403);
    // The new endpoints are session-only, root key included.
    const keys = await call('/api/api-keys', { auth: { key: ROOT_KEY } });
    assert.equal(keys.status, 403);
    assert.equal(keys.json.code, 'forbidden');
  });
});

describe('allowed_from enforcement', () => {
  test('a key cannot send from an address outside its list; nothing is queued', async () => {
    const k = await mk({ label: 'restricted', allowed_from: [ENV_FROM] });
    const res = await signedSend(k, { from: 'attacker@example.com' });
    assert.equal(res.status, 403, res.text);
    assert.equal(res.json.code, 'sender_not_allowed');
    assert.match(res.json.reason, /attacker@example\.com/);
    assert.deepEqual(await emailsBySubject(res.subject), [], 'nothing was queued');

    // object form and from_email form
    const obj = await signedSend(k, { from: { email: 'attacker@example.com', name: 'X' } });
    assert.equal(obj.status, 403);
    const legacy = await signedSend(k, { from_email: 'attacker@example.com' });
    assert.equal(legacy.status, 403);
    assert.deepEqual(await emailsBySubject(legacy.subject), []);
  });

  test('X-Sender-Email header outside the list is also 403', async () => {
    const k = await mk({ label: 'restricted header', allowed_from: [ENV_FROM] });
    const res = await signedSend(k, {}, { senderEmail: 'attacker@example.com' });
    assert.equal(res.status, 403, res.text);
    assert.equal(res.json.code, 'sender_not_allowed');
    assert.deepEqual(await emailsBySubject(res.subject), []);
  });

  test('an explicit provider_id is allowed only when its from_email is in the list', async () => {
    // Inactive dummy providers: they are never used to deliver, and the key rule runs before activity checks.
    const foreign = await createProvider(token, { id: 'keys_test_foreign', name: 'Foreign', type: 'resend', from_email: 'foreign@example.com', credentials: { api_key: 'test' }, is_active: false });
    const own = await createProvider(token, { id: 'keys_test_own', name: 'Own', type: 'resend', from_email: ENV_FROM, credentials: { api_key: 'test' }, is_active: false });
    createdProviders.push(foreign.id, own.id);
    const k = await mk({ label: 'restricted provider', allowed_from: [ENV_FROM] });

    for (const via of ['body', 'provider', 'header']) {
      const payload = via === 'body' ? { provider_id: foreign.id } : via === 'provider' ? { provider: foreign.id } : {};
      const opts = via === 'header' ? { providerId: foreign.id } : {};
      const res = await signedSend(k, payload, opts);
      assert.equal(res.status, 403, `${via}: ${res.text}`);
      assert.equal(res.json.code, 'sender_not_allowed');
      assert.deepEqual(await emailsBySubject(res.subject), [], `${via}: nothing queued`);
    }

    // Passing the key rule is not enough on its own: the provider here is inactive, so the regular
    // sender validation still answers (400 unauthorized_sender), proving the 403 gate let it through.
    const passes = await signedSend(k, { provider_id: own.id });
    assert.equal(passes.status, 400, passes.text);
    assert.equal(passes.json.code, 'unauthorized_sender');

    // An unrestricted managed key and the root key are not subject to the list.
    const open = await mk({ label: 'unrestricted' });
    const openRes = await signedSend(open, { provider_id: foreign.id });
    assert.equal(openRes.status, 400);
    assert.equal(openRes.json.code, 'unauthorized_sender');
  });

  test('without from or provider_id the email is pinned to the key\'s first allowed address', async () => {
    // First allowed address is the env SMTP sender: works and is stored as the from address.
    const ok = await mk({ label: 'pinned ok', allowed_from: [ENV_FROM.toUpperCase(), 'second@example.com'] });
    const res = await signedSend(ok, {});
    assert.equal(res.status, 202, res.text);
    const email = await waitForStatus(res.json.id, ['sent', 'failed'], { key: ok.key });
    assert.equal(email.status, 'sent', email.error);
    assert.equal(email.from_email, ENV_FROM);

    // First allowed address is not a configured sender: refused, never sent as the default sender.
    const bad = await mk({ label: 'pinned elsewhere', allowed_from: ['not-configured@example.com', ENV_FROM] });
    const refused = await signedSend(bad, {});
    assert.ok([400, 403].includes(refused.status), refused.text);
    assert.equal(refused.json.code === 'unauthorized_sender' || refused.json.code === 'sender_not_allowed', true);
    assert.deepEqual(await emailsBySubject(refused.subject), [], 'nothing queued');
  });

  test('an allowed address works, case-insensitively, and an unrestricted managed key may use any sender', async () => {
    const k = await mk({ label: 'allowed', allowed_from: ['other@example.com', ENV_FROM] });
    const res = await signedSend(k, { from: ENV_FROM.toUpperCase() });
    assert.equal(res.status, 202, res.text);
    const email = await waitForStatus(res.json.id, ['sent', 'failed'], { key: k.key });
    assert.equal(email.status, 'sent', email.error);

    const open = await mk({ label: 'any sender' });
    const res2 = await signedSend(open, { from: ENV_FROM });
    assert.equal(res2.status, 202, res2.text);
  });

  test('narrowing a key with PATCH takes effect immediately', async () => {
    const k = await mk({ label: 'narrowed' });
    assert.equal((await signedSend(k, { from: ENV_FROM })).status, 202);
    await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { allowed_from: ['other@example.com'] } });
    const res = await signedSend(k, { from: ENV_FROM });
    assert.equal(res.status, 403);
    assert.equal(res.json.code, 'sender_not_allowed');
  });
});

describe('visibility scoping', () => {
  test('a managed key sees only its own emails; the root key sees all', async () => {
    const a = await mk({ label: 'scope A' });
    const b = await mk({ label: 'scope B' });
    const sa = await signedSend(a, {});
    const sb = await signedSend(b, {});
    const sr = await signedSend(rootCreds(), {});
    for (const s of [sa, sb, sr]) assert.equal(s.status, 202, s.text);

    const listA = await call('/api/emails?limit=200', { auth: { key: a.key } });
    assert.equal(listA.status, 200);
    assert.ok(listA.json.emails.length >= 1);
    assert.ok(listA.json.emails.every(e => e.api_key_id === a.id));
    assert.ok(listA.json.emails.some(e => e.id === sa.json.id));
    assert.ok(!listA.json.emails.some(e => e.id === sb.json.id || e.id === sr.json.id));
    assert.equal(listA.json.total, listA.json.emails.length);
    // /api/logs is an alias and is scoped the same way
    const logsA = await call('/api/logs?limit=200', { auth: { key: a.key } });
    assert.deepEqual(logsA.json.emails.map(e => e.id).sort(), listA.json.emails.map(e => e.id).sort());
    // filters combine with the scope
    const search = await call(`/api/emails?q=${encodeURIComponent(sb.subject)}`, { auth: { key: a.key } });
    assert.equal(search.json.total, 0);

    const own = await call(`/api/emails/${sa.json.id}`, { auth: { key: a.key } });
    assert.equal(own.status, 200);
    assert.equal(own.json.email.api_key_id, a.id);
    for (const other of [sb.json.id, sr.json.id]) {
      const res = await call(`/api/emails/${other}`, { auth: { key: a.key } });
      assert.equal(res.status, 404);
      const viaLogs = await call(`/api/logs/${other}`, { auth: { key: a.key } });
      assert.equal(viaLogs.status, 404);
    }

    const rootList = (await call('/api/emails?limit=200', { auth: { key: ROOT_KEY } })).json.emails.map(e => e.id);
    for (const s of [sa, sb, sr]) assert.ok(rootList.includes(s.json.id));
    const rootDetail = await call(`/api/emails/${sb.json.id}`, { auth: { key: ROOT_KEY } });
    assert.equal(rootDetail.status, 200);
    assert.equal(rootDetail.json.email.api_key_id, b.id);
    const dash = await call(`/api/emails/${sa.json.id}`, { auth: { token } });
    assert.equal(dash.status, 200, 'dashboard sessions see every email');
  });

  test('GET /api/status stays global for managed keys', async () => {
    const k = await mk({ label: 'status' });
    const res = await call('/api/status', { auth: { key: k.key } });
    assert.equal(res.status, 200);
    const own = await call('/api/emails', { auth: { key: k.key } });
    assert.equal(own.json.total, 0, 'the new key has sent nothing');
    const total = (s) => s.queued + s.sending + s.sent + s.failed;
    assert.ok(total(res.json) > 0, 'status counts every email, not only the key\'s own');
  });

  test('idempotency keys are scoped per API key (no cross-key 409 or oracle)', async () => {
    const a = await mk({ label: 'idem A' });
    const b = await mk({ label: 'idem B' });
    const idem = `keys-test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = { subject: uniqueSubject('idem'), idempotency_key: idem };

    const first = await signedSend(a, payload);
    assert.equal(first.status, 202, first.text);
    // Same key from a different API key: independent namespace -> queues a separate email (no 409, no oracle).
    const second = await signedSend(b, payload);
    assert.equal(second.status, 202, second.text);
    assert.equal(second.json.idempotent_replay, false);
    assert.notEqual(second.json.id, first.json.id);
    // Each owner can replay their own email independently.
    const replayA = await signedSend(a, payload);
    assert.equal(replayA.status, 200);
    assert.equal(replayA.json.idempotent_replay, true);
    assert.equal(replayA.json.id, first.json.id);
    const replayB = await signedSend(b, payload);
    assert.equal(replayB.status, 200);
    assert.equal(replayB.json.idempotent_replay, true);
    assert.equal(replayB.json.id, second.json.id);
    // Same key + different content from the same owner: 409 conflict with their own email id.
    const changed = await signedSend(a, { ...payload, subject: uniqueSubject('idem-changed') });
    assert.equal(changed.status, 409);
    assert.equal(changed.json.code, 'idempotency_key_conflict');
    assert.equal(changed.json.id, first.json.id);
    // Both A and B queued independent emails.
    assert.equal((await emailsBySubject(payload.subject)).length, 2);
  });
});

describe('admin endpoints are closed to API keys', () => {
  test('managed keys get 403 forbidden', async () => {
    const k = await mk({ label: 'no admin' });
    const sent = await signedSend(k, {});
    assert.equal(sent.status, 202);
    const calls = [
      ['GET', '/api/keys'],
      ['GET', '/api/providers'],
      ['POST', '/api/providers', { name: 'x', type: 'resend', from_email: 'x@example.com', credentials: { api_key: 'test' } }],
      ['PUT', '/api/providers', { id: 'x', name: 'y' }],
      ['DELETE', '/api/providers?id=nothing'],
      ['POST', '/api/providers/set-default', { id: 'x' }],
      ['POST', '/api/providers/test', { id: 'x' }],
      ['DELETE', `/api/emails/${sent.json.id}`],
      ['GET', '/api/api-keys'],
      ['POST', '/api/api-keys', { label: 'escalate' }],
      ['PATCH', `/api/api-keys/${k.id}`, { allowed_from: null }],
      ['DELETE', `/api/api-keys/${k.id}`],
    ];
    for (const [method, path, body] of calls) {
      const res = await call(path, { method, body, auth: { key: k.key } });
      assert.equal(res.status, 403, `${method} ${path}: ${res.text}`);
      assert.equal(res.json.code, 'forbidden', `${method} ${path}`);
    }
    // The email survived the DELETE attempt, and the key survived the revoke attempt.
    assert.equal((await call(`/api/emails/${sent.json.id}`, { auth: { key: k.key } })).status, 200);
    assert.equal((await call('/api/status', { auth: { key: k.key } })).status, 200);
  });

  test('api-key endpoints need credentials at all', async () => {
    assert.equal((await call('/api/api-keys')).status, 401);
    assert.equal((await call('/api/api-keys', { method: 'POST', body: { label: 'x' } })).status, 401);
  });
});

describe('cross-origin access', () => {
  test('managed keys use the same CORS rules; api-keys endpoints are never cross-origin', async () => {
    const send = await call('/api/send', { method: 'OPTIONS', headers: { Origin: 'https://app.example.com', 'Access-Control-Request-Method': 'POST' } });
    assert.ok(send.headers.get('access-control-allow-origin'));
    const admin = await call('/api/api-keys', { method: 'OPTIONS', headers: { Origin: 'https://app.example.com', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(admin.headers.get('access-control-allow-origin'), null);
  });
});

describe('api-key-only mode (optional second worker)', { skip: OPEN_BASE ? false : 'set UNSENT_E2E_APIKEYONLY_URL to a worker started in api-key-only mode' }, () => {
  test('env key sends unsigned; a managed key sends unsigned too and its allowed_from still applies', async () => {
    const rootRes = await plainSend(ROOT_KEY, {}, OPEN_BASE);
    assert.equal(rootRes.status, 202, rootRes.text);
    // Managed keys exist per worker (separate DB): create one here through that worker's admin API.
    const login = await call('/api/auth/login', { method: 'POST', base: OPEN_BASE, body: { username: process.env.UNSENT_E2E_ADMIN_USER, password: process.env.UNSENT_E2E_ADMIN_PASSWORD } });
    const t2 = login.json.token;
    const made = await call('/api/api-keys', { method: 'POST', base: OPEN_BASE, auth: { token: t2 }, body: { label: 'open', allowed_from: [ENV_FROM] } });
    assert.equal(made.status, 201);
    const key = made.json.key;
    const ok = await plainSend(key, {}, OPEN_BASE);
    assert.equal(ok.status, 202, ok.text);
    const denied = await plainSend(key, { from: 'attacker@example.com' }, OPEN_BASE);
    assert.equal(denied.status, 403);
    assert.equal(denied.json.code, 'sender_not_allowed');
    const wrong = await plainSend('unk_' + 'b'.repeat(40), {}, OPEN_BASE);
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.code, 'invalid_api_key');
    await call(`/api/api-keys/${made.json.api_key.id}`, { method: 'DELETE', base: OPEN_BASE, auth: { token: t2 } });
  });
});
