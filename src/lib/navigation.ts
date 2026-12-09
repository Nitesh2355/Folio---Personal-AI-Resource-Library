export type NavSection =
  | 'home'
  | 'resources'
  | 'categories'
  | 'favourites'
  | 'discover'
  | 'settings';

export type FolioOverlay =
  | { type: 'detail'; resourceId: number }
  | { type: 'form'; editingId: number | null; presetCategoryId: number | null }
  | null;

export interface FolioRouteState {
  folioNav: true;
  nav: NavSection;
  categoryId: number | null;
  search: string;
  discoverQuery: string;
  overlay: FolioOverlay;
}

const PRESERVED_AUTH_PARAMS = new Set([
  'verified',
  'recovery',
  'token_hash',
  'token',
  'code',
  'type',
  'auth_error',
  'auth_code',
  'auth_email',
  'error',
  'error_description',
  'error_code',
]);

export const DEFAULT_ROUTE_STATE: FolioRouteState = {
  folioNav: true,
  nav: 'home',
  categoryId: null,
  search: '',
  discoverQuery: '',
  overlay: null,
};

export function isValidNavSection(value: unknown): value is NavSection {
  return (
    value === 'home' ||
    value === 'resources' ||
    value === 'categories' ||
    value === 'favourites' ||
    value === 'discover' ||
    value === 'settings'
  );
}

export function isFolioOverlay(value: unknown): value is FolioOverlay {
  if (value === null || value === undefined) return true;
  if (typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (candidate.type === 'detail') {
    return typeof candidate.resourceId === 'number' && Number.isInteger(candidate.resourceId) && candidate.resourceId > 0;
  }
  if (candidate.type === 'form') {
    const validEditing =
      candidate.editingId === null ||
      (typeof candidate.editingId === 'number' && Number.isInteger(candidate.editingId) && candidate.editingId > 0);
    const validPreset =
      candidate.presetCategoryId === null ||
      (typeof candidate.presetCategoryId === 'number' &&
        Number.isInteger(candidate.presetCategoryId) &&
        candidate.presetCategoryId > 0);
    return validEditing && validPreset;
  }
  return false;
}

export function isFolioRouteState(value: unknown): value is FolioRouteState {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  if (s.folioNav !== true) return false;
  if (!isValidNavSection(s.nav)) return false;
  const validCategory =
    s.categoryId === null ||
    (typeof s.categoryId === 'number' && Number.isInteger(s.categoryId) && s.categoryId > 0);
  if (!validCategory) return false;
  if (typeof s.search !== 'string' || typeof s.discoverQuery !== 'string') return false;
  return isFolioOverlay(s.overlay);
}

export function isAuthPathname(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return clean === '/auth' || clean.startsWith('/auth/');
}

/**
 * Parses a browser pathname + search string into a canonical FolioRouteState.
 * Direct page loads and refreshes always start with overlay: null so the user
 * never gets trapped inside an unhydrated modal.
 */
export function parseRouteFromLocation(pathname: string, search = ''): FolioRouteState {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const query = (params.get('q') || '').trim();

  if (normalizedPath === '/resources') {
    return {
      folioNav: true,
      nav: 'resources',
      categoryId: null,
      search: query,
      discoverQuery: '',
      overlay: null,
    };
  }

  if (normalizedPath === '/categories') {
    return {
      folioNav: true,
      nav: 'categories',
      categoryId: null,
      search: '',
      discoverQuery: '',
      overlay: null,
    };
  }

  const categoryMatch = /^\/categories\/(\d+)$/.exec(normalizedPath);
  if (categoryMatch) {
    const parsedId = Number(categoryMatch[1]);
    if (Number.isInteger(parsedId) && parsedId > 0) {
      return {
        folioNav: true,
        nav: 'categories',
        categoryId: parsedId,
        search: '',
        discoverQuery: '',
        overlay: null,
      };
    }
  }

  if (normalizedPath === '/favourites') {
    return {
      folioNav: true,
      nav: 'favourites',
      categoryId: null,
      search: '',
      discoverQuery: '',
      overlay: null,
    };
  }

  if (normalizedPath === '/discover') {
    return {
      folioNav: true,
      nav: 'discover',
      categoryId: null,
      search: '',
      discoverQuery: query,
      overlay: null,
    };
  }

  if (normalizedPath === '/settings') {
    return {
      folioNav: true,
      nav: 'settings',
      categoryId: null,
      search: '',
      discoverQuery: '',
      overlay: null,
    };
  }

  return { ...DEFAULT_ROUTE_STATE };
}

/**
 * Serializes a FolioRouteState into a real URL path (+ optional query & modal hash).
 * Distinct URLs ensure desktop and Android mobile browsers reliably retain every
 * history entry for Back/Forward navigation without history-manipulation intervention.
 */
export function routeToUrl(state: FolioRouteState, existingSearch = ''): string {
  let pathname = '/';
  const params = new URLSearchParams();

  // Preserve any active auth query parameters if still present on initial boot
  if (existingSearch) {
    const current = new URLSearchParams(existingSearch);
    current.forEach((value, key) => {
      if (PRESERVED_AUTH_PARAMS.has(key)) {
        params.set(key, value);
      }
    });
  }

  switch (state.nav) {
    case 'home':
      pathname = '/';
      break;
    case 'resources':
      pathname = '/resources';
      if (state.search.trim()) {
        params.set('q', state.search.trim());
      }
      break;
    case 'categories':
      pathname = state.categoryId ? `/categories/${state.categoryId}` : '/categories';
      break;
    case 'favourites':
      pathname = '/favourites';
      break;
    case 'discover':
      pathname = '/discover';
      if (state.discoverQuery.trim()) {
        params.set('q', state.discoverQuery.trim());
      }
      break;
    case 'settings':
      pathname = '/settings';
      break;
  }

  const searchStr = params.toString();
  let hash = '';
  if (state.overlay?.type === 'detail') {
    hash = `#resource-${state.overlay.resourceId}`;
  } else if (state.overlay?.type === 'form') {
    hash = state.overlay.editingId ? `#edit-${state.overlay.editingId}` : '#add-resource';
  }

  return `${pathname}${searchStr ? `?${searchStr}` : ''}${hash}`;
}

export function overlaysEqual(a: FolioOverlay, b: FolioOverlay): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.type !== b.type) return false;
  if (a.type === 'detail' && b.type === 'detail') {
    return a.resourceId === b.resourceId;
  }
  if (a.type === 'form' && b.type === 'form') {
    return a.editingId === b.editingId && a.presetCategoryId === b.presetCategoryId;
  }
  return false;
}

export function routesEqual(a: FolioRouteState, b: FolioRouteState): boolean {
  return (
    a.nav === b.nav &&
    a.categoryId === b.categoryId &&
    a.search.trim() === b.search.trim() &&
    a.discoverQuery.trim() === b.discoverQuery.trim() &&
    overlaysEqual(a.overlay, b.overlay)
  );
}
