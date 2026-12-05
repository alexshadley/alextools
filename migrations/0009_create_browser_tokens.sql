-- Pairing tokens for the Fetch Browser extension. A user has at most one: pairing again replaces it.
-- Only a SHA-256 hash of the token is stored; the extension keeps the token itself.
CREATE TABLE browser_tokens (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE INDEX browser_tokens_user_idx ON browser_tokens (user_email);
