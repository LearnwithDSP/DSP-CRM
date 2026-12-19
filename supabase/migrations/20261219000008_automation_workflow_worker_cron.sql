-- Run due workflow schedules and queued automation jobs once per minute.
-- The worker validates this shared secret server-side; the secret value remains in Supabase Vault.
DO $$
DECLARE
  existing_job_id bigint;
BEGIN
  SELECT jobid INTO existing_job_id
  FROM cron.job
  WHERE jobname = 'dsp-crm-automation-workflow-worker'
  LIMIT 1;

  IF existing_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(existing_job_id);
  END IF;

  PERFORM cron.schedule(
    'dsp-crm-automation-workflow-worker',
    '* * * * *',
    $worker$
      SELECT net.http_post(
        url := 'https://dsp-crm-theta.vercel.app/api/internal/automations/worker/run',
        headers := jsonb_build_object(
          'x-automation-cron-secret',
          (SELECT decrypted_secret
           FROM vault.decrypted_secrets
           WHERE name = 'dsp_crm_paystack_renewal_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
      );
    $worker$
  );
END
$$;
