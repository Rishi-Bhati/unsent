// The log view of the dashboard: labels of failed and waiting emails, and the "Send again" button.
// Runs the functions of the served page with stand-ins for the page around them.
import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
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
    return new Function(...Object.keys(all), `${code.join('\n')}\nreturn { ${names.join(', ')} };`)(...Object.values(all));
  }

  test('the page is valid JavaScript and no longer speaks of 3 tries', () => {
    new Function(js);
    assert.doesNotMatch(html, /up to 3 times|\/ 3</);
  });

  test('labels', () => {
    const { sbadge } = pick(['sbadge']);
    const cases = [
      [{ status: 'queued', attempts: 0 }, 'Staged'],
      [{ status: 'queued', attempts: 4, next_try_at: 77 }, 'Waiting for next try', '<77>'],
      [{ status: 'sending', attempts: 0 }, 'In Transit'],
      [{ status: 'sending', attempts: 3, next_try_at: 78 }, 'Waiting for confirmation', '<78>'],
      [{ status: 'sent', attempts: 1 }, 'Dispatched'],
      [{ status: 'failed', attempts: 3, delivery_uncertain: false }, 'Failed'],
      [{ status: 'failed', attempts: 3, delivery_uncertain: true }, 'Delivery uncertain'],
    ];
    for (const [email, label, time] of cases) {
      const shown = sbadge(email);
      assert.ok(shown.includes(`</span>${label}</span>`), `${label}: ${shown}`);
      assert.equal(shown.includes('next try'), !!time, shown);
      if (time) assert.ok(shown.includes(time), shown);
    }
  });

  test('"Send again" is offered for finally failed emails only', () => {
    const { errorBox } = pick(['errorBox']);
    const has = (email) => errorBox({ id: 5, error: 'x', ...email }).includes("sendEmailAgain('5',this)");
    assert.equal(has({ status: 'failed', attempts: 3 }), true);
    assert.equal(has({ status: 'failed', attempts: 3, error: null }), true);
    assert.equal(has({ status: 'failed', attempts: 2 }), false);
    assert.equal(has({ status: 'failed', attempts: 3, expires_at: Date.now() - 1 }), false, 'past its time limit');
    assert.equal(has({ status: 'failed', attempts: 3, expires_at: Date.now() + 60000 }), true);
    for (const status of ['queued', 'sending', 'sent']) assert.equal(has({ status, attempts: 5 }), false, status);
    assert.equal(errorBox({ id: 5, status: 'sent', attempts: 0 }), '');
  });

  /** Click the button; the server gives `answers` in turn, the user `confirms` or not. */
  function clicking(answers, confirms) {
    const calls = [];
    const toasts = [];
    const questions = [];
    const { sendEmailAgain } = pick(['sendEmailAgain'], {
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
    for (const name of ['dash', 'providers', 'keys', 'apiKeys', 'webhooks', 'inbound', 'logs']) {
      assert.ok(onInt.includes(name), `expected ${name} to be called, got ${onInt.join(', ')}`);
    }

    const onDash = await signIn('v-dash');
    for (const name of ['dash', 'providers', 'keys', 'apiKeys:quiet', 'logs']) {
      assert.ok(onDash.includes(name), `expected ${name} to be called, got ${onDash.join(', ')}`);
    }
    assert.ok(!onDash.includes('webhooks'), onDash.join(', '));
    assert.ok(!onDash.includes('inbound'), onDash.join(', '));
  });

  test('a failed webhook load replaces Loading…', async () => {
    const load = async (webhooksLoaded, apiImpl) => {
      const body = { innerHTML: '<tr><td colspan="6"><div class="empty-state">Loading…</div></td></tr>' };
      const toasts = [];
      const { fetchWebhooks } = pick(['fetchWebhooks', 'webhooksLoadFailed'], {
        webhooksLoaded,
        webhooksCache: [],
        setBtnBusy: () => {},
        setWebhooksSupported: () => {},
        renderWebhooks: () => {},
        renderInbound: () => {},
        api: apiImpl,
        errText: (r) => r.error,
        escWrap: (text) => `<escaped>${text}</escaped>`,
        toast: (text, ok) => toasts.push([text, ok !== false]),
        document: { getElementById: (id) => (id === 'wh-body' ? body : null) },
      });
      await fetchWebhooks();
      return { html: body.innerHTML, toasts };
    };

    const apiErr = await load(false, async () => ({ error: 'boom', _status: 500 }));
    assert.ok(!apiErr.html.includes('Loading…'), apiErr.html);
    assert.match(apiErr.html, /Could not load the webhooks: <escaped>boom<\/escaped>/);
    assert.deepEqual(apiErr.toasts, [['Error loading webhooks: boom', false]]);

    const netErr = await load(false, async () => { throw new Error('offline'); });
    assert.ok(!netErr.html.includes('Loading…'), netErr.html);
    assert.match(netErr.html, /Could not load the webhooks: <escaped>offline<\/escaped>/);

    const refreshErr = await load(true, async () => ({ error: 'boom', _status: 500 }));
    assert.match(refreshErr.html, /Loading…/, 'keeps existing table content after a first load');
  });

  test('a non-JSON webhook response shows an error and keeps loaded rows', async () => {
    const make = (apiImpl) => {
      const body = { innerHTML: '<tr><td colspan="6"><div class="empty-state">Loading…</div></td></tr>' };
      const toasts = [];
      const fns = pick(['fetchWebhooks', 'webhooksLoadFailed', 'renderWebhooks', 'errText'], {
        webhooksLoaded: false,
        webhooksCache: [],
        setBtnBusy: () => {},
        setWebhooksSupported: () => {},
        renderInbound: () => {},
        whEventsCell: () => 'events',
        whScopeLabel: () => 'scope',
        whLastCell: () => 'last',
        activeTag: () => 'active',
        api: apiImpl,
        esc: String,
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
    assert.ok(!first.body.innerHTML.includes('No webhook endpoints'), first.body.innerHTML);
    assert.match(first.body.innerHTML, /Could not load the webhooks: <escaped>Request failed<\/escaped>/);
    assert.deepEqual(first.toasts, [['Error loading webhooks: Request failed', false]]);

    let reply = { webhooks: [{ id: 'wh_1', url: 'https://example.com/hook', is_active: true }] };
    const loaded = make(async () => reply);
    await loaded.fetchWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/);

    reply = html502;
    await loaded.fetchWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/, 'keeps loaded rows');
    assert.ok(!loaded.body.innerHTML.includes('No webhook endpoints'), loaded.body.innerHTML);
    assert.deepEqual(loaded.toasts, [['Error loading webhooks: Request failed', false]]);
    loaded.renderWebhooks();
    assert.match(loaded.body.innerHTML, /https:\/\/example\.com\/hook/, 'keeps webhooksCache');
  });

  test('a failed API keys load replaces Loading… and keeps loaded rows', async () => {
    const make = (apiImpl) => {
      const body = { innerHTML: '<tr><td colspan="7"><div class="empty-state">Loading…</div></td></tr>' };
      const toasts = [];
      const fns = pick(['fetchApiKeys', 'apiKeysLoadFailed', 'renderApiKeys', 'errText'], {
        apiKeysLoaded: false,
        apiKeysCache: [],
        webhooksCache: [],
        serverApiKey: 'root_12345678',
        setBtnBusy: () => {},
        addrChipsCell: () => 'any',
        activeTag: () => 'active',
        fmtTimeCell: () => 'never',
        api: apiImpl,
        esc: String,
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
        assert.ok(!s.body.innerHTML.includes('No managed keys yet'), `${name} quiet=${quiet}: ${s.body.innerHTML}`);
        assert.match(s.body.innerHTML, /colspan="7"/, `${name} quiet=${quiet}`);
        assert.ok(
          s.body.innerHTML.includes(`Could not load the API keys: <escaped>${expected}</escaped>`),
          `${name} quiet=${quiet}: ${s.body.innerHTML}`,
        );
        if (quiet) assert.deepEqual(s.toasts, [], `${name} quiet=${quiet}`);
        else assert.deepEqual(s.toasts, [[`Error loading API keys: ${expected}`, false]], `${name} quiet=${quiet}`);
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
      assert.ok(!s.body.innerHTML.includes('No managed keys yet'), `${name}: ${s.body.innerHTML}`);
      assert.ok(!s.body.innerHTML.includes('Could not load'), `${name}: ${s.body.innerHTML}`);
      assert.deepEqual(s.toasts, [[`Error loading API keys: ${expected}`, false]], `${name} toast`);
      s.renderApiKeys(true);
      assert.match(s.body.innerHTML, /Example app/, `${name} keeps apiKeysCache`);
    }

    const unsupported = make(async () => ({ _status: 404, error: 'Not found' }));
    await unsupported.fetchApiKeys();
    assert.match(unsupported.body.innerHTML, /Managed API keys need a newer server\./);
  });
});
