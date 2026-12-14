-- Nifty 500 fix pack: light report headers for the History list.
-- Safe to run more than once. Run after supabase/nifty500.sql.

alter table public.reports add column if not exists top_symbols text[];

-- Backfill the first three symbols of every existing ranking. The < 4 guard
-- skips rows whose ranking is null or not an array.
update public.reports r
set top_symbols = (
  select array_agg(sym order by ord)
  from (
    select e->>'symbol' as sym, ord
    from jsonb_array_elements(r.ranking->'all') with ordinality as t(e, ord)
    where ord <= 3
  ) s
)
where r.top_symbols is null
  and r.ranking is not null
  and jsonb_typeof(r.ranking->'all') = 'array';

create index if not exists reports_universe_date_kind
  on public.reports (universe, run_date desc, kind);
