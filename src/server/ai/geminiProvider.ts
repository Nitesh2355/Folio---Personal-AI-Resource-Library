import { GoogleGenAI, Type } from '@google/genai';
import type { ResourceType } from '../../shared/types.ts';
import type {
  AIProviderAdapter,
  AnalyzeResourceInput,
  AnalyzeResourceOutput,
  CandidateResourceForAI,
  ConnectionTestResult,
  RecommendResourcesOutput,
} from './types.ts';

const VALID_RESOURCE_TYPES: ResourceType[] = [
  'ai_tool',
  'website',
  'github_repo',
  'youtube_video',
  'instagram_link',
  'article',
  'tutorial',
  'software',
  'other',
];

function createClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export class GeminiProvider implements AIProviderAdapter {
  readonly id = 'gemini' as const;
  readonly embeddingModel = 'gemini-embedding-2';

  async testConnection(apiKey: string, model: string): Promise<ConnectionTestResult> {
    const start = Date.now();
    try {
      const ai = createClient(apiKey);
      const response = await ai.models.generateContent({
        model,
        contents: 'Respond with the single word: OK',
      });
      const text = (response.text || '').trim();
      return {
        ok: true,
        latencyMs: Date.now() - start,
        message: text ? `Connected to ${model} successfully.` : `Connected to ${model}.`,
      };
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Connection test failed.';
      return {
        ok: false,
        latencyMs: Date.now() - start,
        message: sanitizeProviderError(msg),
      };
    }
  }

  async analyzeResource(
    apiKey: string,
    model: string,
    input: AnalyzeResourceInput
  ): Promise<AnalyzeResourceOutput> {
    const ai = createClient(apiKey);
    const categoryList = input.existingCategories
      .map((c) => `- id:${c.id} "${c.name}"${c.description ? ` (${c.description})` : ''}`)
      .join('\n');

    const prompt = [
      'Analyze the following saved web resource metadata and organize it for a personal digital library.',
      'Rules:',
      '1. Never invent capabilities or content that are not supported by the provided URL and metadata.',
      '2. Write a clean, concise title (max 80 chars) and a factual 1-2 sentence description (max 220 chars).',
      '3. Prefer choosing 1-2 existing category IDs from the list below. Only suggest a new category name if NONE of the existing categories fit.',
      '4. Provide 2-5 concise lowercase tags (single words or short 2-word phrases).',
      '5. Select the most accurate resourceType from the allowed enum.',
      '',
      `URL: ${input.url}`,
      `Domain: ${input.domain}`,
      `Raw title: ${input.rawTitle || '(none)'}`,
      `Raw description: ${input.rawDescription || '(none)'}`,
      `Detected type: ${input.detectedType}`,
      `Limited metadata: ${input.limitedMetadata ? 'yes (do not speculate beyond URL/domain)' : 'no'}`,
      '',
      'Existing categories:',
      categoryList || '(none)',
    ].join('\n');

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING },
            resourceType: { type: Type.STRING },
            categoryIds: {
              type: Type.ARRAY,
              items: { type: Type.INTEGER },
            },
            suggestedNewCategory: { type: Type.STRING },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['title', 'description', 'resourceType', 'categoryIds', 'tags'],
        },
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim()) as Partial<AnalyzeResourceOutput>;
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
        summary: 'No matching resources were found in your saved library for this request.',
        matches: [],
      };
    }

    const ai = createClient(apiKey);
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
      'You are searching a user’s personal saved resource library.',
      'Strict rules:',
      '1. ONLY recommend resources from the provided candidate list using their exact integer id.',
      '2. NEVER invent tools, URLs, or capabilities not supported by the candidate title, description, tags, or personal notes.',
      '3. Select only genuinely relevant resources (up to 8), ordered from most relevant to least relevant.',
      '4. If nothing in the list genuinely fits the query, return an empty matches array and explain briefly in summary.',
      '5. For each match, write a concise 1-sentence reason explaining why that saved resource matches the user’s request.',
      '',
      `User query: "${query}"`,
      '',
      'Saved candidate resources:',
      catalog,
    ].join('\n');

    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            matches: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  resourceId: { type: Type.INTEGER },
                  reason: { type: Type.STRING },
                },
                required: ['resourceId', 'reason'],
              },
            },
          },
          required: ['summary', 'matches'],
        },
      },
    });

    const parsed = JSON.parse((response.text || '{}').trim()) as Partial<RecommendResourcesOutput>;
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
      const ai = createClient(apiKey);
      const result = await ai.models.embedContent({
        model: this.embeddingModel,
        contents: text.slice(0, 4000),
        config: {
          outputDimensionality: 768,
        },
      });
      const values = result.embeddings?.[0]?.values;
      if (Array.isArray(values) && values.length === 768) {
        return values;
      }
      return null;
    } catch (error) {
      console.error('Gemini embedding generation error:', error instanceof Error ? error.message : error);
      return null;
    }
  }
}

function sanitizeProviderError(message: string): string {
  if (/API_KEY_INVALID|401|403|PERMISSION_DENIED/i.test(message)) {
    return 'API key was rejected by Google Gemini. Verify the key and model permissions.';
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(message)) {
    return 'Rate limit or quota exceeded for this Gemini API key.';
  }
  if (/404|NOT_FOUND/i.test(message)) {
    return 'Selected Gemini model is unavailable for this API key. Try another model.';
  }
  return 'Could not reach Google Gemini. Please check your key and selected model.';
}
