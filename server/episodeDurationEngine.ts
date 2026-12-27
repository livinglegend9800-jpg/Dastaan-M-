import fs from 'fs';
import path from 'path';
import type { Episode, MediaContent } from '../src/types';
import { fetchWithResilience } from './aiResilience';
import { loadStore, loadStoreReadOnly, saveStore, withStoreLock } from './store';

export type DurationVerificationState =
  | 'VERIFIED DURATION'
  | 'ESTIMATED DURATION'
  | 'UNKNOWN DURATION'
  | 'DURATION CONFLICT';

export interface EpisodeDurationEvidence {
  episodeId: string;
  contentId: string;
  dramaTitle: string;
  episodeNumber: number;
  youtubeVideoId: string | null;
  durationSeconds: number | null;
  durationIso: string | null;
  readableDuration: string;
  verificationState: DurationVerificationState;
  source: string;
  sourceUrl: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  verifiedAt: string;
  note?: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const EVIDENCE_PATH = path.resolve(DATA_DIR, 'episode-duration-evidence.json');

function readEvidenceMap(): Record<string, EpisodeDurationEvidence> {
  try {
    if (!fs.existsSync(EVIDENCE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, EpisodeDurationEvidence>) : {};
  } catch {
    return {};
  }
}

function writeEvidenceMap(map: Record<string, EpisodeDurationEvidence>): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${EVIDENCE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map, null, 2), 'utf8');
  fs.renameSync(tmp, EVIDENCE_PATH);
}

/**
 * Extracts a canonical 11-char YouTube Video ID from youtube-nocookie, embed, watch, or youtu.be URLs.
 */
export function extractYouTubeVideoId(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const s = rawUrl.trim();
  const patterns = [
    /youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/i,
    /youtube\.com\/watch\?(?:[^#]*&)?v=([A-Za-z0-9_-]{11})/i,
    /youtu\.be\/([A-Za-z0-9_-]{11})/i,
    /youtube\.com\/shorts\/([A-Za-z0-9_-]{11})/i,
    /youtube\.com\/live\/([A-Za-z0-9_-]{11})/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * Parses an ISO 8601 duration (e.g. "PT42M18S", "PT37M05S", "PT1H02M10S", "PT55S") into integer seconds.
 * Returns null for invalid, zero, or non-duration strings (never fabricates 3600s/2400s).
 */
export function parseIso8601DurationToSeconds(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const m = iso.trim().toUpperCase().match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!m) return null;
  const days = Number(m[1] || 0);
  const hours = Number(m[2] || 0);
  const mins = Number(m[3] || 0);
  const secs = Number(m[4] || 0);
  const total = days * 86400 + hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function formatSecondsReadable(seconds?: number | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Unknown';
  }
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export interface EpisodeDurationRecord {
  seconds: number | null;
  iso: string | null;
  readable: string;
  state: DurationVerificationState;
  source: string;
  sourceUrl: string | null;
}

/**
 * Returns real stored duration ONLY — NEVER applies a generic 40m or 60m placeholder.
 */
export function getExactEpisodeDurationInfo(
  ep?: Partial<Episode> | null,
  content?: Partial<MediaContent> | null,
  evidenceMap?: Record<string, EpisodeDurationEvidence>
): EpisodeDurationRecord {
  const ev = ep?.id && evidenceMap ? evidenceMap[ep.id] : undefined;
  if (ev && typeof ev.durationSeconds === 'number' && ev.durationSeconds > 0) {
    return {
      seconds: ev.durationSeconds,
      iso: ev.durationIso,
      readable: formatSecondsReadable(ev.durationSeconds),
      state: ev.verificationState,
      source: ev.source,
      sourceUrl: ev.sourceUrl,
    };
  }
  const epSec = (ep as { durationSeconds?: number } | null | undefined)?.durationSeconds;
  if (typeof epSec === 'number' && Number.isFinite(epSec) && epSec > 0) {
    const confirmed = Boolean(ep?.durationConfirmed);
    return {
      seconds: Math.round(epSec),
      iso: (ep as { durationIso?: string } | null | undefined)?.durationIso || null,
      readable: formatSecondsReadable(epSec),
      state: confirmed ? 'VERIFIED DURATION' : 'ESTIMATED DURATION',
      source: (ep as { durationSource?: string } | null | undefined)?.durationSource || 'catalog_record',
      sourceUrl: ep?.source?.url || null,
    };
  }
  if (ep && typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0) {
    const sec = Math.round(ep.durationMinutes * 60);
    return {
      seconds: sec,
      iso: null,
      readable: formatSecondsReadable(sec),
      state: ep.durationConfirmed ? 'VERIFIED DURATION' : 'ESTIMATED DURATION',
      source: 'catalog_duration_minutes',
      sourceUrl: ep.source?.url || null,
    };
  }
  if (
    content &&
    typeof content.durationMinutes === 'number' &&
    Number.isFinite(content.durationMinutes) &&
    content.durationMinutes > 0
  ) {
    const sec = Math.round(content.durationMinutes * 60);
    return {
      seconds: sec,
      iso: null,
      readable: formatSecondsReadable(sec),
      state: 'ESTIMATED DURATION',
      source: 'content_default_minutes',
      sourceUrl: content.source?.url || null,
    };
  }
  return {
    seconds: null,
    iso: null,
    readable: 'Unknown',
    state: 'UNKNOWN DURATION',
    source: 'missing',
    sourceUrl: ep?.source?.url || content?.source?.url || null,
  };
}

/**
 * Fetches official YouTube Data API v3 `contentDetails.duration` for up to 50 video IDs per call.
 * Requires server-side YOUTUBE_API_KEY (or YOUTUBE_DATA_API_KEY).
 */
export async function fetchOfficialYouTubeDurations(videoIds: string[]): Promise<{
  ok: boolean;
  configured: boolean;
  items: Record<
    string,
    {
      videoId: string;
      isoDuration: string;
      durationSeconds: number;
      title: string;
      channelId: string;
      channelTitle: string;
      publishedAt: string;
      liveBroadcastContent: string;
    }
  >;
  error?: string;
}> {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_DATA_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      items: {},
      error: 'YOUTUBE_API_KEY is not configured on this server. Add YOUTUBE_API_KEY in Settings > Secrets to enable official ISO 8601 duration verification.',
    };
  }

  const unique = Array.from(new Set(videoIds.filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id))));
  const items: Record<
    string,
    {
      videoId: string;
      isoDuration: string;
      durationSeconds: number;
      title: string;
      channelId: string;
      channelTitle: string;
      publishedAt: string;
      liveBroadcastContent: string;
    }
  > = {};

  for (let i = 0; i < unique.length; i += 50) {
    const batch = unique.slice(i, i + 50);
    const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails,snippet&id=${encodeURIComponent(batch.join(','))}&key=${encodeURIComponent(apiKey)}`;
    try {
      const resp = await fetchWithResilience('youtube_data_api', url, {
        timeoutMs: 12_000,
        maxRetries: 2,
      });
      const json = (await resp.json()) as {
        items?: Array<{
          id?: string;
          snippet?: {
            title?: string;
            channelId?: string;
            channelTitle?: string;
            publishedAt?: string;
            liveBroadcastContent?: string;
          };
          contentDetails?: { duration?: string };
        }>;
      };
      for (const row of json.items || []) {
        const id = row.id;
        const iso = row.contentDetails?.duration;
        const sec = parseIso8601DurationToSeconds(iso);
        if (!id || !iso || sec === null) continue;
        // Skip active live premieres whose final duration isn't settled
        if (row.snippet?.liveBroadcastContent === 'live' || row.snippet?.liveBroadcastContent === 'upcoming') {
          continue;
        }
        items[id] = {
          videoId: id,
          isoDuration: iso,
          durationSeconds: sec,
          title: row.snippet?.title || '',
          channelId: row.snippet?.channelId || '',
          channelTitle: row.snippet?.channelTitle || '',
          publishedAt: row.snippet?.publishedAt || '',
          liveBroadcastContent: row.snippet?.liveBroadcastContent || 'none',
        };
      }
    } catch (err) {
      return {
        ok: false,
        configured: true,
        items,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return { ok: true, configured: true, items };
}

/**
 * Verifies & persists episode durations for a drama (or batch of episode IDs).
 * Never assigns a fake 60m or 40m default and never silently overwrites a verified duration with an estimate.
 */
export async function verifyAndSaveEpisodeDurations(params: {
  contentId?: string;
  episodeIds?: string[];
  limit?: number;
}): Promise<{
  ok: boolean;
  youtubeApiConfigured: boolean;
  checkedCount: number;
  verifiedCount: number;
  estimatedCount: number;
  unknownCount: number;
  conflictCount: number;
  samples: EpisodeDurationEvidence[];
  note: string;
}> {
  const store = loadStoreReadOnly();
  const limit = Math.max(1, Math.min(200, params.limit ?? 50));
  let targets = store.episodes;
  if (params.contentId) {
    targets = targets.filter((e) => e.contentId === params.contentId);
  } else if (Array.isArray(params.episodeIds) && params.episodeIds.length > 0) {
    const idSet = new Set(params.episodeIds);
    targets = targets.filter((e) => idSet.has(e.id));
  }
  targets = targets.slice(0, limit);

  const contentById = new Map(store.content.map((c) => [c.id, c]));
  const evidenceMap = readEvidenceMap();
  const hasYtKey = Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_DATA_API_KEY?.trim());
  const ytIds = targets.map((e) => extractYouTubeVideoId(e.source?.url)).filter((v): v is string => Boolean(v));

  let ytResults: Awaited<ReturnType<typeof fetchOfficialYouTubeDurations>> | null = null;
  if (hasYtKey && ytIds.length > 0) {
    ytResults = await fetchOfficialYouTubeDurations(ytIds);
  }

  // Fallback secondary check via TVmaze if single drama requested & YouTube API key missing
  let tvmazeEpisodes: Map<number, number> = new Map();
  if (!hasYtKey && params.contentId) {
    const showContent = contentById.get(params.contentId);
    if (showContent) {
      try {
        const cleanTitle = showContent.title.replace(/\s*\([^)]*\)\s*/g, '').trim();
        const r = await fetchWithResilience(
          'tvmaze',
          `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(cleanTitle)}&embed=episodes`,
          { timeoutMs: 8000, maxRetries: 1 }
        );
        const show = (await r.json()) as {
          runtime?: number;
          averageRuntime?: number;
          _embedded?: { episodes?: Array<{ number?: number; runtime?: number }> };
        };
        const avg = show.averageRuntime || show.runtime;
        for (const ep of show._embedded?.episodes || []) {
          const rMin = ep.runtime || avg;
          if (typeof ep.number === 'number' && typeof rMin === 'number' && rMin > 0) {
            tvmazeEpisodes.set(ep.number, Math.round(rMin * 60));
          }
        }
      } catch {
        // leave empty — report UNKNOWN honestly
      }
    }
  }

  const now = new Date().toISOString();
  let verifiedCount = 0;
  let estimatedCount = 0;
  let unknownCount = 0;
  let conflictCount = 0;
  const samples: EpisodeDurationEvidence[] = [];
  const verifiedUpdates: Array<{ epId: string; sec: number; iso: string; source: string; sourceUrl: string }> = [];

  for (const ep of targets) {
    const c = contentById.get(ep.contentId);
    const vid = extractYouTubeVideoId(ep.source?.url);
    const ytItem = vid && ytResults?.items[vid];
    const prev = evidenceMap[ep.id];

    let rec: EpisodeDurationEvidence;
    if (ytItem) {
      const existingSec =
        typeof ep.durationMinutes === 'number' && ep.durationMinutes > 0
          ? Math.round(ep.durationMinutes * 60)
          : null;
      const hasConflict =
        existingSec !== null &&
        ep.durationConfirmed &&
        Math.abs(existingSec - ytItem.durationSeconds) > 120;
      rec = {
        episodeId: ep.id,
        contentId: ep.contentId,
        dramaTitle: c?.title || 'Unknown',
        episodeNumber: ep.episodeNumber,
        youtubeVideoId: vid,
        durationSeconds: ytItem.durationSeconds,
        durationIso: ytItem.isoDuration,
        readableDuration: formatSecondsReadable(ytItem.durationSeconds),
        verificationState: hasConflict ? 'DURATION CONFLICT' : 'VERIFIED DURATION',
        source: 'youtube_data_api_v3',
        sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
        confidence: hasConflict ? 'medium' : 'high',
        verifiedAt: now,
        note: hasConflict
          ? `Differs from previous confirmed duration (${formatSecondsReadable(existingSec)} vs ${formatSecondsReadable(ytItem.durationSeconds)}).`
          : `Official contentDetails.duration=${ytItem.isoDuration} (${ytItem.channelTitle}).`,
      };
      if (hasConflict) conflictCount += 1;
      else {
        verifiedCount += 1;
        verifiedUpdates.push({
          epId: ep.id,
          sec: ytItem.durationSeconds,
          iso: ytItem.isoDuration,
          source: 'youtube_data_api_v3',
          sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
        });
      }
    } else if (prev?.verificationState === 'VERIFIED DURATION' && prev.durationSeconds) {
      rec = prev;
      verifiedCount += 1;
    } else if (tvmazeEpisodes.has(ep.episodeNumber)) {
      const estSec = tvmazeEpisodes.get(ep.episodeNumber)!;
      rec = {
        episodeId: ep.id,
        contentId: ep.contentId,
        dramaTitle: c?.title || 'Unknown',
        episodeNumber: ep.episodeNumber,
        youtubeVideoId: vid,
        durationSeconds: estSec,
        durationIso: null,
        readableDuration: formatSecondsReadable(estSec),
        verificationState: 'ESTIMATED DURATION',
        source: 'tvmaze_broadcast_runtime',
        sourceUrl: ep.source?.url || null,
        confidence: 'low',
        verifiedAt: now,
        note: 'Broadcast runtime from TVmaze (NOT official YouTube video duration). YOUTUBE_API_KEY required for exact seconds.',
      };
      estimatedCount += 1;
    } else {
      rec = {
        episodeId: ep.id,
        contentId: ep.contentId,
        dramaTitle: c?.title || 'Unknown',
        episodeNumber: ep.episodeNumber,
        youtubeVideoId: vid,
        durationSeconds: null,
        durationIso: null,
        readableDuration: 'Unknown',
        verificationState: 'UNKNOWN DURATION',
        source: hasYtKey ? 'youtube_lookup_missing' : 'missing_youtube_api_key',
        sourceUrl: vid ? `https://www.youtube.com/watch?v=${vid}` : ep.source?.url || null,
        confidence: 'none',
        verifiedAt: now,
        note: hasYtKey
          ? 'Video duration unavailable from official API (may be premiere, private, or removed).'
          : 'YOUTUBE_API_KEY not configured on server; no fake 60m/40m duration assigned.',
      };
      unknownCount += 1;
    }

    evidenceMap[ep.id] = rec;
    if (samples.length < 40) samples.push(rec);
  }

  writeEvidenceMap(evidenceMap);

  if (verifiedUpdates.length > 0) {
    await withStoreLock(() => {
      const writable = loadStore();
      const byId = new Map(verifiedUpdates.map((u) => [u.epId, u]));
      let changed = 0;
      for (const ep of writable.episodes) {
        const u = byId.get(ep.id);
        if (!u) continue;
        ep.durationMinutes = Number((u.sec / 60).toFixed(2));
        ep.durationConfirmed = true;
        (ep as Episode & { durationSeconds?: number; durationIso?: string; durationSource?: string; durationStatus?: string; durationVerifiedAt?: string }).durationSeconds = u.sec;
        (ep as Episode & { durationIso?: string }).durationIso = u.iso;
        (ep as Episode & { durationSource?: string }).durationSource = u.source;
        (ep as Episode & { durationStatus?: string }).durationStatus = 'VERIFIED DURATION';
        (ep as Episode & { durationVerifiedAt?: string }).durationVerifiedAt = now;
        ep.updatedAt = now;
        changed += 1;
      }
      if (changed > 0) saveStore(writable);
    });
  }

  return {
    ok: true,
    youtubeApiConfigured: hasYtKey,
    checkedCount: targets.length,
    verifiedCount,
    estimatedCount,
    unknownCount,
    conflictCount,
    samples,
    note: hasYtKey
      ? `Checked ${targets.length} episode(s) against official YouTube Data API v3.`
      : `YOUTUBE_API_KEY is not configured. Detected ${ytIds.length}/${targets.length} YouTube video IDs ready for instant verification once YOUTUBE_API_KEY is set in Settings > Secrets. Zero fake 60m/40m durations applied.`,
  };
}

export function getEpisodeDurationIntelligenceSummary() {
  const store = loadStoreReadOnly();
  const evidenceMap = readEvidenceMap();
  const hasYtKey = Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_DATA_API_KEY?.trim());
  let withYtId = 0;
  let withStoredMinutes = 0;
  let verifiedCount = 0;
  let estimatedCount = 0;
  let conflictCount = 0;
  let unknownCount = 0;

  for (const ep of store.episodes) {
    if (extractYouTubeVideoId(ep.source?.url)) withYtId += 1;
    const ev = evidenceMap[ep.id];
    if (ev?.verificationState === 'VERIFIED DURATION') verifiedCount += 1;
    else if (ev?.verificationState === 'DURATION CONFLICT') conflictCount += 1;
    else if (ev?.verificationState === 'ESTIMATED DURATION') estimatedCount += 1;
    else if (typeof ep.durationMinutes === 'number' && ep.durationMinutes > 0) {
      withStoredMinutes += 1;
      if (ep.durationConfirmed) verifiedCount += 1;
      else estimatedCount += 1;
    } else {
      unknownCount += 1;
    }
  }

  const movies = store.content.filter((c) => c.type === 'movie');
  const moviesWithYtId = movies.filter((m) => extractYouTubeVideoId(m.source?.url)).length;
  const moviesWithDur = movies.filter((m) => typeof m.durationMinutes === 'number' && m.durationMinutes > 0).length;

  return {
    youtubeApiConfigured: hasYtKey,
    totalEpisodes: store.episodes.length,
    episodesWithYouTubeVideoId: withYtId,
    episodesWithStoredMinutes: withStoredMinutes,
    verifiedDurationCount: verifiedCount,
    estimatedDurationCount: estimatedCount,
    conflictDurationCount: conflictCount,
    unknownDurationCount: unknownCount,
    totalMovies: movies.length,
    moviesWithYouTubeVideoId: moviesWithYtId,
    moviesWithDuration: moviesWithDur,
    recentEvidence: Object.values(evidenceMap)
      .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt))
      .slice(0, 30),
  };
}
