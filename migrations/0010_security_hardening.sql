-- Migration 0010: Security hardening (SEC-01, SEC-03, SEC-04)
--
-- SEC-01: Record the exact D1 provider ID that delivered an email so inbound
--         provider events only match emails actually sent through that provider.
-- SEC-03: Deduplicate inbound provider events by (provider_id, provider_event_id)
--         so webhook replays return 200 without storing or forwarding again.
-- SEC-04: Scope idempotency keys per API key owner (COALESCE(api_key_id, 'root'))
--         so different API keys have independent idempotency namespaces.

ALTER TABLE emails ADD COLUMN delivered_provider_id TEXT;

ALTER TABLE email_events ADD COLUMN provider_event_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_email_events_provider_dedup
  ON email_events(provider_id, provider_event_id)
  WHERE provider_event_id IS NOT NULL;

DROP INDEX IF EXISTS idx_emails_idempotency_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_emails_api_key_idempotency_key
  ON emails(COALESCE(api_key_id, 'root'), idempotency_key)
  WHERE idempotency_key IS NOT NULL;
