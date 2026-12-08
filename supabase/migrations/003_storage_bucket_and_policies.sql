-- =============================================================================
-- Folio Migration 003: Private Supabase Storage Bucket & Ownership Policies
-- Bucket: resource-attachments (private, 20 MB limit, PDF & images only)
-- Storage path convention: <auth_uid>/<resource_id>/<uuid>-<slug>.<ext>
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resource-attachments',
  'resource-attachments',
  false,
  20971520, -- 20 MB per-file default limit
  array[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp'
  ]::text[]
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Storage RLS policies enforcing strict per-user folder isolation (<auth.uid()>/...)
drop policy if exists "Users can read their own resource attachments" on storage.objects;
create policy "Users can read their own resource attachments"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'resource-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can upload their own resource attachments" on storage.objects;
create policy "Users can upload their own resource attachments"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'resource-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can update their own resource attachments" on storage.objects;
create policy "Users can update their own resource attachments"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'resource-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'resource-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can delete their own resource attachments" on storage.objects;
create policy "Users can delete their own resource attachments"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'resource-attachments'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
