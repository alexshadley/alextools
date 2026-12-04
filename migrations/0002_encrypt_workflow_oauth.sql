ALTER TABLE chats ADD COLUMN active_oauth_token TEXT;

CREATE TABLE workflow_tool_results (
  run_id TEXT NOT NULL,
  tool_call_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed')),
  result_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (run_id, tool_call_id)
);
