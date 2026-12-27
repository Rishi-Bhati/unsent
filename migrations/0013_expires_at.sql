-- Migration 0013: Time limit for sending (expires_in_seconds on POST /api/send)
--
-- expires_at: no new try starts after this time (milliseconds). NULL = no limit.

ALTER TABLE emails ADD COLUMN expires_at INTEGER;
