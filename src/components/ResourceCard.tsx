import React from 'react';
import { ArrowUpRight, Paperclip, Star } from 'lucide-react';
import { RESOURCE_TYPES, type ResourceDTO } from '../shared/types';
import { ResourceTypeIcon } from './ui/Primitives';

export function getSafeExternalHref(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // ignore
  }
  return '#';
}

export function formatShortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function getResourceTypeLabel(type: ResourceDTO['resourceType']): string {
  return RESOURCE_TYPES.find((t) => t.value === type)?.shortLabel ?? 'Website';
}

interface ResourceCardProps {
  resource: ResourceDTO;
  layout: 'list' | 'grid';
  onSelect: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
}

export const ResourceCard: React.FC<ResourceCardProps> = ({
  resource,
  layout,
  onSelect,
  onToggleFavourite,
}) => {
  const safeHref = getSafeExternalHref(resource.url);
  const typeLabel = getResourceTypeLabel(resource.resourceType);
  const categoryText = resource.categories.map((c) => c.name).join(', ');
  const attachmentCount = resource.attachmentCount ?? resource.attachments?.length ?? 0;
  const tagText = resource.tags
    .slice(0, 3)
    .map((t) => `#${t.name}`)
    .join(' ');

  if (layout === 'list') {
    return (
      <div
        onClick={() => onSelect(resource)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(resource);
          }
        }}
        className="group flex items-start gap-3.5 px-4 py-4 hover:bg-violet-50/55 dark:hover:bg-violet-500/[0.045] transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-600/40"
      >
        <div className="mt-0.5 w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-gradient-to-br from-violet-100 to-indigo-50 text-violet-700 ring-1 ring-violet-200/70 dark:from-violet-500/15 dark:to-indigo-500/10 dark:text-violet-300 dark:ring-violet-400/15">
          <ResourceTypeIcon type={resource.resourceType} className="w-4 h-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100 truncate group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
              {resource.title}
            </h3>
            <span className="hidden sm:inline font-mono text-[11px] text-neutral-400 dark:text-neutral-500 truncate">
              {resource.domain}
            </span>
          </div>

          {resource.description && (
            <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-1 leading-relaxed">
              {resource.description}
            </p>
          )}

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
            <span className="sm:hidden font-mono">{resource.domain}</span>
            <span className="sm:hidden" aria-hidden="true">·</span>
            <span>{typeLabel}</span>
            {categoryText && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[180px]">{categoryText}</span>
              </>
            )}
            {tagText && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-neutral-400 dark:text-neutral-500 truncate max-w-[200px]">
                  {tagText}
                </span>
              </>
            )}
            {attachmentCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
                  <Paperclip className="w-3 h-3" />
                  <span>{attachmentCount}</span>
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
              {formatShortDate(resource.createdAt)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavourite(resource);
            }}
            aria-label={resource.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-neutral-400 hover:text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-500/10 transition-all cursor-pointer"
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
            onClick={(e) => e.stopPropagation()}
            aria-label={`Open ${resource.title}`}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-neutral-400 hover:text-violet-700 hover:bg-violet-50 dark:hover:text-violet-300 dark:hover:bg-violet-500/10 transition-all"
          >
            <ArrowUpRight className="w-4 h-4" />
          </a>
        </div>
      </div>
    );
  }

  // Compact Grid Card
  return (
    <div
      onClick={() => onSelect(resource)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(resource);
        }
      }}
      className="group flex flex-col justify-between p-4 rounded-xl bg-white dark:bg-[#12141A] border border-neutral-200 dark:border-[#23262F] hover:border-neutral-300 dark:hover:border-[#323746] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-600/40"
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-xs text-neutral-500 dark:text-neutral-400">
            <ResourceTypeIcon type={resource.resourceType} className="w-3.5 h-3.5 shrink-0" />
            <span className="font-mono text-[11px] truncate">{resource.domain}</span>
          </div>
          <div className="flex items-center gap-0.5 shrink-0 -mr-1.5 -mt-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavourite(resource);
              }}
              aria-label={resource.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
              className="h-8 w-8 flex items-center justify-center rounded-md text-neutral-400 hover:text-amber-500 hover:bg-neutral-100 dark:hover:bg-[#1C1F2A] transition-colors cursor-pointer"
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  resource.isFavourite ? 'fill-amber-400 text-amber-500' : ''
                }`}
              />
            </button>
            <a
              href={safeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              aria-label={`Open ${resource.title}`}
              className="h-8 w-8 flex items-center justify-center rounded-md text-neutral-400 hover:text-neutral-900 hover:bg-neutral-100 dark:hover:text-neutral-100 dark:hover:bg-[#1C1F2A] transition-colors"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        <h3 className="mt-2.5 text-sm font-medium text-neutral-900 dark:text-neutral-100 line-clamp-1 group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
          {resource.title}
        </h3>

        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed min-h-[2.25rem]">
          {resource.description || 'No description added.'}
        </p>
      </div>

      <div className="mt-3.5 pt-3 border-t border-neutral-100 dark:border-[#1E212B] flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
        <span className="truncate">
          {categoryText || typeLabel}
          {tagText ? ` · ${tagText}` : ''}
        </span>
        <span className="inline-flex items-center gap-2 shrink-0 font-mono tabular-nums text-neutral-400 dark:text-neutral-500">
          {attachmentCount > 0 && (
            <span className="inline-flex items-center gap-0.5" title={`${attachmentCount} attachment${attachmentCount === 1 ? '' : 's'}`}>
              <Paperclip className="w-3 h-3" />
              <span>{attachmentCount}</span>
            </span>
          )}
          <span>{formatShortDate(resource.createdAt)}</span>
        </span>
      </div>
    </div>
  );
};
