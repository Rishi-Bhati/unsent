-- Migration 0011: One Resend webhook for several entries of the same account
--
-- providers.events_from_provider_id: set by an administrator on entry B to the id of entry A.
--   Events signed by A's webhook may then also be recorded for emails delivered through B.
--   One-way (A's webhook -> B's emails) and one hop only. NULL = only B's own webhook.
-- email_events.content_key: hash of what happened (event type, time, message id, recipients,
--   bounce details). Set only for emails of linked entries, because only those can receive
--   one event through two webhooks (with different svix-id values). NULL everywhere else, so
--   the unique index does not affect other events or rows written by older code.

ALTER TABLE providers ADD COLUMN events_from_provider_id TEXT;

ALTER TABLE email_events ADD COLUMN content_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_events_content_dedup
  ON email_events(email_id, content_key)
  WHERE content_key IS NOT NULL;
