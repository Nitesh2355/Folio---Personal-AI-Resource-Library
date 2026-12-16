-- 005: Allow NVIDIA NIM as a BYOK provider.
-- Existing provider settings and embedding rows remain unchanged.
alter table public.ai_settings
  drop constraint if exists ai_settings_provider_check;

alter table public.ai_settings
  add constraint ai_settings_provider_check
  check (provider in ('gemini', 'openai', 'nvidia'));

alter table public.resource_embeddings
  drop constraint if exists resource_embeddings_provider_check;

alter table public.resource_embeddings
  add constraint resource_embeddings_provider_check
  check (provider in ('gemini', 'openai', 'nvidia'));
