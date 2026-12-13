// Minimal fake HTTP email provider server for end-to-end tests.
// Accepts Resend, SendGrid, Mailgun, and Postmark API calls on 127.0.0.1:<port>,
// records each request as a JSON line to <outfile>, and responds like the real APIs.
//
// Controllable failure / latency:
//   - Credential value (api_key or server_token) === 'fail' (or starts with 'fail:') -> HTTP 500
//   - Credential value 'delay:<ms>' (e.g. 'delay:250') -> sleeps <ms> ms before responding
//   - POST /_control with JSON { delay_ms?, fail?, fail_next?, reset? } -> dynamic test control
//
// usage: node scripts/fake-provider.mjs <outfile> [port=3525]
import http from 'node:http';
import { appendFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const outFile = process.argv[2];
const port = Number(process.argv[3] || 3525);

let control = {
  delay_ms: 0,
  fail: false,
  fail_next: 0,
};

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
        control = { delay_ms: 0, fail: false, fail_next: 0 };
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

    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    const record = {
      provider: match.provider,
      method: req.method,
      path: pathname,
      headers: req.headers,
      ...(jsonBody !== undefined ? { json: jsonBody } : {}),
      ...(formBody !== undefined ? { form: formBody } : {}),
      received_at: Date.now(),
    };
    if (outFile) {
      appendFileSync(outFile, JSON.stringify(record) + '\n');
    }

    let shouldFail = cred === 'fail' || cred.startsWith('fail:') || control.fail;
    if (!shouldFail && control.fail_next > 0) {
      control.fail_next--;
      shouldFail = true;
    }

    if (shouldFail) {
      if (match.provider === 'postmark') {
        return sendJson(res, 500, { ErrorCode: 500, Message: 'Simulated Postmark failure' });
      }
      if (match.provider === 'sendgrid') {
        return sendJson(res, 500, { errors: [{ message: 'Simulated SendGrid failure' }] });
      }
      return sendJson(res, 500, { message: `Simulated ${match.provider} failure` });
    }

    const idHex = randomBytes(8).toString('hex');
    if (match.provider === 'resend') {
      return sendJson(res, 200, { id: `re_${idHex}` });
    }
    if (match.provider === 'postmark') {
      return sendJson(res, 200, { MessageID: `pm_${idHex}`, ErrorCode: 0, Message: 'OK' });
    }
    if (match.provider === 'mailgun') {
      return sendJson(res, 200, { id: `<mg_${idHex}@${match.domain}>`, message: 'Queued. Thank you.' });
    }
    if (match.provider === 'sendgrid') {
      res.writeHead(202, { 'X-Message-Id': `sg_${idHex}` });
      res.end();
      return;
    }
  } catch (err) {
    sendJson(res, 500, { error: err?.message || String(err) });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('fake-provider up on', port);
});
