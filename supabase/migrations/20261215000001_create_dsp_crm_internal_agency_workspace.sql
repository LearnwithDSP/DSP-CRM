-- Create the internal DSP CRM agency workspace without modifying customer tenants or subscriptions.
-- This is a repeatable bootstrap migration for the internal agency workspace.
-- Existing customer organisations and subscriptions are intentionally untouched.

DO $$
DECLARE
  v_owner_id uuid;
  v_owner_email text;
  v_org_id uuid;
  v_role_id uuid;
  v_period_start timestamptz := date_trunc('month', now());
BEGIN
  SELECT id, email
    INTO v_owner_id, v_owner_email
  FROM public.user_profiles
  WHERE is_platform_super_admin = true
  ORDER BY created_at
  LIMIT 1;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Cannot create DSP CRM workspace: no platform super admin profile exists.';
  END IF;

  INSERT INTO public.organizations (
    name, slug, organization_type, commercial_model, status,
    timezone, country, currency, settings, owner_user_id, billing_email
  )
  VALUES (
    'DSP CRM',
    'dsp-crm-agency',
    'internal',
    'internal',
    'active',
    'Africa/Lagos',
    'Nigeria',
    'NGN',
    jsonb_build_object(
      'workspacePurpose', 'agency_internal',
      'healthState', 'Active',
      'healthNote', 'Internal DSP Academy agency workspace',
      'autonomyMode', 'draft_and_approve',
      'billingExempt', true,
      'enabledModules', jsonb_build_array(
        'crm', 'marketing', 'content', 'ads', 'inbox', 'programmatic',
        'ai', 'automation', 'finance', 'integrations', 'reports'
      )
    ),
    v_owner_id,
    v_owner_email
  )
  ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    organization_type = EXCLUDED.organization_type,
    commercial_model = EXCLUDED.commercial_model,
    status = 'active',
    settings = public.organizations.settings || EXCLUDED.settings,
    owner_user_id = COALESCE(public.organizations.owner_user_id, EXCLUDED.owner_user_id),
    billing_email = COALESCE(public.organizations.billing_email, EXCLUDED.billing_email),
    updated_at = now()
  RETURNING id INTO v_org_id;

  INSERT INTO public.organization_roles (
    organization_id, name, role_key, description, is_system,
    scope, hierarchy_level
  )
  VALUES (
    v_org_id, 'Organization Owner', 'org_owner',
    'Primary owner of the internal DSP CRM agency workspace.',
    true, 'organization', 100
  )
  ON CONFLICT (organization_id, role_key) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    is_system = true,
    scope = 'organization',
    hierarchy_level = 100,
    updated_at = now()
  RETURNING id INTO v_role_id;

  INSERT INTO public.organization_members (
    organization_id, user_id, role_id, membership_status,
    joined_at, is_primary_owner, updated_at
  )
  VALUES (
    v_org_id, v_owner_id, v_role_id, 'active',
    now(), true, now()
  )
  ON CONFLICT (organization_id, user_id) DO UPDATE SET
    role_id = EXCLUDED.role_id,
    membership_status = 'active',
    is_primary_owner = true,
    updated_at = now();

  UPDATE public.user_profiles
  SET default_organization_id = v_org_id,
      updated_at = now()
  WHERE id = v_owner_id;

  INSERT INTO public.organization_usage_counters (
    organization_id, period_start, period_end,
    ai_requests_used, ai_tokens_used, active_seats,
    connected_ad_accounts, active_campaigns, active_workflows,
    crm_contacts_count, storage_used_mb, last_warning_tier,
    updated_at
  )
  VALUES (
    v_org_id, v_period_start, v_period_start + interval '1 month',
    0, 0, 1, 0, 0, 0, 0, 0, 0, now()
  )
  ON CONFLICT (organization_id, period_start) DO NOTHING;
END $$;
