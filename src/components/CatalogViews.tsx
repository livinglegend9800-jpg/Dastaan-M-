import {
  ArrowLeft,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  Flame,
  Info,
  ListVideo,
  Loader2,
  Music,
  Play,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Tv,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';
import type { Translations } from '../i18n';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';
import { hasSuitableFeaturedPoster } from '../utils/posterQuality';
import type {
  AppScreen,
  CatalogRankings,
  Episode,
  LiveChannel,
  MediaContent,
  UpcomingPromo,
  WatchHistoryItem,
  WatchlistItem,
} from '../types';
import { getCastImageSrc, getNextImageLoadStage, type ImageLoadStage } from '../utils/imageFallback';
import { ContentCard } from './ContentCard';
import { StandardPoster } from './StandardPoster';
import { ActorProfileModal, type ProfilePerson } from './ActorProfileModal';

function getCountdownText(dateStr: string): string | null {
  const target = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(target)) return null;
  const diff = target - Date.now();
  if (diff <= 0) return null;
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff / (1000 * 60 * 60)) % 24);
  const mins = Math.floor((diff / (1000 * 60)) % 60);
  return `${days}d ${hours}h ${mins}m`;
}

function formatViewsLabel(viewCount?: number): string | null {
  if (!viewCount || viewCount <= 0) return null;
  if (viewCount >= 1_000_000) return `${(viewCount / 1_000_000).toFixed(1)}M views`;
  if (viewCount >= 1_000) return `${(viewCount / 1_000).toFixed(1)}K views`;
  return `${viewCount} views`;
}

function EmptyCatalogState({
  t,
  title,
  description,
  icon = 'tv',
}: {
  t: Translations;
  title?: string;
  description?: string;
  icon?: 'tv' | 'film' | 'radio' | 'calendar';
}) {
  const IconComp =
    icon === 'film' ? Film : icon === 'radio' ? Radio : icon === 'calendar' ? Calendar : Tv;
  return (
    <div className="rounded-3xl dm-card p-8 sm:p-12 text-center space-y-3">
      <div className="h-14 w-14 rounded-2xl bg-[#19BDF2]/15 border border-[#3978FF]/40 flex items-center justify-center mx-auto shadow-[0_0_22px_rgba(14,165,233,0.18)]">
        <IconComp className="h-6 w-6 text-[#19BDF2]" />
      </div>
      <h2 className="font-display text-lg sm:text-xl font-bold text-white">
        {title || t.labels.noVerifiedContent}
      </h2>
      <p className="max-w-lg mx-auto text-sm text-[#8295AD] leading-relaxed">
        {description || t.labels.noVerifiedDesc}
      </p>
    </div>
  );
}

interface HomeScreenProps {
  t: Translations;
  content: MediaContent[];
  bannerDramaIds?: string[];
  episodes: Episode[];
  latestOnAirEpisodes?: Array<Episode & { dramaTitle?: string; dramaPosterUrl?: string; channelOrStudio?: string }>;
  top10Suggested?: MediaContent[];
  promos?: UpcomingPromo[];
  channels: LiveChannel[];
  watchlist: WatchlistItem[];
  history: WatchHistoryItem[];
  rankings?: CatalogRankings | null;
  authToken?: string | null;
  isSignedIn?: boolean;
  refreshingCatalog?: boolean;
  onRefreshCatalog?: () => void;
  onNavigate: (screen: AppScreen) => void;
  onPlayContent: (item: MediaContent) => void;
  onPlayEpisode: (ep: Episode, parent?: MediaContent) => void;
  onPlayChannel: (ch: LiveChannel) => void;
  onPlayPromo?: (promo: UpcomingPromo) => void;
  onDetails: (item: MediaContent) => void;
  onToggleSave: (item: MediaContent) => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  t,
  content,
  bannerDramaIds,
  episodes,
  latestOnAirEpisodes = [],
  top10Suggested = [],
  promos = [],
  channels,
  watchlist,
  history,
  rankings,
  authToken,
  isSignedIn = false,
  refreshingCatalog = false,
  onRefreshCatalog,
  onNavigate,
  onPlayContent,
  onPlayEpisode,
  onPlayChannel,
  onDetails,
  onToggleSave,
}) => {
  const savedIds = useMemo(() => new Set(watchlist.map((w) => w.contentId)), [watchlist]);
  const [featuredIdx, setFeaturedIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [selectedOstChannel, setSelectedOstChannel] = useState<string>('all');
  const [heroPosterAspectMap, setHeroPosterAspectMap] = useState<Record<string, 'landscape' | 'portrait'>>({});
  const [personalRecs, setPersonalRecs] = useState<MediaContent[]>([]);
  const [personalizedSections, setPersonalizedSections] = useState<{
    onAirDramas?: string[];
    geoClassics?: string[];
    humClassics?: string[];
    greenClassics?: string[];
    aryClassics?: string[];
    trendingNow?: string[];
    recommendedForYou?: string[];
    top10Suggested?: string[];
    movies?: string[];
  } | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const preloadedBannerUrlsRef = useRef<Set<string>>(new Set());

  const NON_DRAMA_BANNER_RE =
    /\b(?:recaps?|redcap|flashbacks?|highlights?|promos?|promotions?|teasers?|trailers?|best\s+moments?|short\s+clips?|coming\s+soon)\b/i;

  // Main Home Page Banners: NEVER shuffled; strictly Owner-controlled order,
  // excluding only ineligible or broken/missing-poster items.
  const featuredList = useMemo(() => {
    const isEligibleHero = (c: MediaContent) =>
      (c.type === 'drama' || c.type === 'movie') &&
      !NON_DRAMA_BANNER_RE.test(c.title || '') &&
      hasSuitableFeaturedPoster(c);
    if (Array.isArray(bannerDramaIds) && bannerDramaIds.length > 0) {
      const byId = new Map(content.map((c) => [c.id, c]));
      const seen = new Set<string>();
      const out: MediaContent[] = [];
      for (const id of bannerDramaIds) {
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const match = byId.get(id);
        if (match && isEligibleHero(match)) out.push(match);
      }
      if (out.length > 0) return out;
    }
    const explicitlyFeatured = content.filter((c) => c.isFeatured === true && isEligibleHero(c));
    if (explicitlyFeatured.length > 0) return explicitlyFeatured;
    return content
      .filter(isEligibleHero)
      .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0) || (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 6);
  }, [content, bannerDramaIds]);

  useEffect(() => {
    if (featuredIdx >= featuredList.length) setFeaturedIdx(0);
  }, [featuredList.length, featuredIdx]);

  // Automatic 6-second slideshow; resets cleanly after manual swipe or button change and resumes automatically
  useEffect(() => {
    if (featuredList.length <= 1 || heroPaused) return;
    const timer = setTimeout(() => {
      setFeaturedIdx((prev) => (prev + 1) % featuredList.length);
    }, 6000);
    return () => clearTimeout(timer);
  }, [featuredList.length, heroPaused, featuredIdx]);

  // Controlled prev/next image preloading with deduplication cache (never leaks memory across large banner sets)
  useEffect(() => {
    if (featuredList.length <= 1) return;
    const indices = [
      (featuredIdx + 1) % featuredList.length,
      (featuredIdx - 1 + featuredList.length) % featuredList.length,
    ];
    for (const idx of indices) {
      const item = featuredList[idx];
      if (!item) continue;
      const bgUrl = buildResponsiveMediaUrl(item.backdropUrl || item.posterUrl, 1280);
      const posterUrl = buildResponsiveMediaUrl(item.posterUrl || item.backdropUrl, 720);
      for (const url of [bgUrl, posterUrl]) {
        if (!url || preloadedBannerUrlsRef.current.has(url)) continue;
        // Cap preloaded URL registry so huge banner collections never grow unbounded
        if (preloadedBannerUrlsRef.current.size > 24) {
          preloadedBannerUrlsRef.current.clear();
        }
        preloadedBannerUrlsRef.current.add(url);
        const pre = new Image();
        pre.decoding = 'async';
        pre.referrerPolicy = 'no-referrer';
        pre.src = url;
      }
    }
  }, [featuredList, featuredIdx]);

  const handleBannerTouchStart = (e: React.TouchEvent) => {
    const t0 = e.touches[0];
    if (!t0) return;
    setHeroPaused(true);
    touchStartXRef.current = t0.clientX;
    touchStartYRef.current = t0.clientY;
  };

  const handleBannerTouchEnd = (e: React.TouchEvent) => {
    setHeroPaused(false);
    if (featuredList.length <= 1 || touchStartXRef.current === null || touchStartYRef.current === null) {
      return;
    }
    const tEnd = e.changedTouches[0];
    if (!tEnd) return;
    const dx = tEnd.clientX - touchStartXRef.current;
    const dy = tEnd.clientY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    // Ignore vertical scrolls; trigger swipe on intentional horizontal drag >= 40px
    if (Math.abs(dx) < 40 || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0) {
      setFeaturedIdx((prev) => (prev + 1) % featuredList.length);
    } else {
      setFeaturedIdx((prev) => (prev - 1 + featuredList.length) % featuredList.length);
    }
  };

  const activeHero = featuredList[featuredIdx];

  const contentById = useMemo(() => new Map(content.map((c) => [c.id, c])), [content]);
  const dramas = useMemo(() => content.filter((c) => c.type === 'drama'), [content]);
  const movies = useMemo(() => content.filter((c) => c.type === 'movie'), [content]);
  const osts = useMemo(() => content.filter((c) => c.type === 'ost'), [content]);
  const moviesAndDramas = useMemo(
    () => content.filter((c) => c.type === 'drama' || c.type === 'movie'),
    [content]
  );

  // Fetch isolated per-user/per-device smart shuffle order from server (Banners are NEVER shuffled)
  useEffect(() => {
    let cancelled = false;
    let visitorId = 'anon';
    try {
      const existing = window.localStorage.getItem('dastaan_visitor_id');
      if (existing) {
        visitorId = existing;
      } else {
        visitorId = `v_${Math.random().toString(36).slice(2, 12)}_${Date.now().toString(36)}`;
        window.localStorage.setItem('dastaan_visitor_id', visitorId);
      }
    } catch {
      visitorId = 'anon';
    }
    void (async () => {
      try {
        const headers: Record<string, string> = { 'x-visitor-id': visitorId };
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await apiFetch(
          `/api/catalog/personalized-home?visitorId=${encodeURIComponent(visitorId)}`,
          { headers }
        );
        if (!res.ok || cancelled) return;
        const parsed = await safeParseJson<{ sections?: typeof personalizedSections }>(res);
        if (!cancelled && parsed.ok && parsed.data?.sections) {
          setPersonalizedSections(parsed.data.sections);
        }
      } catch {
        // Fallback smoothly to deterministic local shuffle
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, authToken]);

  const applyServerOrder = (orderedIds: string[] | undefined, fallback: MediaContent[]): MediaContent[] => {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) return fallback;
    const picked: MediaContent[] = [];
    const seen = new Set<string>();
    for (const id of orderedIds) {
      const item = contentById.get(id);
      if (item && !seen.has(id) && hasSuitableFeaturedPoster(item)) {
        seen.add(id);
        picked.push(item);
      }
    }
    return picked.length >= 4 ? picked.slice(0, 15) : fallback;
  };

  // Fetch strictly user-isolated personalized recommendations from backend
  useEffect(() => {
    if (!isSignedIn || !authToken) {
      setPersonalRecs([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/recommendations?limit=15', {
          headers: { Authorization: `Bearer ${authToken}` },
        });
        const json = await safeParseJson<{
          personalized?: boolean;
          recommendedForYou?: MediaContent[];
        }>(res);
        if (!cancelled && json.ok && json.data?.personalized && Array.isArray(json.data.recommendedForYou)) {
          setPersonalRecs(json.data.recommendedForYou.slice(0, 15));
        } else if (!cancelled) {
          setPersonalRecs([]);
        }
      } catch {
        if (!cancelled) setPersonalRecs([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSignedIn, authToken]);

  // 2. Continue Watching (private per user, deduplicated strictly by episodeId/contentId, max 5 items)
  const continueItems = useMemo(() => {
    const seen = new Set<string>();
    const out: WatchHistoryItem[] = [];
    const sorted = [...history]
      .filter((h) => !h.completed && h.progressSeconds > 0)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    for (const h of sorted) {
      const key = h.episodeId || h.contentId;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(h);
      if (out.length >= 5) break;
    }
    return out;
  }, [history]);

  // Latest Episodes strictly belonging to On Air / Releasing Today dramas (excluding OST/promo/trailer/recap/highlight/short)
  const homeLatestOnAirEpisodes = useMemo(() => {
    const NOISE_RE = /\b(?:ost|soundtrack|promo|teaser|trailer|highlight|recap|redcap|short|#short|flashback|interview|bts)\b/i;
    const source = latestOnAirEpisodes.length > 0 ? latestOnAirEpisodes : episodes;
    const seen = new Set<string>();
    const out: Array<Episode & { dramaTitle?: string; dramaPosterUrl?: string; channelOrStudio?: string }> = [];
    for (const ep of source) {
      if (seen.has(ep.id)) continue;
      const parent = contentById.get(ep.contentId);
      if (!parent || parent.type !== 'drama') continue;
      if (parent.releaseStatus !== 'on_air' && parent.releaseStatus !== 'releasing_today') continue;
      if (NOISE_RE.test(ep.title || '')) continue;
      seen.add(ep.id);
      out.push({
        ...ep,
        dramaTitle: (ep as { dramaTitle?: string }).dramaTitle || parent.title,
        dramaPosterUrl: (ep as { dramaPosterUrl?: string }).dramaPosterUrl || parent.posterUrl,
        channelOrStudio: (ep as { channelOrStudio?: string }).channelOrStudio || parent.channelOrStudio,
      });
      if (out.length >= 15) break;
    }
    return out;
  }, [latestOnAirEpisodes, episodes, contentById]);

  // Deterministic hourly rotation seed consistent across all users (never uncontrolled Math.random())
  const rotationSeed = useMemo(() => {
    const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000));
    return `dastaan_home_v1:${hourBucket}`;
  }, []);

  const hashWithSeed = (id: string, seed: string): number => {
    const str = `${seed}|${id}`;
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };

  // Priority tier helper: 3B+ -> 2B+ -> 1B+ -> 800M+ -> 500M+/popular -> standard (zero fake views)
  const getPopularityTier = (item: MediaContent): number => {
    const ext = Number(item.externalVerifiedViews || 0);
    if (ext >= 3_000_000_000) return 5;
    if (ext >= 2_000_000_000) return 4;
    if (ext >= 1_000_000_000) return 3;
    if (ext >= 800_000_000) return 2;
    if (ext >= 500_000_000 || (item.viewCount || 0) > 0 || (item.recentViews7d || 0) > 0 || item.isFeatured || item.isTrending) {
      return 1;
    }
    return 0;
  };

  // 3. Trending Now (All channels, internal 1B+ -> 800M+ -> popular eligible tiers + stable smart rotation, min 10 target)
  const trendingNow = useMemo(() => {
    const rankScore = new Map([
      ...(rankings?.trendingDramas || []).map((r) => [r.id, r.score] as const),
      ...(rankings?.trendingMovies || []).map((r) => [r.id, r.score] as const),
    ]);
    const pool = dramas.filter(
      (d) =>
        !NON_DRAMA_BANNER_RE.test(d.title || '') &&
        Boolean(d.posterUrl || d.backdropUrl) &&
        (d.cast?.length || 0) >= 0
    );
    const rankedPool = pool
      .map((item) => {
        const tier = getPopularityTier(item);
        const liveScore = rankScore.get(item.id) ?? item.trendingScore ?? 0;
        const extViews = Number(item.externalVerifiedViews || 0);
        const inAppViews = Number(item.viewCount || 0);
        const hasPortraitPoster = /tvmaze|imdb|media-amazon|tmdb/i.test(item.posterUrl || '') ? 1 : 0;
        const recentYear = Number(item.releaseYear || 0) >= 2020 ? 1 : 0;
        const hasCast = (item.cast?.length || 0) > 0 ? 1 : 0;
        const compositeQuality = hasPortraitPoster * 2 + recentYear * 2 + hasCast;
        return { item, tier, liveScore, extViews, inAppViews, compositeQuality };
      })
      .sort((a, b) => {
        if (b.tier !== a.tier) return b.tier - a.tier;
        if (b.extViews !== a.extViews) return b.extViews - a.extViews;
        if (b.liveScore !== a.liveScore) return b.liveScore - a.liveScore;
        if (b.inAppViews !== a.inAppViews) return b.inAppViews - a.inAppViews;
        if (b.compositeQuality !== a.compositeQuality) return b.compositeQuality - a.compositeQuality;
        return hashWithSeed(a.item.id, rotationSeed) - hashWithSeed(b.item.id, rotationSeed);
      });

    // Build a broader top eligible pool (up to 40) and shuffle independently inside each priority tier
    const topPool = rankedPool.slice(0, 40);
    const rotate = <T extends { item: MediaContent }>(arr: T[]): T[] =>
      [...arr].sort((a, b) => hashWithSeed(a.item.id, `${rotationSeed}:trending`) - hashWithSeed(b.item.id, `${rotationSeed}:trending`));
    const combined = [5, 4, 3, 2, 1, 0].flatMap((tLevel) => rotate(topPool.filter((x) => x.tier === tLevel)));
    return applyServerOrder(personalizedSections?.trendingNow, combined.slice(0, 15).map((x) => x.item));
  }, [dramas, rankings, rotationSeed, personalizedSections, contentById]);

  // 3. On Air (currently airing/ongoing genuine dramas only, personalized per user)
  const onAirDramas = useMemo(() => {
    const fallback = dramas
      .filter(
        (d) =>
          (d.releaseStatus === 'on_air' || d.releaseStatus === 'releasing_today') &&
          !NON_DRAMA_BANNER_RE.test(d.title || '') &&
          hasSuitableFeaturedPoster(d)
      )
      .sort((a, b) => hashWithSeed(a.id, `${rotationSeed}:onair`) - hashWithSeed(b.id, `${rotationSeed}:onair`))
      .slice(0, 15);
    return applyServerOrder(personalizedSections?.onAirDramas, fallback);
  }, [dramas, rotationSeed, personalizedSections, contentById]);

  const sortChannelClassic = (items: MediaContent[], rowKey: string) =>
    [...items]
      .filter((d) => hasSuitableFeaturedPoster(d))
      .sort((a, b) => {
        const tDiff = getPopularityTier(b) - getPopularityTier(a);
        if (tDiff !== 0) return tDiff;
        return hashWithSeed(a.id, `${rotationSeed}:${rowKey}`) - hashWithSeed(b.id, `${rotationSeed}:${rowKey}`);
      })
      .slice(0, 15);

  // 4–7. Channel Classic Rows (strictly channel-isolated; personalized per user with poster quality filter)
  const geoClassic = useMemo(
    () =>
      applyServerOrder(
        personalizedSections?.geoClassics,
        sortChannelClassic(
          dramas.filter(
            (d) =>
              /\bgeo\b|harpal\s*geo/i.test(d.channelOrStudio || '') &&
              !NON_DRAMA_BANNER_RE.test(d.title || '')
          ),
          'geo'
        )
      ),
    [dramas, rotationSeed, personalizedSections, contentById]
  );

  const greenClassic = useMemo(
    () =>
      applyServerOrder(
        personalizedSections?.greenClassics,
        sortChannelClassic(
          dramas.filter(
            (d) =>
              /\bgreen\b/i.test(d.channelOrStudio || '') &&
              !NON_DRAMA_BANNER_RE.test(d.title || '')
          ),
          'green'
        )
      ),
    [dramas, rotationSeed, personalizedSections, contentById]
  );

  const humClassic = useMemo(
    () =>
      applyServerOrder(
        personalizedSections?.humClassics,
        sortChannelClassic(
          dramas.filter(
            (d) =>
              /\bhum\s*tv\b|\bhum\b/i.test(d.channelOrStudio || '') &&
              !NON_DRAMA_BANNER_RE.test(d.title || '')
          ),
          'hum'
        )
      ),
    [dramas, rotationSeed, personalizedSections, contentById]
  );

  const aryClassic = useMemo(
    () =>
      applyServerOrder(
        personalizedSections?.aryClassics,
        sortChannelClassic(
          dramas.filter(
            (d) =>
              /\bary\b/i.test(d.channelOrStudio || '') &&
              !NON_DRAMA_BANNER_RE.test(d.title || '')
          ),
          'ary'
        )
      ),
    [dramas, rotationSeed, personalizedSections, contentById]
  );

  // Shuffled personalized recommendations (preserves user-isolated relevance & pool + poster filter)
  const shuffledPersonalRecs = useMemo(() => {
    const filtered = personalRecs.filter((r) => hasSuitableFeaturedPoster(r));
    if (filtered.length > 0) {
      return [...filtered].sort(
        (a, b) => hashWithSeed(a.id, `${rotationSeed}:rec`) - hashWithSeed(b.id, `${rotationSeed}:rec`)
      );
    }
    return applyServerOrder(personalizedSections?.recommendedForYou, []);
  }, [personalRecs, rotationSeed, personalizedSections, contentById]);

  // 8. Movies ONLY (exclude promos/clips/broken posters, personalized smart shuffle)
  const MOVIE_PROMO_EXCLUDE_RE =
    /\b(promo|trailer|teaser|first\s*look|coming\s*soon|behind\s*the\s*scenes|bts|shorts|best\s*moment|highlight|ost\s*video|romantic\s+scenes?|comedy\s+scenes?|emotional\s+scenes?|sad\s+scenes?|funny\s+scenes?|best\s+scenes?|watch\s+this\s+weekend)\b|\b(tonight|tomorrow|saturday|sunday|friday|weekend)\s+at\s+\d{1,2}[:.]\d{2}\b|\btelefilm\b.+\bis\s+ready\s+with\b/i;
  const homeMovies = useMemo(() => {
    const fallback = movies
      .filter((m) => !MOVIE_PROMO_EXCLUDE_RE.test(m.title || '') && hasSuitableFeaturedPoster(m))
      .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0) || (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 15);
    return applyServerOrder(personalizedSections?.movies, fallback);
  }, [movies, personalizedSections, contentById]);

  // 10. Split Promo Sections:
  // - Upcoming Drama Promos: >= 2026-12-15
  // - Upcoming Episode Promos: strictly > 2026-12-24
  const DRAMA_PROMO_CUTOFF = '2026-12-15';
  const EPISODE_PROMO_CUTOFF = '2026-12-24';

  const upcomingDramaPromos = useMemo(() => {
    return promos
      .filter((p) => {
        if (p.promoCategory !== 'upcoming_drama') return false;
        const d = typeof p.publishedAt === 'string' ? p.publishedAt.trim().slice(0, 10) : '';
        return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= DRAMA_PROMO_CUTOFF;
      })
      .sort((a, b) =>
        (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || '')
      )
      .slice(0, 12);
  }, [promos]);

  const upcomingEpisodePromos = useMemo(() => {
    return promos
      .filter((p) => {
        if (p.promoCategory === 'upcoming_drama') return false;
        const d = typeof p.publishedAt === 'string' ? p.publishedAt.trim().slice(0, 10) : '';
        return /^\d{4}-\d{2}-\d{2}$/.test(d) && d > EPISODE_PROMO_CUTOFF;
      })
      .sort((a, b) =>
        (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || '')
      )
      .slice(0, 12);
  }, [promos]);

  // 11. OSTs grouped by channel (for clean horizontal Drama-style rows on Home)
  const ostGroupsByChannel = useMemo(() => {
    const groups = new Map<string, MediaContent[]>();
    for (const o of osts) {
      const ch = (o.channelOrStudio || 'Official OSTs').trim();
      const label = /geo/i.test(ch)
        ? 'Geo TV OSTs'
        : /green/i.test(ch)
          ? 'Green Entertainment OSTs'
          : /hum/i.test(ch)
            ? 'Hum TV OSTs'
            : /ary/i.test(ch)
              ? 'ARY Digital OSTs'
              : `${ch} OSTs`;
      const arr = groups.get(label);
      if (arr) arr.push(o);
      else groups.set(label, [o]);
    }
    return Array.from(groups.entries());
  }, [osts]);

  // 12. Newly Added (ONLY individually added episodes — bulk full-playlist imports MUST NOT flood this row)
  const newlyAddedEpisodes = useMemo(() => {
    return [...episodes]
      .filter(
        (ep) =>
          (ep.addedVia === 'individual_episode' || ep.addedVia === 'manual_single') &&
          contentById.has(ep.contentId)
      )
      .sort((a, b) => (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || ''))
      .slice(0, 15);
  }, [episodes, contentById]);

  const ostChannels = useMemo(() => {
    const set = new Set<string>();
    for (const o of osts) {
      if (o.channelOrStudio?.trim()) set.add(o.channelOrStudio.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [osts]);

  const filteredOsts = useMemo(
    () =>
      selectedOstChannel === 'all'
        ? osts
        : osts.filter((o) => (o.channelOrStudio || '').trim() === selectedOstChannel),
    [osts, selectedOstChannel]
  );

  const epCountsByContentId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ep of episodes) {
      counts.set(ep.contentId, (counts.get(ep.contentId) || 0) + 1);
    }
    return counts;
  }, [episodes]);

  const hasAnyCatalog = content.length > 0 || channels.length > 0 || promos.length > 0;

  return (
    <div className="space-y-9 sm:space-y-12 animate-dm-fade-up">
      {/* 1. Full-Width Cinematic Banner Carousel (GPU-smooth swipe + 6s autoplay + controlled preload) */}
      {activeHero ? (
        <section
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onTouchStart={handleBannerTouchStart}
          onTouchEnd={handleBannerTouchEnd}
          onTouchCancel={() => setHeroPaused(false)}
          aria-label="Featured banner"
          className="relative -mx-3 sm:-mx-6 lg:-mx-8 overflow-hidden bg-[#050E1C] border-y border-[#19BDF2]/15 shadow-[0_18px_48px_rgba(2,8,20,0.72)] h-[524px] sm:h-[540px] md:h-[420px] lg:h-[468px] xl:h-[500px] select-none touch-pan-y"
        >
          {/* Independent Cinematic Background Layer (subtle blurred cover glow — never competes with foreground artwork) */}
          {(() => {
            const rawHeroBg = activeHero.backdropUrl || activeHero.posterUrl;
            const heroBgSrc = buildResponsiveMediaUrl(rawHeroBg, 1280);
            if (!heroBgSrc) return null;
            return (
              <img
                key={`bg_${activeHero.id}`}
                src={heroBgSrc}
                alt=""
                aria-hidden="true"
                loading="eager"
                decoding="async"
                fetchPriority="high"
                referrerPolicy="no-referrer"
                className="absolute inset-0 h-full w-full object-cover object-center scale-110 blur-2xl opacity-35 will-change-transform pointer-events-none transition-opacity duration-500"
              />
            );
          })()}
          <div className="absolute inset-0 bg-gradient-to-b from-[#071426]/60 via-[#050E1C]/65 to-[#050E1C] pointer-events-none" />
          <div className="absolute inset-0 md:bg-gradient-to-r from-[#050E1C]/95 via-[#071426]/70 to-[#071426]/25 pointer-events-none" />

          {/* Subtle Top-Right Controls (compact, never covering main artwork) */}
          <div className="absolute top-2.5 right-3 sm:top-3.5 sm:right-5 z-20 flex items-center gap-1.5">
            {onRefreshCatalog && (
              <button
                type="button"
                onClick={onRefreshCatalog}
                disabled={refreshingCatalog}
                aria-label="Refresh latest catalog"
                title="Refresh latest dramas, movies & episodes"
                className="h-8 px-2.5 rounded-full bg-[#071426]/60 hover:bg-[#0D2140]/85 border border-[#DCEBFA]/15 hover:border-[#19BDF2]/50 text-[11px] font-medium text-[#DCEBFA] inline-flex items-center gap-1.5 backdrop-blur-md transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 text-[#19BDF2] ${refreshingCatalog ? 'animate-spin' : ''}`}
                />
                <span className="hidden sm:inline">
                  {refreshingCatalog ? 'Syncing' : 'Refresh'}
                </span>
              </button>
            )}
            {featuredList.length > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setFeaturedIdx((prev) => (prev - 1 + featuredList.length) % featuredList.length)
                  }
                  aria-label="Previous featured banner"
                  className="h-8 w-8 rounded-full bg-[#071426]/60 hover:bg-[#0D2140]/85 border border-[#DCEBFA]/15 hover:border-[#19BDF2]/50 text-[#DCEBFA] inline-flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setFeaturedIdx((prev) => (prev + 1) % featuredList.length)}
                  aria-label="Next featured banner"
                  className="h-8 w-8 rounded-full bg-[#071426]/60 hover:bg-[#0D2140]/85 border border-[#DCEBFA]/15 hover:border-[#19BDF2]/50 text-[#DCEBFA] inline-flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Fixed-Dimension Stage: Upper artwork + bottom info on mobile; text left + artwork right on tablet/desktop */}
          <div className="relative z-10 h-full w-full max-w-[1440px] mx-auto px-4 pt-11 pb-7 sm:px-6 sm:pt-12 sm:pb-8 md:px-10 md:py-7 lg:px-14 flex flex-col md:flex-row-reverse items-center md:items-center justify-between gap-3 sm:gap-3.5 md:gap-8 lg:gap-12">
            {/* Foreground Drama Artwork Stage (100% object-contain — zero cropping on ANY aspect ratio) */}
            {(() => {
              const rawPoster = activeHero.posterUrl || activeHero.backdropUrl;
              const heroPosterSrc = buildResponsiveMediaUrl(rawPoster, 800);
              if (!heroPosterSrc) return <div className="h-[236px] sm:h-[252px] md:w-[236px] md:h-[354px] shrink-0" />;
              const inferredLandscape =
                /ytimg\.com|youtube\.com|maxresdefault|hqdefault|sddefault|mqdefault/i.test(
                  rawPoster || ''
                ) ||
                (Boolean(activeHero.backdropUrl) && activeHero.backdropUrl === activeHero.posterUrl);
              const isLandscape =
                (heroPosterAspectMap[activeHero.id] || (inferredLandscape ? 'landscape' : 'portrait')) ===
                'landscape';
              return (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onDetails(activeHero)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onDetails(activeHero);
                    }
                  }}
                  aria-label={`View details for ${activeHero.title}`}
                  className="relative shrink-0 h-[236px] w-full max-w-[330px] sm:h-[252px] sm:max-w-[360px] md:w-[232px] md:h-[348px] md:max-w-none lg:w-[258px] lg:h-[387px] xl:w-[278px] xl:h-[417px] flex items-center justify-center rounded-xl md:rounded-2xl overflow-hidden cursor-pointer group"
                >
                  {/* Subtle ambient halo only behind wide/landscape artwork inside the desktop portrait stage */}
                  {isLandscape && (
                    <img
                      src={heroPosterSrc}
                      alt=""
                      aria-hidden="true"
                      loading="eager"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (rawPoster && img.src !== rawPoster && !img.dataset.fallbackApplied) {
                          img.dataset.fallbackApplied = '1';
                          img.src = rawPoster;
                        }
                      }}
                      className="hidden md:block absolute inset-0 h-full w-full object-cover scale-110 blur-xl opacity-40 pointer-events-none"
                    />
                  )}
                  <img
                    key={`poster_${activeHero.id}`}
                    src={heroPosterSrc}
                    alt={activeHero.titleConfirmed ? activeHero.title : t.labels.comingSoonTitle}
                    loading="eager"
                    decoding="async"
                    fetchPriority="high"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (rawPoster && img.src !== rawPoster && !img.dataset.fallbackApplied) {
                        img.dataset.fallbackApplied = '1';
                        img.src = rawPoster;
                      }
                    }}
                    onLoad={(e) => {
                      const img = e.currentTarget;
                      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                        const detected: 'landscape' | 'portrait' =
                          img.naturalWidth / img.naturalHeight >= 1.15 ? 'landscape' : 'portrait';
                        setHeroPosterAspectMap((prev) =>
                          prev[activeHero.id] === detected
                            ? prev
                            : { ...prev, [activeHero.id]: detected }
                        );
                      }
                    }}
                    className="relative z-10 max-h-full max-w-full w-auto h-auto object-contain rounded-xl shadow-[0_14px_38px_rgba(0,0,0,0.78)] ring-1 ring-white/15 transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                </div>
              );
            })()}

            {/* Balanced Information & Single-Row Action Zone */}
            <div className="flex flex-col flex-1 min-w-0 w-full max-w-xl lg:max-w-2xl items-center md:items-start text-center md:text-left justify-end md:justify-center gap-1.5 sm:gap-2 md:gap-3">
              {/* Compact Category / Status / Channel Metadata Row */}
              <div className="flex items-center justify-center md:justify-start gap-1.5 max-w-full overflow-hidden whitespace-nowrap text-[11px] sm:text-xs font-medium">
                <span className="text-[#19BDF2] font-semibold shrink-0">{t.sections.featured}</span>
                <span aria-hidden="true" className="text-[#647D99]">·</span>
                <span className="uppercase tracking-wider text-[10px] sm:text-[11px] font-semibold text-[#E8F3FF] shrink-0">
                  {t.statuses[activeHero.releaseStatus] || t.statuses.on_air}
                </span>
                <span aria-hidden="true" className="text-[#647D99]">·</span>
                <span className="text-[#B8CBE0] shrink-0">
                  {activeHero.type === 'ost'
                    ? t.labels.ost
                    : activeHero.type === 'drama'
                      ? t.nav.dramas
                      : t.nav.movies}
                </span>
                {activeHero.channelOrStudio && (
                  <>
                    <span aria-hidden="true" className="text-[#647D99]">·</span>
                    <span className="text-[#DCEBFA] truncate">{activeHero.channelOrStudio}</span>
                  </>
                )}
              </div>

              {/* Drama Title */}
              <h1 className="font-display text-[21px] sm:text-[26px] md:text-[34px] lg:text-[42px] xl:text-[46px] font-bold text-[#F5FAFF] leading-[1.12] tracking-tight line-clamp-2 md:line-clamp-2 [text-wrap:balance] drop-shadow-[0_2px_14px_rgba(0,0,0,0.75)]">
                {activeHero.titleConfirmed ? activeHero.title : t.labels.comingSoonTitle}
              </h1>

              {/* Schedule (On Air only, subtle single-line PKT pill) */}
              {activeHero.releaseStatus === 'on_air' && activeHero.broadcastSchedule && (
                <p className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-medium text-[#38BDF8] leading-tight">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span className="truncate max-w-[280px] sm:max-w-md">
                    {activeHero.broadcastSchedule}
                    {/pkt/i.test(activeHero.broadcastSchedule) ? '' : ' PKT'}
                  </span>
                </p>
              )}

              {/* Short Description */}
              {activeHero.description && (
                <p className="text-[12px] sm:text-[13px] lg:text-[14.5px] text-[#C8DAEC]/85 line-clamp-2 md:line-clamp-3 leading-[1.45] max-w-lg lg:max-w-xl">
                  {activeHero.description}
                </p>
              )}

              {/* Neat Single-Line Cast */}
              {activeHero.cast && activeHero.cast.length > 0 && (
                <p className="text-[11px] sm:text-xs text-[#9BB2CB] line-clamp-1 max-w-md lg:max-w-xl">
                  <span className="text-[#38BDF8] font-semibold">Cast:</span>{' '}
                  {activeHero.cast
                    .slice(0, 4)
                    .map((c) => c.name)
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}

              {/* Single-Row Inline Actions: Watch Now + Details + Compact Bookmark Toggle (NEVER wraps!) */}
              {(() => {
                const isHeroSaved = savedIds.has(activeHero.id);
                return (
                  <div className="flex flex-nowrap items-center justify-center md:justify-start gap-2 sm:gap-2.5 pt-2 md:pt-2.5 w-full md:w-auto">
                    <button
                      type="button"
                      onClick={() => onPlayContent(activeHero)}
                      className="h-10 sm:h-11 px-5 sm:px-6 rounded-full dm-pill-cta font-bold text-[13px] sm:text-sm inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer shadow-[0_6px_22px_rgba(25,189,242,0.3)] whitespace-nowrap"
                    >
                      <Play className="h-3.5 w-3.5 fill-current shrink-0" />
                      <span>{t.actions.watchNow}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onDetails(activeHero)}
                      className="h-10 sm:h-11 px-4 sm:px-5 rounded-full bg-[#0A1E38]/75 hover:bg-[#112B4E]/90 border border-[#DCEBFA]/20 hover:border-[#19BDF2]/55 text-[#E8F3FF] font-semibold text-[13px] sm:text-sm inline-flex items-center justify-center gap-1.5 backdrop-blur-md shrink-0 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Info className="h-3.5 w-3.5 text-[#19BDF2] shrink-0" />
                      <span>{t.actions.details}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleSave(activeHero)}
                      aria-label={isHeroSaved ? 'Remove from favorites' : t.actions.saveForLater}
                      aria-pressed={isHeroSaved}
                      title={isHeroSaved ? 'Saved in your list' : t.actions.saveForLater}
                      className={`h-10 w-10 sm:h-11 sm:w-11 shrink-0 rounded-full border inline-flex items-center justify-center backdrop-blur-md transition-colors cursor-pointer ${
                        isHeroSaved
                          ? 'bg-[#19BDF2]/20 border-[#19BDF2]/65 text-[#38BDF8]'
                          : 'bg-[#0A1E38]/70 hover:bg-[#112B4E]/90 border-[#DCEBFA]/20 hover:border-[#19BDF2]/55 text-[#DCEBFA]'
                      }`}
                    >
                      <Bookmark
                        className={`h-4 w-4 ${isHeroSaved ? 'fill-current' : ''}`}
                      />
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Minimal Pagination Dots */}
          {featuredList.length > 1 && (
            <div className="absolute bottom-2.5 sm:bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5">
              {featuredList.map((f, i) => (
                <button
                  key={`dot_${f.id}`}
                  type="button"
                  onClick={() => setFeaturedIdx(i)}
                  aria-label={`Go to banner slide ${i + 1}`}
                  className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                    i === featuredIdx
                      ? 'w-5 bg-[#19BDF2]'
                      : 'w-1.5 bg-white/30 hover:bg-white/60'
                  }`}
                />
              ))}
            </div>
          )}
        </section>
      ) : content.length > 0 ? (
        <section className="relative rounded-3xl overflow-hidden dm-card p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#38BDF8] tracking-wide">
              {t.brandName} · Verified Pakistani Streaming
            </p>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-white">
              {t.tagline}
            </h1>
            <p className="text-xs sm:text-sm text-[#C0C7C4]">
              Browse published dramas, feature films, and live TV channels below.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('dramas')}
              className="min-h-[40px] px-5 rounded-full dm-pill-cta font-bold text-xs cursor-pointer"
            >
              {t.nav.dramas}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('movies')}
              className="min-h-[40px] px-5 rounded-full dm-row-btn text-white text-xs font-medium cursor-pointer"
            >
              {t.nav.movies}
            </button>
          </div>
        </section>
      ) : (
        <section className="relative rounded-3xl overflow-hidden dm-card p-8 sm:p-12 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <p className="text-xs font-semibold text-[#38BDF8] tracking-wide">
              {t.brandName} · Anti-Fake Verification Enabled
            </p>
            <h1 className="font-display text-2xl sm:text-4xl font-bold text-white [text-wrap:balance]">
              {t.labels.noVerifiedContent}
            </h1>
            <p className="text-sm sm:text-base text-[#8295AD] leading-relaxed">
              {t.labels.noVerifiedDesc}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('search')}
              className="min-h-[44px] px-6 rounded-full dm-pill-cta font-bold text-sm cursor-pointer"
            >
              {t.nav.search}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('profile')}
              className="min-h-[44px] px-5 rounded-full dm-row-btn text-white text-sm font-medium cursor-pointer"
            >
              {t.nav.profile}
            </button>
          </div>
        </section>
      )}

      {/* 2. Continue Watching (max 5 deduplicated items — strictly user-specific) */}
      {continueItems.length > 0 && (
        <SectionRow
          title={t.sections.continueWatching}
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('continue_watching')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {continueItems.map((h) => {
              const item = contentById.get(h.contentId);
              if (!item) return null;
              const pct =
                h.durationSeconds > 0
                  ? Math.round((h.progressSeconds / h.durationSeconds) * 100)
                  : 0;
              return (
                <div key={h.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                  <ContentCard
                    item={item}
                    t={t}
                    isSaved={savedIds.has(item.id)}
                    onPlay={onPlayContent}
                    onDetails={onDetails}
                    onToggleSave={onToggleSave}
                    progressPercent={pct}
                  />
                </div>
              );
            })}
          </div>
        </SectionRow>
      )}

      {/* 3. On Air Dramas (directly below Continue Watching — currently airing genuine dramas only) */}
      {onAirDramas.length > 0 && (
        <SectionRow
          title="On Air Dramas"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {onAirDramas.map((item, idx) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                  priority={idx < 4}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 4. Trending Now (real app analytics across all supported channels) */}
      {trendingNow.length > 0 && (
        <SectionRow
          title="Trending Now"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {trendingNow.map((item) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 5. Geo Classics */}
      {geoClassic.length > 0 && (
        <SectionRow
          title="Geo Classics"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {geoClassic.map((item, idx) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                  priority={onAirDramas.length === 0 && idx < 4}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 6. Green Classics */}
      {greenClassic.length > 0 && (
        <SectionRow
          title="Green Classics"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {greenClassic.map((item) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 7. Hum Classics */}
      {humClassic.length > 0 && (
        <SectionRow
          title="Hum Classics"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {humClassic.map((item) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 8. ARY Dramas + Required VPN Viewing Notice */}
      {aryClassic.length > 0 && (
        <div className="space-y-3">
          <SectionRow
            title="ARY Dramas"
            seeAllLabel={t.actions.seeAll}
            onSeeAll={() => onNavigate('dramas')}
          >
            <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
              {aryClassic.map((item) => (
                <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                  <ContentCard
                    item={item}
                    t={t}
                    isSaved={savedIds.has(item.id)}
                    onPlay={onPlayContent}
                    onDetails={onDetails}
                    onToggleSave={onToggleSave}
                  />
                </div>
              ))}
            </div>
          </SectionRow>
          <div className="rounded-2xl bg-[#0A1930]/80 border border-[#19BDF2]/30 px-4 py-3 flex items-start gap-2.5 text-xs text-[#DCEBFA]/90 leading-relaxed">
            <Info className="h-4 w-4 text-[#19BDF2] shrink-0 mt-0.5" />
            <p>
              ARY episodes use official ARY Digital HD embeds. Playback availability in Pakistan depends on ARY&apos;s regional streaming settings; no unauthorized proxy or bypass is used. If an episode is restricted by the broadcaster, the Owner can monitor it in System Health and attach an authorized regional stream URL.
            </p>
          </div>
        </div>
      )}



      {/* 7. Recommended For You (strictly user-specific from backend viewing activity, shuffled per user on refresh) */}
      {shuffledPersonalRecs.length > 0 && (
        <SectionRow title={t.sections.recommended}>
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {shuffledPersonalRecs.map((item) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 8. Movies (directly below Recommended For You — actual movies only, zero promos/trailers) */}
      {homeMovies.length > 0 && (
        <SectionRow
          title={t.nav.movies}
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('movies')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {homeMovies.map((item) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0">
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {/* 9. Cast (actors & actresses ONLY — circular portraits, search + A-Z filter) */}
      <HomeCastRow onDetails={onDetails} />

      {/* 12. Chart / Boom Section (strictly AFTER Cast: Movies, OST, Dramas -> Latest Episodes, Live Channel) */}
      <section aria-label="Chart / Boom" className="space-y-5 pt-2">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-lg sm:text-xl font-bold text-[#DCEBFA] tracking-tight">
            Chart / Boom
          </h2>
        </div>

        <nav aria-label="Chart / Boom Categories" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => onNavigate('movies')}
            className="p-4 rounded-2xl dm-card dm-card-hover border border-[#19BDF2]/25 hover:border-[#19BDF2]/75 text-left flex items-center gap-3 cursor-pointer transition-all"
          >
            <Film className="h-5 w-5 text-[#38BDF8] shrink-0" />
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-white truncate">Movies</p>
              <p className="text-[11px] text-[#C0C7C4] truncate">
                {movies.length > 0 ? `${movies.length} full-length films` : 'Full-length films'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('osts')}
            className="p-4 rounded-2xl dm-card dm-card-hover border border-[#19BDF2]/25 hover:border-[#19BDF2]/75 text-left flex items-center gap-3 cursor-pointer transition-all"
          >
            <Music className="h-5 w-5 text-[#38BDF8] shrink-0" />
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-white truncate">OST</p>
              <p className="text-[11px] text-[#C0C7C4] truncate">
                {osts.length > 0 ? `${osts.length} official playlists` : 'Drama soundtracks'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('dramas')}
            className="p-4 rounded-2xl dm-card dm-card-hover border border-[#19BDF2]/45 hover:border-[#19BDF2]/85 text-left flex items-center gap-3 cursor-pointer transition-all bg-[#0C213D]/60"
          >
            <Tv className="h-5 w-5 text-[#19BDF2] shrink-0" />
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-white truncate">Dramas</p>
              <p className="text-[11px] text-[#C0C7C4] truncate">
                {homeLatestOnAirEpisodes.length > 0
                  ? `${homeLatestOnAirEpisodes.length} latest episodes`
                  : 'All drama series'}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('live_channels')}
            className="p-4 rounded-2xl dm-card dm-card-hover border border-[#19BDF2]/25 hover:border-[#19BDF2]/75 text-left flex items-center gap-3 cursor-pointer transition-all"
          >
            <Radio className="h-5 w-5 text-[#38BDF8] shrink-0" />
            <div className="min-w-0">
              <p className="font-display font-bold text-sm text-white truncate">Live Channel</p>
              <p className="text-[11px] text-[#C0C7C4] truncate">
                {channels.length > 0 ? `${channels.length} live stream${channels.length === 1 ? '' : 's'}` : 'DASTAAN M+ LIVE'}
              </p>
            </div>
          </button>
        </nav>

        {/* Latest Episodes appears ONLY underneath Dramas inside Chart / Boom Section */}
        {homeLatestOnAirEpisodes.length > 0 && (
          <div className="space-y-3 rounded-3xl bg-[#071529]/55 border border-[#19BDF2]/20 p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Tv className="h-4 w-4 text-[#19BDF2]" />
                <h3 className="font-display text-base font-bold text-[#DCEBFA]">
                  Dramas · Latest Episodes
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('all_episodes')}
                className="text-xs font-semibold text-[#19BDF2] hover:text-white transition-colors cursor-pointer"
              >
                {t.actions.seeAll}
              </button>
            </div>
            <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
              {homeLatestOnAirEpisodes.map((ep) => {
                const parent = contentById.get(ep.contentId);
                if (!parent) return null;
                const thumb = ep.thumbnailUrl || ep.dramaPosterUrl || parent.posterUrl;
                return (
                  <div
                    key={ep.id}
                    role="button"
                    tabIndex={0}
                    data-tv-focusable="true"
                    onClick={() => onPlayEpisode(ep, parent)}
                    className="group w-[228px] sm:w-[258px] shrink-0 rounded-2xl dm-card dm-card-hover overflow-hidden cursor-pointer flex flex-col"
                  >
                    <div className="aspect-video bg-[#101F38] relative overflow-hidden">
                      {thumb ? (
                        <img
                          src={buildResponsiveMediaUrl(thumb, 480)}
                          alt={ep.title}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center">
                          <Tv className="h-6 w-6 text-[#19BDF2]/70" />
                        </div>
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071426]/75 via-transparent to-transparent pointer-events-none" />
                      <span className="absolute bottom-2.5 right-2.5 h-8 w-8 rounded-full dm-pill-cta flex items-center justify-center">
                        <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                      </span>
                    </div>
                    <div className="p-3 space-y-0.5">
                      <p className="text-[11px] font-semibold text-[#19BDF2] truncate tabular-nums">
                        {ep.channelOrStudio ? `${ep.channelOrStudio} · ` : ''}Ep {ep.episodeNumber}
                      </p>
                      <p className="font-display font-bold text-sm text-[#DCEBFA] line-clamp-1 group-hover:text-[#19BDF2] transition-colors">
                        {ep.dramaTitle || parent.title}
                      </p>
                      <p className="text-[11px] text-[#8295AD] line-clamp-1">{ep.title}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Live TV & Channels Strip (includes permanent DASTAAN M+ LIVE channel) */}
      {channels.length > 0 && (
        <SectionRow
          title={t.nav.liveChannels}
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('live_channels')}
        >
          <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {channels.slice(0, 12).map((ch) => {
              const isOwnChannel = ch.id === 'ch_dastaan_live';
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onPlayChannel(ch)}
                  className={`shrink-0 w-[200px] sm:w-[220px] p-3.5 rounded-2xl dm-card dm-card-hover text-left flex items-center gap-3 cursor-pointer ${
                    isOwnChannel ? 'border border-[#19BDF2]/55 bg-[#0A203D]/80' : ''
                  }`}
                >
                  <div className="relative shrink-0">
                    {isOwnChannel && ch.logoUrl ? (
                      <img
                        src={ch.logoUrl}
                        alt={ch.name}
                        className="h-9 w-9 rounded-xl object-contain bg-[#061224] p-1 border border-[#19BDF2]/35"
                      />
                    ) : (
                      <Radio className="h-5 w-5 text-[#38BDF8]" />
                    )}
                    {ch.isLive && (
                      <span className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-[#071426] animate-pulse" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{ch.name}</p>
                    <p className="text-[11px] text-[#8295AD] truncate">
                      {ch.isLive ? 'LIVE Broadcast' : ch.category}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </SectionRow>
      )}

      {/* Top 10 Suggested Dramas (placed below Chart / Boom so 1–12 homepage order remains exact) */}
      {top10Suggested.length > 0 && (
        <SectionRow
          title="Top 10 Suggested Dramas"
          seeAllLabel={t.actions.seeAll}
          onSeeAll={() => onNavigate('dramas')}
        >
          <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
            {top10Suggested.slice(0, 10).map((item, idx) => (
              <div key={item.id} className="w-[148px] sm:w-[168px] lg:w-[186px] shrink-0 relative">
                <span className="absolute top-2 left-2 z-10 h-6 min-w-[24px] px-1.5 rounded-md bg-[#04101F]/90 border border-[#19BDF2]/70 text-[#19BDF2] text-[11px] font-display font-bold inline-flex items-center justify-center shadow">
                  #{idx + 1}
                </span>
                <ContentCard
                  item={item}
                  t={t}
                  isSaved={savedIds.has(item.id)}
                  onPlay={onPlayContent}
                  onDetails={onDetails}
                  onToggleSave={onToggleSave}
                />
              </div>
            ))}
          </div>
        </SectionRow>
      )}

      {!hasAnyCatalog && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('dramas')}
            className="p-5 rounded-2xl dm-card dm-card-hover text-left space-y-2 cursor-pointer"
          >
            <Tv className="h-5 w-5 text-[#38BDF8]" />
            <p className="font-display font-bold text-white">{t.nav.dramas}</p>
            <p className="text-xs text-[#C0C7C4]">Browse verified drama series</p>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('movies')}
            className="p-5 rounded-2xl dm-card dm-card-hover text-left space-y-2 cursor-pointer"
          >
            <Film className="h-5 w-5 text-[#38BDF8]" />
            <p className="font-display font-bold text-white">{t.nav.movies}</p>
            <p className="text-xs text-[#C0C7C4]">Explore verified feature films</p>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('live_channels')}
            className="p-5 rounded-2xl dm-card dm-card-hover text-left space-y-2 cursor-pointer"
          >
            <Radio className="h-5 w-5 text-[#38BDF8]" />
            <p className="font-display font-bold text-white">{t.nav.liveChannels}</p>
            <p className="text-xs text-[#C0C7C4]">Watch authorized TV broadcasts</p>
          </button>
        </div>
      )}
    </div>
  );
};

interface DirectoryPerson {
  actorId?: string;
  name: string;
  slug: string;
  roles: string[];
  photoUrl?: string;
  bio?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageRights?: string;
  creditsCount: number;
  creditIds: string[];
  rank?: number;
  isPinnedRank1?: boolean;
}

function getPersonInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const CAST_LETTERS = ['ALL', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''), '#'];

const CastAvatarCircle: React.FC<{
  name: string;
  photoUrl?: string;
  sizeClass?: string;
}> = ({ name, photoUrl, sizeClass = 'h-20 w-20 sm:h-24 sm:w-24' }) => {
  const [imgStage, setImgStage] = useState<ImageLoadStage>('direct');
  useEffect(() => {
    setImgStage('direct');
  }, [photoUrl]);
  const src = getCastImageSrc(photoUrl, imgStage);

  if (!src || imgStage === 'failed') {
    return (
      <div
        className={`${sizeClass} rounded-full bg-gradient-to-br from-[#0F2442] to-[#0A182D] border border-sky-400/25 flex items-center justify-center text-sky-200 font-display font-bold text-lg sm:text-xl shadow-md`}
        aria-hidden="true"
      >
        {getPersonInitials(name)}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setImgStage((prev) => getNextImageLoadStage(photoUrl, prev))}
      className={`${sizeClass} rounded-full object-cover object-top border border-white/15 bg-[#0A1628] shadow-md`}
    />
  );
};

const HomeCastRow: React.FC<{
  onDetails: (item: MediaContent) => void;
}> = ({ onDetails }) => {
  const [allCast, setAllCast] = useState<DirectoryPerson[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLetter, setSelectedLetter] = useState('ALL');
  const [showFilters, setShowFilters] = useState(false);
  const [activeProfile, setActiveProfile] = useState<{
    person: DirectoryPerson;
    credits: MediaContent[];
    relatedActors: DirectoryPerson[];
  } | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch('/api/people');
        const json = await safeParseJson<{ ok?: boolean; items?: DirectoryPerson[] }>(res);
        if (!cancelled && json.ok && Array.isArray(json.data?.items)) {
          setAllCast(json.data.items);
        }
      } catch {
        // Hide gracefully when unavailable
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredCast = useMemo(() => {
    let list = allCast;
    if (selectedLetter !== 'ALL') {
      if (selectedLetter === '#') {
        list = list.filter((p) => !/^[A-Z]/i.test(p.name));
      } else {
        list = list.filter((p) => p.name.toUpperCase().startsWith(selectedLetter));
      }
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => p.name.toLowerCase().includes(q));
    }
    return list;
  }, [allCast, searchQuery, selectedLetter]);

  const availableLetters = useMemo(() => {
    const set = new Set<string>(['ALL']);
    for (const p of allCast) {
      const ch = p.name.trim().charAt(0).toUpperCase();
      if (/^[A-Z]$/.test(ch)) set.add(ch);
      else if (ch) set.add('#');
    }
    return set;
  }, [allCast]);

  const openPerson = async (person: ProfilePerson) => {
    setProfileLoading(true);
    setActiveProfile({
      person: person as DirectoryPerson,
      credits: [],
      relatedActors: [],
    });
    try {
      const res = await apiFetch(`/api/people/${encodeURIComponent(person.name)}`);
      const json = await safeParseJson<{
        ok?: boolean;
        person?: DirectoryPerson;
        credits?: MediaContent[];
        relatedActors?: DirectoryPerson[];
      }>(res);
      if (json.ok && json.data?.person) {
        setActiveProfile({
          person: json.data.person,
          credits: json.data.credits || [],
          relatedActors: json.data.relatedActors || [],
        });
      }
    } catch {
      // Keep basic header if network fails
    } finally {
      setProfileLoading(false);
    }
  };

  if (allCast.length === 0) return null;

  return (
    <>
      <section className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Users className="h-5 w-5 text-[#38BDF8] shrink-0" />
            <span>Cast</span>
          </h2>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#8295AD] tabular-nums shrink-0">
              {filteredCast.length} {filteredCast.length === 1 ? 'actor' : 'actors'}
            </span>
            <button
              type="button"
              onClick={() => setShowFilters((v) => !v)}
              className="dm-row-btn min-h-[34px] px-3 rounded-full text-xs font-semibold text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 text-[#38BDF8]" />
              <span>{showFilters ? 'Hide Filter' : 'Search & A–Z'}</span>
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="space-y-2.5 p-3.5 rounded-2xl bg-[#071426]/80 border border-white/10">
            <div className="relative max-w-md">
              <Search className="h-4 w-4 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search actor or actress by name..."
                className="dm-input w-full h-10 pl-9 pr-8 rounded-xl text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear cast search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8295AD] hover:text-white cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              {CAST_LETTERS.filter((l) => availableLetters.has(l)).map((letter) => {
                const active = selectedLetter === letter;
                return (
                  <button
                    key={letter}
                    type="button"
                    onClick={() => setSelectedLetter(letter)}
                    className={`min-w-[30px] h-7 px-2 rounded-lg text-[11px] font-semibold shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#19BDF2] text-[#04101F]'
                        : 'bg-white/5 text-[#8295AD] hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {letter}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {filteredCast.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#8295AD]">
            No cast members match your filter.
          </p>
        ) : (
          <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar -mx-1 px-1">
            {filteredCast.slice(0, 60).map((person, idx) => {
              const displayRank = (person as { rank?: number }).rank ?? idx + 1;
              return (
                <button
                  key={person.slug || person.name}
                  type="button"
                  onClick={() => void openPerson(person)}
                  className="group shrink-0 w-24 sm:w-28 flex flex-col items-center gap-2 text-center cursor-pointer"
                >
                  <div className="relative rounded-full p-0.5 transition-transform duration-200 group-hover:scale-105 group-hover:ring-2 group-hover:ring-[#19BDF2]/70">
                    <CastAvatarCircle name={person.name} photoUrl={person.photoUrl} />
                    {selectedLetter === 'ALL' && !searchQuery.trim() && displayRank <= 10 && (
                      <span
                        className={`absolute -bottom-0.5 -right-0.5 h-5 min-w-[20px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center border tabular-nums ${
                          displayRank === 1
                            ? 'bg-[#19BDF2] border-white text-[#04101F]'
                            : 'bg-[#071426] border-[#19BDF2]/60 text-[#DCEBFA]'
                        }`}
                      >
                        #{displayRank}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 w-full space-y-0.5">
                    <p className="text-xs font-semibold text-white group-hover:text-[#38BDF8] truncate transition-colors">
                      {person.name}
                    </p>
                    <p className="text-[10px] text-[#8295AD] truncate tabular-nums">
                      {person.creditsCount} {person.creditsCount === 1 ? 'project' : 'projects'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <ActorProfileModal
        person={activeProfile?.person || null}
        credits={activeProfile?.credits || []}
        relatedActors={activeProfile?.relatedActors || []}
        loading={profileLoading}
        onClose={() => setActiveProfile(null)}
        onSelectProject={onDetails}
        onSelectPerson={(rel) => void openPerson(rel)}
      />
    </>
  );
};

function SectionRow({
  title,
  seeAllLabel,
  onSeeAll,
  children,
}: {
  title: string;
  seeAllLabel?: string;
  onSeeAll?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="font-display text-lg sm:text-xl font-bold text-white truncate">
          {title}
        </h2>
        {onSeeAll && seeAllLabel && (
          <button
            type="button"
            onClick={onSeeAll}
            className="text-xs font-semibold text-[#38BDF8] hover:text-white inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{seeAllLabel}</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        )}
      </div>
      {children}
    </section>
  );
}

function DramaPlaylistsSection({
  title,
  dramas,
  episodes,
  history,
  t,
  maxDramas,
  onPlayEpisode,
  onDetails,
  onSeeAll,
}: {
  title: string;
  dramas: MediaContent[];
  episodes: Episode[];
  history: WatchHistoryItem[];
  t: Translations;
  maxDramas?: number;
  onPlayEpisode: (ep: Episode, parent: MediaContent, resumeSec?: number) => void;
  onDetails: (item: MediaContent) => void;
  onSeeAll?: () => void;
}) {
  const playlists = useMemo(() => {
    const grouped = dramas
      .map((drama) => {
        const dramaEps = episodes
          .filter((ep) => ep.contentId === drama.id)
          .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
        return { drama, episodes: dramaEps };
      })
      .filter((entry) => entry.episodes.length > 0);
    return typeof maxDramas === 'number' ? grouped.slice(0, maxDramas) : grouped;
  }, [dramas, episodes, maxDramas]);

  const [expandedById, setExpandedById] = useState<Record<string, boolean>>({});

  if (playlists.length === 0) return null;

  return (
    <SectionRow
      title={title}
      seeAllLabel={onSeeAll ? t.actions.seeAll : undefined}
      onSeeAll={onSeeAll}
    >
      <div className="space-y-4">
        {playlists.map(({ drama, episodes: dramaEps }, idx) => {
          const isExpanded = expandedById[drama.id] ?? idx === 0;
          const visibleEps = dramaEps.slice(0, 12);
          return (
            <div key={drama.id} className="rounded-3xl dm-card overflow-hidden">
              <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10">
                <div
                  onClick={() => onDetails(drama)}
                  className="flex items-center gap-3.5 min-w-0 cursor-pointer group"
                >
                  <div className="w-14 sm:w-16 rounded-xl overflow-hidden border border-white/15 shrink-0">
                    <StandardPoster
                      posterUrl={drama.posterUrl}
                      originalPosterUrl={drama.posterOriginalUrl}
                      title={drama.title}
                      widthHint={320}
                    />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-[#38BDF8] font-bold uppercase tracking-wider">
                        {t.statuses[drama.releaseStatus] || t.statuses.on_air}
                      </span>
                      {drama.channelOrStudio && (
                        <>
                          <span aria-hidden="true" className="text-[#C0C7C4]">·</span>
                          <span className="text-[#C0C7C4] font-medium">{drama.channelOrStudio}</span>
                        </>
                      )}
                      {drama.releaseStatus === 'on_air' && drama.broadcastSchedule && (
                        <>
                          <span aria-hidden="true" className="text-[#C0C7C4]">·</span>
                          <span className="text-[#38BDF8] font-medium inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            <span>{drama.broadcastSchedule}</span>
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="font-display font-bold text-base sm:text-lg text-white truncate group-hover:text-[#38BDF8] transition-colors">
                      {drama.titleConfirmed ? drama.title : t.labels.comingSoonTitle}
                    </h3>
                    <p className="text-xs text-[#C0C7C4] inline-flex items-center gap-1.5">
                      <ListVideo className="h-3.5 w-3.5 text-[#0EA5E9]" />
                      <span className="tabular-nums">{dramaEps.length} Ordered Episodes</span>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onDetails(drama)}
                    className="min-h-[38px] px-4 rounded-full dm-row-btn text-xs font-semibold text-white cursor-pointer"
                  >
                    Open Drama
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedById((prev) => ({
                        ...prev,
                        [drama.id]: !isExpanded,
                      }))
                    }
                    className="min-h-[38px] px-4 rounded-full border border-[#0EA5E9]/45 bg-[#0EA5E9]/15 text-xs font-semibold text-[#38BDF8] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>{isExpanded ? 'Hide Episodes' : `Show Episodes (${dramaEps.length})`}</span>
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="p-4 sm:p-5 space-y-3 bg-[#060D1A]/35">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {visibleEps.map((ep) => {
                      const epProg = history.find((h) => h.episodeId === ep.id && !h.completed);
                      const epPct =
                        epProg && epProg.durationSeconds > 0
                          ? Math.round((epProg.progressSeconds / epProg.durationSeconds) * 100)
                          : 0;
                      const thumbSrc = ep.thumbnailUrl || drama.backdropUrl || drama.posterUrl;
                      return (
                        <button
                          key={ep.id}
                          type="button"
                          onClick={() => onPlayEpisode(ep, drama, epProg?.progressSeconds)}
                          className="group flex items-center gap-3 p-2.5 rounded-2xl bg-[#0B172E] border border-white/10 hover:border-[#0EA5E9]/70 text-left transition-all cursor-pointer"
                        >
                          <div className="relative w-24 aspect-video rounded-xl bg-[#060D1A] overflow-hidden shrink-0 border border-white/10">
                            {thumbSrc ? (
                              <img
                                src={thumbSrc}
                                alt={ep.title}
                                loading="lazy"
                                decoding="async"
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-contain"
                              />
                            ) : (
                              <div className="h-full w-full flex items-center justify-center">
                                <Tv className="h-4 w-4 text-[#38BDF8]" />
                              </div>
                            )}
                            {epPct > 0 && (
                              <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                                <div
                                  className="h-full bg-[#0EA5E9]"
                                  style={{ width: `${epPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="text-[11px] font-bold text-[#38BDF8] tabular-nums">
                              S{ep.seasonNumber} · E{ep.episodeNumber}
                            </p>
                            <p className="text-xs font-semibold text-white truncate group-hover:text-[#38BDF8] transition-colors">
                              {ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle}
                            </p>
                            {ep.durationConfirmed && ep.durationMinutes ? (
                              <p className="text-[10px] text-[#C0C7C4] tabular-nums">
                                {ep.durationMinutes} min
                              </p>
                            ) : null}
                          </div>
                          <span className="h-8 w-8 rounded-full dm-pill-cta flex items-center justify-center shrink-0">
                            <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {dramaEps.length > visibleEps.length && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => onDetails(drama)}
                        className="text-xs font-semibold text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        View all {dramaEps.length} episodes in series page →
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SectionRow>
  );
}

interface ListingScreenProps {
  type: 'drama' | 'movie';
  t: Translations;
  content: MediaContent[];
  episodes?: Episode[];
  history?: WatchHistoryItem[];
  watchlist: WatchlistItem[];
  onPlay: (item: MediaContent) => void;
  onPlayEpisode?: (ep: Episode, parent: MediaContent, resumeSec?: number) => void;
  onDetails: (item: MediaContent) => void;
  onToggleSave: (item: MediaContent) => void;
}

export const ListingScreen: React.FC<ListingScreenProps> = ({
  type,
  t,
  content,
  episodes = [],
  history = [],
  watchlist,
  onPlay,
  onPlayEpisode,
  onDetails,
  onToggleSave,
}) => {
  const [selectedGenre, setSelectedGenre] = useState<string>('all');
  const savedSet = useMemo(() => new Set(watchlist.map((w) => w.contentId)), [watchlist]);

  const items = useMemo(() => content.filter((c) => c.type === type), [content, type]);
  const genres = useMemo(() => {
    const s = new Set<string>();
    items.forEach((i) => i.genres.forEach((g) => s.add(g)));
    return Array.from(s);
  }, [items]);

  const topTen = useMemo(() => {
    const sorted = [...items].sort((a, b) => {
      const va = a.viewCount || 0;
      const vb = b.viewCount || 0;
      if (vb !== va) return vb - va;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return sorted.slice(0, 10);
  }, [items]);

  const filtered = useMemo(
    () =>
      selectedGenre === 'all'
        ? items
        : items.filter((i) => i.genres.includes(selectedGenre)),
    [items, selectedGenre]
  );

  return (
    <div className="space-y-8 animate-dm-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          {type === 'drama' ? t.nav.dramas : t.nav.movies}
        </h1>

        {genres.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedGenre('all')}
              className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer transition-all ${
                selectedGenre === 'all'
                  ? 'dm-pill-cta'
                  : 'dm-row-btn text-[#C0C0C0] hover:text-white'
              }`}
            >
              {t.labels.allGenres}
            </button>
            {genres.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setSelectedGenre(g)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap cursor-pointer transition-all ${
                  selectedGenre === g
                    ? 'dm-pill-cta'
                    : 'dm-row-btn text-[#C0C0C0] hover:text-white'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Real Top 10 Most Viewed */}
      {topTen.length > 0 && selectedGenre === 'all' && (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-[#0EA5E9]" />
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">
              Top 10 Most Viewed {type === 'drama' ? t.nav.dramas : t.nav.movies}
            </h2>
          </div>
          <div className="grid grid-flow-col auto-cols-[170px] sm:auto-cols-[190px] gap-3.5 overflow-x-auto no-scrollbar pb-2">
            {topTen.map((item, idx) => {
              const viewsStr = formatViewsLabel(item.viewCount);
              return (
                <div
                  key={`top_${item.id}`}
                  role="button"
                  tabIndex={0}
                  data-tv-focusable="true"
                  onClick={() => onDetails(item)}
                  className="group relative rounded-2xl dm-card dm-card-hover overflow-hidden cursor-pointer flex flex-col"
                >
                  <StandardPoster
                    posterUrl={item.posterUrl}
                    originalPosterUrl={item.posterOriginalUrl}
                    title={item.title}
                    widthHint={480}
                  >
                    <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#060D1A] via-[#060D1A]/75 to-transparent pointer-events-none" />
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-[#060D1A]/85 border border-[#0EA5E9]/60 font-mono font-bold text-xs text-[#38BDF8] tabular-nums">
                      #{idx + 1}
                    </span>
                    <div className="absolute inset-x-0 bottom-0 p-3 space-y-0.5">
                      <p className="font-display font-bold text-xs text-white truncate group-hover:text-[#38BDF8]">
                        {item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                      </p>
                      <p className="text-[11px] text-[#C0C7C4] truncate">
                        {item.channelOrStudio}
                        {viewsStr ? ` · ${viewsStr}` : ''}
                      </p>
                    </div>
                  </StandardPoster>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {filtered.length === 0 ? (
        <EmptyCatalogState t={t} icon={type === 'drama' ? 'tv' : 'film'} />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5 sm:gap-4">
            {filtered.map((item) => (
              <ContentCard
                key={item.id}
                item={item}
                t={t}
                isSaved={savedSet.has(item.id)}
                onPlay={onPlay}
                onDetails={onDetails}
                onToggleSave={onToggleSave}
              />
            ))}
          </div>

          {type === 'drama' && onPlayEpisode && episodes.length > 0 && (
            <DramaPlaylistsSection
              title="Drama Playlists & Episodes"
              dramas={filtered}
              episodes={episodes}
              history={history}
              t={t}
              onPlayEpisode={onPlayEpisode}
              onDetails={onDetails}
            />
          )}
        </>
      )}
    </div>
  );
};

interface DetailsScreenProps {
  item: MediaContent;
  t: Translations;
  episodes: Episode[];
  promos: UpcomingPromo[];
  related: MediaContent[];
  history: WatchHistoryItem[];
  isSaved: boolean;
  onBack: () => void;
  onPlayContent: (item: MediaContent) => void;
  onPlayEpisode: (ep: Episode, parent: MediaContent, resumeSec?: number) => void;
  onPlayPromo: (promo: UpcomingPromo) => void;
  onToggleSave: (item: MediaContent) => void;
  onSelectRelated: (item: MediaContent) => void;
}

export const DetailsScreen: React.FC<DetailsScreenProps> = ({
  item,
  t,
  episodes,
  promos,
  related,
  history,
  isSaved,
  onBack,
  onPlayContent,
  onPlayEpisode,
  onPlayPromo,
  onToggleSave,
  onSelectRelated,
}) => {
  const [activeTab, setActiveTab] = useState<'episodes' | 'cast' | 'related' | 'promos'>(
    item.type === 'drama' || item.type === 'ost' ? 'episodes' : 'cast'
  );
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [visibleEpCount, setVisibleEpCount] = useState<number>(30);
  const [castImageStages, setCastImageStages] = useState<Record<number, ImageLoadStage>>({});
  const [activeActor, setActiveActor] = useState<{
    person: ProfilePerson;
    credits: MediaContent[];
    relatedActors: ProfilePerson[];
  } | null>(null);
  const [actorLoading, setActorLoading] = useState(false);

  const openActorByProfile = async (initial: ProfilePerson) => {
    setActiveActor({ person: initial, credits: [], relatedActors: [] });
    setActorLoading(true);
    try {
      const res = await apiFetch(`/api/people/${encodeURIComponent(initial.name)}`);
      const json = await safeParseJson<{
        ok?: boolean;
        person?: ProfilePerson;
        credits?: MediaContent[];
        relatedActors?: ProfilePerson[];
      }>(res);
      if (json.ok && json.data?.person) {
        setActiveActor({
          person: {
            ...initial,
            ...json.data.person,
            photoUrl: json.data.person.photoUrl || initial.photoUrl,
          },
          credits: json.data.credits || [],
          relatedActors: json.data.relatedActors || [],
        });
      }
    } catch {
      // Keep header info visible
    } finally {
      setActorLoading(false);
    }
  };

  const openActorFromDetails = async (member: MediaContent['cast'][number]) => {
    await openActorByProfile({
      actorId: member.actorId,
      name: member.name,
      roles: member.role ? [member.role] : [],
      photoUrl: member.imageUrl,
      bio: member.bio,
      imageSource: member.imageSource,
      imageAttribution: member.imageAttribution,
      imageRights: member.imageRights,
      wikidataId: member.wikidataId,
      imdbId: member.imdbId,
    });
  };

  useEffect(() => {
    setCastImageStages({});
    setActiveActor(null);
    setSelectedSeason(1);
    setVisibleEpCount(30);
    setActiveTab(item.type === 'drama' || item.type === 'ost' ? 'episodes' : 'cast');
  }, [item.id, item.type]);

  const itemEpisodes = useMemo(
    () =>
      episodes
        .filter((e) => e.contentId === item.id)
        .sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber),
    [episodes, item.id]
  );

  const seasons = useMemo(() => {
    const s = Array.from(new Set(itemEpisodes.map((e) => e.seasonNumber))).sort((a, b) => a - b);
    return s.length > 0 ? s : [1];
  }, [itemEpisodes]);

  const seasonEpisodes = useMemo(
    () => itemEpisodes.filter((e) => e.seasonNumber === selectedSeason),
    [itemEpisodes, selectedSeason]
  );

  const itemPromos = useMemo(
    () => promos.filter((p) => p.contentId === item.id),
    [promos, item.id]
  );

  const displayTitle = item.titleConfirmed ? item.title : t.labels.comingSoonTitle;
  const dateDisplay =
    item.releaseDateConfirmed && item.releaseDate
      ? item.releaseDate
      : item.releaseYearConfirmed && item.releaseYear
        ? String(item.releaseYear)
        : t.labels.dateNotAnnounced;

  return (
    <div className="space-y-8 animate-dm-fade-up">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] px-4 rounded-full dm-row-btn text-xs font-semibold text-[#C0C7C4] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4 text-[#38BDF8]" />
        <span>{t.actions.back}</span>
      </button>

      {/* Hero Detail Banner */}
      <div className="relative rounded-3xl overflow-hidden bg-[radial-gradient(ellipse_at_top_right,#173161_0%,#0B172E_55%,#060D1A_100%)] border border-white/10 shadow-[0_0_36px_rgba(14,165,233,0.12)] p-6 sm:p-10">
        {(item.backdropUrl || item.posterUrl) && (
          <img
            src={buildResponsiveMediaUrl(item.backdropUrl || item.posterUrl, 1280)}
            alt={displayTitle}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => {
              const img = e.currentTarget;
              const rawFallback = item.backdropUrl || item.posterUrl;
              if (rawFallback && img.src !== rawFallback && !img.dataset.fallbackApplied) {
                img.dataset.fallbackApplied = '1';
                img.src = rawFallback;
              }
            }}
            className={
              item.backdropUrl && item.backdropUrl !== item.posterUrl
                ? 'absolute inset-0 h-full w-full object-cover object-[50%_18%] opacity-45'
                : 'absolute inset-0 h-full w-full object-contain object-right opacity-30'
            }
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#060D1A] via-[#060D1A]/85 to-[#060D1A]/45" />

        <div className="relative z-10 flex flex-col md:flex-row gap-6 items-start">
          <div className="w-28 sm:w-36 rounded-2xl overflow-hidden border border-white/15 shadow-[0_12px_32px_rgba(0,0,0,0.75)] shrink-0 relative">
            <StandardPoster
              posterUrl={item.posterUrl}
              originalPosterUrl={item.posterOriginalUrl}
              title={displayTitle}
              widthHint={480}
              priority
            />
          </div>

          <div className="flex-1 space-y-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#C0C7C4]">
                <span className="text-[#38BDF8] font-bold uppercase tracking-wider">
                  {item.type === 'movie' && item.releaseStatus === 'finished'
                    ? t.statuses.released
                    : t.statuses[item.releaseStatus] || t.statuses.on_air}
                </span>
                {item.channelOrStudio && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-white">{item.channelOrStudio}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{dateDisplay}</span>
                {item.durationConfirmed && item.durationMinutes && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{item.durationMinutes} min</span>
                  </>
                )}
                {item.broadcastSchedule && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        item.releaseStatus === 'on_air' ? 'text-[#38BDF8]' : 'text-[#9FB4CC]'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        {item.releaseStatus === 'finished'
                          ? item.type === 'movie'
                            ? `Released: ${item.broadcastSchedule}${/pkt/i.test(item.broadcastSchedule) ? '' : ' PKT'}`
                            : `Aired: ${item.broadcastSchedule}${/pkt/i.test(item.broadcastSchedule) ? '' : ' PKT'} (Completed)`
                          : `${item.broadcastSchedule}${/pkt/i.test(item.broadcastSchedule) ? '' : ' PKT'}`}
                      </span>
                    </span>
                  </>
                )}
              </div>

              <h1 className="font-display text-2xl sm:text-4xl font-bold text-white [text-wrap:balance]">
                {displayTitle}
              </h1>
            </div>

            {item.description && (
              <p className="text-sm sm:text-base text-[#C0C0C0] leading-relaxed max-w-2xl">
                {item.description}
              </p>
            )}

            <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#8295AD]">
              {item.singer && (
                <span>
                  <strong className="text-[#DCEBFA]">Singer:</strong> {item.singer}
                </span>
              )}
              {item.linkedDramaTitle && (
                <span>
                  <strong className="text-[#DCEBFA]">Drama:</strong> {item.linkedDramaTitle}
                </span>
              )}
              {item.director && (
                <span>
                  <strong className="text-[#DCEBFA]">{t.labels.director}:</strong> {item.director}
                </span>
              )}
              {item.producer && (
                <span>
                  <strong className="text-[#DCEBFA]">{t.labels.producer}:</strong> {item.producer}
                </span>
              )}
              {item.genres.length > 0 && (
                <span>
                  <strong className="text-[#DCEBFA]">Genres:</strong> {item.genres.join(' · ')}
                </span>
              )}
              {item.audioLanguages.length > 0 && (
                <span>
                  <strong className="text-[#DCEBFA]">{t.labels.audio}:</strong>{' '}
                  {item.audioLanguages.join(', ')}
                </span>
              )}
              {item.subtitleLanguages.length > 0 && (
                <span>
                  <strong className="text-[#DCEBFA]">{t.labels.subtitles}:</strong>{' '}
                  {item.subtitleLanguages.join(', ')}
                </span>
              )}
            </div>

            {(() => {
              const latestProgress = [...history]
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                .find((h) => h.contentId === item.id && !h.completed && h.progressSeconds > 0);
              const resumeEp = latestProgress?.episodeId
                ? itemEpisodes.find((e) => e.id === latestProgress.episodeId)
                : undefined;

              return (
                <div className="flex flex-wrap gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onPlayContent(item)}
                    className="min-h-[46px] px-7 rounded-full dm-pill-cta font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>
                      {resumeEp
                        ? `${t.actions.resume} · S${resumeEp.seasonNumber} E${resumeEp.episodeNumber}`
                        : latestProgress
                          ? t.actions.resume
                          : t.actions.watchNow}
                    </span>
                  </button>

                  {!isSaved && (
                    <button
                      type="button"
                      onClick={() => onToggleSave(item)}
                      className="min-h-[46px] px-6 rounded-full border dm-row-btn text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      <Bookmark className="h-4 w-4 text-[#0EA5E9]" />
                      <span>{t.actions.saveForLater}</span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Liquid Glass Segmented Tab Dock */}
      <div className="inline-flex max-w-full items-center gap-1.5 p-1.5 rounded-2xl dm-glass-dock overflow-x-auto no-scrollbar">
        {(item.type === 'drama' || item.type === 'ost') && (
          <button
            type="button"
            onClick={() => setActiveTab('episodes')}
            className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'episodes'
                ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
                : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
            }`}
          >
            {item.type === 'ost' ? 'Tracks' : t.actions.episodes} ({itemEpisodes.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('cast')}
          className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'cast'
              ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
              : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
          }`}
        >
          {t.actions.cast} ({item.cast.length})
        </button>
        {item.type === 'drama' && (
          <button
            type="button"
            onClick={() => setActiveTab('promos')}
            className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
              activeTab === 'promos'
                ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
              : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
            }`}
          >
            {t.actions.promosTab} ({itemPromos.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('related')}
          className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap cursor-pointer transition-all ${
            activeTab === 'related'
              ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
              : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
          }`}
        >
          {t.actions.related}
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'episodes' && (item.type === 'drama' || item.type === 'ost') && (
        <div className="space-y-4">
          {seasons.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {seasons.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setSelectedSeason(s);
                    setVisibleEpCount(30);
                  }}
                  className={`min-h-[38px] px-4 rounded-full text-xs font-semibold cursor-pointer ${
                    selectedSeason === s
                      ? 'dm-pill-cta'
                      : 'dm-row-btn text-[#C0C0C0] hover:text-white'
                  }`}
                >
                  Season {s}
                </button>
              ))}
            </div>
          )}

          {seasonEpisodes.length === 0 ? (
            <p className="text-sm text-[#C0C0C0] py-6">
              {item.type === 'ost'
                ? 'Play directly using Watch Now above.'
                : `No verified episodes published for Season ${selectedSeason} yet.`}
            </p>
          ) : (
            <div className="space-y-3">
              {seasonEpisodes.map((ep) => {
                const epProg = history.find((h) => h.episodeId === ep.id && !h.completed);
                const epPct =
                  epProg && epProg.durationSeconds > 0
                    ? Math.round((epProg.progressSeconds / epProg.durationSeconds) * 100)
                    : 0;
                return (
                  <div
                    key={ep.id}
                    role="button"
                    tabIndex={0}
                    data-tv-focusable="true"
                    onClick={() => onPlayEpisode(ep, item, epProg?.progressSeconds)}
                    className="flex items-center justify-between gap-4 p-3.5 rounded-2xl dm-card dm-card-hover cursor-pointer"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="relative h-16 w-28 rounded-xl bg-[#101F38] overflow-hidden shrink-0 border border-white/10">
                        {(ep.thumbnailUrl || item.backdropUrl || item.posterUrl) && (
                          <img
                            src={ep.thumbnailUrl || item.backdropUrl || item.posterUrl}
                            alt={ep.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-contain"
                          />
                        )}
                        {epPct > 0 && (
                          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                            <div
                              className="h-full bg-[#19BDF2]"
                              style={{ width: `${epPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs text-[#19BDF2] font-semibold tabular-nums">
                          {item.type === 'ost'
                            ? `Track ${ep.episodeNumber}`
                            : ep.episodeNumberConfirmed
                              ? `Episode ${ep.episodeNumber}`
                              : 'Upcoming Episode'}
                          {ep.singer ? ` · ${ep.singer}` : ''}
                          {ep.linkedDramaTitle ? ` · ${ep.linkedDramaTitle}` : ''}
                          {ep.durationConfirmed && ep.durationMinutes
                            ? ` · ${ep.durationMinutes} min`
                            : ''}
                          {ep.releaseDateConfirmed && ep.releaseDate ? ` · ${ep.releaseDate}` : ''}
                        </p>
                        <h3 className="font-display font-bold text-sm sm:text-base text-[#DCEBFA] truncate">
                          {ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle}
                        </h3>
                        {ep.description && (
                          <p className="text-xs text-[#8295AD] line-clamp-1">{ep.description}</p>
                        )}
                      </div>
                    </div>
                    <span className="h-10 w-10 rounded-full dm-pill-cta flex items-center justify-center shrink-0">
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'cast' && (
        <div className="space-y-4">
          {(item.director || item.producer) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {item.director && (
                <div className="p-3.5 rounded-2xl dm-card">
                  <p className="text-[11px] uppercase tracking-wide text-[#38BDF8] font-semibold">
                    {t.labels.director}
                  </p>
                  <p className="text-sm font-bold text-white mt-0.5">{item.director}</p>
                </div>
              )}
              {item.producer && (
                <div className="p-3.5 rounded-2xl dm-card">
                  <p className="text-[11px] uppercase tracking-wide text-[#38BDF8] font-semibold">
                    {t.labels.producer}
                  </p>
                  <p className="text-sm font-bold text-white mt-0.5">{item.producer}</p>
                </div>
              )}
            </div>
          )}
          {item.cast.length === 0 ? (
            <p className="text-sm text-[#C0C7C4] py-4">
              Verified cast information is unavailable for this title yet.
            </p>
          ) : (
            <div className="flex gap-3.5 overflow-x-auto no-scrollbar pb-2 md:grid md:grid-cols-4 lg:grid-cols-5 md:overflow-visible">
              {item.cast.map((member, idx) => {
                const imgStage = castImageStages[idx];
                const resolvedSrc = getCastImageSrc(member.imageUrl, imgStage);
                const initials = member.name
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((s) => s[0])
                  .join('')
                  .toUpperCase();
                return (
                  <button
                    key={`${member.name}_${idx}`}
                    type="button"
                    onClick={() => void openActorFromDetails(member)}
                    className="group min-w-[190px] md:min-w-0 flex items-center gap-3 p-3 rounded-2xl dm-card hover:border-[#19BDF2]/60 shrink-0 text-left cursor-pointer transition-colors"
                  >
                    <div className="h-14 w-14 rounded-xl bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 group-hover:border-[#19BDF2] overflow-hidden flex items-center justify-center shrink-0 transition-colors">
                      {resolvedSrc ? (
                        <img
                          src={resolvedSrc}
                          alt={member.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setCastImageStages((prev) => ({
                              ...prev,
                              [idx]: getNextImageLoadStage(member.imageUrl, prev[idx]),
                            }))
                          }
                          className="h-full w-full object-cover object-top"
                        />
                      ) : initials ? (
                        <span className="text-xs font-bold text-[#38BDF8]">{initials}</span>
                      ) : (
                        <Users className="h-5 w-5 text-[#38BDF8]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white group-hover:text-[#38BDF8] truncate transition-colors">
                        {member.name}
                      </p>
                      {member.role && (
                        <p className="text-xs text-[#C0C7C4] truncate">{member.role}</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          <ActorProfileModal
            person={activeActor?.person || null}
            credits={activeActor?.credits || []}
            relatedActors={activeActor?.relatedActors || []}
            loading={actorLoading}
            onClose={() => setActiveActor(null)}
            onSelectProject={onSelectRelated}
            onSelectPerson={(rel) => void openActorByProfile(rel)}
          />
        </div>
      )}

      {activeTab === 'promos' && (
        <div>
          {itemPromos.length === 0 ? (
            <p className="text-sm text-[#C0C7C4] py-4">
              No verified upcoming episode promos scheduled for this drama.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {itemPromos.map((p) => (
                <div
                  key={p.id}
                  onClick={() => onPlayPromo(p)}
                  className="p-4 rounded-2xl dm-card dm-card-hover space-y-2 cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs text-[#38BDF8] font-semibold">
                    <span>
                      {p.episodeNumberConfirmed && p.episodeNumber
                        ? `Episode ${p.episodeNumber} Promo`
                        : 'Upcoming Episode Promo'}
                    </span>
                    <span className="tabular-nums">
                      {p.releaseDateConfirmed && p.releaseDate
                        ? p.releaseDate
                        : t.labels.comingSoonTitle}
                    </span>
                  </div>
                  <h3 className="font-display font-bold text-white">{p.title}</h3>
                  {p.linkedEpisodeId && (
                    <p className="text-xs text-[#38BDF8]">
                      Episode Released — Click to watch full episode
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'related' && (
        <div>
          {related.length === 0 ? (
            <p className="text-sm text-[#C0C7C4] py-4">No related verified titles yet.</p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {related.map((rel) => (
                <ContentCard
                  key={rel.id}
                  item={rel}
                  t={t}
                  isSaved={false}
                  onPlay={onPlayContent}
                  onDetails={onSelectRelated}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ComingSoonScreen: React.FC<{
  t: Translations;
  content: MediaContent[];
  onDetails: (item: MediaContent) => void;
  onPlayTeaser: (item: MediaContent) => void;
}> = ({ t, content, onDetails, onPlayTeaser }) => {
  const upcoming = useMemo(
    () =>
      content.filter(
        (c) =>
          c.releaseStatus === 'coming_soon' ||
          c.releaseStatus === 'upcoming' ||
          c.releaseStatus === 'releasing_today' ||
          c.releaseStatus === 'delayed'
      ),
    [content]
  );

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          {t.sections.comingSoon}
        </h1>
        <p className="text-sm text-[#C0C7C4]">
          Confirmed release dates and official announcements only. Unannounced dates display honestly.
        </p>
      </div>

      {upcoming.length === 0 ? (
        <EmptyCatalogState
          t={t}
          icon="calendar"
          title="No Verified Upcoming Releases"
          description="Upcoming dramas, movies, and official release announcements will appear here once confirmed and approved."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {upcoming.map((item) => {
            const countdown =
              item.releaseDateConfirmed && item.releaseDate
                ? getCountdownText(item.releaseDate)
                : null;
            return (
              <div
                key={item.id}
                className="rounded-3xl dm-card dm-card-hover overflow-hidden flex flex-col"
              >
                <div className="aspect-video bg-[#0B172E] relative overflow-hidden">
                  {(item.backdropUrl || item.posterUrl) && (
                    <img
                      src={item.backdropUrl || item.posterUrl}
                      alt={item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain"
                    />
                  )}
                </div>
                <div className="p-5 space-y-3 flex-1 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#38BDF8] font-bold">
                        {t.statuses[item.releaseStatus]}
                      </span>
                      <span className="text-[#C0C7C4] tabular-nums">
                        {item.releaseDateConfirmed && item.releaseDate
                          ? item.releaseDate
                          : t.labels.dateNotAnnounced}
                      </span>
                    </div>

                    <h2 className="font-display text-lg font-bold text-white">
                      {item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                    </h2>

                    {countdown && (
                      <div className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-[#38BDF8]">
                        <Clock className="h-3.5 w-3.5" />
                        <span>Releases in {countdown}</span>
                      </div>
                    )}

                    {item.description && (
                      <p className="text-xs text-[#C0C7C4] line-clamp-3 leading-relaxed">
                        {item.description}
                      </p>
                    )}
                  </div>

                  <div className="flex gap-2.5 pt-2">
                    {item.teaserSource?.url && (
                      <button
                        type="button"
                        onClick={() => onPlayTeaser(item)}
                        className="flex-1 min-h-[40px] rounded-full dm-pill-cta font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Watch Teaser</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDetails(item)}
                      className="flex-1 min-h-[40px] rounded-full dm-row-btn text-white text-xs font-semibold cursor-pointer"
                    >
                      {t.actions.details}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const UpcomingPromosScreen: React.FC<{
  t: Translations;
  promos: UpcomingPromo[];
  content?: MediaContent[];
  onPlayPromo: (promo: UpcomingPromo) => void;
  onDetails?: (item: MediaContent) => void;
}> = ({ t, promos, content = [], onPlayPromo, onDetails }) => {
  const [selectedCategory, setSelectedCategory] = useState<
    'all' | 'upcoming_drama' | 'upcoming_episode'
  >('all');
  const [selectedChannel, setSelectedChannel] = useState<string>('all');

  const classifyPromo = (p: UpcomingPromo): 'upcoming_drama' | 'upcoming_episode' => {
    if (p.promoCategory === 'upcoming_drama' || p.promoCategory === 'upcoming_episode') {
      return p.promoCategory;
    }
    if (
      !p.episodeNumber &&
      /(new\s+drama|coming\s+soon|teaser|first\s+look|trailer)/i.test(p.title)
    ) {
      return 'upcoming_drama';
    }
    return 'upcoming_episode';
  };

  const recentPromos = useMemo(() => {
    return [...promos].sort((a, b) =>
      (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || '')
    );
  }, [promos]);

  const channelsList = useMemo(() => {
    const set = new Set<string>();
    for (const p of recentPromos) {
      if (p.channelName?.trim()) set.add(p.channelName.trim());
    }
    return Array.from(set);
  }, [recentPromos]);

  const categoryCounts = useMemo(() => {
    let dramas = 0;
    let episodesCount = 0;
    for (const p of recentPromos) {
      if (classifyPromo(p) === 'upcoming_drama') dramas += 1;
      else episodesCount += 1;
    }
    return { dramas, episodes: episodesCount };
  }, [recentPromos]);

  const visiblePromos = useMemo(
    () =>
      recentPromos.filter((p) => {
        if (selectedCategory !== 'all' && classifyPromo(p) !== selectedCategory) {
          return false;
        }
        if (selectedChannel !== 'all' && (p.channelName || '').trim() !== selectedChannel) {
          return false;
        }
        return true;
      }),
    [recentPromos, selectedCategory, selectedChannel]
  );

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {t.sections.upcomingPromos}
            </h1>
            <p className="text-sm text-[#C0C7C4]">
              Verified latest teasers, upcoming drama launches, and next-episode promos. Once released, promos link straight to the full episode.
            </p>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'all'
                  ? 'dm-pill-cta'
                  : 'dm-row-btn text-[#C0C7C4] hover:text-white'
              }`}
            >
              {t.labels.allPromos} ({recentPromos.length})
            </button>
            <button
              type="button"
              onClick={() => setSelectedCategory('upcoming_drama')}
              className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'upcoming_drama'
                  ? 'dm-pill-cta'
                  : 'dm-row-btn text-[#C0C7C4] hover:text-white'
              }`}
            >
              {t.labels.upcomingDramaPromos} ({categoryCounts.dramas})
            </button>
            <button
              type="button"
              onClick={() => setSelectedCategory('upcoming_episode')}
              className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === 'upcoming_episode'
                  ? 'dm-pill-cta'
                  : 'dm-row-btn text-[#C0C7C4] hover:text-white'
              }`}
            >
              {t.labels.upcomingEpisodePromos} ({categoryCounts.episodes})
            </button>
          </div>
        </div>

        {channelsList.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedChannel('all')}
              className={`min-h-[36px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                selectedChannel === 'all' ? 'dm-pill-cta' : 'dm-row-btn text-[#C0C7C4] hover:text-white'
              }`}
            >
              All Channels
            </button>
            {channelsList.map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setSelectedChannel(ch)}
                className={`min-h-[36px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedChannel === ch ? 'dm-pill-cta' : 'dm-row-btn text-[#C0C7C4] hover:text-white'
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
        )}
      </div>

      {visiblePromos.length === 0 ? (
        <EmptyCatalogState
          t={t}
          icon="tv"
          title="No Upcoming Promos in This Category"
          description="Verified upcoming drama promos and next-episode promos will appear here automatically."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visiblePromos.map((promo) => {
            const linkedDrama = content.find((c) => c.id === promo.contentId);
            const category = classifyPromo(promo);
            return (
              <div
                key={promo.id}
                role="button"
                tabIndex={0}
                data-tv-focusable="true"
                onClick={() => onPlayPromo(promo)}
                className="rounded-3xl dm-card dm-card-hover overflow-hidden cursor-pointer flex flex-col"
              >
                <div className="aspect-video bg-[#0B172E] relative">
                  {promo.thumbnailUrl ? (
                    <img
                      src={promo.thumbnailUrl}
                      alt={promo.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <div className="h-full w-full flex items-center justify-center">
                      <Sparkles className="h-7 w-7 text-[#38BDF8]/70" />
                    </div>
                  )}
                </div>
                <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#38BDF8] font-semibold truncate">
                        {promo.channelName ? `${promo.channelName} · ` : ''}
                        {promo.dramaTitle}
                        {promo.episodeNumberConfirmed && promo.episodeNumber
                          ? ` · Ep ${promo.episodeNumber}`
                          : ''}
                      </span>
                      <span className="text-[#C0C7C4] tabular-nums shrink-0">
                        {promo.releaseDateConfirmed && promo.releaseDate
                          ? promo.releaseDate
                          : promo.publishedAt
                            ? promo.publishedAt.slice(0, 10)
                            : t.labels.comingSoonTitle}
                      </span>
                    </div>
                    <p className="text-[11px] font-semibold text-[#C0C7C4]">
                      {category === 'upcoming_drama'
                        ? t.labels.upcomingDramaPromos
                        : t.labels.upcomingEpisodePromos}
                    </p>
                    <h2 className="font-display font-bold text-base text-white line-clamp-2">
                      {promo.title}
                    </h2>
                    {promo.description && (
                      <p className="text-xs text-[#C0C7C4] line-clamp-2">{promo.description}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    {promo.linkedEpisodeId ? (
                      <span className="text-xs font-semibold text-[#38BDF8]">
                        Full episode released — Watch now
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-[#C0C7C4] inline-flex items-center gap-1">
                        <Play className="h-3 w-3 text-[#38BDF8]" />
                        <span>Play Promo</span>
                      </span>
                    )}
                    {linkedDrama && onDetails && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDetails(linkedDrama);
                        }}
                        className="text-xs font-semibold text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        Open Drama →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const OstScreen: React.FC<{
  t: Translations;
  content: MediaContent[];
  episodes: Episode[];
  watchlist: WatchlistItem[];
  onPlayContent: (item: MediaContent) => void;
  onPlayEpisode: (ep: Episode, parent: MediaContent) => void;
  onDetails: (item: MediaContent) => void;
  onToggleSave: (item: MediaContent) => void;
}> = ({
  t,
  content,
  episodes,
  watchlist,
  onPlayContent,
  onPlayEpisode,
  onDetails,
  onToggleSave,
}) => {
  const [selectedChannel, setSelectedChannel] = useState<string>('all');
  const [expandedOstId, setExpandedOstId] = useState<string | null>(null);
  const savedSet = useMemo(() => new Set(watchlist.map((w) => w.contentId)), [watchlist]);

  const ostItems = useMemo(() => content.filter((c) => c.type === 'ost'), [content]);

  const normalizeOstChannel = (raw?: string): string => {
    const s = (raw || '').trim();
    if (/geo/i.test(s)) return 'Geo Entertainment';
    if (/green/i.test(s)) return 'Green Entertainment';
    if (/ary/i.test(s)) return 'ARY Digital';
    if (/hum/i.test(s)) return 'HUM TV';
    return s || 'Other Channels';
  };

  const channels = useMemo(() => {
    const core = ['Geo Entertainment', 'Green Entertainment', 'ARY Digital', 'HUM TV'];
    const present = new Set<string>(ostItems.map((o) => normalizeOstChannel(o.channelOrStudio)));
    const ordered = core.filter((c) => present.has(c));
    for (const ch of present) {
      if (!ordered.includes(ch)) ordered.push(ch);
    }
    return ordered;
  }, [ostItems]);

  const filtered = useMemo(
    () =>
      selectedChannel === 'all'
        ? ostItems
        : ostItems.filter((o) => normalizeOstChannel(o.channelOrStudio) === selectedChannel),
    [ostItems, selectedChannel]
  );

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
            {t.sections.ostSection}
          </h1>
          <p className="text-sm text-[#C0C7C4]">
            Complete channel-based OST library organized by Geo Entertainment, Green Entertainment, ARY Digital, and HUM TV.
          </p>
        </div>

        {channels.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => setSelectedChannel('all')}
              className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                selectedChannel === 'all' ? 'dm-pill-cta' : 'dm-row-btn text-[#C0C7C4] hover:text-white'
              }`}
            >
              All Channels
            </button>
            {channels.map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setSelectedChannel(ch)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedChannel === ch ? 'dm-pill-cta' : 'dm-row-btn text-[#C0C7C4] hover:text-white'
                }`}
              >
                {ch}
              </button>
            ))}
          </div>
        )}
      </div>

      {filtered.length === 0 ? (
        <EmptyCatalogState
          t={t}
          icon="tv"
          title="No Official OSTs Published Yet"
          description="Approved OST playlists and official drama soundtracks will appear here organized by TV channel."
        />
      ) : (
        <div className="space-y-8">
          {Array.from(
            filtered.reduce((map, ost) => {
              const label = `${normalizeOstChannel(ost.channelOrStudio)} OSTs`;
              const arr = map.get(label);
              if (arr) arr.push(ost);
              else map.set(label, [ost]);
              return map;
            }, new Map<string, MediaContent[]>())
          ).map(([groupTitle, groupItems]) => (
            <SectionRow key={groupTitle} title={groupTitle}>
              <div className="flex gap-3.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2 -mx-1 px-1">
                {groupItems.map((ost) => {
                  const tracks = episodes
                    .filter((e) => e.contentId === ost.id)
                    .sort((a, b) => a.episodeNumber - b.episodeNumber);
                  const isSaved = savedSet.has(ost.id);
                  const isExpanded = expandedOstId === ost.id;
                  return (
                    <div
                      key={ost.id}
                      className="w-[240px] sm:w-[270px] shrink-0 rounded-2xl dm-card overflow-hidden flex flex-col"
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        data-tv-focusable="true"
                        onClick={() => onPlayContent(ost)}
                        className="group aspect-video bg-[#101F38] relative overflow-hidden cursor-pointer flex items-center justify-center"
                      >
                        {ost.posterUrl || ost.backdropUrl ? (
                          <img
                            src={buildResponsiveMediaUrl(ost.posterUrl || ost.backdropUrl, 480)}
                            alt={ost.title}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <Music className="h-7 w-7 text-[#19BDF2]" />
                        )}
                        <div className="absolute inset-0 bg-gradient-to-t from-[#071426]/75 via-transparent to-transparent pointer-events-none" />
                        <span className="absolute bottom-2.5 right-2.5 h-9 w-9 rounded-full dm-pill-cta flex items-center justify-center">
                          <Play className="h-4 w-4 fill-current ml-0.5" />
                        </span>
                      </div>
                      <div className="p-3.5 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div className="min-w-0 space-y-1">
                          <p className="text-[11px] font-semibold text-[#19BDF2] tabular-nums truncate">
                            {ost.channelOrStudio || 'Official OST'}
                            {tracks.length > 0 ? ` · ${tracks.length} tracks` : ''}
                          </p>
                          <h2
                            onClick={() => onDetails(ost)}
                            className="font-display font-bold text-sm text-[#DCEBFA] hover:text-[#19BDF2] line-clamp-1 cursor-pointer"
                          >
                            {ost.title}
                          </h2>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onDetails(ost)}
                            className="min-h-[34px] flex-1 px-3 rounded-full dm-row-btn text-[11px] font-semibold text-[#DCEBFA] cursor-pointer"
                          >
                            {tracks.length > 0 ? `Open (${tracks.length})` : t.actions.details}
                          </button>
                          {!isSaved && (
                            <button
                              type="button"
                              onClick={() => onToggleSave(ost)}
                              aria-label={t.actions.saveForLater}
                              className="min-h-[34px] min-w-[34px] rounded-full border border-white/20 text-[#8295AD] hover:border-[#19BDF2] hover:text-[#DCEBFA] flex items-center justify-center cursor-pointer"
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {tracks.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setExpandedOstId(isExpanded ? null : ost.id)}
                              aria-label="Toggle tracks preview"
                              className="min-h-[34px] min-w-[34px] rounded-full border border-white/20 text-[#19BDF2] hover:border-[#19BDF2] flex items-center justify-center cursor-pointer"
                            >
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                              />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
              {expandedOstId && groupItems.some((o) => o.id === expandedOstId) && (() => {
                const expOst = groupItems.find((o) => o.id === expandedOstId)!;
                const expTracks = episodes
                  .filter((e) => e.contentId === expOst.id)
                  .sort((a, b) => a.episodeNumber - b.episodeNumber);
                return expTracks.length > 0 ? (
                  <div className="mt-3 p-4 rounded-2xl bg-[#071426]/65 border border-white/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[420px] overflow-y-auto">
                    {expTracks.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => onPlayEpisode(tr, expOst)}
                        className="p-3 rounded-xl dm-card dm-card-hover flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-[11px] font-bold text-[#19BDF2] tabular-nums truncate">
                            Track {tr.episodeNumber}
                            {tr.singer ? ` · ${tr.singer}` : ''}
                          </p>
                          <p className="text-xs font-semibold text-[#DCEBFA] truncate">{tr.title}</p>
                        </div>
                        <span className="h-8 w-8 rounded-full dm-pill-cta flex items-center justify-center shrink-0">
                          <Play className="h-3.5 w-3.5 fill-current ml-0.5" />
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null;
              })()}
            </SectionRow>
          ))}
        </div>
      )}
    </div>
  );
};

export const AllEpisodesScreen: React.FC<{
  t: Translations;
  content: MediaContent[];
  episodes: Episode[];
  history: WatchHistoryItem[];
  onPlayEpisode: (ep: Episode, parent?: MediaContent, resumeSec?: number) => void;
  onDetails: (item: MediaContent) => void;
  onBack: () => void;
}> = ({ t, content, episodes, history, onPlayEpisode, onDetails, onBack }) => {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [remoteItems, setRemoteItems] = useState<
    (Episode & { dramaTitle?: string; dramaPosterUrl?: string })[]
  >([]);
  const [remoteTotal, setRemoteTotal] = useState<number | null>(null);
  const [hasMoreRemote, setHasMoreRemote] = useState(false);
  const [loading, setLoading] = useState(false);

  const contentById = useMemo(() => new Map(content.map((c) => [c.id, c])), [content]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const resp = await apiFetch(
          `/api/episodes?page=${page}&limit=30&q=${encodeURIComponent(query.trim())}`,
          { cache: 'no-store' }
        );
        if (resp.ok && active) {
          const parsed = await safeParseJson<{
            items?: (Episode & { dramaTitle?: string; dramaPosterUrl?: string })[];
            total?: number;
            hasMore?: boolean;
          }>(resp);
          const data = parsed.ok && parsed.data ? parsed.data : null;
          if (data) {
            const fetched = Array.isArray(data.items) ? data.items : [];
            setRemoteItems((prev) => (page === 1 ? fetched : [...prev, ...fetched]));
            setRemoteTotal(typeof data.total === 'number' ? data.total : fetched.length);
            setHasMoreRemote(Boolean(data.hasMore));
          }
        }
      } catch {
        // Fallback smoothly to in-memory catalog episodes
      } finally {
        if (active) setLoading(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [page, query]);

  const fallbackList = useMemo(() => {
    const qLower = query.trim().toLowerCase();
    return episodes
      .filter((ep) => {
        const parent = contentById.get(ep.contentId);
        if (parent && parent.type !== 'drama') return false;
        if (!qLower) return true;
        return (
          ep.title.toLowerCase().includes(qLower) ||
          (parent && parent.title.toLowerCase().includes(qLower))
        );
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, page * 30);
  }, [episodes, contentById, query, page]);

  const displayed = remoteItems.length > 0 || remoteTotal === 0 ? remoteItems : fallbackList;

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.actions.back}
            className="min-h-[44px] min-w-[44px] rounded-full dm-row-btn inline-flex items-center justify-center text-white cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4 text-[#38BDF8]" />
          </button>
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {t.nav.allEpisodes}
            </h1>
            {remoteTotal !== null && (
              <p className="text-xs text-[#C0C7C4] tabular-nums">
                Showing {displayed.length} of {remoteTotal} verified drama episodes
              </p>
            )}
          </div>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="h-4 w-4 text-[#38BDF8] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search drama or episode..."
            className="w-full h-10 ps-10 pe-9 rounded-full dm-input text-xs text-start"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setPage(1);
              }}
              aria-label="Clear filter"
              className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[#C0C7C4] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {loading && displayed.length === 0 ? (
        <div className="rounded-3xl dm-card p-10 flex items-center justify-center gap-3 text-sm text-[#C0C7C4]">
          <Loader2 className="h-5 w-5 animate-spin text-[#38BDF8]" />
          <span>Loading episodes...</span>
        </div>
      ) : displayed.length === 0 ? (
        <EmptyCatalogState
          t={t}
          icon="tv"
          title="No Matching Drama Episodes"
          description="Try clearing your search filter or check back once episodes are published."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {displayed.map((ep) => {
              const parent = contentById.get(ep.contentId);
              const epProg = history.find((h) => h.episodeId === ep.id && !h.completed);
              const thumbSrc =
                ep.thumbnailUrl ||
                parent?.backdropUrl ||
                parent?.posterUrl ||
                (ep as { dramaPosterUrl?: string }).dramaPosterUrl;
              const parentName =
                parent?.title || (ep as { dramaTitle?: string }).dramaTitle || 'Drama';

              return (
                <div
                  key={ep.id}
                  onClick={() => onPlayEpisode(ep, parent, epProg?.progressSeconds)}
                  className="group rounded-2xl dm-card dm-card-hover overflow-hidden cursor-pointer flex flex-col"
                >
                  <div className="aspect-video bg-[#0B172E] relative overflow-hidden">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={ep.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center">
                        <Tv className="h-7 w-7 text-[#38BDF8]/70" />
                      </div>
                    )}
                    <span className="absolute bottom-2.5 right-2.5 h-9 w-9 rounded-full dm-pill-cta flex items-center justify-center">
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    </span>
                  </div>
                  <div className="p-3.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-[#38BDF8] font-semibold truncate">
                        {parentName} · S{ep.seasonNumber} E{ep.episodeNumber}
                      </span>
                      {parent && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDetails(parent);
                          }}
                          className="text-[11px] text-[#C0C7C4] hover:text-[#38BDF8] shrink-0 cursor-pointer"
                        >
                          Series →
                        </button>
                      )}
                    </div>
                    <p className="text-sm font-bold text-white truncate">
                      {ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          {(hasMoreRemote || (remoteTotal === null && displayed.length >= page * 30)) && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => setPage((p) => p + 1)}
                className="min-h-[44px] px-7 rounded-full dm-pill-cta font-bold text-xs inline-flex items-center gap-2 cursor-pointer"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Load More Episodes</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const LiveChannelsScreen: React.FC<{
  t: Translations;
  channels: LiveChannel[];
  onPlayChannel: (ch: LiveChannel) => void;
}> = ({ t, channels, onPlayChannel }) => {
  const [filter, setFilter] = useState('');

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) => c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q)
    );
  }, [channels, filter]);

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          {t.nav.liveChannels}
        </h1>

        {channels.length > 0 && (
          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-[#38BDF8] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter channels..."
              className="w-full h-10 ps-10 pe-9 rounded-full dm-input text-xs text-start"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                aria-label="Clear channel filter"
                className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {channels.length === 0 ? (
        <EmptyCatalogState
          t={t}
          icon="radio"
          title="No Live Channels Configured"
          description="Only authorized, verified live broadcast streams are displayed here. Channels without a valid stream source display Stream Unavailable."
        />
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
          {filtered.map((ch) => {
            const hasStream = Boolean(ch.streamSource?.url && ch.streamSource.kind !== 'none');
                const isOwnLive = ch.id === 'ch_dastaan_live';
                return (
              <div
                key={ch.id}
                className={`rounded-3xl dm-card dm-card-hover p-5 flex flex-col items-center text-center justify-between gap-4 relative ${
                  isOwnLive ? 'border border-[#19BDF2]/60 bg-[#0A203D]/70 shadow-[0_0_24px_rgba(25,189,242,0.16)]' : ''
                }`}
              >
                {ch.isLive && (
                  <span className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-rose-600/90 text-white text-[10px] font-bold tracking-wider uppercase inline-flex items-center gap-1 shadow">
                    <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </span>
                )}
                <div className="h-24 w-full rounded-2xl bg-[#060D1A]/85 border border-white/10 flex items-center justify-center overflow-hidden p-3">
                  {ch.logoUrl ? (
                    <img
                      src={ch.logoUrl}
                      alt={ch.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <Radio className="h-8 w-8 text-[#38BDF8]" />
                  )}
                </div>

                <div className="space-y-1 w-full">
                  <h2 className="font-display font-bold text-base text-white truncate">
                    {ch.name}
                  </h2>
                  <p className="text-xs text-[#C0C7C4]">{ch.category}</p>
                </div>

                {hasStream ? (
                  <button
                    type="button"
                    onClick={() => onPlayChannel(ch)}
                    className="w-full min-h-[42px] rounded-full dm-pill-cta font-bold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{ch.isLive ? 'Watch Live' : t.actions.play}</span>
                  </button>
                ) : (
                  <div className="w-full min-h-[42px] rounded-full border border-white/15 bg-white/5 text-[#C0C7C4] text-xs flex items-center justify-center px-3">
                    {t.labels.streamUnavailable}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
