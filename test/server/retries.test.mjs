// Failed, unanswered and repeated deliveries, counted at the fake providers ("accepted exactly once").
import { afterEach, after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  adminLogin,
  apiRequest,
  clearProviderRequests,
  clearSinkMails,
  createProvider,
  deleteProvider,
  getEnv,
  localD1,
  readProviderRequests,
  readSinkMails,
  setFakeProviderControl,
  signPayload,
  signedSend,
} from './helpers.mjs';
import { createKey, revokeKey } from './keys-helpers.mjs';

const CREDENTIALS = {
  resend: (secret) => ({ api_key: secret }),
  sendgrid: (secret) => ({ api_key: secret }),
  mailgun: (secret) => ({ api_key: secret, domain: 'mg.example.com' }),
  postmark: (secret) => ({ server_token: secret }),
  smtp: () => ({
    host: '127.0.0.1', port: getEnv().sinkPort, secure: false, starttls: false, username: 'u', password: 'p',
  }),
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

describe('retries', () => {
  let token;
  let counter = 0;
  const providerIds = [];

  before(async () => {
    token = await adminLogin();
  });

  beforeEach(async () => {
    await setFakeProviderControl({ reset: true });
    clearProviderRequests();
    clearSinkMails();
  });

  after(async () => {
    await setFakeProviderControl({ reset: true });
    for (const id of providerIds) await deleteProvider(token, id).catch(() => {});
  });

  /** A provider entry of its own; `answers` are what the fake says to its next requests. */
  async function addProvider(type, answers = [], extra = {}) {
    const id = `retry-${type}-${process.pid}-${++counter}`;
    if (answers.length) await setFakeProviderControl({ answers: { [`key-${id}`]: answers } });
    const provider = await createProvider(token, {
      id,
      name: `Test ${type} ${counter}`,
      type,
      from_email: `${id}@example.com`,
      from_name: 'First Name',
      credentials: CREDENTIALS[type](`key-${id}`),
      routing_policy: 'direct_only',
      ...extra,
    });
    providerIds.push(id);
    return provider;
  }

  async function send(fields = {}) {
    const res = await signedSend({ to: 'someone@example.com', subject: 'Retry test', html: '<p>Hello</p>', ...fields });
    assert.equal(res.status, 202, res.rawText);
    return res.data.id;
  }

  async function getEmail(id) {
    const res = await apiRequest('GET', `/api/emails/${id}`);
    assert.equal(res.status, 200, res.rawText);
    return res.data.email;
  }

  async function waitFor(id, what, check, timeoutMs = 25000) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const email = await getEmail(id);
      if (check(email)) return email;
      if (Date.now() > deadline) {
        assert.fail(`email ${id} is not "${what}": ${email.status}, ${email.attempts} attempts, ${email.error}, ${email.failover_history}`);
      }
      await pause(100);
    }
  }

  const historyOf = (email) => JSON.parse(email.failover_history || '[]');
  const requestsOf = (provider) => readProviderRequests().filter((r) => JSON.stringify(r).includes(`key-${provider.id}`)
    || Buffer.from(String(r.headers.authorization || '').split(' ')[1] || '', 'base64').toString().includes(`key-${provider.id}`));
  const acceptedBy = (provider) => requestsOf(provider).filter((r) => r.accepted).length;
  /** The mail's first try is over. */
  const tried = (email) => email.status === 'sent' || (historyOf(email).length > 0 && email.attempts > 0);

  describe('sorting of answers', () => {
    const http = (type, answer, outcome) => ({ type, answer, outcome });
    const cases = [
      ...['resend', 'sendgrid', 'mailgun', 'postmark'].flatMap((type) => [
        http(type, { status: 500 }, 'temporary'),
        http(type, { status: 502 }, 'unknown'),
        http(type, { status: 422 }, 'permanent'),
        http(type, { status: 307 }, 'permanent'),
        http(type, { accept: true, end: 'cut' }, 'unknown'),
      ]),
      http('resend', { status: 429 }, 'temporary'),
      http('resend', { status: 522 }, 'temporary'),
      http('resend', { status: 524 }, 'unknown'),
      http('resend', { status: 409, json: { name: 'concurrent_idempotent_requests', message: 'still running' } }, 'unknown'),
      http('resend', { status: 409, json: { name: 'invalid_idempotent_request', message: 'other body' } }, 'unknown'),
      http('resend', { status: 409, json: { name: 'something_else', message: 'conflict' } }, 'permanent'),
    ];
    for (const { type, answer, outcome } of cases) {
      test(`${type} ${answer.end || answer.status}${answer.json ? ` ${answer.json.name}` : ''}: ${outcome}`, async () => {
        const provider = await addProvider(type, [answer]);
        const email = await waitFor(await send({ provider_id: provider.id }), 'tried', tried);
        assert.equal(historyOf(email)[0].outcome, outcome, email.failover_history);
      });
    }

    for (const type of ['resend', 'sendgrid', 'mailgun', 'postmark']) {
      test(`${type}: a 2xx is a success even if its body breaks off`, async () => {
        const provider = await addProvider(type, [{ end: 'cut-body' }]);
        const id = await send({ provider_id: provider.id });
        const email = await waitFor(id, 'sent', tried);
        assert.equal(email.status, 'sent', email.error);
        assert.equal(acceptedBy(provider), 1);
      });
    }

    const smtpCases = {
      'rcpt-550': 'permanent', 'rcpt-450': 'temporary', 'data-554': 'permanent', 'data-451': 'temporary',
      'body-554': 'permanent', 'body-451': 'temporary', 'cut-data': 'temporary', 'cut-body': 'unknown',
    };
    for (const [wish, outcome] of Object.entries(smtpCases)) {
      for (const via of ['provider', 'environment']) {
        test(`SMTP ${via} ${wish}: ${outcome}`, async () => {
          const target = via === 'provider'
            ? { provider_id: (await addProvider('smtp')).id }
            : {};
          const email = await waitFor(await send({ ...target, to: `${wish}@example.com` }), 'tried', tried);
          assert.equal(historyOf(email)[0].outcome, outcome, email.failover_history);
        });
      }
    }

    test('SMTP: a server that says nothing after the text: unknown', { timeout: 60000 }, async () => {
      const provider = await addProvider('smtp');
      const email = await waitFor(await send({ provider_id: provider.id, to: 'silent-body@example.com' }), 'tried', tried, 40000);
      assert.equal(historyOf(email)[0].outcome, 'unknown', email.failover_history);
      assert.equal(readSinkMails().length, 1);
    });

    test('SMTP: a connection closed after the mail was confirmed is no failure', async () => {
      const provider = await addProvider('smtp');
      const email = await waitFor(await send({ provider_id: provider.id, to: 'cut-after@example.com' }), 'sent', tried);
      assert.equal(email.status, 'sent', email.error);
      assert.equal(readSinkMails().length, 1);
    });

    test('credentials that cannot be decrypted: permanent', async () => {
      const provider = await addProvider('resend');
      await localD1(`UPDATE providers SET credentials_json = 'v2:broken' WHERE id = '${provider.id}'`);
      const email = await waitFor(await send({ provider_id: provider.id }), 'tried', tried);
      assert.equal(historyOf(email)[0].outcome, 'permanent', email.failover_history);
      assert.equal(requestsOf(provider).length, 0);
    });

    test('daily limit reached: temporary', async () => {
      const provider = await addProvider('resend', [], { daily_limit: 1 });
      await waitFor(await send({ provider_id: provider.id }), 'sent', (e) => e.status === 'sent');
      const email = await waitFor(await send({ provider_id: provider.id }), 'tried', tried);
      assert.equal(historyOf(email)[0].outcome, 'temporary', email.failover_history);
    });

    test('a database error while reading the providers is temporary, not "no provider"', async () => {
      const provider = await addProvider('resend', [], { routing_policy: 'priority' });
      await localD1('ALTER TABLE providers RENAME TO providers_away');
      let email;
      try {
        const [{ id }] = await localD1(`INSERT INTO emails (to_json, subject, body, from_email, status, attempts, created_at, updated_at)
          VALUES ('["someone@example.com"]', 'Provider table away', 'Hello', '${provider.from_email}', 'queued', 0, 1, 1) RETURNING id`);
        await fetch(`${getEnv().baseUrl}/__scheduled`);
        email = await waitFor(id, 'tried', tried);
      } finally {
        await localD1('ALTER TABLE providers_away RENAME TO providers');
      }
      const entries = historyOf(email);
      assert.equal(entries.length, 1, email.failover_history);
      assert.equal(entries[0].outcome, 'temporary');
      assert.doesNotMatch(email.error, /No active provider|No email providers/);
    });
  });

  // ── Never twice ───────────────────────────────────────────────────────────

  const runQueue = () => fetch(`${getEnv().baseUrl}/__scheduled`);
  const waiting = (email) => email.status === 'sending' && (email.error || '').startsWith('Waiting for confirmation from Resend');
  const MINUTES = 60_000;
  /** Let time pass for one mail. */
  const age = (id, ms) => localD1(`UPDATE emails SET updated_at = updated_at - ${ms} WHERE id = ${id}`);

  async function failedEvents(id) {
    const rows = await localD1(`SELECT DISTINCT event_id, payload_json FROM webhook_deliveries
      WHERE event_type = 'email.failed' AND json_extract(payload_json, '$.data.email_id') = ${id}`);
    return rows.map((r) => JSON.parse(r.payload_json).data);
  }

  /** The mail ended without being sent: clients stop waiting, older versions leave it alone, one event. */
  async function assertFinal(email, { uncertain }) {
    assert.equal(email.status, 'failed');
    assert.ok(email.attempts >= 3, `attempts ${email.attempts}`);
    assert.equal(email.delivery_uncertain, uncertain);
    if (uncertain) assert.match(email.error, /^Delivery uncertain: .+ Check at the provider whether the mail went out, then use Send again if it did not\.$/);
    const list = await apiRequest('GET', '/api/emails?limit=200');
    assert.equal(list.data.emails.find((e) => e.id === email.id).delivery_uncertain, uncertain);
    const events = await failedEvents(email.id);
    assert.equal(events.length, 1, 'exactly one email.failed');
    assert.equal(events[0].delivery_uncertain, uncertain);
    assert.equal(events[0].attempts, email.attempts);
    assert.equal(events[0].error, email.error);
  }

  /** A mail as a cut-off worker left it `ago` ms ago. */
  async function leftBehind(provider, history, { attempts = 0, ago = 6 * MINUTES } = {}) {
    const at = Date.now() - ago;
    const entries = history.map((e) => ({ timestamp: at, ...e }));
    const [{ id }] = await localD1(`INSERT INTO emails (to_json, subject, body, status, attempts, provider_id, failover_history, created_at, updated_at)
      VALUES ('["someone@example.com"]', 'Cut off', 'Hello', 'sending', ${attempts}, '${provider.id}',
        ${entries.length ? `'${JSON.stringify(entries)}'` : 'NULL'}, ${at}, ${at}) RETURNING id`);
    return id;
  }

  const credentialsHash = (provider) => createHash('sha256').update(`key-${provider.id}`).digest('hex').slice(0, 16);

  /** Save a provider as the dashboard does. */
  async function saveProvider(provider, fields) {
    const res = await apiRequest('PUT', '/api/providers', { token, body: { id: provider.id, ...fields } });
    assert.equal(res.status, 200, res.rawText);
  }

  const openAt = async (provider, extra = {}) => ({
    provider: provider.name, type: provider.type, provider_id: provider.id, outcome: 'trying', error: '',
    ...(provider.type === 'resend' ? {
      key: 'unsent-left-1', from_email: provider.from_email, from_name: 'First Name', credentials_hash: credentialsHash(provider),
    } : {}),
    ...extra,
  });

  describe('never twice', () => {
    // Mails still waiting from the tests above are older, so a queue run would send them first and reach its time limit.
    before(() => localD1("UPDATE emails SET status = 'failed', attempts = 3 WHERE status != 'sent'"));

    let webhookId;

    before(async () => {
      const res = await apiRequest('POST', '/api/webhooks', {
        token, body: { url: `${getEnv().fakeProviderUrl}/none`, events: ['email.failed'] },
      });
      assert.equal(res.status, 201, res.rawText);
      webhookId = res.data.webhook.id;
    });
    after(() => apiRequest('DELETE', `/api/webhooks/${webhookId}`, { token }));

    test('the exact Resend request', async () => {
      // A change here breaks repeats of requests that an older version sent: Resend refuses them (409).
      const provider = await addProvider('resend');
      const id = await send({
        provider_id: provider.id, to: ['a@example.com', 'b@example.com'], cc: 'c@example.com', bcc: 'd@example.com',
        subject: 'Exact', html: '<p>Hi</p>', text: 'Hi', reply_to: 'r@example.com', headers: { 'List-Id': '<one.example.com>' },
        attachments: [{ filename: 'a.txt', content: 'SGk=', mimeType: 'text/plain' }],
      });
      await waitFor(id, 'sent', (e) => e.status === 'sent');
      const [request] = requestsOf(provider);
      assert.equal(request.raw, `{"from":"\\"First Name\\" <${provider.from_email}>","to":["a@example.com","b@example.com"],`
        + '"cc":["c@example.com"],"bcc":["d@example.com"],"reply_to":"r@example.com","headers":{"List-Id":"<one.example.com>"},'
        + '"subject":"Exact","text":"Hi","html":"<p>Hi</p>","attachments":[{"filename":"a.txt","content":"SGk="}],'
        + `"tags":[{"name":"unsent_email_id","value":"${id}"}]}`);
      const { created_at } = await getEmail(id);
      assert.equal(request.headers['idempotency-key'], `unsent-${id}-${created_at}-1`);
    });

    test('Resend, answer lost after acceptance: repeated under the same key, accepted once', async () => {
      const provider = await addProvider('resend', [{ accept: true, end: 'cut' }], { routing_policy: 'priority' });
      const other = await addProvider('postmark', [], { routing_policy: 'last_resort', from_email: provider.from_email });
      const id = await send({ from: provider.from_email });
      const email = await waitFor(id, 'waiting', waiting);
      assert.equal(email.attempts, 3);
      assert.equal(email.delivery_uncertain, false);

      // Not due yet, and not a mail to clean up.
      await runQueue();
      await pause(500);
      assert.equal(requestsOf(provider).length, 1);

      // The sender name in the provider entry changes: the repeat must still be the same request.
      await localD1(`UPDATE providers SET from_name = 'Second Name' WHERE id = '${provider.id}'`);
      await age(id, 6 * MINUTES);
      await runQueue();
      const sent = await waitFor(id, 'sent', (e) => e.status === 'sent');
      assert.equal(sent.error, null);
      assert.equal(sent.from_name, 'First Name');

      const requests = requestsOf(provider);
      assert.equal(requests.length, 2);
      assert.equal(requests[0].headers['idempotency-key'], requests[1].headers['idempotency-key']);
      assert.equal(requests[0].raw, requests[1].raw);
      assert.equal(requests[0].id, sent.provider_message_id);
      assert.equal(acceptedBy(provider), 1);
      assert.equal(requestsOf(other).length, 0, 'no other provider');
      const [{ daily_sent_count }] = await localD1(`SELECT daily_sent_count FROM providers WHERE id = '${provider.id}'`);
      assert.equal(daily_sent_count, 1, 'one place in the daily limit');
      assert.equal((await failedEvents(id)).length, 0);
    });

    test('no internal fields in the API', async () => {
      const provider = await addProvider('resend', [{ end: 'cut' }]);
      const id = await send({ provider_id: provider.id });
      try {
        const email = await waitFor(id, 'waiting', waiting);
        const list = await apiRequest('GET', '/api/emails?limit=200');
        for (const shown of [email, list.data.emails.find((e) => e.id === id)]) {
          assert.deepEqual(Object.keys(historyOf(shown)[0]).sort(), ['error', 'outcome', 'provider', 'timestamp', 'type']);
        }
        const [{ failover_history }] = await localD1(`SELECT failover_history FROM emails WHERE id = ${id}`);
        const [entry] = JSON.parse(failover_history);
        assert.ok(entry.key && entry.credentials_hash, 'they are stored');
        for (const text of [JSON.stringify(email), list.rawText]) {
          assert.ok(!text.includes(entry.credentials_hash) && !text.includes('credentials_hash'));
        }
      } finally {
        await localD1(`DELETE FROM emails WHERE id = ${id}`);
      }
    });

    test('Resend, definite refusals: a new key for each try', async () => {
      const provider = await addProvider('resend', [{ status: 500 }]);
      const id = await send({ provider_id: provider.id });
      await waitFor(id, 'tried', tried);
      await age(id, 6 * MINUTES);
      await runQueue();
      await waitFor(id, 'sent', (e) => e.status === 'sent');
      const keys = requestsOf(provider).map((r) => r.headers['idempotency-key']);
      assert.deepEqual(keys.map((k) => k.split('-').at(-1)), ['1', '2']);
      assert.equal(acceptedBy(provider), 1);
    });

    test('Resend, unconfirmed: goes on after 429, 5xx, 409 in progress and silence; same key each time', async () => {
      const provider = await addProvider('resend', [
        { accept: true, end: 'cut' }, { status: 429 }, { status: 500 }, { status: 502 }, { end: 'cut' },
        { status: 409, json: { name: 'concurrent_idempotent_requests', message: 'still running' } },
      ]);
      const id = await send({ provider_id: provider.id });
      let { attempts } = await waitFor(id, 'waiting', waiting);
      for (let i = 0; i < 5; i++) {
        await age(id, 61 * MINUTES);
        await runQueue();
        const email = await waitFor(id, 'waiting again', (e) => waiting(e) && e.attempts > attempts);
        attempts = email.attempts;
        assert.equal(historyOf(email).length, 1);
      }
      await age(id, 61 * MINUTES);
      await runQueue();
      await waitFor(id, 'sent', (e) => e.status === 'sent');
      assert.equal(new Set(requestsOf(provider).map((r) => r.headers['idempotency-key'])).size, 1);
      assert.equal(requestsOf(provider).length, 7);
      assert.equal(acceptedBy(provider), 1);
    });

    for (const [what, answer] of Object.entries({
      'refused API key': { status: 403 },
      'another 4xx': { status: 422 },
      '409 invalid_idempotent_request': { status: 409, json: { name: 'invalid_idempotent_request', message: 'other body' } },
    })) {
      test(`Resend, unconfirmed, then ${what}: uncertain`, async () => {
        const provider = await addProvider('resend', [{ end: 'cut' }, answer]);
        const id = await send({ provider_id: provider.id });
        await waitFor(id, 'waiting', waiting);
        await age(id, 61 * MINUTES);
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
      });
    }

    test('Resend, unconfirmed, provider saved again with the same key: confirmed', async () => {
      const provider = await addProvider('resend', [{ accept: true, end: 'cut' }]);
      const id = await send({ provider_id: provider.id });
      await waitFor(id, 'waiting', waiting);
      await saveProvider(provider, { name: 'Another name', from_name: 'Another sender', credentials: { api_key: `key-${provider.id}` } });
      await age(id, 61 * MINUTES);
      await runQueue();
      await waitFor(id, 'sent', (e) => e.status === 'sent');
      assert.equal(new Set(requestsOf(provider).map((r) => r.raw)).size, 1);
      assert.equal(acceptedBy(provider), 1);
    });

    for (const [what, fields] of Object.entries({
      'another API key': { credentials: { api_key: 'key-of-another-account' } },
      'provider switched off': { is_active: false },
    })) {
      test(`Resend, unconfirmed, ${what}: uncertain, no second request`, async () => {
        const provider = await addProvider('resend', [{ accept: true, end: 'cut' }]);
        const id = await send({ provider_id: provider.id });
        await waitFor(id, 'waiting', waiting);
        await saveProvider(provider, fields);
        await age(id, 61 * MINUTES);
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        assert.equal(requestsOf(provider).length, 1);
      });
    }

    for (const type of ['sendgrid', 'mailgun', 'postmark', 'smtp']) {
      test(`${type}, answer lost after acceptance: uncertain, no other provider`, async () => {
        const provider = await addProvider(type, [{ accept: true, end: 'cut' }], { routing_policy: 'priority' });
        const other = await addProvider('resend', [], { routing_policy: 'last_resort', from_email: provider.from_email });
        const id = await send({ from: provider.from_email, to: 'cut-body@example.com' });
        await assertFinal(await waitFor(id, 'failed', tried), { uncertain: true });
        await age(id, 61 * MINUTES);
        await runQueue();
        await pause(500);
        assert.equal((await getEmail(id)).status, 'failed');
        if (type !== 'smtp') assert.equal(acceptedBy(provider), 1);
        assert.equal(requestsOf(other).length, 0);
      });
    }

    describe('worker cut off', () => {
      test('before the provider call: sent', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, [{ provider: 'None', type: 'none', error: '', outcome: 'temporary', picked: true }]);
        await runQueue();
        await waitForDue(id);
        assert.equal(acceptedBy(provider), 1);
      });

      test('after a definite refusal: sent', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, [await openAt(provider, { outcome: 'permanent', error: 'refused' })]);
        await runQueue();
        await waitForDue(id);
        assert.equal(acceptedBy(provider), 1);
      });

      test('during the call to Resend: repeated under the same key', async () => {
        const provider = await addProvider('resend');
        const id = await leftBehind(provider, [await openAt(provider)]);
        await runQueue();
        await waitForDue(id);
        const requests = requestsOf(provider);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].headers['idempotency-key'], 'unsent-left-1');
      });

      test('during the call to Resend, and the clean-up is cut off too: repeated under the same key', async () => {
        const provider = await addProvider('resend');
        const id = await leftBehind(provider, [await openAt(provider)]);
        const [{ updated_at: before }] = await localD1(`SELECT updated_at FROM emails WHERE id = ${id}`);
        await withBrokenUpdates("NEW.error LIKE 'Waiting%'", async () => {
          await runQueue();
          await pause(1500); // the last try to store the decision
        });
        const [{ updated_at: claimed }] = await localD1(`SELECT updated_at FROM emails WHERE id = ${id}`);
        assert.ok(claimed > before, 'the clean-up had the mail');
        await age(id, 6 * MINUTES);
        await runQueue();
        await waitForDue(id);
        assert.deepEqual(requestsOf(provider).map((r) => r.headers['idempotency-key']), ['unsent-left-1']);
      });

      test('during the call to Resend, noticed after 23 hours: uncertain', async () => {
        const provider = await addProvider('resend');
        const id = await leftBehind(provider, [await openAt(provider)], { ago: 23 * 60 * MINUTES });
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        assert.equal(requestsOf(provider).length, 0);
      });

      test('during the call to another provider: uncertain', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, [await openAt(provider)]);
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        assert.equal(requestsOf(provider).length, 0);
      });

      test('only seemingly, it begins the next try while the clean-up runs: not sent beside it', async () => {
        const provider = await addProvider('postmark');
        const refused = await openAt(provider, { outcome: 'permanent', error: 'refused' });
        const first = await leftBehind(provider, [refused], { ago: 7 * MINUTES });
        const slow = await leftBehind(provider, [refused]);
        const now = JSON.stringify([refused, await openAt(provider, { timestamp: Date.now() })]);
        // Runs between the moment the clean-up reads both mails and the moment it decides about the second.
        await localD1(`CREATE TRIGGER test_slow AFTER UPDATE ON emails
          WHEN OLD.id = ${first} AND OLD.status = 'sending' AND NEW.updated_at - OLD.updated_at > ${5 * MINUTES}
          BEGIN UPDATE emails SET failover_history = '${now}' WHERE id = ${slow}; END`);
        try {
          await runQueue();
          await waitForDue(first);
        } finally {
          await localD1('DROP TRIGGER test_slow');
        }
        await runQueue();
        await assertFinal(await waitFor(slow, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        assert.equal(acceptedBy(provider), 1);
      });

      test('in an older version, which writes nothing down: uncertain', async () => {
        const provider = await addProvider('postmark');
        const older = { provider: 'x', type: 'postmark', error: 'refused', timestamp: 1 };
        for (const history of [[], [older]]) {
          const id = await leftBehind(provider, history, { attempts: history.length });
          await runQueue();
          await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        }
        assert.equal(requestsOf(provider).length, 0);
      });
    });

    /** Bring a mail that waits for its next try to `sent`. */
    async function waitForDue(id) {
      await waitFor(id, 'decided', (e) => e.status !== 'sending' || waiting(e));
      if ((await getEmail(id)).status !== 'sent') {
        await age(id, 61 * MINUTES);
        await runQueue();
      }
      return waitFor(id, 'sent', (e) => e.status === 'sent');
    }

    /** While `check` runs, the database refuses updates of emails for which `when` holds. */
    async function withBrokenUpdates(when, check) {
      await localD1(`CREATE TRIGGER test_broken BEFORE UPDATE ON emails WHEN ${when} BEGIN SELECT RAISE(ABORT, 'broken for a test'); END`);
      try {
        return await check();
      } finally {
        await localD1('DROP TRIGGER test_broken');
      }
    }

    for (const type of ['resend', 'postmark']) {
      test(`${type}, database error right after acceptance: accepted once`, async () => {
        const provider = await addProvider(type);
        const id = await withBrokenUpdates("NEW.status = 'sent'", async () => {
          const mail = await send({ provider_id: provider.id });
          for (let i = 0; i < 100 && acceptedBy(provider) === 0; i++) await pause(100);
          await pause(2500); // the last try to store the result
          return mail;
        });
        assert.equal((await getEmail(id)).status, 'sending');
        await age(id, 6 * MINUTES);
        await localD1(`UPDATE emails SET failover_history = json_set(failover_history, '$[0].timestamp', updated_at) WHERE id = ${id}`);
        await runQueue();
        if (type === 'resend') await waitForDue(id);
        else await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: true });
        assert.equal(acceptedBy(provider), 1);
      });
    }

    test('the end of a mail and its event are stored together, also after database errors', async () => {
      const res = await apiRequest('POST', '/api/webhooks', {
        token, body: { url: `${getEnv().fakeProviderUrl}/none`, events: ['email.sent'] },
      });
      assert.equal(res.status, 201, res.rawText);
      const hook = res.data.webhook.id;
      const events = async (id) => (await localD1(`SELECT COUNT(*) AS n FROM webhook_deliveries
        WHERE webhook_id = '${hook}' AND event_type = 'email.sent' AND json_extract(payload_json, '$.data.email_id') = ${id}`))[0].n;
      const breakEvents = () => localD1(`CREATE TRIGGER test_no_events BEFORE INSERT ON webhook_deliveries
        WHEN NEW.webhook_id = '${hook}' BEGIN SELECT RAISE(ABORT, 'broken for a test'); END`);
      const repair = () => localD1('DROP TRIGGER IF EXISTS test_no_events');
      try {
        const provider = await addProvider('postmark');
        const accepted = async (n) => { for (let i = 0; i < 100 && acceptedBy(provider) < n; i++) await pause(50); };
        await breakEvents();
        const short = await send({ provider_id: provider.id });
        await accepted(1);
        await repair();
        await waitFor(short, 'sent', (e) => e.status === 'sent');
        assert.equal(await events(short), 1, 'the event was stored once it could be');

        await breakEvents();
        const long = await send({ provider_id: provider.id });
        await accepted(2);
        await waitFor(long, 'sent', (e) => e.status === 'sent');
        assert.equal(await events(long), 0);
        assert.equal(acceptedBy(provider), 2);
      } finally {
        await repair();
        await apiRequest('DELETE', `/api/webhooks/${hook}`, { token });
      }
    });

    test('a try that cannot be recorded is not made', async () => {
      const provider = await addProvider('resend');
      const id = await withBrokenUpdates("NEW.failover_history LIKE '%trying%'", async () => {
        const mail = await send({ provider_id: provider.id });
        await waitFor(mail, 'tried', tried);
        return mail;
      });
      assert.equal(requestsOf(provider).length, 0);
      const [{ daily_sent_count }] = await localD1(`SELECT daily_sent_count FROM providers WHERE id = '${provider.id}'`);
      assert.equal(daily_sent_count, 0);
      await waitForDue(id);
      assert.equal(acceptedBy(provider), 1);
    });

    for (const type of ['resend', 'postmark']) {
      test(`${type}, two workers on one mail: accepted once, a late success counts`, async () => {
        const provider = await addProvider(type, [{ delay_ms: 9000 }]);
        const id = await send({ provider_id: provider.id });
        for (let i = 0; i < 50 && (await getEmail(id)).status !== 'sending'; i++) await pause(50);
        await pause(300);
        // To the second worker the first one looks cut off.
        await localD1(`UPDATE emails SET updated_at = updated_at - ${6 * MINUTES} WHERE id = ${id}`);
        await runQueue();
        const between = await waitFor(id, 'decided by the second worker', (e) => e.status === 'failed' || waiting(e), 8000);
        assert.equal(between.status, type === 'resend' ? 'sending' : 'failed');
        if (type === 'resend') {
          await age(id, 61 * MINUTES);
          await runQueue();
        }
        await waitFor(id, 'sent', (e) => e.status === 'sent');
        assert.equal(acceptedBy(provider), 1);
      });
    }

    describe('longer gaps', () => {
      const GAPS_S = [30, 60, 120, 600, 1800, 3600, 10800, 21600, 43200];

      test('refused for now: 10 tries with growing gaps, then failed', async () => {
        const provider = await addProvider('postmark', Array(10).fill({ status: 503 }));
        const id = await send({ provider_id: provider.id });
        for (const [i, gap] of GAPS_S.entries()) {
          const email = await waitFor(id, `tried ${i + 1} times`, (e) => e.attempts === i + 1 && e.status !== 'sending');
          assert.equal(email.status, 'queued');
          assert.equal(email.next_try_at, email.updated_at + gap * 1000);
          assert.equal((await failedEvents(id)).length, 0);
          if (i < 2) {
            await age(id, (gap - 10) * 1000);
            await runQueue();
            await pause(500);
            assert.equal(requestsOf(provider).length, i + 1, 'not due yet');
          }
          await age(id, gap * 1000);
          await runQueue();
        }
        const email = await waitFor(id, 'failed', (e) => e.status === 'failed');
        assert.equal(email.attempts, 10);
        assert.equal(email.next_try_at, null);
        await assertFinal(email, { uncertain: false });
      });

      test('a provider that is back after hours gets the mail, once', async () => {
        const provider = await addProvider('resend', Array(4).fill({ status: 503 }));
        const id = await send({ provider_id: provider.id });
        for (let n = 1; n <= 4; n++) {
          await waitFor(id, `tried ${n} times`, (e) => e.attempts === n && e.status === 'queued');
          await age(id, GAPS_S[n - 1] * 1000);
          await runQueue();
        }
        await waitFor(id, 'sent', (e) => e.status === 'sent');
        assert.equal(acceptedBy(provider), 1);
      });

      test('one provider refused for good, another only for now: goes on after try 3; refused by all then: ends', async () => {
        const provider = await addProvider('postmark', Array(4).fill({ status: 422 }), { routing_policy: 'priority' });
        const other = await addProvider('sendgrid', [{ status: 503 }, { status: 503 }, { status: 503 }, { status: 422 }],
          { routing_policy: 'last_resort', from_email: provider.from_email });
        const id = await send({ from: provider.from_email });
        for (let n = 1; n <= 3; n++) {
          await waitFor(id, `tried ${n} times`, (e) => e.attempts === n && e.status === 'queued');
          await age(id, GAPS_S[n - 1] * 1000);
          await runQueue();
        }
        const email = await waitFor(id, 'failed', (e) => e.status === 'failed');
        assert.equal(email.attempts, 4);
        assert.equal(requestsOf(other).length, 4);
        await assertFinal(email, { uncertain: false });
      });

      test('mails that an older version left as failed after 1 or 2 tries are sent', async () => {
        const provider = await addProvider('postmark');
        for (const attempts of [1, 2]) {
          const id = await leftBehind(provider, [], { attempts });
          await localD1(`UPDATE emails SET status = 'failed', error = 'refused' WHERE id = ${id}`);
          await runQueue();
          await waitFor(id, 'sent', (e) => e.status === 'sent');
        }
        assert.equal(acceptedBy(provider), 2);
      });
    });

    describe('queue order', () => {
      /** `count` mails that are due; `attempts` 0 = never tried. The earlier inserted ones are older. */
      let created = 0;
      const queue = (provider, count, { attempts = 0, rank = 1 } = {}) => localD1(`
        INSERT INTO emails (to_json, subject, body, status, attempts, priority_rank, provider_id, created_at, updated_at)
        WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
        SELECT '["someone@example.com"]', 'rank ${rank}', 'Hello', 'queued', ${attempts}, ${rank}, '${provider.id}', ${++created}, 1 FROM n`);
      afterEach(() => localD1("DELETE FROM emails WHERE subject LIKE 'rank _'"));
      /** The requests to the providers, as soon as there are `count` and the run is over. */
      const settled = async (count) => {
        for (const deadline = Date.now() + 25000; ;) {
          const [{ n }] = await localD1("SELECT COUNT(*) AS n FROM emails WHERE status = 'sending' AND subject LIKE 'rank _'");
          if (n === 0 && readProviderRequests().length >= count) return readProviderRequests();
          assert.ok(Date.now() < deadline, `${readProviderRequests().length} requests, ${n} mails in work`);
          await pause(200);
        }
      };

      test('300 mails to a broken provider do not hold up a new mail to another one', async () => {
        const broken = await addProvider('postmark', Array(60).fill({ status: 503 }));
        const healthy = await addProvider('postmark');
        await queue(broken, 300, { attempts: 1 });
        await queue(healthy, 1);
        await runQueue();
        const requests = await settled(20);
        const place = requests.findIndex((r) => JSON.stringify(r).includes(`key-${healthy.id}`));
        assert.ok(place === 0 || place === 1, `place ${place} of ${requests.length}`);
        assert.equal(acceptedBy(healthy), 1);
      });

      test('with more new mails than a run can send, repeats still get every fifth place', async () => {
        const repeated = await addProvider('postmark');
        const fresh = await addProvider('postmark');
        await queue(fresh, 60);
        await queue(repeated, 20, { attempts: 3 });
        for (const run of [1, 2]) {
          await runQueue();
          await settled(run * 25);
          assert.deepEqual([acceptedBy(repeated), acceptedBy(fresh)], [run * 5, run * 20]);
        }
      });

      test('a higher priority always goes first, new or repeated', async () => {
        const provider = await addProvider('postmark');
        for (const rank of [2, 1, 0]) {
          await queue(provider, 2, { rank, attempts: 1 });
          await queue(provider, 4, { rank });
        }
        await runQueue();
        const ranks = (await settled(18)).map((r) => Number(/rank (\d)/.exec(JSON.stringify(r))[1]));
        assert.deepEqual(ranks, [...ranks].sort());
        assert.equal(ranks.length, 18);
      });
    });

    describe('limits per run', () => {
      /** `count` providers for one address, all with the same key at the fake. */
      async function manyProviders(count, answers) {
        const provider = await addProvider('postmark', answers, { routing_policy: 'priority' });
        const columns = (await localD1("SELECT name FROM pragma_table_info('providers')")).map((c) => c.name).filter((c) => c !== 'id');
        await localD1(`INSERT INTO providers (id, ${columns}) WITH RECURSIVE n(i) AS (SELECT 2 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})
          SELECT p.id || '-' || i, ${columns.map((c) => `p.${c}`)} FROM providers p, n WHERE p.id = '${provider.id}'`);
        return provider;
      }
      const remove = (provider) => localD1(`DELETE FROM providers WHERE id LIKE '${provider.id}%'`);
      const refusals = (n) => Array(n).fill({ status: 500 });

      test('a mail with more than 25 providers stops at 25 tries and waits', async () => {
        const provider = await manyProviders(28, refusals(28));
        const id = await send({ from: provider.from_email });
        try {
          const email = await waitFor(id, 'tried', tried);
          assert.equal(requestsOf(provider).length, 25);
          assert.equal(email.attempts, 1);
        } finally {
          await localD1(`DELETE FROM emails WHERE id = ${id}`);
          await remove(provider);
        }
      });

      test('a mail that may need more tries than are left waits for the next run', async () => {
        const provider = await manyProviders(15, refusals(15));
        const [first, second] = await localD1(`INSERT INTO emails (to_json, subject, body, from_email, status, attempts, created_at, updated_at)
          SELECT '["someone@example.com"]', 'Budget', 'Hello', '${provider.from_email}', 'queued', 0, column1, 1 FROM (VALUES (1), (2)) RETURNING id`);
        await runQueue();
        await waitFor(first.id, 'tried', tried);
        await pause(1000);
        const email = await getEmail(second.id);
        assert.equal(requestsOf(provider).length, 15);
        assert.deepEqual([email.status, email.attempts], ['queued', 0]);
        await runQueue();
        await waitFor(second.id, 'sent', (e) => e.status === 'sent');
        await remove(provider);
      });

      test('a run started by a request tries no other provider after 12 seconds', async () => {
        const provider = await manyProviders(2, [{ status: 500, delay_ms: 12_500 }]);
        const id = await send({ from: provider.from_email });
        const email = await waitFor(id, 'given back', (e) => e.status !== 'sending' && historyOf(e).length > 0);
        assert.equal(requestsOf(provider).length, 1);
        assert.deepEqual([email.status, email.attempts], ['queued', 0]);
        const [{ failover_history: stored }] = await localD1(`SELECT failover_history FROM emails WHERE id = ${id}`);
        const first = JSON.parse(stored).find((e) => !e.picked).provider_id;
        assert.ok(!email.failover_history.includes('round'), 'internal');
        await runQueue();
        const { delivered_provider_id: second } = await waitFor(id, 'sent', (e) => e.status === 'sent')
          .then(() => localD1(`SELECT delivered_provider_id FROM emails WHERE id = ${id}`)).then((rows) => rows[0]);
        assert.ok(second.startsWith(provider.id) && second !== first, 'the next run goes on with the other provider');
        assert.equal(acceptedBy(provider), 1);
        await remove(provider);
      });

      test('a try that took two runs counts once, with every provider asked once', async () => {
        const provider = await manyProviders(2, [{ status: 500, delay_ms: 12_500 }, { status: 500 }]);
        const id = await send({ from: provider.from_email });
        await waitFor(id, 'given back', (e) => e.status !== 'sending' && historyOf(e).length > 0);
        await runQueue();
        const email = await waitFor(id, 'tried', tried);
        assert.deepEqual([email.status, email.attempts, historyOf(email).length], ['queued', 1, 2]);
        // The next try begins with the first provider again.
        await age(id, 6 * MINUTES);
        await runQueue();
        await waitFor(id, 'sent', (e) => e.status === 'sent');
        const [{ delivered_provider_id: by }] = await localD1(`SELECT delivered_provider_id FROM emails WHERE id = ${id}`);
        assert.equal(by, provider.id);
        await remove(provider);
      });

      test('one run makes at most 20 webhook calls, also with a queue run beside it', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, []);
        await localD1(`UPDATE emails SET status = 'queued', to_json = '[broken' WHERE id = ${id}`);
        await localD1(`INSERT INTO webhook_deliveries (webhook_id, event_id, event_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at)
          WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 45)
          SELECT '${webhookId}', 'evt_budget_' || i, 'email.failed', '{}', 'pending', 0, 1, 1, 1 FROM n`);
        const called = async () => (await localD1("SELECT COUNT(*) AS n FROM webhook_deliveries WHERE event_id LIKE 'evt_budget_%' AND next_attempt_at > 1"))[0].n;
        await runQueue();
        await waitFor(id, 'failed', (e) => e.status === 'failed');
        for (let last = -1, now = 0; last !== now; now = await called()) { last = now; await pause(1500); }
        assert.equal(await called(), 20);
        await localD1("DELETE FROM webhook_deliveries WHERE event_id LIKE 'evt_budget_%'");
      });
    });

    describe('send again', () => {
      const askAgain = (id, body, opts = { token }) => apiRequest('POST', `/api/emails/${id}/send-again`, { ...opts, body });
      /** The same request from an API key, signed. */
      const askSigned = (id, body, key = {}) => {
        const rawBody = JSON.stringify(body);
        return apiRequest('POST', `/api/emails/${id}/send-again`, {
          noAuth: true, rawBody,
          headers: { 'X-API-Key': key.key ?? getEnv().apiKey, ...signPayload(rawBody, key.secret ?? getEnv().apiSecret) },
        });
      };
      const failed = (id) => waitFor(id, 'failed', (e) => e.status === 'failed');
      const isSent = (id) => waitFor(id, 'sent', (e) => e.status === 'sent');

      /** A finally failed mail with this history, as the database holds it. */
      async function failedMail(provider, history, { attempts = 3, apiKeyId = null } = {}) {
        const at = Date.now() - MINUTES;
        const entries = history.map((e) => ({ timestamp: at, ...e }));
        const [{ id }] = await localD1(`INSERT INTO emails (to_json, subject, body, status, attempts, error, provider_id, provider_used,
            api_key_id, failover_history, created_at, updated_at)
          VALUES ('["someone@example.com"]', 'Again', 'Hello', 'failed', ${attempts}, 'old error', '${provider.id}', 'old provider',
            ${apiKeyId ? `'${apiKeyId}'` : 'NULL'}, ${entries.length ? `'${JSON.stringify(entries)}'` : 'NULL'}, ${at}, ${at}) RETURNING id`);
        return getEmail(id);
      }
      const refusedAt = async (provider) => [await openAt(provider, { outcome: 'permanent', error: 'refused' })];
      const unknownAt = async (provider) => [await openAt(provider, { outcome: 'unknown', error: 'no answer' })];

      async function assertRefused(res, status, code) {
        assert.equal(res.status, status, res.rawText);
        assert.equal(res.data.code, code, res.rawText);
      }

      test('a refused mail: sent with a new key, nothing left of the old attempt', async () => {
        const provider = await addProvider('resend', [{ delay_ms: 1500 }]);
        const mail = await failedMail(provider, await refusedAt(provider));
        const res = await askAgain(mail.id, { updated_at: mail.updated_at });
        assert.equal(res.status, 202, res.rawText);
        assert.equal(res.data.status, 'queued');
        const between = await getEmail(mail.id);
        assert.ok(['queued', 'sending'].includes(between.status), between.status);
        assert.equal(between.attempts, 0);
        for (const field of ['error', 'failover_history', 'provider_used', 'provider_message_id']) assert.equal(between[field], null, field);
        assert.ok(between.updated_at > mail.updated_at);
        const sent = await isSent(mail.id);
        assert.equal(sent.failover_history, null);
        assert.deepEqual(requestsOf(provider).map((r) => r.headers['idempotency-key']), [`unsent-${mail.id}-${mail.created_at}-2`]);
        assert.equal(acceptedBy(provider), 1);
      });

      test('ten requests at once: one counts', async () => {
        const provider = await addProvider('postmark');
        const mail = await failedMail(provider, await refusedAt(provider));
        const answers = await Promise.all(Array.from({ length: 10 }, () => askAgain(mail.id, { updated_at: mail.updated_at })));
        assert.deepEqual(answers.map((r) => r.status).sort(), [202, ...Array(9).fill(409)]);
        await isSent(mail.id);
        await assertRefused(await askAgain(mail.id, { updated_at: mail.updated_at }), 409, 'not_failed');
        assert.equal(acceptedBy(provider), 1);
      });

      test('uncertain: only after the confirmation', async () => {
        const provider = await addProvider('postmark');
        const mail = await failedMail(provider, await unknownAt(provider));
        assert.equal(mail.delivery_uncertain, true);
        await assertRefused(await askAgain(mail.id, { updated_at: mail.updated_at }), 409, 'delivery_uncertain');
        await assertRefused(await askAgain(mail.id, { updated_at: mail.updated_at, confirm_uncertain: false }), 409, 'delivery_uncertain');
        assert.deepEqual(await getEmail(mail.id), mail, 'unchanged');
        assert.equal((await askAgain(mail.id, { updated_at: mail.updated_at, confirm_uncertain: true })).status, 202);
        await isSent(mail.id);
        assert.equal(acceptedBy(provider), 1);
      });

      test('failed under an older version: only after the confirmation', async () => {
        const provider = await addProvider('postmark');
        const older = { provider: 'x', type: 'postmark', error: 'refused' };
        for (const history of [[], [older], [older, ...await refusedAt(provider)]]) {
          const mail = await failedMail(provider, history);
          await assertRefused(await askAgain(mail.id, { updated_at: mail.updated_at }), 409, 'delivery_uncertain');
        }
      });

      test('uncertain at Resend, answer was lost after acceptance: the same request again, accepted once', async () => {
        const provider = await addProvider('resend', [{ accept: true, end: 'cut' }, { status: 403 }]);
        const id = await send({ provider_id: provider.id });
        await waitFor(id, 'waiting', waiting);
        await age(id, 61 * MINUTES);
        await runQueue();
        const mail = await failed(id);
        assert.equal((await askAgain(id, { updated_at: mail.updated_at, confirm_uncertain: true })).status, 202);
        const sent = await isSent(id);
        const requests = requestsOf(provider);
        assert.equal(requests.length, 3);
        assert.equal(new Set(requests.map((r) => r.headers['idempotency-key'])).size, 1);
        assert.equal(new Set(requests.map((r) => r.raw)).size, 1);
        assert.equal(acceptedBy(provider), 1);
        assert.equal(sent.provider_message_id, requests[0].id);
      });

      test('uncertain at Resend, which gives a stored refusal under the old key: a new key after the confirmation', async () => {
        const provider = await addProvider('resend', [{ accept: false, end: 'cut' }, { status: 422 }]);
        const id = await send({ provider_id: provider.id });
        await waitFor(id, 'waiting', waiting);
        await age(id, 61 * MINUTES);
        await runQueue();
        const mail = await failed(id);
        await assertRefused(await askAgain(id, { updated_at: mail.updated_at }), 409, 'delivery_uncertain');
        assert.equal((await askAgain(id, { updated_at: mail.updated_at, confirm_uncertain: true })).status, 202);
        await isSent(id);
        assert.deepEqual(requestsOf(provider).map((r) => r.headers['idempotency-key'].split('-').at(-1)), ['1', '1', '2']);
        assert.equal(acceptedBy(provider), 1);
      });

      for (const [what, change] of Object.entries({
        'after 23 hours': { timestamp: Date.now() - 23 * 60 * MINUTES },
        'with other credentials': { credentials_hash: 'other' },
        'stopped by invalid_idempotent_request': { repeatable: false },
      })) {
        test(`uncertain at Resend, ${what}: a new key`, async () => {
          const provider = await addProvider('resend');
          const [entry] = await unknownAt(provider);
          const mail = await failedMail(provider, [{ ...entry, ...change }]);
          assert.equal((await askAgain(mail.id, { updated_at: mail.updated_at, confirm_uncertain: true })).status, 202);
          await isSent(mail.id);
          assert.deepEqual(requestsOf(provider).map((r) => r.headers['idempotency-key']), [`unsent-${mail.id}-${mail.created_at}-2`]);
        });
      }

      test('failing again: at least 3 attempts and a second event', async () => {
        const provider = await addProvider('postmark', [{ accept: true, end: 'cut' }, { accept: true, end: 'cut' }]);
        const id = await send({ provider_id: provider.id });
        const first = await failed(id);
        assert.equal((await askAgain(id, { updated_at: first.updated_at, confirm_uncertain: true })).status, 202);
        const second = await waitFor(id, 'failed again', (e) => e.status === 'failed' && e.updated_at > first.updated_at);
        assert.equal(second.attempts, 3);
        assert.equal(historyOf(second).length, 1, 'only the new round');
        const rows = await localD1(`SELECT DISTINCT event_id FROM webhook_deliveries
          WHERE event_type = 'email.failed' AND json_extract(payload_json, '$.data.email_id') = ${id}`);
        assert.equal(rows.length, 2);
      });

      test('only finally failed mails, in the version the caller saw', async () => {
        const provider = await addProvider('postmark');
        const mail = await failedMail(provider, await refusedAt(provider));
        await assertRefused(await askAgain(mail.id, { updated_at: mail.updated_at - 1 }), 409, 'email_changed');
        for (const body of [{}, { updated_at: String(mail.updated_at) }, { updated_at: null }, [], { updated_at: mail.updated_at, confirm_uncertain: 'yes' }]) {
          await assertRefused(await askAgain(mail.id, body), 400, 'validation_error');
        }
        await assertRefused(await askAgain(999999999, { updated_at: 1 }), 404, 'not_found');
        const waitingMail = await failedMail(provider, await refusedAt(provider), { attempts: 2 });
        try {
          await assertRefused(await askAgain(waitingMail.id, { updated_at: waitingMail.updated_at }), 409, 'not_failed');
          assert.equal(requestsOf(provider).length, 0);
        } finally {
          await localD1(`DELETE FROM emails WHERE id = ${waitingMail.id}`);
        }
      });

      test('API keys: signed, and a managed key only for its own mails', async () => {
        const provider = await addProvider('postmark');
        const [own, other] = [await createKey(token), await createKey(token)];
        const mail = await failedMail(provider, await refusedAt(provider), { apiKeyId: own.id });
        const body = { updated_at: mail.updated_at };
        await assertRefused(await askAgain(mail.id, body, { noAuth: true }), 401, 'unauthorized');
        assert.equal((await askAgain(mail.id, body, {})).status, 401, 'an API key alone is not enough');
        const foreign = await askSigned(mail.id, body, other);
        await assertRefused(foreign, 404, 'not_found');
        assert.equal(foreign.rawText, (await askSigned(999999999, body, other)).rawText, 'answers as unknown');
        assert.equal((await askSigned(mail.id, body, own)).status, 202);
        await isSent(mail.id);
        const second = await failedMail(provider, await refusedAt(provider), { apiKeyId: own.id });
        assert.equal((await askSigned(second.id, { updated_at: second.updated_at })).status, 202, 'root key');
        await isSent(second.id);
        for (const key of [own, other]) await revokeKey(token, key.id);
      });

      test('oversized body is refused with 413 before signature check; no login gets 401', async () => {
        const big = JSON.stringify({ updated_at: 1, pad: 'x'.repeat(5000) });
        const unauth = await fetch(`${getEnv().baseUrl}/api/emails/1/send-again`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: big,
        });
        assert.equal(unauth.status, 401);
        assert.equal((await unauth.json()).code, 'unauthorized');

        const withLength = await fetch(`${getEnv().baseUrl}/api/emails/1/send-again`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-Key': getEnv().apiKey },
          body: big,
        });
        assert.equal(withLength.status, 413);
        assert.equal((await withLength.json()).code, 'payload_too_large');

        // Chunked stream without Content-Length so the server enforces the limit while reading.
        const stream = new ReadableStream({
          start(controller) {
            const chunk = new TextEncoder().encode('x'.repeat(1024));
            for (let i = 0; i < 6; i++) controller.enqueue(chunk);
            controller.close();
          },
        });
        const streamed = await fetch(`${getEnv().baseUrl}/api/emails/1/send-again`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-Key': getEnv().apiKey },
          body: stream,
          duplex: 'half',
        });
        assert.equal(streamed.status, 413);
        assert.equal((await streamed.json()).code, 'payload_too_large');
      });

      test('no use from other web pages', async () => {
        const res = await fetch(`${getEnv().baseUrl}/api/emails/1/send-again`, {
          method: 'OPTIONS', headers: { Origin: 'https://other.example.com', 'Access-Control-Request-Method': 'POST' },
        });
        assert.equal(res.headers.get('access-control-allow-origin'), null);
      });
    });

    describe('time limit', () => {
      const failed = (id) => waitFor(id, 'failed', (e) => e.status === 'failed');
      const expireIn = (id, ms) => localD1(`UPDATE emails SET expires_at = ${Date.now() + ms} WHERE id = ${id}`);

      test('a waiting mail ends in the next run, although it is not due', async () => {
        const provider = await addProvider('postmark', [{ status: 503 }]);
        const id = await send({ provider_id: provider.id, expires_in_seconds: 60 });
        const waits = await waitFor(id, 'tried once', (e) => e.attempts === 1 && e.status === 'queued');
        assert.equal(Math.round((waits.expires_at - waits.created_at) / 1000), 60);
        await expireIn(id, -1);
        await runQueue();
        const email = await failed(id);
        assert.equal(email.error, 'Time limit reached');
        await assertFinal(email, { uncertain: false });
        assert.equal(requestsOf(provider).length, 1);

        const again = await apiRequest('POST', `/api/emails/${id}/send-again`, { token, body: { updated_at: email.updated_at } });
        assert.equal(again.status, 409);
        assert.equal(again.data.code, 'email_expired');
        assert.deepEqual(await getEmail(id), email, 'unchanged');
      });

      test('a mail never tried in time is not sent', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, []);
        await localD1(`UPDATE emails SET status = 'queued', expires_at = ${Date.now() - 1} WHERE id = ${id}`);
        await runQueue();
        await assertFinal(await failed(id), { uncertain: false });
        assert.equal(requestsOf(provider).length, 0);
      });

      test('it ends during a try: no further provider', async () => {
        const first = await addProvider('postmark', [{ status: 503, delay_ms: 5000 }], { routing_policy: 'priority' });
        const second = await addProvider('sendgrid', [], { routing_policy: 'last_resort', from_email: first.from_email });
        const id = await leftBehind(first, []);
        // Long enough to be picked in time, shorter than the first provider takes to answer.
        await localD1(`UPDATE emails SET status = 'queued', provider_id = NULL, from_email = '${first.from_email}',
          expires_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000 + 4000 WHERE id = ${id}`);
        await runQueue();
        const email = await failed(id);
        assert.equal(email.error, 'Time limit reached');
        await assertFinal(email, { uncertain: false });
        assert.equal(requestsOf(first).length, 1);
        assert.equal(requestsOf(second).length, 0);
      });

      test('waiting for confirmation from Resend: uncertain, not "not sent"', async () => {
        const provider = await addProvider('resend', [{ accept: true, end: 'cut' }]);
        const id = await send({ provider_id: provider.id, expires_in_seconds: 3600 });
        await waitFor(id, 'waiting', waiting);
        await expireIn(id, -1);
        await runQueue();
        const email = await failed(id);
        await assertFinal(email, { uncertain: true });
        assert.match(email.error, /Time limit reached/);
        assert.equal(requestsOf(provider).length, 1);
      });

      test('in time: sent as any other', async () => {
        const provider = await addProvider('resend', [{ status: 503 }]);
        const id = await send({ provider_id: provider.id, expires_in_seconds: 86400 });
        await waitFor(id, 'tried once', (e) => e.attempts === 1 && e.status === 'queued');
        await age(id, MINUTES);
        await runQueue();
        await waitFor(id, 'sent', (e) => e.status === 'sent');
        assert.equal(acceptedBy(provider), 1);
      });
    });

    describe('every final failure has at least 3 attempts and one event', () => {
      test('refused', async () => {
        const provider = await addProvider('postmark', [{ status: 422 }, { status: 422 }, { status: 422 }]);
        const id = await send({ provider_id: provider.id });
        for (let n = 1; n < 3; n++) {
          await waitFor(id, `tried ${n} times`, (e) => e.attempts === n && e.status !== 'sending');
          assert.equal((await failedEvents(id)).length, 0);
          await age(id, 6 * MINUTES);
          await runQueue();
        }
        const email = await waitFor(id, 'failed', (e) => e.status === 'failed' && e.attempts >= 3);
        await assertFinal(email, { uncertain: false });
        assert.equal(email.error, `[${provider.name}]: Simulated Postmark failure`, 'only the last try');
        assert.equal(historyOf(email).length, 3);
      });

      test('requested provider switched off', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, []);
        await localD1(`UPDATE providers SET is_active = 0 WHERE id = '${provider.id}'`);
        await localD1(`UPDATE emails SET status = 'queued' WHERE id = ${id}`);
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: false });
      });

      test('unreadable recipients', async () => {
        const provider = await addProvider('postmark');
        const id = await leftBehind(provider, []);
        await localD1(`UPDATE emails SET status = 'queued', to_json = '[broken' WHERE id = ${id}`);
        await runQueue();
        await assertFinal(await waitFor(id, 'failed', (e) => e.status === 'failed'), { uncertain: false });
      });
    });
  });
});
