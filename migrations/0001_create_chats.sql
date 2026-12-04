CREATE TABLE chats (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT 'New chat',
  turns TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(turns)),
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'running')),
  status_detail TEXT,
  active_run_id TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX chats_user_updated_idx
  ON chats (user_email, updated_at DESC);
