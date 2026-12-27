// Minimal fake HTTP email provider server for end-to-end tests.
// Accepts Resend, SendGrid, Mailgun, and Postmark API calls on 127.0.0.1:<port>,
// records each request as a JSON line to <outfile>, and responds like the real APIs.
//
// Controllable failure / latency:
//   - Credential value (api_key or server_token) === 'fail' (or starts with 'fail:') -> HTTP 500
//   - Credential value 'delay:<ms>' (e.g. 'delay:250') -> sleeps <ms> ms before responding
//   - POST /_control with JSON { delay_ms?, fail?, fail_next?, answers?, reset? } -> dynamic test control
//     answers: { "<credential>": [answer, ...] }: one answer per request with that credential, then normal again.
//     answer: { status?, json?, delay_ms?, accept?, end?, remember? }
//       accept: true = the mail counts as accepted whatever the answer says (default: only for 2xx)
//       end: 'cut' closes the connection instead of answering, 'cut-body' breaks off inside the answer's body
//       remember: false = this answer is not stored under the Idempotency-Key
//
// Like Resend, the fake keeps the answer given under an Idempotency-Key (errors too): the same key gives the
// same answer again without a second acceptance, another body gives 409 invalid_idempotent_request, and a
// request that is still running gives 409 concurrent_idempotent_requests.
//
// Each recorded request has `accepted` (this request made the provider take the mail) and `status`.
//
// usage: node scripts/fake-provider.mjs <outfile> [port=3525]
import http from 'node:http';
import { appendFileSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';

const outFile = process.argv[2];
const port = Number(process.argv[3] || 3525);

let control = {
  delay_ms: 0,
  fail: false,
  fail_next: 0,
  answers: {},
};
const resendKeys = new Map(); // "<credential> <key>" -> { bodyHash, running, status, json }

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!m) return {};
  const boundary = m[1] || m[2];
  const raw = buf.toString('latin1');
  const delimiter = `--${boundary}`;
  const parts = raw.split(delimiter).slice(1);
  const fields = {};

  for (const part of parts) {
    if (part.startsWith('--')) break;
    const trimmed = part.startsWith('\r\n') ? part.slice(2) : part;
    const headerEnd = trimmed.indexOf('\r\n\r\n');
    if (headerEnd < 0) continue;
    const headerBlock = trimmed.slice(0, headerEnd);
    let bodyPart = trimmed.slice(headerEnd + 4);
    if (bodyPart.endsWith('\r\n')) bodyPart = bodyPart.slice(0, -2);

    const dispMatch = /content-disposition:\s*form-data;\s*([^\r\n]+)/i.exec(headerBlock);
    if (!dispMatch) continue;
    const nameMatch = /name="([^"]+)"/i.exec(dispMatch[1]);
    if (!nameMatch) continue;
    const name = nameMatch[1];
    const filenameMatch = /filename="([^"]*)"/i.exec(dispMatch[1]);

    const value = filenameMatch
      ? { filename: filenameMatch[1], size: Buffer.byteLength(bodyPart, 'latin1') }
      : Buffer.from(bodyPart, 'latin1').toString('utf8');

    if (name in fields) {
      fields[name] = Array.isArray(fields[name]) ? [...fields[name], value] : [fields[name], value];
    } else {
      fields[name] = value;
    }
  }
  return fields;
}

function extractCredential(provider, headers) {
  if (provider === 'postmark') {
    return String(headers['x-postmark-server-token'] || '');
  }
  const auth = String(headers['authorization'] || '');
  if (provider === 'mailgun' && auth.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = Buffer.from(auth.slice(6).trim(), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      return idx >= 0 ? decoded.slice(idx + 1) : decoded;
    } catch {
      return '';
    }
  }
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

function detectProvider(pathname) {
  if (pathname === '/resend/emails') return { provider: 'resend' };
  if (pathname === '/sendgrid/v3/mail/send') return { provider: 'sendgrid' };
  const mg = /^\/mailgun\/v3\/([^/]+)\/messages$/.exec(pathname);
  if (mg) return { provider: 'mailgun', domain: decodeURIComponent(mg[1]) };
  if (pathname === '/postmark/email') return { provider: 'postmark' };
  return null;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    if (pathname === '/_health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/_control' && req.method === 'POST') {
      const buf = await readBody(req);
      let body = {};
      try { body = JSON.parse(buf.toString('utf8') || '{}'); } catch {}
      if (body.reset) {
        control = { delay_ms: 0, fail: false, fail_next: 0, answers: {} };
      } else {
        if (typeof body.delay_ms === 'number' && Number.isFinite(body.delay_ms) && body.delay_ms >= 0) {
          control.delay_ms = body.delay_ms;
        }
        if (typeof body.fail === 'boolean') {
          control.fail = body.fail;
        }
        if (typeof body.fail_next === 'number' && Number.isInteger(body.fail_next) && body.fail_next >= 0) {
          control.fail_next = body.fail_next;
        }
        if (body.answers && typeof body.answers === 'object') {
          Object.assign(control.answers, structuredClone(body.answers));
        }
      }
      return sendJson(res, 200, { ok: true, control });
    }

    const match = detectProvider(pathname);
    if (!match || req.method !== 'POST') {
      return sendJson(res, 404, { error: 'Unknown fake provider route' });
    }

    const buf = await readBody(req);
    const contentType = String(req.headers['content-type'] || '');
    let jsonBody = undefined;
    let formBody = undefined;

    if (contentType.toLowerCase().includes('multipart/form-data')) {
      formBody = parseMultipart(buf, contentType);
    } else if (contentType.toLowerCase().includes('application/json')) {
      try {
        jsonBody = JSON.parse(buf.toString('utf8'));
      } catch {
        jsonBody = null;
      }
    }

    const cred = extractCredential(match.provider, req.headers);
    let delayMs = control.delay_ms;
    const delayMatch = /^delay:(\d+)$/.exec(cred);
    if (delayMatch) {
      delayMs = Math.max(delayMs, Number(delayMatch[1]));
    }
    const queryDelay = Number(url.searchParams.get('delay_ms') || '0');
    if (Number.isFinite(queryDelay) && queryDelay > 0) {
      delayMs = Math.max(delayMs, queryDelay);
    }

    const record = (accepted, status, extra = {}) => {
      if (!outFile) return;
      appendFileSync(outFile, JSON.stringify({
        provider: match.provider,
        method: req.method,
        path: pathname,
        headers: req.headers,
        ...(jsonBody !== undefined ? { json: jsonBody, raw: buf.toString('utf8') } : {}),
        ...(formBody !== undefined ? { form: formBody } : {}),
        accepted,
        status,
        ...extra,
        received_at: Date.now(),
      }) + '\n');
    };

    // Resend: look the key up before anything else.
    const key = match.provider === 'resend' ? req.headers['idempotency-key'] : undefined;
    const memoryKey = key ? `${cred} ${key}` : null;
    const bodyHash = createHash('sha256').update(buf).digest('hex');
    const known = memoryKey ? resendKeys.get(memoryKey) : undefined;
    if (known) {
      const refuse = known.bodyHash !== bodyHash ? 'invalid_idempotent_request'
        : known.running ? 'concurrent_idempotent_requests' : null;
      if (refuse) {
        record(false, 409, { refused: refuse });
        return sendJson(res, 409, { statusCode: 409, name: refuse, message: `Simulated ${refuse}` });
      }
    }

    const answer = control.answers[cred]?.shift();
    if (known && !answer) {
      record(false, known.status, { replayed: true });
      return sendJson(res, known.status, known.json);
    }
    if (memoryKey && !known) resendKeys.set(memoryKey, { bodyHash, running: true });

    if (typeof answer?.delay_ms === 'number') delayMs = answer.delay_ms;
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    let shouldFail = cred === 'fail' || cred.startsWith('fail:') || control.fail;
    if (!shouldFail && !answer && control.fail_next > 0) {
      control.fail_next--;
      shouldFail = true;
    }

    const idHex = randomBytes(8).toString('hex');
    const failure = {
      postmark: { ErrorCode: 500, Message: 'Simulated Postmark failure' },
      sendgrid: { errors: [{ message: 'Simulated SendGrid failure' }] },
    }[match.provider] || { message: `Simulated ${match.provider} failure` };
    const success = {
      resend: { id: `re_${idHex}` },
      postmark: { MessageID: `pm_${idHex}`, ErrorCode: 0, Message: 'OK' },
      mailgun: { id: `<mg_${idHex}@${match.domain}>`, message: 'Queued. Thank you.' },
      sendgrid: null,
    }[match.provider];
    const okStatus = match.provider === 'sendgrid' ? 202 : 200;

    const status = answer?.status ?? (shouldFail ? 500 : okStatus);
    const ok = status >= 200 && status < 300;
    const accepted = !known && (answer?.accept ?? ok);
    const json = answer?.json ?? (ok ? success : failure);
    if (memoryKey && !known) {
      if (accepted) resendKeys.set(memoryKey, { bodyHash, running: false, status: okStatus, json: success });
      else if (answer?.end || answer?.remember === false) resendKeys.delete(memoryKey);
      else resendKeys.set(memoryKey, { bodyHash, running: false, status, json });
    }
    record(accepted, status, accepted && success ? { id: success.id || success.MessageID } : {});

    if (answer?.end === 'cut') {
      req.socket.destroy();
      return;
    }
    if (answer?.end === 'cut-body') {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': 500 });
      res.write('{"id":');
      setTimeout(() => req.socket.destroy(), 50);
      return;
    }
    if (match.provider === 'sendgrid' && ok) {
      res.writeHead(status, { 'X-Message-Id': `sg_${idHex}` });
      res.end();
      return;
    }
    return sendJson(res, status, json, status >= 300 && status < 400 ? { Location: 'http://127.0.0.1:9/' } : {});
  } catch (err) {
    sendJson(res, 500, { error: err?.message || String(err) });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('fake-provider up on', port);
});
