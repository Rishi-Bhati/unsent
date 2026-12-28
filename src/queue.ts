import { closeMailer, sendOverSmtp, type WorkerMailer } from './mailer';
import {
  CONFIRMATION_LONGEST_GAP_MS,
  DeliveryError,
  TIME_LIMIT_TEXT,
  WAITING_PREFIX,
  WAITING_TEXT,
  canRepeat,
  clipError,
  decideCutOff,
  finalAttempts,
  gapAfter,
  gapSql,
  httpBudget,
  isExpired,
  isLastTry,
  nextResendKey,
  openEntry,
  readHistory,
  splitUnfinished,
  uncertainText,
  writeHistory,
  type HistoryEntry,
  type RunBudget,
} from './retry';
import { credentialKeys, decryptCredentials, sha256Hex } from './crypto';
import { assertDeliverableMessage, safeDisplayName } from './validation';
import {
  isDisallowedHost,
  getActiveProviders,
  getProviderById,
  sendEmailViaProvider,
  reserveProviderDailyQuotaWithDate,
  releaseProviderDailyQuota,
  type ProviderRecord,
  type ProviderSendResult,
  type EmailMessage,
} from './providers';
import { emailEventInserts, dispatchDueWebhookDeliveries, type EmitEmailWebhookInput } from './webhooks';

export interface Env {
  DB: D1Database;
  API_KEY: string;
  API_SECRET: string;         // HMAC signing secret — configure on both server and client, never transmit
  ENCRYPTION_KEY?: string;    // Server-only key for provider credentials at rest (>= 32 chars). Never give it to API clients. Required to save provider credentials.
  ALLOW_LEGACY_CREDENTIAL_KEY?: string; // 'true' = without ENCRYPTION_KEY, encrypt new credentials with the API_SECRET-derived key (insecure; default: refuse)
  IDEMPOTENCY_TTL_HOURS?: string; // How long an idempotency key is remembered (default: '24', range 1-720)
  SECURITY_MODE?: string;     // 'api-key-only' | 'signed' | 'full'  (default: 'full')
  NONCE_TTL_SECONDS?: string; // How long to keep used nonces in D1 (default: '300' = 5 minutes)
  ALLOWED_ORIGINS?: string;   // Comma-separated origins allowed to call the SDK/API-key endpoints from a browser (default: any, "*"). Admin endpoints are never cross-origin.
  PUBLIC_BASE_URL?: string;   // Optional public base URL returned by GET /api/keys (defaults to request origin)
  RECEIVED_MAIL_ENABLED?: string; // 'true' = notices for received mail and /api/inbound-addresses* (default: off)
  SEND_RATE_LIMIT_PER_MINUTE?: string; // Max POST /api/send requests per minute across all clients; 429 rate_limited beyond it (default: unset/0 = unlimited)
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_STARTTLS?: string;
  SMTP_USERNAME?: string;
  SMTP_PASSWORD?: string;
  SMTP_FROM_EMAIL?: string;
  SMTP_FROM_NAME?: string;
  SMTP_THROTTLE_DELAY_MS?: string;
  MAX_CONCURRENT_WORKERS?: string;
  SMTP_AUTH_TYPE?: string;
  ALLOW_PRIVATE_SMTP_HOST?: string; // 'true' = let the SMTP_HOST fallback and D1 SMTP providers use private/loopback addresses (local development and tests only; default: refuse)
  ALLOW_PRIVATE_WEBHOOK_URLS?: string; // 'true' = allow http:// and private/loopback webhook URLs (tests only; default: refuse)
  WEBHOOK_RETRY_DELAY_MS?: string;  // Tests only (requires ALLOW_PRIVATE_WEBHOOK_URLS='true'): override webhook retry backoff in ms
  TEST_PROVIDER_BASE_URL?: string;  // Tests only: loopback base URL for fake HTTP providers (requires ALLOW_TEST_PROVIDER_BASE_URL='true')
  ALLOW_TEST_PROVIDER_BASE_URL?: string; // Tests only: 'true' = allow HTTP providers to call TEST_PROVIDER_BASE_URL when loopback
  ADMIN_USERNAME?: string;
  ADMIN_PASSWORD?: string;
  DASHBOARD_USERNAME?: string;
  DASHBOARD_PASSWORD?: string;
}

export interface EmailRow {
  id: number;
  to_json: string;
  cc_json: string | null;
  bcc_json: string | null;
  subject: string;
  body: string;
  text_body: string | null;
  attachments_json: string | null;
  status: string;
  attempts: number;
  error: string | null;
  from_email?: string | null;
  from_name?: string | null;
  provider_id?: string | null;
  delivered_provider_id?: string | null;
  provider_used?: string | null;
  provider_message_id?: string | null;
  idempotency_key?: string | null;
  api_key_id?: string | null;
  failover_history?: string | null;
  reply_to?: string | null;
  headers_json?: string | null;
  priority?: string | null;
  priority_rank?: number | null;
  metadata_json?: string | null;
  expires_at?: number | null;
  created_at: number;
  updated_at: number;
}

/** What one invocation of the queue shares between its mails. */
interface QueueRun {
  env: Env;
  budget: RunBudget;
  webhooksEnqueued: number;
  /** The open SMTP connection and whose it is: a provider ID or ENV_SMTP. */
  smtp: { mailer: WorkerMailer; owner: string } | null;
}

/** One way to send a mail: a provider entry, or the SMTP settings in the environment (`provider: null`). */
interface Route {
  name: string;
  type: string;
  provider: ProviderRecord | null;
  fromEmail: string;
  fromName: string;
}

const ENV_SMTP = '__env__';
/** Value stored in emails.provider_used when the server's SMTP_* settings deliver a mail. */
export const ENV_SMTP_PROVIDER_USED = 'Default Env SMTP';
const MAX_PER_BATCH = 25;
/** One of this many picks takes a repeat before the mails that were never tried. */
const REPEATS_EVERY = 5;
const CUT_OFF_AFTER_MS = 5 * 60_000;

/** What the end of a mail needs. Bodies and attachments of many mails at once would not fit into memory. */
const WITHOUT_CONTENT = `id, to_json, subject, status, attempts, error, from_email, provider_message_id, idempotency_key,
  api_key_id, failover_history, priority, metadata_json, created_at, updated_at`;

/** Matches mails that wait for Resend's confirmation (see WAITING_PREFIX). */
const IS_WAITING_SQL = `COALESCE(error, '') LIKE '${WAITING_PREFIX}%'`;

export async function processQueue(env: Env, budget: RunBudget = httpBudget()): Promise<void> {
  const run: QueueRun = { env, budget, webhooksEnqueued: 0, smtp: null };
  try {
    await settleCutOffMails(run).catch((err) => console.error('Failed to settle interrupted mails:', err));
    await endExpiredMails(run).catch((err) => console.error('Failed to end mails past their time limit:', err));
    await adoptOldWaitingMails(env).catch((err) => console.error('Failed to take over mails of an older version:', err));
    const { mayStart, repeats } = await readQueueState(env);
    if (!mayStart) return;
    // A random place, so that repeats get their share also if each run has time for one mail only.
    const repeatTurn = Math.floor(Math.random() * REPEATS_EVERY);

    const throttleDelay = parseInt(env.SMTP_THROTTLE_DELAY_MS || '250', 10);
    for (let count = 0; count < MAX_PER_BATCH; count++) {
      // Cloudflare ends long invocations: leave the rest to the next one.
      if (budget.providerTries <= 0 || Date.now() > budget.mailsUntil) {
        console.log('Queue run reached its limits; the next one goes on.');
        break;
      }
      const email = await pickEmail(env, repeats, count % REPEATS_EVERY === repeatTurn);
      if (!email) {
        console.log('Queue empty or all eligible emails processed.');
        break;
      }
      repeats.delete(email.id);
      console.log(`Processing email ID: ${email.id}`);
      // An unexpected error ends the run. The mail stays `sending`; settleCutOffMails() decides about it later.
      if (await processEmail(run, email, count === 0) === 'given back') break;
      if (throttleDelay > 0) await pause(Math.min(throttleDelay, 500));
    }
  } catch (err) {
    console.error('Queue run ended early:', err);
  } finally {
    await closeMailer(run.smtp?.mailer ?? null);
    if (run.webhooksEnqueued > 0) {
      await dispatchDueWebhookDeliveries(env, budget).catch((err) => {
        console.error('Webhook dispatch failed:', err);
      });
    }
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Versions up to 1.2.1 kept a mail that waits for its 2nd or 3rd try as `failed`. */
async function adoptOldWaitingMails(env: Env): Promise<void> {
  await env.DB.prepare("UPDATE emails SET status = 'queued' WHERE status = 'failed' AND attempts < 3").run();
}

/** Decide about mails whose worker was cut off while it had them. */
async function settleCutOffMails(run: QueueRun): Promise<void> {
  const now = Date.now();
  const { results } = await run.env.DB.prepare(`
    SELECT ${WITHOUT_CONTENT} FROM emails
    WHERE status = 'sending' AND updated_at < ?1 AND NOT ${IS_WAITING_SQL}
    ORDER BY updated_at LIMIT 25
  `).bind(now - CUT_OFF_AFTER_MS).all<EmailRow>();

  for (const email of results) {
    // A slow worker may still have the mail, and may have begun a new try since the mail was read. From
    // here on it can't: its next try starts only if `updated_at` is unchanged. The decision is stored with
    // it: if this run is cut off as well, the next one decides the same.
    const { next, history, reason } = decideCutOff(email.failover_history, email.updated_at, now);
    const claimedAt = Date.now();
    const claimed = await changed(run.env.DB.prepare(
      `UPDATE emails SET updated_at = ?3, failover_history = ?5 WHERE ${STILL_OURS} AND failover_history IS ?4`
    ).bind(email.id, email.updated_at, claimedAt, email.failover_history ?? null, writeHistory([...history, pickedNote(claimedAt)])));
    if (!claimed) continue;
    email.updated_at = claimedAt;
    if (next === 'repeat') await waitForConfirmation(run, email, history);
    else if (next === 'uncertain') await failForGood(run, email, history, uncertainText(reason), true);
    else await failTry(run, email, history, reason, false);
  }
}

/** End the waiting mails whose time limit is over, also those that are not due yet. */
async function endExpiredMails(run: QueueRun): Promise<void> {
  const { results } = await run.env.DB.prepare(`
    SELECT ${WITHOUT_CONTENT} FROM emails
    WHERE status IN ('queued', 'sending') AND expires_at <= ?1 AND expires_at IS NOT NULL AND (status = 'queued' OR ${IS_WAITING_SQL})
    ORDER BY expires_at LIMIT 25
  `).bind(Date.now()).all<EmailRow>();
  for (const email of results) await endExpired(run, email, readHistory(email.failover_history));
}

/** Not sent in time; or not confirmed in time, then it may have been sent. */
function endExpired(run: QueueRun, email: EmailRow, history: HistoryEntry[]): Promise<void> {
  const open = openEntry(history);
  return open
    ? failForGood(run, email, history, uncertainText(`${open.provider}: ${open.error || 'no answer'}. ${TIME_LIMIT_TEXT}`), true)
    : failForGood(run, email, history, TIME_LIMIT_TEXT, false);
}

/** Shows that this version has the mail, and that nothing has been sent since `now`. */
const pickedNote = (now: number): HistoryEntry =>
  ({ provider: 'None', type: 'none', error: 'Picked up, nothing sent yet', timestamp: now, outcome: 'temporary', picked: true });

/** `SELECT ... FROM emails` conditions for the three kinds of mails that may be due; ?1 is now. */
const NEVER_TRIED_SQL = "status = 'queued' AND attempts < 1";
const REPEAT_DUE_SQL = `status = 'queued' AND attempts > 0 AND updated_at <= ?1 - ${gapSql()}`;
const CONFIRMATION_DUE_SQL =
  `status = 'sending' AND ${IS_WAITING_SQL} AND updated_at <= ?1 - ${gapSql(CONFIRMATION_LONGEST_GAP_MS)}`;

/**
 * Whether another worker may start, depending on how many are active and how much waits; and the IDs of the
 * repeats this run may take. Finding those that are due means reading all that wait, so it is done once per run.
 */
async function readQueueState(env: Env): Promise<{ mayStart: boolean; repeats: Set<number> }> {
  let queued = 0;
  let active = 0;
  const repeats = new Set<number>();
  try {
    // Counting stops where it makes no difference any more.
    const firstTries = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM (SELECT 1 FROM emails WHERE ${NEVER_TRIED_SQL} LIMIT 51)`
    ).first<{ count: number }>();
    const { results: due } = await env.DB.prepare(`
      SELECT id, status FROM (
        SELECT * FROM (SELECT id, status, priority_rank, created_at FROM emails
          WHERE ${REPEAT_DUE_SQL} ORDER BY priority_rank, created_at LIMIT 51)
        UNION ALL
        SELECT * FROM (SELECT id, status, priority_rank, created_at FROM emails
          WHERE ${CONFIRMATION_DUE_SQL} ORDER BY priority_rank, created_at LIMIT ${MAX_PER_BATCH})
      ) ORDER BY priority_rank, created_at
    `).bind(Date.now()).all<{ id: number; status: string }>();
    queued = (firstTries?.count || 0) + due.filter((mail) => mail.status === 'queued').length;
    for (const mail of due.slice(0, MAX_PER_BATCH)) repeats.add(mail.id);

    const activeResult = await env.DB.prepare(
      `SELECT COUNT(*) as count FROM emails WHERE status = 'sending' AND updated_at > ?1 AND NOT ${IS_WAITING_SQL}`
    ).bind(Date.now() - 30000).first<{ count: number }>();
    active = activeResult?.count || 0;
  } catch (err) {
    console.error('Failed to check queue status:', err);
    return { mayStart: false, repeats };
  }

  const maxWorkers = parseInt(env.MAX_CONCURRENT_WORKERS || '3', 10);
  const allowed = queued > 50 ? Math.min(5, maxWorkers) : queued > 10 ? Math.min(3, maxWorkers) : 1;
  console.log(`Queue: ${active} active, ${allowed} allowed, ${queued > 50 ? 'over 50' : queued} due.`);
  return { mayStart: active < allowed, repeats };
}

/**
 * Take the next mail that is due, by priority. Within one priority, mails that were never tried come before
 * repeats, so that mails to a broken provider don't hold up the others; with `repeatsFirst` it is the other
 * way round. A repeat is a next try, or a request that waits for Resend's confirmation; `repeats` has the
 * IDs to choose from, which another worker may have taken by now.
 * The same statement notes the pick in the history, so that a worker cut off before it sent anything can
 * be told apart from one that did not say how far it came.
 */
async function pickEmail(env: Env, repeats: Set<number>, repeatsFirst: boolean): Promise<EmailRow | null> {
  const now = Date.now();
  const repeatWins = `priority_rank <= (
    SELECT COALESCE(MIN(priority_rank), 9) FROM emails WHERE ${NEVER_TRIED_SQL}) - ${repeatsFirst ? 0 : 1}`;
  return env.DB.prepare(`
    UPDATE emails
    SET status = 'sending', error = NULL, updated_at = ?1,
        failover_history = CASE WHEN json_valid(failover_history) THEN
          CASE json_type(failover_history) WHEN 'array' THEN json_insert(failover_history, '$[#]', json(?2)) ELSE json_array(json(?2)) END
          ELSE json_array(json(?2)) END
    WHERE id = (
      SELECT id FROM (
        SELECT * FROM (
          SELECT id, priority_rank, created_at, 0 AS is_repeat FROM emails
          WHERE ${NEVER_TRIED_SQL}
          ORDER BY priority_rank, created_at LIMIT 1
        )
        UNION ALL
        SELECT * FROM (
          SELECT id, priority_rank, created_at, 1 FROM emails NOT INDEXED -- by ID, not through all that wait
          WHERE id IN (SELECT value FROM json_each(?3))
            AND ((${REPEAT_DUE_SQL}) OR (${CONFIRMATION_DUE_SQL})) AND ${repeatWins}
          ORDER BY priority_rank, created_at LIMIT 1
        )
      )
      ORDER BY is_repeat DESC, priority_rank, created_at LIMIT 1
    )
    RETURNING *
  `).bind(now, JSON.stringify(pickedNote(now)), JSON.stringify([...repeats])).first<EmailRow>();
}

/**
 * One try of a picked mail: its providers in turn until one takes it, or a repeat at Resend.
 * `given back`: this run has too little time or too few tries left, so the next one takes the mail.
 */
async function processEmail(run: QueueRun, email: EmailRow, isFirst: boolean): Promise<void | 'given back'> {
  const { env, budget } = run;
  const stored = readHistory(email.failover_history);
  const open = openEntry(stored);

  let message: EmailMessage;
  try {
    message = toMessage(email);
  } catch (err) {
    console.error(`Invalid JSON recipients for email ID ${email.id}:`, err);
    const reason = 'Failed to parse recipient JSON';
    if (open) return failForGood(run, email, stored, uncertainText(`${open.provider}: ${open.error}. ${reason}`), true);
    return failForGood(run, email, [...stored, noProvider(reason, 'permanent')], reason, false);
  }
  if (isExpired(email, Date.now())) return endExpired(run, email, stored);
  if (open) return repeatAtResend(run, email, message, stored, open);

  const { routes: allRoutes, refusal, atOnce } = await findRoutes(env, email);
  // Go on where the last run had to stop. Otherwise each run could spend its time on the same slow provider.
  const { before: history, unfinished } = splitUnfinished(stored, email.attempts || 0);
  const triedAlready = new Set(unfinished.filter((e) => e.type !== 'none').map((e) => e.provider_id ?? ENV_SMTP));
  const routes = allRoutes.filter((r) => !triedAlready.has(r.provider?.id ?? ENV_SMTP));
  /** What happened in this try. */
  const tries: HistoryEntry[] = [...unfinished, ...(refusal ? [refusal] : [])];
  if (refusal && atOnce) return failForGood(run, email, [...history, refusal], refusal.error, false);

  // Rather a whole try later than half a try now. The first mail always goes, or it might never.
  if (!isFirst && routes.length > budget.providerTries) return giveBack(run, email, history, unfinished);

  for (const route of routes) {
    if (isExpired(email, Date.now())) return endExpired(run, email, [...history, ...tries]);
    if (Date.now() > budget.triesUntil) return giveBack(run, email, history, tries);
    if (budget.providerTries <= 0) break;
    const { provider } = route;
    const entry: HistoryEntry = {
      provider: route.name,
      type: route.type,
      error: '',
      timestamp: Date.now(),
      ...(provider ? { provider_id: provider.id } : {}),
    };
    tries.push(entry);

    let reservedDate: string | null = null;
    // The place in the daily limit is taken before sending, so that parallel workers can't exceed it.
    if (provider) {
      const quota = await reserveQuota(env, provider);
      if (quota.error !== null) {
        console.log(`Provider "${provider.name}" skipped: ${quota.error}`);
        Object.assign(entry, { outcome: 'temporary', error: quota.error });
        continue;
      }
      reservedDate = quota.resetDate;
    }

    entry.outcome = 'trying';
    if (provider?.type === 'resend') {
      entry.key = nextResendKey(email, [...history, ...tries]);
      entry.from_email = route.fromEmail;
      entry.from_name = route.fromName;
      entry.credentials_hash = await credentialsHash(env, provider);
    }
    let stillOurs = false;
    try {
      stillOurs = await saveHistory(env, email, [...history, ...tries]);
    } catch (err) {
      console.error(`Could not record the try for email ${email.id}; not sending:`, err);
      if (provider) await releaseQuota(env, provider, reservedDate);
      Object.assign(entry, { outcome: 'temporary', error: 'The try could not be recorded in the database, so nothing was sent' });
      delete entry.key;
      break;
    }
    if (!stillOurs) {
      console.error(`Email ${email.id} was taken over by another run; not sending.`);
      if (provider) await releaseQuota(env, provider, reservedDate);
      return;
    }

    budget.providerTries--;
    try {
      console.log(`Attempting send for email ${email.id} via "${route.name}" (${route.type})...`);
      const result = await sendVia(run, route, email, message, entry.key);
      tries.pop();
      return await markSent(run, email, [...history, ...tries], route, result.messageId || null);
    } catch (err) {
      if (!(err instanceof DeliveryError)) throw err;
      console.error(`"${route.name}" failed for email ${email.id}:`, err.message);
      Object.assign(entry, { outcome: err.kind, error: clipError(err.message) });
      if (err.kind !== 'unknown') {
        if (provider) await releaseQuota(env, provider, reservedDate);
        continue;
      }
      // The mail may have been accepted: no other provider, and its place in the daily limit stays taken.
      if (!err.repeatable) entry.repeatable = false;
      const withUnknown = [...history, ...tries];
      if (canRepeat(entry, Date.now())) return waitForConfirmation(run, email, withUnknown);
      return failForGood(run, email, withUnknown, uncertainText(`${entry.provider}: ${entry.error}`), true);
    }
  }

  const summary = tries.map((t) => `[${t.provider}]: ${t.error}`).join(' | ');
  // A provider that was not reached might still take the mail.
  const refused = (refusal !== undefined || tries.length === unfinished.length + routes.length)
    && tries.every((t) => t.outcome === 'permanent');
  await failTry(run, email, [...history, ...tries], summary, refused);
}

/** Repeat a request that Resend may have accepted, under the same key and with the same content. */
async function repeatAtResend(
  run: QueueRun, email: EmailRow, message: EmailMessage, history: HistoryEntry[], open: HistoryEntry
): Promise<void> {
  const stop = (reason: string) =>
    failForGood(run, email, history, uncertainText(`${open.provider}: ${open.error || 'no answer'}. ${reason}`), true);

  if (!canRepeat(open, Date.now())) return stop('It was not confirmed in time');
  let provider: ProviderRecord | null;
  try {
    provider = await getProviderById(run.env.DB, open.provider_id || '');
  } catch (err) {
    console.error('Failed to read the provider:', err);
    return waitForConfirmation(run, email, history);
  }
  if (!provider || provider.type !== 'resend' || provider.is_active !== 1) return stop('The provider is not active any more');
  if (!await hasSameCredentials(run.env, provider, open)) return stop('The credentials of the provider were changed since');

  // The sender as in the first request, whatever the provider entry says now.
  const route: Route = {
    name: provider.name,
    type: provider.type,
    provider: { ...provider, from_email: open.from_email || '', from_name: open.from_name || '' },
    fromEmail: open.from_email || '',
    fromName: open.from_name || '',
  };
  run.budget.providerTries--;
  try {
    const result = await sendVia(run, route, email, message, open.key);
    return await markSent(run, email, history.slice(0, -1), route, result.messageId || null);
  } catch (err) {
    if (!(err instanceof DeliveryError)) throw err;
    console.error(`No confirmation from "${provider.name}" for email ${email.id}:`, err.message);
    open.error = clipError(err.message);
    if (!err.repeatable) open.repeatable = false;
    // A refusal now does not say what became of the first request.
    if (err.kind === 'permanent' || !err.repeatable) return stop('It could not be confirmed');
    return waitForConfirmation(run, email, history);
  }
}

const noProvider = (error: string, outcome: 'permanent' | 'temporary'): HistoryEntry =>
  ({ provider: 'None', type: 'none', error, timestamp: Date.now(), outcome });

/**
 * Recognizes another API key, not merely one that was saved again. For the stored history only, never for an
 * API answer. Nothing if the key can't be read.
 */
export async function credentialsHash(env: Env, provider: ProviderRecord): Promise<string | undefined> {
  try {
    const { api_key: apiKey } = await decryptCredentials(provider.credentials_json, credentialKeys(env));
    return apiKey ? (await sha256Hex(String(apiKey))).slice(0, 16) : undefined;
  } catch (err) {
    console.error(`Failed to read the credentials of provider "${provider.name}":`, err);
    return undefined;
  }
}

/** Whether the provider still has the API key of an earlier request. */
export async function hasSameCredentials(env: Env, provider: ProviderRecord, entry: HistoryEntry): Promise<boolean> {
  return !!entry.credentials_hash && await credentialsHash(env, provider) === entry.credentials_hash;
}

/** The stored mail as a message. Throws if the recipients can't be read. */
function toMessage(email: EmailRow): EmailMessage {
  const optional = (json: string | null | undefined): any => {
    try {
      return json ? JSON.parse(json) : undefined;
    } catch {
      return undefined;
    }
  };
  const to = JSON.parse(email.to_json);
  if (!Array.isArray(to)) throw new Error('to_json is not a list');
  const headers = optional(email.headers_json);
  const attachments = optional(email.attachments_json);
  return {
    emailId: email.id,
    to,
    cc: email.cc_json ? JSON.parse(email.cc_json) : undefined,
    bcc: email.bcc_json ? JSON.parse(email.bcc_json) : undefined,
    subject: email.subject,
    body: email.body,
    text: email.text_body || undefined,
    fromEmail: email.from_email || undefined,
    fromName: email.from_name || undefined,
    replyTo: email.reply_to || undefined,
    headers: headers && typeof headers === 'object' && !Array.isArray(headers) && Object.keys(headers).length > 0 ? headers : undefined,
    attachments: Array.isArray(attachments) && attachments.length > 0 ? attachments : undefined,
  };
}

/**
 * The ways to send this mail, in order. `refusal` says why there is none; with `atOnce` the mail fails
 * without further tries.
 */
async function findRoutes(env: Env, email: EmailRow): Promise<{ routes: Route[]; refusal?: HistoryEntry; atOnce?: boolean }> {
  const viaProvider = (provider: ProviderRecord): Route => ({
    name: provider.name,
    type: provider.type,
    provider,
    fromEmail: email.from_email || provider.from_email,
    fromName: email.from_name || provider.from_name || '',
  });

  let active: ProviderRecord[];
  try {
    // A provider requested by ID is the only one that may be used.
    if (email.provider_id) {
      const provider = await getProviderById(env.DB, email.provider_id);
      if (provider?.is_active === 1) return { routes: [viaProvider(provider)] };
      const reason = `Explicitly requested provider "${email.provider_id}" is inactive or not found`;
      return { routes: [], refusal: noProvider(reason, 'permanent'), atOnce: true };
    }
    active = await getActiveProviders(env.DB);
  } catch (err) {
    // Not the same as "no provider": the mail waits for its next try.
    console.error('Failed to read providers:', err);
    return { routes: [], refusal: noProvider('The providers could not be read from the database.', 'temporary') };
  }

  // Default first, then by priority, then the last-resort ones. 'direct_only' entries must be requested by ID.
  const normal = active
    .filter((p) => !p.routing_policy || p.routing_policy === 'priority')
    .sort((a, b) => (b.is_default - a.is_default) || (a.priority - b.priority) || a.id.localeCompare(b.id));
  const lastResort = active
    .filter((p) => p.routing_policy === 'last_resort')
    .sort((a, b) => (a.priority - b.priority) || a.id.localeCompare(b.id));
  // A mail with a sender address goes only through providers configured for that address, never through
  // unrelated ones that are not set up (or authorized) for it.
  const from = email.from_email?.toLowerCase();
  const routes = [...normal, ...lastResort]
    .filter((p) => !from || p.from_email.toLowerCase() === from)
    .map(viaProvider);

  // The SMTP settings in the environment come last, under the same rule for the sender.
  const envSenderMatches = !from || from === env.SMTP_FROM_EMAIL?.toLowerCase();
  if (envSenderMatches && env.SMTP_HOST && env.SMTP_USERNAME && env.SMTP_PASSWORD) {
    routes.push({
      name: 'Env SMTP',
      type: 'smtp',
      provider: null,
      fromEmail: email.from_email || env.SMTP_FROM_EMAIL || env.SMTP_USERNAME,
      fromName: safeDisplayName(email.from_name || env.SMTP_FROM_NAME || ''),
    });
  }
  if (routes.length > 0) return { routes };
  return {
    routes,
    refusal: noProvider(envSenderMatches
      ? 'No email providers configured in D1 database or environment variables.'
      : `No active provider is configured to send as "${email.from_email}" (providers with routing_policy "direct_only" must be targeted with provider_id).`,
    'permanent'),
  };
}

/** Take one place in the provider's daily limit. Returns why that is not possible, or the reserved UTC day. */
async function reserveQuota(env: Env, provider: ProviderRecord): Promise<{ error: string } | { error: null; resetDate: string | null }> {
  try {
    const res = await reserveProviderDailyQuotaWithDate(env.DB, provider.id);
    if (res.reserved) return { error: null, resetDate: res.resetDate };
    return { error: `Daily limit reached (${provider.daily_limit}/${provider.daily_limit} sent today)` };
  } catch (err) {
    console.error(`Failed to reserve daily quota for provider "${provider.id}":`, err);
    return { error: 'The daily limit could not be read from the database' };
  }
}

async function releaseQuota(env: Env, provider: ProviderRecord, reservedDate: string | null): Promise<void> {
  await releaseProviderDailyQuota(env.DB, provider.id, reservedDate).catch((err) => {
    console.error(`Failed to release daily quota for provider "${provider.id}":`, err);
  });
}

/** Hand the mail over. Throws a DeliveryError if it was refused or not answered. */
async function sendVia(
  run: QueueRun, route: Route, email: EmailRow, message: EmailMessage, idempotencyKey?: string
): Promise<ProviderSendResult> {
  const { env } = run;
  const owner = route.provider?.id ?? ENV_SMTP;
  let shared: WorkerMailer | null = null;
  if (route.type === 'smtp' && run.smtp) {
    if (run.smtp.owner === owner) shared = run.smtp.mailer;
    else await closeMailer(run.smtp.mailer);
    // Put back below; after an error the connection is closed.
    run.smtp = null;
  }
  const result = route.provider
    ? await sendEmailViaProvider(route.provider, { ...message, idempotencyKey }, shared, credentialKeys(env), env)
    : await sendViaEnvSmtp(env, route, email, message, shared);
  if (result.mailerInstance) run.smtp = { mailer: result.mailerInstance, owner };
  return result;
}

async function sendViaEnvSmtp(
  env: Env, route: Route, email: EmailRow, message: EmailMessage, shared: WorkerMailer | null
): Promise<ProviderSendResult> {
  const port = parseInt(env.SMTP_PORT || '587', 10);
  try {
    // Same SSRF guard as D1 SMTP providers, unless explicitly allowed for local testing.
    const allowPrivate = (env.ALLOW_PRIVATE_SMTP_HOST || '').trim().toLowerCase() === 'true';
    if (isDisallowedHost(env.SMTP_HOST!) && !allowPrivate) {
      throw new Error('SSRF protection: SMTP_HOST is a prohibited or invalid host (set ALLOW_PRIVATE_SMTP_HOST=true only for local testing)');
    }
    const ALLOWED_SMTP_PORTS = [25, 465, 587, 2525];
    if (allowPrivate) {
      if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
        throw new Error(`Invalid SMTP_PORT ${env.SMTP_PORT}`);
      }
    } else if (!ALLOWED_SMTP_PORTS.includes(port)) {
      throw new Error(`SSRF protection: SMTP_PORT ${port} is not an allowed SMTP port (allowed: ${ALLOWED_SMTP_PORTS.join(', ')})`);
    }
    assertDeliverableMessage({ ...message, fromEmail: route.fromEmail });
  } catch (err) {
    // Our own settings or data are refused: nothing was sent, and trying again changes nothing.
    await closeMailer(shared);
    throw new DeliveryError('permanent', err instanceof Error ? err.message : String(err));
  }

  const isHtml = email.body.trim().startsWith('<') || email.body.toLowerCase().includes('html');
  const mailerInstance = await sendOverSmtp({
    host: env.SMTP_HOST!,
    port,
    secure: env.SMTP_SECURE === 'true',
    startTls: env.SMTP_STARTTLS !== 'false',
    credentials: {
      username: env.SMTP_USERNAME!,
      password: env.SMTP_PASSWORD!,
    },
    authType: (env.SMTP_AUTH_TYPE as any) || 'plain',
    socketTimeoutMs: 15000,
    responseTimeoutMs: 15000,
  }, {
    from: { name: route.fromName, email: route.fromEmail },
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    reply: message.replyTo,
    headers: message.headers ? { ...message.headers } : undefined,
    subject: email.subject,
    text: email.text_body || (!isHtml ? email.body : undefined),
    html: isHtml ? email.body : undefined,
    attachments: message.attachments?.map((a) => ({ filename: a.filename, content: a.content, mimeType: a.mimeType })),
  }, shared);
  return { success: true, mailerInstance };
}

// ── Writing down what happened ──────────────────────────────────────────────

/** The mail is still the one this run picked up: nobody has decided about it in the meantime. */
const STILL_OURS = "id = ?1 AND status = 'sending' AND updated_at = ?2";

async function saveHistory(env: Env, email: EmailRow, history: HistoryEntry[]): Promise<boolean> {
  const res = await env.DB.prepare(`UPDATE emails SET failover_history = ?3 WHERE ${STILL_OURS}`)
    .bind(email.id, email.updated_at, writeHistory(history)).run();
  return (res.meta?.changes ?? 0) > 0;
}

/** Run a final update, again after a database error. True if it changed the mail. */
async function changed(statement: D1PreparedStatement): Promise<boolean> {
  for (const wait of [200, 800, 0]) {
    try {
      return ((await statement.run()).meta?.changes ?? 0) > 0;
    } catch (err) {
      if (!wait) throw err;
      console.error('Database error while storing a result, trying again:', err);
      await pause(wait);
    }
  }
  return false;
}

/**
 * End a mail and store its event for the webhooks, both or neither: `update` must have `mail.sql` as its
 * condition. If that fails again and again, the end counts more than the event and is stored alone.
 */
async function endWithEvent(
  run: QueueRun, mail: { sql: string; values: unknown[] }, update: D1PreparedStatement, event: EmitEmailWebhookInput
): Promise<boolean> {
  for (const wait of [200, 800, 800, 0]) {
    try {
      const inserts = wait ? await emailEventInserts(run.env, event, mail) : [];
      const stored = ((await run.env.DB.batch([...inserts, update])).at(-1)?.meta?.changes ?? 0) > 0;
      if (stored) run.webhooksEnqueued += inserts.length;
      return stored;
    } catch (err) {
      if (!wait) throw err;
      console.error('Database error while storing a result, trying again:', err);
      await pause(wait);
    }
  }
  return false;
}

/** The provider has the mail. This counts even if another run has decided something else meanwhile. */
async function markSent(
  run: QueueRun, email: EmailRow, history: HistoryEntry[], route: Route, messageId: string | null
): Promise<void> {
  const { provider } = route;
  const mail = { sql: "id = ?1 AND status != 'sent'", values: [email.id] };
  const stored = await endWithEvent(run, mail, run.env.DB.prepare(`
    UPDATE emails
    SET status = 'sent', provider_used = ?2, delivered_provider_id = ?3, provider_message_id = ?4,
        from_email = ?5, from_name = ?6, failover_history = ?7, error = NULL, updated_at = ?8
    WHERE ${mail.sql}
  `).bind(
    email.id,
    provider ? `${provider.name} (${provider.type})` : ENV_SMTP_PROVIDER_USED,
    provider?.id ?? null,
    messageId,
    route.fromEmail,
    route.fromName,
    writeHistory(history),
    Date.now()
  ), {
    type: 'email.sent',
    email,
    status: 'sent',
    attempts: (email.attempts || 0) + 1,
    fromEmail: route.fromEmail || null,
    provider: provider
      ? { id: provider.id, name: provider.name, type: provider.type }
      : { id: null, name: 'Environment SMTP', type: 'smtp' },
    providerMessageId: messageId,
    error: null,
  });
  if (stored) console.log(`Email ID ${email.id} sent via "${route.name}".`);
}

/** Resend may have the mail: it stays `sending` until a repeat of the same request settles it. */
async function waitForConfirmation(run: QueueRun, email: EmailRow, history: HistoryEntry[]): Promise<void> {
  await changed(run.env.DB.prepare(
    `UPDATE emails SET error = ?3, failover_history = ?4, attempts = ?5, updated_at = ?6 WHERE ${STILL_OURS}`
  ).bind(
    email.id, email.updated_at, WAITING_TEXT, writeHistory(history), finalAttempts((email.attempts || 0) + 1), Date.now()
  ));
}

/** A try is over and the mail was certainly not accepted: next try later, or the end. */
async function failTry(
  run: QueueRun, email: EmailRow, history: HistoryEntry[], error: string, refused: boolean
): Promise<void> {
  const attempts = (email.attempts || 0) + 1;
  if (isLastTry(attempts, refused)) return failForGood(run, email, history, error, false);
  await changed(run.env.DB.prepare(
    `UPDATE emails SET status = 'queued', error = ?3, failover_history = ?4, attempts = ?5, updated_at = ?6 WHERE ${STILL_OURS}`
  ).bind(email.id, email.updated_at, error, writeHistory(history), attempts, Date.now()));
}

/** Put a mail back that is still due. This does not count as a try; the next run goes on after `unfinished`. */
async function giveBack(
  run: QueueRun, email: EmailRow, before: HistoryEntry[], unfinished: HistoryEntry[]
): Promise<'given back'> {
  const history = [...before, ...unfinished.map((e) => ({ ...e, round: email.attempts || 0 }))];
  const last = history.at(-1);
  await changed(run.env.DB.prepare(
    `UPDATE emails SET status = 'queued', error = ?3, failover_history = ?4, updated_at = ?5 WHERE ${STILL_OURS}`
  ).bind(
    email.id, email.updated_at, last ? `[${last.provider}]: ${last.error}` : null, writeHistory(history),
    Date.now() - gapAfter(email.attempts || 0)
  ));
  return 'given back';
}

/** The end of a mail that was not sent, or perhaps was (`uncertain`). It is as this run read it: picked, or waiting. */
async function failForGood(
  run: QueueRun, email: EmailRow, history: HistoryEntry[], error: string, uncertain: boolean
): Promise<void> {
  const attempts = finalAttempts((email.attempts || 0) + 1);
  const mail = { sql: 'id = ?1 AND updated_at = ?2 AND status = ?3', values: [email.id, email.updated_at, email.status] };
  await endWithEvent(run, mail, run.env.DB.prepare(
    `UPDATE emails SET status = 'failed', error = ?4, failover_history = ?5, attempts = ?6, updated_at = ?7 WHERE ${mail.sql}`
  ).bind(...mail.values, error, writeHistory(history), attempts, Date.now()), {
    type: 'email.failed',
    email,
    status: 'failed',
    attempts,
    fromEmail: email.from_email || null,
    provider: null,
    providerMessageId: email.provider_message_id || null,
    error,
    deliveryUncertain: uncertain,
  });
}
