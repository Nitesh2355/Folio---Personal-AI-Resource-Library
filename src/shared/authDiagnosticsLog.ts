export type AuthLogMethod =
  | 'email_signup'
  | 'email_verify'
  | 'email_signin'
  | 'google_oauth_start'
  | 'google_callback'
  | 'google_claim'
  | 'session_boot'
  | 'session_sync'
  | 'dashboard_guard'
  | 'logout';

export interface SafeAuthDiagnosticEvent {
  method: AuthLogMethod;
  stage: string;
  supabaseErrorCode?: string | null;
  supabaseErrorMessage?: string | null;
  hasSession?: boolean;
  callbackCompleted?: boolean;
  dashboardRecognizedUser?: boolean;
  redirectDestination?: string | null;
  intent?: string | null;
  storageMode?: string | null;
}

/**
 * Strips any JWTs, long hex/base64 strings, or query parameters from diagnostic messages
 * so secrets, passwords, access tokens, and refresh tokens can never be logged.
 */
function sanitizeDiagnosticText(input: string | null | undefined): string | null {
  if (!input) return null;
  const cleaned = input
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]')
    .replace(/(access_token|refresh_token|password|token_hash|code|secret|apikey)=([^&\s]+)/gi, '$1=[redacted]')
    .replace(/\b[A-Za-z0-9_-]{36,}\b/g, '[redacted]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.length > 180 ? `${cleaned.slice(0, 177)}...` : cleaned;
}

export function logSafeAuthDiagnostic(event: SafeAuthDiagnosticEvent): void {
  const payload = {
    ts: new Date().toISOString(),
    method: event.method,
    stage: event.stage,
    code: event.supabaseErrorCode ?? null,
    detail: sanitizeDiagnosticText(event.supabaseErrorMessage),
    hasSession: Boolean(event.hasSession),
    callbackCompleted: Boolean(event.callbackCompleted),
    dashboardRecognizedUser: Boolean(event.dashboardRecognizedUser),
    redirectDestination: event.redirectDestination ?? null,
    ...(event.intent ? { intent: event.intent } : {}),
    ...(event.storageMode ? { storageMode: event.storageMode } : {}),
  };

  console.debug('[Folio Auth]', JSON.stringify(payload));
}
