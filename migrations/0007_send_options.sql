-- Migration 0007: Send options (U1 reply_to + allowlisted headers, U3 priority + queue order, U5 metadata)

ALTER TABLE emails ADD COLUMN reply_to TEXT;
ALTER TABLE emails ADD COLUMN headers_json TEXT;
ALTER TABLE emails ADD COLUMN priority TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE emails ADD COLUMN priority_rank INTEGER NOT NULL DEFAULT 1;
ALTER TABLE emails ADD COLUMN metadata_json TEXT;

CREATE INDEX IF NOT EXISTS idx_emails_queue_pick ON emails(status, priority_rank, created_at);
