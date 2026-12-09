import React, { useState } from 'react';
import { ArrowRight, Loader2, Moon, Sun } from 'lucide-react';
import { AuthActionError, useAuth } from '../context/AuthContext';
import { BrandMark, Button, Input, PasswordInput } from './ui/Primitives';

type AuthMode = 'signin' | 'signup' | 'reset';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapSupabaseAuthError(error: unknown): string {
  if (error instanceof AuthActionError) {
    return error.message;
  }
  const msg = error instanceof Error ? error.message : '';
  const lower = msg.toLowerCase();

  if (lower.includes('invalid login credentials') || lower.includes('invalid_credentials')) {
    return 'Incorrect email or password. Please try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Your email address is not verified yet. Please check your inbox and click the confirmation link before signing in.';
  }
  if (lower.includes('user already registered') || lower.includes('already exists')) {
    return 'An account with this email already exists. Sign in with Google or your password, or use Forgot password to add a password.';
  }
  if (lower.includes('password should be at least') || lower.includes('weak password')) {
    return 'Password must be at least 6 characters long.';
  }
  if (lower.includes('same password') || lower.includes('different from the old password')) {
    return 'Please choose a new password that is different from your current password.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a moment before trying again.';
  }
  if (lower.includes('provider is not enabled') || lower.includes('unsupported provider')) {
    return 'Google sign-in is not enabled in your Supabase Auth settings yet. Enable Google under Authentication → Providers in Supabase Dashboard.';
  }
  if (
    lower.includes('google sign-in') ||
    lower.includes('oauth') ||
    lower.includes('flow state') ||
    lower.includes('sign-in session') ||
    lower.includes('unable to exchange external code') ||
    lower.includes('database error saving new user')
  ) {
    return msg;
  }
  if (lower.includes('code verifier') || lower.includes('pkce')) {
    return 'This link was opened in a different browser or device from where you started. Try signing in directly or request a fresh confirmation email.';
  }
  if (
    lower.includes('otp_expired') ||
    lower.includes('email link') ||
    lower.includes('verification link') ||
    (lower.includes('expired') && (lower.includes('token') || lower.includes('otp') || lower.includes('confirm')))
  ) {
    return 'This verification link has expired. Enter your email above and click Resend verification email to get a fresh link.';
  }
  if (lower.includes('access_denied') || lower.includes('cancel')) {
    return 'Google sign-in was cancelled.';
  }
  if (lower.includes('fetch failed') || lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Network error while reaching the authentication service. Check your connection and try again.';
  }
  if (lower.includes('invalid email') || lower.includes('unable to validate email')) {
    return 'Please enter a valid email address.';
  }
  return msg || 'Authentication failed. Please try again.';
}

export const AuthScreen: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resendConfirmationEmail,
    sendPasswordReset,
    completePasswordRecovery,
    cancelPasswordRecovery,
    isPasswordRecovery,
    configError,
    oauthError,
    oauthErrorCode,
    oauthSuggestedEmail,
    clearOAuthError,
    resolvedTheme,
    setTheme,
  } = useAuth();

  const [mode, setMode] = useState<AuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [busyAction, setBusyAction] = useState<'google' | 'form' | null>(null);
  const [resending, setResending] = useState(false);
  const [showResendOption, setShowResendOption] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [suggestedSignupEmail, setSuggestedSignupEmail] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = busyAction !== null;
  const activeError = error || oauthError;
  const activeErrorCode = errorCode || oauthErrorCode;
  const activeSuggestedEmail = suggestedSignupEmail || oauthSuggestedEmail;
  const isAccountNotFound =
    activeErrorCode === 'account_not_found' || activeErrorCode === 'account_not_found_google';
  const canResendVerification =
    showResendOption ||
    activeErrorCode === 'email_not_confirmed' ||
    Boolean(activeError && /verification link|confirmation email|confirm your email|not verified/i.test(activeError));

  const switchMode = (nextMode: AuthMode, prefillEmail?: string | null) => {
    if (busy) return;
    setMode(nextMode);
    if (prefillEmail && prefillEmail.trim()) {
      setEmail(prefillEmail.trim());
    }
    setError(null);
    setErrorCode(null);
    setSuggestedSignupEmail(null);
    clearOAuthError();
    setNotice(null);
    setShowResendOption(false);
  };

  const handleGoogle = async () => {
    if (busy) return;
    setError(null);
    setErrorCode(null);
    setSuggestedSignupEmail(null);
    clearOAuthError();
    setNotice(null);
    setShowResendOption(false);
    setBusyAction('google');
    try {
      await signInWithGoogle(mode === 'signup' ? 'signup' : 'signin');
    } catch (err) {
      if (err instanceof AuthActionError) {
        setError(err.message);
        setErrorCode(err.code);
        if (err.suggestedEmail) {
          setSuggestedSignupEmail(err.suggestedEmail);
        }
      } else {
        setError(mapSupabaseAuthError(err));
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendConfirmation = async () => {
    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setError('Enter a valid email address above first so we know where to send the link.');
      return;
    }
    setError(null);
    setResending(true);
    try {
      await resendConfirmationEmail(trimmedEmail);
      setNotice('A fresh verification link has been sent to your inbox.');
    } catch (err) {
      setError(mapSupabaseAuthError(err));
    } finally {
      setResending(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    setError(null);
    setErrorCode(null);
    setSuggestedSignupEmail(null);
    clearOAuthError();
    setNotice(null);
    setShowResendOption(false);

    if (isPasswordRecovery) {
      if (password.length < 6) {
        setError('New password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else {
      const trimmedEmail = email.trim();
      if (!EMAIL_PATTERN.test(trimmedEmail)) {
        setError('Please enter a valid email address.');
        return;
      }
      if (mode === 'signup' && !displayName.trim()) {
        setError('Please enter your name.');
        return;
      }
      if (mode === 'signin' && !password) {
        setError('Please enter your password.');
        return;
      }
      if (mode === 'signup' && password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
    }

    setBusyAction('form');
    try {
      if (isPasswordRecovery) {
        await completePasswordRecovery(password);
        setPassword('');
        setConfirmPassword('');
        return;
      }

      if (mode === 'signin') {
        await signInWithEmail(email.trim(), password);
      } else if (mode === 'signup') {
        const result = await signUpWithEmail(email.trim(), password, displayName);
        if (result.alreadyRegistered) {
          setNotice(
            'An account with this email already exists. Sign in with Google or your password, or use Forgot password to add a password to your existing account.'
          );
          setMode('signin');
          setPassword('');
        } else if (result.needsEmailConfirmation) {
          setNotice(
            'Account created! Please check your inbox and click the verification link to activate your account before signing in.'
          );
          setShowResendOption(true);
          setPassword('');
        }
      } else {
        await sendPasswordReset(email);
        setNotice(
          'Password reset instructions have been sent to your email. You can also use this link to add a password to a Google account.'
        );
      }
    } catch (err) {
      if (err instanceof AuthActionError) {
        setError(err.message);
        setErrorCode(err.code);
        if (err.code === 'email_not_confirmed') {
          setShowResendOption(true);
        }
      } else {
        const mapped = mapSupabaseAuthError(err);
        setError(mapped);
        if (mapped.toLowerCase().includes('confirm your email') || mapped.toLowerCase().includes('not verified')) {
          setShowResendOption(true);
        }
      }
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-transparent text-neutral-900 dark:text-neutral-100">
      <header className="flex items-center justify-between px-5 sm:px-6 py-4 max-w-5xl w-full mx-auto">
        <div className="flex items-center gap-2.5">
          <BrandMark size={28} />
          <span className="font-display font-bold text-base tracking-tight">Folio</span>
        </div>
        <button
          type="button"
          onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
          aria-label="Toggle color theme"
          className="h-9 w-9 flex items-center justify-center rounded-xl border border-neutral-200/90 dark:border-[#242836] bg-white dark:bg-[#12141B] text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-[#1A1E2A] shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors cursor-pointer"
        >
          {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[410px]">
          <div className="mb-7">
            <h1 className="text-2xl sm:text-[26px] font-bold tracking-tight text-neutral-900 dark:text-neutral-50 leading-tight">
              {isPasswordRecovery
                ? 'Choose a new password'
                : mode === 'signin'
                  ? 'Sign in to your library'
                  : mode === 'signup'
                    ? 'Create your personal library'
                    : 'Reset your password'}
            </h1>
            <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              {isPasswordRecovery
                ? 'Set a password below to access your Folio library with email and password.'
                : mode === 'reset'
                  ? 'Enter your verified email and we will send a secure link to set or reset your password.'
                  : 'Save anything. Organize everything. Find anything - synced privately across all your devices.'}
            </p>
          </div>

          <div className="bg-white dark:bg-[#12141B] border border-neutral-200/90 dark:border-[#222633] rounded-2xl p-5 sm:p-6 shadow-[0_12px_36px_-16px_rgba(15,23,42,0.12)] dark:shadow-[0_16px_40px_-16px_rgba(0,0,0,0.55)] space-y-5">
            {!isPasswordRecovery && mode !== 'reset' && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className="grid grid-cols-2 p-1 rounded-xl bg-neutral-100/90 dark:bg-[#0C0E14] border border-neutral-200/70 dark:border-[#1E222E]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  onClick={() => switchMode('signin')}
                  disabled={busy}
                  className={`h-8.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'signin'
                      ? 'bg-white dark:bg-[#1A1E2A] text-neutral-900 dark:text-neutral-50 shadow-2xs'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => switchMode('signup')}
                  disabled={busy}
                  className={`h-8.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-white dark:bg-[#1A1E2A] text-neutral-900 dark:text-neutral-50 shadow-2xs'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
                  }`}
                >
                  Create account
                </button>
              </div>
            )}

            {configError && (
              <div className="text-xs text-amber-900 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3.5 py-2.5 leading-relaxed">
                {configError}
              </div>
            )}

            {!isPasswordRecovery && mode !== 'reset' && (
              <>
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  onClick={handleGoogle}
                  disabled={busy || Boolean(configError)}
                >
                  {busyAction === 'google' ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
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
                  )}
                  <span>
                    {busyAction === 'google'
                      ? 'Connecting to Google…'
                      : mode === 'signup'
                        ? 'Sign up with Google'
                        : 'Sign in with Google'}
                  </span>
                </Button>

                <div className="relative flex items-center">
                  <div className="flex-1 border-t border-neutral-200 dark:border-[#23262F]" />
                  <span className="px-3 text-xs text-neutral-400 dark:text-neutral-500">or with email</span>
                  <div className="flex-1 border-t border-neutral-200 dark:border-[#23262F]" />
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
              {isPasswordRecovery ? (
                <>
                  <div>
                    <label
                      htmlFor="recovery-password"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                    >
                      New password
                    </label>
                    <PasswordInput
                      id="recovery-password"
                      placeholder="At least 6 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      disabled={busy}
                      required
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="recovery-confirm-password"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                    >
                      Confirm password
                    </label>
                    <PasswordInput
                      id="recovery-confirm-password"
                      placeholder="Re-enter your new password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      disabled={busy}
                      required
                    />
                  </div>
                </>
              ) : (
                <>
                  {mode === 'signup' && (
                    <div>
                      <label
                        htmlFor="auth-name"
                        className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                      >
                        Name
                      </label>
                      <Input
                        id="auth-name"
                        type="text"
                        placeholder="Your name"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        autoComplete="name"
                        disabled={busy}
                        required
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5"
                    >
                      Email address
                    </label>
                    <Input
                      id="auth-email"
                      type="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoComplete="email"
                      disabled={busy}
                      required
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="auth-password"
                          className="text-xs font-medium text-neutral-700 dark:text-neutral-300"
                        >
                          Password
                        </label>
                        {mode === 'signin' && (
                          <button
                            type="button"
                            onClick={() => switchMode('reset')}
                            disabled={busy}
                            className="text-xs text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                          >
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <PasswordInput
                        id="auth-password"
                        placeholder={mode === 'signup' ? 'At least 6 characters' : 'Enter your password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                        minLength={mode === 'signup' ? 6 : undefined}
                        disabled={busy}
                        required
                      />
                    </div>
                  )}
                </>
              )}

              {activeError && (
                <div
                  role="alert"
                  className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-xl px-3.5 py-2.5 leading-relaxed space-y-1.5"
                >
                  <p>{activeError}</p>
                  {isAccountNotFound && mode !== 'signup' && (
                    <button
                      type="button"
                      onClick={() => switchMode('signup', activeSuggestedEmail || email)}
                      className="inline-flex items-center font-semibold text-violet-700 dark:text-violet-300 underline underline-offset-2 hover:text-violet-800 dark:hover:text-violet-200 cursor-pointer"
                    >
                      Create Account
                    </button>
                  )}
                </div>
              )}

              {notice && (
                <div
                  role="status"
                  className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900/60 rounded-xl px-3.5 py-2.5 leading-relaxed"
                >
                  {notice}
                </div>
              )}

              {canResendVerification && !isPasswordRecovery && (
                <button
                  type="button"
                  onClick={handleResendConfirmation}
                  disabled={resending || busy}
                  className="text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {resending ? 'Sending verification email…' : 'Resend verification email'}
                </button>
              )}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={busy || Boolean(configError)}
              >
                {busyAction === 'form' && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>
                  {busyAction === 'form'
                    ? isPasswordRecovery
                      ? 'Updating password…'
                      : mode === 'signin'
                        ? 'Signing in…'
                        : mode === 'signup'
                          ? 'Creating account…'
                          : 'Sending reset link…'
                    : isPasswordRecovery
                      ? 'Update password'
                      : mode === 'signin'
                        ? 'Sign in'
                        : mode === 'signup'
                          ? 'Create account'
                          : 'Send reset link'}
                </span>
                {busyAction !== 'form' && <ArrowRight className="w-4 h-4" />}
              </Button>

              {isPasswordRecovery && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={cancelPasswordRecovery}
                  disabled={busy}
                >
                  Continue to library instead
                </Button>
              )}
            </form>
          </div>

          {!isPasswordRecovery && mode === 'reset' && (
            <div className="mt-5 text-center text-xs text-neutral-500 dark:text-neutral-400">
              Remembered your password?{' '}
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="font-medium text-neutral-900 dark:text-neutral-100 hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
              >
                Back to sign in
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
