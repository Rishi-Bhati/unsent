// The log view of the dashboard: labels of failed and waiting emails, and the "Send again" button.
// Runs the functions of the served page with stand-ins for the page around them.
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getEnv } from './helpers.mjs';

describe('dashboard: failed and waiting emails', () => {
  let html;
  let js;

  before(async () => {
    html = await (await fetch(`${getEnv().baseUrl}/`)).text();
    js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  });

  /** Some functions of the page. `world` holds what they use from the rest of it. */
  function pick(names, world = {}) {
    const code = names.map((name) => {
      const found = new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, 'm').exec(js);
      assert.ok(found, `the page has a function ${name}`);
      return found[0];
    });
    const all = { esc: String, escWrap: String, fmt: (ms) => `<${ms}>`, ...world };
    if (!all.loadErrorToast && typeof all.toast === 'function') all.loadErrorToast = (m) => all.toast(m, false);
    return new Function(...Object.keys(all), `${code.join('\n')}\nreturn { ${names.join(', ')} };`)(...Object.values(all));
  }

  test('the page is valid JavaScript and no longer speaks of 3 tries', () => {
    new Function(js);
    assert.doesNotMatch(html, /up to 3 times|\/ 3</);
  });

  /** Everything the opened mail is made of. */
  const PANEL_FUNCTIONS = ['num', 'mailState', 'keyLabel', 'stepTime', 'stepHtml', 'mailSteps', 'sizeText', 'spanText', 'sendAgainHtml', 'metaChips', 'mailHtml', 'mailDetails'];
  const maxTries = () => Number(/^const MAX_TRIES = (\d+);/m.exec(js)[1]);
  const panel = (world = {}) => pick(PANEL_FUNCTIONS, {
    ICONS: { queued: '', sending: '', sent: '', failed: '' }, icon: () => '', MAX_TRIES: maxTries(), apiKeysCache: [], EMAIL_PREVIEW_SANDBOX: '',
    buildEmailPreviewSrcdoc: () => '', ...world,
  });
  const plain = (markup) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

  test('labels', () => {
    const { mailState, mailSteps } = panel();
    const cases = [
      [{ status: 'queued', attempts: 0 }, 'Queued'],
      [{ status: 'queued', attempts: 4, next_try_at: 77 }, 'Waiting for next try', '<77>'],
      [{ status: 'sending', attempts: 0 }, 'Sending'],
      [{ status: 'sending', attempts: 3, next_try_at: 78 }, 'Waiting for confirmation', '<78>'],
      [{ status: 'sent', attempts: 1 }, 'Sent'],
      [{ status: 'failed', attempts: 3, delivery_uncertain: false }, 'Failed'],
      [{ status: 'failed', attempts: 3, delivery_uncertain: true }, 'Delivery uncertain'],
    ];
    for (const [email, label, time] of cases) {
      assert.equal(mailState(email).label, label);
      const steps = mailSteps(email);
      assert.equal(/Waiting for (next try|confirmation)/.test(steps), !!time, steps);
      if (time) assert.ok(steps.includes(`<b class="wrap">${label}</b><time title="${time}">`), steps);
    }
  });

  test('the steps of a mail say only what is known about it', async () => {
    const retry = await readFile(new URL('../../src/retry.ts', import.meta.url), 'utf8');
    assert.equal(maxTries(), Number(/const MAX_TRIES = (\d+)/.exec(retry)[1]), 'the page and the server agree on the number of tries');

    const { mailSteps } = panel({ apiKeysCache: [{ id: 'k1', label: 'Website' }] });
    const steps = (email) => plain(mailSteps({ created_at: 1, ...email }));
    assert.match(steps({ status: 'queued', attempts: 0, api_key_id: 'k1' }), /^Received from Website .*Waiting for its turn/);
    assert.match(steps({ status: 'queued', attempts: 0, api_key_id: 'root' }), /^Received from Main key/);
    assert.match(steps({ status: 'queued', attempts: 4, error: 'busy', next_try_at: 9 }), /The last try failed The answer: busy Waiting for next try .*Try 5 of at most 10/);
    assert.match(steps({ status: 'sent', attempts: 0, provider_used: 'One' }), /One accepted it/);
    assert.doesNotMatch(steps({ status: 'sent', attempts: 0, provider_used: 'One' }), /Delivered|first try/);
    assert.match(steps({ status: 'failed', attempts: 10, error: 'refused' }), /Stopped after 10 tries .*refused/);
    // The server stores at least 3 for every final failure.
    assert.match(steps({ status: 'failed', attempts: 3, error: 'refused' }), /Stopped trying .*refused/);
    assert.match(steps({ status: 'failed', attempts: 3, delivery_uncertain: true }), /it may have arrived/);
    assert.match(steps({ status: 'failed', attempts: 4, expires_at: 5, updated_at: 6 }), /Its time limit ran out/);

    const { renderEventTimeline } = pick(['stepTime', 'stepHtml', 'renderEventTimeline'], { icon: () => '' });
    const events = plain(renderEventTimeline([
      { type: 'email.bounced', kind: 'permanent', reason: 'no such user', occurred_at: 9 },
      { type: 'email.delivered', recipient: 'a@example.com', occurred_at: 5 },
    ], 'sent'));
    assert.match(events, /^Delivered .*a@example\.com.*Bounced back .*permanent, no such user/);
    assert.match(renderEventTimeline([], 'sent'), /No news from the provider yet/);
    assert.equal(renderEventTimeline([], 'failed'), '');
  });

  test('"Send again" is offered for finally failed emails only', () => {
    const { mailHtml } = panel();
    const has = (email) => mailHtml({ id: 5, error: 'x', ...email }).includes("sendEmailAgain('5',this)");
    assert.equal(has({ status: 'failed', attempts: 3 }), true);
    assert.equal(has({ status: 'failed', attempts: 3, error: null }), true);
    assert.equal(has({ status: 'failed', attempts: 2 }), false);
    assert.equal(has({ status: 'failed', attempts: 3, expires_at: Date.now() - 1 }), false, 'past its time limit');
    assert.equal(has({ status: 'failed', attempts: 3, expires_at: Date.now() + 60000 }), true);
    for (const status of ['queued', 'sending', 'sent']) assert.equal(has({ status, attempts: 5 }), false, status);
    assert.doesNotMatch(mailHtml({ id: 5, status: 'sent', attempts: 0 }), /The answer|Stopped/);
  });

  /** Pick functions and optional const objects from the page. Missing optional items are omitted so tests also run on older commits. */
  function pickWithHelpers(names, world = {}) {
    const picked = [];
    const optionalFns = ['isConfirmedChange', 'unconfirmedResult', 'failureText'];
    for (const name of [...optionalFns, ...names]) {
      const found = new RegExp(`^(?:async )?function ${name}\\([\\s\\S]*?^}`, 'm').exec(js);
      if (found) picked.push([name, found[0]]);
      else if (names.includes(name)) assert.ok(found, `the page has a function ${name}`);
    }
    const textConst = /^const UNCONFIRMED_TEXT = \{[\s\S]*?^};/m.exec(js);
    const constCode = textConst ? [textConst[0]] : [];
    const all = { esc: String, escWrap: String, fmt: (ms) => `<${ms}>`, ...world };
    if (!all.loadErrorToast) all.loadErrorToast = (m) => all.toast(m, false);
    const retNames = picked.map(([n]) => n);
    return new Function(
      ...Object.keys(all),
      `${constCode.join('\n')}\n${picked.map(([, c]) => c).join('\n')}\nreturn { ${retNames.join(', ')} };`,
    )(...Object.values(all));
  }

  function response(status, body, contentType = 'application/json') {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? contentType : null) },
      json: async () => JSON.parse(raw),
      text: async () => raw,
    };
  }

  function makeApi(fetchImpl, world = {}) {
    const storage = new Map(Object.entries(world.session || { unsent_session_token: 'tok', unsent_admin_user: 'admin' }));
    const overlay = { style: { display: 'none' } };
    const authErr = { textContent: '', style: { display: 'none' } };
    const events = [];
    const { api } = pickWithHelpers(['api'], {
      fetch: fetchImpl,
      sessionStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        removeItem: (k) => storage.delete(k),
        setItem: (k, v) => storage.set(k, v),
      },
      hideToast: () => events.push('hideToast'),
      document: {
        getElementById: (id) => (id === 'auth-overlay' ? overlay : id === 'auth-err' ? authErr : null),
      },
    });
    return { api, storage, overlay, authErr, events };
  }

  /** Click the button; the server gives `answers` in turn, the user `confirms` or not. */
  function clicking(answers, confirms) {
    const calls = [];
    const toasts = [];
    const questions = [];
    const { sendEmailAgain } = pickWithHelpers(['sendEmailAgain'], {
      logEmailCache: { 5: { id: 5, updated_at: 1234 } },
      sendAgainRunning: {},
      setBtnBusy: () => {},
      api: async (path, opts) => { calls.push([path, opts.method, opts.body]); return answers.shift(); },
      showConfirmModal: async (question) => { questions.push(question); return confirms; },
      toast: (text, ok) => toasts.push([text, ok !== false]),
      errText: (r) => r.error,
      fetchLogs: async () => {},
      fetchDash: async () => {},
      document: { getElementById: () => ({ classList: { contains: () => true } }) },
    });
    return { calls, toasts, questions, click: () => sendEmailAgain('5') };
  }
  const path = '/api/emails/5/send-again';
  const accepted = { success: true };
  const unsure = { error: 'may have been delivered', code: 'delivery_uncertain' };

  test('a double click asks once', async () => {
    const page = clicking([accepted, accepted], true);
    await Promise.all([page.click(), page.click()]);
    assert.deepEqual(page.calls, [[path, 'POST', { updated_at: 1234 }]]);
    assert.equal(page.questions.length, 0);
    assert.equal(page.toasts[0][1], true);
  });

  test('uncertain: a warning first, and only a yes sends', async () => {
    const no = clicking([unsure], false);
    await no.click();
    assert.equal(no.calls.length, 1);
    assert.match(no.questions[0].message, /a second time/);

    const yes = clicking([unsure, accepted], true);
    await yes.click();
    assert.deepEqual(yes.calls.map((c) => c[2]), [{ updated_at: 1234 }, { updated_at: 1234, confirm_uncertain: true }]);
  });

  test('a refusal is shown', async () => {
    const page = clicking([{ error: 'changed', code: 'email_changed' }], true);
    await page.click();
    assert.deepEqual(page.toasts, [['changed', false]]);
  });

  test('signing in loads the open Integrations view', async () => {
    const signIn = async (activeView) => {
      const called = [];
      const els = {
        'auth-err': { style: {}, textContent: '' },
        'btn-signin': { textContent: 'Sign In', disabled: false },
        'login-username': { value: 'admin' },
        'login-password': { value: 'secret' },
        'auth-overlay': { style: { display: '' } },
        'qr-base': { innerHTML: '' },
        'qr-auth': { textContent: '' },
        'v-int': { classList: { contains: (c) => c === 'active' && activeView === 'v-int' } },
        'v-logs': { classList: { contains: (c) => c === 'active' && activeView === 'v-logs' } },
      };
      const { doAuth } = pick(['doAuth', 'fetchIntegrations'], {
        document: { getElementById: (id) => els[id] },
        window: { location: { origin: 'https://unsent.example.com' } },
        sessionStorage: { setItem: () => {} },
        fetch: async () => ({ ok: true, json: async () => ({ token: 'tok', username: 'admin' }) }),
        fetchDash: () => called.push('dash'),
        fetchProviders: () => called.push('providers'),
        fetchKeys: () => called.push('keys'),
        fetchApiKeys: (_btn, quiet) => called.push(quiet ? 'apiKeys:quiet' : 'apiKeys'),
        fetchWebhooks: () => called.push('webhooks'),
        fetchInbound: () => called.push('inbound'),
        fetchLogs: () => called.push('logs'),
      });
      await doAuth();
      return called;
    };

    const onInt = await signIn('v-int');
    for (const name of ['dash', 'providers', 'keys', 'apiKeys', 'webhooks', 'inbound']) {
      assert.ok(onInt.includes(name), `expected ${name} to be called, got ${onInt.join(', ')}`);
    }

    const onDash = await signIn('v-dash');
    for (const name of ['dash', 'providers', 'keys', 'apiKeys:quiet']) {
      assert.ok(onDash.includes(name), `expected ${name} to be called, got ${onDash.join(', ')}`);
    }
    assert.ok(!onDash.includes('webhooks'), onDash.join(', '));
    assert.ok(!onDash.includes('inbound'), onDash.join(', '));
    assert.ok(!onDash.includes('logs'), 'Emails load when that view opens');
    assert.ok((await signIn('v-logs')).includes('logs'));
  });

  test('a failed webhook load replaces Loading…', async () => {
    const load = async (webhooksLoaded, apiImpl) => {
      const body = { innerHTML: '<tr><td colspan="6"><div class="empty-state">Loading…</div></td></tr>' };
      const toasts = [];
      const { fetchWebhooks } = pick(['fetchWebhooks', 'webhooksLoadFailed', 'failedHtml'], {
        webhooksLoaded,
        webhooksFetchSeq: 0,
        webhooksCache: [],
        setBtnBusy: () => {},
        setWebhooksSupported: () => {},
        renderWebhooks: () => {},
        renderInbound: () => {},
        api: apiImpl,
        errText: (r) => r.error,
        esc: (text) => `<escaped>${text}</escaped>`,
        escWrap: (text) => `<escaped>${text}</escaped>`,
        toast: (text, ok) => toasts.push([text, ok !== false]),
        document: { getElementById: (id) => (id === 'wh-body' ? body : null) },
      });
      await fetchWebhooks();
      return { html: body.innerHTML, toasts };
    };

    const apiErr = await load(false, async () => ({ error: 'boom', _status: 500 }));
    assert.ok(!apiErr.html.includes('Loading…'), apiErr.html);
    assert.match(apiErr.html, /Your webhooks didn't load.*The error: <escaped>boom<\/escaped>.*Try again/);
    assert.deepEqual(apiErr.toasts, []);

    const netErr = await load(false, async () => { throw new Error('offline'); });
    assert.ok(!netErr.html.includes('Loading…'), netErr.html);
    assert.match(netErr.html, /Your webhooks didn't load.*The error: <escaped>offline<\/escaped>.*Try again/);

    const refreshErr = await load(true, async () => ({ error: 'boom', _status: 500 }));
    assert.match(refreshErr.html, /Loading…/, 'keeps existing table content after a first load');
  });

  test('a non-JSON webhook response shows an error and keeps loaded rows', async () => {
    const make = (apiImpl) => {
      const body = { innerHTML: '<tr><td colspan="6"><div class="empty-state">Loading…</div></td></tr>' };
      const toasts = [];
      const fns = pick(['fetchWebhooks', 'webhooksLoadFailed', 'renderWebhooks', 'errText', 'failedHtml', 'whEventsText', 'whLastHtml', 'rowMenu'], {
        webhooksLoaded: false,
        webhooksFetchSeq: 0,
        webhooksCache: [],
        WEBHOOK_EVENTS: ['email.sent', 'email.failed', 'email.bounced', 'email.complained', 'email.delivered'],
        setBtnBusy: () => {},
        setWebhooksSupported: () => {},
        renderInbound: () => {},
        eventWord: (e) => e,
        keyLabel: (id) => id,
        agoText: () => 'just now',
        icon: () => '',
        api: apiImpl,
        esc: (text) => `<escaped>${text}</escaped>`,
        escWrap: (text) => `<escaped>${text}</escaped>`,
        toast: (text, ok) => toasts.push([text, ok !== false]),
        document: { getElementById: (id) => (id === 'wh-body' ? body : null) },
      });
      return { ...fns, body, toasts };
    };

    const html502 = { _status: 502, _text: '<html>502 Bad Gateway</html>' };

    const first = make(async () => html502);
    await first.fetchWebhooks();
    assert.ok(!first.body.innerHTML.includes('Loading…'), first.body.innerHTML);
    assert.ok(!first.body.innerHTML.includes('No webhooks yet'), first.body.innerHTML);
    assert.match(first.body.innerHTML, /Your webhooks didn't load.*The error: <escaped>Request failed<\/escaped>.*Try again/);
    assert.deepEqual(first.toasts, []);

    let reply = { webhooks: [{ id: 'wh_1', url: 'https://example.com/hook', is_active: true }] };
    const loaded = make(async () => reply);
    await loaded.fetchWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/);

    reply = html502;
    await loaded.fetchWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/, 'keeps loaded rows');
    assert.ok(!loaded.body.innerHTML.includes('No webhooks yet'), loaded.body.innerHTML);
    assert.deepEqual(loaded.toasts, [['Error loading webhooks: Request failed', false]]);
    loaded.renderWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/, 'keeps webhooksCache');
  });

  test('a failed API keys load replaces Loading… and keeps loaded rows', async () => {
    const make = (apiImpl) => {
      const body = { innerHTML: '<div><div class="empty-state">Loading…</div></div>' };
      const toasts = [];
      const fns = pick(['fetchApiKeys', 'apiKeysLoadFailed', 'renderApiKeys', 'errText', 'failedHtml', 'sendersText', 'rowMenu'], {
        apiKeysLoaded: false,
        apiKeysFetchSeq: 0,
        apiKeysCache: [],
        webhooksCache: [],
        serverApiKey: 'root_12345678',
        setBtnBusy: () => {},
        agoText: () => 'never',
        icon: () => '',
        api: apiImpl,
        esc: (text) => `<escaped>${text}</escaped>`,
        escWrap: (text) => `<escaped>${text}</escaped>`,
        toast: (text, ok) => toasts.push([text, ok !== false]),
        document: { getElementById: (id) => (id === 'keys-body' ? body : null) },
      });
      return { ...fns, body, toasts };
    };

    const failures = [
      ['json', async () => ({ error: '<b>boom</b>', _status: 500 }), '<b>boom</b>'],
      ['html502', async () => ({ _status: 502, _text: '<html>502 Bad Gateway</html>' }), 'Request failed'],
      ['network', async () => { throw new Error('offline <b>err</b>'); }, 'offline <b>err</b>'],
    ];

    for (const [name, apiImpl, expected] of failures) {
      for (const quiet of [false, true]) {
        const s = make(apiImpl);
        await s.fetchApiKeys(null, quiet);
        assert.ok(!s.body.innerHTML.includes('Loading…'), `${name} quiet=${quiet}: ${s.body.innerHTML}`);
        assert.ok(!s.body.innerHTML.includes('No other keys yet'), `${name} quiet=${quiet}: ${s.body.innerHTML}`);
        assert.ok(
          s.body.innerHTML.includes(`Your keys didn't load`) && s.body.innerHTML.includes(`The error: <escaped>${expected}</escaped>`),
          `${name} quiet=${quiet}: ${s.body.innerHTML}`,
        );
        assert.deepEqual(s.toasts, [], `${name} quiet=${quiet}`);
      }
    }

    const row = { id: 'k_1', label: 'Example app', key_prefix: 'unk_abcd', allowed_from: null, is_active: true, created_at: 1, last_used_at: 0 };
    for (const [name, failImpl, expected] of failures) {
      let reply = async () => ({ api_keys: [row] });
      const s = make(() => reply());
      await s.fetchApiKeys();
      assert.match(s.body.innerHTML, /Example app/, `${name} initial load`);

      reply = failImpl;
      await s.fetchApiKeys();
      assert.match(s.body.innerHTML, /Example app/, `${name} keeps loaded rows`);
      assert.ok(!s.body.innerHTML.includes('No other keys yet'), `${name}: ${s.body.innerHTML}`);
      assert.ok(!s.body.innerHTML.includes("didn't load"), `${name}: ${s.body.innerHTML}`);
      assert.deepEqual(s.toasts, [[`Error loading API keys: ${expected}`, false]], `${name} toast`);
      s.renderApiKeys(true);
      assert.match(s.body.innerHTML, /Example app/, `${name} keeps apiKeysCache`);
    }

    const unsupported = make(async () => ({ _status: 404, error: 'Not found' }));
    await unsupported.fetchApiKeys();
    assert.match(unsupported.body.innerHTML, /More API keys need a newer server\./);
  });

  test('api() accepts clear Unsent JSON and marks every other reply unconfirmed', async () => {
    const ok200 = await makeApi(async () => response(200, { ok: true })).api('/api/status');
    assert.equal(ok200.ok, true);
    assert.equal(ok200._status, 200);
    assert.equal(ok200.error, undefined);
    assert.equal(ok200._unconfirmed, undefined);

    const ok201 = await makeApi(async () => response(201, { webhook: { id: 'w1' }, secret: 's1' })).api('/api/webhooks', { method: 'POST', body: {} });
    assert.equal(ok201._status, 201);
    assert.equal(ok201._unconfirmed, undefined);

    const ok202 = await makeApi(async () => response(202, { success: true, id: 7 })).api('/api/send', { method: 'POST', body: {} });
    assert.equal(ok202._status, 202);
    assert.equal(ok202._unconfirmed, undefined);

    const webhookTestFail = await makeApi(async () => response(200, { delivered: false, status: 500, error: 'HTTP 500' })).api('/api/webhooks/w1/test', { method: 'POST', body: {} });
    assert.equal(webhookTestFail.delivered, false);
    assert.equal(webhookTestFail.status, 500);
    assert.equal(webhookTestFail.error, 'HTTP 500');
    assert.equal(webhookTestFail._unconfirmed, undefined);

    const refused = await makeApi(async () => response(400, { error: 'bad input', code: 'validation_error' })).api('/api/send', { method: 'POST', body: {} });
    assert.equal(refused.error, 'bad input');
    assert.equal(refused._status, 400);
    assert.equal(refused._unconfirmed, undefined);

    const notFoundJson = await makeApi(async () => response(404, { error: 'Not Found' })).api('/api/api-keys');
    assert.equal(notFoundJson._status, 404);
    assert.equal(notFoundJson.error, 'Not Found');
    assert.equal(notFoundJson._unconfirmed, undefined);

    const authJson = makeApi(async () => response(401, { error: 'Unauthorized' }));
    const authRes = await authJson.api('/api/status');
    assert.equal(authRes._status, 401);
    assert.equal(authRes.error, 'Unauthorized');
    assert.equal(authJson.storage.has('unsent_session_token'), false);
    assert.equal(authJson.storage.has('unsent_admin_user'), false);
    assert.equal(authJson.overlay.style.display, '');
    assert.deepEqual(authJson.events, ['hideToast']);

    const authHtml = makeApi(async () => response(401, '<html>401</html>', 'text/html'));
    const authHtmlRes = await authHtml.api('/api/status');
    assert.equal(authHtmlRes._status, 401);
    assert.equal(authHtmlRes._unconfirmed, true);
    assert.ok(authHtmlRes.error);
    assert.equal(authHtml.overlay.style.display, '');

    const badCases = [
      ['204 empty', async () => response(204, '', ''), 204],
      ['HTML 200', async () => response(200, '<html>login page</html>', 'text/html'), 200],
      ['HTML 502', async () => response(502, '<html>502 Bad Gateway</html>', 'text/html'), 502],
      ['HTML 404', async () => response(404, '<html>404 Not Found</html>', 'text/html'), 404],
      ['broken JSON', async () => response(200, '{broken', 'application/json'), 200],
      ['JSON array', async () => response(200, '[]', 'application/json'), 200],
      ['JSON null', async () => response(200, 'null', 'application/json'), 200],
      ['JSON 502 without error', async () => response(502, { message: 'proxy down' }, 'application/json'), 502],
      ['JSON 400 blank error', async () => response(400, { error: '   ', code: 'x' }, 'application/json'), 400],
      ['change 200 empty object', async () => response(200, {}, 'application/json'), 200],
      ['change 200 success false', async () => response(200, { success: false }, 'application/json'), 200],
      ['dropped connection', async () => { throw new Error('network reset'); }, undefined],
    ];
    for (const [label, fetchImpl, expectedStatus] of badCases) {
      const res = await makeApi(fetchImpl).api('/api/api-keys/k1', { method: 'DELETE' });
      assert.equal(typeof res.error, 'string', `${label}: must have error string`);
      assert.ok(res.error.trim().length > 0, `${label}: error must not be blank`);
      assert.equal(res._unconfirmed, true, `${label}: must be marked _unconfirmed`);
      assert.equal(res._status, expectedStatus, `${label}: _status`);
      assert.equal(res._text, undefined, `${label}: must not expose raw HTML`);
      assert.doesNotMatch(res.error, /<html|Bad Gateway|login page/i, `${label}: must not leak HTML in error`);
    }

    const changeOkCases = [
      ['POST /api/send success true', '/api/send', 'POST', { success: true, id: 1 }],
      ['POST /api/api-keys api_key object', '/api/api-keys', 'POST', { api_key: { id: 'k1' }, key: 'k', secret: 's' }],
      ['PATCH /api/webhooks webhook object', '/api/webhooks/w1', 'PATCH', { webhook: { id: 'w1' } }],
      ['POST /api/inbound-addresses inbound_address object', '/api/inbound-addresses', 'POST', { inbound_address: { id: 'i1' } }],
      ['POST /api/webhooks/w1/test delivered boolean', '/api/webhooks/w1/test', 'POST', { delivered: true, status: 200, error: null }],
    ];
    for (const [label, path, method, body] of changeOkCases) {
      const res = await makeApi(async () => response(200, body)).api(path, { method, body: {} });
      assert.equal(res._unconfirmed, undefined, label);
    }
    const sendNoFlag = await makeApi(async () => response(202, { id: 1 })).api('/api/send', { method: 'POST', body: {} });
    assert.equal(sendNoFlag._unconfirmed, true, 'POST /api/send without success:true is unconfirmed');
  });

  test('api() times out hanging GET requests and bodies after 20 s, never POST/PUT/DELETE, and ignores stale answers', async () => {
    const makeTimedApi = (fetchImpl) => {
      const timers = [];
      let nextId = 1;
      const storage = new Map([['unsent_session_token', 'tok'], ['unsent_admin_user', 'admin']]);
      const overlay = { style: { display: 'none' } };
      const { api } = pickWithHelpers(['api'], {
        fetch: fetchImpl,
        setTimeout: (fn, ms) => { const t = { id: nextId++, fn, ms, cleared: false }; timers.push(t); return t.id; },
        clearTimeout: (id) => { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; },
        sessionStorage: { getItem: (k) => storage.get(k) ?? null, removeItem: (k) => storage.delete(k) },
        hideToast: () => {},
        document: { getElementById: (id) => (id === 'auth-overlay' ? overlay : null) },
      });
      return { api, timers };
    };

    // 1. GET that never answers times out after 20 s and aborts its signal
    let getSignal = null;
    const hanging = makeTimedApi((_url, opts) => { getSignal = opts.signal; return new Promise(() => {}); });
    const hangP = hanging.api('/api/logs');
    assert.equal(hanging.timers.length, 1);
    assert.equal(hanging.timers[0].ms, 20000);
    assert.equal(getSignal.aborted, false);
    hanging.timers[0].fn();
    const hangRes = await hangP;
    assert.equal(getSignal.aborted, true);
    assert.equal(hangRes._unconfirmed, true);
    assert.equal(hangRes.error, 'Request timed out');
    assert.equal(hanging.timers[0].cleared, true);

    // 2. GET whose headers arrive quickly, then body never ends, times out after 20 s
    let bodySignal = null;
    const slowBody = makeTimedApi((_url, opts) => {
      bodySignal = opts.signal;
      return Promise.resolve({
        status: 200, ok: true,
        headers: { get: () => 'application/json' },
        json: () => new Promise(() => {}),
      });
    });
    const bodyP = slowBody.api('/api/status');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(slowBody.timers.length, 1);
    assert.equal(slowBody.timers[0].cleared, false);
    slowBody.timers[0].fn();
    const bodyRes = await bodyP;
    assert.equal(bodySignal.aborted, true);
    assert.equal(bodyRes._unconfirmed, true);
    assert.equal(bodyRes.error, 'Request timed out');
    assert.equal(slowBody.timers[0].cleared, true);

    // 3. POST slower than 20 s has no timer, no abort signal, and completes normally
    let postSignal;
    let finishPost;
    const slowPost = makeTimedApi((_url, opts) => {
      postSignal = opts.signal;
      return new Promise((resolve) => { finishPost = () => resolve(response(202, { success: true, id: 42 })); });
    });
    const postP = slowPost.api('/api/send', { method: 'POST', body: { to: 'a@example.com' } });
    assert.equal(slowPost.timers.length, 0);
    assert.equal(postSignal, undefined);
    finishPost();
    const postRes = await postP;
    assert.equal(postRes.success, true);
    assert.equal(postRes.id, 42);
    assert.equal(postRes._unconfirmed, undefined);

    // 4. Stale GET answer arriving after a newer one does not overwrite newer keys
    const body = { innerHTML: '' };
    const resolvers = [];
    const { fetchApiKeys } = pick(['fetchApiKeys', 'apiKeysLoadFailed', 'renderApiKeys', 'errText', 'failedHtml', 'sendersText', 'rowMenu'], {
      apiKeysLoaded: false,
      apiKeysFetchSeq: 0,
      apiKeysCache: [],
      webhooksCache: [],
      serverApiKey: 'root_1234',
      agoText: () => 'just now',
      icon: () => '',
      api: () => new Promise((res) => resolvers.push(res)),
      toast: () => {},
      document: { getElementById: (id) => (id === 'keys-body' ? body : null) },
    });
    const pOld = fetchApiKeys();
    const pNew = fetchApiKeys();
    resolvers[1]({ api_keys: [{ id: 'k_new', label: 'Newer key', key_prefix: 'unk_new', is_active: 1 }] });
    await pNew;
    resolvers[0]({ api_keys: [{ id: 'k_old', label: 'Older key', key_prefix: 'unk_old', is_active: 1 }] });
    await pOld;
    assert.match(body.innerHTML, /Newer key/);
    assert.doesNotMatch(body.innerHTML, /Older key/);
  });

  test('revoke API key does not report success when unconfirmed', async () => {
    const html502 = async () => response(502, '<html>502 Bad Gateway</html>', 'text/html');
    const dropped = async () => { throw new Error('connection dropped'); };
    for (const [label, fetchImpl] of [['html502', html502], ['dropped', dropped]]) {
      const toasts = [];
      const { api } = makeApi(fetchImpl);
      const { revokeApiKey } = pickWithHelpers(['revokeApiKey', 'errText'], {
        apiKeysCache: [{ id: 'k1', label: 'App', key_prefix: 'unk_1234' }],
        showConfirmModal: async () => true,
        api,
        toast: (t, ok) => toasts.push([t, ok !== false]),
        fetchApiKeys: () => {},
      });
      await revokeApiKey('k1');
      assert.equal(toasts.length, 1, label);
      assert.equal(toasts[0][1], false, `${label}: ${toasts[0][0]}`);
      assert.doesNotMatch(toasts[0][0], /revoked/i, label);
      assert.match(toasts[0][0], /not confirmed/i, label);
      assert.match(toasts[0][0], /refresh and check/i, label);
    }

    const okToasts = [];
    const { revokeApiKey } = pickWithHelpers(['revokeApiKey', 'errText'], {
      apiKeysCache: [{ id: 'k1', label: 'App', key_prefix: 'unk_1234' }],
      showConfirmModal: async () => true,
      api: makeApi(async () => response(200, { success: true })).api,
      toast: (t, ok) => okToasts.push([t, ok !== false]),
      fetchApiKeys: () => {},
    });
    await revokeApiKey('k1');
    assert.deepEqual(okToasts, [['Key deleted', true]]);
  });

  test('disable API key, webhook, and inbound address do not report success when unconfirmed', async () => {
    const html502 = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;
    const keyToasts = [];
    await pickWithHelpers(['toggleApiKey', 'errText'], {
      apiKeysCache: [{ id: 'k1', label: 'App', is_active: true }],
      showConfirmModal: async () => true,
      setBtnBusy: () => {},
      api: html502,
      toast: (t, ok) => keyToasts.push([t, ok !== false]),
      fetchApiKeys: () => {},
    }).toggleApiKey('k1');
    assert.equal(keyToasts[0][1], false);
    assert.doesNotMatch(keyToasts[0][0], /disabled|enabled|is off|is on/i);
    assert.match(keyToasts[0][0], /not confirmed.*refresh and check/i);

    const whToasts = [];
    await pickWithHelpers(['toggleWebhook', 'errText'], {
      webhooksCache: [{ id: 'w1', url: 'https://example.com/hook', is_active: true }],
      setBtnBusy: () => {},
      api: html502,
      toast: (t, ok) => whToasts.push([t, ok !== false]),
      fetchWebhooks: () => {},
    }).toggleWebhook('w1');
    assert.equal(whToasts[0][1], false);
    assert.doesNotMatch(whToasts[0][0], /disabled|enabled|webhook off|webhook on/i);
    assert.match(whToasts[0][0], /not confirmed.*refresh and check/i);

    const okKeyToasts = [];
    await pickWithHelpers(['toggleApiKey', 'errText'], {
      apiKeysCache: [{ id: 'k1', label: 'App', is_active: true }],
      showConfirmModal: async () => true,
      setBtnBusy: () => {},
      api: makeApi(async () => response(200, { api_key: { id: 'k1', is_active: false } })).api,
      toast: (t, ok) => okKeyToasts.push([t, ok !== false]),
      fetchApiKeys: () => {},
    }).toggleApiKey('k1');
    assert.deepEqual(okKeyToasts, [['App is off', true]]);
  });

  test('delete webhook, provider, and inbound address do not report success when unconfirmed', async () => {
    const html502 = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;
    const whToasts = [];
    await pickWithHelpers(['deleteWebhook', 'errText'], {
      webhooksCache: [{ id: 'w1', url: 'https://example.com/hook' }],
      RECEIVED_MAIL: false,
      showConfirmModal: async () => true,
      api: html502,
      toast: (t, ok) => whToasts.push([t, ok !== false]),
      fetchWebhooks: () => {},
      fetchInbound: () => {},
    }).deleteWebhook('w1');
    assert.equal(whToasts[0][1], false);
    assert.doesNotMatch(whToasts[0][0], /deleted/i);
    assert.match(whToasts[0][0], /not confirmed.*refresh and check/i);

    const provToasts = [];
    await pickWithHelpers(['deleteProv', 'errText'], {
      provsCache: [{ id: 'p1', name: 'One', type: 'resend' }],
      RECEIVED_MAIL: false,
      showConfirmModal: async () => true,
      api: html502,
      toast: (t, ok) => provToasts.push([t, ok !== false]),
      providersChanged: () => {},
    }).deleteProv('p1');
    assert.equal(provToasts[0][1], false);
    assert.doesNotMatch(provToasts[0][0], /deleted/i);
    assert.match(provToasts[0][0], /not confirmed.*refresh and check/i);

    const okToasts = [];
    await pickWithHelpers(['deleteWebhook', 'errText'], {
      webhooksCache: [{ id: 'w1', url: 'https://example.com/hook' }],
      RECEIVED_MAIL: false,
      showConfirmModal: async () => true,
      api: makeApi(async () => response(200, { success: true })).api,
      toast: (t, ok) => okToasts.push([t, ok !== false]),
      fetchWebhooks: () => {},
      fetchInbound: () => {},
    }).deleteWebhook('w1');
    assert.deepEqual(okToasts, [['Webhook deleted', true]]);
  });

  test('rotate webhook secret does not show empty box and warns old secret may stop working', async () => {
    const toasts = [];
    const reveals = [];
    await pickWithHelpers(['rotateWebhookSecret', 'errText'], {
      webhooksCache: [{ id: 'w1', url: 'https://example.com/hook' }],
      showConfirmModal: async () => true,
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      toast: (t, ok) => toasts.push([t, ok !== false]),
      fetchWebhooks: () => {},
      revealWebhookSecret: (...args) => reveals.push(args),
    }).rotateWebhookSecret('w1');
    assert.equal(reveals.length, 0);
    assert.equal(toasts[0][1], false);
    assert.match(toasts[0][0], /not confirmed/i);
    assert.match(toasts[0][0], /replaced without the new one being shown/i);
    assert.match(toasts[0][0], /24 more hours/i);
    assert.match(toasts[0][0], /replace it again/i);
    assert.match(toasts[0][0], /enter the new one in your app at once/i);

    const okReveals = [];
    await pickWithHelpers(['rotateWebhookSecret', 'errText'], {
      webhooksCache: [{ id: 'w1', url: 'https://example.com/hook' }],
      showConfirmModal: async () => true,
      api: makeApi(async () => response(200, { webhook: { id: 'w1' }, secret: 'whsec_new' })).api,
      toast: () => {},
      fetchWebhooks: () => {},
      revealWebhookSecret: (...args) => okReveals.push(args),
    }).rotateWebhookSecret('w1');
    assert.deepEqual(okReveals, [['Copy the new secret', 'whsec_new']]);
  });

  test('create API key and webhook keep the form open and never show empty secrets when unconfirmed', async () => {
    const keyEls = {
      'kf-id': { value: '' },
      'kf-label': { value: 'Example App' },
      'kf-save-btn': { textContent: 'Create Key', disabled: false, dataset: {} },
    };
    const keyToasts = [];
    const keyReveals = [];
    const keyClosed = [];
    await pickWithHelpers(['saveApiKey', 'errText'], {
      keyScope: () => 'any',
      kfAddrs: [],
      addAddrFromInput: () => true,
      setBtnBusy: () => {},
      document: { getElementById: (id) => keyEls[id] },
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      closeModal: (id) => keyClosed.push(id),
      fetchApiKeys: async () => {},
      showReveal: (...args) => keyReveals.push(args),
      toast: (t, ok) => keyToasts.push([t, ok !== false]),
    }).saveApiKey({ preventDefault: () => {} });
    assert.equal(keyClosed.length, 0);
    assert.equal(keyReveals.length, 0);
    assert.equal(keyEls['kf-label'].value, 'Example App');
    assert.equal(keyToasts[0][1], false);
    assert.match(keyToasts[0][0], /without its secret being shown/i);
    assert.match(keyToasts[0][0], /before pressing again/i);
    assert.match(keyToasts[0][0], /delete it/i);

    const whEls = {
      'wf-id': { value: '' },
      'wf-url': { value: 'https://example.com/hook' },
      'wf-desc': { value: 'Main hook' },
      'wf-scope': { value: '' },
      'wf-save-btn': { textContent: 'Add Endpoint', disabled: false, dataset: {} },
    };
    const whToasts = [];
    const whReveals = [];
    const whClosed = [];
    await pickWithHelpers(['saveWebhook', 'errText'], {
      webhooksCache: [],
      setBtnBusy: () => {},
      setWebhooksSupported: () => {},
      document: {
        getElementById: (id) => whEls[id],
        querySelectorAll: () => [{ value: 'email.sent' }],
      },
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      closeModal: (id) => whClosed.push(id),
      fetchWebhooks: async () => {},
      revealWebhookSecret: (...args) => whReveals.push(args),
      toast: (t, ok) => whToasts.push([t, ok !== false]),
    }).saveWebhook({ preventDefault: () => {} });
    assert.equal(whClosed.length, 0);
    assert.equal(whReveals.length, 0);
    assert.equal(whEls['wf-url'].value, 'https://example.com/hook');
    assert.equal(whToasts[0][1], false);
    assert.match(whToasts[0][0], /without its secret being shown/i);
    assert.match(whToasts[0][0], /before pressing again/i);
    assert.match(whToasts[0][0], /delete it/i);

    const okReveals = [];
    const okClosed = [];
    await pickWithHelpers(['saveApiKey', 'errText'], {
      keyScope: () => 'any',
      kfAddrs: [],
      addAddrFromInput: () => true,
      setBtnBusy: () => {},
      document: { getElementById: (id) => keyEls[id] },
      api: makeApi(async () => response(201, { api_key: { id: 'k2', label: 'Example App' }, key: 'uk_1', secret: 'us_1' })).api,
      closeModal: (id) => okClosed.push(id),
      fetchApiKeys: async () => {},
      showReveal: (...args) => okReveals.push(args),
      toast: () => {},
    }).saveApiKey({ preventDefault: () => {} });
    assert.deepEqual(okClosed, ['key-modal']);
    assert.equal(okReveals.length, 1);
    assert.equal(okReveals[0][2][0].value, 'uk_1');
    assert.equal(okReveals[0][2][1].value, 'us_1');
  });

  test('send again reports unclear state when unconfirmed', async () => {
    const toasts = [];
    await pickWithHelpers(['sendEmailAgain', 'errText'], {
      logEmailCache: { 5: { id: 5, updated_at: 1234 } },
      sendAgainRunning: {},
      setBtnBusy: () => {},
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      showConfirmModal: async () => true,
      toast: (t, ok) => toasts.push([t, ok !== false]),
      fetchLogs: async () => {},
      fetchDash: async () => {},
      document: { getElementById: () => ({ classList: { contains: () => true } }) },
    }).sendEmailAgain('5');
    assert.equal(toasts[0][1], false);
    assert.doesNotMatch(toasts[0][0], /queued to be sent again/i);
    assert.match(toasts[0][0], /unclear.*Emails/i);

    const secondToasts = [];
    let step = 0;
    await pickWithHelpers(['sendEmailAgain', 'errText'], {
      logEmailCache: { 5: { id: 5, updated_at: 1234 } },
      sendAgainRunning: {},
      setBtnBusy: () => {},
      api: makeApi(async () => (step++ === 0
        ? response(409, { error: 'may have arrived', code: 'delivery_uncertain' })
        : response(502, '<html>502</html>', 'text/html'))).api,
      showConfirmModal: async () => true,
      toast: (t, ok) => secondToasts.push([t, ok !== false]),
      fetchLogs: async () => {},
      fetchDash: async () => {},
      document: { getElementById: () => ({ classList: { contains: () => true } }) },
    }).sendEmailAgain('5');
    assert.equal(secondToasts[0][1], false);
    assert.doesNotMatch(secondToasts[0][0], /queued to be sent again/i);
    assert.match(secondToasts[0][0], /unclear.*Emails/i);
  });

  test('test sends (quick send, provider test, webhook test) report unclear state when unconfirmed', async () => {
    const sendEls = {
      'te-btn': { textContent: '', disabled: false },
      'te-to': { value: 'a@example.com' },
      'te-subj': { value: 'Hi' },
      'te-body': { value: '<p>Hi</p>' },
      'te-text': { value: '' },
      'te-ishtml': { checked: true },
      'te-prov': { value: '' },
      'te-files': { value: 'keep.txt', files: [] },
    };
    const sendToasts = [];
    await pickWithHelpers(['sendTest', 'errText'], {
      document: { getElementById: (id) => sendEls[id] },
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      updateFileList: () => {},
      fetchDash: () => {},
      toast: (t, ok) => sendToasts.push([t, ok !== false]),
    }).sendTest({ preventDefault: () => {} });
    assert.equal(sendEls['te-files'].value, 'keep.txt');
    assert.equal(sendToasts[0][1], false);
    assert.doesNotMatch(sendToasts[0][0], /queued successfully/i);
    assert.match(sendToasts[0][0], /unclear.*Emails/i);

    const tpEls = {
      'tp-prov-id': { value: 'p1' },
      'tp-to': { value: 'a@example.com' },
      'tp-btn': { textContent: '', disabled: false },
    };
    const tpToasts = [];
    let tpClosed = false;
    await pickWithHelpers(['doTestProv', 'errText'], {
      document: { getElementById: (id) => tpEls[id] },
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      closeTestModal: () => { tpClosed = true; },
      fetchProviders: () => {},
      toast: (t, ok) => tpToasts.push([t, ok !== false]),
    }).doTestProv({ preventDefault: () => {} });
    assert.equal(tpClosed, false);
    assert.equal(tpToasts[0][1], false);
    assert.doesNotMatch(tpToasts[0][0], /sent successfully/i);
    assert.doesNotMatch(tpToasts[0][0], /\bEmails\b/);
    assert.match(tpToasts[0][0], /not confirmed/i);
    assert.match(tpToasts[0][0], /unclear.*test email was sent.*inbox of the test address/i);

    const resBox = { innerHTML: '' };
    await pickWithHelpers(['testWebhook', 'errText'], {
      deliveriesWebhookId: 'w1',
      openDeliveries: () => {},
      loadDeliveries: () => {},
      fetchWebhooks: () => {},
      document: { getElementById: (id) => (id === 'whd-result' ? resBox : null) },
      api: makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      esc: String,
      escWrap: String,
    }).testWebhook('w1');
    assert.doesNotMatch(resBox.innerHTML, /The test call (?:did not )?work/i);
    assert.match(resBox.innerHTML, /unclear.*Recent calls/i);
  });

  test('provider save, setDefault, and fetchProviders handle unconfirmed answers safely', async () => {
    const html502 = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;
    const pfEls = {
      'prov-editing-id': { value: 'p1' },
      'pf-save-btn': { textContent: '', disabled: false },
      'pf-type': { value: 'resend' },
      'pf-name': { value: 'Resend' },
      'pf-from': { value: 'noreply@example.com' },
      'pf-fromname': { value: '' },
      'pf-routing-policy': { value: 'priority' },
      'pf-prio': { value: '1' },
      'pf-limit': { value: '0' },
      'pf-ev-from': { value: '', dataset: { initial: '' } },
      'pf-apikey': { value: '' },
    };
    const saveToasts = [];
    let closed = false;
    await pickWithHelpers(['saveProv', 'errText'], {
      document: { getElementById: (id) => pfEls[id] },
      collectProviderEventFields: () => {},
      api: html502,
      closeProvModal: () => { closed = true; },
      providersChanged: () => {},
      toast: (t, ok) => saveToasts.push([t, ok !== false]),
    }).saveProv({ preventDefault: () => {} });
    assert.equal(closed, false);
    assert.equal(saveToasts[0][1], false);
    assert.doesNotMatch(saveToasts[0][0], /Provider updated/i);
    assert.match(saveToasts[0][0], /not confirmed.*refresh and check/i);

    const defToasts = [];
    await pickWithHelpers(['setDefault', 'errText'], {
      settingDefault: false,
      api: html502,
      providersChanged: () => {},
      toast: (t, ok) => defToasts.push([t, ok !== false]),
    }).setDefault('p1');
    assert.equal(defToasts[0][1], false);
    assert.doesNotMatch(defToasts[0][0], /Default provider updated/i);
    assert.match(defToasts[0][0], /not confirmed.*refresh and check/i);

    let finishDef;
    let defCalls = 0;
    const defBusy = pickWithHelpers(['setDefault', 'errText'], {
      settingDefault: false,
      api: () => { defCalls++; return new Promise((res) => { finishDef = () => res({ success: true }); }); },
      providersChanged: () => {},
      toast: () => {},
    });
    const d1 = defBusy.setDefault('p1');
    const d2 = defBusy.setDefault('p2');
    assert.equal(defCalls, 1, 'double click on setDefault sends only one request');
    finishDef();
    await Promise.all([d1, d2]);
    const d3 = defBusy.setDefault('p2');
    assert.equal(defCalls, 2, 'setDefault accepts a new request after the first finishes');
    finishDef();
    await d3;

    const provBody = { innerHTML: '<tr><td>Existing Provider</td></tr>' };
    const loadToasts = [];
    let reply = async () => response(200, { providers: [{ id: 'p1', name: 'Existing Provider', is_active: true }] });
    const fp = pickWithHelpers(['fetchProviders', 'providersLoadFailed', 'errText'], {
      provsCache: [],
      provsLoaded: false,
      provsFetchSeq: 0,
      activeDocsSubTab: 'other',
      api: makeApi(() => reply()).api,
      renderProvs: (list) => { provBody.innerHTML = list.map((p) => p.name).join(','); },
      renderInbound: () => {},
      fillTestSelect: () => {},
      document: { getElementById: () => ({ textContent: '' }) },
      toast: (t, ok) => loadToasts.push([t, ok !== false]),
    });
    await fp.fetchProviders();
    assert.equal(provBody.innerHTML, 'Existing Provider');

    reply = async () => response(502, '<html>502</html>', 'text/html');
    await fp.fetchProviders();
    assert.equal(provBody.innerHTML, 'Existing Provider');
    assert.equal(loadToasts[0][1], false);
    assert.match(loadToasts[0][0], /Error loading providers/i);
  });

  const HOME_FUNCTIONS = ['fetchDash', 'homeAnswer', 'failureOf', 'renderHome', 'errText', 'num', 'ago', 'mailState', 'mailRow',
    'mailList', 'blankHtml', 'failedHtml', 'usedToday', 'hasRoom', 'useText', 'useBar', 'routeOrder', 'routeHtml'];
  const mail = (x = {}) => ({
    id: 1, to: ['a@example.com'], subject: 'Recent mail', status: 'sent', attempts: 0, created_at: Date.now(), updated_at: Date.now(), ...x,
  });
  const provider = (x = {}) => ({
    id: 'p1', name: 'One', routing_policy: 'priority', priority: 10, daily_limit: 0, daily_sent_count: 0, is_active: true, ...x,
  });
  const failure = (name, error, x = {}) => mail({
    status: 'failed', attempts: 3, error_message: `[${name}]: ${error}`,
    failover_history: JSON.stringify([{ provider: name, type: 'smtp', error }]), ...x,
  });

  /** Home with made-up answers. 'html' stands for the error page of a gateway, a function may throw. */
  function makeHome(answers = {}) {
    const els = {};
    const el = (id) => (els[id] ??= { textContent: '—', innerHTML: 'Loading', hidden: false, className: '' });
    const home = {
      els,
      answers: {
        status: { queued: 0, sending: 0, sent: 12, failed: 0, queued_by_priority: {} },
        latest: { emails: [mail()] }, providers: { providers: [provider()] }, failed: { emails: [] }, oldest: { emails: [] }, ...answers,
      },
    };
    const answer = (path) => home.answers[path === '/api/status' ? 'status' : path === '/api/providers' ? 'providers'
      : path.includes('status=failed') ? 'failed' : path.includes('status=queued') ? 'oldest' : 'latest'];
    const net = makeApi(async (path) => {
      const a = answer(path);
      if (typeof a === 'function') return a();
      return a === 'html' ? response(502, '<html>502</html>', 'text/html') : response(200, a);
    });
    return Object.assign(home, pickWithHelpers(HOME_FUNCTIONS, {
      dashEmailsLoaded: false, dashFetchSeq: 0, HOME_FAILED_LIMIT: 100, provsCache: [],
      ICONS: { queued: '', sending: '', sent: '', failed: '' }, icon: () => '', renderQueuedByPriority: () => {},
      document: { getElementById: el }, api: net.api,
    }));
  }

  test('log list and dashboard overview keep loaded rows when unconfirmed', async () => {
    const logsEls = {
      'lf-q': { value: '' },
      'lf-status': { value: '' },
      'lf-prio': { value: '' },
      'logs-body': { innerHTML: '' },
      'pag-info': { textContent: '' },
      'btn-prev': { disabled: false },
      'btn-next': { disabled: false },
    };
    const logToasts = [];
    let logsReply = async () => response(200, { emails: [{ id: 1, subject: 'Loaded mail' }], total: 1 });
    const fl = pickWithHelpers(['fetchLogs', 'logsLoadFailed', 'errText'], {
      logsLoaded: false,
      logsFetchSeq: 0,
      logsPage: 0,
      logsShownPage: 0,
      logsPerPage: 20,
      logsTotal: 0,
      logsMetaFilters: [],
      activeLogEmailId: null,
      currentLogsCache: [],
      document: { getElementById: (id) => logsEls[id] },
      api: makeApi(() => logsReply()).api,
      renderLogs: (list) => { logsEls['logs-body'].innerHTML = list.map((e) => e.subject).join(','); },
      failedHtml: (what, message) => `${what} didn't load: ${message}`,
      toast: (t, ok) => logToasts.push([t, ok !== false]),
    });
    await fl.fetchLogs();
    assert.equal(logsEls['logs-body'].innerHTML, 'Loaded mail');

    logsReply = async () => response(502, '<html>502</html>', 'text/html');
    await fl.fetchLogs();
    assert.equal(logsEls['logs-body'].innerHTML, 'Loaded mail');
    assert.equal(logToasts[0][1], false);
    assert.match(logToasts[0][0], /Error loading emails/i);

    logsReply = async () => response(200, {});
    await fl.fetchLogs();
    assert.equal(logsEls['logs-body'].innerHTML, 'Loaded mail');
    assert.match(logToasts[1][0], /Error loading emails/i);

    // Rows of one tab never stay under the name of another.
    logsEls['lf-status'].value = 'failed';
    logsReply = async () => response(502, '<html>502</html>', 'text/html');
    await fl.fetchLogs();
    assert.match(logsEls['logs-body'].innerHTML, /^Your emails didn't load: No clear answer/);
    assert.equal(logsEls['pag-info'].textContent, 'Could not load');
    assert.equal(logToasts.length, 2, 'the page says it, so no message on top');

    logsReply = async () => response(400, { error: 'bad filter', code: 'validation_error' });
    await fl.fetchLogs();
    assert.equal(logsEls['logs-body'].innerHTML, '');
    assert.equal(logsEls['pag-info'].textContent, 'No emails match');
    assert.equal(logsEls['btn-prev'].disabled, true);
    assert.equal(logsEls['btn-next'].disabled, true);
    assert.equal(logToasts[2][1], false);
    assert.equal(logToasts[2][0], 'Filter not accepted: bad filter');

    // Home keeps the numbers and rows it has, and says that they are not up to date.
    const home = makeHome();
    await home.fetchDash();
    assert.equal(home.els['dash-title'].textContent, 'Your mail is going out');
    assert.equal(home.els['count-sent'].textContent, '12');
    assert.match(home.els['dash-emails'].innerHTML, /Recent mail/);

    for (const broken of Object.keys(home.answers)) {
      const good = home.answers[broken];
      home.answers[broken] = 'html';
      home.answers.latest = broken === 'latest' ? 'html' : { emails: [mail({ subject: 'Fresh mail' })] };
      await home.fetchDash();
      assert.equal(home.els['dash-title'].textContent, "Can't check your mail right now", broken);
      assert.match(home.els['dash-say'].innerHTML, /not up to date|nothing here is up to date/, broken);
      assert.match(home.els['dash-do'].innerHTML, /fetchDash\(this\).*Try again/, broken);
      assert.equal(home.els['dash-metrics'].hidden, true, `${broken}: old numbers do not look current`);
      assert.equal(home.els['count-sent'].textContent, '12', `${broken}: the numbers are kept`);
      assert.match(home.els['dash-emails'].innerHTML, broken === 'latest' ? /mail/ : /Fresh mail/, `${broken}: working emails still render`);
      home.answers[broken] = good;
    }
    home.answers.status = { queued: 4, sending: 2, sent: 9, failed: 1, queued_by_priority: {} };
    home.answers.latest = 'html';
    await home.fetchDash();
    assert.equal(home.els['count-sent'].textContent, '9', 'working status still updates counts');
    assert.match(home.els['dash-emails'].innerHTML, /mail/, 'failed emails keeps rows');
    home.answers.latest = { emails: [mail()] };
    await home.fetchDash();
    assert.equal(home.els['dash-title'].textContent, 'Your mail is going out');
    assert.equal(home.els['dash-metrics'].hidden, false);
  });

  test('normal answers and inbound unconfirmed errors work across remaining callers', async () => {
    const html502 = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;

    const inboundToasts = [];
    const inboundEls = {
      'if-address': { value: 'in@example.com' },
      'if-provider': { value: 'p1' },
      'if-webhook': { value: 'w1' },
      'if-subject': { checked: false },
      'if-save-btn': { textContent: '', disabled: false, dataset: {} },
    };
    let inboundClosed = false;
    await pickWithHelpers(['saveInbound', 'errText'], {
      inboundEditing: null,
      setBtnBusy: () => {},
      document: { getElementById: (id) => inboundEls[id] },
      api: html502,
      closeModal: () => { inboundClosed = true; },
      fetchInbound: () => {},
      toast: (t, ok) => inboundToasts.push([t, ok !== false]),
    }).saveInbound({ preventDefault: () => {} });
    assert.equal(inboundClosed, false);
    assert.match(inboundToasts[0][0], /not confirmed.*refresh and check/i);

    const inbound200EmptyToasts = [];
    await pickWithHelpers(['saveInbound', 'errText'], {
      inboundEditing: null,
      setBtnBusy: () => {},
      document: { getElementById: (id) => inboundEls[id] },
      api: makeApi(async () => response(200, {})).api,
      closeModal: () => { inboundClosed = true; },
      fetchInbound: () => {},
      toast: (t, ok) => inbound200EmptyToasts.push([t, ok !== false]),
    }).saveInbound({ preventDefault: () => {} });
    assert.equal(inboundClosed, false);
    assert.match(inbound200EmptyToasts[0][0], /not confirmed.*refresh and check/i);

    const tiToasts = [];
    await pickWithHelpers(['toggleInbound', 'errText'], {
      findInbound: () => ({ id: 1, address: 'in@example.com', is_active: true }),
      setBtnBusy: () => {},
      api: html502,
      fetchInbound: () => {},
      toast: (t, ok) => tiToasts.push([t, ok !== false]),
    }).toggleInbound(1);
    assert.match(tiToasts[0][0], /not confirmed.*refresh and check/i);

    const diToasts = [];
    await pickWithHelpers(['deleteInbound', 'errText'], {
      findInbound: () => ({ id: 1, address: 'in@example.com' }),
      showConfirmModal: async () => true,
      api: html502,
      fetchInbound: () => {},
      toast: (t, ok) => diToasts.push([t, ok !== false]),
    }).deleteInbound(1);
    assert.match(diToasts[0][0], /not confirmed.*refresh and check/i);

    const resBox = { innerHTML: '' };
    const whTest = pickWithHelpers(['testWebhook', 'errText'], {
      deliveriesWebhookId: 'w1',
      openDeliveries: () => {},
      loadDeliveries: () => {},
      fetchWebhooks: () => {},
      document: { getElementById: () => resBox },
      api: makeApi(async () => response(200, { delivered: false, status: 500, error: 'HTTP 500' })).api,
      esc: String,
      escWrap: String,
    });
    await whTest.testWebhook('w1');
    assert.match(resBox.innerHTML, /The test call did not work/);
    assert.match(resBox.innerHTML, /500/);

    const whOk = pickWithHelpers(['testWebhook', 'errText'], {
      deliveriesWebhookId: 'w1',
      openDeliveries: () => {},
      loadDeliveries: () => {},
      fetchWebhooks: () => {},
      document: { getElementById: () => resBox },
      api: makeApi(async () => response(200, { delivered: true, status: 200, error: null })).api,
      esc: String,
      escWrap: String,
    });
    await whOk.testWebhook('w1');
    assert.match(resBox.innerHTML, /The test call worked/);

    const delivBox = { innerHTML: '' };
    await pickWithHelpers(['loadDeliveries', 'errText', 'callHtml', 'failedHtml'], {
      deliveriesWebhookId: 'w1',
      deliveriesShown: '',
      deliveriesFetchSeq: 0,
      document: { getElementById: () => delivBox },
      api: makeApi(async () => response(200, { deliveries: [{ event_type: 'webhook.test', status: 'delivered', last_status: 200, attempts: 1 }] })).api,
      eventWord: (e) => e,
      ago: () => 'now',
    }).loadDeliveries();
    assert.match(delivBox.innerHTML, /Test call/);

    await pickWithHelpers(['loadDeliveries', 'errText', 'callHtml', 'failedHtml'], {
      deliveriesWebhookId: 'w1',
      deliveriesShown: '',
      deliveriesFetchSeq: 0,
      document: { getElementById: () => delivBox },
      api: html502,
      eventWord: (e) => e,
      ago: () => 'now',
    }).loadDeliveries();
    assert.doesNotMatch(delivBox.innerHTML, /No calls yet/i);
    assert.match(delivBox.innerHTML, /No clear answer/i);

    const evEl = { dataset: {}, innerHTML: '' };
    await pickWithHelpers(['loadDrawerEvents'], {
      document: { getElementById: () => evEl },
      api: makeApi(async () => response(200, { email: { events: [{ type: 'sent' }] } })).api,
      renderEventTimeline: (evs) => `events:${evs.length}`,
    }).loadDrawerEvents(5, 'log-5');
    assert.equal(evEl.innerHTML, 'events:1');

    const dlToasts = [];
    await pickWithHelpers(['downloadAttachment', 'errText'], {
      api: html502,
      toast: (t, ok) => dlToasts.push([t, ok !== false]),
    }).downloadAttachment(5, 0);
    assert.match(dlToasts[0][0], /Download failed.*No clear answer/i);

    const exToasts = [];
    let cleared = false;
    await pickWithHelpers(['ensureLogEmailExpanded', 'errText'], {
      activeLogEmailId: '5',
      logsFetchSeq: 1,
      currentLogsCache: [],
      expandLogRowById: () => false,
      sessionStorage: { getItem: () => 'tok' },
      authToken: '',
      api: html502,
      syncLogsUrl: () => { cleared = true; },
      toast: (t, ok) => exToasts.push([t, ok !== false]),
    }).ensureLogEmailExpanded('5', 1);
    assert.equal(cleared, false);
    assert.match(exToasts[0][0], /Error loading email #5/i);
  });

  test('loadDrawerEvents handles HTML 502 without throwing ReferenceError', async () => {
    const fnMatch = /^async function loadDrawerEvents\([\s\S]*?^}/m.exec(js);
    assert.ok(fnMatch, 'the page has a function loadDrawerEvents');
    const instrumented = fnMatch[0].replace('} catch (err) {', '} catch (err) { __caught.push(err);');
    const caught = [];
    const toasts = [];
    const el = { dataset: {}, innerHTML: '' };
    const { loadDrawerEvents } = new Function(
      'document', 'api', 'errText', 'toast', 'renderEventTimeline', '__caught',
      `${instrumented}\nreturn { loadDrawerEvents };`,
    )(
      { getElementById: () => el },
      makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      (r) => r.error,
      (t, ok) => toasts.push([t, ok !== false]),
      () => 'events',
      caught,
    );
    await loadDrawerEvents(5, 'log-5');
    assert.equal(caught.length, 0, caught[0] ? String(caught[0]) : '');
    assert.equal(el.dataset.loaded, '');
    assert.match(el.innerHTML, /Could not load provider events\./);
    assert.deepEqual(toasts, []);
  });

  test('2xx JSON without secrets does not open reveal box for new key, new webhook, or rotate', async () => {
    const keyEls = {
      'kf-id': { value: '' },
      'kf-label': { value: 'Example App' },
      'kf-save-btn': { textContent: 'Create Key', disabled: false, dataset: {} },
    };
    for (const [name, payload] of [
      ['empty object', {}],
      ['blank key', { api_key: { id: 'k1', label: 'Example App' }, key: '   ', secret: 'us_1' }],
      ['missing secret', { api_key: { id: 'k1', label: 'Example App' }, key: 'uk_1' }],
    ]) {
      const toasts = [];
      const reveals = [];
      const closed = [];
      await pickWithHelpers(['saveApiKey', 'errText'], {
        keyScope: () => 'any',
        kfAddrs: [],
        addAddrFromInput: () => true,
        setBtnBusy: () => {},
        document: { getElementById: (id) => keyEls[id] },
        api: makeApi(async () => response(201, payload)).api,
        closeModal: (id) => closed.push(id),
        fetchApiKeys: async () => {},
        showReveal: (...args) => reveals.push(args),
        toast: (t, ok) => toasts.push([t, ok !== false]),
      }).saveApiKey({ preventDefault: () => {} });
      assert.equal(reveals.length, 0, `saveApiKey ${name}: must not open reveal box`);
      assert.equal(closed.length, 0, `saveApiKey ${name}: must keep modal open`);
      assert.equal(toasts[0][1], false, `saveApiKey ${name}`);
      assert.match(toasts[0][0], /without its secret being shown.*delete it/i, `saveApiKey ${name}`);
    }

    const whEls = {
      'wf-id': { value: '' },
      'wf-url': { value: 'https://example.com/hook' },
      'wf-desc': { value: 'Main hook' },
      'wf-scope': { value: '' },
      'wf-save-btn': { textContent: 'Add Endpoint', disabled: false, dataset: {} },
    };
    for (const [name, payload] of [['empty object', {}], ['empty secret', { webhook: { id: 'w1' }, secret: '' }]]) {
      const toasts = [];
      const reveals = [];
      const closed = [];
      await pickWithHelpers(['saveWebhook', 'errText'], {
        webhooksCache: [],
        setBtnBusy: () => {},
        setWebhooksSupported: () => {},
        document: {
          getElementById: (id) => whEls[id],
          querySelectorAll: () => [{ value: 'email.sent' }],
        },
        api: makeApi(async () => response(201, payload)).api,
        closeModal: (id) => closed.push(id),
        fetchWebhooks: async () => {},
        revealWebhookSecret: (...args) => reveals.push(args),
        toast: (t, ok) => toasts.push([t, ok !== false]),
      }).saveWebhook({ preventDefault: () => {} });
      assert.equal(reveals.length, 0, `saveWebhook ${name}: must not open reveal box`);
      assert.equal(closed.length, 0, `saveWebhook ${name}: must keep modal open`);
      assert.equal(toasts[0][1], false, `saveWebhook ${name}`);
      assert.match(toasts[0][0], /without its secret being shown.*delete it/i, `saveWebhook ${name}`);
    }

    for (const [name, payload] of [['empty object', {}], ['whitespace secret', { webhook: { id: 'w1' }, secret: '  ' }]]) {
      const toasts = [];
      const reveals = [];
      await pickWithHelpers(['rotateWebhookSecret', 'errText'], {
        webhooksCache: [{ id: 'w1', url: 'https://example.com/hook' }],
        showConfirmModal: async () => true,
        api: makeApi(async () => response(200, payload)).api,
        toast: (t, ok) => toasts.push([t, ok !== false]),
        fetchWebhooks: () => {},
        revealWebhookSecret: (...args) => reveals.push(args),
      }).rotateWebhookSecret('w1');
      assert.equal(reveals.length, 0, `rotateWebhookSecret ${name}: must not open reveal box`);
      assert.equal(toasts[0][1], false, `rotateWebhookSecret ${name}`);
      assert.match(toasts[0][0], /replaced without the new one being shown.*24 more hours.*enter the new one in your app at once/i, `rotateWebhookSecret ${name}`);
    }
  });

  test('editing API key and webhook report unconfirmed change text and keep modals open', async () => {
    const html502 = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;
    const keyEls = {
      'kf-id': { value: 'k1' },
      'kf-label': { value: 'Renamed' },
      'kf-save-btn': { textContent: 'Save Changes', disabled: false, dataset: {} },
    };
    const keyToasts = [];
    let keyClosed = false;
    await pickWithHelpers(['saveApiKey', 'errText'], {
      keyScope: () => 'any',
      kfAddrs: [],
      addAddrFromInput: () => true,
      setBtnBusy: () => {},
      document: { getElementById: (id) => keyEls[id] },
      api: html502,
      closeModal: () => { keyClosed = true; },
      fetchApiKeys: async () => {},
      showReveal: () => { throw new Error('must not reveal'); },
      toast: (t, ok) => keyToasts.push([t, ok !== false]),
    }).saveApiKey({ preventDefault: () => {} });
    assert.equal(keyClosed, false);
    assert.equal(keyToasts[0][1], false);
    assert.match(keyToasts[0][0], /not confirmed.*refresh and check/i);
    assert.doesNotMatch(keyToasts[0][0], /revoke it|without its secret/i);

    const whEls = {
      'wf-id': { value: 'w1' },
      'wf-url': { value: 'https://example.com/hook' },
      'wf-desc': { value: 'Updated' },
      'wf-scope': { value: '' },
      'wf-save-btn': { textContent: 'Save Changes', disabled: false, dataset: {} },
    };
    const whToasts = [];
    let whClosed = false;
    await pickWithHelpers(['saveWebhook', 'errText'], {
      webhooksCache: [{ id: 'w1', api_key_id: '' }],
      setBtnBusy: () => {},
      setWebhooksSupported: () => {},
      document: {
        getElementById: (id) => whEls[id],
        querySelectorAll: () => [{ value: 'email.sent' }],
      },
      api: html502,
      closeModal: () => { whClosed = true; },
      fetchWebhooks: async () => {},
      revealWebhookSecret: () => { throw new Error('must not reveal'); },
      toast: (t, ok) => whToasts.push([t, ok !== false]),
    }).saveWebhook({ preventDefault: () => {} });
    assert.equal(whClosed, false);
    assert.equal(whToasts[0][1], false);
    assert.match(whToasts[0][0], /not confirmed.*refresh and check/i);
    assert.doesNotMatch(whToasts[0][0], /delete it|without its secret/i);
  });

  test('loadErrorToast keeps change message first, avoids piling up, and hides over sign-in', () => {
    const el = { innerHTML: '', className: '', textContent: '', style: { top: '' }, _t: 0, _p: 0 };
    const overlay = { style: { display: 'none' } };
    const loadErrMatch = /^function loadErrorToast\([\s\S]*?^}/m.exec(js);
    const ctx = new Function(
      'document', 'escWrap', 'placeToast', 'toastScrolledAt',
      `let toastBaseMsg = ''; let toastBaseIsLoad = false;\n`
      + `${/^function toast\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${loadErrMatch ? loadErrMatch[0] : 'function loadErrorToast(msg) { toast(msg, false); }'}\n`
      + `${/^function hideToast\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `return { toast, loadErrorToast, hideToast };`,
    )(
      { getElementById: (id) => (id === 'toast' ? el : id === 'auth-overlay' ? overlay : null) },
      String,
      () => {},
      Date.now(),
    );

    ctx.toast('Not confirmed: check Logs first.', false);
    ctx.loadErrorToast('Error loading logs: HTTP 502');
    assert.ok(el.innerHTML.includes('Not confirmed: check Logs first.'), el.innerHTML);
    assert.ok(el.innerHTML.includes('Error loading logs: HTTP 502'), el.innerHTML);
    assert.ok(el.innerHTML.indexOf('Not confirmed') < el.innerHTML.indexOf('Error loading logs'), 'change message comes first');

    ctx.loadErrorToast('Error loading telemetry: HTTP 502');
    assert.ok(el.innerHTML.includes('Not confirmed: check Logs first.'), 'change message still there');
    assert.ok(el.innerHTML.includes('Error loading telemetry: HTTP 502'), 'latest load error shown');
    assert.ok(!el.innerHTML.includes('Error loading logs'), 'repeated load errors do not pile up');

    ctx.hideToast();
    ctx.loadErrorToast('Error loading providers: HTTP 502');
    assert.ok(!el.innerHTML.includes('Not confirmed'), 'expired change toast is not resurrected');
    assert.ok(el.innerHTML.includes('Error loading providers: HTTP 502'));

    overlay.style.display = '';
    el.innerHTML = '';
    ctx.loadErrorToast('Error loading telemetry: Unauthorized');
    assert.equal(el.innerHTML, '', 'no load error over sign-in screen');
  });

  test('nextLogs and prevLogs revert page number after failed load but not after newer load or filter reset', async () => {
    const logsEls = {
      'lf-q': { value: '' },
      'lf-status': { value: '' },
      'lf-prio': { value: '' },
      'logs-body': { innerHTML: '' },
      'pag-info': { textContent: '' },
      'btn-prev': { disabled: false },
      'btn-next': { disabled: false },
    };
    const seenUrls = [];
    let handler;
    const ctx = new Function(
      'document', 'api', 'errText', 'renderLogs', 'toast', 'loadErrorToast', 'syncLogsUrl', 'consumeMetaFilterInput',
      `let logsFetchSeq = 0, logsPage = 0, logsShownPage = 0, logsPerPage = 20, logsTotal = 0, logsMetaFilters = [], activeLogEmailId = null, currentLogsCache = [], logsLoaded = false;\nconst escWrap = String;\n`
      + 'const failedHtml = String, showFilters = () => {}; let searchTimer = 0;\n'
      + `${/^function logsLoadFailed\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${/^async function fetchLogs\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${/^function applyLogsFilter\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${/^function prevLogs\(.*$/m.exec(js)[0]}\n`
      + `${/^function nextLogs\(.*$/m.exec(js)[0]}\n`
      + `return { fetchLogs, applyLogsFilter, prevLogs, nextLogs, getPage: () => logsPage, setPage: (p) => { logsPage = p; logsShownPage = p; } };`,
    )(
      { getElementById: (id) => logsEls[id] },
      async (url) => { seenUrls.push(url); return handler(url); },
      (r) => r.error,
      (list) => { logsEls['logs-body'].innerHTML = list.map((e) => e.id).join(','); },
      () => {},
      () => {},
      () => {},
      () => true,
    );

    const apiReal = makeApi(async () => response(502, '<html>502</html>', 'text/html')).api;
    handler = () => apiReal('/api/logs');
    ctx.nextLogs();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'failed Next reverts to page 0');

    handler = async () => ({ emails: [{ id: 21 }], total: 60 });
    ctx.nextLogs();
    await new Promise((r) => setTimeout(r, 10));
    assert.match(seenUrls[seenUrls.length - 1], /offset=20/, 'next Next fetches page 1 instead of skipping to page 2');
    assert.equal(ctx.getPage(), 1);

    handler = () => ({ error: 'No clear answer', _unconfirmed: true });
    ctx.setPage(2);
    ctx.prevLogs();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 2, 'failed Previous reverts to page 2');

    // Missing emails array also reverts
    handler = () => ({});
    ctx.setPage(0);
    ctx.nextLogs();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'missing emails array reverts page');

    // Stale failed Next must not disturb a newer filter reset
    let rejectOld;
    handler = () => new Promise((res) => { rejectOld = () => res({ error: 'No clear answer', _unconfirmed: true }); });
    ctx.nextLogs();
    assert.equal(ctx.getPage(), 1);
    handler = async () => ({ emails: [{ id: 1 }], total: 60 });
    ctx.applyLogsFilter();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0);
    rejectOld();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'stale load does not change page after newer load');

    // Failed filter stays on page 0
    ctx.setPage(2);
    handler = () => ({ error: 'No clear answer', _unconfirmed: true });
    ctx.applyLogsFilter();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'failed filter stays at page 0');
  });

  test('double-clicked Next and replaced Next revert to the page actually shown', async () => {
    const logsEls = {
      'lf-q': { value: '' },
      'lf-status': { value: '' },
      'lf-prio': { value: '' },
      'logs-body': { innerHTML: '' },
      'pag-info': { textContent: '' },
      'btn-prev': { disabled: false },
      'btn-next': { disabled: false },
    };
    let handler;
    const ctx = new Function(
      'document', 'api', 'errText', 'renderLogs', 'toast', 'loadErrorToast', 'syncLogsUrl', 'consumeMetaFilterInput',
      `let logsFetchSeq = 0, logsPage = 0, logsShownPage = 0, logsPerPage = 20, logsTotal = 0, logsMetaFilters = [], activeLogEmailId = null, currentLogsCache = [], logsLoaded = false;\nconst escWrap = String;\n`
      + `${/^function logsLoadFailed\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${/^async function fetchLogs\([\s\S]*?^}/m.exec(js)[0]}\n`
      + `${/^function prevLogs\(.*$/m.exec(js)[0]}\n`
      + `${/^function nextLogs\(.*$/m.exec(js)[0]}\n`
      + `return { fetchLogs, prevLogs, nextLogs, getPage: () => logsPage };`,
    )(
      { getElementById: (id) => logsEls[id] },
      async (url) => handler(url),
      (r) => r.error,
      (list) => { logsEls['logs-body'].innerHTML = list.map((e) => e.id).join(','); },
      () => {},
      () => {},
      () => {},
      () => true,
    );

    // Start on page 0 rendered successfully
    handler = async () => ({ emails: [{ id: 1 }], total: 80 });
    await ctx.fetchLogs();
    assert.equal(ctx.getPage(), 0);

    // Double-click Next quickly: click 1 (0->1) replaced by click 2 (1->2), click 2 fails -> back to shown page 0
    let finishFirst;
    let calls = 0;
    handler = () => (++calls === 1
      ? new Promise((res) => { finishFirst = () => res({ emails: [{ id: 21 }], total: 80 }); })
      : Promise.resolve({ error: 'No clear answer', _unconfirmed: true }));
    ctx.nextLogs();
    ctx.nextLogs();
    await new Promise((r) => setTimeout(r, 10));
    finishFirst();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'double-clicked Next reverts to shown page 0, not intermediate page 1');

    // Reload without revertPage (e.g. after Send again) replaces a pending Next, then fails -> back to shown page 0
    let finishNext;
    calls = 0;
    handler = () => (++calls === 1
      ? new Promise((res) => { finishNext = () => res({ emails: [{ id: 21 }], total: 80 }); })
      : Promise.resolve({ error: 'No clear answer', _unconfirmed: true }));
    ctx.nextLogs();
    await ctx.fetchLogs();
    finishNext();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctx.getPage(), 0, 'failed reload replacing pending Next reverts to shown page 0');
  });

  test('a list or number card whose first load fails says so instead of looking empty', async () => {
    const failures = {
      'gateway page': makeApi(async () => response(502, '<html>502</html>', 'text/html')).api,
      'no network': async () => { throw new Error('offline'); },
      'error answer': async () => ({ error: 'boom' }),
      'answer without data': async () => ({}),
    };
    const run = async (names, world, api) => {
      const els = {};
      const classes = new Set();
      const el = (id) => (els[id] ??= {
        value: '', textContent: '—', innerHTML: 'Loading…', style: {}, disabled: true,
        classList: { add: (c) => classes.add(id + '.' + c), remove: (c) => classes.delete(id + '.' + c) },
      });
      const toasts = [];
      const fns = pickWithHelpers([...names, 'failedHtml', 'errText'], {
        document: { getElementById: el },
        escWrap: (text) => `<escaped>${text}</escaped>`,
        toast: (text, ok) => toasts.push([text, ok !== false]),
        syncLogsUrl: () => {},
        api: (path) => run.api(path),
        ...world,
      });
      run.api = api;
      await fns[names[0]]();
      return { els, classes, toasts, fns };
    };
    const logsWorld = () => ({
      logsLoaded: false, logsFetchSeq: 0, logsPage: 0, logsShownPage: 0, logsPerPage: 20, logsTotal: 0,
      logsMetaFilters: [], activeLogEmailId: null, currentLogsCache: [],
      renderLogs: (list) => { assert.ok(list.length, 'a failed load must not render an empty list'); },
    });
    for (const [name, api] of Object.entries(failures)) {
      const prov = await run(['fetchProviders', 'providersLoadFailed'], { provsLoaded: false, provsFetchSeq: 0, provsCache: [] }, api);
      assert.match(prov.els['prov-body'].innerHTML, /Your providers didn't load.*The error: \S.*Try again/, name);
      assert.deepEqual(prov.toasts, [], name);

      const logs = await run(['fetchLogs', 'logsLoadFailed'], logsWorld(), api);
      assert.match(logs.els['logs-body'].innerHTML, /Your emails didn't load.*The error: \S/, name);
      assert.equal(logs.els['pag-info'].textContent, 'Could not load', name);

      const home = makeHome();
      const world = pickWithHelpers(HOME_FUNCTIONS, {
        dashEmailsLoaded: false, dashFetchSeq: 0, HOME_FAILED_LIMIT: 100, provsCache: [], escWrap: String,
        document: { getElementById: (id) => (home.els[id] ??= { textContent: '—', innerHTML: 'Loading', hidden: false }) }, api,
      });
      await world.fetchDash();
      assert.equal(home.els['dash-title'].textContent, "Can't check your mail right now", name);
      assert.match(home.els['dash-say'].innerHTML, /The error:<\/span> <code>\S/, name);
      assert.match(home.els['dash-emails'].innerHTML, /Your emails didn't load.*The error: \S/, name);
      assert.equal(home.els['dash-metrics'].hidden, true, name);
      for (const id of ['staged', 'transit', 'sent', 'failed']) {
        assert.ok(!home.els[`count-${id}`] || home.els[`count-${id}`].textContent === '—', `${name}: ${id} shows no number`);
      }
    }

    // The next good answer takes the message away again.
    const again = makeHome({ latest: 'html', status: 'html' });
    await again.fetchDash();
    assert.match(again.els['dash-emails'].innerHTML, /didn't load/);
    again.answers.status = { queued: 0, sending: 0, sent: 7, failed: 0 };
    again.answers.latest = { emails: [mail({ subject: 'Fresh mail' })] };
    await again.fetchDash();
    assert.equal(again.els['dash-title'].textContent, 'Your mail is going out');
    assert.equal(again.els['count-sent'].textContent, '7');
    assert.equal(again.els['count-failed'].textContent, '0', 'a counted 0 is shown');
    assert.match(again.els['dash-emails'].innerHTML, /Fresh mail/);

    // Before the first answer nothing claims a number or an empty list.
    assert.match(html, /<h1 id="dash-title">Checking your mail<\/h1>/);
    assert.match(html, /<div id="dash-emails"><div role="status"><span class="sr">Loading</);
    assert.match(html, /<div id="prov-body"><div role="status"><span class="sr">Loading</);
    assert.match(html, /id="dash-metrics" hidden>/);
    for (const id of ['staged', 'transit', 'sent', 'failed']) assert.match(html, new RegExp(`id="count-${id}">—<`));
    assert.match(html, /id="pag-info">Loading…</);
  });

  test('restoreDialogFocus recovers focus when the mail panel opener is detached or inside its iframe', () => {
    const focused = [];
    const makeEl = (name, extra = {}) => ({
      isConnected: true, disabled: false, tagName: 'BUTTON', dataset: {},
      hasAttribute: () => false, setAttribute() {}, focus() { focused.push(name); }, ...extra,
    });
    const makeCase = ({ activeViewId, activeEl, opener, rows = [], emailId = '42' }) => {
      const searchBox = makeEl('lf-q', { tagName: 'INPUT' });
      const heading = makeEl('h1', { tagName: 'H1' });
      const bodyEl = { tagName: 'BODY' };
      const elNow = activeEl === 'BODY' ? bodyEl : activeEl;
      const panel = { id: 'mail-panel', dataset: { emailId }, contains: (x) => x === elNow && elNow?.inside };
      const view = { id: activeViewId, querySelectorAll: () => rows, querySelector: (s) => (s === 'h1' ? heading : null) };
      const openers = new WeakMap();
      if (opener) openers.set(panel, opener);
      const { restoreDialogFocus } = pick(['restoreDialogFocus'], {
        dialogOpeners: openers,
        document: {
          body: bodyEl,
          activeElement: elNow,
          getElementById: (id) => (id === 'auth-overlay' ? { style: { display: 'none' } } : id === 'lf-q' ? searchBox : null),
          querySelector: (s) => (s === '.view.active' ? view : null),
        },
      });
      restoreDialogFocus(panel);
    };

    // After Send again reloads the list, old opener is detached -> focuses the same email's new row
    focused.length = 0;
    const oldOpener = makeEl('old-row', { isConnected: false });
    const newRow = makeEl('new-row-42', { dataset: { id: '42' } });
    makeCase({ activeViewId: 'v-logs', activeEl: 'BODY', opener: oldOpener, rows: [newRow] });
    assert.deepEqual(focused, ['new-row-42']);

    // If the email row is no longer in Emails list -> focuses search box
    focused.length = 0;
    makeCase({ activeViewId: 'v-logs', activeEl: { inside: true }, opener: oldOpener, rows: [makeEl('other', { dataset: { id: '99' } })] });
    assert.deepEqual(focused, ['lf-q']);

    // On Home if the email row is gone -> focuses Home heading
    focused.length = 0;
    makeCase({ activeViewId: 'v-dash', activeEl: { inside: true }, opener: oldOpener, rows: [] });
    assert.deepEqual(focused, ['h1']);
  });

  test('tables keep their meaning when a phone shows their rows as blocks', async () => {
    const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const heads = (table) => [...table.matchAll(/<th role="columnheader"[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
    const pageTable = (bodyId) => {
      const table = html.slice(0, html.indexOf(`id="${bodyId}"`));
      return table.slice(table.lastIndexOf('<table'));
    };
    /** Every cell of the first row carries a role, and the name of its column (all but caret and buttons). */
    const checkRow = (row, names, where) => {
      assert.match(row, /^<tr role="row"/, where);
      assert.doesNotMatch(row, /<td(?! role="cell")/, where);
      const labels = [...row.matchAll(/<td [^>]*data-label="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(labels, names, where);
    };
    const world = {
      esc: attr, escWrap: attr, icon: () => '', agoText: () => 'just now', keyLabel: (id) => id,
      WEBHOOK_EVENTS: ['email.sent', 'email.failed', 'email.bounced', 'email.complained', 'email.delivered'],
      eventWord: (e) => e, serverApiKey: '', webhooksCache: [],
    };

    const body = { innerHTML: '' };
    const document = { getElementById: (id) => (id.endsWith('-body') ? body : null) };
    pick(['renderApiKeys', 'sendersText', 'rowMenu'], { ...world, document, apiKeysCache: [{ id: 'k1', label: 'App', key_prefix: 'uk_1', is_active: 1 }] }).renderApiKeys(true);
    assert.match(body.innerHTML, /^<ul class="list"><li class="item">/);
    assert.match(body.innerHTML, /Main key/);
    assert.match(body.innerHTML, /Options for App/);

    pick(['renderWebhooks', 'whEventsText', 'whLastHtml', 'rowMenu'], { ...world, document, webhooksCache: [{ id: 'w1', url: 'https://hooks.example.com/a', is_active: 1 }] }).renderWebhooks();
    assert.match(body.innerHTML, /^<ul class="list"><li class="item">/);
    assert.match(body.innerHTML, /https:\/\/hooks\.example\.com\/a/);
    assert.match(body.innerHTML, /Options for https:\/\/hooks\.example\.com\/a/);

    const { docTable } = pick(['docTable'], world);
    const doc = docTable(['Field', 'Type', '', 'Notes'], [['to', 'string', 'required', 'One address']]);
    assert.deepEqual(heads(doc), ['Field', 'Type', '', 'Notes']);
    checkRow(doc.slice(doc.indexOf('<tr', doc.indexOf('<tbody')), doc.indexOf('</tbody>')), ['Field', 'Type', 'Notes'], 'docs');
  });

  const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const PROVIDER_LIST = ['renderProvs', 'provGroup', 'movable', 'providerType', 'routeOrder', 'hasRoom', 'usedToday', 'useText', 'useBar', 'num', 'blankHtml'];

  test('the provider list groups by rule, names each provider and offers only what works', () => {
    const body = { innerHTML: '' };
    const { renderProvs } = pick(PROVIDER_LIST, {
      esc: attr, escWrap: attr, icon: () => '', document: { getElementById: () => body },
    });
    const full = { daily_limit: 5, daily_sent_count: 5, last_reset_date: new Date().toISOString().slice(0, 10) };
    renderProvs([
      provider({ id: 'only', name: 'News', type: 'sendgrid', routing_policy: 'direct_only' }),
      provider({ id: 'b', name: 'Second <b>', type: 'postmark', from_email: 'b"@example.com', priority: 20 }),
      provider({ id: 'a', name: 'First', type: 'resend', priority: 50, is_default: true, ...full }),
      provider({ id: 'c', name: 'Third', type: 'smtp', priority: 30 }),
      provider({ id: 'off', name: 'Old', type: 'mailgun', priority: 40, is_active: false }),
    ]);
    const list = body.innerHTML;
    assert.deepEqual([...list.matchAll(/<h2>([^<]*)</g)].map((m) => m[1]), ['In this order', 'Only when asked'], 'no empty group');
    const rows = Object.fromEntries(list.split('<li ').slice(1).map((r) => [/data-prov="([^"]*)"/.exec(r)[1], r]));
    assert.deepEqual(Object.keys(rows), ['a', 'b', 'c', 'off', 'only']);
    const has = (id, words) => assert.deepEqual(
      [...rows[id].matchAll(/<button [^>]*>([^<]*)</g)].map((m) => m[1]), words, id);
    has('a', ['Send a test', 'Edit', 'Delete']);
    has('b', ['Send a test', 'Edit', 'Move down', 'Make default', 'Delete']);
    has('c', ['Send a test', 'Edit', 'Move up', 'Move down', 'Make default', 'Delete']);
    has('off', ['Send a test', 'Edit', 'Move up', 'Delete']);
    has('only', ['Send a test', 'Edit', 'Delete']);
    assert.match(rows.a, /<small>Default<\/small>/);
    assert.match(rows.a, /5 of 5/);
    assert.doesNotMatch(rows.a, /In use now/, 'a full provider is passed over');
    assert.match(rows.b, /In use now/);
    assert.match(rows.b, /Second &lt;b>.*b&quot;@example.com, by Postmark/);
    assert.match(rows.off, /<small>Off<\/small>/);
    assert.deepEqual(['a', 'b', 'c', 'off', 'only'].map((id) => /class="n">([^<]*)</.exec(rows[id])[1]), ['1', '2', '3', '', '']);

    renderProvs([]);
    assert.match(body.innerHTML, /No providers yet/);
  });

  test('moving a provider changes places also when the numbers are equal', () => {
    const { swapNumbers } = pick(['swapNumbers']);
    const order = (list) => list.slice().sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1)).map((p) => p.id).join('');
    const after = (list, i, j) => {
      const saves = swapNumbers(list, i, j);
      return [saves, order(list.map((p) => ({ ...p, ...saves.find((s) => s.id === p.id) })))];
    };
    const list = (...numbers) => numbers.map((priority, i) => ({ id: 'abcd'[i], priority }));
    assert.deepEqual(after(list(10, 20, 30), 1, 2), [[{ id: 'c', priority: 20 }, { id: 'b', priority: 30 }], 'acb'], 'two saves, numbers swapped');
    assert.equal(after(list(1, 1), 0, 1)[1], 'ba');
    assert.equal(after(list(1, 1, 1, 1), 2, 1)[1], 'acbd');
    assert.equal(after(list(1, 1, 2, 2), 1, 0)[1], 'bacd');
    assert.equal(after(list(0, 0, 0), 1, 2)[1], 'acb');
    // The server puts "-" before "_", a dictionary does not.
    const signs = [{ id: 'a-1', priority: 5 }, { id: 'a_1', priority: 5 }];
    assert.equal(after(signs, 0, 1)[1], 'a_1a-1');
  });

  test('a move whose second save fails says so and loads the real order', async () => {
    const run = async (id, step, answers, provs = [provider({ id: 'a' }), provider({ id: 'b', priority: 20 })]) => {
      const calls = [], toasts = [];
      let loads = 0;
      const net = makeApi(async (path, opts) => { calls.push([opts.method, path, JSON.parse(opts.body)]); return answers.shift()(); });
      await pickWithHelpers(['moveProv', 'movable', 'provGroup', 'swapNumbers', 'errText'], {
        provsCache: provs, provMoving: false, api: net.api, focusProv: () => {},
        toast: (text, ok) => toasts.push([text, ok !== false]), providersChanged: async () => { loads++; },
      }).moveProv(id, step);
      return { calls, toasts, loads };
    };
    const ok = () => response(200, { success: true });
    const good = await run('b', -1, [ok, ok]);
    assert.deepEqual(good.calls, [
      ['PUT', '/api/providers?id=b', { id: 'b', priority: 10 }],
      ['PUT', '/api/providers?id=a', { id: 'a', priority: 20 }],
    ]);
    assert.deepEqual([good.toasts, good.loads], [[['Order changed', true]], 1]);

    const half = await run('b', -1, [ok, () => response(500, { error: 'boom' })]);
    assert.equal(half.toasts.length, 1);
    assert.match(half.toasts[0][0], /only partly changed.*boom/);
    assert.deepEqual([half.toasts[0][1], half.loads], [false, 1]);

    const lost = await run('b', -1, [ok, () => response(502, '<html>502</html>', 'text/html')]);
    assert.match(lost.toasts[0][0], /only partly changed.*not confirmed/i);
    assert.equal(lost.loads, 1);

    const none = await run('b', -1, [() => response(400, { error: 'refused' })]);
    assert.match(none.toasts[0][0], /was not changed.*refused/);
    assert.deepEqual([none.calls.length, none.loads], [1, 1], 'the second save is not tried');

    const first = await run('a', -1, []);
    assert.deepEqual([first.calls, first.toasts], [[], []], 'the first one has nowhere to go');
    const fixed = await run('b', -1, [], [provider({ id: 'a', is_default: true }), provider({ id: 'b', priority: 20 })]);
    assert.deepEqual(fixed.calls, [], 'nothing passes the default provider');
  });

  test('an opened mail shows its whole subject and addresses, escaped', () => {
    const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const to = `${'long.address.'.repeat(4)}@example.com`;
    const subject = `A "quoted" <b>subject</b> ${'and more words '.repeat(12)}end`;
    const { mailHtml } = panel({ esc: attr, escWrap: attr });
    const out = mailHtml({
      id: 5, to: [to], cc: ['c@example.com'], bcc: ['b@example.com'], subject, status: 'sent', attempts: 1, html_body: '<i>hi</i>', reply_to: 'r@example.com',
      provider_used: 'One <i>', provider_message_id: '<m1>', headers: { 'X-<i>': '<i>' }, metadata: { 'k<i>': '<i>' }, attachments: [{ filename: '<i>.pdf', size: 2048 }],
    });
    for (const text of [subject, to, 'c@example.com', 'b@example.com', 'r@example.com', 'One <i>', '<m1>', 'X-<i>', 'k<i>=<i>', '<i>.pdf']) {
      assert.ok(out.includes(attr(text)), `${text} is in the opened mail`);
    }
    assert.doesNotMatch(out, /<b>subject|<i>/, 'still escaped');
    assert.match(out, /id="ev-log-5" data-status="sent"/);
    assert.match(out, /downloadAttachment\('5',0,this\)/);
    assert.doesNotMatch(mailHtml({ id: 5, status: 'sent' }), /id="ev-log-5"/, 'an older server has no provider events');
  });

  test('closing a mail goes back to the list it was opened from', () => {
    const run = (state) => {
      const did = [];
      const { closeMail } = pick(['closeMail'], {
        activeLogEmailId: '5', collapseAllLogRows: () => did.push('closed'), syncLogsUrl: (replace) => did.push(`address ${replace}`),
        history: { state, back: () => did.push('back') },
      });
      closeMail();
      return did;
    };
    assert.deepEqual(run({ back: true }), ['closed', 'back']);
    assert.deepEqual(run(null), ['closed', 'address true'], 'opened from its own address: nothing to go back to');
  });

  test('a refresh leaves an opened mail alone until the mail has changed', () => {
    const els = { 'mail-panel': { open: false }, 'mail-title': {}, 'mail-body': {} };
    let drawn = 0;
    const { showMail } = pick(['mailState', 'showMail'], {
      ICONS: {}, mailShown: '', logEmailCache: {}, document: { getElementById: (id) => els[id] },
      openModal: (id) => { els[id].open = true; }, loadDrawerEvents: () => {}, mailHtml: () => `drawn ${++drawn}`,
    });
    showMail({ id: 5, status: 'sending', updated_at: 1 });
    showMail({ id: 5, status: 'sending', updated_at: 1 });
    assert.equal(drawn, 1);
    showMail({ id: 5, status: 'failed', updated_at: 2 });
    assert.equal(drawn, 2);
    assert.equal(els['mail-title'].textContent, 'Did not go out');
  });

  test('the tabs count all emails, and only when nothing is searched or filtered', async () => {
    const els = {};
    const tabs = ['', 'queued', 'failed'].map((st) => ({ dataset: { st }, span: {}, set: {}, setAttribute(k, v) { this.set[k] = v; }, querySelector() { return this.span; } }));
    let reply = { queued: 3, sending: 0, sent: 10, failed: 2, queued_by_priority: { high: 2, normal: 0, bulk: 1 } };
    const world = pick(['num', 'fetchCounts', 'showFilters', 'queueText'], {
      icon: () => '', countsSeq: 0, mailCounts: null, logsMetaFilters: [], api: async () => reply,
      document: { getElementById: (id) => (els[id] ??= { value: '' }), querySelectorAll: () => tabs },
    });
    const counts = () => tabs.map((t) => t.span.textContent);
    await world.fetchCounts();
    assert.deepEqual(counts(), ['15', '3', '2']);
    assert.equal(els['queue-split'].hidden, true);
    els['lf-status'].value = 'queued';
    world.showFilters();
    assert.equal(tabs[1].set['aria-pressed'], 'true');
    assert.equal(els['queue-split'].textContent, 'Waiting: 2 high priority, 1 bulk. High priority goes first.');
    els['lf-q'].value = 'invoice';
    world.showFilters();
    assert.deepEqual(counts(), ['', '', '']);
    els['lf-q'].value = '';
    reply = { error: 'boom' };
    await world.fetchCounts();
    assert.deepEqual(counts(), ['', '', ''], 'old numbers do not stay after a failed load');
  });

  test('Home gives the first true answer to "is my mail going out?"', async () => {
    const MIN = 60000;
    const now = Date.now();
    const shown = async (answers) => {
      const home = makeHome(answers);
      await home.fetchDash();
      const text = (id) => String(home.els[id].innerHTML).replace(/<[^>]*>/g, '');
      return { title: home.els['dash-title'].textContent, say: text('dash-say'), buttons: home.els['dash-do'].innerHTML, look: home.els['dash-state'].className, els: home.els };
    };
    const status = (x) => ({ queued: 0, sending: 0, sent: 12, failed: 0, ...x });
    const refused = { emails: [failure('One', '535 wrong password'), failure('One', '535 wrong password'), failure('Two', '550 no such user')] };
    const waiting = { emails: [mail({ status: 'queued', created_at: now - 22 * MIN })] };

    // All of them are true at once. Each step takes away the first one.
    const all = { status: 'html', providers: { providers: [] }, failed: refused, oldest: waiting };
    assert.equal((await shown(all)).title, "Can't check your mail right now");
    all.status = status({ queued: 3 });
    const noProvider = await shown(all);
    assert.equal(noProvider.title, "3 emails can't go out");
    assert.match(noProvider.say, /No provider is switched on/);
    assert.equal(noProvider.els['dash-start'].hidden, false);
    all.providers = { providers: [provider(), provider({ id: 'p2', name: 'Two', priority: 20 })] };
    const needs = await shown(all);
    assert.equal(needs.title, "3 emails didn't go out");
    assert.match(needs.say, /1 other has a different one/);
    assert.match(needs.say, /One answered: 535 wrong password$/);
    assert.doesNotMatch(needs.say, /will fail too/);
    assert.match(needs.buttons, /data-id="p1"[^>]*>Fix One</);
    assert.match(needs.look, /needs/);
    all.failed = { emails: [failure('One', 'x', { updated_at: now - 25 * 60 * MIN })] };
    assert.equal((await shown(all)).title, 'Mail is waiting longer than it should', 'yesterday\'s failure is over');
    all.oldest = { emails: [mail({ status: 'queued', created_at: now - 4 * MIN })] };
    const ok = await shown(all);
    assert.equal(ok.title, 'Your mail is going out');
    assert.equal(ok.look, 'state');

    const fresh = await shown({ status: status({ sent: 0 }), latest: { emails: [] } });
    assert.equal(fresh.title, 'Nothing has been sent yet');
    assert.equal(fresh.els['dash-start'].hidden, false);
    assert.match(fresh.els['dash-emails'].innerHTML, /No emails yet/);
    // The very first email failed: its error is more use than the first steps.
    assert.equal((await shown({ status: status({ sent: 0, failed: 1 }), failed: { emails: [failure('One', 'x')] } })).title, "1 email didn't go out");
    // Mail that goes out through the SMTP settings of the server itself.
    assert.equal((await shown({ providers: { providers: [] }, latest: { emails: [mail({ provider_used: 'Default Env SMTP' })] } })).title, 'Your mail is going out');
    assert.equal((await shown({ providers: { providers: [] }, latest: { emails: [mail({ provider_used: 'Env SMTP' })] } })).title, 'No provider is switched on');
    assert.equal((await shown({ failed: { emails: [failure('One', 'x', { delivery_uncertain: true })] } })).title, '1 email may not have arrived');
  });

  test('Home says "at least" when the list of failures ends inside the last 24 hours', async () => {
    const title = async (emails) => {
      const home = makeHome({ failed: { emails } });
      await home.fetchDash();
      return home.els['dash-title'].textContent;
    };
    const failures = (n) => Array.from({ length: n }, () => failure('One', 'x'));
    assert.equal(await title(failures(99)), "99 emails didn't go out");
    assert.equal(await title(failures(100)), "At least 100 emails didn't go out");
    const old = failure('One', 'x', { updated_at: Date.now() - 25 * 3600 * 1000 });
    assert.equal(await title([...failures(99), old]), "99 emails didn't go out", 'the list reaches back far enough');
  });

  test('Home says that new mail will fail too only when nothing else can take it', () => {
    const { homeAnswer } = makeHome();
    const full = { daily_limit: 5, daily_sent_count: 5 };
    const backup = provider({ id: 'b', name: 'Backup', routing_policy: 'last_resort' });
    const failsToo = (providers, name = 'Backup') => homeAnswer({
      status: { queued: 0, sending: 0, sent: 5, failed: 1 }, latest: [], providers, failed: [failure(name, 'x')], failedLimit: 100,
    }, Date.now()).nextFailsToo;
    assert.equal(failsToo([provider(full), backup]), true);
    assert.equal(failsToo([provider({ is_active: false }), backup]), true);
    assert.equal(failsToo([provider(), backup]), false);
    assert.equal(failsToo([provider(full), backup], 'One'), false);
    assert.equal(failsToo([provider({ ...full, last_reset_date: '2020-01-01' }), backup]), false, 'the limit of an earlier day is over');
  });

  test('the route on Home follows the order in which the server asks the providers', () => {
    const { routeHtml } = makeHome();
    const html = routeHtml([
      provider({ id: 'c', name: 'Backup', routing_policy: 'last_resort', priority: 1 }), provider({ id: 'b', name: 'Second', priority: 5 }),
      provider({ id: 'a', name: 'Default', priority: 50, is_default: true, daily_limit: 100, daily_sent_count: 100 }),
      provider({ id: 'd', name: 'Asked', routing_policy: 'direct_only' }), provider({ id: 'e', name: 'Off', is_active: false }),
    ]);
    assert.deepEqual([...html.matchAll(/<b class="cut">([^<]*)/g)].map((m) => m[1]), ['Default', 'Second', 'Backup']);
    assert.match(html, /<li class="now">(?:(?!<li).)*Second.*In use now, 0 today, no limit/);
    assert.match(html, /100 of 100, full today/);
  });

  test('a list of emails names each one, with its state, for every reader', () => {
    const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const { mailList } = pickWithHelpers(HOME_FUNCTIONS, {
      esc: attr, dashEmailsLoaded: false, dashFetchSeq: 0, HOME_FAILED_LIMIT: 100, provsCache: [], ICONS: { sent: '', failed: '' }, icon: () => '',
    });
    const subject = `A "quoted" <b>subject</b> ${'and more words '.repeat(12)}end`;
    const out = mailList([mail({ id: 5, subject }), mail({ id: 6, status: 'failed', attempts: 3 })]);
    assert.equal(out.match(/<li><button type="button" class="mail" data-id="[56]"/g).length, 2);
    assert.ok(out.includes(attr(subject)), 'the whole subject, cut only by its style');
    assert.doesNotMatch(out, /<b>subject/, 'escaped');
    assert.match(out, /a@example\.com/);
    assert.match(out, />Failed<\/span><time datetime="/);
  });
});
