-- Persist the connected destinations chosen in the central Content Studio composer.
-- Additive and backwards-compatible: existing scheduled posts keep their current
-- target_account_id / target_account_label fields.
ALTER TABLE public.content_posts
  ADD COLUMN IF NOT EXISTS target_accounts jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'content_posts_target_accounts_is_array'
      AND conrelid = 'public.content_posts'::regclass
  ) THEN
    ALTER TABLE public.content_posts
      ADD CONSTRAINT content_posts_target_accounts_is_array
      CHECK (
        jsonb_typeof(target_accounts) = 'array'
        AND jsonb_array_length(target_accounts) <= 20
      );
  END IF;
END;
$$;

COMMENT ON COLUMN public.content_posts.target_accounts IS
  'Workspace-scoped social publishing destinations selected in Content Studio; provider tokens are never stored here.';
