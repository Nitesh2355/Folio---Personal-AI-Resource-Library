import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { NextFunction, Request, Response } from 'express';

export interface SupabaseEnvConfig {
  url: string;
  publishableKey: string;
}

export function getSupabaseEnv(): SupabaseEnvConfig | null {
  const rawUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.VITE_SUPABASE_URL ??
    '';
  const rawKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    process.env.VITE_SUPABASE_ANON_KEY ??
    '';
  const url = rawUrl.trim().replace(/\/+$/, '');
  const publishableKey = rawKey.trim();
  if (!url || !publishableKey) return null;
  if (!/^https?:\/\//i.test(url)) return null;
  if (url.includes('your-project-ref.supabase.co')) return null;
  if (publishableKey === 'sb_publishable_your_key_here' || publishableKey.length < 16) return null;
  return { url, publishableKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseEnv() !== null;
}

export function requireSupabaseEnv(): SupabaseEnvConfig {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (or VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY).'
    );
  }
  return env;
}

export function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  if (forwardedProto.split(',')[0]?.trim() === 'https') return true;
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl && appUrl.startsWith('https://')) {
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').toLowerCase();
    try {
      if (host && new URL(appUrl).host.toLowerCase() === host) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

function parseValidOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\/+$/, '');
  if (!cleaned || cleaned === 'MY_APP_URL') return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Returns the set of allowed application origins derived from APP_URL,
 * optional ALLOWED_REDIRECT_ORIGINS, and the current request host (when valid).
 * Never hardcodes localhost in production.
 */
export function getAllowedAppOrigins(req?: Request): Set<string> {
  const origins = new Set<string>();

  const envAppOrigin = parseValidOrigin(process.env.APP_URL);
  if (envAppOrigin) origins.add(envAppOrigin);

  const extra = process.env.ALLOWED_REDIRECT_ORIGINS?.split(',') ?? [];
  for (const candidate of extra) {
    const valid = parseValidOrigin(candidate);
    if (valid) origins.add(valid);
  }

  if (req) {
    const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
      .split(',')[0]
      ?.trim();
    if (rawHost && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
      const proto = isHttpsRequest(req) ? 'https' : 'http';
      const reqOrigin = parseValidOrigin(`${proto}://${rawHost}`);
      if (reqOrigin) origins.add(reqOrigin);
    }
  }

  return origins;
}

/**
 * Resolves the canonical application URL for OAuth and email verification redirects.
 * Prefers the active request origin if it is in the allowed set (supporting both
 * dev and shared/preview Cloud Run URLs), otherwise falls back to APP_URL.
 */
export function resolveCanonicalAppUrl(req: Request): string {
  const rawHost = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .split(',')[0]
    ?.trim();
  const isLocalHost =
    rawHost.startsWith('localhost') || rawHost.startsWith('127.0.0.1') || rawHost.startsWith('[::1]');
  const envAppOrigin = parseValidOrigin(process.env.APP_URL);

  // If accessed via a real public host (preview or production), use that exact host with HTTPS
  if (rawHost && !isLocalHost && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
    const proto = isHttpsRequest(req) ? 'https' : 'https';
    const candidate = parseValidOrigin(`${proto}://${rawHost}`);
    if (candidate) return candidate;
  }

  if (envAppOrigin) {
    return envAppOrigin;
  }

  if (rawHost && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
    const proto = isHttpsRequest(req) ? 'https' : 'http';
    const candidate = parseValidOrigin(`${proto}://${rawHost}`);
    if (candidate) return candidate;
  }

  return '';
}

/**
 * Validates that a post-auth redirect path is strictly a safe relative path
 * (blocks open redirects, protocol-relative URLs, and script characters).
 */
export function validateSafeNextPath(rawNext: unknown): string {
  if (typeof rawNext !== 'string') return '/';
  const trimmed = rawNext.trim();
  if (/^\/(?!\/)[a-zA-Z0-9/_-]*$/.test(trimmed)) {
    return trimmed;
  }
  return '/';
}

/**
 * Validates that a full redirect URL targets one of the configured allowed origins.
 */
export function isAllowedRedirectUrl(urlString: string, req: Request): boolean {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return getAllowedAppOrigins(req).has(parsed.origin);
  } catch {
    return false;
  }
}

function extractCookieName(setCookieHeader: string): string {
  const eqIndex = setCookieHeader.indexOf('=');
  if (eqIndex <= 0) return setCookieHeader.trim();
  return setCookieHeader.slice(0, eqIndex).trim();
}

export function appendSetCookieHeaders(res: Response, cookies: string[]): void {
  if (cookies.length === 0 || res.headersSent) return;
  const existing = res.getHeader('Set-Cookie');
  const currentList = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];

  // Deduplicate by cookie name (latest write for the same cookie name wins)
  // so multiple auth calls in a single request never emit conflicting chunk headers.
  const orderedNames: string[] = [];
  const byName = new Map<string, string>();
  for (const header of [...currentList, ...cookies]) {
    const name = extractCookieName(header);
    if (!byName.has(name)) {
      orderedNames.push(name);
    }
    byName.set(name, header);
  }
  const merged = orderedNames.map((name) => byName.get(name)!);

  // In local/AI Studio dev mode, the preview nginx reverse proxy uses the default
  // 4KB proxy_buffer_size. Emitting >3.2KB of chunked Set-Cookie headers causes nginx
  // to fail with 502 (upstream sent too big header) and show warmup.html ("dev server
  // didn't start"). Skip oversized Set-Cookie writes in dev only; the browser client
  // persists tokens directly via createBrowserClient + /api/auth/session JSON sync.
  if (process.env.NODE_ENV !== 'production' && process.env.VERCEL !== '1') {
    const totalCookieBytes = merged.reduce(
      (sum, h) => sum + Buffer.byteLength(`Set-Cookie: ${h}\r\n`, 'utf8'),
      0
    );
    if (totalCookieBytes > 3072) {
      return;
    }
  }

  res.setHeader('Set-Cookie', merged);
}

/**
 * Determines whether the incoming request originates from a cross-site iframe context
 * (e.g. AI Studio preview embedding Folio), where SameSite=None; Partitioned cookies
 * are required. Top-level navigations and same-origin tabs use standard SameSite=Lax
 * unpartitioned cookies so browser and server always share one single cookie jar.
 */
export function isCrossSiteIframeRequest(req: Request): boolean {
  const fetchDest = String(req.headers['sec-fetch-dest'] ?? '').toLowerCase().trim();
  const fetchSite = String(req.headers['sec-fetch-site'] ?? '').toLowerCase().trim();
  const folioFrameHint = String(req.headers['x-folio-iframe'] ?? '').toLowerCase().trim();
  if (folioFrameHint === '1' || folioFrameHint === 'true') {
    return true;
  }
  if (fetchDest === 'iframe' || fetchSite === 'cross-site') {
    return true;
  }
  return false;
}

/**
 * Creates a server-side Supabase client bound to the authenticated user's JWT.
 * Every PostgreSQL query and Storage operation executed on this client runs under
 * Supabase Row Level Security as `auth.uid()`.
 */
export function createUserSupabaseClient(accessToken: string): SupabaseClient {
  const { url, publishableKey } = requireSupabaseEnv();
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

export interface ExpressSSRClientOptions {
  forceLaxCookies?: boolean;
  forceCrossSiteCookies?: boolean;
  /** Additional cookies (e.g., server-held PKCE verifier fallback for an active flowId) */
  extraCookies?: Array<{ name: string; value: string }>;
  /** Optional observer called with every cookie written by @supabase/ssr */
  onCookiesSet?: (cookies: Array<{ name: string; value: string }>) => void;
}

/**
 * Creates an official @supabase/ssr server client wired to Express request/response
 * cookies for SSR session refresh, PKCE OAuth flows, and verifyOtp email verification.
 */
export function createExpressSSRClient(
  req: Request,
  res: Response,
  opts?: ExpressSSRClientOptions
): SupabaseClient {
  const { url, publishableKey } = requireSupabaseEnv();
  const isHttps = isHttpsRequest(req);
  const useCrossSiteCookies =
    isHttps &&
    !opts?.forceLaxCookies &&
    (Boolean(opts?.forceCrossSiteCookies) || isCrossSiteIframeRequest(req));

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        const parsed = parseCookieHeader(req.headers.cookie ?? '').map(({ name, value }) => ({
          name,
          value: value ?? '',
        }));
        if (!opts?.extraCookies || opts.extraCookies.length === 0) {
          return parsed;
        }
        // Flow-specific server-held PKCE cookies take priority over stale browser cookies
        const extraNames = new Set(opts.extraCookies.map((c) => c.name));
        const filtered = parsed.filter((c) => !extraNames.has(c.name));
        return [...filtered, ...opts.extraCookies];
      },
      setAll(cookiesToSet) {
        if (opts?.onCookiesSet) {
          opts.onCookiesSet(cookiesToSet.map(({ name, value }) => ({ name, value })));
        }
        const headers: string[] = [];
        for (const { name, value, options } of cookiesToSet) {
          headers.push(
            serializeCookieHeader(name, value, {
              path: '/',
              ...options,
              httpOnly: false,
              sameSite: useCrossSiteCookies ? 'none' : 'lax',
              secure: isHttps,
              ...(useCrossSiteCookies ? { partitioned: true } : {}),
            })
          );
        }
        appendSetCookieHeaders(res, headers);
      },
    },
  });
}

export interface SessionRefreshedRequest extends Request {
  ssrSupabase?: SupabaseClient;
  ssrUser?: User | null;
}

const STATIC_ASSET_REGEX = /\.(js|mjs|ts|tsx|jsx|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|map|json|txt|webmanifest)$/i;

/**
 * Express SSR session refresh middleware (equivalent to Next.js Supabase middleware/proxy).
 * Automatically refreshes expiring Supabase auth cookies on page navigations and
 * cookie-authenticated API calls so browser and server stay in sync.
 */
export const supabaseSessionRefreshMiddleware = async (
  req: SessionRefreshedRequest,
  res: Response,
  next: NextFunction
) => {
  // In non-production dev mode (e.g. AI Studio preview behind nginx's 4KB header buffer),
  // skip SSR cookie refresh on HTML page navigations so GET / never emits oversized
  // Set-Cookie headers. The browser Supabase client refreshes sessions client-side and
  // Vercel production behavior remains completely unchanged.
  if (
    process.env.NODE_ENV !== 'production' &&
    process.env.VERCEL !== '1' &&
    !req.path.startsWith('/api/')
  ) {
    return next();
  }

  if (
    !isSupabaseConfigured() ||
    STATIC_ASSET_REGEX.test(req.path) ||
    req.path.startsWith('/@') ||
    req.path.startsWith('/src/') ||
    req.path.startsWith('/node_modules/') ||
    req.path.startsWith('/auth/') ||
    req.path === '/api/health' ||
    req.path === '/api/public-config'
  ) {
    return next();
  }

  // Skip SSR cookie refresh when an explicit Bearer token is supplied — requireAuth
  // verifies the Bearer JWT directly, avoiding a duplicate Supabase Auth round-trip per API call.
  if (req.headers.authorization?.startsWith('Bearer ')) {
    return next();
  }

  // Only invoke SSR refresh when an actual Supabase auth-token session cookie is present
  const cookieHeader = req.headers.cookie ?? '';
  if (!/sb-[^=;]+-auth-token(?:\.\d+)?=/i.test(cookieHeader)) {
    return next();
  }

  try {
    const supabase = createExpressSSRClient(req, res);
    const { data, error } = await supabase.auth.getUser();
    req.ssrSupabase = supabase;
    req.ssrUser = !error ? data.user : null;
  } catch {
    // Non-fatal: downstream routes handle unauthenticated state cleanly
  }

  return next();
};
