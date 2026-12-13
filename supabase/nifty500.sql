-- Nifty 500 add-on: scope column, composite keys and owner controls.
-- Safe to run more than once. Run before supabase/nifty500_seed.sql.

-- reports: one row per day, kind and universe
alter table public.reports
  add column if not exists universe text not null default 'nifty50'
  check (universe in ('nifty50','nifty500'));
alter table public.reports drop constraint if exists reports_run_date_kind_key;
alter table public.reports drop constraint if exists reports_run_date_kind_universe_key;
alter table public.reports
  add constraint reports_run_date_kind_universe_key unique (run_date, kind, universe);
create index if not exists reports_universe_date on public.reports (universe, run_date desc);

-- watchlist: one list per universe (Nifty 500 contains the Nifty 50, so the key is composite)
alter table public.watchlist
  add column if not exists universe text not null default 'nifty50'
  check (universe in ('nifty50','nifty500'));
alter table public.watchlist drop constraint if exists watchlist_pkey;
alter table public.watchlist add primary key (universe, symbol);

-- only the Nifty 50 list is editable from the browser
drop policy if exists "watchlist all" on public.watchlist;
drop policy if exists "watchlist read" on public.watchlist;
drop policy if exists "watchlist insert nifty50" on public.watchlist;
drop policy if exists "watchlist update nifty50" on public.watchlist;
drop policy if exists "watchlist delete nifty50" on public.watchlist;
create policy "watchlist read" on public.watchlist for select to authenticated using (true);
create policy "watchlist insert nifty50" on public.watchlist for insert to authenticated
  with check (universe = 'nifty50');
create policy "watchlist update nifty50" on public.watchlist for update to authenticated
  using (universe = 'nifty50') with check (universe = 'nifty50');
create policy "watchlist delete nifty50" on public.watchlist for delete to authenticated
  using (universe = 'nifty50');

-- owner controls for the new universe
alter table public.app_settings
  add column if not exists nifty500_enabled boolean not null default true,
  add column if not exists nifty500_candidates int not null default 100
    check (nifty500_candidates between 40 and 150),
  add column if not exists nifty500_min_traded_value bigint not null default 50000000
    check (nifty500_min_traded_value >= 0);
