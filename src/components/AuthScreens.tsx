import { AlertCircle, ArrowLeft, CheckCircle2, KeyRound, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch, exchangeGoogleSessionToken, safeParseJson } from '../api';
import { isFirebaseConfigured, signInWithGoogleFirebase } from '../firebase';
import type { Translations } from '../i18n';
import type { AppScreen, UserSession, WatchHistoryItem, WatchlistItem } from '../types';
import { BrandLogo } from './BrandLogo';

interface AuthScreensProps {
  mode: 'login' | 'register' | 'verify_email' | 'password_reset';
  t: Translations;
  pendingVerificationEmail: string;
  onSetPendingVerificationEmail: (email: string) => void;
  onNavigate: (screen: AppScreen) => void;
  onAuthenticated: (payload: {
    user: UserSession;
    token?: string;
    watchlist?: WatchlistItem[];
    history?: WatchHistoryItem[];
    needsUsernameSetup?: boolean;
  }) => void;
  onContinueAsGuest: () => void;
}

export const AuthScreens: React.FC<AuthScreensProps> = ({
  mode,
  t,
  pendingVerificationEmail,
  onSetPendingVerificationEmail,
  onNavigate,
  onAuthenticated,
  onContinueAsGuest,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(pendingVerificationEmail || '');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [newPassword, setNewPassword] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [mode]);

  useEffect(() => {
    if (pendingVerificationEmail) {
      setEmail(pendingVerificationEmail);
    }
  }, [pendingVerificationEmail]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const resp = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        requiresEmailVerification?: boolean;
        email?: string;
        resendCooldownSeconds?: number;
        user?: UserSession;
        token?: string;
        watchlist?: WatchlistItem[];
        history?: WatchHistoryItem[];
      }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        if (data.requiresEmailVerification) {
          onSetPendingVerificationEmail(data.email || email);
          setCooldown(data.resendCooldownSeconds ?? 60);
          setInfo(data.error || 'A 6-digit verification code has been sent to your email.');
          onNavigate('verify_email');
          return;
        }
        setError(parsed.error || data.error || 'Sign-in failed.');
        return;
      }
      if (!data.user) {
        setError('Invalid session payload returned by server.');
        return;
      }
      onAuthenticated({
        user: data.user,
        token: data.token,
        watchlist: data.watchlist,
        history: data.history,
      });
    } catch {
      setError('Unable to reach authentication server.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const cred = await signInWithGoogleFirebase();
      const idToken = await cred.user.getIdToken(true);
      const exchanged = await exchangeGoogleSessionToken(idToken);
      if (exchanged.ok && exchanged.data?.user) {
        onAuthenticated({
          user: exchanged.data.user,
          token: exchanged.data.token || idToken,
          watchlist: exchanged.data.watchlist,
          history: exchanged.data.history,
          needsUsernameSetup: Boolean(exchanged.data.needsUsernameSetup),
        });
      } else {
        setError(exchanged.error || 'Google sign-in completed, but session sync failed.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (msg.includes('popup-blocked')) {
        setError('Sign-in popup was blocked by your browser. Please allow popups and try again.');
      } else if (msg.includes('unauthorized-domain')) {
        setError('This domain is not yet authorized in Firebase Authentication settings. Use Email & Password or add this domain in Firebase Console.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const resp = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, password, displayName }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        email?: string;
        resendCooldownSeconds?: number;
      }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        setError(parsed.error || data.error || 'Registration failed.');
        return;
      }
      onSetPendingVerificationEmail(data.email || email);
      setCooldown(data.resendCooldownSeconds || 60);
      setInfo('A 6-digit verification code has been sent to your email address (check spam/junk folder if needed).');
      onNavigate('verify_email');
    } catch {
      setError('Unable to reach registration server.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const resp = await apiFetch('/api/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email: email || pendingVerificationEmail, code: otpCode }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        attemptsRemaining?: number;
        user?: UserSession;
        token?: string;
        watchlist?: WatchlistItem[];
        history?: WatchHistoryItem[];
      }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        setError(
          data.attemptsRemaining !== undefined
            ? `${data.error} (${data.attemptsRemaining} attempts remaining)`
            : parsed.error || data.error || 'Verification failed.'
        );
        return;
      }
      if (!data.user) {
        setError('Verification succeeded, but user session payload was missing.');
        return;
      }
      onAuthenticated({
        user: data.user,
        token: data.token,
        watchlist: data.watchlist || [],
        history: data.history || [],
      });
    } catch {
      setError('Unable to verify code.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendCode = async (purpose: 'verify_email' | 'password_reset') => {
    if (cooldown > 0) return;
    const targetEmail = (email || pendingVerificationEmail).trim();
    if (!targetEmail) {
      setError('Please enter your email address first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const resp = await apiFetch('/api/auth/resend-code', {
        method: 'POST',
        body: JSON.stringify({ email: targetEmail, purpose }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        retryAfterSeconds?: number;
        resendCooldownSeconds?: number;
      }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        if (typeof data.retryAfterSeconds === 'number') {
          setCooldown(data.retryAfterSeconds);
        }
        setError(parsed.error || data.error || 'Could not resend code.');
        return;
      }
      setCooldown(data.resendCooldownSeconds || 60);
      setInfo('A fresh 6-digit verification code has been emailed.');
    } catch {
      setError('Network error while resending code.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const resp = await apiFetch('/api/auth/request-reset', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        resendCooldownSeconds?: number;
      }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        setError(parsed.error || data.error || 'Failed to send reset code.');
        return;
      }
      setCooldown(data.resendCooldownSeconds || 60);
      setResetStep('confirm');
      setInfo('If an account exists for that email, a 6-digit reset code was sent.');
    } catch {
      setError('Unable to contact server.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const resp = await apiFetch('/api/auth/confirm-reset', {
        method: 'POST',
        body: JSON.stringify({ email, code: otpCode, newPassword }),
      });
      const parsed = await safeParseJson<{ error?: string }>(resp);
      const data = parsed.data || {};
      if (!resp.ok || !parsed.ok) {
        setError(parsed.error || data.error || 'Password reset failed.');
        return;
      }
      setInfo('Password updated. You can now sign in with your new password.');
      setResetStep('request');
      setOtpCode('');
      setNewPassword('');
      onNavigate('login');
    } catch {
      setError('Unable to reset password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-4 sm:py-8 space-y-5 animate-dm-fade-up">
      <button
        type="button"
        onClick={() => onNavigate('home')}
        className="min-h-[44px] px-4 rounded-full dm-row-btn text-xs font-medium text-[#8295AD] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4 text-[#19BDF2]" />
        <span>{t.actions.back}</span>
      </button>

      <div className="rounded-3xl dm-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          <BrandLogo size="lg" />
          <h1 className="font-display text-2xl font-bold text-white">
            {mode === 'login'
              ? t.actions.signIn
              : mode === 'register'
                ? t.actions.register
                : mode === 'verify_email'
                  ? 'Email Verification'
                  : t.labels.resetPassword}
          </h1>
          <p className="text-xs text-[#8295AD] leading-relaxed">
            {mode === 'verify_email'
              ? 'Enter the 6-digit verification code sent to your email address.'
              : 'Sign in to sync your Watchlist and Watch History across devices, or continue as Guest.'}
          </p>
        </div>

        {error && (
          <div className="rounded-2xl bg-red-500/10 border border-red-500/35 p-3.5 flex items-start gap-2.5 text-xs text-red-200">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div className="rounded-2xl bg-[#19BDF2]/10 border border-[#0EA5E9]/40 p-3.5 flex items-start gap-2.5 text-xs text-white">
            <CheckCircle2 className="h-4 w-4 text-[#38BDF8] shrink-0 mt-0.5" />
            <span>{info}</span>
          </div>
        )}

        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[46px] rounded-full dm-pill-cta disabled:opacity-50 font-bold text-sm cursor-pointer"
            >
              {busy ? 'Signing in...' : t.actions.signIn}
            </button>

            {isFirebaseConfigured && (
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogleSignIn}
                className="w-full min-h-[44px] rounded-full dm-row-btn text-white font-semibold text-sm cursor-pointer"
              >
                Continue with Google
              </button>
            )}

            <button
              type="button"
              onClick={onContinueAsGuest}
              className="w-full min-h-[42px] rounded-full border border-slate-400/20 text-slate-300 hover:text-white hover:bg-white/5 text-xs font-medium cursor-pointer"
            >
              {t.actions.continueAsGuest}
            </button>

            <div className="flex items-center justify-between pt-2 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('register')}
                className="text-[#38BDF8] hover:underline font-medium cursor-pointer"
              >
                {t.actions.register}
              </button>
              <button
                type="button"
                onClick={() => onNavigate('password_reset')}
                className="text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                {t.labels.resetPassword}
              </button>
            </div>
          </form>
        )}

        {mode === 'register' && (
          <form onSubmit={handleRegister} className="space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">
                Password (8+ characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Create a strong password"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[46px] rounded-full dm-pill-cta disabled:opacity-50 font-bold text-sm cursor-pointer"
            >
              {busy ? 'Sending 6-Digit Code...' : 'Send 6-Digit Verification Code'}
            </button>

            <p className="text-[11px] text-[#8295AD] text-center leading-relaxed">
              By registering, you consent to privacy-safe syncing of your watchlist, playback progress, and app/watch usage analytics.
            </p>

            <div className="flex items-center justify-between pt-2 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="text-[#38BDF8] hover:underline font-medium cursor-pointer"
              >
                Already have an account? {t.actions.signIn}
              </button>
              <button
                type="button"
                onClick={onContinueAsGuest}
                className="text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                {t.actions.continueAsGuest}
              </button>
            </div>
          </form>
        )}

        {mode === 'verify_email' && (
          <form onSubmit={handleVerifyEmail} className="space-y-4">
            <div className="rounded-2xl bg-[#071426]/80 border border-white/15 p-3.5 flex items-center gap-3">
              <Mail className="h-4 w-4 text-[#38BDF8] shrink-0" />
              <span className="text-xs text-[#C0C7C4] truncate">
                {email || pendingVerificationEmail || 'Enter your email below'}
              </span>
            </div>

            {!pendingVerificationEmail && (
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
              />
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#C0C7C4]">
                6-Digit Verification Code
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={12}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="w-full h-12 px-4 rounded-2xl dm-input text-center text-xl tracking-[0.5em] font-mono tabular-nums"
              />
            </div>

            <button
              type="submit"
              disabled={busy || otpCode.length !== 6}
              className="w-full min-h-[46px] rounded-full dm-pill-cta disabled:opacity-50 font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{busy ? 'Verifying...' : 'Verify & Activate Account'}</span>
            </button>

            <button
              type="button"
              disabled={busy || cooldown > 0}
              onClick={() => handleResendCode('verify_email')}
              className="w-full min-h-[44px] rounded-full dm-row-btn text-xs text-[#C0C7C4] hover:text-white disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>
                {cooldown > 0 ? `Resend available in ${cooldown}s` : 'Resend 6-Digit Code'}
              </span>
            </button>
          </form>
        )}

        {mode === 'password_reset' && (
          <>
            {resetStep === 'request' ? (
              <form onSubmit={handleRequestReset} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">Account Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[46px] rounded-full dm-pill-cta font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>{busy ? 'Sending...' : 'Send 6-Digit Reset Code'}</span>
                </button>
              </form>
            ) : (
              <form onSubmit={handleConfirmReset} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">6-Digit Reset Code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={12}
                    required
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    className="w-full h-12 px-4 rounded-2xl dm-input text-center text-xl tracking-[0.5em] font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">New Password (8+ chars)</label>
                  <input
                    type="password"
                    minLength={8}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-11 px-4 rounded-2xl dm-input text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full min-h-[46px] rounded-full dm-pill-cta font-bold text-sm cursor-pointer"
                >
                  {busy ? 'Updating...' : 'Confirm Password Reset'}
                </button>
                <button
                  type="button"
                  disabled={busy || cooldown > 0}
                  onClick={() => handleResendCode('password_reset')}
                  className="w-full min-h-[40px] text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend Reset Code'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
};
