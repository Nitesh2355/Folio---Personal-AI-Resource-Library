import type { SupabaseClient } from '@supabase/supabase-js';
import { AI_PROVIDERS, type AIProviderId } from '../../shared/types.ts';
import { decryptApiKey } from '../crypto.ts';
import { GeminiProvider } from './geminiProvider.ts';
import { OpenAIProvider } from './openaiProvider.ts';
import { OtherProvider } from './otherProvider.ts';
import type { AIProviderAdapter } from './types.ts';
import { resolveManagedProviderConfig } from './providerManager.ts';

const providers: Record<AIProviderId, AIProviderAdapter> = {
  gemini: new GeminiProvider(),
  openai: new OpenAIProvider(),
  other: new OtherProvider(),
};

export function getAIProvider(providerId: AIProviderId, baseUrl?: string): AIProviderAdapter {
  const adapter = providerId === 'other' ? new OtherProvider(baseUrl) : providers[providerId];
  if (!adapter) {
    throw new Error(`Unsupported AI provider: ${providerId}`);
  }
  return adapter;
}

export function isWorkspaceGeminiAvailable(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export interface ResolvedAIConfig {
  provider: AIProviderId;
  model: string;
  apiKey: string;
  adapter: AIProviderAdapter;
  source: 'byok' | 'workspace';
}

export async function resolveUserAIConfig(
  supabase: SupabaseClient,
  userId: string
): Promise<ResolvedAIConfig | null> {
  const managed = await resolveManagedProviderConfig(supabase, userId);
  if (managed) {
    const providerId = managed.provider;
    const providerMeta = AI_PROVIDERS[providerId];
    const model = providerMeta.models.some((m) => m.id === managed.model)
      ? managed.model
      : (providerMeta.models[0]?.id || managed.model);
    return {
      provider: providerId,
      model,
      apiKey: managed.apiKey,
      adapter: getAIProvider(providerId, managed.baseUrl || undefined),
      source: 'byok',
    };
  }

  const { data: setting, error } = await supabase
    .from('ai_settings')
    .select('provider, selected_model, encrypted_api_key, use_workspace_key, base_url')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !setting) {
    return null;
  }

  const providerId: AIProviderId = setting.provider === 'openai' || setting.provider === 'other' ? setting.provider : 'gemini';
  const providerMeta = AI_PROVIDERS[providerId];
  const model = providerMeta.models.some((m) => m.id === setting.selected_model)
    ? setting.selected_model
    : providerMeta.models[0]?.id || setting.selected_model;

  if (setting.encrypted_api_key) {
    const decrypted = decryptApiKey(setting.encrypted_api_key);
    if (decrypted) {
      return {
        provider: providerId,
        model,
        apiKey: decrypted,
        adapter: getAIProvider(providerId, setting.base_url || undefined),
        source: 'byok',
      };
    }
  }

  if (providerId === 'gemini' && setting.use_workspace_key && isWorkspaceGeminiAvailable()) {
    return {
      provider: 'gemini',
      model,
      apiKey: process.env.GEMINI_API_KEY!.trim(),
      adapter: getAIProvider('gemini'),
      source: 'workspace',
    };
  }

  return null;
}

export function buildResourceEmbeddingText(resource: {
  title: string;
  description: string;
  domain: string;
  resourceType: string;
  personalNotes?: string;
  categories?: string[];
  tags?: string[];
}): string {
  return [
    `Title: ${resource.title}`,
    resource.description ? `Description: ${resource.description}` : '',
    `Domain: ${resource.domain}`,
    `Type: ${resource.resourceType}`,
    resource.categories?.length ? `Categories: ${resource.categories.join(', ')}` : '',
    resource.tags?.length ? `Tags: ${resource.tags.join(', ')}` : '',
    resource.personalNotes ? `Notes: ${resource.personalNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
