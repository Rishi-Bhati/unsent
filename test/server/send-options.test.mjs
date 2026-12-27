import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adminLogin,
  apiRequest,
  clearProviderRequests,
  clearSinkMails,
  createProvider,
  deleteProvider,
  getEnv,
  readProviderRequests,
  readSinkMails,
  signedSend,
  waitForEmailStatus,
} from './helpers.mjs';

const VALID_HEADERS = {
  'List-Unsubscribe': '<https://example.com/u/abc>, <mailto:unsub@example.com?subject=abc>',
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  'List-Id': 'Example News <news.example.com>',
};

const LOWERCASE_HEADERS = {
  'list-unsubscribe': VALID_HEADERS['List-Unsubscribe'],
  'list-unsubscribe-post': VALID_HEADERS['List-Unsubscribe-Post'],
  'list-id': VALID_HEADERS['List-Id'],
};

function assertNoRawInternalColumns(email) {
  assert.equal('headers_json' in email, false, 'headers_json must not leak');
  assert.equal('metadata_json' in email, false, 'metadata_json must not leak');
  assert.equal('priority_rank' in email, false, 'priority_rank must not leak');
}

function getRawHeaderValue(raw, name) {
  const re = new RegExp(`^${name}:\\s*(.+)$`, 'im');
  const m = re.exec(raw);
  return m ? m[1].trim() : null;
}

test('U1: reply_to and all allowed headers reach every provider type (resend, sendgrid, mailgun, postmark, D1 smtp, env smtp)', async () => {
  const token = await adminLogin();
  const env = getEnv();
  const runId = Date.now();
  const createdIds = [];

  const providers = [
    {
      id: `u1_resend_${runId}`,
      name: 'U1 Resend',
      type: 'resend',
      from_email: `u1-resend-${runId}@e2e.test`,
      credentials: { api_key: 're_u1_key' },
      routing_policy: 'direct_only',
    },
    {
      id: `u1_sendgrid_${runId}`,
      name: 'U1 SendGrid',
      type: 'sendgrid',
      from_email: `u1-sendgrid-${runId}@e2e.test`,
      credentials: { api_key: 'sg_u1_key' },
      routing_policy: 'direct_only',
    },
    {
      id: `u1_mailgun_${runId}`,
      name: 'U1 Mailgun',
      type: 'mailgun',
      from_email: `u1-mailgun-${runId}@e2e.test`,
      credentials: { api_key: 'mg_u1_key', domain: 'mg.e2e.test' },
      routing_policy: 'direct_only',
    },
    {
      id: `u1_postmark_${runId}`,
      name: 'U1 Postmark',
      type: 'postmark',
      from_email: `u1-postmark-${runId}@e2e.test`,
      credentials: { server_token: 'pm_u1_token' },
      routing_policy: 'direct_only',
    },
    {
      id: `u1_smtp_${runId}`,
      name: 'U1 D1 SMTP',
      type: 'smtp',
      from_email: `u1-smtp-${runId}@e2e.test`,
      credentials: {
        host: '127.0.0.1',
        port: env.sinkPort,
        secure: false,
        starttls: false,
        username: 'u',
        password: 'p',
      },
      routing_policy: 'direct_only',
    },
  ];

  try {
    for (const p of providers) {
      await createProvider(token, p);
      createdIds.push(p.id);
    }

    clearProviderRequests();
    clearSinkMails();

    // 1. Resend (also test lowercase header names -> canonical casing)
    const resendTag = `u1-resend-${runId}`;
    const resendSend = await signedSend({
      to: [`rcpt-${resendTag}@example.com`],
      subject: `Subject ${resendTag}`,
      html: `<p>${resendTag}</p>`,
      provider_id: providers[0].id,
      reply_to: '  support@example.com  ',
      headers: LOWERCASE_HEADERS,
    });
    assert.equal(resendSend.status, 202, resendSend.rawText);
    const resendEmail = await waitForEmailStatus(resendSend.data.id, ['sent']);
    assert.equal(resendEmail.status, 'sent');
    assert.equal(resendEmail.reply_to, 'support@example.com');
    assert.deepEqual(resendEmail.headers, VALID_HEADERS);
    assert.equal(resendEmail.priority, 'normal');
    assert.deepEqual(resendEmail.metadata, {});
    assertNoRawInternalColumns(resendEmail);

    const resendReq = readProviderRequests().find((r) => r.provider === 'resend' && r.json?.subject === `Subject ${resendTag}`);
    assert.ok(resendReq, 'resend request recorded');
    assert.equal(resendReq.json.reply_to, 'support@example.com');
    assert.deepEqual(resendReq.json.headers, VALID_HEADERS);

    // 2. SendGrid
    const sgTag = `u1-sg-${runId}`;
    const sgSend = await signedSend({
      to: [`rcpt-${sgTag}@example.com`],
      subject: `Subject ${sgTag}`,
      html: `<p>${sgTag}</p>`,
      provider_id: providers[1].id,
      reply_to: 'support@example.com',
      headers: VALID_HEADERS,
    });
    assert.equal(sgSend.status, 202, sgSend.rawText);
    await waitForEmailStatus(sgSend.data.id, ['sent']);

    const sgReq = readProviderRequests().find((r) => r.provider === 'sendgrid' && r.json?.subject === `Subject ${sgTag}`);
    assert.ok(sgReq, 'sendgrid request recorded');
    assert.deepEqual(sgReq.json.reply_to, { email: 'support@example.com' });
    assert.deepEqual(sgReq.json.headers, VALID_HEADERS);

    // 3. Mailgun
    const mgTag = `u1-mg-${runId}`;
    const mgSend = await signedSend({
      to: [`rcpt-${mgTag}@example.com`],
      subject: `Subject ${mgTag}`,
      html: `<p>${mgTag}</p>`,
      provider_id: providers[2].id,
      reply_to: 'support@example.com',
      headers: VALID_HEADERS,
    });
    assert.equal(mgSend.status, 202, mgSend.rawText);
    await waitForEmailStatus(mgSend.data.id, ['sent']);

    const mgReq = readProviderRequests().find((r) => r.provider === 'mailgun' && r.form?.subject === `Subject ${mgTag}`);
    assert.ok(mgReq, 'mailgun request recorded');
    assert.equal(mgReq.form['h:Reply-To'], 'support@example.com');
    assert.equal(mgReq.form['h:List-Unsubscribe'], VALID_HEADERS['List-Unsubscribe']);
    assert.equal(mgReq.form['h:List-Unsubscribe-Post'], VALID_HEADERS['List-Unsubscribe-Post']);
    assert.equal(mgReq.form['h:List-Id'], VALID_HEADERS['List-Id']);

    // 4. Postmark
    const pmTag = `u1-pm-${runId}`;
    const pmSend = await signedSend({
      to: [`rcpt-${pmTag}@example.com`],
      subject: `Subject ${pmTag}`,
      html: `<p>${pmTag}</p>`,
      provider_id: providers[3].id,
      reply_to: 'support@example.com',
      headers: VALID_HEADERS,
    });
    assert.equal(pmSend.status, 202, pmSend.rawText);
    await waitForEmailStatus(pmSend.data.id, ['sent']);

    const pmReq = readProviderRequests().find((r) => r.provider === 'postmark' && r.json?.Subject === `Subject ${pmTag}`);
    assert.ok(pmReq, 'postmark request recorded');
    assert.equal(pmReq.json.ReplyTo, 'support@example.com');
    assert.deepEqual(
      pmReq.json.Headers,
      Object.entries(VALID_HEADERS)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([Name, Value]) => ({ Name, Value }))
    );

    // 5. D1 SMTP provider
    const d1SmtpTag = `u1-d1smtp-${runId}`;
    const d1SmtpSend = await signedSend({
      to: [`rcpt-${d1SmtpTag}@example.com`],
      subject: `Subject ${d1SmtpTag}`,
      html: `<p>${d1SmtpTag}</p>`,
      provider_id: providers[4].id,
      reply_to: 'support@example.com',
      headers: VALID_HEADERS,
    });
    assert.equal(d1SmtpSend.status, 202, d1SmtpSend.rawText);
    await waitForEmailStatus(d1SmtpSend.data.id, ['sent']);

    const d1SmtpMail = readSinkMails().find((m) => (m.raw || '').includes(d1SmtpTag));
    assert.ok(d1SmtpMail, 'D1 SMTP message received by sink');
    assert.equal(getRawHeaderValue(d1SmtpMail.raw, 'Reply-To'), 'support@example.com');
    assert.equal(getRawHeaderValue(d1SmtpMail.raw, 'List-Unsubscribe'), VALID_HEADERS['List-Unsubscribe']);
    assert.equal(getRawHeaderValue(d1SmtpMail.raw, 'List-Unsubscribe-Post'), VALID_HEADERS['List-Unsubscribe-Post']);
    assert.equal(getRawHeaderValue(d1SmtpMail.raw, 'List-Id'), VALID_HEADERS['List-Id']);

    // Delete D1 providers before testing the env SMTP fallback
    while (createdIds.length > 0) {
      await deleteProvider(token, createdIds.pop());
    }

    // 6. Env SMTP fallback
    const envSmtpTag = `u1-envsmtp-${runId}`;
    const envSmtpSend = await signedSend({
      to: [`rcpt-${envSmtpTag}@example.com`],
      subject: `Subject ${envSmtpTag}`,
      html: `<p>${envSmtpTag}</p>`,
      from: env.from,
      reply_to: 'support@example.com',
      headers: VALID_HEADERS,
    });
    assert.equal(envSmtpSend.status, 202, envSmtpSend.rawText);
    await waitForEmailStatus(envSmtpSend.data.id, ['sent']);

    const envSmtpMail = readSinkMails().find((m) => (m.raw || '').includes(envSmtpTag));
    assert.ok(envSmtpMail, 'env SMTP message received by sink');
    assert.equal(getRawHeaderValue(envSmtpMail.raw, 'Reply-To'), 'support@example.com');
    assert.equal(getRawHeaderValue(envSmtpMail.raw, 'List-Unsubscribe'), VALID_HEADERS['List-Unsubscribe']);
    assert.equal(getRawHeaderValue(envSmtpMail.raw, 'List-Unsubscribe-Post'), VALID_HEADERS['List-Unsubscribe-Post']);
    assert.equal(getRawHeaderValue(envSmtpMail.raw, 'List-Id'), VALID_HEADERS['List-Id']);

    // Verify list endpoint also formats fields cleanly and hides internal columns
    const listRes = await apiRequest('GET', `/api/emails?q=${encodeURIComponent(resendTag)}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.emails.length, 1);
    const listed = listRes.data.emails[0];
    assert.equal(listed.reply_to, 'support@example.com');
    assert.deepEqual(listed.headers, VALID_HEADERS);
    assert.equal(listed.priority, 'normal');
    assert.deepEqual(listed.metadata, {});
    assertNoRawInternalColumns(listed);
  } finally {
    for (const id of createdIds) {
      await deleteProvider(token, id);
    }
  }
});

test('U1: validation errors for reply_to and headers', async () => {
  const base = {
    to: ['user@example.com'],
    subject: 'Validation test',
    html: '<p>hi</p>',
    from: getEnv().from,
  };

  // Disallowed header name
  const disallowed = await signedSend({ ...base, headers: { 'X-Custom': 'val' } });
  assert.equal(disallowed.status, 400);
  assert.equal(disallowed.data.code, 'header_not_allowed');
  assert.equal(disallowed.data.field, 'headers.X-Custom');

  // Duplicate header differing only in case
  const dupCase = await signedSend({
    ...base,
    headers: { 'List-Id': 'A <a.example.com>', 'list-id': 'B <b.example.com>' },
  });
  assert.equal(dupCase.status, 400);
  assert.equal(dupCase.data.code, 'invalid_headers');

  // Non-object headers
  const arrHeaders = await signedSend({ ...base, headers: ['List-Id'] });
  assert.equal(arrHeaders.status, 400);
  assert.equal(arrHeaders.data.code, 'invalid_headers');

  // CRLF in reply_to (middle and trailing)
  for (const badReply of [
    'support@example.com\r\nBcc: evil@example.com',
    'support@example.com\r\n',
    'a@example.com, b@example.com',
    ['support@example.com'],
    { email: 'support@example.com' },
  ]) {
    const res = await signedSend({ ...base, reply_to: badReply });
    assert.equal(res.status, 400, `expected 400 for reply_to=${JSON.stringify(badReply)}`);
    assert.equal(res.data.code, 'invalid_reply_to');
  }

  // CRLF in header value
  const crlfHeader = await signedSend({
    ...base,
    headers: { 'List-Id': 'News <news.example.com>\r\nX-Injected: 1' },
  });
  assert.equal(crlfHeader.status, 400);
  assert.equal(crlfHeader.data.code, 'invalid_header_value');
  assert.equal(crlfHeader.data.field, 'headers.List-Id');

  // List-Unsubscribe-Post rules
  const postAlone = await signedSend({
    ...base,
    headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  });
  assert.equal(postAlone.status, 400);
  assert.equal(postAlone.data.code, 'invalid_header_value');

  const postWithMailtoOnly = await signedSend({
    ...base,
    headers: {
      'List-Unsubscribe': '<mailto:unsub@example.com>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  assert.equal(postWithMailtoOnly.status, 400);
  assert.equal(postWithMailtoOnly.data.code, 'invalid_header_value');

  const postWrongVal = await signedSend({
    ...base,
    headers: {
      'List-Unsubscribe': '<https://example.com/u/1>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=Two-Click',
    },
  });
  assert.equal(postWrongVal.status, 400);
  assert.equal(postWrongVal.data.code, 'invalid_header_value');

  // Invalid List-Id
  const badListId = await signedSend({
    ...base,
    headers: { 'List-Id': 'Just text without angle brackets' },
  });
  assert.equal(badListId.status, 400);
  assert.equal(badListId.data.code, 'invalid_header_value');
});

test('U3: priority validation, status queued_by_priority, and high priority preempts bulk backlog', async () => {
  const token = await adminLogin();
  const base = {
    to: ['prio@example.com'],
    subject: 'Priority test',
    html: '<p>prio</p>',
    from: getEnv().from,
  };

  // Invalid priority -> 400 invalid_priority
  for (const bad of ['urgent', 'HIGH', '', 123]) {
    const res = await signedSend({ ...base, priority: bad });
    assert.equal(res.status, 400);
    assert.equal(res.data.code, 'invalid_priority');
  }

  // Invalid priority filter -> 400 validation_error
  const badFilter = await apiRequest('GET', '/api/emails?priority=urgent');
  assert.equal(badFilter.status, 400);
  assert.equal(badFilter.data.code, 'validation_error');

  // Status includes queued_by_priority
  const statusRes = await apiRequest('GET', '/api/status');
  assert.equal(statusRes.status, 200);
  assert.equal(typeof statusRes.data.queued_by_priority?.high, 'number');
  assert.equal(typeof statusRes.data.queued_by_priority?.normal, 'number');
  assert.equal(typeof statusRes.data.queued_by_priority?.bulk, 'number');

  // Preemption test: queue 20 bulk emails with slow fake provider (delay:450), then 1 high email
  const runId = Date.now();
  const providerId = `u3_slow_resend_${runId}`;
  await createProvider(token, {
    id: providerId,
    name: 'U3 Slow Resend',
    type: 'resend',
    from_email: `u3-slow-${runId}@e2e.test`,
    credentials: { api_key: 'delay:450' },
    routing_policy: 'direct_only',
  });

  try {
    clearProviderRequests();
    const bulkCount = 20;
    const bulkIds = [];

    // Send 1 bulk email first so a queue worker claims it (status='sending'), preventing a
    // thundering herd of 20 simultaneous processQueue() calls from all seeing activeCount=0.
    const firstBulk = await signedSend({
      to: ['bulk-0@example.com'],
      subject: `U3-${runId}-bulk-0`,
      html: '<p>bulk 0</p>',
      provider_id: providerId,
      priority: 'bulk',
    });
    assert.equal(firstBulk.status, 202, firstBulk.rawText);
    bulkIds.push(firstBulk.data.id);
    await new Promise((r) => setTimeout(r, 80));

    // Queue the remaining 19 bulk emails rapidly so a real backlog builds in D1
    for (let i = 1; i < bulkCount; i++) {
      const r = await signedSend({
        to: [`bulk-${i}@example.com`],
        subject: `U3-${runId}-bulk-${i}`,
        html: `<p>bulk ${i}</p>`,
        provider_id: providerId,
        priority: 'bulk',
      });
      assert.equal(r.status, 202, r.rawText);
      bulkIds.push(r.data.id);
    }

    // Queue a high-priority email right after the bulk backlog
    const highSubject = `U3-${runId}-HIGH`;
    const highRes = await signedSend({
      to: ['vip@example.com'],
      subject: highSubject,
      html: '<p>urgent!</p>',
      provider_id: providerId,
      priority: 'high',
    });
    assert.equal(highRes.status, 202, highRes.rawText);

    // Wait for high email and all bulk emails to complete
    const highEmail = await waitForEmailStatus(highRes.data.id, ['sent'], 30000);
    assert.equal(highEmail.status, 'sent');
    assert.equal(highEmail.priority, 'high');

    for (const id of bulkIds) {
      const b = await waitForEmailStatus(id, ['sent'], 30000);
      assert.equal(b.status, 'sent');
    }

    // Inspect delivery order recorded by the fake provider
    const delivered = readProviderRequests().filter(
      (r) => r.provider === 'resend' && typeof r.json?.subject === 'string' && r.json.subject.startsWith(`U3-${runId}-`)
    );
    assert.equal(delivered.length, bulkCount + 1);
    const highIdx = delivered.findIndex((r) => r.json.subject === highSubject);
    assert.ok(highIdx >= 0, 'high priority email was delivered');
    // At most a few bulk emails were already in-flight when high was queued; high must jump ahead of the remaining backlog.
    assert.ok(
      highIdx < bulkCount - 5,
      `expected high-priority email to jump ahead of bulk backlog, but it was delivered at index ${highIdx} of ${delivered.length}`
    );

    // Filter by priority=high finds the high email
    const highList = await apiRequest('GET', `/api/emails?priority=high&q=${encodeURIComponent(`U3-${runId}`)}`);
    assert.equal(highList.status, 200);
    assert.equal(highList.data.emails.length, 1);
    assert.equal(highList.data.emails[0].id, highRes.data.id);
  } finally {
    await deleteProvider(token, providerId);
  }
});

test('U5: metadata validation, filtering (single + AND), and idempotency compatibility/conflicts', async () => {
  const runId = Date.now();
  const base = {
    to: ['meta@example.com'],
    subject: `Meta ${runId}`,
    html: '<p>meta</p>',
    from: getEnv().from,
  };

  // Validation errors -> 400 invalid_metadata
  const tooManyKeys = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, 'v']));
  const tooBigMeta = Object.fromEntries(Array.from({ length: 18 }, (_, i) => [`key_${i}`, 'x'.repeat(250)]));
  for (const badMeta of [
    ['not', 'an', 'object'],
    'string',
    tooManyKeys,
    { 'bad key!': 'v' },
    { '': 'v' },
    { ['a'.repeat(41)]: 'v' },
    { k: 123 },
    { k: 'v'.repeat(257) },
    { k: 'line1\nline2' },
    tooBigMeta,
  ]) {
    const res = await signedSend({ ...base, metadata: badMeta });
    assert.equal(res.status, 400, `expected 400 for bad metadata`);
    assert.equal(res.data.code, 'invalid_metadata');
  }

  // Bad filter key & too many filters -> 400 validation_error
  const badFilterKey = await apiRequest('GET', '/api/emails?metadata.bad$key=1');
  assert.equal(badFilterKey.status, 400);
  assert.equal(badFilterKey.data.code, 'validation_error');

  const tooManyFilters = await apiRequest(
    'GET',
    '/api/emails?metadata.a=1&metadata.b=2&metadata.c=3&metadata.d=4&metadata.e=5&metadata.f=6'
  );
  assert.equal(tooManyFilters.status, 400);
  assert.equal(tooManyFilters.data.code, 'validation_error');

  // Queue three emails with distinct metadata
  const pAcme = `acme-${runId}`;
  const pBeta = `beta-${runId}`;
  const e1 = await signedSend({
    ...base,
    subject: `Meta1 ${runId}`,
    metadata: { project: pAcme, category: 'confirm', 'app.env': 'prod' },
  });
  const e2 = await signedSend({
    ...base,
    subject: `Meta2 ${runId}`,
    metadata: { project: pAcme, category: 'digest' },
  });
  const e3 = await signedSend({
    ...base,
    subject: `Meta3 ${runId}`,
    metadata: { project: pBeta, category: 'confirm' },
  });
  assert.equal(e1.status, 202);
  assert.equal(e2.status, 202);
  assert.equal(e3.status, 202);

  // Single metadata filter: project=pAcme -> e1 & e2
  const byProject = await apiRequest('GET', `/api/emails?metadata.project=${encodeURIComponent(pAcme)}`);
  assert.equal(byProject.status, 200);
  const projectIds = byProject.data.emails.map((e) => e.id).sort((a, b) => a - b);
  assert.deepEqual(projectIds, [e1.data.id, e2.data.id].sort((a, b) => a - b));

  // Case-sensitive: uppercase should not match
  const wrongCase = await apiRequest('GET', `/api/emails?metadata.project=${encodeURIComponent(pAcme.toUpperCase())}`);
  assert.equal(wrongCase.status, 200);
  assert.equal(wrongCase.data.emails.length, 0);

  // AND of two filters (including dotted key): project=pAcme & category=confirm -> only e1
  const byBoth = await apiRequest(
    'GET',
    `/api/emails?metadata.project=${encodeURIComponent(pAcme)}&metadata.category=confirm&metadata.app.env=prod`
  );
  assert.equal(byBoth.status, 200);
  assert.equal(byBoth.data.emails.length, 1);
  assert.equal(byBoth.data.emails[0].id, e1.data.id);
  assert.deepEqual(byBoth.data.emails[0].metadata, { 'app.env': 'prod', category: 'confirm', project: pAcme });

  // Idempotency: old-style request replays cleanly
  const oldKey = `idem-old-${runId}`;
  const oldReq = {
    to: ['idem@example.com'],
    subject: `Idem old ${runId}`,
    html: '<p>same</p>',
    from: getEnv().from,
    idempotency_key: oldKey,
  };
  const firstOld = await signedSend(oldReq);
  assert.equal(firstOld.status, 202);
  assert.equal(firstOld.data.idempotent_replay, false);

  const replayOld = await signedSend(oldReq);
  assert.equal(replayOld.status, 200);
  assert.equal(replayOld.data.idempotent_replay, true);
  assert.equal(replayOld.headers.get('idempotent-replayed'), 'true');
  assert.equal(replayOld.data.id, firstOld.data.id);

  // Same key + adding metadata -> 409 idempotency_key_conflict
  const conflictWithMeta = await signedSend({ ...oldReq, metadata: { project: 'acme' } });
  assert.equal(conflictWithMeta.status, 409);
  assert.equal(conflictWithMeta.data.code, 'idempotency_key_conflict');

  // Key with metadata: same metadata (different key order) replays; different metadata -> 409
  const metaKey = `idem-meta-${runId}`;
  const metaReq1 = {
    to: ['idem@example.com'],
    subject: `Idem meta ${runId}`,
    html: '<p>meta</p>',
    from: getEnv().from,
    idempotency_key: metaKey,
    metadata: { b: '2', a: '1' },
  };
  const m1 = await signedSend(metaReq1);
  assert.equal(m1.status, 202);

  const mReplay = await signedSend({ ...metaReq1, metadata: { a: '1', b: '2' } });
  assert.equal(mReplay.status, 200);
  assert.equal(mReplay.data.idempotent_replay, true);
  assert.equal(mReplay.data.id, m1.data.id);

  const mConflict = await signedSend({ ...metaReq1, metadata: { a: '1', b: '999' } });
  assert.equal(mConflict.status, 409);
  assert.equal(mConflict.data.code, 'idempotency_key_conflict');
});

test('expires_in_seconds: validation, and part of the idempotency check only if given', async () => {
  const runId = Date.now();
  const base = { to: ['limit@example.com'], subject: `Limit ${runId}`, html: '<p>x</p>', from: getEnv().from };
  for (const bad of [0, 59, 86401, 60.5, -60, '60', true, [60], {}]) {
    const res = await signedSend({ ...base, expires_in_seconds: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.data.code, 'invalid_expires_in_seconds');
    assert.equal(res.data.field, 'expires_in_seconds');
  }
  const plain = { ...base, idempotency_key: `limit-a-${runId}` };
  assert.equal((await signedSend(plain)).status, 202);
  assert.equal((await signedSend({ ...plain, expires_in_seconds: null })).status, 200, 'null means not given');
  assert.equal((await signedSend({ ...plain, expires_in_seconds: 60 })).status, 409);

  const limited = { ...base, idempotency_key: `limit-b-${runId}`, expires_in_seconds: 86400 };
  const first = await signedSend(limited);
  assert.equal(first.status, 202);
  assert.equal((await signedSend(limited)).data.id, first.data.id);
  assert.equal((await signedSend({ ...limited, expires_in_seconds: 3600 })).status, 409);

  const { data: { email } } = await apiRequest('GET', `/api/emails/${first.data.id}`);
  assert.ok(Math.abs(email.expires_at - email.created_at - 86400_000) < 1000);
});
