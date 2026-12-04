-- Facts Fetch has learned about a user, injected into every run's system prompt.
-- Deletes are soft (deleted_at) so they can be restored.
CREATE TABLE user_facts (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'fetch' CHECK (source IN ('fetch', 'user')),
  chat_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX user_facts_user_idx
  ON user_facts (user_email, deleted_at, created_at);
