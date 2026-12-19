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
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, exchangeGoogleSessionToken, isNativeAndroidApp, safeParseJson } from './api';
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
  testFirestoreConnection,
  upsertFirebaseHistoryItem,
  upsertFirebaseWatchlistItem,
} from './firebase';
import { useOnlineStatus } from './hooks/usePWAInstall';
import { useTVRemoteNavigation } from './hooks/useTVRemoteNavigation';
import { TRANSLATIONS } from './i18n';
import type {
  AppScreen,
  Episode,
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
const CACHED_CATALOG_KEY = 'st_dm_catalog_cache_v2';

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
  }>({ available: false, sizeBytes: 0 });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [showUsernameModal, setShowUsernameModal] = useState<'none' | 'required' | 'edit'>('none');

  const needsGoogleCustomUsername = (u: {
    authProvider?: string;
    displayName?: string;
    customUsernameSet?: boolean;
  }) => {
    if (u.authProvider !== 'firebase_google') return false;
    if (u.customUsernameSet === true) return false;
    const dn = (u.displayName || '').trim();
    return !dn || dn.includes('@') || dn.length > 10 || dn === 'Member';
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

  const navigate = useCallback((next: AppScreen) => {
    const prev = screenRef.current;
    if (next !== prev) {
      setPreviousScreen(prev);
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
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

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
    enabled: screen !== 'splash' && screen !== 'player' && !screen.startsWith('admin_'),
    onBack: () => {
      if (showNotifications) {
        setShowNotifications(false);
        return;
      }
      if (screen === 'drama_details' || screen === 'movie_details' || screen === 'all_episodes') {
        navigate(
          previousScreen === 'player' || previousScreen === 'splash' ? 'home' : previousScreen
        );
        return;
      }
      if (screen !== 'home') {
        navigate('home');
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
          map.set(ov.id, { ...existing, ...ov });
        }
      }
    }
    return Array.from(map.values());
  };

  const loadCatalog = useCallback(async () => {
    try {
      const [resp, overlay] = await Promise.all([
        apiFetch('/api/catalog', { cache: 'no-store' }),
        isFirebaseConfigured ? fetchPublishedCatalogOverlayFromFirestore().catch(() => null) : Promise.resolve(null),
      ]);
      if (resp.ok) {
        const parsed = await safeParseJson<{
          catalogVersion?: number;
          content?: unknown;
          bannerDramaIds?: unknown;
          episodes?: unknown[];
          promos?: unknown;
          channels?: unknown;
          notifications?: unknown;
        }>(resp);
        const data = parsed.ok && parsed.data ? parsed.data : null;
        if (data) {
          if (typeof data.catalogVersion === 'number') {
            lastCatalogVersionRef.current = Math.max(
              lastCatalogVersionRef.current,
              data.catalogVersion
            );
          }
          if (overlay && typeof overlay.version === 'number') {
            lastCatalogVersionRef.current = Math.max(
              lastCatalogVersionRef.current,
              overlay.version
            );
          }
          const baseContent = dedupeById<MediaContent>(data.content);
          const baseEpisodes = dedupeById<Episode>(data.episodes);
          const basePromos = dedupeById<UpcomingPromo>(data.promos);
          const baseChannels = dedupeById<LiveChannel>(data.channels);

          const mergedContent = overlay
            ? mergeWithUpdatedAt(baseContent, overlay.content || [], overlay.deleted?.content || [])
            : baseContent;
          const mergedEpisodes = overlay
            ? mergeWithUpdatedAt(baseEpisodes, overlay.episodes || [], overlay.deleted?.episodes || [])
            : baseEpisodes;
          const mergedPromos = overlay
            ? mergeWithUpdatedAt(basePromos, overlay.promos || [], overlay.deleted?.promos || [])
            : basePromos;
          const mergedChannels = overlay
            ? mergeWithUpdatedAt(baseChannels, overlay.channels || [], overlay.deleted?.channels || [])
            : baseChannels;

          const rawBanners =
            overlay?.bannerDramaIds && overlay.bannerDramaIds.length > 0
              ? overlay.bannerDramaIds
              : data.bannerDramaIds;

          setContent(dedupeById<MediaContent>(mergedContent));
          setBannerDramaIds(
            Array.isArray(rawBanners)
              ? Array.from(
                  new Set(rawBanners.filter((id: unknown): id is string => typeof id === 'string'))
                )
              : []
          );
          setEpisodes(dedupeById<Episode>(mergedEpisodes));
          setPromos(dedupeById<UpcomingPromo>(mergedPromos));
          setChannels(dedupeById<LiveChannel>(mergedChannels));
          setNotifications(dedupeById<NotificationItem>(data.notifications));
          setTimeout(() => {
            try {
              const compactCache = {
                ...data,
                content: mergedContent,
                episodes: mergedEpisodes.slice(0, 150),
                promos: mergedPromos,
                channels: mergedChannels,
              };
              localStorage.setItem(CACHED_CATALOG_KEY, JSON.stringify(compactCache));
            } catch {
              // ignore storage quota errors
            }
          }, 0);
          return;
        }
      }
    } catch {
      // Fallback to offline cached catalog if available
    }

    try {
      const cached =
        localStorage.getItem(CACHED_CATALOG_KEY) || localStorage.getItem('dastaan_cached_catalog_v1');
      if (cached) {
        const data = JSON.parse(cached);
        setContent(dedupeById<MediaContent>(data.content));
        setBannerDramaIds(
          Array.isArray(data.bannerDramaIds)
            ? Array.from(new Set(data.bannerDramaIds.filter((id: unknown): id is string => typeof id === 'string')))
            : []
        );
        setEpisodes(dedupeById<Episode>(data.episodes));
        setPromos(dedupeById<UpcomingPromo>(data.promos));
        setChannels(dedupeById<LiveChannel>(data.channels));
        setNotifications(dedupeById<NotificationItem>(data.notifications));
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const r = await apiFetch('/api/health');
      if (!r.ok) return;
      const parsed = await safeParseJson<Record<string, unknown>>(r);
      const h = parsed.ok && parsed.data ? parsed.data : null;
      if (!h) return;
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
      });
    } catch {
      // ignore health refresh errors
    }
  }, []);

  const refreshCatalogAndHealth = useCallback(async () => {
    await Promise.all([loadCatalog(), refreshHealth()]);
  }, [loadCatalog, refreshHealth]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  }, []);

  const handleManualRefreshCatalog = useCallback(async () => {
    setRefreshingCatalog(true);
    try {
      await Promise.all([loadCatalog(), refreshHealth()]);
      showToast('Catalog updated with latest releases');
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

    const scheduleCatalogRefresh = (delayMs = 250) => {
      if (disposed) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        if (!disposed) {
          loadCatalog();
        }
      }, delayMs);
    };

    const connectStream = () => {
      if (disposed || typeof EventSource === 'undefined') return;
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
        source.addEventListener('hello', (evt) => {
          try {
            const payload = JSON.parse((evt as MessageEvent).data || '{}') as { version?: number };
            if (
              typeof payload.version === 'number' &&
              lastCatalogVersionRef.current > 0 &&
              payload.version > lastCatalogVersionRef.current
            ) {
              scheduleCatalogRefresh(120);
            }
          } catch {
            // ignore malformed hello payload
          }
        });
        source.addEventListener('catalog_updated', () => {
          scheduleCatalogRefresh(180);
        });
        source.onerror = () => {
          source.close();
          if (es === source) es = null;
          if (!disposed && !reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connectStream();
            }, 5000);
          }
        };
      } catch {
        // Fallback safely when EventSource is unavailable
      }
    };

    connectStream();

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        scheduleCatalogRefresh(300);
        if (!es) {
          connectStream();
        }
      }
    };

    const onNetworkOnline = () => {
      scheduleCatalogRefresh(200);
      if (!es) {
        connectStream();
      }
    };

    // Safety fallback sync if SSE is disconnected while tab stays open
    const fallbackTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && (!es || es.readyState !== EventSource.OPEN)) {
        scheduleCatalogRefresh(100);
      }
    }, 45000);

    const unsubFirestore = isFirebaseConfigured
      ? subscribeToCatalogChangesFromFirestore((version) => {
          if (version > 0 && version !== lastCatalogVersionRef.current) {
            scheduleCatalogRefresh(180);
          }
        })
      : () => {};

    window.addEventListener('focus', onVisibilityOrFocus);
    window.addEventListener('online', onNetworkOnline);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      disposed = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(fallbackTimer);
      if (es) es.close();
      unsubFirestore();
      window.removeEventListener('focus', onVisibilityOrFocus);
      window.removeEventListener('online', onNetworkOnline);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [loadCatalog]);

  // Boot sequence: load health, catalog, session, and transition from Splash
  useEffect(() => {
    let mounted = true;
    async function boot() {
      if (isFirebaseConfigured) {
        testFirestoreConnection().catch(() => {});
      }

      const healthPromise = apiFetch('/api/health')
        .then(async (r) => {
          if (!r.ok) return null;
          const parsed = await safeParseJson<Record<string, unknown>>(r);
          return parsed.ok ? parsed.data : null;
        })
        .then((h) => {
          if (h && mounted) {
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
            });
          }
        })
        .catch(() => {});

      const mePromise = apiFetch('/api/user/me')
        .then(async (r) => {
          if (!r.ok) return null;
          const parsed = await safeParseJson<{
            authenticated?: boolean;
            user?: UserSession;
            watchlist?: WatchlistItem[];
            history?: WatchHistoryItem[];
          }>(r);
          return parsed.ok ? parsed.data : null;
        })
        .then((me) => {
          if (me?.authenticated && me.user && mounted) {
            setUser(me.user);
            setWatchlist(dedupeById<WatchlistItem>(me.watchlist));
            setHistory(dedupeById<WatchHistoryItem>(me.history));
            if (isAdminRouteActive() && me.user.isOwner) {
              setScreen((curr) => (curr === 'admin_login' ? 'admin_dashboard' : curr));
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (mounted) {
            setAuthBooting(false);
          }
        });

      const logoReadyPromise = new Promise<void>((resolve) => {
        const preloadImg = new Image();
        preloadImg.onload = () => resolve();
        preloadImg.onerror = () => resolve();
        preloadImg.src = OFFICIAL_LOGO_URL;
        if (preloadImg.complete) resolve();
        setTimeout(resolve, 900);
      });

      await Promise.all([loadCatalog(), healthPromise, mePromise, logoReadyPromise]);

      if (!sessionStorage.getItem('dastaan_guest_counted')) {
        sessionStorage.setItem('dastaan_guest_counted', '1');
        apiFetch('/api/analytics/event', {
          method: 'POST',
          body: JSON.stringify({ event: 'guest_session' }),
        }).catch(() => {});
      }

      if (mounted && !isAdminRouteActive()) {
        setTimeout(() => {
          if (mounted) {
            setScreen((curr) => (curr === 'splash' ? 'home' : curr));
          }
        }, 1750);
      }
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
            fbProfile?.displayName && !fbProfile.displayName.includes('@')
              ? fbProfile.displayName
              : '';
          const preferredCustomFlag = Boolean(
            fbProfile?.customUsernameSet || backendUser?.customUsernameSet
          );

          setUser((prev) => {
            const prefs = backendUser?.preferences || prev.preferences || DEFAULT_PREFS;
            const candidateName =
              (preferredCustomFlag && (safeFbName || backendUser?.displayName)) ||
              (backendUser?.displayName && !backendUser.displayName.includes('@')
                ? backendUser.displayName
                : safeFbName || 'Member');
            const resolved: UserSession = backendUser
              ? {
                  ...backendUser,
                  displayName: candidateName,
                  customUsernameSet: preferredCustomFlag,
                  preferences: prefs,
                }
              : {
                  mode: 'registered',
                  uid: fbUser.uid,
                  email: fbUser.email || undefined,
                  displayName: candidateName,
                  customUsernameSet: preferredCustomFlag,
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
            if (
              !isAdminRouteActive() &&
              (exchanged?.needsUsernameSetup || needsGoogleCustomUsername(resolved))
            ) {
              setShowUsernameModal((curr) => (curr === 'none' ? 'required' : curr));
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
    () => content.find((c) => c.id === selectedContentId) || null,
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

  const handleOpenDetails = (item: MediaContent) => {
    setSelectedContentId(item.id);
    navigate(item.type === 'movie' ? 'movie_details' : 'drama_details');
  };

  const handlePlayContent = (item: MediaContent, resumeSec?: number) => {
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
        handlePlayEpisode(epToPlay, item, resumeSec ?? hist?.progressSeconds);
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

  const handlePlayEpisode = (ep: Episode, parent?: MediaContent, resumeSec?: number) => {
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

  const handlePlayChannel = (ch: LiveChannel) => {
    recordPlayAnalytics(ch.id, ch.name);
    setPlayerTarget({
      contentId: ch.id,
      title: ch.name,
      subtitle: ch.category,
      source: ch.streamSource,
      isLive: true,
    });
    navigate('player');
  };

  const handlePlayPromo = (promo: UpcomingPromo) => {
    if (promo.linkedEpisodeId) {
      const linkedEp = episodes.find((e) => e.id === promo.linkedEpisodeId);
      if (linkedEp) {
        handlePlayEpisode(linkedEp);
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
    const prev = previousScreenRef.current;
    navigate(prev === 'player' || prev === 'splash' ? 'home' : prev);
  }, [navigate]);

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
          apiFetch('/api/user/history', {
            method: 'PUT',
            token: authToken,
            body: JSON.stringify({ history: next }),
          }).catch(() => {});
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

  // --- Splash Screen ---
  if (screen === 'splash') {
    return (
      <div className="min-h-screen w-full bg-[#071426] flex flex-col items-center justify-between px-6 py-8 relative overflow-hidden">
        <div
          className="absolute inset-0 pointer-events-none flex items-center justify-center"
          aria-hidden="true"
        >
          <div className="h-80 w-80 sm:h-96 sm:w-96 rounded-full bg-[#19BDF2]/15 blur-3xl animate-pulse" />
        </div>

        {/* Top balance spacer keeps the DM+ logo vertically centered */}
        <div className="h-6 shrink-0" aria-hidden="true" />

        {/* Center Original DM+ Logo + Wordmark + Loading Indicator */}
        <div className="relative z-10 flex flex-col items-center justify-center text-center gap-5 animate-dm-fade-up">
          <div className="relative p-[2px] rounded-[28px] bg-gradient-to-br from-[#DCEBFA]/60 via-[#19BDF2]/85 to-[#3978FF]/45 animate-dm-logo-glow">
            <div className="h-32 w-32 sm:h-40 sm:w-40 rounded-[26px] overflow-hidden bg-[#071426] flex items-center justify-center">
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
              <span className="text-[#19BDF2] drop-shadow-[0_0_12px_rgba(25,189,242,0.55)]">
                M+
              </span>
            </h1>
            <p className="text-xs sm:text-sm text-[#8295AD] tracking-wide">{t.tagline}</p>
          </div>

          <div className="w-48 h-1.5 rounded-full bg-white/10 overflow-hidden border border-[#DCEBFA]/15">
            <div className="h-full w-1/2 bg-gradient-to-r from-[#19BDF2] via-[#3978FF] to-[#DCEBFA] rounded-full shadow-[0_0_12px_rgba(25,189,242,0.85)] animate-dm-loading-bar" />
          </div>
        </div>

        {/* Bottom Credit */}
        <footer className="relative z-10 pb-safe pt-4 text-center">
          <p className="text-xs font-medium tracking-[0.16em] text-[#8295AD]">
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
    screen === 'admin_analytics'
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
          onBack={handlePlayerBack}
          onProgress={handleProgressSave}
          onSelectEpisode={handlePlayerSelectEpisode}
        />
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
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-6">
            <button
              type="button"
              onClick={() => navigate('home')}
              className="shrink-0 cursor-pointer min-h-[44px] flex items-center rounded-xl"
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

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => navigate('search')}
                aria-label={t.nav.search}
                className="min-h-[44px] min-w-[44px] rounded-full hover:bg-white/10 text-[#8295AD] hover:text-[#19BDF2] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Search className="h-[18px] w-[18px]" />
              </button>

              <button
                type="button"
                onClick={() => setShowNotifications((s) => !s)}
                aria-label={t.sections.notifications}
                className="relative min-h-[44px] min-w-[44px] rounded-full hover:bg-white/10 text-[#8295AD] hover:text-[#19BDF2] inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Bell className="h-[18px] w-[18px]" />
                {visibleNotifications.length > 0 && (
                  <span className="absolute top-2.5 right-2.5 h-2 w-2 rounded-full bg-[#19BDF2] shadow-[0_0_8px_rgba(25,189,242,0.95)]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => navigate('my_list')}
                aria-label={t.nav.myList}
                title={t.nav.myList}
                className="inline-flex min-h-[44px] min-w-[44px] sm:px-3.5 rounded-full border border-[#DCEBFA]/15 bg-[#101F38]/85 hover:border-[#19BDF2]/75 text-xs font-medium text-[#DCEBFA] items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <Bookmark className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span className="hidden sm:inline">{t.nav.myList}</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('profile')}
                className="min-h-[44px] px-4 rounded-full dm-pill-cta font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <User className="h-3.5 w-3.5" />
                <span className="max-w-[110px] truncate">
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
                promos={promos}
                channels={channels}
                watchlist={watchlist}
                history={history}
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
              onBack={() =>
                navigate(
                  selectedContent.type === 'ost'
                    ? 'osts'
                    : selectedContent.type === 'drama'
                      ? 'dramas'
                      : 'movies'
                )
              }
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
              onBack={() => navigate('home')}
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

          {screen === 'upcoming_promos' && (
            <UpcomingPromosScreen
              t={t}
              promos={promos}
              content={content}
              onPlayPromo={handlePlayPromo}
              onDetails={handleOpenDetails}
            />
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
                navigate('home');
                if (needsUsernameSetup || needsGoogleCustomUsername(authedUser)) {
                  setShowUsernameModal('required');
                } else {
                  showToast(`Welcome, ${authedUser.displayName}`);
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
                onClick={() => navigate('coming_soon')}
                className="hover:text-[#19BDF2] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Calendar className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span>{t.nav.comingSoon}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate('upcoming_promos')}
                className="hover:text-[#19BDF2] transition-colors cursor-pointer"
              >
                {t.nav.promos}
              </button>
              {apkInfo.available && !isNativeAndroidApp() && (
                <a
                  href="/api/download/apk"
                  {...(apkInfo.externalRedirect
                    ? { target: '_blank', rel: 'noopener noreferrer' }
                    : { download: `Dastaan-M-Plus-${apkInfo.version || '1.0.0'}-release.apk` })}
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

        {/* Offline Banner */}
        {!isOnline && (
          <div className="fixed bottom-20 lg:bottom-4 left-4 z-50 rounded-full bg-[#19BDF2] px-3.5 py-1.5 text-xs font-semibold text-[#071426] shadow-lg">
            Offline Mode — Cached data active
          </div>
        )}

        {/* Action Toast */}
        {toastMsg && (
          <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 rounded-full bg-[#0A1930]/95 backdrop-blur-xl border border-[#19BDF2]/60 px-4 py-2 text-xs font-semibold text-[#DCEBFA] shadow-[0_0_28px_rgba(25,189,242,0.32)]">
            {toastMsg}
          </div>
        )}

        {/* Custom Username Modal for Google Sign-In */}
        {showUsernameModal !== 'none' && user.mode === 'registered' && user.uid && (
          <UsernameSetupModal
            user={user}
            authToken={authToken}
            allowClose={showUsernameModal === 'edit'}
            onClose={() => setShowUsernameModal('none')}
            onSaved={(newName) => {
              setUser((prev) => ({
                ...prev,
                displayName: newName,
                customUsernameSet: true,
              }));
              setShowUsernameModal('none');
              showToast(`Welcome, ${newName}`);
            }}
          />
        )}
      </div>
    </ErrorBoundary>
  );
}
