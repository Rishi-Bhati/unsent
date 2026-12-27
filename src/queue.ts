import { closeMailer, sendOverSmtp, type WorkerMailer } from './mailer';
import { DeliveryError, type FailureKind } from './retry';
import { credentialKeys } from './crypto';
import { assertDeliverableMessage, safeDisplayName } from './validation';
import {
  isDisallowedHost,
  getActiveProviders,
  getProviderById,
  getActiveProviderByEmail,
  sendEmailViaProvider,
  reserveProviderDailyQuota,
  releaseProviderDailyQuota,
  type ProviderRecord,
  type EmailMessage,
} from './providers';
import { emitEmailWebhook, dispatchDueWebhookDeliveries } from './webhooks';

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
  created_at: number;
  updated_at: number;
}

export async function processQueue(env: Env): Promise<void> {
  const now = Date.now();

  let webhooksEnqueued = 0;

  // 1. Self-healing cleanup: Reset emails stuck in 'sending' for more than 5 minutes
  try {
    const fiveMinutesAgo = now - 5 * 60 * 1000;

    // Mark stuck emails with >= 3 attempts as failed
    const stuckFailed = await env.DB.prepare(`
      UPDATE emails
      SET status = 'failed', error = 'Worker timeout / stuck in sending state', attempts = attempts + 1, updated_at = ?1
      WHERE status = 'sending' AND updated_at < ?2 AND attempts >= 3
      RETURNING *
    `).bind(now, fiveMinutesAgo).all<EmailRow>();

    for (const stuckRow of stuckFailed.results || []) {
      webhooksEnqueued += await emitEmailWebhook(env, {
        type: 'email.failed',
        email: stuckRow,
        status: 'failed',
        attempts: stuckRow.attempts,
        fromEmail: stuckRow.from_email || null,
        provider: null,
        providerMessageId: stuckRow.provider_message_id || null,
        error: stuckRow.error || 'Worker timeout / stuck in sending state',
      });
    }

    // Reset stuck emails with < 3 attempts back to queued (increment attempts to prevent poison-pill loops)
    await env.DB.prepare(`
      UPDATE emails
      SET status = 'queued', attempts = attempts + 1, updated_at = ?1
      WHERE status = 'sending' AND updated_at < ?2 AND attempts < 3
    `).bind(now, fiveMinutesAgo).run();
  } catch (err) {
    console.error('Failed to run stuck emails cleanup:', err);
  }

  // 2. Concurrency check based on queue depth
  let queuedCount = 0;
  let activeCount = 0;

  try {
    const queuedResult = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM emails WHERE status = 'queued'"
    ).first<{ count: number }>();
    queuedCount = queuedResult?.count || 0;

    const activeResult = await env.DB.prepare(
      "SELECT COUNT(*) as count FROM emails WHERE status = 'sending' AND updated_at > ?1"
    ).bind(now - 30000).first<{ count: number }>();
    activeCount = activeResult?.count || 0;
  } catch (err) {
    console.error('Failed to check queue status:', err);
    return;
  }

  const userMaxWorkers = parseInt(env.MAX_CONCURRENT_WORKERS || '3', 10);
  let allowedWorkers = 1;

  if (queuedCount > 50) {
    allowedWorkers = Math.min(5, userMaxWorkers);
  } else if (queuedCount > 10) {
    allowedWorkers = Math.min(3, userMaxWorkers);
  } else {
    allowedWorkers = 1;
  }

  if (activeCount >= allowedWorkers) {
    console.log(`Active workers (${activeCount}) >= allowed workers (${allowedWorkers}) for queue depth (${queuedCount}). Exiting.`);
    return;
  }

  console.log(`Starting queue processor. Active: ${activeCount}, Allowed: ${allowedWorkers}, Queued: ${queuedCount}`);

  let sharedSmtpMailer: WorkerMailer | null = null;
  let sharedSmtpMailerKey: string | null = null;
  let processedCount = 0;
  const MAX_PER_BATCH = 25;
  const batchStartTime = Date.now();

  try {
    while (processedCount < MAX_PER_BATCH) {
      processedCount++;
      const currentTimestamp = Date.now();
      // 3. Atomically acquire next email to process (with exponential backoff for failed retries)
      const emailRow = await env.DB.prepare(`
        UPDATE emails
        SET status = 'sending', updated_at = ?1
        WHERE id = (
          SELECT id FROM emails
          WHERE status = 'queued' OR (status = 'failed' AND attempts < 3 AND updated_at < (?1 - (attempts * 30000)))
          ORDER BY priority_rank ASC, created_at ASC
          LIMIT 1
        )
        RETURNING *
      `).bind(currentTimestamp).first<EmailRow>();

      if (!emailRow) {
        console.log('Queue empty or all eligible emails processed.');
        break;
      }

      console.log(`Processing email ID: ${emailRow.id}`);

      // 4. Parse recipients
      let to: string[];
      let cc: string[] | undefined;
      let bcc: string[] | undefined;

      try {
        to = JSON.parse(emailRow.to_json);
        cc = emailRow.cc_json ? JSON.parse(emailRow.cc_json) : undefined;
        bcc = emailRow.bcc_json ? JSON.parse(emailRow.bcc_json) : undefined;
      } catch (parseErr) {
        console.error(`Invalid JSON recipients for email ID ${emailRow.id}:`, parseErr);
        await env.DB.prepare(`
          UPDATE emails
          SET status = 'failed', error = 'Failed to parse recipient JSON', attempts = attempts + 1, updated_at = ?1
          WHERE id = ?2
        `).bind(Date.now(), emailRow.id).run();
        continue;
      }

      const emailMessage: EmailMessage = {
        emailId: emailRow.id,
        to,
        cc,
        bcc,
        subject: emailRow.subject,
        body: emailRow.body,
        text: emailRow.text_body || undefined,
        fromEmail: emailRow.from_email || undefined,
        fromName: emailRow.from_name || undefined,
        replyTo: emailRow.reply_to || undefined,
        headers: (() => {
          if (!emailRow.headers_json) return undefined;
          try {
            const parsed = JSON.parse(emailRow.headers_json);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0
              ? parsed
              : undefined;
          } catch {
            return undefined;
          }
        })(),
        attachments: (() => {
          if (!emailRow.attachments_json) return undefined;
          try {
            const parsed = JSON.parse(emailRow.attachments_json);
            return Array.isArray(parsed) && parsed.length > 0 ? parsed : undefined;
          } catch {
            return undefined;
          }
        })(),
      };

      // 5. Determine candidate providers
      let candidateProviders: ProviderRecord[] = [];
      let activeProviders: ProviderRecord[] = [];
      let explicitProvider: ProviderRecord | null = null;
      let providersUnreadable = false;
      try {
        if (emailRow.provider_id) {
          explicitProvider = await getProviderById(env.DB, emailRow.provider_id);
        } else {
          activeProviders = await getActiveProviders(env.DB);
        }
      } catch (err) {
        console.error('Failed to read providers:', err);
        providersUnreadable = true;
      }

      if (providersUnreadable) {
        // Not the same as "no provider": the mail waits for its next try.
      } else if (emailRow.provider_id) {
        // Explicit provider ID was requested (direct targeting)
        if (explicitProvider && explicitProvider.is_active === 1) {
          candidateProviders = [explicitProvider];
        } else {
          const errMsg = `Explicitly requested provider "${emailRow.provider_id}" is inactive or not found`;
          const finalAttempts = Math.max((emailRow.attempts || 0) + 1, 3);
          await env.DB.prepare(`
            UPDATE emails
            SET status = 'failed', error = ?1, attempts = ?2, updated_at = ?3
            WHERE id = ?4
          `).bind(errMsg, finalAttempts, Date.now(), emailRow.id).run();
          webhooksEnqueued += await emitEmailWebhook(env, {
            type: 'email.failed',
            email: emailRow,
            status: 'failed',
            attempts: finalAttempts,
            fromEmail: emailRow.from_email || null,
            provider: null,
            providerMessageId: null,
            error: errMsg,
          });
          continue;
        }
      } else {
        // Exclude providers marked as 'direct_only' from automatic selection
        const normalPriorityProviders = activeProviders
          .filter(p => !p.routing_policy || p.routing_policy === 'priority')
          .sort((a, b) => (b.is_default - a.is_default) || (a.priority - b.priority) || a.id.localeCompare(b.id));

        const lastResortProviders = activeProviders
          .filter(p => p.routing_policy === 'last_resort')
          .sort((a, b) => (a.priority - b.priority) || a.id.localeCompare(b.id));

        if (emailRow.from_email) {
          // Explicit sender email: only providers configured for this address may send
          // it. Never fall back to unrelated providers, which would send the message
          // with a From address they were not configured (or authorized) for.
          const fromLower = emailRow.from_email.toLowerCase();
          candidateProviders = [...normalPriorityProviders, ...lastResortProviders].filter(
            p => p.from_email.toLowerCase() === fromLower
          );
        } else {
          // Standard priority waterfall: normal priority providers first, then last resort providers
          candidateProviders = [...normalPriorityProviders, ...lastResortProviders];
        }
      }

      // 6. Execute delivery with automatic priority failover
      let sendSuccess = false;
      let usedProviderName = '';
      let usedProviderRecord: ProviderRecord | null = null;
      let providerMessageId: string | null = null;
      let usedFromEmail = emailRow.from_email || '';
      let usedFromName = emailRow.from_name || '';

      let failoverHistory: Array<{ provider: string; type: string; error: string; timestamp: number; outcome?: FailureKind }> = [];
      if (emailRow.failover_history) {
        try {
          failoverHistory = JSON.parse(emailRow.failover_history);
        } catch (_) {}
      }

      if (providersUnreadable) {
        failoverHistory.push({
          provider: 'None',
          type: 'none',
          error: 'The providers could not be read from the database.',
          timestamp: Date.now(),
          outcome: 'temporary',
        });
      }

      // Check if we have D1-configured providers
      if (candidateProviders.length > 0) {
        for (const provider of candidateProviders) {
          // Atomically reserve daily limit quota in D1 before sending so concurrent workers
          // cannot overshoot provider.daily_limit.
          const reserved = await reserveProviderDailyQuota(env.DB, provider.id);
          if (!reserved) {
            console.log(`Provider "${provider.name}" reached daily limit (${provider.daily_limit}). Skipping.`);
            failoverHistory.push({
              provider: provider.name,
              type: provider.type,
              error: `Daily limit reached (${provider.daily_limit}/${provider.daily_limit} sent today)`,
              timestamp: Date.now(),
              outcome: 'temporary',
            });
            continue;
          }

          try {
            console.log(`Attempting send for email ${emailRow.id} via provider "${provider.name}" (${provider.type}, Priority ${provider.priority})...`);

            const mailerToPass = (provider.type === 'smtp' && sharedSmtpMailerKey === provider.id) ? sharedSmtpMailer : null;
            if (provider.type === 'smtp' && sharedSmtpMailer && sharedSmtpMailerKey !== provider.id) {
              await closeMailer(sharedSmtpMailer);
              sharedSmtpMailer = null;
              sharedSmtpMailerKey = null;
            }
            const result = await sendEmailViaProvider(provider, emailMessage, mailerToPass, credentialKeys(env), env);
            if (provider.type === 'smtp' && result.mailerInstance) {
              sharedSmtpMailer = result.mailerInstance;
              sharedSmtpMailerKey = provider.id;
            }

            // Success! Quota was already reserved atomically above.
            sendSuccess = true;
            usedProviderName = `${provider.name} (${provider.type})`;
            usedProviderRecord = provider;
            providerMessageId = result.messageId || null;
            usedFromEmail = emailRow.from_email || provider.from_email;
            usedFromName = emailRow.from_name || provider.from_name || '';

            provider.daily_sent_count++;
            console.log(`Email ID ${emailRow.id} sent successfully via "${provider.name}".`);
            break;
          } catch (sendErr: any) {
            await releaseProviderDailyQuota(env.DB, provider.id).catch((relErr) => {
              console.error(`Failed to release daily quota for provider "${provider.id}":`, relErr);
            });
            const errText = sendErr.message || String(sendErr);
            console.error(`Provider "${provider.name}" failed for email ${emailRow.id}:`, errText);

            failoverHistory.push({
              provider: provider.name,
              type: provider.type,
              error: errText,
              timestamp: Date.now(),
              outcome: sendErr instanceof DeliveryError ? sendErr.kind : 'unknown',
            });

            // A failed send closes the connection.
            if (provider.type === 'smtp') {
              sharedSmtpMailer = null;
              sharedSmtpMailerKey = null;
            }
          }
        }
      }

      // 7. Fallback to legacy environment variables if D1 providers failed or none configured.
      // Do not fall back to env SMTP if the caller explicitly requested a specific provider
      // circuit, or a sender address other than SMTP_FROM_EMAIL.
      const envSenderMatches = !emailRow.from_email
        || (!!env.SMTP_FROM_EMAIL && emailRow.from_email.toLowerCase() === env.SMTP_FROM_EMAIL.toLowerCase());
      if (providersUnreadable) {
        // Decided above.
      } else if (!sendSuccess && !emailRow.provider_id && emailRow.from_email && !envSenderMatches && candidateProviders.length === 0) {
        failoverHistory.push({
          provider: 'None',
          type: 'none',
          error: `No active provider is configured to send as "${emailRow.from_email}" (providers with routing_policy "direct_only" must be targeted with provider_id).`,
          timestamp: Date.now(),
          outcome: 'permanent',
        });
      } else if (!sendSuccess && !emailRow.provider_id && envSenderMatches && env.SMTP_HOST && env.SMTP_USERNAME && env.SMTP_PASSWORD) {
        try {
          console.log(`Using fallback environment SMTP settings for email ${emailRow.id}...`);
          // Same SSRF guard as D1 SMTP providers, unless explicitly allowed for local testing.
          const allowPrivateEnvSmtp = (env.ALLOW_PRIVATE_SMTP_HOST || '').trim().toLowerCase() === 'true';
          if (isDisallowedHost(env.SMTP_HOST) && !allowPrivateEnvSmtp) {
            throw new Error('SSRF protection: SMTP_HOST is a prohibited or invalid host (set ALLOW_PRIVATE_SMTP_HOST=true only for local testing)');
          }
          const envSmtpPort = parseInt(env.SMTP_PORT || '587', 10);
          const ALLOWED_SMTP_PORTS = [25, 465, 587, 2525];
          if (allowPrivateEnvSmtp) {
            if (!Number.isSafeInteger(envSmtpPort) || envSmtpPort < 1 || envSmtpPort > 65535) {
              throw new Error(`Invalid SMTP_PORT ${env.SMTP_PORT}`);
            }
          } else if (!ALLOWED_SMTP_PORTS.includes(envSmtpPort)) {
            throw new Error(`SSRF protection: SMTP_PORT ${envSmtpPort} is not an allowed SMTP port (allowed: ${ALLOWED_SMTP_PORTS.join(', ')})`);
          }
          if (sharedSmtpMailer && sharedSmtpMailerKey !== '__env__') {
            await closeMailer(sharedSmtpMailer);
            sharedSmtpMailer = null;
          }

          const fallbackFromEmail = emailRow.from_email || env.SMTP_FROM_EMAIL || env.SMTP_USERNAME;
          const fallbackFromName = safeDisplayName(emailRow.from_name || env.SMTP_FROM_NAME || '');
          assertDeliverableMessage({ ...emailMessage, fromEmail: fallbackFromEmail });
          const isHtml = emailRow.body.trim().startsWith('<') || emailRow.body.toLowerCase().includes('html');
          const htmlBody: string | undefined = isHtml ? emailRow.body : undefined;
          const textBody: string | undefined = emailRow.text_body || (!isHtml ? emailRow.body : undefined);

          sharedSmtpMailer = await sendOverSmtp({
            host: env.SMTP_HOST,
            port: envSmtpPort,
            secure: env.SMTP_SECURE === 'true',
            startTls: env.SMTP_STARTTLS !== 'false',
            credentials: {
              username: env.SMTP_USERNAME,
              password: env.SMTP_PASSWORD,
            },
            authType: (env.SMTP_AUTH_TYPE as any) || 'plain',
            socketTimeoutMs: 15000,
            responseTimeoutMs: 15000,
          }, {
            from: { name: fallbackFromName, email: fallbackFromEmail },
            to,
            cc,
            bcc,
            reply: emailMessage.replyTo || undefined,
            headers: emailMessage.headers ? { ...emailMessage.headers } : undefined,
            subject: emailRow.subject,
            text: textBody,
            html: htmlBody,
            attachments: emailMessage.attachments
              ? emailMessage.attachments.map(a => ({ filename: a.filename, content: a.content, mimeType: a.mimeType }))
              : undefined,
          }, sharedSmtpMailer);
          sharedSmtpMailerKey = '__env__';

          sendSuccess = true;
          usedProviderName = 'Default Env SMTP';
          usedFromEmail = fallbackFromEmail;
          usedFromName = fallbackFromName;
        } catch (envErr: any) {
          const errText = envErr.message || String(envErr);
          console.error(`Env SMTP failed for email ${emailRow.id}:`, errText);
          failoverHistory.push({
            provider: 'Env SMTP',
            type: 'smtp',
            error: errText,
            timestamp: Date.now(),
            // Without a DeliveryError the settings above were refused: nothing was sent.
            outcome: envErr instanceof DeliveryError ? envErr.kind : 'permanent',
          });
          sharedSmtpMailer = null;
          sharedSmtpMailerKey = null;
        }
      } else if (!sendSuccess && candidateProviders.length === 0) {
        failoverHistory.push({
          provider: 'None',
          type: 'none',
          error: 'No email providers configured in D1 database or environment variables.',
          timestamp: Date.now(),
          outcome: 'permanent',
        });
      }

      // 8. Update email status in D1
      if (sendSuccess) {
        await env.DB.prepare(`
          UPDATE emails
          SET status = 'sent',
              provider_used = ?1,
              delivered_provider_id = ?2,
              provider_message_id = ?3,
              from_email = ?4,
              from_name = ?5,
              failover_history = ?6,
              error = NULL,
              updated_at = ?7
          WHERE id = ?8
        `).bind(
          usedProviderName,
          usedProviderRecord ? usedProviderRecord.id : null,
          providerMessageId,
          usedFromEmail,
          usedFromName,
          failoverHistory.length > 0 ? JSON.stringify(failoverHistory) : null,
          Date.now(),
          emailRow.id
        ).run();

        webhooksEnqueued += await emitEmailWebhook(env, {
          type: 'email.sent',
          email: emailRow,
          status: 'sent',
          attempts: (emailRow.attempts || 0) + 1,
          fromEmail: usedFromEmail || null,
          provider: usedProviderRecord
            ? { id: usedProviderRecord.id, name: usedProviderRecord.name, type: usedProviderRecord.type }
            : { id: null, name: 'Environment SMTP', type: 'smtp' },
          providerMessageId,
          error: null,
        });
      } else {
        const errorSummary = failoverHistory.length > 0
          ? failoverHistory.map(f => `[${f.provider}]: ${f.error}`).join(' | ')
          : 'All providers failed or daily quota exhausted';
        const newAttempts = (emailRow.attempts || 0) + 1;

        await env.DB.prepare(`
          UPDATE emails
          SET status = 'failed',
              error = ?1,
              failover_history = ?2,
              attempts = attempts + 1,
              updated_at = ?3
          WHERE id = ?4
        `).bind(
          errorSummary,
          JSON.stringify(failoverHistory),
          Date.now(),
          emailRow.id
        ).run();

        // Interim failures that will be retried (attempts < 3) do not emit email.failed.
        if (newAttempts >= 3) {
          webhooksEnqueued += await emitEmailWebhook(env, {
            type: 'email.failed',
            email: emailRow,
            status: 'failed',
            attempts: newAttempts,
            fromEmail: emailRow.from_email || null,
            provider: null,
            providerMessageId: null,
            error: errorSummary,
          });
        }
      }

      // 9. Throttle delay & wall-clock budget protection (prevent Cloudflare 30s isolate kill)
      if (Date.now() - batchStartTime > 20000) {
        console.log('Batch execution reached 20s wall-clock threshold; yielding to subsequent invocation.');
        break;
      }
      const throttleDelay = parseInt(env.SMTP_THROTTLE_DELAY_MS || '250', 10);
      if (throttleDelay > 0) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(throttleDelay, 500)));
      }
    }
  } finally {
    // 10. Clean SMTP connection
    await closeMailer(sharedSmtpMailer);
    if (webhooksEnqueued > 0) {
      await dispatchDueWebhookDeliveries(env).catch(err => {
        console.error('Webhook dispatch failed:', err);
      });
    }
  }
}
