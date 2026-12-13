-- Read-only checks for the Nifty 500 add-on.
select universe, count(*) as rows from public.watchlist group by universe order by universe;
select universe, count(*) as rows from public.reports group by universe order by universe;

select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid in ('public.reports'::regclass, 'public.watchlist'::regclass)
order by conrelid::regclass::text, conname;

select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'watchlist'
order by policyname;

select nifty500_enabled, nifty500_candidates, nifty500_min_traded_value
from public.app_settings
where id = 1;
