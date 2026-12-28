-- 0004_todo_notify.sql — remember when a task's due-time chat notification was handled,
-- so the cron never sends the same "time to do this" message twice.
ALTER TABLE todos ADD COLUMN notified_at TIMESTAMPTZ;
