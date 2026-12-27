import crypto from 'crypto';
import type { MediaContent } from '../src/types';
import { hasSuitableFeaturedPoster } from '../src/utils/posterQuality';
import type { AppStoreData, StoredUser } from './store';

export interface PersonalizedHomeResponse {
  ok: true;
  personalizedFor: 'user' | 'visitor';
  rotationBucket: number;
  rotationMinutes: number;
  generatedAt: string;
  // Note: Main Home Banners are intentionally NOT included/shuffled here.
  // Banners remain strictly Owner-controlled (filtered only for valid posters on client).
  sections: {
    onAirDramas: string[];
    geoClassics: string[];
    humClassics: string[];
    greenClassics: string[];
    aryClassics: string[];
    trendingNow: string[];
    recommendedForYou: string[];
    top10Suggested: string[];
    movies: string[];
  };
}

function deterministicScore(seedKey: string, itemId: string): number {
  const hash = crypto.createHash('sha256').update(`${seedKey}|${itemId}`).digest();
  // Map first 4 bytes to [0, 1)
  return hash.readUInt32BE(0) / 0xffffffff;
}

function normChannel(c: MediaContent): string {
  const s = `${c.channelOrStudio || ''} ${c.sourceReference || ''}`.toLowerCase();
  if (s.includes('geo')) return 'geo';
  if (s.includes('hum')) return 'hum';
  if (s.includes('green')) return 'green';
  if (s.includes('ary')) return 'ary';
  return 'other';
}

function popularityScore(c: MediaContent): number {
  const views = Math.max(0, Number(c.externalVerifiedViews || 0), Number(c.viewCount || 0));
  const year = Number(c.releaseYear || 2020);
  const recencyBoost = year >= 2025 ? 24 : year >= 2024 ? 16 : year >= 2022 ? 8 : 0;
  const viewBoost = views > 0 ? Math.min(45, Math.log10(views + 1) * 5) : 0;
  const epBoost = c.episodeCount && c.episodeCount > 0 ? Math.min(12, Math.log2(c.episodeCount + 1) * 2) : 0;
  const featuredBoost = c.isFeatured ? 10 : 0;
  return recencyBoost + viewBoost + epBoost + featuredBoost;
}

function rankSection(
  items: MediaContent[],
  seedKey: string,
  sectionKey: string,
  affinityBoosts: {
    watchedContentIds: Set<string>;
    watchlistIds: Set<string>;
    preferredChannels: Map<string, number>;
    preferredGenres: Map<string, number>;
  },
  prevTopIds: Set<string>,
  limit = 24
): string[] {
  const scored = items.map((item) => {
    const ch = normChannel(item);
    const chBoost = (affinityBoosts.preferredChannels.get(ch) || 0) * 6;
    const genreBoost = (item.genres || []).reduce(
      (sum, g) => sum + (affinityBoosts.preferredGenres.get(String(g).toLowerCase()) || 0) * 4,
      0
    );
    const watchlistBoost = affinityBoosts.watchlistIds.has(item.id) ? 14 : 0;
    const watchedPenalty = affinityBoosts.watchedContentIds.has(item.id) ? -18 : 0;
    const repeatPenalty = prevTopIds.has(item.id) ? -32 : 0;
    const basePop = popularityScore(item);
    const jitter = deterministicScore(`${seedKey}:${sectionKey}`, item.id) * 28;
    return {
      id: item.id,
      score: basePop + chBoost + genreBoost + watchlistBoost + watchedPenalty + repeatPenalty + jitter,
    };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.id);
}

export function buildPersonalizedHomeOrder(
  store: AppStoreData,
  opts: { user?: StoredUser; visitorId?: string; rotationMinutes?: number }
): PersonalizedHomeResponse {
  const rotationMinutes = Math.min(1440, Math.max(5, Number(opts.rotationMinutes) || 60));
  const rotationBucket = Math.floor(Date.now() / (rotationMinutes * 60 * 1000));
  const identityKey = opts.user
    ? `usr:${opts.user.uid}`
    : `vis:${String(opts.visitorId || 'anon').slice(0, 64)}`;
  const seedKey = `${identityKey}:b${rotationBucket}`;

  // Build private per-user preference profile strictly from THIS user's history/watchlist
  const watchedContentIds = new Set<string>();
  const watchlistIds = new Set<string>();
  const preferredChannels = new Map<string, number>();
  const preferredGenres = new Map<string, number>();
  const contentById = new Map(store.content.map((c) => [c.id, c]));

  if (opts.user) {
    for (const h of opts.user.history || []) {
      const c = contentById.get(h.contentId);
      if (!c) continue;
      if (h.completed || (h.durationSeconds > 0 && h.progressSeconds / h.durationSeconds > 0.85)) {
        watchedContentIds.add(h.contentId);
      }
      const ch = normChannel(c);
      preferredChannels.set(ch, Math.min(5, (preferredChannels.get(ch) || 0) + 1));
      for (const g of c.genres || []) {
        const key = String(g).toLowerCase();
        preferredGenres.set(key, Math.min(5, (preferredGenres.get(key) || 0) + 1));
      }
    }
    for (const w of opts.user.watchlist || []) {
      const c = contentById.get(w.contentId);
      if (!c) continue;
      watchlistIds.add(w.contentId);
      const ch = normChannel(c);
      preferredChannels.set(ch, Math.min(6, (preferredChannels.get(ch) || 0) + 1.5));
      for (const g of c.genres || []) {
        const key = String(g).toLowerCase();
        preferredGenres.set(key, Math.min(6, (preferredGenres.get(key) || 0) + 1.5));
      }
    }
  }

  const affinity = { watchedContentIds, watchlistIds, preferredChannels, preferredGenres };

  // Eligible published items with suitable featured posters (never deletes records, only filters featured placement)
  const eligible = store.content.filter((c) => c.isPublished && hasSuitableFeaturedPoster(c));
  const dramas = eligible.filter((c) => c.type === 'drama');
  const moviesPool = eligible.filter((c) => c.type === 'movie');
  const onAirPool = dramas.filter((c) => c.releaseStatus === 'on_air' || c.releaseStatus === 'releasing_today');

  // Track top shown IDs across consecutive sections to prevent excessive repetition
  const used = new Set<string>();
  const recordTop = (ids: string[], count = 8) => {
    for (const id of ids.slice(0, count)) used.add(id);
  };

  const onAirDramas = rankSection(onAirPool, seedKey, 'onAir', affinity, used, 24);
  recordTop(onAirDramas, 10);

  const trendingNow = rankSection(dramas, seedKey, 'trending', affinity, used, 24);
  recordTop(trendingNow, 10);

  const geoPool = dramas.filter((c) => normChannel(c) === 'geo');
  const geoClassics = rankSection(geoPool, seedKey, 'geo', affinity, used, 24);
  recordTop(geoClassics, 8);

  const greenPool = dramas.filter((c) => normChannel(c) === 'green');
  const greenClassics = rankSection(greenPool, seedKey, 'green', affinity, used, 24);
  recordTop(greenClassics, 8);

  const humPool = dramas.filter((c) => normChannel(c) === 'hum');
  const humClassics = rankSection(humPool, seedKey, 'hum', affinity, used, 24);
  recordTop(humClassics, 8);

  const aryPool = dramas.filter((c) => normChannel(c) === 'ary');
  const aryClassics = rankSection(aryPool, seedKey, 'ary', affinity, used, 24);
  recordTop(aryClassics, 8);

  const recommendedForYou = rankSection(dramas, seedKey, 'recommended', affinity, used, 24);
  recordTop(recommendedForYou, 10);

  const movies = rankSection(moviesPool, seedKey, 'movies', affinity, new Set(), 24);

  const top10Pool = dramas.filter((c) => c.isFeatured || c.isTrending || (c.viewCount || 0) > 0 || (c.releaseYear || 0) >= 2023);
  const top10Suggested = rankSection(top10Pool.length >= 10 ? top10Pool : dramas, seedKey, 'top10', affinity, new Set(), 10);

  return {
    ok: true,
    personalizedFor: opts.user ? 'user' : 'visitor',
    rotationBucket,
    rotationMinutes,
    generatedAt: new Date().toISOString(),
    sections: {
      onAirDramas,
      geoClassics,
      humClassics,
      greenClassics,
      aryClassics,
      trendingNow,
      recommendedForYou,
      top10Suggested,
      movies,
    },
  };
}
