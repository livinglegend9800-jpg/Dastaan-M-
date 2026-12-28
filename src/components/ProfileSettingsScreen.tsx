import {
  ArrowLeft,
  Bell,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Crown,
  Download,
  Globe,
  History,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  Server,
  Shield,
  Sliders,
  Smartphone,
  Trash2,
  User,
} from 'lucide-react';
import React, { useState } from 'react';
import { getApiBaseUrl, isNativeAndroidApp, setCustomApiBaseUrl } from '../api';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { Translations } from '../i18n';
import type { AppScreen, Language, UserPreferences, UserSession, VideoQuality } from '../types';

interface ProfileSettingsScreenProps {
  t: Translations;
  user: UserSession;
  apkInfo: {
    available: boolean;
    sizeBytes: number;
    version?: string;
    releaseNotes?: string;
    externalRedirect?: boolean;
    sha256?: string | null;
    leanbackReady?: boolean;
    workflowPresent?: boolean;
  };
  integrations: {
    firebaseConfigured: boolean;
    smtpConfigured: boolean;
    cloudflareConfigured: boolean;
  };
  refreshingCatalog?: boolean;
  onUpdatePreferences: (prefs: Partial<UserPreferences>) => void;
  onNavigate: (screen: AppScreen) => void;
  onLogout: () => void;
  onDeleteAccount: () => Promise<void>;
  onRefreshCatalog: () => void;
  onEditUsername?: () => void;
}

export const ProfileSettingsScreen: React.FC<ProfileSettingsScreenProps> = ({
  t,
  user,
  apkInfo,
  integrations,
  refreshingCatalog = false,
  onUpdatePreferences,
  onNavigate,
  onLogout,
  onDeleteAccount,
  onRefreshCatalog,
  onEditUsername,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [nativeServerUrl, setNativeServerUrl] = useState(getApiBaseUrl());
  const [serverSavedMsg, setServerSavedMsg] = useState('');

  // Expandable setting drawers matching reference stacked emerald menu rows
  const [openSection, setOpenSection] = useState<
    'none' | 'language' | 'notifications' | 'preferences' | 'security'
  >('language');

  const isNative = isNativeAndroidApp();
  const isVerifiedOwner = Boolean(
    user.mode === 'registered' && user.emailVerified && user.isOwner === true
  );
  const apkSizeMb =
    apkInfo.sizeBytes > 0 ? `${(apkInfo.sizeBytes / (1024 * 1024)).toFixed(1)} MB` : '';

  const currentLangLabel =
    user.preferences.language === 'ur'
      ? 'اردو (RTL)'
      : user.preferences.language === 'roman_ur'
        ? 'Roman Urdu'
        : 'English';

  const handleSaveServerUrl = (e: React.FormEvent) => {
    e.preventDefault();
    setCustomApiBaseUrl(nativeServerUrl);
    setServerSavedMsg('Server URL saved. Refreshing catalog...');
    onRefreshCatalog();
    setTimeout(() => setServerSavedMsg(''), 3000);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-dm-fade-up">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          aria-label={t.actions.back}
          className="min-h-[44px] min-w-[44px] rounded-full dm-row-btn inline-flex items-center justify-center text-white cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4 text-[#19BDF2]" />
        </button>
        <h1 className="font-display text-xl sm:text-2xl font-bold text-white text-center">
          {t.nav.profile}
        </h1>
        <div className="w-[44px]" />
      </div>

      {/* Centered Avatar & User Identity Card */}
      <section className="rounded-3xl dm-card p-6 sm:p-8 flex flex-col items-center text-center space-y-4">
        <div className="relative">
          <div className="h-20 w-20 rounded-full bg-gradient-to-b from-[#112242] to-[#071426] border-2 border-[#19BDF2] shadow-[0_0_26px_rgba(14,165,233,0.35),inset_0_1px_0_rgba(255,255,255,0.25)] flex items-center justify-center">
            <User className="h-9 w-9 text-[#19BDF2]" />
          </div>
          {isVerifiedOwner && (
            <span
              title="Owner"
              className="absolute -bottom-1 -right-1 h-7 w-7 rounded-full bg-[#3978FF] text-[#041122] flex items-center justify-center border-2 border-[#071426] shadow-lg"
            >
              <Crown className="h-3.5 w-3.5" />
            </span>
          )}
        </div>

        <div className="space-y-1 w-full max-w-full min-w-0 px-2">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <h2 className="font-display text-xl font-bold text-white break-words">{user.displayName}</h2>
            {isVerifiedOwner && (
              <span className="text-xs font-semibold text-[#38BDF8]">· Owner</span>
            )}
          </div>
          <p className="text-xs text-[#8295AD] break-all min-w-0 max-w-full leading-relaxed">
            {user.mode === 'registered'
              ? `${user.email || ''} · ${t.labels.registeredAccount}`
              : t.labels.guestMode}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {user.mode === 'guest' ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="min-h-[44px] px-6 rounded-full dm-pill-cta font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="h-4 w-4" />
                <span>{t.actions.signIn}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('register')}
                className="min-h-[44px] px-5 rounded-full dm-row-btn text-white text-xs font-semibold cursor-pointer"
              >
                {t.actions.register}
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                {user.authProvider === 'firebase_google' && onEditUsername && (() => {
                  const nextMs = user.nextUsernameChangeAt ? Date.parse(user.nextUsernameChangeAt) : NaN;
                  const onCooldown = Boolean(
                    user.customUsernameSet &&
                      (user.canChangeUsername === false || (Number.isFinite(nextMs) && Date.now() < nextMs))
                  );
                  return (
                    <button
                      type="button"
                      disabled={onCooldown}
                      onClick={() => {
                        if (!onCooldown) onEditUsername();
                      }}
                      className={`min-h-[44px] px-5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 ${
                        onCooldown
                          ? 'dm-row-btn text-[#8295AD] opacity-65 cursor-not-allowed'
                          : 'dm-pill-cta cursor-pointer'
                      }`}
                    >
                      <User className="h-3.5 w-3.5" />
                      <span>
                        {user.customUsernameSet
                          ? onCooldown
                            ? 'Change Username (Locked)'
                            : 'Change Username'
                          : 'Set Username'}
                      </span>
                    </button>
                  );
                })()}
                <button
                  type="button"
                  onClick={onLogout}
                  className="min-h-[44px] px-6 rounded-full dm-row-btn text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="h-4 w-4 text-[#38BDF8]" />
                  <span>{t.actions.logout}</span>
                </button>
              </div>
              {user.authProvider === 'firebase_google' &&
                user.customUsernameSet &&
                user.nextUsernameChangeAt &&
                Date.parse(user.nextUsernameChangeAt) > Date.now() && (() => {
                  const nextMs = Date.parse(user.nextUsernameChangeAt);
                  const diffMins = Math.max(1, Math.ceil((nextMs - Date.now()) / 60000));
                  const days = Math.floor(diffMins / (60 * 24));
                  const hours = Math.floor((diffMins % (60 * 24)) / 60);
                  const remainingText = days > 0 ? `${days}d ${hours}h` : `${hours > 0 ? `${hours}h ` : ''}${diffMins % 60}m`;
                  return (
                    <p className="text-[11px] text-[#8295AD]">
                      Next optional username change in{' '}
                      <span className="text-[#DCEBFA] font-medium">{remainingText}</span>{' '}
                      ({new Date(nextMs).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })})
                    </p>
                  );
                })()}
            </div>
          )}
        </div>
      </section>

      {/* Authorized Owner Admin Dashboard Entry (Rendered ONLY when backend verifies isOwner === true) */}
      {isVerifiedOwner && (
        <button
          type="button"
          onClick={() => onNavigate('admin_dashboard')}
          className="w-full rounded-2xl bg-gradient-to-r from-[#0E1E3A] via-[#0A1930] to-[#060D1A] border border-[#0EA5E9]/55 hover:border-[#38BDF8] shadow-[0_0_26px_rgba(14,165,233,0.18)] p-4 sm:p-5 flex items-center justify-between gap-4 text-left transition-all cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-xl bg-[#0EA5E9]/20 border border-[#0EA5E9]/55 flex items-center justify-center shrink-0">
              <Crown className="h-5 w-5 text-[#38BDF8]" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <h3 className="font-display font-bold text-sm sm:text-base text-white truncate">
                Dastaan M+ Admin Dashboard
              </h3>
              <p className="text-xs text-[#8295AD] truncate">
                Manage dramas, movies, episodes, live TV channels, approvals, and analytics.
              </p>
            </div>
          </div>
          <span className="min-h-[38px] px-4 rounded-full dm-pill-cta text-xs font-bold inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
            <span>Open</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </button>
      )}

      {/* Stacked Interactive Settings Menu Rows */}
      <div className="space-y-3">
        {/* 1. Change Language */}
        <div className="rounded-2xl dm-card overflow-hidden">
          <button
            type="button"
            onClick={() => setOpenSection((s) => (s === 'language' ? 'none' : 'language'))}
            className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <span className="h-9 w-9 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
                <Globe className="h-4 w-4 text-[#38BDF8]" />
              </span>
              <div className="min-w-0">
                <p className="font-display font-semibold text-sm text-white">
                  {t.labels.language}
                </p>
                <p className="text-xs text-[#C0C7C4]">{currentLangLabel}</p>
              </div>
            </div>
            {openSection === 'language' ? (
              <ChevronDown className="h-4 w-4 text-[#38BDF8] shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#C0C7C4] shrink-0" />
            )}
          </button>

          {openSection === 'language' && (
            <div className="px-5 pb-5 pt-2 border-t border-white/10 grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'ur', label: 'اردو (RTL)' },
                  { id: 'roman_ur', label: 'Roman Urdu' },
                ] as { id: Language; label: string }[]
              ).map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  onClick={() => onUpdatePreferences({ language: lang.id })}
                  className={`min-h-[44px] px-3 rounded-full text-xs font-semibold cursor-pointer transition-all ${
                    user.preferences.language === lang.id
                      ? 'dm-pill-cta'
                      : 'dm-row-btn text-[#8295AD] hover:text-white'
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 2. Notifications */}
        <div className="rounded-2xl dm-card overflow-hidden">
          <button
            type="button"
            onClick={() =>
              setOpenSection((s) => (s === 'notifications' ? 'none' : 'notifications'))
            }
            className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <span className="h-9 w-9 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
                <Bell className="h-4 w-4 text-[#38BDF8]" />
              </span>
              <div className="min-w-0">
                <p className="font-display font-semibold text-sm text-white">
                  {t.labels.notificationsPrefs}
                </p>
                <p className="text-xs text-[#C0C7C4]">
                  {[
                    user.preferences.notifyNewEpisodes,
                    user.preferences.notifyNewReleases,
                    user.preferences.notifyPromos,
                  ].filter(Boolean).length}{' '}
                  of 3 alert categories active
                </p>
              </div>
            </div>
            {openSection === 'notifications' ? (
              <ChevronDown className="h-4 w-4 text-[#38BDF8] shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#C0C7C4] shrink-0" />
            )}
          </button>

          {openSection === 'notifications' && (
            <div className="px-5 pb-5 pt-3 border-t border-white/10 space-y-3 text-sm text-[#E5E7EB]">
              <label className="flex items-center justify-between min-h-[38px] cursor-pointer">
                <span>Verified new episodes</span>
                <input
                  type="checkbox"
                  checked={user.preferences.notifyNewEpisodes}
                  onChange={(e) => onUpdatePreferences({ notifyNewEpisodes: e.target.checked })}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[38px] cursor-pointer">
                <span>Verified new dramas & movies</span>
                <input
                  type="checkbox"
                  checked={user.preferences.notifyNewReleases}
                  onChange={(e) => onUpdatePreferences({ notifyNewReleases: e.target.checked })}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[38px] cursor-pointer">
                <span>Verified official teasers & release date updates</span>
                <input
                  type="checkbox"
                  checked={user.preferences.notifyPromos}
                  onChange={(e) => onUpdatePreferences({ notifyPromos: e.target.checked })}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>
              <label className="flex items-center justify-between min-h-[38px] cursor-pointer">
                <span>7-day inactivity reminders when new episodes await</span>
                <input
                  type="checkbox"
                  checked={user.preferences.notifyInactivity !== false}
                  onChange={(e) => onUpdatePreferences({ notifyInactivity: e.target.checked })}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>
            </div>
          )}
        </div>

        {/* 3. Watch History Shortcut */}
        <button
          type="button"
          onClick={() => onNavigate('watch_history')}
          className="w-full min-h-[60px] px-5 py-3.5 rounded-2xl dm-row-btn flex items-center justify-between gap-4 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="h-9 w-9 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
              <History className="h-4 w-4 text-[#38BDF8]" />
            </span>
            <div className="min-w-0">
              <p className="font-display font-semibold text-sm text-white">
                {t.sections.watchHistory}
              </p>
              <p className="text-xs text-[#C0C7C4]">Resume or manage watched titles</p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-[#C0C7C4] shrink-0" />
        </button>

        {/* 4. My List Shortcut */}
        <button
          type="button"
          onClick={() => onNavigate('my_list')}
          className="w-full min-h-[60px] px-5 py-3.5 rounded-2xl dm-row-btn flex items-center justify-between gap-4 text-left cursor-pointer"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="h-9 w-9 rounded-full bg-[#19BDF2]/15 border border-[#19BDF2]/35 flex items-center justify-center shrink-0">
              <Bookmark className="h-4 w-4 text-[#19BDF2]" />
            </span>
            <div className="min-w-0">
              <p className="font-display font-semibold text-sm text-[#DCEBFA]">{t.nav.myList}</p>
              <p className="text-xs text-[#8295AD]">Saved dramas, movies & watched items</p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-[#8295AD] shrink-0" />
        </button>

        {/* Refresh Live Catalog */}
        <button
          type="button"
          onClick={onRefreshCatalog}
          disabled={refreshingCatalog}
          className="w-full min-h-[60px] px-5 py-3.5 rounded-2xl dm-row-btn flex items-center justify-between gap-4 text-left cursor-pointer disabled:opacity-60"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <span className="h-9 w-9 rounded-full bg-[#19BDF2]/15 border border-[#19BDF2]/35 flex items-center justify-center shrink-0">
              <RefreshCw className={`h-4 w-4 text-[#19BDF2] ${refreshingCatalog ? 'animate-spin' : ''}`} />
            </span>
            <div className="min-w-0">
              <p className="font-display font-semibold text-sm text-[#DCEBFA]">
                {refreshingCatalog ? 'Syncing Latest Content...' : 'Refresh Latest Content'}
              </p>
              <p className="text-xs text-[#8295AD]">
                Fetch newly published dramas, movies, episodes, and promos immediately
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold text-[#19BDF2] shrink-0">
            {refreshingCatalog ? 'Syncing' : 'Refresh'}
          </span>
        </button>

        {/* 5. Playback & Stream Settings */}
        <div className="rounded-2xl dm-card overflow-hidden">
          <button
            type="button"
            onClick={() =>
              setOpenSection((s) => (s === 'preferences' ? 'none' : 'preferences'))
            }
            className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <span className="h-9 w-9 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
                <Sliders className="h-4 w-4 text-[#38BDF8]" />
              </span>
              <div className="min-w-0">
                <p className="font-display font-semibold text-sm text-white">
                  {t.labels.playbackPrefs}
                </p>
                <p className="text-xs text-[#C0C7C4]">
                  Quality: {user.preferences.preferredQuality} · Audio:{' '}
                  {user.preferences.preferredAudio}
                </p>
              </div>
            </div>
            {openSection === 'preferences' ? (
              <ChevronDown className="h-4 w-4 text-[#38BDF8] shrink-0" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#C0C7C4] shrink-0" />
            )}
          </button>

          {openSection === 'preferences' && (
            <div className="px-5 pb-5 pt-3 border-t border-white/10 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs text-[#C0C7C4]">{t.labels.quality}</label>
                  <select
                    value={user.preferences.preferredQuality}
                    onChange={(e) =>
                      onUpdatePreferences({ preferredQuality: e.target.value as VideoQuality })
                    }
                    className="w-full h-10 px-3 rounded-xl dm-input text-xs"
                  >
                    <option value="auto">Auto (Adaptive)</option>
                    <option value="360p">360p</option>
                    <option value="480p">480p</option>
                    <option value="720p">720p</option>
                    <option value="1080p">1080p (Full HD)</option>
                    <option value="1440p">1440p (2K)</option>
                    <option value="2160p">2160p (4K)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[#C0C7C4]">{t.labels.audio}</label>
                  <select
                    value={user.preferences.preferredAudio}
                    onChange={(e) => onUpdatePreferences({ preferredAudio: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl dm-input text-xs"
                  >
                    <option value="Urdu">Urdu</option>
                    <option value="English">English</option>
                    <option value="Original">Original</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-[#C0C7C4]">{t.labels.subtitles}</label>
                  <select
                    value={user.preferences.preferredSubtitle}
                    onChange={(e) => onUpdatePreferences({ preferredSubtitle: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl dm-input text-xs"
                  >
                    <option value="Off">Off</option>
                    <option value="English">English</option>
                    <option value="Urdu">Urdu</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between pt-2 border-t border-white/10 cursor-pointer">
                <span className="text-sm text-[#E5E7EB]">Auto-play next episode</span>
                <input
                  type="checkbox"
                  checked={user.preferences.autoPlayNext}
                  onChange={(e) => onUpdatePreferences({ autoPlayNext: e.target.checked })}
                  className="h-4 w-4 accent-[#0EA5E9]"
                />
              </label>
            </div>
          )}
        </div>

        {/* 6. Account & Security (Registered users) */}
        {user.mode === 'registered' && (
          <div className="rounded-2xl dm-card overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenSection((s) => (s === 'security' ? 'none' : 'security'))}
              className="w-full min-h-[60px] px-5 py-3.5 flex items-center justify-between gap-4 text-left hover:bg-white/[0.02] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span className="h-9 w-9 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
                  <Shield className="h-4 w-4 text-[#38BDF8]" />
                </span>
                <div className="min-w-0">
                  <p className="font-display font-semibold text-sm text-white">
                    {t.labels.accountSettings}
                  </p>
                  <p className="text-xs text-[#C0C7C4]">Password reset & account management</p>
                </div>
              </div>
              {openSection === 'security' ? (
                <ChevronDown className="h-4 w-4 text-[#38BDF8] shrink-0" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[#C0C7C4] shrink-0" />
              )}
            </button>

            {openSection === 'security' && (
              <div className="px-5 pb-5 pt-3 border-t border-white/10 space-y-4">
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('password_reset')}
                    className="min-h-[44px] px-4 rounded-full dm-row-btn text-xs font-medium text-white inline-flex items-center gap-2 cursor-pointer"
                  >
                    <KeyRound className="h-4 w-4 text-[#38BDF8]" />
                    <span>{t.labels.resetPassword}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="min-h-[44px] px-4 rounded-full border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 text-xs font-medium text-red-300 inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>{t.labels.deleteAccount}</span>
                  </button>
                </div>

                {confirmDelete && (
                  <div className="rounded-2xl bg-red-500/10 border border-red-500/35 p-4 space-y-3">
                    <p className="text-xs text-red-200">
                      Permanently delete your account, saved list, and watch history from this server? This cannot be undone.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={async () => {
                          setDeleting(true);
                          await onDeleteAccount();
                          setDeleting(false);
                          setConfirmDelete(false);
                        }}
                        className="px-4 py-2 rounded-full bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
                      >
                        {deleting ? 'Deleting...' : 'Confirm Delete'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-4 py-2 rounded-full border border-slate-400/25 text-xs text-slate-200 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Android APK Download & Install */}
      {!isNative && (
        <section className="rounded-2xl dm-card p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="h-11 w-11 rounded-xl bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 flex items-center justify-center shrink-0">
              <Smartphone className="h-5 w-5 text-[#38BDF8]" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display font-semibold text-base text-white">
                  Dastaan M+ for Android{apkInfo.version ? ` (${apkInfo.version})` : ''}
                </h3>
                {apkInfo.leanbackReady && (
                  <span className="px-2 py-0.5 rounded-md bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-[10px] font-semibold text-[#38BDF8]">
                    Mobile + Android TV Ready
                  </span>
                )}
              </div>
              <p className="text-xs text-[#C0C7C4] leading-relaxed">
                {apkInfo.available
                  ? 'Download the official Android APK directly to install Dastaan M+ on your phone or Android TV.'
                  : 'Official Android APK binary has not been published to this server yet.'}
                {apkSizeMb ? ` Package size: ${apkSizeMb}.` : ''}
                {apkInfo.releaseNotes ? ` ${apkInfo.releaseNotes}` : ''}
              </p>
              {apkInfo.sha256 && (
                <p className="text-[11px] font-mono text-[#8295AD] break-all">
                  SHA-256: <span className="text-[#DCEBFA]">{apkInfo.sha256.slice(0, 16)}…{apkInfo.sha256.slice(-8)}</span>
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2 shrink-0">
            {apkInfo.available ? (
              <a
                href="/api/download/apk"
                {...(apkInfo.externalRedirect
                  ? { target: '_blank', rel: 'noopener noreferrer' }
                  : { download: `Dastaan-M-Plus-${apkInfo.version || 'V1.1'}-release.apk` })}
                className="min-h-[44px] px-5 rounded-full dm-pill-cta font-bold text-xs inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>Download APK</span>
              </a>
            ) : (
              <span className="text-xs text-[#C0C7C4]">
                Direct APK release link not published yet
              </span>
            )}

            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="min-h-[44px] px-4 rounded-full dm-row-btn text-white text-xs font-medium cursor-pointer"
              >
                {t.actions.installApp} (PWA)
              </button>
            )}
            {!isInstalled && isIOS && (
              <button
                type="button"
                onClick={() => setShowIOSGuide(true)}
                className="min-h-[44px] px-4 rounded-full dm-row-btn text-white text-xs font-medium cursor-pointer"
              >
                Install on iOS
              </button>
            )}
          </div>
        </section>
      )}

      {showIOSGuide && (
        <div className="rounded-2xl dm-card p-4 text-xs text-[#E5E7EB] flex items-center justify-between gap-4">
          <p>
            To install on iPhone/iPad: Tap the <strong>Share</strong> icon in Safari, then choose{' '}
            <strong>Add to Home Screen</strong>.
          </p>
          <button
            type="button"
            onClick={() => setShowIOSGuide(false)}
            className="px-3 py-1.5 rounded-full bg-white/10 text-white cursor-pointer"
          >
            Close
          </button>
        </div>
      )}

      {/* Native Android Server Endpoint Setting */}
      {isNative && (
        <section className="rounded-2xl dm-card p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Server className="h-4 w-4 text-[#38BDF8]" />
            <span>Android Backend Server URL</span>
          </div>
          <form onSubmit={handleSaveServerUrl} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="url"
              value={nativeServerUrl}
              onChange={(e) => setNativeServerUrl(e.target.value)}
              placeholder="https://your-dastaan-server.run.app"
              className="flex-1 h-10 px-4 rounded-full dm-input text-xs"
            />
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-full dm-pill-cta font-bold text-xs cursor-pointer"
            >
              Save & Sync
            </button>
          </form>
          {serverSavedMsg && <p className="text-xs text-[#38BDF8]">{serverSavedMsg}</p>}
        </section>
      )}

      {/* Honest Integration Status Summary */}
      <section className="rounded-2xl dm-card p-5 space-y-2 text-xs text-[#C0C7C4]">
        <p className="font-semibold text-white">Platform Integration Readiness</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2
              className={`h-3.5 w-3.5 ${
                integrations.firebaseConfigured ? 'text-[#0EA5E9]' : 'text-[#C0C7C4]/45'
              }`}
            />
            Firebase: {integrations.firebaseConfigured ? 'Connected' : 'Ready (Config Required)'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2
              className={`h-3.5 w-3.5 ${
                integrations.smtpConfigured ? 'text-[#0EA5E9]' : 'text-[#C0C7C4]/45'
              }`}
            />
            Email 6-Digit OTP: {integrations.smtpConfigured ? 'Delivery Ready' : 'Secrets Required'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2
              className={`h-3.5 w-3.5 ${
                integrations.cloudflareConfigured ? 'text-[#0EA5E9]' : 'text-[#C0C7C4]/45'
              }`}
            />
            Cloudflare Stream: {integrations.cloudflareConfigured ? 'Connected' : 'Secrets Required'}
          </span>
        </div>
        <div className="pt-2.5 mt-2.5 border-t border-white/10 text-[11px] text-[#9EB0C7] leading-relaxed">
          <strong className="text-white font-semibold">Privacy &amp; Usage Analytics:</strong>{' '}
          Dastaan M+ records watchlist items, playback progress, foreground active time, and video watch time to sync Continue Watching across your devices and improve live reliability. Passwords and authentication tokens are never exposed in analytics.
        </div>
      </section>
    </div>
  );
};
