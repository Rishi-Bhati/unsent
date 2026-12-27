// The webhook dispatcher and the email queue run every minute, so their queries must not read all that waits
// again and again. This takes the statements they really run and asks SQLite how it would run them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** A file of src/ for Node.js; the Workers-only socket module is left empty, nothing here uses it. */
async function load(file) {
  const { outputFiles } = await build({
    entryPoints: [`${root}src/${file}`],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
    plugins: [{
      name: 'no-sockets',
      setup(b) {
        b.onResolve({ filter: /^cloudflare:sockets$/ }, () => ({ path: 'sockets', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const connect = undefined;' }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

/** The statements of one dispatcher run on an empty queue. */
async function statementsOfRun(env) {
  const { dispatchDueWebhookDeliveries } = await load('webhooks.ts');
  const statements = [];
  const statement = { bind: () => statement, run: async () => ({ meta: { changes: 0 } }), all: async () => ({ results: [] }) };
  const DB = { prepare: (sql) => { statements.push(sql); return statement; } };
  await dispatchDueWebhookDeliveries({ ...env, DB });
  return statements;
}

/** An empty database, as a function that returns the steps in which SQLite would run a statement. */
function planner() {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(`${root}migrations`).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`${root}migrations/${file}`, 'utf8'));
  }
  return (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();
}

test('a dispatcher run does not read the whole queue of waiting deliveries', async () => {
  const plan = planner();

  const [switchedOff, due, ...rest] = await statementsOfRun({});
  assert.deepEqual(rest, []);

  // While received mail is off, only received-mail rows are looked at, not every waiting event.
  assert.match(switchedOff, /UPDATE webhook_deliveries/);
  assert.match(plan(switchedOff).map((r) => r.detail).join('\n'), /USING INDEX idx_webhook_deliveries_received_age /);

  // Other events are read in index order up to the limit. Reading all of them first shows as a sort.
  const steps = plan(due);
  const scan = steps.find((r) => /^SEARCH d USING INDEX idx_webhook_deliveries_due /.test(r.detail));
  assert.ok(scan, steps.map((r) => r.detail).join('\n'));
  const siblings = steps.filter((r) => r.parent === scan.parent).map((r) => r.detail);
  assert.ok(!siblings.some((d) => d.includes('TEMP B-TREE')), siblings.join('\n'));
});

test('a queue run looks through the waiting emails once, not again for each email it sends', async () => {
  const plan = planner();
  const { processQueue } = await load('queue.ts');
  const statements = [];
  const statement = { bind: () => statement, run: async () => ({ meta: { changes: 0 } }), all: async () => ({ results: [] }), first: async () => null };
  // Two emails that end at once, because their recipients can't be read.
  const waiting = [1, 2].map((id) => ({ id, status: 'sending', to_json: 'not JSON', subject: 's', body: 'b', attempts: 0, failover_history: null, created_at: Date.now(), updated_at: Date.now() }));
  const isPick = (sql) => /UPDATE emails\s+SET status = 'sending'/.test(sql);
  const DB = {
    prepare: (sql) => {
      statements.push(sql);
      return isPick(sql) ? { bind: () => ({ first: async () => waiting.shift() ?? null }) } : statement;
    },
    batch: async (list) => list.map(() => ({ meta: { changes: 1 }, results: [] })),
  };
  await processQueue({ DB });

  const plans = statements.map((sql) => ({ sql, steps: plan(sql).map((r) => r.detail).join('\n') }));
  assert.equal(plans.filter((p) => p.steps.includes('idx_emails_next_try')).length, 1);
  const pick = plans.filter((p) => isPick(p.sql));
  assert.equal(pick.length, 3); // two emails, and one look that finds nothing
  assert.match(pick[0].steps, /SEARCH emails USING INTEGER PRIMARY KEY/);
  assert.doesNotMatch(pick[0].steps, /SCAN emails|idx_emails_(next_try|status)/);
});

for (const failing of ['reading the webhooks', 'storing the event']) {
  test(`an event is still stored for the webhooks if ${failing} fails once`, async () => {
    const { emitEmailWebhook } = await load('webhooks.ts');
    let failures = 1;
    const mayFail = (step) => { if (step === failing && failures-- > 0) throw new Error('D1_ERROR: made up'); };
    const stored = [];
    const webhook = { id: 1, is_active: 1, api_key_id: null, events_json: '["email.opened"]' };
    const DB = {
      prepare: () => ({
        all: async () => { mayFail('reading the webhooks'); return { results: [webhook] }; },
        bind: (...values) => values,
      }),
      batch: async (list) => { mayFail('storing the event'); stored.push(...list); return []; },
    };
    const email = { id: 7, to_json: '["anna@example.com"]', subject: 's' };
    const rows = await emitEmailWebhook({ DB }, { email, type: 'email.opened', status: 'sent', fromEmail: 'news@example.com', attempts: 1, provider: 'p' });
    assert.equal(rows, 1);
    assert.equal(stored.length, 1);
  });
}
