import React, { useMemo, useState } from 'react';
import { ArrowLeft, LayoutGrid, List, Plus, Search, X } from 'lucide-react';
import {
  RESOURCE_TYPES,
  type CategoryDTO,
  type ResourceDTO,
  type ResourceType,
} from '../shared/types';
import { Button } from './ui/Primitives';
import { ResourceCard } from './ResourceCard';

interface ResourceListViewProps {
  title: string;
  subtitle?: string;
  resources: ResourceDTO[];
  categories: CategoryDTO[];
  loading: boolean;
  favouriteOnly?: boolean;
  lockedCategoryId?: number | null;
  initialSearch?: string;
  onBack?: () => void;
  onAddResource: (presetCategoryId?: number | null) => void;
  onSelectResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
}

export const ResourceListView: React.FC<ResourceListViewProps> = ({
  title,
  subtitle,
  resources,
  categories,
  loading,
  favouriteOnly = false,
  lockedCategoryId = null,
  initialSearch = '',
  onBack,
  onAddResource,
  onSelectResource,
  onToggleFavourite,
}) => {
  const [search, setSearch] = useState(initialSearch);
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(
    lockedCategoryId ? String(lockedCategoryId) : 'all'
  );
  const [selectedType, setSelectedType] = useState<string>('all');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'alpha'>('newest');
  const [layout, setLayout] = useState<'list' | 'grid'>(() => {
    try {
      return localStorage.getItem('folio_layout') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });
  const [visibleLimit, setVisibleLimit] = useState(30);

  const changeLayout = (next: 'list' | 'grid') => {
    setLayout(next);
    try {
      localStorage.setItem('folio_layout', next);
    } catch {
      // ignore
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeCatId = lockedCategoryId ?? (selectedCategoryId !== 'all' ? Number(selectedCategoryId) : null);

    let list = resources.filter((r) => {
      if (favouriteOnly && !r.isFavourite) return false;
      if (activeCatId && !r.categories.some((c) => c.id === activeCatId)) return false;
      if (selectedType !== 'all' && r.resourceType !== (selectedType as ResourceType)) return false;
      if (q) {
        const hay = [
          r.title,
          r.description,
          r.domain,
          r.url,
          r.personalNotes,
          ...r.categories.map((c) => c.name),
          ...r.tags.map((t) => t.name),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list = [...list].sort((a, b) => {
      if (sort === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sort === 'alpha') {
        return a.title.localeCompare(b.title);
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return list;
  }, [resources, favouriteOnly, lockedCategoryId, selectedCategoryId, selectedType, search, sort]);

  const visibleItems = filtered.slice(0, visibleLimit);
  const hasFilters = Boolean(search.trim() || (!lockedCategoryId && selectedCategoryId !== 'all') || selectedType !== 'all');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to categories</span>
            </button>
          )}
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-2xl font-bold tracking-[-0.035em] text-neutral-950 dark:text-white truncate">
              {title}
            </h1>
            <span className="font-mono text-xs tabular-nums text-neutral-400 dark:text-neutral-500">
              {filtered.length}
            </span>
          </div>
          {subtitle && (
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">{subtitle}</p>
          )}
        </div>

        <Button
          variant="primary"
          size="sm"
          onClick={() => onAddResource(lockedCategoryId)}
          className="self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add resource</span>
        </Button>
      </div>

      {/* Controls Toolbar */}
      <div className="flex flex-col md:flex-row gap-2.5 rounded-2xl border border-neutral-200/80 bg-white/70 p-3 shadow-sm dark:border-[#292e3b] dark:bg-[#131620]/80">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={favouriteOnly ? 'Search favourites…' : 'Filter by title, domain, tag, or notes…'}
            className="w-full h-11 pl-9 pr-8 rounded-xl text-sm bg-white dark:bg-[#171b26] text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 border border-neutral-200/90 dark:border-[#303547] shadow-sm focus:outline-none focus:border-violet-500 focus:ring-4 focus:ring-violet-500/10 transition-all"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!lockedCategoryId && !favouriteOnly && (
            <select
              aria-label="Filter by category"
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="h-11 px-3.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#171b26] text-neutral-700 dark:text-neutral-200 border border-neutral-200/90 dark:border-[#303547] shadow-sm focus:outline-none focus:border-violet-500 transition-all"
            >
              <option value="all">All categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          )}

          {!favouriteOnly && (
            <select
              aria-label="Filter by resource type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="h-10 px-3 rounded-lg text-xs font-medium bg-white dark:bg-[#12141A] text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-[#23262F] focus:outline-none focus:border-violet-600"
            >
              <option value="all">All types</option>
              {RESOURCE_TYPES.map((rt) => (
                <option key={rt.value} value={rt.value}>
                  {rt.label}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Sort resources"
            value={sort}
            onChange={(e) => setSort(e.target.value as 'newest' | 'oldest' | 'alpha')}
            className="h-10 px-3 rounded-lg text-xs font-medium bg-white dark:bg-[#12141A] text-neutral-700 dark:text-neutral-200 border border-neutral-200 dark:border-[#23262F] focus:outline-none focus:border-violet-600"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="alpha">Alphabetical</option>
          </select>

          {/* View toggle segmented control */}
          <div className="flex items-center p-1 rounded-lg bg-neutral-100 dark:bg-[#161820] border border-neutral-200/80 dark:border-[#23262F]">
            <button
              type="button"
              onClick={() => changeLayout('list')}
              aria-label="List view"
              className={`h-8 w-8 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                layout === 'list'
                  ? 'bg-white dark:bg-[#232735] text-neutral-900 dark:text-neutral-100 shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => changeLayout('grid')}
              aria-label="Grid view"
              className={`h-8 w-8 flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                layout === 'grid'
                  ? 'bg-white dark:bg-[#232735] text-neutral-900 dark:text-neutral-100 shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Results */}
      {loading ? (
        <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] divide-y divide-neutral-100 dark:divide-[#1E212B]">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="p-4 flex items-center gap-3.5 animate-pulse">
              <div className="w-8 h-8 rounded-lg bg-neutral-100 dark:bg-[#1C1F2A]" />
              <div className="flex-1 space-y-2">
                <div className="h-3.5 w-1/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
                <div className="h-3 w-2/3 rounded bg-neutral-100 dark:bg-[#1C1F2A]" />
              </div>
            </div>
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] px-6 py-12 text-center">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {hasFilters
              ? 'No resources match your filters'
              : favouriteOnly
                ? 'No favourite resources yet'
                : 'No resources saved here yet'}
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 max-w-sm mx-auto">
            {hasFilters
              ? 'Try clearing your search or choosing a different category or type.'
              : favouriteOnly
                ? 'Star your most-used links to keep them pinned here.'
                : 'Save a link to start building this collection.'}
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            {hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearch('');
                  if (!lockedCategoryId) setSelectedCategoryId('all');
                  setSelectedType('all');
                }}
              >
                Reset filters
              </Button>
            ) : (
              !favouriteOnly && (
                <Button variant="primary" size="sm" onClick={() => onAddResource(lockedCategoryId)}>
                  <Plus className="w-4 h-4" />
                  <span>Add resource</span>
                </Button>
              )
            )}
          </div>
        </div>
      ) : (
        <>
          {layout === 'list' ? (
            <div className="rounded-xl border border-neutral-200 dark:border-[#23262F] bg-white dark:bg-[#12141A] divide-y divide-neutral-100 dark:divide-[#1E212B] overflow-hidden">
              {visibleItems.map((resource) => (
                <ResourceCard
                  key={resource.id}
                  resource={resource}
                  layout="list"
                  onSelect={onSelectResource}
                  onToggleFavourite={onToggleFavourite}
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleItems.map((resource) => (
                <ResourceCard
                  key={resource.id}
                  resource={resource}
                  layout="grid"
                  onSelect={onSelectResource}
                  onToggleFavourite={onToggleFavourite}
                />
              ))}
            </div>
          )}

          {filtered.length > visibleLimit && (
            <div className="pt-2 text-center">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setVisibleLimit((n) => n + 30)}
              >
                Load more ({filtered.length - visibleLimit} remaining)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
