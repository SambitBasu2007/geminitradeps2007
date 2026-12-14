-- NSE Day-Trader Desk — Supabase schema.
--
-- How to run (fresh project, once):
--   1. Create a project at https://supabase.com (free tier).
--   2. Open Dashboard -> SQL Editor -> New query.
--   3. Paste this whole file and press Run.
--   4. Paste supabase/verify.sql and press Run; expect 50 watchlist rows
--      and five tables (checks, reports, settings, usage_log, watchlist).
--
-- The seed list below is the Nifty 50 as shipped with the Python research
-- pack. Re-check it against NSE's official constituent list before going live
-- and edit rows in public.watchlist if the index composition has changed.

create table public.watchlist (
  symbol text primary key check (symbol ~ '^[A-Z0-9.^&-]{1,20}$'),
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  budget numeric not null default 5000 check (budget > 0),
  max_loss_per_trade numeric not null default 50 check (max_loss_per_trade > 0),
  max_daily_loss numeric not null default 150 check (max_daily_loss > 0),
  max_order numeric not null default 4000 check (max_order > 0),
  updated_at timestamptz not null default now()
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  run_date date not null,
  kind text not null check (kind in ('morning','evening')),
  status text not null check (status in ('ok','partial','skipped','failed')),
  note text,
  market jsonb,
  ranking jsonb,
  review jsonb,
  ai_text text,
  ai_error text,
  top_symbols text[],
  created_at timestamptz not null default now(),
  unique (run_date, kind)
);

create table public.checks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  symbol text not null,
  result jsonb not null,
  ai_text text,
  created_at timestamptz not null default now()
);

create table public.usage_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('check','explain','rescan')),
  created_at timestamptz not null default now()
);

create index on public.reports (run_date desc);
create index on public.checks (user_id, created_at desc);
create index on public.usage_log (user_id, kind, created_at desc);

alter table public.watchlist enable row level security;
alter table public.settings enable row level security;
alter table public.reports enable row level security;
alter table public.checks enable row level security;
alter table public.usage_log enable row level security;

create policy "watchlist all" on public.watchlist for all to authenticated using (true) with check (true);
create policy "settings own" on public.settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "reports read" on public.reports for select to authenticated using (true);
create policy "checks read own" on public.checks for select to authenticated using (user_id = auth.uid());
-- usage_log has no policies on purpose: only the server (service role) can touch it.
-- reports and checks have no insert policy: only the server writes them.

create or replace function public.cleanup_old_data(keep_days int)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.reports where run_date < (current_date - keep_days);
  delete from public.checks where created_at < (now() - make_interval(days => keep_days));
  delete from public.usage_log where created_at < (now() - make_interval(days => keep_days));
end;
$$;
revoke all on function public.cleanup_old_data(int) from public, anon, authenticated;
grant execute on function public.cleanup_old_data(int) to service_role;

insert into public.watchlist (symbol, position)
select s, n from unnest(array[
  'ADANIENT.NS','ADANIPORTS.NS','APOLLOHOSP.NS','ASIANPAINT.NS','AXISBANK.NS','BAJAJ-AUTO.NS',
  'BAJAJFINSV.NS','BAJFINANCE.NS','BEL.NS','BHARTIARTL.NS','BSE.NS','CIPLA.NS','COALINDIA.NS',
  'DRREDDY.NS','EICHERMOT.NS','ETERNAL.NS','GRASIM.NS','HCLTECH.NS','HDFCBANK.NS','HDFCLIFE.NS',
  'HINDALCO.NS','HINDUNILVR.NS','ICICIBANK.NS','INDIGO.NS','INFY.NS','ITC.NS','JIOFIN.NS',
  'JSWSTEEL.NS','KOTAKBANK.NS','LT.NS','M&M.NS','MARUTI.NS','MAXHEALTH.NS','NESTLEIND.NS',
  'NTPC.NS','ONGC.NS','POWERGRID.NS','RELIANCE.NS','SBILIFE.NS','SBIN.NS','SHRIRAMFIN.NS',
  'SUNPHARMA.NS','TATACONSUM.NS','TATASTEEL.NS','TCS.NS','TECHM.NS','TITAN.NS','TMPV.NS',
  'TRENT.NS','ULTRACEMCO.NS'
]) with ordinality as t(s, n);
