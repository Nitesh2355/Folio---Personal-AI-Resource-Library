export type ResourceType =
  | 'ai_tool'
  | 'website'
  | 'github_repo'
  | 'youtube_video'
  | 'instagram_link'
  | 'article'
  | 'tutorial'
  | 'software'
  | 'prompts'
  | 'other';

export const RESOURCE_TYPES: { value: ResourceType; label: string; shortLabel: string }[] = [
  { value: 'ai_tool', label: 'AI Tool', shortLabel: 'AI Tool' },
  { value: 'website', label: 'Website', shortLabel: 'Website' },
  { value: 'github_repo', label: 'GitHub Repository', shortLabel: 'GitHub' },
  { value: 'youtube_video', label: 'YouTube Video', shortLabel: 'YouTube' },
  { value: 'instagram_link', label: 'Instagram Link', shortLabel: 'Instagram' },
  { value: 'article', label: 'Article', shortLabel: 'Article' },
  { value: 'tutorial', label: 'Tutorial', shortLabel: 'Tutorial' },
  { value: 'software', label: 'Software', shortLabel: 'Software' },
  { value: 'prompts', label: 'Prompts', shortLabel: 'Prompts' },
  { value: 'other', label: 'Other', shortLabel: 'Other' },
];

export const DEFAULT_CATEGORIES: { name: string; description: string }[] = [
  { name: 'AI Tools', description: 'Generative AI apps, agents, models, and utilities' },
  { name: 'Development', description: 'Frameworks, APIs, docs, and engineering tools' },
  { name: 'GitHub Repositories', description: 'Open-source codebases, starters, and packages' },
  { name: 'Automation', description: 'Workflow builders, scripts, and no-code pipelines' },
  { name: 'Productivity', description: 'Note-taking, focus, scheduling, and workspace apps' },
  { name: 'Design', description: 'UI kits, typography, icons, and visual inspiration' },
  { name: 'Video & Content Creation', description: 'Editing, clipping, audio, and creator workflows' },
  { name: 'Marketing', description: 'Growth, SEO, copywriting, and analytics tools' },
  { name: 'Learning & Tutorials', description: 'Courses, guides, explainers, and deep dives' },
  { name: 'Other', description: 'General bookmarks and uncategorized links' },
];

export type AIProviderId = 'gemini' | 'openai' | 'other';

export interface AIModelOption {
  id: string;
  label: string;
  description: string;
}

export interface AIProviderInfo {
  id: AIProviderId;
  name: string;
  keyPrefixHint: string;
  docsUrl: string;
  embeddingModel: string;
  models: AIModelOption[];
}

export const AI_PROVIDERS: Record<AIProviderId, AIProviderInfo> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    keyPrefixHint: 'AIza...',
    docsUrl: 'https://aistudio.google.com/apikey',
    embeddingModel: 'gemini-embedding-2',
    models: [
      {
        id: 'gemini-4-hydrogen',
        label: 'Gemini 4 Flash (Hydrogen)',
        description: 'Fast, balanced quality for smart tagging and library search',
      },
      {
        id: 'gemini-3.1-flash-lite',
        label: 'Gemini 3.1 Flash Lite',
        description: 'Ultra-low latency for rapid metadata extraction',
      },
      {
        id: 'gemini-4-neon',
        label: 'Gemini 4 Pro (Neon)',
        description: 'Higher reasoning depth for complex semantic matching',
      },
      {
        id: 'gemini-4-carbon',
        label: 'Gemini 4 Carbon',
        description: 'Deep reasoning for multi-constraint library queries',
      },
    ],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    keyPrefixHint: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
    embeddingModel: 'text-embedding-3-small',
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o mini',
        description: 'Fast and cost-efficient for tagging and search',
      },
      {
        id: 'gpt-4.1-mini',
        label: 'GPT-4.1 mini',
        description: 'Balanced speed and strong structured extraction',
      },
      {
        id: 'gpt-4o',
        label: 'GPT-4o',
        description: 'High-accuracy synthesis and semantic matching',
      },
      {
        id: 'gpt-4.1',
        label: 'GPT-4.1',
        description: 'Flagship precision for complex queries',
      },
    ],
  },
  other: {
    id: 'other',
    name: 'Other provider',
    keyPrefixHint: 'API key',
    docsUrl: 'https://openrouter.ai/keys',
    embeddingModel: '',
    models: [],
  },
};

export interface CategoryDTO {
  id: number;
  name: string;
  description: string | null;
  resourceCount: number;
  createdAt: string;
}

export interface TagDTO {
  id: number;
  name: string;
}

export interface AttachmentDTO {
  id: number;
  resourceId: number;
  fileName: string;
  fileType: string;
  fileSize: number;
  storagePath: string;
  storageProvider: 'supabase';
  createdAt: string;
}

export interface StorageConfigDTO {
  provider: 'supabase';
  bucketName: string;
  maxFileSizeBytes: number;
  maxFileSizeMb: number;
  allowedMimeTypes: string[];
  supabaseConfigured: boolean;
}

export const ALLOWED_ATTACHMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export const ALLOWED_ATTACHMENT_ACCEPT =
  'application/pdf,image/jpeg,image/png,image/webp,.pdf,.jpg,.jpeg,.png,.webp';

export interface ResourceDTO {
  id: number;
  url: string;
  relatedUrl: string | null;
  normalizedUrl: string;
  title: string;
  description: string;
  domain: string;
  resourceType: ResourceType;
  personalNotes: string;
  isFavourite: boolean;
  metadata: Record<string, unknown>;
  categories: { id: number; name: string }[];
  tags: { id: number; name: string }[];
  attachments?: AttachmentDTO[];
  attachmentCount?: number;
  hasEmbedding?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfileDTO {
  id: string;
  uid: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  themePreference: 'light' | 'dark' | 'system';
  resourceCount: number;
  categoryCount: number;
  favouriteCount: number;
  createdAt: string;
}


export interface AIUsageEventDTO {
  id: number;
  provider: AIProviderId;
  model: string;
  action: 'metadata' | 'discover' | 'embedding' | 'connection_test';
  status: 'success' | 'error';
  durationMs: number;
  createdAt: string;
}

export interface AIUsageGroupDTO {
  provider: AIProviderId;
  model?: string;
  requests: number;
  successes: number;
  failures: number;
  lastUsed: string | null;
}

export interface AIUsageDTO {
  rangeDays: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  successRate: number;
  byProvider: AIUsageGroupDTO[];
  byModel: AIUsageGroupDTO[];
  recent: AIUsageEventDTO[];
}

export interface AISettingsDTO {
  configured: boolean;
  provider: AIProviderId;
  selectedModel: string;
  hasCustomKey: boolean;
  keyHint: string | null;
  useWorkspaceKey: boolean;
  workspaceKeyAvailable: boolean;
  baseUrl: string | null;
  encryptionConfigured: boolean;
  indexedCount: number;
  totalResourceCount: number;
}

export interface ExtractedMetadataDTO {
  url: string;
  normalizedUrl: string;
  domain: string;
  title: string;
  description: string;
  resourceType: ResourceType;
  siteName?: string;
  author?: string;
  limitedMetadata: boolean;
  limitedReason?: string;
  duplicateResource?: {
    id: number;
    title: string;
    createdAt: string;
  } | null;
  aiSuggested?: {
    title: string;
    description: string;
    resourceType: ResourceType;
    categoryIds: number[];
    suggestedNewCategory?: string | null;
    tags: string[];
  } | null;
  aiNotice?: string | null;
}

export interface AIDiscoverMatchDTO {
  resource: ResourceDTO;
  reason: string;
  matchType: 'semantic' | 'hybrid' | 'keyword';
}

export interface AIDiscoverResponseDTO {
  query: string;
  summary: string;
  matches: AIDiscoverMatchDTO[];
  providerUsed: AIProviderId;
  modelUsed: string;
  usedEmbeddings: boolean;
}

export interface OverviewDTO {
  categories: CategoryDTO[];
  recentResources: ResourceDTO[];
  favouriteResources: ResourceDTO[];
  totalResources: number;
  aiSettings: AISettingsDTO;
}

export type ThemePreference = 'light' | 'dark' | 'system';
export type NavSection = 'home' | 'resources' | 'categories' | 'favourites' | 'discover' | 'settings';
