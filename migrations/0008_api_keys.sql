-- Migration 0008: Managed API keys
-- id:               'key_<8 hex>'
-- key_hash:         SHA-256 hex of the full key (the key itself is never stored)
-- key_prefix:       first characters of the key ('unk_' + 8 hex), safe to display
-- secret_encrypted: the key's HMAC signing secret, encrypted with ENCRYPTION_KEY (credential envelope)
-- allowed_from_json: JSON array of lowercase from addresses this key may send as; NULL = any active sender
-- The env API_KEY stays the unrestricted 'root' key and has no row here.

CREATE TABLE IF NOT EXISTS api_keys (
  id                TEXT PRIMARY KEY,
  label             TEXT NOT NULL,
  key_hash          TEXT NOT NULL UNIQUE,
  key_prefix        TEXT NOT NULL,
  secret_encrypted  TEXT NOT NULL,
  allowed_from_json TEXT,
  is_active         INTEGER NOT NULL DEFAULT 1,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  last_used_at      INTEGER
);

-- Which key queued the email: 'root' (env key), 'key_<hex>', or NULL (dashboard / queued before this release)
ALTER TABLE emails ADD COLUMN api_key_id TEXT;
CREATE INDEX IF NOT EXISTS idx_emails_api_key_id ON emails(api_key_id);
