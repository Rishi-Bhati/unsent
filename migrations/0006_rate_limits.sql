-- Migration 0006: Fixed-window rate-limit counters
-- bucket:       what is being limited, e.g. 'login:<client ip>' (failed dashboard logins) or 'send:global'
-- window_start: start of the fixed window, epoch ms
-- count:        hits counted in that window
-- expires_at:   end of the window, epoch ms; rows past it are swept opportunistically

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       TEXT    NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL DEFAULT 0,
  expires_at   INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

-- Index for fast expiry sweeps
CREATE INDEX IF NOT EXISTS idx_rate_limits_expires ON rate_limits(expires_at);
