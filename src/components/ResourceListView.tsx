import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Pencil,
  Trash2,
  LayoutGrid,
  List as ListIcon,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  RESOURCE_TYPES,
  type CategoryDTO,
  type ResourceDTO,
  type ResourceType,
} from '../shared/types';
import { Button, Input, Modal, Select, Textarea } from './ui/Primitives';
import { ResourceCard } from './ResourceCard';

interface ResourceListViewProps {
  title: string;
  subtitle?: string;
  categories: CategoryDTO[];
  favouritesOnly?: boolean;
  lockedCategoryId?: number | null;
  initialSearch?: string;
  refreshTick: number;
  onOpenResource: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
  onAddResource: () => void;
  onBack?: () => void;
  onCategoryUpdated?: (category: CategoryDTO) => void;
  onCategoryDeleted?: (categoryId: number) => void;
}

export const ResourceListView: React.FC<ResourceListViewProps> = ({
  title,
  subtitle,
  categories,
  favouritesOnly = false,
  lockedCategoryId = null,
  initialSearch = '',
  refreshTick,
  onOpenResource,
  onToggleFavourite,
  onAddResource,
  onBack,
  onCategoryUpdated,
  onCategoryDeleted,
}) => {
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch);
  const [selectedCategory, setSelectedCategory] = useState<string>(
    lockedCategoryId ? String(lockedCategoryId) : ''
  );
  const [selectedType, setSelectedType] = useState<string>('');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'alpha'>('newest');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [categoryEditOpen, setCategoryEditOpen] = useState(false);
  const [categoryName, setCategoryName] = useState(title);
  const [categoryDescription, setCategoryDescription] = useState(subtitle || '');
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [confirmCategoryDelete, setConfirmCategoryDelete] = useState(false);

  const [resources, setResources] = useState<ResourceDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setSearch(initialSearch);
    setDebouncedSearch(initialSearch);
  }, [initialSearch]);

  useEffect(() => {
    if (lockedCategoryId) {
      setSelectedCategory(String(lockedCategoryId));
    } else {
      setSelectedCategory('');
    }
  }, [lockedCategoryId]);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => setDebouncedSearch(trimmed), 220);
    return () => clearTimeout(timer);
  }, [search, debouncedSearch]);

  const fetchResources = useCallback(
    async (offset = 0, append = false) => {
      if (!append) {
        abortRef.current?.abort();
      }
      const controller = new AbortController();
      if (!append) {
        abortRef.current = controller;
      }
      const reqId = ++requestSeqRef.current;

      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await api.listResources(
          {
            q: debouncedSearch || undefined,
            categoryId: lockedCategoryId ?? (selectedCategory ? Number(selectedCategory) : undefined),
            resourceType: (selectedType as ResourceType) || undefined,
            favourite: favouritesOnly || undefined,
            sort,
            limit: 30,
            offset,
          },
          { signal: controller.signal }
        );
        if (reqId !== requestSeqRef.current) return;
        setResources((prev) => (append ? [...prev, ...res.items] : res.items));
        setTotal(res.total);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (reqId !== requestSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not load resources.');
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [debouncedSearch, lockedCategoryId, selectedCategory, selectedType, favouritesOnly, sort]
  );

  useEffect(() => {
    void fetchResources(0, false);
    return () => {
      abortRef.current?.abort();
    };
  }, [fetchResources, refreshTick]);

  const currentCategory = lockedCategoryId ? categories.find((category) => category.id === lockedCategoryId) : undefined;

  const saveCategoryDetails = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!lockedCategoryId || !categoryName.trim()) return;
    setCategorySaving(true);
    setCategoryError(null);
    try {
      const updated = await api.updateCategory(lockedCategoryId, { name: categoryName.trim(), description: categoryDescription.trim() });
      onCategoryUpdated?.(updated);
      setCategoryEditOpen(false);
    } catch (err) { setCategoryError(err instanceof Error ? err.message : 'Could not update category.'); }
    finally { setCategorySaving(false); }
  };

  const deleteCurrentCategory = async () => {
    if (!lockedCategoryId) return;
    setCategorySaving(true);
    try {
      await api.deleteCategory(lockedCategoryId);
      onCategoryDeleted?.(lockedCategoryId);
      onBack?.();
    } catch (err) { setCategoryError(err instanceof Error ? err.message : 'Could not delete category.'); }
    finally { setCategorySaving(false); setConfirmCategoryDelete(false); }
  };

  const hasActiveFilters = Boolean(
    debouncedSearch || (!lockedCategoryId && selectedCategory) || selectedType
  );

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    if (!lockedCategoryId) setSelectedCategory('');
    setSelectedType('');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-neutral-500 hover:text-violet-600 dark:text-neutral-400 dark:hover:text-violet-400 transition-colors cursor-pointer py-1 -ml-1 px-1 rounded-md"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>All categories</span>
            </button>
          )}
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50 truncate">
              {title}
            </h1>
            {!loading && (
              <span className="font-mono text-xs tabular-nums font-medium text-neutral-400 dark:text-neutral-500 shrink-0">
                {total}
              </span>
            )}
          </div>
          {subtitle && (
            <p className="mt-1 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
              {subtitle}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
          {lockedCategoryId && (
            <>
              <Button variant="secondary" onClick={() => { setCategoryName(currentCategory?.name || title); setCategoryDescription(currentCategory?.description || subtitle || ''); setCategoryError(null); setCategoryEditOpen(true); }}><Pencil className="w-4 h-4" /><span>Edit</span></Button>
              <Button variant="danger" onClick={() => setConfirmCategoryDelete(true)}><Trash2 className="w-4 h-4" /><span>Delete</span></Button>
            </>
          )}
          <Button variant="primary" onClick={onAddResource} className="flex-1 sm:flex-none shrink-0">
          <Plus className="w-4 h-4" />
          <span>Save resource</span>
          </Button>
        </div>
      </div>

      {/* Unified Filter & Search Toolbar */}
      <div className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] p-3 sm:p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-2.5">
        <div className="flex flex-col lg:flex-row gap-2.5">
          {/* Search Input */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-neutral-400 dark:text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles, descriptions, domains, tags, notes…"
              aria-label="Search resources"
              className="w-full h-10 pl-10 pr-9 rounded-xl text-sm bg-neutral-50/80 text-neutral-900 placeholder:text-neutral-400 border border-neutral-200/90 hover:border-neutral-300 focus:bg-white focus:outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-500/18 dark:bg-[#0D0F15] dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:border-[#252936] dark:hover:border-[#32384A] dark:focus:bg-[#11141D] dark:focus:border-violet-500 transition-all"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 flex items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-700 hover:bg-neutral-200/60 dark:hover:text-neutral-200 dark:hover:bg-[#1F2330] cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Dropdowns & View Mode */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            {!lockedCategoryId && (
              <div className="min-w-0 sm:w-40">
                <Select
                  aria-label="Filter by category"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value)}
                >
                  <option value="">All categories</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.resourceCount})
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className="min-w-0 sm:w-36">
              <Select
                aria-label="Filter by resource type"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value)}
              >
                <option value="">All types</option>
                {RESOURCE_TYPES.map((rt) => (
                  <option key={rt.value} value={rt.value}>
                    {rt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="min-w-0 sm:w-40">
              <Select
                aria-label="Sort resources"
                value={sort}
                onChange={(e) =>
                  setSort(e.target.value as 'newest' | 'oldest' | 'alpha')
                }
              >
                <option value="newest">Newest first</option>
                <option value="alpha">Title A–Z</option>
                <option value="oldest">Oldest first</option>
              </Select>
            </div>

            <div className="inline-flex items-center justify-self-end sm:justify-self-auto h-10 p-1 rounded-xl border border-neutral-200/90 dark:border-[#252936] bg-neutral-50/80 dark:bg-[#0D0F15]">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                className={`h-8 w-8 flex items-center justify-center rounded-lg transition-all cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#1A1E2A] dark:text-neutral-100'
                    : 'text-neutral-400 hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200'
                }`}
              >
                <ListIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                className={`h-8 w-8 flex items-center justify-center rounded-lg transition-all cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-white text-neutral-900 shadow-2xs dark:bg-[#1A1E2A] dark:text-neutral-100'
                    : 'text-neutral-400 hover:text-neutral-700 dark:text-neutral-500 dark:hover:text-neutral-200'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-[#1E222E] text-xs text-neutral-500 dark:text-neutral-400">
            <span>
              Showing{' '}
              <span className="font-mono tabular-nums font-medium text-neutral-700 dark:text-neutral-300">
                {total}
              </span>{' '}
              matching {total === 1 ? 'resource' : 'resources'}
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset filters</span>
            </button>
          </div>
        )}
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={() => void fetchResources(0, false)}>
            Retry
          </Button>
        </div>
      )}

      {/* Loading Skeletons */}
      {loading && (
        <div
          className={
            viewMode === 'grid'
              ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3'
              : 'rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] divide-y divide-neutral-200/70 dark:divide-[#1F2330] overflow-hidden'
          }
        >
          {[0, 1, 2, 3, 4, 5].map((i) =>
            viewMode === 'grid' ? (
              <div
                key={i}
                className="p-5 rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] animate-pulse space-y-3"
              >
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-neutral-200/80 dark:bg-[#1D212D]" />
                  <div className="h-3 w-24 bg-neutral-100 dark:bg-[#181B25] rounded" />
                </div>
                <div className="h-4 w-4/5 bg-neutral-200/80 dark:bg-[#1D212D] rounded" />
                <div className="h-3 w-full bg-neutral-100 dark:bg-[#181B25] rounded" />
              </div>
            ) : (
              <div key={i} className="p-4 animate-pulse flex items-center gap-3.5">
                <div className="w-9 h-9 rounded-xl bg-neutral-200/80 dark:bg-[#1D212D] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-2/5 bg-neutral-200/80 dark:bg-[#1D212D] rounded-md" />
                  <div className="h-3 w-3/4 bg-neutral-100 dark:bg-[#181B25] rounded-md" />
                </div>
              </div>
            )
          )}
        </div>
      )}

      {/* Empty State */}
      {!loading && resources.length === 0 && (
        <div className="rounded-2xl border border-dashed border-neutral-300/90 dark:border-[#282D3B] bg-white/80 dark:bg-[#12141B]/80 p-8 sm:p-12 text-center">
          <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {hasActiveFilters
              ? 'No matching resources found'
              : favouritesOnly
                ? 'No favourites yet'
                : 'No resources saved here yet'}
          </p>
          <p className="mt-1.5 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400 max-w-sm mx-auto leading-relaxed">
            {hasActiveFilters
              ? 'Try clearing your search or adjusting the category and type filters.'
              : favouritesOnly
                ? 'Star any resource to pin it to your favourites for fast access.'
                : 'Save your first link to start building this collection.'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            {hasActiveFilters ? (
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : (
              !favouritesOnly && (
                <Button variant="primary" onClick={onAddResource}>
                  <Plus className="w-4 h-4" />
                  <span>Save resource</span>
                </Button>
              )
            )}
          </div>
        </div>
      )}

      {/* Results List / Grid */}
      {!loading && resources.length > 0 && (
        <>
          {viewMode === 'grid' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {resources.map((res) => (
                <ResourceCard
                  key={res.id}
                  resource={res}
                  variant="grid"
                  onOpen={onOpenResource}
                  onToggleFavourite={onToggleFavourite}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden divide-y divide-neutral-200/70 dark:divide-[#1F2330]">
              {resources.map((res) => (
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

          {resources.length < total && (
            <div className="flex justify-center pt-2">
              <Button
                variant="secondary"
                onClick={() => void fetchResources(resources.length, true)}
                disabled={loadingMore}
              >
                {loadingMore
                  ? 'Loading…'
                  : `Load more (${resources.length} of ${total})`}
              </Button>
            </div>
          )}
        </>
      )}
      <Modal open={categoryEditOpen} onClose={() => setCategoryEditOpen(false)} title="Edit category" subtitle="Update this category's name or description." maxWidth="max-w-md">
        <form onSubmit={saveCategoryDetails} className="space-y-4">
          <div><label className="block text-xs font-medium mb-1.5">Name</label><Input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} required maxLength={60} /></div>
          <div><label className="block text-xs font-medium mb-1.5">Description (optional)</label><Textarea rows={3} value={categoryDescription} onChange={(event) => setCategoryDescription(event.target.value)} maxLength={200} /></div>
          {categoryError && <p role="alert" className="text-xs text-red-600">{categoryError}</p>}
          <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setCategoryEditOpen(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={categorySaving}>{categorySaving ? 'Saving…' : 'Save changes'}</Button></div>
        </form>
      </Modal>
      <Modal open={confirmCategoryDelete} onClose={() => setConfirmCategoryDelete(false)} title="Delete category?" subtitle="Saved resources will remain in your library; only this category will be removed." maxWidth="max-w-sm">
        {categoryError && <p role="alert" className="text-xs text-red-600 mb-3">{categoryError}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setConfirmCategoryDelete(false)}>Cancel</Button><Button variant="danger" disabled={categorySaving} onClick={() => void deleteCurrentCategory()}>{categorySaving ? 'Deleting…' : 'Delete category'}</Button></div>
      </Modal>
    </div>
  );
};
