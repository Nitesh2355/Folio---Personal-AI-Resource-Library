-- 006: Consolidate provider choices into Gemini, OpenAI and Other.
-- Preserve existing NVIDIA credentials by converting their saved provider to Other.
alter table public.ai_settings
  add column if not exists base_url text;

update public.ai_settings
set provider = 'other',
    base_url = coalesce(base_url, 'https://integrate.api.nvidia.com/v1')
where provider = 'nvidia';

alter table public.ai_settings
  drop constraint if exists ai_settings_provider_check;

alter table public.ai_settings
  add constraint ai_settings_provider_check
  check (provider in ('gemini', 'openai', 'other'));

update public.resource_embeddings
set provider = 'other'
where provider = 'nvidia';

alter table public.resource_embeddings
  drop constraint if exists resource_embeddings_provider_check;

alter table public.resource_embeddings
  add constraint resource_embeddings_provider_check
  check (provider in ('gemini', 'openai', 'other'));
