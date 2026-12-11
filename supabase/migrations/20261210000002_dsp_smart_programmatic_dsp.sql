-- =============================================================================
-- DSP SMART v3.0 — Programmatic DSP, Publisher Network & Supply Partner Schema
-- Additive migration on top of 20261210000000_dsp_smart_core_multi_tenant.sql
-- Leaves 20261028000000_dsp_crm_init.sql untouched.
-- =============================================================================

-- 1. Publisher Organizations & Property Registry
CREATE TABLE IF NOT EXISTS public.publisher_organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES public.organizations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  market_country TEXT NOT NULL DEFAULT 'Nigeria',
  currency TEXT NOT NULL DEFAULT 'NGN',
  contact_email TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending_verification'
    CHECK (verification_status IN ('pending_verification', 'under_review', 'verified', 'rejected')),
  payout_status TEXT NOT NULL DEFAULT 'on_hold'
    CHECK (payout_status IN ('on_hold', 'ready', 'suspended')),
  accrued_earnings_minor BIGINT NOT NULL DEFAULT 0 CHECK (accrued_earnings_minor >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.publisher_properties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id UUID NOT NULL REFERENCES public.publisher_organizations(id) ON DELETE CASCADE,
  domain_or_bundle TEXT NOT NULL,
  property_type TEXT NOT NULL CHECK (property_type IN ('website', 'mobile_app', 'video_channel', 'dooh_screen')),
  market_country TEXT NOT NULL DEFAULT 'Nigeria',
  verification_method TEXT NOT NULL DEFAULT 'dns_txt'
    CHECK (verification_method IN ('dns_txt', 'html_meta', 'ads_txt_file', 'app_store_id')),
  verification_token TEXT NOT NULL DEFAULT encode(gen_random_bytes(12), 'hex'),
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected')),
  ads_txt_verified BOOLEAN NOT NULL DEFAULT FALSE,
  supported_formats TEXT[] NOT NULL DEFAULT ARRAY['display'],
  eligibility TEXT NOT NULL DEFAULT 'review' CHECK (eligibility IN ('eligible', 'review', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (publisher_id, domain_or_bundle)
);

CREATE TABLE IF NOT EXISTS public.publisher_placements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES public.publisher_properties(id) ON DELETE CASCADE,
  publisher_id UUID NOT NULL REFERENCES public.publisher_organizations(id) ON DELETE CASCADE,
  placement_code TEXT NOT NULL,
  name TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('display', 'native', 'in_app_display', 'in_app_video', 'web_video', 'ctv', 'audio', 'dooh')),
  dimensions TEXT NOT NULL DEFAULT '300x250',
  floor_price_minor BIGINT NOT NULL DEFAULT 0 CHECK (floor_price_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'NGN',
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'paused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (property_id, placement_code)
);

-- 2. Programmatic Supply Partners & Adapters
CREATE TABLE IF NOT EXISTS public.supply_partners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  partner_type TEXT NOT NULL CHECK (partner_type IN ('ssp', 'ad_exchange', 'programmatic_network', 'direct_publisher', 'video_provider', 'dooh_provider')),
  integration_type TEXT NOT NULL CHECK (integration_type IN ('openrtb_2_5', 'openrtb_2_6', 'partner_api', 'first_party_ad_server')),
  markets TEXT[] NOT NULL DEFAULT ARRAY['NG'],
  currency TEXT NOT NULL DEFAULT 'NGN',
  supported_formats TEXT[] NOT NULL DEFAULT ARRAY['display', 'native'],
  commercial_terms TEXT NOT NULL DEFAULT '',
  credentials_ref TEXT,
  health_status TEXT NOT NULL DEFAULT 'healthy' CHECK (health_status IN ('healthy', 'attention', 'disconnected')),
  timeout_ms INTEGER NOT NULL DEFAULT 120 CHECK (timeout_ms BETWEEN 20 AND 1000),
  qps_limit INTEGER NOT NULL DEFAULT 500 CHECK (qps_limit > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Programmatic DSP Campaigns & Creatives (Tenant Isolated)
CREATE TABLE IF NOT EXISTS public.programmatic_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  objective TEXT NOT NULL,
  supply_route TEXT NOT NULL CHECK (supply_route IN ('direct', 'exchange', 'direct_and_exchange')),
  bidding_strategy TEXT NOT NULL DEFAULT 'fixed_cpm'
    CHECK (bidding_strategy IN ('fixed_cpm', 'max_cpm', 'manual', 'rule_based')),
  bid_cpm_minor BIGINT NOT NULL CHECK (bid_cpm_minor > 0),
  budget_ceiling_minor BIGINT NOT NULL CHECK (budget_ceiling_minor > 0),
  daily_cap_minor BIGINT NOT NULL CHECK (daily_cap_minor > 0),
  spent_minor BIGINT NOT NULL DEFAULT 0 CHECK (spent_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'NGN',
  target_countries TEXT[] NOT NULL DEFAULT ARRAY['NG'],
  allowed_formats TEXT[] NOT NULL DEFAULT ARRAY['display', 'native'],
  frequency_cap_per_day INTEGER NOT NULL DEFAULT 3 CHECK (frequency_cap_per_day >= 1),
  brand_safety_tier TEXT NOT NULL DEFAULT 'strict' CHECK (brand_safety_tier IN ('strict', 'standard')),
  status TEXT NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('draft', 'pending_approval', 'approved', 'delivering', 'paused', 'completed')),
  created_by UUID REFERENCES public.user_profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (spent_minor <= budget_ceiling_minor)
);

CREATE TABLE IF NOT EXISTS public.programmatic_creatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.programmatic_campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  format TEXT NOT NULL,
  dimensions TEXT NOT NULL,
  destination_url TEXT NOT NULL,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Advertiser Prepaid Media Wallets & Immutable Ledger Separation
CREATE TABLE IF NOT EXISTS public.advertiser_media_wallets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  currency TEXT NOT NULL,
  available_balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (available_balance_minor >= 0),
  reserved_balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (reserved_balance_minor >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, currency)
);

CREATE TABLE IF NOT EXISTS public.media_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  campaign_id UUID REFERENCES public.programmatic_campaigns(id) ON DELETE SET NULL,
  publisher_id UUID REFERENCES public.publisher_organizations(id) ON DELETE SET NULL,
  ledger_bucket TEXT NOT NULL
    CHECK (ledger_bucket IN ('advertiser_wallet', 'media_spend_cost', 'publisher_payable', 'platform_fee')),
  amount_minor BIGINT NOT NULL,
  currency TEXT NOT NULL,
  reference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'matched', 'refunded')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast tenant queries & programmatic pacing lookups
CREATE INDEX IF NOT EXISTS idx_prog_campaigns_org_status ON public.programmatic_campaigns(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_pub_props_pub ON public.publisher_properties(publisher_id, verification_status);
CREATE INDEX IF NOT EXISTS idx_pub_placements_prop ON public.publisher_placements(property_id, status);
CREATE INDEX IF NOT EXISTS idx_media_ledger_org ON public.media_ledger_entries(organization_id, ledger_bucket, currency);
