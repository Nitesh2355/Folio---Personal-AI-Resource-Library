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
    if (!selectedModel.trim()) { onToast('Enter the exact Model ID from your provider before saving.', 'error'); return; }
    if (provider === 'other' && !apiKeyInput.trim() && !aiSettings?.hasCustomKey) { onToast('Enter an API key before saving this provider.', 'error'); return; }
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
    if (!selectedModel.trim()) { setTestResult({ ok: false, latencyMs: 0, message: 'Model ID is required. Enter the exact model ID from OpenRouter (for example, openai/gpt-4o-mini).'}); return; }
    if (provider === 'other' && !apiKeyInput.trim() && !aiSettings?.hasCustomKey) { setTestResult({ ok: false, latencyMs: 0, message: 'Enter your provider API key before testing the connection.' }); return; }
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

      {/* 2. AI Configuration (BYOK) */}
      <section className="rounded-2xl border border-neutral-200/85 dark:border-[#222633] bg-white dark:bg-[#12141B] shadow-[0_1px_2px_rgba(15,23,42,0.04)] divide-y divide-neutral-200/70 dark:divide-[#1F2330] overflow-hidden">
        <div className="px-5 py-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              AI Configuration
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 leading-relaxed">
              Bring your own API key for smart categorization, tagging, and semantic AI Discover. Keys are encrypted server-side with AES-256-GCM and never exposed to the browser.
            </p>
          </div>
          <span
            className={`font-mono text-[11px] font-medium shrink-0 ${
              aiSettings?.configured
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-neutral-400 dark:text-neutral-500'
            }`}
          >
            {aiSettings?.configured ? 'Active' : 'Not configured'}
          </span>
        </div>


        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 dark:bg-[#0E1017] p-1">
            <button
              type="button"
              onClick={() => setAiTab('keys')}
              className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors ${aiTab === 'keys' ? 'bg-white text-violet-700 shadow-sm dark:bg-[#24202F] dark:text-violet-300' : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'}`}
            >
              <KeyRound className="w-3.5 h-3.5" /> API Keys
            </button>
            <button
              type="button"
              onClick={() => setAiTab('usage')}
              className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors ${aiTab === 'usage' ? 'bg-white text-violet-700 shadow-sm dark:bg-[#24202F] dark:text-violet-300' : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'}`}
            >
              <BarChart3 className="w-3.5 h-3.5" /> Usage
            </button>
          </div>
        </div>

        <form onSubmit={handleSaveAI} className={`p-5 space-y-4 ${aiTab === 'keys' ? '' : 'hidden'}`}>
          {/* Provider Selector */}
          <div>
            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
              AI Provider
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(['gemini', 'openai', 'other'] as AIProviderId[]).map((pid) => {
                const active = provider === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => handleProviderChange(pid)}
                    className={`px-4 py-3 rounded-xl text-left border transition-all cursor-pointer ${
                      active
                        ? 'border-violet-500 bg-violet-50/70 text-neutral-900 shadow-[inset_0_0_0_1px_rgba(124,58,237,0.12)] dark:border-violet-500/70 dark:bg-violet-500/12 dark:text-neutral-100'
                        : 'border-neutral-200/90 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-[#262B38] dark:bg-[#161923] dark:text-neutral-300 dark:hover:bg-[#1C202C]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{AI_PROVIDERS[pid].name}</div>
                    <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono">
                      {pid === 'other' ? 'NVIDIA · OpenRouter · more' : `${AI_PROVIDERS[pid].models.length} models · embeddings`}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {provider === 'other' ? (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Other API provider
                </label>
                <Select
                  aria-label="Other API provider"
                  value={otherBaseUrl}
                  onChange={(e) => setOtherBaseUrl(e.target.value)}
                >
                  <option value="https://integrate.api.nvidia.com/v1">NVIDIA NIM</option>
                  <option value="https://openrouter.ai/api/v1">OpenRouter</option>
                  <option value="https://api.groq.com/openai/v1">Groq</option>
                  <option value="https://api.together.xyz/v1">Together AI</option>
                  <option value="https://api.deepseek.com/v1">DeepSeek</option>
                  <option value="">Custom OpenAI-compatible endpoint</option>
                </Select>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  API Base URL
                </label>
                <Input value={otherBaseUrl} onChange={(e) => setOtherBaseUrl(e.target.value)} placeholder="https://provider.example.com/v1" />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Model ID
                </label>
                <Input value={selectedModel} onChange={(e) => setSelectedModel(e.target.value)} placeholder="e.g. meta/llama-3.1-70b-instruct" />
                <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                  Enter the exact model ID shown by your provider. NVIDIA NIM, OpenRouter, Groq, Together AI, DeepSeek and compatible APIs are supported.
                </p>
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                Preferred model
              </label>
              <Select
                aria-label="Preferred AI model"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
              >
                {providerMeta.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} - {m.description}
                  </option>
                ))}
              </Select>
            </div>
          )}

          {/* API Key Input */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                {providerMeta.name} API key
              </label>
              {aiSettings?.hasCustomKey && aiSettings.provider === provider && aiSettings.keyHint && (
                <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                  Saved: {aiSettings.keyHint}
                </span>
              )}
            </div>
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={
                aiSettings?.hasCustomKey && aiSettings.provider === provider
                  ? 'Enter a new key to replace the saved key'
                  : `Paste your ${providerMeta.name} API key (${providerMeta.keyPrefixHint})`
              }
              value={apiKeyInput}
              onChange={(e) => {
                setApiKeyInput(e.target.value);
                if (e.target.value.trim()) setUseWorkspaceKey(false);
              }}
            />

            {/* Optional workspace Gemini key toggle if present on server */}
            {provider === 'gemini' && aiSettings?.workspaceKeyAvailable && (
              <label className="mt-2.5 flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={useWorkspaceKey}
                  onChange={(e) => {
                    setUseWorkspaceKey(e.target.checked);
                    if (e.target.checked) setApiKeyInput('');
                  }}
                  className="rounded border-neutral-300 text-violet-600 focus:ring-violet-500"
                />
                <span>Use server-configured Gemini environment key instead of a personal key</span>
              </label>
            )}
          </div>

          {/* Encryption secret transparency notice */}
          {aiSettings && !aiSettings.encryptionConfigured && (
            <div className="flex items-start gap-2 text-xs text-neutral-600 dark:text-neutral-400 bg-neutral-50 dark:bg-[#161820] border border-neutral-200/80 dark:border-[#23262F] rounded-lg px-3 py-2.5 leading-relaxed">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-neutral-500" />
              <span>
                Keys are encrypted with AES-256-GCM. To keep saved personal keys decryptable across server restarts, set{' '}
                <code className="font-mono text-[11px]">ENCRYPTION_SECRET</code> in your backend Secrets panel.
              </span>
            </div>
          )}

          {/* Test Connection Output */}
          {testResult && (
            <div
              className={`flex items-start gap-2 text-xs rounded-lg px-3 py-2.5 border ${
                testResult.ok
                  ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-900/60'
                  : 'bg-red-50 text-red-900 border-red-200 dark:bg-red-950/40 dark:text-red-200 dark:border-red-900/60'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>
                {testResult.message}
                {testResult.ok && testResult.latencyMs > 0 && (
                  <span className="font-mono tabular-nums ml-1.5 opacity-75">
                    ({testResult.latencyMs}ms)
                  </span>
                )}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleTestAI()}
                disabled={testingAI || !selectedModel.trim()}
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>{testingAI ? 'Testing…' : 'Test connection'}</span>
              </Button>
              {(aiSettings?.hasCustomKey || aiSettings?.useWorkspaceKey) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void handleRemoveKey()}
                  disabled={savingAI}
                  className="text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  Remove key
                </Button>
              )}
            </div>

            <Button type="submit" variant="primary" size="sm" disabled={savingAI}>
              {savingAI ? 'Saving…' : 'Save AI settings'}
            </Button>
          </div>
        </form>


        {aiTab === 'usage' && (
          <div className="p-5 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">API usage</h3>
                <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">Your recorded AI requests over the last 30 days.</p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setUsageRefreshKey((value) => value + 1)} disabled={loadingUsage}>
                <RefreshCw className={`w-3.5 h-3.5 ${loadingUsage ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
            </div>

            {loadingUsage && !aiUsage ? (
              <div className="py-10 text-center text-xs text-neutral-500">Loading usage…</div>
            ) : usageError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">{usageError}</div>
            ) : aiUsage ? (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { label: 'Total requests', value: aiUsage.totalRequests },
                    { label: 'Successful', value: aiUsage.successfulRequests },
                    { label: 'Failed', value: aiUsage.failedRequests },
                    { label: 'Success rate', value: `${aiUsage.successRate}%` },
                  ].map((metric) => (
                    <div key={metric.label} className="rounded-xl border border-neutral-200/80 bg-neutral-50/70 p-3 dark:border-[#252A37] dark:bg-[#0E1017]">
                      <div className="text-[11px] text-neutral-500 dark:text-neutral-400">{metric.label}</div>
                      <div className="mt-1 text-xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{metric.value}</div>
                    </div>
                  ))}
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">By provider</h4>
                  {aiUsage.byProvider.length ? (
                    <div className="space-y-2">
                      {aiUsage.byProvider.map((item) => (
                        <div key={item.provider} className="rounded-xl border border-neutral-200/80 px-3.5 py-3 dark:border-[#252A37]">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-xs font-medium capitalize text-neutral-900 dark:text-neutral-100">{item.provider === 'other' ? 'Other provider' : item.provider === 'gemini' ? 'Google Gemini' : 'OpenAI'}</span>
                            <span className="font-mono text-xs tabular-nums text-neutral-700 dark:text-neutral-300">{item.requests} requests</span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px]">
                            <span className="text-emerald-600 dark:text-emerald-400">{item.successes} successful</span>
                            <span className="text-red-600 dark:text-red-400">{item.failures} failed</span>
                            <span className="text-neutral-500 dark:text-neutral-400">Last used: {item.lastUsed ? new Date(item.lastUsed).toLocaleString() : '—'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-neutral-300 px-4 py-6 text-center text-xs text-neutral-500 dark:border-[#343948] dark:text-neutral-400">No API requests recorded yet. Usage will appear here as Folio uses your connected provider.</div>
                  )}
                </div>

                {aiUsage.byModel.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">By model</h4>
                    <div className="overflow-hidden rounded-xl border border-neutral-200/80 dark:border-[#252A37]">
                      {aiUsage.byModel.map((item) => (
                        <div key={`${item.provider}-${item.model}`} className="flex items-center justify-between gap-3 border-b border-neutral-200/70 px-3.5 py-3 last:border-0 dark:border-[#252A37]">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">{item.model}</div>
                            <div className="mt-0.5 text-[11px] capitalize text-neutral-500 dark:text-neutral-400">{item.provider === 'other' ? 'Other provider' : item.provider}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-xs tabular-nums text-neutral-800 dark:text-neutral-200">{item.requests} calls</div>
                            <div className="text-[10px] text-neutral-500">{item.successes} ok · {item.failures} failed</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="mb-2 text-xs font-semibold text-neutral-800 dark:text-neutral-200">Recent activity</h4>
                  {aiUsage.recent.length ? (
                    <div className="space-y-1.5">
                      {aiUsage.recent.slice(0, 12).map((event) => (
                        <div key={event.id} className="flex items-center justify-between gap-3 rounded-lg bg-neutral-50 px-3 py-2.5 dark:bg-[#0E1017]">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-neutral-800 dark:text-neutral-200">{event.action === 'metadata' ? 'Smart categorization' : event.action === 'discover' ? 'AI Discover' : event.action === 'embedding' ? 'Semantic embedding' : 'Connection test'}</div>
                            <div className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">{event.model} · {new Date(event.createdAt).toLocaleString()}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <span className={`text-[10px] font-medium ${event.status === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{event.status === 'success' ? 'Success' : 'Failed'}</span>
                            <div className="font-mono text-[10px] text-neutral-500">{event.durationMs} ms</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-lg bg-neutral-50 px-3 py-4 text-center text-xs text-neutral-500 dark:bg-[#0E1017]">No recent API activity.</p>
                  )}
                </div>
                <p className="text-[10px] leading-relaxed text-neutral-500 dark:text-neutral-400">Folio records request counts, success/failure and response time. It does not store prompts or API responses, and does not estimate token usage or provider billing. Check your provider dashboard for exact credits and costs.</p>
              </>
            ) : (
              <div className="py-8 text-center text-xs text-neutral-500">Usage data is not available yet.</div>
            )}
          </div>
        )}

        {/* Semantic Embedding Index Status */}
        {aiSettings?.configured && aiTab === 'keys' && (
          <div className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-50/70 dark:bg-[#101218]">
            <div className="text-xs text-neutral-600 dark:text-neutral-400">
              <span className="font-medium text-neutral-800 dark:text-neutral-200">
                Semantic vector index:
              </span>{' '}
              <span className="font-mono tabular-nums">
                {aiSettings.indexedCount} / {aiSettings.totalResourceCount}
              </span>{' '}
              resources indexed with pgvector
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleReindex()}
              disabled={reindexing || aiSettings.totalResourceCount === 0}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reindexing ? 'animate-spin' : ''}`} />
              <span>{reindexing ? 'Indexing…' : 'Re-index library'}</span>
            </Button>
          </div>
        )}
      </section>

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
