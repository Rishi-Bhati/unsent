import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function loadModule(relPath) {
  const { outputFiles } = await build({
    entryPoints: [`${root}${relPath}`],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
    plugins: [{
      name: 'stub-sockets',
      setup(b) {
        b.onResolve({ filter: /^cloudflare:sockets$/ }, () => ({ path: 'sockets', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const connect = () => { throw new Error("unused"); };' }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
}

const providersMod = await loadModule('src/providers.ts');
const sendersMod = await loadModule('src/senders.ts');

function createDb(hook = () => {}) {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(`${root}migrations`).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(`${root}migrations/${file}`, 'utf8'));
  }

  const queries = [];
  const runHook = async (kind, sql, values) => {
    queries.push({ kind, sql, values });
    await hook({ kind, sql, values, sqlite });
  };

  const statement = (sql, values = []) => ({
    sql,
    values,
    bind: (...bound) => statement(sql, bound),
    first: async () => {
      await runHook('first', sql, values);
      return sqlite.prepare(sql).get(...values) ?? null;
    },
    all: async () => {
      await runHook('all', sql, values);
      return { results: sqlite.prepare(sql).all(...values) };
    },
    run: async () => {
      await runHook('run', sql, values);
      const res = sqlite.prepare(sql).run(...values);
      return { meta: { changes: Number(res.changes) } };
    },
  });

  return {
    sqlite,
    queries,
    d1: {
      prepare: (sql) => statement(sql),
      batch: async (list) => {
        sqlite.exec('BEGIN');
        try {
          const out = [];
          for (const s of list) {
            await runHook('run', s.sql, s.values);
            out.push({ meta: { changes: Number(sqlite.prepare(s.sql).run(...s.values).changes) } });
          }
          sqlite.exec('COMMIT');
          return out;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    },
    row: (id = 'p1') => {
      const r = sqlite.prepare('SELECT daily_limit, daily_sent_count, last_reset_date FROM providers WHERE id = ?1').get(id);
      return r ? { ...r } : undefined;
    },
    seed: ({ id = 'p1', daily_limit = 2, daily_sent_count = 2, last_reset_date = '2026-06-01', is_active = 1 } = {}) => {
      const now = Date.parse('2026-06-01T12:00:00Z');
      sqlite.prepare(`
        INSERT INTO providers (
          id, name, type, credentials_json, from_email, from_name,
          priority, routing_policy, is_default, daily_limit, daily_sent_count, last_reset_date,
          is_active, created_at, updated_at
        ) VALUES (?1, ?2, 'resend', '{}', 'sender@example.com', 'Sender', 1, 'priority', 1, ?3, ?4, ?5, ?6, ?7, ?7)
      `).run(id, `Provider ${id}`, daily_limit, daily_sent_count, last_reset_date, is_active, now);
    },
    forceNullResetDate: (id = 'p1') => {
      // Schema has NOT NULL DEFAULT '', so rebuild the table without NOT NULL to test the SQL NULL guard.
      sqlite.exec(`
        ALTER TABLE providers RENAME TO providers_old;
        CREATE TABLE providers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          credentials_json TEXT NOT NULL,
          from_email TEXT NOT NULL,
          from_name TEXT,
          priority INTEGER NOT NULL DEFAULT 1,
          routing_policy TEXT NOT NULL DEFAULT 'priority',
          is_default INTEGER NOT NULL DEFAULT 0,
          daily_limit INTEGER NOT NULL DEFAULT 0,
          daily_sent_count INTEGER NOT NULL DEFAULT 0,
          last_reset_date TEXT DEFAULT '',
          is_active INTEGER NOT NULL DEFAULT 1,
          events_from_provider_id TEXT,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO providers SELECT id, name, type, credentials_json, from_email, from_name,
          priority, routing_policy, is_default, daily_limit, daily_sent_count, last_reset_date,
          is_active, events_from_provider_id, created_at, updated_at FROM providers_old;
        DROP TABLE providers_old;
      `);
      sqlite.prepare('UPDATE providers SET last_reset_date = NULL WHERE id = ?1').run(id);
    },
    resetUpdates: () => queries.filter((q) => q.kind === 'run' && q.sql.includes('SET daily_sent_count = 0')),
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

async function withFakeClock(initialIso, fn) {
  const RealDate = globalThis.Date;
  let currentMs = RealDate.parse(initialIso);
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(currentMs);
      else super(...args);
    }
    static now() { return currentMs; }
  }
  globalThis.Date = FakeDate;
  try {
    return await fn((iso) => { currentMs = RealDate.parse(iso); });
  } finally {
    globalThis.Date = RealDate;
  }
}

describe('daily count midnight reset (interleaving)', () => {
  test('getActiveProviders must not roll last_reset_date back across midnight or allow > daily_limit in one day', async () => {
    await withFakeClock('2026-06-01T23:59:59.900Z', async (setTime) => {
      const enteredSelect = deferred();
      const releaseA = deferred();
      let pausedA = false;
      const db = createDb(async ({ kind, sql }) => {
        if (!pausedA && kind === 'all' && sql.includes('FROM providers')) {
          pausedA = true;
          enteredSelect.resolve();
          await releaseA.promise;
        }
      });
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-06-01' });

      // Request A reads today = 2026-06-01, then pauses before reading the providers row.
      const reqA = providersMod.getActiveProviders(db.d1);
      await enteredSelect.promise;

      // Midnight passes; Request B resets row to 2026-06-02 with count 0.
      setTime('2026-06-02T00:00:00.100Z');
      const listB = await providersMod.getActiveProviders(db.d1);
      assert.equal(listB[0].last_reset_date, '2026-06-02');
      assert.equal(listB[0].daily_sent_count, 0);

      // Two places are reserved on 2026-06-02 (limit = 2).
      let takenOnDay2 = 0;
      for (let i = 0; i < 2; i++) {
        if (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) takenOnDay2++;
      }
      assert.equal(takenOnDay2, 2);

      // Now Request A resumes: it reads row (2026-06-02, 2) with stale today = 2026-06-01.
      releaseA.resolve();
      const listA = await reqA;
      const rowAfterA = db.row('p1');

      // A subsequent request on 2026-06-02 tries to send again.
      const listC = await providersMod.getActiveProviders(db.d1);
      while (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) {
        takenOnDay2++;
      }
      const rowAfterC = db.row('p1');

      assert.deepEqual(
        { date: rowAfterA.last_reset_date, count: rowAfterA.daily_sent_count },
        { date: '2026-06-02', count: 2 },
        `after stale request A: expected row (2026-06-02, 2), got (${rowAfterA.last_reset_date}, ${rowAfterA.daily_sent_count}); places taken on 2026-06-02 = ${takenOnDay2} against daily_limit = 2; row after C = (${rowAfterC.last_reset_date}, ${rowAfterC.daily_sent_count})`
      );
      assert.equal(
        takenOnDay2,
        2,
        `expected 2 places taken on 2026-06-02 against daily_limit = 2, got ${takenOnDay2}`
      );
      assert.equal(listA[0].last_reset_date, '2026-06-02');
      assert.equal(listA[0].daily_sent_count, 2);
      assert.equal(listC[0].last_reset_date, '2026-06-02');
      assert.equal(listC[0].daily_sent_count, 2);
      assert.equal(db.resetUpdates().length, 1, 'only one reset UPDATE should run');
    });
  });

  test('getProviderById must not roll last_reset_date back across midnight or allow > daily_limit in one day', async () => {
    await withFakeClock('2026-06-01T23:59:59.900Z', async (setTime) => {
      const beforeUpdate = deferred();
      const releaseA = deferred();
      let pausedA = false;
      const db = createDb(async ({ kind, sql }) => {
        if (!pausedA && kind === 'run' && sql.includes('SET daily_sent_count = 0')) {
          pausedA = true;
          beforeUpdate.resolve();
          await releaseA.promise;
        }
      });
      // Row is still on 2026-05-31 so Request A decides to reset to 2026-06-01 and pauses before UPDATE.
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-05-31' });

      const reqA = providersMod.getProviderById(db.d1, 'p1');
      await beforeUpdate.promise;

      // Midnight passes; Request B reads 2026-05-31 and resets row to 2026-06-02 with count 0.
      setTime('2026-06-02T00:00:00.100Z');
      const provB = await providersMod.getProviderById(db.d1, 'p1');
      assert.equal(provB.last_reset_date, '2026-06-02');
      assert.equal(provB.daily_sent_count, 0);

      // Two places are reserved on 2026-06-02 (limit = 2).
      let takenOnDay2 = 0;
      for (let i = 0; i < 2; i++) {
        if (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) takenOnDay2++;
      }
      assert.equal(takenOnDay2, 2);

      // Now Request A resumes its delayed UPDATE with stale today = 2026-06-01.
      releaseA.resolve();
      const provA = await reqA;
      const rowAfterA = db.row('p1');

      // A subsequent request on 2026-06-02 tries to send again.
      const provC = await providersMod.getProviderById(db.d1, 'p1');
      while (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) {
        takenOnDay2++;
      }
      const rowAfterC = db.row('p1');

      assert.deepEqual(
        { date: rowAfterA.last_reset_date, count: rowAfterA.daily_sent_count },
        { date: '2026-06-02', count: 2 },
        `after stale request A: expected row (2026-06-02, 2), got (${rowAfterA.last_reset_date}, ${rowAfterA.daily_sent_count}); places taken on 2026-06-02 = ${takenOnDay2} against daily_limit = 2; row after C = (${rowAfterC.last_reset_date}, ${rowAfterC.daily_sent_count})`
      );
      assert.equal(
        takenOnDay2,
        2,
        `expected 2 places taken on 2026-06-02 against daily_limit = 2, got ${takenOnDay2}`
      );
      assert.equal(provA.last_reset_date, '2026-06-02');
      assert.equal(provA.daily_sent_count, 2);
      assert.equal(provC.last_reset_date, '2026-06-02');
      assert.equal(provC.daily_sent_count, 2);
    });
  });
});

describe('daily count midnight reset (cases and edge conditions)', () => {
  test('normal first request of a new day resets once and same-day calls make no extra DB queries', async () => {
    await withFakeClock('2026-06-02T00:00:01.000Z', async () => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 5, daily_sent_count: 5, last_reset_date: '2026-06-01' });

      const first = await providersMod.getActiveProviders(db.d1);
      assert.equal(first[0].last_reset_date, '2026-06-02');
      assert.equal(first[0].daily_sent_count, 0);
      assert.deepEqual(db.row('p1'), { daily_limit: 5, daily_sent_count: 0, last_reset_date: '2026-06-02' });
      assert.equal(db.queries.length, 2, 'first request of new day: SELECT + UPDATE only (no re-read)');

      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
      db.queries.length = 0;

      const second = await providersMod.getActiveProviders(db.d1);
      assert.equal(second[0].last_reset_date, '2026-06-02');
      assert.equal(second[0].daily_sent_count, 1);
      assert.equal(db.queries.length, 1, 'normal same-day getActiveProviders: single SELECT only');

      db.queries.length = 0;
      const byId = await providersMod.getProviderById(db.d1, 'p1');
      assert.equal(byId.last_reset_date, '2026-06-02');
      assert.equal(byId.daily_sent_count, 1);
      assert.equal(db.queries.length, 1, 'normal same-day getProviderById: single SELECT only');
    });
  });

  test('losing a same-day reset race refreshes daily_sent_count and last_reset_date from the database', async () => {
    await withFakeClock('2026-06-02T00:00:00.100Z', async () => {
      const beforeUpdate = deferred();
      const releaseA = deferred();
      let paused = false;
      const db = createDb(async ({ kind, sql }) => {
        if (!paused && kind === 'run' && sql.includes('SET daily_sent_count = 0')) {
          paused = true;
          beforeUpdate.resolve();
          await releaseA.promise;
        }
      });
      db.seed({ id: 'p1', daily_limit: 3, daily_sent_count: 3, last_reset_date: '2026-06-01' });

      const reqA = providersMod.getActiveProviders(db.d1);
      await beforeUpdate.promise;

      const listB = await providersMod.getActiveProviders(db.d1);
      assert.equal(listB[0].daily_sent_count, 0);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);

      releaseA.resolve();
      const listA = await reqA;
      // Must NOT keep stale count 3 from initial SELECT, nor assume count 0!
      assert.equal(listA[0].last_reset_date, '2026-06-02');
      assert.equal(listA[0].daily_sent_count, 2);
      assert.deepEqual(db.row('p1'), { daily_limit: 3, daily_sent_count: 2, last_reset_date: '2026-06-02' });
    });
  });

  test('losing a reset race to a newer day refreshes both date and count from the database (and buildSenders reports it)', async () => {
    await withFakeClock('2026-06-01T23:59:59.900Z', async (setTime) => {
      const beforeUpdate = deferred();
      const releaseA = deferred();
      let paused = false;
      const db = createDb(async ({ kind, sql }) => {
        if (!paused && kind === 'run' && sql.includes('SET daily_sent_count = 0')) {
          paused = true;
          beforeUpdate.resolve();
          await releaseA.promise;
        }
      });
      db.seed({ id: 'p1', daily_limit: 3, daily_sent_count: 3, last_reset_date: '2026-05-31' });

      const reqA = sendersMod.buildSenders({ DB: db.d1 }, null);
      await beforeUpdate.promise;

      setTime('2026-06-02T00:00:00.100Z');
      await providersMod.getProviderById(db.d1, 'p1');
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);

      releaseA.resolve();
      const senders = await reqA;
      assert.equal(senders.senders[0].providers[0].daily_sent_today, 2);
      assert.deepEqual(db.row('p1'), { daily_limit: 3, daily_sent_count: 2, last_reset_date: '2026-06-02' });
    });
  });

  test('three concurrent requests at midnight in every commit order reset once and keep accurate counts', async () => {
    // Each request starts with day label d1 ('2026-06-01') or d2 ('2026-06-02') before pausing at UPDATE.
    const orders = [
      [0, 1, 2], [0, 2, 1],
      [1, 0, 2], [1, 2, 0],
      [2, 0, 1], [2, 1, 0],
    ];
    for (const order of orders) {
      for (const fnName of ['getActiveProviders', 'getProviderById']) {
        await withFakeClock('2026-06-01T23:59:59.900Z', async (setTime) => {
          const gates = [deferred(), deferred(), deferred()];
          const arrived = [deferred(), deferred(), deferred()];
          let idx = 0;
          const db = createDb(async ({ kind, sql }) => {
            if (kind === 'run' && sql.includes('SET daily_sent_count = 0')) {
              const my = idx++;
              if (my < 3) {
                arrived[my].resolve();
                await gates[my].promise;
              }
            }
          });
          db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-05-31' });

          const callFn = () => fnName === 'getActiveProviders'
            ? providersMod.getActiveProviders(db.d1).then((r) => r[0])
            : providersMod.getProviderById(db.d1, 'p1');

          // Req 0 takes today = 2026-06-01; Req 1 and Req 2 take today = 2026-06-02.
          const p0 = callFn();
          await arrived[0].promise;

          setTime('2026-06-02T00:00:00.100Z');
          const p1 = callFn();
          await arrived[1].promise;
          const p2 = callFn();
          await arrived[2].promise;

          const promises = [p0, p1, p2];
          let takenOnDay2 = 0;
          let releasedDay2 = false;
          for (const who of order) {
            gates[who].resolve();
            const rec = await promises[who];
            const row = db.row('p1');
            assert.equal(rec.last_reset_date, row.last_reset_date, `order=${order} fn=${fnName} req=${who}: memory date must match DB`);
            assert.equal(rec.daily_sent_count, row.daily_sent_count, `order=${order} fn=${fnName} req=${who}: memory count must match DB`);
            if (!releasedDay2 && row.last_reset_date === '2026-06-02') {
              releasedDay2 = true;
              while (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) takenOnDay2++;
            }
          }

          // Finish day 2 check after all three completed.
          await callFn();
          while (await providersMod.reserveProviderDailyQuota(db.d1, 'p1')) takenOnDay2++;
          assert.equal(takenOnDay2, 2, `order=${order} fn=${fnName}: expected 2 places taken on 2026-06-02, got ${takenOnDay2}`);
          assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-06-02' });
        });
      }
    }
  });

  test('empty string and NULL last_reset_date both reset forward to today', async () => {
    await withFakeClock('2026-06-02T08:00:00.000Z', async () => {
      for (const fnName of ['getActiveProviders', 'getProviderById']) {
        const db = createDb();
        db.seed({ id: 'p_empty', daily_limit: 5, daily_sent_count: 4, last_reset_date: '' });
        const recEmpty = fnName === 'getActiveProviders'
          ? (await providersMod.getActiveProviders(db.d1))[0]
          : await providersMod.getProviderById(db.d1, 'p_empty');
        assert.equal(recEmpty.last_reset_date, '2026-06-02');
        assert.equal(recEmpty.daily_sent_count, 0);
        assert.deepEqual(db.row('p_empty'), { daily_limit: 5, daily_sent_count: 0, last_reset_date: '2026-06-02' });

        const dbNull = createDb();
        dbNull.seed({ id: 'p_null', daily_limit: 5, daily_sent_count: 4, last_reset_date: '' });
        dbNull.forceNullResetDate('p_null');
        assert.equal(dbNull.row('p_null').last_reset_date, null);
        const recNull = fnName === 'getActiveProviders'
          ? (await providersMod.getActiveProviders(dbNull.d1))[0]
          : await providersMod.getProviderById(dbNull.d1, 'p_null');
        assert.equal(recNull.last_reset_date, '2026-06-02');
        assert.equal(recNull.daily_sent_count, 0);
        assert.deepEqual(dbNull.row('p_null'), { daily_limit: 5, daily_sent_count: 0, last_reset_date: '2026-06-02' });
      }
    });
  });

  test('row with a newer day than today is left untouched with no extra DB call', async () => {
    await withFakeClock('2026-06-01T23:59:59.000Z', async () => {
      for (const fnName of ['getActiveProviders', 'getProviderById']) {
        const db = createDb();
        db.seed({ id: 'p1', daily_limit: 5, daily_sent_count: 3, last_reset_date: '2026-06-02' });

        const rec = fnName === 'getActiveProviders'
          ? (await providersMod.getActiveProviders(db.d1))[0]
          : await providersMod.getProviderById(db.d1, 'p1');
        assert.equal(rec.last_reset_date, '2026-06-02');
        assert.equal(rec.daily_sent_count, 3);
        assert.deepEqual(db.row('p1'), { daily_limit: 5, daily_sent_count: 3, last_reset_date: '2026-06-02' });
        assert.equal(db.queries.length, 1, `${fnName}: must make no UPDATE or re-read when row is already newer`);
      }
    });
  });

  test('row deleted between SELECT and UPDATE does not crash or claim today', async () => {
    await withFakeClock('2026-06-02T00:00:01.000Z', async () => {
      const db = createDb(({ kind, sql, sqlite }) => {
        if (kind === 'run' && sql.includes('SET daily_sent_count = 0')) {
          sqlite.prepare('DELETE FROM providers WHERE id = ?1').run('p1');
        }
      });
      db.seed({ id: 'p1', daily_limit: 5, daily_sent_count: 4, last_reset_date: '2026-06-01' });

      const rec = await providersMod.getProviderById(db.d1, 'p1');
      assert.equal(rec.last_reset_date, '2026-06-01');
      assert.equal(rec.daily_sent_count, 4);
      assert.equal(db.row('p1'), undefined);
    });
  });
});

describe('releaseProviderDailyQuota across midnight UTC', () => {
  test('a send reserved before 00:00 UTC that fails after rollover does not lower the new day count', async () => {
    await withFakeClock('2026-06-01T23:59:59.000Z', async (setTime) => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-01' });

      // Pre-midnight send reserves slot 2/2 on 2026-06-01.
      const resA = await providersMod.reserveProviderDailyQuotaWithDate(db.d1, 'p1');
      assert.deepEqual(resA, { reserved: true, resetDate: '2026-06-01' });
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-06-01' });

      // Midnight passes; new-day request resets and fills 2026-06-02 (2/2).
      setTime('2026-06-02T00:00:01.000Z');
      await providersMod.getActiveProviders(db.d1);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-06-02' });

      // Pre-midnight send fails now and releases with its reserved date.
      await providersMod.releaseProviderDailyQuota(db.d1, 'p1', resA.resetDate);
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 2, last_reset_date: '2026-06-02' });
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), false);
    });
  });

  test('same-day release still returns the reserved slot', async () => {
    await withFakeClock('2026-06-01T12:00:00.000Z', async () => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-01' });

      const res = await providersMod.reserveProviderDailyQuotaWithDate(db.d1, 'p1');
      assert.deepEqual(res, { reserved: true, resetDate: '2026-06-01' });
      assert.equal(db.row('p1').daily_sent_count, 2);

      await providersMod.releaseProviderDailyQuota(db.d1, 'p1', res.resetDate);
      assert.equal(db.row('p1').daily_sent_count, 1);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);
    });
  });

  test('reserve returns the actual row date when rollover happened between read and reserve', async () => {
    await withFakeClock('2026-06-01T23:59:59.000Z', async (setTime) => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-01' });

      // Send A read provider on 2026-06-01; before it reserves, midnight rolls over and Send B uses 1 slot.
      await providersMod.getActiveProviders(db.d1);
      setTime('2026-06-02T00:00:01.000Z');
      await providersMod.getActiveProviders(db.d1);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);

      const resA = await providersMod.reserveProviderDailyQuotaWithDate(db.d1, 'p1');
      assert.deepEqual(resA, { reserved: true, resetDate: '2026-06-02' });
      assert.equal(db.row('p1').daily_sent_count, 2);

      // Releasing Send A releases its actual 2026-06-02 slot, leaving Send B's 1 counted.
      await providersMod.releaseProviderDailyQuota(db.d1, 'p1', resA.resetDate);
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-02' });
    });
  });

  test('release with NULL reserved date does not lower a rolled-over day count', async () => {
    await withFakeClock('2026-06-01T23:59:59.000Z', async (setTime) => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 0, last_reset_date: '2026-06-01' });
      db.forceNullResetDate('p1');

      const resA = await providersMod.reserveProviderDailyQuotaWithDate(db.d1, 'p1');
      assert.deepEqual(resA, { reserved: true, resetDate: null });

      setTime('2026-06-02T00:00:01.000Z');
      await providersMod.getActiveProviders(db.d1);
      assert.equal(await providersMod.reserveProviderDailyQuota(db.d1, 'p1'), true);

      await providersMod.releaseProviderDailyQuota(db.d1, 'p1', resA.resetDate);
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-02' });
    });
  });

  test('release after midnight before rollover lowers yesterday and next read still resets to 0', async () => {
    await withFakeClock('2026-06-01T23:59:59.000Z', async (setTime) => {
      const db = createDb();
      db.seed({ id: 'p1', daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-01' });

      const resA = await providersMod.reserveProviderDailyQuotaWithDate(db.d1, 'p1');
      setTime('2026-06-02T00:00:01.000Z');
      await providersMod.releaseProviderDailyQuota(db.d1, 'p1', resA.resetDate);
      assert.deepEqual(db.row('p1'), { daily_limit: 2, daily_sent_count: 1, last_reset_date: '2026-06-01' });

      const active = await providersMod.getActiveProviders(db.d1);
      assert.equal(active[0].last_reset_date, '2026-06-02');
      assert.equal(active[0].daily_sent_count, 0);
    });
  });
});
