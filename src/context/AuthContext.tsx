import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { EmailOtpType, SupabaseClient, User } from '@supabase/supabase-js';
import {
  clearFallbackAuthMirror,
  getBrowserAuthStorageMode,
  getSupabaseClient,
  isRunningInIframe,
  resolveSupabaseConfig,
} from '../lib/supabase';
import { api } from '../lib/api';
import { clearOfflineSnapshot } from '../lib/offlineCache';
import { logSafeAuthDiagnostic, type AuthLogMethod } from '../shared/authDiagnosticsLog';
import type { ThemePreference, UserProfileDTO } from '../shared/types';

const AUTH_BOOT_TIMEOUT_MS = 15000;

function withAuthBootTimeout<T>(operation: Promise<T>, label: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    operation,
    new Promise<T>((_, reject) => {
      timeoutId = setTimeout(
        () =>
          reject(
            new Error(
              `Folio authentication startup timed out while ${label}. Please check your connection and retry.`
            )
          ),
        AUTH_BOOT_TIMEOUT_MS
      );
    }),
  ]).finally(() => {
    if (timeoutId) clearTimeout(timeoutId);
  });
}

export class AuthActionError extends Error {
  code: string;
  suggestedEmail?: string;

  constructor(message: string, code: string, suggestedEmail?: string) {
    super(message);
    this.name = 'AuthActionError';
    this.code = code;
    this.suggestedEmail = suggestedEmail;
  }
}

export interface LinkedIdentityInfo {
  id: string;
  provider: string;
  email: string | null;
  createdAt: string | null;
}

export interface AuthUser {
  id: string;
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailConfirmed: boolean;
  identities: LinkedIdentityInfo[];
  hasGoogleIdentity: boolean;
  hasPasswordIdentity: boolean;
}

export interface SupabaseAuthDiagnostics {
  checkedAt: string;
  envPopulated: boolean;
  envSource: 'build-env' | 'runtime-api' | 'missing';
  supabaseHost: string | null;
  clientInitialized: boolean;
  authReachable: boolean;
  googleProviderEnabled: boolean | null;
  emailProviderEnabled: boolean | null;
  redirectUrl: string;
  redirectUrlValid: boolean;
  issues: string[];
}

function toAuthUser(user: User | null): AuthUser | null {
  if (!user) return null;
  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const displayName =
    (typeof meta.full_name === 'string' && meta.full_name.trim()) ||
    (typeof meta.name === 'string' && meta.name.trim()) ||
    null;
  const rawIdentities = Array.isArray(user.identities) ? user.identities : [];
  const googleIdentity = rawIdentities.find((id) => id.provider === 'google');
  const googleIdentityData = (googleIdentity?.identity_data || {}) as Record<string, unknown>;
  const photoURL =
    (typeof meta.avatar_url === 'string' && meta.avatar_url.trim()) ||
    (typeof meta.picture === 'string' && meta.picture.trim()) ||
    (typeof googleIdentityData.avatar_url === 'string' && googleIdentityData.avatar_url.trim()) ||
    (typeof googleIdentityData.picture === 'string' && googleIdentityData.picture.trim()) ||
    null;

  const identities: LinkedIdentityInfo[] = rawIdentities.map((id) => {
    const idData = (id.identity_data || {}) as Record<string, unknown>;
    return {
      id: id.identity_id || id.id,
      provider: id.provider,
      email: typeof idData.email === 'string' ? idData.email : user.email ?? null,
      createdAt: id.created_at ?? null,
    };
  });

  const hasGoogleIdentity = identities.some((i) => i.provider === 'google');
  const hasPasswordIdentity =
    identities.some((i) => i.provider === 'email') || Boolean(meta.folio_has_password);

  return {
    id: user.id,
    uid: user.id,
    email: user.email ?? null,
    displayName,
    photoURL,
    emailConfirmed: Boolean(user.email_confirmed_at),
    identities,
    hasGoogleIdentity,
    hasPasswordIdentity,
  };
}

function generateHandshakeId(): string {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isEmbeddedInIframe(): boolean {
  return isRunningInIframe();
}

function authRequestHeaders(includeJson = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (isRunningInIframe()) {
    headers['X-Folio-Iframe'] = '1';
  }
  return headers;
}

function buildCanonicalAuthUrl(
  path: '/auth/callback' | '/auth/confirm',
  extraQuery?: string,
  fallbackAppUrl?: string | null
): { url: string; valid: boolean } {
  if (typeof window === 'undefined') {
    return { url: path, valid: false };
  }
  try {
    const windowOrigin = window.location.origin.replace(/\/+$/, '');
    const baseOrigin =
      windowOrigin && !windowOrigin.startsWith('null')
        ? windowOrigin
        : (fallbackAppUrl || '').replace(/\/+$/, '');
    const parsed = new URL(`${baseOrigin}${path}${extraQuery ? `?${extraQuery}` : ''}`);
    const valid =
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
    return { url: parsed.toString(), valid };
  } catch {
    return { url: '', valid: false };
  }
}

function mapFriendlyAuthMessage(raw: string): string {
  const lower = raw.toLowerCase();
  if (
    lower.includes('bad_oauth_state') ||
    lower.includes('oauth state') ||
    lower.includes('flow_state') ||
    lower.includes('flow state')
  ) {
    return `Google sign-in session state could not be verified (${raw}). Close any old sign-in tabs and click Continue with Google again.`;
  }
  if (
    lower.includes('unable to exchange external code') ||
    lower.includes('database error saving new user') ||
    lower.includes('google sign-in') ||
    lower.includes('oauth callback')
  ) {
    return raw;
  }
  if (lower.includes('code verifier') || lower.includes('pkce')) {
    return 'This link was opened in a different browser or device from where you started. Please sign in directly, or request a fresh verification email.';
  }
  if (
    lower.includes('otp_expired') ||
    lower.includes('email link') ||
    lower.includes('verification link') ||
    (lower.includes('expired') && !lower.includes('oauth') && !lower.includes('google') && !lower.includes('session'))
  ) {
    return 'This verification link has expired. Enter your email above and click Resend verification email to get a fresh link.';
  }
  if (lower.includes('already been used') || lower.includes('invalid_grant')) {
    return 'This link has already been used or is no longer valid. Try signing in or request a new link.';
  }
  if (lower.includes('identity_already_exists') || lower.includes('already linked')) {
    return 'This Google account is already connected to an existing Folio account.';
  }
  if (lower.includes('manual linking is disabled') || lower.includes('manual_linking_disabled')) {
    return 'Manual linking is disabled in Supabase Auth settings. Sign out and use Continue with Google with the same verified email to link automatically, or enable Manual Linking in Supabase Dashboard.';
  }
  if (lower.includes('same password') || lower.includes('different from the old password')) {
    return 'Please choose a password that is different from your current password.';
  }
  if (lower.includes('access_denied') || lower.includes('cancel')) {
    return 'Google sign-in was cancelled.';
  }
  if (lower.includes('fetch failed') || lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Could not connect to the authentication service. Please check your internet connection and try again.';
  }
  return raw;
}

function extractAuthParamsFromUrl(): {
  oauthError: string | null;
  oauthErrorCode: string | null;
  oauthSuggestedEmail: string | null;
  recovery: boolean;
  verified: boolean;
} {
  if (typeof window === 'undefined') {
    return {
      oauthError: null,
      oauthErrorCode: null,
      oauthSuggestedEmail: null,
      recovery: false,
      verified: false,
    };
  }
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));

  const authCode = searchParams.get('auth_code')?.trim() || null;
  const authEmail = searchParams.get('auth_email')?.trim() || null;
  const rawErrorCode =
    searchParams.get('error_code') || hashParams.get('error_code') || '';
  const rawErrorDesc =
    searchParams.get('auth_error') ||
    searchParams.get('error_description') ||
    searchParams.get('error') ||
    hashParams.get('error_description') ||
    hashParams.get('error');
  const rawError =
    rawErrorCode && rawErrorDesc && !rawErrorDesc.toLowerCase().includes(rawErrorCode.toLowerCase())
      ? `${rawErrorDesc} (${rawErrorCode})`
      : rawErrorDesc || rawErrorCode || null;

  const recovery = searchParams.get('recovery') === '1';
  const verified = searchParams.get('verified') === '1';

  let dirty = false;
  for (const key of [
    'auth_error',
    'auth_code',
    'auth_email',
    'error',
    'error_description',
    'error_code',
    'recovery',
    'verified',
  ]) {
    if (searchParams.has(key)) {
      searchParams.delete(key);
      dirty = true;
    }
  }

  if (dirty) {
    const cleanSearch = searchParams.toString();
    const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`;
    window.history.replaceState({}, '', cleanUrl);
  }

  return {
    oauthError: rawError ? mapFriendlyAuthMessage(rawError.replace(/\+/g, ' ').trim()) : null,
    oauthErrorCode: authCode || rawErrorCode || null,
    oauthSuggestedEmail: authEmail,
    recovery,
    verified,
  };
}

interface AuthContextValue {
  user: AuthUser | null;
  profile: UserProfileDTO | null;
  loading: boolean;
  configError: string | null;
  oauthError: string | null;
  oauthErrorCode: string | null;
  oauthSuggestedEmail: string | null;
  clearOAuthError: () => void;
  verifiedNotice: boolean;
  clearVerifiedNotice: () => void;
  diagnostics: SupabaseAuthDiagnostics | null;
  runAuthDiagnostics: () => Promise<SupabaseAuthDiagnostics>;
  isPasswordRecovery: boolean;
  theme: ThemePreference;
  resolvedTheme: 'light' | 'dark';
  setTheme: (next: ThemePreference) => void;
  refreshProfile: () => Promise<void>;
  refreshAuthUser: () => Promise<void>;
  signInWithGoogle: (intent?: 'signin' | 'signup') => Promise<void>;
  linkGoogleAccount: () => Promise<void>;
  setAccountPassword: (newPassword: string) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName: string
  ) => Promise<{ needsEmailConfirmation: boolean; alreadyRegistered: boolean }>;
  resendConfirmationEmail: (email: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  completePasswordRecovery: (newPassword: string) => Promise<void>;
  cancelPasswordRecovery: () => void;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function applyThemeToDom(pref: ThemePreference): 'light' | 'dark' {
  const prefersDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved: 'light' | 'dark' =
    pref === 'dark' || (pref === 'system' && prefersDark) ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  try {
    localStorage.setItem('folio_theme', pref);
  } catch {
    // ignore
  }
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'dark' ? '#12111F' : '#F8F9FB');
  }
  const metaStatusBar = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
  if (metaStatusBar) {
    metaStatusBar.setAttribute('content', resolved === 'dark' ? 'black-translucent' : 'default');
  }
  return resolved;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialUrlState = useRef(extractAuthParamsFromUrl());

  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfileDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [configError, setConfigError] = useState<string | null>(null);
  const [oauthError, setOAuthError] = useState<string | null>(initialUrlState.current.oauthError);
  const [oauthErrorCode, setOAuthErrorCode] = useState<string | null>(
    initialUrlState.current.oauthErrorCode
  );
  const [oauthSuggestedEmail, setOAuthSuggestedEmail] = useState<string | null>(
    initialUrlState.current.oauthSuggestedEmail
  );
  const [verifiedNotice, setVerifiedNotice] = useState<boolean>(initialUrlState.current.verified);
  const [diagnostics, setDiagnostics] = useState<SupabaseAuthDiagnostics | null>(null);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(
    initialUrlState.current.recovery
  );

  const supabaseRef = useRef<SupabaseClient | null>(null);
  const diagnosticsRef = useRef<SupabaseAuthDiagnostics | null>(null);

  const [theme, setThemeState] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem('folio_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'system';
  });
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>(() => applyThemeToDom(theme));

  useEffect(() => {
    setResolvedTheme(applyThemeToDom(theme));
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (theme === 'system') {
        setResolvedTheme(applyThemeToDom('system'));
      }
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [theme]);

  const profileFetchInFlightRef = useRef<Promise<void> | null>(null);

  const loadCloudProfile = useCallback(async () => {
    if (profileFetchInFlightRef.current) {
      return profileFetchInFlightRef.current;
    }
    const task = (async () => {
      try {
        const data = await api.getProfile();
        setProfile(data);
        if (data.themePreference) {
          setThemeState(data.themePreference);
        }
      } catch (error) {
        console.error('Could not fetch cloud profile:', error);
      } finally {
        profileFetchInFlightRef.current = null;
      }
    })();
    profileFetchInFlightRef.current = task;
    return task;
  }, []);

  const refreshAuthUser = useCallback(async () => {
    const supabase = supabaseRef.current ?? (await getSupabaseClient());
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      setUser(toAuthUser(data.user));
    }
  }, []);

  /**
   * Establishes a verified Supabase session on the browser client, confirms storage
   * persistence, updates React auth state immediately so the dashboard renders, and
   * emits safe structured diagnostic logs (zero tokens/passwords).
   */
  const activateClientSession = useCallback(
    async (
      supabase: SupabaseClient,
      accessToken: string,
      refreshToken: string,
      method: AuthLogMethod,
      authType?: string
    ): Promise<AuthUser> => {
      const { data: setSessData, error: sessErr } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      if (sessErr) {
        logSafeAuthDiagnostic({
          method,
          stage: 'client_set_session_failed',
          supabaseErrorCode: sessErr.code ?? 'session_error',
          supabaseErrorMessage: sessErr.message,
          hasSession: false,
          callbackCompleted: true,
          dashboardRecognizedUser: false,
          storageMode: getBrowserAuthStorageMode(),
        });
        throw new AuthActionError(mapFriendlyAuthMessage(sessErr.message), 'session_error');
      }

      // Confirm the session actually persisted in our browser cookie/fallback store
      const { data: storedData } = await supabase.auth.getSession();
      const persistedSession = Boolean(storedData.session?.access_token);

      // Fetch fresh user profile/identities using verified access token
      let resolvedUser = setSessData.user ?? setSessData.session?.user ?? null;
      const { data: freshData, error: freshErr } = await supabase.auth.getUser(accessToken);
      if (!freshErr && freshData.user) {
        resolvedUser = freshData.user;
      }

      const authUser = toAuthUser(resolvedUser);
      if (!authUser) {
        logSafeAuthDiagnostic({
          method,
          stage: 'client_user_resolution_failed',
          supabaseErrorCode: freshErr?.code ?? 'user_missing',
          supabaseErrorMessage: freshErr?.message ?? 'Session did not contain a verified user.',
          hasSession: persistedSession,
          callbackCompleted: true,
          dashboardRecognizedUser: false,
          storageMode: getBrowserAuthStorageMode(),
        });
        throw new AuthActionError(
          'Your session could not be activated in this browser. Please try signing in again.',
          'session_error'
        );
      }

      if (authType === 'recovery') {
        setIsPasswordRecovery(true);
      } else {
        setIsPasswordRecovery(false);
      }
      setOAuthError(null);
      setOAuthErrorCode(null);
      setOAuthSuggestedEmail(null);
      setUser(authUser);
      void loadCloudProfile();

      logSafeAuthDiagnostic({
        method,
        stage: 'client_session_activated',
        hasSession: persistedSession || Boolean(setSessData.session),
        callbackCompleted: true,
        dashboardRecognizedUser: true,
        redirectDestination: authType === 'recovery' ? '/?recovery=1' : '/',
        storageMode: getBrowserAuthStorageMode(),
      });

      return authUser;
    },
    [loadCloudProfile]
  );

  const refreshProfile = useCallback(async () => {
    if (!supabaseRef.current) return;
    const {
      data: { session },
    } = await supabaseRef.current.auth.getSession();
    if (!session?.user) {
      setProfile(null);
      return;
    }
    await loadCloudProfile();
  }, [loadCloudProfile]);

  const runAuthDiagnostics = useCallback(async (): Promise<SupabaseAuthDiagnostics> => {
    const redirect = buildCanonicalAuthUrl('/auth/callback');
    const report: SupabaseAuthDiagnostics = {
      checkedAt: new Date().toISOString(),
      envPopulated: false,
      envSource: 'missing',
      supabaseHost: null,
      clientInitialized: false,
      authReachable: false,
      googleProviderEnabled: null,
      emailProviderEnabled: null,
      redirectUrl: redirect.url,
      redirectUrlValid: redirect.valid,
      issues: [],
    };

    if (!redirect.valid) {
      report.issues.push('OAuth redirect URL could not be constructed from the current origin.');
    }

    try {
      const cfg = await resolveSupabaseConfig();
      report.envPopulated = true;
      report.envSource = cfg.source;
      report.supabaseHost = new URL(cfg.url).host;

      const resolvedRedirect = buildCanonicalAuthUrl('/auth/callback', undefined, cfg.appUrl);
      report.redirectUrl = resolvedRedirect.url;
      report.redirectUrlValid = resolvedRedirect.valid;

      const supabase = await getSupabaseClient();
      const { error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        report.issues.push(`Supabase session check returned an error: ${sessionErr.message}`);
      } else {
        report.clientInitialized = true;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const settingsRes = await fetch(`${cfg.url}/auth/v1/settings`, {
          headers: { apikey: cfg.publishableKey },
          signal: controller.signal,
        });
        if (settingsRes.ok) {
          report.authReachable = true;
          const settingsJson = (await settingsRes.json()) as {
            external?: Record<string, boolean>;
          };
          if (settingsJson.external) {
            report.googleProviderEnabled = Boolean(settingsJson.external.google);
            report.emailProviderEnabled = Boolean(settingsJson.external.email);
            if (!report.googleProviderEnabled) {
              report.issues.push(
                'Google OAuth provider is disabled in Supabase Dashboard (Authentication → Providers → Google).'
              );
            }
          }
        } else {
          report.issues.push(
            `Supabase Auth settings endpoint returned HTTP ${settingsRes.status}. Verify NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.`
          );
        }
      } catch {
        report.issues.push('Could not reach Supabase Auth endpoint to verify OAuth providers.');
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      report.issues.push(
        err instanceof Error ? err.message : 'Supabase environment variables are missing or invalid.'
      );
    }

    diagnosticsRef.current = report;
    setDiagnostics(report);

    const summary = {
      envPopulated: report.envPopulated,
      envSource: report.envSource,
      supabaseHost: report.supabaseHost,
      clientInitialized: report.clientInitialized,
      authReachable: report.authReachable,
      googleProviderEnabled: report.googleProviderEnabled,
      redirectUrl: report.redirectUrl,
      redirectUrlValid: report.redirectUrlValid,
      issueCount: report.issues.length,
    };
    if (report.issues.length > 0) {
      console.warn('[Folio Auth Diagnostics]', summary, report.issues);
    } else {
      console.info('[Folio Auth Diagnostics] OK', summary);
    }

    return report;
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    const init = async () => {
      try {
        const supabase = await withAuthBootTimeout(getSupabaseClient(), 'connecting to Supabase');
        if (!active) return;
        supabaseRef.current = supabase;
        setConfigError(null);

        let {
          data: { session },
        } = await withAuthBootTimeout(supabase.auth.getSession(), 'restoring your session');

        // Fallback: if token_hash arrived on '/' directly, verify via verifyOtp (cross-device safe)
        const urlParams = new URLSearchParams(window.location.search);
        const tokenHash = urlParams.get('token_hash')?.trim();
        const rawType = (urlParams.get('type') || 'email').trim().toLowerCase() as EmailOtpType;
        if (tokenHash && window.location.pathname !== '/auth/verify') {
          const res = await withAuthBootTimeout(supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: rawType,
          }), 'verifying your sign-in link');
          if (res.error && active) {
            logSafeAuthDiagnostic({
              method: 'email_verify',
              stage: 'root_verify_otp_failed',
              supabaseErrorCode: res.error.code ?? 'verify_otp_failed',
              supabaseErrorMessage: res.error.message,
              hasSession: false,
              callbackCompleted: false,
            });
            setOAuthError(mapFriendlyAuthMessage(res.error.message));
          } else if (res.data.session) {
            session = res.data.session;
            if (rawType === 'recovery') {
              setIsPasswordRecovery(true);
            } else {
              setVerifiedNotice(true);
            }
            logSafeAuthDiagnostic({
              method: 'email_verify',
              stage: 'root_verify_otp_succeeded',
              hasSession: true,
              callbackCompleted: true,
              dashboardRecognizedUser: true,
              redirectDestination: rawType === 'recovery' ? '/?recovery=1' : '/',
              storageMode: getBrowserAuthStorageMode(),
            });
          }
          urlParams.delete('token_hash');
          urlParams.delete('type');
          const cleanSearch = urlParams.toString();
          window.history.replaceState(
            {},
            '',
            `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}`
          );
        }

        // Fallback: if ?code= arrived directly on '/' (not yet exchanged server-side)
        const code = urlParams.get('code')?.trim();
        const recoveryType = urlParams.get('type') === 'recovery';
        if (code) {
          let exchangeErr: Error | null = null;
          if (!session) {
            const res = await withAuthBootTimeout(supabase.auth.exchangeCodeForSession(code), 'completing Google sign-in');
            exchangeErr = res.error;
            if (exchangeErr && active) {
              setOAuthError(mapFriendlyAuthMessage(exchangeErr.message));
            } else {
              session = res.data.session ?? (await withAuthBootTimeout(supabase.auth.getSession(), 'restoring your signed-in session')).data.session;
            }
          }
          urlParams.delete('code');
          urlParams.delete('type');
          const cleanSearch = urlParams.toString();
          window.history.replaceState(
            {},
            '',
            `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ''}${window.location.hash}`
          );
          if (recoveryType && !exchangeErr && session) {
            setIsPasswordRecovery(true);
          }
        }

        // SSR-to-browser session bridge: if browser cookie jar was empty on boot (e.g. after
        // server-side /auth/confirm or /auth/callback redirect or partitioned iframe reload),
        // check whether the server holds a verified Supabase SSR session and hydrate cleanly.
        if (!session) {
          try {
            const syncRes = await withAuthBootTimeout(fetch('/api/auth/session', {
              method: 'GET',
              headers: authRequestHeaders(false),
              cache: 'no-store',
              credentials: 'same-origin',
            }), 'checking the server session');
            if (syncRes.ok) {
              const syncData = (await syncRes.json().catch(() => ({}))) as {
                authenticated?: boolean;
                accessToken?: string;
                refreshToken?: string;
              };
              if (syncData.authenticated && syncData.accessToken && syncData.refreshToken) {
                const { data: hydrated } = await withAuthBootTimeout(supabase.auth.setSession({
                  access_token: syncData.accessToken,
                  refresh_token: syncData.refreshToken,
                }), 'restoring the server session');
                if (hydrated.session) {
                  session = hydrated.session;
                }
              }
            }
          } catch {
            // Non-fatal: continue with unauthenticated state
          }
        }

        if (!active) return;

        // Render immediately from the persisted session so startup never blocks on an
        // extra network round-trip, then verify & refresh user metadata in the background.
        const authUser: AuthUser | null = toAuthUser(session?.user ?? null);
        setUser(authUser);
        if (authUser) {
          void loadCloudProfile();
        } else {
          setProfile(null);
        }
        setLoading(false);

        if (session?.access_token) {
          const tokenToVerify = session.access_token;
          void supabase.auth
            .getUser(tokenToVerify)
            .then(async ({ data: freshUserData, error: freshErr }) => {
              if (!active) return;
              if (!freshErr && freshUserData.user) {
                setUser(toAuthUser(freshUserData.user));
              } else if (freshErr && freshErr.status === 401) {
                // Stale/revoked session token - clear cleanly so user sees sign-in instead of broken API calls
                await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
                clearFallbackAuthMirror();
                clearOfflineSnapshot();
                if (active) {
                  setUser(null);
                  setProfile(null);
                }
              }
            })
            .catch(() => {
              // Network offline or transient error - keep cached session usable offline
            });
        }

        logSafeAuthDiagnostic({
          method: 'session_boot',
          stage: authUser ? 'boot_authenticated' : 'boot_unauthenticated',
          hasSession: Boolean(session),
          callbackCompleted: true,
          dashboardRecognizedUser: Boolean(authUser),
          redirectDestination: authUser ? '/' : '/auth',
          storageMode: getBrowserAuthStorageMode(),
        });

        const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
          if (!active) return;
          if (event === 'INITIAL_SESSION') return;
          if (event === 'PASSWORD_RECOVERY') {
            setIsPasswordRecovery(true);
          }
          const nextUser = toAuthUser(nextSession?.user ?? null);
          setUser(nextUser);
          if (nextUser) {
            setOAuthError(null);
            if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
              void loadCloudProfile();
            }
          } else {
            setProfile(null);
            setIsPasswordRecovery(false);
          }
        });

        unsubscribe = () => sub.subscription.unsubscribe();
      } catch (err) {
        if (!active) return;
        setConfigError(
          err instanceof Error
            ? mapFriendlyAuthMessage(err.message)
            : 'Supabase authentication could not be initialized.'
        );
        setLoading(false);
      }
    };

    void init();

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [loadCloudProfile]);

  const setTheme = useCallback(
    (next: ThemePreference) => {
      setThemeState(next);
      setResolvedTheme(applyThemeToDom(next));
      if (user && navigator.onLine) {
        void api.updateProfile({ themePreference: next }).then(setProfile).catch(() => {});
      }
    },
    [user]
  );

  /**
   * Shared popup handshake waiter for server-initiated OAuth / linkIdentity flows inside iframes.
   */
  const awaitPopupHandshake = useCallback(
    async (
      popup: Window,
      handshakeId: string,
      cancelMessage: string
    ): Promise<void> => {
      const supabase = await getSupabaseClient();
      const closePopup = () => {
        if (!popup.closed) {
          try {
            popup.close();
          } catch {
            // ignore
          }
        }
      };

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let claiming = false;
        let closedAt: number | null = null;

        const finishSuccess = async (
          accessToken: string,
          refreshToken: string,
          authType?: string
        ) => {
          if (settled) return;
          settled = true;
          cleanup();
          closePopup();
          try {
            await activateClientSession(
              supabase,
              accessToken,
              refreshToken,
              'google_claim',
              authType
            );
            resolve();
          } catch (err) {
            reject(
              err instanceof AuthActionError
                ? err
                : new Error(
                    err instanceof Error
                      ? mapFriendlyAuthMessage(err.message)
                      : 'Failed to activate Google session.'
                  )
            );
          }
        };

        const finishError = (message: string, code = 'oauth_error', suggestedEmail?: string) => {
          if (settled) return;
          settled = true;
          cleanup();
          closePopup();
          reject(new AuthActionError(message, code, suggestedEmail));
        };

        const attemptClaim = async () => {
          if (settled || claiming) return;
          claiming = true;
          try {
            const res = await fetch('/api/auth/oauth/claim', {
              method: 'POST',
              headers: authRequestHeaders(true),
              credentials: 'same-origin',
              body: JSON.stringify({ handshakeId }),
            });
            const data = (await res.json().catch(() => ({}))) as {
              status?: string;
              accessToken?: string;
              refreshToken?: string;
              authType?: string;
              error?: string;
              errorCode?: string;
              suggestedEmail?: string;
            };

            if (data.status === 'ok' && data.accessToken && data.refreshToken) {
              await finishSuccess(data.accessToken, data.refreshToken, data.authType);
              return;
            }
            if (data.status === 'error') {
              finishError(
                data.error || 'Google authentication could not be completed.',
                data.errorCode || 'oauth_error',
                data.suggestedEmail
              );
              return;
            }
            if (data.status === 'expired' || res.status === 404) {
              if (closedAt !== null) {
                finishError(cancelMessage, 'oauth_cancelled');
              }
            }
          } catch {
            // Keep waiting until timeout or popup close
          } finally {
            claiming = false;
          }
        };

        const onMessage = (event: MessageEvent) => {
          if (event.origin !== window.location.origin) return;
          const msg = event.data as { type?: string; handshakeId?: string } | undefined;
          if (msg?.type === 'FOLIO_OAUTH_HANDSHAKE' && msg.handshakeId === handshakeId) {
            void attemptClaim();
          }
        };

        let broadcastChannel: BroadcastChannel | null = null;
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            broadcastChannel = new BroadcastChannel('folio_oauth_channel');
            broadcastChannel.onmessage = (event: MessageEvent) => {
              const msg = event.data as { type?: string; handshakeId?: string } | undefined;
              if (msg?.type === 'FOLIO_OAUTH_HANDSHAKE' && msg.handshakeId === handshakeId) {
                void attemptClaim();
              }
            };
          }
        } catch {
          broadcastChannel = null;
        }

        const pollTimer = setInterval(() => {
          if (settled) return;
          void attemptClaim();
          if (popup.closed) {
            if (closedAt === null) {
              closedAt = Date.now();
            } else if (Date.now() - closedAt > 2500 && !claiming) {
              finishError(cancelMessage, 'oauth_cancelled');
            }
          }
        }, 700);

        const timeoutTimer = setTimeout(() => {
          finishError('Google authentication timed out. Please try again.', 'oauth_timeout');
        }, 180_000);

        const cleanup = () => {
          window.removeEventListener('message', onMessage);
          if (broadcastChannel) {
            try {
              broadcastChannel.close();
            } catch {
              // ignore
            }
          }
          clearInterval(pollTimer);
          clearTimeout(timeoutTimer);
        };

        window.addEventListener('message', onMessage);
      });
    },
    [activateClientSession]
  );

  const signInWithGoogle = useCallback(
    async (intent: 'signin' | 'signup' = 'signin') => {
      setOAuthError(null);
      setOAuthErrorCode(null);
      setOAuthSuggestedEmail(null);

      const inIframe = isEmbeddedInIframe();
      let popup: Window | null = null;
      const handshakeId = inIframe ? generateHandshakeId() : '';
      const intentParam = intent === 'signup' ? 'signup' : 'signin';

      if (inIframe) {
        const width = 520;
        const height = 680;
        const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
        const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
        // Open about:blank synchronously inside the user gesture, then navigate directly to the
        // external OAuth provider URL so iframe-only preview containers are never loaded in a popup.
        popup = window.open(
          'about:blank',
          'folio_google_oauth',
          `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes`
        );
        if (!popup) {
          throw new Error(
            'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.'
          );
        }
        try {
          popup.document.title = 'Sign in with Google…';
          popup.document.body.style.margin = '0';
          popup.document.body.style.background = '#0B0C0F';
          const el = popup.document.createElement('div');
          el.style.cssText =
            'font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#E5E7EB;font-size:14px;';
          el.textContent = 'Connecting to Google…';
          popup.document.body.replaceChildren(el);
        } catch {
          // ignore
        }
      }

      const closePopup = () => {
        if (popup && !popup.closed) {
          try {
            popup.close();
          } catch {
            // ignore
          }
        }
      };

      try {
        if (!inIframe) {
          window.location.assign(`/auth/google?intent=${intentParam}`);
          await new Promise((resolve) => setTimeout(resolve, 4000));
          return;
        }

        const urlRes = await fetch('/api/auth/google/url', {
          method: 'POST',
          headers: authRequestHeaders(true),
          credentials: 'same-origin',
          body: JSON.stringify({
            intent: intentParam,
            handshakeId,
          }),
        });
        const urlPayload = (await urlRes.json().catch(() => ({}))) as {
          ok?: boolean;
          authUrl?: string;
          error?: string;
          code?: string;
        };
        if (!urlRes.ok || !urlPayload.ok || !urlPayload.authUrl) {
          throw new AuthActionError(
            urlPayload.error || 'Could not start Google sign-in. Please try again.',
            urlPayload.code || 'oauth_start_failed'
          );
        }

        popup!.location.replace(urlPayload.authUrl);

        // Start listening/polling immediately so instant Google account selections never race
        await awaitPopupHandshake(
          popup!,
          handshakeId,
          intentParam === 'signup' ? 'Google sign-up was cancelled.' : 'Google sign-in was cancelled.'
        );
      } catch (err) {
        closePopup();
        throw err;
      }
    },
    [awaitPopupHandshake]
  );

  /**
   * Explicitly links Google to an already-authenticated, verified Folio account
   * using Supabase's official linkIdentity flow (preserving auth.users.id and all library data).
   */
  const linkGoogleAccount = useCallback(async () => {
    if (!user) {
      throw new Error('You must be signed in to connect Google.');
    }
    if (!user.emailConfirmed) {
      throw new Error('Verify your email address before connecting Google.');
    }
    if (user.hasGoogleIdentity) {
      throw new Error('Google is already connected to your Folio account.');
    }

    const inIframe = isEmbeddedInIframe();
    let popup: Window | null = null;
    const handshakeId = inIframe ? generateHandshakeId() : '';

    if (inIframe) {
      const width = 520;
      const height = 680;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
      popup = window.open(
        'about:blank',
        'folio_google_link',
        `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no,resizable=yes,scrollbars=yes`
      );
      if (!popup) {
        throw new Error(
          'Your browser blocked the Google popup. Please allow popups for this site and try again.'
        );
      }
      try {
        popup.document.title = 'Connect Google…';
        popup.document.body.style.margin = '0';
        popup.document.body.style.background = '#0B0C0F';
        const el = popup.document.createElement('div');
        el.style.cssText =
          'font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#E5E7EB;font-size:14px;';
        el.textContent = 'Connecting your Google account…';
        popup.document.body.replaceChildren(el);
      } catch {
        // ignore
      }
    }

    const closePopup = () => {
      if (popup && !popup.closed) {
        try {
          popup.close();
        } catch {
          // ignore
        }
      }
    };

    try {
      const supabase = await getSupabaseClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token || !session.refresh_token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      const res = await fetch('/api/auth/link/google', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        credentials: 'same-origin',
        body: JSON.stringify({
          refreshToken: session.refresh_token,
          ...(handshakeId ? { handshakeId } : {}),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        linkUrl?: string;
        error?: string;
      };

      if (!res.ok || !payload.linkUrl) {
        throw new Error(payload.error || 'Could not start Google account linking.');
      }

      if (!inIframe) {
        window.location.assign(payload.linkUrl);
        await new Promise((resolve) => setTimeout(resolve, 4000));
        return;
      }

      popup!.location.replace(payload.linkUrl);
      await awaitPopupHandshake(popup!, handshakeId, 'Google account connection was cancelled.');
    } catch (err) {
      closePopup();
      throw err;
    }
  }, [user, awaitPopupHandshake]);

  /**
   * Adds or updates an email/password login credential on the currently authenticated
   * verified account (e.g. a user who originally registered with Google).
   * Never creates a duplicate account or touches existing resources.
   */
  const setAccountPassword = useCallback(
    async (newPassword: string) => {
      if (!user) {
        throw new Error('You must be signed in to manage your password.');
      }
      if (!user.emailConfirmed) {
        throw new Error('Verify your email address before setting a password.');
      }
      if (newPassword.length < 6) {
        throw new Error('Password must be at least 6 characters long.');
      }

      const supabase = await getSupabaseClient();
      const { data, error } = await supabase.auth.updateUser({
        password: newPassword,
        data: { folio_has_password: true },
      });

      if (error) {
        throw new Error(mapFriendlyAuthMessage(error.message));
      }

      if (data.user) {
        setUser(toAuthUser(data.user));
      } else {
        await refreshAuthUser();
      }
    },
    [user, refreshAuthUser]
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      setOAuthError(null);
      setOAuthErrorCode(null);
      setOAuthSuggestedEmail(null);

      const trimmedEmail = email.trim();
      if (!trimmedEmail) {
        throw new AuthActionError('Please enter your email address.', 'validation_error');
      }
      if (!password) {
        throw new AuthActionError('Please enter your password.', 'validation_error');
      }

      const supabase = await getSupabaseClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (error || !data.session) {
        const rawMsg = (error?.message || '').toLowerCase();
        const rawCode = (error?.code || '').toLowerCase();

        logSafeAuthDiagnostic({
          method: 'email_signin',
          stage: 'client_password_signin_rejected',
          supabaseErrorCode: error?.code ?? 'signin_failed',
          supabaseErrorMessage: error?.message ?? 'No session returned from signInWithPassword.',
          hasSession: false,
          callbackCompleted: false,
          dashboardRecognizedUser: false,
          storageMode: getBrowserAuthStorageMode(),
        });

        if (rawCode === 'email_not_confirmed' || rawMsg.includes('email not confirmed')) {
          throw new AuthActionError(
            'Your email address is not verified yet. Please check your inbox and click the confirmation link before signing in.',
            'email_not_confirmed'
          );
        }

        if (
          rawCode === 'over_request_rate_limit' ||
          rawMsg.includes('rate limit') ||
          rawMsg.includes('too many requests')
        ) {
          throw new AuthActionError(
            'Too many sign-in attempts. Please wait a moment before trying again.',
            'rate_limited'
          );
        }

        if (
          rawMsg.includes('fetch failed') ||
          rawMsg.includes('failed to fetch') ||
          rawMsg.includes('network')
        ) {
          throw new AuthActionError(
            'Could not reach the authentication service. Please check your connection and try again.',
            'network'
          );
        }

        if (
          rawCode === 'invalid_credentials' ||
          rawMsg.includes('invalid login credentials') ||
          rawMsg.includes('invalid_credentials')
        ) {
          try {
            const { data: exists, error: rpcErr } = await supabase.rpc('check_account_exists', {
              p_email: trimmedEmail.toLowerCase(),
            });
            if (!rpcErr && exists === false) {
              throw new AuthActionError(
                'Account not found. Please create an account first.',
                'account_not_found'
              );
            }
          } catch (rpcCheckErr) {
            if (rpcCheckErr instanceof AuthActionError) {
              throw rpcCheckErr;
            }
            // RPC unavailable — fall through cleanly to invalid credentials message
          }

          throw new AuthActionError(
            'Incorrect email or password. Please try again.',
            'invalid_password'
          );
        }

        throw new AuthActionError(
          error?.message ? mapFriendlyAuthMessage(error.message) : 'Sign in failed. Please try again.',
          error?.code || 'signin_failed'
        );
      }

      // Confirm session persistence and hydrate React auth state cleanly
      const { data: storedData } = await supabase.auth.getSession();
      const persistedSession = Boolean(storedData.session?.access_token);

      let resolvedUser = data.user ?? data.session.user ?? null;
      const { data: freshData, error: freshErr } = await supabase.auth.getUser(
        data.session.access_token
      );
      if (!freshErr && freshData.user) {
        resolvedUser = freshData.user;
      }

      const authUser = toAuthUser(resolvedUser);
      if (!authUser) {
        throw new AuthActionError(
          'Your session could not be activated in this browser. Please try signing in again.',
          'session_error'
        );
      }

      setIsPasswordRecovery(false);
      setOAuthError(null);
      setOAuthErrorCode(null);
      setOAuthSuggestedEmail(null);
      setUser(authUser);
      void loadCloudProfile();

      logSafeAuthDiagnostic({
        method: 'email_signin',
        stage: 'client_session_activated',
        hasSession: persistedSession || Boolean(data.session),
        callbackCompleted: true,
        dashboardRecognizedUser: true,
        redirectDestination: '/',
        storageMode: getBrowserAuthStorageMode(),
      });
    },
    [loadCloudProfile]
  );

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName: string) => {
      setOAuthError(null);
      setOAuthErrorCode(null);
      setOAuthSuggestedEmail(null);

      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: authRequestHeaders(true),
        credentials: 'same-origin',
        body: JSON.stringify({
          email: email.trim(),
          password,
          displayName: displayName.trim(),
        }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
        needsEmailConfirmation?: boolean;
        alreadyRegistered?: boolean;
        accessToken?: string;
        refreshToken?: string;
      };

      if (!res.ok || !payload.ok) {
        logSafeAuthDiagnostic({
          method: 'email_signup',
          stage: 'client_signup_failed',
          supabaseErrorCode: payload.code ?? `http_${res.status}`,
          supabaseErrorMessage: payload.error ?? 'Could not create account.',
          hasSession: false,
          callbackCompleted: false,
        });
        throw new AuthActionError(
          payload.error || 'Could not create your account. Please try again.',
          payload.code || 'signup_error'
        );
      }

      if (payload.accessToken && payload.refreshToken) {
        const supabase = await getSupabaseClient();
        await activateClientSession(
          supabase,
          payload.accessToken,
          payload.refreshToken,
          'email_signup'
        );
      }

      return {
        needsEmailConfirmation: Boolean(payload.needsEmailConfirmation),
        alreadyRegistered: Boolean(payload.alreadyRegistered),
      };
    },
    [activateClientSession]
  );

  const resendConfirmationEmail = useCallback(async (email: string) => {
    setOAuthError(null);
    const res = await fetch('/api/auth/resend-confirmation', {
      method: 'POST',
      headers: authRequestHeaders(true),
      credentials: 'same-origin',
      body: JSON.stringify({ email: email.trim() }),
    });
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || 'Could not resend verification email. Please try again.');
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    setOAuthError(null);
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: authRequestHeaders(true),
      credentials: 'same-origin',
      body: JSON.stringify({ email: email.trim() }),
    });
    const payload = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !payload.ok) {
      throw new Error(payload.error || 'Could not send password reset email. Please try again.');
    }
  }, []);

  const completePasswordRecovery = useCallback(async (newPassword: string) => {
    const supabase = await getSupabaseClient();
    const { data, error } = await supabase.auth.updateUser({
      password: newPassword,
      data: { folio_has_password: true },
    });
    if (error) throw error;
    if (data.user) {
      setUser(toAuthUser(data.user));
    }
    setIsPasswordRecovery(false);
  }, []);

  const cancelPasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
  }, []);

  const clearOAuthError = useCallback(() => {
    setOAuthError(null);
    setOAuthErrorCode(null);
    setOAuthSuggestedEmail(null);
  }, []);

  const clearVerifiedNotice = useCallback(() => {
    setVerifiedNotice(false);
  }, []);

  const logout = useCallback(async () => {
    const uid = user?.uid;
    clearOfflineSnapshot(uid);
    const supabase = await getSupabaseClient();
    await supabase.auth.signOut().catch(() => {});
    clearFallbackAuthMirror();
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: authRequestHeaders(false),
      credentials: 'same-origin',
    }).catch(() => {});
    setProfile(null);
    setUser(null);
    setIsPasswordRecovery(false);
    logSafeAuthDiagnostic({
      method: 'logout',
      stage: 'client_logout_complete',
      hasSession: false,
      callbackCompleted: true,
      dashboardRecognizedUser: false,
      redirectDestination: '/auth',
      storageMode: getBrowserAuthStorageMode(),
    });
  }, [user?.uid]);

  const deleteAccount = useCallback(async () => {
    if (!user) return;
    await api.deleteAccount();
    clearOfflineSnapshot(user.uid);
    const supabase = await getSupabaseClient();
    await supabase.auth.signOut().catch(() => {});
    clearFallbackAuthMirror();
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: authRequestHeaders(false),
      credentials: 'same-origin',
    }).catch(() => {});
    setProfile(null);
    setUser(null);
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        configError,
        oauthError,
        oauthErrorCode,
        oauthSuggestedEmail,
        clearOAuthError,
        verifiedNotice,
        clearVerifiedNotice,
        diagnostics,
        runAuthDiagnostics,
        isPasswordRecovery,
        theme,
        resolvedTheme,
        setTheme,
        refreshProfile,
        refreshAuthUser,
        signInWithGoogle,
        linkGoogleAccount,
        setAccountPassword,
        signInWithEmail,
        signUpWithEmail,
        resendConfirmationEmail,
        sendPasswordReset,
        completePasswordRecovery,
        cancelPasswordRecovery,
        logout,
        deleteAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
