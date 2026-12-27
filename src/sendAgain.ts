import { credentialsHash, type EmailRow, type Env } from './queue';
import { getProviderById } from './providers';
import { LAST_QUICK_TRY, canRepeat, historyForSendAgain, isExpired, needsConfirmation, openEntry, readHistory, writeHistory, type HistoryEntry } from './retry';

export interface SendAgainAnswer {
  status: number;
  body: Record<string, unknown>;
}

const refuse = (status: number, code: string, error: string): SendAgainAnswer => ({ status, body: { error, code } });

/**
 * Put a finally failed mail back into the queue. `apiKeyId` is set for a managed key, which reaches its own
 * mails only. The caller names the version of the mail it saw (`updated_at`), so that of two requests only
 * one counts.
 */
export async function sendAgain(env: Env, emailId: number, body: any, apiKeyId: string | null): Promise<SendAgainAnswer> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return refuse(400, 'validation_error', 'JSON body must be an object');
  }
  if (!Number.isSafeInteger(body.updated_at) || body.updated_at < 0) {
    return refuse(400, 'validation_error', '"updated_at" is required: the value the email had when you looked at it');
  }
  if (body.confirm_uncertain !== undefined && typeof body.confirm_uncertain !== 'boolean') {
    return refuse(400, 'validation_error', '"confirm_uncertain" must be true or false');
  }

  const email = await env.DB.prepare('SELECT * FROM emails WHERE id = ?1').bind(emailId).first<EmailRow>();
  if (!email || (apiKeyId !== null && email.api_key_id !== apiKeyId)) {
    return { status: 404, body: { error: 'Email not found' } };
  }
  if (email.status !== 'failed' || email.attempts < LAST_QUICK_TRY) {
    return refuse(409, 'not_failed', 'Only an email that has finally failed can be sent again');
  }
  const changedMeanwhile = refuse(409, 'email_changed', 'The email has changed since you looked at it. Load it again first.');
  if (email.updated_at !== body.updated_at) return changedMeanwhile;

  if (isExpired(email, Date.now())) {
    return refuse(409, 'email_expired', 'The time limit given with this email is over, so it is not sent any more');
  }

  const history = readHistory(email.failover_history);
  if (needsConfirmation(history) && body.confirm_uncertain !== true) {
    return refuse(409, 'delivery_uncertain', 'This email may already have been delivered, so sending it again may deliver it twice. '
      + 'Check at the provider first. To send it anyway, repeat the request with "confirm_uncertain": true.');
  }

  const open = openEntry(history);
  const repeat = open !== null && await canStillRepeat(env, open);
  const result = await env.DB.prepare(`
    UPDATE emails
    SET status = 'queued', attempts = 0, error = NULL, failover_history = ?3, updated_at = ?4,
        provider_used = NULL, provider_message_id = NULL, delivered_provider_id = NULL
    WHERE id = ?1 AND status = 'failed' AND attempts >= ${LAST_QUICK_TRY} AND updated_at = ?2
  `).bind(
    email.id, email.updated_at, writeHistory(historyForSendAgain(history, repeat)), Math.max(Date.now(), email.updated_at + 1)
  ).run();
  if (!result.meta?.changes) return changedMeanwhile;
  return { status: 202, body: { success: true, id: email.id, status: 'queued', message: 'Email queued to be sent again' } };
}

/** Whether Resend can still be asked with the very same request, so that it cannot deliver the mail twice. */
async function canStillRepeat(env: Env, open: HistoryEntry): Promise<boolean> {
  if (!canRepeat(open, Date.now())) return false;
  const provider = await getProviderById(env.DB, open.provider_id || '');
  return provider?.type === 'resend' && provider.is_active === 1 && await credentialsHash(provider) === open.credentials_hash;
}
