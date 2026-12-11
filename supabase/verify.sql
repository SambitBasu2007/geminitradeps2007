-- Run after supabase/schema.sql. Read-only checks; safe to run any time.

-- Expect 50 (the seeded Nifty 50).
select count(*) as watchlist_rows from public.watchlist;

-- Expect five rows: checks, reports, settings, usage_log, watchlist.
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_type = 'BASE TABLE'
order by table_name;

-- Expect rls_enabled = true for all five tables.
select relname as table_name, relrowsecurity as rls_enabled
from pg_class
where relnamespace = 'public'::regnamespace
  and relkind = 'r'
  and relname in ('watchlist', 'settings', 'reports', 'checks', 'usage_log')
order by relname;

-- Expect 4 policies (watchlist, settings, reports, checks) and none on usage_log.
select tablename, policyname, cmd
from pg_policies
where schemaname = 'public'
order by tablename, policyname;
