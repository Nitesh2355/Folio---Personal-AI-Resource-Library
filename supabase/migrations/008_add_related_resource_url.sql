-- Store an optional second/reference link separately from the primary resource URL.
alter table public.resources
  add column if not exists related_url text;

comment on column public.resources.related_url is
  'Optional secondary reference link, such as a tutorial video or social media reel.';
