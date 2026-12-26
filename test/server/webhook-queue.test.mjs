// The dispatcher runs every minute, so its queries must not read the whole queue of waiting webhook
// deliveries. This takes the statements it really runs and asks SQLite how it would run them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** src/webhooks.ts for Node.js; the Workers-only socket module is left empty, nothing here uses it. */
async function loadWebhooks() {
  const { outputFiles } = await build({
    entryPoints: [`${root}src/webhooks.ts`],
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
  const { dispatchDueWebhookDeliveries } = await loadWebhooks();
  const statements = [];
  const statement = { bind: () => statement, run: async () => ({ meta: { changes: 0 } }), all: async () => ({ results: [] }) };
  const DB = { prepare: (sql) => { statements.push(sql); return statement; } };
  await dispatchDueWebhookDeliveries({ ...env, DB });
  return statements;
}

test('a dispatcher run does not read the whole queue of waiting deliveries', async () => {
  const db = new DatabaseSync(':memory:');
  for (const file of readdirSync(`${root}migrations`).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(`${root}migrations/${file}`, 'utf8'));
  }
  const plan = (sql) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all();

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
