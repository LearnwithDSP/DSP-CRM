CREATE TABLE IF NOT EXISTS public.workspace_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(trim(name)) BETWEEN 2 AND 100),
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_teams_org_name_uidx
  ON public.workspace_teams (organization_id, lower(name))
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.workspace_team_members (
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_in_team text NOT NULL DEFAULT 'member' CHECK (role_in_team IN ('lead','member')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, team_id, user_id),
  FOREIGN KEY (team_id, organization_id)
    REFERENCES public.workspace_teams(id, organization_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS workspace_team_members_user_idx
  ON public.workspace_team_members (organization_id, user_id);

CREATE TABLE IF NOT EXISTS public.workspace_team_access_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  team_id uuid NOT NULL,
  project_id uuid REFERENCES public.dsp_projects(id) ON DELETE CASCADE,
  module_key text NOT NULL CHECK (module_key IN (
    'content','crm','engagement','marketing','ads','inbox','automation',
    'reports','intelligence','students','programmatic','finance','contracts'
  )),
  access_level text NOT NULL DEFAULT 'viewer'
    CHECK (access_level IN ('viewer','contributor','operator','manager')),
  capabilities text[] NOT NULL DEFAULT ARRAY['view']::text[],
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','revoked')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  notes text NOT NULL DEFAULT '',
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (team_id, organization_id)
    REFERENCES public.workspace_teams(id, organization_id) ON DELETE CASCADE,
  CHECK (expires_at IS NULL OR expires_at > starts_at)
);

CREATE INDEX IF NOT EXISTS workspace_team_access_org_project_idx
  ON public.workspace_team_access_assignments (organization_id, project_id, module_key, status);

ALTER TABLE public.workspace_teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_team_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_team_access_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.workspace_teams FROM anon, authenticated;
REVOKE ALL ON public.workspace_team_members FROM anon, authenticated;
REVOKE ALL ON public.workspace_team_access_assignments FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_teams TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_team_members TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_team_access_assignments TO service_role;
