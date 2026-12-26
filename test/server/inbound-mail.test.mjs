// Notices for received mail (Resend email.received, migration 0012). Mail to an address listed in
// inbound_addresses queues one signed notice; all other mail must leave no trace.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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

const DAY = 24 * 60 * 60 * 1000;
const uid = (label) => `im_${label}_${randomBytes(5).toString('hex')}`;
const addr = (local = 'mail') => `${local}-${randomBytes(4).toString('hex')}@example.com`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hashOf = (...addresses) => createHash('sha256').update(addresses.sort().join('\n')).digest('hex').slice(0, 12);

async function until(check, message, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
    const value = await check();
    if (value) return value;
  }
  assert.fail(`timed out: ${message}`);
}

describe('Notices for received mail', () => {
  let token;
  let server;
  let base;
  const requests = [];
  const answers = new Map(); // path -> status, or a function that returns it
  const cleanup = [];

  before(async () => {
    token = await adminLogin();
    server = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', async () => {
        requests.push({ path: req.url, headers: req.headers, raw: Buffer.concat(chunks).toString('utf8') });
        const answer = answers.get(req.url) ?? 200;
        res.statusCode = typeof answer === 'function' ? await answer() : answer;
        res.end('{}');
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    for (const fn of cleanup.reverse()) await fn().catch(() => {});
    if (server) await new Promise((r) => server.close(r));
  });

  // ── Set-up ──────────────────────────────────────────────────────────────

  async function entry(overrides = {}) {
    const secret = randomBytes(24);
    const id = overrides.id || uid('entry');
    await createProvider(token, {
      id, name: id, type: 'resend', from_email: 'news@example.com', routing_policy: 'direct_only',
      credentials: { api_key: 're_x', webhook_secret: `whsec_${secret.toString('base64')}` }, ...overrides,
    });
    cleanup.push(() => deleteProvider(token, id));
    return { id, secret };
  }

  const updateEntry = (id, body) => apiRequest('PUT', '/api/providers', { token, body: { id, ...body } });

  async function hook(body = {}) {
    const path = `/${uid('hook')}`;
    const res = await apiRequest('POST', '/api/webhooks', { token, body: { url: base + path, events: ['email.failed'], ...body } });
    assert.equal(res.status, 201, res.rawText);
    const { id } = res.data.webhook;
    cleanup.push(() => apiRequest('DELETE', `/api/webhooks/${id}`, { token }));
    return { id, path, secret: res.data.secret };
  }

  const inbound = (method, path = '', body, opts = { token }) =>
    apiRequest(method, `/api/inbound-addresses${path}`, { ...opts, ...(body === undefined ? {} : { body }) });

  async function list(provider, webhook, address, extra = {}) {
    const res = await inbound('POST', '', { address, provider_id: provider.id, webhook_id: webhook.id, ...extra });
    assert.equal(res.status, 201, res.rawText);
    return res.data.inbound_address;
  }

  /** Add a row that the API would refuse, as older code or a race could leave it. */
  const forceRow = (address, provider, webhook) => localD1(`INSERT INTO inbound_addresses
    (address, provider_id, webhook_id, created_at, updated_at) VALUES ('${address}', '${provider.id}', '${webhook.id}', 1, 1)`);

  /** An entry, a webhook and one listed address. */
  async function setup(extra = {}, local) {
    const [e, w, address] = [await entry(), await hook(), addr(local)];
    const row = await list(e, w, address, extra);
    return { e, w, address, row };
  }

  // ── Events ──────────────────────────────────────────────────────────────

  function received(data = {}, top = {}) {
    return {
      type: 'email.received',
      created_at: '2026-01-02T03:04:06.000Z',
      ...top,
      data: {
        email_id: randomUUID(),
        created_at: '2026-01-02T03:04:05.678Z',
        from: 'Some Sender <sender@example.com>',
        to: [], cc: [], bcc: [], received_for: [],
        message_id: '<message@example.com>',
        subject: 'Hello',
        attachments: [],
        ...data,
      },
    };
  }

  /** `wrangler dev` may answer the request after a cut-off upload with its own 503: repeat on that only. */
  async function deliver(to, event, { secret = to.secret, headers } = {}) {
    const rawBody = typeof event === 'string' ? event : JSON.stringify(event);
    for (let attempt = 0; ; attempt++) {
      const [svixId, ts] = [uid('msg'), String(Math.floor(Date.now() / 1000))];
      const sig = createHmac('sha256', secret).update(`${svixId}.${ts}.${rawBody}`).digest('base64');
      const res = await apiRequest('POST', `/api/provider-events/${to.id}`, {
        noAuth: true,
        rawBody,
        headers: {
          'CF-Connecting-IP': `2001:db8::${randomInt(1, 0xffff).toString(16)}`,
          ...(headers || { 'svix-id': svixId, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }),
        },
      });
      if (attempt === 5 || res.status !== 503 || !res.rawText.startsWith('Your worker restarted mid-request')) return res;
    }
  }

  async function deliverOk(...args) {
    const res = await deliver(...args);
    assert.equal(res.status, 200, res.rawText);
    assert.deepEqual(res.data, { received: 1 }, 'the reply must not tell whether an address matched');
  }

  // ── Results ─────────────────────────────────────────────────────────────

  const requestsTo = (w) => requests.filter((r) => r.path === w.path);
  const cron = async () => assert.equal((await fetch(`${getEnv().baseUrl}/__scheduled`)).status, 200);
  const rowsOf = async (w) =>
    (await apiRequest('GET', `/api/webhooks/${w.id}/deliveries?limit=200`, { token })).data.deliveries;

  /** Wait until `w` has exactly `count` notices, all delivered, and return their bodies, oldest first. */
  async function notices(w, count) {
    await until(async () => {
      const rows = await rowsOf(w);
      return rows.length >= count && rows.every((r) => r.status === 'delivered');
    }, `${count} delivered notices`);
    await sleep(150);
    assert.equal((await rowsOf(w)).length, count, 'stored rows');
    assert.equal(requestsTo(w).length, count, 'requests');
    return requestsTo(w).map((r) => JSON.parse(r.raw));
  }

  async function none(w, message) {
    await sleep(150);
    assert.equal((await rowsOf(w)).length, 0, `stored: ${message}`);
    assert.equal(requestsTo(w).length, 0, `sent: ${message}`);
  }

  const workerLog = () => readFileSync(join(process.env.UNSENT_E2E_DIR, 'worker.log'), 'utf8');

  /** Everything in the local database files, including the write-ahead log and freed pages. */
  function databaseBytes() {
    const dir = join(process.env.UNSENT_E2E_DIR, 'state');
    return Buffer.concat(readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => readFileSync(join(f.parentPath ?? f.path, f.name))));
  }

  // ── Matching ────────────────────────────────────────────────────────────

  test('a listed address in to, cc, bcc or received_for raises one notice, in any of the usual forms', async () => {
    const { e, w, address } = await setup();
    const [local] = address.split('@');
    const forms = [
      { to: [address] },
      { cc: [address] },
      { bcc: [address] },
      { received_for: [address] },
      { to: address },
      { received_for: address },
      { to: [`  ${local.toUpperCase()}@Example.COM `] },
      { to: [`Our Team <${address}>`] },
      { to: [`<${address}>`] },
      { cc: [`"Doe, Jane" <${address}>`] },
      { cc: [`"a <other@example.com> b" <${address}>`] },
      { cc: [`other@example.com <${address}>`] },
      { to: [address], cc: [address.toUpperCase()], received_for: [`X <${address}>`] },
    ];
    const ids = [];
    for (const form of forms) {
      const event = received(form);
      ids.push(event.data.email_id);
      await deliverOk(e, event);
    }
    const got = await notices(w, forms.length);
    assert.deepEqual(got.map((n) => n.data.provider_email_id).sort(), ids.sort());
    for (const n of got) {
      assert.deepEqual(Object.keys(n), ['id', 'type', 'created_at', 'data']);
      assert.deepEqual(Object.keys(n.data), ['provider_email_id', 'addresses', 'received_at'], 'no subject by default');
      assert.equal(n.type, 'email.received');
      assert.equal(n.id, `rcv_${n.data.provider_email_id}_${hashOf(address)}`);
      assert.deepEqual(n.data.addresses, [address]);
      assert.equal(n.data.received_at, Date.parse('2026-01-02T03:04:05.678Z'));
      assert.ok(Math.abs(Date.now() - n.created_at) < 60_000);
    }
  });

  test('mail to other addresses gets the same reply and leaves no row and no log line', async () => {
    const { e, w, address } = await setup({}, 'kiosk');
    const [local] = address.split('@');
    const marker = uid('nomatch').replaceAll('_', '');
    const unmatched = [
      `${local}+tag@example.com`,
      `other-${address}`,
      `${address}.example.net`,
      `${local}@sub.example.com`,
      `${local}@example.org`,
      address.replace('k', '\u212a'), // Kelvin sign, lower-cases to a plain k
      address.replace('o', '\u043e'), // Cyrillic o
      address.replace('@', '\uff20'),
      `${address}\u200b`,
      `"${address}" <other@example.com>`,
      `"x <${address}>" <other@example.com>`,
      `"x \\" <${address}>" <other@example.com>`,
      `${address} <other@example.com>`,
      `<${address}> <other@example.com>`,
      `"<${address}>"`,
      `"${address}"`,
      '*@example.com',
    ];
    const logBefore = workerLog().length;
    for (const to of unmatched) await deliverOk(e, received({ email_id: `${marker}x`, to: [to], cc: to, bcc: [to], received_for: [to] }));
    // Listed addresses in other fields don't count, and odd values must not break anything.
    await deliverOk(e, received({ email_id: `${marker}x`, from: address, reply_to: [address], subject: address }));
    await deliverOk(e, received({ email_id: `${marker}x`, to: null, cc: 7, bcc: [null, {}, [address]], received_for: { a: address } }));
    for (const data of [null, undefined, 'text', []]) await deliverOk(e, { type: 'email.received', data });
    await deliverOk(e, { ...received({ email_id: `${marker}x`, to: [address] }), type: 'inbox.email.received' });
    await none(w, 'unmatched mail');

    assert.ok(!databaseBytes().includes(marker), 'nothing in the database');
    const lines = workerLog().slice(logBefore).split('\n')
      .filter((l) => l.trim() && !/\[wrangler:inf\] [A-Z]+ \/\S* \d{3} /.test(l));
    assert.deepEqual(lines, [], 'no log line besides the request lines of wrangler dev');

    await deliverOk(e, received({ to: [address] }));
    await notices(w, 1); // the row itself works
  });

  test('only the entry whose signature passed counts, and only active rows', async () => {
    const { e, w, address, row } = await setup();
    const [other, linked] = [await entry(), await entry({ events_from_provider_id: e.id })];
    const event = received({ to: [address] });
    await deliverOk(other, event);
    await deliverOk(linked, event);
    const viaLink = addr();
    await forceRow(viaLink, linked, w); // the API refuses this
    await deliverOk(e, received({ to: [viaLink] }));

    for (const res of [
      await deliver(e, event, { secret: other.secret }),
      await deliver(e, event, { headers: {} }),
    ]) assert.equal(res.status, 401, res.rawText);
    await none(w, 'other entry or bad signature');

    assert.equal((await inbound('PATCH', `/${row.id}`, { is_active: false })).status, 200);
    await deliverOk(e, event);
    await none(w, 'inactive row');
    assert.equal((await inbound('PATCH', `/${row.id}`, { is_active: true })).status, 200);
    assert.equal((await apiRequest('PATCH', `/api/webhooks/${w.id}`, { token, body: { is_active: false } })).status, 200);
    await deliverOk(e, event);
    await none(w, 'inactive webhook');
    assert.equal((await apiRequest('PATCH', `/api/webhooks/${w.id}`, { token, body: { is_active: true } })).status, 200);
    await deliverOk(e, event);
    await notices(w, 1);
  });

  test('entries that are not Resend keep ignoring such events', async () => {
    const w = await hook();
    const address = addr();
    const password = randomBytes(16).toString('hex');
    const pm = await entry({ type: 'postmark', credentials: { server_token: 'x', webhook_username: 'u', webhook_password: password } });
    await localD1(`INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
      VALUES ('${address}', '${pm.id}', '${w.id}', 1, 1)`);
    const headers = { Authorization: `Basic ${Buffer.from(`u:${password}`).toString('base64')}` };
    const res = await deliver(pm, received({ to: [address] }), { headers });
    assert.equal(res.status, 200, res.rawText);
    await none(w, 'Postmark entry');
  });

  test('several matches: one notice per webhook, each naming only its own addresses', async () => {
    const [e, w1, w2] = [await entry(), await hook(), await hook()];
    const [z, a, b, unused] = [addr('z'), addr('a'), addr('b'), addr('unused')];
    await list(e, w1, z);
    await list(e, w1, a);
    await list(e, w1, unused);
    await list(e, w2, b);
    const stranger = addr('stranger');
    const event = received({ to: [z, stranger], cc: [b], received_for: [a] });
    await deliverOk(e, event);

    const [n1] = await notices(w1, 1);
    const [n2] = await notices(w2, 1);
    assert.deepEqual(n1.data.addresses, [a, z], 'sorted');
    assert.equal(n1.id, `rcv_${event.data.email_id}_${hashOf(a, z)}`);
    assert.deepEqual(n2.data.addresses, [b]);
    assert.equal(n2.id, `rcv_${event.data.email_id}_${hashOf(b)}`);
    for (const r of [...requestsTo(w1), ...requestsTo(w2)]) assert.ok(!r.raw.includes(stranger));
  });

  test('other webhooks never get the event, whatever their event list says', async () => {
    const all = await hook({ events: undefined });
    const forced = await hook();
    await localD1(`UPDATE webhooks SET events_json = '["email.received"]' WHERE id = '${forced.id}'`);
    const { data } = await apiRequest('GET', '/api/webhooks', { token });
    assert.ok(!data.webhooks.find((x) => x.id === all.id).events.includes('email.received'), 'not in the default');
    const refused = await apiRequest('POST', '/api/webhooks', { token, body: { url: `${base}/x`, events: ['email.received'] } });
    assert.equal(refused.status, 400, refused.rawText);

    const { e, w, address } = await setup();
    await deliverOk(e, received({ to: [address] }));
    await notices(w, 1); // subscribed to email.failed only: the address row alone decides
    await none(all, 'all event types');
    await none(forced, 'forced event type');
  });

  // ── Notice ──────────────────────────────────────────────────────────────

  test('the subject is sent only if switched on for every matched address, and is cut safely', async () => {
    const { e, w, address, row } = await setup({ forward_subject: true });
    const off = addr('off');
    await list(e, w, off);
    const cases = [
      ['Short \u2603 "subject"', 'Short \u2603 "subject"'],
      ['', ''],
      ['x'.repeat(512), 'x'.repeat(512)],
      ['x'.repeat(600), 'x'.repeat(512)],
      [`${'x'.repeat(510)}\u{1f600}y`, `${'x'.repeat(510)}\u{1f600}`],
      [`${'x'.repeat(511)}\u{1f600}y`, 'x'.repeat(511)],
      [42, undefined],
      [undefined, undefined],
    ];
    for (const [i, [subject, expected]] of cases.entries()) {
      await deliverOk(e, received({ to: [address], subject }));
      const n = (await notices(w, i + 1)).at(-1);
      assert.equal('subject' in n.data, expected !== undefined);
      assert.equal(n.data.subject, expected);
    }
    await deliverOk(e, received({ to: [address, off] }));
    assert.ok(!('subject' in (await notices(w, cases.length + 1)).at(-1).data), 'one address has it off');
    assert.equal((await inbound('PATCH', `/${row.id}`, { forward_subject: false })).data.inbound_address.forward_subject, false);
    await deliverOk(e, received({ to: [address] }));
    assert.ok(!('subject' in (await notices(w, cases.length + 2)).at(-1).data), 'switched off');
  });

  test('received_at falls back to the time of the event, then to now', async () => {
    const { e, w, address } = await setup();
    await deliverOk(e, received({ to: [address], created_at: 'not a date' }));
    await deliverOk(e, received({ to: [address], created_at: undefined }, { created_at: undefined }));
    const [first, second] = (await notices(w, 2)).map((n) => n.data.received_at);
    assert.equal(first, Date.parse('2026-01-02T03:04:06.000Z'));
    assert.ok(Math.abs(Date.now() - second) < 60_000);
  });

  test('nothing about the sender, other recipients or content is stored, sent or logged', async () => {
    const [good, bad] = [await setup(), await setup()];
    answers.set(bad.w.path, 500); // stays stored with its payload
    const secrets = Object.fromEntries(['sender', 'to', 'cc', 'bcc', 'rfor', 'msgid', 'subj', 'file', 'cid', 'extra']
      .map((k) => [k, `leak${k}${randomBytes(6).toString('hex')}`]));
    for (const { e, w, address } of [good, bad]) {
      await deliverOk(e, received({
        from: `${secrets.sender} <${secrets.sender}@example.com>`,
        to: [address, `${secrets.to} <${secrets.to}@example.com>`],
        cc: [`${secrets.cc}@example.com`],
        bcc: [`${secrets.bcc}@example.com`],
        received_for: [address, `${secrets.rfor}@example.com`],
        message_id: `<${secrets.msgid}@example.com>`,
        subject: secrets.subj,
        attachments: [{ id: secrets.file, filename: `${secrets.file}.pdf`, content_id: secrets.cid, content_type: 'application/pdf' }],
        [secrets.extra]: secrets.extra,
      }));
      await until(() => requestsTo(w).length === 1, 'notice sent');
    }
    await notices(good.w, 1);
    const db = databaseBytes();
    assert.ok(db.includes(bad.address), 'the search does see stored rows');
    for (const value of Object.values(secrets)) {
      assert.ok(!db.includes(value), `in the database: ${value}`);
      assert.ok(!workerLog().includes(value), `in the log: ${value}`);
      for (const r of requests) assert.ok(!(r.raw + JSON.stringify(r.headers)).includes(value), `sent: ${value}`);
    }
  });

  test('the signature verifies, also with both secrets during a rotation', async () => {
    const { e, w, address } = await setup();
    const check = (r, secrets) => {
      const [id, ts] = [r.headers['unsent-webhook-id'], r.headers['unsent-webhook-timestamp']];
      assert.equal(id, JSON.parse(r.raw).id);
      assert.ok(Math.abs(Date.now() / 1000 - Number(ts)) < 60);
      const expected = secrets.map((s) => `v1=${createHmac('sha256', s).update(`${id}.${ts}.${r.raw}`).digest('hex')}`);
      assert.equal(r.headers['unsent-signature'], expected.join(' '));
      assert.equal(r.headers['content-type'], 'application/json');
      assert.equal(r.headers['user-agent'], 'Unsent-Webhooks/1');
    };
    await deliverOk(e, received({ to: [address] }));
    await notices(w, 1);
    check(requestsTo(w)[0], [w.secret]);

    const rotated = await apiRequest('POST', `/api/webhooks/${w.id}/rotate-secret`, { token, body: {} });
    assert.equal(rotated.status, 200, rotated.rawText);
    await deliverOk(e, received({ to: [address] }));
    await notices(w, 2);
    check(requestsTo(w)[1], [rotated.data.secret, w.secret]);
  });

  test('an unusable email id gets 200, stores nothing and logs one fixed line', async () => {
    const { e, w, address } = await setup();
    const ids = ['a'.repeat(65), 'badid\r\nX-Injected: 1', 'badid x', 'badid\u00e9', 'badid/..', ' badid', 'badid\n', '', 42, null, undefined, ['badid']];
    const logBefore = workerLog().length;
    for (const email_id of ids) await deliverOk(e, received({ to: [address], email_id }));
    await none(w, 'unusable id');
    const count = () => workerLog().slice(logBefore).split('Received-mail event dropped: missing or unusable email id').length - 1;
    await until(() => count() === ids.length, 'one line per dropped event');
    const log = workerLog().slice(logBefore);
    assert.ok(!log.includes('badid') && !log.includes(address), 'no content in the log');

    const longest = 'aZ09_-'.padEnd(64, 'b');
    await deliverOk(e, received({ to: [address], email_id: longest }));
    await notices(w, 1);
    assert.equal(requestsTo(w)[0].headers['unsent-webhook-id'], `rcv_${longest}_${hashOf(address)}`);
  });

  // ── Duplicates, replays, failures ───────────────────────────────────────

  test('repeats of a waiting notice add no second row, also when they arrive together', async () => {
    const { e, w, address } = await setup();
    answers.set(w.path, 500);
    for (let round = 1; round <= 3; round++) {
      const event = received({ to: [address] });
      await Promise.all(Array.from({ length: 12 }, () => deliverOk(e, event)));
      await deliverOk(e, event);
      const rows = (await rowsOf(w)).filter((r) => r.event_id.includes(event.data.email_id));
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, 'pending');
    }
    // The index itself refuses a second waiting row, and only for this event type.
    const insert = (type) => localD1(`INSERT INTO webhook_deliveries
      (webhook_id, event_id, event_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
      SELECT webhook_id, event_id, '${type}', '{}', 'pending', 0, 9999999999999, created_at, 1
      FROM webhook_deliveries WHERE webhook_id = '${w.id}' AND event_type = 'email.received' LIMIT 1`);
    await assert.rejects(insert('email.received'));
    await insert('email.failed');
    await insert('email.failed');
  });

  test('a replay after delivery and after final failure raises a new notice with the same id', async () => {
    const { e, w, address } = await setup();
    const event = received({ to: [address] });
    await deliverOk(e, event);
    const [first] = await notices(w, 1);
    await deliverOk(e, event);
    const [, second] = await notices(w, 2);
    assert.equal(second.id, first.id);

    answers.set(w.path, 500);
    const failing = received({ to: [address] });
    await deliverOk(e, failing);
    const failed = async () => (await rowsOf(w)).filter((r) => r.event_id.includes(failing.data.email_id));
    await until(async () => {
      await cron();
      await sleep(320); // WEBHOOK_RETRY_DELAY_MS is 300
      return (await failed())[0].status === 'failed';
    }, 'final failure', 20_000);
    assert.equal((await failed())[0].attempts, 7);
    const sent = requestsTo(w).filter((r) => r.raw.includes(failing.data.email_id));
    assert.equal(new Set(sent.map((r) => r.raw)).size, 1, 'retries have the same body');

    answers.delete(w.path);
    await deliverOk(e, failing);
    await until(async () => (await failed()).some((r) => r.status === 'delivered'), 'replay after failure');
    assert.deepEqual((await failed()).map((r) => r.status).sort(), ['delivered', 'failed']);
  });

  test('if a notice cannot be stored the reply is a 5xx, nothing is half stored, and the retry works', async () => {
    const [e, w1, w2] = [await entry(), await hook(), await hook()];
    const [a, b] = [addr('a'), addr('b')];
    await list(e, w1, a);
    await list(e, w2, b);
    const event = received({ to: [a, b] });
    const logBefore = workerLog().length;
    const refused = async () => {
      const res = await deliver(e, event);
      assert.equal(res.status, 503, res.rawText);
      assert.equal(res.data.code, 'storage_unavailable');
    };

    const trigger = uid('trg');
    await localD1(`CREATE TRIGGER ${trigger} BEFORE INSERT ON webhook_deliveries WHEN NEW.webhook_id = '${w2.id}'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    try {
      await refused();
    } finally {
      await localD1(`DROP TRIGGER ${trigger}`);
    }
    await localD1('ALTER TABLE inbound_addresses RENAME TO inbound_addresses_away');
    try {
      await refused();
    } finally {
      await localD1('ALTER TABLE inbound_addresses_away RENAME TO inbound_addresses');
    }
    await none(w1, 'first of two webhooks');
    await none(w2, 'second of two webhooks');
    const log = workerLog().slice(logBefore);
    assert.ok(log.includes('Received-mail notice could not be stored'));
    assert.ok(!log.includes(a) && !log.includes(event.data.email_id));

    await deliverOk(e, event);
    await notices(w1, 1);
    await notices(w2, 1);
  });

  // ── Daily limit and shared queue ────────────────────────────────────────

  const LIMIT_LINE = 'Received-mail notices dropped: daily limit for this provider reached';
  const countOf = async (e) =>
    (await localD1(`SELECT COALESCE(SUM(count), 0) AS n FROM rate_limits WHERE bucket = 'inbound:${e.id}'`))[0].n;
  const setCount = (e, count) => {
    const start = Math.floor(Date.now() / DAY) * DAY;
    return localD1(`INSERT OR REPLACE INTO rate_limits (bucket, window_start, count, expires_at)
      VALUES ('inbound:${e.id}', ${start}, ${count}, ${start + DAY})`);
  };

  test('above 500 notices per entry and day the reply stays 200, nothing is stored and one line is logged', async () => {
    const { e, w, address } = await setup();
    const [w2, second] = [await hook(), `z${addr()}`];
    await list(e, w2, second);
    const other = await setup();
    await setCount(e, 498);
    const logBefore = workerLog().length;
    const logged = () => workerLog().slice(logBefore).split(LIMIT_LINE).length - 1;

    await deliverOk(e, received({ to: [address] })); // 499
    await deliverOk(e, received({ to: [address, second] })); // 500 for the first webhook, none left for the second
    await notices(w, 2);
    await none(w2, 'over the limit');
    const dropped = received({ to: [address, second] });
    await Promise.all(Array.from({ length: 8 }, () => deliverOk(e, dropped)));
    await notices(w, 2);
    await none(w2, 'over the limit');
    await until(() => logged() === 1, 'one log line');
    assert.equal(logged(), 1);
    const log = workerLog().slice(logBefore);
    assert.ok(!log.includes(address) && !log.includes(dropped.data.email_id));

    await deliverOk(other.e, received({ to: [other.address] }));
    await notices(other.w, 1); // the limit is per entry
    await setCount(e, 0);
    await deliverOk(e, dropped);
    await notices(w, 3); // a replay on another day works
  });

  const ADDRESS_LINE = 'Received-mail notices dropped: daily limit for one address reached';
  const addressCount = async (row) =>
    (await localD1(`SELECT COALESCE(SUM(count), 0) AS n FROM rate_limits WHERE bucket = 'inbound-address:${row.id}'`))[0].n;
  const setAddressCount = (row, count) => {
    const start = Math.floor(Date.now() / DAY) * DAY;
    return localD1(`INSERT OR REPLACE INTO rate_limits (bucket, window_start, count, expires_at)
      VALUES ('inbound-address:${row.id}', ${start}, ${count}, ${start + DAY})`);
  };

  test('above the limit of 200 notices per address and day, other addresses of the entry still get theirs', async () => {
    const { e, w, address, row } = await setup();
    const [w2, second, third] = [await hook(), addr('second'), addr('third')];
    const row2 = await list(e, w2, second);
    const row3 = await list(e, w, third);
    await setAddressCount(row, 199);
    const logBefore = workerLog().length;
    const logged = () => workerLog().slice(logBefore).split(ADDRESS_LINE).length - 1;

    await deliverOk(e, received({ to: [address] })); // 200
    await notices(w, 1);
    const dropped = received({ to: [address] });
    await Promise.all(Array.from({ length: 8 }, () => deliverOk(e, dropped)));
    await notices(w, 1);
    assert.equal(await countOf(e), 1, 'dropped notices do not use up the limit of the entry');
    await until(() => logged() === 1, 'one log line');

    await deliverOk(e, received({ to: [address, second] })); // full and free, different webhooks
    assert.deepEqual((await notices(w2, 1))[0].data.addresses, [second]);
    await notices(w, 1);
    await deliverOk(e, received({ to: [address, third] })); // full and free, same webhook
    assert.deepEqual((await notices(w, 2))[1].data.addresses, [address, third].sort());
    assert.deepEqual([await countOf(e), await addressCount(row2), await addressCount(row3)], [3, 1, 1]);

    assert.equal(logged(), 1);
    assert.ok(!workerLog().slice(logBefore).includes(address));
    assert.deepEqual(await localD1("SELECT bucket FROM rate_limits WHERE bucket LIKE '%@%'"), [], 'no address in the counters');
    await setAddressCount(row, 0);
    await deliverOk(e, dropped);
    await notices(w, 3); // a replay on another day works
  });

  test('only stored notices count towards the limits, and a failing counter gives a 503', async () => {
    const { e, w, address, row } = await setup();
    const counts = async () => [await countOf(e), await addressCount(row)];
    await deliverOk(e, received({ to: [addr('other')] }));
    await deliverOk(e, received({ to: [address], email_id: 'not usable' }));
    assert.deepEqual(await localD1(`SELECT * FROM rate_limits WHERE bucket IN ('inbound:${e.id}', 'inbound-address:${row.id}')`), [], 'no write without a notice');

    answers.set(w.path, 500);
    const event = received({ to: [address] });
    for (let i = 0; i < 3; i++) await deliverOk(e, event);
    assert.deepEqual(await counts(), [1, 1], 'repeats of a waiting notice');

    const trigger = uid('trg');
    await localD1(`CREATE TRIGGER ${trigger} BEFORE INSERT ON webhook_deliveries WHEN NEW.webhook_id = '${w.id}'
      BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
    try {
      for (let i = 0; i < 2; i++) assert.equal((await deliver(e, received({ to: [address] }))).status, 503);
    } finally {
      await localD1(`DROP TRIGGER ${trigger}`);
    }
    assert.deepEqual(await counts(), [1, 1], 'notices that could not be stored');

    await setCount(e, 500);
    await deliverOk(e, received({ to: [address] }));
    assert.equal(await addressCount(row), 1, 'dropped by the limit of the entry');

    await localD1('ALTER TABLE rate_limits RENAME TO rate_limits_away');
    try {
      const res = await deliver(e, received({ to: [address] }));
      assert.equal(res.status, 503, res.rawText);
      assert.equal(res.data.code, 'storage_unavailable');
    } finally {
      await localD1('ALTER TABLE rate_limits_away RENAME TO rate_limits');
    }
    assert.equal((await rowsOf(w)).length, 1);
  });

  /** Add `count` due rows, the first one due the longest, starting `age` ms ago. */
  const addDue = (w, type, count, age) => localD1(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
    INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
    SELECT '${w.id}', '${type}-' || i, '${type}', '{"n":' || i || '}', 'pending', 0, ${Date.now() - age} + i, ${Date.now()}, 1 FROM n`);
  /** Rows left waiting would take the places of the next test. */
  const clearQueue = () => localD1("DELETE FROM webhook_deliveries WHERE status = 'pending'");
  const sentTo = (w) => requestsTo(w).map((r) => JSON.parse(r.raw).n);
  const upTo = (n) => Array.from({ length: n }, (_, i) => i + 1);

  test('a backlog of notices does not delay other events', async () => {
    await clearQueue();
    const [failing, healthy] = [await hook(), await hook()];
    answers.set(failing.path, 500);
    await addDue(failing, 'email.received', 100, 60_000);
    await addDue(healthy, 'email.delivered', 1, 1_000);
    await cron();
    await until(() => requestsTo(failing).length >= 5, 'first run');
    await sleep(500);
    assert.deepEqual(sentTo(healthy), [1], 'delivered in the first run');
    assert.deepEqual(sentTo(failing), upTo(5), 'at most 5 notices per run, oldest first');
  });

  test('webhooks take turns, so a backlog of one does not delay the notices of another', async () => {
    await clearQueue();
    const [failing, healthy] = [await hook(), await hook()];
    answers.set(failing.path, 500);
    await addDue(failing, 'email.received', 500, 60_000);
    await addDue(healthy, 'email.received', 2, 1_000);
    await cron();
    await until(() => requestsTo(failing).length + requestsTo(healthy).length >= 5, 'first run');
    await sleep(500);
    assert.deepEqual(sentTo(healthy), upTo(2), 'delivered in the first run');
    assert.deepEqual(sentTo(failing), upTo(3), 'at most 5 notices per run in all, oldest first');

    // With 20 other events due there is one place for a notice. It goes to the webhook whose turn it is.
    await clearQueue();
    const other = await hook();
    await addDue(other, 'email.sent', 20, 60_000);
    await addDue(failing, 'email.received', 5, 1_000);
    await addDue(healthy, 'email.received', 1, 30_000);
    await cron();
    await until(() => requestsTo(healthy).length >= 3, 'second run');
    await clearQueue();
  });

  test('a due notice still goes out when more than 20 other events are due', async () => {
    await clearQueue();
    const [other, w] = [await hook(), await hook()];
    await addDue(other, 'email.sent', 30, 60_000);
    await addDue(w, 'email.received', 3, 1_000);
    await cron();
    await until(() => requestsTo(w).length >= 1, 'first run');
    await sleep(500);
    assert.deepEqual(sentTo(w), [1]);
    assert.deepEqual(sentTo(other), upTo(19), '20 rows in all, other events in their usual order');
    await cron();
    await until(() => requestsTo(w).length >= 3, 'second run');
    await sleep(500);
    assert.deepEqual(sentTo(w), upTo(3));
    assert.deepEqual(sentTo(other), upTo(30));
  });

  // ── Stored payloads and clean-up ────────────────────────────────────────

  test('the payload is blanked on delivery, for these notices only, and the deliveries view copes', async () => {
    const { e, w, address } = await setup({ forward_subject: true });
    await apiRequest('PATCH', `/api/webhooks/${w.id}`, { token, body: { events: ['email.bounced'] } });
    const res = await signedSend({ to: 'rcpt@example.com', subject: 'Hi', html: '<p>hi</p>', provider_id: e.id });
    const email = await waitForEmailStatus(res.data.id, ['sent']);
    await deliverOk(e, received({ to: [address] }));
    // A delivery event through the same entry works as before.
    await deliverOk(e, {
      type: 'email.bounced',
      created_at: new Date().toISOString(),
      data: { email_id: email.provider_message_id, to: ['rcpt@example.com'], bounce: { type: 'Permanent', message: '550' } },
    });
    const got = await notices(w, 2);
    assert.equal(got.find((n) => n.type === 'email.bounced').data.email_id, email.id);
    assert.equal((await apiRequest('GET', `/api/emails/${email.id}`)).data.email.events.length, 1);
    const stored = await localD1(`SELECT event_type, payload_json FROM webhook_deliveries WHERE webhook_id = '${w.id}'`);
    assert.equal(stored.find((r) => r.event_type === 'email.received').payload_json, '');
    assert.equal(JSON.parse(stored.find((r) => r.event_type === 'email.bounced').payload_json).type, 'email.bounced');

    const row = (await rowsOf(w)).find((r) => r.event_type === 'email.received');
    assert.equal(row.status, 'delivered');
    assert.equal(row.last_status, 200);
    assert.ok(!('payload_json' in row));
  });

  test('a slow failed attempt does not revive a notice that was delivered meanwhile', async () => {
    const { e, w, address } = await setup();
    let answered = false;
    answers.set(w.path, async () => {
      await localD1(`UPDATE webhook_deliveries SET status = 'delivered', payload_json = '' WHERE webhook_id = '${w.id}'`);
      answered = true;
      return 500;
    });
    await deliverOk(e, received({ to: [address] }));
    await until(() => answered, 'answer');
    await sleep(700);
    await cron();
    await sleep(500);
    assert.deepEqual((await rowsOf(w)).map((r) => r.status), ['delivered']);
    assert.equal(requestsTo(w).length, 1);
  });

  test('nor does a switched-off webhook or an unreadable secret', async () => {
    await clearQueue();
    for (const [change, status] of [["is_active = 0", 'failed'], ["secret_encrypted = 'broken'", 'pending']]) {
      const [w, control] = [await hook(), await hook()];
      await localD1(`UPDATE webhooks SET ${change} WHERE id IN ('${w.id}', '${control.id}')`);
      await addDue(w, 'email.received', 1, 1_000);
      await addDue(control, 'email.received', 1, 1_000);
      // Another run finishes the notice right after this run has claimed it.
      const trigger = uid('trg');
      await localD1(`CREATE TRIGGER ${trigger} AFTER UPDATE OF next_attempt_at ON webhook_deliveries
        WHEN NEW.webhook_id = '${w.id}' AND NEW.status = 'pending' AND NEW.attempts = 0
        BEGIN UPDATE webhook_deliveries SET status = 'delivered', payload_json = '' WHERE id = NEW.id; END`);
      try {
        await cron();
        await until(async () => (await rowsOf(control))[0].last_error, 'failure recorded');
        assert.equal((await rowsOf(control))[0].status, status);
        const [row] = await rowsOf(w);
        assert.equal(row.status, 'delivered', change);
        assert.equal(row.last_error, null);
      } finally {
        await localD1(`DROP TRIGGER ${trigger}`);
      }
    }
  });

  test('the cron deletes notices older than 7 days in batches, and no other rows', async () => {
    const gone = uid('gone'); // these rows are stuck: their webhook does not exist
    const now = Date.now();
    const add = (count, type, status, age) => localD1(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
      INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
      SELECT '${gone}', '${status}-' || i, '${type}', '{}', '${status}', 0, ${now + 3600_000}, ${now - age}, ${now} FROM n`);
    await add(501, 'email.received', 'pending', 8 * DAY);
    await add(1, 'email.received', 'failed', 7 * DAY + 60_000);
    await add(1, 'email.received', 'delivered', 7 * DAY + 60_000);
    await add(1, 'email.received', 'failed', 7 * DAY - 600_000);
    for (const status of ['pending', 'failed', 'delivered']) await add(1, 'email.sent', status, 400 * DAY);
    await add(1, 'webhook.test', 'failed', 400 * DAY);
    const left = async () => (await localD1(`SELECT event_type || ' ' || status AS k, COUNT(*) AS n
      FROM webhook_deliveries WHERE webhook_id = '${gone}' GROUP BY 1 ORDER BY 1`)).map((r) => `${r.k} ${r.n}`);
    const others = ['email.sent delivered 1', 'email.sent failed 1', 'email.sent pending 1', 'webhook.test failed 1'];
    try {
      await cron();
      await sleep(500);
      assert.deepEqual(await left(), ['email.received delivered 1', 'email.received failed 2', 'email.received pending 1', ...others], 'one batch');
      await cron();
      await sleep(500);
      assert.deepEqual(await left(), ['email.received failed 1', ...others]);
    } finally {
      await localD1(`DELETE FROM webhook_deliveries WHERE webhook_id = '${gone}'`);
    }
  });

  test('deleting, re-creating or re-typing the entry, or deleting the webhook, removes the address rows', async () => {
    const w = await hook();
    const listed = async () => (await inbound('GET')).data.inbound_addresses.map((r) => r.address);
    const [keep, keepAddress] = [await entry(), addr('keep')];
    await list(keep, w, keepAddress);

    const [a, address] = [await entry(), addr()];
    await list(a, w, address);
    assert.equal((await updateEntry(a.id, { name: 'Renamed' })).status, 200);
    assert.ok((await listed()).includes(address), 'an ordinary save keeps it');
    await deleteProvider(token, a.id);
    assert.ok(!(await listed()).includes(address), 'entry deleted');

    // Older code deletes an entry without its rows; a new entry with the same id must not take them over.
    await localD1(`INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
      VALUES ('${address}', '${a.id}', '${w.id}', 1, 1)`);
    const again = await entry({ id: a.id });
    assert.ok(!(await listed()).includes(address), 'entry re-created');
    await deliverOk(again, received({ to: [address] }));

    await list(again, w, address);
    assert.equal((await updateEntry(a.id, { type: 'sendgrid' })).status, 200);
    assert.ok(!(await listed()).includes(address), 'no longer a Resend entry');
    await localD1(`INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
      VALUES ('${address}', '${a.id}', '${w.id}', 1, 1)`);
    assert.equal((await updateEntry(a.id, { type: 'resend' })).status, 200);
    assert.ok(!(await listed()).includes(address), 'a Resend entry again');
    await deliverOk(again, received({ to: [address] }));
    await none(w, 'removed rows');
    assert.ok((await listed()).includes(keepAddress), 'rows of other entries stay');

    const [w2, second] = [await hook(), addr('second')];
    await list(keep, w2, second);
    assert.equal((await apiRequest('DELETE', `/api/webhooks/${w2.id}`, { token })).status, 200);
    const now = await listed();
    assert.ok(!now.includes(second) && now.includes(keepAddress), 'webhook deleted');
    await deliverOk(keep, received({ to: [second] }));
    assert.deepEqual(await localD1(`SELECT id FROM webhook_deliveries WHERE webhook_id = '${w2.id}'`), []);
  });

  test('an event over 1 MB is dropped as before', async () => {
    const { e, w, address } = await setup();
    const big = await deliver(e, received({ to: [address], attachments: ['x'.repeat(1024 * 1024)] }));
    assert.equal(big.status, 200, big.rawText);
    assert.deepEqual(big.data, { received: 0 });
    await none(w, 'oversized event');
    const large = await deliver(e, received({ to: [address], attachments: ['x'.repeat(1024 * 1000)] }));
    assert.deepEqual(large.data, { received: 1 });
    await notices(w, 1);
  });

  // ── Admin endpoints ─────────────────────────────────────────────────────

  test('only an admin session may use the address endpoints', async () => {
    const { row, address } = await setup();
    const managed = await apiRequest('POST', '/api/api-keys', { token, body: { label: uid('key') } });
    assert.equal(managed.status, 201, managed.rawText);
    cleanup.push(() => apiRequest('DELETE', `/api/api-keys/${managed.data.api_key.id}`, { token }));
    for (const [opts, status] of [[{}, 403], [{ apiKey: managed.data.key }, 403], [{ noAuth: true }, 401]]) {
      for (const res of [
        await inbound('GET', '', undefined, opts),
        await inbound('POST', '', { address: addr(), provider_id: row.provider_id, webhook_id: row.webhook_id }, opts),
        await inbound('PATCH', `/${row.id}`, { is_active: false }, opts),
        await inbound('DELETE', `/${row.id}`, undefined, opts),
      ]) {
        assert.equal(res.status, status, res.rawText);
        assert.ok(!res.rawText.includes(address));
      }
    }
    assert.deepEqual((await inbound('GET')).data.inbound_addresses.find((r) => r.id === row.id), row, 'unchanged');
  });

  test('create, update and delete, with validation', async () => {
    const [e, e2, w, w2] = [await entry(), await entry(), await hook(), await hook()];
    const sendgrid = await entry({ type: 'sendgrid', credentials: { api_key: 'k' } });
    const address = addr();
    const row = await list(e, w, `  ${address.toUpperCase()} `);
    assert.deepEqual(row, {
      id: row.id, address, provider_id: e.id, webhook_id: w.id, forward_subject: false, is_active: true,
      created_at: row.created_at, updated_at: row.created_at,
    });

    const invalid = [
      ...['', 'plain', '@example.com', 'mail@', 'mail@example', 'a@b@example.com', 'a b@example.com', '*@example.com',
        `X <${addr()}>`, `<${addr()}>`, `${addr()}, ${addr()}`, `"x"@example.com`, 'm\u0430il@example.com', '\u212ait@example.com',
        'mail@ex\u00e4mple.com', 'mail@example.com\r\nx', `${'a'.repeat(250)}@example.com`, null, 7, [address], { a: 1 }]
        .map((v) => ({ address: v })),
      ...['', uid('missing'), sendgrid.id, null, 7, [e.id]].map((v) => ({ provider_id: v })),
      ...['', 'wh_0123456789abcdef', null, 7, [w.id]].map((v) => ({ webhook_id: v })),
      ...[0, 1, 'true', null].flatMap((v) => [{ forward_subject: v }, { is_active: v }]),
    ];
    for (const bad of invalid) {
      const created = await inbound('POST', '', { address: addr(), provider_id: e.id, webhook_id: w.id, ...bad });
      const updated = await inbound('PATCH', `/${row.id}`, bad);
      for (const res of [created, updated]) {
        assert.equal(res.status, 400, `${JSON.stringify(bad)}: ${res.rawText}`);
        assert.equal(res.data.code, 'validation_error');
      }
    }
    for (const missing of ['address', 'provider_id', 'webhook_id']) {
      const res = await inbound('POST', '', { address: addr(), provider_id: e.id, webhook_id: w.id, [missing]: undefined });
      assert.equal(res.status, 400, missing);
    }
    assert.equal((await inbound('POST', '', undefined, { token, rawBody: '{' })).data.code, 'invalid_json');
    assert.equal((await inbound('POST', '', undefined, { token, rawBody: '[]' })).data.code, 'validation_error');

    const second = await list(e, w, addr(), { forward_subject: true, is_active: false });
    assert.equal(second.forward_subject, true);
    assert.equal(second.is_active, false);
    for (const res of [
      await inbound('POST', '', { address, provider_id: e2.id, webhook_id: w2.id }),
      await inbound('PATCH', `/${second.id}`, { address }),
    ]) {
      assert.equal(res.status, 409, res.rawText);
      assert.equal(res.data.code, 'conflict');
    }

    const next = addr('next');
    const moved = await inbound('PATCH', `/${second.id}`, { address: next, provider_id: e2.id, webhook_id: w2.id });
    assert.equal(moved.status, 200, moved.rawText);
    assert.deepEqual(moved.data.inbound_address, {
      ...second, address: next, provider_id: e2.id, webhook_id: w2.id, updated_at: moved.data.inbound_address.updated_at,
    }, 'fields that are not in the request keep their value');

    for (const id of ['0', '-1', 'x', '999999999', `${row.id}x`]) {
      assert.equal((await inbound('PATCH', `/${id}`, { is_active: true })).status, 404, id);
      assert.equal((await inbound('DELETE', `/${id}`)).status, 404, id);
    }
    assert.equal((await inbound('DELETE', `/${row.id}`)).status, 200);
    assert.equal((await inbound('DELETE', `/${row.id}`)).status, 404);
    await deliverOk(e, received({ to: [address] }));
    await none(w, 'deleted row');
  });

  test('an address cannot be listed under a linked entry, and an entry with addresses cannot be linked', async () => {
    const [main, w] = [await entry(), await hook()];
    const linked = await entry({ events_from_provider_id: main.id });
    const refusedFor = async (res, ...parts) => {
      assert.equal(res.status, 400, res.rawText);
      assert.equal(res.data.code, 'validation_error');
      for (const part of parts) assert.ok(res.data.error.includes(part), res.data.error);
    };
    await refusedFor(await inbound('POST', '', { address: addr(), provider_id: linked.id, webhook_id: w.id }), main.id);
    const row = await list(main, w, addr());
    await refusedFor(await inbound('PATCH', `/${row.id}`, { provider_id: linked.id }), main.id);

    const [target, marker] = [await entry(), await entry({ is_default: true })];
    const refused = await updateEntry(main.id, { events_from_provider_id: target.id, is_default: true });
    await refusedFor(refused, 'Move them', 'delete them');
    assert.doesNotMatch(refused.data.error, /RECEIVED_MAIL_ENABLED/, 'it is switched on here');
    const providers = async () => (await apiRequest('GET', '/api/providers', { token })).data.providers;
    assert.equal((await providers()).find((p) => p.id === main.id).events_from_provider_id, null);
    assert.equal((await providers()).find((p) => p.is_default).id, marker.id, 'a refused save changes nothing');

    // An address added while the entry is being linked: the trigger runs between the check and the write.
    const late = await entry();
    const trigger = uid('trg');
    await localD1(`CREATE TRIGGER ${trigger} AFTER UPDATE OF is_default ON providers WHEN NEW.id = '${marker.id}'
      BEGIN INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
        VALUES ('${addr()}', '${late.id}', '${w.id}', 1, 1); END`);
    try {
      await refusedFor(await updateEntry(late.id, { events_from_provider_id: target.id, is_default: true }), 'Move them');
      assert.equal((await providers()).find((p) => p.id === late.id).events_from_provider_id, null);
    } finally {
      await localD1(`DROP TRIGGER ${trigger}`);
    }

    // A row whose entry became linked in some other way can still be changed, switched off and deleted.
    await localD1(`UPDATE providers SET events_from_provider_id = '${target.id}' WHERE id = '${main.id}'`);
    const next = addr('next');
    for (const change of [{ is_active: false }, { forward_subject: true }, { address: next, provider_id: main.id, webhook_id: w.id }]) {
      const res = await inbound('PATCH', `/${row.id}`, change);
      assert.equal(res.status, 200, res.rawText);
    }
    const saved = (await inbound('GET')).data.inbound_addresses.find((r) => r.id === row.id);
    assert.deepEqual([saved.address, saved.is_active, saved.forward_subject], [next, false, true]);
    assert.equal((await updateEntry(main.id, { events_from_provider_id: target.id, name: 'Renamed' })).status, 200, 'link unchanged');
    assert.equal((await inbound('PATCH', `/${row.id}`, { provider_id: target.id })).status, 200, 'moved to the main entry');
    assert.equal((await inbound('DELETE', `/${row.id}`)).status, 200);

    await updateEntry(main.id, { events_from_provider_id: null });
    assert.equal((await updateEntry(main.id, { events_from_provider_id: target.id })).status, 200, 'no addresses left');
  });

  test('a provider can have at most 50 addresses', async () => {
    const [e, e2, w] = [await entry(), await entry(), await hook()];
    await localD1(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 49)
      INSERT INTO inbound_addresses (address, provider_id, webhook_id, created_at, updated_at)
      SELECT 'cap' || i || '-${e.id}@example.com', '${e.id}', '${w.id}', 1, 1 FROM n`);
    const results = await Promise.all(Array.from({ length: 5 }, () =>
      inbound('POST', '', { address: addr(), provider_id: e.id, webhook_id: w.id })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
    const fromOther = await list(e2, w, addr());
    assert.equal((await inbound('PATCH', `/${fromOther.id}`, { provider_id: e.id })).status, 409);
    const inside = results.find((r) => r.status === 201).data.inbound_address;
    assert.equal((await inbound('PATCH', `/${inside.id}`, { is_active: false })).status, 200, 'a full list can still be edited');
  });
});
