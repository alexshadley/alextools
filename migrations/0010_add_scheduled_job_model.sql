-- The DeepInfra model each run of an automation uses. NULL means the default.
ALTER TABLE scheduled_jobs ADD COLUMN model TEXT;
