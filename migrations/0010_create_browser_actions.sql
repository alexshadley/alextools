-- Clicks Fetch proposes in the user's browser instead of making them. They appear in the drafts pane,
-- where the user approves one (which clicks it) or dismisses it.
CREATE TABLE browser_actions (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
  -- What the click does, in the agent's words, e.g. "Send the message to Sam".
  description TEXT NOT NULL,
  -- The element's role and accessible name, e.g. 'button "Send"'.
  target TEXT NOT NULL DEFAULT '',
  tab_id INTEGER NOT NULL,
  page_url TEXT NOT NULL DEFAULT '',
  page_title TEXT NOT NULL DEFAULT '',
  -- The element and the document it was in. Approving refuses to click if the document changed.
  backend_node_id INTEGER NOT NULL,
  loader_id TEXT NOT NULL,
  -- A small JPEG of the tab as a data: URL, and the element's box in it as JSON fractions {x, y, width, height}.
  screenshot TEXT,
  highlight TEXT,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'running', 'done', 'dismissed')),
  -- Why the last approval failed, shown to the user until they try again.
  error TEXT,
  version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX browser_actions_chat_idx ON browser_actions (chat_id, created_at);
