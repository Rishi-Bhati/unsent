// GET /api/senders (contract U2). Needs a worker from scripts/e2e-server.sh:
//   eval "$(scripts/e2e-server.sh start 8850)"
//   node --test --test-concurrency=1 test/server/keys.test.mjs test/server/senders.test.mjs
//
// This file creates ACTIVE providers with dummy credentials, so it never queues an email (nothing could
// be delivered through them anyway); it removes its providers when done.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  ROOT_KEY, ENV_FROM,
  requireServer, call, adminToken, createKey, revokeKey, createProvider, deleteProvider, findLeaks,
} from './keys-helpers.mjs';

requireServer();

// Dummy credential values: none of them may ever appear in a /api/senders response.
const SECRETS = {
  resend: 're_dummyRESENDsecret_0001',
  sendgrid: 'SG.dummySENDGRIDsecret_0002',
  postmark: 'pm-dummy-POSTMARK-token-0003',
  mailgun: 'key-dummyMAILGUNsecret0004',
  smtpPassword: 'smtp-dummy-PASSWORD-0005',
  smtpUser: 'smtp-dummy-user-0006',
};
const SECRET_VALUES = Object.values(SECRETS);

let token;
const providerIds = [];
const keyIds = [];

async function addProvider(p) {
  const created = await createProvider(token, p);
  providerIds.push(created.id);
  return created;
}
const senders = async (auth) => {
  const res = await call('/api/senders', { auth });
  assert.equal(res.status, 200, res.text);
  return res.json;
};
const byEmail = (body, email) => body.senders.find(s => s.email === email);
const emails = (body) => body.senders.map(s => s.email).sort();

before(async () => {
  token = await adminToken();
  const existing = (await call('/api/providers', { auth: { token } })).json.providers || [];
  assert.equal(existing.length, 0, 'start from a worker with no providers');

  // With no active D1 provider, the env SMTP fallback sender is the one usable from address.
  const bare = await senders({ key: ROOT_KEY });
  assert.deepEqual(bare.senders, [{
    email: ENV_FROM, name: null, requires_provider_id: false,
    providers: [{ id: null, name: 'Environment SMTP', type: 'smtp', routing_policy: 'priority',
      is_default: false, priority: null, daily_limit: 0, daily_sent_today: null }],
  }]);

  await addProvider({ id: 'sd_resend_news', name: 'Resend main', type: 'resend', from_email: 'News@Example.com', from_name: 'Example News', priority: 1, is_default: true, daily_limit: 100, credentials: { api_key: SECRETS.resend } });
  await addProvider({ id: 'sd_sendgrid_news', name: 'SendGrid backup', type: 'sendgrid', from_email: 'news@example.com', from_name: 'Other Name', priority: 2, credentials: { api_key: SECRETS.sendgrid } });
  await addProvider({ id: 'sd_postmark_direct', name: 'Postmark direct', type: 'postmark', from_email: 'direct@example.com', routing_policy: 'direct_only', priority: 1, credentials: { server_token: SECRETS.postmark } });
  await addProvider({ id: 'sd_resend_mixed_d', name: 'Mixed direct', type: 'resend', from_email: 'mixed@example.com', routing_policy: 'direct_only', priority: 5, credentials: { api_key: SECRETS.resend } });
  await addProvider({ id: 'sd_sendgrid_mixed_p', name: 'Mixed priority', type: 'sendgrid', from_email: 'mixed@example.com', priority: 6, credentials: { api_key: SECRETS.sendgrid } });
  await addProvider({ id: 'sd_smtp_last', name: 'SMTP last resort', type: 'smtp', from_email: 'smtp@example.com', routing_policy: 'last_resort', priority: 9, daily_limit: 10, credentials: { host: 'smtp.example.com', port: 587, username: SECRETS.smtpUser, password: SECRETS.smtpPassword } });
  await addProvider({ id: 'sd_mailgun_off', name: 'Mailgun off', type: 'mailgun', from_email: 'off@example.com', is_active: false, priority: 3, credentials: { api_key: SECRETS.mailgun, domain: 'mg.example.com' } });
});

after(async () => {
  for (const id of keyIds) await revokeKey(token, id);
  for (const id of providerIds) await deleteProvider(token, id);
});

describe('GET /api/senders for the root key', () => {
  test('groups active providers by lowercased address; env fallback hidden once a provider is active', async () => {
    const body = await senders({ key: ROOT_KEY });
    assert.deepEqual(emails(body), ['direct@example.com', 'mixed@example.com', 'news@example.com', 'smtp@example.com'].sort());
    assert.ok(!byEmail(body, 'off@example.com'), 'inactive provider is excluded');

    const news = byEmail(body, 'news@example.com');
    assert.equal(news.name, 'Example News', 'first non-empty from_name');
    assert.equal(news.requires_provider_id, false);
    assert.deepEqual(news.providers.map(p => p.id), ['sd_resend_news', 'sd_sendgrid_news']);
    assert.deepEqual(news.providers[0], {
      id: 'sd_resend_news', name: 'Resend main', type: 'resend', routing_policy: 'priority',
      is_default: true, priority: 1, daily_limit: 100, daily_sent_today: 0,
    });
    assert.equal(news.providers[1].is_default, false);

    assert.equal(byEmail(body, ENV_FROM), undefined, 'env sender cannot be chosen while providers are active');

    const smtp = byEmail(body, 'smtp@example.com');
    assert.equal(smtp.providers[0].routing_policy, 'last_resort');
    assert.equal(smtp.providers[0].daily_limit, 10);
    assert.equal(smtp.requires_provider_id, false);
    assert.equal(smtp.name, null, 'no from_name anywhere → null');

    assert.deepEqual(body.api_key, { id: 'root', label: 'Environment key', restricted: false });
    assert.equal(body.default_sender, 'news@example.com');
    assert.deepEqual(Object.keys(body).sort(), ['api_key', 'default_sender', 'senders']);
    for (const s of body.senders) {
      assert.deepEqual(Object.keys(s).sort(), ['email', 'name', 'providers', 'requires_provider_id']);
      for (const p of s.providers) {
        assert.deepEqual(Object.keys(p).sort(), ['daily_limit', 'daily_sent_today', 'id', 'is_default', 'name', 'priority', 'routing_policy', 'type']);
      }
    }
  });

  test('direct_only addresses require a provider_id; mixed addresses do not', async () => {
    const body = await senders({ key: ROOT_KEY });
    assert.equal(byEmail(body, 'direct@example.com').requires_provider_id, true);
    assert.equal(byEmail(body, 'mixed@example.com').requires_provider_id, false);
    assert.equal(byEmail(body, 'mixed@example.com').providers.length, 2);
  });

  test('the response never contains credentials, in key names or values', async () => {
    for (const auth of [{ key: ROOT_KEY }, { token }]) {
      const res = await call('/api/senders', { auth });
      assert.equal(res.status, 200);
      assert.deepEqual(findLeaks(res.json, SECRET_VALUES), []);
      for (const needle of [...SECRET_VALUES, 'credentials_json', 'credentials', 'password', 'server_token', 'webhook', 'encrypted']) {
        assert.ok(!res.text.includes(needle), `response contains ${needle}`);
      }
    }
    // A managed key's response must not reveal key material either.
    const k = await createKey(token, { label: 'leak check' });
    keyIds.push(k.id);
    const res = await call('/api/senders', { auth: { key: k.key } });
    assert.deepEqual(findLeaks(res.json, [...SECRET_VALUES, k.key, k.secret]), []);
    assert.ok(!res.text.includes(k.key) && !res.text.includes(k.secret));
  });

  test('inactive providers drop out and the default sender follows the first active provider', async () => {
    const off = await call('/api/providers', { method: 'PUT', auth: { token }, body: { id: 'sd_resend_news', is_active: false } });
    assert.equal(off.status, 200);
    let body = await senders({ key: ROOT_KEY });
    assert.deepEqual(byEmail(body, 'news@example.com').providers.map(p => p.id), ['sd_sendgrid_news']);
    assert.equal(byEmail(body, 'news@example.com').name, 'Other Name');
    assert.equal(body.default_sender, 'news@example.com', 'first-priority active provider takes over');

    const offToo = await call('/api/providers', { method: 'PUT', auth: { token }, body: { id: 'sd_sendgrid_news', is_active: false } });
    assert.equal(offToo.status, 200);
    body = await senders({ key: ROOT_KEY });
    assert.ok(!byEmail(body, 'news@example.com'));
    assert.equal(body.default_sender, 'mixed@example.com');

    for (const id of ['sd_resend_news', 'sd_sendgrid_news']) {
      await call('/api/providers', { method: 'PUT', auth: { token }, body: { id, is_active: true } });
    }
    body = await senders({ key: ROOT_KEY });
    assert.ok(byEmail(body, 'news@example.com'));
  });
});

describe('GET /api/senders for other callers', () => {
  test('dashboard session sees everything and no key identity', async () => {
    const body = await senders({ token });
    assert.equal(emails(body).length, 4);
    assert.deepEqual(body.api_key, { id: null, label: 'Dashboard session', restricted: false });
  });

  test('an unrestricted managed key sees every sender', async () => {
    const k = await createKey(token, { label: 'open key' });
    keyIds.push(k.id);
    const body = await senders({ key: k.key });
    assert.equal(emails(body).length, 4);
    assert.deepEqual(body.api_key, { id: k.id, label: 'open key', restricted: false });
  });

  test('a restricted key only sees its allowed addresses (case-insensitive) and its own default', async () => {
    const k = await createKey(token, { label: 'bydel 1', allowed_from: ['NEWS@example.com', 'gone@example.com', 'off@example.com'] });
    keyIds.push(k.id);
    const body = await senders({ key: k.key });
    assert.deepEqual(emails(body), ['news@example.com'], 'unlisted, inactive and unknown addresses are not shown');
    assert.deepEqual(body.api_key, { id: k.id, label: 'bydel 1', restricted: true });
    assert.equal(body.default_sender, 'news@example.com');

    const k2 = await createKey(token, { label: 'bydel 2', allowed_from: ['off@example.com', 'direct@example.com', 'news@example.com'] });
    keyIds.push(k2.id);
    const b2 = await senders({ key: k2.key });
    assert.deepEqual(emails(b2), ['direct@example.com', 'news@example.com']);
    assert.equal(b2.default_sender, 'direct@example.com', 'the first allowed address that is listed');
    assert.equal(byEmail(b2, 'direct@example.com').requires_provider_id, true);

    const k3 = await createKey(token, { label: 'nothing', allowed_from: ['nobody@example.com'] });
    keyIds.push(k3.id);
    const b3 = await senders({ key: k3.key });
    assert.deepEqual(b3.senders, []);
    assert.equal(b3.default_sender, null);

    // The env fallback sender is not listed while providers are active, for restricted keys either.
    const k4 = await createKey(token, { label: 'env only', allowed_from: [ENV_FROM] });
    keyIds.push(k4.id);
    const b4 = await senders({ key: k4.key });
    assert.deepEqual(emails(b4), []);
    assert.equal(b4.default_sender, null);

    for (const body of [b2, b3, b4]) assert.deepEqual(findLeaks(body, SECRET_VALUES), []);
  });

  test('changing allowed_from changes the answer; revoked keys are rejected', async () => {
    const k = await createKey(token, { label: 'changing', allowed_from: ['news@example.com'] });
    keyIds.push(k.id);
    await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { allowed_from: ['smtp@example.com'] } });
    assert.deepEqual(emails(await senders({ key: k.key })), ['smtp@example.com']);
    await call(`/api/api-keys/${k.id}`, { method: 'PATCH', auth: { token }, body: { allowed_from: null } });
    assert.equal(emails(await senders({ key: k.key })).length, 4);
    await revokeKey(token, k.id);
    const res = await call('/api/senders', { auth: { key: k.key } });
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'invalid_api_key');
  });

  test('requires credentials', async () => {
    assert.equal((await call('/api/senders')).status, 401);
    assert.equal((await call('/api/senders', { auth: { key: 'wrong' } })).status, 401);
    // Only GET exists
    assert.equal((await call('/api/senders', { method: 'POST', auth: { key: ROOT_KEY }, body: {} })).status, 404);
  });
});

describe('cross-origin access', () => {
  test('GET /api/senders is offered cross-origin like the other SDK GET endpoints', async () => {
    const pre = await call('/api/senders', { method: 'OPTIONS', headers: { Origin: 'https://app.example.com', 'Access-Control-Request-Method': 'GET' } });
    assert.equal(pre.status, 204);
    assert.ok(pre.headers.get('access-control-allow-origin'));
    assert.match(pre.headers.get('access-control-allow-headers') || '', /X-API-Key/i);
    const res = await call('/api/senders', { auth: { key: ROOT_KEY }, headers: { Origin: 'https://app.example.com' } });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('access-control-allow-origin'));
    // …but a POST preflight for it is not allowed
    const post = await call('/api/senders', { method: 'OPTIONS', headers: { Origin: 'https://app.example.com', 'Access-Control-Request-Method': 'POST' } });
    assert.equal(post.headers.get('access-control-allow-origin'), null);
  });
});
