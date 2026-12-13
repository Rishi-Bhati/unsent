/**
 * replyTo, headers, priority, metadata, list filters, senders(), queuedByPriority and the new email fields
 * (CONTRACT U1, U2, U3, U5, U6; sdk/SPEC.md sections 2, 3, 6).
 */
import { describe, expect, it } from 'vitest';
import { Unsent, UnsentNotFoundError, UnsentPermissionError, UnsentRequestError, UnsentValidationError } from '../src';
import { API_KEY, API_SECRET, BASE, accepted, apiError, json, mockFetch, verifySigned, type Handler } from './helpers';

function client(handler: Handler = () => accepted()) {
  const m = mockFetch(handler);
  return { m, unsent: new Unsent({ baseUrl: BASE, apiKey: API_KEY, apiSecret: API_SECRET, fetch: m.fetch, maxRetries: 0 }) };
}
const base = { to: 'a@b.co', subject: 's', text: 't' };

// Shape of GET /api/emails rows after CONTRACT U1/U3/U4/U5/U6 (snake_case on the wire).
const row = (over: Record<string, unknown> = {}) => ({
  id: 9,
  to: ['a@b.co'],
  subject: 'Hello',
  html_body: '<p>Hi</p>',
  text_body: 'Hi',
  from_email: 'news@example.com',
  from_name: 'Example News',
  status: 'sent',
  attempts: 1,
  created_at: 1780000000000,
  updated_at: 1780000005000,
  attachments: [],
  reply_to: 'support@example.com',
  headers: { 'List-Id': 'News <news.example.com>' },
  priority: 'high',
  metadata: { project: 'acme', category: 'confirm' },
  api_key_id: 'key_1a2b3c4d',
  provider_message_id: '4ef9',
  ...over,
});

describe('send(): replyTo, headers, priority, metadata on the wire', () => {
  it('maps every new option to its wire name in the signed body', async () => {
    const { m, unsent } = client();
    await unsent.send({
      ...base,
      replyTo: '  Support@Example.com ',
      headers: {
        'List-Unsubscribe': '<https://example.com/u/abc>, <mailto:unsub@example.com?subject=abc>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        'List-Id': 'Example News <news.example.com>',
      },
      priority: 'bulk',
      metadata: { instance: 'bydel-1', project: 'acme' },
    });
    const req = m.calls[0]!;
    expect(verifySigned(req)).toEqual({ ok: true });
    expect(req.json.reply_to).toBe('Support@Example.com');
    expect(req.json.headers).toEqual({
      'List-Unsubscribe': '<https://example.com/u/abc>, <mailto:unsub@example.com?subject=abc>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      'List-Id': 'Example News <news.example.com>',
    });
    expect(req.json.priority).toBe('bulk');
    expect(req.json.metadata).toEqual({ instance: 'bydel-1', project: 'acme' });
    expect('replyTo' in req.json).toBe(false);
  });

  it('omits the fields when absent, null, empty or an empty object (existing callers are unchanged)', async () => {
    const { m, unsent } = client();
    await unsent.send(base);
    await unsent.send({ ...base, replyTo: '', headers: {}, metadata: {} });
    await unsent.send({ ...base, replyTo: null as never, headers: null as never, priority: null as never, metadata: null as never });
    await unsent.send({ ...base, replyTo: '   ', headers: { 'List-Id': undefined } });
    for (const c of m.calls) {
      for (const k of ['reply_to', 'headers', 'priority', 'metadata']) expect(k in c.json).toBe(false);
      expect(Object.keys(c.json).sort()).toEqual(['html', 'idempotency_key', 'subject', 'text', 'to']);
    }
  });

  it('matches header names case-insensitively and sends the canonical casing', async () => {
    const { m, unsent } = client();
    await unsent.send({
      ...base,
      headers: { 'LIST-ID': ' News <news.example.com> ', 'list-unsubscribe': '<https://x.co/u>', 'List-UNSUBSCRIBE-post': 'List-Unsubscribe=One-Click' },
    });
    expect(m.calls[0]!.json.headers).toEqual({
      'List-Id': 'News <news.example.com>',
      'List-Unsubscribe': '<https://x.co/u>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it.each(['high', 'normal', 'bulk'] as const)('sends priority %s', async (priority) => {
    const { m, unsent } = client();
    await unsent.send({ ...base, priority });
    expect(m.calls[0]!.json.priority).toBe(priority);
  });

  it('reuses the same body and keeps the fields across retries', async () => {
    const m = mockFetch((_r, n) => (n === 1 ? apiError(503, 'internal_error') : accepted()));
    const unsent = new Unsent({ baseUrl: BASE, apiKey: API_KEY, apiSecret: API_SECRET, fetch: m.fetch, maxRetries: 2 });
    await unsent.send({ ...base, replyTo: 'r@x.co', priority: 'high', metadata: { a: 'b' } });
    expect(m.calls).toHaveLength(2);
    expect(m.calls[1]!.json).toMatchObject({ reply_to: 'r@x.co', priority: 'high', metadata: { a: 'b' } });
    expect(m.calls[1]!.json.idempotency_key).toBe(m.calls[0]!.json.idempotency_key);
  });

  it('does not copy the new fields into HTTP headers', async () => {
    const { m, unsent } = client();
    await unsent.send({ ...base, replyTo: 'r@x.co', headers: { 'List-Id': 'a <b.c>' } });
    for (const h of ['Reply-To', 'List-Id', 'List-Unsubscribe', 'X-Priority']) expect(m.calls[0]!.headers.has(h)).toBe(false);
  });

  it('keeps a "__proto__" metadata key as plain data', async () => {
    const { m, unsent } = client();
    const metadata = JSON.parse('{"__proto__":"x","constructor":"y"}');
    await unsent.send({ ...base, metadata });
    expect(Object.keys(m.calls[0]!.json.metadata).sort()).toEqual(['__proto__', 'constructor']);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it('reads each option once (a getter cannot pass validation and then change)', async () => {
    const { m, unsent } = client();
    let n = 0;
    const o = {
      ...base,
      get replyTo() {
        return n++ === 0 ? 'ok@x.co' : 'evil@x.co\r\nBcc: v@x.co';
      },
    };
    await unsent.send(o);
    expect(m.calls[0]!.json.reply_to).toBe('ok@x.co');
  });
});

describe('send(): client-side validation (nothing is sent)', () => {
  const long = (n: number, c = 'a') => c.repeat(n);
  const cases: Array<[string, Record<string, unknown>, string, string?]> = [
    // replyTo
    ['replyTo: not a string', { replyTo: 5 }, 'invalid_reply_to'],
    ['replyTo: array', { replyTo: ['a@b.co'] }, 'invalid_reply_to'],
    ['replyTo: object', { replyTo: { email: 'a@b.co' } }, 'invalid_reply_to'],
    ['replyTo: no @', { replyTo: 'nobody' }, 'invalid_reply_to'],
    ['replyTo: name + brackets', { replyTo: 'Me <a@b.co>' }, 'invalid_reply_to'],
    ['replyTo: two addresses', { replyTo: 'a@b.co, c@d.co' }, 'invalid_reply_to'],
    ['replyTo: space inside', { replyTo: 'a b@c.co' }, 'invalid_reply_to'],
    ['replyTo: quotes', { replyTo: '"a"@b.co' }, 'invalid_reply_to'],
    ['replyTo: LF', { replyTo: 'a@b.co\nBcc: x@y.co' }, 'invalid_reply_to'],
    ['replyTo: leading LF is not trimmed away', { replyTo: '\nok@x.co' }, 'invalid_reply_to'],
    ['replyTo: trailing LF is not trimmed away', { replyTo: 'ok@x.co\n' }, 'invalid_reply_to'],
    ['replyTo: internal tab (control char)', { replyTo: 'ok\t@x.co' }, 'invalid_reply_to'],
    ['replyTo: CR', { replyTo: 'a@b.co\r' + 'x' }, 'invalid_reply_to'],
    ['replyTo: NUL', { replyTo: 'a@b.co\0' + 'x' }, 'invalid_reply_to'],
    ['replyTo: control char', { replyTo: 'a\x07@b.co' }, 'invalid_reply_to'],
    ['replyTo: 255 chars', { replyTo: `${long(243)}@example.com` }, 'invalid_reply_to'],
    // headers
    ['headers: array', { headers: [] }, 'invalid_headers'],
    ['headers: string', { headers: 'List-Id: x <y.z>' }, 'invalid_headers'],
    ['headers: number', { headers: 1 }, 'invalid_headers'],
    ['headers: Map', { headers: new Map() }, 'invalid_headers'],
    ['headers: duplicate names differing in case', { headers: { 'List-Id': 'a <b.c>', 'list-id': 'a <b.c>' } }, 'invalid_headers'],
    ['headers: not allowed name', { headers: { 'X-Custom': 'v' } }, 'header_not_allowed', 'headers.X-Custom'],
    ['headers: Subject', { headers: { Subject: 'v' } }, 'header_not_allowed', 'headers.Subject'],
    ['headers: Bcc (injection)', { headers: { Bcc: 'a@b.co' } }, 'header_not_allowed', 'headers.Bcc'],
    ['headers: name with CRLF', { headers: { 'List-Id\r\nBcc': 'a@b.co' } }, 'header_not_allowed'],
    ['headers: __proto__ name', { headers: JSON.parse('{"__proto__":"x"}') }, 'header_not_allowed'],
    ['headers: non-string value', { headers: { 'List-Id': 5 } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: null value', { headers: { 'List-Id': null } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: blank value', { headers: { 'List-Id': '   ' } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: LF in value', { headers: { 'List-Id': 'a <b.c>\nBcc: x@y.co' } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: leading LF is not trimmed away', { headers: { 'List-Id': '\nNews <a.b>' } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: trailing LF is not trimmed away', { headers: { 'List-Id': 'News <a.b>\n' } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: NUL after a valid value', { headers: { 'List-Id': 'News <a.b>\0' } }, 'invalid_header_value', 'headers.List-Id'],
    ['headers: CR in value', { headers: { 'List-Id': 'a <b.c>\r' + 'x' } }, 'invalid_header_value'],
    ['headers: NUL in value', { headers: { 'List-Id': 'a <b.c>\0' + 'x' } }, 'invalid_header_value'],
    ['headers: DEL in value', { headers: { 'List-Id': 'a <b.c>\x7f' + 'x' } }, 'invalid_header_value'],
    ['headers: value over 998 chars', { headers: { 'List-Unsubscribe': `<https://x.co/${long(990)}>` } }, 'invalid_header_value', 'headers.List-Unsubscribe'],
    ['List-Unsubscribe: no brackets', { headers: { 'List-Unsubscribe': 'https://x.co/u' } }, 'invalid_header_value'],
    ['List-Unsubscribe: http (not https)', { headers: { 'List-Unsubscribe': '<http://x.co/u>' } }, 'invalid_header_value'],
    ['List-Unsubscribe: other scheme', { headers: { 'List-Unsubscribe': '<javascript:alert(1)>' } }, 'invalid_header_value'],
    ['List-Unsubscribe: empty URI', { headers: { 'List-Unsubscribe': '<https:>' } }, 'invalid_header_value'],
    ['List-Unsubscribe: unterminated', { headers: { 'List-Unsubscribe': '<https://x.co/u' } }, 'invalid_header_value'],
    ['List-Unsubscribe: trailing comma', { headers: { 'List-Unsubscribe': '<https://x.co/u>,' } }, 'invalid_header_value'],
    ['List-Unsubscribe: junk between entries', { headers: { 'List-Unsubscribe': '<https://x.co/u> junk <mailto:a@b.co>' } }, 'invalid_header_value'],
    ['List-Unsubscribe: space in URI', { headers: { 'List-Unsubscribe': '<https://x.co/a b>' } }, 'invalid_header_value'],
    ['List-Unsubscribe-Post: wrong value', { headers: { 'List-Unsubscribe': '<https://x.co/u>', 'List-Unsubscribe-Post': 'one-click' } }, 'invalid_header_value', 'headers.List-Unsubscribe-Post'],
    ['List-Unsubscribe-Post: without List-Unsubscribe', { headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }, 'invalid_header_value', 'headers.List-Unsubscribe-Post'],
    ['List-Unsubscribe-Post: only a mailto entry', { headers: { 'List-Unsubscribe': '<mailto:u@x.co>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }, 'invalid_header_value', 'headers.List-Unsubscribe-Post'],
    ['List-Id: no <id>', { headers: { 'List-Id': 'Example News' } }, 'invalid_header_value', 'headers.List-Id'],
    ['List-Id: empty <>', { headers: { 'List-Id': 'News <>' } }, 'invalid_header_value'],
    ['List-Id: text after <id>', { headers: { 'List-Id': 'News <a.b> tail' } }, 'invalid_header_value'],
    ['List-Id: space in id', { headers: { 'List-Id': 'News <a b>' } }, 'invalid_header_value'],
    ['List-Id: over 255 chars', { headers: { 'List-Id': `${long(250)} <a.b>` } }, 'invalid_header_value'],
    // priority
    ['priority: unknown', { priority: 'urgent' }, 'invalid_priority'],
    ['priority: wrong case', { priority: 'HIGH' }, 'invalid_priority'],
    ['priority: number', { priority: 1 }, 'invalid_priority'],
    ['priority: empty string', { priority: '' }, 'invalid_priority'],
    ['priority: array', { priority: ['high'] }, 'invalid_priority'],
    // metadata
    ['metadata: array', { metadata: [] }, 'invalid_metadata'],
    ['metadata: string', { metadata: 'a=b' }, 'invalid_metadata'],
    ['metadata: 21 keys', { metadata: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 'v'])) }, 'invalid_metadata'],
    ['metadata: bad key chars', { metadata: { 'a b': 'v' } }, 'invalid_metadata'],
    ['metadata: empty key', { metadata: { '': 'v' } }, 'invalid_metadata'],
    ['metadata: key of 41 chars', { metadata: { [long(41)]: 'v' } }, 'invalid_metadata'],
    ['metadata: unicode key', { metadata: { 'ключ': 'v' } }, 'invalid_metadata'],
    ['metadata: number value', { metadata: { a: 1 } }, 'invalid_metadata', 'metadata.a'],
    ['metadata: null value', { metadata: { a: null } }, 'invalid_metadata', 'metadata.a'],
    ['metadata: nested value', { metadata: { a: { b: 'c' } } }, 'invalid_metadata', 'metadata.a'],
    ['metadata: value of 257 chars', { metadata: { a: long(257) } }, 'invalid_metadata', 'metadata.a'],
    ['metadata: control char in value', { metadata: { a: 'x\ny' } }, 'invalid_metadata', 'metadata.a'],
    ['metadata: tab in value', { metadata: { a: 'x\ty' } }, 'invalid_metadata'],
    ['metadata: over 4096 bytes', { metadata: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`key${i}`, long(256)])) }, 'invalid_metadata', 'metadata'],
    ['metadata: over 4096 bytes in multibyte chars', { metadata: Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`k${i}`, '€'.repeat(256)])) }, 'invalid_metadata', 'metadata'],
  ];

  it.each(cases)('%s', async (_name, extra, code, field) => {
    const { m, unsent } = client();
    const err = await unsent.send({ ...base, ...extra } as never).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentValidationError);
    expect(err.code).toBe(code);
    if (field) expect(err.field).toBe(field);
    expect(m.calls).toHaveLength(0);
  });

  it('accepts the limits exactly', async () => {
    const { m, unsent } = client();
    await unsent.send({
      ...base,
      replyTo: `${'a'.repeat(64)}@${'b'.repeat(184)}.co`.slice(0, 254),
      headers: { 'List-Unsubscribe': `<https://x.co/${'a'.repeat(100)}>, <mailto:u@x.co?subject=a,b>`, 'List-Id': `${'x'.repeat(243)} <a.b>` },
      metadata: { ...Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`k${i}`, 'v'])), [`${'k'.repeat(39)}z`]: 'x'.repeat(256) },
    });
    expect(m.calls).toHaveLength(1);
  });

  it('accepts a tab in a header value and unicode in metadata values', async () => {
    const { m, unsent } = client();
    await unsent.send({ ...base, headers: { 'List-Id': 'News\tletter <a.b>' }, metadata: { name: 'Grüße 日本語 🎉' } });
    expect(m.calls[0]!.json.headers['List-Id']).toBe('News\tletter <a.b>');
    expect(m.calls[0]!.json.metadata.name).toBe('Grüße 日本語 🎉');
  });

  it('trims spaces and tabs at the edges of replyTo and header values, like the server', async () => {
    const { m, unsent } = client();
    await unsent.send({ ...base, replyTo: '\tsupport@example.com\t', headers: { 'List-Id': '\t News <news.example.com> \t' } });
    expect(m.calls[0]!.json.reply_to).toBe('support@example.com');
    expect(m.calls[0]!.json.headers['List-Id']).toBe('News <news.example.com>');
  });

  it('surfaces server-side field errors with their field and hint', async () => {
    const { unsent } = client(() => json({ error: 'Header not allowed', code: 'header_not_allowed', field: 'headers.X-Foo' }, 400));
    const err = await unsent.send(base).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentRequestError);
    expect(err).toMatchObject({ status: 400, code: 'header_not_allowed', field: 'headers.X-Foo' });
    expect(err.hint).toMatch(/List-Unsubscribe/);
  });

  it('gives sender_not_allowed (403) a hint pointing at GET /api/senders', async () => {
    const { unsent } = client(() => apiError(403, 'sender_not_allowed', 'Sender not allowed', 'other@example.com'));
    const err = await unsent.send(base).catch((e) => e);
    expect(err).toBeInstanceOf(UnsentPermissionError);
    expect(err.code).toBe('sender_not_allowed');
    expect(err.hint).toBe('This API key may only send from its allowed from addresses; see GET /api/senders.');
    expect(err.message).toContain('other@example.com');
  });

  it.each([
    ['invalid_reply_to', /replyTo/],
    ['invalid_headers', /headers/],
    ['invalid_header_value', /List-Unsubscribe/],
    ['invalid_priority', /priority/],
    ['invalid_metadata', /metadata/],
  ])('has a hint for the server code %s', async (code, re) => {
    const { unsent } = client(() => apiError(400, code, 'Bad'));
    const err = await unsent.send(base).catch((e) => e);
    expect(err.code).toBe(code);
    expect(err.hint).toMatch(re);
  });

  it('keeps the existing forbidden hint', async () => {
    const { unsent } = client(() => apiError(403, 'forbidden', 'Forbidden'));
    expect((await unsent.status().catch((e) => e)).hint).toBe('This endpoint needs an admin dashboard session; API keys cannot call it.');
  });
});

describe('list() and iterate(): priority and metadata filters', () => {
  const empty = () => json({ emails: [], total: 0, limit: 100, offset: 0 });

  it('sends priority and metadata.<key> query params', async () => {
    const { m, unsent } = client(empty);
    await unsent.emails.list({ priority: 'bulk', metadata: { project: 'acme', 'cat.egory-1_x': 'a b&c=d' }, status: 'sent' });
    const q = m.calls[0]!.url.searchParams;
    expect(q.get('priority')).toBe('bulk');
    expect(q.get('metadata.project')).toBe('acme');
    expect(q.get('metadata.cat.egory-1_x')).toBe('a b&c=d');
    expect(q.get('status')).toBe('sent');
    expect([...q.keys()].sort()).toEqual(['metadata.cat.egory-1_x', 'metadata.project', 'priority', 'status']);
  });

  it('omits them when not given', async () => {
    const { m, unsent } = client(empty);
    await unsent.emails.list({ metadata: {} });
    expect([...m.calls[0]!.url.searchParams]).toEqual([]);
  });

  it('iterate() keeps the filters on every page', async () => {
    const all = Array.from({ length: 3 }, (_, i) => row({ id: i + 1 }));
    const { m, unsent } = client((req) => {
      const off = Number(req.url.searchParams.get('offset') ?? 0);
      return json({ emails: all.slice(off, off + 2), total: 3, limit: 2, offset: off });
    });
    const ids: number[] = [];
    for await (const e of unsent.emails.iterate({ limit: 2, priority: 'high', metadata: { project: 'acme' } })) ids.push(e.id);
    expect(ids).toEqual([1, 2, 3]);
    expect(m.calls).toHaveLength(2);
    for (const c of m.calls) {
      expect(c.url.searchParams.get('priority')).toBe('high');
      expect(c.url.searchParams.get('metadata.project')).toBe('acme');
    }
  });

  it('accepts exactly 5 metadata filters', async () => {
    const { m, unsent } = client(empty);
    await unsent.emails.list({ metadata: { a: '1', b: '2', c: '3', d: '4', e: '5' } });
    expect([...m.calls[0]!.url.searchParams.keys()]).toHaveLength(5);
  });

  it.each([
    ['priority: unknown', { priority: 'urgent' }],
    ['priority: number', { priority: 1 }],
    ['metadata: 6 filters', { metadata: { a: '1', b: '2', c: '3', d: '4', e: '5', f: '6' } }],
    ['metadata: bad key', { metadata: { 'a b': 'x' } }],
    ['metadata: key with &', { metadata: { 'a&priority': 'x' } }],
    ['metadata: empty key', { metadata: { '': 'x' } }],
    ['metadata: key of 41 chars', { metadata: { ['k'.repeat(41)]: 'x' } }],
    ['metadata: number value', { metadata: { a: 1 } }],
    ['metadata: empty value', { metadata: { a: '' } }],
    ['metadata: value of 257 chars', { metadata: { a: 'x'.repeat(257) } }],
    ['metadata: array', { metadata: ['a'] }],
    ['metadata: string', { metadata: 'a=b' }],
  ])('rejects %s without a request', async (_n, opts) => {
    const { m, unsent } = client(empty);
    await expect(unsent.emails.list(opts as never)).rejects.toBeInstanceOf(UnsentValidationError);
    expect(m.calls).toHaveLength(0);
  });

  it('a "__proto__" filter key becomes the parameter metadata.__proto__', async () => {
    const { m, unsent } = client(empty);
    await unsent.emails.list({ metadata: JSON.parse('{"__proto__":"x"}') });
    expect(m.calls[0]!.url.searchParams.get('metadata.__proto__')).toBe('x');
  });
});

describe('email mapping of the new fields', () => {
  it('maps list rows', async () => {
    const { unsent } = client(() => json({ emails: [row()], total: 1, limit: 100, offset: 0 }));
    const e = (await unsent.emails.list()).emails[0]!;
    expect(e).toMatchObject({
      replyTo: 'support@example.com',
      headers: { 'List-Id': 'News <news.example.com>' },
      priority: 'high',
      metadata: { project: 'acme', category: 'confirm' },
      apiKeyId: 'key_1a2b3c4d',
      providerMessageId: '4ef9',
    });
    expect('events' in e).toBe(false);
  });

  it('maps the detail including provider events', async () => {
    const { unsent } = client(() =>
      json({
        email: row({
          events: [
            { type: 'bounced', recipient: 'x@y.co', reason: 'mailbox full', provider_event: 'bounce', occurred_at: 1780000010000, received_at: 1780000011000 },
            { type: 'delivered', recipient: 'x@y.co', provider_event: 'delivered', occurred_at: 1780000020000, received_at: 1780000021000 },
            'junk',
          ],
        }),
      }),
    );
    const e = await unsent.emails.get(9);
    expect(e.events).toEqual([
      { type: 'bounced', recipient: 'x@y.co', reason: 'mailbox full', providerEvent: 'bounce', occurredAt: new Date(1780000010000), receivedAt: new Date(1780000011000) },
      { type: 'delivered', recipient: 'x@y.co', reason: null, providerEvent: 'delivered', occurredAt: new Date(1780000020000), receivedAt: new Date(1780000021000) },
      { type: '', recipient: null, reason: null, providerEvent: null, occurredAt: new Date(0), receivedAt: new Date(0) },
    ]);
  });

  it('defaults sensibly for a server that does not send the new fields', async () => {
    const old = row();
    for (const k of ['reply_to', 'headers', 'priority', 'metadata', 'api_key_id', 'provider_message_id']) delete (old as Record<string, unknown>)[k];
    const { unsent } = client(() => json({ email: old }));
    const e = await unsent.emails.get(9);
    expect(e).toMatchObject({ replyTo: null, headers: {}, priority: 'normal', metadata: {}, apiKeyId: null, providerMessageId: null, events: [] });
  });

  it('degrades junk values to defaults and tolerates JSON strings', async () => {
    const { unsent } = client(() =>
      json({
        email: row({
          reply_to: { x: 1 },
          headers: '{"List-Id":"a <b.c>","X":5}',
          priority: 'urgent',
          metadata: { ok: 'v', num: 1, nested: { a: 1 } },
          api_key_id: ['x'],
          provider_message_id: null,
          events: 'nope',
        }),
      }),
    );
    const e = await unsent.emails.get(9);
    expect(e).toMatchObject({ replyTo: null, headers: { 'List-Id': 'a <b.c>' }, priority: 'normal', metadata: { ok: 'v' }, apiKeyId: null, providerMessageId: null, events: [] });
  });

  it('keeps hostile "__proto__" keys as data', async () => {
    const { unsent } = client(() => new Response('{"email":{"id":1,"metadata":{"__proto__":"x","a":"b"},"headers":{"__proto__":"y"}}}', { status: 200 }));
    const e = await unsent.emails.get(1);
    expect(Object.keys(e.metadata).sort()).toEqual(['__proto__', 'a']);
    expect(({} as Record<string, unknown>).a).toBeUndefined();
    expect(Object.getPrototypeOf(e.metadata)).toBe(Object.prototype);
  });
});

describe('status(): queuedByPriority', () => {
  it('maps queued_by_priority when present', async () => {
    const { unsent } = client(() => json({ queued: 120, sending: 1, sent: 5000, failed: 3, queued_by_priority: { high: 0, normal: 20, bulk: 100 } }));
    expect(await unsent.status()).toEqual({ queued: 120, sending: 1, sent: 5000, failed: 3, queuedByPriority: { high: 0, normal: 20, bulk: 100 } });
  });

  it('leaves it out for older servers and tolerates junk', async () => {
    const old = await client(() => json({ queued: 1, sending: 0, sent: 2, failed: 0 })).unsent.status();
    expect('queuedByPriority' in old).toBe(false);
    const junk = await client(() => json({ queued: 1, queued_by_priority: 'x' })).unsent.status();
    expect('queuedByPriority' in junk).toBe(false);
    const partial = await client(() => json({ queued_by_priority: { high: 'x', bulk: 4 } })).unsent.status();
    expect(partial.queuedByPriority).toEqual({ high: 0, normal: 0, bulk: 4 });
  });
});

describe('senders()', () => {
  // Copied from CONTRACT U2.
  const wire = {
    senders: [
      {
        email: 'news@example.com',
        name: 'Example News',
        requires_provider_id: false,
        providers: [
          { id: 'prov_abc123', name: 'Resend main', type: 'resend', routing_policy: 'priority', is_default: true, priority: 1, daily_limit: 0, daily_sent_today: 12 },
        ],
      },
      {
        email: 'fallback@example.com',
        name: null,
        requires_provider_id: true,
        providers: [{ id: null, name: 'Environment SMTP', type: 'smtp', routing_policy: 'direct_only', is_default: false, priority: null, daily_limit: 0, daily_sent_today: null }],
      },
    ],
    default_sender: 'news@example.com',
    api_key: { id: 'root', label: 'Environment key', restricted: false },
  };

  it('calls GET /api/senders with the API key only and maps to camelCase', async () => {
    const { m, unsent } = client(() => json(wire));
    const r = await unsent.senders();
    expect(m.calls[0]!.method).toBe('GET');
    expect(m.calls[0]!.url.pathname).toBe('/api/senders');
    expect(m.calls[0]!.headers.get('X-API-Key')).toBe(API_KEY);
    expect(m.calls[0]!.headers.has('X-Signature')).toBe(false);
    expect(r).toEqual({
      senders: [
        {
          email: 'news@example.com',
          name: 'Example News',
          requiresProviderId: false,
          providers: [{ id: 'prov_abc123', name: 'Resend main', type: 'resend', routingPolicy: 'priority', isDefault: true, priority: 1, dailyLimit: 0, dailySentToday: 12 }],
        },
        {
          email: 'fallback@example.com',
          name: null,
          requiresProviderId: true,
          providers: [{ id: null, name: 'Environment SMTP', type: 'smtp', routingPolicy: 'direct_only', isDefault: false, priority: null, dailyLimit: 0, dailySentToday: null }],
        },
      ],
      defaultSender: 'news@example.com',
      apiKey: { id: 'root', label: 'Environment key', restricted: false },
    });
  });

  it('handles no senders, no default and a restricted key', async () => {
    const { unsent } = client(() => json({ senders: [], default_sender: null, api_key: { id: 'key_1a2b3c4d', label: 'Bydel 1', restricted: true } }));
    expect(await unsent.senders()).toEqual({ senders: [], defaultSender: null, apiKey: { id: 'key_1a2b3c4d', label: 'Bydel 1', restricted: true } });
  });

  it('tolerates missing optional parts and junk entries', async () => {
    const { unsent } = client(() => json({ senders: [{ email: 'a@b.co' }, 5, { providers: [null, { id: 3, priority: 'x', daily_limit: '7' }] }] }));
    const r = await unsent.senders();
    expect(r.defaultSender).toBeNull();
    expect(r.apiKey).toBeNull();
    expect(r.senders[0]).toEqual({ email: 'a@b.co', name: null, requiresProviderId: false, providers: [] });
    expect(r.senders[1]).toEqual({ email: '', name: null, requiresProviderId: false, providers: [] });
    expect(r.senders[2]!.providers[1]).toEqual({ id: '3', name: '', type: '', routingPolicy: 'priority', isDefault: false, priority: null, dailyLimit: 7, dailySentToday: null });
  });

  it('rejects a response that is not a senders object', async () => {
    for (const body of [json([]), json({ senders: 'x' }), new Response('<html>', { status: 200 })]) {
      const { unsent } = client(() => body.clone());
      await expect(unsent.senders()).rejects.toMatchObject({ code: 'invalid_response' });
    }
  });

  it('maps errors: 401 with a hint, 404 on servers without the endpoint', async () => {
    expect(await client(() => apiError(401, 'invalid_api_key')).unsent.senders().catch((e) => e)).toMatchObject({ status: 401, hint: expect.stringMatching(/apiKey/) });
    expect(await client(() => apiError(404, 'not_found')).unsent.senders().catch((e) => e)).toBeInstanceOf(UnsentNotFoundError);
  });

  it('accepts per-call options', async () => {
    const { unsent } = client(() => json(wire));
    await expect(unsent.senders({ timeoutMs: -1 })).rejects.toBeInstanceOf(UnsentValidationError);
  });
});
