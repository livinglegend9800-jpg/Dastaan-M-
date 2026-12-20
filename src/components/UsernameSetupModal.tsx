import { AlertCircle, CheckCircle2, Loader2, User } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { saveCustomUsernameNow } from '../api';
import {
  isFirebaseConfigured,
  isValidCustomUsername,
  reserveAndSyncUsernameInFirestore,
} from '../firebase';
import type { UserSession } from '../types';

interface UsernameSetupModalProps {
  user: UserSession;
  authToken: string | null;
  allowClose?: boolean;
  onClose?: () => void;
  onSaved: (
    newDisplayName: string,
    meta?: { lastUsernameChangedAt?: string; nextUsernameChangeAt?: string; canChangeUsername?: boolean }
  ) => void;
}

function formatRemainingCooldown(nextChangeMs: number): string {
  const diffMs = Math.max(0, nextChangeMs - Date.now());
  const totalMinutes = Math.ceil(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

export const UsernameSetupModal: React.FC<UsernameSetupModalProps> = ({
  user,
  authToken,
  allowClose = false,
  onClose,
  onSaved,
}) => {
  const hasCompletedUsername = Boolean(
    user.customUsernameSet === true &&
      user.displayName &&
      !user.displayName.includes('@') &&
      user.displayName.trim().length >= 1 &&
      user.displayName.trim().length <= 10 &&
      user.displayName.trim() !== 'Member'
  );

  // Hard safety valve: NEVER trap a user who already completed initial username setup.
  useEffect(() => {
    if (hasCompletedUsername && !allowClose && onClose) {
      onClose();
    }
  }, [hasCompletedUsername, allowClose, onClose]);

  const initialDraft = hasCompletedUsername ? user.displayName : '';
  const [username, setUsername] = useState(initialDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextChangeMs = user.nextUsernameChangeAt ? Date.parse(user.nextUsernameChangeAt) : NaN;
  // Cooldown applies ONLY to optional changes AFTER initial setup is permanently complete.
  const isOnCooldown = Boolean(
    hasCompletedUsername &&
      (user.canChangeUsername === false || (Number.isFinite(nextChangeMs) && Date.now() < nextChangeMs))
  );
  const canDismiss = Boolean(allowClose || hasCompletedUsername || isOnCooldown);
  const nextEligibleLabel =
    Number.isFinite(nextChangeMs) && nextChangeMs > Date.now()
      ? `${formatRemainingCooldown(nextChangeMs)} remaining · ${new Date(nextChangeMs).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}`
      : null;

  const trimmedLen = username.trim().length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isOnCooldown && username.trim() !== (user.displayName || '').trim()) {
      setError(
        nextEligibleLabel
          ? `You can change your username once every 7 days (${nextEligibleLabel}).`
          : 'You can change your username once every 7 days.'
      );
      return;
    }
    const check = isValidCustomUsername(username);
    if (!check.ok) {
      setError(check.error || 'Invalid username.');
      return;
    }

    setBusy(true);
    try {
      // Reserve uniqueness + enforce 7-day cooldown in Firestore first when signed in with Firebase Google
      if (user.authProvider === 'firebase_google' && isFirebaseConfigured) {
        const fbRes = await reserveAndSyncUsernameInFirestore(
          user.uid,
          check.cleaned,
          hasCompletedUsername ? user.displayName : undefined,
          user.preferences
        );
        if (!fbRes.ok) {
          setError(fbRes.error || 'That username is already taken.');
          return;
        }
      }

      const apiRes = await saveCustomUsernameNow(check.cleaned, authToken);
      if (!apiRes.ok) {
        setError(apiRes.error || 'Could not save username.');
        return;
      }

      onSaved(apiRes.data?.displayName || check.cleaned, {
        lastUsernameChangedAt: apiRes.data?.lastUsernameChangedAt,
        nextUsernameChangeAt: apiRes.data?.nextUsernameChangeAt,
        canChangeUsername: apiRes.data?.canChangeUsername,
      });
    } catch {
      setError('Unable to save username right now. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (hasCompletedUsername && !allowClose) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose your public username"
      className="fixed inset-0 z-50 bg-[#071426]/82 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-3xl dm-card p-6 sm:p-7 space-y-5 shadow-[0_24px_64px_rgba(3,10,24,0.92)] animate-dm-fade-up">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <div className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#19BDF2]/25 to-[#3978FF]/20 border border-[#19BDF2]/45 flex items-center justify-center shadow-[0_0_24px_rgba(25,189,242,0.28)]">
            <User className="h-6 w-6 text-[#19BDF2]" />
          </div>
          <h2 className="font-display text-xl font-bold text-[#DCEBFA]">
            {hasCompletedUsername ? 'Change Username' : 'Choose Your Username'}
          </h2>
          <p className="text-xs text-[#8295AD] leading-relaxed">
            {hasCompletedUsername
              ? 'Changing your username is optional. Your email remains private for sign-in and account recovery.'
              : 'Pick a short public username to display instead of your Google email address. This one-time setup will not be shown again.'}
          </p>
        </div>

        {isOnCooldown && (
          <div className="rounded-2xl bg-[#19BDF2]/10 border border-[#19BDF2]/35 px-3.5 py-2.5 flex items-start gap-2 text-xs text-[#DCEBFA]">
            <AlertCircle className="h-4 w-4 text-[#19BDF2] shrink-0 mt-0.5" />
            <span>
              Optional username changes have a 7-day cooldown. You can continue using Dastaan M+ normally.
              {nextEligibleLabel ? ` (${nextEligibleLabel}).` : ''}
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-red-500/12 border border-red-500/35 px-3.5 py-2.5 flex items-start gap-2 text-xs text-red-200">
            <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="dm-custom-username" className="font-medium text-[#DCEBFA]">
                Public Username
              </label>
              <span
                className={`font-mono tabular-nums ${
                  trimmedLen > 10 ? 'text-red-400' : 'text-[#8295AD]'
                }`}
              >
                {username.length}/10
              </span>
            </div>
            <input
              id="dm-custom-username"
              type="text"
              autoFocus={!isOnCooldown}
              required
              disabled={isOnCooldown}
              maxLength={10}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.slice(0, 10));
                if (error) setError(null);
              }}
              placeholder="e.g. Ali or Mohid"
              className="w-full h-12 px-4 rounded-2xl dm-input text-sm font-medium disabled:opacity-60"
            />
            <p className="text-[11px] text-[#8295AD]">
              Max 10 characters (no minimum length). Once saved, optional future changes unlock every 7 days.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            {!isOnCooldown && (
              <button
                type="submit"
                disabled={busy || trimmedLen === 0 || trimmedLen > 10}
                className="flex-1 min-h-[46px] px-5 rounded-full dm-pill-cta font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Save Username</span>
                  </>
                )}
              </button>
            )}

            {canDismiss && onClose && (
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className={`${isOnCooldown ? 'flex-1 dm-pill-cta text-[#041122] font-bold' : 'dm-row-btn text-[#8295AD] hover:text-[#DCEBFA] font-semibold'} min-h-[46px] px-5 rounded-full text-xs cursor-pointer`}
              >
                {isOnCooldown ? 'Continue to App' : 'Cancel'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
