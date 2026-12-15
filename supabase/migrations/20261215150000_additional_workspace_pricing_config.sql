alter table public.platform_settings
  add column if not exists additional_workspace_pricing jsonb;

comment on column public.platform_settings.additional_workspace_pricing is
  'Platform-admin configuration for recurring additional workspace pricing; separate from base SaaS subscription pricing.';
