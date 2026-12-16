-- 007: Lightweight per-user AI API usage history.
-- Stores request metadata only; never prompts, responses, API keys, tokens or costs.
create table if not exists public.ai_usage_events (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gemini', 'openai', 'other')),
  model text not null,
  action text not null check (action in ('metadata', 'discover', 'embedding', 'connection_test')),
  status text not null check (status in ('success', 'error')),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists ai_usage_events_user_created_idx
  on public.ai_usage_events (user_id, created_at desc);
create index if not exists ai_usage_events_user_provider_idx
  on public.ai_usage_events (user_id, provider, created_at desc);

alter table public.ai_usage_events enable row level security;
drop policy if exists "ai_usage_events_select_own" on public.ai_usage_events;
create policy "ai_usage_events_select_own"
  on public.ai_usage_events for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "ai_usage_events_insert_own" on public.ai_usage_events;
create policy "ai_usage_events_insert_own"
  on public.ai_usage_events for insert to authenticated
  with check ((select auth.uid()) = user_id);

grant select, insert on table public.ai_usage_events to authenticated;
grant usage, select on sequence public.ai_usage_events_id_seq to authenticated;
