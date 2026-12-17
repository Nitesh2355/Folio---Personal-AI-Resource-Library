-- Add Prompts as a supported resource type.
alter table public.resources
  drop constraint if exists resources_resource_type_check;

alter table public.resources
  add constraint resources_resource_type_check
  check (resource_type in (
    'ai_tool', 'website', 'github_repo', 'youtube_video',
    'instagram_link', 'article', 'tutorial', 'software', 'prompts', 'other'
  ));
