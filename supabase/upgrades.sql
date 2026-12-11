-- NSE Day-Trader Desk — optional upgrades (Parts 12A-12F).
--
-- Safe to run on an existing database: every statement uses "if not exists" or
-- drops before it creates. Run this once in the Supabase SQL editor after
-- supabase/schema.sql. The owner runs it; the app never runs DDL itself.

-- 12C: personal trade-rule defaults.
alter table public.settings
  add column if not exists default_stop text not null default 'or-mid'
    check (default_stop in ('or-mid','or-low')),
  add column if not exists default_target numeric not null default 2
    check (default_target in (1, 1.5, 2)),
  add column if not exists default_replays int not null default 10000
    check (default_replays in (1000, 5000, 10000)),
  add column if not exists cash_buffer_pct numeric not null default 10
    check (cash_buffer_pct between 0 and 50),
  add column if not exists max_position_pct numeric not null default 75
    check (max_position_pct between 10 and 100),
  add column if not exists min_reward_risk numeric not null default 1
    check (min_reward_risk between 0.5 and 5);

-- 12F: pinned stocks (at most ten symbols).
alter table public.settings
  add column if not exists pinned text[] not null default '{}'
    check (cardinality(pinned) <= 10);

-- 12B: owner-controlled app settings. One row, id always 1.
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  ai_enabled boolean not null default true,
  retention_days int not null default 14 check (retention_days between 3 and 60),
  top_n int not null default 5 check (top_n between 3 and 10),
  next_n int not null default 15 check (next_n between 5 and 30),
  min_score_highlight int not null default 60 check (min_score_highlight between 0 and 100),
  explain_limit_per_day int not null default 5 check (explain_limit_per_day between 0 and 30),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

alter table public.app_settings enable row level security;

drop policy if exists "app settings read" on public.app_settings;
create policy "app settings read" on public.app_settings
  for select to authenticated using (true);
-- No write policy: writes go through /api/admin-settings with the service role.

-- 12D: paper-trade journal.
create table if not exists public.paper_trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  check_id uuid unique references public.checks(id) on delete set null,
  symbol text not null,
  trade_date date not null,
  entry_ts timestamptz not null,
  entry numeric not null,
  stop numeric not null,
  target numeric not null,
  qty int not null check (qty > 0),
  status text not null default 'open'
    check (status in ('open','target','stop','closed','void')),
  exit_price numeric,
  pnl numeric,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

create index if not exists paper_trades_user_date
  on public.paper_trades (user_id, trade_date desc);

alter table public.paper_trades enable row level security;

drop policy if exists "paper trades read own" on public.paper_trades;
create policy "paper trades read own" on public.paper_trades
  for select to authenticated using (user_id = auth.uid());
-- Inserts and updates happen only on the server (service role).

-- Cleanup now also keeps the journal for 90 days.
drop function if exists public.cleanup_old_data(int);

create or replace function public.cleanup_old_data(keep_days int, paper_keep_days int default 90)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.reports where run_date < (current_date - keep_days);
  delete from public.checks where created_at < (now() - make_interval(days => keep_days));
  delete from public.usage_log where created_at < (now() - make_interval(days => keep_days));
  delete from public.paper_trades where trade_date < (current_date - paper_keep_days);
end;
$$;

revoke all on function public.cleanup_old_data(int, int) from public, anon, authenticated;
grant execute on function public.cleanup_old_data(int, int) to service_role;
