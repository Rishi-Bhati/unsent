/**
 * Client-side validation of the `replyTo`, `headers`, `priority` and `metadata` send options and of the
 * `priority` / `metadata` list filters. The rules mirror the server (CONTRACT U1, U3, U5) and sdk/SPEC.md §3, and the
 * error codes are the server's, so a request rejected here would have been rejected there with the same code.
 */
import { UnsentValidationError } from './errors';
import { MAILBOX_RE } from './address';
import type { EmailPriority } from './types';

export const MAX_REPLY_TO_LENGTH = 254;
export const MAX_HEADER_VALUE_LENGTH = 998;
export const MAX_LIST_ID_LENGTH = 255;
export const MAX_METADATA_KEYS = 20;
export const MAX_METADATA_VALUE_LENGTH = 256;
export const MAX_METADATA_BYTES = 4096;
export const MAX_METADATA_FILTERS = 5;

export const PRIORITIES: ReadonlySet<string> = new Set(['high', 'normal', 'bulk']);

/** Allowed header names, matched case-insensitively and sent with this casing. A Map: no prototype keys. */
const HEADER_NAMES: ReadonlyMap<string, string> = new Map([
  ['list-unsubscribe', 'List-Unsubscribe'],
  ['list-unsubscribe-post', 'List-Unsubscribe-Post'],
  ['list-id', 'List-Id'],
]);
const ONE_CLICK = 'List-Unsubscribe=One-Click';

const METADATA_KEY_RE = /^[A-Za-z0-9_.-]{1,40}$/;
/** Everything that could break a header or log line. Tab is allowed in header values only. */
const CONTROL_RE = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
const HEADER_CONTROL_RE = /[\x00-\x08\x0a-\x1f\x7f\u0085\u2028\u2029]/;
const LIST_ID_TAIL_RE = /^[^\s<>]+$/;

const fail = (message: string, code: string, field?: string): never => {
  throw new UnsentValidationError(message, code, undefined, field);
};

/** The same notion of "a JSON object" everywhere: not null, not an array, not a Date/Map/Set/class instance of a builtin. */
function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && Object.prototype.toString.call(v) === '[object Object]';
}

/** Own-property assignment that is safe for keys such as `__proto__` (a plain `o[k] = v` would set the prototype). */
export function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

const show = (s: string) => JSON.stringify(s.length > 60 ? `${s.slice(0, 60)}…` : s);

/** `replyTo`: one bare address, trimmed. `undefined`, `null` and `""` mean "no Reply-To". */
export function validateReplyTo(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') return fail('"replyTo" must be a single email address string', 'invalid_reply_to', 'reply_to');
  // The server strips only spaces and tabs before its control-character check, so a leading LF/CR is rejected
  // there. Check the same way: trimming first would silently drop the control character and accept the value.
  if (CONTROL_RE.test(v.replace(/^[ \t]+|[ \t]+$/g, ''))) {
    return fail('"replyTo" must not contain control characters, CR, or LF', 'invalid_reply_to', 'reply_to');
  }
  const t = v.trim();
  if (!t) return undefined;
  if (t.length > MAX_REPLY_TO_LENGTH) {
    return fail(`"replyTo" is longer than ${MAX_REPLY_TO_LENGTH} characters`, 'invalid_reply_to', 'reply_to');
  }
  if (!MAILBOX_RE.test(t)) {
    return fail(
      `"replyTo" must be one bare address like support@example.com (no names, spaces, commas, quotes, <> or control characters), got ${show(t)}`,
      'invalid_reply_to',
      'reply_to',
    );
  }
  return t;
}

/**
 * `<uri>, <uri>`: one or more comma-separated entries, each an `https:` or `mailto:` URI in angle brackets.
 * Hand-written scan (linear): a URI may itself contain commas, so splitting on "," would be wrong.
 * Returns `null` when invalid, else whether an `https:` entry is present.
 */
function listUnsubscribeHasHttps(value: string): boolean | null {
  const n = value.length;
  let i = 0;
  let https = false;
  for (;;) {
    while (i < n && (value[i] === ' ' || value[i] === '\t')) i++;
    if (value[i] !== '<') return null;
    const end = value.indexOf('>', i + 1);
    if (end < 0) return null;
    const uri = value.slice(i + 1, end);
    const head = uri.slice(0, 7).toLowerCase();
    const isHttps = head.startsWith('https:');
    const isMailto = head === 'mailto:';
    if (!isHttps && !isMailto) return null;
    if (uri.length <= (isHttps ? 6 : 7) || /[\s<]/.test(uri)) return null;
    if (isHttps) https = true;
    i = end + 1;
    while (i < n && (value[i] === ' ' || value[i] === '\t')) i++;
    if (i >= n) return https;
    if (value[i] !== ',') return null;
    i++;
  }
}

/** `List-Id`: free text (≤ 255 chars) that ends in `<list-id>` (RFC 2919). */
function validListId(value: string): boolean {
  if (value.length > MAX_LIST_ID_LENGTH || !value.endsWith('>')) return false;
  const lt = value.lastIndexOf('<');
  return lt >= 0 && LIST_ID_TAIL_RE.test(value.slice(lt + 1, -1));
}

/**
 * `headers`: only `List-Unsubscribe`, `List-Unsubscribe-Post` and `List-Id`, matched case-insensitively and returned
 * under their canonical names. Values are trimmed. Entries whose value is `undefined` are ignored.
 */
export function validateHeaders(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isPlainObject(v)) return fail('"headers" must be an object such as { "List-Unsubscribe": "<https://...>" }', 'invalid_headers', 'headers');
  const names = Object.keys(v);
  const out: Record<string, string> = {};
  for (const name of names) {
    const raw = v[name];
    if (raw === undefined) continue;
    const canonical = HEADER_NAMES.get(name.toLowerCase());
    if (!canonical) {
      return fail(
        `Header ${show(name)} is not allowed. Only List-Unsubscribe, List-Unsubscribe-Post and List-Id can be set.`,
        'header_not_allowed',
        `headers.${name.slice(0, 100)}`,
      );
    }
    if (Object.prototype.hasOwnProperty.call(out, canonical)) {
      return fail(`"headers" contains ${canonical} more than once (names are case-insensitive)`, 'invalid_headers', 'headers');
    }
    const field = `headers.${canonical}`;
    if (typeof raw !== 'string') return fail(`"${field}" must be a string`, 'invalid_header_value', field);
    // Check the raw value, like the server: trimming first would hide a leading/trailing LF, CR or NUL.
    if (HEADER_CONTROL_RE.test(raw)) return fail(`"${field}" contains a line break or control character`, 'invalid_header_value', field);
    const value = raw.trim();
    if (!value) return fail(`"${field}" must not be empty`, 'invalid_header_value', field);
    if (value.length > MAX_HEADER_VALUE_LENGTH) {
      return fail(`"${field}" is longer than ${MAX_HEADER_VALUE_LENGTH} characters`, 'invalid_header_value', field);
    }
    setOwn(out, canonical, value);
  }
  const keys = Object.keys(out);
  if (keys.length === 0) return undefined;

  const unsub = out['List-Unsubscribe'];
  let https = false;
  if (unsub !== undefined) {
    const r = listUnsubscribeHasHttps(unsub);
    if (r === null) {
      return fail(
        '"headers.List-Unsubscribe" must be one or more comma-separated <https:...> or <mailto:...> entries',
        'invalid_header_value',
        'headers.List-Unsubscribe',
      );
    }
    https = r;
  }
  const post = out['List-Unsubscribe-Post'];
  if (post !== undefined) {
    if (post !== ONE_CLICK) {
      return fail(`"headers.List-Unsubscribe-Post" must be exactly "${ONE_CLICK}"`, 'invalid_header_value', 'headers.List-Unsubscribe-Post');
    }
    if (!https) {
      return fail(
        '"headers.List-Unsubscribe-Post" needs a "List-Unsubscribe" header with an https: entry',
        'invalid_header_value',
        'headers.List-Unsubscribe-Post',
      );
    }
  }
  const listId = out['List-Id'];
  if (listId !== undefined && !validListId(listId)) {
    return fail(
      `"headers.List-Id" must be at most ${MAX_LIST_ID_LENGTH} characters and end in <list-id>, e.g. "Example News <news.example.com>"`,
      'invalid_header_value',
      'headers.List-Id',
    );
  }
  return out;
}

export function validatePriority(v: unknown): EmailPriority | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !PRIORITIES.has(v)) return fail('"priority" must be "high", "normal" or "bulk"', 'invalid_priority', 'priority');
  return v as EmailPriority;
}

/**
 * `metadata`: at most 20 keys (`[A-Za-z0-9_.-]{1,40}`), string values of at most 256 characters without control
 * characters, and at most 4096 bytes of compact JSON in total. Returns a copy; `undefined` for `null` / `{}`.
 */
export function validateMetadata(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  if (!isPlainObject(v)) return fail('"metadata" must be an object of string values', 'invalid_metadata', 'metadata');
  const keys = Object.keys(v);
  if (keys.length === 0) return undefined;
  if (keys.length > MAX_METADATA_KEYS) {
    return fail(`"metadata" has ${keys.length} keys (maximum ${MAX_METADATA_KEYS})`, 'invalid_metadata', 'metadata');
  }
  const out: Record<string, string> = {};
  for (const key of keys) {
    if (!METADATA_KEY_RE.test(key)) {
      return fail(`metadata key ${show(key)} is invalid: use 1-40 characters from A-Z a-z 0-9 _ . -`, 'invalid_metadata', `metadata.${key.slice(0, 100)}`);
    }
    const value = v[key];
    const field = `metadata.${key}`;
    if (typeof value !== 'string') return fail(`"${field}" must be a string`, 'invalid_metadata', field);
    if (value.length > MAX_METADATA_VALUE_LENGTH) {
      return fail(`"${field}" is longer than ${MAX_METADATA_VALUE_LENGTH} characters`, 'invalid_metadata', field);
    }
    if (CONTROL_RE.test(value)) return fail(`"${field}" contains a control character`, 'invalid_metadata', field);
    setOwn(out, key, value);
  }
  const bytes = new TextEncoder().encode(JSON.stringify(out)).length;
  if (bytes > MAX_METADATA_BYTES) {
    return fail(`"metadata" is ${bytes} bytes when serialized (maximum ${MAX_METADATA_BYTES})`, 'invalid_metadata', 'metadata');
  }
  return out;
}

/** `list({ priority })`. */
export function validatePriorityFilter(v: unknown): EmailPriority | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !PRIORITIES.has(v)) throw new UnsentValidationError('"priority" must be one of high, normal, bulk');
  return v as EmailPriority;
}

/** `list({ metadata })`: `{ key: value }` becomes the query parameters `metadata.<key>=<value>` (exact match, ANDed). */
export function metadataFilterQuery(v: unknown): Record<string, string> {
  const query: Record<string, string> = {};
  if (v === undefined || v === null) return query;
  if (!isPlainObject(v)) throw new UnsentValidationError('"metadata" filter must be an object of string values');
  const keys = Object.keys(v);
  if (keys.length > MAX_METADATA_FILTERS) {
    throw new UnsentValidationError(`"metadata" filter has ${keys.length} keys (maximum ${MAX_METADATA_FILTERS})`);
  }
  for (const key of keys) {
    if (!METADATA_KEY_RE.test(key)) {
      throw new UnsentValidationError(`metadata filter key ${show(key)} is invalid: use 1-40 characters from A-Z a-z 0-9 _ . -`);
    }
    const value = v[key];
    if (typeof value !== 'string' || !value || value.length > MAX_METADATA_VALUE_LENGTH) {
      throw new UnsentValidationError(`metadata filter "${key}" must be a non-empty string of at most ${MAX_METADATA_VALUE_LENGTH} characters`);
    }
    setOwn(query, `metadata.${key}`, value);
  }
  return query;
}
