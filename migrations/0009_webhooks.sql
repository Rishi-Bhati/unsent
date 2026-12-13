-- Migration 0009: Signed status webhooks, outbox deliveries, and inbound provider events

CREATE TABLE IF NOT EXISTS webhooks (
  id                         TEXT PRIMARY KEY,
  url                        TEXT NOT NULL,
  secret_encrypted           TEXT NOT NULL,
  previous_secret_encrypted  TEXT,
  previous_secret_expires_at INTEGER,
  events_json                TEXT NOT NULL,
  api_key_id                 TEXT,
  description                TEXT,
  is_active                  INTEGER NOT NULL DEFAULT 1,
  created_at                 INTEGER NOT NULL,
  updated_at                 INTEGER NOT NULL,
  last_success_at            INTEGER,
  last_failure_at            INTEGER
);

CREATE INDEX IF NOT EXISTS idx_webhooks_active ON webhooks(is_active);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id      TEXT NOT NULL,
  event_id        TEXT NOT NULL,
  event_type      TEXT NOT NULL,
  payload_json    TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending',
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,
  last_status     INTEGER,
  last_error      TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON webhook_deliveries(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook ON webhook_deliveries(webhook_id, created_at DESC);

CREATE TABLE IF NOT EXISTS email_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  email_id       INTEGER NOT NULL,
  type           TEXT NOT NULL,
  recipient      TEXT,
  reason         TEXT,
  provider_event TEXT,
  occurred_at    INTEGER,
  received_at    INTEGER NOT NULL,
  provider_id    TEXT,
  raw_json       TEXT
);

CREATE INDEX IF NOT EXISTS idx_email_events_email_id ON email_events(email_id, received_at ASC);

ALTER TABLE emails ADD COLUMN provider_message_id TEXT;
CREATE INDEX IF NOT EXISTS idx_emails_provider_message_id ON emails(provider_message_id);
