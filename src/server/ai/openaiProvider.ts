import type { ResourceType } from '../../shared/types.ts';
import type {
  AIProviderAdapter,
  AnalyzeResourceInput,
  AnalyzeResourceOutput,
  CandidateResourceForAI,
  ConnectionTestResult,
  RecommendResourcesOutput,
} from './types.ts';

const OPENAI_API_BASE = 'https://api.openai.com/v1';
const REQUEST_TIMEOUT_MS = 18_000;

const VALID_RESOURCE_TYPES: ResourceType[] = [
  'ai_tool',
  'website',
  'github_repo',
  'youtube_video',
  'instagram_link',
  'article',
  'tutorial',
  'software',
  'prompts',
  'other',
];

async function openaiFetch<T>(apiKey: string, endpoint: string, body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${OPENAI_API_BASE}${endpoint}`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });

    const data = (await response.json().catch(() => ({}))) as { error?: { message?: string } } & T;
    if (!response.ok) {
      const errMsg = data?.error?.message || `OpenAI request failed (${response.status})`;
      throw new Error(errMsg);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export class OpenAIProvider implements AIProviderAdapter {
  readonly id = 'openai' as const;
  readonly embeddingModel = 'text-embedding-3-small';

  async testConnection(apiKey: string, model: string): Promise<ConnectionTestResult> {
    const start = Date.now();
    try {
      await openaiFetch<{ choices?: { message?: { content?: string } }[] }>(apiKey, '/chat/completions', {
        model,
        messages: [{ role: 'user', content: 'Respond with OK' }],
        max_tokens: 8,
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: `Connected to OpenAI (${model}) successfully.`,
      };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'OpenAI connection failed.';
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: sanitizeOpenAIError(msg),
      };
    }
  }

  async analyzeResource(
    apiKey: string,
    model: string,
    input: AnalyzeResourceInput
  ): Promise<AnalyzeResourceOutput> {
    const categoryList = input.existingCategories
      .map((c) => `- id:${c.id} "${c.name}"${c.description ? ` (${c.description})` : ''}`)
      .join('\n');

    const prompt = [
      'You are Folio’s fast, accurate resource librarian. Classify the actual linked resource, not just the website hosting it.',
      'Return structured JSON only. Use the supplied page metadata and URL as evidence. Do not claim you watched a video, read a private page, or inspected source code unless its content is included.',
      'TITLE: produce a clean recognizable title (max 80 characters). For GitHub, use owner/repository or the official project name, not a generic phrase.',
      'DESCRIPTION: write one short, useful sentence (max 160 characters) explaining what this specific resource is useful for. Be concrete and avoid marketing fluff. If evidence is limited, describe only what the URL/title reliably establishes.',
      'TYPE: choose the closest allowed type: ai_tool, website, github_repo, youtube_video, instagram_link, article, tutorial, software, prompts, other. Use prompts only when the saved item itself is a reusable prompt/template.',
      'CATEGORIES: choose 1-2 best matching existing category IDs. Match the resource purpose to category names AND descriptions. Never invent IDs. Return [] only if none reasonably fit.',
      'TAGS: return 3-5 specific lowercase searchable tags, avoid generic tags like useful, website, resource, link.',
      'Do not create a new category when an existing category is a reasonable match.',
      '',
      `URL: ${input.url}`,
      `Domain: ${input.domain}`,
      `Raw title: ${input.rawTitle || '(none)'}`,
      `Raw description / extracted page context: ${input.rawDescription || '(none)'}`,
      `Detected type: ${input.detectedType}`,
      `Limited metadata: ${input.limitedMetadata ? 'yes; be conservative and do not speculate' : 'no'}`,
      '',
      'Existing categories (choose IDs from this exact list):',
      categoryList || '(none)',
    ].join('\\n');

    const data = await openaiFetch<{ choices?: { message?: { content?: string } }[] }>(
      apiKey,
      '/chat/completions',
      {
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: 'You organize personal digital library resources accurately into strict JSON.',
          },
          { role: 'user', content: prompt },
        ],
      }
    );

    const rawContent = data.choices?.[0]?.message?.content || '{}';
    const parsed = JSON.parse(rawContent) as Partial<AnalyzeResourceOutput>;
    const validCatIds = new Set(input.existingCategories.map((c) => c.id));
    const filteredCatIds = Array.isArray(parsed.categoryIds)
      ? parsed.categoryIds.filter((id): id is number => typeof id === 'number' && validCatIds.has(id)).slice(0, 3)
      : [];

    const resourceType = VALID_RESOURCE_TYPES.includes(parsed.resourceType as ResourceType)
      ? (parsed.resourceType as ResourceType)
      : input.detectedType;

    const tags = Array.isArray(parsed.tags)
      ? Array.from(
          new Set(
            parsed.tags
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              .map((t) => t.trim().toLowerCase().slice(0, 32))
          )
        ).slice(0, 6)
      : [];

    return {
      title: (parsed.title || input.rawTitle || input.domain).trim().slice(0, 140),
      description: (parsed.description || input.rawDescription || '').trim().slice(0, 400),
      resourceType,
      categoryIds: filteredCatIds,
      suggestedNewCategory:
        filteredCatIds.length === 0 && parsed.suggestedNewCategory?.trim()
          ? parsed.suggestedNewCategory.trim().slice(0, 48)
          : null,
      tags,
    };
  }

  async recommendResources(
    apiKey: string,
    model: string,
    query: string,
    candidates: CandidateResourceForAI[]
  ): Promise<RecommendResourcesOutput> {
    if (candidates.length === 0) {
      return {
        summary: 'No matching resources were found in your saved library.',
        matches: [],
      };
    }

    const catalog = candidates
      .map((c) =>
        JSON.stringify({
          id: c.id,
          title: c.title,
          description: c.description,
          domain: c.domain,
          type: c.resourceType,
          categories: c.categories,
          tags: c.tags,
          notes: c.personalNotes ? c.personalNotes.slice(0, 220) : undefined,
        })
      )
      .join('\n');

    const prompt = [
      'Return JSON with keys: summary (string), matches (array of { resourceId: integer, reason: string }).',
      'ONLY recommend resources from the provided candidate list using their exact integer id. Never invent tools or unsupported capabilities. Select up to 8 relevant items.',
      '',
      `User query: "${query}"`,
      '',
      'Saved candidate resources:',
      catalog,
    ].join('\n');

    const data = await openaiFetch<{ choices?: { message?: { content?: string } }[] }>(
      apiKey,
      '/chat/completions',
      {
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You search a user’s saved digital resource library and explain concisely why saved items match their query.',
          },
          { role: 'user', content: prompt },
        ],
      }
    );

    const rawContent = data.choices?.[0]?.message?.content || '{}';
    const parsed = JSON.parse(rawContent) as Partial<RecommendResourcesOutput>;
    const validIds = new Set(candidates.map((c) => c.id));
    const seen = new Set<number>();
    const matches = Array.isArray(parsed.matches)
      ? parsed.matches
          .filter((m) => {
            if (!m || typeof m.resourceId !== 'number' || !validIds.has(m.resourceId) || seen.has(m.resourceId)) {
              return false;
            }
            seen.add(m.resourceId);
            return true;
          })
          .map((m) => ({
            resourceId: m.resourceId,
            reason: (m.reason || 'Matches your saved library query.').trim().slice(0, 260),
          }))
      : [];

    return {
      summary:
        parsed.summary?.trim() ||
        (matches.length > 0
          ? `Found ${matches.length} relevant ${matches.length === 1 ? 'resource' : 'resources'} in your library.`
          : 'No saved resources closely matched your request.'),
      matches,
    };
  }

  async generateEmbedding(apiKey: string, text: string): Promise<number[] | null> {
    try {
      const data = await openaiFetch<{ data?: { embedding?: number[] }[] }>(apiKey, '/embeddings', {
        model: this.embeddingModel,
        input: text.slice(0, 4000),
        dimensions: 768,
      });
      const embedding = data.data?.[0]?.embedding;
      if (Array.isArray(embedding) && embedding.length === 768) {
        return embedding;
      }
      return null;
    } catch (error) {
      console.error('OpenAI embedding error:', error instanceof Error ? error.message : error);
      return null;
    }
  }
}

function sanitizeOpenAIError(message: string): string {
  if (/invalid_api_key|Incorrect API key|401/i.test(message)) {
    return 'API key was rejected by OpenAI. Check that the key is valid and active.';
  }
  if (/insufficient_quota|429|rate limit/i.test(message)) {
    return 'OpenAI rate limit or billing quota reached for this key.';
  }
  if (/model_not_found|404/i.test(message)) {
    return 'Selected OpenAI model is not available on this account. Try GPT-4o mini.';
  }
  return 'Could not reach OpenAI. Please verify your API key and selected model.';
}
