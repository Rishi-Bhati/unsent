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

/** One line of `emails.failover_history`. Only PUBLIC_FIELDS leave the server. */
export interface HistoryEntry {
  provider: string;
  type: string;
  error: string;
  /** When this try began. For a repeat under the same key it stays the time of the first request. */
  timestamp: number;
  /** `trying`: request handed over, answer not stored yet. Missing in entries of version 1.2.1 and older. */
  outcome?: FailureKind | 'trying';
  provider_id?: string;
  /** Resend only: Idempotency-Key, and what a repeat needs to send exactly the same request. */
  key?: string;
  from_email?: string;
  from_name?: string;
  credentials_hash?: string;
  repeatable?: false;
  /** Written when a run picks the mail up; shows that this version did, and that nothing was sent yet. */
  picked?: true;
  /** The `attempts` of the mail when a run stopped in the middle of a try: the next run goes on from here. */
  round?: number;
  /** Left over from before "Send again": keeps the count of the Resend keys, says nothing about this round. */
  closed?: true;
}

const PUBLIC_FIELDS = ['provider', 'type', 'error', 'timestamp', 'outcome'] as const;
const MAX_HISTORY_ENTRIES = 50;
const MAX_ERROR_CHARS = 1000;

export const clipError = (text: string): string =>
  text.length > MAX_ERROR_CHARS ? `${text.slice(0, MAX_ERROR_CHARS)}...` : text;

function parseEntries(json: string | null | undefined): HistoryEntry[] {
  try {
    const parsed: unknown = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed.filter((e) => e && typeof e === 'object') : [];
  } catch {
    return [];
  }
}

/** The stored history without the picked-up notes. */
export function readHistory(json: string | null | undefined): HistoryEntry[] {
  return parseEntries(json).filter((e) => !e.picked);
}

/** The history as stored: the newest entries, and always the newest key, because the next key counts on from it. */
export function writeHistory(entries: HistoryEntry[]): string | null {
  if (entries.length === 0) return null;
  const kept = entries.slice(-MAX_HISTORY_ENTRIES);
  const newestKey = entries.filter((e) => e.key).at(-1);
  if (newestKey && !kept.includes(newestKey)) kept.unshift(newestKey);
  return JSON.stringify(kept);
}

/** The history as the API shows it: finished tries only, without internal fields. */
export function publicHistory(json: string | null | undefined): string | null {
  const shown = readHistory(json)
    .filter((e) => e.outcome !== 'trying' && !e.closed)
    .map((e) => Object.fromEntries(PUBLIC_FIELDS.filter((f) => e[f] !== undefined).map((f) => [f, e[f]])));
  return shown.length > 0 ? JSON.stringify(shown) : null;
}

/** Splits off the entries of a try that a run had to stop in the middle, see `round`. */
export function splitUnfinished(history: HistoryEntry[], attempts: number): { before: HistoryEntry[]; unfinished: HistoryEntry[] } {
  const isUnfinished = (e: HistoryEntry) => e.round === attempts && !e.closed;
  return {
    before: history.filter((e) => !isUnfinished(e)),
    unfinished: history.filter(isUnfinished).map(({ round, ...entry }) => entry),
  };
}

/** The last entry if the mail may have been accepted there. After such an entry nothing else is tried. */
export function openEntry(history: HistoryEntry[]): HistoryEntry | null {
  const last = history.at(-1);
  return last && (last.outcome === 'unknown' || last.outcome === 'trying') ? last : null;
}

/** Finally failed, but the mail may have been accepted. */
export function isUncertain(email: { status: string; failover_history?: string | null }): boolean {
  return email.status === 'failed' && openEntry(readHistory(email.failover_history)) !== null;
}

/**
 * Whether "Send again" needs the user's OK for a failed mail, because it may have been accepted. That is
 * also so if an older version tried it: it stored no outcome, and took a lost answer for a refusal.
 */
export function needsConfirmation(history: HistoryEntry[]): boolean {
  const tries = history.filter((e) => !e.closed);
  return tries.length === 0 || openEntry(tries) !== null || tries.some((e) => !e.outcome);
}

/**
 * The history a mail starts over with. `repeat`: with its open entry, so that Resend gets the same request
 * under the same key. Otherwise nothing is left but the newest key, from which the next one counts on.
 */
export function historyForSendAgain(history: HistoryEntry[], repeat: boolean): HistoryEntry[] {
  const open = openEntry(history);
  if (repeat && open) return [open];
  const newestKey = history.filter((e) => e.key).at(-1);
  return newestKey ? [{ ...newestKey, outcome: 'temporary', closed: true }] : [];
}

/** Idempotency-Key for the next new request to Resend. */
export function nextResendKey(email: { id: number; created_at: number }, history: HistoryEntry[]): string {
  const lastNumber = Number(history.filter((e) => e.key).at(-1)?.key?.split('-').at(-1)) || 0;
  return `unsent-${email.id}-${email.created_at}-${lastNumber + 1}`;
}

/** Resend remembers a key for 24 hours; one hour is kept as a margin. */
const CONFIRMATION_WINDOW_MS = 23 * 60 * 60_000;

/** Whether the same request may be repeated, so that Resend tells what became of the first one. */
export function canRepeat(entry: HistoryEntry, now: number): boolean {
  return entry.type === 'resend' && !!entry.key && entry.repeatable !== false
    && now - entry.timestamp < CONFIRMATION_WINDOW_MS;
}

export const LAST_QUICK_TRY = 3;
const MAX_TRIES = 10;

/** Whether a mail that was certainly not accepted ends after this many tries. `refused`: every provider refused it for good. */
export const isLastTry = (attempts: number, refused: boolean): boolean => attempts >= (refused ? LAST_QUICK_TRY : MAX_TRIES);

/**
 * Attempts of a mail that failed for good or waits for a confirmation. At least 3: clients stop waiting
 * only there, and older versions send a failed mail with fewer attempts again.
 */
export const finalAttempts = (attempts: number): number => Math.max(attempts, LAST_QUICK_TRY);

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Gap after try 1, 2, ... */
const GAPS_MS = [30_000, MINUTE, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR];

export function gapAfter(attempts: number, longest = Infinity): number {
  if (attempts < 1) return 0;
  return Math.min(GAPS_MS[Math.min(attempts, GAPS_MS.length) - 1], longest);
}

/** SQL for `gapAfter(attempts, longest)`. */
export function gapSql(longest = Infinity): string {
  const cases = GAPS_MS.slice(0, -1).map((_, i) => `WHEN ${i + 1} THEN ${gapAfter(i + 1, longest)}`).join(' ');
  return `CASE WHEN attempts < 1 THEN 0 ELSE CASE attempts ${cases} ELSE ${gapAfter(GAPS_MS.length, longest)} END END`;
}

/** SQL condition for a `queued` mail that may be sent now; `now` is an SQL expression. */
export const dueSql = (now: string): string => `(attempts < 1 OR updated_at <= ${now} - ${gapSql()})`;

/** When a waiting mail is tried again; null if it is not waiting. */
export function nextTryAt(email: { status: string; attempts: number; updated_at: number; error?: string | null }): number | null {
  if (email.status === 'queued' && email.attempts > 0) return email.updated_at + gapAfter(email.attempts);
  if (email.status === 'sending' && email.error?.startsWith(WAITING_PREFIX)) {
    return email.updated_at + gapAfter(email.attempts, CONFIRMATION_LONGEST_GAP_MS);
  }
  return null;
}

/** Longest gap between two repeats, so that the end of the 23 hours is noticed in time. */
export const CONFIRMATION_LONGEST_GAP_MS = HOUR;

/**
 * Start of `emails.error` while a mail waits for Resend's confirmation. Its status is then `sending`.
 * The text marks the state, because older versions can leave other errors on a mail they are sending.
 */
export const WAITING_PREFIX = 'Waiting for confirmation from Resend';
export const WAITING_TEXT = `${WAITING_PREFIX}. The mail may already be on its way, so the same request is repeated `
  + 'until Resend confirms it. Resend does not send it twice.';

export const TIME_LIMIT_TEXT = 'Time limit reached';

/** Whether the time limit given with the mail is over, so that no new try may start. */
export const isExpired = (email: { expires_at?: number | null }, now: number): boolean =>
  typeof email.expires_at === 'number' && email.expires_at <= now;

export function uncertainText(whatHappened: string): string {
  return `Delivery uncertain: ${clipError(whatHappened).replace(/[\s.]+$/, '')}. `
    + 'Check at the provider whether the mail went out, then use Send again if it did not.';
}

/** `reason`: what happened, for an uncertain mail. */
export interface CutOffDecision {
  next: 'repeat' | 'uncertain' | 'queue';
  history: HistoryEntry[];
  reason: string;
}

/**
 * What to do with a mail whose worker was cut off. `updatedAt` is when that worker last wrote to it. Stored
 * together with a new picked-up note, the returned history leads to the same decision again.
 */
export function decideCutOff(historyJson: string | null | undefined, updatedAt: number, now: number): CutOffDecision {
  const all = parseEntries(historyJson);
  const history = all.filter((e) => !e.picked);
  if (!all.some((e) => e.timestamp >= updatedAt)) {
    // Picked up by an older version, which writes nothing down before it sends.
    const error = 'The sending run was interrupted, and nothing shows how far it came';
    return {
      next: 'uncertain',
      reason: error,
      history: [...history, { provider: 'None', type: 'none', error, timestamp: now, outcome: 'unknown' }],
    };
  }
  const open = openEntry(history);
  if (!open) return { next: 'queue', history, reason: 'The sending run was interrupted before the mail was sent' };
  const error = open.outcome === 'trying' ? 'The sending run was interrupted before the answer was stored' : open.error;
  return {
    next: canRepeat(open, now) ? 'repeat' : 'uncertain',
    reason: open.type === 'none' ? error : `${open.provider}: ${error}`,
    history: [...history.slice(0, -1), { ...open, error, outcome: 'unknown' }],
  };
}

/**
 * What one invocation may still do. Cloudflare allows 50 outgoing requests per invocation on the free
 * plan, so everything that runs in one invocation shares one budget.
 */
export interface RunBudget {
  providerTries: number;
  webhookCalls: number;
  /** No further mail is started after this time. */
  mailsUntil: number;
  /** No provider is tried after this time, not even as the next one for a mail already begun. */
  triesUntil: number;
}

const PROVIDER_TRIES_PER_RUN = 25;
const WEBHOOK_CALLS_PER_RUN = 20;

/** For work after an HTTP answer, which Cloudflare stops after 30 seconds. */
export function httpBudget(now = Date.now()): RunBudget {
  const until = now + 12_000;
  return { providerTries: PROVIDER_TRIES_PER_RUN, webhookCalls: WEBHOOK_CALLS_PER_RUN, mailsUntil: until, triesUntil: until };
}

export function cronBudget(now = Date.now()): RunBudget {
  return { providerTries: PROVIDER_TRIES_PER_RUN, webhookCalls: WEBHOOK_CALLS_PER_RUN, mailsUntil: now + 20_000, triesUntil: Infinity };
}
