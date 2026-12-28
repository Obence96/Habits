-- Habits & Goals: cloud sync table. Run once in Supabase → SQL Editor → New query → Run.
-- One row per user holds the whole data document. Row-level security: you can only ever see and change your own row.

create table if not exists public.app_state (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null,
  rev        bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.app_state enable row level security;

drop policy if exists "read own row"   on public.app_state;
drop policy if exists "insert own row" on public.app_state;
drop policy if exists "update own row" on public.app_state;

create policy "read own row"   on public.app_state for select using (auth.uid() = user_id);
create policy "insert own row" on public.app_state for insert with check (auth.uid() = user_id);
create policy "update own row" on public.app_state for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
-- No delete policy: the app never deletes the row.
