/**
 * Input rules for values that end up in email headers (addresses, display names,
 * attachment filenames and MIME types). They mirror the TypeScript SDK
 * (sdk/src/address.ts, sdk/src/attachments.ts) so the server and the SDKs accept
 * the same input, and they are checked again at delivery time for rows stored
 * before these rules existed.
 */

/**
 * One bare mailbox: a single `@`, and none of whitespace (incl. U+2028/U+2029/U+0085),
 * control characters or the address-list / header syntax characters `< > , ; " ( ) [ ] \`.
 * Without this, one entry such as `"a@x.com, b@y.com"` bypasses the recipient limit,
 * and `<`/`>` corrupt `RCPT TO` and the To header. Linear time, no backtracking.
 */
const MAILBOX_RE = /^[^\s@<>,;"()[\]\\\x00-\x1f\x7f\u0085]+@[^\s@<>,;"()[\]\\\x00-\x1f\x7f\u0085]+$/;

/** Display names are written into `"Name" <email>` From headers; these characters would break out of the quotes. */
const BAD_DISPLAY_NAME_RE = /["\\<>\x00-\x1f\x7f\u0085\u2028\u2029]/;
const BAD_DISPLAY_NAME_RE_GLOBAL = /["\\<>\x00-\x1f\x7f\u0085\u2028\u2029]/g;

/**
 * Filenames are written into `Content-Type: ...; name="<filename>"` and
 * `Content-Disposition` without escaping. Quotes and backslashes would inject MIME
 * parameters, `;` starts a new parameter, and `/` is a path separator some clients honor.
 */
const BAD_FILENAME_RE = /["\\/;\x00-\x1f\x7f\u0085\u2028\u2029]/;

/** `type/subtype` (RFC 6838 restricted names) with optional `; token=token` parameters. Same as the SDK. */
const MIME_TYPE_RE =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(?:[ \t]*;[ \t]*[A-Za-z0-9!#$&^_.+-]+=[A-Za-z0-9!#$&^_.+-]+)*$/;

export const MAX_RECIPIENT_LENGTH = 320;
export const MAX_SENDER_LENGTH = 254;
export const MAX_MIME_TYPE_LENGTH = 127;

export function isValidMailbox(value: string, maxLength = MAX_SENDER_LENGTH): boolean {
  return typeof value === 'string' && value.length <= maxLength && MAILBOX_RE.test(value);
}

export function isValidDisplayName(value: string): boolean {
  return typeof value === 'string' && !BAD_DISPLAY_NAME_RE.test(value);
}

export function isValidAttachmentFilename(value: string): boolean {
  return typeof value === 'string' && !BAD_FILENAME_RE.test(value);
}

export function isValidMimeType(value: string): boolean {
  return typeof value === 'string' && value.length <= MAX_MIME_TYPE_LENGTH && MIME_TYPE_RE.test(value);
}

/**
 * Format `"Name" <email>` for providers whose API takes a single From string
 * (Resend, Mailgun, Postmark). The name is RFC 5322 quoted, so commas and other
 * specials cannot split it into several addresses; characters that cannot appear
 * in a quoted string are dropped (new input is rejected before it gets here).
 */
export function formatMailbox(name: string, email: string): string {
  const cleanName = safeDisplayName(name);
  return cleanName ? `"${cleanName}" <${email}>` : email;
}

/** Drop characters that would break out of a quoted display name. */
export function safeDisplayName(name: string): string {
  return (name || '').replace(BAD_DISPLAY_NAME_RE_GLOBAL, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Delivery-time check of a queued message, so rows stored before the ingress rules
 * existed cannot inject headers or extra recipients. Throws with a message that is
 * safe to store in the email's error column.
 */
const DELIVERABLE_ALLOWED_HEADERS = new Set(['List-Unsubscribe', 'List-Unsubscribe-Post', 'List-Id']);
const DELIVERABLE_HEADER_CONTROL_RE = /[\x00-\x08\x0a-\x1f\x7f\u0085\u2028\u2029]/;

export function assertDeliverableMessage(message: {
  to: string[];
  cc?: string[];
  bcc?: string[];
  fromEmail?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  attachments?: Array<{ filename: string; mimeType?: string }>;
}): void {
  for (const list of [message.to, message.cc || [], message.bcc || []]) {
    if (!Array.isArray(list) || list.some(addr => !isValidMailbox(addr, MAX_RECIPIENT_LENGTH))) {
      throw new Error('Invalid recipient address (each entry must be one bare email address)');
    }
  }
  if (message.fromEmail && !isValidMailbox(message.fromEmail)) {
    throw new Error('Invalid sender address');
  }
  if (message.replyTo && !isValidMailbox(message.replyTo, MAX_SENDER_LENGTH)) {
    throw new Error('Invalid reply-to address');
  }
  if (message.headers) {
    for (const [name, value] of Object.entries(message.headers)) {
      if (!DELIVERABLE_ALLOWED_HEADERS.has(name) || DELIVERABLE_HEADER_CONTROL_RE.test(name)) {
        throw new Error(`Disallowed or invalid header name "${name}"`);
      }
      if (typeof value !== 'string' || !value.trim() || value.length > 998 || DELIVERABLE_HEADER_CONTROL_RE.test(value)) {
        throw new Error(`Invalid header value for "${name}"`);
      }
    }
  }
  for (const att of message.attachments || []) {
    if (!isValidAttachmentFilename(att.filename)) throw new Error('Invalid attachment filename');
    if (att.mimeType && !isValidMimeType(att.mimeType)) throw new Error('Invalid attachment MIME type');
  }
}
