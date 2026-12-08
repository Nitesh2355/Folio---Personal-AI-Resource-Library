-- =============================================================================
-- Folio Migration 002: Row Level Security (RLS) & Data API Permissions
-- Strictly isolates all user-owned records to auth.uid().
-- =============================================================================

-- Data API Grants: Authenticated users only; anonymous callers have no table access
grant usage on schema public to authenticated;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

grant select, insert, update, delete on table
  public.profiles,
  public.categories,
  public.resources,
  public.resource_categories,
  public.tags,
  public.resource_tags,
  public.ai_settings,
  public.resource_embeddings,
  public.resource_attachments
to authenticated;

grant usage, select on all sequences in schema public to authenticated;

revoke execute on function public.match_resource_embeddings(vector, text, int) from anon, public;
grant execute on function public.match_resource_embeddings(vector, text, int) to authenticated;

revoke execute on function public.delete_my_account() from anon, public;
grant execute on function public.delete_my_account() to authenticated;

-- Enable Row Level Security on every user-owned table
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.resources enable row level security;
alter table public.resource_categories enable row level security;
alter table public.tags enable row level security;
alter table public.resource_tags enable row level security;
alter table public.ai_settings enable row level security;
alter table public.resource_embeddings enable row level security;
alter table public.resource_attachments enable row level security;

-- 1. profiles policies
drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete to authenticated
  using ((select auth.uid()) = id);

-- 2. categories policies
drop policy if exists "categories_select_own" on public.categories;
create policy "categories_select_own"
  on public.categories for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "categories_insert_own" on public.categories;
create policy "categories_insert_own"
  on public.categories for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "categories_update_own" on public.categories;
create policy "categories_update_own"
  on public.categories for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "categories_delete_own" on public.categories;
create policy "categories_delete_own"
  on public.categories for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 3. resources policies
drop policy if exists "resources_select_own" on public.resources;
create policy "resources_select_own"
  on public.resources for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "resources_insert_own" on public.resources;
create policy "resources_insert_own"
  on public.resources for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "resources_update_own" on public.resources;
create policy "resources_update_own"
  on public.resources for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "resources_delete_own" on public.resources;
create policy "resources_delete_own"
  on public.resources for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 4. resource_categories policies (verify ownership of both resource and category)
drop policy if exists "resource_categories_select_own" on public.resource_categories;
create policy "resource_categories_select_own"
  on public.resource_categories for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "resource_categories_insert_own" on public.resource_categories;
create policy "resource_categories_insert_own"
  on public.resource_categories for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.categories c
      where c.id = category_id and c.user_id = (select auth.uid())
    )
  );

drop policy if exists "resource_categories_delete_own" on public.resource_categories;
create policy "resource_categories_delete_own"
  on public.resource_categories for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 5. tags policies
drop policy if exists "tags_select_own" on public.tags;
create policy "tags_select_own"
  on public.tags for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "tags_insert_own" on public.tags;
create policy "tags_insert_own"
  on public.tags for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "tags_update_own" on public.tags;
create policy "tags_update_own"
  on public.tags for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "tags_delete_own" on public.tags;
create policy "tags_delete_own"
  on public.tags for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 6. resource_tags policies (verify ownership of both resource and tag)
drop policy if exists "resource_tags_select_own" on public.resource_tags;
create policy "resource_tags_select_own"
  on public.resource_tags for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "resource_tags_insert_own" on public.resource_tags;
create policy "resource_tags_insert_own"
  on public.resource_tags for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
    and exists (
      select 1 from public.tags t
      where t.id = tag_id and t.user_id = (select auth.uid())
    )
  );

drop policy if exists "resource_tags_delete_own" on public.resource_tags;
create policy "resource_tags_delete_own"
  on public.resource_tags for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 7. ai_settings policies
drop policy if exists "ai_settings_select_own" on public.ai_settings;
create policy "ai_settings_select_own"
  on public.ai_settings for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "ai_settings_insert_own" on public.ai_settings;
create policy "ai_settings_insert_own"
  on public.ai_settings for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "ai_settings_update_own" on public.ai_settings;
create policy "ai_settings_update_own"
  on public.ai_settings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "ai_settings_delete_own" on public.ai_settings;
create policy "ai_settings_delete_own"
  on public.ai_settings for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 8. resource_embeddings policies
drop policy if exists "resource_embeddings_select_own" on public.resource_embeddings;
create policy "resource_embeddings_select_own"
  on public.resource_embeddings for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "resource_embeddings_insert_own" on public.resource_embeddings;
create policy "resource_embeddings_insert_own"
  on public.resource_embeddings for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "resource_embeddings_update_own" on public.resource_embeddings;
create policy "resource_embeddings_update_own"
  on public.resource_embeddings for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "resource_embeddings_delete_own" on public.resource_embeddings;
create policy "resource_embeddings_delete_own"
  on public.resource_embeddings for delete to authenticated
  using ((select auth.uid()) = user_id);

-- 9. resource_attachments policies
drop policy if exists "resource_attachments_select_own" on public.resource_attachments;
create policy "resource_attachments_select_own"
  on public.resource_attachments for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "resource_attachments_insert_own" on public.resource_attachments;
create policy "resource_attachments_insert_own"
  on public.resource_attachments for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.resources r
      where r.id = resource_id and r.user_id = (select auth.uid())
    )
  );

drop policy if exists "resource_attachments_delete_own" on public.resource_attachments;
create policy "resource_attachments_delete_own"
  on public.resource_attachments for delete to authenticated
  using ((select auth.uid()) = user_id);
