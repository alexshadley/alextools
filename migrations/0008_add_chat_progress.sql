-- Whether the user still has work open in a chat. Separate from status, which tracks the agent run.
ALTER TABLE chats ADD COLUMN progress TEXT NOT NULL DEFAULT 'in_progress'
  CHECK (progress IN ('in_progress', 'done'));
