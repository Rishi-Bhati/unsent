import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  adminLogin,
  apiRequest,
  clearProviderRequests,
  clearSinkMails,
  createProvider,
  deleteProvider,
  getEnv,
  readProviderRequests,
  readSinkMails,
  signedSend,
  waitForEmailStatus,
} from './helpers.mjs';

test('GET /api/health responds ok', async () => {
  const res = await apiRequest('GET', '/api/health', { noAuth: true });
  assert.equal(res.status, 200);
  assert.equal(res.data.status, 'ok');
  assert.equal(res.data.d1, 'bound');
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(res.data.version, pkg.version, 'src/version.ts SERVER_VERSION matches package.json');
  assert.deepEqual(res.data.features, { u1: true, u2: true, u3: true, u4: true, u5: true, u6: true });
});

test('basic send via env SMTP reaches the local SMTP sink', async () => {
  clearSinkMails();
  const tag = `smoke-smtp-${Date.now()}`;
  const sendRes = await signedSend({
    to: [`rcpt-${tag}@example.com`],
    subject: `Smoke SMTP ${tag}`,
    html: `<p>Hello ${tag}</p>`,
    from: getEnv().from,
  });
  assert.equal(sendRes.status, 202, sendRes.rawText);
  const email = await waitForEmailStatus(sendRes.data.id, ['sent']);
  assert.equal(email.status, 'sent');

  const mails = readSinkMails();
  const found = mails.find((m) => (m.raw || '').includes(tag));
  assert.ok(found, 'expected SMTP sink to receive the message');
  assert.ok((found.rcpt || []).includes(`rcpt-${tag}@example.com`));
});

test('send through a fake HTTP provider (resend) reaches the fake provider server', async () => {
  clearProviderRequests();
  const token = await adminLogin();
  const providerId = `smoke_resend_${Date.now()}`;
  const fromEmail = `smoke-resend@e2e.test`;
  await createProvider(token, {
    id: providerId,
    name: 'Smoke Resend',
    type: 'resend',
    from_email: fromEmail,
    from_name: 'Smoke Tester',
    credentials: { api_key: 're_test_smoke_key' },
    routing_policy: 'direct_only',
  });

  try {
    const tag = `smoke-http-${Date.now()}`;
    const sendRes = await signedSend({
      to: [`http-${tag}@example.com`],
      subject: `Smoke Resend ${tag}`,
      html: `<p>Hello HTTP ${tag}</p>`,
      provider_id: providerId,
    });
    assert.equal(sendRes.status, 202, sendRes.rawText);
    const email = await waitForEmailStatus(sendRes.data.id, ['sent']);
    assert.equal(email.status, 'sent');

    const reqs = readProviderRequests();
    const match = reqs.find((r) => r.provider === 'resend' && r.json?.subject === `Smoke Resend ${tag}`);
    assert.ok(match, 'expected fake provider to record resend request');
    assert.deepEqual(match.json.to, [`http-${tag}@example.com`]);
  } finally {
    await deleteProvider(token, providerId);
  }
});
