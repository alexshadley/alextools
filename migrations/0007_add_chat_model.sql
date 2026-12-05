-- The DeepInfra model a chat runs on, chosen before its first message. NULL means the default.
ALTER TABLE chats ADD COLUMN model TEXT;
