// Unit tests of the pure retry rules (no worker needed).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  canRepeat, classifyHttpStatus, classifySmtpError, decideCutOff, dueSql, finalAttempts, gapAfter, historyForSendAgain,
  isLastTry, isUncertain, needsConfirmation, nextResendKey, nextTryAt, publicHistory, readHistory, writeHistory,
} from '../../src/retry.ts';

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

describe('history of the tries', () => {
  const entry = (extra) => ({ provider: 'P', type: 'postmark', error: 'e', timestamp: 1000, ...extra });

  test('broken or missing histories read as empty', () => {
    for (const json of [null, undefined, '', '{', '{}', '3', '[null, 1]']) assert.deepEqual(readHistory(json), []);
  });

  test('the public form has no internal fields, picks or open entries', () => {
    const stored = JSON.stringify([
      entry({ outcome: 'temporary', provider_id: 'p', key: 'k-1', from_email: 'a@example.com', credentials_hash: 'h', repeatable: false }),
      entry({ outcome: 'trying' }),
      entry({ outcome: 'temporary', picked: true }),
    ]);
    assert.deepEqual(JSON.parse(publicHistory(stored)), [entry({ outcome: 'temporary' })]);
    assert.equal(publicHistory(JSON.stringify([entry({ outcome: 'trying' })])), null);
    assert.equal(publicHistory(null), null);
  });

  test('is capped, but keeps the newest key', () => {
    const entries = [entry({ key: 'unsent-1-2-7', outcome: 'temporary' }), ...Array.from({ length: 80 }, () => entry())];
    const kept = JSON.parse(writeHistory(entries));
    assert.equal(kept.length, 51);
    assert.equal(nextResendKey({ id: 1, created_at: 2 }, kept), 'unsent-1-2-8');
    assert.equal(nextResendKey({ id: 1, created_at: 2 }, []), 'unsent-1-2-1');
  });

  test('uncertain: finally failed after an open or unknown answer', () => {
    const row = (status, outcome) => ({ status, failover_history: JSON.stringify([entry({ outcome })]) });
    assert.equal(isUncertain(row('failed', 'unknown')), true);
    assert.equal(isUncertain(row('failed', 'trying')), true);
    assert.equal(isUncertain(row('failed', 'permanent')), false);
    assert.equal(isUncertain(row('failed', undefined)), false);
    assert.equal(isUncertain(row('sending', 'unknown')), false);
  });

  test('repeats only at Resend, with a key, for 23 hours', () => {
    const open = entry({ type: 'resend', key: 'k-1' });
    const end = open.timestamp + 23 * 3_600_000;
    assert.equal(canRepeat(open, end - 1), true);
    assert.equal(canRepeat(open, end), false);
    assert.equal(canRepeat({ ...open, repeatable: false }, 2000), false);
    assert.equal(canRepeat({ ...open, key: undefined }, 2000), false);
    assert.equal(canRepeat({ ...open, type: 'postmark' }, 2000), false);
  });

  test('a cut-off worker', () => {
    const next = (entries, updatedAt = 1000) => decideCutOff(entries && JSON.stringify(entries), updatedAt, 400_000).next;
    const picked = entry({ timestamp: 1000, outcome: 'temporary', picked: true });
    assert.equal(next(null), 'uncertain');
    assert.equal(next([entry({ outcome: 'temporary' })], 1001), 'uncertain');
    assert.equal(next([picked]), 'queue');
    assert.equal(next([entry({ outcome: 'permanent' })]), 'queue');
    assert.equal(next([entry({ outcome: 'trying' })]), 'uncertain');
    assert.equal(next([entry({ type: 'resend', key: 'k-1', outcome: 'trying' })]), 'repeat');
    // Cut off during a repeat: the entry is older than the pick.
    assert.equal(next([entry({ type: 'resend', key: 'k-1', outcome: 'unknown', timestamp: 5 }), picked]), 'repeat');
  });

  test('a clean-up that is cut off itself: the next one decides the same', () => {
    const resend = { type: 'resend', key: 'k-1' };
    for (const [entries, updatedAt] of [
      [[entry({ ...resend, outcome: 'trying' })], 1000],
      [[entry({ ...resend, outcome: 'unknown', timestamp: 5 })], 1000], // an older version had it last
      [[entry({ outcome: 'trying' })], 1000],
      [[entry({ outcome: 'temporary' })], 1000],
      [[], 1000],
    ]) {
      const first = decideCutOff(JSON.stringify(entries), updatedAt, 400_000);
      const stored = [...first.history, entry({ timestamp: 400_000, outcome: 'temporary', picked: true })];
      assert.deepEqual(decideCutOff(JSON.stringify(stored), 400_000, 800_000), first);
    }
  });

  test('final failures have at least 3 attempts', () => {
    assert.deepEqual([1, 2, 3, 4, 11].map(finalAttempts), [3, 3, 3, 4, 11]);
  });
});

describe('when a mail is tried again', () => {
  const SECONDS = [0, 30, 60, 120, 600, 1800, 3600, 10800, 21600, 43200];

  test('the gaps, in code and in SQL', () => {
    assert.deepEqual(SECONDS.map((_, attempts) => gapAfter(attempts) / 1000), SECONDS);
    const db = new DatabaseSync(':memory:');
    const due = (attempts, updatedAt) =>
      db.prepare(`SELECT ${dueSql('1000000000')} AS due FROM (SELECT ${attempts} AS attempts, ${updatedAt} AS updated_at)`).get().due;
    for (const [attempts, seconds] of SECONDS.entries()) {
      const last = 1_000_000_000 - seconds * 1000;
      assert.equal(due(attempts, last), 1, `due after try ${attempts}`);
      if (attempts > 0) assert.equal(due(attempts, last + 1), 0, `not due yet after try ${attempts}`);
    }
    assert.equal(due(0, 1_000_000_005), 1, 'a new mail is due at once, whatever the clocks say');
  });

  test('refused for good ends at try 3, anything else at try 10', () => {
    assert.deepEqual([1, 2, 3, 9].map((n) => isLastTry(n, true)), [false, false, true, true]);
    assert.deepEqual([1, 3, 9, 10].map((n) => isLastTry(n, false)), [false, false, false, true]);
  });

  test('time of the next try', () => {
    const mail = { status: 'queued', attempts: 4, updated_at: 1000, error: null };
    assert.equal(nextTryAt(mail), 601_000);
    assert.equal(nextTryAt({ ...mail, attempts: 0 }), null);
    assert.equal(nextTryAt({ ...mail, status: 'failed' }), null);
    assert.equal(nextTryAt({ ...mail, status: 'sending' }), null);
    assert.equal(nextTryAt({ ...mail, status: 'sending', attempts: 9, error: 'Waiting for confirmation from Resend. x' }), 3_601_000);
  });
});

describe('"Send again"', () => {
  const entry = (outcome, more = {}) => ({ provider: 'x', type: 'resend', error: 'e', timestamp: 1, outcome, ...more });
  const old = { provider: 'x', type: 'resend', error: 'e', timestamp: 1 };

  test('which mails need the confirmation', () => {
    assert.equal(needsConfirmation([entry('permanent')]), false);
    assert.equal(needsConfirmation([entry('temporary'), entry('permanent')]), false);
    for (const history of [[], [old], [old, entry('permanent')], [entry('unknown')], [entry('trying')], [entry('temporary', { closed: true })]]) {
      assert.equal(needsConfirmation(history), true, JSON.stringify(history));
    }
  });

  test('what is kept of the history', () => {
    const mail = { id: 7, created_at: 5 };
    const open = entry('unknown', { key: 'unsent-7-5-2' });
    const before = [entry('permanent', { key: 'unsent-7-5-1' }), open];
    assert.deepEqual(historyForSendAgain(before, true), [open]);

    const after = historyForSendAgain(before, false);
    assert.equal(isUncertain({ status: 'failed', failover_history: writeHistory(after) }), false);
    assert.equal(publicHistory(writeHistory(after)), null);
    assert.equal(nextResendKey(mail, after), 'unsent-7-5-3');
    assert.deepEqual(historyForSendAgain([entry('permanent')], false), []);
  });
});
