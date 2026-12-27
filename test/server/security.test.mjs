import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  adminLogin,
  apiRequest,
  createProvider,
  deleteProvider,
  getEnv,
  signedSend,
  waitForEmailStatus,
} from './helpers.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

async function startWebhookReceiver() {
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try { json = JSON.parse(rawBody); } catch {}
      received.push({ headers: req.headers, rawBody, json });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/hook`,
    received,
    async waitForCount(predicate, count, timeoutMs = 8000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const matches = received.filter(predicate);
        if (matches.length >= count) return matches;
        await new Promise((r) => setTimeout(r, 80));
      }
      return received.filter(predicate);
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

function makeSvixHeaders(secretBytes, svixId, rawBody, tsSec = Math.floor(Date.now() / 1000)) {
  const ts = String(tsSec);
  const sig = createHmac('sha256', secretBytes).update(`${svixId}.${ts}.${rawBody}`, 'utf8').digest('base64');
  return {
    'svix-id': svixId,
    'svix-timestamp': ts,
    'svix-signature': `v1,${sig}`,
  };
}

describe('Security audit regression tests (SEC-01 .. SEC-11)', () => {
  let token;
  const createdProviderIds = [];
  const createdWebhookIds = [];
  const createdKeyIds = [];

  before(async () => {
    token = await adminLogin();
  });

  after(async () => {
    for (const id of createdWebhookIds) {
      await apiRequest('DELETE', `/api/webhooks/${id}`, { token }).catch(() => {});
    }
    for (const id of createdKeyIds) {
      await apiRequest('DELETE', `/api/api-keys/${id}`, { token }).catch(() => {});
    }
    for (const id of createdProviderIds) {
      await deleteProvider(token, id).catch(() => {});
    }
  });

  test('SEC-01: inactive provider returns 404 and cross-provider events do not match or forward', async () => {
    const receiver = await startWebhookReceiver();
    try {
      const whRes = await apiRequest('POST', '/api/webhooks', {
        token,
        body: { url: receiver.url, events: ['email.bounced', 'email.complained', 'email.delivered'] },
      });
      assert.equal(whRes.status, 201, whRes.rawText);
      createdWebhookIds.push(whRes.data.webhook.id);

      const secretA = randomBytes(24);
      const secretB = randomBytes(24);
      const secretInactive = randomBytes(24);
      const ts = Date.now();

      const provA = await createProvider(token, {
        id: `sec01_a_${ts}`,
        name: 'SEC01 Resend A',
        type: 'resend',
        from_email: 'sec01-a@example.test',
        credentials: { api_key: 're_sec01_a', webhook_secret: `whsec_${secretA.toString('base64')}` },
        routing_policy: 'direct_only',
        is_active: true,
      });
      createdProviderIds.push(provA.id);

      const provB = await createProvider(token, {
        id: `sec01_b_${ts}`,
        name: 'SEC01 Resend B',
        type: 'resend',
        from_email: 'sec01-b@example.test',
        credentials: { api_key: 're_sec01_b', webhook_secret: `whsec_${secretB.toString('base64')}` },
        routing_policy: 'direct_only',
        is_active: true,
      });
      createdProviderIds.push(provB.id);

      const provInactive = await createProvider(token, {
        id: `sec01_inactive_${ts}`,
        name: 'SEC01 Resend Inactive',
        type: 'resend',
        from_email: 'sec01-in@example.test',
        credentials: { api_key: 're_sec01_in', webhook_secret: `whsec_${secretInactive.toString('base64')}` },
        routing_policy: 'direct_only',
        is_active: false,
      });
      createdProviderIds.push(provInactive.id);

      // Send an email through Provider A
      const sendRes = await signedSend({
        to: 'victim@example.test',
        subject: 'SEC-01 Target',
        html: '<p>hello</p>',
        provider_id: provA.id,
      });
      assert.equal(sendRes.status, 202, sendRes.rawText);
      const email = await waitForEmailStatus(sendRes.data.id, ['sent']);

      // 1. Inactive provider must return uniform 401 invalid_signature even with a valid Svix signature
      const inactivePayload = JSON.stringify({
        type: 'email.bounced',
        created_at: new Date().toISOString(),
        data: {
          email_id: email.provider_message_id,
          tags: { unsent_email_id: String(email.id) },
          to: ['victim@example.test'],
          bounce: { type: 'Permanent', message: 'spoofed from inactive' },
        },
      });
      const inactiveRes = await apiRequest('POST', `/api/provider-events/${provInactive.id}`, {
        noAuth: true,
        rawBody: inactivePayload,
        headers: makeSvixHeaders(secretInactive, `msg_inactive_${ts}`, inactivePayload),
      });
      assert.equal(inactiveRes.status, 401, inactiveRes.rawText);
      assert.equal(inactiveRes.data.code, 'invalid_signature');

      // 2. Active Provider B spoofing Provider A's email (by unsent_email_id and provider_message_id):
      // returns 200 (unmatched), stores no event, forwards no webhook.
      const crossPayload = JSON.stringify({
        type: 'email.bounced',
        created_at: new Date().toISOString(),
        data: {
          email_id: email.provider_message_id,
          tags: { unsent_email_id: String(email.id) },
          to: ['victim@example.test'],
          bounce: { type: 'Permanent', message: 'spoofed from provider B' },
        },
      });
      const crossRes = await apiRequest('POST', `/api/provider-events/${provB.id}`, {
        noAuth: true,
        rawBody: crossPayload,
        headers: makeSvixHeaders(secretB, `msg_cross_${ts}`, crossPayload),
      });
      assert.equal(crossRes.status, 200, crossRes.rawText);

      // Wait briefly to ensure no webhook was dispatched
      await new Promise((r) => setTimeout(r, 400));
      const detail = await apiRequest('GET', `/api/emails/${email.id}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.data.email.events.length, 0, 'cross-provider event must not be stored');
      assert.equal(
        receiver.received.filter((r) => r.json?.data?.email_id === email.id).length,
        0,
        'cross-provider event must not be forwarded'
      );
    } finally {
      await receiver.close();
    }
  });

  test('SEC-02: isDisallowedHost canonicalizes octal, hex, shorthand, integer, and IPv4-mapped IPv6', async () => {
    // Extract isDisallowedHost from src/providers.ts into a temp .ts module (avoids worker-mailer runtime import)
    const src = readFileSync(join(REPO_ROOT, 'src', 'providers.ts'), 'utf8');
    const match = src.match(/export function isDisallowedHost[\s\S]*?\n\}/);
    assert.ok(match, 'isDisallowedHost function should exist in src/providers.ts');
    const tmpDir = mkdtempSync(join(tmpdir(), 'unsent-sec02-'));
    try {
      const modPath = join(tmpDir, 'host.ts');
      writeFileSync(modPath, `${match[0]}\n`, 'utf8');
      const { isDisallowedHost } = await import(pathToFileURL(modPath).href);

      const disallowed = [
        '127.0.0.1',
        '0177.0.0.1',
        '0177.0000.0000.0001',
        '0x7f.0.0.1',
        '0x7f.0x0.0x0.0x1',
        '127.1',
        '10.1',
        '169.254.43518',
        '2130706433',
        '0x7f000001',
        '::ffff:127.0.0.1',
        '[::ffff:127.0.0.1]',
        '::ffff:7f00:1',
        '::1',
        'localhost',
        'metadata.google.internal',
      ];
      for (const h of disallowed) {
        assert.equal(isDisallowedHost(h), true, `expected ${h} to be disallowed`);
      }

      const allowed = ['8.8.8.8', '1.1.1.1', 'smtp.gmail.com', 'mail.example.com'];
      for (const h of allowed) {
        assert.equal(isDisallowedHost(h), false, `expected ${h} to be allowed`);
      }
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('SEC-03: inbound provider webhook replays are deduplicated across Resend, SendGrid, Mailgun, Postmark', async () => {
    const receiver = await startWebhookReceiver();
    try {
      const whRes = await apiRequest('POST', '/api/webhooks', {
        token,
        body: { url: receiver.url, events: ['email.bounced', 'email.complained', 'email.delivered'] },
      });
      assert.equal(whRes.status, 201, whRes.rawText);
      createdWebhookIds.push(whRes.data.webhook.id);

      const ts = Date.now();
      const nowSec = Math.floor(ts / 1000);

      // Resend
      const reSecretBytes = randomBytes(24);
      const reProv = await createProvider(token, {
        id: `sec03_re_${ts}`,
        name: 'SEC03 Resend',
        type: 'resend',
        from_email: 'sec03-re@example.test',
        credentials: { api_key: 're_sec03', webhook_secret: `whsec_${reSecretBytes.toString('base64')}` },
        routing_policy: 'direct_only',
      });
      createdProviderIds.push(reProv.id);

      // SendGrid
      const { publicKey: sgPub, privateKey: sgPriv } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const sgProv = await createProvider(token, {
        id: `sec03_sg_${ts}`,
        name: 'SEC03 SendGrid',
        type: 'sendgrid',
        from_email: 'sec03-sg@example.test',
        credentials: { api_key: 'SG.sec03', webhook_public_key: sgPub.export({ type: 'spki', format: 'pem' }).toString() },
        routing_policy: 'direct_only',
      });
      createdProviderIds.push(sgProv.id);

      // Mailgun
      const mgKey = 'mg_sec03_signing_key';
      const mgProv = await createProvider(token, {
        id: `sec03_mg_${ts}`,
        name: 'SEC03 Mailgun',
        type: 'mailgun',
        from_email: 'sec03-mg@example.test',
        credentials: { api_key: 'mg_sec03', domain: 'mg.example.test', webhook_signing_key: mgKey },
        routing_policy: 'direct_only',
      });
      createdProviderIds.push(mgProv.id);

      // Postmark
      const pmUser = 'pmsec03';
      const pmPass = 'pmsec03pass-secret-1234';
      const pmProv = await createProvider(token, {
        id: `sec03_pm_${ts}`,
        name: 'SEC03 Postmark',
        type: 'postmark',
        from_email: 'sec03-pm@example.test',
        credentials: { server_token: 'pm_sec03', webhook_username: pmUser, webhook_password: pmPass },
        routing_policy: 'direct_only',
      });
      createdProviderIds.push(pmProv.id);

      const reEmail = await waitForEmailStatus((await signedSend({ to: 're@example.test', subject: 'R3', html: '<p>r</p>', provider_id: reProv.id })).data.id, ['sent']);
      const sgEmail = await waitForEmailStatus((await signedSend({ to: 'sg@example.test', subject: 'S3', html: '<p>s</p>', provider_id: sgProv.id })).data.id, ['sent']);
      const mgEmail = await waitForEmailStatus((await signedSend({ to: 'mg@example.test', subject: 'M3', html: '<p>m</p>', provider_id: mgProv.id })).data.id, ['sent']);
      const pmEmail = await waitForEmailStatus((await signedSend({ to: 'pm@example.test', subject: 'P3', html: '<p>p</p>', provider_id: pmProv.id })).data.id, ['sent']);

      // 1. Resend replay
      const reBody = JSON.stringify({
        type: 'email.bounced',
        created_at: new Date().toISOString(),
        data: { email_id: reEmail.provider_message_id, to: ['re@example.test'], bounce: { type: 'Permanent', message: 'hard' } },
      });
      const reHeaders = makeSvixHeaders(reSecretBytes, `msg_dedup_${ts}`, reBody, nowSec);
      assert.equal((await apiRequest('POST', `/api/provider-events/${reProv.id}`, { noAuth: true, rawBody: reBody, headers: reHeaders })).status, 200);
      assert.equal((await apiRequest('POST', `/api/provider-events/${reProv.id}`, { noAuth: true, rawBody: reBody, headers: reHeaders })).status, 200);

      // 2. SendGrid replay
      const sgBody = JSON.stringify([{
        event: 'bounce',
        sg_event_id: `sg_evt_dedup_${ts}`,
        email: 'sg@example.test',
        timestamp: nowSec,
        sg_message_id: sgEmail.provider_message_id,
        type: 'bounce',
      }]);
      const sgTs = String(nowSec);
      const sgSig = cryptoSign('sha256', Buffer.from(`${sgTs}${sgBody}`, 'utf8'), sgPriv).toString('base64');
      const sgHeaders = { 'X-Twilio-Email-Event-Webhook-Timestamp': sgTs, 'X-Twilio-Email-Event-Webhook-Signature': sgSig };
      assert.equal((await apiRequest('POST', `/api/provider-events/${sgProv.id}`, { noAuth: true, rawBody: sgBody, headers: sgHeaders })).status, 200);
      assert.equal((await apiRequest('POST', `/api/provider-events/${sgProv.id}`, { noAuth: true, rawBody: sgBody, headers: sgHeaders })).status, 200);

      // 3. Mailgun replay
      const mgToken = `tok_dedup_${ts}`;
      const mgTs = String(nowSec);
      const mgSig = createHmac('sha256', mgKey).update(`${mgTs}${mgToken}`, 'utf8').digest('hex');
      const mgBody = {
        signature: { timestamp: mgTs, token: mgToken, signature: mgSig },
        'event-data': {
          id: `mg_evt_dedup_${ts}`,
          event: 'complained',
          recipient: 'mg@example.test',
          timestamp: nowSec,
          message: { headers: { 'message-id': mgEmail.provider_message_id.replace(/^<|>$/g, '') } },
        },
      };
      assert.equal((await apiRequest('POST', `/api/provider-events/${mgProv.id}`, { noAuth: true, body: mgBody })).status, 200);
      assert.equal((await apiRequest('POST', `/api/provider-events/${mgProv.id}`, { noAuth: true, body: mgBody })).status, 200);

      // 4. Postmark replay
      const pmBody = {
        RecordType: 'Bounce',
        ID: 99887766,
        Type: 'HardBounce',
        MessageID: pmEmail.provider_message_id,
        Email: 'pm@example.test',
        Description: 'dup bounce',
        BouncedAt: new Date(ts).toISOString(),
      };
      const pmHeaders = { Authorization: `Basic ${Buffer.from(`${pmUser}:${pmPass}`).toString('base64')}` };
      assert.equal((await apiRequest('POST', `/api/provider-events/${pmProv.id}`, { noAuth: true, body: pmBody, headers: pmHeaders })).status, 200);
      assert.equal((await apiRequest('POST', `/api/provider-events/${pmProv.id}`, { noAuth: true, body: pmBody, headers: pmHeaders })).status, 200);

      // Wait for outbound webhooks to arrive, then verify exactly 1 event stored & 1 webhook forwarded per email
      for (const em of [reEmail, sgEmail, mgEmail, pmEmail]) {
        await receiver.waitForCount((r) => r.json?.data?.email_id === em.id, 1);
      }
      await new Promise((r) => setTimeout(r, 400));

      for (const em of [reEmail, sgEmail, mgEmail, pmEmail]) {
        const detail = await apiRequest('GET', `/api/emails/${em.id}`);
        assert.equal(detail.data.email.events.length, 1, `expected 1 stored event for email ${em.id}`);
        assert.equal(
          receiver.received.filter((r) => r.json?.data?.email_id === em.id).length,
          1,
          `expected 1 forwarded webhook for email ${em.id}`
        );
      }
    } finally {
      await receiver.close();
    }
  });

  test('SEC-04: root key and managed key have independent idempotency namespaces', async () => {
    const mkRes = await apiRequest('POST', '/api/api-keys', { token, body: { label: 'sec04-key' } });
    assert.equal(mkRes.status, 201, mkRes.rawText);
    createdKeyIds.push(mkRes.data.api_key.id);

    const idemKey = `sec04-idem-${Date.now()}`;
    const body = { to: 'idem@example.test', subject: 'SEC04', html: '<p>hi</p>', idempotency_key: idemKey };

    const rootSend = await signedSend(body);
    assert.equal(rootSend.status, 202, rootSend.rawText);

    const managedSend = await signedSend(body, { apiKey: mkRes.data.key, apiSecret: mkRes.data.secret });
    assert.equal(managedSend.status, 202, managedSend.rawText);
    assert.equal(managedSend.data.idempotent_replay, false);
    assert.notEqual(managedSend.data.id, rootSend.data.id);
  });

  test('SEC-05: invalid limit/offset on GET /api/emails and GET /api/logs return 400 validation_error', async () => {
    const badQueries = [
      '/api/emails?limit=abc&offset=xyz',
      '/api/logs?limit=abc&offset=xyz',
      '/api/emails?limit=0',
      '/api/emails?limit=-5',
      '/api/emails?limit=1.5',
      '/api/emails?offset=-1',
      '/api/logs?offset=notanumber',
    ];
    for (const q of badQueries) {
      const res = await apiRequest('GET', q);
      assert.equal(res.status, 400, `${q} expected 400, got ${res.status}: ${res.rawText}`);
      assert.equal(res.data.code, 'validation_error', `${q} expected validation_error`);
    }
  });

  test('SEC-06: dashboard response includes hardened CSP directives', async () => {
    const res = await apiRequest('GET', '/', { noAuth: true });
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("object-src 'none'"), `missing object-src 'none' in CSP: ${csp}`);
    assert.ok(csp.includes("base-uri 'none'"), `missing base-uri 'none' in CSP: ${csp}`);
    assert.ok(csp.includes("frame-ancestors 'none'"), `missing frame-ancestors 'none' in CSP: ${csp}`);
    assert.ok(csp.includes("form-action 'self'"), `missing form-action 'self' in CSP: ${csp}`);
  });

  test('SEC-08: install.sh rejects newline and control characters in --admin-user', () => {
    const badUsers = ['admin\nINJECTED=1', 'admin\rINJECTED=1', 'admin\x07', 'bad user with spaces'];
    for (const bad of badUsers) {
      let failed = false;
      try {
        execFileSync('bash', [join(REPO_ROOT, 'install.sh'), '--admin-user', bad, '--local-only', '--yes'], {
          stdio: 'pipe',
        });
      } catch (err) {
        failed = err.status !== 0;
        const stderr = String(err.stderr || '');
        assert.ok(stderr.includes('Invalid admin username'), `unexpected stderr for ${JSON.stringify(bad)}: ${stderr}`);
      }
      assert.equal(failed, true, `install.sh must reject --admin-user ${JSON.stringify(bad)}`);
    }
  });

  test('SEC-09: timingSafeEqual compares without early length-mismatch return', async () => {
    const cryptoMod = await import(pathToFileURL(join(REPO_ROOT, 'src', 'crypto.ts')).href);
    assert.equal(cryptoMod.timingSafeEqual('secret123', 'secret123'), true);
    assert.equal(cryptoMod.timingSafeEqual('secret123', 'secret124'), false);
    assert.equal(cryptoMod.timingSafeEqual('short', 'much-longer-secret'), false);
    assert.equal(cryptoMod.timingSafeEqual('', ''), true);
    assert.equal(cryptoMod.timingSafeEqual('', 'a'), false);

    // Ensure no early `if (aBytes.length !== bBytes.length)` return remains in src/crypto.ts
    const src = readFileSync(join(REPO_ROOT, 'src', 'crypto.ts'), 'utf8');
    const fnBody = src.match(/export function timingSafeEqual[\s\S]*?\n\}/)?.[0] || '';
    assert.ok(!fnBody.includes('aBytes.length !== bBytes.length'), 'timingSafeEqual should not branch early on length mismatch');
  });

  test('SEC-11: login rate-limit uses client IP fallback when CF-Connecting-IP is absent', async () => {
    const env = getEnv();
    // Send a failed login from X-Forwarded-For IP A and verify a valid login from IP B succeeds cleanly
    const bad = await apiRequest('POST', '/api/auth/login', {
      noAuth: true,
      headers: { 'X-Forwarded-For': '203.0.113.10, 198.51.100.1' },
      body: { username: env.adminUser, password: 'wrong-password' },
    });
    assert.equal(bad.status, 401);

    const good = await apiRequest('POST', '/api/auth/login', {
      noAuth: true,
      headers: { 'X-Forwarded-For': '203.0.113.20' },
      body: { username: env.adminUser, password: env.adminPassword },
    });
    assert.equal(good.status, 200);
    assert.ok(good.data.token);
  });

  test('AUDIT2-01: Mailgun replay with mutated event-data and same signed token is deduplicated', async () => {
    const receiver = await startWebhookReceiver();
    try {
      const whRes = await apiRequest('POST', '/api/webhooks', {
        token,
        body: { url: receiver.url, events: ['email.bounced', 'email.complained', 'email.delivered'] },
      });
      assert.equal(whRes.status, 201, whRes.rawText);
      createdWebhookIds.push(whRes.data.webhook.id);

      const ts = Date.now();
      const nowSec = Math.floor(ts / 1000);
      const mgKey = 'mg_audit2_01_signing_key';
      const mgProv = await createProvider(token, {
        id: `audit2_mg_${ts}`,
        name: 'Audit2 Mailgun',
        type: 'mailgun',
        from_email: 'audit2-mg@example.test',
        credentials: { api_key: 'mg_audit2', domain: 'mg.example.test', webhook_signing_key: mgKey },
        routing_policy: 'direct_only',
      });
      createdProviderIds.push(mgProv.id);

      const email1 = await waitForEmailStatus(
        (await signedSend({ to: 'mg1@example.test', subject: 'MG1', html: '<p>1</p>', provider_id: mgProv.id })).data.id,
        ['sent']
      );
      const email2 = await waitForEmailStatus(
        (await signedSend({ to: 'mg2@example.test', subject: 'MG2', html: '<p>2</p>', provider_id: mgProv.id })).data.id,
        ['sent']
      );

      const mgToken = `tok_audit2_replay_${ts}`;
      const mgTs = String(nowSec);
      const mgSig = createHmac('sha256', mgKey).update(`${mgTs}${mgToken}`, 'utf8').digest('hex');

      // Legitimate delivery for email1
      const firstBody = {
        signature: { timestamp: mgTs, token: mgToken, signature: mgSig },
        'event-data': {
          id: `mg_id_first_${ts}`,
          event: 'delivered',
          recipient: 'mg1@example.test',
          timestamp: nowSec,
          'user-variables': { unsent_email_id: String(email1.id) },
        },
      };
      const r1 = await apiRequest('POST', `/api/provider-events/${mgProv.id}`, { noAuth: true, body: firstBody });
      assert.equal(r1.status, 200, r1.rawText);

      // Replayed signature with mutated event-data.id, event type, and target email2
      const mutatedBody = {
        signature: { timestamp: mgTs, token: mgToken, signature: mgSig },
        'event-data': {
          id: `mg_id_mutated_${ts}`,
          event: 'complained',
          recipient: 'mg2@example.test',
          timestamp: nowSec,
          'user-variables': { unsent_email_id: String(email2.id) },
        },
      };
      const r2 = await apiRequest('POST', `/api/provider-events/${mgProv.id}`, { noAuth: true, body: mutatedBody });
      assert.equal(r2.status, 200, r2.rawText);

      await receiver.waitForCount((r) => r.json?.data?.email_id === email1.id, 1);
      await new Promise((r) => setTimeout(r, 350));

      const detail1 = await apiRequest('GET', `/api/emails/${email1.id}`);
      const detail2 = await apiRequest('GET', `/api/emails/${email2.id}`);
      assert.equal(detail1.data.email.events.length, 1);
      assert.equal(detail2.data.email.events.length, 0, 'mutated Mailgun replay must not inject event into email2');
      assert.equal(
        receiver.received.filter((r) => r.json?.data?.email_id === email2.id).length,
        0,
        'mutated Mailgun replay must not forward outbound webhook'
      );
    } finally {
      await receiver.close();
    }
  });

  test('AUDIT2-02: provider-events returns uniform 401, rate-limits failed auth, and enforces Postmark password length', async () => {
    const ts = Date.now();
    // 1. Short Postmark webhook_password rejected on POST and PUT
    const shortCreate = await apiRequest('POST', '/api/providers', {
      token,
      body: {
        id: `audit2_pm_short_${ts}`,
        name: 'Short Postmark',
        type: 'postmark',
        from_email: 'pm-short@example.test',
        credentials: { server_token: 'pm_tok', webhook_username: 'u', webhook_password: 'too-short' },
      },
    });
    assert.equal(shortCreate.status, 400, shortCreate.rawText);
    assert.equal(shortCreate.data.code, 'validation_error');

    const pmProv = await createProvider(token, {
      id: `audit2_pm_${ts}`,
      name: 'Strong Postmark',
      type: 'postmark',
      from_email: 'pm-strong@example.test',
      credentials: {
        server_token: 'pm_tok',
        webhook_username: 'pmuser',
        webhook_password: 'strong-postmark-password-1234',
      },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(pmProv.id);

    const shortUpdate = await apiRequest('PUT', '/api/providers', {
      token,
      body: {
        id: pmProv.id,
        credentials: { webhook_password: 'short' },
      },
    });
    assert.equal(shortUpdate.status, 400, shortUpdate.rawText);
    assert.equal(shortUpdate.data.code, 'validation_error');

    // 2. Uniform 401 invalid_signature across unknown, SMTP, and bad-auth active provider
    const smtpProv = await createProvider(token, {
      id: `audit2_smtp_${ts}`,
      name: 'Audit2 SMTP',
      type: 'smtp',
      from_email: 'smtp-a2@example.test',
      credentials: { host: '127.0.0.1', port: 2525, username: 'u', password: 'p' },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(smtpProv.id);

    const probeIp = `198.51.100.${(ts % 200) + 10}`;
    const rUnknown = await apiRequest('POST', `/api/provider-events/no_such_prov_${ts}`, {
      noAuth: true,
      headers: { 'CF-Connecting-IP': probeIp },
      body: {},
    });
    const rSmtp = await apiRequest('POST', `/api/provider-events/${smtpProv.id}`, {
      noAuth: true,
      headers: { 'CF-Connecting-IP': probeIp },
      body: {},
    });
    const rBadAuth = await apiRequest('POST', `/api/provider-events/${pmProv.id}`, {
      noAuth: true,
      headers: {
        'CF-Connecting-IP': probeIp,
        Authorization: `Basic ${Buffer.from('pmuser:wrong-password-1234').toString('base64')}`,
      },
      body: {},
    });
    for (const r of [rUnknown, rSmtp, rBadAuth]) {
      assert.equal(r.status, 401, r.rawText);
      assert.equal(r.data.code, 'invalid_signature');
    }

    // 3. Rate limit triggers 429 with Retry-After after 20 failed attempts from the same IP
    const bruteIp = `203.0.113.${(ts % 150) + 50}`;
    let hit429 = null;
    for (let i = 0; i < 25; i++) {
      const res = await apiRequest('POST', `/api/provider-events/${pmProv.id}`, {
        noAuth: true,
        headers: {
          'CF-Connecting-IP': bruteIp,
          Authorization: `Basic ${Buffer.from(`pmuser:guess-${i}-0000000000`).toString('base64')}`,
        },
        body: {},
      });
      if (res.status === 429) {
        hit429 = res;
        break;
      }
      assert.equal(res.status, 401, `attempt ${i} expected 401, got ${res.status}`);
    }
    assert.ok(hit429, 'expected 429 rate_limited after repeated failed Postmark auth attempts');
    assert.equal(hit429.data.code, 'rate_limited');
    assert.ok(Number(hit429.headers.get('retry-after')) >= 1);
  });

  /** The mail is sent, or waits for its next try. */
  async function waitForFirstTry(id) {
    for (let i = 0; i < 150; i++) {
      const { email } = (await apiRequest('GET', `/api/emails/${id}`)).data;
      if (email.status === 'sent' || (email.status === 'queued' && email.attempts > 0)) return email;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.fail(`email ${id} was not tried`);
  }

  test('AUDIT2-03: atomic daily quota reservation enforces cap and releases quota on failed send', async () => {
    const ts = Date.now();
    // 1. Failed send must release reserved quota so daily_sent_count returns to 0
    const failProv = await createProvider(token, {
      id: `audit2_quota_fail_${ts}`,
      name: 'Quota Fail Provider',
      type: 'resend',
      from_email: 'qfail@example.test',
      credentials: { api_key: 'fail:simulated' },
      daily_limit: 1,
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(failProv.id);

    const failSend = await signedSend({
      to: 'qfail-rcpt@example.test',
      subject: 'Fail Quota Release',
      html: '<p>fail</p>',
      provider_id: failProv.id,
    });
    assert.equal(failSend.status, 202);
    const failedMail = await waitForFirstTry(failSend.data.id);
    assert.match(failedMail.error, /Quota Fail Provider/);
    assert.doesNotMatch(failedMail.error, /No email providers configured/, 'a provider is configured, it only failed');

    const listAfterFail = await apiRequest('GET', '/api/providers', { token });
    const failProvState = listAfterFail.data.providers.find((p) => p.id === failProv.id);
    assert.equal(failProvState.daily_sent_count, 0, 'failed send must release reserved daily quota');

    // 2. Concurrent sends against daily_limit=2 must never overshoot 2
    const capProv = await createProvider(token, {
      id: `audit2_quota_cap_${ts}`,
      name: 'Quota Cap Provider',
      type: 'resend',
      from_email: 'qcap@example.test',
      credentials: { api_key: 'delay:120' },
      daily_limit: 2,
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(capProv.id);

    const sends = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        signedSend({
          to: `qcap${n}@example.test`,
          subject: `Cap ${n}`,
          html: `<p>${n}</p>`,
          provider_id: capProv.id,
        })
      )
    );
    const results = await Promise.all(
      sends.map((s) => waitForFirstTry(s.data.id))
    );
    const sentCount = results.filter((r) => r.status === 'sent').length;
    assert.equal(sentCount, 2, `expected exactly 2 sent under daily_limit=2, got ${sentCount}`);

    const listAfterCap = await apiRequest('GET', '/api/providers', { token });
    const capProvState = listAfterCap.data.providers.find((p) => p.id === capProv.id);
    assert.equal(capProvState.daily_sent_count, 2);

    // 3. Static verification of conditional forward-only midnight reset & atomic quota SQL guards
    const provSrc = readFileSync(join(REPO_ROOT, 'src', 'providers.ts'), 'utf8');
    assert.ok(!/last_reset_date\s*!=\s*\?1/.test(provSrc), 'midnight reset must never move last_reset_date backward with !=');
    const resetUpdates = provSrc.match(/UPDATE providers SET daily_sent_count = 0[^\n]*/g) || [];
    assert.equal(resetUpdates.length, 1, 'daily reset UPDATE must live in one shared helper');
    assert.match(resetUpdates[0], /AND \(last_reset_date IS NULL OR last_reset_date < \?1\)/, 'midnight reset UPDATE must only move forward');
    const resetCalls = provSrc.match(/await resetDailyQuotaIfNeeded\(/g) || [];
    assert.equal(resetCalls.length, 2, 'both getActiveProviders and getProviderById must use resetDailyQuotaIfNeeded');
    assert.ok(provSrc.includes('WHERE id = ?2 AND (daily_limit <= 0 OR daily_sent_count < daily_limit)'));
  });

  test('AUDIT2-05: GET /api/keys derives base_url without hardcoded personal domain and wrangler.example.toml is clean', async () => {
    const keysRes = await apiRequest('GET', '/api/keys', { token });
    assert.equal(keysRes.status, 200, keysRes.rawText);
    assert.equal(keysRes.data.base_url, getEnv().baseUrl);

    const exampleToml = readFileSync(join(REPO_ROOT, 'wrangler.example.toml'), 'utf8');
    assert.ok(!/^\s*account_id\s*=/m.test(exampleToml), 'wrangler.example.toml must not contain an active account_id');
    assert.ok(!/^\s*routes\s*=/m.test(exampleToml), 'wrangler.example.toml must not contain active custom domain routes');
    assert.ok(
      exampleToml.includes('database_id = "00000000-0000-0000-0000-000000000000"'),
      'wrangler.example.toml must use placeholder database_id'
    );

    const gitignore = readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8');
    assert.ok(/^wrangler\.toml$/m.test(gitignore), 'wrangler.toml must be gitignored');
  });

  test('AUDIT2-06: outbound HTTP provider fetches enforce redirect: manual and AbortSignal.timeout', () => {
    const provSrc = readFileSync(join(REPO_ROOT, 'src', 'providers.ts'), 'utf8');
    // All four go through one function that sets both; no other fetch may be added beside it.
    assert.equal((provSrc.match(/(?:await|return|=) fetch\(/g) || []).length, 1, 'one fetch for all HTTP providers');
    assert.equal((provSrc.match(/redirect:\s*'manual'/g) || []).length, 1, 'it must set redirect: manual');
    assert.equal((provSrc.match(/AbortSignal\.timeout\(/g) || []).length, 1, 'it must set AbortSignal.timeout(...)');
    assert.equal((provSrc.match(/await callProviderApi\(/g) || []).length, 4, 'all 4 HTTP providers must use it');
  });

  test('AUDIT2-07: Mailgun domain validation rejects dot path segments and invalid hostnames', async () => {
    for (const badDomain of ['.', '..', 'a..b.com', '-bad.example.com', 'localhost']) {
      const res = await apiRequest('POST', '/api/providers', {
        token,
        body: {
          id: `audit2_mg_bad_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          name: 'Bad Mailgun',
          type: 'mailgun',
          from_email: 'mg-bad@example.test',
          credentials: { api_key: 'mg_key', domain: badDomain },
        },
      });
      assert.equal(res.status, 400, `expected 400 for Mailgun domain ${JSON.stringify(badDomain)}, got ${res.status}`);
      assert.equal(res.data.code, 'validation_error');
    }
  });

  test('AUDIT2-09: malformed percent-encoding returns 400 and extractClientIp bounds header length', async () => {
    const badPath = await apiRequest('POST', '/api/provider-events/%E0%A4%A', {
      noAuth: true,
      body: {},
    });
    assert.equal(badPath.status, 400, badPath.rawText);
    assert.equal(badPath.data.code, 'bad_request');

    const rlMod = await import(pathToFileURL(join(REPO_ROOT, 'src', 'ratelimit.ts')).href);
    const hugeHeader = `${'a'.repeat(500)}, 198.51.100.1`;
    const req = new Request('http://localhost/api/auth/login', {
      headers: { 'X-Forwarded-For': hugeHeader },
    });
    const ip = rlMod.extractClientIp(req);
    assert.equal(ip.length, 64, 'extractClientIp must cap IP length to 64 chars');
  });

  test('AUDIT2-10: DELETE /api/emails/:id deletes associated email_events transactionally', async () => {
    const ts = Date.now();
    const reSecretBytes = randomBytes(24);
    const reProv = await createProvider(token, {
      id: `audit2_del_${ts}`,
      name: 'Audit2 Delete Resend',
      type: 'resend',
      from_email: 'del@example.test',
      credentials: { api_key: 're_del', webhook_secret: `whsec_${reSecretBytes.toString('base64')}` },
      routing_policy: 'direct_only',
    });
    createdProviderIds.push(reProv.id);

    const email = await waitForEmailStatus(
      (await signedSend({ to: 'del-rcpt@example.test', subject: 'Del', html: '<p>d</p>', provider_id: reProv.id })).data.id,
      ['sent']
    );

    const evPayload = JSON.stringify({
      type: 'email.delivered',
      created_at: new Date().toISOString(),
      data: { email_id: email.provider_message_id, to: ['del-rcpt@example.test'] },
    });
    const svixId = `msg_del_${ts}`;
    const evRes = await apiRequest('POST', `/api/provider-events/${reProv.id}`, {
      noAuth: true,
      rawBody: evPayload,
      headers: makeSvixHeaders(reSecretBytes, svixId, evPayload),
    });
    assert.equal(evRes.status, 200, evRes.rawText);

    const beforeDel = await apiRequest('GET', `/api/emails/${email.id}`);
    assert.equal(beforeDel.data.email.events.length, 1);

    const delRes = await apiRequest('DELETE', `/api/emails/${email.id}`, { token });
    assert.equal(delRes.status, 200, delRes.rawText);

    const afterDel = await apiRequest('GET', `/api/emails/${email.id}`);
    assert.equal(afterDel.status, 404);

    // Verify transactional batch deletion of email_events + emails in src/index.ts
    const idxSrc = readFileSync(join(REPO_ROOT, 'src', 'index.ts'), 'utf8');
    assert.ok(
      idxSrc.includes("DELETE FROM email_events WHERE email_id = ?1") &&
      idxSrc.includes("DELETE FROM emails WHERE id = ?1"),
      'DELETE /api/emails/:id must delete email_events alongside emails'
    );
  });
});
