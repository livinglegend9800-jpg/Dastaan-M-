import {
  Bell,
  Bookmark,
  Calendar,
  Download,
  Film,
  Home,
  Radio,
  Search,
  Tv,
  User,
  X,
} from 'lucide-react';
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, exchangeGoogleSessionToken, isApiRateLimited, isNativeAndroidApp, safeParseJson } from './api';
import { flushOfflineProgressQueue, syncWatchProgressNow } from './utils/progressSync';
import { setStartupStage } from './utils/startupDiagnostics';

const SmartCalendarScreen = React.lazy(() =>
  import('./components/SmartCalendarScreen').then((m) => ({ default: m.SmartCalendarScreen }))
);
import { AdminPanel } from './components/AdminPanel';
import { AuthScreens } from './components/AuthScreens';
import { BrandLogo, OFFICIAL_LOGO_URL } from './components/BrandLogo';
import {
  AllEpisodesScreen,
  ComingSoonScreen,
  DetailsScreen,
  HomeScreen,
  ListingScreen,
  LiveChannelsScreen,
  OstScreen,
  UpcomingPromosScreen,
} from './components/CatalogViews';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProfileSettingsScreen } from './components/ProfileSettingsScreen';
import {
  MyListScreen,
  SearchScreen,
  WatchHistoryScreen,
} from './components/SearchAndLists';
import { UsernameSetupModal } from './components/UsernameSetupModal';
import { TvShell } from './components/TvShell';
import { type PlayerTarget, VideoPlayerScreen } from './components/VideoPlayerModal';
import {
  auth as firebaseAuth,
  fetchFirebaseHistory,
  fetchFirebaseUserProfile,
  fetchFirebaseWatchlist,
  fetchPublishedCatalogOverlayFromFirestore,
  isFirebaseConfigured,
  removeFirebaseHistoryItem,
  removeFirebaseWatchlistItem,
  signOutFirebase,
  subscribeToCatalogChangesFromFirestore,
  syncFirebaseUserProfile,
  syncOwnerAdminRecord,
  upsertFirebaseHistoryItem,
  upsertFirebaseWatchlistItem,
} from './firebase';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useTVRemoteNavigation } from './hooks/useTVRemoteNavigation';
import { TRANSLATIONS } from './i18n';
import type {
  AppScreen,
  CatalogRankings,
  Episode,
  LiveBroadcastNowResponse,
  LiveChannel,
  MediaContent,
  NotificationItem,
  UpcomingPromo,
  UserPreferences,
  UserSession,
  WatchHistoryItem,
  WatchlistItem,
} from './types';

const GUEST_PREFS_KEY = 'dastaan_guest_prefs_v1';
const GUEST_WATCHLIST_KEY = 'dastaan_guest_watchlist_v1';
const GUEST_HISTORY_KEY = 'dastaan_guest_history_v1';

const DEFAULT_PREFS: UserPreferences = {
  language: 'en',
  preferredQuality: 'auto',
  preferredAudio: 'Urdu',
  preferredSubtitle: 'English',
  autoPlayNext: true,
  notifyNewEpisodes: true,
  notifyNewReleases: true,
  notifyPromos: true,
};

function createGuestSession(): UserSession {
  let prefs = DEFAULT_PREFS;
  try {
    const raw = localStorage.getItem(GUEST_PREFS_KEY);
    if (raw) prefs = { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<UserPreferences>) };
  } catch {
    // ignore storage errors
  }
  return {
    mode: 'guest',
    uid: 'guest_local',
    displayName: 'Guest Viewer',
    emailVerified: false,
    preferences: prefs,
  };
}

function dedupeById<T extends { id: string }>(items: unknown): T[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as T;
    if (!rec.id || seen.has(rec.id)) continue;
    seen.add(rec.id);
    out.push(rec);
  }
  return out;
}

function isAdminRouteActive(): boolean {
  return (
    window.location.pathname.startsWith('/admin') ||
    window.location.hash.startsWith('#/admin')
  );
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [screen, setScreen] = useState<AppScreen>(() =>
    isAdminRouteActive() ? 'admin_login' : 'splash'
  );
  const [previousScreen, setPreviousScreen] = useState<AppScreen>('home');

  const [user, setUser] = useState<UserSession>(() => createGuestSession());
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [authBooting, setAuthBooting] = useState(true);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState('');

  const [content, setContent] = useState<MediaContent[]>([]);
  const [bannerDramaIds, setBannerDramaIds] = useState<string[]>([]);
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [latestOnAirEpisodes, setLatestOnAirEpisodes] = useState<
    Array<Episode & { dramaTitle?: string; dramaPosterUrl?: string; channelOrStudio?: string }>
  >([]);
  const [top10Suggested, setTop10Suggested] = useState<MediaContent[]>([]);
  const [promos, setPromos] = useState<UpcomingPromo[]>([]);
  const [channels, setChannels] = useState<LiveChannel[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

  const [selectedContentId, setSelectedContentId] = useState<string | null>(null);
  const [playerTarget, setPlayerTarget] = useState<PlayerTarget | null>(null);

  const [watchlist, setWatchlist] = useState<WatchlistItem[]>(() => {
    try {
      const raw = localStorage.getItem(GUEST_WATCHLIST_KEY);
      return raw ? (JSON.parse(raw) as WatchlistItem[]) : [];
    } catch {
      return [];
    }
  });

  const [history, setHistory] = useState<WatchHistoryItem[]>(() => {
    try {
      const raw = localStorage.getItem(GUEST_HISTORY_KEY);
      return raw ? (JSON.parse(raw) as WatchHistoryItem[]) : [];
    } catch {
      return [];
    }
  });

  const [integrations, setIntegrations] = useState({
    firebaseConfigured: isFirebaseConfigured,
    smtpConfigured: false,
    cloudflareConfigured: false,
  });
  const [apkInfo, setApkInfo] = useState<{
    available: boolean;
    sizeBytes: number;
    version?: string;
    releaseNotes?: string;
    externalRedirect?: boolean;
    allowGuestLivePlayback?: boolean;
    sha256?: string | null;
    leanbackReady?: boolean;
    workflowPresent?: boolean;
  }>({ available: false, sizeBytes: 0, allowGuestLivePlayback: true });
  const [guestLoginPromptOpen, setGuestLoginPromptOpen] = useState(false);
  const pendingGuestActionRef = useRef<(() => void) | null>(null);
  const [tvMode, setTvMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('tv') === '1') return true;
    return /\b(AndroidTV|GoogleTV|SMART-TV|SmartTV|AFT[A-Z0-9]|BRAVIA|Tizen|Web0S)\b/i.test(
      navigator.userAgent || ''
    );
  });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [rankings, setRankings] = useState<CatalogRankings | null>(null);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [showUsernameModal, setShowUsernameModal] = useState<'none' | 'required' | 'edit'>('none');
  const [bootProgress, setBootProgress] = useState(1);
  const [bootStatus, setBootStatus] = useState('Starting Dastaan M+...');
  const [bootDelayed, setBootDelayed] = useState(false);

  const needsGoogleCustomUsername = (u: {
    authProvider?: string;
    displayName?: string;
    customUsernameSet?: boolean;
    lastUsernameChangedAt?: string;
  }) => {
    if (u.authProvider !== 'firebase_google') return false;
    const dn = (u.displayName || '').trim();
    const hasValidName = Boolean(dn && !dn.includes('@') && dn.length >= 1 && dn.length <= 10 && dn !== 'Member');
    if (u.customUsernameSet === true && hasValidName) return false;
    if (hasValidName && u.lastUsernameChangedAt && Number.isFinite(Date.parse(u.lastUsernameChangedAt))) {
      return false;
    }
    return true;
  };

  const t = TRANSLATIONS[user.preferences.language] || TRANSLATIONS.en;

  // Apply RTL layout automatically for Urdu
  useEffect(() => {
    const isRtl = user.preferences.language === 'ur';
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = user.preferences.language === 'ur' ? 'ur' : 'en';
  }, [user.preferences.language]);

  const screenRef = useRef<AppScreen>(screen);
  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  const previousScreenRef = useRef<AppScreen>(previousScreen);
  useEffect(() => {
    previousScreenRef.current = previousScreen;
  }, [previousScreen]);

  const lastCatalogVersionRef = useRef<number>(0);
  const lastCatalogSignatureRef = useRef<string>('');
  const lastCatalogSyncIsoRef = useRef<string>('');
  const activeBuildIdRef = useRef<string>('');
  const detailsOriginRef = useRef<AppScreen>('home');
  const contentLoadedOnceRef = useRef<boolean>(false);
  const lastLocalBannerUpdateRef = useRef<number>(0);
  const catalogInFlightRef = useRef<Promise<{ status: 'updated' | 'unchanged' | 'error'; deltaCount?: number; heroUrl?: string }> | null>(null);
  const lastCatalogFetchAtRef = useRef<number>(0);

  const selectedContentIdRef = useRef<string | null>(selectedContentId);
  useEffect(() => {
    selectedContentIdRef.current = selectedContentId;
  }, [selectedContentId]);

  const navStackRef = useRef<
    Array<{ screen: AppScreen; selectedContentId: string | null; scrollY: number }>
  >([]);
  const scrollByScreenRef = useRef<Partial<Record<AppScreen, number>>>({});
  const pendingScrollRestoreRef = useRef<number | null>(null);

  // Restore saved scroll offset right after screen transition paints
  useEffect(() => {
    if (pendingScrollRestoreRef.current === null) return;
    const targetY = pendingScrollRestoreRef.current;
    pendingScrollRestoreRef.current = null;
    const restore = () => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    };
    requestAnimationFrame(() => {
      restore();
      // Second tick accounts for lazy-sized posters/images restoring document height
      setTimeout(restore, 80);
    });
  }, [screen, selectedContentId]);

  const navigate = useCallback(
    (next: AppScreen, opts?: { isBack?: boolean; restoreScrollY?: number; selectedId?: string | null }) => {
      const prev = screenRef.current;
      const isBack = Boolean(opts?.isBack);
      if (next !== prev) {
        const currentY = window.scrollY || document.documentElement.scrollTop || 0;
        scrollByScreenRef.current[prev] = currentY;
        if (
          !isBack &&
          prev !== 'splash' &&
          prev !== 'player' &&
          !prev.startsWith('admin_') &&
          next !== 'splash'
        ) {
          navStackRef.current.push({
            screen: prev,
            selectedContentId: selectedContentIdRef.current,
            scrollY: currentY,
          });
          if (navStackRef.current.length > 30) {
            navStackRef.current.shift();
          }
        }
        setPreviousScreen(prev);
        if (opts && 'selectedId' in opts) {
          setSelectedContentId(opts.selectedId ?? null);
        }
        setScreen(next);
        try {
          if (next.startsWith('admin_') && !isAdminRouteActive()) {
            window.history.pushState(null, '', '/admin');
          } else if (!next.startsWith('admin_') && isAdminRouteActive()) {
            window.history.pushState(null, '', '/');
          }
        } catch {
          // ignore history errors in restricted iframes
        }
        if (isBack) {
          pendingScrollRestoreRef.current =
            typeof opts?.restoreScrollY === 'number'
              ? opts.restoreScrollY
              : scrollByScreenRef.current[next] ?? 0;
        } else {
          pendingScrollRestoreRef.current = 0;
        }
      }
    },
    []
  );

  const navigateBack = useCallback(
    (fallbackScreen?: AppScreen) => {
      while (navStackRef.current.length > 0) {
        const entry = navStackRef.current.pop()!;
        if (entry.screen === 'splash' || entry.screen === 'player') continue;
        navigate(entry.screen, {
          isBack: true,
          restoreScrollY: entry.scrollY,
          selectedId: entry.selectedContentId,
        });
        return;
      }
      const target =
        fallbackScreen && fallbackScreen !== 'player' && fallbackScreen !== 'splash'
          ? fallbackScreen
          : 'home';
      navigate(target, {
        isBack: true,
        restoreScrollY: scrollByScreenRef.current[target] ?? 0,
      });
    },
    [navigate]
  );

  const desktopNavRef = useRef<HTMLElement>(null);
  const [desktopNavIndicator, setDesktopNavIndicator] = useState<{
    left: number;
    width: number;
    visible: boolean;
  }>({ left: 0, width: 0, visible: false });

  useEffect(() => {
    const updateIndicator = () => {
      const container = desktopNavRef.current;
      if (!container) return;
      const activeBtn = container.querySelector<HTMLElement>(`[data-nav-id="${screen}"]`);
      if (activeBtn) {
        setDesktopNavIndicator({
          left: activeBtn.offsetLeft,
          width: activeBtn.offsetWidth,
          visible: true,
        });
      } else {
        setDesktopNavIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      }
    };
    const raf = requestAnimationFrame(updateIndicator);
    window.addEventListener('resize', updateIndicator);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateIndicator);
    };
  }, [screen, user.preferences.language]);

  useTVRemoteNavigation({
    enabled:
      screen !== 'splash' &&
      screen !== 'player' &&
      !screen.startsWith('admin_') &&
      !(
        tvMode &&
        (screen === 'home' ||
          screen === 'dramas' ||
          screen === 'movies' ||
          screen === 'live_channels' ||
          screen === 'search')
      ),
    onBack: () => {
      if (showNotifications) {
        setShowNotifications(false);
        return;
      }
      if (screen === 'drama_details' || screen === 'movie_details' || screen === 'all_episodes') {
        navigateBack(detailsOriginRef.current || 'home');
        return;
      }
      if (screen !== 'home') {
        navigateBack('home');
      }
    },
  });

  const mergeWithUpdatedAt = <T extends { id: string; updatedAt?: string }>(
    base: T[],
    overlay: T[],
    deletedIds: string[]
  ): T[] => {
    const deletedSet = new Set(deletedIds || []);
    const map = new Map<string, T>();
    for (const item of base) {
      if (item?.id && !deletedSet.has(item.id)) {
        map.set(item.id, item);
      }
    }
    for (const ov of overlay) {
      if (!ov?.id || deletedSet.has(ov.id)) continue;
      const existing = map.get(ov.id);
      if (!existing) {
        map.set(ov.id, ov);
      } else {
        const baseTs = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
        const ovTs = ov.updatedAt ? Date.parse(ov.updatedAt) : 0;
        if (!Number.isFinite(baseTs) || (Number.isFinite(ovTs) && ovTs >= baseTs)) {
          const merged = { ...existing, ...ov } as Record<string, unknown>;
          const exRec = existing as Record<string, unknown>;
          const ovRec = ov as Record<string, unknown>;
          for (const strKey of ['posterUrl', 'posterOriginalUrl', 'backdropUrl', 'backdropOriginalUrl', 'description', 'linkedPlaylistUrl', 'channelOrStudio']) {
            if ((!ovRec[strKey] || ovRec[strKey] === '') && exRec[strKey]) {
              merged[strKey] = exRec[strKey];
            }
          }
          for (const arrKey of ['cast', 'genres']) {
            if (Array.isArray(ovRec[arrKey]) && (ovRec[arrKey] as unknown[]).length === 0 && Array.isArray(exRec[arrKey]) && (exRec[arrKey] as unknown[]).length > 0) {
              merged[arrKey] = exRec[arrKey];
            }
          }
          if (typeof exRec.viewCount === 'number' && typeof ovRec.viewCount === 'number') {
            merged.viewCount = Math.max(exRec.viewCount, ovRec.viewCount);
          }
          if (typeof exRec.episodeCount === 'number' && typeof ovRec.episodeCount !== 'number') {
            merged.episodeCount = exRec.episodeCount;
          }
          map.set(ov.id, merged as T);
        }
      }
    }
    return Array.from(map.values());
  };

  const loadCatalog = useCallback(
    async (options?: {
      forceFull?: boolean;
      manual?: boolean;
      skipOverlay?: boolean;
      maxRetries?: number;
    }): Promise<{ status: 'updated' | 'unchanged' | 'error'; deltaCount?: number; heroUrl?: string }> => {
      // Single-flight guard so concurrent boot/SSE/resume triggers never storm the backend
      if (catalogInFlightRef.current) {
        return catalogInFlightRef.current;
      }
      const now = Date.now();
      const isAuto = !options?.forceFull && !options?.manual;
      if (isAuto && isApiRateLimited()) {
        return { status: 'error' };
      }
      if (isAuto && contentLoadedOnceRef.current && now - lastCatalogFetchAtRef.current < 5_000) {
        return { status: 'unchanged', deltaCount: 0 };
      }

      const task = (async (): Promise<{ status: 'updated' | 'unchanged' | 'error'; deltaCount?: number; heroUrl?: string }> => {
        lastCatalogFetchAtRef.current = Date.now();
        const canIncremental =
          !options?.forceFull &&
          contentLoadedOnceRef.current &&
          Boolean(lastCatalogSignatureRef.current);

        try {
          const qs = new URLSearchParams();
          if (canIncremental) {
            qs.set('signature', lastCatalogSignatureRef.current);
            if (lastCatalogSyncIsoRef.current) {
              qs.set('since', lastCatalogSyncIsoRef.current);
            }
          } else {
            qs.set('slim', '1');
          }
          const catalogPath = `/api/catalog?${qs.toString()}`;

          const resp = await apiFetch(catalogPath, {
            cache: 'no-store',
            maxRetries: options?.maxRetries,
            timeoutMs: 10_000,
          });

          if (resp.ok) {
            const parsed = await safeParseJson<{
              unchanged?: boolean;
              incremental?: boolean;
              buildId?: string;
              catalogVersion?: number;
              signature?: string;
              serverTime?: string;
              content?: unknown;
              bannerDramaIds?: unknown;
              episodes?: unknown[];
              latestOnAirEpisodes?: unknown;
              top10Suggested?: unknown;
              promos?: unknown;
              channels?: unknown;
              notifications?: unknown;
              rankings?: CatalogRankings;
            }>(resp);
            const data = parsed.ok && parsed.data ? parsed.data : null;
            if (data) {
              if (typeof data.buildId === 'string' && data.buildId) {
                if (activeBuildIdRef.current && activeBuildIdRef.current !== data.buildId) {
                  activeBuildIdRef.current = data.buildId;
                  // Server bundle updated — fetch fresh full catalog cleanly without jarring reload loop
                  if (canIncremental) {
                    setTimeout(() => {
                      void loadCatalog({ forceFull: true });
                    }, 300);
                    return { status: 'unchanged', deltaCount: 0 };
                  }
                } else {
                  activeBuildIdRef.current = data.buildId;
                }
              }
              if (typeof data.catalogVersion === 'number') {
                lastCatalogVersionRef.current = Math.max(
                  lastCatalogVersionRef.current,
                  data.catalogVersion
                );
              }
              if (typeof data.signature === 'string' && data.signature) {
                lastCatalogSignatureRef.current = data.signature;
              }
              if (typeof data.serverTime === 'string' && data.serverTime) {
                lastCatalogSyncIsoRef.current = data.serverTime;
              }
              if (data.rankings) {
                setRankings(data.rankings);
              }
              if (Array.isArray(data.top10Suggested)) {
                setTop10Suggested(dedupeById<MediaContent>(data.top10Suggested));
              }
              if (Array.isArray(data.latestOnAirEpisodes)) {
                setLatestOnAirEpisodes(
                  dedupeById<
                    Episode & { dramaTitle?: string; dramaPosterUrl?: string; channelOrStudio?: string }
                  >(data.latestOnAirEpisodes)
                );
              }
              if (data.notifications) {
                setNotifications(dedupeById<NotificationItem>(data.notifications));
              }
              if (
                Array.isArray(data.bannerDramaIds) &&
                Date.now() - lastLocalBannerUpdateRef.current > 8000
              ) {
                const serverBanners = Array.from(
                  new Set(
                    data.bannerDramaIds.filter((id: unknown): id is string => typeof id === 'string')
                  )
                );
                setBannerDramaIds((prev) =>
                  serverBanners.length > 0 || prev.length === 0 ? serverBanners : prev
                );
              }

              if (data.unchanged) {
                return { status: 'unchanged', deltaCount: 0 };
              }

              const incContent = dedupeById<MediaContent>(data.content);
              const incEpisodes = dedupeById<Episode>(data.episodes);
              const incChannels = dedupeById<LiveChannel>(data.channels);
              setPromos([]);

              if (data.incremental) {
                const deltaCount = incContent.length + incEpisodes.length + incChannels.length;
                if (deltaCount > 0) {
                  setContent((prev) =>
                    dedupeById<MediaContent>(mergeWithUpdatedAt(prev, incContent, []))
                  );
                  setEpisodes((prev) =>
                    dedupeById<Episode>(mergeWithUpdatedAt(prev, incEpisodes, []))
                  );
                  setChannels((prev) =>
                    dedupeById<LiveChannel>(mergeWithUpdatedAt(prev, incChannels, []))
                  );
                }
                return { status: deltaCount > 0 ? 'updated' : 'unchanged', deltaCount };
              }

              const serverBanners = Array.isArray(data.bannerDramaIds)
                ? Array.from(
                    new Set(
                      data.bannerDramaIds.filter((id: unknown): id is string => typeof id === 'string')
                    )
                  )
                : [];

              // Never wipe already-loaded valid catalog items with an unexpected empty payload
              if (incContent.length > 0 || !contentLoadedOnceRef.current) {
                contentLoadedOnceRef.current = incContent.length > 0 || contentLoadedOnceRef.current;
                setContent(incContent);
              }
              if (Date.now() - lastLocalBannerUpdateRef.current > 8000) {
                setBannerDramaIds((prev) =>
                  serverBanners.length > 0 || prev.length === 0 ? serverBanners : prev
                );
              }
              setEpisodes((prev) =>
                dedupeById<Episode>(prev.length > 0 ? mergeWithUpdatedAt(prev, incEpisodes, []) : incEpisodes)
              );
              setChannels(incChannels);

              // Remove any legacy stale offline catalog caches so only ONE authoritative source exists
              try {
                localStorage.removeItem('st_dm_catalog_cache_v2');
                localStorage.removeItem('dastaan_cached_catalog_v1');
              } catch {
                // ignore storage errors
              }

              const heroMatch =
                incContent.find((c) => serverBanners.includes(c.id)) ||
                incContent.find((c) => c.isFeatured) ||
                incContent.find((c) => c.type === 'drama' || c.type === 'movie');
              return {
                status: 'updated',
                deltaCount: incContent.length,
                heroUrl: heroMatch?.posterUrl || heroMatch?.backdropUrl || '',
              };
            }
          }
        } catch {
          // Keep the last confirmed in-memory state intact without switching to any alternate dataset
        }

        return { status: 'error' };
      })();
      catalogInFlightRef.current = task;
      try {
        return await task;
      } finally {
        catalogInFlightRef.current = null;
      }
    },
    []
  );

  const refreshHealth = useCallback(async () => {
    if (isApiRateLimited()) return;
    try {
      const r = await apiFetch('/api/health');
      if (!r.ok) return;
      const parsed = await safeParseJson<Record<string, unknown>>(r);
      const h = parsed.ok && parsed.data ? parsed.data : null;
      if (!h) return;
      if (typeof h.buildId === 'string' && h.buildId) {
        activeBuildIdRef.current = h.buildId;
      }
      setIntegrations({
        firebaseConfigured: Boolean(h.firebaseConfigured),
        smtpConfigured: Boolean(h.smtpConfigured),
        cloudflareConfigured: Boolean(h.cloudflareConfigured),
      });
      setApkInfo({
        available: Boolean(h.apkAvailable),
        sizeBytes: Number(h.apkSizeBytes || 0),
        version: typeof h.apkVersion === 'string' ? h.apkVersion : undefined,
        releaseNotes: typeof h.apkReleaseNotes === 'string' ? h.apkReleaseNotes : undefined,
        externalRedirect: Boolean(h.apkExternalRedirect),
        allowGuestLivePlayback: h.allowGuestLivePlayback !== false,
        sha256: typeof h.apkSha256 === 'string' ? h.apkSha256 : null,
        leanbackReady: Boolean(h.leanbackReady),
        workflowPresent: Boolean(h.workflowPresent),
      });
    } catch {
      // ignore health refresh errors
    }
  }, []);

  const refreshCatalogAndHealth = useCallback(async () => {
    loadedContentEpisodesRef.current.clear();
    await Promise.all([loadCatalog({ forceFull: true }), refreshHealth()]);
  }, [loadCatalog, refreshHealth]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const handleManualRefreshCatalog = useCallback(async () => {
    setRefreshingCatalog(true);
    try {
      const [res] = await Promise.all([loadCatalog({ manual: true }), refreshHealth()]);
      if (res.status === 'unchanged') {
        showToast('Already up to date');
      } else if (res.status === 'updated') {
        showToast(
          res.deltaCount && res.deltaCount > 0
            ? `Synced latest releases (${res.deltaCount} updated)`
            : 'Catalog updated with latest releases'
        );
      } else {
        showToast('Reconnecting — keeping last loaded data');
      }
    } finally {
      setRefreshingCatalog(false);
    }
  }, [loadCatalog, refreshHealth, showToast]);

  // Live catalog auto-refresh via SSE (/api/catalog/stream), online reconnect, and tab focus sync
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let disposed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let sseReconnectAttempts = 0;
    const MAX_SSE_RECONNECTS = 4;

    const scheduleCatalogRefresh = (delayMs = 400) => {
      if (disposed || isApiRateLimited()) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!disposed && !isApiRateLimited()) {
          void loadCatalog();
        }
      }, delayMs);
    };

    const connectStream = () => {
      if (disposed || typeof EventSource === 'undefined' || isApiRateLimited()) return;
      if (sseReconnectAttempts >= MAX_SSE_RECONNECTS) return;
      try {
        const base = isNativeAndroidApp()
          ? (localStorage.getItem('dastaan_api_base_url')?.trim() ||
              import.meta.env.VITE_API_BASE_URL ||
              'https://ais-pre-zyn2whi3vhbssht2feqt6j-819920391745.asia-southeast1.run.app'
            ).replace(/\/+$/, '')
          : '';
        const source = new EventSource(`${base}/api/catalog/stream`, {
          withCredentials: !isNativeAndroidApp(),
        });
        es = source;
        source.onopen = () => {
          sseReconnectAttempts = 0;
        };
        source.addEventListener('hello', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data || '{}') as { version?: number };
            if (
              typeof payload.version === 'number' &&
              lastCatalogVersionRef.current > 0 &&
              payload.version > lastCatalogVersionRef.current
            ) {
              scheduleCatalogRefresh(400);
            }
          } catch {
            // ignore malformed hello payload
          }
        });
        source.addEventListener('catalog_updated', () => {
          loadedContentEpisodesRef.current.clear();
          scheduleCatalogRefresh(350);
        });
        source.onerror = () => {
          source.close();
          if (es === source) es = null;
          if (!disposed && !reconnectTimer && sseReconnectAttempts < MAX_SSE_RECONNECTS) {
            const delayMs = Math.min(80_000, 10_000 * Math.pow(2, sseReconnectAttempts));
            sseReconnectAttempts += 1;
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              if (document.visibilityState === 'visible') {
                connectStream();
              }
            }, delayMs);
          }
        };
      } catch {
        // Fallback safely when EventSource is unavailable
      }
    };

    // Wait until Home has rendered & settled before opening persistent SSE/Firestore channels
    let unsubFirestore = () => {};
    const initialSseTimer = setTimeout(() => {
      if (!disposed && document.visibilityState === 'visible' && !isApiRateLimited()) {
        connectStream();
      }
    }, 5000);

    let lastOverlayVersion = 0;
    const applyFirestoreLiveOverlay = async (forceCheck = false) => {
      if (disposed || !isFirebaseConfigured) return;
      try {
        const overlay = await fetchPublishedCatalogOverlayFromFirestore(
          forceCheck ? 0 : lastOverlayVersion
        );
        if (!overlay || disposed) return;
        lastOverlayVersion = Math.max(lastOverlayVersion, overlay.version);
        if (overlay.unchanged) return;

        const delContent = new Set<string>(overlay.deleted?.content || []);
        const delEpisodes = new Set<string>(overlay.deleted?.episodes || []);
        const delPromos = new Set<string>(overlay.deleted?.promos || []);
        const delChannels = new Set<string>(overlay.deleted?.channels || []);

        if (overlay.content.length > 0 || delContent.size > 0) {
          setContent((prev) =>
            dedupeById<MediaContent>(
              mergeWithUpdatedAt(
                prev.filter((c) => !delContent.has(c.id)),
                overlay.content.filter((c) => !delContent.has(c.id)),
                Array.from(delContent)
              )
            )
          );
        }
        if (overlay.episodes.length > 0 || delEpisodes.size > 0) {
          setEpisodes((prev) =>
            dedupeById<Episode>(
              mergeWithUpdatedAt(
                prev.filter((e) => !delEpisodes.has(e.id)),
                overlay.episodes.filter((e) => !delEpisodes.has(e.id)),
                Array.from(delEpisodes)
              )
            )
          );
        }
        if (overlay.promos.length > 0 || delPromos.size > 0) {
          setPromos((prev) =>
            dedupeById<UpcomingPromo>(
              mergeWithUpdatedAt(
                prev.filter((p) => !delPromos.has(p.id)),
                overlay.promos.filter((p) => !delPromos.has(p.id)),
                Array.from(delPromos)
              )
            )
          );
        }
        if (overlay.channels.length > 0 || delChannels.size > 0) {
          setChannels((prev) =>
            dedupeById<LiveChannel>(
              mergeWithUpdatedAt(
                prev.filter((ch) => !delChannels.has(ch.id)),
                overlay.channels.filter((ch) => !delChannels.has(ch.id)),
                Array.from(delChannels)
              )
            )
          );
        }
        if (
          Array.isArray(overlay.bannerDramaIds) &&
          overlay.bannerDramaIds.length > 0 &&
          Date.now() - lastLocalBannerUpdateRef.current > 8000
        ) {
          setBannerDramaIds(Array.from(new Set(overlay.bannerDramaIds)));
        }
      } catch {
        // Non-blocking: authoritative backend REST catalog remains active
      }
    };

    const initialFirestoreTimer = setTimeout(() => {
      if (!disposed && isFirebaseConfigured) {
        // Fetch live Firestore overlay once non-blocking so AI Studio Preview shows latest Owner edits
        void applyFirestoreLiveOverlay(false);
        unsubFirestore = subscribeToCatalogChangesFromFirestore((version) => {
          if (version > 0 && version > lastOverlayVersion) {
            void applyFirestoreLiveOverlay(true);
            scheduleCatalogRefresh(450);
          }
        });
      }
    }, 6500);

    let lastVisibilityCheckAt = Date.now();
    let hiddenAt = 0;
    const checkCatalogVersionBeforeRefresh = async () => {
      if (disposed || isApiRateLimited('catalog')) return;
      try {
        const vr = await apiFetch('/api/catalog/version');
        if (!vr.ok) return;
        const parsed = await safeParseJson<{
          version?: number;
          catalogVersion?: number;
          signature?: string;
          catalogSignature?: string;
        }>(vr);
        const ver = parsed.ok
          ? parsed.data?.catalogVersion ?? parsed.data?.version
          : undefined;
        const sig = parsed.ok
          ? parsed.data?.signature ?? parsed.data?.catalogSignature
          : undefined;
        if (
          (typeof ver === 'number' && ver > lastCatalogVersionRef.current) ||
          (sig && lastCatalogSignatureRef.current && sig !== lastCatalogSignatureRef.current)
        ) {
          scheduleCatalogRefresh(300);
        }
      } catch {
        // ignore version check error; keep last confirmed catalog state
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      const now = Date.now();
      const hiddenDurationMs = hiddenAt > 0 ? now - hiddenAt : 0;
      hiddenAt = 0;
      const sseOpen = Boolean(es && es.readyState === EventSource.OPEN);
      // Avoid burst requests when rapidly switching back from WhatsApp/notifications while SSE is healthy
      if (sseOpen && hiddenDurationMs < 60_000) return;
      if (now - lastVisibilityCheckAt < 25_000) return;
      lastVisibilityCheckAt = now;
      if (!sseOpen) {
        void checkCatalogVersionBeforeRefresh();
      } else {
        scheduleCatalogRefresh(400);
      }
      if (!es && sseReconnectAttempts < MAX_SSE_RECONNECTS && !isApiRateLimited()) {
        connectStream();
      }
    };

    const onWindowFocusOrPageShow = (evt: Event) => {
      if (evt.type === 'pageshow' && !(evt as PageTransitionEvent).persisted) return;
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      const sseOpen = Boolean(es && es.readyState === EventSource.OPEN);
      if (sseOpen) return;
      if (now - lastVisibilityCheckAt < 25_000) return;
      lastVisibilityCheckAt = now;
      void checkCatalogVersionBeforeRefresh();
      if (!es && sseReconnectAttempts < MAX_SSE_RECONNECTS && !isApiRateLimited()) {
        connectStream();
      }
    };

    const onNetworkOnline = () => {
      sseReconnectAttempts = 0;
      scheduleCatalogRefresh(500);
      if (!es && !isApiRateLimited()) {
        connectStream();
      }
    };

    // Conservative fallback sync only when SSE is down, tab is visible, and not rate-limited
    const fallbackTimer = setInterval(() => {
      if (
        document.visibilityState === 'visible' &&
        !isApiRateLimited() &&
        (!es || es.readyState !== EventSource.OPEN)
      ) {
        scheduleCatalogRefresh(200);
      }
    }, 120_000);

    const flushOnOnline = () => {
      void flushOfflineProgressQueue(authToken);
    };
    window.addEventListener('focus', onWindowFocusOrPageShow);
    window.addEventListener('pageshow', onWindowFocusOrPageShow);
    window.addEventListener('online', onNetworkOnline);
    window.addEventListener('online', flushOnOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      clearTimeout(initialSseTimer);
      clearTimeout(initialFirestoreTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallbackTimer);
      if (es) es.close();
      unsubFirestore();
      window.removeEventListener('focus', onWindowFocusOrPageShow);
      window.removeEventListener('pageshow', onWindowFocusOrPageShow);
      window.removeEventListener('online', onNetworkOnline);
      window.removeEventListener('online', flushOnOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadCatalog]);

  // Boot sequence: real initialization gate with smooth 1 -> 100 progress (never fake 100%)
  useEffect(() => {
    let mounted = true;
    const bootStartedAt = Date.now();
    let realTasksDone = false;
    let targetProgress = 12;
    let displayProgress = 1;

    setBootProgress(1);
    setBootStatus('Initializing Dastaan M+...');

    const progressTimer = setInterval(() => {
      if (!mounted) return;
      const elapsed = Date.now() - bootStartedAt;
      if (elapsed > 6500 && !realTasksDone) {
        setBootDelayed(true);
        setBootStatus('Taking longer than usual — waiting for live server...');
      }
      if (realTasksDone) {
        // Glide cleanly to 100 once real init finishes
        displayProgress = Math.min(100, displayProgress + Math.max(4, Math.ceil((100 - displayProgress) * 0.35)));
      } else {
        // Smooth asymptotic progression up to 94% until real initialization completes
        const cap = Math.min(94, targetProgress);
        if (displayProgress < cap) {
          displayProgress = Math.min(cap, displayProgress + 2);
        } else if (displayProgress < 92) {
          displayProgress = Math.min(92, displayProgress + 1);
        }
      }
      setBootProgress(displayProgress);
    }, 85);

    async function hydrateUserSession(): Promise<void> {
      try {
        const r = await apiFetch('/api/user/me', { maxRetries: 0, timeoutMs: 7000 });
        if (!r.ok) return;
        const parsed = await safeParseJson<{
          authenticated?: boolean;
          user?: UserSession;
          watchlist?: WatchlistItem[];
          history?: WatchHistoryItem[];
        }>(r);
        const me = parsed.ok ? parsed.data : null;
        if (me?.authenticated && me.user && mounted) {
          setUser(me.user);
          setWatchlist(dedupeById<WatchlistItem>(me.watchlist));
          setHistory(dedupeById<WatchHistoryItem>(me.history));
          if (isAdminRouteActive() && me.user.isOwner) {
            setScreen((curr) => (curr === 'admin_login' ? 'admin_dashboard' : curr));
          } else if (!isAdminRouteActive() && needsGoogleCustomUsername(me.user)) {
            setShowUsernameModal((curr) => (curr === 'none' ? 'required' : curr));
          } else if (!needsGoogleCustomUsername(me.user)) {
            setShowUsernameModal((curr) => (curr === 'required' ? 'none' : curr));
          }
        }
      } catch {
        // Non-blocking: guest viewing continues smoothly
      } finally {
        if (mounted) {
          setAuthBooting(false);
        }
      }
    }

    async function boot() {
      // Stage 1: App shell painted immediately (dark #071426 via index.html + splash)
      setStartupStage('shell_mounted');

      // Stage 2: Load essential config / single lightweight backend readiness check
      setStartupStage('config_load');
      if (mounted) setBootStatus('Checking live service...');
      let healthOk = false;
      try {
        const r = await apiFetch('/api/health', { maxRetries: 0, timeoutMs: 6000 });
        if (r.ok) {
          healthOk = true;
          const parsed = await safeParseJson<Record<string, unknown>>(r);
          const h = parsed.ok && parsed.data ? parsed.data : null;
          if (h && mounted) {
            setIntegrations({
              firebaseConfigured: Boolean(h.firebaseConfigured),
              smtpConfigured: Boolean(h.smtpConfigured),
              cloudflareConfigured: Boolean(h.cloudflareConfigured),
            });
            setApkInfo({
              available: Boolean(h.apkAvailable),
              sizeBytes: Number(h.apkSizeBytes || 0),
              version: typeof h.apkVersion === 'string' ? h.apkVersion : 'V 1.1',
              releaseNotes: typeof h.apkReleaseNotes === 'string' ? h.apkReleaseNotes : undefined,
              externalRedirect: Boolean(h.apkExternalRedirect),
              allowGuestLivePlayback: h.allowGuestLivePlayback !== false,
              sha256: typeof h.apkSha256 === 'string' ? h.apkSha256 : null,
              leanbackReady: Boolean(h.leanbackReady),
              workflowPresent: Boolean(h.workflowPresent),
            });
          }
        }
      } catch {
        // Continue to cached/fallback boot even if health check fails
      }
      targetProgress = Math.max(targetProgress, 32);
      setStartupStage('backend_check', healthOk ? 'ok' : 'health_degraded');

      // On /admin routes hydrate owner session promptly; on viewer routes defer non-essential auth until after Home renders
      if (isAdminRouteActive()) {
        setStartupStage('auth_init', 'admin_route');
        await hydrateUserSession();
      }

      // Stage 3: Single slim catalog request (no parallel Firestore storm, no startup retry multiplication)
      setStartupStage('catalog_load');
      if (mounted) setBootStatus('Loading live catalog...');
      const catalogRes = await loadCatalog({
        forceFull: true,
        skipOverlay: true,
        maxRetries: 0,
      });
      targetProgress = Math.max(targetProgress, 84);

      if (catalogRes.status === 'error') {
        setStartupStage('degraded', isApiRateLimited() ? 'rate_limited_fallback' : 'catalog_fallback');
        if (mounted) setBootStatus('Showing saved catalog...');
      }

      // Keep splash snappy — never block Home on slow external images or fonts
      const minSplashMs = 650;
      const remaining = Math.max(0, minSplashMs - (Date.now() - bootStartedAt));
      if (remaining > 0 && mounted && !isAdminRouteActive()) {
        await new Promise((r) => setTimeout(r, remaining));
      }

      // Stage 4: Render Home immediately
      realTasksDone = true;
      if (mounted) {
        setBootDelayed(false);
        setBootStatus('Ready');
        setBootProgress(100);
        if (!isAdminRouteActive()) {
          setScreen((curr) => (curr === 'splash' ? 'home' : curr));
        }
      }
      setStartupStage('home_rendered', catalogRes.status);
      setTimeout(() => clearInterval(progressTimer), 400);

      // Stage 5: Progressively load non-essential services AFTER Home is already painted
      setStartupStage('progressive_services');
      if (!isAdminRouteActive()) {
        setTimeout(() => {
          if (mounted) {
            setStartupStage('auth_init', 'deferred_after_home');
            void hydrateUserSession();
          }
        }, 1200);
      }
      setTimeout(() => {
        if (mounted && !isApiRateLimited() && !sessionStorage.getItem('dastaan_guest_counted')) {
          sessionStorage.setItem('dastaan_guest_counted', '1');
          apiFetch('/api/analytics/event', {
            method: 'POST',
            maxRetries: 0,
            body: JSON.stringify({ event: 'guest_session' }),
          }).catch(() => {});
        }
      }, 2800);
    }

    boot();

    const onHashOrPop = () => {
      if (isAdminRouteActive()) {
        setScreen('admin_login');
      } else {
        setScreen((curr) => (curr.startsWith('admin_') ? 'home' : curr));
      }
    };
    window.addEventListener('hashchange', onHashOrPop);
    window.addEventListener('popstate', onHashOrPop);
    return () => {
      mounted = false;
      window.removeEventListener('hashchange', onHashOrPop);
      window.removeEventListener('popstate', onHashOrPop);
    };
  }, [loadCatalog]);

  // Foreground App Active Time heartbeat (strictly separate from Video Watch Time; pauses when tab hidden)
  useEffect(() => {
    if (screen === 'splash' || screen.startsWith('admin_')) return;
    let guestId = '';
    try {
      guestId = sessionStorage.getItem('dastaan_guest_hb_id') || '';
      if (!guestId) {
        guestId = `g_${Math.random().toString(36).slice(2, 12)}`;
        sessionStorage.setItem('dastaan_guest_hb_id', guestId);
      }
    } catch {
      guestId = 'g_anon';
    }
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || isApiRateLimited()) return;
      apiFetch('/api/analytics/heartbeat', {
        method: 'POST',
        token: authToken,
        maxRetries: 0,
        body: JSON.stringify({
          kind: 'app',
          deltaSeconds: 30,
          guestId,
        }),
      }).catch(() => {});
    }, 30_000);
    return () => clearInterval(timer);
  }, [screen, authToken]);

  // Listen to Firebase Auth state changes if Firebase is configured
  useEffect(() => {
    if (!isFirebaseConfigured || !firebaseAuth) return;
    const unsub = firebaseAuth.onAuthStateChanged(async (fbUser) => {
      if (fbUser && fbUser.emailVerified) {
        try {
          const idToken = await fbUser.getIdToken();
          const [exchanged, fbWatch, fbHist, fbProfile] = await Promise.all([
            exchangeGoogleSessionToken(idToken)
              .then((r) => (r.ok && r.data ? r.data : null))
              .catch(() => null),
            fetchFirebaseWatchlist(fbUser.uid).catch(() => []),
            fetchFirebaseHistory(fbUser.uid).catch(() => []),
            fetchFirebaseUserProfile(fbUser.uid).catch(() => null),
          ]);
          setAuthToken(exchanged?.token || idToken);

          const backendUser: UserSession | undefined = exchanged?.user;
          const meResp = exchanged
            ? {
                authenticated: true,
                user: exchanged.user,
                watchlist: exchanged.watchlist,
                history: exchanged.history,
              }
            : null;

          const safeFbName =
            fbProfile?.displayName &&
            !fbProfile.displayName.includes('@') &&
            fbProfile.displayName.trim() !== 'Member' &&
            fbProfile.displayName.trim().length <= 10
              ? fbProfile.displayName.trim()
              : '';
          const fbCompleted = Boolean(fbProfile?.customUsernameSet && safeFbName);
          const backendCompleted = Boolean(
            backendUser?.customUsernameSet &&
              backendUser.displayName &&
              !backendUser.displayName.includes('@') &&
              backendUser.displayName.trim() !== 'Member' &&
              backendUser.displayName.trim().length <= 10
          );
          const preferredCustomFlag = fbCompleted || backendCompleted;

          // If Firestore already has a permanently saved username while backend was stale, sync silently once
          if (fbCompleted && !backendCompleted && safeFbName && (exchanged?.token || idToken)) {
            apiFetch('/api/user/username', {
              method: 'POST',
              token: exchanged?.token || idToken,
              body: JSON.stringify({
                username: safeFbName,
                ...(fbProfile?.lastUsernameChangedAt
                  ? { lastUsernameChangedAt: fbProfile.lastUsernameChangedAt }
                  : {}),
              }),
            }).catch(() => {});
          }

          setUser((prev) => {
            const prefs = backendUser?.preferences || prev.preferences || DEFAULT_PREFS;
            const candidateName =
              (backendCompleted && backendUser?.displayName) ||
              (fbCompleted && safeFbName) ||
              (backendUser?.displayName && !backendUser.displayName.includes('@')
                ? backendUser.displayName
                : safeFbName || 'Member');
            const lastChangedIso =
              backendUser?.lastUsernameChangedAt || fbProfile?.lastUsernameChangedAt;
            const nextChangeMs = lastChangedIso
              ? Date.parse(lastChangedIso) + 7 * 24 * 60 * 60 * 1000
              : NaN;
            const computedNextIso =
              preferredCustomFlag && Number.isFinite(nextChangeMs) && Date.now() < nextChangeMs
                ? new Date(nextChangeMs).toISOString()
                : undefined;
            const computedCanChange = preferredCustomFlag
              ? !computedNextIso
              : true;

            const resolved: UserSession = backendUser
              ? {
                  ...backendUser,
                  displayName: candidateName,
                  customUsernameSet: preferredCustomFlag,
                  lastUsernameChangedAt: lastChangedIso,
                  nextUsernameChangeAt: computedNextIso,
                  canChangeUsername: computedCanChange,
                  preferences: prefs,
                }
              : {
                  mode: 'registered',
                  uid: fbUser.uid,
                  email: fbUser.email || undefined,
                  displayName: candidateName,
                  customUsernameSet: preferredCustomFlag,
                  lastUsernameChangedAt: lastChangedIso,
                  nextUsernameChangeAt: computedNextIso,
                  canChangeUsername: computedCanChange,
                  emailVerified: true,
                  authProvider: 'firebase_google',
                  preferences: prefs,
                };
            if (fbUser.email) {
              syncFirebaseUserProfile(
                fbUser.uid,
                resolved.displayName,
                fbUser.email,
                true,
                prefs,
                preferredCustomFlag
              ).catch(() => {});
              if (resolved.isOwner) {
                syncOwnerAdminRecord(fbUser.uid, fbUser.email).catch(() => {});
              }
            }
            if (!isAdminRouteActive() && needsGoogleCustomUsername(resolved)) {
              setShowUsernameModal((curr) => (curr === 'none' ? 'required' : curr));
            } else {
              setShowUsernameModal((curr) => (curr === 'required' ? 'none' : curr));
            }
            return resolved;
          });

          const mergedWatchlist = meResp?.watchlist?.length ? meResp.watchlist : fbWatch;
          const mergedHistory = meResp?.history?.length ? meResp.history : fbHist;
          if (mergedWatchlist && mergedWatchlist.length > 0) {
            setWatchlist(dedupeById<WatchlistItem>(mergedWatchlist));
          }
          if (mergedHistory && mergedHistory.length > 0) {
            setHistory(dedupeById<WatchHistoryItem>(mergedHistory));
          }

          if (isAdminRouteActive() && backendUser?.isOwner) {
            setScreen((curr) => (curr === 'admin_login' ? 'admin_dashboard' : curr));
          }
        } catch {
          // ignore transient token hydration errors
        } finally {
          setAuthBooting(false);
        }
      }
    });
    return () => unsub();
  }, []);

  const selectedContent = useMemo(
    () =>
      content.find(
        (c) =>
          c.id === selectedContentId ||
          (selectedContentId !== null &&
            Array.isArray(c.mergedFromIds) &&
            c.mergedFromIds.includes(selectedContentId))
      ) || null,
    [content, selectedContentId]
  );

  const visibleNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (n.type === 'new_episode' && !user.preferences.notifyNewEpisodes) return false;
      if (
        (n.type === 'new_drama' || n.type === 'new_movie' || n.type === 'upcoming_release') &&
        !user.preferences.notifyNewReleases
      ) {
        return false;
      }
      if ((n.type === 'new_teaser' || n.type === 'date_change') && !user.preferences.notifyPromos) {
        return false;
      }
      return true;
    });
  }, [notifications, user.preferences]);

  // --- Playback Handlers ---
  const recordPlayAnalytics = (contentId: string, title: string, episodeId?: string) => {
    apiFetch('/api/analytics/event', {
      method: 'POST',
      body: JSON.stringify({
        event: 'play',
        contentId,
        episodeId,
        title,
        isGuest: user.mode === 'guest',
      }),
    }).catch(() => {});
  };

  const loadedContentEpisodesRef = useRef<Set<string>>(new Set());

  const ensureContentEpisodesLoaded = useCallback(
    async (contentId: string, options?: { force?: boolean }): Promise<Episode[]> => {
      if (!contentId) return [];
      if (!options?.force && loadedContentEpisodesRef.current.has(contentId)) {
        return [];
      }
      loadedContentEpisodesRef.current.add(contentId);
      const collected: Episode[] = [];
      try {
        let cursor: string | null = null;
        let pages = 0;
        do {
          const qs = new URLSearchParams({ limit: '100' });
          if (cursor) qs.set('cursor', cursor);
          const resp = await apiFetch(
            `/api/content/${encodeURIComponent(contentId)}/episodes?${qs.toString()}`
          );
          if (!resp.ok) {
            loadedContentEpisodesRef.current.delete(contentId);
            break;
          }
          const parsed = await safeParseJson<{
            items?: Episode[];
            nextCursor?: string | null;
            hasMore?: boolean;
          }>(resp);
          if (!parsed.ok || !parsed.data) {
            loadedContentEpisodesRef.current.delete(contentId);
            break;
          }
          if (Array.isArray(parsed.data.items)) {
            collected.push(...parsed.data.items);
          }
          cursor = parsed.data.hasMore && parsed.data.nextCursor ? parsed.data.nextCursor : null;
          pages += 1;
        } while (cursor && pages < 50);

        if (collected.length > 0) {
          setEpisodes((prev) => dedupeById<Episode>([...prev, ...collected]));
        }
      } catch {
        loadedContentEpisodesRef.current.delete(contentId);
      }
      return collected;
    },
    []
  );

  useEffect(() => {
    if (screen === 'drama_details' && selectedContentId) {
      void ensureContentEpisodesLoaded(selectedContentId);
    }
  }, [screen, selectedContentId, ensureContentEpisodesLoaded]);

  const handleOpenDetails = (item: MediaContent) => {
    const curr = screenRef.current;
    if (
      curr !== 'drama_details' &&
      curr !== 'movie_details' &&
      curr !== 'player' &&
      curr !== 'splash' &&
      !curr.startsWith('admin_')
    ) {
      detailsOriginRef.current = curr;
    }
    setSelectedContentId(item.id);
    if (item.type === 'drama' || item.type === 'ost') {
      const currentLoadedCount = episodes.filter((e) => e.contentId === item.id).length;
      const shouldForce =
        typeof item.episodeCount === 'number' && item.episodeCount > currentLoadedCount;
      void ensureContentEpisodesLoaded(item.id, { force: shouldForce });
    }
    navigate(item.type === 'movie' ? 'movie_details' : 'drama_details');
  };

  const requireSignedInForPlayback = (
    resumeAction: () => void,
    options?: { isLive?: boolean }
  ): boolean => {
    if (user.mode === 'registered') return true;
    if (options?.isLive && apkInfo.allowGuestLivePlayback !== false) return true;
    pendingGuestActionRef.current = resumeAction;
    setGuestLoginPromptOpen(true);
    return false;
  };

  const handlePlayContent = (item: MediaContent, resumeSec?: number, bypassAuthCheck = false) => {
    if (
      !bypassAuthCheck &&
      !requireSignedInForPlayback(() => handlePlayContent(item, resumeSec, true))
    ) {
      return;
    }
    if (item.type === 'drama' || item.type === 'ost') {
      const dramaEps = episodes
        .filter((e) => e.contentId === item.id)
        .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
      if (dramaEps.length > 0) {
        const hist = [...history]
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .find((h) => h.contentId === item.id && !h.completed);
        const epToPlay =
          (hist?.episodeId && dramaEps.find((e) => e.id === hist.episodeId)) || dramaEps[0];
        void ensureContentEpisodesLoaded(item.id);
        handlePlayEpisode(epToPlay, item, resumeSec ?? hist?.progressSeconds);
        return;
      }
      // On slim catalog boot, fetch this title's episodes on demand before opening the player
      if (!loadedContentEpisodesRef.current.has(item.id)) {
        void ensureContentEpisodesLoaded(item.id).then((fetched) => {
          if (fetched.length > 0) {
            const sorted = [...fetched].sort(
              (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
            );
            const hist = [...history]
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              .find((h) => h.contentId === item.id && !h.completed);
            const epToPlay =
              (hist?.episodeId && sorted.find((e) => e.id === hist.episodeId)) || sorted[0];
            handlePlayEpisode(epToPlay, item, resumeSec ?? hist?.progressSeconds);
          } else {
            setSelectedContentId(item.id);
            navigate('drama_details');
          }
        });
        return;
      }
    }

    const hist = history.find((h) => h.contentId === item.id && !h.episodeId && !h.completed);
    const title = item.titleConfirmed ? item.title : t.labels.comingSoonTitle;
    recordPlayAnalytics(item.id, title);
    setPlayerTarget({
      contentId: item.id,
      title,
      subtitle: item.channelOrStudio,
      source: item.source || item.teaserSource || {
        kind: 'none',
        url: '',
        availableQualities: [],
        subtitles: [],
        audioTracks: [],
      },
      initialTimeSeconds: resumeSec ?? hist?.progressSeconds ?? 0,
      introStartSeconds: item.introStartSeconds,
      introEndSeconds: item.introEndSeconds,
    });
    navigate('player');
  };

  const handlePlayEpisode = (
    ep: Episode,
    parent?: MediaContent,
    resumeSec?: number,
    bypassAuthCheck = false
  ) => {
    if (
      !bypassAuthCheck &&
      !requireSignedInForPlayback(() => handlePlayEpisode(ep, parent, resumeSec, true))
    ) {
      return;
    }
    const parentDrama = parent || content.find((c) => c.id === ep.contentId);
    const dramaEps = episodes
      .filter((e) => e.contentId === ep.contentId)
      .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
    const hist = history.find((h) => h.episodeId === ep.id && !h.completed);
    const title = parentDrama?.titleConfirmed ? parentDrama.title : ep.title;
    const labelPrefix =
      parentDrama?.type === 'ost'
        ? `Track ${ep.episodeNumber}`
        : `S${ep.seasonNumber} E${ep.episodeNumber}`;
    const sub = `${labelPrefix} · ${
      ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle
    }`;
    recordPlayAnalytics(ep.contentId, `${title} - ${sub}`, ep.id);
    setPlayerTarget({
      contentId: ep.contentId,
      episodeId: ep.id,
      title,
      subtitle: sub,
      source: ep.source,
      initialTimeSeconds: resumeSec ?? hist?.progressSeconds ?? 0,
      episodes: dramaEps,
      introStartSeconds: ep.introStartSeconds ?? parentDrama?.introStartSeconds,
      introEndSeconds: ep.introEndSeconds ?? parentDrama?.introEndSeconds,
    });
    navigate('player');
  };

  const applyLiveBroadcastTarget = (payload: Partial<LiveBroadcastNowResponse>) => {
    const cur = payload.current;
    if (!cur) {
      showToast('DASTAAN M+ LIVE currently has no eligible episode queued.');
      return false;
    }
    setPlayerTarget({
      contentId: cur.contentId,
      episodeId: cur.episodeId,
      title: `${cur.dramaTitle} — Ep ${cur.episodeNumber}`,
      subtitle: `${payload.channelName || 'DASTAAN M+ LIVE'} · ${cur.episodeTitle}`,
      source: cur.source,
      isLive: true,
      isLiveBroadcast: true,
      initialTimeSeconds: Math.max(0, Math.floor(cur.elapsedSeconds || 0)),
      broadcastChannelName: payload.channelName || 'DASTAAN M+ LIVE',
      broadcastLogoUrl: '/assets/aistudio/file_000000003230820b97ef748f246cda6c_6c3e0a5a.png',
    });
    return true;
  };

  const handleLiveBroadcastEnded = async (finishedEpisodeId?: string) => {
    try {
      const params = new URLSearchParams({ advance: '1' });
      if (finishedEpisodeId) params.set('finishedEpisodeId', finishedEpisodeId);
      const res = await apiFetch(`/api/live-broadcast/now?${params.toString()}`);
      const parsed = await safeParseJson<LiveBroadcastNowResponse>(res);
      const data = parsed.data;
      if (data?.ok && data.current) {
        applyLiveBroadcastTarget(data);
      }
    } catch {
      // keep player alive without jarring exit
    }
  };

  const handleLiveBroadcastError = async (failedEpisodeId?: string, failureReason?: string) => {
    // P18 ISOLATION: Never skip or advance the global central LIVE broadcast because of one viewer's playback failure.
    try {
      await apiFetch('/api/live-broadcast/report-client-error', {
        method: 'POST',
        body: JSON.stringify({
          episodeId: failedEpisodeId || 'unknown',
          reason: (failureReason || 'viewer_playback_error').slice(0, 180),
        }),
      });
      showToast('Playback issue detected on your connection. Retrying stream without interrupting LIVE broadcast.');
    } catch {
      // non-fatal isolated error log
    }
  };

  // Keep active LIVE viewers synced to the shared backend broadcast timeline every 30s
  useEffect(() => {
    if (screen !== 'player' || !playerTarget?.isLiveBroadcast) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch('/api/live-broadcast/now', { skipCache: true });
        const parsed = await safeParseJson<LiveBroadcastNowResponse>(res);
        const live = parsed.data;
        if (cancelled || !live?.ok || !live.current) return;
        setPlayerTarget((prev) => {
          if (!prev || !prev.isLiveBroadcast) return prev;
          if (prev.episodeId === live.current!.episodeId) return prev;
          return {
            contentId: live.current!.contentId,
            episodeId: live.current!.episodeId,
            title: `${live.current!.dramaTitle} — Ep ${live.current!.episodeNumber}`,
            subtitle: `${live.channelName || 'DASTAAN M+ LIVE'} · ${live.current!.episodeTitle}`,
            source: live.current!.source,
            isLive: true,
            isLiveBroadcast: true,
            initialTimeSeconds: Math.max(0, Math.floor(live.current!.elapsedSeconds || 0)),
            broadcastChannelName: live.channelName || 'DASTAAN M+ LIVE',
            broadcastLogoUrl: '/assets/aistudio/file_000000003230820b97ef748f246cda6c_6c3e0a5a.png',
          };
        });
      } catch {
        // non-fatal sync tick
      }
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [screen, playerTarget?.isLiveBroadcast]);

  const handlePlayChannel = async (ch: LiveChannel, bypassAuthCheck = false) => {
    if (
      !bypassAuthCheck &&
      !requireSignedInForPlayback(() => void handlePlayChannel(ch, true), { isLive: true })
    ) {
      return;
    }
    recordPlayAnalytics(ch.id, ch.name);
    if (ch.id === 'ch_dastaan_live') {
      try {
        const res = await apiFetch('/api/live-broadcast/now');
        const parsed = await safeParseJson<LiveBroadcastNowResponse>(res);
        const data = parsed.data;
        if (data?.ok && applyLiveBroadcastTarget(data)) {
          navigate('player');
          return;
        }
      } catch {
        showToast('Could not tune into DASTAAN M+ LIVE right now.');
      }
      return;
    }
    setPlayerTarget({
      contentId: ch.id,
      title: ch.name,
      subtitle: ch.category,
      source: ch.streamSource,
      isLive: true,
    });
    navigate('player');
  };

  const handlePlayPromo = (promo: UpcomingPromo, bypassAuthCheck = false) => {
    if (
      !bypassAuthCheck &&
      !requireSignedInForPlayback(() => handlePlayPromo(promo, true))
    ) {
      return;
    }
    if (promo.linkedEpisodeId) {
      const linkedEp = episodes.find((e) => e.id === promo.linkedEpisodeId);
      if (linkedEp) {
        handlePlayEpisode(linkedEp, undefined, undefined, true);
        return;
      }
    }
    setPlayerTarget({
      contentId: promo.contentId,
      title: `${promo.dramaTitle} — ${promo.title}`,
      subtitle: promo.releaseDateConfirmed ? promo.releaseDate : t.labels.comingSoonTitle,
      source: promo.teaserSource || {
        kind: 'none',
        url: '',
        availableQualities: [],
        subtitles: [],
        audioTracks: [],
      },
    });
    navigate('player');
  };

  // --- Watchlist & History Persistence ---
  const persistWatchlist = async (next: WatchlistItem[], changedItem?: WatchlistItem, removedId?: string) => {
    setWatchlist(next);
    if (user.mode === 'guest') {
      try {
        localStorage.setItem(GUEST_WATCHLIST_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
    } else {
      apiFetch('/api/user/watchlist', {
        method: 'PUT',
        token: authToken,
        body: JSON.stringify({ watchlist: next }),
      }).catch(() => {});
      if (user.authProvider === 'firebase_google' && isFirebaseConfigured) {
        if (changedItem) upsertFirebaseWatchlistItem(user.uid, changedItem).catch(() => {});
        if (removedId) removeFirebaseWatchlistItem(user.uid, removedId).catch(() => {});
      }
    }
  };

  const handleToggleSave = (item: MediaContent) => {
    const existing = watchlist.find((w) => w.contentId === item.id && !w.episodeId);
    if (existing) {
      const next = watchlist.filter((w) => w.id !== existing.id);
      persistWatchlist(next, undefined, existing.id);
      showToast('Removed from My List');
    } else {
      const entry: WatchlistItem = {
        id: `wl_${item.id}`,
        contentId: item.id,
        contentType: item.type,
        addedAt: new Date().toISOString(),
      };
      persistWatchlist([entry, ...watchlist], entry);
      showToast('Saved to My List');
    }
  };

  const playerTargetRef = useRef<PlayerTarget | null>(playerTarget);
  useEffect(() => {
    playerTargetRef.current = playerTarget;
  }, [playerTarget]);

  const handlePlayEpisodeRef = useRef(handlePlayEpisode);
  useEffect(() => {
    handlePlayEpisodeRef.current = handlePlayEpisode;
  });

  const handlePlayerBack = useCallback(() => {
    navigateBack(previousScreenRef.current === 'player' || previousScreenRef.current === 'splash' ? 'home' : previousScreenRef.current);
  }, [navigateBack]);

  const handlePlayerSelectEpisode = useCallback((ep: Episode) => {
    handlePlayEpisodeRef.current(ep);
  }, []);

  const handleProgressSave = useCallback(
    (progressSeconds: number, durationSeconds: number, completed: boolean) => {
      const currentTarget = playerTargetRef.current;
      if (!currentTarget) return;
      const histId = currentTarget.episodeId
        ? `h_${currentTarget.contentId}_${currentTarget.episodeId}`
        : `h_${currentTarget.contentId}`;
      const entry: WatchHistoryItem = {
        id: histId,
        contentId: currentTarget.contentId,
        episodeId: currentTarget.episodeId,
        progressSeconds: Math.floor(progressSeconds),
        durationSeconds: Math.floor(durationSeconds),
        completed,
        updatedAt: new Date().toISOString(),
      };
      setHistory((prev) => {
        const next = [entry, ...prev.filter((h) => h.id !== histId)].slice(0, 200);
        if (user.mode === 'guest') {
          try {
            localStorage.setItem(GUEST_HISTORY_KEY, JSON.stringify(next));
          } catch {
            // ignore
          }
        } else {
          void syncWatchProgressNow(
            {
              contentId: currentTarget.contentId,
              episodeId: currentTarget.episodeId,
              progressSeconds: Math.floor(progressSeconds),
              durationSeconds: Math.floor(durationSeconds),
              completed,
            },
            authToken
          );
          if (user.authProvider === 'firebase_google' && isFirebaseConfigured) {
            upsertFirebaseHistoryItem(user.uid, entry).catch(() => {});
          }
        }
        return next;
      });
    },
    [user.mode, user.authProvider, user.uid, authToken]
  );

  const handleRemoveHistoryItem = (historyId: string) => {
    const next = history.filter((h) => h.id !== historyId);
    setHistory(next);
    if (user.mode === 'guest') {
      localStorage.setItem(GUEST_HISTORY_KEY, JSON.stringify(next));
    } else {
      apiFetch('/api/user/history', {
        method: 'PUT',
        token: authToken,
        body: JSON.stringify({ history: next }),
      }).catch(() => {});
      if (user.authProvider === 'firebase_google' && isFirebaseConfigured) {
        removeFirebaseHistoryItem(user.uid, historyId).catch(() => {});
      }
    }
  };

  const handleClearHistory = () => {
    setHistory([]);
    if (user.mode === 'guest') {
      localStorage.removeItem(GUEST_HISTORY_KEY);
    } else {
      apiFetch('/api/user/history', {
        method: 'PUT',
        token: authToken,
        body: JSON.stringify({ history: [] }),
      }).catch(() => {});
    }
    showToast('Watch history cleared');
  };

  const handleUpdatePreferences = (partial: Partial<UserPreferences>) => {
    const updatedPrefs: UserPreferences = { ...user.preferences, ...partial };
    setUser((prev) => ({ ...prev, preferences: updatedPrefs }));
    if (user.mode === 'guest') {
      localStorage.setItem(GUEST_PREFS_KEY, JSON.stringify(updatedPrefs));
    } else {
      apiFetch('/api/user/preferences', {
        method: 'PUT',
        token: authToken,
        body: JSON.stringify({ preferences: updatedPrefs }),
      }).catch(() => {});
      if (user.authProvider === 'firebase_google' && isFirebaseConfigured && user.email) {
        syncFirebaseUserProfile(
          user.uid,
          user.displayName,
          user.email,
          user.emailVerified,
          updatedPrefs
        ).catch(() => {});
      }
    }
  };

  // --- VIP Loading Splash Screen (1 -> 100 real initialization gate, zero scroll) ---
  if (screen === 'splash') {
    const clampedPct = Math.max(1, Math.min(100, Math.round(bootProgress)));
    return (
      <div className="h-[100dvh] w-full bg-[radial-gradient(ellipse_at_top,#10264B_0%,#0A1930_48%,#071426_100%)] flex flex-col items-center justify-between px-6 py-6 sm:py-8 relative overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none flex items-center justify-center"
          aria-hidden="true"
        >
          <div className="h-72 w-72 sm:h-[420px] sm:w-[420px] rounded-full bg-[#19BDF2]/16 blur-3xl animate-pulse" />
          <div className="absolute -bottom-24 -right-24 h-72 w-72 rounded-full bg-[#3978FF]/18 blur-3xl" />
        </div>

        <div className="h-4 shrink-0" aria-hidden="true" />

        <div className="relative z-10 flex flex-col items-center justify-center text-center gap-5 sm:gap-6 max-w-sm w-full">
          <div className="relative p-[2px] rounded-[30px] bg-gradient-to-br from-[#DCEBFA]/70 via-[#19BDF2] to-[#3978FF]/55 shadow-[0_0_52px_rgba(25,189,242,0.38)] animate-dm-logo-glow">
            <div className="h-28 w-28 sm:h-36 sm:w-36 rounded-[28px] overflow-hidden bg-[#071426] flex items-center justify-center">
              <img
                src={OFFICIAL_LOGO_URL}
                alt="Dastaan M+"
                loading="eager"
                decoding="sync"
                fetchPriority="high"
                className="h-full w-full object-contain scale-105"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">
              <span className="bg-gradient-to-b from-[#DCEBFA] via-[#DCEBFA] to-[#8295AD] bg-clip-text text-transparent">
                Dastaan
              </span>{' '}
              <span className="text-[#19BDF2] drop-shadow-[0_0_16px_rgba(25,189,242,0.65)]">
                M+
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-[#8295AD] tracking-wide">{t.tagline}</p>
          </div>

          <div className="w-full max-w-[260px] space-y-2.5 pt-1">
            <div className="flex items-center justify-between text-[11px] font-medium">
              <span className={`truncate pr-2 ${bootDelayed ? 'text-[#19BDF2]' : 'text-[#8295AD]'}`}>
                {bootStatus}
              </span>
              <span className="font-mono font-bold tabular-nums text-[#DCEBFA] shrink-0">
                {clampedPct}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden border border-[#DCEBFA]/15 p-[1px]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#3978FF] via-[#19BDF2] to-[#DCEBFA] shadow-[0_0_16px_rgba(25,189,242,0.85)] transition-[width] duration-150 ease-out"
                style={{ width: `${clampedPct}%` }}
              />
            </div>
          </div>
        </div>

        <footer className="relative z-10 pb-safe pt-2 text-center shrink-0">
          <p className="text-[11px] sm:text-xs font-medium tracking-[0.18em] text-[#8295AD]">
            Made by <span className="text-[#DCEBFA] font-semibold">Mohid</span>
          </p>
        </footer>
      </div>
    );
  }

  // --- Private Admin Screens (No public nav link) ---
  if (
    screen === 'admin_login' ||
    screen === 'admin_dashboard' ||
    screen === 'admin_content' ||
    screen === 'admin_episodes' ||
    screen === 'admin_upload_import' ||
    screen === 'admin_verification' ||
    screen === 'admin_analytics' ||
    screen === 'admin_ai_command_center' ||
    screen === 'admin_live_broadcast' ||
    screen === 'admin_health'
  ) {
    return (
      <ErrorBoundary>
        <AdminPanel
          screen={screen}
          user={user}
          authToken={authToken}
          authBooting={authBooting}
          onNavigate={navigate}
          onCatalogUpdated={refreshCatalogAndHealth}
          onBannersUpdated={(nextIds) => {
            lastLocalBannerUpdateRef.current = Date.now();
            const cleanIds = Array.from(new Set(nextIds));
            const bannerSet = new Set(cleanIds);
            setBannerDramaIds(cleanIds);
            setContent((prev) =>
              prev.map((c) => {
                const shouldBe = bannerSet.has(c.id);
                return c.isFeatured === shouldBe ? c : { ...c, isFeatured: shouldBe };
              })
            );
          }}
          onContentItemUpdated={(updatedItem) => {
            loadedContentEpisodesRef.current.delete(updatedItem.id);
            const isPublicItem =
              Boolean(updatedItem.isPublished) &&
              updatedItem.verificationStatus === 'approved' &&
              (!updatedItem.publicationStatus || updatedItem.publicationStatus === 'published');
            setContent((prev) => {
              if (!isPublicItem) {
                return prev.filter((c) => c.id !== updatedItem.id);
              }
              const exists = prev.some((c) => c.id === updatedItem.id);
              return exists
                ? prev.map((c) => (c.id === updatedItem.id ? updatedItem : c))
                : [updatedItem, ...prev];
            });
          }}
        />
      </ErrorBoundary>
    );
  }

  // --- Fullscreen Video Player Screen ---
  if (screen === 'player' && playerTarget) {
    return (
      <ErrorBoundary>
        <VideoPlayerScreen
          target={playerTarget}
          t={t}
          preferredQuality={user.preferences.preferredQuality}
          autoPlayNext={user.preferences.autoPlayNext}
          authToken={authToken}
          onBack={handlePlayerBack}
          onProgress={handleProgressSave}
          onSelectEpisode={handlePlayerSelectEpisode}
          onLiveBroadcastEnded={handleLiveBroadcastEnded}
          onLiveBroadcastError={handleLiveBroadcastError}
        />
      </ErrorBoundary>
    );
  }

  // --- Dedicated Android TV Interface (D-pad / remote navigation; shared backend & auth) ---
  if (
    tvMode &&
    (screen === 'home' ||
      screen === 'dramas' ||
      screen === 'movies' ||
      screen === 'live_channels' ||
      screen === 'search')
  ) {
    return (
      <ErrorBoundary>
        <TvShell
          content={content}
          channels={channels}
          bannerIds={bannerDramaIds}
          watchlist={watchlist}
          history={history}
          displayName={user.displayName}
          onSelectContent={(item) => handleOpenDetails(item)}
          onPlayContent={(item) => handlePlayContent(item)}
          onPlayChannel={(ch) => void handlePlayChannel(ch)}
          onExitTvMode={() => setTvMode(false)}
          onOpenProfile={() => navigate('profile')}
        />
        {guestLoginPromptOpen && (
          <div className="fixed inset-0 z-[120] bg-[#040B16]/85 backdrop-blur-md flex items-center justify-center p-4">
            <div className="dm-card w-full max-w-md rounded-3xl border border-[#19BDF2]/45 bg-[#0A1930]/95 p-7 space-y-4 text-center">
              <h2 className="text-lg font-bold text-white">Login Required</h2>
              <p className="text-sm text-[#C5D4E8]">
                Login Required — Please log in to access and watch this content.
              </p>
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    pendingGuestActionRef.current = null;
                    setGuestLoginPromptOpen(false);
                  }}
                  className="dm-row-btn min-h-[42px] px-5 rounded-full text-sm text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuestLoginPromptOpen(false);
                    setTvMode(false);
                    navigate('login');
                  }}
                  className="dm-pill-cta min-h-[42px] px-6 rounded-full text-sm font-semibold text-white cursor-pointer"
                >
                  Login Now
                </button>
              </div>
            </div>
          </div>
        )}
      </ErrorBoundary>
    );
  }

  const desktopNavLinks: { id: AppScreen; label: string }[] = [
    { id: 'home', label: t.nav.home },
    { id: 'dramas', label: t.nav.dramas },
    { id: 'movies', label: t.nav.movies },
    { id: 'osts', label: t.nav.osts },
    { id: 'live_channels', label: t.nav.liveChannels },
    { id: 'coming_soon', label: t.nav.comingSoon },
    { id: 'calendar', label: 'Calendar' },
  ];

  const mobileTabs: { id: AppScreen; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: t.nav.home, icon: <Home className="h-[19px] w-[19px]" /> },
    { id: 'dramas', label: t.nav.dramas, icon: <Tv className="h-[19px] w-[19px]" /> },
    { id: 'movies', label: t.nav.movies, icon: <Film className="h-[19px] w-[19px]" /> },
    { id: 'live_channels', label: t.nav.liveChannels, icon: <Radio className="h-[19px] w-[19px]" /> },
    { id: 'search', label: t.nav.search, icon: <Search className="h-[19px] w-[19px]" /> },
    { id: 'profile', label: 'Profile', icon: <User className="h-[19px] w-[19px]" /> },
  ];

  const activeMobileTabIdx = mobileTabs.findIndex((tab) => tab.id === screen);

  return (
    <ErrorBoundary>
      <div className="min-h-screen text-[#DCEBFA] flex flex-col">
        {/* Top Bar: Translucent Liquid Glass Header + Floating Glass Nav Dock */}
        <header className="sticky top-0 z-30 dm-glass-bar">
          <div className="max-w-7xl mx-auto px-2.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-5">
            <button
              type="button"
              onClick={() => navigate('home')}
              className="shrink-0 cursor-pointer min-h-[40px] flex items-center rounded-xl"
              aria-label={t.brandName}
            >
              <BrandLogo size="sm" />
            </button>

            <nav
              ref={desktopNavRef}
              aria-label="Primary Navigation"
              className="hidden lg:flex relative items-center gap-1 p-1 rounded-full dm-glass-dock text-xs font-semibold"
            >
              <span
                aria-hidden="true"
                className="dm-fluid-capsule pointer-events-none absolute top-1 bottom-1 left-0 rounded-full"
                style={{
                  width: `${desktopNavIndicator.width}px`,
                  transform: `translateX(${desktopNavIndicator.left}px)`,
                  opacity: desktopNavIndicator.visible ? 1 : 0,
                }}
              />
              {desktopNavLinks.map((link) => {
                const active = screen === link.id;
                return (
                  <button
                    key={link.id}
                    type="button"
                    data-nav-id={link.id}
                    onClick={() => navigate(link.id)}
                    className={`relative z-10 px-3.5 py-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer rounded-full ${
                      active
                        ? 'text-[#DCEBFA] font-bold'
                        : 'text-[#8295AD] hover:text-[#DCEBFA]'
                    }`}
                  >
                    <span>{link.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 min-w-0">
              <button
                type="button"
                onClick={() => navigate('calendar')}
                aria-label="Drama Calendar"
                title="Calendar: Airing Schedules, Upcoming Dramas & Releases"
                className={`lg:hidden h-9 w-9 sm:min-h-[44px] sm:min-w-[44px] rounded-full hover:bg-white/10 inline-flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                  screen === 'calendar'
                    ? 'text-[#19BDF2] bg-[#19BDF2]/10'
                    : 'text-[#8295AD] hover:text-[#19BDF2]'
                }`}
              >
                <Calendar className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => navigate('search')}
                aria-label={t.nav.search}
                className="h-9 w-9 sm:min-h-[44px] sm:min-w-[44px] rounded-full hover:bg-white/10 text-[#8295AD] hover:text-[#19BDF2] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <Search className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => setShowNotifications((s) => !s)}
                aria-label={t.sections.notifications}
                className="relative h-9 w-9 sm:min-h-[44px] sm:min-w-[44px] rounded-full hover:bg-white/10 text-[#8295AD] hover:text-[#19BDF2] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <Bell className="h-[17px] w-[17px] sm:h-[18px] sm:w-[18px]" />
                {visibleNotifications.length > 0 && (
                  <span className="absolute top-2 right-2 h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full bg-[#19BDF2] shadow-[0_0_8px_rgba(25,189,242,0.95)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => navigate('my_list')}
                aria-label={t.nav.myList}
                title={t.nav.myList}
                className="inline-flex h-9 w-9 sm:min-h-[44px] sm:w-auto sm:px-3.5 rounded-full border border-[#DCEBFA]/15 bg-[#101F38]/85 hover:border-[#19BDF2]/75 text-xs font-medium text-[#DCEBFA] items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Bookmark className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span className="hidden sm:inline">{t.nav.myList}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('profile')}
                className="h-9 sm:min-h-[44px] px-2.5 sm:px-4 rounded-full dm-pill-cta font-bold text-[11px] sm:text-xs inline-flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 cursor-pointer max-w-[118px] sm:max-w-[144px]"
              >
                <User className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
                <span className="truncate">
                  {user.mode === 'registered' ? user.displayName : t.actions.signIn}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Notifications Drawer */}
        {showNotifications && (
          <div
            role="dialog"
            aria-label={t.sections.notifications}
            className="fixed inset-0 z-40 bg-[#071426]/75 backdrop-blur-sm flex justify-end"
            onClick={() => setShowNotifications(false)}
          >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm bg-[#0A1930]/92 backdrop-blur-2xl border-l border-[#19BDF2]/30 h-full p-5 space-y-4 overflow-y-auto shadow-[0_0_50px_rgba(3,10,24,0.95)]"
              >
                <div className="flex items-center justify-between pb-3 border-b border-[#DCEBFA]/12">
                  <h2 className="font-display font-bold text-base text-[#DCEBFA]">
                    {t.sections.notifications}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowNotifications(false)}
                    className="min-h-[40px] min-w-[40px] rounded-full bg-white/5 hover:bg-white/10 text-[#8295AD] hover:text-[#DCEBFA] inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {visibleNotifications.length === 0 ? (
                  <p className="text-xs text-[#8295AD] py-10 text-center">
                    No verified release notifications yet. Only confirmed announcements appear here.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {visibleNotifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => {
                          if (n.contentId) {
                            const target = content.find((c) => c.id === n.contentId);
                            if (target) handleOpenDetails(target);
                          }
                          setShowNotifications(false);
                        }}
                        className="p-3.5 rounded-2xl dm-card dm-card-hover space-y-1 cursor-pointer"
                      >
                        <p className="text-xs font-semibold text-[#19BDF2]">{n.title}</p>
                        <p className="text-xs text-[#8295AD] leading-relaxed">{n.message}</p>
                        <p className="text-[11px] font-mono tabular-nums text-[#8295AD]/70">
                          {new Date(n.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Main Content Viewport */}
          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8 pb-28 lg:pb-14">
            {screen === 'home' && (
              <HomeScreen
                t={t}
                content={content}
                bannerDramaIds={bannerDramaIds}
                episodes={episodes}
                latestOnAirEpisodes={latestOnAirEpisodes}
                top10Suggested={top10Suggested}
                promos={promos}
                channels={channels}
                watchlist={watchlist}
                history={history}
                rankings={rankings}
                authToken={authToken}
                isSignedIn={user.mode === 'registered'}
                refreshingCatalog={refreshingCatalog}
                onRefreshCatalog={handleManualRefreshCatalog}
                onNavigate={navigate}
                onPlayContent={handlePlayContent}
                onPlayEpisode={handlePlayEpisode}
                onPlayChannel={handlePlayChannel}
                onPlayPromo={handlePlayPromo}
                onDetails={handleOpenDetails}
                onToggleSave={handleToggleSave}
              />
            )}

          {screen === 'dramas' && (
            <ListingScreen
              type="drama"
              t={t}
              content={content}
              episodes={episodes}
              history={history}
              watchlist={watchlist}
              onPlay={handlePlayContent}
              onPlayEpisode={handlePlayEpisode}
              onDetails={handleOpenDetails}
              onToggleSave={handleToggleSave}
            />
          )}

          {screen === 'movies' && (
            <ListingScreen
              type="movie"
              t={t}
              content={content}
              watchlist={watchlist}
              onPlay={handlePlayContent}
              onDetails={handleOpenDetails}
              onToggleSave={handleToggleSave}
            />
          )}

          {(screen === 'drama_details' || screen === 'movie_details') && selectedContent && (
            <DetailsScreen
              item={selectedContent}
              t={t}
              episodes={episodes}
              promos={promos}
              history={history}
              related={content.filter(
                (c) =>
                  c.id !== selectedContent.id &&
                  c.genres.some((g) => selectedContent.genres.includes(g))
              )}
              isSaved={watchlist.some((w) => w.contentId === selectedContent.id)}
              onBack={() => navigateBack(detailsOriginRef.current || 'home')}
              onPlayContent={handlePlayContent}
              onPlayEpisode={handlePlayEpisode}
              onPlayPromo={handlePlayPromo}
              onToggleSave={handleToggleSave}
              onSelectRelated={handleOpenDetails}
            />
          )}

          {screen === 'osts' && (
            <OstScreen
              t={t}
              content={content}
              episodes={episodes}
              watchlist={watchlist}
              onPlayContent={handlePlayContent}
              onPlayEpisode={handlePlayEpisode}
              onDetails={handleOpenDetails}
              onToggleSave={handleToggleSave}
            />
          )}

          {screen === 'all_episodes' && (
            <AllEpisodesScreen
              t={t}
              content={content}
              episodes={episodes}
              history={history}
              onPlayEpisode={handlePlayEpisode}
              onDetails={handleOpenDetails}
              onBack={() => navigateBack('home')}
            />
          )}

          {screen === 'live_channels' && (
            <LiveChannelsScreen
              t={t}
              channels={channels}
              onPlayChannel={handlePlayChannel}
            />
          )}

          {screen === 'coming_soon' && (
            <ComingSoonScreen
              t={t}
              content={content}
              onDetails={handleOpenDetails}
              onPlayTeaser={(item) => {
                setPlayerTarget({
                  contentId: item.id,
                  title: `${item.titleConfirmed ? item.title : t.labels.comingSoonTitle} — Teaser`,
                  source: item.teaserSource || {
                    kind: 'none',
                    url: '',
                    availableQualities: [],
                    subtitles: [],
                    audioTracks: [],
                  },
                });
                navigate('player');
              }}
            />
          )}

          {screen === 'calendar' && (
            <Suspense
              fallback={
                <div className="min-h-[40vh] flex items-center justify-center text-sm text-[#8295AD]">
                  Loading Calendar...
                </div>
              }
            >
              <SmartCalendarScreen
                content={content}
                authToken={authToken}
                onOpenContent={handleOpenDetails}
              />
            </Suspense>
          )}

          {screen === 'upcoming_promos' && (
            <Suspense
              fallback={
                <div className="min-h-[40vh] flex items-center justify-center text-sm text-[#8295AD]">
                  Loading Calendar...
                </div>
              }
            >
              <SmartCalendarScreen
                content={content}
                authToken={authToken}
                onOpenContent={handleOpenDetails}
              />
            </Suspense>
          )}

          {screen === 'search' && (
            <SearchScreen
              t={t}
              content={content}
              episodes={episodes}
              channels={channels}
              promos={promos}
              watchlist={watchlist}
              onPlayContent={handlePlayContent}
              onPlayEpisode={handlePlayEpisode}
              onPlayChannel={handlePlayChannel}
              onPlayPromo={handlePlayPromo}
              onDetails={handleOpenDetails}
              onToggleSave={handleToggleSave}
            />
          )}

          {screen === 'my_list' && (
            <MyListScreen
              t={t}
              watchlist={watchlist}
              history={history}
              content={content}
              episodes={episodes}
              onPlayContent={handlePlayContent}
              onPlayEpisode={handlePlayEpisode}
              onResume={(item, ep, resumeSec) => {
                if (ep) handlePlayEpisode(ep, item, resumeSec);
                else handlePlayContent(item, resumeSec);
              }}
              onDetails={handleOpenDetails}
              onRemoveItem={(item) => {
                persistWatchlist(
                  watchlist.filter((w) => w.id !== item.id),
                  undefined,
                  item.id
                );
              }}
              onRemoveHistoryItem={handleRemoveHistoryItem}
              onNavigate={navigate}
            />
          )}

          {(screen === 'watch_history' || screen === 'continue_watching') && (
            <WatchHistoryScreen
              t={t}
              onlyInProgress={screen === 'continue_watching'}
              history={history}
              content={content}
              episodes={episodes}
              onResume={(item, ep, resumeSec) => {
                if (ep) handlePlayEpisode(ep, item, resumeSec);
                else handlePlayContent(item, resumeSec);
              }}
              onRemoveItem={handleRemoveHistoryItem}
              onClearAll={handleClearHistory}
            />
          )}

          {(screen === 'login' ||
            screen === 'register' ||
            screen === 'verify_email' ||
            screen === 'password_reset') && (
            <AuthScreens
              mode={screen}
              t={t}
              pendingVerificationEmail={pendingVerificationEmail}
              onSetPendingVerificationEmail={setPendingVerificationEmail}
              onNavigate={navigate}
              onAuthenticated={({
                user: authedUser,
                token,
                watchlist: wl,
                history: hist,
                needsUsernameSetup,
              }) => {
                setUser(authedUser);
                setAuthToken(token || null);
                if (wl) setWatchlist(wl);
                if (hist) setHistory(hist);
                const pendingAction = pendingGuestActionRef.current;
                pendingGuestActionRef.current = null;
                setGuestLoginPromptOpen(false);
                if (pendingAction) {
                  showToast(`Welcome, ${authedUser.displayName}`);
                  setTimeout(() => pendingAction(), 60);
                } else {
                  navigate('home');
                }
                if (needsGoogleCustomUsername(authedUser) && (needsUsernameSetup || !authedUser.customUsernameSet)) {
                  setShowUsernameModal('required');
                } else {
                  setShowUsernameModal('none');
                  if (!pendingAction) showToast(`Welcome, ${authedUser.displayName}`);
                }
              }}
              onContinueAsGuest={() => {
                setUser(createGuestSession());
                navigate('home');
              }}
            />
          )}

          {screen === 'profile' && (
            <ProfileSettingsScreen
              t={t}
              user={user}
              apkInfo={apkInfo}
              integrations={integrations}
              refreshingCatalog={refreshingCatalog}
              onUpdatePreferences={handleUpdatePreferences}
              onEditUsername={
                user.mode === 'registered' && user.authProvider === 'firebase_google'
                  ? () => setShowUsernameModal('edit')
                  : undefined
              }
              onNavigate={navigate}
              onLogout={async () => {
                await apiFetch('/api/auth/logout', { method: 'POST', token: authToken }).catch(
                  () => {}
                );
                await signOutFirebase().catch(() => {});
                setAuthToken(null);
                setShowUsernameModal('none');
                setUser(createGuestSession());
                navigate('home');
                showToast('Signed out');
              }}
              onDeleteAccount={async () => {
                const resp = await apiFetch('/api/user/account', {
                  method: 'DELETE',
                  token: authToken,
                });
                if (resp.ok) {
                  setAuthToken(null);
                  setShowUsernameModal('none');
                  setUser(createGuestSession());
                  setWatchlist([]);
                  setHistory([]);
                  navigate('home');
                  showToast('Account permanently deleted');
                }
              }}
              onRefreshCatalog={handleManualRefreshCatalog}
            />
          )}
        </main>

        {/* Clean Desktop Footer (Preserves branding & Android APK download) */}
        <footer className="hidden lg:block border-t border-[#DCEBFA]/10 bg-[#071426]/95">
          <div className="max-w-7xl mx-auto px-6 py-7 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#8295AD]">
            <div className="flex items-center gap-3">
              <BrandLogo size="sm" />
              <span aria-hidden="true">·</span>
              <span>{t.tagline}</span>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <button
                type="button"
                onClick={() => navigate('calendar')}
                className="hover:text-[#19BDF2] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span>Release Calendar</span>
              </button>
              <button
                type="button"
                onClick={() => setTvMode(true)}
                className="hover:text-[#19BDF2] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Tv className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span>Android TV Mode</span>
              </button>
              {apkInfo.available && !isNativeAndroidApp() && (
                <a
                  href="/api/download/apk"
                  {...(apkInfo.externalRedirect
                    ? { target: '_blank', rel: 'noopener noreferrer' }
                    : { download: `Dastaan-M-Plus-${apkInfo.version || 'V1.1'}-release.apk` })}
                  className="text-[#19BDF2] hover:text-[#DCEBFA] font-semibold inline-flex items-center gap-1.5"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download APK</span>
                </a>
              )}
              <span>© {new Date().getFullYear()} Dastaan M+</span>
            </div>
          </div>
        </footer>

        {/* Mobile Floating Liquid Glass Bottom Dock with Smooth Sliding Capsule */}
        <nav
          aria-label="Mobile Navigation"
          className="lg:hidden fixed bottom-2.5 inset-x-2.5 z-30 pb-safe pointer-events-none"
        >
          <div className="pointer-events-auto relative grid grid-cols-6 items-center h-[60px] px-1 rounded-[26px] dm-glass-dock shadow-[0_12px_36px_rgba(3,10,24,0.88)]">
            {activeMobileTabIdx >= 0 && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-1.5 bottom-1.5 left-1 right-1"
              >
                <div
                  className="h-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{
                    width: `${100 / mobileTabs.length}%`,
                    transform: `translateX(${
                      (user.preferences.language === 'ur' ? -1 : 1) * activeMobileTabIdx * 100
                    }%)`,
                  }}
                >
                  <div className="mx-0.5 h-full rounded-[20px] dm-fluid-capsule" />
                </div>
              </div>
            )}
            {mobileTabs.map((tab) => {
              const active = screen === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigate(tab.id)}
                  className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1 min-h-[44px] cursor-pointer transition-colors ${
                    active ? 'text-[#DCEBFA] font-semibold' : 'text-[#8295AD] hover:text-[#DCEBFA]'
                  }`}
                >
                  <span className={active ? 'text-[#19BDF2]' : ''}>{tab.icon}</span>
                  <span className="text-[9px] font-medium tracking-tight truncate max-w-[48px]">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Subtle Reconnecting Indicator — no alternate offline dataset switching */}
        {!isOnline && (
          <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 rounded-full bg-[#0A1930]/95 backdrop-blur-md border border-[#19BDF2]/45 px-3.5 py-1.5 text-xs font-medium text-[#DCEBFA] shadow-lg">
            Reconnecting — viewing last loaded data
          </div>
        )}

        {/* Action Toast */}
        {toastMsg && (
          <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 rounded-full bg-[#0A1930]/95 backdrop-blur-xl border border-[#19BDF2]/60 px-4 py-2 text-xs font-semibold text-[#DCEBFA] shadow-[0_0_28px_rgba(25,189,242,0.32)]">
            {toastMsg}
          </div>
        )}

        {/* Custom Username Modal for Google Sign-In */}
        {showUsernameModal !== 'none' &&
          user.mode === 'registered' &&
          user.uid &&
          (showUsernameModal === 'edit' || needsGoogleCustomUsername(user)) && (
            <UsernameSetupModal
              user={user}
              authToken={authToken}
              allowClose={showUsernameModal === 'edit' || user.customUsernameSet === true}
              onClose={() => setShowUsernameModal('none')}
              onSaved={(newName, meta) => {
                setUser((prev) => ({
                  ...prev,
                  displayName: newName,
                  customUsernameSet: true,
                  lastUsernameChangedAt: meta?.lastUsernameChangedAt ?? new Date().toISOString(),
                  nextUsernameChangeAt: meta?.nextUsernameChangeAt,
                  canChangeUsername: meta?.canChangeUsername ?? false,
                }));
                setShowUsernameModal('none');
                showToast(`Welcome, ${newName}`);
              }}
            />
          )}
        {/* P22 Guest Playback Blocking Modal */}
        {guestLoginPromptOpen && (
          <div className="fixed inset-0 z-[120] bg-[#040B16]/80 backdrop-blur-md flex items-center justify-center p-4">
            <div className="dm-card w-full max-w-sm rounded-3xl border border-[#19BDF2]/40 bg-[#0A1930]/95 p-6 space-y-4 shadow-[0_24px_64px_rgba(0,0,0,0.75)] text-center">
              <div className="mx-auto h-12 w-12 rounded-2xl bg-[#19BDF2]/15 border border-[#19BDF2]/35 flex items-center justify-center">
                <BrandLogo size="sm" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-white">Login Required</h2>
                <p className="text-xs text-[#C5D4E8] leading-relaxed">
                  Login Required — Please log in to access and watch this content.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    pendingGuestActionRef.current = null;
                    setGuestLoginPromptOpen(false);
                  }}
                  className="dm-row-btn min-h-[40px] px-4 rounded-full text-xs font-medium text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setGuestLoginPromptOpen(false);
                    navigate('login');
                  }}
                  className="dm-pill-cta min-h-[40px] px-6 rounded-full text-xs font-semibold text-white cursor-pointer"
                >
                  Login Now
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
