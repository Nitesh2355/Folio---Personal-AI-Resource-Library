import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  BarChart3,
  Activity,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import {
  AI_PROVIDERS,
  type AIProviderId,
  type AISettingsDTO,
  type AIUsageDTO,
  type ThemePreference,
} from '../shared/types';
import { Button, Input, PasswordInput, Select } from './ui/Primitives';
import { PWAInstallButton } from './PWAControls';
import { AiProviderManager } from './AiProviderManager';

interface SettingsViewProps {
  aiSettings: AISettingsDTO | null;
  onAISettingsUpdated: (next: AISettingsDTO) => void;
  onToast: (message: string, tone?: 'default' | 'error') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  aiSettings,
  onAISettingsUpdated,
  onToast,
}) => {
  const {
    user,
    profile,
    theme,
    setTheme,
    refreshProfile,
    linkGoogleAccount,
    setAccountPassword,
    logout,
    deleteAccount,
  } = useAuth();

  // Account profile form
  const [displayName, setDisplayName] = useState(profile?.displayName || user?.displayName || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Sign-in methods (unified account linking)
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [linkingGoogle, setLinkingGoogle] = useState(false);

  // AI Configuration form
  const [provider, setProvider] = useState<AIProviderId>(aiSettings?.provider || 'gemini');
  const [selectedModel, setSelectedModel] = useState(
    aiSettings?.selectedModel || AI_PROVIDERS.gemini.models[0].id
  );
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [otherBaseUrl, setOtherBaseUrl] = useState(aiSettings?.baseUrl || 'https://openrouter.ai/api/v1');
  const [useWorkspaceKey, setUseWorkspaceKey] = useState(Boolean(aiSettings?.useWorkspaceKey));
  const [savingAI, setSavingAI] = useState(false);
  const [testingAI, setTestingAI] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs: number } | null>(
    null
  );
  const [reindexing, setReindexing] = useState(false);
  const [aiTab, setAiTab] = useState<'keys' | 'usage'>('keys');
  const [aiUsage, setAiUsage] = useState<AIUsageDTO | null>(null);
  const [loadingUsage, setLoadingUsage] = useState(false);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [usageRefreshKey, setUsageRefreshKey] = useState(0);

  // Data & Privacy
  const [exporting, setExporting] = useState<'json' | 'csv' | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  useEffect(() => {
    if (profile?.displayName !== undefined) {
      setDisplayName(profile.displayName || user?.displayName || '');
    }
  }, [profile?.displayName, user?.displayName]);

  useEffect(() => {
    if (!aiSettings) return;
    setProvider(aiSettings.provider);
    setSelectedModel(aiSettings.selectedModel);
    setUseWorkspaceKey(aiSettings.useWorkspaceKey);
    setOtherBaseUrl(aiSettings.baseUrl || 'https://openrouter.ai/api/v1');
    setOtherBaseUrl(aiSettings.baseUrl || 'https://openrouter.ai/api/v1');
  }, [aiSettings]);


  useEffect(() => {
    if (aiTab !== 'usage') return;
    let active = true;
    setLoadingUsage(true);
    setUsageError(null);
    api.getAIUsage()
      .then((data) => { if (active) setAiUsage(data); })
      .catch((err) => {
        if (active) setUsageError(err instanceof Error ? err.message : 'Could not load API usage.');
      })
      .finally(() => { if (active) setLoadingUsage(false); });
    return () => { active = false; };
  }, [aiTab, usageRefreshKey]);

  const handleProviderChange = (nextProvider: AIProviderId) => {
    setProvider(nextProvider);
    setSelectedModel(AI_PROVIDERS[nextProvider].models[0]?.id || '');
    if (nextProvider === 'other') setOtherBaseUrl('https://openrouter.ai/api/v1');
    setApiKeyInput('');
    setTestResult(null);
    if (nextProvider !== 'gemini') {
      setUseWorkspaceKey(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await api.updateProfile({ displayName: displayName.trim() });
      await refreshProfile();
      onToast('Profile updated');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 6) {
      setPasswordError('Password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }
    setSavingPassword(true);
    try {
      await setAccountPassword(newPassword);
      setNewPassword('');
      setConfirmNewPassword('');
      setShowPasswordForm(false);
      onToast(
        user?.hasPasswordIdentity
          ? 'Password updated'
          : 'Email & password sign-in added to your account'
      );
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleConnectGoogle = async () => {
    setLinkingGoogle(true);
    try {
      await linkGoogleAccount();
      onToast('Google account connected to your Folio library');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not connect Google account.', 'error');
    } finally {
      setLinkingGoogle(false);
    }
  };

  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAI(true);
    setTestResult(null);
    try {
      const updated = await api.saveAISettings({
        provider,
        selectedModel,
        apiKey: apiKeyInput.trim() || undefined,
        useWorkspaceKey: provider === 'gemini' ? useWorkspaceKey : false,
        baseUrl: provider === 'other' ? otherBaseUrl.trim() : undefined,
      });
      onAISettingsUpdated(updated);
      setApiKeyInput('');
      onToast('AI configuration saved');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save AI configuration.', 'error');
    } finally {
      setSavingAI(false);
    }
  };

  const handleTestAI = async () => {
    setTestingAI(true);
    setTestResult(null);
    try {
      const res = await api.testAIConnection({
        provider,
        selectedModel,
        apiKey: apiKeyInput.trim() || undefined,
        useWorkspaceKey: provider === 'gemini' ? useWorkspaceKey : false,
        baseUrl: provider === 'other' ? otherBaseUrl.trim() : undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingAI(false);
    }
  };

  const handleRemoveKey = async () => {
    setSavingAI(true);
    setTestResult(null);
    try {
      const updated = await api.removeAIKey();
      onAISettingsUpdated(updated);
      setApiKeyInput('');
      setUseWorkspaceKey(false);
      onToast('API key removed');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove API key.', 'error');
    } finally {
      setSavingAI(false);
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    try {
      const res = await api.reindexLibrary();
      const updated = await api.getAISettings();
      onAISettingsUpdated(updated);
      onToast(`Indexed ${res.indexed} of ${res.total} resources for semantic search`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to index library.', 'error');
    } finally {
      setReindexing(false);
    }
  };

  const handleExport = async (format: 'json' | 'csv') => {
    setExporting(format);
    try {
      await api.downloadExport(format);
      onToast(`Library exported as ${format.toUpperCase()}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(null);
    }
  };

  const handleDeleteAccount = async () => {
    if (deletePhrase !== 'DELETE') return;
    setDeletingAccount(true);
    try {
      await deleteAccount();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete account.', 'error');
      setDeletingAccount(false);
    }
  };

  const providerMeta = AI_PROVIDERS[provider];

  return (
    <div className="space-y-6 sm:space-y-7 max-w-2xl">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-900 dark:text-neutral-50">
          Settings
        </h1>
        <p className="mt-1 text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
          Manage your account, AI provider credentials, appearance, and library data.
        </p>
      </div>

      {/* 1. Account */}
      <section className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-neutral-200/70 dark:divide-[#1F2330] overflow-hidden">
        <div className="px-5 py-4">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Account</h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Your private account profile synced across devices.
          </p>
        </div>

        <form onSubmit={handleSaveProfile} className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                Display name
              </label>
              <Input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                maxLength={80}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                Email
              </label>
              <Input
                type="email"
                value={profile?.email || user?.email || ''}
                disabled
                className="opacity-70 cursor-not-allowed"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <Button variant="secondary" size="sm" onClick={() => void logout()}>
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={savingProfile}>
              {savingProfile ? 'Saving…' : 'Save profile'}
            </Button>
          </div>
        </form>

        {/* Sign-in methods (unified account linking) */}
        <div className="p-5 space-y-4">
          <div>
            <h3 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
              Sign-in methods
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Access this same Folio library using either Google or your verified email and password.
            </p>
          </div>

          <div className="space-y-2.5">
            {/* Email & Password row */}
            <div className="rounded-xl border border-neutral-200/80 dark:border-[#222633] bg-neutral-50/70 dark:bg-[#0E1017] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Mail className="w-4 h-4 text-neutral-500 dark:text-neutral-400 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                      Email &amp; password
                    </div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                      {user?.hasPasswordIdentity
                        ? `Enabled for ${profile?.email || user?.email}`
                        : 'Add a password to also sign in with email'}
                    </div>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setShowPasswordForm((prev) => !prev);
                    setPasswordError(null);
                    setNewPassword('');
                    setConfirmNewPassword('');
                  }}
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {showPasswordForm
                      ? 'Cancel'
                      : user?.hasPasswordIdentity
                        ? 'Change password'
                        : 'Add password'}
                  </span>
                </Button>
              </div>

              {showPasswordForm && (
                <form
                  onSubmit={handleSavePassword}
                  className="mt-3 pt-3 border-t border-neutral-200/70 dark:border-[#23262F] space-y-3"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="settings-new-password"
                        className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300 mb-1"
                      >
                        {user?.hasPasswordIdentity ? 'New password' : 'Password'}
                      </label>
                      <PasswordInput
                        id="settings-new-password"
                        placeholder="At least 6 characters"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={6}
                        disabled={savingPassword}
                        required
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="settings-confirm-password"
                        className="block text-[11px] font-medium text-neutral-700 dark:text-neutral-300 mb-1"
                      >
                        Confirm password
                      </label>
                      <PasswordInput
                        id="settings-confirm-password"
                        placeholder="Re-enter password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        autoComplete="new-password"
                        minLength={6}
                        disabled={savingPassword}
                        required
                      />
                    </div>
                  </div>

                  {passwordError && (
                    <div
                      role="alert"
                      className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2"
                    >
                      {passwordError}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <Button type="submit" variant="primary" size="sm" disabled={savingPassword}>
                      {savingPassword
                        ? 'Saving…'
                        : user?.hasPasswordIdentity
                          ? 'Update password'
                          : 'Save password'}
                    </Button>
                  </div>
                </form>
              )}
            </div>

            {/* Google identity row */}
            <div className="rounded-xl border border-neutral-200/80 dark:border-[#222633] bg-neutral-50/70 dark:bg-[#0E1017] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    Google
                  </div>
                  <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                    {user?.hasGoogleIdentity
                      ? `Connected (${user.identities.find((i) => i.provider === 'google')?.email || user.email})`
                      : 'Sign in with Google using the same verified email or connect directly'}
                  </div>
                </div>
              </div>
              {user?.hasGoogleIdentity ? (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Connected</span>
                </span>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleConnectGoogle()}
                  disabled={linkingGoogle}
                >
                  {linkingGoogle ? 'Connecting…' : 'Connect Google'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. AI Provider Manager */}
      <AiProviderManager onNotify={onToast} />

      {/* 3. Appearance */}
      <section className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-5 space-y-3.5">
        <div>
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Appearance</h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
            Choose your preferred interface theme. Synced with your account.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {(
            [
              { value: 'light', label: 'Light', icon: Sun },
              { value: 'dark', label: 'Dark', icon: Moon },
              { value: 'system', label: 'System', icon: Monitor },
            ] as { value: ThemePreference; label: string; icon: React.FC<{ className?: string }> }[]
          ).map(({ value, label, icon: Icon }) => {
            const active = theme === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => setTheme(value)}
                className={`flex items-center justify-center gap-2 h-10 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                  active
                    ? 'border-violet-500 bg-violet-50/75 text-violet-900 shadow-[inset_0_0_0_1px_rgba(124,58,237,0.12)] dark:border-violet-500/70 dark:bg-violet-500/12 dark:text-violet-200'
                    : 'border-neutral-200/90 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-[#262B38] dark:bg-[#161923] dark:text-neutral-300 dark:hover:bg-[#1C202C]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 4. Data & Privacy */}
      <section className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-neutral-200/70 dark:divide-[#1F2330] overflow-hidden">
        <div className="px-5 py-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Data &amp; Privacy
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Export your complete resource library at any time, or install Folio as an app.
            </p>
          </div>
          <span className="font-mono text-xs tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
            {profile?.resourceCount ?? 0} saved
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('json')}
              disabled={exporting !== null}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exporting === 'json' ? 'Exporting…' : 'Export JSON'}</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleExport('csv')}
              disabled={exporting !== null}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{exporting === 'csv' ? 'Exporting…' : 'Export CSV'}</span>
            </Button>
            <PWAInstallButton />
          </div>

          <div className="pt-4 border-t border-neutral-200/70 dark:border-[#23262F]">
            {!showDeleteConfirm ? (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    Delete account and data
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Permanently removes your resources, categories, tags, notes, and AI configuration.
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowDeleteConfirm(true)}
                  className="text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 self-start sm:self-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete account</span>
                </Button>
              </div>
            ) : (
              <div className="space-y-3 bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg p-4">
                <p className="text-xs text-red-900 dark:text-red-200 leading-relaxed">
                  This action cannot be undone. Type <strong className="font-mono">DELETE</strong> below to permanently erase your account and library.
                </p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    type="text"
                    placeholder="Type DELETE to confirm"
                    value={deletePhrase}
                    onChange={(e) => setDeletePhrase(e.target.value)}
                  />
                  <div className="flex gap-2">
                    <Button
                      variant="danger"
                      size="md"
                      disabled={deletePhrase !== 'DELETE' || deletingAccount}
                      onClick={() => void handleDeleteAccount()}
                    >
                      {deletingAccount ? 'Deleting…' : 'Confirm'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="md"
                      onClick={() => {
                        setShowDeleteConfirm(false);
                        setDeletePhrase('');
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      <footer className="pt-2 pb-1 text-center text-xs text-neutral-500 dark:text-neutral-400">
        Crafted with <span aria-label="love">❤️</span> by{' '}
        <span className="font-medium text-neutral-700 dark:text-neutral-300">Nitesh</span>
      </footer>
    </div>
  );
};
