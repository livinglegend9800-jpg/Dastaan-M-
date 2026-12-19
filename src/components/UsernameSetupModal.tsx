import { AlertCircle, CheckCircle2, Loader2, User } from 'lucide-react';
import React, { useState } from 'react';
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
  onSaved: (newDisplayName: string) => void;
}

export const UsernameSetupModal: React.FC<UsernameSetupModalProps> = ({
  user,
  authToken,
  allowClose = false,
  onClose,
  onSaved,
}) => {
  const initialDraft =
    user.customUsernameSet &&
    user.displayName &&
    !user.displayName.includes('@') &&
    user.displayName.length <= 10
      ? user.displayName
      : '';
  const [username, setUsername] = useState(initialDraft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmedLen = username.trim().length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const check = isValidCustomUsername(username);
    if (!check.ok) {
      setError(check.error || 'Invalid username.');
      return;
    }

    setBusy(true);
    try {
      // Reserve uniqueness in Firestore first when signed in with Firebase Google
      if (user.authProvider === 'firebase_google' && isFirebaseConfigured) {
        const fbRes = await reserveAndSyncUsernameInFirestore(
          user.uid,
          check.cleaned,
          user.customUsernameSet ? user.displayName : undefined,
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

      onSaved(apiRes.data?.displayName || check.cleaned);
    } catch {
      setError('Unable to save username right now. Please try again.');
    } finally {
      setBusy(false);
    }
  };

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
            Choose Your Username
          </h2>
          <p className="text-xs text-[#8295AD] leading-relaxed">
            Pick a short public name to show in the app instead of your Google email address. Your
            email stays securely linked to your account for login and recovery.
          </p>
        </div>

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
              autoFocus
              required
              maxLength={10}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value.slice(0, 10));
                if (error) setError(null);
              }}
              placeholder="e.g. Ali or Mohid"
              className="w-full h-12 px-4 rounded-2xl dm-input text-sm font-medium"
            />
            <p className="text-[11px] text-[#8295AD]">
              1–10 characters (no minimum length). Letters, numbers, spaces, dots, hyphens, and
              underscores allowed.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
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

            {allowClose && onClose && (
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="min-h-[46px] px-5 rounded-full dm-row-btn text-xs font-semibold text-[#8295AD] hover:text-[#DCEBFA] cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
