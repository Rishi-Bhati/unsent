// Failed, unanswered and repeated deliveries, counted at the fake providers ("accepted exactly once").
import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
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
  signedSend,
} from './helpers.mjs';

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
});
