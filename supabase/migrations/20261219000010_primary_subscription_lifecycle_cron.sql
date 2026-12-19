-- Keep paid subscription lifecycle states current even when no workspace user opens Billing.
DO $$
DECLARE
  existing_job_id bigint;
BEGIN
  SELECT jobid INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'dsp-crm-primary-subscription-lifecycle'
  LIMIT 1;

  IF existing_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job_id);
  END IF;

  PERFORM cron.schedule(
    'dsp-crm-primary-subscription-lifecycle',
    '*/15 * * * *',
    $lifecycle$
      UPDATE public.organization_subscriptions AS s
      SET
        status = CASE WHEN s.cancel_at_period_end THEN 'cancelled' ELSE 'past_due' END,
        lifecycle_state = CASE
          WHEN s.cancel_at_period_end THEN 'cancelled'
          WHEN now() < s.current_period_end
            + make_interval(days => COALESCE(p.grace_period_days, ps.default_grace_period_days, 2))
            THEN 'grace_period'
          ELSE 'read_only'
        END,
        read_only_locked_at = CASE
          WHEN s.cancel_at_period_end THEN COALESCE(s.read_only_locked_at, now())
          WHEN now() >= s.current_period_end
            + make_interval(days => COALESCE(p.grace_period_days, ps.default_grace_period_days, 2))
            THEN COALESCE(s.read_only_locked_at, now())
          ELSE s.read_only_locked_at
        END,
        updated_at = now()
      FROM public.subscription_plans AS p
      CROSS JOIN public.platform_settings AS ps
      WHERE ps.id = 'global'
        AND p.id = s.plan_id
        AND s.status = 'active'
        AND s.current_period_end <= now();

      UPDATE public.organization_subscriptions AS s
      SET
        lifecycle_state = CASE
          WHEN now() < s.trial_ends_at THEN
            CASE
              WHEN CEIL(EXTRACT(EPOCH FROM (s.trial_ends_at - now())) / 86400.0)
                <= ps.trial_ending_soon_threshold_days THEN 'trial_ending_soon'
              ELSE 'active_trial'
            END
          WHEN now() < COALESCE(
            s.trial_grace_ends_at,
            s.trial_ends_at + make_interval(days => COALESCE(p.grace_period_days, ps.default_grace_period_days, 2))
          ) THEN 'grace_period'
          ELSE 'read_only'
        END,
        read_only_locked_at = CASE
          WHEN now() >= COALESCE(
            s.trial_grace_ends_at,
            s.trial_ends_at + make_interval(days => COALESCE(p.grace_period_days, ps.default_grace_period_days, 2))
          ) THEN COALESCE(s.read_only_locked_at, now())
          ELSE s.read_only_locked_at
        END,
        updated_at = now()
      FROM public.subscription_plans AS p
      CROSS JOIN public.platform_settings AS ps
      WHERE ps.id = 'global'
        AND p.id = s.plan_id
        AND s.status = 'trial'
        AND s.trial_ends_at IS NOT NULL;
    $lifecycle$
  );
END
$$;
