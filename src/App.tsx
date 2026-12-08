import React, { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Folder,
  Home,
  LogOut,
  Moon,
  Plus,
  Settings,
  Sparkles,
  Star,
  Sun,
} from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { api } from './lib/api';
import { loadOfflineSnapshot, saveOfflineSnapshot } from './lib/offlineCache';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { logSafeAuthDiagnostic } from './shared/authDiagnosticsLog';
import type { AISettingsDTO, AttachmentDTO, CategoryDTO, NavSection, ResourceDTO } from './shared/types';
import { AuthScreen } from './components/AuthScreen';
import { EmailVerificationScreen } from './components/EmailVerificationScreen';
import { BrandMark, Button, ToastStack, type ToastItem } from './components/ui/Primitives';
import { OfflineBanner, PWAInstallButton } from './components/PWAControls';
import { HomeView } from './components/HomeView';
import { ResourceListView } from './components/ResourceListView';
import { CategoriesView } from './components/CategoriesView';
import { AIDiscoverView } from './components/AIDiscoverView';
import { SettingsView } from './components/SettingsView';
import { ResourceFormModal } from './components/ResourceFormModal';
import { ResourceDetailModal } from './components/ResourceDetailModal';

const NAV_ITEMS: {
  id: Exclude<NavSection, 'settings'>;
  label: string;
  mobileLabel: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'home', label: 'Home', mobileLabel: 'Home', icon: Home },
  { id: 'resources', label: 'All Resources', mobileLabel: 'Library', icon: Bookmark },
  { id: 'categories', label: 'Categories', mobileLabel: 'Categories', icon: Folder },
  { id: 'favourites', label: 'Favourites', mobileLabel: 'Favourites', icon: Star },
  { id: 'discover', label: 'AI Discover', mobileLabel: 'Discover', icon: Sparkles },
];

const MOBILE_LEFT_TABS = NAV_ITEMS.slice(0, 2);
const MOBILE_RIGHT_TABS = NAV_ITEMS.slice(2, 4);

const WorkspaceShell: React.FC = () => {
  const {
    user,
    profile,
    loading: authLoading,
    isPasswordRecovery,
    verifiedNotice,
    clearVerifiedNotice,
    resolvedTheme,
    setTheme,
    refreshProfile,
    logout,
  } = useAuth();
  const [isVerifyRoute, setIsVerifyRoute] = useState(
    () => typeof window !== 'undefined' && window.location.pathname === '/auth/verify'
  );
  const isOnline = useOnlineStatus();

  const [activeNav, setActiveNav] = useState<NavSection>('home');
  const [resources, setResources] = useState<ResourceDTO[]>([]);
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [aiSettings, setAiSettings] = useState<AISettingsDTO | null>(null);
  const [dataLoading, setDataLoading] = useState(true);

  const [activeCategoryId, setActiveCategoryId] = useState<number | null>(null);
  const [libraryInitialSearch, setLibraryInitialSearch] = useState('');
  const [discoverInitialQuery, setDiscoverInitialQuery] = useState('');

  // Modals
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingResource, setEditingResource] = useState<ResourceDTO | null>(null);
  const [presetCategoryId, setPresetCategoryId] = useState<number | null>(null);
  const [selectedResource, setSelectedResource] = useState<ResourceDTO | null>(null);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((message: string, tone: 'default' | 'error' = 'default') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const fetchAllData = useCallback(async () => {
    if (!user) return;
    setDataLoading(true);
    try {
      const [resData, catData, aiData] = await Promise.all([
        api.listResources({ limit: 500, sort: 'newest' }),
        api.listCategories(),
        api.getAISettings(),
      ]);
      setResources(resData.items);
      setCategories(catData.categories);
      setAiSettings(aiData);
      saveOfflineSnapshot(user.uid, resData.items, catData.categories);
    } catch (err) {
      const cached = loadOfflineSnapshot(user.uid);
      if (cached) {
        setResources(cached.resources);
        setCategories(cached.categories);
      } else if (isOnline) {
        pushToast(err instanceof Error ? err.message : 'Failed to load library.', 'error');
      }
    } finally {
      setDataLoading(false);
    }
  }, [user, isOnline, pushToast]);

  useEffect(() => {
    if (user && verifiedNotice) {
      pushToast('Email verified! Welcome to Folio.');
      clearVerifiedNotice();
    }
  }, [user, verifiedNotice, pushToast, clearVerifiedNotice]);

  useEffect(() => {
    if (authLoading) return;
    logSafeAuthDiagnostic({
      method: 'dashboard_guard',
      stage: user && !isPasswordRecovery ? 'dashboard_rendered' : 'auth_screen_rendered',
      hasSession: Boolean(user),
      callbackCompleted: true,
      dashboardRecognizedUser: Boolean(user && !isPasswordRecovery),
      redirectDestination: user && !isPasswordRecovery ? '/dashboard' : '/auth',
    });
  }, [authLoading, user, isPasswordRecovery]);

  useEffect(() => {
    if (user) {
      void fetchAllData();
    } else {
      setResources([]);
      setCategories([]);
      setAiSettings(null);
    }
  }, [user, fetchAllData]);

  // Refresh when coming back online
  useEffect(() => {
    if (user && isOnline) {
      void fetchAllData();
    }
  }, [isOnline, user, fetchAllData]);

  // Keyboard shortcuts: Cmd/Ctrl+K to open search, 'n' when not typing to save resource
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveNav('resources');
        return;
      }
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (!inInput && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'n') {
        if (!formModalOpen && !selectedResource) {
          e.preventDefault();
          setEditingResource(null);
          setPresetCategoryId(null);
          setFormModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, formModalOpen, selectedResource]);

  const openAddResource = (categoryId?: number | null) => {
    setEditingResource(null);
    setPresetCategoryId(categoryId ?? null);
    setFormModalOpen(true);
  };

  const handleResourceSaved = async (saved: ResourceDTO, isNew: boolean) => {
    setResources((prev) => {
      const next = isNew ? [saved, ...prev] : prev.map((r) => (r.id === saved.id ? saved : r));
      if (user) saveOfflineSnapshot(user.uid, next, categories);
      return next;
    });
    if (selectedResource?.id === saved.id) {
      setSelectedResource(saved);
    }
    pushToast(isNew ? 'Resource saved to your library' : 'Changes saved');
    // Refresh categories counts & profile counts silently
    try {
      const [catData] = await Promise.all([api.listCategories(), refreshProfile()]);
      setCategories(catData.categories);
    } catch {
      // ignore background refresh failure
    }
  };

  const handleAttachmentsChanged = useCallback(
    (resourceId: number, attachments: AttachmentDTO[]) => {
      setResources((prev) => {
        const next = prev.map((r) =>
          r.id === resourceId ? { ...r, attachments, attachmentCount: attachments.length } : r
        );
        if (user) saveOfflineSnapshot(user.uid, next, categories);
        return next;
      });
      setSelectedResource((prev) =>
        prev && prev.id === resourceId
          ? { ...prev, attachments, attachmentCount: attachments.length }
          : prev
      );
      setEditingResource((prev) =>
        prev && prev.id === resourceId
          ? { ...prev, attachments, attachmentCount: attachments.length }
          : prev
      );
    },
    [user, categories]
  );

  const handleToggleFavourite = async (resource: ResourceDTO) => {
    const nextFav = !resource.isFavourite;
    // Optimistic only when online
    if (!isOnline) {
      pushToast('You are offline. Changes cannot be saved until reconnected.', 'error');
      return;
    }
    try {
      const updated = await api.updateResource(resource.id, { isFavourite: nextFav });
      setResources((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedResource?.id === updated.id) {
        setSelectedResource(updated);
      }
      pushToast(nextFav ? 'Added to favourites' : 'Removed from favourites');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not update favourite.', 'error');
    }
  };

  const handleDeleteResource = async (resourceId: number) => {
    try {
      await api.deleteResource(resourceId);
      setResources((prev) => prev.filter((r) => r.id !== resourceId));
      pushToast('Resource deleted');
      const [catData] = await Promise.all([api.listCategories(), refreshProfile()]);
      setCategories(catData.categories);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not delete resource.', 'error');
    }
  };

  const refreshCategoriesAndResources = async () => {
    const [resData, catData] = await Promise.all([
      api.listResources({ limit: 500, sort: 'newest' }),
      api.listCategories(),
    ]);
    setResources(resData.items);
    setCategories(catData.categories);
  };

  // Keep browser / Android back navigation inside the single-page app.
  // Each in-app tab gets a history entry, so Back returns to the previous Folio tab
  // instead of leaving the installed app or navigating away from the site.
  useEffect(() => {
    if (!user) return;

    if (!window.history.state?.folioNavigation) {
      window.history.replaceState(
        { folioNavigation: true, nav: 'home' },
        '',
        window.location.href
      );
    }

    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as { folioNavigation?: boolean; nav?: NavSection } | null;
      if (state?.folioNavigation && state.nav) {
        setActiveNav(state.nav);
        setActiveCategoryId(null);
        setProfileMenuOpen(false);
        setFormModalOpen(false);
        setSelectedResource(null);
        window.scrollTo({ top: 0, behavior: 'auto' });
        return;
      }

      // Keep a home entry at the bottom of Folio's history stack.
      window.history.pushState(
        { folioNavigation: true, nav: 'home' },
        '',
        window.location.href
      );
      setActiveNav('home');
      setActiveCategoryId(null);
      setProfileMenuOpen(false);
      setFormModalOpen(false);
      setSelectedResource(null);
      window.scrollTo({ top: 0, behavior: 'auto' });
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [user]);

  const handleNavigate = (section: NavSection) => {
    if (user) {
      window.history.pushState(
        { folioNavigation: true, nav: section },
        '',
        window.location.href
      );
    }
    setActiveNav(section);
    setProfileMenuOpen(false);
    if (section !== 'categories') {
      setActiveCategoryId(null);
    }
    if (section !== 'resources') {
      setLibraryInitialSearch('');
    }
    if (section !== 'discover') {
      setDiscoverInitialQuery('');
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  if (isVerifyRoute) {
    return (
      <EmailVerificationScreen
        onBackToApp={() => {
          window.history.replaceState({}, '', '/');
          setIsVerifyRoute(false);
        }}
      />
    );
  }

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAFAFB] dark:bg-[#0B0C0F]">
        <div className="flex items-center gap-2.5 text-sm text-neutral-500 dark:text-neutral-400">
          <BrandMark size={24} />
          <span>Loading Folio…</span>
        </div>
      </div>
    );
  }

  if (!user || isPasswordRecovery) {
    return <AuthScreen />;
  }

  const displayName = profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Account';
  const initials = displayName
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const currentTitle =
    activeNav === 'home'
      ? 'Home'
      : activeNav === 'resources'
        ? 'All Resources'
        : activeNav === 'categories'
          ? 'Categories'
          : activeNav === 'favourites'
            ? 'Favourites'
            : activeNav === 'discover'
              ? 'AI Discover'
              : 'Settings';

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFB] dark:bg-[#0B0C0F] text-neutral-900 dark:text-neutral-100">
      <OfflineBanner />

      <div className="flex-1 flex min-w-0">
        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 border-r border-neutral-200 dark:border-[#1E212B] bg-[#F6F6F8] dark:bg-[#0F1116]">
          <div className="flex items-center justify-between px-4 h-14 border-b border-neutral-200/70 dark:border-[#1E212B]">
            <button
              type="button"
              onClick={() => handleNavigate('home')}
              className="flex items-center gap-2.5 cursor-pointer"
            >
              <BrandMark size={24} />
              <span className="font-display font-semibold text-sm tracking-tight text-neutral-900 dark:text-neutral-50">
                Folio
              </span>
            </button>
          </div>

          <div className="p-3">
            <Button
              variant="primary"
              size="md"
              className="w-full justify-between"
              onClick={() => openAddResource(activeCategoryId)}
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="w-4 h-4" />
                <span>Add resource</span>
              </span>
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/15 text-white/90">
                N
              </kbd>
            </Button>
          </div>

          <nav className="flex-1 px-2.5 py-1 space-y-0.5 overflow-y-auto" aria-label="Main navigation">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeNav === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNavigate(id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-3 h-9 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#191C26] text-neutral-900 dark:text-neutral-50 shadow-2xs border border-neutral-200/80 dark:border-[#262A36]'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-200/50 dark:hover:bg-[#161922]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-violet-600 dark:text-violet-400' : ''
                      }`}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  {id === 'resources' && resources.length > 0 && (
                    <span className="font-mono text-[11px] tabular-nums text-neutral-400 dark:text-neutral-500">
                      {resources.length}
                    </span>
                  )}
                  {id === 'favourites' && resources.some((r) => r.isFavourite) && (
                    <span className="font-mono text-[11px] tabular-nums text-neutral-400 dark:text-neutral-500">
                      {resources.filter((r) => r.isFavourite).length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Sidebar Footer: PWA Install + Profile Menu */}
          <div className="p-3 border-t border-neutral-200/70 dark:border-[#1E212B] space-y-2 relative">
            <PWAInstallButton compact />

            {profileMenuOpen && (
              <div className="absolute bottom-16 left-3 right-3 rounded-xl bg-white dark:bg-[#151821] border border-neutral-200 dark:border-[#262A36] shadow-lg p-1.5 space-y-0.5 z-30">
                <button
                  type="button"
                  onClick={() => handleNavigate('settings')}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#1F2330] cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Settings & AI Keys</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTheme(resolvedTheme === 'dark' ? 'light' : 'dark');
                    setProfileMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-[#1F2330] cursor-pointer"
                >
                  {resolvedTheme === 'dark' ? (
                    <Sun className="w-3.5 h-3.5" />
                  ) : (
                    <Moon className="w-3.5 h-3.5" />
                  )}
                  <span>Switch to {resolvedTheme === 'dark' ? 'light' : 'dark'} mode</span>
                </button>
                <div className="my-1 border-t border-neutral-200/70 dark:border-[#23262F]" />
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                activeNav === 'settings' || profileMenuOpen
                  ? 'bg-white dark:bg-[#191C26] border border-neutral-200/80 dark:border-[#262A36]'
                  : 'hover:bg-neutral-200/50 dark:hover:bg-[#161922]'
              }`}
            >
              {profile?.avatarUrl || user.photoURL ? (
                <img
                  src={profile?.avatarUrl || user.photoURL || ''}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover shrink-0 bg-neutral-200 dark:bg-neutral-800"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-violet-600/15 text-violet-700 dark:bg-violet-500/20 dark:text-violet-300 flex items-center justify-center text-[11px] font-semibold shrink-0">
                  {initials}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100 truncate">
                  {displayName}
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {user.email}
                </p>
              </div>
            </button>
          </div>
        </aside>

        {/* Main Column */}
        <div className="flex-1 flex flex-col min-w-0 lg:pl-60">
          {/* Mobile App Header */}
          <header className="lg:hidden sticky top-0 z-30 h-[76px] shrink-0 px-4 sm:px-5 flex items-center justify-between gap-3 bg-white/95 dark:bg-[#101218]/95 backdrop-blur-xl border-b border-neutral-200 dark:border-[#272B36] shadow-sm">
            <button
              type="button"
              onClick={() => handleNavigate('home')}
              className="flex items-center gap-3 min-w-0 cursor-pointer"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-violet-600/10 ring-1 ring-violet-600/15 dark:bg-violet-500/15 dark:ring-violet-400/20">
                <BrandMark size={30} />
              </span>
              <span className="flex min-w-0 flex-col items-start justify-center gap-1">
                <span className="font-display text-[20px] font-bold leading-none tracking-tight text-neutral-950 dark:text-white">
                  Folio
                </span>
                <span className="max-w-[145px] truncate text-xs font-medium leading-none text-neutral-500 dark:text-neutral-400">
                  {currentTitle}
                </span>
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => handleNavigate('discover')}
                aria-label="AI Discover"
                className={`inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold transition-colors cursor-pointer ${
                  activeNav === 'discover'
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 dark:border-violet-400/20 dark:bg-violet-500/10 dark:text-violet-300 dark:hover:bg-violet-500/20'
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>AI</span>
              </button>

              <button
                type="button"
                onClick={() => handleNavigate('settings')}
                aria-label="Account and settings"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-neutral-200 bg-white dark:border-[#303442] dark:bg-[#1A1D26] cursor-pointer"
              >
                {profile?.avatarUrl || user.photoURL ? (
                  <img
                    src={profile?.avatarUrl || user.photoURL || ''}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-600/15 text-xs font-semibold text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
                    {initials}
                  </span>
                )}
              </button>
            </div>
          </header>

          {/* Main Content Canvas */}
          <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-9 pb-28 lg:pb-12">
            {activeNav === 'home' && (
              <HomeView
                userName={displayName}
                resources={resources}
                categories={categories}
                loading={dataLoading}
                onAddResource={() => openAddResource(null)}
                onSelectResource={setSelectedResource}
                onToggleFavourite={handleToggleFavourite}
                onNavigate={handleNavigate}
                onSearchLibrary={(q) => {
                  setLibraryInitialSearch(q);
                  setActiveNav('resources');
                }}
                onSearchWithAI={(q) => {
                  setDiscoverInitialQuery(q);
                  setActiveNav('discover');
                }}
                onOpenCategory={(catId) => {
                  setActiveCategoryId(catId);
                  setActiveNav('categories');
                }}
              />
            )}

            {activeNav === 'resources' && (
              <ResourceListView
                key={`all-${libraryInitialSearch}`}
                title="All Resources"
                subtitle="Search, filter, and browse everything saved in your library."
                resources={resources}
                categories={categories}
                loading={dataLoading}
                initialSearch={libraryInitialSearch}
                onAddResource={openAddResource}
                onSelectResource={setSelectedResource}
                onToggleFavourite={handleToggleFavourite}
              />
            )}

            {activeNav === 'categories' && (
              <CategoriesView
                categories={categories}
                resources={resources}
                loading={dataLoading}
                activeCategoryId={activeCategoryId}
                onSelectCategory={setActiveCategoryId}
                onCategoriesChanged={refreshCategoriesAndResources}
                onAddResource={openAddResource}
                onSelectResource={setSelectedResource}
                onToggleFavourite={handleToggleFavourite}
                onToast={pushToast}
              />
            )}

            {activeNav === 'favourites' && (
              <ResourceListView
                title="Favourites"
                subtitle="Your bookmarked high-value resources."
                resources={resources}
                categories={categories}
                loading={dataLoading}
                favouriteOnly
                onAddResource={() => openAddResource(null)}
                onSelectResource={setSelectedResource}
                onToggleFavourite={handleToggleFavourite}
              />
            )}

            {activeNav === 'discover' && (
              <AIDiscoverView
                aiSettings={aiSettings}
                totalResources={resources.length}
                initialQuery={discoverInitialQuery}
                onSelectResource={setSelectedResource}
                onToggleFavourite={handleToggleFavourite}
                onOpenAISettings={() => handleNavigate('settings')}
                onAddResource={() => openAddResource(null)}
              />
            )}

            {activeNav === 'settings' && (
              <SettingsView
                aiSettings={aiSettings}
                onAISettingsUpdated={setAiSettings}
                onToast={pushToast}
              />
            )}
          </main>
        </div>
      </div>

      {/* Mobile Sculpted Cutout Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pointer-events-none"
      >
        <div className="relative max-w-md mx-auto h-[62px] pointer-events-auto">
          {/* Elevated Circular + Add Button nestled in the center cutout */}
          <button
            type="button"
            onClick={() => openAddResource(activeCategoryId)}
            aria-label="Add resource"
            className="absolute -top-[24px] left-1/2 -translate-x-1/2 z-20 w-[52px] h-[52px] rounded-full bg-violet-600 hover:bg-violet-700 active:scale-95 text-white flex items-center justify-center shadow-[0_6px_18px_rgba(109,40,217,0.34)] dark:shadow-[0_6px_22px_rgba(124,58,237,0.45)] ring-1 ring-violet-500/30 transition-transform duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0B0C0F] cursor-pointer"
          >
            <Plus className="w-6 h-6 stroke-[2.25]" />
          </button>

          {/* 3-piece Seamless Curved Bar Surface with organic drop shadow */}
          <div
            aria-hidden="true"
            className="absolute inset-0 flex items-stretch drop-shadow-[0_8px_24px_rgba(15,23,42,0.08)] dark:drop-shadow-[0_10px_28px_rgba(0,0,0,0.5)]"
          >
            {/* Left Rounded Wing */}
            <div className="flex-1 h-full rounded-l-2xl bg-white dark:bg-[#12141A] border-y border-l border-neutral-200/90 dark:border-[#23262F]" />

            {/* Precision Sculpted Concave Center Valley (96x62) */}
            <svg
              width="96"
              height="62"
              viewBox="0 0 96 62"
              fill="none"
              className="w-[96px] h-[62px] shrink-0 -mx-[0.5px] overflow-visible"
            >
              {/* Main surface fill */}
              <path
                d="M -1 0.5 L 6 0.5 C 18 0.5, 20 34, 48 34 C 76 34, 78 0.5, 90 0.5 L 97 0.5 L 97 61.5 L -1 61.5 Z"
                className="fill-white dark:fill-[#12141A]"
              />
              {/* Top concave hairline border */}
              <path
                d="M 0 0.5 L 6 0.5 C 18 0.5, 20 34, 48 34 C 76 34, 78 0.5, 90 0.5 L 96 0.5"
                strokeWidth="1"
                className="stroke-neutral-200/90 dark:stroke-[#23262F]"
              />
              {/* Bottom hairline border */}
              <line
                x1="0"
                y1="61.5"
                x2="96"
                y2="61.5"
                strokeWidth="1"
                className="stroke-neutral-200/90 dark:stroke-[#23262F]"
              />
            </svg>

            {/* Right Rounded Wing */}
            <div className="flex-1 h-full rounded-r-2xl bg-white dark:bg-[#12141A] border-y border-r border-neutral-200/90 dark:border-[#23262F]" />
          </div>

          {/* Interactive Tab Layer: 2 Left + Center Add Caption + 2 Right */}
          <div className="relative z-10 flex items-center h-full">
            <div className="flex-1 grid grid-cols-2 h-full pl-1">
              {MOBILE_LEFT_TABS.map(({ id, mobileLabel, icon: Icon }) => {
                const active = activeNav === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNavigate(id)}
                    className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors cursor-pointer ${
                      active
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Icon className="w-[19px] h-[19px]" />
                    <span className="text-[10px] font-medium leading-none">{mobileLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Center Cutout Label Slot */}
            <button
              type="button"
              onClick={() => openAddResource(activeCategoryId)}
              aria-label="Save a new resource"
              className="w-[96px] shrink-0 h-full flex items-end justify-center pb-2.5 text-[10px] font-medium text-neutral-500 dark:text-neutral-400 cursor-pointer"
            >
              <span>Add</span>
            </button>

            <div className="flex-1 grid grid-cols-2 h-full pr-1">
              {MOBILE_RIGHT_TABS.map(({ id, mobileLabel, icon: Icon }) => {
                const active = activeNav === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleNavigate(id)}
                    className={`flex flex-col items-center justify-center gap-1 min-h-[44px] transition-colors cursor-pointer ${
                      active
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                    }`}
                  >
                    <Icon className="w-[19px] h-[19px]" />
                    <span className="text-[10px] font-medium leading-none">{mobileLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </nav>

      {/* Save / Edit Resource Modal */}
      <ResourceFormModal
        open={formModalOpen}
        onClose={() => {
          setFormModalOpen(false);
          setEditingResource(null);
        }}
        categories={categories}
        aiConfigured={Boolean(aiSettings?.configured)}
        editingResource={editingResource}
        initialCategoryId={presetCategoryId}
        onSaved={(saved, isNew) => void handleResourceSaved(saved, isNew)}
        onAttachmentsChanged={handleAttachmentsChanged}
        onCategoryCreated={(cat) => setCategories((prev) => [...prev, cat].sort((a, b) => a.name.localeCompare(b.name)))}
        onOpenExisting={(id) => {
          const found = resources.find((r) => r.id === id);
          if (found) setSelectedResource(found);
        }}
        onOpenAISettings={() => handleNavigate('settings')}
      />

      {/* Resource Detail Modal */}
      <ResourceDetailModal
        resource={selectedResource}
        onClose={() => setSelectedResource(null)}
        onEdit={(res) => {
          setEditingResource(res);
          setFormModalOpen(true);
        }}
        onDelete={handleDeleteResource}
        onToggleFavourite={handleToggleFavourite}
        onAttachmentsChanged={handleAttachmentsChanged}
        onToast={pushToast}
      />

      {/* Toast Feedback */}
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <WorkspaceShell />
    </AuthProvider>
  );
}
