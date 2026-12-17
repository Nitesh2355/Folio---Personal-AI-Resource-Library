import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  CircleUserRound,
  Folder,
  Home,
  LogOut,
  Moon,
  Plus,
  Settings as SettingsIcon,
  Star,
  Sun,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { api } from './lib/api';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './lib/offlineCache';
import {
  DEFAULT_ROUTE_STATE,
  isAuthPathname,
  isFolioRouteState,
  parseRouteFromLocation,
  routesEqual,
  routeToUrl,
  type FolioRouteState,
  type NavSection,
} from './lib/navigation';
import type { AISettingsDTO, AttachmentDTO, CategoryDTO, ResourceDTO } from './shared/types';
import { AuthScreen } from './components/AuthScreen';
import { HomeView } from './components/HomeView';
import { OfflineBanner, PWAInstallButton } from './components/PWAControls';
import { AISearchIcon, BrandMark, Button, ToastStack, type ToastItem } from './components/ui/Primitives';

const EmailVerificationScreen = lazy(() =>
  import('./components/EmailVerificationScreen').then((m) => ({ default: m.EmailVerificationScreen }))
);
const ResourceListView = lazy(() =>
  import('./components/ResourceListView').then((m) => ({ default: m.ResourceListView }))
);
const CategoriesView = lazy(() =>
  import('./components/CategoriesView').then((m) => ({ default: m.CategoriesView }))
);
const AIDiscoverView = lazy(() =>
  import('./components/AIDiscoverView').then((m) => ({ default: m.AIDiscoverView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const ResourceFormModal = lazy(() =>
  import('./components/ResourceFormModal').then((m) => ({ default: m.ResourceFormModal }))
);
const ResourceDetailModal = lazy(() =>
  import('./components/ResourceDetailModal').then((m) => ({ default: m.ResourceDetailModal }))
);

const ViewFallback: React.FC = () => (
  <div className="py-16 flex items-center justify-center">
    <span
      aria-label="Loading view"
      className="h-5 w-5 rounded-full border-2 border-violet-600/25 border-t-violet-600 dark:border-violet-400/25 dark:border-t-violet-400 animate-spin"
    />
  </div>
);

const AppContent: React.FC = () => {
  const {
    user,
    profile,
    loading: authLoading,
    isPasswordRecovery,
    verifiedNotice,
    clearVerifiedNotice,
    resolvedTheme,
    setTheme,
    logout,
    refreshProfile,
  } = useAuth();

  const [isVerifyRoute, setIsVerifyRoute] = useState<boolean>(
    () => typeof window !== 'undefined' && window.location.pathname === '/auth/verify'
  );

  // Initialize navigation state directly from the current URL so page refreshes restore the exact screen
  const initialRouteRef = useRef<FolioRouteState>(
    typeof window !== 'undefined' && !isAuthPathname(window.location.pathname)
      ? parseRouteFromLocation(window.location.pathname, window.location.search)
      : { ...DEFAULT_ROUTE_STATE }
  );

  const [activeNav, setActiveNav] = useState<NavSection>(initialRouteRef.current.nav);
  const [activeCategoryId, setActiveCategoryId] = useState<number | null>(
    initialRouteRef.current.categoryId
  );
  const [libraryInitialSearch, setLibraryInitialSearch] = useState(initialRouteRef.current.search);
  const [discoverInitialQuery, setDiscoverInitialQuery] = useState(
    initialRouteRef.current.discoverQuery
  );

  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [recentResources, setRecentResources] = useState<ResourceDTO[]>([]);
  const [favouriteResources, setFavouriteResources] = useState<ResourceDTO[]>([]);
  const [totalResources, setTotalResources] = useState(0);
  const [aiSettings, setAISettings] = useState<AISettingsDTO | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Modals & Popovers
  const [formOpen, setFormOpen] = useState(false);
  const [editingResource, setEditingResource] = useState<ResourceDTO | null>(null);
  const [presetCategoryId, setPresetCategoryId] = useState<number | null>(null);
  const [detailResource, setDetailResource] = useState<ResourceDTO | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Navigation refs for synchronous, race-free History API coordination
  const routeRef = useRef<FolioRouteState>(initialRouteRef.current);
  const previousBaseRouteRef = useRef<FolioRouteState | null>(null);
  const overlayPushedRef = useRef<boolean>(false);
  const resourceCacheRef = useRef<Map<number, ResourceDTO>>(new Map());
  const overviewRequestIdRef = useRef(0);
  const wasSignedInRef = useRef<boolean>(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);

  const pushToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const cacheResources = useCallback((items: ResourceDTO[]) => {
    for (const item of items) {
      resourceCacheRef.current.set(item.id, item);
    }
  }, []);

  // Apply a FolioRouteState to React view & modal states
  const applyRouteToState = useCallback(
    (next: FolioRouteState, options?: { scrollTop?: boolean }) => {
      const prev = routeRef.current;
      routeRef.current = next;

      setActiveNav(next.nav);
      setActiveCategoryId(next.categoryId);
      setLibraryInitialSearch(next.search);
      setDiscoverInitialQuery(next.discoverQuery);
      setProfileMenuOpen(false);

      if (!next.overlay) {
        overlayPushedRef.current = false;
        setDetailResource(null);
        setFormOpen(false);
        setEditingResource(null);
        setPresetCategoryId(null);
      } else if (next.overlay.type === 'detail') {
        const targetId = next.overlay.resourceId;
        const cached = resourceCacheRef.current.get(targetId) ?? null;
        setFormOpen(false);
        setEditingResource(null);
        setPresetCategoryId(null);
        setDetailResource(cached);
      } else if (next.overlay.type === 'form') {
        setDetailResource(null);
        const editTarget = next.overlay.editingId
          ? (resourceCacheRef.current.get(next.overlay.editingId) ?? null)
          : null;
        setEditingResource(editTarget);
        setPresetCategoryId(next.overlay.presetCategoryId);
        setFormOpen(true);
      }

      if (options?.scrollTop && (prev.nav !== next.nav || prev.categoryId !== next.categoryId)) {
        window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    },
    []
  );

  // Unified section navigation — every tab, button, search redirect, and category drill-down uses this
  const navigateTo = useCallback(
    (
      patch: {
        nav: NavSection;
        categoryId?: number | null;
        search?: string;
        discoverQuery?: string;
      },
      options?: { replace?: boolean }
    ) => {
      const next: FolioRouteState = {
        folioNav: true,
        nav: patch.nav,
        categoryId: patch.nav === 'categories' ? (patch.categoryId ?? null) : null,
        search: patch.nav === 'resources' ? (patch.search ?? '').trim() : '',
        discoverQuery: patch.nav === 'discover' ? (patch.discoverQuery ?? '').trim() : '',
        overlay: null,
      };

      const current = routeRef.current;

      // Never push duplicate history entries for the exact same route
      if (routesEqual(current, next)) {
        setProfileMenuOpen(false);
        return;
      }

      const nextUrl = routeToUrl(next);

      // If navigating away directly from an open modal (e.g. "Configure AI" inside form),
      // replace the modal history entry so Back returns to the underlying tab cleanly.
      const shouldReplace = Boolean(options?.replace || current.overlay !== null);

      if (!shouldReplace) {
        previousBaseRouteRef.current = { ...current, overlay: null };
        window.history.pushState(next, '', nextUrl);
      } else {
        window.history.replaceState(next, '', nextUrl);
      }

      overlayPushedRef.current = false;
      applyRouteToState(next, { scrollTop: true });
    },
    [applyRouteToState]
  );

  // Open Resource Detail modal with clean history integration (so Android/browser Back closes it first)
  const openResourceDetail = useCallback(
    (resource: ResourceDTO) => {
      resourceCacheRef.current.set(resource.id, resource);
      const current = routeRef.current;
      const next: FolioRouteState = {
        ...current,
        overlay: { type: 'detail', resourceId: resource.id },
      };

      if (routesEqual(current, next)) {
        setDetailResource(resource);
        return;
      }

      const nextUrl = routeToUrl(next);
      if (current.overlay !== null) {
        // Switching directly between overlays (e.g. Form -> Detail)
        window.history.replaceState(next, '', nextUrl);
      } else {
        window.history.pushState(next, '', nextUrl);
        overlayPushedRef.current = true;
      }

      routeRef.current = next;
      setProfileMenuOpen(false);
      setFormOpen(false);
      setEditingResource(null);
      setPresetCategoryId(null);
      setDetailResource(resource);
    },
    []
  );

  // Open Add / Edit Resource modal with clean history integration
  const openResourceForm = useCallback(
    (options?: { editing?: ResourceDTO | null; presetCategoryId?: number | null }) => {
      const editing = options?.editing ?? null;
      const preset = options?.presetCategoryId ?? null;
      if (editing) {
        resourceCacheRef.current.set(editing.id, editing);
      }

      const current = routeRef.current;
      const next: FolioRouteState = {
        ...current,
        overlay: {
          type: 'form',
          editingId: editing?.id ?? null,
          presetCategoryId: editing ? null : preset,
        },
      };

      if (routesEqual(current, next)) {
        setEditingResource(editing);
        setPresetCategoryId(editing ? null : preset);
        setFormOpen(true);
        return;
      }

      const nextUrl = routeToUrl(next);
      if (current.overlay !== null) {
        // Transitioning directly from Detail -> Edit replaces the overlay entry so Back returns to the list
        window.history.replaceState(next, '', nextUrl);
      } else {
        window.history.pushState(next, '', nextUrl);
        overlayPushedRef.current = true;
      }

      routeRef.current = next;
      setProfileMenuOpen(false);
      setDetailResource(null);
      setEditingResource(editing);
      setPresetCategoryId(editing ? null : preset);
      setFormOpen(true);
    },
    []
  );

  // Close active modal cleanly, popping its pushed history entry when appropriate
  const closeActiveOverlay = useCallback(() => {
    const current = routeRef.current;
    if (!current.overlay) {
      setDetailResource(null);
      setFormOpen(false);
      setEditingResource(null);
      setPresetCategoryId(null);
      return;
    }

    if (
      overlayPushedRef.current &&
      isFolioRouteState(window.history.state) &&
      window.history.state.overlay !== null
    ) {
      overlayPushedRef.current = false;
      window.history.back();
      return;
    }

    const baseRoute: FolioRouteState = { ...current, overlay: null };
    window.history.replaceState(baseRoute, '', routeToUrl(baseRoute));
    applyRouteToState(baseRoute);
  }, [applyRouteToState]);

  // Return from Category drill-down to Categories list without creating duplicate history entries
  const handleBackToCategories = useCallback(() => {
    const prev = previousBaseRouteRef.current;
    if (prev && prev.nav === 'categories' && prev.categoryId === null && window.history.length > 1) {
      previousBaseRouteRef.current = null;
      window.history.back();
      return;
    }
    navigateTo({ nav: 'categories', categoryId: null });
  }, [navigateTo]);

  // Stamp initial history entry and wire single authoritative popstate listener
  useEffect(() => {
    if (isVerifyRoute || isAuthPathname(window.location.pathname)) return;

    const initial = initialRouteRef.current;
    const canonicalUrl = routeToUrl(initial, window.location.search);
    if (!isFolioRouteState(window.history.state)) {
      window.history.replaceState(initial, '', canonicalUrl);
    }

    const handlePopState = (event: PopStateEvent) => {
      if (window.location.pathname === '/auth/verify') {
        setIsVerifyRoute(true);
        return;
      }

      const nextRoute = isFolioRouteState(event.state)
        ? event.state
        : parseRouteFromLocation(window.location.pathname, window.location.search);

      // Keep overlayPushedRef in sync if user navigated Forward back into an overlay
      overlayPushedRef.current = Boolean(nextRoute.overlay);
      applyRouteToState(nextRoute, { scrollTop: false });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isVerifyRoute, applyRouteToState]);

  // Reset URL cleanly when signing out so auth screen sits on '/'
  useEffect(() => {
    if (authLoading) return;
    if (user) {
      wasSignedInRef.current = true;
      return;
    }
    if (wasSignedInRef.current) {
      wasSignedInRef.current = false;
      previousBaseRouteRef.current = null;
      overlayPushedRef.current = false;
      resourceCacheRef.current.clear();
      const homeRoute: FolioRouteState = { ...DEFAULT_ROUTE_STATE };
      window.history.replaceState(homeRoute, '', '/');
      applyRouteToState(homeRoute);
    }
  }, [user, authLoading, applyRouteToState]);

  // Close profile dropdown on outside click or Escape key
  useEffect(() => {
    if (!profileMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
    };
  }, [profileMenuOpen]);

  // Notify user after successful email verification redirect
  useEffect(() => {
    if (verifiedNotice && user) {
      pushToast('Email verified - welcome to Folio!');
      clearVerifiedNotice();
    }
  }, [verifiedNotice, user, pushToast, clearVerifiedNotice]);

  // Load core library data in 1 combined HTTP request (with instant per-user snapshot hydration)
  const loadOverviewData = useCallback(
    async (options?: { hydrateCacheFirst?: boolean }) => {
      if (!user) return;
      const uid = user.uid;
      const requestId = ++overviewRequestIdRef.current;
      let hydratedFromCache = false;

      if (options?.hydrateCacheFirst) {
        const cached = loadOfflineSnapshot(uid);
        if (cached) {
          hydratedFromCache = true;
          const cachedFavs =
            cached.favouriteResources ?? cached.resources.filter((r) => r.isFavourite);
          setCategories(cached.categories);
          setRecentResources(cached.resources);
          setFavouriteResources(cachedFavs);
          setTotalResources(cached.totalResources ?? cached.resources.length);
          cacheResources([...cached.resources, ...cachedFavs]);
          setInitialLoading(false);
        }
      }

      try {
        setOverviewError(null);
        const overview = await api.getOverview();
        if (requestId !== overviewRequestIdRef.current) return;
        setCategories(overview.categories);
        setRecentResources(overview.recentResources);
        setFavouriteResources(overview.favouriteResources);
        setTotalResources(overview.totalResources);
        setAISettings(overview.aiSettings);

        cacheResources([...overview.recentResources, ...overview.favouriteResources]);
        saveOfflineSnapshot(uid, overview.recentResources, overview.categories, {
          favouriteResources: overview.favouriteResources,
          totalResources: overview.totalResources,
        });
      } catch (err) {
        if (requestId !== overviewRequestIdRef.current) return;
        if (!hydratedFromCache) {
          const cached = loadOfflineSnapshot(uid);
          if (cached) {
            const cachedFavs =
              cached.favouriteResources ?? cached.resources.filter((r) => r.isFavourite);
            setCategories(cached.categories);
            setRecentResources(cached.resources);
            setFavouriteResources(cachedFavs);
            setTotalResources(cached.totalResources ?? cached.resources.length);
            cacheResources([...cached.resources, ...cachedFavs]);
          } else {
            setOverviewError(
              err instanceof Error
                ? err.message
                : 'Could not load your library right now. Check your connection and retry.'
            );
          }
        }
      } finally {
        if (requestId === overviewRequestIdRef.current) setInitialLoading(false);
      }
    },
    [user, cacheResources]
  );

  useEffect(() => {
    if (user && !isPasswordRecovery) {
      setInitialLoading(true);
      void loadOverviewData({ hydrateCacheFirst: true });
    } else if (!user) {
      setCategories([]);
      setRecentResources([]);
      setFavouriteResources([]);
      setTotalResources(0);
      setAISettings(null);
      setOverviewError(null);
      setInitialLoading(false);
    }
  }, [user, isPasswordRecovery, loadOverviewData]);

  // Keyboard shortcuts: Cmd/Ctrl+K (focus library search), N (add resource)
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigateTo({ nav: 'resources' });
        setTimeout(() => {
          const searchEl = document.querySelector<HTMLInputElement>(
            'input[placeholder*="Search titles"]'
          );
          searchEl?.focus();
        }, 60);
      } else if (!isInput && !formOpen && !detailResource && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openResourceForm({
          editing: null,
          presetCategoryId: activeNav === 'categories' ? activeCategoryId : null,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, formOpen, detailResource, activeNav, activeCategoryId, navigateTo, openResourceForm]);

  const handleToggleFavourite = useCallback(
    async (resource: ResourceDTO) => {
      const nextValue = !resource.isFavourite;
      const updatedLocal: ResourceDTO = { ...resource, isFavourite: nextValue };
      resourceCacheRef.current.set(resource.id, updatedLocal);

      setRecentResources((prev) =>
        prev.map((r) => (r.id === resource.id ? { ...r, isFavourite: nextValue } : r))
      );
      setFavouriteResources((prev) => {
        if (nextValue) {
          const exists = prev.some((r) => r.id === resource.id);
          return exists
            ? prev.map((r) => (r.id === resource.id ? updatedLocal : r))
            : [updatedLocal, ...prev].slice(0, 6);
        }
        return prev.filter((r) => r.id !== resource.id);
      });
      setDetailResource((prev) => (prev?.id === resource.id ? updatedLocal : prev));

      try {
        const updated = await api.updateResource(resource.id, { isFavourite: nextValue });
        resourceCacheRef.current.set(updated.id, updated);
        setRefreshTick((t) => t + 1);
        setDetailResource((prev) => (prev?.id === updated.id ? updated : prev));
        pushToast(nextValue ? 'Added to favourites' : 'Removed from favourites');
      } catch {
        void loadOverviewData();
        pushToast('Could not update favourite status.', 'error');
      }
    },
    [loadOverviewData, pushToast]
  );

  const handleDeleteResource = useCallback(
    async (resourceId: number) => {
      try {
        await api.deleteResource(resourceId);
        resourceCacheRef.current.delete(resourceId);
        setRecentResources((prev) => prev.filter((r) => r.id !== resourceId));
        setFavouriteResources((prev) => prev.filter((r) => r.id !== resourceId));
        setTotalResources((t) => Math.max(0, t - 1));
        setRefreshTick((t) => t + 1);
        void loadOverviewData();
        void refreshProfile();
        pushToast('Resource deleted');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Failed to delete resource.', 'error');
        throw err;
      }
    },
    [loadOverviewData, refreshProfile, pushToast]
  );

  const handleResourceSaved = useCallback(
    (saved: ResourceDTO, isNew: boolean) => {
      resourceCacheRef.current.set(saved.id, saved);

      // Optimistically put the saved item at the top of Home immediately.
      // The overview request below then reconciles this with the server's canonical feed.
      setRecentResources((prev) => {
        const next = [saved, ...prev.filter((item) => item.id !== saved.id)]
          .sort((a, b) => {
            const dateDiff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
            return dateDiff || b.id - a.id;
          })
          .slice(0, 20);
        if (user) {
          saveOfflineSnapshot(user.uid, next, categories, {
            favouriteResources,
            totalResources: isNew ? totalResources + 1 : totalResources,
          });
        }
        return next;
      });

      if (isNew) {
        setTotalResources((count) => count + 1);
        setCategories((prev) => {
          const next = prev.map((category) =>
            saved.categories.some((savedCategory) => savedCategory.id === category.id)
              ? { ...category, resourceCount: category.resourceCount + 1 }
              : category
          );
          if (user) {
            saveOfflineSnapshot(user.uid, [saved, ...recentResources.filter((item) => item.id !== saved.id)].slice(0, 20), next, {
              favouriteResources,
              totalResources: totalResources + 1,
            });
          }
          return next;
        });
      }

      setRefreshTick((t) => t + 1);
      void loadOverviewData();
      void refreshProfile();
      setDetailResource((prev) => (prev?.id === saved.id ? saved : prev));
      pushToast(isNew ? 'Resource saved to your library' : 'Resource updated');
    },
    [user, categories, recentResources, favouriteResources, totalResources, loadOverviewData, refreshProfile, pushToast]
  );

  const handleAttachmentsChanged = useCallback(
    (resourceId: number, attachments: AttachmentDTO[]) => {
      const patchResource = (r: ResourceDTO): ResourceDTO =>
        r.id === resourceId ? { ...r, attachments, attachmentCount: attachments.length } : r;

      const existing = resourceCacheRef.current.get(resourceId);
      if (existing) {
        resourceCacheRef.current.set(resourceId, patchResource(existing));
      }
      setRecentResources((prev) => prev.map(patchResource));
      setFavouriteResources((prev) => prev.map(patchResource));
      setDetailResource((prev) => (prev && prev.id === resourceId ? patchResource(prev) : prev));
      setEditingResource((prev) => (prev && prev.id === resourceId ? patchResource(prev) : prev));
      setRefreshTick((t) => t + 1);
    },
    []
  );

  const handleOpenResourceById = useCallback(
    async (resourceId: number) => {
      const cached = resourceCacheRef.current.get(resourceId);
      if (cached) {
        openResourceDetail(cached);
        return;
      }
      try {
        const found = await api.getResource(resourceId);
        resourceCacheRef.current.set(found.id, found);
        openResourceDetail(found);
      } catch {
        pushToast('Resource could not be found.', 'error');
      }
    },
    [openResourceDetail, pushToast]
  );

  const handleOpenAddResource = useCallback(
    (categoryId?: number | null) => {
      openResourceForm({
        editing: null,
        presetCategoryId: categoryId ?? null,
      });
    },
    [openResourceForm]
  );

  const handleOpenEditResource = useCallback(
    (resource: ResourceDTO) => {
      openResourceForm({
        editing: resource,
        presetCategoryId: null,
      });
    },
    [openResourceForm]
  );

  const handleNavClick = useCallback(
    (section: NavSection) => {
      navigateTo({ nav: section });
      if (section === 'categories') {
        void api.getCategories()
          .then((latestCategories) => {
            setCategories(latestCategories);
            if (user) {
              saveOfflineSnapshot(user.uid, recentResources, latestCategories, {
                favouriteResources,
                totalResources,
              });
            }
          })
          .catch((error) => {
            console.warn('Could not refresh categories:', error);
          });
      }
    },
    [navigateTo]
  );

  const navItems = useMemo<
    {
      id: NavSection;
      label: string;
      icon: React.FC<{ className?: string }>;
      count?: number;
    }[]
  >(
    () => [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'resources', label: 'All Resources', icon: Bookmark, count: totalResources },
      { id: 'categories', label: 'Categories', icon: Folder, count: categories.length },
      { id: 'favourites', label: 'Favourites', icon: Star },
      { id: 'discover', label: 'AI Discover', icon: AISearchIcon },
      { id: 'settings', label: 'Settings', icon: SettingsIcon },
    ],
    [totalResources, categories.length]
  );

  if (isVerifyRoute) {
    return (
      <Suspense fallback={<ViewFallback />}>
        <EmailVerificationScreen
          onBackToApp={() => {
            window.history.replaceState(DEFAULT_ROUTE_STATE, '', '/');
            setIsVerifyRoute(false);
          }}
        />
      </Suspense>
    );
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#0A0B0F]">
        <div className="flex flex-col items-center gap-3.5">
          <BrandMark size={36} />
          <div className="flex items-center gap-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
            <span className="h-3.5 w-3.5 rounded-full border-2 border-violet-600/30 border-t-violet-600 dark:border-violet-400/30 dark:border-t-violet-400 animate-spin" />
            <span>Loading your library…</span>
          </div>
        </div>
      </div>
    );
  }

  if (!user || isPasswordRecovery) {
    return <AuthScreen />;
  }

  const displayName =
    profile?.displayName || user.displayName || user.email?.split('@')[0] || 'User';
  const avatarUrl =
    user.photoURL || (profile && profile.id === user.id ? profile.avatarUrl : null) || null;
  const showHeaderAvatar = Boolean(avatarUrl && failedAvatarUrl !== avatarUrl);
  const initials = displayName
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const activeCategory = categories.find((c) => c.id === activeCategoryId) || null;
  const aiConfigured = Boolean(aiSettings?.configured);

  return (
    <div className="min-h-screen flex flex-col bg-transparent text-neutral-900 dark:text-neutral-100">
      <OfflineBanner />

      <div className="flex-1 flex min-w-0">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex md:flex-col w-64 shrink-0 border-r border-neutral-200/80 dark:border-[#1E222E] bg-white/90 dark:bg-[#0E1016]/95 backdrop-blur-md sticky top-0 h-screen">
          {/* Brand */}
          <div className="h-16 px-4 flex items-center justify-between border-b border-neutral-200/70 dark:border-[#1D212C]">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="flex items-center gap-2.5 cursor-pointer rounded-lg py-1 pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
            >
              <BrandMark size={28} />
              <span className="font-display font-bold text-[15px] tracking-tight text-neutral-900 dark:text-neutral-50">
                Folio
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle color theme"
              title={resolvedTheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="h-8 w-8 flex items-center justify-center rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#191D29] transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          {/* Primary Add Button */}
          <div className="px-3.5 pt-4 pb-2">
            <Button
              variant="primary"
              className="w-full justify-between"
              onClick={() =>
                handleOpenAddResource(activeNav === 'categories' ? activeCategoryId : null)
              }
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="w-4 h-4" />
                <span>Save resource</span>
              </span>
              <kbd className="hidden lg:inline-flex items-center justify-center h-5 min-w-5 px-1 rounded-md text-[10px] font-mono font-medium bg-white/15 text-white/90">
                N
              </kbd>
            </Button>
          </div>

          {/* Nav Links */}
          <nav aria-label="Primary navigation" className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => handleNavClick(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 h-10 px-3 rounded-xl text-[13px] font-medium transition-all duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-violet-50 text-violet-700 shadow-[inset_0_0_0_1px_rgba(124,58,237,0.14)] dark:bg-violet-500/12 dark:text-violet-300 dark:shadow-[inset_0_0_0_1px_rgba(139,92,246,0.22)]'
                      : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100/80 dark:text-neutral-400 dark:hover:text-neutral-100 dark:hover:bg-[#161923]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive
                          ? 'text-violet-600 dark:text-violet-400'
                          : 'text-neutral-400 dark:text-neutral-500'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isActive
                          ? 'text-violet-600/80 dark:text-violet-300/80'
                          : 'text-neutral-400 dark:text-neutral-500'
                      }`}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Footer: PWA Install + Account */}
          <div className="p-3 border-t border-neutral-200/70 dark:border-[#1D212C] space-y-2">
            <PWAInstallButton compact />

            <div className="relative" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-neutral-100/80 dark:hover:bg-[#161923] transition-colors text-left cursor-pointer"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={displayName}
                    className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-neutral-200 dark:ring-[#282D3B]"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 ring-1 ring-violet-200/70 dark:ring-violet-800/40 flex items-center justify-center text-xs font-semibold shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                    {displayName}
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                    {user.email}
                  </div>
                </div>
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute bottom-full left-0 right-0 mb-2 bg-white dark:bg-[#151822] border border-neutral-200/90 dark:border-[#262B3A] rounded-xl shadow-[0_12px_36px_-8px_rgba(15,23,42,0.2)] dark:shadow-[0_16px_40px_-8px_rgba(0,0,0,0.6)] p-1.5 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      handleNavClick('settings');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#1E2230] cursor-pointer transition-colors"
                  >
                    <SettingsIcon className="w-3.5 h-3.5 text-neutral-400" />
                    <span>Settings</span>
                  </button>
                  <div className="my-1 border-t border-neutral-100 dark:border-[#222634]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Compact Mobile Header (56px) */}
          <header className="md:hidden sticky top-0 z-30 h-14 px-4 flex items-center justify-between border-b border-neutral-200/80 dark:border-[#1E222E] bg-white/92 dark:bg-[#0D0F15]/92 backdrop-blur-md">
            <button
              type="button"
              onClick={() => handleNavClick('home')}
              className="flex items-center gap-2.5 min-h-[44px] cursor-pointer"
            >
              <BrandMark size={26} />
              <span className="font-display font-bold text-[15px] tracking-tight text-neutral-900 dark:text-neutral-50">
                Folio
              </span>
            </button>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleNavClick('discover')}
                aria-label="AI Search"
                title="AI Search"
                className={`h-10 w-10 flex items-center justify-center rounded-xl transition-all duration-150 cursor-pointer ${
                  activeNav === 'discover'
                    ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-500/25 shadow-[0_2px_10px_-2px_rgba(124,58,237,0.28)] dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-400/30'
                    : 'text-neutral-700 dark:text-neutral-200 hover:bg-violet-50/70 hover:text-violet-700 dark:hover:bg-[#191D28] dark:hover:text-violet-300'
                }`}
              >
                <AISearchIcon className="w-[22px] h-[22px]" />
              </button>
              <button
                type="button"
                onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                aria-label="Toggle color theme"
                className="h-10 w-10 flex items-center justify-center rounded-xl text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#191D28] transition-colors cursor-pointer"
              >
                {resolvedTheme === 'dark' ? <Sun className="w-4.5 h-4.5" /> : <Moon className="w-4.5 h-4.5" />}
              </button>
              <button
                type="button"
                onClick={() => handleNavClick('settings')}
                aria-label="Profile"
                title="Profile"
                aria-current={activeNav === 'settings' ? 'page' : undefined}
                className={`h-10 w-10 flex items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  activeNav === 'settings'
                    ? 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-[#191D28]'
                }`}
              >
                {showHeaderAvatar && avatarUrl ? (
                  <img
                    key={`${user.id}:${avatarUrl}`}
                    src={avatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedAvatarUrl(avatarUrl)}
                    className={`w-7 h-7 rounded-full object-cover shrink-0 transition-all ${
                      activeNav === 'settings'
                        ? 'ring-2 ring-violet-600 dark:ring-violet-400'
                        : 'ring-1 ring-neutral-200/90 dark:ring-[#2E3446]'
                    }`}
                  />
                ) : (
                  <CircleUserRound className="w-[19px] h-[19px]" />
                )}
              </button>
            </div>
          </header>

          {/* Active Workspace View */}
          <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-[calc(8rem+env(safe-area-inset-bottom))] md:pt-8 md:pb-8 min-w-0">
            {overviewError && activeNav === 'home' && (
              <div
                role="alert"
                className="mb-5 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-4 py-3 flex items-center justify-between gap-3"
              >
                <span>{overviewError}</span>
                <Button variant="secondary" size="sm" onClick={() => void loadOverviewData()}>
                  Retry
                </Button>
              </div>
            )}

            {activeNav === 'home' && (
              <HomeView
                displayName={displayName}
                recentResources={recentResources}
                favouriteResources={favouriteResources}
                categories={categories}
                totalResources={totalResources}
                aiConfigured={aiConfigured}
                loading={initialLoading}
                onAddResource={() => handleOpenAddResource(null)}
                onSearchLibrary={(q) => navigateTo({ nav: 'resources', search: q })}
                onSearchWithAI={(q) => navigateTo({ nav: 'discover', discoverQuery: q })}
                onNavigate={handleNavClick}
                onOpenCategory={(catId) => navigateTo({ nav: 'categories', categoryId: catId })}
                onOpenResource={openResourceDetail}
                onToggleFavourite={handleToggleFavourite}
              />
            )}

            <Suspense fallback={<ViewFallback />}>
              {activeNav === 'resources' && (
                <ResourceListView
                  title="All Resources"
                  subtitle="Search, filter, and browse your complete saved library."
                  categories={categories}
                  initialSearch={libraryInitialSearch}
                  refreshTick={refreshTick}
                  onOpenResource={openResourceDetail}
                  onToggleFavourite={handleToggleFavourite}
                  onAddResource={() => handleOpenAddResource(null)}
                />
              )}

              {activeNav === 'favourites' && (
                <ResourceListView
                  title="Favourites"
                  subtitle="Your starred go-to tools, guides, and references."
                  categories={categories}
                  favouritesOnly
                  refreshTick={refreshTick}
                  onOpenResource={openResourceDetail}
                  onToggleFavourite={handleToggleFavourite}
                  onAddResource={() => handleOpenAddResource(null)}
                />
              )}

              {activeNav === 'categories' && activeCategoryId === null && (
                <CategoriesView
                  categories={categories}
                  onSelectCategory={(catId) => navigateTo({ nav: 'categories', categoryId: catId })}
                  onCategoriesChanged={(next) => {
                    // Invalidate an in-flight overview response so it cannot overwrite
                    // a just-created/edited/deleted category with an older snapshot.
                    overviewRequestIdRef.current += 1;
                    setCategories(next);
                    if (user) {
                      saveOfflineSnapshot(user.uid, recentResources, next, {
                        favouriteResources,
                        totalResources,
                      });
                    }
                    setRefreshTick((t) => t + 1);
                  }}
                  onToast={pushToast}
                />
              )}

              {activeNav === 'categories' && activeCategoryId !== null && (
                <ResourceListView
                  title={activeCategory?.name || 'Category'}
                  subtitle={activeCategory?.description || 'Resources saved in this category.'}
                  categories={categories}
                  lockedCategoryId={activeCategoryId}
                  refreshTick={refreshTick}
                  onOpenResource={openResourceDetail}
                  onToggleFavourite={handleToggleFavourite}
                  onAddResource={() => handleOpenAddResource(activeCategoryId)}
                  onBack={handleBackToCategories}
                  onCategoryUpdated={(updated) => setCategories((prev) => prev.map((category) => category.id === updated.id ? updated : category))}
                  onCategoryDeleted={(categoryId) => setCategories((prev) => prev.filter((category) => category.id !== categoryId))}
                />
              )}

              {activeNav === 'discover' && (
                <AIDiscoverView
                  aiConfigured={aiConfigured}
                  providerName={
                    aiSettings?.provider === 'openai' ? 'OpenAI' : aiSettings?.provider === 'other' ? 'Other provider' : 'Google Gemini'
                  }
                  initialQuery={discoverInitialQuery}
                  onOpenSettings={() => navigateTo({ nav: 'settings' })}
                  onOpenResource={openResourceDetail}
                  onResourceAdded={(resource) => handleResourceSaved(resource, true)}
                />
              )}

              {activeNav === 'settings' && (
                <SettingsView
                  aiSettings={aiSettings}
                  onAISettingsUpdated={(next) => setAISettings(next)}
                  onToast={pushToast}
                />
              )}
            </Suspense>
          </main>
        </div>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed inset-x-0 z-30 w-full rounded-t-[24px] folio-glass-dock"
      >
        {/* 5-column interactive navigation row */}
        <div className="relative grid grid-cols-5 items-end w-full max-w-xl mx-auto h-[66px] px-1">
          <button
            type="button"
            aria-current={activeNav === 'home' ? 'page' : undefined}
            onClick={() => handleNavClick('home')}
            className={`flex flex-col items-center justify-end gap-1.5 h-full min-w-0 pb-2.5 rounded-xl transition-colors cursor-pointer ${
              activeNav === 'home'
                ? 'text-violet-600 dark:text-violet-400'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            {activeNav === 'home' ? (
              <svg
                viewBox="0 0 24 24"
                fill="currentColor"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="w-[21px] h-[21px] shrink-0"
              >
                <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2h-3.8v-7.5a1.2 1.2 0 0 0-1.2-1.2h-4a1.2 1.2 0 0 0-1.2 1.2V21H5a2 2 0 0 1-2-2z" />
              </svg>
            ) : (
              <Home className="w-[21px] h-[21px] stroke-[1.9] shrink-0" />
            )}
            <span className="text-[11px] font-medium leading-none truncate max-w-full">
              Home
            </span>
          </button>

          <button
            type="button"
            aria-current={activeNav === 'resources' ? 'page' : undefined}
            onClick={() => handleNavClick('resources')}
            className={`flex flex-col items-center justify-end gap-1.5 h-full min-w-0 pb-2.5 rounded-xl transition-colors cursor-pointer ${
              activeNav === 'resources'
                ? 'text-violet-600 dark:text-violet-400'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            <Bookmark
              className={`w-[21px] h-[21px] stroke-[1.9] shrink-0 ${
                activeNav === 'resources' ? 'fill-current' : ''
              }`}
            />
            <span className="text-[11px] font-medium leading-none truncate max-w-full">
              Library
            </span>
          </button>

          {/* Center elevated circular Add button */}
          <button
            type="button"
            onClick={() =>
              handleOpenAddResource(activeNav === 'categories' ? activeCategoryId : null)
            }
            aria-label="Add resource"
            className="group relative flex flex-col items-center justify-end h-full min-w-0 pb-2.5 cursor-pointer focus-visible:outline-none"
          >
            <span className="absolute -top-[33px] left-1/2 -translate-x-1/2 w-[66px] h-[66px] p-[4px] rounded-full folio-glass-fab-ring flex items-center justify-center transition-transform duration-150 group-active:scale-95 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-violet-400">
              <span className="w-full h-full rounded-full bg-gradient-to-b from-[#9B30FF] to-[#7C22F5] group-hover:from-[#A645FF] group-hover:to-[#842BFF] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.34),0_0_20px_rgba(147,51,234,0.5),0_6px_16px_-3px_rgba(124,58,237,0.52)] flex items-center justify-center transition-colors duration-150">
                <Plus className="w-6 h-6 stroke-[2.35]" />
              </span>
            </span>
            <span className="text-[11px] font-medium leading-none text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200 transition-colors">
              Add
            </span>
          </button>

          <button
            type="button"
            aria-current={activeNav === 'categories' ? 'page' : undefined}
            onClick={() => handleNavClick('categories')}
            className={`flex flex-col items-center justify-end gap-1.5 h-full min-w-0 pb-2.5 rounded-xl transition-colors cursor-pointer ${
              activeNav === 'categories'
                ? 'text-violet-600 dark:text-violet-400'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            <Folder
              className={`w-[21px] h-[21px] stroke-[1.9] shrink-0 ${
                activeNav === 'categories' ? 'fill-current' : ''
              }`}
            />
            <span className="text-[11px] font-medium leading-none truncate max-w-full">
              Categories
            </span>
          </button>

          <button
            type="button"
            aria-current={activeNav === 'favourites' ? 'page' : undefined}
            onClick={() => handleNavClick('favourites')}
            className={`flex flex-col items-center justify-end gap-1.5 h-full min-w-0 pb-2.5 rounded-xl transition-colors cursor-pointer ${
              activeNav === 'favourites'
                ? 'text-violet-600 dark:text-violet-400'
                : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
            }`}
          >
            <Star
              className={`w-[21px] h-[21px] stroke-[1.9] shrink-0 ${
                activeNav === 'favourites' ? 'fill-current' : ''
              }`}
            />
            <span className="text-[11px] font-medium leading-none truncate max-w-full">
              Favourites
            </span>
          </button>
        </div>
      </nav>

      {/* Modals (lazy-loaded on demand so they never bloat initial page load) */}
      <Suspense fallback={null}>
        {formOpen && (
          <ResourceFormModal
            open={formOpen}
            onClose={closeActiveOverlay}
            categories={categories}
            aiConfigured={aiConfigured}
            editingResource={editingResource}
            initialCategoryId={presetCategoryId}
            onSaved={handleResourceSaved}
            onAttachmentsChanged={handleAttachmentsChanged}
            onCategoryCreated={(cat) => setCategories((prev) => [...prev, cat])}
            onOpenExisting={(id) => void handleOpenResourceById(id)}
            onOpenAISettings={() => navigateTo({ nav: 'settings' })}
          />
        )}

        {detailResource && (
          <ResourceDetailModal
            resource={detailResource}
            onClose={closeActiveOverlay}
            onEdit={handleOpenEditResource}
            onDelete={handleDeleteResource}
            onToggleFavourite={handleToggleFavourite}
            onAttachmentsChanged={handleAttachmentsChanged}
            onToast={pushToast}
          />
        )}
      </Suspense>

      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
};

export function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;
