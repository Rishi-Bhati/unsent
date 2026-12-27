import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac, generateKeyPairSync, sign as cryptoSign, randomBytes } from 'node:crypto';
import {
  getEnv,
  apiRequest,
  adminLogin,
  createProvider,
  deleteProvider,
  signedSend,
  waitForEmailStatus,
  readProviderRequests,
  clearProviderRequests,
} from './helpers.mjs';

function verifyUnsentSignature(headers, rawBody, secret) {
  const id = headers['unsent-webhook-id'];
  const ts = headers['unsent-webhook-timestamp'];
  const sigHeader = headers['unsent-signature'] || '';
  assert.ok(id && /^evt_[0-9a-f]{32}$/.test(id), `expected evt_<32 hex>, got ${id}`);
  assert.ok(ts && /^\d+$/.test(ts), `expected unix seconds timestamp, got ${ts}`);
  const expected = createHmac('sha256', secret)
    .update(`${id}.${ts}.${rawBody}`, 'utf8')
    .digest('hex');
  const tokens = sigHeader.trim().split(/\s+/);
  return {
    matched: tokens.includes(`v1=${expected}`),
    tokens,
    expected: `v1=${expected}`,
  };
}

function createReceiver() {
  const received = [];
  let nextStatuses = [];

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = JSON.parse(rawBody); } catch {}
      const status = nextStatuses.length > 0 ? nextStatuses.shift() : 200;
      received.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        rawBody,
        json,
        respondedStatus: status,
      });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: status >= 200 && status < 300 }));
    });
  });

  return {
    received,
    queueStatus(...statuses) {
      nextStatuses.push(...statuses);
    },
    clear() {
      received.length = 0;
      nextStatuses = [];
    },
    async start() {
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      return `http://127.0.0.1:${addr.port}`;
    },
    async stop() {
      await new Promise(resolve => server.close(resolve));
    },
    async waitFor(predicate, timeoutMs = 10000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = received.find(predicate);
        if (hit) return hit;
        await new Promise(r => setTimeout(r, 80));
      }
      throw new Error(`Timed out waiting for webhook delivery (received ${received.length} total)`);
    },
  };
}

async function createWebhook(token, body) {
  const res = await apiRequest('POST', '/api/webhooks', { token, body });
  assert.equal(res.status, 201, `createWebhook failed (${res.status}): ${res.rawText}`);
  return res.data;
}

async function deleteWebhook(token, id) {
  await apiRequest('DELETE', `/api/webhooks/${id}`, { token });
}

describe('U4: signed status webhooks and inbound provider events', () => {
  let token;
  let receiver;
  let receiverUrl;
  const createdWebhookIds = [];
  const createdProviderIds = [];
  const createdKeyIds = [];

  before(async () => {
    token = await adminLogin();
    receiver = createReceiver();
    receiverUrl = await receiver.start();
  });

  after(async () => {
    for (const id of createdWebhookIds) {
      await deleteWebhook(token, id).catch(() => {});
    }
    for (const id of createdProviderIds) {
      await deleteProvider(token, id).catch(() => {});
    }
    for (const id of createdKeyIds) {
      await apiRequest('DELETE', `/api/api-keys/${id}`, { token }).catch(() => {});
    }
    if (receiver) await receiver.stop();
  });

  test('admin-only access, CRUD, validation, and secret never leaked in listings', async () => {
    // Root API key -> 403 forbidden
    const rootRes = await apiRequest('GET', '/api/webhooks');
    assert.equal(rootRes.status, 403);
    assert.equal(rootRes.data.code, 'forbidden');

    // Unauthenticated -> 401
    const unauthRes = await apiRequest('GET', '/api/webhooks', { noAuth: true });
    assert.equal(unauthRes.status, 401);

    // Invalid URL -> 400 invalid_webhook_url
    const badUrl = await apiRequest('POST', '/api/webhooks', {
      token,
      body: { url: 'ftp://example.com/hook' },
    });
    assert.equal(badUrl.status, 400);
    assert.equal(badUrl.data.code, 'invalid_webhook_url');

    // Unknown event -> 400 validation_error
    const badEvent = await apiRequest('POST', '/api/webhooks', {
      token,
      body: { url: `${receiverUrl}/crud`, events: ['email.unknown'] },
    });
    assert.equal(badEvent.status, 400);
    assert.equal(badEvent.data.code, 'validation_error');

    // Unknown api_key_id -> 400 validation_error
    const badKey = await apiRequest('POST', '/api/webhooks', {
      token,
      body: { url: `${receiverUrl}/crud`, api_key_id: 'key_deadbeef' },
    });
    assert.equal(badKey.status, 400);
    assert.equal(badKey.data.code, 'validation_error');

    // Create webhook
    const created = await createWebhook(token, {
      url: `${receiverUrl}/crud`,
      description: 'Test CRUD webhook',
    });
    const whId = created.webhook.id;
    assert.match(whId, /^wh_[0-9a-f]+$/);
    assert.match(created.secret, /^whsec_[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(created.webhook.events, [
      'email.sent',
      'email.failed',
      'email.bounced',
      'email.complained',
      'email.delivered',
    ]);
    assert.equal(created.webhook.is_active, true);
    assert.equal(created.webhook.secret, undefined);

    // GET /api/webhooks must never include secret
    const listRes = await apiRequest('GET', '/api/webhooks', { token });
    assert.equal(listRes.status, 200);
    const found = listRes.data.webhooks.find(w => w.id === whId);
    assert.ok(found, 'created webhook appears in list');
    assert.equal(found.secret, undefined);
    assert.equal(found.secret_encrypted, undefined);
    assert.equal(found.previous_secret_encrypted, undefined);
    assert.ok(!listRes.rawText.includes(created.secret), 'raw secret must not appear anywhere in GET /api/webhooks');

    // PATCH
    const patchRes = await apiRequest('PATCH', `/api/webhooks/${whId}`, {
      token,
      body: { description: 'Updated desc', events: ['email.sent'], is_active: false },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.webhook.description, 'Updated desc');
    assert.deepEqual(patchRes.data.webhook.events, ['email.sent']);
    assert.equal(patchRes.data.webhook.is_active, false);

    // DELETE
    const delRes = await apiRequest('DELETE', `/api/webhooks/${whId}`, { token });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.success, true);

    // Deleted -> 404
    const missingRes = await apiRequest('DELETE', `/api/webhooks/${whId}`, { token });
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.data.code, 'not_found');
  });

  test('webhook.test endpoint and secret rotation (both signatures present)', async () => {
    receiver.clear();
    const { webhook, secret: secret1 } = await createWebhook(token, {
      url: `${receiverUrl}/test-ping`,
    });
    createdWebhookIds.push(webhook.id);

    const testRes = await apiRequest('POST', `/api/webhooks/${webhook.id}/test`, { token });
    assert.equal(testRes.status, 200);
    assert.equal(testRes.data.delivered, true);
    assert.equal(testRes.data.status, 200);
    assert.equal(testRes.data.error, null);

    const req1 = await receiver.waitFor(r => r.url === '/test-ping' && r.json?.type === 'webhook.test');
    assert.equal(req1.headers['user-agent'], 'Unsent-Webhooks/1');
    assert.deepEqual(req1.json.data, { message: 'test' });
    const v1 = verifyUnsentSignature(req1.headers, req1.rawBody, secret1);
    assert.equal(v1.matched, true, 'webhook.test signature verifies with secret1');

    // Rotate secret
    receiver.clear();
    const rotRes = await apiRequest('POST', `/api/webhooks/${webhook.id}/rotate-secret`, { token });
    assert.equal(rotRes.status, 200);
    const secret2 = rotRes.data.secret;
    assert.match(secret2, /^whsec_[A-Za-z0-9_-]{43}$/);
    assert.notEqual(secret2, secret1);

    // Test again: both new and old signatures must be present, new first
    const testRes2 = await apiRequest('POST', `/api/webhooks/${webhook.id}/test`, { token });
    assert.equal(testRes2.status, 200);
    assert.equal(testRes2.data.delivered, true);

    const req2 = await receiver.waitFor(r => r.url === '/test-ping' && r.json?.type === 'webhook.test');
    const checkNew = verifyUnsentSignature(req2.headers, req2.rawBody, secret2);
    const checkOld = verifyUnsentSignature(req2.headers, req2.rawBody, secret1);
    assert.equal(checkNew.tokens.length, 2, 'rotation sends 2 signatures');
    assert.equal(checkNew.tokens[0], checkNew.expected, 'new secret signature is first');
    assert.equal(checkOld.tokens[1], checkOld.expected, 'old secret signature is second');

    // Clean up so this webhook doesn't receive later tests' events
    await deleteWebhook(token, webhook.id);
  });

  test('signed email.sent, provider_message_id, and retry after 500 via scheduled cron', async () => {
    receiver.clear();
    clearProviderRequests();

    const resendProv = await createProvider(token, {
      id: `wh_resend_${Date.now()}`,
      name: 'Webhook Resend',
      type: 'resend',
      from_email: 'wh-resend@example.test',
      from_name: 'WH Resend',
      credentials: { api_key: 're_test_ok_123456' },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(resendProv.id);

    const { webhook, secret } = await createWebhook(token, {
      url: `${receiverUrl}/sent-retry`,
      events: ['email.sent'],
    });
    createdWebhookIds.push(webhook.id);

    // Make the first webhook POST fail with 500, second succeed with 200
    receiver.queueStatus(500, 200);

    const sendRes = await signedSend({
      to: 'alice@example.test',
      subject: 'Signed webhook test',
      html: '<p>Secret body should not leak to webhook</p>',
      provider_id: resendProv.id,
      idempotency_key: `wh-sent-${Date.now()}`,
    });
    assert.equal(sendRes.status, 202, sendRes.rawText);
    const emailId = sendRes.data.id;

    const email = await waitForEmailStatus(emailId, ['sent']);
    assert.ok(email.provider_message_id && email.provider_message_id.startsWith('re_'), `expected re_* provider_message_id, got ${email.provider_message_id}`);

    // Verify GET /api/emails list also includes provider_message_id
    const listEmails = await apiRequest('GET', '/api/emails?limit=10');
    const listed = listEmails.data.emails.find(e => e.id === emailId);
    assert.equal(listed.provider_message_id, email.provider_message_id);

    // Wait for first (failed 500) delivery attempt
    const attempt1 = await receiver.waitFor(r => r.url === '/sent-retry' && r.json?.data?.email_id === emailId);
    assert.equal(attempt1.respondedStatus, 500);
    assert.equal(verifyUnsentSignature(attempt1.headers, attempt1.rawBody, secret).matched, true);
    assert.equal(attempt1.json.type, 'email.sent');
    assert.equal(attempt1.json.data.status, 'sent');
    assert.equal(attempt1.json.data.provider.id, resendProv.id);
    assert.equal(attempt1.json.data.provider_message_id, email.provider_message_id);
    assert.ok(!attempt1.rawBody.includes('Secret body should not leak'), 'webhook payload must not contain email body');

    // Wait past WEBHOOK_RETRY_DELAY_MS (300ms) and trigger cron /__scheduled
    await new Promise(r => setTimeout(r, 450));
    const { baseUrl } = getEnv();
    const cronRes = await fetch(`${baseUrl}/__scheduled`);
    assert.equal(cronRes.status, 200, 'cron /__scheduled should succeed');

    // Wait for second (200) delivery attempt with the SAME Unsent-Webhook-Id
    const attempt2 = await receiver.waitFor(
      r => r.url === '/sent-retry' && r.json?.data?.email_id === emailId && r.respondedStatus === 200
    );
    assert.equal(
      attempt2.headers['unsent-webhook-id'],
      attempt1.headers['unsent-webhook-id'],
      'retry must reuse the same Unsent-Webhook-Id'
    );
    assert.equal(verifyUnsentSignature(attempt2.headers, attempt2.rawBody, secret).matched, true);

    // Check deliveries endpoint
    const delivRes = await apiRequest('GET', `/api/webhooks/${webhook.id}/deliveries?limit=10`, { token });
    assert.equal(delivRes.status, 200);
    const deliv = delivRes.data.deliveries.find(d => d.event_id === attempt1.headers['unsent-webhook-id']);
    assert.ok(deliv, 'delivery record exists');
    assert.equal(deliv.status, 'delivered');
    assert.equal(deliv.attempts, 2);
    assert.equal(deliv.last_status, 200);

    await deleteWebhook(token, webhook.id);
  });

  test('email.failed is not emitted on interim failure, but IS emitted on permanent failure', async () => {
    receiver.clear();
    const { webhook, secret } = await createWebhook(token, {
      url: `${receiverUrl}/failed-only`,
      events: ['email.failed'],
    });
    createdWebhookIds.push(webhook.id);

    // 1. Interim failure (first of several tries) should NOT emit email.failed
    const failProv = await createProvider(token, {
      id: `wh_fail_${Date.now()}`,
      name: 'Always Fail Resend',
      type: 'resend',
      from_email: 'fail-interim@example.test',
      credentials: { api_key: 'fail' },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(failProv.id);

    const interimSend = await signedSend({
      to: 'bob@example.test',
      subject: 'Interim failure test',
      html: '<p>interim</p>',
      provider_id: failProv.id,
    });
    assert.equal(interimSend.status, 202);
    // It waits for its next try as `queued`.
    let interimEmail;
    for (let i = 0; i < 100 && !interimEmail?.attempts; i++) {
      await new Promise(r => setTimeout(r, 100));
      interimEmail = (await apiRequest('GET', `/api/emails/${interimSend.data.id}`)).data.email;
    }
    assert.equal(interimEmail.status, 'queued');
    assert.equal(interimEmail.attempts, 1);

    // Brief wait to ensure no webhook was sent for the interim failure
    await new Promise(r => setTimeout(r, 400));
    const interimHook = receiver.received.find(r => r.json?.data?.email_id === interimSend.data.id);
    assert.equal(interimHook, undefined, 'interim failure must not emit email.failed');

    // 2. Permanent failure (inactive explicit provider when queue picks it up) MUST emit email.failed
    const delayProv = await createProvider(token, {
      id: `wh_delay_${Date.now()}`,
      name: 'Delay Then Deactivate',
      type: 'resend',
      from_email: 'delay-deact@example.test',
      credentials: { api_key: 'delay:700' },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(delayProv.id);

    const firstSend = await signedSend({
      to: 'first@example.test',
      subject: 'Holds queue busy',
      html: '<p>first</p>',
      provider_id: delayProv.id,
    });
    assert.equal(firstSend.status, 202);

    const secondSend = await signedSend({
      to: 'second@example.test',
      subject: 'Will hit inactive explicit provider',
      html: '<p>second</p>',
      provider_id: delayProv.id,
    });
    assert.equal(secondSend.status, 202);

    // Deactivate provider while firstSend is still in flight (700ms delay)
    const deactRes = await apiRequest('PUT', '/api/providers', {
      token,
      body: { id: delayProv.id, is_active: false },
    });
    assert.equal(deactRes.status, 200);

    const secondEmail = await waitForEmailStatus(secondSend.data.id, ['failed']);
    assert.equal(secondEmail.status, 'failed');

    const failHook = await receiver.waitFor(
      r => r.url === '/failed-only' && r.json?.type === 'email.failed' && r.json?.data?.email_id === secondSend.data.id
    );
    assert.equal(verifyUnsentSignature(failHook.headers, failHook.rawBody, secret).matched, true);
    assert.equal(failHook.json.data.status, 'failed');
    assert.ok(failHook.json.data.error && failHook.json.data.error.includes('inactive'), `expected error text, got ${failHook.json.data.error}`);
    assert.equal(failHook.json.data.provider, null);

    await deleteWebhook(token, webhook.id);
  });

  test('api_key_id filtering routes events only to matching webhooks', async () => {
    receiver.clear();
    const prov = await createProvider(token, {
      id: `wh_keyfilter_${Date.now()}`,
      name: 'Key Filter Resend',
      type: 'resend',
      from_email: 'keyfilter@example.test',
      credentials: { api_key: 're_keyfilter_ok' },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(prov.id);

    // Create managed API key
    const keyRes = await apiRequest('POST', '/api/api-keys', {
      token,
      body: { label: 'Webhook filter key', allowed_from: ['keyfilter@example.test'] },
    });
    assert.equal(keyRes.status, 201);
    const managedKey = keyRes.data;
    createdKeyIds.push(managedKey.api_key.id);

    // Managed key cannot access /api/webhooks -> 403 forbidden
    const forbiddenRes = await apiRequest('GET', '/api/webhooks', { apiKey: managedKey.key });
    assert.equal(forbiddenRes.status, 403);
    assert.equal(forbiddenRes.data.code, 'forbidden');

    const whManaged = await createWebhook(token, {
      url: `${receiverUrl}/only-managed`,
      events: ['email.sent'],
      api_key_id: managedKey.api_key.id,
    });
    createdWebhookIds.push(whManaged.webhook.id);

    const whRoot = await createWebhook(token, {
      url: `${receiverUrl}/only-root`,
      events: ['email.sent'],
      api_key_id: 'root',
    });
    createdWebhookIds.push(whRoot.webhook.id);

    // Send with managed key
    const sendManaged = await signedSend(
      { to: 'm@example.test', subject: 'From managed', html: '<p>m</p>', provider_id: prov.id },
      { apiKey: managedKey.key, apiSecret: managedKey.secret }
    );
    assert.equal(sendManaged.status, 202, sendManaged.rawText);
    await waitForEmailStatus(sendManaged.data.id, ['sent']);

    // Send with root key
    const sendRoot = await signedSend({
      to: 'r@example.test',
      subject: 'From root',
      html: '<p>r</p>',
      provider_id: prov.id,
    });
    assert.equal(sendRoot.status, 202, sendRoot.rawText);
    await waitForEmailStatus(sendRoot.data.id, ['sent']);

    const gotManaged = await receiver.waitFor(
      r => r.url === '/only-managed' && r.json?.data?.email_id === sendManaged.data.id
    );
    assert.equal(gotManaged.json.data.api_key_id, managedKey.api_key.id);

    const gotRoot = await receiver.waitFor(
      r => r.url === '/only-root' && r.json?.data?.email_id === sendRoot.data.id
    );
    assert.equal(gotRoot.json.data.api_key_id, 'root');

    // Verify no cross-delivery
    await new Promise(r => setTimeout(r, 300));
    assert.equal(
      receiver.received.find(r => r.url === '/only-managed' && r.json?.data?.email_id === sendRoot.data.id),
      undefined,
      'managed webhook must not receive root email events'
    );
    assert.equal(
      receiver.received.find(r => r.url === '/only-root' && r.json?.data?.email_id === sendManaged.data.id),
      undefined,
      'root webhook must not receive managed email events'
    );

    await deleteWebhook(token, whManaged.webhook.id);
    await deleteWebhook(token, whRoot.webhook.id);
  });

  test('inbound provider events: Resend (Svix), SendGrid (ECDSA P-256), Mailgun (HMAC), Postmark (Basic)', async () => {
    receiver.clear();
    clearProviderRequests();

    const { webhook, secret: whSecret } = await createWebhook(token, {
      url: `${receiverUrl}/inbound-fwd`,
      events: ['email.bounced', 'email.complained', 'email.delivered'],
    });
    createdWebhookIds.push(webhook.id);

    // 1. Setup all 4 providers with webhook verification secrets
    const resendSecretBytes = randomBytes(24);
    const resendWebhookSecret = `whsec_${resendSecretBytes.toString('base64')}`;
    const resendProv = await createProvider(token, {
      id: `in_resend_${Date.now()}`,
      name: 'Inbound Resend',
      type: 'resend',
      from_email: 'in-resend@example.test',
      credentials: { api_key: 're_in_ok', webhook_secret: resendWebhookSecret },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(resendProv.id);

    const { publicKey: sgPubPem, privateKey: sgPrivKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const sgProv = await createProvider(token, {
      id: `in_sg_${Date.now()}`,
      name: 'Inbound SendGrid',
      type: 'sendgrid',
      from_email: 'in-sg@example.test',
      credentials: { api_key: 'sg_in_ok', webhook_public_key: sgPubPem },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(sgProv.id);

    const mgSigningKey = 'mg-signing-key-secret-0123456789';
    const mgProv = await createProvider(token, {
      id: `in_mg_${Date.now()}`,
      name: 'Inbound Mailgun',
      type: 'mailgun',
      from_email: 'in-mg@example.test',
      credentials: { api_key: 'mg_in_ok', domain: 'mg.example.test', webhook_signing_key: mgSigningKey },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(mgProv.id);

    const pmUser = 'pmhookuser';
    const pmPass = 'pmhookpass-secret-999';
    const pmProv = await createProvider(token, {
      id: `in_pm_${Date.now()}`,
      name: 'Inbound Postmark',
      type: 'postmark',
      from_email: 'in-pm@example.test',
      credentials: { server_token: 'pm_in_ok', webhook_username: pmUser, webhook_password: pmPass },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(pmProv.id);

    // Verify GET /api/providers masks all new webhook secrets
    const provList = await apiRequest('GET', '/api/providers', { token });
    assert.equal(provList.status, 200);
    assert.ok(!provList.rawText.includes(resendWebhookSecret), 'resend webhook_secret must be masked');
    assert.ok(!provList.rawText.includes(mgSigningKey), 'mailgun webhook_signing_key must be masked');
    assert.ok(!provList.rawText.includes(pmPass), 'postmark webhook_password must be masked');
    assert.ok(!provList.rawText.includes('BEGIN PUBLIC KEY'), 'sendgrid webhook_public_key must be masked');

    // Unknown provider -> uniform 401 invalid_signature (prevents provider ID enumeration)
    const unknownRes = await apiRequest('POST', '/api/provider-events/does_not_exist', {
      noAuth: true,
      body: {},
    });
    assert.equal(unknownRes.status, 401);
    assert.equal(unknownRes.data.code, 'invalid_signature');

    // Send 1 email per provider so each has a stored provider_message_id and unsent_email_id tag
    const reSend = await signedSend({ to: 're@example.test', subject: 'RE', html: '<p>re</p>', provider_id: resendProv.id });
    const sgSend = await signedSend({ to: 'sg@example.test', subject: 'SG', html: '<p>sg</p>', provider_id: sgProv.id });
    const mgSend = await signedSend({ to: 'mg@example.test', subject: 'MG', html: '<p>mg</p>', provider_id: mgProv.id });
    const pmSend = await signedSend({ to: 'pm@example.test', subject: 'PM', html: '<p>pm</p>', provider_id: pmProv.id });

    const reEmail = await waitForEmailStatus(reSend.data.id, ['sent']);
    const sgEmail = await waitForEmailStatus(sgSend.data.id, ['sent']);
    const mgEmail = await waitForEmailStatus(mgSend.data.id, ['sent']);
    const pmEmail = await waitForEmailStatus(pmSend.data.id, ['sent']);

    assert.ok(reEmail.provider_message_id?.startsWith('re_'));
    assert.ok(sgEmail.provider_message_id?.startsWith('sg_'));
    assert.ok(mgEmail.provider_message_id?.includes('mg_'));
    assert.ok(pmEmail.provider_message_id?.startsWith('pm_'));

    // Verify unsent_email_id tags were sent to fake-provider
    const provReqs = readProviderRequests();
    assert.ok(provReqs.find(r => r.provider === 'resend' && r.json?.tags?.[0]?.name === 'unsent_email_id' && r.json.tags[0].value === String(reEmail.id)));
    assert.ok(provReqs.find(r => r.provider === 'sendgrid' && r.json?.personalizations?.[0]?.custom_args?.unsent_email_id === String(sgEmail.id)));
    assert.ok(provReqs.find(r => r.provider === 'mailgun' && r.form?.['v:unsent_email_id'] === String(mgEmail.id)));
    assert.ok(provReqs.find(r => r.provider === 'postmark' && r.json?.Metadata?.unsent_email_id === String(pmEmail.id)));

    const nowSec = Math.floor(Date.now() / 1000);

    // ── A. Resend (Svix) ──────────────────────────────────────────────────
    const rePayload = JSON.stringify({
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: {
        email_id: reEmail.provider_message_id,
        to: ['re@example.test'],
        bounce: { type: 'Permanent', message: '550 User unknown' },
      },
    });
    const svixId = 'msg_resend_1';
    const svixTs = String(nowSec);
    const svixSig = createHmac('sha256', resendSecretBytes)
      .update(`${svixId}.${svixTs}.${rePayload}`, 'utf8')
      .digest('base64');

    // Bad Svix signature -> 401 invalid_signature
    const reBad = await apiRequest('POST', `/api/provider-events/${resendProv.id}`, {
      noAuth: true,
      rawBody: rePayload,
      headers: { 'svix-id': svixId, 'svix-timestamp': svixTs, 'svix-signature': 'v1,badsignature==' },
    });
    assert.equal(reBad.status, 401);
    assert.equal(reBad.data.code, 'invalid_signature');

    // Valid Svix signature -> 200
    const reOk = await apiRequest('POST', `/api/provider-events/${resendProv.id}`, {
      noAuth: true,
      rawBody: rePayload,
      headers: { 'svix-id': svixId, 'svix-timestamp': svixTs, 'svix-signature': `v1,${svixSig}` },
    });
    assert.equal(reOk.status, 200, reOk.rawText);
    assert.equal(reOk.data.received, 1);

    const reHook = await receiver.waitFor(r => r.json?.type === 'email.bounced' && r.json?.data?.email_id === reEmail.id);
    assert.equal(verifyUnsentSignature(reHook.headers, reHook.rawBody, whSecret).matched, true);
    assert.equal(reHook.json.data.event.kind, 'hard');
    assert.equal(reHook.json.data.event.recipient, 're@example.test');
    assert.equal(reHook.json.data.event.reason, '550 User unknown');

    // ── B. SendGrid (ECDSA P-256) ─────────────────────────────────────────
    const sgPayload = JSON.stringify([
      {
        event: 'bounce',
        email: 'sg@example.test',
        timestamp: nowSec,
        sg_message_id: `${sgEmail.provider_message_id}.filter001`,
        type: 'bounce',
        reason: '550 Mailbox not found',
      },
      {
        event: 'spamreport',
        email: 'sg@example.test',
        timestamp: nowSec,
        unsent_email_id: String(sgEmail.id),
      },
    ]);
    const sgTs = String(nowSec);
    const sgSigDer = cryptoSign('sha256', Buffer.from(`${sgTs}${sgPayload}`, 'utf8'), sgPrivKey).toString('base64');

    // Bad ECDSA signature -> 401
    const sgBad = await apiRequest('POST', `/api/provider-events/${sgProv.id}`, {
      noAuth: true,
      rawBody: sgPayload,
      headers: {
        'X-Twilio-Email-Event-Webhook-Timestamp': sgTs,
        'X-Twilio-Email-Event-Webhook-Signature': Buffer.from('invalid').toString('base64'),
      },
    });
    assert.equal(sgBad.status, 401);
    assert.equal(sgBad.data.code, 'invalid_signature');

    // Valid ECDSA signature -> 200
    const sgOk = await apiRequest('POST', `/api/provider-events/${sgProv.id}`, {
      noAuth: true,
      rawBody: sgPayload,
      headers: {
        'X-Twilio-Email-Event-Webhook-Timestamp': sgTs,
        'X-Twilio-Email-Event-Webhook-Signature': sgSigDer,
      },
    });
    assert.equal(sgOk.status, 200, sgOk.rawText);
    assert.equal(sgOk.data.received, 2);

    const sgBounceHook = await receiver.waitFor(r => r.json?.type === 'email.bounced' && r.json?.data?.email_id === sgEmail.id);
    assert.equal(verifyUnsentSignature(sgBounceHook.headers, sgBounceHook.rawBody, whSecret).matched, true);
    const sgSpamHook = await receiver.waitFor(r => r.json?.type === 'email.complained' && r.json?.data?.email_id === sgEmail.id);
    assert.equal(verifyUnsentSignature(sgSpamHook.headers, sgSpamHook.rawBody, whSecret).matched, true);

    // ── C. Mailgun (HMAC-SHA256) ──────────────────────────────────────────
    const mgToken = 'tok_mailgun_12345';
    const mgTs = String(nowSec);
    const mgSig = createHmac('sha256', mgSigningKey).update(`${mgTs}${mgToken}`, 'utf8').digest('hex');
    const mgBody = {
      signature: { timestamp: mgTs, token: mgToken, signature: mgSig },
      'event-data': {
        event: 'complained',
        recipient: 'mg@example.test',
        timestamp: nowSec,
        message: { headers: { 'message-id': mgEmail.provider_message_id.replace(/^<|>$/g, '') } },
      },
    };

    // Bad Mailgun signature -> 401
    const mgBad = await apiRequest('POST', `/api/provider-events/${mgProv.id}`, {
      noAuth: true,
      body: { ...mgBody, signature: { ...mgBody.signature, signature: '0'.repeat(64) } },
    });
    assert.equal(mgBad.status, 401);
    assert.equal(mgBad.data.code, 'invalid_signature');

    // Valid Mailgun signature -> 200
    const mgOk = await apiRequest('POST', `/api/provider-events/${mgProv.id}`, {
      noAuth: true,
      body: mgBody,
    });
    assert.equal(mgOk.status, 200, mgOk.rawText);
    assert.equal(mgOk.data.received, 1);

    const mgHook = await receiver.waitFor(r => r.json?.type === 'email.complained' && r.json?.data?.email_id === mgEmail.id);
    assert.equal(verifyUnsentSignature(mgHook.headers, mgHook.rawBody, whSecret).matched, true);

    // ── D. Postmark (Basic auth) ──────────────────────────────────────────
    const pmBody = {
      RecordType: 'Bounce',
      Type: 'HardBounce',
      MessageID: pmEmail.provider_message_id,
      Email: 'pm@example.test',
      Description: 'Hard bounce from Postmark',
      BouncedAt: new Date().toISOString(),
    };

    // Bad Basic auth -> 401
    const pmBad = await apiRequest('POST', `/api/provider-events/${pmProv.id}`, {
      noAuth: true,
      body: pmBody,
      headers: { Authorization: `Basic ${Buffer.from(`${pmUser}:wrong`).toString('base64')}` },
    });
    assert.equal(pmBad.status, 401);
    assert.equal(pmBad.data.code, 'invalid_signature');

    // Valid Basic auth -> 200
    const pmOk = await apiRequest('POST', `/api/provider-events/${pmProv.id}`, {
      noAuth: true,
      body: pmBody,
      headers: { Authorization: `Basic ${Buffer.from(`${pmUser}:${pmPass}`).toString('base64')}` },
    });
    assert.equal(pmOk.status, 200, pmOk.rawText);
    assert.equal(pmOk.data.received, 1);

    const pmHook = await receiver.waitFor(r => r.json?.type === 'email.bounced' && r.json?.data?.email_id === pmEmail.id);
    assert.equal(verifyUnsentSignature(pmHook.headers, pmHook.rawBody, whSecret).matched, true);
    assert.equal(pmHook.json.data.event.kind, 'hard');

    // Verify GET /api/emails/{id} returns stored events array
    const sgDetail = await apiRequest('GET', `/api/emails/${sgEmail.id}`);
    assert.equal(sgDetail.status, 200);
    assert.equal(sgDetail.data.email.events.length, 2);
    assert.deepEqual(sgDetail.data.email.events.map(e => e.type), ['bounced', 'complained']);

    await deleteWebhook(token, webhook.id);
  });
});
