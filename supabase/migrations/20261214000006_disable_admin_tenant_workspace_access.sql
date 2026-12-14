-- Platform policy: administrators manage tenant metadata and subscriptions, not tenant workspaces.
-- Disable the legacy audited workspace-entry RPC for every application role.
REVOKE EXECUTE ON FUNCTION public.start_audited_admin_workspace_access(uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- The platform API no longer creates workspace access sessions. Keep historical
-- audit records intact for compliance and historical reporting.
