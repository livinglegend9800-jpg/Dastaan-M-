import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';
import type {
  Episode,
  LiveBroadcastScheduleItem,
  MediaContent,
} from '../src/types';
import type { AppStoreData } from './store';
import {
  DEFAULT_OLD_DRAMA_PRIORITY_POOL,
  loadStore,
  loadStoreReadOnly,
  saveStore,
  withStoreLock,
} from './store';
import {
  ensureDastaanLiveChannel,
  getEligibleAutoBroadcastEpisodes,
  getOrInitLiveBroadcast,
  resolveCurrentLiveBroadcast,
} from './liveBroadcast';
import {
  applyAuthoritativeSchedulePlan,
  generateAuthoritativeSchedule,
  getPktBroadcastCycleId,
  parseNaturalLanguageScheduleRequest,
  type ScheduleBlockId,
} from './authoritativeScheduler';
import { runRoutedAiTask } from './aiProviderManager';

export type LiveAgentWorkerStatus =
  | 'running'
  | 'monitoring'
  | 'processing'
  | 'waiting'
  | 'recovering'
  | 'error'
  | 'offline';

export interface LiveAgentActivityEntry {
  id: string;
  timestamp: string;
  pktTime: string;
  type: 'monitor' | 'schedule' | 'recovery' | 'advance' | 'alert' | 'command' | 'confirm' | 'worker';
  status: 'ok' | 'warning' | 'error';
  summary: string;
  details?: string;
}

export interface LiveAgentAlert {
  id: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  acknowledged?: boolean;
}

interface PersistedLiveAgentState {
  workerEnabled: boolean;
  status: LiveAgentWorkerStatus;
  workerStartedAt: string | null;
  lastTickAt: string | null;
  nextScheduledTickAt: string | null;
  tickIntervalSeconds: number;
  ticksCompleted: number;
  recoveriesPerformed: number;
  schedulesAutoCreated: number;
  autoAdvancesPerformed: number;
  consecutiveWorkerErrors: number;
  lastError: string | null;
  lastActionSummary: string;
  alerts: LiveAgentAlert[];
  activityLog: LiveAgentActivityEntry[];
}

export interface LiveControlProposedAction {
  actionId: string;
  actionType:
    | 'create_daily_schedule'
    | 'schedule_movies_tomorrow'
    | 'evening_new_episodes'
    | 'move_drama_to_slot'
    | 'queue_episode'
    | 'set_mode'
    | 'none';
  summary: string;
  requiresConfirmation: boolean;
  previewSlots?: Array<{
    date: string;
    startTime: string;
    dramaTitle: string;
    episodeNumber: number;
    episodeTitle: string;
    contentId: string;
    episodeId: string;
    type: string;
    reason: string;
    durationMinutes?: number;
  }>;
  payload?: Record<string, unknown>;
}

export interface LiveControlAgentResponse {
  ok: boolean;
  agentName: 'DASTAAN M+ LIVE CONTROL AGENT';
  modelUsed: string;
  pktNow: string;
  reply: string;
  reasoning: string;
  monitoringSnapshot: {
    enabled: boolean;
    mode: 'auto' | 'manual';
    currentProgram: string | null;
    nextProgram: string | null;
    scheduledSlotsCount: number;
    scheduleGapsCount: number;
    onAirDramasCount: number;
    missedEpisodeDramasCount: number;
    recentPlaybackErrorsCount: number;
  };
  proposedAction: LiveControlProposedAction | null;
  findings?: Array<{ label: string; detail: string }>;
  error?: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const AGENT_STATE_FILE = path.join(DATA_DIR, 'live-agent-state.json');
const AUTOSYNC_JOBS_FILE = path.join(DATA_DIR, 'autosync-jobs.json');

const MONITOR_TICK_INTERVAL_MS = 60_000;
const TIMELINE_TICK_INTERVAL_MS = 15_000;

// Gemini quota & circuit breaker state (Priority 9)
const AGENT_MODEL = 'gemini-helium';
let geminiCooldownUntilMs = 0;
let geminiConsecutiveErrors = 0;
let geminiLastError: string | null = null;
let geminiTotalCalls = 0;
let geminiRateLimitHits = 0;

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let timelineTimer: ReturnType<typeof setInterval> | null = null;
let tickInFlight = false;
let stateCache: PersistedLiveAgentState | null = null;

function defaultAgentState(): PersistedLiveAgentState {
  return {
    workerEnabled: true,
    status: 'offline',
    workerStartedAt: null,
    lastTickAt: null,
    nextScheduledTickAt: null,
    tickIntervalSeconds: Math.round(MONITOR_TICK_INTERVAL_MS / 1000),
    ticksCompleted: 0,
    recoveriesPerformed: 0,
    schedulesAutoCreated: 0,
    autoAdvancesPerformed: 0,
    consecutiveWorkerErrors: 0,
    lastError: null,
    lastActionSummary: 'Worker initialized.',
    alerts: [],
    activityLog: [],
  };
}

function loadAgentState(): PersistedLiveAgentState {
  if (stateCache) return stateCache;
  try {
    if (fs.existsSync(AGENT_STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(AGENT_STATE_FILE, 'utf8')) as Partial<PersistedLiveAgentState>;
      stateCache = {
        ...defaultAgentState(),
        ...raw,
        alerts: Array.isArray(raw.alerts) ? raw.alerts.slice(0, 30) : [],
        activityLog: Array.isArray(raw.activityLog) ? raw.activityLog.slice(0, 100) : [],
      };
      return stateCache;
    }
  } catch {
    // ignore corrupt agent state file and recreate safely
  }
  stateCache = defaultAgentState();
  return stateCache;
}

function saveAgentState(state: PersistedLiveAgentState): void {
  stateCache = state;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${AGENT_STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, AGENT_STATE_FILE);
  } catch {
    // non-fatal state persistence error
  }
}

export function getPktDateString(offsetDays = 0): string {
  const now = new Date();
  const pktMs = now.getTime() + 5 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000;
  return new Date(pktMs).toISOString().slice(0, 10);
}

export function getPktNowLabel(): string {
  const now = new Date();
  const pktMs = now.getTime() + 5 * 60 * 60 * 1000;
  return `${new Date(pktMs).toISOString().slice(0, 16).replace('T', ' ')} PKT`;
}

function appendActivity(
  state: PersistedLiveAgentState,
  entry: Omit<LiveAgentActivityEntry, 'id' | 'timestamp' | 'pktTime'>
) {
  state.activityLog.unshift({
    id: `lalog_${crypto.randomBytes(5).toString('hex')}`,
    timestamp: new Date().toISOString(),
    pktTime: getPktNowLabel(),
    ...entry,
  });
  if (state.activityLog.length > 100) state.activityLog.length = 100;
  state.lastActionSummary = entry.summary;
}

function upsertAlert(
  state: PersistedLiveAgentState,
  severity: LiveAgentAlert['severity'],
  code: string,
  message: string
) {
  const existing = state.alerts.find((a) => a.code === code && !a.acknowledged);
  const nowIso = new Date().toISOString();
  if (existing) {
    existing.timestamp = nowIso;
    existing.severity = severity;
    existing.message = message;
    return;
  }
  state.alerts.unshift({
    id: `laal_${crypto.randomBytes(5).toString('hex')}`,
    timestamp: nowIso,
    severity,
    code,
    message,
    acknowledged: false,
  });
  if (state.alerts.length > 30) state.alerts.length = 30;
}

export function recordLiveAgentExternalEvent(
  type: LiveAgentActivityEntry['type'],
  status: LiveAgentActivityEntry['status'],
  summary: string,
  details?: string
) {
  const state = loadAgentState();
  appendActivity(state, { type, status, summary, details });
  saveAgentState(state);
}

export function getLiveAgentQuotaStatus() {
  const st = loadAgentState();
  return {
    agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
    model: AGENT_MODEL,
    configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    cooldownActive: Date.now() < geminiCooldownUntilMs,
    cooldownSecondsRemaining: Math.max(0, Math.ceil((geminiCooldownUntilMs - Date.now()) / 1000)),
    totalCalls: geminiTotalCalls,
    rateLimitHits: geminiRateLimitHits,
    consecutiveErrors: geminiConsecutiveErrors,
    lastError: geminiLastError,
    workerActive: Boolean(monitorTimer),
    workerStatus: monitorTimer ? st.status : 'offline',
    lastTickAt: st.lastTickAt,
  };
}

export function getAutoSyncStatusSummary() {
  try {
    if (!fs.existsSync(AUTOSYNC_JOBS_FILE)) {
      return { available: false, totalJobs: 0, latestJob: null, runningCount: 0 };
    }
    const raw = JSON.parse(fs.readFileSync(AUTOSYNC_JOBS_FILE, 'utf8')) as unknown;
    const jobs: Array<Record<string, unknown>> = Array.isArray(raw)
      ? (raw as Array<Record<string, unknown>>)
      : raw && typeof raw === 'object' && Array.isArray((raw as { jobs?: unknown[] }).jobs)
        ? ((raw as { jobs: Array<Record<string, unknown>> }).jobs)
        : [];
    const sorted = [...jobs].sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
    );
    const latest = sorted[0] || null;
    const runningCount = jobs.filter((j) => j.status === 'running' || j.status === 'queued').length;
    return {
      available: true,
      totalJobs: jobs.length,
      runningCount,
      latestJob: latest
        ? {
            jobId: String(latest.jobId || latest.id || ''),
            status: String(latest.status || 'unknown'),
            mode: String(latest.mode || 'unknown'),
            sourceUrls: Array.isArray(latest.sourceUrls) ? latest.sourceUrls.slice(0, 5) : [],
            importedEpisodes: Number(latest.importedEpisodes || latest.addedEpisodes || 0),
            updatedAt: String(latest.updatedAt || latest.createdAt || ''),
            error: typeof latest.error === 'string' ? latest.error : undefined,
          }
        : null,
    };
  } catch (err) {
    return {
      available: false,
      totalJobs: 0,
      runningCount: 0,
      latestJob: null,
      error: err instanceof Error ? err.message : 'Unable to read Auto Sync jobs.',
    };
  }
}

export function getLiveAgentFullStatus() {
  const st = loadAgentState();
  const effectiveStatus: LiveAgentWorkerStatus = !monitorTimer
    ? 'offline'
    : !st.workerEnabled
      ? 'offline'
      : st.status;
  return {
    agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
    workerActive: Boolean(monitorTimer && st.workerEnabled),
    workerEnabled: st.workerEnabled,
    status: effectiveStatus,
    workerStartedAt: st.workerStartedAt,
    lastTickAt: st.lastTickAt,
    nextScheduledTickAt: monitorTimer && st.workerEnabled ? st.nextScheduledTickAt : null,
    tickIntervalSeconds: st.tickIntervalSeconds,
    ticksCompleted: st.ticksCompleted,
    recoveriesPerformed: st.recoveriesPerformed,
    schedulesAutoCreated: st.schedulesAutoCreated,
    autoAdvancesPerformed: st.autoAdvancesPerformed,
    consecutiveWorkerErrors: st.consecutiveWorkerErrors,
    lastError: st.lastError,
    lastActionSummary: st.lastActionSummary,
    alerts: st.alerts.slice(0, 20),
    activityLog: st.activityLog.slice(0, 40),
    quota: getLiveAgentQuotaStatus(),
    autoSync: getAutoSyncStatusSummary(),
  };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isPlayableEpisode(ep: Episode): boolean {
  const url = (ep.source?.url || '').trim();
  return Boolean(url && ep.source?.kind !== 'none' && ep.isPublished && ep.verificationStatus === 'approved');
}

export function findMissedEpisodesReport(
  store: AppStoreData
): Array<{
  contentId: string;
  title: string;
  channel: string;
  episodeCount: number;
  missingNumbers: number[];
  firstPlayableEpisodeId?: string;
}> {
  const out: Array<{
    contentId: string;
    title: string;
    channel: string;
    episodeCount: number;
    missingNumbers: number[];
    firstPlayableEpisodeId?: string;
  }> = [];
  const onAir = store.content.filter((c) => c.type === 'drama' && c.isPublished && c.releaseStatus === 'on_air');
  for (const d of onAir) {
    const eps = store.episodes
      .filter((e) => e.contentId === d.id && e.isPublished && Number.isFinite(e.episodeNumber) && e.episodeNumber > 0)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    if (eps.length === 0) {
      out.push({
        contentId: d.id,
        title: d.title,
        channel: d.channelOrStudio || 'Unknown',
        episodeCount: 0,
        missingNumbers: [1],
      });
      continue;
    }
    const maxEp = Math.min(eps[eps.length - 1].episodeNumber, 150);
    const present = new Set(eps.map((e) => e.episodeNumber));
    const missing: number[] = [];
    for (let n = 1; n <= maxEp; n++) {
      if (!present.has(n)) missing.push(n);
      if (missing.length >= 10) break;
    }
    if (missing.length > 0) {
      const latestPlayable = [...eps].reverse().find((e) => isPlayableEpisode(e));
      out.push({
        contentId: d.id,
        title: d.title,
        channel: d.channelOrStudio || 'Unknown',
        episodeCount: eps.length,
        missingNumbers: missing,
        firstPlayableEpisodeId: latestPlayable?.id,
      });
    }
  }
  return out.slice(0, 30);
}

/**
 * Generates real PKT programming slots strictly from existing verified database records.
 */
export function buildRealPktSchedulePreview(
  store: AppStoreData,
  mode: 'daily' | 'movies_tomorrow' | 'evening_new_episodes',
  targetDate?: string
): NonNullable<LiveControlProposedAction['previewSlots']> {
  const dateStr = targetDate || getPktDateString(mode === 'movies_tomorrow' ? 1 : 0);
  const includeBlocks: ScheduleBlockId[] | undefined =
    mode === 'movies_tomorrow'
      ? ['flex_catchup']
      : mode === 'evening_new_episodes'
        ? ['evening_on_air']
        : undefined;

  // Delegate to the SINGLE authoritative scheduling engine (strict 1+1=2/day Old Drama quota, no 5-ep bug, no silent 60m default)
  const plan = generateAuthoritativeSchedule({
    store,
    date: dateStr,
    includeBlocks,
    insertOneMovie: mode === 'movies_tomorrow',
  });

  return plan.rows.map((r) => ({
    date: r.date,
    startTime: r.startTime24,
    dramaTitle: r.title,
    episodeNumber: r.episodeNumber,
    episodeTitle: r.episodeTitle,
    contentId: r.contentId,
    episodeId: r.episodeId,
    type: r.contentType,
    durationMinutes: r.runtimeSeconds ? Number((r.runtimeSeconds / 60).toFixed(2)) : undefined,
    reason: `${r.blockLabel} · ${r.durationVerificationStatus}${r.requiresDurationVerification ? ' (verify runtime)' : ''}`,
  }));
}

export function _legacyUnusedScheduleBuilderDisabled(
  store: AppStoreData,
  mode: 'daily' | 'movies_tomorrow' | 'evening_new_episodes',
  targetDate?: string
): NonNullable<LiveControlProposedAction['previewSlots']> {
  const cfg = getOrInitLiveBroadcast(store);
  const dateStr = targetDate || getPktDateString(mode === 'movies_tomorrow' ? 1 : 0);
  const pool = getEligibleAutoBroadcastEpisodes(store, cfg.autoIncludeChannels);
  const recentIds = new Set((cfg.history || []).slice(0, 20).map((h) => h.episodeId));

  const movies = store.content.filter(
    (c) =>
      c.type === 'movie' &&
      c.isPublished &&
      c.verificationStatus === 'approved' &&
      Boolean(c.source?.url?.trim() || c.source?.cloudflareVideoId?.trim())
  );

  const onAirPool = pool
    .filter((p) => p.content.releaseStatus === 'on_air')
    .sort((a, b) => (b.episode.releaseDate || b.episode.updatedAt || '').localeCompare(a.episode.releaseDate || a.episode.updatedAt || ''));

  const classicPool = pool
    .filter((p) => p.content.releaseStatus !== 'on_air')
    .sort((a, b) => Number(b.content.externalVerifiedViews || b.content.viewCount || 0) - Number(a.content.externalVerifiedViews || a.content.viewCount || 0));

  const pickedEpIds = new Set<string>();
  const slots: NonNullable<LiveControlProposedAction['previewSlots']> = [];

  const pickFrom = (list: { episode: Episode; content: MediaContent }[], avoidRecent = true) => {
    for (const item of list) {
      if (pickedEpIds.has(item.episode.id)) continue;
      if (avoidRecent && recentIds.has(item.episode.id)) continue;
      pickedEpIds.add(item.episode.id);
      return item;
    }
    for (const item of list) {
      if (!pickedEpIds.has(item.episode.id)) {
        pickedEpIds.add(item.episode.id);
        return item;
      }
    }
    return null;
  };

  const priorityPoolNames = (
    cfg.oldDramaPriorityPool && cfg.oldDramaPriorityPool.length > 0
      ? cfg.oldDramaPriorityPool
      : DEFAULT_OLD_DRAMA_PRIORITY_POOL
  ).map((n) => n.toLowerCase());

  const oldDramaPool = pool
    .filter((p) => p.content.releaseStatus !== 'on_air')
    .sort((a, b) => {
      const idxA = priorityPoolNames.findIndex((n) => a.content.title.toLowerCase().includes(n));
      const idxB = priorityPoolNames.findIndex((n) => b.content.title.toLowerCase().includes(n));
      if (idxA !== -1 && idxB !== -1 && idxA !== idxB) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return Number(b.content.externalVerifiedViews || b.content.viewCount || 0) - Number(a.content.externalVerifiedViews || a.content.viewCount || 0);
    });

  // Helper returning genuine duration only — NEVER fake 40 minutes when unknown
  const realDurationMinutes = (ep: Episode, content?: MediaContent): number | undefined => {
    if (typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0) {
      return ep.durationMinutes;
    }
    if (content && typeof content.durationMinutes === 'number' && Number.isFinite(content.durationMinutes) && content.durationMinutes > 0) {
      return content.durationMinutes;
    }
    return undefined;
  };

  if (mode === 'movies_tomorrow') {
    const selectedMovies = movies.slice(0, 2);
    const times = ['07:00', '14:00'];
    selectedMovies.forEach((m, idx) => {
      const mEp = store.episodes.find((e) => e.contentId === m.id && isPlayableEpisode(e));
      if (!mEp) return;
      slots.push({
        date: dateStr,
        startTime: times[idx] || '14:00',
        dramaTitle: m.title,
        episodeNumber: 1,
        episodeTitle: 'Full Movie',
        contentId: m.id,
        episodeId: mEp.id,
        type: 'movie',
        durationMinutes: realDurationMinutes(mEp, m),
        reason: 'Flexible catch-up / published movie slot (PKT)',
      });
    });
    if (slots.length === 0) {
      for (const time of times) {
        const pick = pickFrom(oldDramaPool);
        if (pick) {
          slots.push({
            date: dateStr,
            startTime: time,
            dramaTitle: pick.content.title,
            episodeNumber: pick.episode.episodeNumber,
            episodeTitle: pick.episode.title,
            contentId: pick.content.id,
            episodeId: pick.episode.id,
            type: 'drama',
            durationMinutes: realDurationMinutes(pick.episode, pick.content),
            reason: 'Movie slot fallback — verified Old Drama priority pool episode',
          });
        }
      }
    }
    return slots;
  }

  if (mode === 'evening_new_episodes') {
    const eveningTimes = ['20:00', '21:00', '22:00', '23:00', '00:00'];
    for (const time of eveningTimes) {
      const pick = pickFrom(onAirPool) || pickFrom(classicPool);
      if (!pick) break;
      slots.push({
        date: dateStr,
        startTime: time,
        dramaTitle: pick.content.title,
        episodeNumber: pick.episode.episodeNumber,
        episodeTitle: pick.episode.title,
        contentId: pick.content.id,
        episodeId: pick.episode.id,
        type: 'drama',
        durationMinutes: realDurationMinutes(pick.episode, pick.content),
        reason:
          pick.content.releaseStatus === 'on_air'
            ? '20:00–01:00 PKT On-Air new episode block'
            : 'Approved catalog fill (no more fresh On-Air eps)',
      });
    }
    return slots;
  }

  // Exact DASTAAN M+ 24/7 PKT Daily Schedule Structure:
  // 20:00-01:00 On-Air new episodes | 01:00-07:00 Old Drama block | 07:00-08:00 Catch-up/Movies
  // 08:00-13:00 Repeat of previous night On-Air | 13:00-20:00 Old Drama & flexible content
  const eveningOnAirPicks: Array<{ episode: Episode; content: MediaContent }> = [];
  const blocks: Array<{ time: string; pool: 'onAir' | 'oldDrama' | 'repeatOnAir' | 'catchUp'; reason: string }> = [
    { time: '01:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '02:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '03:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '04:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '05:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '06:00', pool: 'oldDrama', reason: '01:00–07:00 PKT Old Drama rotation block' },
    { time: '07:00', pool: 'catchUp', reason: '07:00–08:00 PKT Flexible catch-up / movie / telefilm' },
    { time: '08:00', pool: 'repeatOnAir', reason: '08:00–13:00 PKT Repeat of previous night On-Air block' },
    { time: '09:00', pool: 'repeatOnAir', reason: '08:00–13:00 PKT Repeat of previous night On-Air block' },
    { time: '10:00', pool: 'repeatOnAir', reason: '08:00–13:00 PKT Repeat of previous night On-Air block' },
    { time: '11:00', pool: 'repeatOnAir', reason: '08:00–13:00 PKT Repeat of previous night On-Air block' },
    { time: '12:00', pool: 'repeatOnAir', reason: '08:00–13:00 PKT Repeat of previous night On-Air block' },
    { time: '13:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '14:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '15:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '16:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '17:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '18:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '19:00', pool: 'oldDrama', reason: '13:00–20:00 PKT Old Drama & flexible content' },
    { time: '20:00', pool: 'onAir', reason: '20:00–01:00 PKT Newly available On-Air episode' },
    { time: '21:00', pool: 'onAir', reason: '20:00–01:00 PKT Newly available On-Air episode' },
    { time: '22:00', pool: 'onAir', reason: '20:00–01:00 PKT Newly available On-Air episode' },
    { time: '23:00', pool: 'onAir', reason: '20:00–01:00 PKT Newly available On-Air episode' },
    { time: '00:00', pool: 'onAir', reason: '20:00–01:00 PKT Newly available On-Air episode' },
  ];

  // Pre-select evening On-Air picks so 08:00–13:00 mirrors the exact On-Air lineup
  for (let i = 0; i < 5; i++) {
    const p = pickFrom(onAirPool) || pickFrom(oldDramaPool);
    if (p) eveningOnAirPicks.push(p);
  }
  let onAirIdx = 0;
  let repeatIdx = 0;

  for (const b of blocks) {
    let pick: { episode: Episode; content: MediaContent } | null = null;
    if (b.pool === 'onAir') {
      pick = eveningOnAirPicks[onAirIdx++] || pickFrom(onAirPool) || pickFrom(oldDramaPool);
    } else if (b.pool === 'repeatOnAir') {
      pick = eveningOnAirPicks[repeatIdx++] || pickFrom(onAirPool) || pickFrom(oldDramaPool);
    } else if (b.pool === 'catchUp') {
      const m = movies[0];
      const mEp = m ? store.episodes.find((e) => e.contentId === m.id && isPlayableEpisode(e)) : undefined;
      if (m && mEp) {
        slots.push({
          date: dateStr,
          startTime: b.time,
          dramaTitle: m.title,
          episodeNumber: 1,
          episodeTitle: 'Full Movie / Telefilm',
          contentId: m.id,
          episodeId: mEp.id,
          type: 'movie',
          durationMinutes: realDurationMinutes(mEp, m),
          reason: b.reason,
        });
        continue;
      }
      pick = pickFrom(onAirPool) || pickFrom(oldDramaPool);
    } else {
      pick = pickFrom(oldDramaPool) || pickFrom(classicPool) || pickFrom(onAirPool);
    }
    if (!pick) continue;
    slots.push({
      date: dateStr,
      startTime: b.time,
      dramaTitle: pick.content.title,
      episodeNumber: pick.episode.episodeNumber,
      episodeTitle: pick.episode.title,
      contentId: pick.content.id,
      episodeId: pick.episode.id,
      type: 'drama',
      durationMinutes: realDurationMinutes(pick.episode, pick.content),
      reason: b.reason,
    });
  }

  return slots;
}

/**
 * Real lightweight timeline tick — runs every 15s on backend even when Owner closes the app.
 * Advances DASTAAN M+ LIVE cleanly when active episode completes its duration or becomes unavailable.
 */
async function runBroadcastTimelineTick(): Promise<void> {
  try {
    const snapshot = loadStoreReadOnly();
    const check = resolveCurrentLiveBroadcast(snapshot, { advance: false });
    if (!check.mutated) return;

    await withStoreLock(() => {
      const writable = loadStore();
      ensureDastaanLiveChannel(writable);
      const updated = resolveCurrentLiveBroadcast(writable, { advance: false });
      if (updated.mutated) {
        saveStore(writable, { skipEpisodesWrite: true, skipAutoBackupHook: true });
        const st = loadAgentState();
        st.autoAdvancesPerformed += 1;
        appendActivity(st, {
          type: 'advance',
          status: 'ok',
          summary: `Auto-advanced shared timeline to ${updated.response.current ? `${updated.response.current.dramaTitle} Ep ${updated.response.current.episodeNumber}` : 'standby'}`,
          details: `Reason: ${updated.response.reason}`,
        });
        saveAgentState(st);
      }
    });
  } catch (err) {
    const st = loadAgentState();
    st.lastError = err instanceof Error ? err.message : String(err);
    upsertAlert(st, 'warning', 'timeline_tick_err', `Broadcast timeline tick warning: ${st.lastError}`);
    saveAgentState(st);
  }
}

/**
 * Real continuous DASTAAN M+ LIVE CONTROL AGENT monitoring, healing & auto-scheduling cycle.
 * Runs independently of Gemini (no external API required for 24/7 operation).
 */
export async function runLiveAgentMonitorTick(trigger: 'scheduled' | 'manual' = 'scheduled') {
  if (tickInFlight) {
    return getLiveAgentFullStatus();
  }
  const st = loadAgentState();
  if (trigger === 'scheduled' && !st.workerEnabled) {
    st.status = 'offline';
    saveAgentState(st);
    return getLiveAgentFullStatus();
  }

  tickInFlight = true;
  st.status = 'monitoring';
  saveAgentState(st);

  try {
    const actionsTaken: string[] = [];
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const todayPkt = getPktDateString(0);

    // Phase 1: Inspect live store read-only first to minimize lock contention
    const roStore = loadStoreReadOnly();
    const cfgRo = getOrInitLiveBroadcast(roStore);
    const resolvedRo = resolveCurrentLiveBroadcast(roStore, { advance: false });
    const missed = findMissedEpisodesReport(roStore);
    const autoSync = getAutoSyncStatusSummary();
    const activeCycleId = getPktBroadcastCycleId(nowMs);
    const todaySlots = (cfgRo.schedule || []).filter((s) => s.date === todayPkt && s.enabled);
    const expiredFailedCount = (cfgRo.failedEpisodes || []).filter((f) => {
      const t = Date.parse(f.skippedUntil || '');
      return !Number.isNaN(t) && t <= nowMs;
    }).length;
    const needsCycleRollover =
      cfgRo.enabled &&
      cfgRo.mode === 'auto' &&
      (cfgRo.activeCycleId !== activeCycleId || todaySlots.length === 0);
    const needsStoreWrite =
      resolvedRo.mutated || expiredFailedCount > 0;

    // Step 1A: Autonomous 1:00 PM -> next-day 1:00 PM PKT cycle rollover (runs even when Owner is offline)
    if (needsCycleRollover) {
      st.status = 'processing';
      saveAgentState(st);
      const cyclePlan = generateAuthoritativeSchedule({
        store: roStore,
        date: activeCycleId,
      });
      if (cyclePlan.ok && cyclePlan.rows.length > 0) {
        const applied = await applyAuthoritativeSchedulePlan(cyclePlan, 'system_auto_cycle@dastaan', {
          replaceDate: true,
          activateNow: true,
        });
        if (applied.ok) {
          actionsTaken.push(
            `Autonomous 1 PM PKT rollover activated cycle ${cyclePlan.cycleWindowLabel} (${applied.addedCount} slots, clock-synced)`
          );
          st.schedulesAutoCreated += 1;
        }
      }
    }

    if (needsStoreWrite) {
      st.status = resolvedRo.mutated ? 'recovering' : 'processing';
      saveAgentState(st);

      await withStoreLock(() => {
        const store = loadStore();
        ensureDastaanLiveChannel(store);
        const cfg = getOrInitLiveBroadcast(store);
        let modified = false;

        // 1. Clean expired failure cooldowns so recovered episodes can re-enter rotation
        if (Array.isArray(cfg.failedEpisodes) && cfg.failedEpisodes.length > 0) {
          const before = cfg.failedEpisodes.length;
          cfg.failedEpisodes = cfg.failedEpisodes.filter((f) => {
            const untilMs = Date.parse(f.skippedUntil || '');
            return Number.isNaN(untilMs) || untilMs > Date.now();
          });
          if (cfg.failedEpisodes.length < before) {
            const cleared = before - cfg.failedEpisodes.length;
            actionsTaken.push(`Cleared ${cleared} expired failure cooldown(s)`);
            st.recoveriesPerformed += cleared;
            modified = true;
          }
        }

        // 2. Auto-fill today's PKT schedule fallback if still empty
        const currentTodaySlots = (cfg.schedule || []).filter((s) => s.date === todayPkt && s.enabled);
        if (cfg.enabled && cfg.mode === 'auto' && currentTodaySlots.length === 0) {
          const slots = buildRealPktSchedulePreview(store, 'daily', todayPkt);
          if (slots.length > 0) {
            const applied = applyConfirmedAgentAction(store, {
              actionId: `lact_auto_${crypto.randomBytes(4).toString('hex')}`,
              actionType: 'create_daily_schedule',
              summary: `Auto-scheduled ${slots.length} verified PKT slots for ${todayPkt}`,
              requiresConfirmation: false,
              previewSlots: slots,
              payload: { date: todayPkt, replaceDate: false },
            });
            if (applied.appliedCount > 0) {
              actionsTaken.push(`Auto-built ${applied.appliedCount}-slot PKT schedule for ${todayPkt}`);
              st.schedulesAutoCreated += 1;
              modified = true;
            }
          }
        }

        // 3. Advance/recover shared broadcast timeline if needed
        const resolved = resolveCurrentLiveBroadcast(store, { advance: false });
        if (resolved.mutated) {
          actionsTaken.push(
            `Broadcast timeline advanced to ${resolved.response.current ? `${resolved.response.current.dramaTitle} Ep ${resolved.response.current.episodeNumber}` : 'standby'} (${resolved.response.reason})`
          );
          st.autoAdvancesPerformed += 1;
          modified = true;
        }

        if (modified) {
          saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
        }
      });
    }

    // Alerts evaluation
    if (missed.length > 0) {
      upsertAlert(
        st,
        'warning',
        'missing_onair_eps',
        `${missed.length} On-Air drama(s) have missing episode numbers (e.g. ${missed[0].title}).`
      );
    } else {
      st.alerts = st.alerts.filter((a) => a.code !== 'missing_onair_eps');
    }

    const activeFailed = (cfgRo.failedEpisodes || []).filter((f) => Date.parse(f.skippedUntil || '') > nowMs);
    if (activeFailed.length > 0) {
      upsertAlert(
        st,
        'warning',
        'skipped_failed_programs',
        `${activeFailed.length} failed program(s) are safely skipped on cooldown while channel continues broadcasting.`
      );
    } else {
      st.alerts = st.alerts.filter((a) => a.code !== 'skipped_failed_programs');
    }

    if (!cfgRo.enabled) {
      upsertAlert(st, 'info', 'channel_paused', 'DASTAAN M+ LIVE channel is currently paused by the Owner.');
    } else {
      st.alerts = st.alerts.filter((a) => a.code !== 'channel_paused');
    }

    st.ticksCompleted += 1;
    st.consecutiveWorkerErrors = 0;
    st.lastError = null;
    st.lastTickAt = nowIso;
    st.nextScheduledTickAt = new Date(nowMs + MONITOR_TICK_INTERVAL_MS).toISOString();
    st.status = st.workerEnabled ? 'waiting' : 'offline';

    const curLabel = resolvedRo.response.current
      ? `${resolvedRo.response.current.dramaTitle} Ep ${resolvedRo.response.current.episodeNumber}`
      : 'None';
    const nextLabel = resolvedRo.response.next
      ? `${resolvedRo.response.next.dramaTitle} Ep ${resolvedRo.response.next.episodeNumber}`
      : 'Auto Pool';

    const summary =
      actionsTaken.length > 0
        ? actionsTaken.join(' · ')
        : `Healthy (${trigger}): Now "${curLabel}" → Next "${nextLabel}" · ${todaySlots.length} PKT slot(s) · ${missed.length} missed On-Air gaps · AutoSync jobs: ${autoSync.totalJobs}`;

    appendActivity(st, {
      type: actionsTaken.length > 0 ? (resolvedRo.mutated ? 'recovery' : 'schedule') : 'monitor',
      status: activeFailed.length > 0 ? 'warning' : 'ok',
      summary,
      details: `Mode=${cfgRo.mode}, Enabled=${cfgRo.enabled}, ActiveFailed=${activeFailed.length}`,
    });
    saveAgentState(st);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    st.consecutiveWorkerErrors += 1;
    st.lastError = msg;
    st.status = 'error';
    st.lastTickAt = new Date().toISOString();
    st.nextScheduledTickAt = new Date(Date.now() + MONITOR_TICK_INTERVAL_MS).toISOString();
    upsertAlert(st, 'error', 'worker_cycle_error', `Live Agent monitor error: ${msg}`);
    appendActivity(st, {
      type: 'alert',
      status: 'error',
      summary: `Monitor cycle error: ${msg}`,
    });
    saveAgentState(st);
  } finally {
    tickInFlight = false;
  }

  return getLiveAgentFullStatus();
}

export function startLiveControlAgentWorker(): void {
  const st = loadAgentState();
  if (!st.workerStartedAt) {
    st.workerStartedAt = new Date().toISOString();
  }
  st.status = st.workerEnabled ? 'running' : 'offline';
  st.nextScheduledTickAt = st.workerEnabled ? new Date(Date.now() + 4_000).toISOString() : null;
  appendActivity(st, {
    type: 'worker',
    status: 'ok',
    summary: st.workerEnabled
      ? 'Continuous backend LIVE Control Agent worker started (15s timeline tick / 60s monitor tick).'
      : 'Backend LIVE Control Agent started in paused state (Owner disabled auto-monitoring).',
  });
  saveAgentState(st);

  if (!timelineTimer) {
    timelineTimer = setInterval(() => {
      void runBroadcastTimelineTick();
    }, TIMELINE_TICK_INTERVAL_MS);
    timelineTimer.unref?.();
  }

  if (!monitorTimer) {
    monitorTimer = setInterval(() => {
      void runLiveAgentMonitorTick('scheduled');
    }, MONITOR_TICK_INTERVAL_MS);
    monitorTimer.unref?.();
  }

  // Trigger initial startup monitoring pass shortly after server listen
  setTimeout(() => {
    void runLiveAgentMonitorTick('scheduled');
  }, 4_000).unref?.();
}

export function stopLiveControlAgentWorker(): void {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  if (timelineTimer) {
    clearInterval(timelineTimer);
    timelineTimer = null;
  }
  const st = loadAgentState();
  st.status = 'offline';
  st.nextScheduledTickAt = null;
  saveAgentState(st);
}

export function setLiveAgentWorkerEnabled(enabled: boolean) {
  const st = loadAgentState();
  st.workerEnabled = enabled;
  st.status = enabled ? 'running' : 'offline';
  st.nextScheduledTickAt = enabled ? new Date(Date.now() + MONITOR_TICK_INTERVAL_MS).toISOString() : null;
  appendActivity(st, {
    type: 'worker',
    status: 'ok',
    summary: enabled
      ? 'Owner enabled continuous LIVE Control Agent worker.'
      : 'Owner paused LIVE Control Agent worker (broadcast timeline continues independently).',
  });
  saveAgentState(st);
  if (enabled) {
    void runLiveAgentMonitorTick('manual');
  }
  return getLiveAgentFullStatus();
}

export async function runLiveControlAgentCommand(
  store: AppStoreData,
  command: string
): Promise<LiveControlAgentResponse> {
  const cfg = getOrInitLiveBroadcast(store);
  const resolved = resolveCurrentLiveBroadcast(store, { advance: false }).response;
  const onAirDramas = store.content.filter((c) => c.type === 'drama' && c.isPublished && c.releaseStatus === 'on_air');
  const missedReport = findMissedEpisodesReport(store);
  const recentErrors = (store.aryPlaybackEvents || []).filter(
    (e) => e.eventType === 'error' || e.eventType === 'retry_failed' || e.eventType === 'expired_url'
  );
  const schedule = cfg.schedule || [];
  const todayPkt = getPktDateString(0);
  const tomorrowPkt = getPktDateString(1);
  const todaySlots = schedule.filter((s) => s.date === todayPkt && s.enabled);

  const monitoringSnapshot: LiveControlAgentResponse['monitoringSnapshot'] = {
    enabled: cfg.enabled,
    mode: cfg.mode,
    currentProgram: resolved.current ? `${resolved.current.dramaTitle} Ep ${resolved.current.episodeNumber}` : null,
    nextProgram: resolved.next ? `${resolved.next.dramaTitle} Ep ${resolved.next.episodeNumber}` : null,
    scheduledSlotsCount: schedule.filter((s) => s.enabled).length,
    scheduleGapsCount: Math.max(0, 6 - todaySlots.length),
    onAirDramasCount: onAirDramas.length,
    missedEpisodeDramasCount: missedReport.length,
    recentPlaybackErrorsCount: recentErrors.length,
  };

  const lower = command.toLowerCase().trim();
  let candidateAction: LiveControlProposedAction | null = null;
  let candidateFindings: Array<{ label: string; detail: string }> = [];

  if (/today.*schedule|create.*schedule|daily.*schedule|build.*schedule/.test(lower)) {
    const slots = buildRealPktSchedulePreview(store, 'daily', todayPkt);
    candidateAction = {
      actionId: `lact_${crypto.randomBytes(5).toString('hex')}`,
      actionType: 'create_daily_schedule',
      summary: `Create ${slots.length}-slot 24/7 PKT schedule for ${todayPkt} using verified live episodes.`,
      requiresConfirmation: true,
      previewSlots: slots,
      payload: { date: todayPkt, replaceDate: true },
    };
  } else if (/movie/.test(lower) && /tomorrow|schedule|add/.test(lower)) {
    const slots = buildRealPktSchedulePreview(store, 'movies_tomorrow', tomorrowPkt);
    candidateAction = {
      actionId: `lact_${crypto.randomBytes(5).toString('hex')}`,
      actionType: 'schedule_movies_tomorrow',
      summary: `Schedule ${slots.length} movie / feature slot(s) for tomorrow (${tomorrowPkt} PKT).`,
      requiresConfirmation: true,
      previewSlots: slots,
      payload: { date: tomorrowPkt, replaceDate: false },
    };
  } else if (/evening|prime|new\s+episode/.test(lower) && !/find|miss/.test(lower)) {
    const slots = buildRealPktSchedulePreview(store, 'evening_new_episodes', todayPkt);
    candidateAction = {
      actionId: `lact_${crypto.randomBytes(5).toString('hex')}`,
      actionType: 'evening_new_episodes',
      summary: `Schedule ${slots.length} prime-time evening episode(s) for ${todayPkt} (19:00–22:00 PKT).`,
      requiresConfirmation: true,
      previewSlots: slots,
      payload: { date: todayPkt, replaceDate: false },
    };
  } else if (/miss|gap|missing/.test(lower)) {
    candidateFindings = missedReport.slice(0, 12).map((m) => ({
      label: `${m.title} (${m.channel})`,
      detail: `${m.episodeCount} episodes stored · Missing episode numbers: ${m.missingNumbers.join(', ')}`,
    }));
  } else if (/fail|error|why.*play|playback|ary/.test(lower)) {
    candidateFindings = recentErrors.slice(0, 10).map((ev) => ({
      label: `${ev.dramaTitle} Ep ${ev.episodeNumber}`,
      detail: `${ev.eventType} (${ev.errorCode ?? 'n/a'}): ${ev.errorMessage || 'Upstream/embed error or regional restriction'}`,
    }));
    if (candidateFindings.length === 0) {
      candidateFindings.push({
        label: 'Playback Telemetry',
        detail: 'Zero recent playback errors recorded in the active telemetry buffer. Regional geo-blocks on YouTube embeds can still affect viewers in Pakistan.',
      });
    }
  } else if (/weekly|week/.test(lower)) {
    const byDate = new Map<string, number>();
    for (const s of schedule.filter((x) => x.enabled)) {
      byDate.set(s.date, (byDate.get(s.date) || 0) + 1);
    }
    candidateFindings = Array.from(byDate.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([d, n]) => ({ label: d, detail: `${n} scheduled broadcast slot(s)` }));
    if (candidateFindings.length === 0) {
      candidateFindings.push({
        label: 'Weekly Schedule',
        detail: 'No manual PKT schedule slots configured yet. Ask "Create today\'s schedule" to generate a verified 24/7 plan.',
      });
    }
  }

  recordLiveAgentExternalEvent('command', 'ok', `Owner command: "${command.slice(0, 80)}"`);

  // Respect Gemini circuit breaker / cooldown (Priority 9)
  if (Date.now() < geminiCooldownUntilMs) {
    const rem = Math.ceil((geminiCooldownUntilMs - Date.now()) / 1000);
    return {
      ok: false,
      agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
      modelUsed: AGENT_MODEL,
      pktNow: getPktNowLabel(),
      reply: `Gemini AI director is temporarily cooling down after a rate limit/error (${rem}s remaining). The continuous backend scheduler and monitoring worker remain active.`,
      reasoning: 'Circuit breaker active to protect API quotas.',
      monitoringSnapshot,
      proposedAction: candidateAction,
      findings: candidateFindings,
      error: `AI agent rate-limit cooldown (${rem}s remaining).`,
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      ok: false,
      agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
      modelUsed: AGENT_MODEL,
      pktNow: getPktNowLabel(),
      reply: 'Gemini API key is not configured on the server environment. The continuous backend worker still runs independently.',
      reasoning: 'No API key found; real backend monitoring snapshot returned.',
      monitoringSnapshot,
      proposedAction: candidateAction,
      findings: candidateFindings,
      error: 'GEMINI_API_KEY is not configured.',
    };
  }

  const contextSummary = {
    pktNow: getPktNowLabel(),
    todayPkt,
    tomorrowPkt,
    liveState: monitoringSnapshot,
    workerState: getLiveAgentFullStatus().status,
    catalogStats: {
      dramas: store.content.filter((c) => c.type === 'drama').length,
      movies: store.content.filter((c) => c.type === 'movie').length,
      osts: store.content.filter((c) => c.type === 'ost').length,
      episodes: store.episodes.length,
    },
    onAirSample: onAirDramas.slice(0, 10).map((d) => d.title),
    missedEpisodesSample: missedReport.slice(0, 6),
    recentPlaybackErrorsSample: recentErrors.slice(0, 5).map((e) => ({ drama: e.dramaTitle, ep: e.episodeNumber, msg: e.errorMessage })),
    proposedActionReady: candidateAction ? { summary: candidateAction.summary, slotCount: candidateAction.previewSlots?.length || 0 } : null,
  };

  try {
    geminiTotalCalls += 1;
    const routed = await runRoutedAiTask({
      taskKind: 'owner_command',
      systemInstruction:
        'You are the DASTAAN M+ LIVE CONTROL AGENT, an owner-only AI Broadcast Director for a Pakistani OTT platform. ' +
        'Be concise, honest, operational, and strictly grounded in the provided backend context. Never invent drama titles, episodes, view counts, or URLs. ' +
        'Explain why scheduling decisions were made and note that any proposed schedule action requires Owner confirmation before applying.',
      input: `Owner command: "${command}"\n\nLive backend context (PKT = UTC+5):\n${JSON.stringify(contextSummary)}`,
      timeoutMs: 14_000,
      jsonSchema: {
        type: 'object',
        properties: {
          reply: { type: 'string' },
          reasoning: { type: 'string' },
        },
        required: ['reply', 'reasoning'],
      },
    });

    if (!routed.ok) {
      throw new Error(routed.error || 'All configured AI providers failed or are rate-limited.');
    }

    geminiConsecutiveErrors = 0;
    geminiLastError = null;

    const rawText = routed.text.trim();
    let parsed: { reply?: string; reasoning?: string } = {};
    try {
      parsed = JSON.parse(rawText) as { reply?: string; reasoning?: string };
    } catch {
      parsed = { reply: rawText || 'Command analyzed against live broadcast state.', reasoning: 'Response returned as plain text.' };
    }

    return {
      ok: true,
      agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
      modelUsed: `${routed.providerUsed}/${routed.modelUsed}${routed.failoverUsed ? ' (failover)' : ''}`,
      pktNow: getPktNowLabel(),
      reply: parsed.reply || 'Broadcast command processed.',
      reasoning: parsed.reasoning || 'Decision derived from live DASTAAN M+ catalog and PKT schedule state.',
      monitoringSnapshot,
      proposedAction: candidateAction,
      findings: candidateFindings,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    geminiConsecutiveErrors += 1;
    geminiLastError = msg;
    const is429 = /429|RESOURCE_EXHAUSTED|quota|rate/i.test(msg);
    if (is429) {
      geminiRateLimitHits += 1;
      geminiCooldownUntilMs = Date.now() + 60_000;
    } else if (geminiConsecutiveErrors >= 3) {
      geminiCooldownUntilMs = Date.now() + 30_000;
    }
    recordLiveAgentExternalEvent('command', 'warning', `Gemini call failed: ${msg}`);
    return {
      ok: false,
      agentName: 'DASTAAN M+ LIVE CONTROL AGENT',
      modelUsed: AGENT_MODEL,
      pktNow: getPktNowLabel(),
      reply: is429
        ? 'Gemini quota limit reached (HTTP 429). The continuous backend LIVE scheduler and worker keep running uninterrupted.'
        : `Gemini API call failed: ${msg}. Live scheduler continues operating safely.`,
      reasoning: 'Upstream AI API error propagated transparently; no simulated response generated.',
      monitoringSnapshot,
      proposedAction: candidateAction,
      findings: candidateFindings,
      error: msg,
    };
  }
}

export function applyConfirmedAgentAction(
  store: AppStoreData,
  action: LiveControlProposedAction
): { appliedCount: number; message: string } {
  const cfg = getOrInitLiveBroadcast(store);
  const nowIso = new Date().toISOString();
  if (!action.previewSlots || action.previewSlots.length === 0) {
    return { appliedCount: 0, message: 'No verified schedule slots to apply.' };
  }

  const replaceDate = Boolean(action.payload?.replaceDate);
  const targetDate = typeof action.payload?.date === 'string' ? action.payload.date : action.previewSlots[0].date;

  if (replaceDate) {
    cfg.schedule = (cfg.schedule || []).filter((s) => s.date !== targetDate);
  } else {
    cfg.schedule = cfg.schedule || [];
  }

  const existingKeys = new Set(cfg.schedule.map((s) => `${s.date}|${s.startTime}|${s.episodeId}`));
  let appliedCount = 0;

  for (let i = 0; i < action.previewSlots.length; i++) {
    const slot = action.previewSlots[i];
    const key = `${slot.date}|${slot.startTime}|${slot.episodeId}`;
    if (existingKeys.has(key)) continue;
    const item: LiveBroadcastScheduleItem = {
      id: `lsch_${crypto.randomBytes(6).toString('hex')}`,
      contentId: slot.contentId,
      dramaTitle: slot.dramaTitle,
      episodeId: slot.episodeId,
      episodeNumber: slot.episodeNumber,
      episodeTitle: slot.episodeTitle,
      date: slot.date,
      startTime: slot.startTime,
      durationMinutes: slot.durationMinutes,
      sortOrder: i + 1,
      enabled: true,
      notes: `DASTAAN M+ LIVE CONTROL AGENT: ${slot.reason}`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    cfg.schedule.push(item);
    existingKeys.add(key);
    appliedCount += 1;
  }

  cfg.updatedAt = nowIso;
  return {
    appliedCount,
    message: `Applied ${appliedCount} verified PKT broadcast slot(s) to DASTAAN M+ LIVE schedule.`,
  };
}
