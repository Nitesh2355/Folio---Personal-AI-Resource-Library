import React, { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw, Search, Settings, Sparkles, Star } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { AI_PROVIDERS, type AIDiscoverResponseDTO, type AISettingsDTO, type ResourceDTO } from '../shared/types';
import { Button, ResourceTypeIcon } from './ui/Primitives';
import { getResourceTypeLabel, getSafeExternalHref } from './ResourceCard';

const EXAMPLE_QUERIES = [
  'Find tools that convert long videos into short clips',
  'I need a free website to remove image backgrounds',
  'Show me GitHub repositories for AI agents',
  'Which saved tools can automate repetitive tasks?',
  'Find resources related to website development',
];

interface AIDiscoverViewProps {
  aiSettings: AISettingsDTO | null;
  totalResources: number;
  initialQuery?: string;
  onSelectResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
  onOpenAISettings: () => void;
  onAddResource: () => void;
}

export const AIDiscoverView: React.FC<AIDiscoverViewProps> = ({
  aiSettings,
  totalResources,
  initialQuery = '',
  onSelectResource,
  onToggleFavourite,
  onOpenAISettings,
  onAddResource,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<AIDiscoverResponseDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsConfig, setNeedsConfig] = useState(false);

  const configured = Boolean(aiSettings?.configured);

  const runSearch = async (text: string) => {
    const trimmed = text.trim();
    if (trimmed.length < 2) return;
    setError(null);
    setNeedsConfig(false);
    setSearching(true);

    try {
      const res = await api.discover(trimmed);
      setResult(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AI_NOT_CONFIGURED') {
        setNeedsConfig(true);
      }
      setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (initialQuery && initialQuery.trim().length >= 2 && configured) {
      setQuery(initialQuery);
      void runSearch(initialQuery);
    }
  }, [initialQuery, configured]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.035em] text-neutral-950 dark:text-white">
            AI Discover
          </h1>
          <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
            Describe what you need in plain language to search your saved library by intent and meaning.
          </p>
        </div>

        {configured && aiSettings && (
          <button
            type="button"
            onClick={onOpenAISettings}
            className="self-start sm:self-auto text-xs text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>
              {AI_PROVIDERS[aiSettings.provider].name} ·{' '}
              <span className="font-mono">{aiSettings.selectedModel}</span>
            </span>
          </button>
        )}
      </div>

      {/* Unconfigured Banner */}
      {!configured && (
        <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
              Connect an AI provider to enable natural-language discovery
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed max-w-xl">
              AI Discover uses your configured Google Gemini or OpenAI key to run hybrid semantic and keyword search across your saved resources. Standard keyword search in All Resources always works without a key.
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={onOpenAISettings} className="self-start sm:self-auto">
            <Settings className="w-3.5 h-3.5" />
            <span>Configure AI</span>
          </Button>
        </div>
      )}

      {/* Search Form */}
      <form onSubmit={handleSubmit} className="space-y-3 rounded-3xl border border-violet-100/80 bg-gradient-to-br from-white to-violet-50/60 p-4 shadow-[0_12px_35px_rgba(76,29,149,.045)] sm:p-5 dark:border-violet-400/10 dark:from-[#151823] dark:to-[#1b1830]">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-400 dark:text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Describe a tool, problem, or topic from your saved library…"
            className="w-full h-13 pl-10 pr-28 rounded-2xl text-sm bg-white dark:bg-[#10131c] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-200/90 dark:border-[#303447] shadow-sm focus:outline-none focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10 transition-all"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={searching || query.trim().length < 2 || !configured}
            >
              {searching ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Searching</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Find</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* Example queries */}
        {!result && !searching && (
          <div className="space-y-2 pt-1">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Try asking:</p>
            <div className="flex flex-wrap gap-2">
              {EXAMPLE_QUERIES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => {
                    setQuery(example);
                    if (configured) void runSearch(example);
                  }}
                  className="text-left text-xs px-3 py-1.5 rounded-lg bg-white dark:bg-[#12141A] border border-neutral-200 dark:border-[#23262F] text-neutral-700 dark:text-neutral-300 hover:border-violet-400 dark:hover:border-violet-500/70 hover:text-neutral-900 dark:hover:text-neutral-100 transition-colors cursor-pointer"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-xs text-red-800 dark:text-red-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          {needsConfig && (
            <Button variant="secondary" size="sm" onClick={onOpenAISettings}>
              Open Settings
            </Button>
          )}
        </div>
      )}

      {/* Loading skeleton */}
      {searching && (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] p-4 space-y-2.5 animate-pulse"
            >
              <div className="h-4 w-1/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
              <div className="h-3 w-4/5 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
              <div className="h-3 w-2/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
            </div>
          ))}
        </div>
      )}

      {/* Results */}
      {result && !searching && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-neutral-200/80 dark:border-[#23262F]">
            <p className="text-sm text-neutral-700 dark:text-neutral-300">{result.summary}</p>
            <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 whitespace-nowrap shrink-0">
              {result.usedEmbeddings ? 'Semantic + Keyword' : 'Keyword + AI ranking'} ·{' '}
              {result.matches.length} {result.matches.length === 1 ? 'match' : 'matches'}
            </span>
          </div>

          {result.matches.length === 0 ? (
            <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] px-6 py-10 text-center">
              <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                {totalResources === 0
                  ? 'No resources in your library yet'
                  : 'No closely matching resources found'}
              </p>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto">
                {totalResources === 0
                  ? 'Save tools, repositories, videos, and tutorials first so AI Discover can search your personal library.'
                  : 'Folio only recommends resources you have actually saved and never invents external tools.'}
              </p>
              {totalResources === 0 && (
                <div className="mt-4">
                  <Button variant="primary" size="sm" onClick={onAddResource}>
                    Add your first resource
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {result.matches.map(({ resource, reason }) => {
                const safeHref = getSafeExternalHref(resource.url);
                return (
                  <div
                    key={resource.id}
                    className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] p-4 hover:border-neutral-300 dark:hover:border-[#323746] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onSelectResource(resource)}
                        className="text-left min-w-0 flex-1 cursor-pointer group"
                      >
                        <div className="flex items-center gap-2">
                          <ResourceTypeIcon
                            type={resource.resourceType}
                            className="w-4 h-4 text-neutral-500 dark:text-neutral-400 shrink-0"
                          />
                          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors truncate">
                            {resource.title}
                          </h3>
                        </div>

                        {resource.description && (
                          <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                            {resource.description}
                          </p>
                        )}
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => onToggleFavourite(resource)}
                          aria-label={resource.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
                          className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-amber-500 hover:bg-neutral-100 dark:hover:bg-[#1D202A] cursor-pointer"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              resource.isFavourite ? 'fill-amber-400 text-amber-500' : ''
                            }`}
                          />
                        </button>
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-xs font-medium bg-neutral-100 text-neutral-800 hover:bg-neutral-200 dark:bg-[#1C1F2A] dark:text-neutral-200 dark:hover:bg-[#262A38] transition-colors whitespace-nowrap"
                        >
                          <span>Open</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-neutral-100 dark:border-[#1E212B] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                        <span className="font-medium text-violet-700 dark:text-violet-400">
                          Why it matches:{' '}
                        </span>
                        {reason}
                      </p>
                      <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0">
                        {resource.domain} · {getResourceTypeLabel(resource.resourceType)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
