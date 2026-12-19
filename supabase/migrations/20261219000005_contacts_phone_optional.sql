-- Contacts may be imported from email-only sources. A phone number is optional
-- contact information and must not be required for CSV or Supabase imports.
ALTER TABLE public.contacts
  ALTER COLUMN phone DROP NOT NULL;
