-- Kova-style multi-key AI provider manager for Folio.
-- Additive only: preserves the existing ai_settings table and its encrypted credentials.
-- API keys are encrypted server-side; RLS prevents users from reading other users' rows.

create table if not exists public.ai_provider_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('gemini','openai','custom')),
  base_url text,
  default_model text,
  label text not null,
  masked_key text not null,
  encrypted_key text not null,
  iv text not null,
  auth_tag text not null,
  enabled boolean not null default true,
  status text not null default 'connected' check (status in ('connected','temporarily_unavailable','invalid','quota_exceeded','rate_limited','model_error','error','disabled')),
  last_tested_at timestamptz,
  last_test_valid boolean,
  last_test_message text,
  last_used_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  last_error_category text,
  cooldown_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_ai_provider_keys_user_provider
  on public.ai_provider_keys(user_id, provider, created_at desc);

create table if not exists public.ai_provider_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  primary_provider text not null default 'gemini' check (primary_provider in ('gemini','openai','custom')),
  primary_key_id uuid references public.ai_provider_keys(id) on delete set null,
  primary_model text not null default 'gemini-4-hydrogen',
  fallback_chain jsonb not null default '[]'::jsonb,
  voice_provider text not null default 'gemini' check (voice_provider in ('gemini','openai')),
  voice_key_id uuid references public.ai_provider_keys(id) on delete set null,
  voice_model text not null default 'gemini-3.5-transcribe',
  allow_legacy_fallback boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_usage_stats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  provider text not null check (provider in ('gemini','openai','custom')),
  model text not null,
  request_count integer not null default 0 check (request_count >= 0),
  success_count integer not null default 0 check (success_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  token_reported_requests integer not null default 0 check (token_reported_requests >= 0),
  estimated_cost_usd numeric(12,6),
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(user_id, provider, model)
);

create index if not exists idx_ai_usage_stats_user_recent
  on public.ai_usage_stats(user_id, updated_at desc);

alter table public.ai_provider_keys enable row level security;
alter table public.ai_provider_settings enable row level security;
alter table public.ai_usage_stats enable row level security;

drop policy if exists "Users manage own ai provider keys" on public.ai_provider_keys;
create policy "Users manage own ai provider keys" on public.ai_provider_keys
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage own ai provider settings" on public.ai_provider_settings;
create policy "Users manage own ai provider settings" on public.ai_provider_settings
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "Users manage own ai usage stats" on public.ai_usage_stats;
create policy "Users manage own ai usage stats" on public.ai_usage_stats
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- No plaintext API keys are stored. Do not migrate ai_settings.encrypted_api_key
-- automatically: its legacy encryption format is different and must be decrypted
-- and re-encrypted by the server using the configured ENCRYPTION_SECRET.
