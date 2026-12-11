-- =============================================================================
-- DSP SMART — TARGETED DEMO ROW INSPECTION & CLEANUP SCRIPT
-- Run in Supabase SQL Editor ONLY if any early development seed/demo rows exist.
-- SAFE GUARDS:
--   1. NEVER deletes verified Super Admin (stanleypatrick380@gmail.com / 457cdd87-bb54-4e93-90eb-d90bc56fcd94).
--   2. NEVER touches genuine customer organizations, genuine subscription_plans, or audit_logs.
--   3. First SELECT inspects matching demo slugs/emails before deleting.
-- =============================================================================

-- Step 1: Inspect matching synthetic seed rows before deleting
SELECT id, name, slug, organization_type, status
FROM public.organizations
WHERE slug IN ('northstar-realty', 'kora-wellness', 'apex-consult', 'shurefire-global', 'vision-planet');

SELECT id, full_name, email, is_platform_super_admin
FROM public.user_profiles
WHERE email IN ('tomi@dspacademy.org', 'amaka@dspacademy.org', 'chidi@northstarrealty.ng', 'seyi@apexconsult.ng')
  AND id <> '457cdd87-bb54-4e93-90eb-d90bc56fcd94'::uuid
  AND email <> 'stanleypatrick380@gmail.com';

-- Step 2: Execute targeted cleanup inside a transaction
BEGIN;

DELETE FROM public.organizations
WHERE slug IN ('northstar-realty', 'kora-wellness', 'apex-consult', 'shurefire-global', 'vision-planet');

DELETE FROM public.user_profiles
WHERE email IN ('tomi@dspacademy.org', 'amaka@dspacademy.org', 'chidi@northstarrealty.ng', 'seyi@apexconsult.ng')
  AND id <> '457cdd87-bb54-4e93-90eb-d90bc56fcd94'::uuid
  AND email <> 'stanleypatrick380@gmail.com';

COMMIT;
