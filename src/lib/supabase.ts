import { createBrowserClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseResolvedConfig {
  url: string;
  publishableKey: string;
  appUrl: string | null;
  source: 'build-env' | 'runtime-api';
}

interface PublicConfigResponse {
  supabaseUrl?: string;
  supabasePublishableKey?: string;
  appUrl?: string;
  configured?: boolean;
}

const COOKIE_FALLBACK_STORAGE_KEY = 'folio_ssr_cookie_mirror_v1';

let configPromise: Promise<SupabaseResolvedConfig> | null = null;
let cachedConfig: SupabaseResolvedConfig | null = null;
let cachedClient: SupabaseClient | null = null;
let cachedStorageMode: 'cookie' | 'cookie+fallback' = 'cookie';

const memoryCookieMirror = new Map<string, string>();

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function isValidSupabaseUrl(raw: string): boolean {
  if (!isValidHttpUrl(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.hostname !== 'your-project-ref.supabase.co';
  } catch {
    return false;
  }
}

function isValidPublishableKey(raw: string): boolean {
  if (!raw || raw.length < 16) return false;
  if (raw === 'sb_publishable_your_key_here') return false;
  return true;
}

function readBuildTimeConfig(): SupabaseResolvedConfig | null {
  const env = import.meta.env as Record<string, string | undefined>;
  const url = (env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const publishableKey = (
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const appUrlRaw = (env.NEXT_PUBLIC_APP_URL || env.VITE_APP_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const appUrl = isValidHttpUrl(appUrlRaw) ? appUrlRaw : null;
  if (isValidSupabaseUrl(url) && isValidPublishableKey(publishableKey)) {
    return { url, publishableKey, appUrl, source: 'build-env' };
  }
  return null;
}

/**
 * Resolves and validates Supabase public environment configuration from either
 * build-time NEXT_PUBLIC_* variables or the runtime /api/public-config endpoint.
 */
export async function resolveSupabaseConfig(): Promise<SupabaseResolvedConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  const buildCfg = readBuildTimeConfig();
  if (buildCfg) {
    cachedConfig = buildCfg;
    return buildCfg;
  }

  if (!configPromise) {
    configPromise = (async () => {
      const res = await fetch('/api/public-config', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) {
        throw new Error(`Could not load Supabase configuration from server (HTTP ${res.status}).`);
      }
      const data = (await res.json()) as PublicConfigResponse;
      const url = data.supabaseUrl?.trim().replace(/\/+$/, '') || '';
      const publishableKey = data.supabasePublishableKey?.trim() || '';
      const appUrlRaw = data.appUrl?.trim().replace(/\/+$/, '') || '';
      const appUrl = isValidHttpUrl(appUrlRaw) ? appUrlRaw : null;

      if (!url || !publishableKey) {
        throw new Error(
          'Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) are not configured on the server.'
        );
      }
      if (!isValidSupabaseUrl(url)) {
        throw new Error('NEXT_PUBLIC_SUPABASE_URL is not a valid Supabase project URL.');
      }
      if (!isValidPublishableKey(publishableKey)) {
        throw new Error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY appears invalid or still uses a placeholder.');
      }

      cachedConfig = { url, publishableKey, appUrl, source: 'runtime-api' };
      return cachedConfig;
    })().catch((err) => {
      configPromise = null;
      throw err;
    });
  }

  return configPromise;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getBrowserAuthStorageMode(): 'cookie' | 'cookie+fallback' {
  return cachedStorageMode;
}

function readMirrorStore(): Record<string, string> {
  const merged: Record<string, string> = {};
  try {
    const raw = window.localStorage.getItem(COOKIE_FALLBACK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          if (typeof v === 'string') merged[k] = v;
        }
      }
    }
  } catch {
    // localStorage blocked; fall back to in-memory mirror
  }
  for (const [k, v] of memoryCookieMirror.entries()) {
    merged[k] = v;
  }
  return merged;
}

function writeMirrorEntry(name: string, value: string, remove: boolean): void {
  if (remove) {
    memoryCookieMirror.delete(name);
  } else {
    memoryCookieMirror.set(name, value);
  }
  try {
    const current = readMirrorStore();
    if (remove) {
      delete current[name];
    } else {
      current[name] = value;
    }
    if (Object.keys(current).length === 0) {
      window.localStorage.removeItem(COOKIE_FALLBACK_STORAGE_KEY);
    } else {
      window.localStorage.setItem(COOKIE_FALLBACK_STORAGE_KEY, JSON.stringify(current));
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function clearFallbackAuthMirror(): void {
  memoryCookieMirror.clear();
  try {
    window.localStorage.removeItem(COOKIE_FALLBACK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function probeDocumentCookieWritable(cookieOpts: {
  path: string;
  sameSite: 'none' | 'lax';
  secure: boolean;
  partitioned?: boolean;
}): boolean {
  if (typeof document === 'undefined') return false;
  const probeName = 'folio_cookie_probe';
  const probeVal = '1';
  try {
    document.cookie = serializeCookieHeader(probeName, probeVal, {
      ...cookieOpts,
      maxAge: 60,
    });
    const readable = parseCookieHeader(document.cookie).some(
      (c) => c.name === probeName && c.value === probeVal
    );
    document.cookie = serializeCookieHeader(probeName, '', {
      ...cookieOpts,
      maxAge: 0,
    });
    return readable;
  } catch {
    return false;
  }
}

/**
 * Creates the official @supabase/ssr browser client using consistent cookie options
 * that match the server-side createServerClient. If a cross-origin iframe blocks
 * third-party document.cookie writes (e.g. Edge Tracking Prevention / Safari ITP),
 * transparently mirrors @supabase/ssr cookie chunks so sessions persist reliably.
 */
function buildClient(config: SupabaseResolvedConfig): SupabaseClient {
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const inIframe = isRunningInIframe();

  const baseCookieOptions = {
    path: '/',
    sameSite: (isHttps && inIframe ? 'none' : 'lax') as 'none' | 'lax',
    secure: isHttps,
    ...(isHttps && inIframe ? { partitioned: true } : {}),
  };

  const cookiesWritable = probeDocumentCookieWritable(baseCookieOptions);
  cachedStorageMode = cookiesWritable && !inIframe ? 'cookie' : 'cookie+fallback';

  return createBrowserClient(config.url, config.publishableKey, {
    cookieOptions: baseCookieOptions,
    cookies: {
      getAll() {
        const docCookies =
          typeof document !== 'undefined'
            ? parseCookieHeader(document.cookie).map(({ name, value }) => ({
                name,
                value: value ?? '',
              }))
            : [];

        if (!inIframe && cookiesWritable && cachedStorageMode === 'cookie') {
          // On top-level same-site loads (e.g. Vercel), prefer native document.cookie when
          // an actual Supabase auth-token chunk is present so browser and server stay in sync.
          const hasNativeAuthToken = docCookies.some((c) => /^sb-[^=]+-auth-token/i.test(c.name));
          if (hasNativeAuthToken) {
            return docCookies;
          }
        }

        // Inside cross-origin iframes (e.g. AI Studio preview) or when cookies are restricted,
        // merge localStorage mirror + document.cookie so chunked JWT tokens survive page reload.
        const merged = new Map<string, string>();
        const mirror = readMirrorStore();
        for (const [name, value] of Object.entries(mirror)) {
          if (value) merged.set(name, value);
        }
        for (const { name, value } of docCookies) {
          if (value) merged.set(name, value);
        }
        return Array.from(merged.entries()).map(([name, value]) => ({ name, value }));
      },
      setAll(cookiesToSet) {
        for (const { name, value, options } of cookiesToSet) {
          const isRemoval = !value || options?.maxAge === 0;
          const mergedOptions = {
            ...options,
            path: '/',
            sameSite: baseCookieOptions.sameSite,
            secure: baseCookieOptions.secure,
            ...(baseCookieOptions.partitioned ? { partitioned: true } : {}),
          };
          if (typeof document !== 'undefined') {
            try {
              document.cookie = serializeCookieHeader(name, value, mergedOptions);
            } catch {
              // Fall back to mirror below
            }
          }
          // Verify whether the write stuck in document.cookie; mirror whenever blocked or inside iframe
          let stuckInDocumentCookie = false;
          if (!isRemoval && typeof document !== 'undefined') {
            stuckInDocumentCookie = parseCookieHeader(document.cookie).some(
              (c) => c.name === name && c.value === value
            );
          }
          if (isRemoval) {
            writeMirrorEntry(name, '', true);
          } else if (inIframe || !stuckInDocumentCookie || !cookiesWritable) {
            cachedStorageMode = 'cookie+fallback';
            writeMirrorEntry(name, value, false);
          }
        }
      },
    },
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: 'pkce',
    },
  });
}

/**
 * Returns the singleton SSR-compatible Supabase browser client.
 */
export async function getSupabaseClient(): Promise<SupabaseClient> {
  if (cachedClient) {
    return cachedClient;
  }
  const config = await resolveSupabaseConfig();
  cachedClient = buildClient(config);
  return cachedClient;
}

export function getCachedSupabaseClient(): SupabaseClient | null {
  if (cachedClient) return cachedClient;
  const buildCfg = readBuildTimeConfig();
  if (buildCfg) {
    cachedConfig = buildCfg;
    cachedClient = buildClient(buildCfg);
    return cachedClient;
  }
  return null;
}
