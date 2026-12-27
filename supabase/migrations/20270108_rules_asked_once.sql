-- The access rules that do not look at the row are asked once per request.
--
-- "Platform admins can read all" (is_platform_admin(), three lookups) and
-- "Enable all for authenticated users" (auth.role()) were worked out again
-- for every row a read passed over: a search on a phone number asked 21,000
-- times and went through 836 MB of memory, and the database's machine has
-- 407 MB. Opening the dashboard and the orders together stopped it twice
-- (26 and 27 December 2026). Inside a (select …) Postgres works the answer
-- out once and keeps it. Who sees what does not change.
--
-- Only rules that are exactly one of these two expressions are touched.
SET lock_timeout = '3s';
SET search_path = public; -- so the rules read back as written below, whatever the session's path
DO $$
DECLARE p record; v_using text; v_check text; n int := 0;
BEGIN
    FOR p IN SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public' LOOP
        v_using := CASE p.qual WHEN 'is_platform_admin()' THEN '((SELECT public.is_platform_admin()))'
                               WHEN '(auth.role() = ''authenticated''::text)' THEN '((SELECT auth.role()) = ''authenticated''::text)' END;
        v_check := CASE p.with_check WHEN 'is_platform_admin()' THEN '((SELECT public.is_platform_admin()))'
                                     WHEN '(auth.role() = ''authenticated''::text)' THEN '((SELECT auth.role()) = ''authenticated''::text)' END;
        IF v_using IS NULL AND v_check IS NULL THEN CONTINUE; END IF;
        EXECUTE format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename)
            || COALESCE(' USING ' || v_using, '') || COALESCE(' WITH CHECK ' || v_check, '');
        n := n + 1;
    END LOOP;
    RAISE NOTICE '% rules changed', n;
END $$;
RESET search_path;
RESET lock_timeout;
