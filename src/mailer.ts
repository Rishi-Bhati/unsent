/**
 * Single entry point for `worker-mailer`, with three changes: the blind-copy header is removed, a
 * connection closed by the server is noticed, and errors say whether the message may have been accepted.
 *
 * `worker-mailer` 1.2.x builds message headers in `Email#resolveBCC()`, which writes the blind-copied
 * addresses into the message as a literal `BCC:` header. The SMTP envelope is already correct — `rcpt()`
 * adds every to/cc/bcc address to `RCPT TO` — so that header is pure leakage: it shows the bcc list to
 * every recipient of the message.
 *
 * Upstream 1.3.1 drops the header, but it also replaced `btoa` with `Uint8Array.prototype.toBase64`,
 * which the workerd this project pins (1.20250718.0) does not implement; upgrading therefore breaks every
 * SMTP login with "toBase64 is not a function". Until the runtime can take 1.3.x, suppress the single
 * method that emits the header — delivery is unaffected because blind recipients still go in the envelope.
 *
 * Remove this shim once `worker-mailer` >= 1.3.1 runs on the deployed workerd.
 */
import { Email, WorkerMailer } from 'worker-mailer';
import { DeliveryError, classifySmtpError } from './retry';

type BccResolver = () => void;

const proto = Email.prototype as unknown as { resolveBCC?: BccResolver };

// Only patch the versions that actually emit the header; a fixed release has no `resolveBCC`.
if (typeof proto.resolveBCC === 'function') {
  proto.resolveBCC = function resolveBCC(): void {
    // Blind recipients travel in the SMTP envelope, never in a header.
  };
}

interface MailerInternals {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  read(): Promise<string>;
  body(): Promise<void>;
}

const mailerProto = WorkerMailer.prototype as unknown as MailerInternals;

// The library's `read()` ignores `done`: on a closed connection it loops forever and freezes the worker.
if (typeof mailerProto.read === 'function') {
  mailerProto.read = async function read(this: MailerInternals): Promise<string> {
    const decoder = new TextDecoder();
    let reply = '';
    for (;;) {
      const { value, done } = await this.reader.read();
      if (done) throw new Error('Connection closed by the SMTP server');
      reply += decoder.decode(value, { stream: true });
      if (!reply.endsWith('\n')) continue;
      const lines = reply.split(/\r?\n/);
      // "250-..." means that more lines follow.
      if (!/^\d+-/.test(lines[lines.length - 2])) return reply;
    }
  };
}

const errorsAfterText = new WeakSet<object>();

// From `body()` on the server has the message text, so any error may come after it accepted the mail.
const originalBody = mailerProto.body;
if (typeof originalBody !== 'function') {
  throw new Error('worker-mailer has no body(): cannot tell whether a message was handed over');
}
mailerProto.body = async function body(this: MailerInternals): Promise<void> {
  try {
    await originalBody.call(this);
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    errorsAfterText.add(error);
    throw error;
  }
};

const CLOSE_TIMEOUT_MS = 2_000;

/** Close a connection. The mail's fate is settled by then, so problems and slow servers don't matter. */
export async function closeMailer(mailer: WorkerMailer | null): Promise<void> {
  if (!mailer) return;
  await Promise.race([
    mailer.close().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, CLOSE_TIMEOUT_MS)),
  ]);
}

/**
 * Send one mail, over `shared` if given. Returns the open connection for the next mail; after an error
 * the connection is closed. Throws a DeliveryError.
 */
export async function sendOverSmtp(
  options: Parameters<typeof WorkerMailer.connect>[0],
  email: Parameters<WorkerMailer['send']>[0],
  shared: WorkerMailer | null
): Promise<WorkerMailer> {
  let mailer = shared;
  try {
    mailer ??= await WorkerMailer.connect(options);
    let sent: Promise<void>;
    try {
      sent = mailer.send(email);
    } catch (err) {
      // The library could not even build the message, and never will.
      throw new DeliveryError('permanent', err instanceof Error ? err.message : String(err));
    }
    await sent;
    return mailer;
  } catch (err) {
    await closeMailer(mailer);
    if (err instanceof DeliveryError) throw err;
    const message = err instanceof Error ? err.message : String(err);
    const textHandedOver = typeof err === 'object' && err !== null && errorsAfterText.has(err);
    throw new DeliveryError(classifySmtpError(message, textHandedOver), message.trim());
  }
}

export { WorkerMailer };
