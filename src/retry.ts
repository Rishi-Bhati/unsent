/**
 * Rules for failed deliveries: what an answer means and what happens next. Pure functions, no database.
 *
 * The rule above all: a mail that may have been accepted is never sent a second time without protection
 * or the user's OK. When in doubt the answer is `unknown`, not "try again".
 */

/**
 * - `permanent`: refused for good, the mail was not accepted
 * - `temporary`: refused for now, the mail was not accepted
 * - `unknown`: the mail may have been accepted
 */
export type FailureKind = 'permanent' | 'temporary' | 'unknown';

export class DeliveryError extends Error {
  readonly kind: FailureKind;
  /** false = not even a repeat under the same Idempotency-Key can settle it. */
  readonly repeatable: boolean;

  constructor(kind: FailureKind, message: string, repeatable = true) {
    super(message);
    this.name = 'DeliveryError';
    this.kind = kind;
    this.repeatable = repeatable;
  }
}

/** Meaning of a provider's HTTP answer other than 2xx. */
export function classifyHttpStatus(status: number): FailureKind {
  // 521-523 and 530: Cloudflare could not reach the provider at all.
  if ([429, 500, 503, 521, 522, 523, 530].includes(status)) return 'temporary';
  // Any other 5xx may come from a gateway in front of a provider that has taken the mail.
  return status >= 500 ? 'unknown' : 'permanent';
}

const SMTP_REFUSAL_RE =
  /^(?:Invalid (?:MAIL FROM|RCPT TO): <[^>]*>|Failed to send DATA:|Failed send email body:|Failed to connect to SMTP server:|Failed to [EH]*LO\.|Failed to start TLS:|Failed to (?:plain|login|cram-md5) authentication:|Invalid login:|Invalid CRAM-MD5 challenge:)(?: [A-Z][A-Z=,]*)* +([2-5])\d\d(?=[\s-]|$)/;

/** Meaning of an error from worker-mailer, which reports server replies inside its error texts. */
export function classifySmtpError(message: string, textHandedOver: boolean): FailureKind {
  const firstDigit = SMTP_REFUSAL_RE.exec(message)?.[1];
  if (textHandedOver) {
    // Only an answer to the text itself counts now.
    if (!message.startsWith('Failed send email body:')) return 'unknown';
    return firstDigit === '5' ? 'permanent' : firstDigit === '4' ? 'temporary' : 'unknown';
  }
  return firstDigit === '5' ? 'permanent' : 'temporary';
}
