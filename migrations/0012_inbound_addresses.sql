-- Migration 0012: Notices for received mail (Resend email.received)
--
-- inbound_addresses: the addresses an administrator wants a notice for. Mail to any other address
--   leaves no trace. provider_id is the entry whose webhook signature must have passed, webhook_id
--   the one outgoing webhook that gets the notice. Without rows, received mail is ignored as before.
-- webhook_deliveries: two indexes that cover email.received rows only.
--   At most one waiting notice per webhook and event, also when Resend repeats an event at the same
--   moment. Finished rows are not covered, so an event can be replayed.
--   The second one finds old notices for the clean-up.

CREATE TABLE IF NOT EXISTS inbound_addresses (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  address         TEXT NOT NULL UNIQUE, -- exact address, lower case
  provider_id     TEXT NOT NULL,
  webhook_id      TEXT NOT NULL,
  forward_subject INTEGER NOT NULL DEFAULT 0,
  is_active       INTEGER NOT NULL DEFAULT 1,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inbound_addresses_provider ON inbound_addresses(provider_id);
CREATE INDEX IF NOT EXISTS idx_inbound_addresses_webhook ON inbound_addresses(webhook_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_deliveries_received_pending
  ON webhook_deliveries(webhook_id, event_id)
  WHERE event_type = 'email.received' AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_received_age
  ON webhook_deliveries(created_at)
  WHERE event_type = 'email.received';
