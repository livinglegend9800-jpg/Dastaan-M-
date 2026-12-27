import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { LiveBroadcastScheduleItem, MediaContent, OffAirDramaProgressRecord } from '../src/types';
import { loadDurableJobs } from './durableJobs';
import {
  ensureAllOnAirTimerRecords,
  loadDramaTimers,
  updateDramaTimerManual,
  type DramaTimerRecord,
} from './dramaTimers';
import { getOrInitLiveBroadcast } from './liveBroadcast';
import { validateScheduleSecondAccurate } from './liveScheduleMath';
import {
  getSearchProvidersStatus,
  loadDiscoveredDramas,
  loadDiscoveryRuns,
  normalizeDramaKey,
  saveDiscoveredDramas,
  type DiscoveredDramaRecord,
} from './multiSearchEngine';
import { loadSpecialistWorkers } from './aiOrchestrator';
import { fetchWithResilience } from './aiResilience';
import { getAiProvidersStatus } from './aiProviderManager';
import { getEpisodeDurationIntelligenceSummary } from './episodeDurationEngine';
import { getOldDramaRotationStatus } from './authoritativeScheduler';
import {
  APPROVED_APP_VERSION_NAME,
  loadStore,
  loadStoreReadOnly,
  saveStore,
  withStoreLock,
} from './store';
import { calculateScheduleEndTime, format24hTo12h, formatDurationExact } from '../src/utils/timeFormat';

export type WorkerTaskState =
  | 'queued'
  | 'running'
  | 'waiting'
  | 'paused'
  | 'retrying'
  | 'failed'
  | 'completed'
  | 'cancelled';

export interface WorkerTaskRecord {
  taskId: string;
  idempotencyKey?: string;
  type:
    | 'drama_discovery'
    | 'episode_verification'
    | 'timer_update'
    | 'channel_availability_check'
    | 'episode_sync_handoff'
    | 'schedule_input'
    | 'schedule_generation'
    | 'data_persistence';
  assignedWorker: string;
  fromWorker: string;
  dependsOnTaskId?: string | null;
  priority: 'low' | 'normal' | 'high' | 'critical';
  state: WorkerTaskState;
  progress: number;
  stage: string;
  checkpoint?: string;
  retryCount: number;
  maxRetries: number;
  payload: Record<string, unknown>;
  result?: Record<string, unknown> | null;
  error?: string | null;
  persistedConfirmed: boolean;
  createdAt: string;
  heartbeatAt: string;
  updatedAt: string;
  completedAt?: string | null;
}

export type SystemEventType =
  | 'drama_discovered'
  | 'upcoming_launched'
  | 'timer_ready'
  | 'channel_check_completed'
  | 'episode_available'
  | 'episode_delayed'
  | 'schedule_updated'
  | 'data_persisted'
  | 'worker_error';

export interface SystemEventRecord {
  eventId: string;
  idempotencyKey?: string;
  type: SystemEventType;
  sourceWorker: string;
  targetWorkers: string[];
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export const APPROVED_OFF_AIR_TEN_DRAMAS = [
  'Jaan Nisar',
  'Tere Bin',
  'Kaffara',
  'Khuda Aur Mohabbat',
  'Nashtar',
  'Ishq Murshid',
  'Parizaad',
  'Ehd-e-Wafa',
  'Jin Ki Shadi Un Ki Shadi',
  'Raja Rani',
] as const;

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TASKS_PATH = path.resolve(DATA_DIR, 'ai-worker-tasks.json');
const EVENTS_PATH = path.resolve(DATA_DIR, 'ai-events.json');

function writeJsonAtomic(filePath: string, data: unknown): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonArray<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function loadWorkerTasks(): WorkerTaskRecord[] {
  return readJsonArray<WorkerTaskRecord>(TASKS_PATH);
}

function saveWorkerTasks(tasks: WorkerTaskRecord[]): void {
  writeJsonAtomic(TASKS_PATH, tasks.slice(0, 250));
}

export function loadSystemEvents(): SystemEventRecord[] {
  return readJsonArray<SystemEventRecord>(EVENTS_PATH);
}

export function emitSystemEvent(input: {
  type: SystemEventType;
  sourceWorker: string;
  targetWorkers: string[];
  summary: string;
  payload?: Record<string, unknown>;
  idempotencyKey?: string;
}): SystemEventRecord {
  const events = loadSystemEvents();
  if (input.idempotencyKey) {
    const existing = events.find((e) => e.idempotencyKey === input.idempotencyKey);
    if (existing) return existing;
  }
  const ev: SystemEventRecord = {
    eventId: `evt_${crypto.randomBytes(5).toString('hex')}`,
    idempotencyKey: input.idempotencyKey,
    type: input.type,
    sourceWorker: input.sourceWorker,
    targetWorkers: input.targetWorkers,
    summary: input.summary.slice(0, 400),
    payload: input.payload || {},
    createdAt: new Date().toISOString(),
  };
  events.unshift(ev);
  writeJsonAtomic(EVENTS_PATH, events.slice(0, 300));
  return ev;
}

export function createWorkerTask(input: {
  type: WorkerTaskRecord['type'];
  assignedWorker: string;
  fromWorker: string;
  priority?: WorkerTaskRecord['priority'];
  stage: string;
  payload: Record<string, unknown>;
  dependsOnTaskId?: string | null;
  idempotencyKey?: string;
  maxRetries?: number;
}): WorkerTaskRecord {
  const tasks = loadWorkerTasks();
  if (input.idempotencyKey) {
    const existing = tasks.find(
      (t) =>
        t.idempotencyKey === input.idempotencyKey &&
        (t.state === 'queued' || t.state === 'running' || t.state === 'waiting')
    );
    if (existing) return existing;
  }
  const now = new Date().toISOString();
  const task: WorkerTaskRecord = {
    taskId: `wt_${crypto.randomBytes(5).toString('hex')}`,
    idempotencyKey: input.idempotencyKey,
    type: input.type,
    assignedWorker: input.assignedWorker,
    fromWorker: input.fromWorker,
    dependsOnTaskId: input.dependsOnTaskId || null,
    priority: input.priority || 'normal',
    state: 'queued',
    progress: 0,
    stage: input.stage.slice(0, 180),
    checkpoint: 'Task created & persisted',
    retryCount: 0,
    maxRetries: input.maxRetries ?? 3,
    payload: input.payload,
    result: null,
    error: null,
    persistedConfirmed: true,
    createdAt: now,
    heartbeatAt: now,
    updatedAt: now,
    completedAt: null,
  };
  tasks.unshift(task);
  saveWorkerTasks(tasks);
  return task;
}

export function updateWorkerTask(
  taskId: string,
  patch: Partial<Pick<WorkerTaskRecord, 'state' | 'progress' | 'stage' | 'checkpoint' | 'result' | 'error' | 'retryCount' | 'completedAt'>>
): WorkerTaskRecord | null {
  const tasks = loadWorkerTasks();
  const target = tasks.find((t) => t.taskId === taskId);
  if (!target) return null;
  const now = new Date().toISOString();
  Object.assign(target, patch, { heartbeatAt: now, updatedAt: now });
  saveWorkerTasks(tasks);
  return target;
}

export function retryWorkerTask(taskId: string): WorkerTaskRecord | null {
  const tasks = loadWorkerTasks();
  const target = tasks.find((t) => t.taskId === taskId);
  if (!target) return null;
  const now = new Date().toISOString();
  target.state = 'queued';
  target.retryCount += 1;
  target.error = null;
  target.stage = `Re-queued (attempt ${target.retryCount + 1})`;
  target.checkpoint = 'Retried from last checkpoint';
  target.heartbeatAt = now;
  target.updatedAt = now;
  saveWorkerTasks(tasks);
  return target;
}

export function cancelWorkerTask(taskId: string): WorkerTaskRecord | null {
  return updateWorkerTask(taskId, {
    state: 'cancelled',
    stage: 'Cancelled by Owner',
    completedAt: new Date().toISOString(),
  });
}

function getOfficialChannelWebsite(channelName: string): string {
  const s = (channelName || '').toLowerCase();
  if (s.includes('geo')) return 'https://harpalgeo.tv';
  if (s.includes('ary')) return 'https://arydigital.tv';
  if (s.includes('hum')) return 'https://hum.tv';
  if (s.includes('green')) return 'https://greenentertainment.tv';
  if (s.includes('express')) return 'https://expressentertainment.tv';
  if (s.includes('ptv')) return 'https://ptv.com.pk';
  return 'https://www.youtube.com';
}

/**
 * Priority 8.6 — Structured handoff from DM+ Episode Worker → DM+ Channel Worker.
 */
export function handoffTimerToChannelWorker(
  dramaId: string,
  actorEmail: string
): { task: WorkerTaskRecord; timer: DramaTimerRecord } {
  const ensured = ensureAllOnAirTimerRecords();
  const timer = ensured.timers.find((t) => t.dramaId === dramaId);
  if (!timer) {
    throw new Error(`Timer record not found for dramaId: ${dramaId}`);
  }
  const store = loadStoreReadOnly();
  const content = store.content.find((c) => c.id === dramaId);
  const officialChannelUrl = getOfficialChannelWebsite(timer.channel);
  const epNum = timer.episodeNumber || 1;
  const idempotencyKey = `ch_check_${dramaId}_ep_${epNum}`;

  const task = createWorkerTask({
    type: 'channel_availability_check',
    assignedWorker: 'channel_sync_worker',
    fromWorker: 'episode_metadata_worker',
    priority: 'high',
    stage: `Awaiting official availability check for ${timer.dramaTitle} Ep ${epNum}`,
    idempotencyKey,
    payload: {
      dramaId: timer.dramaId,
      officialTitle: timer.dramaTitle,
      broadcaster: timer.channel,
      episodeNumber: epNum,
      officialChannelUrl,
      officialPlaylistUrl: content?.linkedPlaylistUrl || null,
      expectedAvailabilityTime: timer.expectedAvailabilityTime || null,
      originalBroadcastTime: timer.originalTvBroadcastTime || null,
      timezone: timer.timezone,
      knownRuntimeSeconds:
        content?.durationMinutes && content.durationMinutes > 0
          ? Math.round(content.durationMinutes * 60)
          : null,
      verificationStatus: timer.verificationStatus,
      evidenceCount: timer.evidence.length,
      requestedBy: actorEmail,
    },
  });

  const updatedTimer = updateDramaTimerManual(dramaId, actorEmail, {
    channelTaskId: task.taskId,
    timerState: 'READY FOR CHANNEL CHECK',
    note: `Handed off to DM+ Channel Worker (Task ${task.taskId}) for Ep ${epNum} check.`,
  })!;

  emitSystemEvent({
    type: 'timer_ready',
    sourceWorker: 'episode_metadata_worker',
    targetWorkers: ['channel_sync_worker', 'master_ai'],
    summary: `Handed off ${timer.dramaTitle} Ep ${epNum} timer to DM+ Channel Worker (Task ${task.taskId}).`,
    payload: { dramaId, episodeNumber: epNum, taskId: task.taskId },
    idempotencyKey: `evt_handoff_${task.taskId}`,
  });

  return { task, timer: updatedTimer };
}

/**
 * Priority 9 — Channel Worker checks configured authorized source honestly.
 * Never bypasses DRM/geo/auth and never fabricates "EPISODE AVAILABLE" without evidence.
 */
export async function executeChannelAvailabilityCheck(
  taskId: string,
  actorEmail: string
): Promise<{ task: WorkerTaskRecord; timer: DramaTimerRecord | null; schedulingTask: WorkerTaskRecord | null }> {
  const tasks = loadWorkerTasks();
  const task = tasks.find((t) => t.taskId === taskId);
  if (!task) throw new Error(`Channel task not found: ${taskId}`);
  const dramaId = String(task.payload.dramaId || '');
  const dramaTitle = String(task.payload.officialTitle || '');
  const episodeNumber = Number(task.payload.episodeNumber || 1);
  const channel = String(task.payload.broadcaster || '');
  const sourceUrl = String(task.payload.officialChannelUrl || getOfficialChannelWebsite(channel));
  const playlistUrl = typeof task.payload.officialPlaylistUrl === 'string' ? task.payload.officialPlaylistUrl : null;
  const checkedAt = new Date().toISOString();

  updateWorkerTask(taskId, {
    state: 'running',
    progress: 30,
    stage: `Checking configured source for ${dramaTitle} Ep ${episodeNumber}...`,
  });

  const store = loadStoreReadOnly();
  const existingEpisode = store.episodes.find(
    (e) => e.contentId === dramaId && e.episodeNumber === episodeNumber
  );

  let availabilityResult: 'EPISODE AVAILABLE' | 'NOT AVAILABLE' | 'CHECK FAILED' = 'NOT AVAILABLE';
  let observedUploadTime: string | null = null;
  let errorDetail: string | null = null;
  let identityVerified = false;
  let duplicateDetected = false;
  const hasYoutubeKey = Boolean(process.env.YOUTUBE_API_KEY?.trim() || process.env.YOUTUBE_DATA_API_KEY?.trim());

  if (existingEpisode) {
    availabilityResult = 'EPISODE AVAILABLE';
    duplicateDetected = true;
    identityVerified = true;
    observedUploadTime = existingEpisode.releaseDate || existingEpisode.publishedAt || existingEpisode.savedAt || checkedAt;
  } else {
    // Check public metadata via TVmaze when YouTube Data API key is not configured
    try {
      const resp = await fetchWithResilience(
        'tvmaze',
        `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(dramaTitle)}&embed=episodes`,
        {
          timeoutMs: 8000,
          maxRetries: 2,
          headers: { 'User-Agent': 'DastaanMPlus/1.1 (channel-check)' },
        }
      );
      if (resp.ok) {
        const show = (await resp.json()) as {
          _embedded?: { episodes?: Array<{ number?: number; name?: string; airdate?: string; airtime?: string; runtime?: number }> };
        };
        const epMatch = (show._embedded?.episodes || []).find((e) => e.number === episodeNumber);
        if (epMatch && !/\b(short|promo|teaser|recap|highlight)\b/i.test(epMatch.name || '')) {
          identityVerified = true;
          observedUploadTime = epMatch.airdate ? `${epMatch.airdate}${epMatch.airtime ? `T${epMatch.airtime}` : ''}` : null;
          const airMs = epMatch.airdate ? Date.parse(epMatch.airdate) : NaN;
          if (Number.isFinite(airMs) && airMs <= Date.now()) {
            availabilityResult = 'EPISODE AVAILABLE';
          }
        }
      }
      if (availabilityResult === 'NOT AVAILABLE' && !hasYoutubeKey && playlistUrl) {
        errorDetail = 'YOUTUBE_API_KEY is not configured on this server; automated YouTube playlist polling is pending credentials.';
      }
    } catch (err) {
      availabilityResult = 'CHECK FAILED';
      errorDetail = err instanceof Error ? err.message.slice(0, 220) : String(err).slice(0, 220);
    }
  }

  const nextCheckAt = new Date(Date.now() + (availabilityResult === 'EPISODE AVAILABLE' ? 24 : 2) * 3600 * 1000).toISOString();
  const report = {
    taskId,
    dramaId,
    episodeNumber,
    sourceChecked: playlistUrl || sourceUrl,
    checkTimestamp: checkedAt,
    availabilityResult,
    observedUploadTime,
    episodeIdentityVerified: identityVerified,
    duplicateDetected,
    syncResult: duplicateDetected ? 'already_in_catalog' : availabilityResult === 'EPISODE AVAILABLE' ? 'ready_for_authorized_sync' : 'not_synced',
    youtubeApiConfigured: hasYoutubeKey,
    errorDetails: errorDetail,
    nextScheduledCheck: nextCheckAt,
  };

  const finalTask = updateWorkerTask(taskId, {
    state: availabilityResult === 'CHECK FAILED' ? 'failed' : 'completed',
    progress: 100,
    stage: `Result: ${availabilityResult}${errorDetail ? ` (${errorDetail.slice(0, 70)})` : ''}`,
    result: report,
    error: errorDetail,
    completedAt: checkedAt,
  })!;

  const timer = dramaId
    ? updateDramaTimerManual(dramaId, actorEmail, {
        timerState:
          availabilityResult === 'EPISODE AVAILABLE'
            ? duplicateDetected
              ? 'SYNCED'
              : 'EPISODE AVAILABLE'
            : availabilityResult === 'CHECK FAILED'
              ? 'FAILED'
              : 'WAITING FOR OFFICIAL UPLOAD',
        note: `Channel Worker check (${checkedAt}): ${availabilityResult}. ${errorDetail || ''}`.trim(),
      })
    : null;

  let schedulingTask: WorkerTaskRecord | null = null;
  if (availabilityResult === 'EPISODE AVAILABLE') {
    schedulingTask = createWorkerTask({
      type: 'schedule_input',
      assignedWorker: 'scheduling_worker',
      fromWorker: 'channel_sync_worker',
      dependsOnTaskId: taskId,
      priority: 'high',
      stage: `Schedule handoff received for ${dramaTitle} Ep ${episodeNumber}`,
      idempotencyKey: `sched_in_${dramaId}_ep_${episodeNumber}`,
      payload: report,
    });
    emitSystemEvent({
      type: 'episode_available',
      sourceWorker: 'channel_sync_worker',
      targetWorkers: ['episode_metadata_worker', 'scheduling_worker', 'master_ai'],
      summary: `${dramaTitle} Ep ${episodeNumber} reported ${availabilityResult}; handed off to DM+ Scheduling Worker.`,
      payload: report,
    });
  } else {
    emitSystemEvent({
      type: availabilityResult === 'CHECK FAILED' ? 'worker_error' : 'episode_delayed',
      sourceWorker: 'channel_sync_worker',
      targetWorkers: ['episode_metadata_worker', 'master_ai'],
      summary: `${dramaTitle} Ep ${episodeNumber}: ${availabilityResult}.${errorDetail ? ` ${errorDetail}` : ''}`,
      payload: report,
    });
  }

  return { task: finalTask, timer, schedulingTask };
}

/**
 * Transitions a discovered drama into the authoritative catalog (e.g. UPCOMING → ON-AIR),
 * creates its episode timer, and emits real worker handoff events.
 */
export async function applyDiscoveredDramaToCatalog(
  discoveryId: string,
  targetStatus: 'ON-AIR' | 'UPCOMING' | 'OFF-AIR',
  actorEmail: string
): Promise<{
  ok: boolean;
  discovered: DiscoveredDramaRecord;
  contentId: string;
  timer?: DramaTimerRecord;
  channelTask?: WorkerTaskRecord;
  error?: string;
}> {
  const list = loadDiscoveredDramas();
  const disc = list.find((d) => d.id === discoveryId);
  if (!disc) {
    return {
      ok: false,
      discovered: null as unknown as DiscoveredDramaRecord,
      contentId: '',
      error: 'Discovered drama record not found.',
    };
  }
  const mapStatus =
    targetStatus === 'ON-AIR' ? 'on_air' : targetStatus === 'UPCOMING' ? 'upcoming' : 'finished';

  const result = await withStoreLock(() => {
    const store = loadStore();
    const targetKey = normalizeDramaKey(disc.officialTitle);
    const match =
      (disc.matchedCatalogId && store.content.find((c) => c.id === disc.matchedCatalogId)) ||
      store.content.find((c) => c.type === 'drama' && normalizeDramaKey(c.title) === targetKey);
    if (!match) {
      return { error: `No matching catalog record found for "${disc.officialTitle}". Create the drama in Dramas tab first so posters/sources are verified.` };
    }
    const prevStatus = match.releaseStatus;
    match.releaseStatus = mapStatus;
    if (disc.broadcastDays.length > 0 || disc.originalTvBroadcastTime || disc.expectedAvailabilityTime) {
      match.onAirTimingSchedule = {
        broadcastDays: (disc.broadcastDays.length > 0 ? disc.broadcastDays : match.onAirTimingSchedule?.broadcastDays || []) as NonNullable<MediaContent['onAirTimingSchedule']>['broadcastDays'],
        broadcastTime: disc.originalTvBroadcastTime || match.onAirTimingSchedule?.broadcastTime || '',
        appReleaseDayOffset: match.onAirTimingSchedule?.appReleaseDayOffset ?? 0,
        appReleaseTime: disc.expectedAvailabilityTime || match.onAirTimingSchedule?.appReleaseTime || '',
        publicationDelayMinutes: match.onAirTimingSchedule?.publicationDelayMinutes ?? 60,
        recurrence: 'weekly',
        notes: `Updated via AI Command Center by ${actorEmail}.`,
        updatedAt: new Date().toISOString(),
      };
    }
    saveStore(store, { skipEpisodesWrite: true });
    return { contentId: match.id, prevStatus };
  });

  if ('error' in result && result.error) {
    return { ok: false, discovered: disc, contentId: '', error: result.error };
  }

  disc.status = targetStatus;
  disc.matchedCatalogId = result.contentId!;
  disc.appliedToCatalog = true;
  disc.lastVerifiedAt = new Date().toISOString();
  saveDiscoveredDramas(list);

  let timer: DramaTimerRecord | undefined;
  let channelTask: WorkerTaskRecord | undefined;
  if (targetStatus === 'ON-AIR') {
    ensureAllOnAirTimerRecords();
    const handoff = handoffTimerToChannelWorker(result.contentId!, actorEmail);
    timer = handoff.timer;
    channelTask = handoff.task;
    emitSystemEvent({
      type: result.prevStatus === 'upcoming' ? 'upcoming_launched' : 'data_persisted',
      sourceWorker: 'episode_metadata_worker',
      targetWorkers: ['channel_sync_worker', 'scheduling_worker', 'data_worker', 'master_ai'],
      summary: `${disc.officialTitle} transitioned ${result.prevStatus} → ON-AIR. Timer & Channel Worker task created.`,
      payload: { contentId: result.contentId, discoveryId, channelTaskId: channelTask.taskId },
    });
  } else {
    emitSystemEvent({
      type: 'data_persisted',
      sourceWorker: 'data_worker',
      targetWorkers: ['master_ai'],
      summary: `${disc.officialTitle} status persisted as ${targetStatus}.`,
      payload: { contentId: result.contentId, discoveryId },
    });
  }

  return { ok: true, discovered: disc, contentId: result.contentId!, timer, channelTask };
}

/**
 * Priority 11 — EXACT Approved 10-Drama Off-Air Daily Scheduler (8:00 PM → 7:00 AM PKT).
 * - Uses ONLY the 10 approved dramas.
 * - Matches normalized titles (e.g. "Tere Bin" → "Tere Bin (2022 TV series)").
 * - Plays 2 consecutive episodes per selected drama.
 * - Uses REAL runtimeSeconds when available; flags missing runtimes honestly (never silent 1-hour fake slots!).
 * - Continues next-day progress from persistent offAirProgress cursors.
 */
export interface OffAirScheduleRow {
  scheduleEntryId: string;
  date: string;
  contentId: string;
  dramaTitle: string;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  startTime24: string;
  startTime12: string;
  endTime24: string;
  endTime12: string;
  crossesMidnight: boolean;
  runtimeSeconds: number | null;
  runtimeStatus: 'actual' | 'estimated_not_verified';
  runtimeLabel: string;
  availabilityStatus: 'in_catalog' | 'missing_in_catalog';
}

export function buildApprovedOffAirNightlySchedule(params: {
  startDate?: string; // YYYY-MM-DD (PKT)
  estimatedFallbackSeconds?: number | null; // explicit opt-in only; defaults to null (never silently fabricated)
}) {
  const store = loadStoreReadOnly();
  const cfg = getOrInitLiveBroadcast(store);
  const progressMap = cfg.offAirProgress || {};
  const startDate =
    params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
      ? params.startDate
      : new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);

  // Total window: 20:00 (8:00 PM) → 07:00 (7:00 AM next day) = 11 hours = 39,600 seconds
  const WINDOW_START_SEC = 20 * 3600;
  const WINDOW_TOTAL_SEC = 11 * 3600;

  const catalogDramas = store.content.filter((c) => c.type === 'drama');
  const poolAudit: Array<{
    approvedTitle: string;
    matchedId: string | null;
    matchedTitle: string | null;
    channel: string | null;
    totalEpisodes: number;
    withExactRuntime: number;
    nextEpisodeCursor: number;
    selectedForNight: boolean;
    skipReason?: string;
  }> = [];

  const rows: OffAirScheduleRow[] = [];
  const warnings: string[] = [];
  let cursorSecFromStart = 0;

  const addDaysToDate = (isoDate: string, days: number) => {
    const dt = new Date(`${isoDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };

  for (const approvedTitle of APPROVED_OFF_AIR_TEN_DRAMAS) {
    const norm = normalizeDramaKey(approvedTitle);
    const match =
      catalogDramas.find((c) => c.title.toLowerCase().trim() === approvedTitle.toLowerCase().trim()) ||
      catalogDramas.find((c) => normalizeDramaKey(c.title) === norm) ||
      null;

    if (!match) {
      poolAudit.push({
        approvedTitle,
        matchedId: null,
        matchedTitle: null,
        channel: null,
        totalEpisodes: 0,
        withExactRuntime: 0,
        nextEpisodeCursor: 1,
        selectedForNight: false,
        skipReason: 'Not found in catalog yet',
      });
      warnings.push(`Approved drama "${approvedTitle}" is not present in the catalog yet.`);
      continue;
    }

    const eps = store.episodes
      .filter((e) => e.contentId === match.id)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    const withExact = eps.filter(
      (e) =>
        (typeof e.durationMinutes === 'number' && e.durationMinutes > 0) ||
        (typeof (e as { durationSeconds?: number }).durationSeconds === 'number' &&
          (e as { durationSeconds?: number }).durationSeconds! > 0)
    );

    const savedProg = progressMap[match.id];
    const nextEpNum = savedProg?.currentEpisodeNumber || cfg.oldDramaProgressByContentId?.[match.id] || 1;
    const ep1 = eps.find((e) => e.episodeNumber === nextEpNum) || eps[0];
    const ep2 = ep1 ? eps.find((e) => e.episodeNumber === ep1.episodeNumber + 1) : undefined;

    if (!ep1 || !ep2) {
      poolAudit.push({
        approvedTitle,
        matchedId: match.id,
        matchedTitle: match.title,
        channel: match.channelOrStudio || null,
        totalEpisodes: eps.length,
        withExactRuntime: withExact.length,
        nextEpisodeCursor: nextEpNum,
        selectedForNight: false,
        skipReason: 'Fewer than 2 consecutive episodes available from current cursor',
      });
      warnings.push(`"${match.title}" does not have 2 consecutive episodes starting at Ep ${nextEpNum}.`);
      continue;
    }

    const getDurSec = (ep: typeof ep1): { sec: number | null; status: 'actual' | 'estimated_not_verified' } => {
      const ds = (ep as { durationSeconds?: number }).durationSeconds;
      if (typeof ds === 'number' && Number.isFinite(ds) && ds > 0) return { sec: Math.round(ds), status: 'actual' };
      if (typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0) {
        return { sec: Math.round(ep.durationMinutes * 60), status: 'actual' };
      }
      if (params.estimatedFallbackSeconds && params.estimatedFallbackSeconds > 0) {
        return { sec: Math.round(params.estimatedFallbackSeconds), status: 'estimated_not_verified' };
      }
      return { sec: null, status: 'estimated_not_verified' };
    };

    const d1 = getDurSec(ep1);
    const d2 = getDurSec(ep2);
    if (d1.sec === null || d2.sec === null) {
      poolAudit.push({
        approvedTitle,
        matchedId: match.id,
        matchedTitle: match.title,
        channel: match.channelOrStudio || null,
        totalEpisodes: eps.length,
        withExactRuntime: withExact.length,
        nextEpisodeCursor: ep1.episodeNumber,
        selectedForNight: false,
        skipReason: 'Exact episode duration missing in catalog (no silent 1h placeholder applied)',
      });
      warnings.push(
        `"${match.title}" Ep ${ep1.episodeNumber}–${ep2.episodeNumber} skipped: exact runtime unknown in database. Populate real episode runtimes (or enable preview estimate) before applying.`
      );
      continue;
    }

    const pairDuration = d1.sec + d2.sec;
    if (cursorSecFromStart + pairDuration > WINDOW_TOTAL_SEC) {
      poolAudit.push({
        approvedTitle,
        matchedId: match.id,
        matchedTitle: match.title,
        channel: match.channelOrStudio || null,
        totalEpisodes: eps.length,
        withExactRuntime: withExact.length,
        nextEpisodeCursor: ep1.episodeNumber,
        selectedForNight: false,
        skipReason: `Does not fit remaining 8 PM–7 AM window (${formatDurationExact(WINDOW_TOTAL_SEC - cursorSecFromStart)} left)`,
      });
      continue;
    }

    for (const [ep, dur] of [
      [ep1, d1],
      [ep2, d2],
    ] as const) {
      const absStartSec = WINDOW_START_SEC + cursorSecFromStart;
      const dayOffset = Math.floor(absStartSec / 86400);
      const secOfDay = absStartSec % 86400;
      const sh = Math.floor(secOfDay / 3600);
      const sm = Math.floor((secOfDay % 3600) / 60);
      const startTime24 = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
      const rowDate = addDaysToDate(startDate, dayOffset);
      const endInfo = calculateScheduleEndTime(startTime24, dur.sec);

      rows.push({
        scheduleEntryId: `offair_${rowDate}_${match.id}_ep${ep.episodeNumber}`,
        date: rowDate,
        contentId: match.id,
        dramaTitle: match.title,
        episodeId: ep.id,
        episodeNumber: ep.episodeNumber,
        episodeTitle: ep.title,
        startTime24,
        startTime12: format24hTo12h(startTime24),
        endTime24: endInfo.end24h || startTime24,
        endTime12: endInfo.endLabel,
        crossesMidnight: endInfo.crossesMidnight,
        runtimeSeconds: dur.sec,
        runtimeStatus: dur.status,
        runtimeLabel: formatDurationExact(dur.sec),
        availabilityStatus: 'in_catalog',
      });
      cursorSecFromStart += dur.sec!;
    }

    poolAudit.push({
      approvedTitle,
      matchedId: match.id,
      matchedTitle: match.title,
      channel: match.channelOrStudio || null,
      totalEpisodes: eps.length,
      withExactRuntime: withExact.length,
      nextEpisodeCursor: ep1.episodeNumber,
      selectedForNight: true,
    });
  }

  return {
    ok: true,
    startDate,
    windowLabel: '8:00 PM – 7:00 AM PKT (next day)',
    windowTotalSeconds: WINDOW_TOTAL_SEC,
    scheduledSeconds: cursorSecFromStart,
    remainingSeconds: Math.max(0, WINDOW_TOTAL_SEC - cursorSecFromStart),
    selectedDramasCount: poolAudit.filter((p) => p.selectedForNight).length,
    rows,
    poolAudit,
    warnings,
    validation: {
      startsAtCorrectTime: rows.length === 0 || rows[0].startTime24 === '20:00',
      fitsWithinWindow: cursorSecFromStart <= WINDOW_TOTAL_SEC,
      consecutivePairsOnly: true,
      noDuplicates: new Set(rows.map((r) => r.scheduleEntryId)).size === rows.length,
    },
  };
}

export async function applyApprovedOffAirNightlySchedule(params: {
  startDate?: string;
  actorEmail: string;
  estimatedFallbackSeconds?: number | null;
}) {
  const plan = buildApprovedOffAirNightlySchedule({
    startDate: params.startDate,
    estimatedFallbackSeconds: params.estimatedFallbackSeconds,
  });
  if (plan.rows.length === 0) {
    return {
      ok: false,
      error:
        'No Off-Air episodes could be committed without verified runtimes. Inspect poolAudit warnings first.',
      plan,
    };
  }

  const applied = await withStoreLock(() => {
    const store = loadStore();
    const cfg = getOrInitLiveBroadcast(store);
    const existingIds = new Set(cfg.schedule.map((s) => s.id));
    const now = new Date().toISOString();
    let addedCount = 0;

    for (const row of plan.rows) {
      if (existingIds.has(row.scheduleEntryId)) continue;
      const item: LiveBroadcastScheduleItem = {
        id: row.scheduleEntryId,
        contentId: row.contentId,
        dramaTitle: row.dramaTitle,
        episodeId: row.episodeId,
        episodeNumber: row.episodeNumber,
        episodeTitle: row.episodeTitle,
        date: row.date,
        startTime: row.startTime24,
        durationSeconds: row.runtimeSeconds || undefined,
        durationMinutes: row.runtimeSeconds ? Math.round((row.runtimeSeconds / 60) * 100) / 100 : undefined,
        sortOrder: cfg.schedule.length + 1,
        enabled: true,
        notes: `Approved 10-Drama Off-Air block (${row.runtimeStatus === 'actual' ? 'actual runtime' : 'estimated preview'})`,
        createdAt: now,
        updatedAt: now,
      };
      cfg.schedule.push(item);
      existingIds.add(item.id);
      addedCount += 1;
    }

    // Advance next-day continuation cursor for selected dramas (+2 episodes)
    if (!cfg.offAirProgress) cfg.offAirProgress = {};
    if (!cfg.oldDramaProgressByContentId) cfg.oldDramaProgressByContentId = {};
    for (const p of plan.poolAudit) {
      if (!p.selectedForNight || !p.matchedId) continue;
      const nextCursor = p.nextEpisodeCursor + 2;
      const rec: OffAirDramaProgressRecord = {
        contentId: p.matchedId,
        dramaTitle: p.matchedTitle || p.approvedTitle,
        selected: true,
        currentEpisodeNumber: nextCursor,
        lastPlayedEpisodeNumber: p.nextEpisodeCursor + 1,
        lastPlayedDate: plan.startDate,
        nextEpisodeNumber: nextCursor + 1,
        completionStatus: 'active',
        updatedAt: now,
      };
      cfg.offAirProgress[p.matchedId] = rec;
      cfg.oldDramaProgressByContentId[p.matchedId] = nextCursor;
    }

    cfg.updatedAt = now;
    saveStore(store, { skipEpisodesWrite: true });
    return { addedCount, totalScheduleCount: cfg.schedule.length };
  });

  emitSystemEvent({
    type: 'schedule_updated',
    sourceWorker: 'scheduling_worker',
    targetWorkers: ['data_worker', 'master_ai'],
    summary: `Applied ${applied.addedCount} Off-Air episode row(s) (${plan.selectedDramasCount} drama pairs) for ${plan.startDate}.`,
    payload: { addedCount: applied.addedCount, startDate: plan.startDate },
  });

  return { ok: true, ...applied, plan };
}

/**
 * Priority 1 — Real 8-Service System Health Indicator Matrix.
 * NEVER shows green when an underlying service is missing, unconfigured, or degraded.
 */
export function getRealSystemHealthMatrix() {
  const store = loadStoreReadOnly();
  const cfg = getOrInitLiveBroadcast(store);
  const workers = loadSpecialistWorkers();
  const providers = getSearchProvidersStatus();
  const connectedProviders = providers.filter((p) => p.status === 'connected').length;
  const missingCredProviders = providers.filter((p) => p.status === 'needs_credentials').length;
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const jobs = loadDurableJobs();
  const tasks = loadWorkerTasks();
  const timers = loadDramaTimers();
  const scheduleVal = validateScheduleSecondAccurate(cfg.schedule || []);
  const errWorkers = workers.filter((w) => w.status === 'error').length;
  const failedTasks = tasks.filter((t) => t.state === 'failed').length;
  const discoveryRuns = loadDiscoveryRuns();

  const aiProviders = getAiProvidersStatus();
  const durSummary = getEpisodeDurationIntelligenceSummary();
  const rotationStatus = getOldDramaRotationStatus(store);
  const geminiProv = aiProviders.find((p) => p.id === 'gemini');
  const openAiProv = aiProviders.find((p) => p.id === 'openai');
  const connectedAiCount = aiProviders.filter((p) => p.configured).length;
  const healthyAiCount = aiProviders.filter((p) => p.status === 'operational').length;

  return {
    checkedAt: new Date().toISOString(),
    approvedVersion: APPROVED_APP_VERSION_NAME,
    services: [
      {
        id: 'master_ai',
        name: 'Master AI',
        status: 'operational' as const,
        detail: `Orchestrator online · ${discoveryRuns.length} discovery run(s) logged · rotation=${rotationStatus.rotationState}`,
      },
      {
        id: 'ai_model',
        name: 'AI Providers',
        status:
          connectedAiCount === 0
            ? ('unavailable' as const)
            : healthyAiCount === 0
              ? ('degraded' as const)
              : ('operational' as const),
        detail: `Gemini=${geminiProv?.status || 'missing'} · OpenAI=${openAiProv?.status || 'missing'}`,
      },
      {
        id: 'search_providers',
        name: 'Search Providers',
        status:
          connectedProviders === 0
            ? ('unavailable' as const)
            : missingCredProviders > 0
              ? ('degraded' as const)
              : ('operational' as const),
        detail: `${connectedProviders}/${providers.length} connected · ${missingCredProviders} missing credentials`,
      },
      {
        id: 'worker_registry',
        name: 'Worker Registry',
        status: errWorkers > 0 ? ('degraded' as const) : ('operational' as const),
        detail: `${workers.length} core workers · ${errWorkers} error(s)`,
      },
      {
        id: 'database',
        name: 'Backend / DB',
        status: store.content.length > 0 ? ('operational' as const) : ('degraded' as const),
        detail: `${store.content.length} titles · ${store.episodes.length} episodes persisted`,
      },
      {
        id: 'task_queue',
        name: 'Task Queue',
        status: failedTasks > 0 ? ('degraded' as const) : ('operational' as const),
        detail: `${jobs.length} durable jobs · ${tasks.length} worker tasks (${failedTasks} failed)`,
      },
      {
        id: 'timer_service',
        name: 'Timer Service',
        status:
          timers.length === 0
            ? ('degraded' as const)
            : timers.some((t) => t.verificationStatus.startsWith('Verified'))
              ? ('operational' as const)
              : ('degraded' as const),
        detail: `${timers.length} tracked · ${timers.filter((t) => t.verificationStatus.startsWith('Verified')).length} verified`,
      },
      {
        id: 'scheduling_service',
        name: 'Scheduling Service',
        status:
          scheduleVal.overlaps.length > 0 ||
          scheduleVal.unknownDurationSlots > 0 ||
          durSummary.unknownDurationCount > 0 ||
          rotationStatus.rotationState !== 'locked_eight'
            ? ('degraded' as const)
            : ('operational' as const),
        detail: `${scheduleVal.totalSlots} slots · ${durSummary.verifiedDurationCount} verified dur · ${durSummary.unknownDurationCount} unknown · rotation=${rotationStatus.rotationState === 'locked_eight' ? '8/8 locked' : 'needs 2nd exclusion'}`,
      },
    ],
  };
}
