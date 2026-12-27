-- Migration 0013: Time limit for sending (expires_in_seconds on POST /api/send), and indexes for the queue
--
-- expires_at: no new try starts after this time (milliseconds). NULL = no limit.

ALTER TABLE emails ADD COLUMN expires_at INTEGER;

-- Each queue run asks for a few mails among all that are kept. These indexes hold only the mails it asks for.
DROP INDEX IF EXISTS idx_emails_queue_pick;
CREATE INDEX IF NOT EXISTS idx_emails_first_try ON emails(status, priority_rank, created_at)
  WHERE status = 'queued' AND attempts < 1;
CREATE INDEX IF NOT EXISTS idx_emails_next_try ON emails(status, priority_rank, created_at, attempts, updated_at)
  WHERE status = 'queued' AND attempts > 0;
CREATE INDEX IF NOT EXISTS idx_emails_old_waiting ON emails(status, attempts)
  WHERE status = 'failed' AND attempts < 3;
CREATE INDEX IF NOT EXISTS idx_emails_expires_at ON emails(status, expires_at)
  WHERE status IN ('queued', 'sending') AND expires_at IS NOT NULL;
