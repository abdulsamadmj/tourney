-- ====================================================================
-- SUPABASE STORAGE BUCKETS & POLICIES
-- ====================================================================

-- 1. Create storage buckets for tournament assets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
    ('tournament-assets', 'tournament-assets', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']),
    ('team-logos', 'team-logos', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml']),
    ('player-photos', 'player-photos', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET 
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Storage access policies
CREATE POLICY "Public read for tournament assets"
ON storage.objects FOR SELECT
USING (bucket_id IN ('tournament-assets', 'team-logos', 'player-photos'));

CREATE POLICY "Admins can upload tournament assets"
ON storage.objects FOR INSERT
WITH CHECK (
    bucket_id IN ('tournament-assets', 'team-logos', 'player-photos') AND
    public.is_admin()
);

CREATE POLICY "Admins can update and delete tournament assets"
ON storage.objects FOR ALL
USING (
    bucket_id IN ('tournament-assets', 'team-logos', 'player-photos') AND
    public.is_admin()
);
