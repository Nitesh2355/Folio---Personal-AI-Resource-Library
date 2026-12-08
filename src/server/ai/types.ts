import type { AIProviderId, ResourceType } from '../../shared/types.ts';

export interface AnalyzeResourceInput {
  url: string;
  domain: string;
  rawTitle: string;
  rawDescription: string;
  detectedType: ResourceType;
  existingCategories: { id: number; name: string; description: string | null }[];
  limitedMetadata: boolean;
}

export interface AnalyzeResourceOutput {
  title: string;
  description: string;
  resourceType: ResourceType;
  categoryIds: number[];
  suggestedNewCategory: string | null;
  tags: string[];
}

export interface CandidateResourceForAI {
  id: number;
  title: string;
  description: string;
  url: string;
  domain: string;
  resourceType: string;
  categories: string[];
  tags: string[];
  personalNotes: string;
  semanticScore?: number;
}

export interface RecommendResourcesOutput {
  summary: string;
  matches: {
    resourceId: number;
    reason: string;
  }[];
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface AIProviderAdapter {
  readonly id: AIProviderId;
  readonly embeddingModel: string;
  testConnection(apiKey: string, model: string): Promise<ConnectionTestResult>;
  analyzeResource(
    apiKey: string,
    model: string,
    input: AnalyzeResourceInput
  ): Promise<AnalyzeResourceOutput>;
  recommendResources(
    apiKey: string,
    model: string,
    query: string,
    candidates: CandidateResourceForAI[]
  ): Promise<RecommendResourcesOutput>;
  generateEmbedding(apiKey: string, text: string): Promise<number[] | null>;
}
