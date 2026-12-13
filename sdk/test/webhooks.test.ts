/** verifyWebhook() (CONTRACT U4 section 4.2; sdk/SPEC.md section 9). The signing side uses node:crypto, independent of the SDK. */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { UnsentError, UnsentValidationError, UnsentWebhookError, verifyWebhook } from '../src';

const SECRET = 'whsec_dGVzdC1zZWNyZXQtZm9yLXVuc2VudC13ZWJob29rcw0';
const NOW = 1_765_700_000_000; // ms

const sign = (secret: string, id: string, ts: string | number, body: string | Uint8Array) =>
  createHmac('sha256', secret).update(`${id}.${ts}.`).update(body).digest('hex');

const payloadObject = (over: Record<string, unknown> = {}) => ({
  id: 'evt_0123456789abcdef0123456789abcdef',
  type: 'email.sent',
  created_at: 1_765_699_999_000,
  data: {
    email_id: 123,
    status: 'sent',
    idempotency_key: 'bydel:msg:42',
    metadata: { project: 'acme', category: 'confirm' },
    api_key_id: 'key_1a2b3c4d',
    to: ['user@example.org'],
    from: 'news@example.com',
    subject: 'Confirm your subscription',
    priority: 'high',
    attempts: 1,
    provider: { id: 'prov_abc123', name: 'Resend main', type: 'resend' },
    provider_message_id: '4ef9',
    error: null,
    event: null,
  },
  ...over,
});

function delivery(over: { body?: string; secret?: string; id?: string; ts?: number; payload?: Record<string, unknown> } = {}) {
  const body = over.body ?? JSON.stringify(payloadObject(over.payload));
  const id = over.id ?? 'evt_0123456789abcdef0123456789abcdef';
  const ts = over.ts ?? NOW / 1000;
  return {
    body,
    headers: {
      'Unsent-Webhook-Id': id,
      'Unsent-Webhook-Timestamp': String(ts),
      'Unsent-Signature': `v1=${sign(over.secret ?? SECRET, id, ts, body)}`,
      'Content-Type': 'application/json',
    } as Record<string, string>,
  };
}

const verify = (d: { body: string; headers: Record<string, string> }, extra: Record<string, unknown> = {}) =>
  verifyWebhook({ payload: d.body, headers: d.headers, secret: SECRET, now: NOW, ...extra } as never);

describe('verifyWebhook: the SPEC test vector', () => {
  // Keep in sync with sdk/SPEC.md section 9.
  const vector = {
    secret: 'whsec_dGVzdC1zZWNyZXQtZm9yLXVuc2VudC13ZWJob29rcw0',
    id: 'evt_0123456789abcdef0123456789abcdef',
    timestamp: '1765700000',
    body: '{"id":"evt_0123456789abcdef0123456789abcdef","type":"email.sent","created_at":1765699999000,"data":{"email_id":123,"status":"sent","idempotency_key":"bydel:msg:42","metadata":{"project":"acme"},"api_key_id":"key_1a2b3c4d","to":["user@example.org"],"from":"news@example.com","subject":"Confirm your subscription","priority":"high","attempts":1,"provider":{"id":"prov_abc123","name":"Resend main","type":"resend"},"provider_message_id":"4ef9","error":null,"event":null}}',
    signature: 'df6b1058a7ab817a59a66a1463f23e6774138e3869dfedb6f70eadeab9435125',
  };

  it('the signature in the SPEC is HMAC-SHA256(secret, id.timestamp.body)', () => {
    expect(sign(vector.secret, vector.id, vector.timestamp, vector.body)).toBe(vector.signature);
  });

  it('verifies and parses it', async () => {
    const event = await verifyWebhook({
      payload: vector.body,
      headers: { 'unsent-webhook-id': vector.id, 'unsent-webhook-timestamp': vector.timestamp, 'unsent-signature': `v1=${vector.signature}` },
      secret: vector.secret,
      now: 1_765_700_000_000,
    });
    expect(event).toEqual({
      id: vector.id,
      type: 'email.sent',
      createdAt: new Date(1_765_699_999_000),
      data: {
        emailId: 123,
        status: 'sent',
        idempotencyKey: 'bydel:msg:42',
        metadata: { project: 'acme' },
        apiKeyId: 'key_1a2b3c4d',
        to: ['user@example.org'],
        from: 'news@example.com',
        subject: 'Confirm your subscription',
        priority: 'high',
        attempts: 1,
        provider: { id: 'prov_abc123', name: 'Resend main', type: 'resend' },
        providerMessageId: '4ef9',
        error: null,
        event: null,
      },
    });
  });

  it('rejects the vector with one changed byte', async () => {
    const err = await verifyWebhook({
      payload: vector.body.replace('"attempts":1', '"attempts":2'),
      headers: { 'Unsent-Webhook-Id': vector.id, 'Unsent-Webhook-Timestamp': vector.timestamp, 'Unsent-Signature': `v1=${vector.signature}` },
      secret: vector.secret,
      now: 1_765_700_000_000,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentWebhookError);
    expect(err.code).toBe('invalid_webhook_signature');
  });
});

describe('verifyWebhook: accepting', () => {
  it('verifies a valid delivery given as string, Uint8Array or ArrayBuffer', async () => {
    const d = delivery();
    const bytes = new TextEncoder().encode(d.body);
    for (const payload of [d.body, bytes, bytes.buffer.slice(0) as ArrayBuffer]) {
      const e = await verifyWebhook({ payload, headers: d.headers, secret: SECRET, now: NOW });
      expect(e.type).toBe('email.sent');
    }
  });

  it('accepts a Headers object and any header casing, and array values', async () => {
    const d = delivery();
    expect((await verify(d, { headers: new Headers(d.headers) })).type).toBe('email.sent');
    const lower = Object.fromEntries(Object.entries(d.headers).map(([k, v]) => [k.toLowerCase(), v]));
    expect((await verify(d, { headers: lower })).type).toBe('email.sent');
    const upper = Object.fromEntries(Object.entries(d.headers).map(([k, v]) => [k.toUpperCase(), [v]]));
    expect((await verify(d, { headers: upper })).type).toBe('email.sent');
  });

  it('verifies a body with non-ASCII text byte-exactly, from bytes and from a string', async () => {
    const d = delivery({ payload: { data: { ...payloadObject().data, subject: 'Grüße — 日本語 🎉' } } });
    const e = await verify(d);
    expect(e.type === 'email.sent' && e.data.subject).toBe('Grüße — 日本語 🎉');
    expect((await verifyWebhook({ payload: new TextEncoder().encode(d.body), headers: d.headers, secret: SECRET, now: NOW })).type).toBe('email.sent');
  });

  it('is sensitive to whitespace: a pretty-printed re-serialization does not verify', async () => {
    const d = delivery();
    const err = await verify({ ...d, body: JSON.stringify(JSON.parse(d.body), null, 2) }).catch((e) => e);
    expect(err.code).toBe('invalid_webhook_signature');
  });

  it('accepts any matching v1 signature while a secret is rotated (new first, old second, and the reverse)', async () => {
    const d = delivery();
    const good = d.headers['Unsent-Signature'];
    const bad = `v1=${'0'.repeat(64)}`;
    for (const header of [`${good} ${bad}`, `${bad} ${good}`, `${good}  ${bad}`, `${bad}, ${good}`, `v2=abc ${bad} ${good}`]) {
      expect((await verify({ ...d, headers: { ...d.headers, 'Unsent-Signature': header } })).type).toBe('email.sent');
    }
  });

  it('accepts an uppercase hex signature', async () => {
    const d = delivery();
    const header = d.headers['Unsent-Signature']!.replace('v1=', 'v1=').toUpperCase().replace('V1=', 'v1=');
    expect((await verify({ ...d, headers: { ...d.headers, 'Unsent-Signature': header } })).type).toBe('email.sent');
  });

  it('honors toleranceSeconds and accepts the boundary', async () => {
    const at = (offset: number) => delivery({ ts: NOW / 1000 + offset });
    expect((await verify(at(300))).type).toBe('email.sent');
    expect((await verify(at(-300))).type).toBe('email.sent');
    expect((await verify(at(-3600), { toleranceSeconds: 3600 })).type).toBe('email.sent');
    expect((await verify(at(0), { toleranceSeconds: 0 })).type).toBe('email.sent');
    expect(await verify(at(1), { toleranceSeconds: 0 }).catch((e) => e.code)).toBe('webhook_timestamp_out_of_range');
  });

  it('uses the current time by default, and Date for now', async () => {
    const d = delivery({ ts: Math.floor(Date.now() / 1000) });
    expect((await verifyWebhook({ payload: d.body, headers: d.headers, secret: SECRET })).type).toBe('email.sent');
    const d2 = delivery();
    expect((await verifyWebhook({ payload: d2.body, headers: d2.headers, secret: SECRET, now: new Date(NOW) })).type).toBe('email.sent');
  });
});

describe('verifyWebhook: rejecting', () => {
  const codeOf = (p: Promise<unknown>) => p.then(() => 'accepted', (e) => (e instanceof UnsentError ? e.code : `crash:${e}`));

  it('rejects a tampered body', async () => {
    const d = delivery();
    expect(await codeOf(verify({ ...d, body: d.body.replace('"high"', '"bulk"') }))).toBe('invalid_webhook_signature');
    expect(await codeOf(verify({ ...d, body: `${d.body} ` }))).toBe('invalid_webhook_signature');
  });

  it('rejects the wrong secret', async () => {
    expect(await codeOf(verify(delivery({ secret: 'whsec_other' })))).toBe('invalid_webhook_signature');
    expect(await codeOf(verify(delivery(), { secret: 'whsec_other' }))).toBe('invalid_webhook_signature');
    // The secret is used as the full string: without the "whsec_" prefix it is a different key.
    expect(await codeOf(verify(delivery(), { secret: SECRET.slice(6) }))).toBe('invalid_webhook_signature');
  });

  it('rejects a changed id or timestamp (both are signed)', async () => {
    const d = delivery();
    expect(await codeOf(verify({ ...d, headers: { ...d.headers, 'Unsent-Webhook-Id': 'evt_other' } }))).toBe('invalid_webhook_signature');
    expect(await codeOf(verify({ ...d, headers: { ...d.headers, 'Unsent-Webhook-Timestamp': String(NOW / 1000 + 1) } }))).toBe('invalid_webhook_signature');
  });

  it('rejects old and future timestamps with webhook_timestamp_out_of_range, even with a valid signature', async () => {
    expect(await codeOf(verify(delivery({ ts: NOW / 1000 - 301 })))).toBe('webhook_timestamp_out_of_range');
    expect(await codeOf(verify(delivery({ ts: NOW / 1000 + 301 })))).toBe('webhook_timestamp_out_of_range');
    expect(await codeOf(verify(delivery({ ts: 1 })))).toBe('webhook_timestamp_out_of_range');
  });

  it('rejects when every one of several signatures is wrong', async () => {
    const d = delivery();
    const header = `v1=${'a'.repeat(64)} v1=${'b'.repeat(64)} v1=${sign('whsec_x', 'evt_x', 1, 'x')}`;
    expect(await codeOf(verify({ ...d, headers: { ...d.headers, 'Unsent-Signature': header } }))).toBe('invalid_webhook_signature');
  });

  it.each([
    ['no signature header', (h: Record<string, string>) => delete h['Unsent-Signature']],
    ['no id header', (h: Record<string, string>) => delete h['Unsent-Webhook-Id']],
    ['no timestamp header', (h: Record<string, string>) => delete h['Unsent-Webhook-Timestamp']],
    ['empty signature', (h: Record<string, string>) => (h['Unsent-Signature'] = '')],
    ['signature without v1=', (h: Record<string, string>) => (h['Unsent-Signature'] = h['Unsent-Signature']!.slice(3))],
    ['only a v2 signature', (h: Record<string, string>) => (h['Unsent-Signature'] = h['Unsent-Signature']!.replace('v1=', 'v2='))],
    ['short signature', (h: Record<string, string>) => (h['Unsent-Signature'] = 'v1=abcd')],
    ['non-hex signature', (h: Record<string, string>) => (h['Unsent-Signature'] = `v1=${'z'.repeat(64)}`)],
    ['huge signature header', (h: Record<string, string>) => (h['Unsent-Signature'] = `v1=${'a'.repeat(100_000)}`)],
    ['non-numeric timestamp', (h: Record<string, string>) => (h['Unsent-Webhook-Timestamp'] = 'yesterday')],
    ['float timestamp', (h: Record<string, string>) => (h['Unsent-Webhook-Timestamp'] = '1765700000.5')],
    ['negative timestamp', (h: Record<string, string>) => (h['Unsent-Webhook-Timestamp'] = '-1')],
    ['empty id', (h: Record<string, string>) => (h['Unsent-Webhook-Id'] = '')],
    ['id with spaces', (h: Record<string, string>) => (h['Unsent-Webhook-Id'] = 'evt 1')],
  ])('rejects %s', async (_n, mutate) => {
    const d = delivery();
    const headers = { ...d.headers };
    mutate(headers);
    expect(await codeOf(verify({ ...d, headers }))).toMatch(/^invalid_webhook_signature$|^webhook_timestamp_out_of_range$/);
  });

  it('rejects a signed body that is not a valid event with invalid_webhook_payload', async () => {
    for (const body of ['not json', '[]', '{}', '{"id":"evt_1"}', '{"type":"email.sent"}', 'null']) {
      const d = delivery({ body });
      expect(await codeOf(verify(d))).toBe('invalid_webhook_payload');
    }
  });

  it('does not put the secret or signature in error messages', async () => {
    const d = delivery({ secret: 'whsec_other' });
    const err = await verify(d).catch((e) => e);
    expect(err.message).not.toContain(SECRET);
    expect(err.message).not.toContain(d.headers['Unsent-Signature']!.slice(3));
    expect(JSON.stringify(err)).not.toContain('whsec_');
  });
});

describe('verifyWebhook: wrong usage is a validation error', () => {
  it.each([
    ['payload is parsed JSON', { payload: { id: 'x' } }],
    ['payload is a number', { payload: 5 }],
    ['payload missing', { payload: undefined }],
    ['secret missing', { secret: undefined }],
    ['secret empty', { secret: '' }],
    ['secret not a string', { secret: 5 }],
    ['tolerance negative', { toleranceSeconds: -1 }],
    ['tolerance NaN', { toleranceSeconds: Number.NaN }],
    ['tolerance a string', { toleranceSeconds: '300' }],
    ['now a string', { now: 'now' }],
    ['now NaN', { now: Number.NaN }],
  ])('%s', async (_n, over) => {
    const d = delivery();
    const err = await verifyWebhook({ payload: d.body, headers: d.headers, secret: SECRET, now: NOW, ...over } as never).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentValidationError);
  });

  it('no options and hostile headers/options only produce SDK errors', async () => {
    const boom = () => {
      throw new RangeError('boom');
    };
    const d = delivery();
    for (const opts of [
      undefined,
      null,
      5,
      { payload: d.body, headers: new Proxy({}, { get: boom, ownKeys: boom }), secret: SECRET, now: NOW },
      { payload: d.body, headers: { get: boom }, secret: SECRET, now: NOW },
      { payload: d.body, headers: undefined, secret: SECRET, now: NOW },
      { payload: d.body, headers: 'x', secret: SECRET, now: NOW },
      { payload: d.body, headers: d.headers, get secret(): string { return boom(); }, now: NOW },
    ]) {
      const err = await verifyWebhook(opts as never).catch((e) => e);
      expect(err).toBeInstanceOf(UnsentError);
    }
  });

  it('a missing-headers rejection is a UnsentWebhookError, not a validation error', async () => {
    const err = await verifyWebhook({ payload: '{}', headers: {}, secret: SECRET, now: NOW }).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentWebhookError);
    expect(err.code).toBe('invalid_webhook_signature');
  });
});

describe('verifyWebhook: event mapping', () => {
  const data = payloadObject().data;
  const evt = (type: string, d: Record<string, unknown>) => verify(delivery({ payload: { type, data: { ...data, ...d } } }));

  it('email.failed', async () => {
    const e = await evt('email.failed', { status: 'failed', attempts: 3, error: 'SMTP 550', provider: null, provider_message_id: null });
    expect(e.type).toBe('email.failed');
    if (e.type !== 'email.failed') throw new Error('unreachable');
    expect(e.data).toMatchObject({ status: 'failed', attempts: 3, error: 'SMTP 550', provider: null, providerMessageId: null, event: null });
  });

  it('email.bounced with its provider event', async () => {
    const e = await evt('email.bounced', { event: { kind: 'hard', recipient: 'u@example.org', reason: 'User unknown', provider_event: 'bounce', occurred_at: 1_765_700_001_000 } });
    if (e.type !== 'email.bounced') throw new Error('unreachable');
    expect(e.data.event).toEqual({ kind: 'hard', recipient: 'u@example.org', reason: 'User unknown', providerEvent: 'bounce', occurredAt: new Date(1_765_700_001_000) });
    expect(e.data.status).toBe('sent');
  });

  it('email.bounced: soft, and an unknown kind falls back to "unknown"', async () => {
    const soft = await evt('email.bounced', { event: { kind: 'soft' } });
    const odd = await evt('email.bounced', { event: { kind: 'weird' } });
    const none = await evt('email.bounced', { event: null });
    if (soft.type !== 'email.bounced' || odd.type !== 'email.bounced' || none.type !== 'email.bounced') throw new Error('unreachable');
    expect(soft.data.event.kind).toBe('soft');
    expect(odd.data.event.kind).toBe('unknown');
    expect(none.data.event).toEqual({ kind: 'unknown', recipient: null, reason: null, providerEvent: null, occurredAt: new Date(0) });
  });

  it('email.complained and email.delivered', async () => {
    const c = await evt('email.complained', { event: { recipient: 'u@example.org', reason: 'abuse', provider_event: 'spamreport', occurred_at: 1_765_700_002_000 } });
    const dl = await evt('email.delivered', { event: { recipient: 'u@example.org', provider_event: 'delivered', occurred_at: 1_765_700_003_000 } });
    if (c.type !== 'email.complained' || dl.type !== 'email.delivered') throw new Error('unreachable');
    expect(c.data.event).toEqual({ recipient: 'u@example.org', reason: 'abuse', providerEvent: 'spamreport', occurredAt: new Date(1_765_700_002_000) });
    expect(dl.data.event).toEqual({ recipient: 'u@example.org', providerEvent: 'delivered', occurredAt: new Date(1_765_700_003_000) });
  });

  it('webhook.test', async () => {
    const e = await verify(delivery({ payload: { type: 'webhook.test', data: { message: 'test' } } }));
    expect(e).toEqual({ id: 'evt_0123456789abcdef0123456789abcdef', type: 'webhook.test', createdAt: new Date(1_765_699_999_000), data: { message: 'test' } });
  });

  it('an event type this version does not know is returned, not rejected', async () => {
    const e = await verify(delivery({ payload: { type: 'email.opened', data: { email_id: 1 } } }));
    expect(e).toMatchObject({ type: 'unknown', rawType: 'email.opened', data: { email_id: 1 } });
  });

  it('defaults missing or junk fields and does not trust shapes', async () => {
    const e = await verify(delivery({ payload: { data: { email_id: 'x', status: 'weird', priority: 'urgent', to: 'x', metadata: [1], provider: 5, subject: { a: 1 } } } }));
    if (e.type !== 'email.sent') throw new Error('unreachable');
    expect(e.data).toMatchObject({ emailId: 0, status: 'queued', priority: 'normal', to: [], metadata: {}, provider: null, subject: '', idempotencyKey: null, apiKeyId: null });
  });

  it('keeps "__proto__" metadata keys as data', async () => {
    const body = JSON.stringify(payloadObject()).replace('"metadata":{"project":"acme","category":"confirm"}', '"metadata":{"__proto__":"x","a":"b"}');
    const e = await verify(delivery({ body }));
    if (e.type !== 'email.sent') throw new Error('unreachable');
    expect(Object.keys(e.data.metadata).sort()).toEqual(['__proto__', 'a']);
    expect(({} as Record<string, unknown>).a).toBeUndefined();
  });
});
