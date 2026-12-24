-- Read-only verification: no RLS policy should call auth helpers row-by-row.
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND (
    (
      COALESCE(qual, '') ~* 'auth\.(uid|jwt|role|email)\s*\('
      AND COALESCE(qual, '') !~* '\(\s*select\s+auth\.(uid|jwt|role|email)'
    )
    OR
    (
      COALESCE(with_check, '') ~* 'auth\.(uid|jwt|role|email)\s*\('
      AND COALESCE(with_check, '') !~* '\(\s*select\s+auth\.(uid|jwt|role|email)'
    )
  )
ORDER BY tablename, policyname;
