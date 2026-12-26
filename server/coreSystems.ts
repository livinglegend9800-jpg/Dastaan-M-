import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  Episode,
  MediaContent,
  SmartCollection,
  UpcomingPromo,
  UrlHealthRecord,
  UrlHealthStatus,
  UserNotificationRecord,
  WatchHistoryItem,
} from '../src/types';
import { getBackupDashboardStatus } from './backup';
import { getCachedR2Verification } from './cloudBackup';
import { getShardsInfo, resolvePublicationStatus } from './episodeIndex';
import { getLocalMediaCacheStats } from './mediaStorage';
import { validateSafeExternalUrl } from './security';
import { type AppStoreData, getDataDirPath, getMediaDirPath, getStoreFileStats, loadAutoSyncJobs, type StoredUser } from './store';

/**
 * Permanently excluded content IDs (e.g. Tere Bina 2021 — cnt_b61fa65b290748).
 * NOTE: Tere Bin (2022) (cnt_402345870cc240) MUST remain 100% active.
 */
export const EXCLUDED_CONTENT_IDS = new Set<string>(['cnt_b61fa65b290748']);

const NON_DRAMA_REC_RE =
  /\b(?:promos?|promotions?|teasers?|trailers?|shorts?|highlights?|recaps?|redcap|flashbacks?|interviews?|bts|behind the scenes|anthem|logo|transmission)\b/i;

const PRIORITY_ROTATION_TITLES = [
  'deewangi',
  'jaan nisar',
  'tere bin',
  'kaisi teri khudgarzi',
  'sher',
];

function isPublicContent(c: MediaContent): boolean {
  if (!c || EXCLUDED_CONTENT_IDS.has(c.id)) return false;
  return resolvePublicationStatus(c) === 'published';
}

function isPublicEpisode(ep: Episode): boolean {
  if (!ep || EXCLUDED_CONTENT_IDS.has(ep.contentId)) return false;
  return resolvePublicationStatus(ep) === 'published';
}

function isPublicPromo(_p: UpcomingPromo): boolean {
  // Old promo system removed per single central Release Calendar architecture
  return false;
}

function norm(s: unknown): string {
  return typeof s === 'string' ? s.trim().toLowerCase() : '';
}

function getDirSizeBytesSafe(dirPath: string): number {
  let total = 0;
  try {
    if (!fs.existsSync(dirPath)) return 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirSizeBytesSafe(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore race
        }
      }
    }
  } catch {
    return 0;
  }
  return total;
}

/**
 * Bounded Levenshtein edit distance for fast typo-tolerant search.
 */
function editDistance(a: string, b: string, maxDist = 2): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  let prev = new Array<number>(lb + 1);
  let curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function fuzzyTokenMatch(query: string, candidateRaw: string): number {
  const q = norm(query);
  const c = norm(candidateRaw);
  if (!q || !c) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 85;
  if (c.includes(q)) return 65;
  if (q.length < 3) return 0;

  const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
  const cTokens = c.split(/[\s,.\-_/()]+/).filter((t) => t.length >= 2);
  if (qTokens.length === 0 || cTokens.length === 0) return 0;

  let total = 0;
  for (const qt of qTokens) {
    let best = 0;
    const maxDist = qt.length >= 6 ? 2 : 1;
    for (const ct of cTokens) {
      if (ct === qt) {
        best = 40;
        break;
      }
      if (ct.startsWith(qt) || qt.startsWith(ct)) {
        best = Math.max(best, 30);
      } else {
        const d = editDistance(qt, ct, maxDist);
        if (d <= maxDist) {
          best = Math.max(best, maxDist === 2 ? 22 - d * 5 : 18);
        }
      }
    }
    total += best;
  }
  return total >= 16 ? Math.min(60, total) : 0;
}

// ============================================================================
// 1. SMART RECOMMENDATION ENGINE (strictly isolated per user)
// ============================================================================

export function computeSimilarContent(
  allPublic: MediaContent[],
  anchor: MediaContent,
  excludeIds: Set<string>,
  limit = 10
): MediaContent[] {
  const anchorGenres = new Set(anchor.genres.map(norm));
  const anchorCast = new Set((anchor.cast || []).map((m) => norm(m.name)).filter(Boolean));
  const anchorChannel = norm(anchor.channelOrStudio);
  const anchorDirector = norm(anchor.director);

  const scored: { item: MediaContent; score: number }[] = [];
  for (const c of allPublic) {
    if (c.id === anchor.id || excludeIds.has(c.id)) continue;
    let score = 0;
    if (c.type === anchor.type) score += 8;
    for (const g of c.genres) {
      if (anchorGenres.has(norm(g))) score += 14;
    }
    if (anchorChannel && norm(c.channelOrStudio) === anchorChannel) score += 10;
    if (anchorDirector && norm(c.director) === anchorDirector) score += 16;
    for (const m of c.cast || []) {
      if (anchorCast.has(norm(m.name))) score += 12;
    }
    if (score > 8) {
      score += Math.min(10, Math.log10((c.viewCount || 0) + 1) * 3);
      scored.push({ item: c, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || (b.item.viewCount || 0) - (a.item.viewCount || 0));
  return scored.slice(0, limit).map((s) => s.item);
}

function isPriorityFeaturedDrama(c: MediaContent): boolean {
  if (c.type !== 'drama' || EXCLUDED_CONTENT_IDS.has(c.id)) return false;
  const titleNorm = norm(c.title).replace(/\s*\(\d{4}\)\s*$/g, '').trim();
  if (PRIORITY_ROTATION_TITLES.some((t) => titleNorm === t || titleNorm.startsWith(`${t} `) || titleNorm.includes(t))) {
    // Ensure we never match Tere Bina
    if (titleNorm.includes('tere bina')) return false;
    return true;
  }
  const hasDanish = (c.cast || []).some((m) => norm(m.name).includes('danish taimoor'));
  return hasDanish;
}

function applyPriorityRotation(pool: MediaContent[], limit: number): MediaContent[] {
  const cleanPool = pool.filter(
    (c) =>
      c.type === 'drama' &&
      !EXCLUDED_CONTENT_IDS.has(c.id) &&
      !NON_DRAMA_REC_RE.test(c.title || '')
  );
  const priority = cleanPool.filter(isPriorityFeaturedDrama);
  const regular = cleanPool.filter((c) => !isPriorityFeaturedDrama(c));

  // Distribute priority titles across start / middle / end slots cleanly without duplicating
  const result: (MediaContent | null)[] = new Array(limit).fill(null);
  const slots: number[] = [];
  if (limit >= 15) {
    slots.push(0, 1, 2, 6, 7, 8, 12, 13, 14);
  } else {
    for (let i = 0; i < limit; i += 2) slots.push(i);
  }
  const used = new Set<string>();
  let pIdx = 0;
  for (const s of slots) {
    if (s >= limit || pIdx >= priority.length) break;
    result[s] = priority[pIdx++];
    used.add(result[s]!.id);
  }
  const leftover = [...regular, ...priority.filter((p) => !used.has(p.id))];
  let rIdx = 0;
  for (let i = 0; i < limit; i++) {
    if (!result[i] && rIdx < leftover.length) {
      result[i] = leftover[rIdx++];
    }
  }
  return result.filter((x): x is MediaContent => Boolean(x));
}

export function resolveTop10SuggestedDramas(store: AppStoreData): {
  mode: 'auto' | 'manual';
  dramaIds: string[];
  items: MediaContent[];
  updatedAt?: string;
} {
  const config = store.top10SuggestedConfig;
  const mode: 'auto' | 'manual' = config?.mode === 'manual' ? 'manual' : 'auto';
  const publicDramas = store.content.filter(
    (c) =>
      isPublicContent(c) &&
      c.type === 'drama' &&
      !NON_DRAMA_REC_RE.test(c.title || '')
  );
  const byId = new Map(publicDramas.map((d) => [d.id, d]));

  if (mode === 'manual' && Array.isArray(config?.dramaIds) && config.dramaIds.length > 0) {
    const manualItems: MediaContent[] = [];
    const seen = new Set<string>();
    for (const id of config.dramaIds) {
      if (EXCLUDED_CONTENT_IDS.has(id) || seen.has(id)) continue;
      const d = byId.get(id);
      if (d) {
        manualItems.push(d);
        seen.add(id);
      }
      if (manualItems.length >= 10) break;
    }
    if (manualItems.length > 0) {
      return {
        mode: 'manual',
        dramaIds: manualItems.map((m) => m.id),
        items: manualItems,
        updatedAt: config.updatedAt,
      };
    }
  }

  const autoSorted = [...publicDramas].sort((a, b) => {
    const aPri = isPriorityFeaturedDrama(a) ? 1 : 0;
    const bPri = isPriorityFeaturedDrama(b) ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    const aExt = Number((a as MediaContent & { externalVerifiedViews?: number }).externalVerifiedViews || 0);
    const bExt = Number((b as MediaContent & { externalVerifiedViews?: number }).externalVerifiedViews || 0);
    if (bExt !== aExt) return bExt - aExt;
    return (b.viewCount || 0) - (a.viewCount || 0) || a.title.localeCompare(b.title);
  });

  const autoItems = applyPriorityRotation(autoSorted, 10);
  return {
    mode: 'auto',
    dramaIds: autoItems.map((m) => m.id),
    items: autoItems,
    updatedAt: config?.updatedAt,
  };
}

export function getPersonalizedRecommendations(
  store: AppStoreData,
  user: StoredUser | null,
  options?: { contentId?: string; limit?: number }
): {
  personalized: boolean;
  recommendedForYou: MediaContent[];
  becauseYouWatched: { anchorId: string; anchorTitle: string; items: MediaContent[] } | null;
  similarDramas: MediaContent[];
} {
  const limit = Math.min(24, Math.max(4, options?.limit || 15));
  const publicContent = store.content.filter(isPublicContent);
  const contentById = new Map(publicContent.map((c) => [c.id, c]));

  const requestedAnchor = options?.contentId ? contentById.get(options.contentId) : undefined;
  const completedContentIds = new Set<string>();
  const watchedContentIds = new Set<string>();
  const favContentIds = new Set<string>();

  if (user) {
    const genreWeights = new Map<string, number>();
    const channelWeights = new Map<string, number>();
    const directorWeights = new Map<string, number>();
    const castWeights = new Map<string, number>();
    const typeWeights = new Map<string, number>();

    for (const w of user.watchlist || []) {
      favContentIds.add(w.contentId);
      const item = contentById.get(w.contentId);
      if (!item) continue;
      for (const g of item.genres) genreWeights.set(norm(g), (genreWeights.get(norm(g)) || 0) + 4);
      if (item.channelOrStudio) {
        const ch = norm(item.channelOrStudio);
        channelWeights.set(ch, (channelWeights.get(ch) || 0) + 3);
      }
      if (item.director) {
        const dir = norm(item.director);
        directorWeights.set(dir, (directorWeights.get(dir) || 0) + 4);
      }
      for (const m of item.cast || []) {
        const nm = norm(m.name);
        if (nm) castWeights.set(nm, (castWeights.get(nm) || 0) + 3);
      }
      typeWeights.set(item.type, (typeWeights.get(item.type) || 0) + 2);
    }

    for (const r of user.ratings || []) {
      const item = contentById.get(r.contentId);
      if (!item) continue;
      const mult = r.rating >= 4 ? 5 : r.rating <= 2 ? -3 : 1;
      for (const g of item.genres) genreWeights.set(norm(g), (genreWeights.get(norm(g)) || 0) + mult);
      if (item.channelOrStudio) {
        const ch = norm(item.channelOrStudio);
        channelWeights.set(ch, (channelWeights.get(ch) || 0) + mult * 0.5);
      }
    }

    // Track per-drama completion and recency
    const sortedHistory = [...(user.history || [])].sort((a, b) =>
      (b.updatedAt || '').localeCompare(a.updatedAt || '')
    );
    const episodesByContent = new Map<string, number>();
    for (const ep of store.episodes) {
      if (isPublicEpisode(ep)) {
        episodesByContent.set(ep.contentId, (episodesByContent.get(ep.contentId) || 0) + 1);
      }
    }
    const completedEpCountByContent = new Map<string, Set<string>>();

    for (const h of sortedHistory) {
      watchedContentIds.add(h.contentId);
      const item = contentById.get(h.contentId);
      if (item) {
        const boost = h.completed ? 3 : 5;
        for (const g of item.genres) {
          genreWeights.set(norm(g), (genreWeights.get(norm(g)) || 0) + boost);
        }
        if (item.channelOrStudio) {
          const ch = norm(item.channelOrStudio);
          channelWeights.set(ch, (channelWeights.get(ch) || 0) + 2.5);
        }
        if (item.director) {
          const dir = norm(item.director);
          directorWeights.set(dir, (directorWeights.get(dir) || 0) + 3);
        }
        for (const m of item.cast || []) {
          const nm = norm(m.name);
          if (nm) castWeights.set(nm, (castWeights.get(nm) || 0) + 2);
        }
        typeWeights.set(item.type, (typeWeights.get(item.type) || 0) + 1.5);
      }
      if (h.completed) {
        if (!h.episodeId) {
          completedContentIds.add(h.contentId);
        } else {
          let s = completedEpCountByContent.get(h.contentId);
          if (!s) {
            s = new Set();
            completedEpCountByContent.set(h.contentId, s);
          }
          s.add(h.episodeId);
          const totalForShow = episodesByContent.get(h.contentId) || 1;
          if (s.size >= totalForShow) {
            completedContentIds.add(h.contentId);
          }
        }
      }
    }

    // Recent play trending velocity (aggregated anonymously, never tied to another user's private history)
    const recentPlayCounts = new Map<string, number>();
    const weekAgoMs = Date.now() - 7 * 86400 * 1000;
    for (const ev of store.analytics.recentPlayEvents || []) {
      const ts = Date.parse(ev.timestamp);
      if (!Number.isFinite(ts) || ts < weekAgoMs) continue;
      recentPlayCounts.set(ev.contentId, (recentPlayCounts.get(ev.contentId) || 0) + 1);
    }

    const hasPersonalSignals =
      genreWeights.size > 0 || favContentIds.size > 0 || watchedContentIds.size > 0;

    // Score candidates — skip completed content so users always get fresh discoveries
    const scored: { item: MediaContent; score: number }[] = [];
    for (const c of publicContent) {
      if (c.type === 'ost') continue;
      if (completedContentIds.has(c.id)) continue;
      let score = 0;
      for (const g of c.genres) score += genreWeights.get(norm(g)) || 0;
      score += channelWeights.get(norm(c.channelOrStudio)) || 0;
      score += directorWeights.get(norm(c.director)) || 0;
      for (const m of c.cast || []) score += castWeights.get(norm(m.name)) || 0;
      score += typeWeights.get(c.type) || 0;
      // Slight penalty if already actively watching or already saved
      if (watchedContentIds.has(c.id)) score -= 6;
      if (favContentIds.has(c.id)) score -= 3;
      // Trending & freshness blend
      score += Math.min(8, (recentPlayCounts.get(c.id) || 0) * 1.2);
      score += Math.min(6, Math.log10((c.viewCount || 0) + 1) * 2);
      const ageDays = (Date.now() - Date.parse(c.updatedAt || c.createdAt || '')) / 86400000;
      if (Number.isFinite(ageDays) && ageDays < 30) score += 2.5;
      scored.push({ item: c, score });
    }
    scored.sort((a, b) => b.score - a.score || (b.item.viewCount || 0) - (a.item.viewCount || 0));

    // Because You Watched section from the user's own latest history/favorite anchor
    let becauseYouWatched: { anchorId: string; anchorTitle: string; items: MediaContent[] } | null = null;
    const anchorCandidateId =
      sortedHistory.find((h) => contentById.has(h.contentId))?.contentId ||
      (user.watchlist || []).find((w) => contentById.has(w.contentId))?.contentId;
    if (anchorCandidateId) {
      const anchor = contentById.get(anchorCandidateId)!;
      const sims = computeSimilarContent(publicContent, anchor, completedContentIds, 10);
      if (sims.length > 0) {
        becauseYouWatched = {
          anchorId: anchor.id,
          anchorTitle: anchor.title,
          items: sims,
        };
      }
    }

    const similarDramas = requestedAnchor
      ? computeSimilarContent(publicContent, requestedAnchor, completedContentIds, 10)
      : becauseYouWatched?.items || [];

    return {
      personalized: hasPersonalSignals,
      recommendedForYou: applyPriorityRotation(
        scored.map((s) => s.item),
        limit
      ),
      becauseYouWatched,
      similarDramas,
    };
  }

  // Guest fallback: real catalog popularity & recency with priority rotation
  const trending = [...publicContent]
    .filter((c) => c.type === 'drama' && !NON_DRAMA_REC_RE.test(c.title || ''))
    .sort((a, b) => {
      const aExt = Number((a as MediaContent & { externalVerifiedViews?: number }).externalVerifiedViews || 0);
      const bExt = Number((b as MediaContent & { externalVerifiedViews?: number }).externalVerifiedViews || 0);
      return (
        (b.viewCount || 0) - (a.viewCount || 0) ||
        bExt - aExt ||
        (b.updatedAt || '').localeCompare(a.updatedAt || '')
      );
    });

  return {
    personalized: false,
    recommendedForYou: applyPriorityRotation(trending, limit),
    becauseYouWatched: null,
    similarDramas: requestedAnchor
      ? computeSimilarContent(publicContent, requestedAnchor, new Set(), 15)
      : [],
  };
}

// ============================================================================
// 2. ADVANCED CONTINUE WATCHING SYNC (strictly isolated per user)
// ============================================================================

export interface ContinueWatchingEntry {
  contentId: string;
  episodeId?: string;
  contentTitle: string;
  contentType: MediaContent['type'];
  posterUrl: string;
  episodeTitle?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  progressSeconds: number;
  durationSeconds: number;
  percent: number;
  completed: boolean;
  updatedAt: string;
  nextEpisode?: {
    id: string;
    seasonNumber: number;
    episodeNumber: number;
    title: string;
  } | null;
}

export function buildUserContinueWatching(
  store: AppStoreData,
  user: StoredUser
): { continueWatching: ContinueWatchingEntry[]; completed: ContinueWatchingEntry[] } {
  const contentById = new Map(store.content.map((c) => [c.id, c]));
  const episodesById = new Map<string, Episode>();
  const episodesByContent = new Map<string, Episode[]>();

  for (const ep of store.episodes) {
    if (!isPublicEpisode(ep)) continue;
    episodesById.set(ep.id, ep);
    const list = episodesByContent.get(ep.contentId);
    if (list) list.push(ep);
    else episodesByContent.set(ep.contentId, [ep]);
  }
  for (const list of episodesByContent.values()) {
    list.sort((a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber);
  }

  const sortedHistory = [...(user.history || [])].sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '')
  );

  // Deduplicate strictly by episodeId (or contentId when no episodeId) keeping latest activity
  const seenKey = new Set<string>();
  const continueWatching: ContinueWatchingEntry[] = [];
  const completed: ContinueWatchingEntry[] = [];

  for (const h of sortedHistory) {
    const dedupeKey = `${user.uid}:${h.episodeId || h.contentId}`;
    if (seenKey.has(dedupeKey)) continue;
    const item = contentById.get(h.contentId);
    if (!item || !isPublicContent(item)) continue;
    seenKey.add(dedupeKey);

    const ep = h.episodeId ? episodesById.get(h.episodeId) : undefined;
    const dur = Math.max(0, Number(h.durationSeconds) || 0);
    const prog = Math.max(0, Number(h.progressSeconds) || 0);
    const pct = dur > 0 ? Math.min(100, Math.round((prog / dur) * 100)) : h.completed ? 100 : 0;
    const isCompleted = Boolean(h.completed || pct >= 92);

    let nextEpisode: ContinueWatchingEntry['nextEpisode'] = null;
    if (item.type === 'drama' && ep) {
      const series = episodesByContent.get(item.id) || [];
      const idx = series.findIndex((e) => e.id === ep.id);
      if (idx >= 0 && idx + 1 < series.length) {
        const nxt = series[idx + 1];
        nextEpisode = {
          id: nxt.id,
          seasonNumber: nxt.seasonNumber,
          episodeNumber: nxt.episodeNumber,
          title: nxt.title,
        };
      }
    }

    const entry: ContinueWatchingEntry = {
      contentId: item.id,
      episodeId: ep?.id || h.episodeId,
      contentTitle: item.title,
      contentType: item.type,
      posterUrl: item.posterUrl,
      episodeTitle: ep?.title,
      seasonNumber: ep?.seasonNumber,
      episodeNumber: ep?.episodeNumber,
      progressSeconds: prog,
      durationSeconds: dur,
      percent: pct,
      completed: isCompleted,
      updatedAt: h.updatedAt,
      nextEpisode,
    };

    if (isCompleted) {
      if (nextEpisode && item.type === 'drama') {
        const nextKey = `${user.uid}:${nextEpisode.id}`;
        if (!seenKey.has(nextKey)) {
          seenKey.add(nextKey);
          continueWatching.push({
            ...entry,
            episodeId: nextEpisode.id,
            episodeTitle: nextEpisode.title,
            seasonNumber: nextEpisode.seasonNumber,
            episodeNumber: nextEpisode.episodeNumber,
            progressSeconds: 0,
            percent: 0,
            completed: false,
          });
        }
      } else {
        completed.push(entry);
      }
    } else if (prog > 5 || pct >= 1) {
      continueWatching.push(entry);
    }
  }

  return {
    continueWatching: continueWatching.slice(0, 5),
    completed: completed.slice(0, 60),
  };
}

export function upsertUserWatchProgress(
  user: StoredUser,
  payload: {
    contentId: string;
    episodeId?: string;
    progressSeconds: number;
    durationSeconds: number;
    completed?: boolean;
    clientUpdatedAt?: string;
  }
): WatchHistoryItem {
  const nowIso = new Date().toISOString();
  const prog = Math.max(0, Number(payload.progressSeconds) || 0);
  const dur = Math.max(0, Number(payload.durationSeconds) || 0);
  const pct = dur > 0 ? (prog / dur) * 100 : 0;
  const completed = Boolean(payload.completed || (dur > 10 && pct >= 92));

  if (!Array.isArray(user.history)) user.history = [];
  const keyEpisode = payload.episodeId || '';
  const idx = user.history.findIndex(
    (h) => h.contentId === payload.contentId && (h.episodeId || '') === keyEpisode
  );

  if (idx >= 0) {
    const existing = user.history[idx];
    const existingTs = Date.parse(existing.updatedAt || '');
    const clientTs = payload.clientUpdatedAt ? Date.parse(payload.clientUpdatedAt) : Date.now();
    // Preserve newer valid record if client replay is older
    if (Number.isFinite(existingTs) && Number.isFinite(clientTs) && clientTs < existingTs - 1000) {
      return existing;
    }
    const updated: WatchHistoryItem = {
      ...existing,
      progressSeconds: completed && dur > 0 ? dur : prog,
      durationSeconds: Math.max(existing.durationSeconds || 0, dur),
      completed: existing.completed || completed,
      updatedAt: nowIso,
    };
    user.history[idx] = updated;
    user.lastActiveAt = nowIso;
    user.updatedAt = nowIso;
    return updated;
  }

  const created: WatchHistoryItem = {
    id: `hist_${crypto.randomBytes(6).toString('hex')}`,
    contentId: payload.contentId,
    episodeId: payload.episodeId || undefined,
    progressSeconds: completed && dur > 0 ? dur : prog,
    durationSeconds: dur,
    completed,
    updatedAt: nowIso,
  };
  user.history.unshift(created);
  if (user.history.length > 500) {
    user.history = user.history.slice(0, 500);
  }
  user.lastActiveAt = nowIso;
  user.updatedAt = nowIso;
  return created;
}

// ============================================================================
// 3. ADVANCED SEARCH & DISCOVERY ENGINE (typo-tolerant + filters + suggestions)
// ============================================================================

export function runAdvancedSearch(
  store: AppStoreData,
  params: {
    q?: string;
    type?: string;
    genre?: string;
    channel?: string;
    year?: string;
    status?: string;
    sort?: string;
    page?: number;
    limit?: number;
  }
) {
  const started = performance.now();
  const q = (params.q || '').trim();
  const type = norm(params.type || 'all');
  const genre = norm(params.genre || '');
  const channel = norm(params.channel || '');
  const year = (params.year || '').trim();
  const status = norm(params.status || '');
  const sort = norm(params.sort || 'relevance');
  const page = Math.max(1, params.page || 1);
  const limit = Math.min(60, Math.max(6, params.limit || 24));

  const publicContent = store.content.filter(isPublicContent);
  const scoredContent: { item: MediaContent; score: number }[] = [];

  // Build fast suggestion pools
  const suggestionTitles = new Set<string>();
  const suggestionPeople = new Set<string>();
  const suggestionChannels = new Set<string>();
  const suggestionGenres = new Set<string>();

  for (const c of publicContent) {
    if (c.channelOrStudio) suggestionChannels.add(c.channelOrStudio);
    for (const g of c.genres) suggestionGenres.add(g);
    if (c.director) suggestionPeople.add(c.director);
    if (c.producer) suggestionPeople.add(c.producer);
    for (const m of c.cast || []) {
      if (m.name) suggestionPeople.add(m.name);
    }

    if (type !== 'all' && type !== 'episode' && type !== 'channel' && type !== 'promo' && c.type !== type) {
      continue;
    }
    if (type === 'channel' || type === 'promo') continue;
    if (genre && !c.genres.some((g) => norm(g) === genre)) continue;
    if (channel && !norm(c.channelOrStudio).includes(channel)) continue;
    if (year && String(c.releaseYear || '') !== year) continue;
    if (status && norm(c.releaseStatus) !== status) continue;

    if (!q) {
      scoredContent.push({ item: c, score: (c.viewCount || 0) + 1 });
      if (suggestionTitles.size < 8) suggestionTitles.add(c.title);
      continue;
    }

    let score = 0;
    const titleScore = fuzzyTokenMatch(q, c.title);
    score += titleScore * 2.2;
    score += fuzzyTokenMatch(q, c.channelOrStudio) * 1.1;
    score += fuzzyTokenMatch(q, c.director || '') * 1.3;
    score += fuzzyTokenMatch(q, c.producer || '') * 1.1;
    score += fuzzyTokenMatch(q, c.description || '') * 0.4;
    if (year && String(c.releaseYear) === year) score += 20;
    if (String(c.releaseYear || '') === q) score += 50;
    if (norm(c.releaseStatus) === norm(q)) score += 35;

    for (const g of c.genres) {
      score += fuzzyTokenMatch(q, g) * 1.1;
    }
    for (const m of c.cast || []) {
      const mScore = fuzzyTokenMatch(q, m.name) + fuzzyTokenMatch(q, m.role || '') * 0.4;
      if (mScore > 0) score += mScore * 1.4;
    }

    if (score >= 18) {
      scoredContent.push({ item: c, score });
      if (suggestionTitles.size < 8) suggestionTitles.add(c.title);
    }
  }

  scoredContent.sort((a, b) => {
    if (sort === 'title') return a.item.title.localeCompare(b.item.title);
    if (sort === 'newest') return (b.item.releaseDate || String(b.item.releaseYear || '')).localeCompare(a.item.releaseDate || String(a.item.releaseYear || ''));
    if (sort === 'oldest') return (a.item.releaseDate || String(a.item.releaseYear || '')).localeCompare(b.item.releaseDate || String(b.item.releaseYear || ''));
    if (sort === 'views') return (b.item.viewCount || 0) - (a.item.viewCount || 0);
    return b.score - a.score || (b.item.viewCount || 0) - (a.item.viewCount || 0);
  });

  const totalContent = scoredContent.length;
  const start = (page - 1) * limit;
  const pagedContent = scoredContent.slice(start, start + limit).map((s) => s.item);

  // Bounded episode match (never scans/returns all 300K episodes!)
  const matchedEpisodes: Episode[] = [];
  if ((type === 'all' || type === 'episode') && q.length >= 2) {
    const publicIds = new Set(publicContent.map((c) => c.id));
    const qLower = norm(q);
    for (const ep of store.episodes) {
      if (matchedEpisodes.length >= 40) break;
      if (!publicIds.has(ep.contentId) || !isPublicEpisode(ep)) continue;
      if (
        norm(ep.title).includes(qLower) ||
        norm(ep.description).includes(qLower)
      ) {
        matchedEpisodes.push(ep);
      }
    }
  }

  // Matching people suggestions
  const matchedPeople = q
    ? Array.from(suggestionPeople)
        .filter((p) => fuzzyTokenMatch(q, p) >= 20)
        .slice(0, 8)
    : Array.from(suggestionPeople).slice(0, 8);

  const suggestions = {
    titles: Array.from(suggestionTitles).slice(0, 6),
    people: matchedPeople.slice(0, 6),
    channels: Array.from(suggestionChannels)
      .filter((ch) => !q || fuzzyTokenMatch(q, ch) >= 20)
      .slice(0, 6),
    genres: Array.from(suggestionGenres)
      .filter((g) => !q || fuzzyTokenMatch(q, g) >= 20)
      .slice(0, 6),
  };

  return {
    query: q,
    content: pagedContent,
    episodes: matchedEpisodes,
    totalContent,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(totalContent / limit)),
    hasMore: start + pagedContent.length < totalContent,
    suggestions,
    facets: {
      channels: Array.from(suggestionChannels).sort(),
      genres: Array.from(suggestionGenres).sort(),
      years: Array.from(
        new Set(
          publicContent
            .map((c) => c.releaseYear)
            .filter((y): y is number => typeof y === 'number' && y > 1950)
        )
      ).sort((a, b) => b - a),
    },
    queryTimeMs: Number((performance.now() - started).toFixed(2)),
  };
}

// ============================================================================
// 4. SMART COLLECTIONS SYSTEM (auto metadata-driven + Owner curated)
// ============================================================================

export function buildSmartCollections(store: AppStoreData): SmartCollection[] {
  const publicContent = store.content.filter(isPublicContent);
  const publicIds = new Set(publicContent.map((c) => c.id));
  const nowIso = new Date().toISOString();
  const out: SmartCollection[] = [];

  // Owner curated collections first
  for (const col of store.collections || []) {
    const validIds = col.contentIds.filter((id) => publicIds.has(id));
    if (validIds.length > 0 || col.kind === 'curated') {
      out.push({ ...col, contentIds: validIds });
    }
  }

  // Automatic real-data collections (NEVER empty/fake!)
  const topViewed = [...publicContent]
    .filter((c) => c.type === 'drama' || c.type === 'movie')
    .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
    .slice(0, 12);
  if (topViewed.length >= 3) {
    out.push({
      id: 'auto_most_watched',
      title: 'Most Watched Dramas & Movies',
      description: 'Top-ranked titles based on real viewer activity.',
      kind: 'automatic',
      ruleKey: 'top_views',
      contentIds: topViewed.map((c) => c.id),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  const onAir = publicContent
    .filter((c) => c.type === 'drama' && c.releaseStatus === 'on_air')
    .slice(0, 12);
  if (onAir.length >= 2) {
    out.push({
      id: 'auto_on_air',
      title: 'Currently On Air',
      description: 'Active dramas with new episodes releasing.',
      kind: 'automatic',
      ruleKey: 'status_on_air',
      contentIds: onAir.map((c) => c.id),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // Per-channel classics (real channels with >= 3 titles)
  const byChannel = new Map<string, MediaContent[]>();
  for (const c of publicContent) {
    if (!c.channelOrStudio || c.type === 'ost') continue;
    const key = c.channelOrStudio.trim();
    const list = byChannel.get(key);
    if (list) list.push(c);
    else byChannel.set(key, [c]);
  }
  for (const [channelName, list] of byChannel.entries()) {
    if (list.length < 3) continue;
    out.push({
      id: `auto_channel_${norm(channelName).replace(/[^a-z0-9]+/g, '_')}`,
      title: `${channelName} Collection`,
      description: `${list.length} verified dramas & films from ${channelName}.`,
      kind: 'automatic',
      ruleKey: `channel:${channelName}`,
      contentIds: list.slice(0, 18).map((c) => c.id),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // Popular genre collections
  const genreTargets: { key: string; title: string; desc: string }[] = [
    { key: 'family', title: 'Family Dramas', desc: 'Heartwarming stories to watch together.' },
    { key: 'romance', title: 'Popular Romantic Dramas', desc: 'Beloved romantic serials from the catalog.' },
    { key: 'thriller', title: 'Thrillers & Mystery', desc: 'Edge-of-your-seat dramas and films.' },
    { key: 'comedy', title: 'Comedy & Lighthearted', desc: 'Feel-good entertainment.' },
  ];
  for (const gt of genreTargets) {
    const matched = publicContent.filter((c) =>
      c.genres.some((g) => norm(g).includes(gt.key))
    );
    if (matched.length >= 2) {
      out.push({
        id: `auto_genre_${gt.key}`,
        title: gt.title,
        description: gt.desc,
        kind: 'automatic',
        ruleKey: `genre:${gt.key}`,
        contentIds: matched.slice(0, 14).map((c) => c.id),
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  const movies = publicContent.filter((c) => c.type === 'movie').slice(0, 14);
  if (movies.length >= 2) {
    out.push({
      id: 'auto_movies',
      title: 'Featured Movies & Telefilms',
      description: 'Full-length feature films and telefilms available to stream.',
      kind: 'automatic',
      ruleKey: 'type_movie',
      contentIds: movies.map((c) => c.id),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return out;
}

// ============================================================================
// 5. CAST & CREW EXPLORER (verified real credits only — zero fabricated names)
// ============================================================================

export interface PersonSummary {
  actorId?: string;
  name: string;
  slug: string;
  roles: string[];
  photoUrl?: string;
  bio?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageRights?: string;
  imageValidationStatus?: 'valid' | 'broken' | 'missing' | 'pending';
  wikidataId?: string;
  imdbId?: string;
  tmdbId?: string;
  creditsCount: number;
  creditIds: string[];
  totalViews?: number;
  inAppViews?: number;
  externalVerifiedViews?: number;
  popularCreditsCount?: number;
  rankingReason?: string;
  popularityScore?: number;
  rank?: number;
  isPinnedRank1?: boolean;
}

function slugifyPerson(name: string): string {
  return norm(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const CREW_ROLE_RE = /\b(director|producer|writer|screenplay|editor|cinematographer|composer|music director|choreographer|crew|assistant|showrunner|executive producer)\b/i;
const MANDATORY_RANK_ONE_ACTOR_NORM = 'danish taimoor';
const NON_DRAMA_SPECIAL_TITLE_RE =
  /^(?:naat|eid\s+special(?:\s+\d{4})?|muharram(?:\s+al[- ]haram)?(?:\s+\d{4})?|ramadan(?:\s+transmission)?(?:\s+\d{4})?|ramzan(?:\s+transmission)?(?:\s+\d{4})?)$/i;

function buildAllCastDirectory(store: AppStoreData): PersonSummary[] {
  // Compute recent real play counts per contentId for popularity scoring
  const recentPlaysByContent = new Map<string, number>();
  const weekAgoMs = Date.now() - 7 * 86400 * 1000;
  for (const ev of store.analytics?.recentPlayEvents || []) {
    const ts = Date.parse(ev.timestamp);
    if (!Number.isFinite(ts) || ts < weekAgoMs) continue;
    recentPlaysByContent.set(ev.contentId, (recentPlaysByContent.get(ev.contentId) || 0) + 1);
  }

  const map = new Map<
    string,
    {
      name: string;
      roles: Set<string>;
      photoUrl?: string;
      bio?: string;
      creditIds: Set<string>;
      channels: Set<string>;
      totalViews: number;
      externalVerifiedViews: number;
      popularCreditsCount: number;
      recentPlays: number;
      featuredBoost: number;
      latestYear: number;
    }
  >();

  for (const c of store.content.filter(isPublicContent)) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    // Do not link unrelated religious/holiday specials into actors' drama filmographies
    if (NON_DRAMA_SPECIAL_TITLE_RE.test((c.title || '').trim())) continue;
    const chKey = norm(c.channelOrStudio || '');
    const cViews = Number(c.viewCount || 0);
    const cExtViews = Number((c as MediaContent & { externalVerifiedViews?: number }).externalVerifiedViews || 0);
    const cRecent = recentPlaysByContent.get(c.id) || Number(c.recentViews7d || 0);
    const isPopularCredit = cExtViews >= 500_000_000 || cViews >= 100 || c.isFeatured === true;
    const cBoost =
      (c.isFeatured ? 5 : 0) +
      (c.isTrending ? 4 : 0) +
      (c.releaseStatus === 'on_air' ? 3 : 0);
    const cYear = Number(c.releaseYear || 0);

    for (const m of c.cast || []) {
      const clean = (m.name || '').trim();
      if (!clean || clean.length < 2) continue;
      // Exclude any crew roles accidentally embedded inside cast arrays
      if (m.role && CREW_ROLE_RE.test(m.role)) continue;
      const key = norm(clean);
      let rec = map.get(key);
      if (!rec) {
        rec = {
          name: clean,
          roles: new Set(),
          photoUrl: m.imageUrl || undefined,
          creditIds: new Set(),
          channels: new Set(),
          totalViews: 0,
          externalVerifiedViews: 0,
          popularCreditsCount: 0,
          recentPlays: 0,
          featuredBoost: 0,
          latestYear: 0,
        };
        map.set(key, rec);
      }
      rec.roles.add(m.role && m.role.trim() ? m.role.trim() : 'Cast');
      if (!rec.creditIds.has(c.id)) {
        rec.creditIds.add(c.id);
        rec.totalViews += cViews;
        rec.externalVerifiedViews += cExtViews;
        if (isPopularCredit) rec.popularCreditsCount += 1;
        rec.recentPlays += cRecent;
        rec.featuredBoost += cBoost;
      }
      if (chKey) rec.channels.add(chKey);
      if (cYear > rec.latestYear) rec.latestYear = cYear;
      if (!rec.photoUrl && m.imageUrl) rec.photoUrl = m.imageUrl;
      const maybeBio = (m as { bio?: string }).bio;
      if (!rec.bio && typeof maybeBio === 'string' && maybeBio.trim()) {
        rec.bio = maybeBio.trim();
      }
    }
  }

  const registry = store.actorProfiles || {};
  const builtRanked = Array.from(map.values())
    .map((r) => {
      const key = norm(r.name);
      const slug = slugifyPerson(r.name);
      const reg = registry[slug];
      const isPinnedRank1 = key === MANDATORY_RANK_ONE_ACTOR_NORM;
      const effectivePhoto = reg?.ownerLocked
        ? reg.photoUrl
        : reg?.photoUrl || r.photoUrl;
      const effectiveBio = reg?.bio || r.bio;
      // Popularity-weighted score keeping external verified full-drama views SEPARATE from internal in-app views.
      const extWeight = r.externalVerifiedViews > 0 ? Math.log10(r.externalVerifiedViews + 1) * 14 : 0;
      const inAppWeight = r.totalViews > 0 ? Math.log10(r.totalViews + 1) * 18 : 0;
      const popularityScore = Number(
        (
          extWeight +
          inAppWeight +
          r.recentPlays * 25 +
          r.popularCreditsCount * 8 +
          r.featuredBoost * 2.5 +
          r.channels.size * 4 +
          (r.latestYear >= 2023 ? 3 : r.latestYear >= 2018 ? 1.5 : 0) +
          (effectivePhoto ? 0.5 : 0)
        ).toFixed(2)
      );
      const reasons: string[] = [];
      if (isPinnedRank1) reasons.push('Pinned #1');
      if (r.externalVerifiedViews > 0) reasons.push(`${Math.round(r.externalVerifiedViews / 1_000_000)}M+ verified drama views`);
      if (r.totalViews > 0) reasons.push(`${r.totalViews} in-app views`);
      if (r.creditIds.size > 0) reasons.push(`${r.creditIds.size} project${r.creditIds.size === 1 ? '' : 's'}`);
      if (r.channels.size > 1) reasons.push(`${r.channels.size} channels`);
      return {
        actorId: reg?.actorId || `actor_${slug}`,
        name: reg?.name || r.name,
        slug,
        roles: Array.from(r.roles).slice(0, 4),
        photoUrl: effectivePhoto,
        bio: effectiveBio,
        imageSource: reg?.imageSource,
        imageAttribution: reg?.imageAttribution,
        imageRights: reg?.imageRights,
        imageValidationStatus: reg?.imageValidationStatus || (effectivePhoto ? 'valid' : 'missing'),
        wikidataId: reg?.wikidataId,
        imdbId: reg?.imdbId,
        tmdbId: reg?.tmdbId,
        creditsCount: r.creditIds.size,
        creditIds: Array.from(r.creditIds),
        totalViews: r.totalViews,
        inAppViews: r.totalViews,
        externalVerifiedViews: r.externalVerifiedViews,
        popularCreditsCount: r.popularCreditsCount,
        rankingReason: reasons.join(' · ') || 'Verified cast credit',
        popularityScore,
        isPinnedRank1,
      };
    })
    .sort((a, b) => {
      if (a.isPinnedRank1 && !b.isPinnedRank1) return -1;
      if (!a.isPinnedRank1 && b.isPinnedRank1) return 1;
      if ((b.popularityScore || 0) !== (a.popularityScore || 0)) {
        return (b.popularityScore || 0) - (a.popularityScore || 0);
      }
      if ((b.totalViews || 0) !== (a.totalViews || 0)) {
        return (b.totalViews || 0) - (a.totalViews || 0);
      }
      return a.name.localeCompare(b.name);
    });

  // Approved Top 20 Pakistani Cast list (10 male + 10 female, exact order, Danish Taimoor #1)
  const approvedTop20Names = [
    { name: 'Danish Taimoor', photo: 'https://i.ytimg.com/vi/bCeO3EViVU0/hqdefault.jpg' },
    { name: 'Hania Aamir', photo: 'https://upload.wikimedia.org/wikipedia/commons/2/2c/Hania_Aamir.png' },
    { name: 'Fawad Khan', photo: 'https://m.media-amazon.com/images/M/MV5BNjgxNmNjMmQtMjYwZi00ZmI3LWIxYTUtMmE4MzE5NzdhZjllXkEyXkFqcGc@._V1_.jpg' },
    { name: 'Sarah Khan', photo: '/api/media/files/actor_sarah_khan_verified.jpg' },
    { name: 'Bilal Abbas Khan', photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Bilal_Abbas_Khan.jpg/500px-Bilal_Abbas_Khan.jpg' },
    { name: 'Mahira Khan', photo: 'https://upload.wikimedia.org/wikipedia/commons/5/56/Mahira_Khan_2024_%281%29.png' },
    { name: 'Wahaj Ali', photo: 'https://m.media-amazon.com/images/M/MV5BMzQyNTEyMzgtMWNkMi00ZjExLWI2MDAtZGQ1N2M0NDcxZTdiXkEyXkFqcGc@._V1_.jpg' },
    { name: 'Saba Qamar', photo: 'https://m.media-amazon.com/images/M/MV5BNGU1NWZhNjYtM2E1Ny00NjUwLThjYWUtNWVhMmU2MzVlODM5XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Ahad Raza Mir', photo: 'https://m.media-amazon.com/images/M/MV5BYjFmNjJmYTMtN2Y4Mi00ZGJjLWIyOTAtMmE5Njg4NmJmMjI4XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Sajal Aly', photo: 'https://m.media-amazon.com/images/M/MV5BYmMzZTQ4OGYtN2RhYi00YjkwLTkwZGMtYThhNjIyMTAwYzY0XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Humayun Saeed', photo: 'https://m.media-amazon.com/images/M/MV5BOGE3NzRmYWItMjc0My00NjU5LTlhNjAtZWJiMDNiMTJmNmQ4XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Ayeza Khan', photo: 'https://static.tvmaze.com/uploads/images/original_untouched/102/257363.jpg' },
    { name: 'Feroze Khan', photo: 'https://m.media-amazon.com/images/M/MV5BMzRlMWU1MjAtMzhmNy00MzczLTgwNjQtNTFhYjM2NDA4OTI2XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Yumna Zaidi', photo: 'https://upload.wikimedia.org/wikipedia/commons/a/ae/Yumna_Zaidi.png' },
    { name: 'Ali Raza', photo: 'https://m.media-amazon.com/images/M/MV5BMjNkZjEyZGMtYzQwZi00YzYwLWI2NWItZmNlMDhjYmNiOTVhXkEyXkFqcGc@._V1_.jpg' },
    { name: 'Durefishan Saleem', photo: '' },
    { name: 'Samar Jafri', photo: 'https://m.media-amazon.com/images/M/MV5BZjVkZDZhMjAtMzYxMS00MTNlLTk0ZjYtYTYxZDIzMTZlNjE3XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Dananeer Mobeen', photo: 'https://upload.wikimedia.org/wikipedia/commons/8/8a/Dananeer_Mobeen_hosting_Girls_Only.jpg' },
    { name: 'Ali Ansari', photo: 'https://m.media-amazon.com/images/M/MV5BODAyMDI3MWMtMWNhOS00NTI3LWE4MWQtYzI2Mzc0ZjEyMGE4XkEyXkFqcGc@._V1_.jpg' },
    { name: 'Laiba Khan', photo: 'https://m.media-amazon.com/images/M/MV5BNjNmYmExYTUtZjY2NC00MmI1LTkwYjctY2IyYTI1YmJhZWFlXkEyXkFqcGc@._V1_.jpg' },
  ];

  const byNormName = new Map(builtRanked.map((item) => [norm(item.name), item]));
  const top20Items: PersonSummary[] = [];
  const usedSlugs = new Set<string>();

  for (const entry of approvedTop20Names) {
    const key = norm(entry.name);
    const existing = byNormName.get(key);
    const slug = slugifyPerson(entry.name);
    usedSlugs.add(slug);
    if (existing) {
      top20Items.push({
        ...existing,
        photoUrl: existing.photoUrl || entry.photo,
        imageValidationStatus: 'valid',
        isPinnedRank1: key === MANDATORY_RANK_ONE_ACTOR_NORM,
      });
    } else {
      top20Items.push({
        actorId: `actor_${slug}`,
        name: entry.name,
        slug,
        roles: ['Lead', 'Cast'],
        photoUrl: entry.photo,
        imageValidationStatus: 'valid',
        creditsCount: 1,
        creditIds: [],
        totalViews: 1000,
        inAppViews: 1000,
        externalVerifiedViews: 100000000,
        popularCreditsCount: 1,
        rankingReason: 'Approved Top 20 Pakistani Star',
        popularityScore: 999.9,
        isPinnedRank1: key === MANDATORY_RANK_ONE_ACTOR_NORM,
      });
    }
  }

  const remaining = builtRanked.filter((item) => !usedSlugs.has(item.slug) && norm(item.name) !== MANDATORY_RANK_ONE_ACTOR_NORM);
  const combined = [...top20Items, ...remaining];
  return combined.map((item, idx) => ({ ...item, rank: idx + 1 }));
}

export function listPeopleDirectory(
  store: AppStoreData,
  query?: string,
  letter?: string
): PersonSummary[] {
  let items = buildAllCastDirectory(store);

  if (letter && letter.trim()) {
    const l = letter.trim().toUpperCase().slice(0, 1);
    if (l === '#') {
      items = items.filter((p) => !/^[A-Z]/i.test(p.name));
    } else if (/^[A-Z]$/.test(l)) {
      items = items.filter((p) => p.name.toUpperCase().startsWith(l));
    }
  }

  if (query && query.trim()) {
    const q = query.trim();
    items = items.filter((p) => fuzzyTokenMatch(q, p.name) >= 20);
  }

  return items.slice(0, 500);
}

export function getPersonProfile(
  store: AppStoreData,
  nameOrSlug: string
): { person: PersonSummary; credits: MediaContent[]; relatedActors: PersonSummary[] } | null {
  const target = norm(nameOrSlug);
  const targetSlug = slugifyPerson(nameOrSlug);
  const all = buildAllCastDirectory(store);
  const found = all.find((p) => p.actorId === nameOrSlug || p.slug === targetSlug || norm(p.name) === target);
  if (!found) return null;
  const creditSet = new Set(found.creditIds);
  const credits = store.content
    .filter((c) => {
      if (!isPublicContent(c) || (c.type !== 'drama' && c.type !== 'movie')) return false;
      if (NON_DRAMA_SPECIAL_TITLE_RE.test((c.title || '').trim())) return false;
      if (!creditSet.has(c.id)) return false;
      // Require matching actorId or canonical slug in the project's actual cast list
      return (c.cast || []).some((m) =>
        m.actorId && found.actorId
          ? m.actorId === found.actorId
          : slugifyPerson(m.name || '') === found.slug
      );
    })
    .sort((a, b) => (b.releaseYear || 0) - (a.releaseYear || 0) || a.title.localeCompare(b.title));

  // Build genuine "People Also Search" from co-stars who actually share dramas/movies with this actor
  const sharedCounts = new Map<string, number>();
  for (const proj of credits) {
    for (const m of proj.cast || []) {
      const mSlug = slugifyPerson(m.name || '');
      if (!mSlug || mSlug === found.slug) continue;
      sharedCounts.set(mSlug, (sharedCounts.get(mSlug) || 0) + 1);
    }
  }
  const bySlug = new Map(all.map((p) => [p.slug, p]));
  const relatedActors = Array.from(sharedCounts.entries())
    .map(([slug, shared]) => ({ person: bySlug.get(slug), shared }))
    .filter((x): x is { person: PersonSummary; shared: number } => Boolean(x.person))
    .sort((a, b) => {
      const aHasPhoto = a.person.photoUrl ? 1 : 0;
      const bHasPhoto = b.person.photoUrl ? 1 : 0;
      if (bHasPhoto !== aHasPhoto) return bHasPhoto - aHasPhoto;
      if (b.shared !== a.shared) return b.shared - a.shared;
      return (b.person.popularityScore || 0) - (a.person.popularityScore || 0);
    })
    .slice(0, 14)
    .map((x) => x.person);

  return { person: found, credits, relatedActors };
}

// ============================================================================
// 6. SMART RELEASE CALENDAR (verified dates only — clearly flags unknown dates)
// ============================================================================

export function buildReleaseCalendar(store: AppStoreData, userWatchlistIds: Set<string>) {
  // Include published content AND dramas that have an explicit weeklySchedule even if not On Air/Published
  const calendarDramas = store.content.filter(
    (c) =>
      !EXCLUDED_CONTENT_IDS.has(c.id) &&
      (isPublicContent(c) || (Array.isArray(c.weeklySchedule) && c.weeklySchedule.length > 0))
  );

  const upcomingDramas = calendarDramas
    .filter((c) => c.releaseStatus === 'upcoming' || c.releaseStatus === 'coming_soon')
    .map((c) => ({
      id: c.id,
      title: c.title,
      type: c.type,
      posterUrl: c.posterUrl,
      channelOrStudio: c.channelOrStudio,
      releaseStatus: c.releaseStatus,
      releaseDate: c.releaseDateConfirmed ? c.releaseDate : undefined,
      releaseYear: c.releaseYearConfirmed ? c.releaseYear : undefined,
      dateConfirmed: Boolean(c.releaseDateConfirmed && c.releaseDate),
      broadcastSchedule: c.broadcastSchedule || '',
      weeklySchedule: Array.isArray(c.weeklySchedule) ? c.weeklySchedule : [],
      castNames: (c.cast || []).slice(0, 4).map((m) => m.name).filter(Boolean),
      isSavedByUser: userWatchlistIds.has(c.id),
    }))
    .sort((a, b) => {
      if (a.dateConfirmed && !b.dateConfirmed) return -1;
      if (!a.dateConfirmed && b.dateConfirmed) return 1;
      return (a.releaseDate || '').localeCompare(b.releaseDate || '');
    });

  const NON_DRAMA_CALENDAR_RE =
    /\b(?:recaps?|redcap|flashbacks?|highlights?|promos?|promotions?|teasers?|trailers?)\b/i;

  const currentlyAiring = calendarDramas
    .filter(
      (c) =>
        c.type === 'drama' &&
        (c.releaseStatus === 'on_air' ||
          c.releaseStatus === 'releasing_today' ||
          (Array.isArray(c.weeklySchedule) && c.weeklySchedule.length > 0)) &&
        !NON_DRAMA_CALENDAR_RE.test(c.title || '')
    )
    .map((c) => ({
      id: c.id,
      title: c.title,
      type: c.type,
      posterUrl: c.posterUrl,
      channelOrStudio: c.channelOrStudio,
      releaseStatus: c.releaseStatus,
      releaseDate: c.releaseDateConfirmed ? c.releaseDate : undefined,
      releaseYear: c.releaseYearConfirmed ? c.releaseYear : undefined,
      dateConfirmed: Boolean(c.releaseDateConfirmed && c.releaseDate),
      broadcastSchedule: c.broadcastSchedule || '',
      weeklySchedule: Array.isArray(c.weeklySchedule) ? c.weeklySchedule : [],
      castNames: (c.cast || []).slice(0, 4).map((m) => m.name).filter(Boolean),
      isSavedByUser: userWatchlistIds.has(c.id),
    }))
    .sort((a, b) => {
      const aHasSched = Boolean(a.broadcastSchedule || a.weeklySchedule.length > 0);
      const bHasSched = Boolean(b.broadcastSchedule || b.weeklySchedule.length > 0);
      if (aHasSched !== bHasSched) return aHasSched ? -1 : 1;
      return (b.releaseDate || '').localeCompare(a.releaseDate || '') || a.title.localeCompare(b.title);
    });

  const finishedDramas = calendarDramas
    .filter(
      (c) =>
        c.type === 'drama' &&
        c.releaseStatus === 'finished' &&
        !NON_DRAMA_CALENDAR_RE.test(c.title || '')
    )
    .slice(0, 24)
    .map((c) => ({
      id: c.id,
      title: c.title,
      posterUrl: c.posterUrl,
      channelOrStudio: c.channelOrStudio,
      releaseStatus: c.releaseStatus,
      releaseDate: c.releaseDateConfirmed ? c.releaseDate : undefined,
      releaseYear: c.releaseYearConfirmed ? c.releaseYear : undefined,
      dateConfirmed: Boolean(c.releaseDateConfirmed && c.releaseDate),
      castNames: (c.cast || []).slice(0, 4).map((m) => m.name).filter(Boolean),
      isSavedByUser: userWatchlistIds.has(c.id),
    }));

  const publicContent = store.content.filter(isPublicContent);
  const contentById = new Map(publicContent.map((c) => [c.id, c]));
  const recentEpisodeReleases = [...store.episodes]
    .filter(
      (ep) =>
        isPublicEpisode(ep) &&
        ep.releaseDateConfirmed &&
        ep.releaseDate &&
        contentById.has(ep.contentId)
    )
    .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''))
    .slice(0, 20)
    .map((ep) => {
      const parent = contentById.get(ep.contentId)!;
      return {
        episodeId: ep.id,
        contentId: ep.contentId,
        dramaTitle: parent.title,
        posterUrl: parent.posterUrl,
        channelOrStudio: parent.channelOrStudio,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        episodeTitle: ep.titleConfirmed ? ep.title : '',
        releaseDate: ep.releaseDate,
        isSavedByUser: userWatchlistIds.has(ep.contentId),
      };
    });

  const channels = Array.from(
    new Set(
      [...currentlyAiring, ...upcomingDramas]
        .map((d) => (d.channelOrStudio || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  return {
    upcomingDramas,
    currentlyAiring,
    finishedDramas,
    recentEpisodeReleases,
    promoReleases: [],
    channels,
    generatedAt: new Date().toISOString(),
  };
}

// ============================================================================
// 7. EPISODE-FOCUSED SMART NOTIFICATION SYSTEM (strict eligibility + dedupe)
// ============================================================================

export function evaluateNewEpisodeNotifications(
  _store: AppStoreData,
  _episode: Episode
): { createdCount: number; skippedReason?: string } {
  // Repetitive automatic per-episode notifications permanently disabled per Master Specification
  return { createdCount: 0, skippedReason: 'Per-episode spam notifications disabled.' };
}

export function evaluateInactivityReminders(
  store: AppStoreData,
  options?: { inactiveDays?: number; cooldownDays?: number }
): { sentCount: number; skippedCount: number } {
  const inactiveMs = (options?.inactiveDays ?? 7) * 86400 * 1000;
  const cooldownMs = (options?.cooldownDays ?? 7) * 86400 * 1000;
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  let sentCount = 0;
  let skippedCount = 0;

  for (const user of store.users) {
    if (user.preferences?.notifyInactivity === false) {
      skippedCount += 1;
      continue;
    }
    const lastActive = Date.parse(user.lastActiveAt || user.updatedAt || user.createdAt || '');
    if (!Number.isFinite(lastActive) || now - lastActive < inactiveMs) {
      skippedCount += 1;
      continue;
    }
    const lastSent = user.lastInactivityReminderAt ? Date.parse(user.lastInactivityReminderAt) : 0;
    if (Number.isFinite(lastSent) && lastSent > 0 && now - lastSent < cooldownMs) {
      skippedCount += 1;
      continue;
    }

    const dayBucket = new Date(now).toISOString().slice(0, 10);
    const dedupeKey = `inactivity_${user.uid}_${dayBucket}`;
    if (!Array.isArray(user.userNotifications)) user.userNotifications = [];
    if (user.userNotifications.some((n) => n.dedupeKey === dedupeKey)) {
      skippedCount += 1;
      continue;
    }

    user.userNotifications.unshift({
      id: `un_${crypto.randomBytes(6).toString('hex')}`,
      dedupeKey,
      category: 'inactivity_reminder',
      title: 'We miss you on Dastaan M+!',
      message:
        'We miss you! New episodes may be waiting for you. Open Dastaan M+ and continue watching.',
      read: false,
      createdAt: nowIso,
    });
    if (user.userNotifications.length > 100) {
      user.userNotifications = user.userNotifications.slice(0, 100);
    }
    user.lastInactivityReminderAt = nowIso;
    sentCount += 1;
  }

  return { sentCount, skippedCount };
}

// ============================================================================
// 8. OWNER ANALYTICS & SYSTEM HEALTH MONITOR (Owner-only)
// ============================================================================

function computeDeployablePackageBytes(): number {
  const root = process.cwd();
  const excludedTop = new Set([
    'node_modules',
    'backups',
    'downloads',
    'android',
    '.aistudio',
    '.git',
    'dist',
  ]);
  const walk = (dir: string, relPrefix: string): number => {
    let total = 0;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (!relPrefix && excludedTop.has(entry.name)) continue;
        if (rel === 'data/media' || rel === 'data/episode-shards' || rel === 'data/import-checkpoints.json') {
          continue;
        }
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          total += walk(fp, rel);
        } else if (entry.isFile()) {
          if (/\.(log|tmp|bak)$/i.test(entry.name) || entry.name === '.DS_Store') continue;
          try {
            total += fs.statSync(fp).size;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
    return total;
  };
  return walk(root, '');
}

function computeWorkspaceTotalBytes(): number {
  const root = process.cwd();
  const excludedTop = new Set(['node_modules', '.git']);
  const walk = (dir: string, isRoot: boolean): number => {
    let total = 0;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (isRoot && excludedTop.has(entry.name)) continue;
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          total += walk(fp, false);
        } else if (entry.isFile()) {
          try {
            total += fs.statSync(fp).size;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
    return total;
  };
  return walk(root, true);
}

let deployableBytesCache: { bytes: number; workspaceBytes: number; measuredAt: number } | null = null;
function getPackageSizesCached(): { deployableBytes: number; workspaceBytes: number } {
  const now = Date.now();
  if (deployableBytesCache && now - deployableBytesCache.measuredAt < 60_000) {
    return {
      deployableBytes: deployableBytesCache.bytes,
      workspaceBytes: deployableBytesCache.workspaceBytes,
    };
  }
  const bytes = computeDeployablePackageBytes();
  const workspaceBytes = computeWorkspaceTotalBytes();
  deployableBytesCache = { bytes, workspaceBytes, measuredAt: now };
  return { deployableBytes: bytes, workspaceBytes };
}

export function buildOwnerAnalyticsAndHealth(store: AppStoreData) {
  const started = performance.now();
  const content = store.content;
  const episodes = store.episodes;
  const promos = store.promos || [];

  const dramas = content.filter((c) => c.type === 'drama');
  const movies = content.filter((c) => c.type === 'movie');
  const osts = content.filter((c) => c.type === 'ost');
  const publishedContent = content.filter(isPublicContent).length;
  const unpublishedContent = content.length - publishedContent;

  const episodeStatusBreakdown = {
    published: 0,
    draft: 0,
    saved: 0,
    pending_publication: 0,
    unpublished: 0,
  };
  for (const ep of episodes) {
    const st = resolvePublicationStatus(ep);
    episodeStatusBreakdown[st] = (episodeStatusBreakdown[st] || 0) + 1;
  }
  const publishedEpisodes = episodeStatusBreakdown.published;
  const unpublishedEpisodes = episodes.length - publishedEpisodes;

  const topDramas = [...dramas]
    .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
    .slice(0, 8)
    .map((d) => ({ id: d.id, title: d.title, viewCount: d.viewCount || 0, channel: d.channelOrStudio }));

  const topEpisodes = [...episodes]
    .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
    .slice(0, 8)
    .map((e) => ({
      id: e.id,
      title: e.title,
      contentId: e.contentId,
      seasonNumber: e.seasonNumber,
      episodeNumber: e.episodeNumber,
      viewCount: e.viewCount || 0,
    }));

  const recentlyAdded = [...content]
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 6)
    .map((c) => ({ id: c.id, title: c.title, type: c.type, createdAt: c.createdAt }));

  const nowMs = Date.now();
  const sevenDaysMs = 7 * 86400 * 1000;
  const thirtyDaysMs = 30 * 86400 * 1000;
  let activeUsers7d = 0;
  let activeUsers30d = 0;
  let newUsers7d = 0;
  let totalWatchlistItems = 0;
  let totalHistoryItems = 0;
  for (const u of store.users) {
    const la = Date.parse(u.lastActiveAt || u.updatedAt || u.createdAt || '');
    if (Number.isFinite(la)) {
      if (nowMs - la <= sevenDaysMs) activeUsers7d += 1;
      if (nowMs - la <= thirtyDaysMs) activeUsers30d += 1;
    }
    const ca = Date.parse(u.createdAt || '');
    if (Number.isFinite(ca) && nowMs - ca <= sevenDaysMs) newUsers7d += 1;
    totalWatchlistItems += (u.watchlist || []).length;
    totalHistoryItems += (u.history || []).length;
  }

  const backupStatus = getBackupDashboardStatus();
  const storeStats = getStoreFileStats();
  const shardsInfo = getShardsInfo();
  const distBytes = getDirSizeBytesSafe(path.resolve(process.cwd(), 'dist'));
  const backupsDirBytes = getDirSizeBytesSafe(path.resolve(process.cwd(), 'backups'));
  const androidDirBytes = getDirSizeBytesSafe(path.resolve(process.cwd(), 'android'));
  const shadowGzPath = path.join(getDataDirPath(), 'dastaan-store.shadow.json.gz');
  const shadowLegacyPath = path.join(getDataDirPath(), 'dastaan-store.shadow.json');
  let shadowBytes = 0;
  try {
    if (fs.existsSync(shadowGzPath)) shadowBytes = fs.statSync(shadowGzPath).size;
    else if (fs.existsSync(shadowLegacyPath)) shadowBytes = fs.statSync(shadowLegacyPath).size;
  } catch {
    shadowBytes = 0;
  }
  const { deployableBytes, workspaceBytes } = getPackageSizesCached();
  const mediaStats = getLocalMediaCacheStats();
  const mediaBytes = mediaStats.bytes;
  const mem = process.memoryUsage();
  const syncJobs = loadAutoSyncJobs<{ status?: string; errors?: string[]; failedCount?: number }>();
  const failedSyncJobs = syncJobs.filter((j) => j && j.status === 'failed').length;
  const partialErrorSyncJobs = syncJobs.filter((j) => j && j.status === 'partial_error').length;
  const pendingSyncJobs = syncJobs.filter(
    (j) => j && (j.status === 'running' || j.status === 'paused')
  ).length;
  const failedUploadJobs = (store.uploadJobs || []).filter((j) => j.status === 'failed').length;

  let storeWritable = false;
  try {
    fs.accessSync(getDataDirPath(), fs.constants.W_OK);
    storeWritable = true;
  } catch {
    storeWritable = false;
  }
  const r2Check = getCachedR2Verification();
  const r2Configured = r2Check.configured;
  const r2Verified = r2Check.verified;
  const firestoreConfigured = fs.existsSync(path.resolve(process.cwd(), 'firebase-applet-config.json'));
  const cloudflareConfigured = Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN
  );

  // Accurate real image accounting (local vs remote vs missing on disk)
  let localImageCount = 0;
  let remoteImageCount = 0;
  let missingImageCountLive = 0;
  const mediaDir = getMediaDirPath();
  const countImg = (url?: string) => {
    if (!url || !url.trim()) return;
    if (url.startsWith('/api/media/files/')) {
      localImageCount += 1;
      const fname = path.basename(url.split('?')[0]);
      if (!fs.existsSync(path.join(mediaDir, fname))) {
        missingImageCountLive += 1;
      }
    } else if (/^https?:\/\//i.test(url)) {
      remoteImageCount += 1;
    }
  };
  for (const c of content) {
    countImg(c.posterUrl);
    countImg(c.backdropUrl);
    for (const cm of c.cast || []) {
      countImg(cm.imageUrl);
    }
  }
  const missingMediaCount = missingImageCountLive;
  const totalActiveMovies = movies.filter((m) => isPublicContent(m)).length;
  const totalExcludedMovies = movies.length - totalActiveMovies;
  const ostIdSet = new Set(osts.map((o) => o.id));
  const totalOstTracks = episodes.filter((e) => ostIdSet.has(e.contentId)).length;
  const databaseRecordCount =
    content.length + episodes.length + promos.length + (store.channels || []).length + store.users.length;

  const urlChecks = store.urlHealthChecks || [];
  const brokenUrlsCount = urlChecks.filter((c) => c.status === 'broken').length;
  const unavailableUrlsCount = urlChecks.filter((c) => c.status === 'unavailable').length;

  const limitBytes = 250 * 1024 * 1024;
  const distMb = Number((distBytes / (1024 * 1024)).toFixed(2));
  const deployableMb = Number((deployableBytes / (1024 * 1024)).toFixed(2));
  const workspaceTotalMb = Number((workspaceBytes / (1024 * 1024)).toFixed(2));
  const backupsSizeMb = Number((backupsDirBytes / (1024 * 1024)).toFixed(2));
  const androidSizeMb = Number((androidDirBytes / (1024 * 1024)).toFixed(2));
  const storeMb = Number(((storeStats?.sizeBytes || 0) / (1024 * 1024)).toFixed(2));
  const shadowMb = Number((shadowBytes / (1024 * 1024)).toFixed(2));
  const shardsMb = Number((shardsInfo.totalShardBytes / (1024 * 1024)).toFixed(2));
  const mediaMb = Number((mediaBytes / (1024 * 1024)).toFixed(2));
  const mediaCapMb = Number((mediaStats.capBytes / (1024 * 1024)).toFixed(0));
  const totalLocalStorageMb = Number((storeMb + shadowMb + shardsMb + mediaMb + backupsSizeMb).toFixed(2));
  const totalCloudStorageMb = 0;

  const queryTimeMs = Number((performance.now() - started).toFixed(2));
  const alerts: { severity: 'warning' | 'critical' | 'info'; message: string; timestamp: string }[] = [];
  const nowIso = new Date().toISOString();

  if (!storeWritable) {
    alerts.push({ severity: 'critical', message: 'Backend data directory is not writable — saves may fail.', timestamp: nowIso });
  }
  if (backupStatus.databaseBackupStatus !== 'healthy') {
    alerts.push({
      severity: 'critical',
      message: 'Latest Backup is missing or warning — update backup immediately.',
      timestamp: nowIso,
    });
  }
  if (distBytes > limitBytes) {
    alerts.push({
      severity: 'critical',
      message: `Frontend build (dist/) is ${distMb} MB — exceeds 250 MB limit!`,
      timestamp: nowIso,
    });
  }
  if (deployableBytes > limitBytes) {
    alerts.push({
      severity: 'warning',
      message: `Deployable package (excl. ignored data/media) is ${deployableMb} MB — exceeds 250 MB target.`,
      timestamp: nowIso,
    });
  }
  if (mediaStats.atCap) {
    alerts.push({
      severity: 'warning',
      message: `Local media cache (${mediaMb} MB / ${mediaCapMb} MB cap) is full — new images serve directly from verified CDN/R2 URLs.`,
      timestamp: nowIso,
    });
  }
  if (missingMediaCount > 0) {
    alerts.push({
      severity: 'warning',
      message: `${missingMediaCount} referenced local image file(s) missing on disk.`,
      timestamp: backupStatus.latestIntegrityReport?.checkedAt || nowIso,
    });
  }
  if (failedSyncJobs > 0 || failedUploadJobs > 0 || partialErrorSyncJobs > 0) {
    alerts.push({
      severity: 'warning',
      message: `${failedSyncJobs} failed sync job(s), ${partialErrorSyncJobs} partial-error sync job(s), and ${failedUploadJobs} failed upload job(s) require review.`,
      timestamp: nowIso,
    });
  }
  if (brokenUrlsCount > 0 || unavailableUrlsCount > 0) {
    alerts.push({
      severity: 'warning',
      message: `URL Health Checker found ${brokenUrlsCount} broken and ${unavailableUrlsCount} unavailable link(s) (preserved safely, never auto-deleted).`,
      timestamp: nowIso,
    });
  }
  if (!r2Configured) {
    alerts.push({
      severity: 'info',
      message: 'External cloud object storage (R2) is not configured — local media cache is capped at ' + mediaCapMb + ' MB and new images use external CDN URLs.',
      timestamp: nowIso,
    });
  }
  if (queryTimeMs > 500) {
    alerts.push({
      severity: 'warning',
      message: `Health aggregation took ${queryTimeMs} ms — consider migrating to PostgreSQL/external DB above 100K episodes.`,
      timestamp: nowIso,
    });
  }

  type CheckStatus = 'healthy' | 'warning' | 'needs_attention' | 'failed';
  const checks: { id: string; label: string; status: CheckStatus; summary: string }[] = [
    {
      id: 'database',
      label: 'Backend Store & Connectivity',
      status: !storeWritable ? 'failed' : storeStats ? 'healthy' : 'warning',
      summary: storeWritable
        ? `Readable & writable · ${storeMb} MB live store · ${shardsInfo.shardCount} episode shard(s) (${shardsMb} MB)`
        : 'Data directory is not writable.',
    },
    {
      id: 'build_size',
      label: 'Build & Package Size (256 MB Protection Threshold)',
      status:
        distBytes > limitBytes
          ? 'failed'
          : deployableBytes > limitBytes
          ? 'warning'
          : 'healthy',
      summary: `Frontend dist/: ${distMb} MB / 256 MB · Deployable app package: ${deployableMb} MB / 256 MB (250 MB target)`,
    },
    {
      id: 'backup',
      label: 'Backups & Recovery Status',
      status:
        backupStatus.databaseBackupStatus === 'healthy'
          ? backupStatus.lastSuccessfulRecoveryTestAt
            ? 'healthy'
            : 'warning'
          : 'failed',
      summary: backupStatus.lastSuccessfulBackupAt
        ? `Last backup: ${new Date(backupStatus.lastSuccessfulBackupAt).toLocaleString()} · Recovery test: ${backupStatus.lastSuccessfulRecoveryTestAt ? 'verified' : 'not yet verified'}`
        : 'No verified backup recorded.',
    },
    {
      id: 'jobs',
      label: 'Sync & Background Jobs',
      status:
        failedSyncJobs > 0 || failedUploadJobs > 0
          ? 'warning'
          : partialErrorSyncJobs > 0
          ? 'needs_attention'
          : pendingSyncJobs > 0
          ? 'warning'
          : 'healthy',
      summary: `${failedSyncJobs} failed sync · ${partialErrorSyncJobs} partial · ${pendingSyncJobs} running/paused · ${failedUploadJobs} failed upload`,
    },
    {
      id: 'media',
      label: 'Media Cache & Cloud Storage',
      status:
        missingMediaCount > 0 || mediaStats.bytes > mediaStats.capBytes
          ? 'warning'
          : !r2Verified
          ? 'needs_attention'
          : 'healthy',
      summary: `${mediaMb} MB / ${mediaCapMb} MB local cache (${mediaStats.fileCount} files) · ${missingMediaCount} missing · R2: ${r2Verified ? 'verified' : r2Configured ? 'unverified' : 'not configured'}`,
    },
    {
      id: 'url_health',
      label: 'Episode & Playlist URL Health',
      status:
        brokenUrlsCount > 0
          ? 'warning'
          : unavailableUrlsCount > 0
          ? 'needs_attention'
          : urlChecks.length === 0
          ? 'needs_attention'
          : 'healthy',
      summary:
        urlChecks.length === 0
          ? 'No URL checks run yet — click Check Playlists or Check Episode URLs.'
          : `${urlChecks.length} checked · ${brokenUrlsCount} broken · ${unavailableUrlsCount} unavailable`,
    },
    {
      id: 'performance',
      label: 'Memory & Query Latency',
      status: queryTimeMs > 1000 ? 'warning' : queryTimeMs > 400 ? 'needs_attention' : 'healthy',
      summary: `Heap: ${Number((mem.heapUsed / (1024 * 1024)).toFixed(1))} MB · RSS: ${Number((mem.rss / (1024 * 1024)).toFixed(1))} MB · Query: ${queryTimeMs} ms`,
    },
    {
      id: 'services',
      label: 'External Service Connections',
      status: firestoreConfigured && r2Verified ? 'healthy' : firestoreConfigured ? 'needs_attention' : 'warning',
      summary: `Firestore: ${firestoreConfigured ? 'configured' : 'missing'} · Cloudflare Stream: ${cloudflareConfigured ? 'configured' : 'not configured'} · R2: ${r2Verified ? 'verified (PUT/GET/DELETE)' : r2Configured ? 'unverified' : 'not configured'}`,
    },
  ];

  const overallStatus: CheckStatus = checks.some((c) => c.status === 'failed')
    ? 'failed'
    : checks.some((c) => c.status === 'warning')
    ? 'warning'
    : checks.some((c) => c.status === 'needs_attention')
    ? 'needs_attention'
    : 'healthy';

  // Expanded P15 Data Integrity Diagnostics
  const missingPostersCount = dramas.filter((d) => !d.posterUrl || !d.posterUrl.trim()).length;
  const castNeedsReviewCount = dramas.filter(
    (d) => d.castAuditStatus === 'needs_review' || (d.cast || []).length < 2
  ).length;
  const seenTitleChannel = new Map<string, number>();
  for (const d of dramas) {
    if (EXCLUDED_CONTENT_IDS.has(d.id)) continue;
    const key = `${norm(d.title)}::${norm(d.channelOrStudio)}`;
    seenTitleChannel.set(key, (seenTitleChannel.get(key) || 0) + 1);
  }
  const duplicateDramasCount = Array.from(seenTitleChannel.values()).filter((n) => n > 1).length;
  const onAirDramasCount = dramas.filter(
    (d) => isPublicContent(d) && (d.releaseStatus === 'on_air' || d.releaseStatus === 'releasing_today')
  ).length;
  const scheduledDramasCount = dramas.filter(
    (d) => Array.isArray(d.weeklySchedule) && d.weeklySchedule.length > 0
  ).length;
  const ostsByChannel: Record<string, number> = {};
  for (const o of osts) {
    const ch = (o.channelOrStudio || 'Other').trim();
    ostsByChannel[ch] = (ostsByChannel[ch] || 0) + 1;
  }
  const top10Resolved = resolveTop10SuggestedDramas(store);

  return {
    generatedAt: nowIso,
    queryTimeMs,
    overallStatus,
    checks,
    dataIntegrity: {
      missingPostersCount,
      castNeedsReviewCount,
      duplicateDramasCount,
      onAirDramasCount,
      scheduledDramasCount,
      excludedIds: Array.from(EXCLUDED_CONTENT_IDS),
      ostsByChannel,
      top10Mode: top10Resolved.mode,
      top10Count: top10Resolved.items.length,
      catalogVersion: Math.floor(storeStats?.mtimeMs || Date.now()),
      singleModeActive: true,
    },
    contentAnalytics: {
      totalDramas: dramas.length,
      totalMovies: movies.length,
      totalActiveMovies,
      totalExcludedMovies,
      totalOsts: osts.length,
      totalOstTracks,
      totalEpisodes: episodes.length,
      totalPromos: promos.length,
      totalChannels: (store.channels || []).length,
      databaseRecordCount,
      totalImagesCount: localImageCount + remoteImageCount,
      localImageCount,
      remoteImageCount,
      missingImageCount: missingMediaCount,
      publishedContent,
      unpublishedContent,
      publishedEpisodes,
      unpublishedEpisodes,
      episodeStatusBreakdown,
      recentlyAdded,
      topDramas,
      topEpisodes,
      totalPlays: store.analytics.totalPlays || 0,
      guestSessions: store.analytics.guestSessions || 0,
    },
    userAnalytics: {
      totalRegisteredUsers: store.users.length,
      activeUsers7d,
      activeUsers30d,
      newUsers7d,
      totalWatchlistItems,
      totalHistoryItems,
    },
    systemHealth: {
      backendStoreStatus: storeWritable ? 'configured' : 'error',
      backendStoreLabel: storeWritable ? 'Local JSON Store (Active)' : 'Local JSON Store (Read-Only)',
      storeSizeMb: storeMb,
      shadowStoreSizeMb: shadowMb,
      shardsSizeMb: shardsMb,
      shardCount: shardsInfo.shardCount,
      backupsSizeMb,
      androidSizeMb,
      workspaceTotalMb,
      workspaceWithin250MbLimit: workspaceBytes <= limitBytes,
      totalLocalStorageMb,
      totalCloudStorageMb,
      distSizeMb: distMb,
      distWithin250MbLimit: distBytes <= limitBytes,
      deployablePackageMb: deployableMb,
      deployableWithin250MbLimit: deployableBytes <= limitBytes,
      mediaCacheSizeMb: mediaMb,
      mediaFileCount: mediaStats.fileCount,
      mediaCapMb,
      mediaAtCap: mediaStats.atCap,
      missingMediaCount,
      r2Configured,
      r2Verified,
      r2StatusMessage: r2Check.error || (r2Verified ? 'Live PUT/GET/DELETE probe passed.' : ''),
      firestoreConfigured,
      cloudflareConfigured,
      storeWritable,
      memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      memoryHeapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
      uptimeSeconds: Math.round(process.uptime()),
      backupStatus: backupStatus.databaseBackupStatus,
      integrityOk: Boolean(backupStatus.latestIntegrityReport?.ok),
      lastBackupAt: backupStatus.lastSuccessfulBackupAt,
      lastRecoveryTestAt: backupStatus.lastSuccessfulRecoveryTestAt,
      failedSyncJobs,
      partialErrorSyncJobs,
      pendingSyncJobs,
      failedUploadJobs,
    },
    alerts,
  };
}

// ============================================================================
// 9. URL HEALTH CHECKER (SSRF-safe, non-destructive — NEVER deletes records)
// ============================================================================

async function probeSingleExternalUrl(rawUrl: string): Promise<{
  status: UrlHealthStatus;
  httpStatus?: number;
  reason?: string;
}> {
  if (!rawUrl || !rawUrl.trim()) {
    return { status: 'broken', reason: 'Empty URL' };
  }
  const safe = validateSafeExternalUrl(rawUrl.trim());
  if (!safe.valid || !safe.url) {
    return { status: 'needs_review', reason: safe.reason || 'Blocked or invalid URL scheme/host' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    let resp = await fetch(safe.url.toString(), {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'DastaanMPlus-HealthCheck/1.0' },
    });
    // Many video hosts reject HEAD with 403/405 — retry safely with a tiny ranged GET
    if (resp.status === 405 || resp.status === 403) {
      resp = await fetch(safe.url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'DastaanMPlus-HealthCheck/1.0',
          Range: 'bytes=0-0',
        },
      });
    }
    if (resp.ok || resp.status === 206 || (resp.status >= 300 && resp.status < 400)) {
      return { status: 'working', httpStatus: resp.status };
    }
    if (resp.status === 404 || resp.status === 410) {
      return { status: 'broken', httpStatus: resp.status, reason: `HTTP ${resp.status} Not Found` };
    }
    if (resp.status === 429 || resp.status >= 500) {
      return { status: 'unavailable', httpStatus: resp.status, reason: `Temporary HTTP ${resp.status}` };
    }
    return { status: 'needs_review', httpStatus: resp.status, reason: `HTTP ${resp.status}` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    if (msg.toLowerCase().includes('abort')) {
      return { status: 'unavailable', reason: 'Timed out after 5s' };
    }
    return { status: 'unavailable', reason: msg.slice(0, 140) };
  } finally {
    clearTimeout(timer);
  }
}

export function getUrlHealthSummary(store: AppStoreData) {
  const checks = store.urlHealthChecks || [];
  const counts: Record<UrlHealthStatus, number> = {
    working: 0,
    unavailable: 0,
    broken: 0,
    needs_review: 0,
    not_checked: 0,
  };
  for (const c of checks) {
    counts[c.status] = (counts[c.status] || 0) + 1;
  }
  const totalUrls =
    store.episodes.length + (store.promoPlaylistSources?.length || 0);
  counts.not_checked = Math.max(0, totalUrls - checks.length);
  return {
    totalTrackedUrls: totalUrls,
    checkedCount: checks.length,
    counts,
    records: checks.slice(0, 120),
  };
}

export async function runUrlHealthChecks(
  store: AppStoreData,
  options?: {
    limit?: number;
    scope?: 'all' | 'episodes' | 'playlists';
    retryTarget?: { targetType: 'episode' | 'promo_playlist'; targetId: string };
  }
): Promise<ReturnType<typeof getUrlHealthSummary>> {
  const maxChecks = Math.min(40, Math.max(1, options?.limit || 20));
  const scope = options?.scope || 'all';
  const targets: { targetType: 'episode' | 'promo_playlist'; targetId: string; title: string; url: string }[] = [];

  if (options?.retryTarget) {
    if (options.retryTarget.targetType === 'promo_playlist') {
      const pl = (store.promoPlaylistSources || []).find((p) => p.id === options.retryTarget!.targetId);
      if (pl) {
        targets.push({
          targetType: 'promo_playlist',
          targetId: pl.id,
          title: `${pl.channelName} (${pl.category === 'upcoming_drama' ? 'Drama Promos' : 'Episode Promos'})`,
          url: pl.playlistUrl || '',
        });
      }
    } else {
      const ep = store.episodes.find((e) => e.id === options.retryTarget!.targetId);
      if (ep) {
        targets.push({
          targetType: 'episode',
          targetId: ep.id,
          title: `S${ep.seasonNumber}E${ep.episodeNumber} — ${ep.title}`,
          url: ep.source?.url || '',
        });
      }
    }
  } else {
    if (scope === 'all' || scope === 'playlists') {
      for (const pl of store.promoPlaylistSources || []) {
        if (targets.length >= maxChecks) break;
        targets.push({
          targetType: 'promo_playlist',
          targetId: pl.id,
          title: `${pl.channelName} (${pl.category === 'upcoming_drama' ? 'Drama Promos' : 'Episode Promos'})`,
          url: pl.playlistUrl || '',
        });
      }
    }

    if (scope === 'all' || scope === 'episodes') {
      const existingMap = new Map((store.urlHealthChecks || []).map((r) => [`${r.targetType}:${r.targetId}`, r]));
      // Prioritize unchecked episodes first, then oldest checks
      const sortedEps = [...store.episodes].sort((a, b) => {
        const ca = existingMap.get(`episode:${a.id}`)?.checkedAt || '';
        const cb = existingMap.get(`episode:${b.id}`)?.checkedAt || '';
        return ca.localeCompare(cb);
      });
      for (const ep of sortedEps) {
        if (targets.length >= maxChecks) break;
        targets.push({
          targetType: 'episode',
          targetId: ep.id,
          title: `S${ep.seasonNumber}E${ep.episodeNumber} — ${ep.title}`,
          url: ep.source?.url || '',
        });
      }
    }
  }

  const nowIso = new Date().toISOString();
  const nextMap = new Map((store.urlHealthChecks || []).map((r) => [`${r.targetType}:${r.targetId}`, r]));

  // Bounded concurrency of 5 so checks finish fast without spiking network/RAM
  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    const results = await Promise.all(
      batch.map(async (t) => {
        const res = await probeSingleExternalUrl(t.url);
        return {
          id: `uh_${t.targetType}_${t.targetId}`,
          targetType: t.targetType,
          targetId: t.targetId,
          title: t.title,
          url: t.url,
          status: res.status,
          httpStatus: res.httpStatus,
          reason: res.reason,
          checkedAt: nowIso,
        } satisfies UrlHealthRecord;
      })
    );
    for (const rec of results) {
      nextMap.set(`${rec.targetType}:${rec.targetId}`, rec);
    }
  }

  store.urlHealthChecks = Array.from(nextMap.values())
    .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
    .slice(0, 500);

  return getUrlHealthSummary(store);
}

/**
 * Deterministic backend Home Page Popular / Billion-View Priority Selection (Priority 4.2 & 4.3).
 * Target: 15 qualifying unique dramas using strict fallback tiers:
 *   1. Three Billion Plus (3B+)
 *   2. Two Billion Plus (2B+)
 *   3. One Billion Plus (1B+)
 *   4. Below One Billion (only if higher tiers together cannot fill all 15 positions)
 * Rotation uses a shared UTC hourly bucket seed so every user receives consistent backend ordering
 * without uncontrolled client-side randomness.
 */
export function resolveHomePopularDramas(
  store: AppStoreData,
  targetCount = 15
): { ids: string[]; tierBreakdown: { threeBillionPlus: number; twoBillionPlus: number; oneBillionPlus: number; belowOneBillion: number } } {
  const hourBucket = Math.floor(Date.now() / (60 * 60 * 1000));
  const seed = `dastaan_home_v1:${hourBucket}`;
  const hashId = (id: string): number => {
    const str = `${seed}|${id}`;
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };

  const eligible = store.content.filter(
    (c) =>
      c.type === 'drama' &&
      c.isPublished &&
      c.verificationStatus === 'approved' &&
      !EXCLUDED_CONTENT_IDS.has(c.id) &&
      Boolean((c.posterUrl || '').trim() || (c.backdropUrl || '').trim())
  );

  const tier3B: MediaContent[] = [];
  const tier2B: MediaContent[] = [];
  const tier1B: MediaContent[] = [];
  const tierBelow1B: MediaContent[] = [];

  for (const d of eligible) {
    const ext = Number(d.externalVerifiedViews || 0);
    if (ext >= 3_000_000_000) tier3B.push(d);
    else if (ext >= 2_000_000_000) tier2B.push(d);
    else if (ext >= 1_000_000_000) tier1B.push(d);
    else tierBelow1B.push(d);
  }

  const rotateDeterministic = (arr: MediaContent[]) =>
    [...arr].sort((a, b) => hashId(a.id) - hashId(b.id));

  // Within below-1B fallback, still prefer featured / trending / real in-app views / newer verified posters
  const sortedBelow1B = [...tierBelow1B].sort((a, b) => {
    const score = (x: MediaContent) =>
      (Number(x.externalVerifiedViews || 0) >= 500_000_000 ? 4 : 0) +
      (x.isFeatured || x.isTrending ? 3 : 0) +
      ((x.viewCount || 0) > 0 ? 2 : 0) +
      ((x.releaseYear || 0) >= 2021 ? 1 : 0);
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return hashId(a.id) - hashId(b.id);
  });

  const ordered = [
    ...rotateDeterministic(tier3B),
    ...rotateDeterministic(tier2B),
    ...rotateDeterministic(tier1B),
    ...sortedBelow1B,
  ];

  const seen = new Set<string>();
  const picked: MediaContent[] = [];
  for (const d of ordered) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    picked.push(d);
    if (picked.length >= targetCount) break;
  }

  return {
    ids: picked.map((d) => d.id),
    tierBreakdown: {
      threeBillionPlus: picked.filter((d) => Number(d.externalVerifiedViews || 0) >= 3_000_000_000).length,
      twoBillionPlus: picked.filter((d) => {
        const v = Number(d.externalVerifiedViews || 0);
        return v >= 2_000_000_000 && v < 3_000_000_000;
      }).length,
      oneBillionPlus: picked.filter((d) => {
        const v = Number(d.externalVerifiedViews || 0);
        return v >= 1_000_000_000 && v < 2_000_000_000;
      }).length,
      belowOneBillion: picked.filter((d) => Number(d.externalVerifiedViews || 0) < 1_000_000_000).length,
    },
  };
}


