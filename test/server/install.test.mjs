// install.sh on a copy of the checkout, with stand-ins for npm and wrangler: nothing is installed or deployed.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

describe('install.sh run again', () => {
  let dir;
  const file = (name) => readFileSync(join(dir, name), 'utf8');
  const script = (name, text) => { writeFileSync(join(dir, name), `#!/bin/bash\n${text}\n`); chmodSync(join(dir, name), 0o755); };
  const install = (...args) =>
    execFileSync('bash', ['install.sh', '--yes', ...args], { cwd: dir, stdio: 'pipe', env: { HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` } });

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'unsent-install-'));
    for (const f of ['install.sh', 'package.json', 'wrangler.example.toml', 'deploy-secrets.js']) copyFileSync(join(ROOT, f), join(dir, f));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
    // Only writing .dev.vars runs for real; every call is noted.
    script('bin/npm', `echo "npm $*" >> calls.log\n[ "$*" = "run secrets:deploy" ] && exec node deploy-secrets.js\nexit 0`);
    script('node_modules/.bin/wrangler', `echo "wrangler $*" >> calls.log
case "$1 $2" in
  "whoami ") echo "You are logged in: ${'a'.repeat(32)}, ${'b'.repeat(32)}" ;;
  "d1 list") echo "22222222-2222-3333-4444-555555555555 my-other-db"; echo "99999999-2222-3333-4444-555555555555 reportary-email-db-old"; echo "11111111-2222-3333-4444-555555555555 reportary-email-db" ;;
esac`);
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('--local-only writes the login where wrangler dev reads it', () => {
    install('--local-only');
    const password = /^ADMIN_PASSWORD=.+$/m.exec(file('.env'))[0];
    assert.ok(file('.dev.vars').includes(password));
    rmSync(join(dir, '.env'));
    rmSync(join(dir, '.dev.vars'));
    assert.ok(!file('calls.log').includes('--prod'));
  });

  test('a second run keeps credentials, Worker name and custom domain', () => {
    install('--worker-name', 'mail-shop', '--domain', 'unsent.example.com');
    const [env, toml] = [file('.env'), file('wrangler.toml')];
    assert.match(toml, /^name = "mail-shop"$/m);
    assert.match(toml, /pattern = "unsent\.example\.com"/);
    assert.ok(toml.indexOf('\nroutes = [') < toml.search(/^\[/m), 'below a [table] wrangler ignores routes');
    install();
    assert.equal(file('.env'), env);
    assert.equal(file('wrangler.toml'), toml);
  });

  test('a second run takes a new domain, and removes it when asked', () => {
    install('--domain', 'post.example.com');
    assert.match(file('wrangler.toml'), /pattern = "post\.example\.com"/);
    assert.match(file('wrangler.toml'), /^name = "mail-shop"$/m);
    install('--domain', '');
    assert.doesNotMatch(file('wrangler.toml'), /^routes/m);
    assert.ok(existsSync(join(dir, '.env')));
  });

  test('it takes the database with exactly this name and keeps the account in wrangler.toml', () => {
    install();
    assert.match(file('wrangler.toml'), /^database_id = "11111111-/m);
    assert.match(file('wrangler.toml'), /^account_id = "a{32}"$/m);
    writeFileSync(join(dir, 'wrangler.toml'), file('wrangler.toml').replace('a'.repeat(32), 'b'.repeat(32)));
    install();
    assert.match(file('wrangler.toml'), /^account_id = "b{32}"$/m);
  });

  test('the npm migration scripts work with any database name', () => {
    install('--db-name', 'my-other-db');
    assert.match(file('wrangler.toml'), /^binding = "DB"$/m);
    const { scripts } = JSON.parse(file('package.json'));
    for (const name of ['db:migrate:local', 'db:migrate:prod']) assert.match(scripts[name], /migrations apply DB /);
  });
});
