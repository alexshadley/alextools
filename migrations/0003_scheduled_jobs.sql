CREATE TABLE scheduled_jobs (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  cron TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  -- The next cron occurrence to run. The scheduler claims an occurrence by advancing this value.
  next_run_at TEXT,
  last_run_at TEXT,
  -- The chat in which Fetch created this job, when it came from the schedule tool.
  source_chat_id TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX scheduled_jobs_due_idx
  ON scheduled_jobs (next_run_at) WHERE deleted_at IS NULL;
CREATE INDEX scheduled_jobs_user_idx
  ON scheduled_jobs (user_email, created_at DESC);

-- One row per cron occurrence. The primary key makes each occurrence start at most one chat.
CREATE TABLE scheduled_job_runs (
  job_id TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (job_id, scheduled_for)
);

ALTER TABLE chats ADD COLUMN scheduled_job_id TEXT;
CREATE INDEX chats_scheduled_job_idx ON chats (scheduled_job_id) WHERE scheduled_job_id IS NOT NULL;

-- Scheduled runs have no browser session, so each user with jobs keeps one encrypted Google
-- refresh token here. It is refreshed whenever the user signs in or saves a job.
CREATE TABLE google_credentials (
  user_email TEXT PRIMARY KEY,
  oauth_token TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
