-- sql-add-wallpaper.sql
-- Personal desktop/mobile wallpaper: profile columns + wallpapers storage bucket.
-- Run manually via Supabase Management API or SQL editor (not auto-applied).

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS wallpaper_desktop_url TEXT,
    ADD COLUMN IF NOT EXISTS wallpaper_mobile_url TEXT;

-- Storage bucket for direct wallpaper uploads (one folder per user: {uid}/desktop.ext, {uid}/mobile.ext)
INSERT INTO storage.buckets (id, name, public)
VALUES ('wallpapers', 'wallpapers', true)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Wallpapers publicly viewable"
    ON storage.objects FOR SELECT
    USING (bucket_id = 'wallpapers');

CREATE POLICY "Users can upload own wallpaper"
    ON storage.objects FOR INSERT
    WITH CHECK (
        bucket_id = 'wallpapers'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

CREATE POLICY "Users can update own wallpaper"
    ON storage.objects FOR UPDATE
    USING (
        bucket_id = 'wallpapers'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );

CREATE POLICY "Users can delete own wallpaper"
    ON storage.objects FOR DELETE
    USING (
        bucket_id = 'wallpapers'
        AND (storage.foldername(name))[1] = auth.uid()::text
    );
