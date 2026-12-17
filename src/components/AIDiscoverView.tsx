import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpRight,
  KeyRound,
  Search,
  Plus,
  Link2,
  Sparkles,
  CheckCircle2,
  Settings,
  Star,
} from 'lucide-react';
import { api } from '../lib/api';
import type { AIDiscoverResponseDTO, ResourceDTO } from '../shared/types';
import { AISearchIcon, Button, ResourceTypeIcon } from './ui/Primitives';
import { formatShortDate, getSafeExternalHref } from './ResourceCard';

interface AIDiscoverViewProps {
  aiConfigured: boolean;
  providerName?: string;
  initialQuery?: string;
  onOpenSettings: () => void;
  onOpenResource: (resource: ResourceDTO) => void;
  onResourceAdded: (resource: ResourceDTO) => void;
}

const EXAMPLE_PROMPTS = [
  'I want to generate realistic AI videos from text',
  'Open-source GitHub repos for building AI agents',
  'Free coding tools and developer references I saved',
  'Prompt engineering tutorials and guides',
];

export const AIDiscoverView: React.FC<AIDiscoverViewProps> = ({
  aiConfigured,
  providerName,
  initialQuery = '',
  onOpenSettings,
  onOpenResource,
  onResourceAdded,
}) => {
  const [query, setQuery] = useState(initialQuery);
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<AIDiscoverResponseDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'search' | 'add'>('search');
  const [addInput, setAddInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [addStatus, setAddStatus] = useState<string | null>(null);

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    try {
      const data = await api.discover(trimmed);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery search failed.');
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (initialQuery.trim()) {
      setQuery(initialQuery);
      void runSearch(initialQuery);
    }
  }, [initialQuery, runSearch]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handleAutoAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = addInput.trim();
    if (!raw) return;
    const urlMatches = raw.match(/https?:\/\/[^\s<>"']+/gi) || [];
    const urlMatch = urlMatches[0];
    if (!urlMatch) {
      setError('Please include the resource link. You can add a short note before or after the URL to guide AI.');
      return;
    }
    const url = urlMatch[0].replace(/[),.;!?]+$/, '');
    const context = raw.replace(urlMatch, '').trim();
    const relatedUrl = urlMatches[1]?.replace(/[),.;!?]+$/, '');
    setAdding(true);
    setError(null);
    setAddStatus('Reading the link and checking your categories…');
    try {
      const extracted = await api.extractMetadata(url, true);
      const suggestion = extracted.aiSuggested;
      const title = suggestion?.title?.trim() || extracted.title || extracted.domain;
      const description = suggestion?.description?.trim() || context.slice(0, 180) || extracted.description || 'Saved resource.';
      const saved = await api.createResource({
        url: extracted.url,
        relatedUrl,
        title,
        description,
        resourceType: suggestion?.resourceType || extracted.resourceType,
        personalNotes: context,
        isFavourite: false,
        categoryIds: suggestion?.categoryIds || [],
        tags: suggestion?.tags || [],
        metadata: { autoAddedByAI: true, aiNotice: extracted.aiNotice || null, source: 'ai-add' },
      });
      onResourceAdded(saved);
      setAddInput('');
      setAddStatus('Added to your Folio library.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add this resource.');
      setAddStatus(null);
    } finally {
      setAdding(false);
    }
  };

  const matchTypeLabel = (matchType: 'semantic' | 'hybrid' | 'keyword') => {
    if (matchType === 'hybrid') return 'Hybrid match';
    if (matchType === 'semantic') return 'Semantic match';
    return 'Keyword match';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
            AI Discover
          </h1>
          {aiConfigured && providerName && (
            <span className="font-mono text-xs text-neutral-500 dark:text-neutral-400">
              Powered by {providerName}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
          Describe what you want to build, learn, or find - Folio searches strictly across your own saved library.
        </p>
      </div>

      {/* Unconfigured AI Notice */}
      {!aiConfigured && (
        <div className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-violet-50 dark:bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
              <KeyRound className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Connect your AI provider for semantic discovery
              </h2>
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed max-w-xl">
                Add a Google Gemini or OpenAI API key in Settings to unlock semantic embeddings and natural-language explanations. Without a key, searches fall back to keyword matching.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={onOpenSettings} className="w-full sm:w-auto shrink-0">
            <Settings className="w-3.5 h-3.5" />
            <span>Configure AI</span>
          </Button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2 rounded-xl bg-neutral-100 dark:bg-[#0D0F15] p-1">
        <button type="button" onClick={() => { setMode('search'); setError(null); setAddStatus(null); }} className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${mode === 'search' ? 'bg-white dark:bg-[#202431] text-violet-700 dark:text-violet-300 shadow-sm' : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'}`}>
          <Search className="w-4 h-4" /> AI Search
        </button>
        <button type="button" onClick={() => { setMode('add'); setError(null); setAddStatus(null); }} className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${mode === 'add' ? 'bg-white dark:bg-[#202431] text-violet-700 dark:text-violet-300 shadow-sm' : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'}`}>
          <Plus className="w-4 h-4" /> AI Add
        </button>
      </div>

      {mode === 'add' ? (
        <form onSubmit={handleAutoAdd} className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400" />
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Drop anything to save</h2>
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">Paste a link, then add an optional note about why it is useful. AI will choose the title, type, category and tags, write a short overview, and save it automatically.</p>
          <textarea value={addInput} onChange={(e) => { setAddInput(e.target.value); setAddStatus(null); }} rows={4} placeholder="https://github.com/owner/project&#10;Useful for building AI agents — tutorial: https://youtu.be/..." className="w-full rounded-xl border border-neutral-200 dark:border-[#252936] bg-neutral-50 dark:bg-[#0D0F15] p-3 text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/15 resize-y" />
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-[11px] text-neutral-400 dark:text-neutral-500">Uses your configured AI API key. Review/edit later in your library.</span>
            <Button type="submit" variant="primary" disabled={adding || !addInput.trim()} className="shrink-0">
              <Sparkles className="w-4 h-4" /> {adding ? 'Adding…' : 'Add to Folio'}
            </Button>
          </div>
          {adding && <p className="text-xs text-violet-600 dark:text-violet-300 animate-pulse">{addStatus}</p>}
          {!adding && addStatus && <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />{addStatus}</p>}
          {error && <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p>}
          {!aiConfigured && <p className="text-xs text-amber-700 dark:text-amber-300">No AI provider is connected. Basic link details can still be saved; configure an API key for automatic AI organization.</p>}
        </form>
      ) : (
      <>
      {/* Search Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.04)] space-y-3.5"
      >
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <AISearchIcon className="w-[19px] h-[19px] text-violet-600 dark:text-violet-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. I want to generate realistic AI videos or find agent frameworks I saved…"
              aria-label="Describe what you are looking for"
              className="w-full h-11 pl-10 pr-4 rounded-xl text-sm bg-neutral-50/80 text-neutral-900 placeholder:text-neutral-400 border border-neutral-200/90 hover:border-neutral-300 focus:bg-white focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/18 dark:bg-[#0D0F15] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#252936] dark:hover:border-[#32384A] dark:focus:bg-[#11141D] dark:focus:border-violet-500 transition-all"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={searching || !query.trim()}
            className="h-11 px-5 shrink-0"
          >
            <Search className="w-4 h-4" />
            <span>{searching ? 'Searching…' : 'Discover'}</span>
          </Button>
        </div>

        {/* Example Prompts */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] font-medium text-neutral-400 dark:text-neutral-500 mr-1">
            Try:
          </span>
          {EXAMPLE_PROMPTS.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setQuery(example);
                void runSearch(example);
              }}
              className="text-xs px-2.5 py-1.5 rounded-lg border border-neutral-200/80 dark:border-[#252936] bg-neutral-50/80 dark:bg-[#161923] text-neutral-600 dark:text-neutral-300 hover:border-violet-300 hover:text-violet-700 hover:bg-violet-50/50 dark:hover:border-violet-500/35 dark:hover:text-violet-300 dark:hover:bg-violet-500/10 transition-colors cursor-pointer text-left"
            >
              {example}
            </button>
          ))}
        </div>
      </form>
      </>
      )}
      {/* Error */}
      {mode === 'search' && error && (
        <div
          role="alert"
          className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-xl px-4 py-3"
        >
          {error}
        </div>
      )}

      {/* Loading Skeletons */}
      {mode === 'search' && searching && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-5 animate-pulse space-y-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-neutral-200/80 dark:bg-[#1D212D]" />
                <div className="flex-1 space-y-1.5">
                  <div className="h-4 w-1/2 bg-neutral-200/80 dark:bg-[#1D212D] rounded-md" />
                  <div className="h-3 w-1/3 bg-neutral-100 dark:bg-[#181B25] rounded-md" />
                </div>
              </div>
              <div className="h-3 w-full bg-neutral-100 dark:bg-[#181B25] rounded-md" />
              <div className="h-3 w-2/3 bg-neutral-100 dark:bg-[#181B25] rounded-md" />
            </div>
          ))}
        </div>
      )}

      {/* Results */}
      {mode === 'search' && !searching && result && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500 dark:text-neutral-400">
            <div>
              {result.matches.length > 0 ? (
                <span>
                  Found{' '}
                  <strong className="font-semibold text-neutral-900 dark:text-neutral-100 font-mono tabular-nums">
                    {result.matches.length}
                  </strong>{' '}
                  matching {result.matches.length === 1 ? 'resource' : 'resources'} from your library
                </span>
              ) : (
                <span>No matching resources found</span>
              )}
            </div>
            <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500">
              {result.usedEmbeddings
                ? `${result.providerUsed === 'openai' ? 'OpenAI' : 'Gemini'} semantic search · ${result.modelUsed}`
                : `${result.providerUsed === 'openai' ? 'OpenAI' : 'Gemini'} · ${result.modelUsed}`}
            </span>
          </div>

          {result.summary && (
            <div className="text-xs sm:text-[13px] text-neutral-700 dark:text-neutral-200 bg-white dark:bg-[#12141B] border border-neutral-200/85 dark:border-[#222633] rounded-2xl px-4 py-3.5 leading-relaxed shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              {result.summary}
            </div>
          )}

          {result.matches.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-neutral-300/90 dark:border-[#282D3B] bg-white/80 dark:bg-[#12141B]/80 p-8 sm:p-10 text-center">
              <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                Nothing in your saved library matched that query
              </p>
              <p className="mt-1.5 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                AI Discover only recommends resources you have already saved - it never invents external links. Try broader keywords or save new resources first.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {result.matches.map(({ resource, reason, matchType }) => {
                const safeHref = getSafeExternalHref(resource.url);
                return (
                  <article
                    key={resource.id}
                    onClick={() => onOpenResource(resource)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenResource(resource);
                      }
                    }}
                    className="group rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-4 sm:p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-violet-300/90 hover:shadow-[0_8px_24px_-10px_rgba(109,40,217,0.14)] dark:hover:border-violet-500/35 dark:hover:bg-[#151822] transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-neutral-100/90 text-neutral-500 group-hover:bg-violet-50 group-hover:text-violet-600 dark:bg-[#181C26] dark:text-neutral-400 dark:group-hover:bg-violet-500/15 dark:group-hover:text-violet-300 flex items-center justify-center shrink-0 mt-0.5 transition-colors">
                          <ResourceTypeIcon type={resource.resourceType} className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-[14.5px] font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 truncate transition-colors">
                              {resource.title}
                            </h3>
                            {resource.isFavourite && (
                              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500 shrink-0" />
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                            <span className="font-mono">{resource.domain}</span>
                            {resource.categories.length > 0 && (
                              <>
                                <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                                  ·
                                </span>
                                <span className="font-medium text-neutral-600 dark:text-neutral-300">
                                  {resource.categories.map((c) => c.name).join(', ')}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                              ·
                            </span>
                            <span className="font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                              {formatShortDate(resource.createdAt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-[11px] font-medium text-violet-600 dark:text-violet-400">
                          {matchTypeLabel(matchType)}
                        </span>
                        <a
                          href={safeHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`Open ${resource.title}`}
                          className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-violet-600 hover:bg-violet-50 dark:hover:text-violet-300 dark:hover:bg-violet-500/15 transition-colors"
                        >
                          <ArrowUpRight className="w-4 h-4" />
                        </a>
                      </div>
                    </div>

                    {/* Semantic match explanation */}
                    <p className="mt-3 text-xs text-neutral-700 dark:text-neutral-300 bg-violet-50/60 dark:bg-violet-500/[0.08] border border-violet-200/60 dark:border-violet-500/20 rounded-xl px-3.5 py-2.5 leading-relaxed">
                      {reason}
                    </p>

                    {resource.description && (
                      <p className="mt-2.5 text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                        {resource.description}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
