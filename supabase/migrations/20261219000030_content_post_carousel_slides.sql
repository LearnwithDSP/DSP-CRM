-- Ordered carousel slide asset references. UUID array order is the publishing order.
ALTER TABLE public.content_posts
  ADD COLUMN IF NOT EXISTS media_asset_ids UUID[] NOT NULL DEFAULT '{}'::uuid[];

COMMENT ON COLUMN public.content_posts.media_asset_ids IS
  'Ordered list of approved creative asset IDs for carousel publishing; array position is slide order.';
