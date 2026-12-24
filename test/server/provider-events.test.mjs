// Inbound provider events: failed-attempt limiter, unsent_email_id matching and body size limit.
import { after, afterEach, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createHmac, generateKeyPairSync, randomBytes, randomInt, sign } from 'node:crypto';
import {
  adminLogin,
  apiRequest,
  createProvider,
  deleteProvider,
  getEnv,
  localD1,
  signedSend,
  waitForEmailStatus,
} from './helpers.mjs';

const MAX_BODY = 1024 * 1024;
const LIMIT = 20;
const uid = (label) => `pe_${label}_${randomBytes(5).toString('hex')}`;
const newIp = () => `2001:db8::${randomInt(1, 0xffff).toString(16)}:${randomInt(1, 0xffff).toString(16)}`;

describe('Inbound provider events', () => {
  let token;
  const ids = [];

  before(async () => { token = await adminLogin(); });
  // Leave no such reply behind for the next test or file (see sendUntilHandled).
  afterEach(async () => {
    for (let i = 0; i < 3; i++) await post(uid('none'), '{}');
  });
  after(async () => {
    for (const id of ids) await deleteProvider(token, id).catch(() => {});
  });

  /**
   * When the worker answers before an upload is finished, the proxy inside `wrangler dev` may answer
   * that request or the next one with its own 503. Repeat on that reply only.
   */
  async function sendUntilHandled(send) {
    for (let attempt = 0; ; attempt++) {
      const res = await send();
      if (attempt === 5 || res.status !== 503 || !res.rawText.startsWith('Your worker restarted mid-request')) return res;
    }
  }

  async function entry(type, credentials, overrides = {}) {
    const id = overrides.id || uid(type);
    await createProvider(token, {
      id, name: id, type, from_email: `${type}@example.com`, routing_policy: 'direct_only', credentials, ...overrides,
    });
    if (!ids.includes(id)) ids.push(id);
    return { id };
  }

  async function resend(overrides) {
    const secret = randomBytes(24);
    const { id } = await entry('resend', { api_key: 're_x', webhook_secret: `whsec_${secret.toString('base64')}` }, overrides);
    return { id, secret };
  }

  async function send(via) {
    const res = await signedSend({ to: 'rcpt@example.com', subject: uid('mail'), html: '<p>hi</p>', provider_id: via.id });
    assert.equal(res.status, 202, res.rawText);
    return waitForEmailStatus(res.data.id, ['sent']);
  }

  const bounce = (data) => JSON.stringify({
    type: 'email.bounced',
    created_at: new Date().toISOString(),
    data: { to: ['rcpt@example.com'], bounce: { type: 'Permanent', message: '550' }, ...data },
  });

  function svix(rawBody, secret) {
    const [id, ts] = [uid('msg'), String(Math.floor(Date.now() / 1000))];
    const sig = createHmac('sha256', secret).update(`${id}.${ts}.`).update(rawBody).digest('base64');
    return { 'svix-id': id, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` };
  }

  const post = (id, rawBody, headers = {}, ip = newIp()) => sendUntilHandled(() =>
    apiRequest('POST', `/api/provider-events/${id}`, { noAuth: true, rawBody, headers: { 'CF-Connecting-IP': ip, ...headers } }));

  const deliver = (to, rawBody, ip) => post(to.id, rawBody, svix(rawBody, to.secret), ip);

  /** Send the body in pieces, without a Content-Length. */
  const postChunked = (id, chunks, headers = {}, ip = newIp()) => sendUntilHandled(async () => {
    const iterator = chunks();
    const res = await fetch(`${getEnv().baseUrl}/api/provider-events/${id}`, {
      method: 'POST',
      duplex: 'half',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
      body: new ReadableStream({
        pull(controller) {
          const { done, value } = iterator.next();
          if (done) return controller.close();
          controller.enqueue(value);
        },
      }),
    });
    return { status: res.status, rawText: await res.text() };
  });

  const pieces = (buffer, size) => function* () {
    for (let i = 0; i < buffer.length; i += size) yield buffer.subarray(i, i + size);
  };

  const eventsOf = async (email) => (await apiRequest('GET', `/api/emails/${email.id}`)).data.email.events;
  const hitsOf = async (ip) =>
    (await localD1(`SELECT COALESCE(SUM(count), 0) AS n FROM rate_limits WHERE bucket = 'provider-events:${ip}'`))[0].n;

  // ── Limiter ─────────────────────────────────────────────────────────────

  test('failed attempts from an IP never block valid events from it', async () => {
    const [a, ip] = [await resend(), newIp()];
    const email = await send(a);
    const body = bounce({ email_id: email.provider_message_id });
    const bad = () => post(a.id, body, svix(body, randomBytes(24)), ip);
    for (let i = 0; i < LIMIT; i++) assert.equal((await bad()).status, 401, `attempt ${i + 1}`);
    assert.equal((await bad()).status, 429);
    assert.deepEqual(await eventsOf(email), [], 'a wrong signature stores nothing');

    const valid = await deliver(a, body, ip);
    assert.equal(valid.status, 200, valid.rawText);
    assert.deepEqual(valid.data, { received: 1 });
    assert.equal((await eventsOf(email)).length, 1);

    const refused = await bad();
    assert.equal(refused.status, 429);
    assert.equal(refused.data.code, 'rate_limited');
    assert.ok(Number(refused.headers.get('retry-after')) >= 1);
  });

  test('a burst of parallel valid events is accepted and not counted', async () => {
    const [a, ip] = [await resend(), newIp()];
    const body = bounce({ email_id: 're_not_ours' });
    const statuses = await Promise.all(Array.from({ length: 200 }, async () => (await deliver(a, body, ip)).status));
    assert.deepEqual(statuses.filter((s) => s !== 200), []);
    assert.equal(await hitsOf(ip), 0);
  });

  test('valid SendGrid and Mailgun requests are not blocked either', async () => {
    const ip = newIp();
    for (let i = 0; i < LIMIT + 1; i++) await post(uid('none'), '{}', {}, ip);

    const key = randomBytes(16).toString('hex');
    const mailgun = await entry('mailgun', { api_key: 'k', domain: 'mg.example.com', webhook_signing_key: key });
    const [timestamp, mgToken] = [String(Math.floor(Date.now() / 1000)), uid('tok')];
    const signature = createHmac('sha256', key).update(timestamp + mgToken).digest('hex');
    const mg = await post(mailgun.id, JSON.stringify({ signature: { timestamp, token: mgToken, signature }, 'event-data': {} }), {}, ip);
    assert.equal(mg.status, 200, mg.rawText);

    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const sendgrid = await entry('sendgrid', {
      api_key: 'k', webhook_public_key: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    });
    const sg = await post(sendgrid.id, '[]', {
      'X-Twilio-Email-Event-Webhook-Timestamp': timestamp,
      'X-Twilio-Email-Event-Webhook-Signature': sign('sha256', Buffer.from(`${timestamp}[]`), privateKey).toString('base64'),
    }, ip);
    assert.equal(sg.status, 200, sg.rawText);
  });

  test('Postmark passwords stay limited, even the right one after the limit', async () => {
    const pm = await entry('postmark', { server_token: 't', webhook_username: 'u', webhook_password: 'right-password-123456' });
    const auth = (password) => ({ Authorization: `Basic ${Buffer.from(`u:${password}`).toString('base64')}` });
    const ip = newIp();
    for (let i = 0; i < LIMIT + 2; i++) assert.equal((await post(pm.id, '{}', auth('right-password-123456'), ip)).status, 200);
    for (let i = 0; i < LIMIT; i++) assert.equal((await post(pm.id, '{}', auth(`wrong-password-${i}`), ip)).status, 401);
    assert.equal((await post(pm.id, '{}', auth('wrong-password-x'), ip)).status, 429);
    assert.equal((await post(pm.id, '{}', auth('right-password-123456'), ip)).status, 429);
  });

  test('all failures look the same and reach the limit after the same number of attempts', async () => {
    const broken = await resend();
    await localD1(`UPDATE providers SET credentials_json = 'not decryptable' WHERE id = '${broken.id}'`);
    const targets = {
      unknown: uid('none'),
      smtp: (await entry('smtp', { host: 'smtp.example.com', port: 587, username: 'u', password: 'p' })).id,
      inactive: (await resend({ is_active: false })).id,
      undecryptable: broken.id,
      resend: (await resend()).id,
      sendgrid: (await entry('sendgrid', { api_key: 'k' })).id,
      mailgun: (await entry('mailgun', { api_key: 'k', domain: 'mg.example.com', webhook_signing_key: 'key' })).id,
      postmark: (await entry('postmark', { server_token: 't', webhook_username: 'u', webhook_password: 'right-password-123456' })).id,
    };
    const shape = (res) => ({ status: res.status, body: res.rawText, headers: [...res.headers.keys()].sort() });
    for (const body of ['{}', 'not json']) {
      const seen = await Promise.all(Object.entries(targets).map(async ([name, id]) => {
        const ip = newIp();
        const replies = [];
        for (let i = 0; i < LIMIT + 1; i++) replies.push(shape(await post(id, body, {}, ip)));
        return [name, replies];
      }));
      const expected = seen[0][1];
      assert.deepEqual(expected.map((r) => r.status), [...Array(LIMIT).fill(401), 429]);
      for (const [name, replies] of seen) assert.deepEqual(replies, expected, name);
    }
  });

  test('without the limiter store failures get 503 and valid events still pass', async () => {
    const a = await resend();
    const body = bounce({ email_id: 're_not_ours' });
    await localD1('ALTER TABLE rate_limits RENAME TO rate_limits_off');
    let replies;
    try {
      replies = [await deliver(a, body), await post(a.id, body, svix(body, randomBytes(24))), await post(uid('none'), body)];
    } finally {
      await localD1('ALTER TABLE rate_limits_off RENAME TO rate_limits');
    }
    assert.deepEqual(replies.map((r) => r.status), [200, 503, 503]);
    assert.equal(replies[1].rawText, replies[2].rawText);
  });

  // ── unsent_email_id ─────────────────────────────────────────────────────

  test('a Resend event with another message id does not match by unsent_email_id', async () => {
    const a = await resend();
    const email = await send(a);
    const tags = { unsent_email_id: String(email.id) };
    assert.equal((await deliver(a, bounce({ email_id: 're_foreign', tags }))).status, 200);
    assert.equal((await eventsOf(email)).length, 0, 'guessed tag, foreign message id');

    // The tag still works while there is no message id to contradict it.
    assert.equal((await deliver(a, bounce({ tags }))).status, 200);
    assert.equal((await eventsOf(email)).length, 1, 'event without a message id');
    await localD1(`UPDATE emails SET provider_message_id = NULL WHERE id = ${email.id}`);
    assert.equal((await deliver(a, bounce({ email_id: 're_first_seen', tags }))).status, 200);
    assert.equal((await eventsOf(email)).length, 2, 'email without a stored message id');
  });

  test('an entry id re-created for another account does not reach old emails by unsent_email_id', async () => {
    const old = await resend();
    const email = await send(old);
    await deleteProvider(token, old.id);
    const recreated = await resend({ id: old.id });
    const body = bounce({ email_id: 're_new_account', tags: { unsent_email_id: String(email.id) } });
    assert.equal((await deliver(recreated, body)).status, 200);
    assert.equal((await eventsOf(email)).length, 0);
  });

  // ── Body size ───────────────────────────────────────────────────────────

  test('an oversized body is dropped with the same 200 for every entry', async () => {
    const [a, ip] = [await resend(), newIp()];
    const email = await send(a);
    const targets = [
      a.id,
      uid('none'),
      (await entry('smtp', { host: 'smtp.example.com', port: 587, username: 'u', password: 'p' })).id,
      (await entry('postmark', { server_token: 't', webhook_username: 'u', webhook_password: 'right-password-123456' })).id,
    ];
    const body = Buffer.from(bounce({ email_id: email.provider_message_id, pad: 'x'.repeat(MAX_BODY) }));
    for (const id of targets) {
      const headers = svix(body, a.secret);
      for (const res of [await post(id, body, headers, ip), await postChunked(id, pieces(body, 65536), headers, ip)]) {
        assert.equal(res.status, 200, res.rawText);
        assert.equal(res.rawText, '{"received":0}');
      }
    }
    assert.equal((await eventsOf(email)).length, 0);
    assert.equal(await hitsOf(ip), 0, 'limiter not touched');
  });

  test('the reply comes at the limit, without waiting for the rest of the body', async () => {
    const res = await sendUntilHandled(() => new Promise((resolve, reject) => {
      const req = request(`${getEnv().baseUrl}/api/provider-events/${uid('none')}`, {
        method: 'POST',
        agent: false,
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': newIp() },
      });
      const timer = setTimeout(() => req.destroy(new Error('no reply while the upload was still open')), 5000);
      req.on('error', (err) => { clearTimeout(timer); reject(err); });
      req.on('response', (reply) => {
        let rawText = '';
        reply.on('data', (d) => { rawText += d; });
        reply.on('end', () => {
          clearTimeout(timer);
          resolve({ status: reply.statusCode, rawText });
          req.on('error', () => {});
          req.destroy();
        });
      });
      // Just over the limit in chunks without a Content-Length; the request is never finished.
      for (let sent = 0; sent <= MAX_BODY; sent += 65536) req.write(Buffer.alloc(65536, 0x20));
    }));
    assert.equal(res.status, 200, res.rawText);
    assert.equal(res.rawText, '{"received":0}');
  });

  test('a body sent in thousands of tiny chunks is verified and recorded', async () => {
    const a = await resend();
    const email = await send(a);
    const reason = '550 Postfach unzustellbar – größer als erlaubt';
    const body = Buffer.from(bounce({
      email_id: email.provider_message_id,
      bounce: { type: 'Permanent', message: reason },
      pad: '€'.repeat(6000),
    }));
    const res = await postChunked(a.id, pieces(body, 4), svix(body, a.secret));
    assert.equal(res.rawText, '{"received":1}');
    const events = await eventsOf(email);
    assert.equal(events.length, 1);
    assert.equal(events[0].reason, reason);
    assert.equal(events[0].recipient, 'rcpt@example.com');
  });

  test('a multi-byte body just under the limit is verified on the exact text', async () => {
    const a = await resend();
    const email = await send(a);
    const start = bounce({ email_id: email.provider_message_id, pad: '' });
    const free = MAX_BODY - Buffer.byteLength(start);
    const pad = '€'.repeat(Math.floor(free / 3)) + 'x'.repeat(free % 3);
    const body = Buffer.from(start.replace('"pad":""', `"pad":"${pad}"`));
    assert.equal(body.length, MAX_BODY);
    // 1021 is not a multiple of 3, so characters are split between chunks.
    const res = await postChunked(a.id, pieces(body, 1021), svix(body, a.secret));
    assert.equal(res.rawText, '{"received":1}');
    assert.equal((await eventsOf(email)).length, 1);
    assert.equal((await postChunked(a.id, pieces(Buffer.concat([body, Buffer.from(' ')]), 1021), svix(body, a.secret))).rawText, '{"received":0}');

    // A byte order mark is part of the signed text, as with request.text(); it is only invalid as JSON.
    const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(start)]);
    const withBom = await post(a.id, bom, svix(bom, a.secret));
    assert.equal(withBom.status, 400, withBom.rawText);
    assert.equal(withBom.data.code, 'invalid_json');
  });
});
