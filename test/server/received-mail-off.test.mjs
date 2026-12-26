// Notices for received mail are off unless RECEIVED_MAIL_ENABLED is 'true'. The shared test worker has
// them on, so this file starts a second worker without them, on the port 5 above.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { adminLogin, apiRequest, createProvider, getEnv, localD1, signedSend, waitForEmailStatus } from './helpers.mjs';

const script = fileURLToPath(new URL('../../scripts/e2e-server.sh', import.meta.url));
const run = (args, env = {}) => promisify(execFile)('bash', [script, ...args], { env: { ...process.env, ...env } });

describe('Received mail switched off', () => {
  const port = String(getEnv().port + 5);
  const shared = getEnv().baseUrl;
  const saved = { ...process.env };
  const secret = randomBytes(24);
  const address = 'listed@example.com';
  let token;
  let receiver;
  let webhookId;
  const deliveries = [];

  before(async () => {
    // 'TRUE' and '1' are not 'true' either; one of them is enough to check that here.
    const { stdout } = await run(['start', port, 'full'], { UNSENT_E2E_RECEIVED_MAIL: 'TRUE' });
    for (const [, name, value] of stdout.matchAll(/^export (\w+)=(.*)$/gm)) process.env[name] = value;

    receiver = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => { deliveries.push(JSON.parse(Buffer.concat(chunks).toString('utf8'))); res.end('{}'); });
    });
    await new Promise((r) => receiver.listen(0, '127.0.0.1', r));

    token = await adminLogin();
    await createProvider(token, {
      id: 'main', name: 'main', type: 'resend', from_email: 'news@example.com',
      credentials: { api_key: 're_x', webhook_secret: `whsec_${secret.toString('base64')}` },
    });
    const hook = await apiRequest('POST', '/api/webhooks', {
      token, body: { url: `http://127.0.0.1:${receiver.address().port}/hook`, events: ['email.delivered'] },
    });
    assert.equal(hook.status, 201, hook.rawText);
    webhookId = hook.data.webhook.id;
  });

  after(async () => {
    Object.assign(process.env, saved);
    if (receiver) await new Promise((r) => receiver.close(r));
    await run(['stop', port]).catch(() => {});
  });

  function deliver(event, key = secret) {
    const rawBody = JSON.stringify(event);
    const [id, ts] = [`msg_${randomBytes(8).toString('hex')}`, String(Math.floor(Date.now() / 1000))];
    const sig = createHmac('sha256', key).update(`${id}.${ts}.${rawBody}`).digest('base64');
    return apiRequest('POST', '/api/provider-events/main', {
      noAuth: true, rawBody, headers: { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` },
    });
  }

  test('the address endpoints answer 404 with their own code', async () => {
    for (const [method, path] of [['GET', ''], ['POST', ''], ['PATCH', '/1'], ['DELETE', '/1']]) {
      const body = method === 'GET' || method === 'DELETE' ? {} : { body: { address, provider_id: 'main', webhook_id: webhookId } };
      const res = await apiRequest(method, `/api/inbound-addresses${path}`, { token, ...body });
      assert.deepEqual([res.status, res.data.code], [404, 'received_mail_disabled'], `${method} ${path}`);
    }
    assert.equal((await apiRequest('GET', '/api/inbound-addresses', { noAuth: true })).status, 401);
    assert.deepEqual(await localD1('SELECT * FROM inbound_addresses'), []);
  });

  test('a signed event stores nothing, even for an address that was listed before; a bad signature is still refused', async () => {
    await localD1(`INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
      VALUES ('${address}', 'main', '${webhookId}', 1, 1)`);
    const event = { type: 'email.received', created_at: new Date().toISOString(), data: { email_id: randomUUID(), to: [address], subject: 'Hello' } };
    const res = await deliver(event);
    assert.deepEqual([res.status, res.data], [200, { received: 0 }]);
    assert.equal((await deliver(event, randomBytes(24))).status, 401);
    const [counts] = await localD1(`SELECT (SELECT COUNT(*) FROM webhook_deliveries) AS deliveries,
      (SELECT COUNT(*) FROM email_events) AS events, (SELECT COUNT(*) FROM rate_limits WHERE bucket LIKE 'inbound%') AS hits`);
    assert.deepEqual(counts, { deliveries: 0, events: 0, hits: 0 });
  });

  test('status events still arrive', async () => {
    const sent = await signedSend({ to: 'user@example.com', subject: 'Status', html: '<p>x</p>', provider_id: 'main' });
    assert.equal(sent.status, 202, sent.rawText);
    const email = await waitForEmailStatus(sent.data.id, 'sent');
    const res = await deliver({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: email.provider_message_id, to: ['user@example.com'] } });
    assert.deepEqual([res.status, res.data], [200, { received: 1 }]);
    for (const end = Date.now() + 8000; Date.now() < end && !deliveries.length;) await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(deliveries.map((d) => d.type), ['email.delivered']);
  });

  test('the dashboard shows neither the section nor the docs row, and does when switched on', async () => {
    const page = async (base) => (await fetch(`${base}/`)).text();
    const [off, on] = [await page(getEnv().baseUrl), await page(shared)];
    const parts = ['<h2 class="card-title">Received Mail</h2>', 'id="inbound-modal"', 'id="inbound-body"', "['email.received', "];
    for (const part of parts) assert.deepEqual([off.includes(part), on.includes(part)], [false, true], part);
    assert.ok(off.includes("['email.delivered', ") && off.includes('const RECEIVED_MAIL = false;') && on.includes('const RECEIVED_MAIL = true;'));
    for (const html of [off, on]) {
      for (const [, js] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Function(js); // still valid JavaScript
      assert.equal(html.match(/<div\b/g).length - html.match(/<\/div>/g).length, on.match(/<div\b/g).length - on.match(/<\/div>/g).length);
    }
  });

  const cron = async () => {
    assert.equal((await fetch(`${getEnv().baseUrl}/__scheduled`)).status, 200);
    await new Promise((r) => setTimeout(r, 700));
  };
  /** Rows as they are left when notices were switched on: due, some of them tried before. */
  const addWaiting = (type, prefix, count, attempts = 0) => localD1(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
    INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
    SELECT '${webhookId}', '${prefix}' || i, '${type}', '{"id":"${prefix}' || i || '","subject":"Waiting"}', 'pending', ${attempts}, ${Date.now() - 60_000}, ${Date.now()}, 1 FROM n`);
  const noticeRows = () => localD1(`SELECT status, last_error, MAX(payload_json) AS payload_json, COUNT(*) AS n
    FROM webhook_deliveries WHERE event_type = 'email.received' GROUP BY 1, 2 ORDER BY 1`);

  test('waiting notices are not sent but failed and emptied, all in one run, while other events go out', async () => {
    deliveries.length = 0;
    await addWaiting('email.received', 'rcv_', 30, 2);
    await addWaiting('email.delivered', 'evt_a', 1);
    await cron();
    assert.deepEqual(deliveries.map((d) => d.id), ['evt_a1']);
    assert.deepEqual(await noticeRows(), [{ status: 'failed', last_error: 'Received mail is switched off', payload_json: '', n: 30 }]);
  });

  test('waiting notices are not sent either if they could not be marked as failed', async () => {
    deliveries.length = 0;
    await localD1("DELETE FROM webhook_deliveries WHERE event_type = 'email.received'");
    await localD1(`CREATE TRIGGER keep_waiting BEFORE UPDATE ON webhook_deliveries WHEN NEW.last_error = 'Received mail is switched off'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    try {
      await addWaiting('email.received', 'rcv_', 2);
      await addWaiting('email.delivered', 'evt_b', 1);
      await cron();
      assert.deepEqual(deliveries.map((d) => d.id), ['evt_b1']);
      assert.deepEqual((await noticeRows()).map((r) => [r.status, r.n]), [['pending', 2]]);
    } finally {
      await localD1('DROP TRIGGER keep_waiting');
    }
    await cron();
    assert.deepEqual((await noticeRows()).map((r) => [r.status, r.n]), [['failed', 2]]);
  });

  test('linking a provider that still has addresses says that received mail must be switched on first', async () => {
    await createProvider(token, { id: 'target', name: 'target', type: 'resend', from_email: 'x@example.com', credentials: { api_key: 're_y' } });
    const refused = await apiRequest('PUT', '/api/providers', { token, body: { id: 'main', events_from_provider_id: 'target' } });
    assert.equal(refused.status, 400, refused.rawText);
    assert.equal(refused.data.error, 'This provider still has addresses under Received Mail, which is switched off. '
      + 'Set RECEIVED_MAIL_ENABLED to true, then move them to the main provider or delete them before you link it');
    assert.deepEqual(await localD1("SELECT id FROM providers WHERE events_from_provider_id IS NOT NULL"), [], 'not linked');
  });

  // Last, because it restarts the worker of this file.
  test('switching on again sends none of the old notices', async () => {
    deliveries.length = 0;
    await run(['stop', port]);
    for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      if (!(await fetch(`${getEnv().baseUrl}/api/health`).catch(() => null))) break;
    }
    await run(['start', port, 'full'], { UNSENT_E2E_RECEIVED_MAIL: 'true', UNSENT_E2E_KEEP_STATE: '1' });
    assert.equal((await apiRequest('GET', '/api/inbound-addresses', { token: await adminLogin() })).status, 200, 'switched on');
    await localD1("UPDATE webhook_deliveries SET next_attempt_at = 1 WHERE event_type = 'email.received'");
    await addWaiting('email.received', 'rcv_new', 1);
    await cron();
    assert.deepEqual(deliveries.map((d) => d.id), ['rcv_new1'], 'only the new one');
    assert.deepEqual((await noticeRows()).map((r) => [r.status, r.n]), [['delivered', 1], ['failed', 2]]);
  });
});
