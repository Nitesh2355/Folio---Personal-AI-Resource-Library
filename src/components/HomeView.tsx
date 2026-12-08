import React, { useState } from 'react';
import { ArrowRight, Folder, Plus, Search, Sparkles, Star } from 'lucide-react';
import type { CategoryDTO, NavSection, ResourceDTO } from '../shared/types';
import { Button } from './ui/Primitives';
import { ResourceCard } from './ResourceCard';

interface HomeViewProps {
  userName: string;
  resources: ResourceDTO[];
  categories: CategoryDTO[];
  loading: boolean;
  onAddResource: () => void;
  onSelectResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
  onNavigate: (section: NavSection) => void;
  onSearchLibrary: (query: string) => void;
  onSearchWithAI: (query: string) => void;
  onOpenCategory: (categoryId: number) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export const HomeView: React.FC<HomeViewProps> = ({
  userName,
  resources,
  categories,
  loading,
  onAddResource,
  onSelectResource,
  onToggleFavourite,
  onNavigate,
  onSearchLibrary,
  onSearchWithAI,
  onOpenCategory,
}) => {
  const [searchInput, setSearchInput] = useState('');

  const recentResources = resources.slice(0, 6);
  const favouriteResources = resources.filter((r) => r.isFavourite).slice(0, 4);
  const topCategories = [...categories]
    .sort((a, b) => b.resourceCount - a.resourceCount || a.name.localeCompare(b.name))
    .slice(0, 8);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      onNavigate('resources');
      return;
    }
    onSearchLibrary(q);
  };

  return (
    <div className="space-y-9">
      {/* Calm Welcome + Prominent Search + Quick Add */}
      <section className="relative isolate overflow-hidden rounded-3xl border border-violet-100/80 bg-gradient-to-br from-white via-white to-violet-50/80 p-5 shadow-[0_12px_35px_rgba(76,29,149,.055)] sm:p-7 dark:border-violet-400/10 dark:from-[#151823] dark:via-[#141722] dark:to-[#1b1830]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-[-0.04em] text-neutral-950 dark:text-white">
              {getGreeting()}
              {userName ? `, ${userName.split(' ')[0]}` : ''}
            </h1>
            <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
              Save anything. Organize everything. Find anything.
            </p>
          </div>

          <Button variant="primary" size="md" onClick={onAddResource} className="self-start sm:self-auto">
            <Plus className="w-4 h-4" />
            <span>Add resource</span>
          </Button>
        </div>

        <form onSubmit={handleSearchSubmit} className="relative">
          <Search className="w-4 h-4 text-neutral-400 dark:text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search saved tools, repositories, videos, tags, or notes…"
            className="w-full h-13 pl-11 pr-28 sm:pr-44 rounded-2xl text-sm bg-white/95 dark:bg-[#10131c] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 border border-neutral-200/90 dark:border-[#303447] shadow-[0_4px_16px_rgba(15,23,42,.045)] focus:outline-none focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10 transition-all"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {searchInput.trim().length > 0 && (
              <button
                type="button"
                onClick={() => onSearchWithAI(searchInput.trim())}
                className="h-8 px-2.5 rounded-lg text-xs font-medium text-violet-700 dark:text-violet-300 bg-violet-50 dark:bg-violet-950/50 hover:bg-violet-100 dark:hover:bg-violet-900/50 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">AI Discover</span>
              </button>
            )}
            <Button type="submit" variant="secondary" size="sm">
              Search
            </Button>
          </div>
        </form>
      </section>

      {/* Recently Added */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
            Recently added
          </h2>
          {resources.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('resources')}
              className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>View all ({resources.length})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {loading ? (
          <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] divide-y divide-neutral-100 dark:divide-[#1E212B]">
            {[1, 2, 3].map((i) => (
              <div key={i} className="p-4 flex items-center gap-3.5 animate-pulse">
                <div className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#1C1F2A]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
                  <div className="h-3 w-2/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
                </div>
              </div>
            ))}
          </div>
        ) : recentResources.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] px-6 py-10 text-center">
            <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
              Your library is ready
            </p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
              Save your first AI tool, GitHub repository, YouTube video, article, or link. Everything stays organized and synced across your devices.
            </p>
            <div className="mt-5">
              <Button variant="primary" onClick={onAddResource}>
                <Plus className="w-4 h-4" />
                <span>Save your first resource</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-neutral-200/80 dark:border-[#292d3a] bg-white/90 dark:bg-[#12151d] divide-y divide-neutral-100 dark:divide-[#242837] overflow-hidden shadow-[0_8px_28px_rgba(15,23,42,.035)]">
            {recentResources.map((resource) => (
              <ResourceCard
                key={resource.id}
                resource={resource}
                layout="list"
                onSelect={onSelectResource}
                onToggleFavourite={onToggleFavourite}
              />
            ))}
          </div>
        )}
      </section>

      {/* Favourites Section (only when user has favourites or quiet empty prompt) */}
      {favouriteResources.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 inline-flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-amber-500" />
              <span>Favourites</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('favourites')}
              className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>All favourites</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {favouriteResources.map((resource) => (
              <ResourceCard
                key={resource.id}
                resource={resource}
                layout="grid"
                onSelect={onSelectResource}
                onToggleFavourite={onToggleFavourite}
              />
            ))}
          </div>
        </section>
      )}

      {/* Categories Overview */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            Categories
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('categories')}
            className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Manage categories</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {topCategories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onOpenCategory(cat.id)}
              className="flex items-center justify-between gap-2 px-3.5 py-3.5 rounded-2xl text-left bg-white/90 dark:bg-[#151822] border border-neutral-200/80 dark:border-[#292e3d] shadow-[0_2px_8px_rgba(15,23,42,.025)] hover:-translate-y-0.5 hover:border-violet-300 hover:shadow-md dark:hover:border-violet-400/30 transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Folder className="w-3.5 h-3.5 text-neutral-400 dark:text-neutral-500 shrink-0" />
                <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200 truncate">
                  {cat.name}
                </span>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-neutral-400 dark:text-neutral-500 shrink-0">
                {cat.resourceCount}
              </span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
};
