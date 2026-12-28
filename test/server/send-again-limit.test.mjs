// Unit check that POST /api/emails/:id/send-again never buffers an oversized body:
// - unauthenticated callers are stopped at the /api/* gate with 401 before reading any bytes
// - callers presenting only X-API-Key (before HMAC signature check) are stopped at 4 KB with 413
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function loadWorker() {
  const { outputFiles } = await build({
    entryPoints: [`${root}src/index.ts`],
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
  const mod = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
  return mod.default;
}

const worker = await loadWorker();
const env = {
  DB: { prepare() { throw new Error('DB must not be touched for rejected send-again body'); } },
  API_KEY: 'test-key',
  API_SECRET: 'test-secret',
  SECURITY_MODE: 'full',
};
const ctx = { waitUntil() {} };

describe('send-again body size limit', () => {
  test('unauthenticated oversized body is rejected with 401 before reading any chunk', async () => {
    let readerCalled = false;
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1024)); },
    });
    const req = new Request('https://unsent.test/api/emails/1/send-again', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(1024 * 1024) },
      body,
      duplex: 'half',
    });
    const origGetReader = req.body.getReader.bind(req.body);
    req.body.getReader = () => { readerCalled = true; return origGetReader(); };
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, 'unauthorized');
    assert.equal(readerCalled, false);
  });

  test('unsigned API-key call with oversized Content-Length is refused with 413 before reading any chunk', async () => {
    let readerCalled = false;
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(1024)); },
    });
    const req = new Request('https://unsent.test/api/emails/1/send-again', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'test-key',
        'Content-Length': String(1024 * 1024),
      },
      body,
      duplex: 'half',
    });
    const origGetReader = req.body.getReader.bind(req.body);
    req.body.getReader = () => { readerCalled = true; return origGetReader(); };
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 413);
    assert.equal((await res.json()).code, 'payload_too_large');
    assert.equal(readerCalled, false);
  });

  test('unsigned API-key call with oversized streamed body is cancelled without reading it whole', async () => {
    const chunkSize = 1024;
    const totalChunks = 1024; // 1 MB total
    let pulledBytes = 0;
    let sentChunks = 0;
    let cancelled = false;
    const body = new ReadableStream({
      pull(controller) {
        if (sentChunks >= totalChunks) {
          controller.close();
          return;
        }
        sentChunks++;
        pulledBytes += chunkSize;
        controller.enqueue(new Uint8Array(chunkSize).fill(0x78));
      },
      cancel() { cancelled = true; },
    });
    const req = new Request('https://unsent.test/api/emails/1/send-again', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'test-key',
      },
      body,
      duplex: 'half',
    });
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 413);
    assert.equal((await res.json()).code, 'payload_too_large');
    assert.equal(cancelled, true, 'stream should be cancelled once limit is crossed');
    assert.ok(pulledBytes <= 8192, `expected body read to stop near 4 KB, read ${pulledBytes} bytes`);
  });

  test('unsigned API-key call with normal-sized body still reaches signature check', async () => {
    const req = new Request('https://unsent.test/api/emails/1/send-again', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'test-key',
      },
      body: JSON.stringify({ updated_at: 1 }),
    });
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 401);
    assert.equal((await res.json()).code, 'timestamp_skew');
  });
});
