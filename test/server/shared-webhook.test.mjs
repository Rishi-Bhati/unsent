// One Resend webhook for several entries of the same account (events_from_provider_id, migration 0011).
// Entry A owns the webhook. An administrator links entry B to A; events signed for A may then be
// recorded for emails delivered through B, and for nothing else.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import {
  adminLogin,
  apiRequest,
  createProvider,
  deleteProvider,
  localD1,
  signedSend,
  waitForEmailStatus,
} from './helpers.mjs';

const run = `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const uid = (label) => `sw_${label}_${run}_${randomBytes(3).toString('hex')}`;
const settle = () => new Promise((r) => setTimeout(r, 500));

describe('Shared Resend webhook (events_from_provider_id)', () => {
  let token;
  let receiver;
  const forwarded = [];
  const cleanup = [];

  before(async () => {
    token = await adminLogin();
    receiver = createServer((req, res) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        forwarded.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.end('{}');
      });
    });
    await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
    const wh = await apiRequest('POST', '/api/webhooks', {
      token,
      body: {
        url: `http://127.0.0.1:${receiver.address().port}/shared`,
        events: ['email.bounced', 'email.complained', 'email.delivered'],
      },
    });
    assert.equal(wh.status, 201, wh.rawText);
    cleanup.push(() => apiRequest('DELETE', `/api/webhooks/${wh.data.webhook.id}`, { token }));
  });

  after(async () => {
    for (const fn of cleanup.reverse()) await fn().catch(() => {});
    if (receiver) await new Promise((r) => receiver.close(r));
  });

  /** Create a Resend entry with its own webhook secret. */
  async function entry(label, overrides = {}) {
    const secret = randomBytes(24);
    const id = uid(label);
    const provider = await createProvider(token, {
      id,
      name: `Entry ${id}`,
      type: 'resend',
      from_email: `${label}@example.com`,
      credentials: { api_key: `re_${id}`, webhook_secret: `whsec_${secret.toString('base64')}` },
      routing_policy: 'direct_only',
      ...overrides,
    });
    cleanup.push(() => deleteProvider(token, id));
    return { ...provider, secret };
  }

  async function update(id, body) {
    return apiRequest('PUT', '/api/providers', { token, body: { id, ...body } });
  }

  async function link(from, to) {
    const res = await update(from.id, { events_from_provider_id: to ? to.id : null });
    assert.equal(res.status, 200, res.rawText);
    assert.equal(res.data.provider.events_from_provider_id, to ? to.id : null);
  }

  async function send(via) {
    const res = await signedSend({
      to: 'rcpt@example.com',
      subject: uid('mail'),
      html: '<p>hi</p>',
      provider_id: via.id,
    });
    assert.equal(res.status, 202, res.rawText);
    return waitForEmailStatus(res.data.id, ['sent']);
  }

  function bounce(email, { to = ['rcpt@example.com'], at = new Date().toISOString(), data = {} } = {}) {
    return JSON.stringify({
      type: 'email.bounced',
      created_at: at,
      data: {
        email_id: email.provider_message_id,
        to,
        tags: { unsent_email_id: String(email.id) },
        bounce: { type: 'Permanent', message: '550 User unknown' },
        ...data,
      },
    });
  }

  /** Deliver a payload to `signer`'s inbound URL, signed with `secret` (default: the signer's own). */
  async function deliver(signer, rawBody, { svixId = uid('msg'), secret = signer.secret } = {}) {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', secret).update(`${svixId}.${ts}.${rawBody}`).digest('base64');
    return apiRequest('POST', `/api/provider-events/${signer.id}`, {
      noAuth: true,
      rawBody,
      headers: { 'svix-id': svixId, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` },
    });
  }

  async function deliverOk(...args) {
    const res = await deliver(...args);
    assert.equal(res.status, 200, res.rawText);
    // The reply is the same whether or not the event matched, so it says nothing about other entries.
    assert.deepEqual(res.data, { received: 1 });
  }

  const forwardedFor = (email) => forwarded.filter((p) => p.data.email_id === email.id);

  /** Check how many events were stored on the email and how many were forwarded. */
  async function expectEvents(email, count, message) {
    const deadline = Date.now() + 8000;
    while (count > 0 && forwardedFor(email).length < count && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 80));
    }
    await settle();
    const detail = await apiRequest('GET', `/api/emails/${email.id}`);
    assert.equal(detail.data.email.events.length, count, `stored: ${message}`);
    assert.equal(forwardedFor(email).length, count, `forwarded: ${message}`);
    return detail.data.email.events;
  }

  test('an event signed for A is recorded for an email sent through linked entry B, as if B had received it', async () => {
    const a = await entry('a');
    // B holds a different API key and no webhook secret of its own: the link alone is enough.
    const b = await entry('b', { credentials: { api_key: 're_other_key_same_account' } });
    await link(b, a);
    const email = await send(b);
    await deliverOk(a, bounce(email));

    const [event] = await expectEvents(email, 1, 'linked entry');
    assert.equal(event.type, 'bounced');
    assert.equal(event.recipient, 'rcpt@example.com');
    const { data } = forwardedFor(email)[0];
    assert.deepEqual(data.provider, { id: b.id, name: b.name, type: 'resend' });
    assert.equal(data.from, 'b@example.com');
    assert.equal(data.provider_message_id, email.provider_message_id);
    assert.equal(data.event.kind, 'hard');
    const [row] = await localD1(`SELECT provider_id FROM email_events WHERE email_id = ${email.id}`);
    assert.equal(row.provider_id, b.id, 'the delivering entry is recorded');

    // A's own emails keep working on the same URL.
    const own = await send(a);
    await deliverOk(a, bounce(own));
    await expectEvents(own, 1, 'own email of A');
  });

  test('unlinked entries stay isolated, even with the same API key', async () => {
    const a = await entry('a', {});
    const sameKey = await entry('same', {
      credentials: { api_key: `re_${a.id}`, webhook_secret: `whsec_${randomBytes(24).toString('base64')}` },
    });
    const other = await entry('other');
    for (const target of [sameKey, other]) {
      const email = await send(target);
      await deliverOk(a, bounce(email));
      await expectEvents(email, 0, 'unlinked entry');
    }
  });

  test('a link is one-way, one hop, and ends when it is removed', async () => {
    const [a, b, c] = [await entry('a'), await entry('b'), await entry('c')];
    await link(b, a);
    await link(c, b);
    const [mailA, mailB, mailC] = [await send(a), await send(b), await send(c)];

    await deliverOk(b, bounce(mailA));
    await expectEvents(mailA, 0, "B's webhook must not reach A");
    await deliverOk(a, bounce(mailC));
    await expectEvents(mailC, 0, "A's webhook must not reach C through B");
    await deliverOk(b, bounce(mailC));
    await expectEvents(mailC, 1, "B's webhook reaches C");

    await link(b, null);
    await deliverOk(a, bounce(mailB));
    await expectEvents(mailB, 0, 'link removed');
  });

  test('a guessed unsent_email_id does not reach a linked or unlinked entry', async () => {
    const [a, b, c] = [await entry('a'), await entry('b'), await entry('c')];
    await link(b, a);
    for (const email of [await send(b), await send(c)]) {
      await deliverOk(a, bounce(email, { data: { email_id: undefined } }));
      await deliverOk(a, bounce(email, { data: { email_id: 're_some_other_message' } }));
      await expectEvents(email, 0, 'matched by unsent_email_id only');
    }
  });

  test('a pre-0010 row of a linked entry is not matched across entries', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    const email = await send(b);
    await localD1(`UPDATE emails SET delivered_provider_id = NULL, provider_id = NULL WHERE id = ${email.id}`);
    await deliverOk(a, bounce(email));
    await expectEvents(email, 0, 'old row of a linked entry');
  });

  test('a pre-0010 row is matched by provider name only while that name is unambiguous', async () => {
    const twin1 = await entry('twin', { name: `Twin ${run}` });
    const twin2 = await entry('twin', { name: `Twin ${run}` });
    const single = await entry('single');
    const [twinMail, singleMail] = [await send(twin1), await send(single)];
    await localD1(
      `UPDATE emails SET delivered_provider_id = NULL, provider_id = NULL WHERE id IN (${twinMail.id}, ${singleMail.id})`
    );
    await deliverOk(twin2, bounce(twinMail));
    await expectEvents(twinMail, 0, 'another entry with the same name');
    await deliverOk(single, bounce(singleMail));
    await expectEvents(singleMail, 1, 'the only entry with that name');
  });

  test('the same event through both webhooks is stored and forwarded once', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);

    for (const [first, second] of [[a, b], [b, a]]) {
      const email = await send(b);
      const body = bounce(email);
      await deliverOk(first, body);
      await deliverOk(second, body);
      await deliverOk(second, body);
      await expectEvents(email, 1, 'different svix-id');
    }

    const sameId = await send(b);
    const svixId = uid('msg');
    await deliverOk(a, bounce(sameId), { svixId });
    await deliverOk(b, bounce(sameId), { svixId });
    await expectEvents(sameId, 1, 'same svix-id');
  });

  test('an event stored before the link was added is not stored again through the shared webhook', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    const email = await send(b);
    const at = '2026-01-01T10:00:00.000Z';
    await deliverOk(b, bounce(email, { at }));
    await expectEvents(email, 1, 'before the link');

    await link(b, a);
    await deliverOk(a, bounce(email, { at }));
    await expectEvents(email, 1, 'same event after the link was added');
    await deliverOk(a, bounce(email, { at: '2026-01-01T10:00:00.001Z' }));
    await expectEvents(email, 2, 'a different event is still kept');
  });

  test('an event stored through the shared webhook is not stored again after the link was removed', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    const email = await send(b);
    const at = '2026-01-01T10:00:00.000Z';
    await deliverOk(a, bounce(email, { at }));
    await expectEvents(email, 1, 'while linked');

    await link(b, null);
    await deliverOk(b, bounce(email, { at }));
    await expectEvents(email, 1, 'same event after the link was removed');
    await deliverOk(b, bounce(email, { at: '2026-01-01T10:00:00.001Z' }));
    await expectEvents(email, 2, 'a different event is still kept');
  });

  test('an email accepted for A but delivered by failover through B counts as B\'s', async () => {
    const from = `${uid('failover')}@example.com`;
    const a = await entry('a', { from_email: from, routing_policy: 'priority', priority: 1 });
    const b = await entry('b', { from_email: from, routing_policy: 'priority', priority: 2 });
    // The fake provider answers 500 to this key, so A fails and B delivers.
    const broken = await update(a.id, {
      credentials: { api_key: 'fail', webhook_secret: `whsec_${a.secret.toString('base64')}` },
    });
    assert.equal(broken.status, 200, broken.rawText);
    // Routed by sender address: a send pinned with provider_id never fails over.
    const res = await signedSend({ to: 'rcpt@example.com', subject: uid('mail'), html: '<p>hi</p>', from_email: from });
    assert.equal(res.status, 202, res.rawText);
    const email = await waitForEmailStatus(res.data.id, ['sent']);
    const [row] = await localD1(`SELECT delivered_provider_id, failover_history FROM emails WHERE id = ${email.id}`);
    assert.equal(row.delivered_provider_id, b.id);
    assert.deepEqual(JSON.parse(row.failover_history).map((h) => h.provider), [a.name], 'A was tried first');

    await deliverOk(a, bounce(email));
    await expectEvents(email, 0, "A's webhook without a link");
    await link(b, a);
    await deliverOk(a, bounce(email));
    await expectEvents(email, 1, "A's webhook with B linked to A");
    assert.equal(forwardedFor(email)[0].data.provider.id, b.id);
  });

  test('simultaneous deliveries of one event are stored and forwarded once', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    // At most 12 at once: the per-IP limiter counts a request until its signature is verified.
    for (let round = 0; round < 4; round++) {
      const email = await send(b);
      const body = bounce(email);
      await Promise.all(Array.from({ length: 12 }, (_, i) => deliverOk(i % 2 ? a : b, body)));
      await expectEvents(email, 1, 'parallel deliveries');
    }
  });

  test('different events of one email are all kept', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    const email = await send(b);
    const at = '2026-01-01T10:00:00.000Z';
    const bodies = [
      bounce(email, { at }),
      bounce(email, { at, to: ['second@example.com'] }),
      bounce(email, { at, to: ['rcpt@example.com', 'third@example.com'] }),
      bounce(email, { at: '2026-01-01T10:00:00.001Z' }),
      bounce(email, { at, data: { bounce: { type: 'Transient', message: '450 Try later' } } }),
    ];
    await Promise.all(bodies.flatMap((body) => [deliverOk(a, body), deliverOk(b, body)]));
    await expectEvents(email, bodies.length, 'distinct events');
  });

  test('an unlinked entry still deduplicates by svix-id only', async () => {
    const a = await entry('a');
    const email = await send(a);
    const body = bounce(email);
    const svixId = uid('msg');
    await deliverOk(a, body, { svixId });
    await deliverOk(a, body, { svixId });
    await deliverOk(a, body);
    await expectEvents(email, 2, 'two svix-ids');
  });

  test('inactive entries take part in neither direction, and rejected requests look the same', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    const email = await send(b);
    const headers = { 'CF-Connecting-IP': `198.51.100.${1 + Math.floor(Math.random() * 250)}` };

    assert.equal((await update(b.id, { is_active: false })).status, 200);
    await deliverOk(a, bounce(email));
    await expectEvents(email, 0, 'B inactive');

    assert.equal((await update(b.id, { is_active: true })).status, 200);
    assert.equal((await update(a.id, { is_active: false })).status, 200);
    const inactive = await deliver(a, bounce(email));
    assert.equal((await update(a.id, { is_active: true })).status, 200);
    const badSignature = await deliver(a, bounce(email), { secret: b.secret });
    const unknown = await apiRequest('POST', `/api/provider-events/${uid('none')}`, { noAuth: true, headers, body: {} });
    for (const res of [inactive, badSignature, unknown]) {
      assert.equal(res.status, 401);
      assert.equal(res.rawText, unknown.rawText);
    }
    await expectEvents(email, 0, 'A inactive or bad signature');

    await deliverOk(a, bounce(email));
    await expectEvents(email, 1, 'both active again');
  });

  test('deleting, re-creating or re-typing A ends its links', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    const linkOf = async (id) =>
      (await apiRequest('GET', '/api/providers', { token })).data.providers.find((p) => p.id === id).events_from_provider_id;

    await link(b, a);
    const email = await send(b);
    await deleteProvider(token, a.id);
    assert.equal(await linkOf(b.id), null, 'deleted');

    // Older code deletes A without clearing links; a new entry with the same id must not inherit them.
    await localD1(`UPDATE providers SET events_from_provider_id = '${a.id}' WHERE id = '${b.id}'`);
    const secret = randomBytes(24);
    await createProvider(token, {
      id: a.id,
      name: 'Another account',
      type: 'resend',
      from_email: 'new@example.com',
      credentials: { api_key: 're_new_account', webhook_secret: `whsec_${secret.toString('base64')}` },
    });
    assert.equal(await linkOf(b.id), null, 're-created');
    await deliverOk({ id: a.id, secret }, bounce(email));
    await expectEvents(email, 0, 're-created A');

    await link(b, a);
    assert.equal((await update(a.id, { type: 'sendgrid' })).status, 200);
    assert.equal(await linkOf(b.id), null, 'A is no longer a Resend entry');

    const a2 = await entry('a2');
    await link(b, a2);
    // Older code can change B's type and leave the link behind; it must have no effect.
    await localD1(`UPDATE providers SET type = 'postmark' WHERE id = '${b.id}'`);
    await deliverOk(a2, bounce(email));
    await expectEvents(email, 0, 'B re-typed by older code');
    assert.equal((await update(b.id, { type: 'postmark' })).status, 200);
    assert.equal(await linkOf(b.id), null, 'B is no longer a Resend entry');
  });

  test('links are validated: another existing Resend entry only', async () => {
    const a = await entry('a');
    const b = await entry('b');
    const others = [];
    for (const [type, credentials] of [
      ['sendgrid', { api_key: 'sg' }],
      ['mailgun', { api_key: 'mg', domain: 'mg.example.com' }],
      ['postmark', { server_token: 'pm' }],
      ['smtp', { host: 'smtp.example.com', port: 587, username: 'u', password: 'p' }],
    ]) {
      others.push(await entry(type, { type, credentials }));
    }

    const rejected = [
      [b.id, b.id], [b.id, uid('missing')], [b.id, 42], [b.id, [a.id]], [b.id, { id: a.id }],
      ...others.map((o) => [b.id, o.id]),
      ...others.map((o) => [o.id, a.id]),
    ];
    for (const [id, target] of rejected) {
      const res = await update(id, { events_from_provider_id: target });
      assert.equal(res.status, 400, `${id} -> ${JSON.stringify(target)}: ${res.rawText}`);
      assert.equal(res.data.code, 'validation_error');
    }
    const badCreate = await apiRequest('POST', '/api/providers', {
      token,
      body: {
        id: uid('bad'), name: 'Bad', type: 'sendgrid', from_email: 'x@example.com',
        credentials: { api_key: 'k' }, events_from_provider_id: a.id,
      },
    });
    assert.equal(badCreate.status, 400, badCreate.rawText);

    // The link can be set on create, and an update that does not mention it keeps it.
    const c = await entry('c', { events_from_provider_id: a.id });
    assert.equal(c.events_from_provider_id, a.id);
    const renamed = await update(c.id, { name: 'Renamed' });
    assert.equal(renamed.data.provider.events_from_provider_id, a.id);
    const cleared = await update(c.id, { events_from_provider_id: '' });
    assert.equal(cleared.data.provider.events_from_provider_id, null);
  });

  test('API keys, root included, can neither read nor change links', async () => {
    const a = await entry('a');
    const b = await entry('b');
    await link(b, a);
    const managed = await apiRequest('POST', '/api/api-keys', { token, body: { label: uid('key') } });
    assert.equal(managed.status, 201, managed.rawText);
    cleanup.push(() => apiRequest('DELETE', `/api/api-keys/${managed.data.api_key.id}`, { token }));

    for (const apiKey of [undefined, managed.data.key]) {
      const opts = apiKey ? { apiKey } : {};
      const attempts = [
        await apiRequest('GET', '/api/providers', opts),
        await apiRequest('PUT', '/api/providers', { ...opts, body: { id: b.id, events_from_provider_id: null } }),
        await apiRequest('POST', '/api/providers', {
          ...opts,
          body: { name: 'x', type: 'resend', from_email: 'x@example.com', credentials: { api_key: 'k' }, events_from_provider_id: a.id },
        }),
      ];
      for (const res of attempts) assert.equal(res.status, 403, res.rawText);
      const senders = await apiRequest('GET', '/api/senders', opts);
      assert.equal(senders.status, 200);
      assert.ok(!senders.rawText.includes('events_from'), 'GET /api/senders must not show links');
    }
    const list = await apiRequest('GET', '/api/providers', { token });
    assert.equal(list.data.providers.find((p) => p.id === b.id).events_from_provider_id, a.id, 'link unchanged');
  });

  test('events that differ only in fallback fields are all kept', async () => {
    const [a, b] = [await entry('a'), await entry('b')];
    await link(b, a);
    const email = await send(b);
    const at = '2026-01-01T10:00:00.000Z';
    const base = { bounce: undefined, to: undefined, recipient: 'rcpt@example.com', reason: 'Full', bounce_type: 'soft' };
    const bodies = [
      bounce(email, { at, data: base }),
      bounce(email, { at, data: { ...base, recipient: 'second@example.com' } }),
      bounce(email, { at, data: { ...base, reason: 'Unknown user' } }),
      bounce(email, { at, data: { ...base, bounce_type: 'hard' } }),
      bounce(email, { at: '', data: { ...base, created_at: at } }),
      bounce(email, { at: '', data: { ...base, created_at: '2026-01-01T10:00:01.000Z' } }),
    ];
    for (const body of bodies) {
      await deliverOk(a, body);
      await deliverOk(b, body);
    }
    await expectEvents(email, bodies.length, 'distinct fallback fields');
  });

  test('a type change in either direction clears links to and from the entry', async () => {
    const [a, b, c] = [await entry('a'), await entry('b'), await entry('c')];
    const linkOf = async (id) =>
      (await apiRequest('GET', '/api/providers', { token })).data.providers.find((p) => p.id === id).events_from_provider_id;
    await link(b, a);
    await link(a, c);
    const email = await send(b);
    // As left behind by older code: A changed type, but the links stayed.
    await localD1(`UPDATE providers SET type = 'postmark' WHERE id = '${a.id}'`);
    assert.equal((await update(a.id, { type: 'resend' })).status, 200);
    assert.equal(await linkOf(b.id), null, 'link to A');
    assert.equal(await linkOf(a.id), null, "A's own link");
    await deliverOk(a, bounce(email));
    await expectEvents(email, 0, 'stale link');

    // The request that changes the type may set a new link.
    await localD1(`UPDATE providers SET type = 'postmark' WHERE id = '${a.id}'`);
    assert.equal((await update(a.id, { type: 'resend', events_from_provider_id: c.id })).status, 200);
    assert.equal(await linkOf(a.id), c.id);
  });

  test('an unrelated save does not bring back a link removed while it ran', async () => {
    const [a, b, marker] = [await entry('a'), await entry('b'), await entry('marker', { is_default: true })];
    await link(b, a);
    // Making B the default first unsets the old default, after B was read and before it is written.
    // The trigger removes the link at exactly that moment, like a parallel request would.
    const trigger = uid('trg');
    await localD1(`CREATE TRIGGER ${trigger} AFTER UPDATE OF is_default ON providers WHEN NEW.id = '${marker.id}'
      BEGIN UPDATE providers SET events_from_provider_id = NULL WHERE id = '${b.id}'; END`);
    try {
      const res = await update(b.id, { is_default: true, name: 'Renamed' });
      assert.equal(res.status, 200, res.rawText);
      assert.equal(res.data.provider.name, 'Renamed');
      assert.equal(res.data.provider.events_from_provider_id, null);
    } finally {
      await localD1(`DROP TRIGGER ${trigger}`);
    }
  });
});
