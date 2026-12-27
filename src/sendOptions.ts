/**
 * Parsing, validation, and serialization for U1 (reply_to, allowlisted headers),
 * U3 (priority), and U5 (metadata) on POST /api/send, GET /api/emails, and delivery.
 */
import { isValidMailbox, MAX_SENDER_LENGTH } from './validation';

export type EmailPriority = 'high' | 'normal' | 'bulk';

export const ALLOWED_HEADER_CANONICAL: Record<string, string> = {
  'list-unsubscribe': 'List-Unsubscribe',
  'list-unsubscribe-post': 'List-Unsubscribe-Post',
  'list-id': 'List-Id',
};

export const ALLOWED_HEADER_SET = new Set(Object.values(ALLOWED_HEADER_CANONICAL));

export const METADATA_KEY_RE = /^[A-Za-z0-9_.-]{1,40}$/;
export const MAX_METADATA_KEYS = 20;
export const MAX_METADATA_VALUE_LEN = 256;
export const MAX_METADATA_BYTES = 4096;
export const MAX_METADATA_FILTERS = 5;
export const MAX_HEADER_VALUE_LEN = 998;
export const MAX_LIST_ID_LEN = 255;

// Control chars excluding HTAB (\x09) for header values (CR, LF, NUL, C0, DEL, Unicode line seps).
const HEADER_CONTROL_RE = /[\x00-\x08\x0a-\x1f\x7f\u0085\u2028\u2029]/;
// Any control char (including CR, LF, NUL, TAB, C0, DEL, Unicode line seps).
const ANY_CONTROL_RE = /[\x00-\x1f\x7f\u0085\u2028\u2029]/;
// RFC 2919 List-Id: optional free text ending in <list-id> (domain-like identifier without spaces or <>).
const LIST_ID_RE = /^[^<>]*<([A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+)>$/;

export class SendOptionError extends Error {
  readonly code: string;
  readonly field?: string;
  readonly reason?: string;

  constructor(code: string, message: string, field?: string, reason?: string) {
    super(message);
    this.name = 'SendOptionError';
    this.code = code;
    this.field = field;
    this.reason = reason;
  }
}

export interface ParsedSendOptions {
  replyTo: string | null;
  headers: Record<string, string> | null;
  headersJson: string | null;
  priority: EmailPriority;
  priorityRank: number;
  metadata: Record<string, string> | null;
  metadataJson: string | null;
  expiresInSeconds: number | null;
  hasNonDefaultOptions: boolean;
}

export function priorityToRank(priority: EmailPriority): number {
  if (priority === 'high') return 0;
  if (priority === 'bulk') return 2;
  return 1;
}

export function normalizePriorityValue(value: unknown): EmailPriority {
  if (value === 'high' || value === 'bulk') return value;
  return 'normal';
}

export function parseReplyTo(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new SendOptionError('invalid_reply_to', '"reply_to" must be a single email address string', 'reply_to');
  }
  if (ANY_CONTROL_RE.test(value.replace(/^[ \t]+|[ \t]+$/g, ''))) {
    throw new SendOptionError('invalid_reply_to', '"reply_to" must not contain control characters, CR, or LF', 'reply_to');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isValidMailbox(trimmed, MAX_SENDER_LENGTH)) {
    throw new SendOptionError(
      'invalid_reply_to',
      '"reply_to" must be a single bare email address (<= 254 chars, no spaces, quotes, angle brackets, commas, or control characters)',
      'reply_to'
    );
  }
  return trimmed;
}

function validateListUnsubscribe(value: string): { hasHttps: boolean } {
  const parts = value.split(',').map(p => p.trim());
  if (parts.length === 0 || parts.some(p => !p)) {
    throw new SendOptionError(
      'invalid_header_value',
      '"List-Unsubscribe" must contain one or more comma-separated <https:...> or <mailto:...> URIs',
      'headers.List-Unsubscribe'
    );
  }
  let hasHttps = false;
  for (const part of parts) {
    const m = /^<([^<>\s]+)>$/.exec(part);
    if (!m) {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Unsubscribe" entries must be enclosed in angle brackets (<https:...> or <mailto:...>) with no spaces',
        'headers.List-Unsubscribe'
      );
    }
    const uri = m[1];
    let parsed: URL;
    try {
      parsed = new URL(uri);
    } catch {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Unsubscribe" contains an invalid URI',
        'headers.List-Unsubscribe'
      );
    }
    if (parsed.protocol === 'https:') {
      if (!parsed.hostname) {
        throw new SendOptionError(
          'invalid_header_value',
          '"List-Unsubscribe" https URI must include a hostname',
          'headers.List-Unsubscribe'
        );
      }
      hasHttps = true;
    } else if (parsed.protocol === 'mailto:') {
      const addr = uri.slice('mailto:'.length).split('?')[0].trim();
      if (!addr || !isValidMailbox(addr, MAX_SENDER_LENGTH)) {
        throw new SendOptionError(
          'invalid_header_value',
          '"List-Unsubscribe" mailto URI must contain a valid email address',
          'headers.List-Unsubscribe'
        );
      }
    } else {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Unsubscribe" entries must use https: or mailto: schemes',
        'headers.List-Unsubscribe'
      );
    }
  }
  return { hasHttps };
}

export function parseHeaders(value: unknown): Record<string, string> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new SendOptionError('invalid_headers', '"headers" must be a JSON object', 'headers');
  }

  const normalized: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(value as Record<string, unknown>)) {
    const canonical = ALLOWED_HEADER_CANONICAL[rawKey.toLowerCase()];
    if (!canonical) {
      throw new SendOptionError(
        'header_not_allowed',
        `Header "${rawKey}" is not allowed. Allowed headers: ${Object.values(ALLOWED_HEADER_CANONICAL).join(', ')}`,
        `headers.${rawKey}`
      );
    }
    if (canonical in normalized) {
      throw new SendOptionError(
        'invalid_headers',
        `Duplicate header "${canonical}" differing only in case`,
        `headers.${rawKey}`
      );
    }
    if (typeof rawVal !== 'string') {
      throw new SendOptionError(
        'invalid_header_value',
        `Header "${canonical}" value must be a string`,
        `headers.${canonical}`
      );
    }
    if (HEADER_CONTROL_RE.test(rawVal)) {
      throw new SendOptionError(
        'invalid_header_value',
        `Header "${canonical}" value must not contain CR, LF, NUL, or control characters`,
        `headers.${canonical}`
      );
    }
    const trimmed = rawVal.trim();
    if (!trimmed || trimmed.length > MAX_HEADER_VALUE_LEN) {
      throw new SendOptionError(
        'invalid_header_value',
        `Header "${canonical}" value must be non-empty and at most ${MAX_HEADER_VALUE_LEN} characters`,
        `headers.${canonical}`
      );
    }
    normalized[canonical] = trimmed;
  }

  const keys = Object.keys(normalized);
  if (keys.length === 0) return null;

  let listUnsubHasHttps = false;
  if ('List-Unsubscribe' in normalized) {
    listUnsubHasHttps = validateListUnsubscribe(normalized['List-Unsubscribe']).hasHttps;
  }

  if ('List-Unsubscribe-Post' in normalized) {
    if (normalized['List-Unsubscribe-Post'] !== 'List-Unsubscribe=One-Click') {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Unsubscribe-Post" must be exactly "List-Unsubscribe=One-Click"',
        'headers.List-Unsubscribe-Post'
      );
    }
    if (!listUnsubHasHttps) {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Unsubscribe-Post" requires a "List-Unsubscribe" header containing an https: URI',
        'headers.List-Unsubscribe-Post'
      );
    }
  }

  if ('List-Id' in normalized) {
    const listId = normalized['List-Id'];
    if (listId.length > MAX_LIST_ID_LEN || !LIST_ID_RE.test(listId)) {
      throw new SendOptionError(
        'invalid_header_value',
        '"List-Id" must be at most 255 characters and end with a valid <list-id> (e.g. "News <news.example.com>")',
        'headers.List-Id'
      );
    }
  }

  // Canonical key order for deterministic serialization & idempotency hashing
  const sorted: Record<string, string> = {};
  for (const k of keys.sort()) {
    sorted[k] = normalized[k];
  }
  return sorted;
}

export function parsePriority(value: unknown): { priority: EmailPriority; priorityRank: number } {
  if (value === undefined || value === null) {
    return { priority: 'normal', priorityRank: 1 };
  }
  if (value === 'high' || value === 'normal' || value === 'bulk') {
    return { priority: value, priorityRank: priorityToRank(value) };
  }
  throw new SendOptionError(
    'invalid_priority',
    '"priority" must be one of "high", "normal", or "bulk"',
    'priority'
  );
}

export function parseMetadata(value: unknown): { metadata: Record<string, string> | null; metadataJson: string | null } {
  if (value === undefined || value === null) {
    return { metadata: null, metadataJson: null };
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new SendOptionError('invalid_metadata', '"metadata" must be a JSON object', 'metadata');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0) {
    return { metadata: null, metadataJson: null };
  }
  if (entries.length > MAX_METADATA_KEYS) {
    throw new SendOptionError(
      'invalid_metadata',
      `"metadata" may contain at most ${MAX_METADATA_KEYS} keys`,
      'metadata'
    );
  }

  const cleaned: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!METADATA_KEY_RE.test(k)) {
      throw new SendOptionError(
        'invalid_metadata',
        `Metadata key "${k}" must match ${METADATA_KEY_RE.source}`,
        `metadata.${k}`
      );
    }
    if (typeof v !== 'string') {
      throw new SendOptionError(
        'invalid_metadata',
        `Metadata value for "${k}" must be a string`,
        `metadata.${k}`
      );
    }
    if (v.length > MAX_METADATA_VALUE_LEN) {
      throw new SendOptionError(
        'invalid_metadata',
        `Metadata value for "${k}" exceeds ${MAX_METADATA_VALUE_LEN} characters`,
        `metadata.${k}`
      );
    }
    if (ANY_CONTROL_RE.test(v)) {
      throw new SendOptionError(
        'invalid_metadata',
        `Metadata value for "${k}" must not contain control characters`,
        `metadata.${k}`
      );
    }
    cleaned[k] = v;
  }

  const sorted: Record<string, string> = {};
  for (const k of Object.keys(cleaned).sort()) {
    sorted[k] = cleaned[k];
  }
  const metadataJson = JSON.stringify(sorted);
  if (new TextEncoder().encode(metadataJson).byteLength > MAX_METADATA_BYTES) {
    throw new SendOptionError(
      'invalid_metadata',
      `Serialized "metadata" exceeds ${MAX_METADATA_BYTES} bytes`,
      'metadata'
    );
  }
  return { metadata: sorted, metadataJson };
}

export const MIN_EXPIRES_IN_SECONDS = 60;
export const MAX_EXPIRES_IN_SECONDS = 86_400;

export function parseExpiresInSeconds(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < MIN_EXPIRES_IN_SECONDS || value > MAX_EXPIRES_IN_SECONDS) {
    throw new SendOptionError(
      'invalid_expires_in_seconds',
      `"expires_in_seconds" must be an integer from ${MIN_EXPIRES_IN_SECONDS} to ${MAX_EXPIRES_IN_SECONDS}`,
      'expires_in_seconds'
    );
  }
  return value;
}

export function parseSendOptions(body: Record<string, unknown>): ParsedSendOptions {
  const replyTo = parseReplyTo(body.reply_to);
  const headers = parseHeaders(body.headers);
  const headersJson = headers ? JSON.stringify(headers) : null;
  const { priority, priorityRank } = parsePriority(body.priority);
  const { metadata, metadataJson } = parseMetadata(body.metadata);
  const expiresInSeconds = parseExpiresInSeconds(body.expires_in_seconds);
  const hasNonDefaultOptions = Boolean(replyTo || headersJson || priority !== 'normal' || metadataJson || expiresInSeconds);

  return {
    replyTo,
    headers,
    headersJson,
    priority,
    priorityRank,
    metadata,
    metadataJson,
    expiresInSeconds,
    hasNonDefaultOptions,
  };
}

/**
 * Append non-default send options to the idempotency fingerprint array only when present,
 * preserving backward compatibility with pre-upgrade requests.
 */
export function appendSendOptionsToFingerprint(parts: unknown[], opts: ParsedSendOptions): unknown[] {
  if (!opts.hasNonDefaultOptions) return parts;
  const extra: Record<string, unknown> = {};
  if (opts.replyTo) extra.reply_to = opts.replyTo;
  if (opts.headersJson) extra.headers = opts.headersJson;
  if (opts.priority !== 'normal') extra.priority = opts.priority;
  if (opts.metadataJson) extra.metadata = opts.metadataJson;
  if (opts.expiresInSeconds) extra.expires_in_seconds = opts.expiresInSeconds;
  return [...parts, extra];
}

/**
 * Parse query filters for GET /api/emails (`priority` and `metadata.<key>=<value>`).
 * Throws SendOptionError with code `validation_error` on invalid filter parameters.
 */
export function parseEmailListFilters(searchParams: URLSearchParams): {
  priority: EmailPriority | null;
  metadataFilters: Array<{ key: string; value: string }>;
} {
  let priority: EmailPriority | null = null;
  const priorityParam = searchParams.get('priority');
  if (priorityParam !== null && priorityParam !== '') {
    if (priorityParam !== 'high' && priorityParam !== 'normal' && priorityParam !== 'bulk') {
      throw new SendOptionError(
        'validation_error',
        'Invalid "priority" filter: must be "high", "normal", or "bulk"',
        'priority'
      );
    }
    priority = priorityParam;
  }

  const metadataFilters: Array<{ key: string; value: string }> = [];
  searchParams.forEach((paramValue, paramKey) => {
    if (!paramKey.startsWith('metadata.')) return;
    const key = paramKey.slice('metadata.'.length);
    if (!METADATA_KEY_RE.test(key)) {
      throw new SendOptionError(
        'validation_error',
        `Invalid metadata filter key "${key}"`,
        paramKey
      );
    }
    metadataFilters.push({ key, value: paramValue });
    if (metadataFilters.length > MAX_METADATA_FILTERS) {
      throw new SendOptionError(
        'validation_error',
        `Too many metadata filters (maximum ${MAX_METADATA_FILTERS})`,
        'metadata'
      );
    }
  });

  return { priority, metadataFilters };
}

export function parseJsonRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {}
  return {};
}
