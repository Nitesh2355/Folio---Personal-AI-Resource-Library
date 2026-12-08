-- =============================================================================
-- Folio Migration 001: Core Schema, Indexes, pgvector, Triggers & Functions
-- Run in Supabase SQL Editor or via `supabase db push`
-- =============================================================================

-- Required PostgreSQL extensions
create extension if not exists pgcrypto;
create extension if not exists vector;

-- Shared updated_at trigger function
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. profiles (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  avatar_url text,
  theme_preference text not null default 'system'
    check (theme_preference in ('light', 'dark', 'system')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- 2. categories
create table if not exists public.categories (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  description text check (description is null or char_length(description) <= 240),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists categories_user_idx on public.categories (user_id);
create unique index if not exists categories_user_lower_name_idx
  on public.categories (user_id, lower(name));

drop trigger if exists trg_categories_updated_at on public.categories;
create trigger trg_categories_updated_at
  before update on public.categories
  for each row execute function public.set_updated_at();

-- 3. resources
create table if not exists public.resources (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  url text not null check (char_length(url) <= 2048),
  normalized_url text not null,
  title text not null check (char_length(trim(title)) between 1 and 200),
  description text not null default '' check (char_length(description) <= 2000),
  domain text not null,
  resource_type text not null default 'website'
    check (resource_type in (
      'ai_tool', 'website', 'github_repo', 'youtube_video',
      'instagram_link', 'article', 'tutorial', 'software', 'other'
    )),
  personal_notes text not null default '' check (char_length(personal_notes) <= 10000),
  is_favourite boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists resources_user_created_idx
  on public.resources (user_id, created_at desc);
create index if not exists resources_user_url_idx
  on public.resources (user_id, normalized_url);
create index if not exists resources_user_fav_idx
  on public.resources (user_id, is_favourite);
create index if not exists resources_user_type_idx
  on public.resources (user_id, resource_type);

drop trigger if exists trg_resources_updated_at on public.resources;
create trigger trg_resources_updated_at
  before update on public.resources
  for each row execute function public.set_updated_at();

-- 4. resource_categories (many-to-many join table, explicitly user-scoped)
create table if not exists public.resource_categories (
  resource_id bigint not null references public.resources(id) on delete cascade,
  category_id bigint not null references public.categories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (resource_id, category_id)
);

create index if not exists resource_categories_user_idx
  on public.resource_categories (user_id);
create index if not exists resource_categories_category_idx
  on public.resource_categories (category_id);

-- 5. tags
create table if not exists public.tags (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 40),
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists tags_user_idx on public.tags (user_id);
create unique index if not exists tags_user_name_idx on public.tags (user_id, name);

-- 6. resource_tags (many-to-many join table, explicitly user-scoped)
create table if not exists public.resource_tags (
  resource_id bigint not null references public.resources(id) on delete cascade,
  tag_id bigint not null references public.tags(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  primary key (resource_id, tag_id)
);

create index if not exists resource_tags_user_idx on public.resource_tags (user_id);
create index if not exists resource_tags_tag_idx on public.resource_tags (tag_id);

-- 7. ai_settings (BYOK encrypted API key configuration)
create table if not exists public.ai_settings (
  id bigserial primary key,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  provider text not null default 'gemini' check (provider in ('gemini', 'openai')),
  encrypted_api_key text,
  key_hint text,
  use_workspace_key boolean not null default false,
  selected_model text not null default 'gemini-4-hydrogen',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create unique index if not exists ai_settings_user_idx on public.ai_settings (user_id);

drop trigger if exists trg_ai_settings_updated_at on public.ai_settings;
create trigger trg_ai_settings_updated_at
  before update on public.ai_settings
  for each row execute function public.set_updated_at();

-- 8. resource_embeddings (pgvector 768-dim semantic embeddings)
create table if not exists public.resource_embeddings (
  resource_id bigint primary key references public.resources(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('gemini', 'openai')),
  model text not null,
  embedding vector(768) not null,
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists resource_embeddings_user_provider_idx
  on public.resource_embeddings (user_id, provider);

-- HNSW cosine index for fast semantic vector search
create index if not exists resource_embeddings_vector_idx
  on public.resource_embeddings
  using hnsw (embedding vector_cosine_ops);

drop trigger if exists trg_resource_embeddings_updated_at on public.resource_embeddings;
create trigger trg_resource_embeddings_updated_at
  before update on public.resource_embeddings
  for each row execute function public.set_updated_at();

-- 9. resource_attachments (metadata for private Supabase Storage files)
create table if not exists public.resource_attachments (
  id bigserial primary key,
  resource_id bigint not null references public.resources(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  file_type text not null
    check (file_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  file_size integer not null check (file_size > 0),
  storage_path text not null unique,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists resource_attachments_resource_idx
  on public.resource_attachments (resource_id);
create index if not exists resource_attachments_user_idx
  on public.resource_attachments (user_id);
create index if not exists resource_attachments_user_resource_idx
  on public.resource_attachments (user_id, resource_id);

-- =============================================================================
-- Functions & Triggers
-- =============================================================================

-- Automatically create profile and default categories when a new Supabase Auth user signs up
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_display_name text;
  v_avatar_url text;
begin
  v_display_name := coalesce(
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name',
    split_part(coalesce(new.email, ''), '@', 1)
  );
  v_avatar_url := coalesce(
    new.raw_user_meta_data ->> 'avatar_url',
    new.raw_user_meta_data ->> 'picture'
  );

  insert into public.profiles (id, email, display_name, avatar_url, theme_preference)
  values (
    new.id,
    coalesce(new.email, new.id::text || '@user.local'),
    nullif(trim(v_display_name), ''),
    nullif(trim(v_avatar_url), ''),
    'system'
  )
  on conflict (id) do update
    set email = excluded.email,
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url),
        updated_at = timezone('utc', now());

  insert into public.categories (user_id, name, description)
  values
    (new.id, 'AI Tools', 'Generative AI apps, agents, models, and utilities'),
    (new.id, 'Development', 'Frameworks, APIs, docs, and engineering tools'),
    (new.id, 'GitHub Repositories', 'Open-source codebases, starters, and packages'),
    (new.id, 'Automation', 'Workflow builders, scripts, and no-code pipelines'),
    (new.id, 'Productivity', 'Note-taking, focus, scheduling, and workspace apps'),
    (new.id, 'Design', 'UI kits, typography, icons, and visual inspiration'),
    (new.id, 'Video & Content Creation', 'Editing, clipping, audio, and creator workflows'),
    (new.id, 'Marketing', 'Growth, SEO, copywriting, and analytics tools'),
    (new.id, 'Learning & Tutorials', 'Courses, guides, explainers, and deep dives'),
    (new.id, 'Other', 'General bookmarks and uncategorized links')
  on conflict do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- RLS-enforced pgvector similarity search RPC (SECURITY INVOKER preserves caller's RLS!)
create or replace function public.match_resource_embeddings(
  query_embedding vector(768),
  match_provider text,
  match_count int default 16
)
returns table (
  resource_id bigint,
  similarity double precision
)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select
    re.resource_id,
    1 - (re.embedding <=> query_embedding) as similarity
  from public.resource_embeddings re
  where re.user_id = (select auth.uid())
    and re.provider = match_provider
  order by re.embedding <=> query_embedding asc
  limit greatest(1, least(match_count, 50));
$$;

-- Self-service account deletion RPC (caller deletes only their own auth.users account + cascaded data)
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  delete from auth.users where id = v_uid;
end;
$$;
