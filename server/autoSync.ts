import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AuditLogEntry,
  Episode,
  MediaContent,
  MediaSourceConfig,
  NotificationItem,
  PromoCategory,
  ReleaseStatus,
  UpcomingPromo,
} from '../src/types';
import {
  persistContentAssets,
  persistEpisodeThumbnail,
} from './mediaStorage';
import {
  detectCanonicalPakistaniChannel,
  extractExplicitYearFromTitle,
  extractMetadataFromYouTubeDescription,
  lookupVerifiedDramaMetadata,
  normalizeDramaIdentityTitle,
  normalizeMediaTitle,
  stripScheduleAndChannelSuffixes,
  type VerifiedMetadataResult,
} from './metadata';
import {
  classifyEpisodeConfidence,
  classifyYouTubePlaylistTitle,
  discoverChannelDramaPlaylists,
  enrichPlaylistPublishedDates,
  evaluateClassificationConfidence,
  extractOstTrackMetadata,
  fetchAuthorizedPlaylistUrl,
  isShortOrNonEpisodeVideo,
  normalizeUnicodeFancyText,
  type DiscoveredPlaylistItem,
  type PlaylistContentCategory,
} from './playlist';
import {
  AppStoreData,
  loadAutoSyncJobs,
  loadStore,
  saveAutoSyncJobs,
  saveStore,
  withStoreLock,
} from './store';

export const PROMO_INITIAL_CUTOFF_DATE = '2026-12-15';
export const UPCOMING_EPISODE_PROMO_CUTOFF_DATE = '2026-12-24';
export const MIN_DEFAULT_RELEASE_YEAR = 2018;
export const VERIFIED_CLASSIC_MIN_VIEWS = 500_000_000;
export const PRE_2021_MIN_RELEASE_YEAR = 2021;
export const PRE_2021_MIN_VIEWS = 250_000_000;
export const ON_AIR_RECENCY_DAYS = 30;
const RECENT_EP_CACHE_BATCH_SIZE = 6;
const DISCOVERY_CONCURRENCY = 5;
const WORKER_CONCURRENCY = 5;
const MOVIE_METADATA_CONCURRENCY = 5;
const EXCLUSION_LIST_PATH = path.resolve(process.cwd(), 'data', 'permanent-exclusion-list.json');

interface PermanentExclusionSets {
  mtimeMs: number;
  contentIds: Set<string>;
  episodeIds: Set<string>;
  normalizedTitles: Set<string>;
}

let cachedExclusions: PermanentExclusionSets | null = null;

function normalizeExclusionTitle(raw?: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function getPermanentExclusions(): PermanentExclusionSets {
  try {
    if (!fs.existsSync(EXCLUSION_LIST_PATH)) {
      return { mtimeMs: 0, contentIds: new Set(), episodeIds: new Set(), normalizedTitles: new Set() };
    }
    const st = fs.statSync(EXCLUSION_LIST_PATH);
    if (cachedExclusions && cachedExclusions.mtimeMs === st.mtimeMs) {
      return cachedExclusions;
    }
    const raw = JSON.parse(fs.readFileSync(EXCLUSION_LIST_PATH, 'utf8')) as {
      contentIds?: string[];
      episodeIds?: string[];
      normalizedTitles?: string[];
    };
    cachedExclusions = {
      mtimeMs: st.mtimeMs,
      contentIds: new Set((raw.contentIds || []).filter((v): v is string => typeof v === 'string')),
      episodeIds: new Set((raw.episodeIds || []).filter((v): v is string => typeof v === 'string')),
      normalizedTitles: new Set(
        (raw.normalizedTitles || [])
          .filter((v): v is string => typeof v === 'string')
          .map((v) => normalizeExclusionTitle(v))
          .filter(Boolean)
      ),
    };
    return cachedExclusions;
  } catch {
    return { mtimeMs: 0, contentIds: new Set(), episodeIds: new Set(), normalizedTitles: new Set() };
  }
}

export function isPermanentlyExcludedTitle(rawTitle?: string): boolean {
  const norm = normalizeExclusionTitle(rawTitle);
  if (!norm) return false;
  const ex = getPermanentExclusions();
  if (ex.normalizedTitles.has(norm)) return true;
  const stripped = normalizeExclusionTitle(cleanPlaylistTitleToDramaName(String(rawTitle || '')));
  return Boolean(stripped && ex.normalizedTitles.has(stripped));
}

export function isPermanentlyExcludedContent(id?: string, title?: string): boolean {
  const ex = getPermanentExclusions();
  if (id && ex.contentIds.has(id)) return true;
  return isPermanentlyExcludedTitle(title);
}

export function extractStableVideoId(url?: string): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const ytMatch = trimmed.match(/(?:embed\/|v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})/);
  if (ytMatch) return `yt:${ytMatch[1]}`;
  const cfMatch = trimmed.match(/cloudflarestream\.com\/([a-zA-Z0-9]+)/);
  if (cfMatch) return `cf:${cfMatch[1]}`;
  return null;
}

export function isEligibleReleaseYear(
  releaseYear?: number,
  opts?: { viewCount?: number; externalVerifiedViews?: number; isFeatured?: boolean; statusLockedByAdmin?: boolean }
): boolean {
  if (!releaseYear || !Number.isFinite(releaseYear)) return true;
  if (releaseYear >= PRE_2021_MIN_RELEASE_YEAR) return true;
  // Owner rule: preserve Owner-locked and featured titles regardless of year
  if (opts?.statusLockedByAdmin || opts?.isFeatured) return true;
  const bestViews = Math.max(
    typeof opts?.externalVerifiedViews === 'number' ? opts.externalVerifiedViews : 0,
    typeof opts?.viewCount === 'number' ? opts.viewCount : 0
  );
  // Pre-2018: require >= 500M views; Pre-2021 (2018–2020): require >= 250M views
  if (releaseYear < MIN_DEFAULT_RELEASE_YEAR) {
    return bestViews >= VERIFIED_CLASSIC_MIN_VIEWS;
  }
  return bestViews >= PRE_2021_MIN_VIEWS;
}

export interface CompleteAutoSyncDramaResult {
  dramaId: string;
  title: string;
  resultType?: PlaylistContentCategory;
  action: 'created' | 'synced' | 'metadata_only' | 'skipped' | 'error';
  newEpisodes: number;
  updatedEpisodes: number;
  skippedDuplicates: number;
  totalPlaylistItems: number;
  metadataUpdated: boolean;
  releaseStatus?: ReleaseStatus;
  broadcastSchedule?: string;
  error?: string;
}

export interface FailedAutoSyncTask {
  taskKey: string;
  label: string;
  taskType: 'playlist' | 'catalog';
  playlistUrl?: string;
  playlistTitle?: string;
  channelTitle?: string;
  playlistKind?: PlaylistContentCategory;
  thumbnailUrl?: string;
  contentId?: string;
  error: string;
}

export interface DiscoveredAutoSyncTask {
  taskKey: string;
  playlistId?: string;
  channelId?: string;
  playlistUrl: string;
  playlistTitle: string;
  channelTitle: string;
  playlistKind: PlaylistContentCategory;
  thumbnailUrl?: string;
}

export interface CompleteAutoSyncJobState {
  jobId: string;
  status: 'running' | 'paused' | 'completed' | 'partial_error' | 'failed';
  mode: 'catalog_all' | 'source_urls' | 'both';
  sourceUrls?: string[];
  refreshMetadata?: boolean;
  publishNewDramas?: boolean;
  actorEmail?: string;
  pauseRequested?: boolean;
  completedTaskKeys?: string[];
  discoveredTasks?: DiscoveredAutoSyncTask[];
  failedTasks?: FailedAutoSyncTask[];
  phase: string;
  totalDramas: number;
  processedDramas: number;
  currentDramaTitle: string;
  currentChannel?: string;
  currentCategory?: 'drama' | 'movie' | 'ost' | 'promo' | 'discovery' | '';
  discoveredCount: number;
  importedCount: number;
  failedCount: number;
  dramasCreated: number;
  dramasUpdated: number;
  moviesCreated: number;
  moviesUpdated: number;
  ostsCreated: number;
  ostsUpdated: number;
  promosCreated: number;
  promosSkippedOld: number;
  metadataUpdatedCount: number;
  newEpisodesAdded: number;
  skippedDuplicates: number;
  itemsPerMin?: number;
  etaSeconds?: number | null;
  startedAtMs?: number;
  lastSyncAt?: string;
  errors: string[];
  results: CompleteAutoSyncDramaResult[];
  createdAt: string;
  updatedAt: string;
}

export interface AutoSyncHelpers {
  sanitizeMediaUrl: (input: unknown) => string;
  computeAutomaticReleaseStatus: (
    explicitStatus: ReleaseStatus,
    releaseDate?: string,
    releaseDateConfirmed?: boolean
  ) => ReleaseStatus;
  pushVerifiedNotification: (
    store: AppStoreData,
    item: Omit<NotificationItem, 'id' | 'verified' | 'createdAt'>
  ) => void;
  addAuditLog: (
    store: AppStoreData,
    actorEmail: string,
    action: string,
    targetType: AuditLogEntry['targetType'],
    targetId: string,
    targetTitle: string,
    summary: string
  ) => void;
}

export interface StartCompleteAutoSyncOptions {
  actorEmail: string;
  mode?: 'catalog_all' | 'source_urls' | 'both';
  sourceUrls?: string[];
  refreshMetadata?: boolean;
  publishNewDramas?: boolean;
  helpers: AutoSyncHelpers;
}

const completeAutoSyncJobs = new Map<string, CompleteAutoSyncJobState>();
const activeJobRunners = new Set<string>();

(function hydrateSavedJobs() {
  const saved = loadAutoSyncJobs<CompleteAutoSyncJobState>();
  let touched = false;
  for (const j of saved) {
    if (!j?.jobId) continue;
    if (j.status === 'running') {
      j.status = 'paused';
      j.phase = 'Paused after server restart — ready to resume from checkpoint';
      j.pauseRequested = false;
      touched = true;
    }
    completeAutoSyncJobs.set(j.jobId, {
      ...j,
      currentChannel: j.currentChannel ?? '',
      currentCategory: j.currentCategory ?? '',
      discoveredCount: j.discoveredCount ?? (j.discoveredTasks?.length || 0),
      importedCount:
        j.importedCount ??
        ((j.dramasCreated || 0) +
          (j.moviesCreated || 0) +
          (j.ostsCreated || 0) +
          (j.promosCreated || 0) +
          (j.newEpisodesAdded || 0)),
      failedCount: j.failedCount ?? (j.failedTasks?.length || 0),
      ostsCreated: j.ostsCreated ?? 0,
      ostsUpdated: j.ostsUpdated ?? 0,
      promosCreated: j.promosCreated ?? 0,
      promosSkippedOld: j.promosSkippedOld ?? 0,
      completedTaskKeys: j.completedTaskKeys ?? [],
      discoveredTasks: j.discoveredTasks ?? [],
      failedTasks: j.failedTasks ?? [],
    });
  }
  if (touched) {
    persistJobsSnapshot();
  }
})();

function persistJobsSnapshot() {
  const list = Array.from(completeAutoSyncJobs.values())
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 15)
    .map((j) => ({
      ...j,
      results: j.results.slice(-150),
      errors: j.errors.slice(-100),
      failedTasks: (j.failedTasks || []).slice(-100),
    }));
  saveAutoSyncJobs(list);
}

function pruneJobs() {
  if (completeAutoSyncJobs.size <= 15) return;
  const sorted = Array.from(completeAutoSyncJobs.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  while (completeAutoSyncJobs.size > 12 && sorted.length > 0) {
    const oldest = sorted.shift();
    if (oldest && !activeJobRunners.has(oldest.jobId)) {
      completeAutoSyncJobs.delete(oldest.jobId);
    }
  }
}

function upsertJobResult(
  job: CompleteAutoSyncJobState,
  entry: CompleteAutoSyncDramaResult
) {
  if (entry.dramaId) {
    const idx = job.results.findIndex((r) => r.dramaId === entry.dramaId);
    if (idx !== -1) {
      job.results[idx] = entry;
      return;
    }
  }
  job.results.push(entry);
  if (job.results.length > 200) {
    job.results = job.results.slice(-200);
  }
}

function updateJobTelemetry(job: CompleteAutoSyncJobState) {
  const startedMs = job.startedAtMs || Date.parse(job.createdAt) || Date.now();
  const elapsedMin = Math.max(0.05, (Date.now() - startedMs) / 60000);
  const speed = job.processedDramas > 0 ? Number((job.processedDramas / elapsedMin).toFixed(1)) : 0;
  job.itemsPerMin = speed;
  const remaining = Math.max(0, job.totalDramas - job.processedDramas);
  job.etaSeconds = speed > 0 && remaining > 0 ? Math.round((remaining / speed) * 60) : null;
  job.failedCount = job.failedTasks?.length ?? job.errors.length;
  job.importedCount =
    (job.dramasCreated || 0) +
    (job.moviesCreated || 0) +
    (job.ostsCreated || 0) +
    (job.promosCreated || 0) +
    (job.newEpisodesAdded || 0);
}

export function isMoviePromoOrClipTitle(title: string, description = ''): boolean {
  const t = String(title || '').trim();
  const d = String(description || '').trim();
  if (!t) return false;
  if (
    /\b(promo|trailer|teaser|first\s*look|coming\s*soon|behind\s*the\s*scenes|bts|glimpse|sneak\s*peek|highlights?|best\s*moments?|making\s*of)\b/i.test(t) ||
    /\b(romantic\s+scenes?|comedy\s+scenes?|emotional\s+scenes?|sad\s+scenes?|funny\s+scenes?|best\s+scenes?|fight\s+scenes?|entry\s+scene|last\s+scene)\b/i.test(t) ||
    /\b(tonight|tomorrow|this\s+(?:saturday|sunday|friday|monday|tuesday|wednesday|thursday|weekend)|second\s+day\s+of\s+eid)\b.*\b(at\s+\d{1,2}[:.]\d{2}|only\s+on)\b/i.test(t) ||
    /\b(saturday|sunday|friday)\s+at\s+\d{1,2}[:.]\d{2}\s*(?:a\.?m\.?|p\.?m\.?)\s+only\s+on\b/i.test(t) ||
    /\bwatch\s+this\s+weekend\b/i.test(t) ||
    /\btelefilm\b.+\bis\s+ready\s+with\b/i.test(t) ||
    /\bpromo\b/i.test(d.slice(0, 120))
  ) {
    return true;
  }
  return false;
}

export function extractVerifiedIsoDate(publishedAt?: string): string | null {
  if (!publishedAt || typeof publishedAt !== 'string') return null;
  const trimmed = publishedAt.trim();
  if (!trimmed) return null;
  const isoDateMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  if (isoDateMatch) return isoDateMatch[1];
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function isPromoPublishedAfterCutoff(
  publishedAt?: string,
  promoCategory?: PromoCategory
): boolean {
  const isoDay = extractVerifiedIsoDate(publishedAt);
  if (!isoDay) return false;
  // Upcoming Episode Promos strictly require publication AFTER 24 December 2026
  if (promoCategory === 'upcoming_episode') {
    return isoDay > UPCOMING_EPISODE_PROMO_CUTOFF_DATE;
  }
  // Other promos (e.g. upcoming dramas) remain eligible on or after 15 December 2026
  return isoDay >= PROMO_INITIAL_CUTOFF_DATE;
}

// Keep alias export enforcing cutoff rules
export const isPromoPublishedOnOrAfterCutoff = isPromoPublishedAfterCutoff;

export function getLatestEpisodeDate(episodeDates?: string[]): string | undefined {
  const validDates = (episodeDates || [])
    .map((d) => (typeof d === 'string' ? d.trim().slice(0, 10) : ''))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (validDates.length === 0) return undefined;
  validDates.sort();
  return validDates[validDates.length - 1];
}

export function inferDramaReleaseStatus(params: {
  currentStatus?: ReleaseStatus;
  statusLockedByAdmin?: boolean;
  metaAirStatus?: ReleaseStatus;
  releaseDate?: string;
  releaseDateConfirmed?: boolean;
  episodeDates?: string[];
  hasUpcomingMarker?: boolean;
}): ReleaseStatus {
  if (params.statusLockedByAdmin && params.currentStatus) {
    return params.currentStatus === 'released' ? 'finished' : params.currentStatus;
  }

  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const cutoffDate = new Date(today.getTime() - ON_AIR_RECENCY_DAYS * 86400_000)
    .toISOString()
    .slice(0, 10);

  if (params.releaseDateConfirmed && params.releaseDate && params.releaseDate.slice(0, 10) > todayStr) {
    return 'upcoming';
  }
  if (params.metaAirStatus === 'upcoming') {
    return 'upcoming';
  }
  if (params.hasUpcomingMarker && (!params.episodeDates || params.episodeDates.length === 0)) {
    return 'upcoming';
  }

  const latestEpDate = getLatestEpisodeDate(params.episodeDates);
  if (latestEpDate) {
    // ON AIR only when at least one verified episode aired within the last 30 days!
    return latestEpDate >= cutoffDate ? 'on_air' : 'finished';
  }

  if (params.metaAirStatus === 'finished') {
    return 'finished';
  }
  if (params.metaAirStatus === 'on_air') {
    if (params.releaseDateConfirmed && params.releaseDate) {
      const staleYearCutoff = new Date(today.getTime() - 180 * 86400_000).toISOString().slice(0, 10);
      if (params.releaseDate.slice(0, 10) < staleYearCutoff) {
        return 'finished';
      }
    }
    return 'on_air';
  }

  if (params.currentStatus === 'upcoming' || params.currentStatus === 'delayed') {
    return params.currentStatus;
  }

  // Never leave unverified new dramas blindly as ON AIR without fresh 30-day episodes
  return 'finished';
}

export function evaluateDramaStaleOnAirReview(
  drama: MediaContent,
  episodeDates: string[]
): {
  statusReviewFlag: 'needs_finished_review' | null;
  statusReviewReason?: string;
} {
  if (drama.type !== 'drama' || drama.releaseStatus !== 'on_air') {
    return { statusReviewFlag: null, statusReviewReason: undefined };
  }
  const latestEpDate = getLatestEpisodeDate(episodeDates);
  if (!latestEpDate) {
    return {
      statusReviewFlag: 'needs_finished_review',
      statusReviewReason: 'Marked ON AIR with no recent episode dates in the last 30 days.',
    };
  }
  const cutoffDate = new Date(Date.now() - ON_AIR_RECENCY_DAYS * 86400_000)
    .toISOString()
    .slice(0, 10);
  if (latestEpDate < cutoffDate) {
    return {
      statusReviewFlag: 'needs_finished_review',
      statusReviewReason: `Last verified episode aired ${latestEpDate} (30+ days ago). Review whether this drama has FINISHED.`,
    };
  }
  return { statusReviewFlag: null, statusReviewReason: undefined };
}

function cleanPlaylistTitleToDramaName(raw: string): string {
  return raw
    .replace(
      /\s*\|\s*(?:HUM TV|ARY Digital|Geo TV|Har Pal Geo|Green TV Entertainment|Green Entertainment|Express TV|Express Entertainment|PTV Home|Full Episodes?|All Episodes?|Drama Serial|OST|Original Soundtrack|Promos?|Teasers?).*$/i,
      ''
    )
    .replace(
      /\s*[-–—]\s*(?:Full Episodes?|All Episodes?|Complete Drama|Latest Episodes?|Season\s*\d+|OST|Title Song|Promos?|Teasers?).*$/i,
      ''
    )
    .replace(/\((?:Full Drama|All Episodes|Official Playlist|OST|Promo|Teaser)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanMovieTitleFromVideoTitle(raw: string): string {
  return raw
    .replace(
      /\s*\|\s*(?:HUM TV|ARY Digital|Geo TV|Har Pal Geo|Green TV Entertainment|Green Entertainment|Express TV|Express Entertainment|PTV Home|Full Movie|Full Telefilm|Telefilm|Pakistani Movie|Latest Movie).*$/i,
      ''
    )
    .replace(/\s*[-–—]\s*(?:Full Movie|Full Telefilm|Eid Special Telefilm|Latest Pakistani Movie|HD Movie).*$/i, '')
    .replace(/\((?:Full Movie|Full Telefilm|Telefilm|HD)\)/gi, '')
    .replace(/\[[^\]]*(?:Full Movie|HD|4K)[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractDramaNameFromPromoTitle(raw: string): string {
  return raw
    .replace(/\s*\|\s*(?:HUM TV|ARY Digital|Geo TV|Har Pal Geo|Green TV Entertainment|Green Entertainment|Express TV|Express Entertainment|PTV Home|Promo|Teaser|First Look).*$/i, '')
    .replace(/\b(?:Episode|Ep\.?|Qist)\s*[-:#]?\s*\d+.*$/i, '')
    .replace(/\b(?:Last Episode|Mega Episode|Grand Finale|Teaser|Promo|First Look|Coming Soon)\b.*$/i, '')
    .replace(/[-–—:|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyPromoCategory(
  title: string,
  description = '',
  explicitCategory?: PromoCategory,
  episodeNumber?: number
): PromoCategory {
  if (explicitCategory === 'upcoming_drama' || explicitCategory === 'upcoming_episode') {
    return explicitCategory;
  }
  if (typeof episodeNumber === 'number' && Number.isFinite(episodeNumber) && episodeNumber > 0) {
    return 'upcoming_episode';
  }
  const combined = `${title} ${description}`.toLowerCase();
  if (
    /\b(ep|episode|qist)\s*[-:#]?\s*\d+/i.test(combined) ||
    /\b(next episode|upcoming episode|last episode|2nd last episode|second last episode|mega episode|promo\s*\d+)\b/i.test(
      combined
    )
  ) {
    return 'upcoming_episode';
  }
  if (
    /\b(new drama|upcoming drama|coming soon|first look|grand entry|drama teaser|teaser\s*[12]|ost.*teaser)\b/i.test(
      combined
    )
  ) {
    return 'upcoming_drama';
  }
  return 'upcoming_drama';
}

function extractYouTubePlaylistId(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).searchParams.get('list')?.trim() || '';
  } catch {
    return '';
  }
}

async function cacheEpisodeThumbnailsBatched(episodes: Episode[]): Promise<void> {
  if (episodes.length === 0) return;
  for (let i = 0; i < episodes.length; i += RECENT_EP_CACHE_BATCH_SIZE) {
    const batch = episodes.slice(i, i + RECENT_EP_CACHE_BATCH_SIZE);
    await Promise.all(
      batch.map((ep) => persistEpisodeThumbnail(ep).catch(() => false))
    );
  }
}

function buildEpisodeFromPlaylistItem(
  parentContent: MediaContent,
  item: DiscoveredPlaylistItem,
  fallbackNumber: number,
  now: string,
  sanitizeMediaUrl: (input: unknown) => string
): Episode {
  const playUrl = item.directMediaUrl || item.embedUrl;
  const playKind: MediaSourceConfig['kind'] =
    item.sourceKindHint === 'mp4'
      ? 'mp4'
      : item.sourceKindHint === 'hls'
        ? 'hls'
        : 'embed';

  return {
    id: `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
    contentId: parentContent.id,
    seasonNumber: item.parsedSeasonNumber || 1,
    episodeNumber: item.parsedEpisodeNumber || item.playlistPosition || fallbackNumber,
    episodeNumberConfirmed: item.episodeNumberConfirmed,
    title: item.title.slice(0, 200),
    titleConfirmed: true,
    description: (item.description || '').slice(0, 2000),
    thumbnailUrl: sanitizeMediaUrl(item.thumbnailUrl),
    durationMinutes:
      item.durationSeconds && item.durationSeconds > 60
        ? Math.round(item.durationSeconds / 60)
        : undefined,
    durationConfirmed: Boolean(item.durationSeconds && item.durationSeconds > 60),
    releaseDate: item.publishedAt ? item.publishedAt.slice(0, 10) : undefined,
    releaseDateConfirmed: Boolean(item.publishedAt),
    releaseStatus: 'released',
    source: {
      kind: playKind,
      url: playUrl,
      availableQualities: ['auto'],
      subtitles: [],
      audioTracks: [],
    },
    verificationStatus:
      parentContent.verificationStatus === 'approved' ? 'approved' : 'pending_verification',
    isPublished: Boolean(parentContent.verificationStatus === 'approved' && parentContent.isPublished),
    sourceReference: item.watchUrl,
    addedVia: 'full_playlist',
    viewCount: 0,
    updatedAt: now,
  };
}

function applyVerifiedMetadataToDrama(
  drama: MediaContent,
  meta: VerifiedMetadataResult | undefined,
  sanitizeMediaUrl: (input: unknown) => string,
  episodeDates: string[],
  ytDescriptions?: { playlistDescription?: string; videoDescriptions?: string[] }
): boolean {
  let changed = false;
  const sourcesMap: Record<string, string> = { ...(drama.metadataSources || {}) };

  // Priority #1 & #2: Official YouTube video & playlist descriptions first!
  const ytTexts = [
    ...(ytDescriptions?.videoDescriptions || []),
    ...(ytDescriptions?.playlistDescription ? [ytDescriptions.playlistDescription] : []),
  ].filter((t) => Boolean(t && t.trim().length >= 20));

  for (let i = 0; i < Math.min(ytTexts.length, 3); i++) {
    const parsedYt = extractMetadataFromYouTubeDescription(
      ytTexts[i],
      drama.title,
      drama.channelOrStudio
    );
    const layerLabel =
      ytDescriptions?.playlistDescription && ytTexts[i] === ytDescriptions.playlistDescription
        ? 'YouTube Playlist Description'
        : 'YouTube Video Description';

    if ((!drama.description || drama.description.length < 25) && parsedYt.description) {
      drama.description = parsedYt.description.slice(0, 3000);
      sourcesMap.description = layerLabel;
      changed = true;
    }
    if (!drama.channelOrStudio && parsedYt.channelOrStudio) {
      drama.channelOrStudio = parsedYt.channelOrStudio;
      sourcesMap.channelOrStudio = layerLabel;
      changed = true;
    }
    if (!drama.director && parsedYt.director) {
      drama.director = parsedYt.director.slice(0, 300);
      sourcesMap.director = layerLabel;
      changed = true;
    }
    if (!drama.producer && parsedYt.producer) {
      drama.producer = parsedYt.producer.slice(0, 300);
      sourcesMap.producer = layerLabel;
      changed = true;
    }
    if ((!drama.genres || drama.genres.length === 0 || (drama.genres.length === 1 && drama.genres[0] === 'Drama')) && parsedYt.genres.length > 0) {
      drama.genres = parsedYt.genres.slice(0, 15);
      sourcesMap.genres = layerLabel;
      changed = true;
    }
    if (!drama.releaseDateConfirmed && parsedYt.releaseDate) {
      drama.releaseDate = parsedYt.releaseDate;
      drama.releaseDateConfirmed = true;
      if (parsedYt.releaseYear) {
        drama.releaseYear = parsedYt.releaseYear;
        drama.releaseYearConfirmed = true;
      }
      sourcesMap.releaseDate = layerLabel;
      changed = true;
    }
    if (parsedYt.cast.length > 0 && (!drama.cast || drama.cast.length === 0)) {
      drama.cast = parsedYt.cast.slice(0, 20);
      sourcesMap.cast = layerLabel;
      changed = true;
    }
    if (!drama.broadcastSchedule && parsedYt.broadcastSchedule) {
      drama.broadcastSchedule = parsedYt.broadcastSchedule;
      sourcesMap.broadcastSchedule = layerLabel;
      changed = true;
    }
  }

  // Priority #4/#5: Verified secondary DB (Wikipedia/Wikidata/TVMaze/TMDB) fills any still-missing fields without overwriting official ones
  if (meta) {
    const metaLabel = meta.sourcesUsed.join(' + ') || 'Verified Source';
    if ((!drama.description || drama.description.length < 25) && meta.description) {
      drama.description = meta.description.slice(0, 3000);
      sourcesMap.description = metaLabel;
      changed = true;
    }
    if (!drama.posterUrl && meta.posterUrl) {
      drama.posterUrl = sanitizeMediaUrl(meta.posterUrl);
      sourcesMap.posterUrl = metaLabel;
      changed = true;
    }
    if ((!drama.backdropUrl || drama.backdropUrl === drama.posterUrl) && meta.backdropUrl) {
      const cleanBackdrop = sanitizeMediaUrl(meta.backdropUrl);
      if (cleanBackdrop && cleanBackdrop !== drama.backdropUrl) {
        drama.backdropUrl = cleanBackdrop;
        sourcesMap.backdropUrl = metaLabel;
        changed = true;
      }
    }
    if (!drama.channelOrStudio && meta.channelOrStudio) {
      drama.channelOrStudio = detectCanonicalPakistaniChannel(meta.channelOrStudio);
      sourcesMap.channelOrStudio = metaLabel;
      changed = true;
    }
    if (!drama.director && meta.director) {
      drama.director = meta.director.slice(0, 300);
      sourcesMap.director = metaLabel;
      changed = true;
    }
    if (!drama.producer && meta.producer) {
      drama.producer = meta.producer.slice(0, 300);
      sourcesMap.producer = metaLabel;
      changed = true;
    }
    if ((!drama.genres || drama.genres.length === 0 || (drama.genres.length === 1 && drama.genres[0] === 'Drama')) && meta.genres.length > 0) {
      drama.genres = meta.genres.slice(0, 15);
      sourcesMap.genres = metaLabel;
      changed = true;
    }
    if (!drama.releaseDateConfirmed && meta.releaseDate) {
      drama.releaseDate = meta.releaseDate.slice(0, 20);
      drama.releaseDateConfirmed = true;
      const yr = Number(meta.releaseDate.slice(0, 4));
      if (Number.isFinite(yr) && yr > 1950) {
        drama.releaseYear = yr;
        drama.releaseYearConfirmed = true;
      }
      sourcesMap.releaseDate = metaLabel;
      changed = true;
    }

    if (meta.cast.length > 0) {
      if (!drama.cast || drama.cast.length === 0) {
        drama.cast = meta.cast.slice(0, 24);
        sourcesMap.cast = metaLabel;
        changed = true;
      } else {
        const existingMap = new Map(drama.cast.map((c) => [c.name.toLowerCase().trim(), c]));
        for (const incoming of meta.cast) {
          const key = incoming.name.toLowerCase().trim();
          const current = existingMap.get(key);
          if (current) {
            if (!current.imageUrl && incoming.imageUrl) {
              current.imageUrl = sanitizeMediaUrl(incoming.imageUrl) || undefined;
              changed = true;
            }
            if (!current.role && incoming.role) {
              current.role = incoming.role;
              changed = true;
            }
          } else if (drama.cast.length < 24) {
            drama.cast.push({
              name: incoming.name,
              ...(incoming.role ? { role: incoming.role } : {}),
              ...(incoming.imageUrl
                ? { imageUrl: sanitizeMediaUrl(incoming.imageUrl) || undefined }
                : {}),
            });
            changed = true;
          }
        }
      }
    }
  }

  // Strict Status & Broadcast Schedule rule
  const nextStatus = inferDramaReleaseStatus({
    currentStatus: drama.releaseStatus,
    statusLockedByAdmin: drama.statusLockedByAdmin,
    metaAirStatus: meta?.airStatus,
    releaseDate: drama.releaseDate,
    releaseDateConfirmed: drama.releaseDateConfirmed,
    episodeDates,
  });
  if (!drama.statusLockedByAdmin && nextStatus !== drama.releaseStatus) {
    drama.releaseStatus = nextStatus;
    changed = true;
  }

  const reviewCheck = evaluateDramaStaleOnAirReview(drama, episodeDates);
  if (drama.statusReviewFlag !== reviewCheck.statusReviewFlag) {
    drama.statusReviewFlag = reviewCheck.statusReviewFlag;
    drama.statusReviewReason = reviewCheck.statusReviewReason;
    changed = true;
  }

  // Broadcast schedule is preserved for active On Air / Releasing Today dramas
  if (drama.releaseStatus === 'on_air' || drama.releaseStatus === 'releasing_today') {
    if (!drama.broadcastSchedule && meta?.broadcastSchedule) {
      drama.broadcastSchedule = meta.broadcastSchedule.slice(0, 120);
      changed = true;
    }
  } else if (drama.broadcastSchedule) {
    drama.broadcastSchedule = undefined;
    changed = true;
  }

  if (Object.keys(sourcesMap).length > 0) {
    drama.metadataSources = sourcesMap;
  }

  return changed;
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  shouldStop?: () => boolean
): Promise<void> {
  if (items.length === 0) return;
  let index = 0;
  const workerCount = Math.min(limit, items.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      if (shouldStop?.()) break;
      const currentIdx = index;
      index += 1;
      if (currentIdx >= items.length) break;
      await worker(items[currentIdx]);
    }
  });
  await Promise.all(runners);
}

type SyncWorkItem =
  | { kind: 'playlist'; task: DiscoveredAutoSyncTask }
  | { kind: 'catalog'; taskKey: string; contentId: string };

async function runAutoSyncJobLoop(
  jobId: string,
  helpers: AutoSyncHelpers
): Promise<void> {
  if (activeJobRunners.has(jobId)) return;
  const job = completeAutoSyncJobs.get(jobId);
  if (!job) return;

  activeJobRunners.add(jobId);
  if (!job.startedAtMs) job.startedAtMs = Date.now();

  try {
    const { sanitizeMediaUrl, pushVerifiedNotification, addAuditLog } = helpers;
    const mode = job.mode || 'catalog_all';
    const sourceUrls = (job.sourceUrls || []).map((u) => u.trim()).filter(Boolean);
    const refreshMetadata = job.refreshMetadata !== false;
    const publishNewDramas = job.publishNewDramas !== false;
    const actorEmail = job.actorEmail || 'livinglegend9800@gmail.com';
    const completedSet = new Set<string>(job.completedTaskKeys || []);
    let dirtySavesPending = 0;

    const checkpoint = (force = false) => {
      job.completedTaskKeys = Array.from(completedSet);
      job.updatedAt = new Date().toISOString();
      updateJobTelemetry(job);
      dirtySavesPending += 1;
      if (force || dirtySavesPending >= 3) {
        dirtySavesPending = 0;
        persistJobsSnapshot();
      }
    };

    // 1. Discover playlists from source URLs concurrently (unless resumed with already-discovered tasks)
    let discoveredTasks: DiscoveredAutoSyncTask[] = [...(job.discoveredTasks || [])];
    if (
      discoveredTasks.length === 0 &&
      sourceUrls.length > 0 &&
      (mode === 'source_urls' || mode === 'both')
    ) {
      job.phase = 'Discovering Drama, Movie, OST & Promo playlists (fast parallel scan)...';
      job.currentCategory = 'discovery';
      checkpoint(true);

      const seenPlaylistUrls = new Set<string>();
      await runWithConcurrency(
        sourceUrls,
        DISCOVERY_CONCURRENCY,
        async (srcUrl) => {
          const disc = await discoverChannelDramaPlaylists(srcUrl);
          if (!disc.ok) {
            job.errors.push(`${srcUrl}: ${disc.error || 'Could not inspect URL.'}`);
            return;
          }
          if (disc.channelTitle) {
            job.currentChannel = detectCanonicalPakistaniChannel(disc.channelTitle) || disc.channelTitle;
          }
          for (const pl of disc.playlists) {
            const cls = classifyYouTubePlaylistTitle(pl.title || '');
            if (pl.title && (cls.category === 'exclude' || isPermanentlyExcludedTitle(pl.title))) continue;
            const kind: PlaylistContentCategory =
              pl.playlistKind || (cls.category === 'exclude' ? 'drama' : cls.category);
            const normUrl = pl.playlistUrl.trim();
            if (!seenPlaylistUrls.has(normUrl)) {
              seenPlaylistUrls.add(normUrl);
              discoveredTasks.push({
                taskKey: `pl:${normUrl}`,
                playlistId: pl.playlistId,
                channelId: disc.channelId,
                playlistUrl: normUrl,
                playlistTitle: pl.title,
                channelTitle: pl.channelTitle || disc.channelTitle,
                playlistKind: kind,
                thumbnailUrl: pl.thumbnailUrl,
              });
              job.discoveredCount = discoveredTasks.length;
            }
          }
        },
        () => Boolean(job.pauseRequested)
      );
      job.discoveredTasks = discoveredTasks;
      job.discoveredCount = discoveredTasks.length;
      checkpoint(true);
    }

    if (job.pauseRequested) {
      job.status = 'paused';
      job.phase = `Paused at ${job.processedDramas} / ${job.totalDramas}`;
      checkpoint(true);
      return;
    }

    // 2. Build catalog sync targets — STRICTLY scoped to submitted channel(s) whenever sourceUrls are provided!
    const initialStore = loadStore();
    const scopedChannels = new Set<string>();
    if (sourceUrls.length > 0) {
      for (const t of discoveredTasks) {
        const ch = detectCanonicalPakistaniChannel(t.channelTitle || '') || (t.channelTitle || '').trim();
        if (ch) scopedChannels.add(ch.toLowerCase());
      }
      for (const u of sourceUrls) {
        const lower = u.toLowerCase();
        if (lower.includes('arydigital') || lower.includes('ary')) scopedChannels.add('ary digital');
        if (lower.includes('humtv') || lower.includes('hum')) scopedChannels.add('hum tv');
        if (lower.includes('harpalgeo') || lower.includes('geotv') || lower.includes('geo')) scopedChannels.add('geo tv');
        if (lower.includes('greentv') || lower.includes('green')) scopedChannels.add('green entertainment');
      }
    }
    const catalogDramaIds: string[] =
      mode === 'catalog_all' || mode === 'both'
        ? initialStore.content
            .filter((c) => {
              if (c.type !== 'drama' && c.type !== 'ost') return false;
              if (classifyYouTubePlaylistTitle(c.title).category === 'exclude') return false;
              if (isPermanentlyExcludedContent(c.id, c.title)) return false;
              if (sourceUrls.length > 0 && scopedChannels.size > 0) {
                const chNorm = (detectCanonicalPakistaniChannel(c.channelOrStudio || '') || c.channelOrStudio || '').toLowerCase();
                return scopedChannels.has(chNorm);
              }
              return mode === 'catalog_all';
            })
            .map((c) => c.id)
        : [];

    const workQueue: SyncWorkItem[] = [];
    for (const t of discoveredTasks) {
      if (!completedSet.has(t.taskKey)) {
        workQueue.push({ kind: 'playlist', task: t });
      }
    }
    for (const cid of catalogDramaIds) {
      const ck = `cnt:${cid}`;
      if (!completedSet.has(ck)) {
        workQueue.push({ kind: 'catalog', taskKey: ck, contentId: cid });
      }
    }

    job.totalDramas = completedSet.size + workQueue.length;
    job.discoveredCount = Math.max(job.discoveredCount || 0, job.totalDramas);
    const syncedDramaIds = new Set<string>();
    job.phase = `Syncing ${workQueue.length} item(s) with ${WORKER_CONCURRENCY} parallel workers...`;
    checkpoint(true);

    const recordFailure = (failure: FailedAutoSyncTask) => {
      job.errors.push(`${failure.label}: ${failure.error}`);
      const existingList = job.failedTasks || [];
      if (!existingList.some((f) => f.taskKey === failure.taskKey)) {
        existingList.push(failure);
      }
      job.failedTasks = existingList;
      job.failedCount = existingList.length;
    };

    const removeFailureIfRecovered = (taskKey: string) => {
      if (job.failedTasks && job.failedTasks.length > 0) {
        job.failedTasks = job.failedTasks.filter((f) => f.taskKey !== taskKey);
        job.failedCount = job.failedTasks.length;
      }
    };

    // 3. Process unified queue with bounded worker concurrency & serialized atomic store commits
    await runWithConcurrency(
      workQueue,
      WORKER_CONCURRENCY,
      async (workItem) => {
        if (job.pauseRequested) return;

        if (workItem.kind === 'playlist') {
          const task = workItem.task;
          const displayTaskTitle =
            cleanPlaylistTitleToDramaName(task.playlistTitle) ||
            task.playlistTitle ||
            task.playlistUrl;
          job.currentDramaTitle = displayTaskTitle;
          job.currentChannel =
            detectCanonicalPakistaniChannel(task.channelTitle) || task.channelTitle || '';
          job.currentCategory = task.playlistKind || 'drama';
          job.phase =
            task.playlistKind === 'movie'
              ? 'Syncing complete Movie playlists...'
              : task.playlistKind === 'ost'
                ? 'Syncing OST playlists & soundtracks...'
                : task.playlistKind === 'promo'
                  ? `Syncing Upcoming Promos (> ${PROMO_INITIAL_CUTOFF_DATE})...`
                  : 'Syncing complete Drama playlists...';

          try {
            const plResult = await fetchAuthorizedPlaylistUrl(
              task.playlistUrl,
              task.playlistKind === 'promo' ? { maxPages: 4, maxItems: 140 } : undefined
            );
            const effectiveKind: PlaylistContentCategory =
              plResult.playlistCategory || task.playlistKind || 'drama';
            job.currentCategory = effectiveKind;
            if (plResult.channelTitle) {
              job.currentChannel =
                detectCanonicalPakistaniChannel(plResult.channelTitle) || plResult.channelTitle;
            }

            if (
              plResult.playlistTitle &&
              (classifyYouTubePlaylistTitle(plResult.playlistTitle).category === 'exclude' ||
                isPermanentlyExcludedTitle(plResult.playlistTitle) ||
                isPermanentlyExcludedTitle(displayTaskTitle))
            ) {
              completedSet.add(task.taskKey);
              removeFailureIfRecovered(task.taskKey);
              job.processedDramas += 1;
              checkpoint();
              return;
            }

            if (!plResult.ok || plResult.items.length === 0) {
              const errMsg = plResult.error || 'Playlist returned no playable full videos.';
              recordFailure({
                taskKey: task.taskKey,
                label: displayTaskTitle,
                taskType: 'playlist',
                playlistUrl: task.playlistUrl,
                playlistTitle: task.playlistTitle,
                channelTitle: task.channelTitle,
                playlistKind: effectiveKind,
                thumbnailUrl: task.thumbnailUrl,
                error: errMsg,
              });
              upsertJobResult(job, {
                dramaId: '',
                title: displayTaskTitle,
                resultType: effectiveKind,
                action: 'error',
                newEpisodes: 0,
                updatedEpisodes: 0,
                skippedDuplicates: 0,
                totalPlaylistItems: 0,
                metadataUpdated: false,
                error: errMsg,
              });
              job.processedDramas += 1;
              checkpoint();
              return;
            }

            const cleanItems = plResult.items.filter(
              (item) =>
                !isShortOrNonEpisodeVideo({
                  title: item.title,
                  description: item.description,
                  channelTitle: plResult.channelTitle || task.channelTitle,
                  url: item.watchUrl,
                  durationSeconds: item.durationSeconds,
                  playlistMode: effectiveKind,
                })
            );

            // A. PROMO PLAYLIST BRANCH (inclusive >= 2026-12-15 cutoff; undated -> needs review)
            if (effectiveKind === 'promo') {
              await enrichPlaylistPublishedDates(cleanItems, {
                playlistId: task.playlistId || plResult.playlistId,
                channelId: task.channelId || plResult.channelId,
                maxVideoPageLookups: 30,
              });

              const ts = new Date().toISOString();
              const channelName = (
                detectCanonicalPakistaniChannel(plResult.channelTitle || task.channelTitle) ||
                'Official Channel'
              ).slice(0, 120);

              let newPromosCount = 0;
              let dupPromosCount = 0;
              let skippedOldCount = 0;

              await withStoreLock(() => {
                const store = loadStore();
                for (const item of cleanItems) {
                  const detectedCat = classifyPromoCategory(
                    item.title,
                    item.description || '',
                    undefined,
                    item.parsedEpisodeNumber
                  );
                  const verifiedDate = extractVerifiedIsoDate(item.publishedAt);
                  if (verifiedDate && !isPromoPublishedAfterCutoff(verifiedDate, detectedCat)) {
                    skippedOldCount += 1;
                    continue;
                  }
                  const hasVerifiedDate = Boolean(verifiedDate);
                  const playUrl = item.directMediaUrl || item.embedUrl;
                  const isDupPromo = store.promos.some(
                    (p) =>
                      (item.videoId && p.teaserSource?.url?.includes(item.videoId)) ||
                      p.teaserSource?.url === playUrl ||
                      p.title.trim().toLowerCase() === item.title.trim().toLowerCase()
                  );
                  if (isDupPromo) {
                    dupPromosCount += 1;
                    continue;
                  }

                  const guessedDramaName =
                    extractDramaNameFromPromoTitle(item.title) || displayTaskTitle;
                  const normGuessed = normalizeMediaTitle(guessedDramaName);
                  const matchedDrama = store.content.find(
                    (c) =>
                      c.type === 'drama' &&
                      normGuessed &&
                      normalizeMediaTitle(c.title) === normGuessed
                  );

                  const promo: UpcomingPromo = {
                    id: `prm_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
                    contentId: matchedDrama?.id || '',
                    dramaTitle: matchedDrama?.title || guessedDramaName.slice(0, 160),
                    channelName,
                    publishedAt: item.publishedAt ? item.publishedAt.slice(0, 10) : undefined,
                    promoCategory: detectedCat,
                    episodeNumber: item.parsedEpisodeNumber,
                    episodeNumberConfirmed: Boolean(
                      item.episodeNumberConfirmed && item.parsedEpisodeNumber
                    ),
                    title: item.title.slice(0, 200),
                    description: (item.description || '').slice(0, 1500),
                    thumbnailUrl: sanitizeMediaUrl(item.thumbnailUrl),
                    teaserSource: {
                      kind: 'embed',
                      url: playUrl,
                      availableQualities: ['auto'],
                      subtitles: [],
                      audioTracks: [],
                    },
                    releaseDate: undefined,
                    releaseDateConfirmed: false,
                    releaseStatus: 'upcoming',
                    ...(hasVerifiedDate
                      ? {}
                      : {
                          classificationUncertain: true,
                          classificationReason: `Missing verified original publication date — queued for Owner review (cutoff: ${PROMO_INITIAL_CUTOFF_DATE}).`,
                        }),
                    verificationStatus: hasVerifiedDate && publishNewDramas ? 'approved' : 'pending_verification',
                    publicationStatus: hasVerifiedDate && publishNewDramas ? 'published' : 'pending_publication',
                    isPublished: hasVerifiedDate && publishNewDramas,
                    sourceReference: item.watchUrl || task.playlistUrl,
                    updatedAt: ts,
                  };

                  store.promos.unshift(promo);
                  newPromosCount += 1;
                  job.promosCreated += 1;
                  if (promo.isPublished) {
                    pushVerifiedNotification(store, {
                      type: 'new_teaser',
                      title: `${promo.dramaTitle} — Promo`,
                      message: `${channelName}: ${promo.title}`,
                      contentId: matchedDrama?.id,
                    });
                  }
                }
                if (newPromosCount > 0) saveStore(store);
              });

              job.promosSkippedOld += skippedOldCount;
              job.skippedDuplicates += dupPromosCount;
              upsertJobResult(job, {
                dramaId: `promo_pl_${extractYouTubePlaylistId(task.playlistUrl) || task.playlistUrl}`,
                title: `${displayTaskTitle} (${channelName} Promos)`,
                resultType: 'promo',
                action: newPromosCount > 0 ? 'created' : 'skipped',
                newEpisodes: newPromosCount,
                updatedEpisodes: 0,
                skippedDuplicates: dupPromosCount + skippedOldCount,
                totalPlaylistItems: cleanItems.length,
                metadataUpdated: false,
              });
              completedSet.add(task.taskKey);
              removeFailureIfRecovered(task.taskKey);
              job.processedDramas += 1;
              checkpoint();
              return;
            }

            // B. OST PLAYLIST BRANCH (Complete Official Soundtracks with verified singer & drama linking)
            if (effectiveKind === 'ost') {
              const ts = new Date().toISOString();
              const taskPid = extractYouTubePlaylistId(task.playlistUrl);
              const rawPlaylistTitle =
                normalizeUnicodeFancyText(plResult.playlistTitle || task.playlistTitle || '') ||
                'Drama OSTs';
              const ostPlaylistTitle = rawPlaylistTitle.slice(0, 200);
              const channelName = (
                detectCanonicalPakistaniChannel(plResult.channelTitle || task.channelTitle) ||
                'Official Channel'
              ).slice(0, 120);
              const normOstName = normalizeMediaTitle(ostPlaylistTitle);
              const ostCollectionMeta = extractOstTrackMetadata(
                ostPlaylistTitle,
                plResult.playlistDescription
              );

              let ostSummary: {
                id: string;
                title: string;
                releaseStatus: ReleaseStatus;
                isNew: boolean;
                newCount: number;
                dupCount: number;
                tracksToCache: Episode[];
                ostItemToCache?: MediaContent;
              } = {
                id: '',
                title: ostPlaylistTitle,
                releaseStatus: 'finished',
                isNew: false,
                newCount: 0,
                dupCount: 0,
                tracksToCache: [],
              };

              await withStoreLock(() => {
                const store = loadStore();
                const dramaByNormTitle = new Map<string, MediaContent>();
                for (const c of store.content) {
                  if (c.type === 'drama') {
                    const nt = normalizeMediaTitle(c.title);
                    if (nt && !dramaByNormTitle.has(nt)) dramaByNormTitle.set(nt, c);
                  }
                }
                const matchedCollectionDrama = ostCollectionMeta.dramaTitle
                  ? dramaByNormTitle.get(normalizeMediaTitle(ostCollectionMeta.dramaTitle))
                  : undefined;

                let ostContent = store.content.find((c) => {
                  if (c.type !== 'ost') return false;
                  if (c.linkedPlaylistUrl && c.linkedPlaylistUrl === task.playlistUrl) return true;
                  if (taskPid && extractYouTubePlaylistId(c.linkedPlaylistUrl) === taskPid) return true;
                  return Boolean(normOstName && normalizeMediaTitle(c.title) === normOstName);
                });

                const isNewOst = !ostContent;
                if (!ostContent) {
                  const firstThumb = sanitizeMediaUrl(
                    task.thumbnailUrl || cleanItems[0]?.thumbnailUrl || ''
                  );
                  const singlePlayUrl = cleanItems[0]?.directMediaUrl || cleanItems[0]?.embedUrl || '';
                  ostContent = {
                    id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
                    type: 'ost',
                    title: ostPlaylistTitle,
                    titleConfirmed: true,
                    description:
                      plResult.playlistDescription?.slice(0, 2000) ||
                      `Official Original Soundtracks (OSTs) from ${channelName}.`,
                    channelOrStudio: channelName,
                    genres: ['OST', 'Soundtrack'],
                    cast: [],
                    posterUrl: firstThumb,
                    backdropUrl: firstThumb,
                    releaseStatus: 'finished',
                    releaseDateConfirmed: false,
                    audioLanguages: ['Urdu'],
                    subtitleLanguages: [],
                    source: singlePlayUrl
                      ? {
                          kind: 'embed',
                          url: singlePlayUrl,
                          availableQualities: ['auto'],
                          subtitles: [],
                          audioTracks: [],
                        }
                      : undefined,
                    linkedPlaylistUrl: sanitizeMediaUrl(task.playlistUrl),
                    ...(ostCollectionMeta.singer ? { singer: ostCollectionMeta.singer } : {}),
                    ...(matchedCollectionDrama
                      ? {
                          linkedDramaId: matchedCollectionDrama.id,
                          linkedDramaTitle: matchedCollectionDrama.title,
                        }
                      : ostCollectionMeta.dramaTitle
                        ? { linkedDramaTitle: ostCollectionMeta.dramaTitle }
                        : {}),
                    lastSyncedAt: ts,
                    verificationStatus: publishNewDramas ? 'approved' : 'pending_verification',
                    isPublished: publishNewDramas,
                    sourceReference: task.playlistUrl,
                    viewCount: 0,
                    createdAt: ts,
                    updatedAt: ts,
                  };
                  store.content.unshift(ostContent);
                  job.ostsCreated += 1;
                } else {
                  ostContent.linkedPlaylistUrl = sanitizeMediaUrl(task.playlistUrl);
                  if (!ostContent.channelOrStudio) ostContent.channelOrStudio = channelName;
                  if (!ostContent.singer && ostCollectionMeta.singer) {
                    ostContent.singer = ostCollectionMeta.singer;
                  }
                  if (!ostContent.linkedDramaId && matchedCollectionDrama) {
                    ostContent.linkedDramaId = matchedCollectionDrama.id;
                    ostContent.linkedDramaTitle = matchedCollectionDrama.title;
                  }
                  ostContent.lastSyncedAt = ts;
                  ostContent.updatedAt = ts;
                }

                syncedDramaIds.add(ostContent.id);
                const existingTracks = store.episodes.filter((e) => e.contentId === ostContent!.id);
                let maxTrackNum = existingTracks.reduce(
                  (m, e) => Math.max(m, e.episodeNumber || 0),
                  0
                );
                let newTracksCount = 0;
                let dupTracksCount = 0;
                const newlyAddedTracks: Episode[] = [];

                for (const item of cleanItems) {
                  const trackMeta = extractOstTrackMetadata(item.title, item.description);
                  const linkedDrama = trackMeta.dramaTitle
                    ? dramaByNormTitle.get(normalizeMediaTitle(trackMeta.dramaTitle))
                    : undefined;
                  const playUrl = item.directMediaUrl || item.embedUrl;
                  const stableNewId = extractStableVideoId(playUrl) || (item.videoId ? `yt:${item.videoId}` : null);
                  const matchTrack = existingTracks.find((ep) => {
                    const existingStableId =
                      extractStableVideoId(ep.source?.url) ||
                      extractStableVideoId(ep.sourceReference);
                    if (stableNewId && existingStableId) {
                      return stableNewId === existingStableId;
                    }
                    if (playUrl && ep.source?.url === playUrl) return true;
                    return ep.title.trim().toLowerCase() === item.title.trim().toLowerCase();
                  });
                  if (matchTrack) {
                    let enriched = false;
                    if (!matchTrack.singer && trackMeta.singer) {
                      matchTrack.singer = trackMeta.singer;
                      enriched = true;
                    }
                    if (!matchTrack.linkedDramaId && linkedDrama) {
                      matchTrack.linkedDramaId = linkedDrama.id;
                      matchTrack.linkedDramaTitle = linkedDrama.title;
                      enriched = true;
                    } else if (!matchTrack.linkedDramaTitle && trackMeta.dramaTitle) {
                      matchTrack.linkedDramaTitle = trackMeta.dramaTitle;
                      enriched = true;
                    }
                    if (enriched) matchTrack.updatedAt = ts;
                    dupTracksCount += 1;
                    continue;
                  }
                  maxTrackNum += 1;
                  const trackEp = buildEpisodeFromPlaylistItem(
                    ostContent,
                    item,
                    maxTrackNum,
                    ts,
                    sanitizeMediaUrl
                  );
                  trackEp.title = trackMeta.cleanTitle || trackEp.title;
                  trackEp.episodeNumber = maxTrackNum;
                  if (trackMeta.singer) trackEp.singer = trackMeta.singer;
                  if (linkedDrama) {
                    trackEp.linkedDramaId = linkedDrama.id;
                    trackEp.linkedDramaTitle = linkedDrama.title;
                  } else if (trackMeta.dramaTitle) {
                    trackEp.linkedDramaTitle = trackMeta.dramaTitle;
                  }
                  newlyAddedTracks.push(trackEp);
                  store.episodes.push(trackEp);
                  existingTracks.push(trackEp);
                  newTracksCount += 1;
                }

                if (!isNewOst && newTracksCount > 0) job.ostsUpdated += 1;
                job.newEpisodesAdded += newTracksCount;
                job.skippedDuplicates += dupTracksCount;
                saveStore(store);

                ostSummary = {
                  id: ostContent.id,
                  title: ostContent.title,
                  releaseStatus: ostContent.releaseStatus,
                  isNew: isNewOst,
                  newCount: newTracksCount,
                  dupCount: dupTracksCount,
                  tracksToCache: newlyAddedTracks,
                  ostItemToCache: { ...ostContent },
                };
              });

              if (ostSummary.ostItemToCache) {
                const assetClone = {
                  posterUrl: ostSummary.ostItemToCache.posterUrl,
                  backdropUrl: ostSummary.ostItemToCache.backdropUrl,
                  cast: ostSummary.ostItemToCache.cast,
                };
                const changedAssets = await persistContentAssets(assetClone);
                await cacheEpisodeThumbnailsBatched(ostSummary.tracksToCache);
                if (changedAssets || ostSummary.tracksToCache.some((t) => t.thumbnailUrl.startsWith('/api/media/files/'))) {
                  await withStoreLock(() => {
                    const st = loadStore();
                    const target = st.content.find((c) => c.id === ostSummary.id);
                    if (target && changedAssets) {
                      target.posterUrl = assetClone.posterUrl;
                      target.backdropUrl = assetClone.backdropUrl;
                    }
                    const thumbById = new Map(ostSummary.tracksToCache.map((t) => [t.id, t.thumbnailUrl]));
                    for (const ep of st.episodes) {
                      const localThumb = thumbById.get(ep.id);
                      if (localThumb) ep.thumbnailUrl = localThumb;
                    }
                    saveStore(st);
                  });
                }
              }

              upsertJobResult(job, {
                dramaId: ostSummary.id,
                title: `${ostSummary.title} (OST)`,
                resultType: 'ost',
                action: ostSummary.isNew ? 'created' : ostSummary.newCount > 0 ? 'synced' : 'skipped',
                newEpisodes: ostSummary.newCount,
                updatedEpisodes: 0,
                skippedDuplicates: ostSummary.dupCount,
                totalPlaylistItems: cleanItems.length,
                metadataUpdated: false,
                releaseStatus: ostSummary.releaseStatus,
              });
              completedSet.add(task.taskKey);
              removeFailureIfRecovered(task.taskKey);
              job.processedDramas += 1;
              checkpoint();
              return;
            }

            // C. MOVIE PLAYLIST BRANCH -> Parallelize metadata lookups before single lock commit!
            if (effectiveKind === 'movie') {
              const ts = new Date().toISOString();
              const movieMetaMap = new Map<string, VerifiedMetadataResult | undefined>();
              if (refreshMetadata) {
                await runWithConcurrency(
                  cleanItems,
                  MOVIE_METADATA_CONCURRENCY,
                  async (item) => {
                    const mTitle = (
                      cleanMovieTitleFromVideoTitle(item.title) || item.title
                    ).slice(0, 200);
                    const lookup = await lookupVerifiedDramaMetadata(mTitle, 'movie', {
                      channel: plResult.channelTitle || task.channelTitle,
                    });
                    movieMetaMap.set(item.videoId || item.title, lookup.results[0]);
                  }
                );
              }

              let newMovies = 0;
              let updatedMovies = 0;
              let dupMovies = 0;
              let metaUpdatedAny = false;
              const movieAssetsToPersist: { id: string; clone: Pick<MediaContent, 'posterUrl' | 'backdropUrl' | 'cast'> }[] = [];

              await withStoreLock(() => {
                const store = loadStore();
                for (const item of cleanItems) {
                  if (isMoviePromoOrClipTitle(item.title, item.description || '')) {
                    continue;
                  }
                  const movieTitle = (
                    cleanMovieTitleFromVideoTitle(item.title) || item.title
                  ).slice(0, 200);
                  if (isMoviePromoOrClipTitle(movieTitle)) {
                    continue;
                  }
                  const normMovieTitle = normalizeMediaTitle(movieTitle);
                  const playUrl = item.directMediaUrl || item.embedUrl;
                  const playKind: MediaSourceConfig['kind'] =
                    item.sourceKindHint === 'mp4'
                      ? 'mp4'
                      : item.sourceKindHint === 'hls'
                        ? 'hls'
                        : 'embed';

                  const existingMovie = store.content.find(
                    (c) =>
                      c.type === 'movie' &&
                      ((item.videoId && c.source?.url?.includes(item.videoId)) ||
                        c.source?.url === playUrl ||
                        (normMovieTitle && normalizeMediaTitle(c.title) === normMovieTitle))
                  );
                  const meta = movieMetaMap.get(item.videoId || item.title);
                  const ytParsed = extractMetadataFromYouTubeDescription(
                    item.description,
                    movieTitle,
                    plResult.channelTitle || task.channelTitle
                  );

                  if (!existingMovie) {
                    const releaseDate =
                      meta?.releaseDate ||
                      ytParsed.releaseDate ||
                      (item.publishedAt ? item.publishedAt.slice(0, 10) : '');
                    const releaseDateConfirmed = Boolean(releaseDate);
                    const yr = releaseDate ? Number(releaseDate.slice(0, 4)) : undefined;
                    const candidatePoster = sanitizeMediaUrl(
                      meta?.posterUrl || item.thumbnailUrl || task.thumbnailUrl || ''
                    );
                    const candidateBackdrop = sanitizeMediaUrl(
                      meta?.backdropUrl || item.thumbnailUrl || candidatePoster
                    );

                    const newMovie: MediaContent = {
                      id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
                      type: 'movie',
                      title: (meta?.title || movieTitle).slice(0, 200),
                      titleConfirmed: true,
                      description: (
                        ytParsed.description ||
                        meta?.description ||
                        item.description ||
                        ''
                      ).slice(0, 3000),
                      channelOrStudio: (
                        detectCanonicalPakistaniChannel(
                          meta?.channelOrStudio || plResult.channelTitle || task.channelTitle || ''
                        )
                      ).slice(0, 120),
                      genres: meta?.genres?.slice(0, 15) || ytParsed.genres || ['Movie'],
                      cast: (ytParsed.cast.length > 0 ? ytParsed.cast : meta?.cast || []).slice(0, 24),
                      director: (ytParsed.director || meta?.director || '').slice(0, 300) || undefined,
                      producer: (ytParsed.producer || meta?.producer || '').slice(0, 300) || undefined,
                      posterUrl: candidatePoster,
                      backdropUrl: candidateBackdrop,
                      releaseStatus: 'finished',
                      releaseDate: releaseDateConfirmed ? releaseDate.slice(0, 20) : undefined,
                      releaseDateConfirmed,
                      releaseYear: yr && Number.isFinite(yr) ? yr : undefined,
                      releaseYearConfirmed: Boolean(yr && Number.isFinite(yr)),
                      durationMinutes:
                        item.durationSeconds && item.durationSeconds > 60
                          ? Math.round(item.durationSeconds / 60)
                          : undefined,
                      durationConfirmed: Boolean(item.durationSeconds && item.durationSeconds > 60),
                      audioLanguages: ['Urdu'],
                      subtitleLanguages: ['English'],
                      source: {
                        kind: playKind,
                        url: playUrl,
                        availableQualities: ['auto'],
                        subtitles: [],
                        audioTracks: [],
                      },
                      linkedPlaylistUrl: sanitizeMediaUrl(task.playlistUrl),
                      lastSyncedAt: ts,
                      verificationStatus: publishNewDramas ? 'approved' : 'pending_verification',
                      isPublished: publishNewDramas,
                      sourceReference: item.watchUrl || meta?.sourceReference || task.playlistUrl,
                      isTrending: true,
                      viewCount: 0,
                      createdAt: ts,
                      updatedAt: ts,
                    };
                    store.content.unshift(newMovie);
                    movieAssetsToPersist.push({
                      id: newMovie.id,
                      clone: {
                        posterUrl: newMovie.posterUrl,
                        backdropUrl: newMovie.backdropUrl,
                        cast: newMovie.cast,
                      },
                    });
                    newMovies += 1;
                    job.moviesCreated += 1;
                    if (meta || ytParsed.description) {
                      metaUpdatedAny = true;
                      job.metadataUpdatedCount += 1;
                    }
                    if (newMovie.isPublished) {
                      pushVerifiedNotification(store, {
                        type: 'new_movie',
                        title: newMovie.title,
                        message: `Complete Movie Auto-Sync added ${newMovie.title}.`,
                        contentId: newMovie.id,
                      });
                    }
                  } else {
                    let changed = false;
                    if (
                      !existingMovie.source ||
                      existingMovie.source.kind === 'none' ||
                      !existingMovie.source.url
                    ) {
                      existingMovie.source = {
                        kind: playKind,
                        url: playUrl,
                        availableQualities: ['auto'],
                        subtitles: [],
                        audioTracks: [],
                      };
                      changed = true;
                    }
                    if (!existingMovie.posterUrl && item.thumbnailUrl) {
                      existingMovie.posterUrl = sanitizeMediaUrl(item.thumbnailUrl);
                      changed = true;
                    }
                    if (
                      applyVerifiedMetadataToDrama(
                        existingMovie,
                        meta,
                        sanitizeMediaUrl,
                        [],
                        { videoDescriptions: [item.description] }
                      )
                    ) {
                      changed = true;
                      metaUpdatedAny = true;
                      job.metadataUpdatedCount += 1;
                    }
                    movieAssetsToPersist.push({
                      id: existingMovie.id,
                      clone: {
                        posterUrl: existingMovie.posterUrl,
                        backdropUrl: existingMovie.backdropUrl,
                        cast: existingMovie.cast,
                      },
                    });
                    if (changed) {
                      existingMovie.lastSyncedAt = ts;
                      existingMovie.updatedAt = ts;
                      updatedMovies += 1;
                      job.moviesUpdated += 1;
                    } else {
                      dupMovies += 1;
                    }
                  }
                }
                if (newMovies > 0 || updatedMovies > 0) saveStore(store);
              });

              // Cache movie posters outside store lock, then commit path upgrades
              if (movieAssetsToPersist.length > 0) {
                const updatedMovieAssets = new Map<string, Pick<MediaContent, 'posterUrl' | 'backdropUrl' | 'cast'>>();
                await runWithConcurrency(movieAssetsToPersist, 4, async (entry) => {
                  const changed = await persistContentAssets(entry.clone);
                  if (changed) updatedMovieAssets.set(entry.id, entry.clone);
                });
                if (updatedMovieAssets.size > 0) {
                  await withStoreLock(() => {
                    const st = loadStore();
                    for (const item of st.content) {
                      const patch = updatedMovieAssets.get(item.id);
                      if (!patch) continue;
                      item.posterUrl = patch.posterUrl;
                      item.backdropUrl = patch.backdropUrl;
                      item.cast = patch.cast;
                    }
                    saveStore(st);
                  });
                }
              }

              job.skippedDuplicates += dupMovies;
              upsertJobResult(job, {
                dramaId: `movie_pl_${extractYouTubePlaylistId(task.playlistUrl) || task.playlistUrl}`,
                title: `${displayTaskTitle} (Movie Playlist)`,
                resultType: 'movie',
                action: newMovies > 0 ? 'created' : updatedMovies > 0 ? 'synced' : 'skipped',
                newEpisodes: newMovies,
                updatedEpisodes: updatedMovies,
                skippedDuplicates: dupMovies,
                totalPlaylistItems: cleanItems.length,
                metadataUpdated: metaUpdatedAny,
              });
              completedSet.add(task.taskKey);
              removeFailureIfRecovered(task.taskKey);
              job.processedDramas += 1;
              checkpoint();
              return;
            }

            // D. DRAMA PLAYLIST BRANCH (YouTube Descriptions Priority #1/#2 + Verified Metadata + 30-day ON AIR rule)
            const rawCandidateName =
              cleanPlaylistTitleToDramaName(plResult.playlistTitle || task.playlistTitle) ||
              plResult.playlistTitle ||
              'Imported Drama';
            const taskPid = extractYouTubePlaylistId(task.playlistUrl);
            const normTaskName = normalizeDramaIdentityTitle(rawCandidateName);
            const taskChannelNorm = detectCanonicalPakistaniChannel(
              plResult.channelTitle || task.channelTitle || ''
            ).toLowerCase();
            const taskExplicitYear = extractExplicitYearFromTitle(rawCandidateName);
            const videoDescriptions = cleanItems
              .slice(0, 3)
              .map((it) => it.description)
              .filter(Boolean);

            let meta: VerifiedMetadataResult | undefined;
            if (refreshMetadata) {
              const lookup = await lookupVerifiedDramaMetadata(rawCandidateName, 'tv', {
                channel: plResult.channelTitle || task.channelTitle,
              });
              if (lookup.results.length > 0) {
                meta = lookup.results[0];
              }
            }

            const episodeDates = cleanItems
              .map((i) => i.publishedAt)
              .filter((d): d is string => Boolean(d));
            const ts = new Date().toISOString();

            const dramaSummary = await withStoreLock<{
              dramaId: string;
              dramaTitle: string;
              releaseStatus: ReleaseStatus;
              broadcastSchedule?: string;
              isNewDrama: boolean;
              metadataUpdated: boolean;
              newEpCount: number;
              updEpCount: number;
              dupCount: number;
              assetClone: Pick<MediaContent, 'posterUrl' | 'backdropUrl' | 'cast'>;
              epsToPersistThumb: Episode[];
            } | null>(() => {
              const store = loadStore();
              let drama = store.content.find((c) => {
                if (c.type !== 'drama') return false;
                if (c.linkedPlaylistUrl && c.linkedPlaylistUrl === task.playlistUrl) return true;
                if (taskPid && extractYouTubePlaylistId(c.linkedPlaylistUrl) === taskPid) return true;
                if (!normTaskName || normalizeDramaIdentityTitle(c.title) !== normTaskName) return false;
                const candChannelNorm = detectCanonicalPakistaniChannel(c.channelOrStudio || '').toLowerCase();
                if (taskChannelNorm && candChannelNorm && taskChannelNorm !== candChannelNorm) return false;
                const candExplicitYear = extractExplicitYearFromTitle(c.title, c.releaseYear, c.releaseDate);
                if (taskExplicitYear && candExplicitYear && taskExplicitYear !== candExplicitYear) return false;
                return true;
              });

              let isNewDrama = false;
              let metadataUpdated = false;

              if (!drama) {
                isNewDrama = true;
                const firstDescMeta = extractMetadataFromYouTubeDescription(
                  [plResult.playlistDescription || '', ...videoDescriptions].join('\n'),
                  rawCandidateName,
                  plResult.channelTitle || task.channelTitle
                );
                const releaseDate = meta?.releaseDate || firstDescMeta.releaseDate || '';
                const releaseDateConfirmed = Boolean(releaseDate);
                const yr = releaseDate ? Number(releaseDate.slice(0, 4)) : firstDescMeta.releaseYear;
                const fallbackPoster = sanitizeMediaUrl(
                  meta?.posterUrl || task.thumbnailUrl || cleanItems[0]?.thumbnailUrl || ''
                );
                const fallbackBackdrop = sanitizeMediaUrl(
                  meta?.backdropUrl || cleanItems[0]?.thumbnailUrl || fallbackPoster
                );
                const detectedStatus = inferDramaReleaseStatus({
                  metaAirStatus: meta?.airStatus,
                  releaseDate: releaseDate || undefined,
                  releaseDateConfirmed,
                  episodeDates,
                });

                  const confidence = evaluateClassificationConfidence({
                    title: (meta?.title || rawCandidateName).slice(0, 200),
                    category: 'drama',
                    description: firstDescMeta.description || meta?.description,
                    itemCount: cleanItems.length,
                  });
                  const yearAllowed = isEligibleReleaseYear(yr, { isFeatured: false });
                  const shouldPublish = publishNewDramas && !confidence.uncertain && yearAllowed;

                  drama = {
                    id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
                    type: 'drama',
                    title: stripScheduleAndChannelSuffixes(meta?.title || rawCandidateName).slice(0, 200),
                    titleConfirmed: true,
                    description: (firstDescMeta.description || meta?.description || '').slice(0, 3000),
                    channelOrStudio: (
                      detectCanonicalPakistaniChannel(
                        firstDescMeta.channelOrStudio ||
                          meta?.channelOrStudio ||
                          plResult.channelTitle ||
                          task.channelTitle ||
                          ''
                      )
                    ).slice(0, 120),
                    genres:
                      firstDescMeta.genres.length > 0
                        ? firstDescMeta.genres.slice(0, 15)
                        : meta?.genres?.slice(0, 15) || ['Drama'],
                    cast: (firstDescMeta.cast.length > 0 ? firstDescMeta.cast : meta?.cast || []).slice(
                      0,
                      24
                    ),
                    director: (firstDescMeta.director || meta?.director || '').slice(0, 300) || undefined,
                    producer: (firstDescMeta.producer || meta?.producer || '').slice(0, 300) || undefined,
                    posterUrl: fallbackPoster,
                    backdropUrl: fallbackBackdrop,
                    releaseStatus: detectedStatus,
                    releaseDate: releaseDateConfirmed ? releaseDate.slice(0, 20) : undefined,
                    releaseDateConfirmed,
                    releaseYear: yr && Number.isFinite(yr) ? yr : undefined,
                    releaseYearConfirmed: Boolean(yr && Number.isFinite(yr)),
                    broadcastSchedule:
                      detectedStatus === 'on_air'
                        ? (firstDescMeta.broadcastSchedule || meta?.broadcastSchedule || '').slice(
                            0,
                            120
                          ) || undefined
                        : undefined,
                    audioLanguages: ['Urdu'],
                    subtitleLanguages: ['English'],
                    linkedPlaylistUrl: sanitizeMediaUrl(task.playlistUrl),
                    lastSyncedAt: ts,
                    verificationStatus: shouldPublish ? 'approved' : 'pending_verification',
                    isPublished: shouldPublish,
                    ...(confidence.uncertain && confidence.reason
                      ? { uncertainFields: ['classification', confidence.reason] }
                      : {}),
                    sourceReference: meta?.sourceReference || task.playlistUrl,
                    isTrending: detectedStatus === 'on_air',
                    viewCount: 0,
                    createdAt: ts,
                    updatedAt: ts,
                  };
                if (meta || firstDescMeta.description) {
                  applyVerifiedMetadataToDrama(
                    drama,
                    meta,
                    sanitizeMediaUrl,
                    episodeDates,
                    { playlistDescription: plResult.playlistDescription, videoDescriptions }
                  );
                }
                store.content.unshift(drama);
                job.dramasCreated += 1;
                metadataUpdated = Boolean(meta || firstDescMeta.description);
              } else {
                drama.linkedPlaylistUrl = sanitizeMediaUrl(task.playlistUrl);
                drama.lastSyncedAt = ts;
                drama.updatedAt = ts;
                const allDates = [
                  ...episodeDates,
                  ...store.episodes
                    .filter((e) => e.contentId === drama!.id && e.releaseDate)
                    .map((e) => e.releaseDate!),
                ];
                metadataUpdated = applyVerifiedMetadataToDrama(
                  drama,
                  meta,
                  sanitizeMediaUrl,
                  allDates,
                  { playlistDescription: plResult.playlistDescription, videoDescriptions }
                );
              }

              syncedDramaIds.add(drama.id);

              const existingEps = store.episodes.filter((e) => e.contentId === drama!.id);
              const existingByUrl = new Map<string, Episode>();
              const existingByTitle = new Map<string, Episode>();
              const existingByVideoId = new Map<string, Episode>();
              let maxEpNum = 0;
              for (const ep of existingEps) {
                if ((ep.episodeNumber || 0) > maxEpNum) maxEpNum = ep.episodeNumber || 0;
                const url = ep.source?.url || '';
                if (url) {
                  existingByUrl.set(url, ep);
                  const vidMatch = url.match(/(?:embed\/|v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
                  if (vidMatch) existingByVideoId.set(vidMatch[1], ep);
                }
                const normTitle = ep.title.trim().toLowerCase();
                if (normTitle) existingByTitle.set(normTitle, ep);
              }

              let newEpCount = 0;
              let updEpCount = 0;
              let dupCount = 0;
              const epsToPersistThumb: Episode[] = [];

              for (const item of cleanItems) {
                // Multi-signal episode confidence guard: skip short/ambiguous clips instead of inflating episode counts
                const confidence = classifyEpisodeConfidence({
                  title: item.title,
                  durationSeconds: item.durationSeconds,
                  playlistMode: 'drama',
                });
                if (confidence !== 'episode') {
                  dupCount += 1;
                  continue;
                }

                const playUrl = item.directMediaUrl || item.embedUrl;
                const normItemTitle = item.title.trim().toLowerCase();
                const matchEp =
                  (item.videoId ? existingByVideoId.get(item.videoId) : undefined) ||
                  (playUrl ? existingByUrl.get(playUrl) : undefined) ||
                  (normItemTitle ? existingByTitle.get(normItemTitle) : undefined);

                if (matchEp) {
                  let changed = false;
                  if (!matchEp.thumbnailUrl && item.thumbnailUrl) {
                    matchEp.thumbnailUrl = sanitizeMediaUrl(item.thumbnailUrl);
                    changed = true;
                  }
                  if (matchEp.thumbnailUrl && !matchEp.thumbnailUrl.startsWith('/api/media/files/')) {
                    epsToPersistThumb.push({ ...matchEp });
                  }
                  if (!matchEp.description && item.description) {
                    matchEp.description = item.description.slice(0, 2000);
                    changed = true;
                  }
                  if (changed) {
                    matchEp.updatedAt = ts;
                    updEpCount += 1;
                  } else {
                    dupCount += 1;
                  }
                  continue;
                }
                maxEpNum += 1;
                const createdEp = buildEpisodeFromPlaylistItem(
                  drama,
                  item,
                  maxEpNum,
                  ts,
                  sanitizeMediaUrl
                );
                epsToPersistThumb.push(createdEp);
                store.episodes.push(createdEp);
                existingEps.push(createdEp);
                if (item.videoId) existingByVideoId.set(item.videoId, createdEp);
                if (playUrl) existingByUrl.set(playUrl, createdEp);
                if (normItemTitle) existingByTitle.set(normItemTitle, createdEp);
                newEpCount += 1;
              }

              if (!isNewDrama && (newEpCount > 0 || metadataUpdated)) {
                job.dramasUpdated += 1;
              }
              if (metadataUpdated) job.metadataUpdatedCount += 1;
              job.newEpisodesAdded += newEpCount;
              job.skippedDuplicates += dupCount;

              if (isNewDrama && drama.isPublished) {
                pushVerifiedNotification(store, {
                  type: drama.releaseStatus === 'upcoming' ? 'upcoming_release' : 'new_drama',
                  title: drama.title,
                  message: `Auto-Sync added ${drama.title} with ${newEpCount} episode${newEpCount === 1 ? '' : 's'}.`,
                  contentId: drama.id,
                });
              } else if (newEpCount > 0 && drama.isPublished) {
                pushVerifiedNotification(store, {
                  type: 'new_episode',
                  title: `${drama.title}: ${newEpCount} New Episode${newEpCount > 1 ? 's' : ''}`,
                  message: 'Auto-Sync added newly available episodes.',
                  contentId: drama.id,
                });
              }

              saveStore(store);

              return {
                dramaId: drama.id,
                dramaTitle: drama.title,
                releaseStatus: drama.releaseStatus,
                broadcastSchedule: drama.broadcastSchedule,
                isNewDrama,
                metadataUpdated,
                newEpCount,
                updEpCount,
                dupCount,
                assetClone: {
                  posterUrl: drama.posterUrl,
                  backdropUrl: drama.backdropUrl,
                  cast: drama.cast ? drama.cast.map((c) => ({ ...c })) : [],
                },
                epsToPersistThumb,
              };
            });

            if (dramaSummary) {
              const ds = dramaSummary;
              const assetsChanged = await persistContentAssets(ds.assetClone);
              await cacheEpisodeThumbnailsBatched(ds.epsToPersistThumb);
              const thumbPatches = new Map(
                ds.epsToPersistThumb
                  .filter((e) => e.thumbnailUrl.startsWith('/api/media/files/'))
                  .map((e) => [e.id, e.thumbnailUrl])
              );
              if (assetsChanged || thumbPatches.size > 0) {
                await withStoreLock(() => {
                  const st = loadStore();
                  if (assetsChanged) {
                    const target = st.content.find((c) => c.id === ds.dramaId);
                    if (target) {
                      target.posterUrl = ds.assetClone.posterUrl;
                      target.backdropUrl = ds.assetClone.backdropUrl;
                      target.cast = ds.assetClone.cast;
                    }
                  }
                  if (thumbPatches.size > 0) {
                    for (const ep of st.episodes) {
                      const localUrl = thumbPatches.get(ep.id);
                      if (localUrl) ep.thumbnailUrl = localUrl;
                    }
                  }
                  saveStore(st);
                });
              }

              upsertJobResult(job, {
                dramaId: ds.dramaId,
                title: ds.dramaTitle,
                resultType: 'drama',
                action: ds.isNewDrama ? 'created' : 'synced',
                newEpisodes: ds.newEpCount,
                updatedEpisodes: ds.updEpCount,
                skippedDuplicates: ds.dupCount,
                totalPlaylistItems: cleanItems.length,
                metadataUpdated: ds.metadataUpdated,
                releaseStatus: ds.releaseStatus,
                broadcastSchedule: ds.broadcastSchedule,
              });
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Unexpected sync failure.';
            recordFailure({
              taskKey: task.taskKey,
              label: displayTaskTitle,
              taskType: 'playlist',
              playlistUrl: task.playlistUrl,
              playlistTitle: task.playlistTitle,
              channelTitle: task.channelTitle,
              playlistKind: task.playlistKind,
              thumbnailUrl: task.thumbnailUrl,
              error: msg,
            });
            upsertJobResult(job, {
              dramaId: '',
              title: displayTaskTitle,
              resultType: task.playlistKind,
              action: 'error',
              newEpisodes: 0,
              updatedEpisodes: 0,
              skippedDuplicates: 0,
              totalPlaylistItems: 0,
              metadataUpdated: false,
              error: msg,
            });
          }

          completedSet.add(task.taskKey);
          removeFailureIfRecovered(task.taskKey);
          job.processedDramas += 1;
          checkpoint();
          return;
        }

        // CATALOG EXISTING ITEM BRANCH
        const { taskKey, contentId } = workItem;
        if (syncedDramaIds.has(contentId)) {
          completedSet.add(taskKey);
          job.totalDramas = Math.max(job.processedDramas, job.totalDramas - 1);
          checkpoint();
          return;
        }

        const preStore = loadStore();
        const preItem = preStore.content.find(
          (c) => c.id === contentId && (c.type === 'drama' || c.type === 'ost')
        );
        if (!preItem) {
          completedSet.add(taskKey);
          job.processedDramas += 1;
          checkpoint();
          return;
        }

        job.currentDramaTitle = preItem.title;
        job.currentChannel =
          detectCanonicalPakistaniChannel(preItem.channelOrStudio) || preItem.channelOrStudio || '';
        job.currentCategory = preItem.type === 'ost' ? 'ost' : 'drama';
        job.phase =
          preItem.type === 'ost'
            ? 'Syncing catalog OST playlists...'
            : 'Syncing catalog dramas, status & posters...';

        try {
          const [metaLookup, plResult] = await Promise.all([
            refreshMetadata && preItem.type === 'drama'
              ? lookupVerifiedDramaMetadata(preItem.title, 'tv', {
                  year: preItem.releaseYear,
                  channel: preItem.channelOrStudio,
                })
              : Promise.resolve(null),
            preItem.linkedPlaylistUrl
              ? fetchAuthorizedPlaylistUrl(preItem.linkedPlaylistUrl)
              : Promise.resolve(null),
          ]);
          const meta = metaLookup?.results[0];

          const ts = new Date().toISOString();
          const catSummary = await withStoreLock<{
            id: string;
            title: string;
            type: 'drama' | 'ost' | 'movie';
            releaseStatus: ReleaseStatus;
            broadcastSchedule?: string;
            metadataUpdated: boolean;
            newEpCount: number;
            updEpCount: number;
            dupCount: number;
            cleanCount: number;
            assetClone: Pick<MediaContent, 'posterUrl' | 'backdropUrl' | 'cast'>;
            epsToPersistThumb: Episode[];
          } | null>(() => {
            const store = loadStore();
            const itemObj = store.content.find(
              (c) => c.id === contentId && (c.type === 'drama' || c.type === 'ost')
            );
            if (!itemObj) return null;

            let metadataUpdated = false;
            let newEpCount = 0;
            let updEpCount = 0;
            let dupCount = 0;
            let cleanCatalogItemsCount = 0;
            const epsToPersistThumb: Episode[] = [];
            const playlistEpDates: string[] = [];
            const videoDescriptions: string[] = [];

            if (plResult && plResult.ok) {
              itemObj.lastSyncedAt = ts;
              const existingEps = store.episodes.filter((e) => e.contentId === itemObj.id);
              let maxEpNum = existingEps.reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0);

              const cleanCatalogItems = plResult.items.filter(
                (item) =>
                  !isShortOrNonEpisodeVideo({
                    title: item.title,
                    description: item.description,
                    channelTitle: plResult.channelTitle || itemObj.channelOrStudio,
                    url: item.watchUrl,
                    durationSeconds: item.durationSeconds,
                    playlistMode: itemObj.type === 'ost' ? 'ost' : 'drama',
                  })
              );
              cleanCatalogItemsCount = cleanCatalogItems.length;

              for (const item of cleanCatalogItems) {
                if (item.publishedAt) playlistEpDates.push(item.publishedAt);
                if (item.description && videoDescriptions.length < 3) {
                  videoDescriptions.push(item.description);
                }
                const playUrl = item.directMediaUrl || item.embedUrl;
                const matchEp = existingEps.find(
                  (ep) =>
                    (item.videoId && ep.source?.url?.includes(item.videoId)) ||
                    ep.source?.url === playUrl ||
                    ep.title.trim().toLowerCase() === item.title.trim().toLowerCase()
                );
                if (matchEp) {
                  let changed = false;
                  if (!matchEp.thumbnailUrl && item.thumbnailUrl) {
                    matchEp.thumbnailUrl = sanitizeMediaUrl(item.thumbnailUrl);
                    changed = true;
                  }
                  if (matchEp.thumbnailUrl && !matchEp.thumbnailUrl.startsWith('/api/media/files/')) {
                    epsToPersistThumb.push({ ...matchEp });
                  }
                  if (!matchEp.description && item.description) {
                    matchEp.description = item.description.slice(0, 2000);
                    changed = true;
                  }
                  if (changed) {
                    matchEp.updatedAt = ts;
                    updEpCount += 1;
                  } else {
                    dupCount += 1;
                  }
                  continue;
                }
                maxEpNum += 1;
                const createdEp = buildEpisodeFromPlaylistItem(
                  itemObj,
                  item,
                  maxEpNum,
                  ts,
                  sanitizeMediaUrl
                );
                epsToPersistThumb.push(createdEp);
                store.episodes.push(createdEp);
                existingEps.push(createdEp);
                newEpCount += 1;
              }
            } else if (plResult && !plResult.ok) {
              recordFailure({
                taskKey,
                label: itemObj.title,
                taskType: 'catalog',
                contentId: itemObj.id,
                error: plResult.error || 'Playlist fetch failed.',
              });
            }

            const existingDates = store.episodes
              .filter((e) => e.contentId === itemObj.id && e.releaseDate)
              .map((e) => e.releaseDate!);
            const combinedDates = [...playlistEpDates, ...existingDates];

            if (itemObj.type === 'drama') {
              metadataUpdated = applyVerifiedMetadataToDrama(
                itemObj,
                meta,
                sanitizeMediaUrl,
                combinedDates,
                {
                  playlistDescription: plResult?.playlistDescription,
                  videoDescriptions,
                }
              );
            }

            if (metadataUpdated || newEpCount > 0 || updEpCount > 0) {
              itemObj.updatedAt = ts;
              if (itemObj.type === 'ost') job.ostsUpdated += 1;
              else job.dramasUpdated += 1;
            }
            if (metadataUpdated) job.metadataUpdatedCount += 1;
            job.newEpisodesAdded += newEpCount;
            job.skippedDuplicates += dupCount;

            if (newEpCount > 0 && itemObj.isPublished) {
              pushVerifiedNotification(store, {
                type: 'new_episode',
                title: `${itemObj.title}: ${newEpCount} New ${itemObj.type === 'ost' ? 'OST' : 'Episode'}${newEpCount > 1 ? 's' : ''}`,
                message: 'Auto-Sync added newly available items.',
                contentId: itemObj.id,
              });
            }

            saveStore(store);

            return {
              id: itemObj.id,
              title: itemObj.title,
              type: itemObj.type,
              releaseStatus: itemObj.releaseStatus,
              broadcastSchedule: itemObj.broadcastSchedule,
              metadataUpdated,
              newEpCount,
              updEpCount,
              dupCount,
              cleanCount: cleanCatalogItemsCount,
              assetClone: {
                posterUrl: itemObj.posterUrl,
                backdropUrl: itemObj.backdropUrl,
                cast: itemObj.cast ? itemObj.cast.map((c) => ({ ...c })) : [],
              },
              epsToPersistThumb,
            };
          });

          if (catSummary) {
            const cs = catSummary;
            const assetsChanged = await persistContentAssets(cs.assetClone);
            await cacheEpisodeThumbnailsBatched(cs.epsToPersistThumb);
            const thumbPatches = new Map(
              cs.epsToPersistThumb
                .filter((e) => e.thumbnailUrl.startsWith('/api/media/files/'))
                .map((e) => [e.id, e.thumbnailUrl])
            );
            if (assetsChanged || thumbPatches.size > 0) {
              await withStoreLock(() => {
                const st = loadStore();
                if (assetsChanged) {
                  const target = st.content.find((c) => c.id === cs.id);
                  if (target) {
                    target.posterUrl = cs.assetClone.posterUrl;
                    target.backdropUrl = cs.assetClone.backdropUrl;
                    target.cast = cs.assetClone.cast;
                  }
                }
                if (thumbPatches.size > 0) {
                  for (const ep of st.episodes) {
                    const localUrl = thumbPatches.get(ep.id);
                    if (localUrl) ep.thumbnailUrl = localUrl;
                  }
                }
                saveStore(st);
              });
            }

            upsertJobResult(job, {
              dramaId: cs.id,
              title: cs.title,
              resultType: cs.type === 'ost' ? 'ost' : 'drama',
              action:
                plResult && plResult.ok
                  ? 'synced'
                  : cs.metadataUpdated
                    ? 'metadata_only'
                    : 'skipped',
              newEpisodes: cs.newEpCount,
              updatedEpisodes: cs.updEpCount,
              skippedDuplicates: cs.dupCount,
              totalPlaylistItems: cs.cleanCount,
              metadataUpdated: cs.metadataUpdated,
              releaseStatus: cs.releaseStatus,
              broadcastSchedule: cs.broadcastSchedule,
            });
          }
          if (!(plResult && !plResult.ok)) {
            removeFailureIfRecovered(taskKey);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unexpected sync failure.';
          recordFailure({
            taskKey,
            label: preItem.title,
            taskType: 'catalog',
            contentId: preItem.id,
            error: msg,
          });
          upsertJobResult(job, {
            dramaId: preItem.id,
            title: preItem.title,
            resultType: preItem.type === 'ost' ? 'ost' : 'drama',
            action: 'error',
            newEpisodes: 0,
            updatedEpisodes: 0,
            skippedDuplicates: 0,
            totalPlaylistItems: 0,
            metadataUpdated: false,
            error: msg,
          });
        }

        completedSet.add(taskKey);
        job.processedDramas += 1;
        checkpoint();
      },
      () => Boolean(job.pauseRequested)
    );

    if (job.pauseRequested) {
      job.status = 'paused';
      job.phase = `Paused at ${job.processedDramas} / ${job.totalDramas}`;
      checkpoint(true);
      return;
    }

    // 5. Final Audit Log Entry under store lock
    await withStoreLock(() => {
      const finalStore = loadStore();
      addAuditLog(
        finalStore,
        actorEmail,
        'complete_drama_auto_sync',
        'system',
        jobId,
        'Complete Auto-Sync',
        `Synced ${job.processedDramas} item(s): +${job.dramasCreated} dramas, +${job.moviesCreated} movies, +${job.ostsCreated} OSTs, +${job.promosCreated} promos (>= ${PROMO_INITIAL_CUTOFF_DATE}, ${job.promosSkippedOld} older skipped), +${job.newEpisodesAdded} episodes (${job.errors.length} error(s)).`
      );
      saveStore(finalStore);
    });

    job.phase = 'Completed';
    job.currentDramaTitle = '';
    job.currentChannel = '';
    job.currentCategory = '';
    job.etaSeconds = 0;
    job.lastSyncAt = new Date().toISOString();
    job.status =
      job.errors.length > 0 && job.results.some((r) => r.action !== 'error')
        ? 'partial_error'
        : job.errors.length > 0 &&
            job.dramasCreated === 0 &&
            job.dramasUpdated === 0 &&
            job.moviesCreated === 0 &&
            job.moviesUpdated === 0 &&
            job.ostsCreated === 0 &&
            job.promosCreated === 0
          ? 'failed'
          : 'completed';
    checkpoint(true);
  } catch (err) {
    job.status = 'failed';
    job.phase = 'Failed';
    job.errors.push(err instanceof Error ? err.message : 'Complete Auto-Sync failed.');
    job.updatedAt = new Date().toISOString();
    persistJobsSnapshot();
  } finally {
    activeJobRunners.delete(jobId);
  }
}

export function startCompleteAutoSyncJob(
  opts: StartCompleteAutoSyncOptions
): CompleteAutoSyncJobState {
  pruneJobs();
  const now = new Date().toISOString();
  const jobId = `csync_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const sourceUrls = (opts.sourceUrls || []).map((u) => u.trim()).filter(Boolean);
  const mode = sourceUrls.length > 0 ? (opts.mode === 'catalog_all' ? 'source_urls' : (opts.mode || 'source_urls')) : (opts.mode || 'catalog_all');

  const job: CompleteAutoSyncJobState = {
    jobId,
    status: 'running',
    mode,
    sourceUrls,
    refreshMetadata: opts.refreshMetadata !== false,
    publishNewDramas: opts.publishNewDramas !== false,
    actorEmail: opts.actorEmail,
    pauseRequested: false,
    completedTaskKeys: [],
    discoveredTasks: [],
    failedTasks: [],
    phase: 'Preparing fast parallel sync queue...',
    totalDramas: 0,
    processedDramas: 0,
    currentDramaTitle: '',
    currentChannel: '',
    currentCategory: 'discovery',
    discoveredCount: 0,
    importedCount: 0,
    failedCount: 0,
    dramasCreated: 0,
    dramasUpdated: 0,
    moviesCreated: 0,
    moviesUpdated: 0,
    ostsCreated: 0,
    ostsUpdated: 0,
    promosCreated: 0,
    promosSkippedOld: 0,
    metadataUpdatedCount: 0,
    newEpisodesAdded: 0,
    skippedDuplicates: 0,
    itemsPerMin: 0,
    etaSeconds: null,
    startedAtMs: Date.now(),
    errors: [],
    results: [],
    createdAt: now,
    updatedAt: now,
  };
  completeAutoSyncJobs.set(jobId, job);
  persistJobsSnapshot();

  void runAutoSyncJobLoop(jobId, opts.helpers);
  return job;
}

export function pauseCompleteAutoSyncJob(jobId: string): CompleteAutoSyncJobState | undefined {
  const job = completeAutoSyncJobs.get(jobId);
  if (!job) return undefined;
  if (job.status === 'running') {
    job.pauseRequested = true;
    job.phase = 'Pausing active workers cleanly...';
    job.updatedAt = new Date().toISOString();
    persistJobsSnapshot();
  }
  return job;
}

export function resumeCompleteAutoSyncJob(
  jobId: string,
  helpers: AutoSyncHelpers
): CompleteAutoSyncJobState | undefined {
  const job = completeAutoSyncJobs.get(jobId);
  if (!job) return undefined;
  if (activeJobRunners.has(jobId)) return job;
  job.pauseRequested = false;
  job.status = 'running';
  job.phase = 'Resuming from saved checkpoint...';
  job.updatedAt = new Date().toISOString();
  persistJobsSnapshot();
  void runAutoSyncJobLoop(jobId, helpers);
  return job;
}

export function retryFailedCompleteAutoSyncTasks(
  jobId: string,
  helpers: AutoSyncHelpers
): CompleteAutoSyncJobState | undefined {
  const job = completeAutoSyncJobs.get(jobId);
  if (!job) return undefined;
  if (activeJobRunners.has(jobId)) return job;

  const failedKeys = new Set((job.failedTasks || []).map((f) => f.taskKey));
  if (failedKeys.size === 0) return job;

  job.completedTaskKeys = (job.completedTaskKeys || []).filter((k) => !failedKeys.has(k));
  job.processedDramas = Math.max(0, job.processedDramas - failedKeys.size);
  job.errors = [];
  job.failedTasks = [];
  job.pauseRequested = false;
  job.status = 'running';
  job.phase = `Retrying ${failedKeys.size} failed item(s)...`;
  job.updatedAt = new Date().toISOString();
  persistJobsSnapshot();

  void runAutoSyncJobLoop(jobId, helpers);
  return job;
}

export function getCompleteAutoSyncJob(jobId: string): CompleteAutoSyncJobState | undefined {
  return completeAutoSyncJobs.get(jobId);
}

export function listCompleteAutoSyncJobs(): CompleteAutoSyncJobState[] {
  return Array.from(completeAutoSyncJobs.values()).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );
}
