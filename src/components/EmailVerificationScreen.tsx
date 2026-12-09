import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Mail, Moon, Sun } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getSupabaseClient } from '../lib/supabase';
import { BrandMark, Button, Input } from './ui/Primitives';

type VerifyStatus = 'verifying' | 'success' | 'error';

const REASON_COPY: Record<string, { title: string; body: string; allowResend: boolean }> = {
  expired: {
    title: 'Verification link expired',
    body: 'This email verification link has expired for your security. Enter your email below to receive a fresh confirmation link.',
    allowResend: true,
  },
  used: {
    title: 'Link already used',
    body: 'This verification link has already been used or replaced by a newer link. If your email is already confirmed, you can sign in now.',
    allowResend: true,
  },
  missing: {
    title: 'Invalid verification link',
    body: 'The verification link is missing its confirmation token. Open the complete link from your email or request a new one below.',
    allowResend: true,
  },
  pkce_mismatch: {
    title: 'Opened in a different browser or device',
    body: 'This older confirmation link requires the same browser where you signed up. Request a fresh verification email below or try signing in directly.',
    allowResend: true,
  },
  network: {
    title: 'Connection error',
    body: 'We could not reach the authentication service to verify your link. Please check your connection and try again.',
    allowResend: true,
  },
  invalid: {
    title: 'Verification could not be completed',
    body: 'We could not validate this verification link. Try signing in or request a new confirmation email below.',
    allowResend: true,
  },
};

export const EmailVerificationScreen: React.FC<{ onBackToApp: () => void }> = ({ onBackToApp }) => {
  const { resolvedTheme, setTheme, resendConfirmationEmail, sendPasswordReset } = useAuth();

  const [status, setStatus] = useState<VerifyStatus>('verifying');
  const [reason, setReason] = useState<string>('invalid');
  const [linkType, setLinkType] = useState<string>('email');
  const [customMessage, setCustomMessage] = useState<string | null>(null);

  const [resendEmail, setResendEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const run = async () => {
      const params = new URLSearchParams(window.location.search);
      const tokenHash = (params.get('token_hash') || params.get('token') || '').trim();
      const rawType = (params.get('type') || 'email').trim().toLowerCase();
      const presetStatus = params.get('status');
      const presetReason = params.get('reason') || 'invalid';

      setLinkType(rawType);

      if (presetStatus === 'error') {
        setReason(presetReason);
        setStatus('error');
        return;
      }

      if (!tokenHash) {
        setReason('missing');
        setStatus('error');
        return;
      }

      try {
        const res = await fetch('/api/auth/verify-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({
            tokenHash,
            type: rawType === 'signup' ? 'signup' : rawType,
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          reason?: string;
          error?: string;
          type?: string;
          accessToken?: string;
          refreshToken?: string;
        };

        if (!active) return;

        if (!res.ok || !payload.ok) {
          setReason(payload.reason || 'invalid');
          if (payload.error) setCustomMessage(payload.error);
          setStatus('error');
          return;
        }

        if (payload.accessToken && payload.refreshToken) {
          const supabase = await getSupabaseClient();
          await supabase.auth.setSession({
            access_token: payload.accessToken,
            refresh_token: payload.refreshToken,
          });
        }

        if (!active) return;
        setStatus('success');

        const nextUrl = payload.type === 'recovery' ? '/?recovery=1' : '/?verified=1';
        setTimeout(() => {
          window.location.replace(nextUrl);
        }, 700);
      } catch {
        if (!active) return;
        setReason('network');
        setStatus('error');
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, []);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResendError(null);
    setResendNotice(null);
    setResending(true);
    try {
      if (linkType === 'recovery') {
        await sendPasswordReset(resendEmail);
        setResendNotice('A fresh password reset email has been sent. Check your inbox.');
      } else {
        await resendConfirmationEmail(resendEmail);
        setResendNotice('A fresh verification email has been sent. Check your inbox and open the latest link.');
      }
    } catch (err) {
      setResendError(err instanceof Error ? err.message : 'Could not resend email. Please try again.');
    } finally {
      setResending(false);
    }
  };

  const copy = REASON_COPY[reason] || REASON_COPY.invalid;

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

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-[420px]">
          <div className="bg-white dark:bg-[#12141B] border border-neutral-200/90 dark:border-[#222633] rounded-2xl p-6 shadow-[0_12px_36px_-16px_rgba(15,23,42,0.12)] dark:shadow-[0_16px_40px_-16px_rgba(0,0,0,0.55)] space-y-5">
            {status === 'verifying' && (
              <div className="py-6 text-center space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-violet-50 dark:bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center mx-auto">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
                <h1 className="text-lg font-bold tracking-tight">Verifying your email…</h1>
                <p className="text-sm text-neutral-500 dark:text-neutral-400">
                  Confirming your account and signing you into Folio.
                </p>
              </div>
            )}

            {status === 'success' && (
              <div className="py-6 text-center space-y-3">
                <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <h1 className="text-lg font-semibold tracking-tight">Email verified</h1>
                <p className="text-sm text-neutral-500 dark:text-neutral-400">
                  Opening your Folio workspace…
                </p>
              </div>
            )}

            {status === 'error' && (
              <>
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0 mt-0.5">
                    <AlertCircle className="w-4 h-4" />
                  </div>
                  <div>
                    <h1 className="text-base font-semibold tracking-tight text-neutral-900 dark:text-neutral-50">
                      {copy.title}
                    </h1>
                    <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      {customMessage || copy.body}
                    </p>
                  </div>
                </div>

                {copy.allowResend && (
                  <form onSubmit={handleResend} className="space-y-3 pt-2 border-t border-neutral-100 dark:border-[#1E212B]">
                    <div>
                      <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1.5">
                        {linkType === 'recovery' ? 'Send a new reset link' : 'Resend verification email'}
                      </label>
                      <Input
                        type="email"
                        placeholder="you@example.com"
                        value={resendEmail}
                        onChange={(e) => setResendEmail(e.target.value)}
                        autoComplete="email"
                        required
                      />
                    </div>

                    {resendError && (
                      <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">
                        {resendError}
                      </div>
                    )}

                    {resendNotice && (
                      <div className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900/60 rounded-lg px-3 py-2">
                        {resendNotice}
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      className="w-full"
                      disabled={resending}
                    >
                      <Mail className="w-4 h-4" />
                      <span>
                        {resending
                          ? 'Sending…'
                          : linkType === 'recovery'
                            ? 'Send reset link'
                            : 'Send new verification email'}
                      </span>
                    </Button>
                  </form>
                )}

                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  className="w-full"
                  onClick={onBackToApp}
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to sign in</span>
                </Button>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
