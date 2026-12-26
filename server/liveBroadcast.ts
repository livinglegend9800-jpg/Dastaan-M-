import crypto from 'crypto';
import type {
  AryDiagnosticsSnapshot,
  AryDramaDiagnosticRow,
  AryPlaybackEvent,
  AryProbeResultItem,
  Episode,
  LiveBroadcastConfig,
  LiveBroadcastNowResponse,
  LiveBroadcastScheduleItem,
  LiveChannel,
  MediaContent,
} from '../src/types';
import type { AppStoreData } from './store';

export const DASTAAN_LIVE_CHANNEL_ID = 'ch_dastaan_live';
export const DASTAAN_LIVE_CHANNEL_NAME = 'DASTAAN M+ LIVE';

const DEFAULT_FALLBACK_DURATION_MINUTES = 40;

export function buildDastaanLiveChannel(): LiveChannel {
  return {
    id: DASTAAN_LIVE_CHANNEL_ID,
    name: DASTAAN_LIVE_CHANNEL_NAME,
    logoUrl: '/pwa-192x192.png',
    category: 'DASTAAN M+ Digital Network',
    isLive: true,
    streamSource: {
      kind: 'embed',
      url: '/api/live-broadcast/now',
      availableQualities: ['auto', '720p', '1080p'],
      subtitles: [],
      audioTracks: [],
    },
    verificationStatus: 'approved',
    publicationStatus: 'published',
    isPublished: true,
    sourceReference: 'dastaan_m_plus_internal_broadcast',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Ensures the permanent DASTAAN M+ LIVE channel exists inside store.channels
 * without removing or modifying any other channel record.
 */
export function ensureDastaanLiveChannel(store: AppStoreData): boolean {
  if (!Array.isArray(store.channels)) {
    store.channels = [];
  }
  const existingIdx = store.channels.findIndex((c) => c.id === DASTAAN_LIVE_CHANNEL_ID);
  if (existingIdx >= 0) {
    const existing = store.channels[existingIdx];
    const shouldBeLive = store.liveBroadcast?.enabled !== false;
    if (
      existing.name !== DASTAAN_LIVE_CHANNEL_NAME ||
      !existing.isPublished ||
      existing.isLive !== shouldBeLive ||
      existing.logoUrl === '/logo-mark.png' ||
      !existing.logoUrl
    ) {
      store.channels[existingIdx] = {
        ...existing,
        name: DASTAAN_LIVE_CHANNEL_NAME,
        logoUrl: existing.logoUrl && existing.logoUrl !== '/logo-mark.png' ? existing.logoUrl : '/pwa-192x192.png',
        isPublished: true,
        publicationStatus: 'published',
        verificationStatus: 'approved',
        isLive: shouldBeLive,
        updatedAt: new Date().toISOString(),
      };
      return true;
    }
    return false;
  }
  store.channels.unshift(buildDastaanLiveChannel());
  return true;
}

export function getOrInitLiveBroadcast(store: AppStoreData): LiveBroadcastConfig {
  if (!store.liveBroadcast) {
    store.liveBroadcast = {
      channelId: DASTAAN_LIVE_CHANNEL_ID,
      channelName: DASTAAN_LIVE_CHANNEL_NAME,
      mode: 'auto',
      enabled: true,
      broadcastRightsConfirmed: false,
      broadcastRightsNote:
        'Owner must confirm broadcast/embedding rights for each scheduled source before external redistribution.',
      currentEpisodeId: null,
      currentContentId: null,
      currentStartedAt: null,
      manualQueueEpisodeIds: [],
      schedule: [],
      autoIncludeChannels: [],
      autoCursorIndex: 0,
      failedEpisodes: [],
      recoveriesCount: 0,
      lastRecoveryAt: null,
      satelliteReadyMeta: {
        feedFormat: 'HLS / Adaptive Web Stream (MPEG-TS / SRT ready)',
        targetTransport: 'Digital OTT (Future DTH/Cable/IPTV Playout Compatible)',
        slateFallbackEnabled: true,
        epgEnabled: true,
        notes:
          'Schedule/EPG orchestration is decoupled from transport delivery so future licensed satellite/cable playout encoders can consume /api/live-broadcast/now directly.',
      },
      history: [],
      updatedAt: new Date().toISOString(),
    };
  }
  if (!Array.isArray(store.liveBroadcast.failedEpisodes)) {
    store.liveBroadcast.failedEpisodes = [];
  }
  if (!Array.isArray(store.liveBroadcast.manualQueueEpisodeIds)) {
    store.liveBroadcast.manualQueueEpisodeIds = [];
  }
  if (!Array.isArray(store.liveBroadcast.schedule)) {
    store.liveBroadcast.schedule = [];
  }
  if (!Array.isArray(store.liveBroadcast.history)) {
    store.liveBroadcast.history = [];
  }
  if (typeof store.liveBroadcast.recoveriesCount !== 'number') {
    store.liveBroadcast.recoveriesCount = 0;
  }
  return store.liveBroadcast;
}

const FAILURE_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours before auto-retrying a failed episode

export function getActiveFailedEpisodeIds(cfg: LiveBroadcastConfig, nowMs = Date.now()): Set<string> {
  const blocked = new Set<string>();
  for (const f of cfg.failedEpisodes || []) {
    const untilMs = Date.parse(f.skippedUntil || '');
    if (!Number.isNaN(untilMs) && untilMs > nowMs) {
      blocked.add(f.episodeId);
    }
  }
  return blocked;
}

function isPlayableSource(ep: Episode): boolean {
  const url = (ep.source?.url || '').trim();
  if (!url) return false;
  if (ep.source?.kind === 'none') return false;
  return ep.isPublished && ep.verificationStatus === 'approved';
}

/**
 * Returns eligible published drama/movie episodes ordered stably so newly synced episodes
 * automatically join the auto-broadcast pool without any rebuild or republish.
 */
export function getEligibleAutoBroadcastEpisodes(
  store: AppStoreData,
  includeChannels: string[] = [],
  blockedEpisodeIds?: Set<string>
): { episode: Episode; content: MediaContent }[] {
  const contentById = new Map<string, MediaContent>();
  const normalizedFilter = includeChannels.map((c) => c.trim().toLowerCase()).filter(Boolean);
  for (const c of store.content) {
    if (c.type !== 'drama' || !c.isPublished || c.verificationStatus !== 'approved') continue;
    if (normalizedFilter.length > 0) {
      const ch = (c.channelOrStudio || '').toLowerCase();
      if (!normalizedFilter.some((f) => ch.includes(f))) continue;
    }
    contentById.set(c.id, c);
  }

  const eligible: { episode: Episode; content: MediaContent }[] = [];
  for (const ep of store.episodes) {
    if (blockedEpisodeIds && blockedEpisodeIds.has(ep.id)) continue;
    const content = contentById.get(ep.contentId);
    if (!content) continue;
    if (!isPlayableSource(ep)) continue;
    eligible.push({ episode: ep, content });
  }

  // Prefer newest/on-air dramas and natural episode ordering for TV-like flow
  eligible.sort((a, b) => {
    const onAirA = a.content.releaseStatus === 'on_air' ? 0 : 1;
    const onAirB = b.content.releaseStatus === 'on_air' ? 0 : 1;
    if (onAirA !== onAirB) return onAirA - onAirB;
    const titleCmp = a.content.title.localeCompare(b.content.title);
    if (titleCmp !== 0) return titleCmp;
    if (a.episode.seasonNumber !== b.episode.seasonNumber) {
      return a.episode.seasonNumber - b.episode.seasonNumber;
    }
    return a.episode.episodeNumber - b.episode.episodeNumber;
  });

  return eligible;
}

function getSortedEnabledSchedule(cfg: LiveBroadcastConfig): LiveBroadcastScheduleItem[] {
  return (cfg.schedule || [])
    .filter((item) => item.enabled)
    .sort((a, b) => {
      const keyA = `${a.date}T${a.startTime}`;
      const keyB = `${b.date}T${b.startTime}`;
      if (keyA !== keyB) return keyA.localeCompare(keyB);
      return (a.sortOrder || 0) - (b.sortOrder || 0);
    });
}

export function getEpisodeDurationSeconds(ep: Episode, content?: MediaContent): number {
  const mins =
    (typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0
      ? ep.durationMinutes
      : undefined) ??
    (content && typeof content.durationMinutes === 'number' && Number.isFinite(content.durationMinutes) && content.durationMinutes > 0
      ? content.durationMinutes
      : undefined) ??
    DEFAULT_FALLBACK_DURATION_MINUTES;
  // Minimum 3 min safety guard so malformed metadata can never thrash the channel
  return Math.max(180, Math.round(mins * 60));
}

export function recordFailedLiveEpisode(
  store: AppStoreData,
  episodeId: string,
  reason: string
): boolean {
  const cfg = getOrInitLiveBroadcast(store);
  const ep = store.episodes.find((e) => e.id === episodeId);
  if (!ep) return false;
  const content = store.content.find((c) => c.id === ep.contentId);
  const nowIso = new Date().toISOString();
  const skippedUntil = new Date(Date.now() + FAILURE_COOLDOWN_MS).toISOString();
  const list = cfg.failedEpisodes || (cfg.failedEpisodes = []);
  const existing = list.find((f) => f.episodeId === episodeId);
  if (existing) {
    existing.reason = reason.slice(0, 260);
    existing.failedAt = nowIso;
    existing.skippedUntil = skippedUntil;
    existing.failureCount = (existing.failureCount || 0) + 1;
  } else {
    list.unshift({
      episodeId: ep.id,
      contentId: ep.contentId,
      dramaTitle: content?.title || 'Unknown Title',
      episodeNumber: ep.episodeNumber || 1,
      episodeTitle: ep.title || `Episode ${ep.episodeNumber || 1}`,
      reason: reason.slice(0, 260),
      failedAt: nowIso,
      skippedUntil,
      failureCount: 1,
    });
    if (list.length > 50) list.length = 50;
  }
  cfg.recoveriesCount = (cfg.recoveriesCount || 0) + 1;
  cfg.lastRecoveryAt = nowIso;
  cfg.updatedAt = nowIso;
  return true;
}

/**
 * Resolves the currently airing episode for DASTAAN M+ LIVE using a SINGLE shared server timeline.
 * - All viewers receive the same `currentEpisodeId`, `startedAt`, and `elapsedSeconds`.
 * - Automatically advances to the next queued/scheduled/auto episode when:
 *   1) no valid active episode exists,
 *   2) the active episode's elapsed duration reaches or exceeds its full duration,
 *   3) `options.advance` is true (triggered on natural episode end or manual skip), or
 *   4) `options.failedEpisodeId` reports a playback failure (safely skips & applies cooldown).
 */
export function resolveCurrentLiveBroadcast(
  store: AppStoreData,
  options: {
    advance?: boolean;
    finishedEpisodeId?: string;
    failedEpisodeId?: string;
    failureReason?: string;
    forceSkipCurrent?: boolean;
  } = {}
): { response: LiveBroadcastNowResponse; mutated: boolean } {
  const cfg = getOrInitLiveBroadcast(store);
  const now = new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const epById = new Map(store.episodes.map((e) => [e.id, e]));
  const contentById = new Map(store.content.map((c) => [c.id, c]));
  const upcomingSchedule = getSortedEnabledSchedule(cfg);
  let mutated = false;

  if (options.failedEpisodeId) {
    const recorded = recordFailedLiveEpisode(
      store,
      options.failedEpisodeId,
      options.failureReason || 'Playback error during live broadcast'
    );
    if (recorded) mutated = true;
  }

  const blockedIds = getActiveFailedEpisodeIds(cfg, nowMs);

  const pickEpisodeRecord = (episodeId: string | null | undefined, allowBlocked = false) => {
    if (!episodeId) return null;
    if (!allowBlocked && blockedIds.has(episodeId)) return null;
    const ep = epById.get(episodeId);
    if (!ep || !isPlayableSource(ep)) return null;
    const content = contentById.get(ep.contentId);
    if (!content) return null;
    return { episode: ep, content };
  };

  if (!cfg.enabled) {
    return {
      mutated,
      response: {
        ok: true,
        channelId: DASTAAN_LIVE_CHANNEL_ID,
        channelName: DASTAAN_LIVE_CHANNEL_NAME,
        enabled: false,
        mode: cfg.mode,
        isLive: false,
        broadcastRightsConfirmed: cfg.broadcastRightsConfirmed,
        reason: 'Broadcast is currently paused by the owner.',
        current: null,
        next: null,
        upcomingSchedule: upcomingSchedule.slice(0, 24),
        serverTime: nowIso,
        serverEpochMs: nowMs,
      },
    };
  }

  let active = pickEpisodeRecord(cfg.currentEpisodeId, false);
  let reason = 'active_episode';

  const currentStartedMs = cfg.currentStartedAt ? Date.parse(cfg.currentStartedAt) : NaN;
  const activeDurationSec = active ? getEpisodeDurationSeconds(active.episode, active.content) : 0;
  const currentElapsedSec =
    active && !Number.isNaN(currentStartedMs) ? Math.max(0, Math.floor((nowMs - currentStartedMs) / 1000)) : 0;
  const durationCompleted = Boolean(active && !Number.isNaN(currentStartedMs) && currentElapsedSec >= activeDurationSec);

  const matchesActiveOrUnset = (id?: string) => !id || id === cfg.currentEpisodeId;
  const shouldAdvance =
    !active ||
    Boolean(options.forceSkipCurrent) ||
    durationCompleted ||
    (Boolean(options.failedEpisodeId) && matchesActiveOrUnset(options.failedEpisodeId)) ||
    (Boolean(options.advance) && matchesActiveOrUnset(options.finishedEpisodeId));

  if (shouldAdvance) {
    const previousId = options.failedEpisodeId || active?.episode.id || cfg.currentEpisodeId || null;

    // 1. Priority: Owner manual queue (skipping failed/blocked items safely)
    let nextPick: { episode: Episode; content: MediaContent } | null = null;
    while (cfg.manualQueueEpisodeIds.length > 0 && !nextPick) {
      const queuedId = cfg.manualQueueEpisodeIds.shift()!;
      mutated = true;
      const candidate = pickEpisodeRecord(queuedId, false);
      if (candidate && candidate.episode.id !== previousId) {
        nextPick = candidate;
        reason = options.failedEpisodeId
          ? 'failure_recovery_queue'
          : durationCompleted
            ? 'timeline_advance_queue'
            : 'manual_queue';
      }
    }

    // 2. Priority: Enabled broadcast schedule (date + startTime order in PKT-compatible sequence)
    if (!nextPick && upcomingSchedule.length > 0) {
      if (previousId) {
        const prevIdx = upcomingSchedule.findIndex((s) => s.episodeId === previousId);
        if (prevIdx >= 0) {
          for (let i = prevIdx + 1; i < upcomingSchedule.length; i++) {
            const cand = pickEpisodeRecord(upcomingSchedule[i].episodeId, false);
            if (cand && cand.episode.id !== previousId) {
              nextPick = cand;
              reason = options.failedEpisodeId
                ? 'failure_recovery_schedule'
                : durationCompleted
                  ? 'timeline_advance_schedule'
                  : 'schedule_sequence';
              break;
            }
          }
        }
      }
      if (!nextPick) {
        // Parse slot times as PKT (UTC+05:00) so server UTC clock never drifts by 5 hours
        for (const item of upcomingSchedule) {
          if (item.episodeId === previousId) continue;
          const slotMs = Date.parse(`${item.date}T${item.startTime}:00+05:00`);
          if (!Number.isNaN(slotMs) && slotMs <= nowMs + 6 * 60 * 60 * 1000) {
            const cand = pickEpisodeRecord(item.episodeId, false);
            if (cand) {
              nextPick = cand;
              reason = options.failedEpisodeId
                ? 'failure_recovery_schedule_slot'
                : durationCompleted
                  ? 'timeline_advance_schedule_slot'
                  : 'schedule_slot';
              break;
            }
          }
        }
      }
    }

    // 3. Fallback (or Auto mode): Next eligible unblocked episode in continuous 24/7 rotation
    if (!nextPick) {
      const pool = getEligibleAutoBroadcastEpisodes(store, cfg.autoIncludeChannels, blockedIds);
      const fallbackPool = pool.length > 0 ? pool : getEligibleAutoBroadcastEpisodes(store, cfg.autoIncludeChannels);
      if (fallbackPool.length > 0) {
        let nextIdx = (cfg.autoCursorIndex + (previousId ? 1 : 0)) % fallbackPool.length;
        // Ensure we don't accidentally re-pick the just-failed episode when alternatives exist
        if (fallbackPool.length > 1 && fallbackPool[nextIdx].episode.id === previousId) {
          nextIdx = (nextIdx + 1) % fallbackPool.length;
        }
        nextPick = fallbackPool[nextIdx];
        cfg.autoCursorIndex = nextIdx;
        reason = options.failedEpisodeId
          ? 'failure_recovery_auto_rotation'
          : durationCompleted
            ? 'timeline_advance_auto_rotation'
            : cfg.mode === 'manual'
              ? 'auto_fallback_after_queue'
              : 'auto_rotation';
        mutated = true;
      }
    }

    if (nextPick) {
      if (cfg.currentEpisodeId && cfg.history.length > 0 && !cfg.history[0].endedAt) {
        cfg.history[0].endedAt = nowIso;
      }
      cfg.currentEpisodeId = nextPick.episode.id;
      cfg.currentContentId = nextPick.content.id;
      cfg.currentStartedAt = nowIso;
      cfg.updatedAt = nowIso;
      cfg.history.unshift({
        episodeId: nextPick.episode.id,
        contentId: nextPick.content.id,
        title: nextPick.episode.title,
        dramaTitle: nextPick.content.title,
        startedAt: nowIso,
        reason,
      });
      if (cfg.history.length > 80) cfg.history.length = 80;
      active = nextPick;
      mutated = true;
    }
  }

  // Compute upcoming next preview (non-mutating, skips failed/blocked items)
  let nextPreview: LiveBroadcastNowResponse['next'] = null;
  for (const qid of cfg.manualQueueEpisodeIds) {
    const q = pickEpisodeRecord(qid, false);
    if (q && q.episode.id !== active?.episode.id) {
      nextPreview = {
        episodeId: q.episode.id,
        contentId: q.content.id,
        dramaTitle: q.content.title,
        episodeNumber: q.episode.episodeNumber,
        episodeTitle: q.episode.title,
        scheduledStart: 'Up Next (Queue)',
      };
      break;
    }
  }
  if (!nextPreview && upcomingSchedule.length > 0) {
    const curIdx = active
      ? upcomingSchedule.findIndex((s) => s.episodeId === active!.episode.id)
      : -1;
    const candidates =
      curIdx >= 0
        ? upcomingSchedule.slice(curIdx + 1)
        : upcomingSchedule.filter((s) => s.episodeId !== active?.episode.id);
    for (const nextItem of candidates) {
      const valid = pickEpisodeRecord(nextItem.episodeId, false);
      if (valid) {
        nextPreview = {
          episodeId: valid.episode.id,
          contentId: valid.content.id,
          dramaTitle: valid.content.title,
          episodeNumber: valid.episode.episodeNumber,
          episodeTitle: valid.episode.title,
          scheduledStart: `${nextItem.date} ${nextItem.startTime} PKT`,
        };
        break;
      }
    }
  }
  if (!nextPreview) {
    const pool = getEligibleAutoBroadcastEpisodes(store, cfg.autoIncludeChannels, blockedIds);
    if (pool.length > 0) {
      let idx = (cfg.autoCursorIndex + 1) % pool.length;
      if (pool.length > 1 && pool[idx].episode.id === active?.episode.id) {
        idx = (idx + 1) % pool.length;
      }
      const p = pool[idx];
      nextPreview = {
        episodeId: p.episode.id,
        contentId: p.content.id,
        dramaTitle: p.content.title,
        episodeNumber: p.episode.episodeNumber,
        episodeTitle: p.episode.title,
      };
    }
  }

  const startedAtMs = cfg.currentStartedAt ? Date.parse(cfg.currentStartedAt) : nowMs;
  const elapsedSeconds = Number.isNaN(startedAtMs)
    ? 0
    : Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const durationSeconds = active ? getEpisodeDurationSeconds(active.episode, active.content) : 0;
  const remainingSeconds = active ? Math.max(0, durationSeconds - elapsedSeconds) : 0;

  return {
    mutated,
    response: {
      ok: true,
      channelId: DASTAAN_LIVE_CHANNEL_ID,
      channelName: DASTAAN_LIVE_CHANNEL_NAME,
      enabled: cfg.enabled,
      mode: cfg.mode,
      isLive: Boolean(active),
      broadcastRightsConfirmed: cfg.broadcastRightsConfirmed,
      reason,
      current: active
        ? {
            episodeId: active.episode.id,
            contentId: active.content.id,
            dramaTitle: active.content.title,
            episodeNumber: active.episode.episodeNumber,
            episodeTitle: active.episode.title,
            channelOrStudio: active.content.channelOrStudio,
            thumbnailUrl: active.episode.thumbnailUrl || active.content.backdropUrl || active.content.posterUrl,
            durationMinutes: Math.round(durationSeconds / 60),
            durationSeconds,
            remainingSeconds,
            source: active.episode.source,
            startedAt: cfg.currentStartedAt || nowIso,
            elapsedSeconds,
          }
        : null,
      next: nextPreview,
      upcomingSchedule: upcomingSchedule.slice(0, 24),
      serverTime: nowIso,
      serverEpochMs: nowMs,
    },
  };
}

export function buildLiveBroadcastAnalytics(store: AppStoreData) {
  const cfg = getOrInitLiveBroadcast(store);
  const nowMs = Date.now();
  const dayAgoMs = nowMs - 24 * 60 * 60 * 1000;
  const blockedIds = getActiveFailedEpisodeIds(cfg, nowMs);
  const eligible = getEligibleAutoBroadcastEpisodes(store, cfg.autoIncludeChannels, blockedIds);
  const episodesAired24h = (cfg.history || []).filter((h) => {
    const t = Date.parse(h.startedAt || '');
    return !Number.isNaN(t) && t >= dayAgoMs;
  }).length;
  const playbackEvents = Array.isArray(store.aryPlaybackEvents) ? store.aryPlaybackEvents : [];
  const errors24h = playbackEvents.filter((e) => {
    const t = Date.parse(e.timestamp || '');
    return !Number.isNaN(t) && t >= dayAgoMs && (e.eventType === 'error' || e.eventType === 'retry_failed' || e.eventType === 'expired_url');
  }).length;
  const successes24h = playbackEvents.filter((e) => {
    const t = Date.parse(e.timestamp || '');
    return !Number.isNaN(t) && t >= dayAgoMs && (e.eventType === 'success' || e.eventType === 'retry_ok');
  }).length;

  const channelBreakdown: Record<string, number> = {};
  for (const item of eligible) {
    const ch = item.content.channelOrStudio || 'Other';
    channelBreakdown[ch] = (channelBreakdown[ch] || 0) + 1;
  }

  return {
    eligiblePoolCount: eligible.length,
    queueDepth: (cfg.manualQueueEpisodeIds || []).length,
    scheduledSlotsTotal: (cfg.schedule || []).filter((s) => s.enabled).length,
    episodesAired24h,
    totalHistoryRecorded: (cfg.history || []).length,
    activeFailedCount: blockedIds.size,
    totalFailedLogged: (cfg.failedEpisodes || []).length,
    recoveriesCount: cfg.recoveriesCount || 0,
    lastRecoveryAt: cfg.lastRecoveryAt || null,
    errors24h,
    successes24h,
    healthScorePct:
      errors24h + successes24h === 0
        ? 100
        : Math.max(0, Math.round((successes24h / (errors24h + successes24h)) * 100)),
    channelBreakdown,
  };
}

export function extractYouTubeVideoId(url = ''): string | null {
  const m = url.match(/(?:embed\/|v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

export function buildAryDiagnosticsSnapshot(store: AppStoreData): AryDiagnosticsSnapshot {
  const events = Array.isArray(store.aryPlaybackEvents) ? store.aryPlaybackEvents : [];
  let successCount = 0;
  let errorCount = 0;
  let interruptionCount = 0;
  let expiredUrlCount = 0;
  let latencySum = 0;
  let latencyCount = 0;

  const perDramaMap = new Map<string, AryDramaDiagnosticRow>();
  for (const ev of events) {
    if (ev.eventType === 'success' || ev.eventType === 'retry_ok') successCount += 1;
    if (ev.eventType === 'error' || ev.eventType === 'retry_failed') errorCount += 1;
    if (ev.eventType === 'interruption') interruptionCount += 1;
    if (ev.eventType === 'expired_url') expiredUrlCount += 1;
    if (typeof ev.latencyMs === 'number' && Number.isFinite(ev.latencyMs) && ev.latencyMs > 0) {
      latencySum += ev.latencyMs;
      latencyCount += 1;
    }

    const row = perDramaMap.get(ev.contentId) || {
      contentId: ev.contentId,
      dramaTitle: ev.dramaTitle,
      successCount: 0,
      errorCount: 0,
      interruptionCount: 0,
      repeatedErrorFlag: false,
    };
    if (ev.eventType === 'success' || ev.eventType === 'retry_ok') row.successCount += 1;
    if (ev.eventType === 'error' || ev.eventType === 'retry_failed' || ev.eventType === 'expired_url') {
      row.errorCount += 1;
      if (!row.lastError) row.lastError = ev.errorMessage || `Code ${ev.errorCode ?? 'unknown'}`;
    }
    if (ev.eventType === 'interruption') row.interruptionCount += 1;
    if (!row.lastEventAt) row.lastEventAt = ev.timestamp;
    row.repeatedErrorFlag = row.errorCount >= 3 || row.interruptionCount >= 3;
    perDramaMap.set(ev.contentId, row);
  }

  // Detect duplicate episode numbers in ARY dramas so owner sees them honestly
  const duplicateEpisodeWarnings: AryDiagnosticsSnapshot['duplicateEpisodeWarnings'] = [];
  const aryDramas = store.content.filter(
    (c) => c.type === 'drama' && /ary/i.test(c.channelOrStudio || '')
  );
  for (const drama of aryDramas) {
    const eps = store.episodes.filter((e) => e.contentId === drama.id);
    const counts = new Map<number, number>();
    for (const ep of eps) {
      counts.set(ep.episodeNumber, (counts.get(ep.episodeNumber) || 0) + 1);
    }
    const dups = Array.from(counts.entries())
      .filter(([, n]) => n > 1)
      .map(([epNum]) => epNum)
      .sort((a, b) => a - b);
    if (dups.length > 0) {
      duplicateEpisodeWarnings.push({
        contentId: drama.id,
        dramaTitle: drama.title,
        duplicateEpisodeNumbers: dups,
      });
    }
  }

  return {
    lastProbedAt: store.aryLastProbedAt,
    totalEvents: events.length,
    successCount,
    errorCount,
    interruptionCount,
    expiredUrlCount,
    avgLatencyMs: latencyCount > 0 ? Math.round(latencySum / latencyCount) : 0,
    perDrama: Array.from(perDramaMap.values()).sort(
      (a, b) => b.errorCount - a.errorCount || b.interruptionCount - a.interruptionCount
    ),
    recentEvents: events.slice(0, 40),
    lastProbeResults: Array.isArray(store.aryLastProbeResults) ? store.aryLastProbeResults : [],
    duplicateEpisodeWarnings,
  };
}

/**
 * Runs a live authorized YouTube oEmbed reachability probe across sample episodes from every ARY drama.
 * Never attempts to bypass geo-restrictions, DRM, or authentication.
 */
export async function runLiveAryPlaybackProbe(
  store: AppStoreData,
  maxPerDrama = 2
): Promise<{ results: AryProbeResultItem[]; probedAt: string }> {
  const aryDramas = store.content.filter(
    (c) => c.type === 'drama' && c.isPublished && /ary/i.test(c.channelOrStudio || '')
  );
  const results: AryProbeResultItem[] = [];
  const probedAt = new Date().toISOString();

  for (const drama of aryDramas) {
    const eps = store.episodes
      .filter((e) => e.contentId === drama.id && e.isPublished)
      .sort((a, b) => a.episodeNumber - b.episodeNumber)
      .slice(0, maxPerDrama);

    for (const ep of eps) {
      const url = ep.source?.url || '';
      const vid = extractYouTubeVideoId(url);
      const t0 = Date.now();
      if (!vid) {
        results.push({
          episodeId: ep.id,
          contentId: drama.id,
          dramaTitle: drama.title,
          episodeNumber: ep.episodeNumber,
          title: ep.title,
          videoId: null,
          oembedStatus: 0,
          available: ep.source?.kind === 'hls' || ep.source?.kind === 'mp4',
          reason:
            ep.source?.kind === 'hls' || ep.source?.kind === 'mp4'
              ? 'Direct stream URL (non-YouTube)'
              : 'Missing YouTube video ID',
          latencyMs: Date.now() - t0,
          checkedAt: probedAt,
        });
        continue;
      }

      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        const resp = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(
            `https://www.youtube.com/watch?v=${vid}`
          )}&format=json`,
          { signal: controller.signal }
        );
        clearTimeout(timer);
        const latencyMs = Date.now() - t0;
        if (resp.ok) {
          const json = (await resp.json()) as { author_name?: string; title?: string };
          results.push({
            episodeId: ep.id,
            contentId: drama.id,
            dramaTitle: drama.title,
            episodeNumber: ep.episodeNumber,
            title: ep.title,
            videoId: vid,
            oembedStatus: resp.status,
            available: true,
            author: json.author_name || 'YouTube',
            reason: 'oEmbed verified & embeddable (browser playback still subject to viewer region)',
            latencyMs,
            checkedAt: probedAt,
          });
        } else {
          results.push({
            episodeId: ep.id,
            contentId: drama.id,
            dramaTitle: drama.title,
            episodeNumber: ep.episodeNumber,
            title: ep.title,
            videoId: vid,
            oembedStatus: resp.status,
            available: false,
            reason: `YouTube oEmbed returned HTTP ${resp.status}`,
            latencyMs,
            checkedAt: probedAt,
          });
        }
      } catch (err) {
        results.push({
          episodeId: ep.id,
          contentId: drama.id,
          dramaTitle: drama.title,
          episodeNumber: ep.episodeNumber,
          title: ep.title,
          videoId: vid,
          oembedStatus: 0,
          available: false,
          reason: err instanceof Error ? err.message : 'Network error during probe',
          latencyMs: Date.now() - t0,
          checkedAt: probedAt,
        });
      }
    }
  }

  return { results, probedAt };
}

export function appendAryPlaybackEvent(
  store: AppStoreData,
  event: Omit<AryPlaybackEvent, 'id' | 'timestamp'>
): AryPlaybackEvent {
  if (!Array.isArray(store.aryPlaybackEvents)) {
    store.aryPlaybackEvents = [];
  }
  const entry: AryPlaybackEvent = {
    ...event,
    id: `aryev_${crypto.randomBytes(6).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
  store.aryPlaybackEvents.unshift(entry);
  if (store.aryPlaybackEvents.length > 250) {
    store.aryPlaybackEvents.length = 250;
  }
  return entry;
}
