import React from 'react';
import { ArrowUpRight, Paperclip, Star } from 'lucide-react';
import { RESOURCE_TYPES, type ResourceDTO } from '../shared/types';
import { ResourceTypeIcon } from './ui/Primitives';

export function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function getResourceTypeLabel(type: ResourceDTO['resourceType']): string {
  return RESOURCE_TYPES.find((t) => t.value === type)?.label || 'Website';
}

export function getSafeExternalHref(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return '#';
}

interface ResourceCardProps {
  resource: ResourceDTO;
  variant?: 'list' | 'grid';
  onOpen: (resource: ResourceDTO) => void;
  onToggleFavourite: (resource: ResourceDTO) => void;
}

export const ResourceCard: React.FC<ResourceCardProps> = React.memo(({
  resource,
  variant = 'list',
  onOpen,
  onToggleFavourite,
}) => {
  const safeHref = getSafeExternalHref(resource.url);
  const categoryText =
    resource.categories.length > 0
      ? resource.categories.map((c) => c.name).join(', ')
      : null;

  const attachmentCount = resource.attachmentCount ?? resource.attachments?.length ?? 0;

  if (variant === 'grid') {
    return (
      <article
        onClick={() => onOpen(resource)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen(resource);
          }
        }}
        className="group flex flex-col justify-between p-4 sm:p-5 rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-violet-300/90 hover:shadow-[0_8px_24px_-10px_rgba(109,40,217,0.14)] dark:hover:border-violet-500/35 dark:hover:bg-[#151822] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35"
      >
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-neutral-100/90 text-neutral-500 group-hover:bg-violet-50 group-hover:text-violet-600 dark:bg-[#181C26] dark:text-neutral-400 dark:group-hover:bg-violet-500/15 dark:group-hover:text-violet-300 flex items-center justify-center shrink-0 transition-colors">
                <ResourceTypeIcon type={resource.resourceType} className="w-4 h-4" />
              </div>
              <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                {resource.domain}
              </span>
            </div>

            <div className="flex items-center gap-0.5 shrink-0 -mr-1.5 -mt-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavourite(resource);
                }}
                aria-label={resource.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
                className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-amber-500 hover:bg-neutral-100 dark:hover:bg-[#1E2230] transition-colors cursor-pointer"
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
                className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-violet-600 hover:bg-violet-50 dark:hover:text-violet-300 dark:hover:bg-violet-500/12 transition-colors"
              >
                <ArrowUpRight className="w-4 h-4" />
              </a>
            </div>
          </div>

          <h3 className="mt-3 text-[14.5px] font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 line-clamp-2 leading-snug transition-colors">
            {resource.title}
          </h3>

          {resource.description && (
            <p className="mt-1.5 text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed">
              {resource.description}
            </p>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-[#1E222E] flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
          <div className="flex items-center gap-1.5 min-w-0 truncate">
            <span className="truncate font-medium text-neutral-600 dark:text-neutral-300">
              {categoryText || getResourceTypeLabel(resource.resourceType)}
            </span>
            {attachmentCount > 0 && (
              <>
                <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                  ·
                </span>
                <span
                  className="inline-flex items-center gap-0.5 font-mono tabular-nums text-neutral-400 dark:text-neutral-500 shrink-0"
                  title={`${attachmentCount} attached ${attachmentCount === 1 ? 'file' : 'files'}`}
                >
                  <Paperclip className="w-3 h-3" />
                  <span>{attachmentCount}</span>
                </span>
              </>
            )}
          </div>
          <span className="font-mono tabular-nums text-neutral-400 dark:text-neutral-500 shrink-0">
            {formatShortDate(resource.createdAt)}
          </span>
        </div>
      </article>
    );
  }

  return (
    <article
      onClick={() => onOpen(resource)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(resource);
        }
      }}
      className="group flex items-start gap-3.5 px-4 sm:px-5 py-3.5 sm:py-4 hover:bg-neutral-50/90 dark:hover:bg-[#171A24] transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500/35"
    >
      <div className="w-9 h-9 rounded-xl bg-neutral-100/90 text-neutral-500 group-hover:bg-violet-50 group-hover:text-violet-600 dark:bg-[#181C26] dark:text-neutral-400 dark:group-hover:bg-violet-500/15 dark:group-hover:text-violet-300 flex items-center justify-center shrink-0 mt-0.5 transition-colors">
        <ResourceTypeIcon type={resource.resourceType} className="w-4 h-4" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[14.5px] font-semibold text-neutral-900 dark:text-neutral-100 group-hover:text-violet-700 dark:group-hover:text-violet-300 truncate leading-snug transition-colors">
              {resource.title}
            </h3>
            {resource.description && (
              <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1 leading-relaxed">
                {resource.description}
              </p>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0 -mr-1.5 -mt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavourite(resource);
              }}
              aria-label={resource.isFavourite ? 'Remove from favourites' : 'Add to favourites'}
              className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-amber-500 hover:bg-neutral-200/60 dark:hover:bg-[#232736] transition-colors cursor-pointer"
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
              className="h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center rounded-lg text-neutral-400 hover:text-violet-600 hover:bg-violet-50 dark:hover:text-violet-300 dark:hover:bg-violet-500/15 transition-colors"
            >
              <ArrowUpRight className="w-4 h-4" />
            </a>
          </div>
        </div>

        {/* Unboxed scannable metadata row */}
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
          <span className="font-mono text-neutral-500 dark:text-neutral-400 truncate max-w-[180px] sm:max-w-[240px]">
            {resource.domain}
          </span>
          {categoryText && (
            <>
              <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                ·
              </span>
              <span className="font-medium text-neutral-600 dark:text-neutral-300 truncate max-w-[180px]">
                {categoryText}
              </span>
            </>
          )}
          {resource.tags.length > 0 && (
            <>
              <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                ·
              </span>
              <span className="truncate max-w-[220px] text-neutral-400 dark:text-neutral-500">
                {resource.tags.slice(0, 3).map((t) => `#${t.name}`).join(' ')}
              </span>
            </>
          )}
          {attachmentCount > 0 && (
            <>
              <span aria-hidden="true" className="text-neutral-300 dark:text-neutral-600">
                ·
              </span>
              <span
                className="inline-flex items-center gap-0.5 font-mono tabular-nums text-neutral-400 dark:text-neutral-500"
                title={`${attachmentCount} attached ${attachmentCount === 1 ? 'file' : 'files'}`}
              >
                <Paperclip className="w-3 h-3" />
                <span>{attachmentCount}</span>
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
    </article>
  );
});
ResourceCard.displayName = 'ResourceCard';
