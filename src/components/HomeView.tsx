import React, { useState } from 'react';
import { ArrowRight, Folder, Plus, Search, Star } from 'lucide-react';
import type { CategoryDTO, ResourceDTO } from '../shared/types';
import type { NavSection } from '../lib/navigation';
import { AISearchIcon, Button } from './ui/Primitives';
import { ResourceCard } from './ResourceCard';

interface HomeViewProps {
  displayName: string;
  recentResources: ResourceDTO[];
  favouriteResources: ResourceDTO[];
  categories: CategoryDTO[];
  totalResources: number;
  aiConfigured: boolean;
  loading: boolean;
  onAddResource: () => void;
  onSearchLibrary: (query: string) => void;
  onSearchWithAI: (query: string) => void;
  onNavigate: (section: NavSection) => void;
  onOpenCategory: (categoryId: number) => void;
  onOpenResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export const HomeView: React.FC<HomeViewProps> = ({
  displayName,
  recentResources,
  favouriteResources,
  categories,
  totalResources,
  aiConfigured,
  loading,
  onAddResource,
  onSearchLibrary,
  onSearchWithAI,
  onNavigate,
  onOpenCategory,
  onOpenResource,
  onToggleFavourite,
}) => {
  const [query, setQuery] = useState('');
  const firstName = displayName.trim().split(/\s+/)[0] || 'there';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      onNavigate('resources');
      return;
    }
    onSearchLibrary(trimmed);
  };

  return (
    <div className="space-y-8 sm:space-y-10">
      {/* Greeting & Quick Search */}
      <section className="relative overflow-hidden rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-5 sm:p-7 shadow-[0_1px_3px_rgba(15,23,42,0.04)] space-y-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 right-0 h-44 w-72 rounded-full bg-violet-500/[0.06] dark:bg-violet-500/[0.11] blur-3xl"
        />

        <div className="relative flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-[28px] font-bold tracking-tight text-neutral-900 dark:text-neutral-50 leading-tight">
              {getGreeting()}, {firstName}
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              {totalResources > 0 ? (
                <>
                  <span className="font-mono tabular-nums font-medium text-neutral-700 dark:text-neutral-300">
                    {totalResources}
                  </span>{' '}
                  {totalResources === 1 ? 'resource' : 'resources'} ·{' '}
                  <span className="font-mono tabular-nums font-medium text-neutral-700 dark:text-neutral-300">
                    {categories.length}
                  </span>{' '}
                  {categories.length === 1 ? 'category' : 'categories'} ·{' '}
                  <span className="font-mono tabular-nums font-medium text-neutral-700 dark:text-neutral-300">
                    {favouriteResources.length}
                  </span>{' '}
                  {favouriteResources.length === 1 ? 'favourite' : 'favourites'}
                </>
              ) : (
                'Save anything. Organize everything. Find anything.'
              )}
            </p>
          </div>

          <Button variant="primary" onClick={onAddResource} className="w-full sm:w-auto shrink-0">
            <Plus className="w-4 h-4" />
            <span>Save resource</span>
          </Button>
        </div>

        {/* Unified Search Bar */}
        <form onSubmit={handleSubmit} className="relative flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-neutral-400 dark:text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your saved tools, videos, repos, or notes…"
              aria-label="Search your library"
              className="w-full h-11 pl-10 pr-4 rounded-xl text-sm bg-neutral-50/80 text-neutral-900 placeholder:text-neutral-400 border border-neutral-200/90 hover:border-neutral-300 focus:bg-white focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/18 dark:bg-[#0D0F15] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#242936] dark:hover:border-[#32384A] dark:focus:bg-[#11141D] dark:focus:border-violet-500 transition-all"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button type="submit" variant="secondary" className="flex-1 sm:flex-none h-11">
              <span>Search</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => onSearchWithAI(query.trim())}
              title={
                aiConfigured
                  ? 'Ask AI Discover using natural language'
                  : 'Open AI Discover'
              }
              className="flex-1 sm:flex-none h-11 border-violet-200/90 text-violet-700 hover:bg-violet-50/70 hover:border-violet-300 dark:border-violet-500/30 dark:text-violet-300 dark:hover:bg-violet-500/12"
            >
              <AISearchIcon className="w-[18px] h-[18px] text-violet-600 dark:text-violet-400" />
              <span>AI Discover</span>
            </Button>
          </div>
        </form>
      </section>

      {/* Initial Empty State */}
      {!loading && totalResources === 0 && (
        <section className="rounded-2xl border border-dashed border-neutral-300/90 dark:border-[#282D3B] bg-white/80 dark:bg-[#12141B]/80 p-8 sm:p-12 text-center">
          <div className="w-11 h-11 rounded-xl bg-violet-50 dark:bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto mb-4">
            <Plus className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
            Your library is ready for your first link
          </h2>
          <p className="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
            Paste any URL - an AI tool, GitHub repo, YouTube tutorial, or article - and Folio extracts its details automatically.
          </p>
          <div className="mt-5">
            <Button variant="primary" onClick={onAddResource}>
              <Plus className="w-4 h-4" />
              <span>Save your first resource</span>
            </Button>
          </div>
        </section>
      )}

      {/* Recently Added */}
      {(loading || recentResources.length > 0) && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Recently added
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('resources')}
              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-violet-600 dark:text-neutral-400 dark:hover:text-violet-400 transition-colors cursor-pointer py-1"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] divide-y divide-neutral-200/70 dark:divide-[#1F2330] overflow-hidden">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="p-4 animate-pulse flex items-center gap-3.5">
                  <div className="w-9 h-9 rounded-xl bg-neutral-200/80 dark:bg-[#1D212D] shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-2/5 bg-neutral-200/80 dark:bg-[#1D212D] rounded-md" />
                    <div className="h-3 w-3/4 bg-neutral-100 dark:bg-[#181B25] rounded-md" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden divide-y divide-neutral-200/70 dark:divide-[#1F2330]">
              {recentResources.slice(0, 7).map((res) => (
                <ResourceCard
                  key={res.id}
                  resource={res}
                  variant="list"
                  onOpen={onOpenResource}
                  onToggleFavourite={onToggleFavourite}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* Favourites */}
      {!loading && favouriteResources.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              <Star className="w-4 h-4 text-amber-500 fill-amber-400" />
              <span>Favourites</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('favourites')}
              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-violet-600 dark:text-neutral-400 dark:hover:text-violet-400 transition-colors cursor-pointer py-1"
            >
              <span>All favourites</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {favouriteResources.slice(0, 4).map((res) => (
              <ResourceCard
                key={res.id}
                resource={res}
                variant="grid"
                onOpen={onOpenResource}
                onToggleFavourite={onToggleFavourite}
              />
            ))}
          </div>
        </section>
      )}

      {/* Categories Overview */}
      {!loading && categories.length > 0 && (
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Categories
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('categories')}
              className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-violet-600 dark:text-neutral-400 dark:hover:text-violet-400 transition-colors cursor-pointer py-1"
            >
              <span>Manage categories</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {categories.slice(0, 6).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onOpenCategory(cat.id)}
                className="group flex items-center justify-between gap-3 p-4 rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-violet-300/90 hover:shadow-[0_6px_18px_-6px_rgba(109,40,217,0.12)] dark:hover:border-violet-500/35 dark:hover:bg-[#151822] transition-all text-left cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-neutral-100/90 text-neutral-500 group-hover:bg-violet-50 group-hover:text-violet-600 dark:bg-[#181C26] dark:text-neutral-400 dark:group-hover:bg-violet-500/15 dark:group-hover:text-violet-300 flex items-center justify-center shrink-0 transition-colors">
                    <Folder className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 truncate transition-colors">
                      {cat.name}
                    </div>
                    {cat.description && (
                      <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                        {cat.description}
                      </div>
                    )}
                  </div>
                </div>
                <span className="font-mono text-xs tabular-nums font-medium text-neutral-400 group-hover:text-violet-600 dark:text-neutral-500 dark:group-hover:text-violet-400 shrink-0 transition-colors">
                  {cat.resourceCount}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
