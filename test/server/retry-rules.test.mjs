// Unit tests of the pure retry rules (no worker needed).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyHttpStatus, classifySmtpError } from '../../src/retry.ts';

describe('what an answer means', () => {
  test('HTTP status codes', () => {
    const expected = {
      temporary: [429, 500, 503, 521, 522, 523, 530],
      unknown: [501, 502, 504, 505, 520, 524, 525, 599],
      permanent: [300, 301, 302, 307, 308, 400, 401, 403, 404, 409, 413, 422],
    };
    for (const [outcome, statuses] of Object.entries(expected)) {
      for (const status of statuses) assert.equal(classifyHttpStatus(status), outcome, `HTTP ${status}`);
    }
  });

  test('SMTP replies before the message text was handed over', () => {
    const cases = [
      ['Invalid RCPT TO: <a@example.com> 550 5.1.1 no such user\r\n', 'permanent'],
      ['Invalid RCPT TO: <a@example.com> NOTIFY=NEVER 550 no such user\r\n', 'permanent'],
      ['Invalid RCPT TO: < 550 @example.com> 450 try later\r\n', 'temporary'],
      ['Invalid MAIL FROM: <a@example.com>  553 sender not allowed\r\n', 'permanent'],
      ['Invalid MAIL FROM: <a@example.com>  421 busy\r\n', 'temporary'],
      ['Failed to send DATA: 554 no\r\n', 'permanent'],
      ['Failed to plain authentication: 535 5.7.8 bad login\r\n', 'permanent'],
      ['Failed to cram-md5 authentication: 535 bad login\r\n', 'permanent'],
      ['Failed to plain authentication: 454 temporary problem\r\n', 'temporary'],
      ['Failed to connect to SMTP server: 554 go away\r\n', 'permanent'],
      ['Socket timeout!', 'temporary'],
      ['Timeout while waiting for smtp server response', 'temporary'],
      ['proxy request failed, cannot connect to the specified address', 'temporary'],
      ['connect to 192.0.2.1 550 failed', 'temporary'],
    ];
    for (const [message, outcome] of cases) assert.equal(classifySmtpError(message, false), outcome, message);
  });

  test('SMTP problems after the message text was handed over', () => {
    const cases = [
      ['Failed send email body: 554 rejected\r\n', 'permanent'],
      ['Failed send email body: 451 try later\r\n', 'temporary'],
      ['Failed send email body: 354 what\r\n', 'unknown'],
      ['Timeout while waiting for smtp server response', 'unknown'],
      ['Connection closed by the SMTP server', 'unknown'],
      ['WorkerMailer is shutting down', 'unknown'],
    ];
    for (const [message, outcome] of cases) assert.equal(classifySmtpError(message, true), outcome, message);
  });
});
