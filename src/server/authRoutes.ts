import crypto from 'crypto';
import { parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';
import { createClient, type EmailOtpType, type User } from '@supabase/supabase-js';
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import {
  appendSetCookieHeaders,
  createExpressSSRClient,
  createUserSupabaseClient,
  getSupabaseEnv,
  isAllowedRedirectUrl,
  isHttpsRequest,
  isSupabaseConfigured,
  resolveCanonicalAppUrl,
  validateSafeNextPath,
} from './supabase.ts';
import { logSafeAuthDiagnostic } from '../shared/authDiagnosticsLog.ts';
import { decryptApiKey, encryptApiKey } from './crypto.ts';

const VALID_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'email',
  'recovery',
  'invite',
  'magiclink',
  'email_change',
]);

const HEX_64_REGEX = /^[a-f0-9]{64}$/;
const FLOW_COOKIE = 'folio_oauth_flow';
const FLOW_STATE_COOKIE = 'folio_oauth_flow_v2';

export type OAuthIntent = 'signin' | 'signup' | 'link';

interface OAuthFlowState {
  intent: OAuthIntent;
  handshakeId: string;
  safeNext: string;
  codeVerifier?: string;
  pkceCookies: Array<{ name: string; value: string }>;
  expiresAt: number;
}

interface OAuthHandshakeRecord {
  status: 'pending' | 'ok' | 'error';
  intent?: OAuthIntent;
  accessToken?: string;
  refreshToken?: string;
  authType?: string;
  error?: string;
  errorCode?: string;
  suggestedEmail?: string;
  expiresAt: number;
}

interface PendingLinkTicket {
  accessToken: string;
  refreshToken: string;
  handshakeId: string;
  expiresAt: number;
}

type CodeExchangeResult =
  | { ok: true; accessToken: string; refreshToken: string; user: User }
  | { ok: false; rawError: string; overrideCode?: string; overrideMessage?: string; suggestedEmail?: string };

interface CodeExchangeEntry {
  promise: Promise<CodeExchangeResult>;
  handshakeId: string;
  intent: OAuthIntent;
  expiresAt: number;
}

const oauthFlows = new Map<string, OAuthFlowState>();
const oauthHandshakes = new Map<string, OAuthHandshakeRecord>();
const pendingLinkTickets = new Map<string, PendingLinkTicket>();
const codeExchangeCache = new Map<string, CodeExchangeEntry>();

const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
const AUTH_RATE_MAX_ATTEMPTS = 30;
const authRateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkAuthRateLimit(req: Request): boolean {
  const now = Date.now();
  for (const [k, v] of authRateBuckets.entries()) {
    if (v.resetAt <= now) authRateBuckets.delete(k);
  }
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
  const key = forwarded || req.ip || 'unknown';
  const existing = authRateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    authRateBuckets.set(key, { count: 1, resetAt: now + AUTH_RATE_WINDOW_MS });
    return true;
  }
  if (existing.count >= AUTH_RATE_MAX_ATTEMPTS) {
    return false;
  }
  existing.count += 1;
  return true;
}

function pruneExpiredState(): void {
  const now = Date.now();
  for (const [key, entry] of oauthFlows.entries()) {
    if (entry.expiresAt <= now) oauthFlows.delete(key);
  }
  for (const [key, entry] of oauthHandshakes.entries()) {
    if (entry.expiresAt <= now) oauthHandshakes.delete(key);
  }
  for (const [key, entry] of pendingLinkTickets.entries()) {
    if (entry.expiresAt <= now) pendingLinkTickets.delete(key);
  }
  for (const [key, entry] of codeExchangeCache.entries()) {
    if (entry.expiresAt <= now) codeExchangeCache.delete(key);
  }
}

function hashAuthCode(code: string): string {
  return crypto.createHash('sha256').update(code).digest('hex');
}

function readCookie(req: Request, name: string): string {
  const cookies = parseCookieHeader(req.headers.cookie ?? '');
  return cookies.find((c) => c.name === name)?.value ?? '';
}

interface EncryptedFlowCookiePayload {
  f: string;
  v: string;
  i: OAuthIntent;
  h: string;
  n: string;
  e: number;
}

function encodeEncryptedFlowCookie(payload: EncryptedFlowCookiePayload): string {
  return encryptApiKey(JSON.stringify(payload));
}

function decodeEncryptedFlowCookie(raw: string): (OAuthFlowState & { flowId: string }) | null {
  if (!raw) return null;
  const decrypted = decryptApiKey(raw);
  if (!decrypted) return null;
  try {
    const parsed = JSON.parse(decrypted) as Partial<EncryptedFlowCookiePayload>;
    if (
      typeof parsed.f !== 'string' ||
      !HEX_64_REGEX.test(parsed.f) ||
      typeof parsed.v !== 'string' ||
      parsed.v.length < 32 ||
      typeof parsed.e !== 'number' ||
      parsed.e <= Date.now()
    ) {
      return null;
    }
    const intent: OAuthIntent =
      parsed.i === 'signup' ? 'signup' : parsed.i === 'link' ? 'link' : 'signin';
    const handshakeId = typeof parsed.h === 'string' && HEX_64_REGEX.test(parsed.h) ? parsed.h : '';
    const safeNext = validateSafeNextPath(parsed.n);
    return {
      flowId: parsed.f,
      intent,
      handshakeId,
      safeNext,
      codeVerifier: parsed.v,
      pkceCookies: [],
      expiresAt: parsed.e,
    };
  } catch {
    return null;
  }
}

function clearFlowCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  appendSetCookieHeaders(res, [
    serializeCookieHeader(FLOW_COOKIE, '', {
      path: '/auth/callback',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: 0,
    }),
    serializeCookieHeader(FLOW_STATE_COOKIE, '', {
      path: '/auth/callback',
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: 0,
    }),
  ]);
}

function verifyAllowedOrigin(req: Request, res: Response): boolean {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader && !isAllowedRedirectUrl(originHeader, req)) {
    res.status(403).json({
      ok: false,
      code: 'forbidden_origin',
      error: 'Cross-site authentication requests are not permitted.',
    });
    return false;
  }
  return true;
}

function createStatelessImplicitClient(url: string, publishableKey: string) {
  return createClient(url, publishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  });
}

/**
 * Determines whether a Supabase Auth user was just auto-created during an OAuth callback
 * rather than being a previously registered Folio user (via Google or linked email/password).
 */
export function isNewlyCreatedOAuthAccount(user: User | null | undefined, nowMs = Date.now()): boolean {
  if (!user) return false;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  if (meta.folio_signup_confirmed === true || meta.folio_has_password === true) {
    return false;
  }
  const identities = Array.isArray(user.identities) ? user.identities : [];
  if (identities.length > 1) {
    return false;
  }
  const createdMs = Date.parse(user.created_at);
  if (!Number.isFinite(createdMs)) {
    return false;
  }
  const lastSignInMs = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : createdMs;
  const ageMs = nowMs - createdMs;
  const signInDeltaMs = Number.isFinite(lastSignInMs) ? Math.abs(lastSignInMs - createdMs) : 0;
  return ageMs >= -5_000 && ageMs <= 90_000 && signInDeltaMs <= 15_000;
}

function stripSessionCookiesFromResponse(res: Response): void {
  if (res.headersSent) return;
  const existing = res.getHeader('Set-Cookie');
  if (!existing) return;
  const list = Array.isArray(existing) ? existing.map(String) : [String(existing)];
  const filtered = list.filter((cookie) => {
    const isSupabaseAuthToken = /^sb-[^=]+-auth-token/i.test(cookie);
    const isDeletion = /Max-Age=0/i.test(cookie);
    return !isSupabaseAuthToken || isDeletion;
  });
  res.setHeader('Set-Cookie', filtered);
}

async function rollbackUnregisteredGoogleUser(
  accessToken: string,
  ssrSupabase: ReturnType<typeof createExpressSSRClient>,
  res: Response
): Promise<void> {
  try {
    const userClient = createUserSupabaseClient(accessToken);
    const { error } = await userClient.rpc('delete_my_account');
    if (error) {
      logSafeAuthDiagnostic({
        method: 'google_callback',
        stage: 'rollback_rpc_unavailable',
        supabaseErrorCode: error.code ?? 'rpc_error',
        supabaseErrorMessage: error.message,
        hasSession: false,
      });
    }
  } catch {
    // ignore if SQL migration 001 has not been applied yet
  }
  try {
    await ssrSupabase.auth.signOut({ scope: 'local' });
  } catch {
    // ignore
  }
  stripSessionCookiesFromResponse(res);
}

function sanitizeShortAuthReason(rawMessage: string): string {
  const cleaned = (rawMessage || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
}

export function classifyAuthError(rawMessage: string): { code: string; message: string } {
  const lower = (rawMessage || '').toLowerCase();
  const supabaseOrigin = getSupabaseEnv()?.url ?? 'https://<your-project>.supabase.co';

  if (
    lower.includes('unable to exchange external code') ||
    lower.includes('invalid_client') ||
    lower.includes('unauthorized_client') ||
    lower.includes('client_secret')
  ) {
    return {
      code: 'google_oauth_config',
      message: `Google sign-in failed during Supabase token exchange ("Unable to exchange external code"). Verify your Google Client ID and Client Secret in Supabase Dashboard → Authentication → Providers → Google, and confirm ${supabaseOrigin}/auth/v1/callback is listed in Google Cloud Authorized redirect URIs.`,
    };
  }
  if (
    lower.includes('database error saving new user') ||
    lower.includes('database error granting user') ||
    lower.includes('database error updating user')
  ) {
    return {
      code: 'database_error',
      message:
        'Supabase could not create your user profile ("Database error saving new user"). Run Folio SQL migrations (001_folio_schema.sql and 002_rls_and_grants.sql) in the Supabase SQL Editor and check the handle_new_user trigger.',
    };
  }
  if (lower.includes('error getting user profile') || lower.includes('error getting user email')) {
    return {
      code: 'google_profile_error',
      message:
        'Google did not return your account email/profile. Verify the OAuth consent screen scopes (email, profile) and Test Users in Google Cloud Console.',
    };
  }
  if (
    lower.includes('invalid flow state') ||
    lower.includes('flow_state_not_found') ||
    lower.includes('bad_oauth_state') ||
    lower.includes('oauth state')
  ) {
    const detail = sanitizeShortAuthReason(rawMessage);
    return {
      code: 'oauth_state_invalid',
      message: detail
        ? `Google sign-in session state could not be verified (${detail}). Please click Sign in with Google again.`
        : 'Google sign-in session state was interrupted during redirect. Please try again.',
    };
  }
  if (lower.includes('missing authorization code')) {
    return {
      code: 'missing_code',
      message:
        'The OAuth callback returned without an authorization code. Confirm this app’s /auth/callback URL is added under Supabase → Authentication → URL Configuration → Redirect URLs.',
    };
  }
  if (lower.includes('redirect_uri_mismatch') || lower.includes('redirect url')) {
    return {
      code: 'redirect_mismatch',
      message: `OAuth redirect URL mismatch. Ensure Google Cloud Authorized redirect URIs contains ${supabaseOrigin}/auth/v1/callback and Supabase Redirect URLs contains this app’s /auth/callback URL.`,
    };
  }
  if (lower.includes('expired') || lower.includes('otp_expired')) {
    return {
      code: 'expired',
      message: 'This verification link has expired. Request a new verification email below.',
    };
  }
  if (
    lower.includes('already been used') ||
    lower.includes('already confirmed') ||
    lower.includes('already verified') ||
    lower.includes('email link is invalid') ||
    lower.includes('token not found') ||
    lower.includes('invalid_grant')
  ) {
    return {
      code: 'used',
      message:
        'This verification link has already been used or is no longer valid. Try signing in or request a fresh link.',
    };
  }
  if (lower.includes('code verifier') || lower.includes('pkce')) {
    return {
      code: 'pkce_mismatch',
      message:
        'This sign-in link was opened in a different browser or device from where you started. Please sign in directly or request a new confirmation email.',
    };
  }
  if (lower.includes('access_denied') || lower.includes('cancel') || lower.includes('denied')) {
    return {
      code: 'oauth_cancelled',
      message: 'Google sign-in was cancelled.',
    };
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return {
      code: 'provider_disabled',
      message:
        'Google sign-in is not enabled in your Supabase project yet. Enable Google under Authentication → Providers.',
    };
  }
  if (lower.includes('identity_already_exists') || lower.includes('already linked')) {
    return {
      code: 'already_linked',
      message: 'This Google account is already linked to an existing Folio account.',
    };
  }
  if (lower.includes('manual linking is disabled') || lower.includes('manual_linking_disabled')) {
    return {
      code: 'manual_linking_disabled',
      message:
        'Manual identity linking is not enabled in Supabase Auth settings. Sign out and use Google sign-in with the same verified email to link automatically, or enable Manual Linking in Supabase Dashboard.',
    };
  }
  if (
    lower.includes('fetch failed') ||
    lower.includes('network') ||
    lower.includes('enotfound') ||
    lower.includes('econnrefused') ||
    lower.includes('timeout')
  ) {
    return {
      code: 'network',
      message: 'Could not reach the authentication service. Please check your internet connection and try again.',
    };
  }

  const shortReason = sanitizeShortAuthReason(rawMessage);
  return {
    code: 'invalid',
    message: shortReason
      ? `Authentication failed (${shortReason}). Please try signing in again.`
      : 'We could not complete authentication with this link. Please try signing in again.',
  };
}

function renderPopupCompletionPage(handshakeId: string, succeeded: boolean): string {
  const title = succeeded ? 'Signed in to Folio' : 'Sign-in could not be completed';
  const body = succeeded
    ? 'Returning to Folio now. You can close this window if it does not close automatically.'
    : 'Returning to Folio with error details. You can close this window.';

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0B0C0F; color: #E5E7EB; }
      .card { text-align: center; padding: 24px 28px; border-radius: 12px; border: 1px solid #23262F; background: #12141A; max-width: 340px; }
      h1 { font-size: 15px; font-weight: 600; margin: 0 0 8px; }
      p { font-size: 13px; color: #9CA3AF; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${title}</h1>
      <p>${body}</p>
    </div>
    <script>
      (function () {
        var handshakeId = ${JSON.stringify(handshakeId)};
        var payload = { type: 'FOLIO_OAUTH_HANDSHAKE', handshakeId: handshakeId };
        if (window.opener && window.opener !== window) {
          try {
            window.opener.postMessage(payload, window.location.origin);
          } catch (e) {}
        }
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('folio_oauth_channel');
            bc.postMessage(payload);
            setTimeout(function () { try { bc.close(); } catch (e) {} }, 150);
          }
        } catch (e) {}
        setTimeout(function () {
          try { window.close(); } catch (e) {}
        }, 250);
      })();
    </script>
  </body>
</html>`;
}

function renderHashInspectBridgePage(
  handshakeId: string,
  safeNext: string,
  fallbackRoute: '/auth/callback' | '/auth/confirm',
  flowId = ''
): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Completing sign-in…</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #0B0C0F; color: #E5E7EB; }
      p { font-size: 13px; color: #9CA3AF; }
    </style>
  </head>
  <body>
    <p>Completing sign-in…</p>
    <script>
      (function () {
        var hash = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
        var params = new URLSearchParams(hash);
        var errDesc = params.get('error_description') || params.get('error') || '';
        var accessToken = params.get('access_token') || '';
        var refreshToken = params.get('refresh_token') || '';
        var authType = params.get('type') || (${JSON.stringify(fallbackRoute)} === '/auth/confirm' ? 'signup' : 'oauth');
        var handshakeId = ${JSON.stringify(handshakeId)};
        var safeNext = ${JSON.stringify(safeNext)};
        var fallbackRoute = ${JSON.stringify(fallbackRoute)};
        var flowId = ${JSON.stringify(flowId)};

        if (errDesc) {
          var q = new URLSearchParams({ hash_checked: '1', error_description: errDesc });
          if (flowId) q.set('flow', flowId);
          window.location.replace(fallbackRoute + '?' + q.toString());
          return;
        }

        if (accessToken && refreshToken) {
          fetch('/auth/callback/complete-hash', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              accessToken: accessToken,
              refreshToken: refreshToken,
              authType: authType,
              flowId: flowId || undefined
            })
          })
            .then(function (r) { return r.json().catch(function () { return {}; }); })
            .then(function (data) {
              if (handshakeId) {
                if (window.opener && window.opener !== window) {
                  try {
                    window.opener.postMessage(
                      { type: 'FOLIO_OAUTH_HANDSHAKE', handshakeId: handshakeId },
                      window.location.origin
                    );
                  } catch (e) {}
                }
                setTimeout(function () { try { window.close(); } catch (e) {} }, 250);
              } else if (data && data.ok) {
                if (authType === 'recovery') {
                  window.location.replace('/?recovery=1');
                } else if (authType === 'signup' || authType === 'email' || fallbackRoute === '/auth/confirm') {
                  var sep = safeNext.indexOf('?') === -1 ? '?' : '&';
                  window.location.replace(safeNext + sep + 'verified=1');
                } else {
                  window.location.replace(safeNext);
                }
              } else {
                var q = new URLSearchParams({ hash_checked: '1', error_description: (data && data.error) || 'Could not verify session.' });
                if (flowId) q.set('flow', flowId);
                window.location.replace(fallbackRoute + '?' + q.toString());
              }
            })
            .catch(function () {
              var q = new URLSearchParams({ hash_checked: '1', error_description: 'network' });
              if (flowId) q.set('flow', flowId);
              window.location.replace(fallbackRoute + '?' + q.toString());
            });
          return;
        }

        var missingQ = new URLSearchParams({ hash_checked: '1' });
        if (flowId) missingQ.set('flow', flowId);
        window.location.replace(fallbackRoute + '?' + missingQ.toString());
      })();
    </script>
  </body>
</html>`;
}

// ── Zod Request Schemas ──────────────────────────────────────────────────────
const emailOnlySchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
});

const passwordSignInSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(1, 'Please enter your password.').max(256),
});

const emailSignUpSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(6, 'Password must be at least 6 characters long.').max(256),
  displayName: z.string().trim().min(1, 'Please enter your name.').max(120),
});

const verifyOtpSchema = z.object({
  tokenHash: z.string().min(6).max(512),
  type: z.enum(['signup', 'email', 'recovery', 'invite', 'magiclink', 'email_change']),
});

const claimSchema = z.object({
  handshakeId: z.string().regex(HEX_64_REGEX, 'Invalid OAuth handshake identifier.'),
});

const completeHashSchema = z.object({
  accessToken: z.string().min(20).max(4096),
  refreshToken: z.string().min(10).max(2048),
  authType: z.string().max(32).optional(),
  flowId: z.string().regex(HEX_64_REGEX).optional(),
});

const linkGoogleRequestSchema = z.object({
  refreshToken: z.string().min(10).max(2048).optional(),
  handshakeId: z.string().regex(HEX_64_REGEX).optional(),
});

const googleAuthUrlRequestSchema = z.object({
  intent: z.enum(['signin', 'signup']).optional().default('signin'),
  handshakeId: z.string().regex(HEX_64_REGEX).optional().default(''),
  next: z.string().max(256).optional(),
});

async function handleTokenHashVerification(
  req: Request,
  res: Response,
  tokenHash: string,
  rawType: string,
  safeNext: string
): Promise<void> {
  if (!isSupabaseConfigured()) {
    res.redirect(302, '/auth/verify?status=error&reason=network');
    return;
  }

  const normalizedType = rawType.trim().toLowerCase() as EmailOtpType;
  if (!tokenHash || !VALID_OTP_TYPES.has(normalizedType)) {
    res.redirect(302, '/auth/verify?status=error&reason=missing');
    return;
  }

  try {
    const supabase = createExpressSSRClient(req, res, { forceLaxCookies: true });
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: normalizedType,
    });

    if (error || !data.session) {
      const classified = classifyAuthError(error?.message || 'Verification failed');
      const params = new URLSearchParams({
        status: 'error',
        reason: classified.code,
        type: normalizedType,
      });
      const dest = `/auth/verify?${params.toString()}`;
      logSafeAuthDiagnostic({
        method: 'email_verify',
        stage: 'verify_otp_failed',
        supabaseErrorCode: error?.code ?? classified.code,
        supabaseErrorMessage: error?.message ?? 'No session returned',
        hasSession: false,
        callbackCompleted: false,
        redirectDestination: dest,
      });
      res.redirect(302, dest);
      return;
    }

    const dest =
      normalizedType === 'recovery'
        ? '/?recovery=1'
        : `${safeNext}${safeNext.includes('?') ? '&' : '?'}verified=1`;

    logSafeAuthDiagnostic({
      method: 'email_verify',
      stage: 'verify_otp_succeeded',
      hasSession: true,
      callbackCompleted: true,
      redirectDestination: dest,
    });
    res.redirect(302, dest);
  } catch (err) {
    console.error('Supabase verifyOtp error:', err);
    res.redirect(302, '/auth/verify?status=error&reason=network');
  }
}

export function registerAuthRoutes(app: Express): void {
  // ── 1. Non-sensitive Auth Backend Self-Diagnostic ──────────────────────────
  app.get('/api/auth/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const env = getSupabaseEnv();
    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const callbackUrl = canonicalAppUrl ? `${canonicalAppUrl}/auth/callback` : '';
    const confirmUrl = canonicalAppUrl ? `${canonicalAppUrl}/auth/confirm` : '';

    if (!env) {
      return res.status(503).json({
        ok: false,
        supabaseConfigured: false,
        canonicalAppUrl,
        callbackUrl,
        confirmUrl,
      });
    }

    let authReachable = false;
    let googleProviderEnabled = false;
    let emailProviderEnabled = false;
    let emailConfirmationRequired = true;
    let checkAccountExistsRpcInstalled = false;

    try {
      const settingsRes = await fetch(`${env.url}/auth/v1/settings`, {
        headers: { apikey: env.publishableKey },
      });
      if (settingsRes.ok) {
        authReachable = true;
        const json = (await settingsRes.json()) as {
          external?: Record<string, boolean>;
          mailer_autoconfirm?: boolean;
        };
        googleProviderEnabled = Boolean(json.external?.google);
        emailProviderEnabled = Boolean(json.external?.email);
        emailConfirmationRequired = !Boolean(json.mailer_autoconfirm);
      }
    } catch {
      authReachable = false;
    }

    try {
      const anonClient = createStatelessImplicitClient(env.url, env.publishableKey);
      const { error: rpcErr } = await anonClient.rpc('check_account_exists', {
        p_email: 'probe-status@example.invalid',
      });
      checkAccountExistsRpcInstalled = !rpcErr;
    } catch {
      checkAccountExistsRpcInstalled = false;
    }

    return res.json({
      ok: authReachable && googleProviderEnabled && emailProviderEnabled,
      supabaseConfigured: true,
      supabaseHost: new URL(env.url).host,
      authReachable,
      googleProviderEnabled,
      emailProviderEnabled,
      emailConfirmationRequired,
      checkAccountExistsRpcInstalled,
      canonicalAppUrl,
      callbackUrl,
      confirmUrl,
    });
  });

  // ── 2. Verified SSR-to-Browser Session Sync ────────────────────────────────
  app.get('/api/auth/session', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!isSupabaseConfigured()) {
      return res.json({ authenticated: false });
    }
    if (!verifyAllowedOrigin(req, res)) return;

    const cookieHeader = req.headers.cookie ?? '';
    if (!/sb-[^=;]+-auth-token(?:\.\d+)?=/i.test(cookieHeader)) {
      return res.json({ authenticated: false });
    }

    try {
      const supabase = createExpressSSRClient(req, res);
      const { data: userData, error: userErr } = await supabase.auth.getUser();
      if (userErr || !userData.user) {
        const isMissing =
          userErr?.name === 'AuthSessionMissingError' ||
          /auth session missing/i.test(userErr?.message || '');
        logSafeAuthDiagnostic({
          method: 'session_sync',
          stage: 'ssr_session_unauthenticated',
          supabaseErrorCode: isMissing ? null : (userErr?.code ?? null),
          supabaseErrorMessage: isMissing ? null : (userErr?.message ?? null),
          hasSession: false,
          callbackCompleted: true,
        });
        return res.json({ authenticated: false });
      }

      const { data: sessData } = await supabase.auth.getSession();
      if (!sessData.session?.access_token || !sessData.session?.refresh_token) {
        return res.json({ authenticated: false });
      }

      logSafeAuthDiagnostic({
        method: 'session_sync',
        stage: 'ssr_session_verified',
        hasSession: true,
        callbackCompleted: true,
        dashboardRecognizedUser: true,
      });

      return res.json({
        authenticated: true,
        accessToken: sessData.session.access_token,
        refreshToken: sessData.session.refresh_token,
      });
    } catch (err) {
      logSafeAuthDiagnostic({
        method: 'session_sync',
        stage: 'ssr_session_exception',
        supabaseErrorCode: 'session_sync_exception',
        supabaseErrorMessage: err instanceof Error ? err.message : 'Unknown error',
        hasSession: false,
      });
      return res.json({ authenticated: false });
    }
  });

  // ── 3. Clean Server-Side Logout ────────────────────────────────────────────
  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;

    if (isSupabaseConfigured()) {
      try {
        const supabase = createExpressSSRClient(req, res);
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        // Best-effort local SSR cookie cleanup
      }
    }

    const isHttps = isHttpsRequest(req);
    const incoming = parseCookieHeader(req.headers.cookie ?? '');
    const clearHeaders: string[] = [];
    for (const c of incoming) {
      if (c.name.startsWith('sb-')) {
        clearHeaders.push(
          serializeCookieHeader(c.name, '', {
            path: '/',
            maxAge: 0,
            sameSite: 'lax',
            secure: isHttps,
          })
        );
      }
    }
    appendSetCookieHeaders(res, clearHeaders);

    logSafeAuthDiagnostic({
      method: 'logout',
      stage: 'server_logout_complete',
      hasSession: false,
      callbackCompleted: true,
      redirectDestination: '/',
    });
    return res.json({ ok: true });
  });

  // ── 4. Cross-Device Email Registration (Sign Up ONLY) ──────────────────────
  app.post('/api/auth/signup', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });
    }
    if (!verifyAllowedOrigin(req, res)) return;
    if (!checkAuthRateLimit(req)) {
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        error: 'Too many attempts. Please wait a few minutes before trying again.',
      });
    }

    const parsed = emailSignUpSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        code: 'validation_error',
        error: parsed.error.issues[0]?.message || 'Please complete all required fields.',
      });
    }

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const confirmRedirect = canonicalAppUrl ? `${canonicalAppUrl}/auth/confirm` : undefined;

    try {
      const signupClient = createStatelessImplicitClient(env.url, env.publishableKey);
      const { data, error } = await signupClient.auth.signUp({
        email: parsed.data.email.trim().toLowerCase(),
        password: parsed.data.password,
        options: {
          data: {
            full_name: parsed.data.displayName.trim(),
            folio_has_password: true,
            folio_signup_flow: 'create_account',
            folio_signup_confirmed: true,
          },
          emailRedirectTo: confirmRedirect,
        },
      });

      if (error) {
        logSafeAuthDiagnostic({
          method: 'email_signup',
          stage: 'signup_failed',
          supabaseErrorCode: error.code ?? 'signup_error',
          supabaseErrorMessage: error.message,
          hasSession: false,
        });
        return res.status(400).json({
          ok: false,
          code: error.code || 'signup_error',
          error: error.message,
        });
      }

      const alreadyRegistered = Boolean(
        data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0
      );
      const needsEmailConfirmation = Boolean(data.user && !data.session && !alreadyRegistered);

      if (data.session) {
        const ssrClient = createExpressSSRClient(req, res);
        await ssrClient.auth
          .setSession({
            access_token: data.session.access_token,
            refresh_token: data.session.refresh_token,
          })
          .catch(() => {});
      }

      logSafeAuthDiagnostic({
        method: 'email_signup',
        stage: alreadyRegistered
          ? 'signup_already_registered'
          : needsEmailConfirmation
            ? 'signup_verification_email_sent'
            : 'signup_session_created',
        hasSession: Boolean(data.session),
        callbackCompleted: true,
        redirectDestination: data.session ? '/' : null,
      });

      return res.json({
        ok: true,
        needsEmailConfirmation,
        alreadyRegistered,
        ...(data.session
          ? {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
            }
          : {}),
      });
    } catch (err) {
      console.error('Email signup failed:', err);
      return res.status(502).json({
        ok: false,
        code: 'network',
        error: 'Could not reach the authentication service. Please check your connection and try again.',
      });
    }
  });

  // ── 5. Cross-Device Resend Confirmation & Password Reset ───────────────────
  app.post('/api/auth/resend-confirmation', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });
    }
    if (!verifyAllowedOrigin(req, res)) return;
    if (!checkAuthRateLimit(req)) {
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        error: 'Too many requests. Please wait a few minutes before trying again.',
      });
    }

    const parsed = emailOnlySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    }

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const confirmRedirect = canonicalAppUrl ? `${canonicalAppUrl}/auth/confirm` : undefined;

    try {
      const client = createStatelessImplicitClient(env.url, env.publishableKey);
      const { error } = await client.auth.resend({
        type: 'signup',
        email: parsed.data.email.trim().toLowerCase(),
        options: { emailRedirectTo: confirmRedirect },
      });
      if (error) {
        return res.status(400).json({ ok: false, error: error.message });
      }
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({
        ok: false,
        error: 'Could not reach the authentication service. Please try again.',
      });
    }
  });

  app.post('/api/auth/reset-password', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });
    }
    if (!verifyAllowedOrigin(req, res)) return;
    if (!checkAuthRateLimit(req)) {
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        error: 'Too many requests. Please wait a few minutes before trying again.',
      });
    }

    const parsed = emailOnlySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    }

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const recoveryRedirect = canonicalAppUrl ? `${canonicalAppUrl}/auth/confirm?type=recovery` : undefined;

    try {
      const client = createStatelessImplicitClient(env.url, env.publishableKey);
      const { error } = await client.auth.resetPasswordForEmail(
        parsed.data.email.trim().toLowerCase(),
        { redirectTo: recoveryRedirect }
      );
      if (error) {
        return res.status(400).json({ ok: false, error: error.message });
      }
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({
        ok: false,
        error: 'Could not reach the authentication service. Please try again.',
      });
    }
  });

  // ── 6. Strict Email + Password Sign In (NEVER calls signUp) ────────────────
  app.post('/api/auth/signin-password', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({
        ok: false,
        code: 'not_configured',
        error: 'Authentication service is not configured.',
      });
    }
    if (!verifyAllowedOrigin(req, res)) return;
    if (!checkAuthRateLimit(req)) {
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        error: 'Too many sign-in attempts. Please wait a few minutes before trying again.',
      });
    }

    const parsed = passwordSignInSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        code: 'validation_error',
        error: parsed.error.issues[0]?.message || 'Please enter a valid email and password.',
      });
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();

    try {
      const supabase = createExpressSSRClient(req, res);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: parsed.data.password,
      });

      if (!error && data.session) {
        logSafeAuthDiagnostic({
          method: 'email_signin',
          stage: 'password_signin_succeeded',
          hasSession: true,
          callbackCompleted: true,
          redirectDestination: '/',
        });
        return res.json({
          ok: true,
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
        });
      }

      const rawMsg = (error?.message || '').toLowerCase();
      if (rawMsg.includes('email not confirmed')) {
        logSafeAuthDiagnostic({
          method: 'email_signin',
          stage: 'email_not_confirmed',
          supabaseErrorCode: error?.code ?? 'email_not_confirmed',
          supabaseErrorMessage: error?.message ?? null,
          hasSession: false,
        });
        return res.status(403).json({
          ok: false,
          code: 'email_not_confirmed',
          error:
            'Your email address is not verified yet. Please check your inbox and click the confirmation link before signing in.',
        });
      }

      if (rawMsg.includes('rate limit') || rawMsg.includes('too many requests')) {
        return res.status(429).json({
          ok: false,
          code: 'rate_limited',
          error: 'Too many sign-in attempts. Please wait a moment and try again.',
        });
      }

      if (rawMsg.includes('invalid login credentials') || rawMsg.includes('invalid_credentials')) {
        try {
          const anonClient = createStatelessImplicitClient(env.url, env.publishableKey);
          const { data: exists, error: rpcErr } = await anonClient.rpc('check_account_exists', {
            p_email: normalizedEmail,
          });
          if (!rpcErr && exists === false) {
            logSafeAuthDiagnostic({
              method: 'email_signin',
              stage: 'account_not_found',
              supabaseErrorCode: 'account_not_found',
              hasSession: false,
            });
            return res.status(404).json({
              ok: false,
              code: 'account_not_found',
              error: 'Account not found. Please create an account first.',
            });
          }
        } catch {
          // Migration 004 not applied yet — fall through cleanly
        }

        logSafeAuthDiagnostic({
          method: 'email_signin',
          stage: 'invalid_password',
          supabaseErrorCode: error?.code ?? 'invalid_credentials',
          hasSession: false,
        });
        return res.status(401).json({
          ok: false,
          code: 'invalid_password',
          error: 'Incorrect email or password. Please try again.',
        });
      }

      return res.status(401).json({
        ok: false,
        code: 'signin_failed',
        error: error?.message || 'Incorrect email or password. Please try again.',
      });
    } catch (err) {
      console.error('Password sign-in failed:', err);
      return res.status(502).json({
        ok: false,
        code: 'network',
        error: 'Could not reach the authentication service. Please check your connection and try again.',
      });
    }
  });

  // ── 7a. Direct External Google OAuth URL Generator (AI Studio Iframe Popups) ─
  app.post('/api/auth/google/url', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;
    if (!checkAuthRateLimit(req)) {
      return res.status(429).json({
        ok: false,
        code: 'rate_limited',
        error: 'Too many sign-in attempts. Please wait a few minutes before trying again.',
      });
    }

    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({
        ok: false,
        code: 'not_configured',
        error: 'Authentication service is not configured.',
      });
    }

    const parsed = googleAuthUrlRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        code: 'validation_error',
        error: 'Invalid Google sign-in request parameters.',
      });
    }

    const intent: OAuthIntent = parsed.data.intent;
    const handshakeId = parsed.data.handshakeId;
    const safeNext = validateSafeNextPath(parsed.data.next);
    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const flowId = crypto.randomBytes(32).toString('hex');
    const redirectTo = canonicalAppUrl ? `${canonicalAppUrl}/auth/callback?flow=${flowId}` : '';
    if (!redirectTo || !isAllowedRedirectUrl(redirectTo, req)) {
      return res.status(400).json({
        ok: false,
        code: 'redirect_mismatch',
        error: 'Could not determine an allowed OAuth callback URL.',
      });
    }

    const codeVerifier = crypto.randomBytes(48).toString('base64url');
    const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    const expiresAt = Date.now() + 600_000;

    const authUrl = new URL(`${env.url}/auth/v1/authorize`);
    authUrl.searchParams.set('provider', 'google');
    authUrl.searchParams.set('redirect_to', redirectTo);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 's256');
    authUrl.searchParams.set('access_type', 'offline');
    authUrl.searchParams.set('prompt', 'select_account');

    pruneExpiredState();
    oauthFlows.set(flowId, {
      intent,
      handshakeId,
      safeNext,
      codeVerifier,
      pkceCookies: [],
      expiresAt,
    });

    if (handshakeId) {
      oauthHandshakes.set(handshakeId, {
        status: 'pending',
        intent,
        expiresAt,
      });
    }

    logSafeAuthDiagnostic({
      method: 'google_oauth_start',
      stage: 'issued_direct_provider_url',
      intent,
      hasSession: false,
      callbackCompleted: false,
      redirectDestination: `${authUrl.origin}/auth/v1/authorize`,
    });

    return res.json({
      ok: true,
      authUrl: authUrl.toString(),
    });
  });

  // ── 7b. Server-Initiated Google OAuth (Top-Level Redirect + Stateless Cookie) ─
  app.get(['/auth/google', '/auth/google/'], async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

    const rawHandshake = typeof req.query.handshake === 'string' ? req.query.handshake.trim() : '';
    const handshakeId = HEX_64_REGEX.test(rawHandshake) ? rawHandshake : '';
    const safeNext = validateSafeNextPath(req.query.next);
    const intent: OAuthIntent = req.query.intent === 'signup' ? 'signup' : 'signin';

    const fail = (rawErr: string) => {
      const classified = classifyAuthError(rawErr);
      if (handshakeId) {
        pruneExpiredState();
        oauthHandshakes.set(handshakeId, {
          status: 'error',
          intent,
          error: classified.message,
          errorCode: classified.code,
          expiresAt: Date.now() + 60_000,
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(200).send(renderPopupCompletionPage(handshakeId, false));
        return;
      }
      const params = new URLSearchParams({
        auth_error: classified.message,
        auth_code: classified.code,
      });
      res.redirect(302, `/?${params.toString()}`);
    };

    const env = getSupabaseEnv();
    if (!env) return fail('Supabase environment variables are not configured.');

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const flowId = crypto.randomBytes(32).toString('hex');
    // For top-level navigations (e.g. Vercel standalone tabs), use a clean /auth/callback
    // URL without query parameters so even strict non-wildcard Supabase Redirect URLs match,
    // carrying PKCE + intent statelessly inside an AES-256-GCM encrypted HttpOnly cookie.
    const redirectTo = canonicalAppUrl
      ? handshakeId
        ? `${canonicalAppUrl}/auth/callback?flow=${flowId}`
        : `${canonicalAppUrl}/auth/callback`
      : '';
    if (!redirectTo || !isAllowedRedirectUrl(redirectTo, req)) {
      return fail('Could not determine an allowed OAuth callback URL.');
    }

    try {
      // Generate a fresh RFC 7636 PKCE pair directly on the server bound to this single-use flowId.
      const codeVerifier = crypto.randomBytes(48).toString('base64url');
      const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
      const expiresAt = Date.now() + 600_000;

      const authUrl = new URL(`${env.url}/auth/v1/authorize`);
      authUrl.searchParams.set('provider', 'google');
      authUrl.searchParams.set('redirect_to', redirectTo);
      authUrl.searchParams.set('code_challenge', codeChallenge);
      authUrl.searchParams.set('code_challenge_method', 's256');
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'select_account');

      pruneExpiredState();
      oauthFlows.set(flowId, {
        intent,
        handshakeId,
        safeNext,
        codeVerifier,
        pkceCookies: [],
        expiresAt,
      });

      if (handshakeId) {
        oauthHandshakes.set(handshakeId, {
          status: 'pending',
          intent,
          expiresAt,
        });
      }

      const encryptedFlowToken = encodeEncryptedFlowCookie({
        f: flowId,
        v: codeVerifier,
        i: intent,
        h: handshakeId,
        n: safeNext,
        e: expiresAt,
      });

      const isHttps = isHttpsRequest(req);
      appendSetCookieHeaders(res, [
        serializeCookieHeader(FLOW_COOKIE, flowId, {
          path: '/auth/callback',
          httpOnly: true,
          sameSite: 'lax',
          secure: isHttps,
          maxAge: 600,
        }),
        serializeCookieHeader(FLOW_STATE_COOKIE, encryptedFlowToken, {
          path: '/auth/callback',
          httpOnly: true,
          sameSite: 'lax',
          secure: isHttps,
          maxAge: 600,
        }),
      ]);

      logSafeAuthDiagnostic({
        method: 'google_oauth_start',
        stage: 'redirect_to_supabase_oauth',
        intent,
        hasSession: false,
        callbackCompleted: false,
        redirectDestination: `${authUrl.origin}/auth/v1/authorize`,
      });

      res.redirect(302, authUrl.toString());
    } catch (err) {
      console.error('Google OAuth initiation failed:', err);
      fail(err instanceof Error ? err.message : 'Network error starting Google sign-in.');
    }
  });

  // ── 8. Cross-Device Email Verification & Password Recovery ─────────────────
  app.get(['/auth/confirm', '/auth/confirm/'], async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const tokenHash =
      typeof req.query.token_hash === 'string'
        ? req.query.token_hash.trim()
        : typeof req.query.token === 'string'
          ? req.query.token.trim()
          : '';
    const rawType = typeof req.query.type === 'string' ? req.query.type : 'email';
    const safeNext = validateSafeNextPath(req.query.next);
    const hashChecked = req.query.hash_checked === '1';
    const rawError =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';

    if (rawError) {
      const classified = classifyAuthError(rawError);
      const params = new URLSearchParams({
        status: 'error',
        reason: classified.code,
        type: rawType,
      });
      res.redirect(302, `/auth/verify?${params.toString()}`);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    if (!tokenHash && code) {
      const qs = new URLSearchParams({ code });
      if (rawType) qs.set('type', rawType);
      if (safeNext !== '/') qs.set('next', safeNext);
      res.redirect(302, `/auth/callback?${qs.toString()}`);
      return;
    }

    if (!tokenHash && !code && !hashChecked) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(renderHashInspectBridgePage('', safeNext, '/auth/confirm'));
      return;
    }

    await handleTokenHashVerification(req, res, tokenHash, rawType, safeNext);
  });

  // ── 9. Unified SSR OAuth & PKCE Callback ───────────────────────────────────
  app.get(['/auth/callback', '/auth/callback/'], async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    pruneExpiredState();

    const queryFlow = typeof req.query.flow === 'string' ? req.query.flow.trim() : '';
    const cookieFlow = readCookie(req, FLOW_COOKIE);
    const encryptedCookieState = decodeEncryptedFlowCookie(readCookie(req, FLOW_STATE_COOKIE));
    const flowId = HEX_64_REGEX.test(queryFlow)
      ? queryFlow
      : HEX_64_REGEX.test(cookieFlow)
        ? cookieFlow
        : encryptedCookieState?.flowId || '';
    const memoryFlowState = flowId ? oauthFlows.get(flowId) : undefined;
    const flowState: OAuthFlowState | undefined =
      memoryFlowState ??
      (encryptedCookieState && (!flowId || encryptedCookieState.flowId === flowId)
        ? encryptedCookieState
        : undefined);

    const handshakeId = flowState?.handshakeId || '';
    const safeNext = validateSafeNextPath(req.query.next || flowState?.safeNext);
    const hashChecked = req.query.hash_checked === '1';
    const authType = typeof req.query.type === 'string' ? req.query.type.trim().toLowerCase() : '';

    // Support token_hash arriving on /auth/callback seamlessly
    const tokenHash =
      typeof req.query.token_hash === 'string' ? req.query.token_hash.trim() : '';
    if (tokenHash && !handshakeId) {
      clearFlowCookie(req, res);
      await handleTokenHashVerification(req, res, tokenHash, authType || 'email', safeNext);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const rawOAuthError =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : '';

    if (!rawOAuthError && !code && !hashChecked) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(renderHashInspectBridgePage(handshakeId, safeNext, '/auth/callback', flowId));
      return;
    }

    clearFlowCookie(req, res);

    const finishError = (
      rawMessage: string,
      override?: { code: string; message: string; suggestedEmail?: string; targetHandshakeId?: string }
    ) => {
      if (flowId) oauthFlows.delete(flowId);
      const classified = override
        ? { code: override.code, message: override.message }
        : classifyAuthError(rawMessage);
      const effectiveHandshake = override?.targetHandshakeId || handshakeId;

      if (effectiveHandshake) {
        const existing = oauthHandshakes.get(effectiveHandshake);
        if (existing?.status === 'ok') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.status(200).send(renderPopupCompletionPage(effectiveHandshake, true));
          return;
        }
        oauthHandshakes.set(effectiveHandshake, {
          status: 'error',
          error: classified.message,
          errorCode: classified.code,
          ...(override?.suggestedEmail ? { suggestedEmail: override.suggestedEmail } : {}),
          expiresAt: Date.now() + 60_000,
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(200).send(renderPopupCompletionPage(effectiveHandshake, false));
        return;
      }

      if (classified.code === 'pkce_mismatch' || classified.code === 'expired' || classified.code === 'used') {
        const params = new URLSearchParams({
          status: 'error',
          reason: classified.code,
          ...(authType ? { type: authType } : {}),
        });
        res.redirect(302, `/auth/verify?${params.toString()}`);
        return;
      }

      const params = new URLSearchParams({
        auth_error: classified.message,
        auth_code: classified.code,
        ...(override?.suggestedEmail ? { auth_email: override.suggestedEmail } : {}),
      });
      res.redirect(302, `/?${params.toString()}`);
    };

    if (rawOAuthError) return finishError(rawOAuthError);
    if (!code) return finishError('Missing authorization code in callback.');
    const env = getSupabaseEnv();
    if (!env) return finishError('network');

    try {
      const codeHash = hashAuthCode(code);
      const existingExchange = codeExchangeCache.get(codeHash);

      const resolvedHandshakeId = handshakeId || existingExchange?.handshakeId || '';
      const effectiveIntent: OAuthIntent =
        existingExchange?.intent ??
        flowState?.intent ??
        (resolvedHandshakeId ? oauthHandshakes.get(resolvedHandshakeId)?.intent : undefined) ??
        'signin';

      // Inject server-held PKCE verifier cookies as fallback (used by linkIdentity / legacy PKCE flows)
      const supabase = createExpressSSRClient(req, res, {
        forceLaxCookies: true,
        extraCookies: flowState?.pkceCookies,
      });

      let exchangeResult: CodeExchangeResult;
      if (existingExchange) {
        exchangeResult = await existingExchange.promise;
        if (exchangeResult.ok) {
          await supabase.auth
            .setSession({
              access_token: exchangeResult.accessToken,
              refresh_token: exchangeResult.refreshToken,
            })
            .catch(() => {});
        }
      } else {
        const exchangePromise: Promise<CodeExchangeResult> = (async (): Promise<CodeExchangeResult> => {
          // Prefer direct RFC 7636 PKCE exchange with the exact server-held codeVerifier for this flowId
          if (flowState?.codeVerifier) {
            const tokenRes = await fetch(`${env.url}/auth/v1/token?grant_type=pkce`, {
              method: 'POST',
              headers: {
                apikey: env.publishableKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                auth_code: code,
                code_verifier: flowState.codeVerifier,
              }),
            });
            const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
              access_token?: string;
              refresh_token?: string;
              user?: User;
              msg?: string;
              error_description?: string;
              error?: string;
            };
            if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.refresh_token || !tokenJson.user) {
              return {
                ok: false as const,
                rawError:
                  tokenJson.msg ||
                  tokenJson.error_description ||
                  tokenJson.error ||
                  `Could not exchange authorization code (HTTP ${tokenRes.status}).`,
              };
            }
            // Write official @supabase/ssr session cookies onto the response
            await supabase.auth
              .setSession({
                access_token: tokenJson.access_token,
                refresh_token: tokenJson.refresh_token,
              })
              .catch(() => {});
            return {
              ok: true as const,
              accessToken: tokenJson.access_token,
              refreshToken: tokenJson.refresh_token,
              user: tokenJson.user,
            };
          }

          // Fallback for linkIdentity or non-flow PKCE callbacks using @supabase/ssr cookies
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          if (error || !data.session || !data.user) {
            return {
              ok: false as const,
              rawError: error?.message || 'Could not exchange authorization code.',
            };
          }
          return {
            ok: true as const,
            accessToken: data.session.access_token,
            refreshToken: data.session.refresh_token,
            user: data.user,
          };
        })();

        codeExchangeCache.set(codeHash, {
          promise: exchangePromise,
          handshakeId: resolvedHandshakeId,
          intent: effectiveIntent,
          expiresAt: Date.now() + 90_000,
        });

        exchangeResult = await exchangePromise;
        if (!exchangeResult.ok) {
          // If a duplicate browser hit arrived after an earlier request already established a valid SSR session,
          // recover gracefully instead of showing flow_state_not_found.
          const lowerErr = exchangeResult.rawError.toLowerCase();
          if (lowerErr.includes('flow state') || lowerErr.includes('invalid_grant')) {
            const { data: existingUser } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
            const { data: existingSess } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
            if (existingUser.user && existingSess.session) {
              exchangeResult = {
                ok: true,
                accessToken: existingSess.session.access_token,
                refreshToken: existingSess.session.refresh_token,
                user: existingUser.user,
              };
              codeExchangeCache.set(codeHash, {
                promise: Promise.resolve(exchangeResult),
                handshakeId: resolvedHandshakeId,
                intent: effectiveIntent,
                expiresAt: Date.now() + 90_000,
              });
            } else {
              codeExchangeCache.delete(codeHash);
            }
          } else {
            codeExchangeCache.delete(codeHash);
          }
        }
      }

      if (flowId) oauthFlows.delete(flowId);

      if (!exchangeResult.ok) {
        if (exchangeResult.overrideCode && exchangeResult.overrideMessage) {
          return finishError(exchangeResult.overrideCode, {
            code: exchangeResult.overrideCode,
            message: exchangeResult.overrideMessage,
            suggestedEmail: exchangeResult.suggestedEmail,
            targetHandshakeId: resolvedHandshakeId,
          });
        }
        logSafeAuthDiagnostic({
          method: 'google_callback',
          stage: 'code_exchange_failed',
          intent: effectiveIntent,
          supabaseErrorCode: classifyAuthError(exchangeResult.rawError).code,
          supabaseErrorMessage: exchangeResult.rawError,
          hasSession: false,
          callbackCompleted: false,
        });
        return finishError(exchangeResult.rawError);
      }

      // Enforce Sign In vs Create Account separation for Google OAuth
      if (effectiveIntent === 'signin' && isNewlyCreatedOAuthAccount(exchangeResult.user)) {
        const rejectedEmail = exchangeResult.user.email ?? undefined;
        // Retain rejection in codeExchangeCache so duplicate callback hits never re-call Supabase
        codeExchangeCache.set(codeHash, {
          promise: Promise.resolve({
            ok: false,
            rawError: 'account_not_found_google',
            overrideCode: 'account_not_found_google',
            overrideMessage: 'Account not found. Please create an account first.',
            suggestedEmail: rejectedEmail,
          }),
          handshakeId: resolvedHandshakeId,
          intent: effectiveIntent,
          expiresAt: Date.now() + 90_000,
        });
        await rollbackUnregisteredGoogleUser(exchangeResult.accessToken, supabase, res);
        logSafeAuthDiagnostic({
          method: 'google_callback',
          stage: 'unregistered_google_signin_rejected',
          intent: effectiveIntent,
          supabaseErrorCode: 'account_not_found_google',
          hasSession: false,
          callbackCompleted: true,
        });
        return finishError('account_not_found_google', {
          code: 'account_not_found_google',
          message: 'Account not found. Please create an account first.',
          suggestedEmail: rejectedEmail,
          targetHandshakeId: resolvedHandshakeId,
        });
      }

      // Stamp folio_signup_confirmed via stateless client so SSR Set-Cookie headers stay clean
      const userMeta = (exchangeResult.user.user_metadata ?? {}) as Record<string, unknown>;
      if (userMeta.folio_signup_confirmed !== true) {
        const metaClient = createUserSupabaseClient(exchangeResult.accessToken);
        await metaClient.auth.updateUser({ data: { folio_signup_confirmed: true } }).catch(() => {});
      }

      if (resolvedHandshakeId) {
        oauthHandshakes.set(resolvedHandshakeId, {
          status: 'ok',
          intent: effectiveIntent,
          accessToken: exchangeResult.accessToken,
          refreshToken: exchangeResult.refreshToken,
          authType: authType || 'oauth',
          expiresAt: Date.now() + 120_000,
        });
        logSafeAuthDiagnostic({
          method: 'google_callback',
          stage: 'callback_popup_handshake_ready',
          intent: effectiveIntent,
          hasSession: true,
          callbackCompleted: true,
          redirectDestination: 'popup_postMessage_claim',
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(200).send(renderPopupCompletionPage(resolvedHandshakeId, true));
        return;
      }

      const finalDest =
        authType === 'recovery'
          ? '/?recovery=1'
          : authType === 'signup' || authType === 'email'
            ? `${safeNext}${safeNext.includes('?') ? '&' : '?'}verified=1`
            : safeNext;

      logSafeAuthDiagnostic({
        method: 'google_callback',
        stage: 'callback_redirect_to_dashboard',
        intent: effectiveIntent,
        hasSession: true,
        callbackCompleted: true,
        redirectDestination: finalDest,
      });
      res.redirect(302, finalDest);
    } catch (err) {
      console.error('Supabase SSR callback code exchange failed:', err);
      finishError(err instanceof Error ? err.message : 'network');
    }
  });

  // ── 10. Implicit Hash-Fragment Completion (Email & OAuth Fallback) ─────────
  app.post('/auth/callback/complete-hash', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;

    pruneExpiredState();
    const parsed = completeHashSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid session payload.' });
    }

    const cookieFlow = readCookie(req, FLOW_COOKIE);
    const flowId = parsed.data.flowId || (HEX_64_REGEX.test(cookieFlow) ? cookieFlow : '');
    const flowState = flowId ? oauthFlows.get(flowId) : undefined;
    if (flowId) oauthFlows.delete(flowId);
    clearFlowCookie(req, res);

    const handshakeId = flowState?.handshakeId || '';

    if (!isSupabaseConfigured()) {
      return res.status(503).json({ ok: false, error: 'Authentication service is not configured.' });
    }

    try {
      const userClient = createUserSupabaseClient(parsed.data.accessToken);
      const { data: userData, error: userErr } = await userClient.auth.getUser(parsed.data.accessToken);
      if (userErr || !userData.user) {
        const classified = classifyAuthError(userErr?.message || 'Invalid session token');
        if (handshakeId) {
          oauthHandshakes.set(handshakeId, {
            status: 'error',
            error: classified.message,
            errorCode: classified.code,
            expiresAt: Date.now() + 60_000,
          });
        }
        return res.status(401).json({ ok: false, error: classified.message });
      }

      const supabase = createExpressSSRClient(req, res, { forceLaxCookies: true });
      const effectiveIntent: OAuthIntent =
        flowState?.intent ??
        (handshakeId ? oauthHandshakes.get(handshakeId)?.intent : undefined) ??
        'signin';

      const isEmailFlow =
        parsed.data.authType === 'signup' ||
        parsed.data.authType === 'email' ||
        parsed.data.authType === 'recovery';

      if (!isEmailFlow && effectiveIntent === 'signin' && isNewlyCreatedOAuthAccount(userData.user)) {
        const rejectedEmail = userData.user.email ?? undefined;
        await rollbackUnregisteredGoogleUser(parsed.data.accessToken, supabase, res);
        const msg = 'Account not found. Please create an account first.';
        if (handshakeId) {
          oauthHandshakes.set(handshakeId, {
            status: 'error',
            error: msg,
            errorCode: 'account_not_found_google',
            ...(rejectedEmail ? { suggestedEmail: rejectedEmail } : {}),
            expiresAt: Date.now() + 60_000,
          });
        }
        return res.status(404).json({
          ok: false,
          code: 'account_not_found_google',
          error: msg,
          ...(rejectedEmail ? { suggestedEmail: rejectedEmail } : {}),
        });
      }

      await supabase.auth.setSession({
        access_token: parsed.data.accessToken,
        refresh_token: parsed.data.refreshToken,
      });

      const userMeta = (userData.user.user_metadata ?? {}) as Record<string, unknown>;
      if (userMeta.folio_signup_confirmed !== true) {
        await userClient.auth.updateUser({ data: { folio_signup_confirmed: true } }).catch(() => {});
      }

      if (handshakeId) {
        oauthHandshakes.set(handshakeId, {
          status: 'ok',
          intent: effectiveIntent,
          accessToken: parsed.data.accessToken,
          refreshToken: parsed.data.refreshToken,
          authType: parsed.data.authType || 'oauth',
          expiresAt: Date.now() + 120_000,
        });
      }

      logSafeAuthDiagnostic({
        method: isEmailFlow ? 'email_verify' : 'google_callback',
        stage: 'complete_hash_succeeded',
        intent: effectiveIntent,
        hasSession: true,
        callbackCompleted: true,
        redirectDestination: parsed.data.authType === 'recovery' ? '/?recovery=1' : isEmailFlow ? '/?verified=1' : '/',
      });

      return res.json({ ok: true });
    } catch (err) {
      console.error('Hash callback completion failed:', err);
      return res.status(500).json({ ok: false, error: 'Could not verify authentication session.' });
    }
  });

  // ── 11. Single-Use Popup OAuth Handshake Claim (Iframe Bridge) ─────────────
  app.post('/api/auth/oauth/claim', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;

    const parsed = claimSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ status: 'error', error: 'Invalid sign-in session identifier.' });
    }

    pruneExpiredState();
    const record = oauthHandshakes.get(parsed.data.handshakeId);
    if (!record) {
      return res.status(404).json({
        status: 'expired',
        error: 'Sign-in session expired. Please click Sign in with Google again.',
      });
    }

    if (record.status === 'pending') {
      return res.json({ status: 'pending' });
    }

    oauthHandshakes.delete(parsed.data.handshakeId);

    if (record.status === 'error') {
      return res.json({
        status: 'error',
        error: record.error || 'Google sign-in failed. Please try again.',
        errorCode: record.errorCode || 'invalid',
        ...(record.suggestedEmail ? { suggestedEmail: record.suggestedEmail } : {}),
      });
    }

    if (!record.accessToken || !record.refreshToken) {
      return res.json({
        status: 'error',
        error: 'Sign-in did not produce a valid session. Please try again.',
      });
    }

    if (isSupabaseConfigured()) {
      try {
        const supabase = createExpressSSRClient(req, res, { forceCrossSiteCookies: true });
        await supabase.auth.setSession({
          access_token: record.accessToken,
          refresh_token: record.refreshToken,
        });
      } catch {
        // Browser client also calls setSession directly
      }
    }

    logSafeAuthDiagnostic({
      method: 'google_claim',
      stage: 'handshake_claim_succeeded',
      intent: record.intent ?? null,
      hasSession: true,
      callbackCompleted: true,
      redirectDestination: '/',
    });

    return res.json({
      status: 'ok',
      accessToken: record.accessToken,
      refreshToken: record.refreshToken,
      authType: record.authType || 'oauth',
    });
  });

  // ── 12. Direct JSON verifyOtp Endpoint (Dedicated /auth/verify Page) ───────
  app.post('/api/auth/verify-otp', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;
    if (!isSupabaseConfigured()) {
      return res.status(503).json({
        ok: false,
        reason: 'network',
        error: 'Authentication service is not configured.',
      });
    }

    const parsed = verifyOtpSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        reason: 'missing',
        error: 'Verification link is missing a valid token. Please use the full link from your email.',
      });
    }

    try {
      const supabase = createExpressSSRClient(req, res);
      const { data, error } = await supabase.auth.verifyOtp({
        token_hash: parsed.data.tokenHash,
        type: parsed.data.type,
      });

      if (error || !data.session) {
        const classified = classifyAuthError(error?.message || 'Invalid verification token');
        return res.status(400).json({
          ok: false,
          reason: classified.code,
          error: classified.message,
        });
      }

      return res.json({
        ok: true,
        type: parsed.data.type,
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      });
    } catch (err) {
      console.error('verify-otp endpoint failed:', err);
      return res.status(502).json({
        ok: false,
        reason: 'network',
        error: 'Could not reach the authentication service. Please try again.',
      });
    }
  });

  // ── 13. Verified Google Account Linking (linkIdentity via ?flow=<id>) ──────
  app.post('/api/auth/link/google', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    if (!verifyAllowedOrigin(req, res)) return;

    const env = getSupabaseEnv();
    if (!env) {
      return res.status(503).json({ error: 'Authentication service is not configured.' });
    }

    const parsed = linkGoogleRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid link request parameters.' });
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ') && !req.headers.cookie) {
      return res.status(401).json({ error: 'You must be signed in to link a Google account.' });
    }

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const baseCallback = canonicalAppUrl ? `${canonicalAppUrl}/auth/callback` : '';
    if (!baseCallback || !isAllowedRedirectUrl(baseCallback, req)) {
      return res.status(400).json({ error: 'Could not determine an allowed callback URL.' });
    }

    try {
      const bearerToken = authHeader?.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
      const authClient = bearerToken
        ? createUserSupabaseClient(bearerToken)
        : createExpressSSRClient(req, res);

      const { data: userData, error: userErr } = bearerToken
        ? await authClient.auth.getUser(bearerToken)
        : await authClient.auth.getUser();

      if (userErr || !userData.user) {
        return res.status(401).json({ error: 'Your session has expired. Please sign in again.' });
      }
      if (!userData.user.email_confirmed_at) {
        return res.status(403).json({
          error: 'Verify your email address before linking another sign-in method.',
        });
      }
      if ((userData.user.identities ?? []).some((id) => id.provider === 'google')) {
        return res.status(409).json({
          code: 'already_linked',
          error: 'Google is already connected to your Folio account.',
        });
      }

      let sessionAccessToken = bearerToken;
      let sessionRefreshToken = parsed.data.refreshToken || '';
      if (!sessionAccessToken || !sessionRefreshToken) {
        const ssrClient = createExpressSSRClient(req, res);
        const { data: sessData } = await ssrClient.auth.getSession();
        sessionAccessToken = sessionAccessToken || sessData.session?.access_token || '';
        sessionRefreshToken = sessionRefreshToken || sessData.session?.refresh_token || '';
      }

      if (!sessionAccessToken || !sessionRefreshToken) {
        return res.status(401).json({
          error: 'Active session tokens are required to link Google. Please sign in again.',
        });
      }

      pruneExpiredState();
      const ticket = crypto.randomBytes(32).toString('hex');
      const handshakeId = parsed.data.handshakeId || '';

      pendingLinkTickets.set(ticket, {
        accessToken: sessionAccessToken,
        refreshToken: sessionRefreshToken,
        handshakeId,
        expiresAt: Date.now() + 60_000,
      });

      if (handshakeId) {
        oauthHandshakes.set(handshakeId, {
          status: 'pending',
          intent: 'link',
          expiresAt: Date.now() + 300_000,
        });
      }

      return res.json({
        ok: true,
        linkUrl: `/auth/link/google?ticket=${ticket}`,
      });
    } catch (err) {
      console.error('Google link preflight failed:', err);
      return res.status(500).json({
        error: 'Could not prepare Google account linking. Please try again.',
      });
    }
  });

  app.get(['/auth/link/google', '/auth/link/google/'], async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    pruneExpiredState();

    const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const ticket = HEX_64_REGEX.test(rawTicket) ? pendingLinkTickets.get(rawTicket) : undefined;
    if (ticket) pendingLinkTickets.delete(rawTicket);

    const handshakeId = ticket?.handshakeId || '';

    const fail = (rawErr: string) => {
      const classified = classifyAuthError(rawErr);
      if (handshakeId) {
        oauthHandshakes.set(handshakeId, {
          status: 'error',
          error: classified.message,
          errorCode: classified.code,
          expiresAt: Date.now() + 60_000,
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.status(200).send(renderPopupCompletionPage(handshakeId, false));
        return;
      }
      const params = new URLSearchParams({
        auth_error: classified.message,
        auth_code: classified.code,
      });
      res.redirect(302, `/?${params.toString()}`);
    };

    const env = getSupabaseEnv();
    if (!env) return fail('Supabase environment variables are not configured.');
    if (!ticket) return fail('Linking request expired. Please click Connect Google again.');

    const canonicalAppUrl = resolveCanonicalAppUrl(req);
    const flowId = crypto.randomBytes(32).toString('hex');
    const redirectTo = canonicalAppUrl ? `${canonicalAppUrl}/auth/callback?flow=${flowId}` : '';
    if (!redirectTo || !isAllowedRedirectUrl(redirectTo, req)) {
      return fail('Could not determine an allowed OAuth callback URL.');
    }

    try {
      const capturedPkceCookies: Array<{ name: string; value: string }> = [];
      const supabase = createExpressSSRClient(req, res, {
        forceLaxCookies: true,
        onCookiesSet(written) {
          for (const c of written) {
            if (c.value) {
              capturedPkceCookies.push({ name: c.name, value: c.value });
            }
          }
        },
      });

      const { error: sessErr } = await supabase.auth.setSession({
        access_token: ticket.accessToken,
        refresh_token: ticket.refreshToken,
      });
      if (sessErr) return fail(sessErr.message);

      const { data, error } = await supabase.auth.linkIdentity({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: { prompt: 'select_account' },
        },
      });

      if (error || !data?.url) {
        return fail(error?.message || 'Could not start Google account linking.');
      }

      const authUrl = new URL(data.url);
      if (authUrl.origin !== new URL(env.url).origin) {
        return fail('Unexpected OAuth redirect origin returned by authentication service.');
      }

      oauthFlows.set(flowId, {
        intent: 'link',
        handshakeId,
        safeNext: '/',
        pkceCookies: capturedPkceCookies,
        expiresAt: Date.now() + 300_000,
      });

      appendSetCookieHeaders(res, [
        serializeCookieHeader(FLOW_COOKIE, flowId, {
          path: '/auth/callback',
          httpOnly: true,
          sameSite: 'lax',
          secure: isHttpsRequest(req),
          maxAge: 300,
        }),
      ]);

      res.redirect(302, authUrl.toString());
    } catch (err) {
      console.error('Google linkIdentity initiation failed:', err);
      fail(err instanceof Error ? err.message : 'network');
    }
  });
}
