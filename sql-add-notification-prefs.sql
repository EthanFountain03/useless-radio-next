-- sql-add-notification-prefs.sql
-- Per-category notification toggles (push + email) + user linkage on push_tokens.
-- Run manually via Supabase Management API or SQL editor (not auto-applied).

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS notify_general BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS notify_videos  BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS notify_drops   BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS notify_tickets BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS notify_live    BOOLEAN NOT NULL DEFAULT true;

-- Lets send-push filter out devices belonging to a user who opted out of a
-- category. Devices registered before sign-in (or never linked) keep user_id
-- null and are always notified, same as the old behavior.
ALTER TABLE public.push_tokens
    ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
