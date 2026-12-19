-- Standardize all customer subscription grace periods to two calendar days.
-- Existing trials receive the same two-day grace window from their recorded trial end.
UPDATE public.platform_settings
SET default_grace_period_days = 2,
    updated_at = now()
WHERE id = 'global';

UPDATE public.subscription_plans
SET grace_period_days = 2,
    updated_at = now()
WHERE grace_period_days <> 2;

UPDATE public.organization_subscriptions
SET trial_grace_ends_at = trial_ends_at + interval '2 days',
    updated_at = now()
WHERE status = 'trial'
  AND trial_ends_at IS NOT NULL
  AND trial_grace_ends_at IS DISTINCT FROM trial_ends_at + interval '2 days';
