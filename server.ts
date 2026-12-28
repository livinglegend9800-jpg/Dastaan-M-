import 'dotenv/config';
import { execFile } from 'child_process';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { isSmtpConfigured, sendVerificationEmail, verifySmtpConnection } from './server/email';
import { buildPersonalizedHomeOrder } from './server/personalization';
import {
  copyUrlToCloudflareStream,
  createCloudflareDirectUpload,
  deleteCloudflareVideo,
  extractCloudflareUid,
  getCloudflareVideoPlayback,
  isCloudflareConfigured,
  listCloudflareVideos,
  validateVideoSource,
} from './server/cloudflare';
import {
  classifyPromoCategory,
  evaluateDramaStaleOnAirReview,
  extractDramaNameFromPromoTitle,
  extractVerifiedIsoDate,
  getCompleteAutoSyncJob,
  inferDramaReleaseStatus,
  isMoviePromoOrClipTitle,
  isPromoPublishedAfterCutoff,
  listCompleteAutoSyncJobs,
  pauseCompleteAutoSyncJob,
  extractStableVideoId,
  MIN_DEFAULT_RELEASE_YEAR,
  PROMO_INITIAL_CUTOFF_DATE,
  UPCOMING_EPISODE_PROMO_CUTOFF_DATE,
  resumeCompleteAutoSyncJob,
  retryFailedCompleteAutoSyncTasks,
  startCompleteAutoSyncJob,
} from './server/autoSync';
import {
  buildAdminCastAudit,
  recoverMissingActorPhotos,
  seedAndPropagateActorRegistry,
  slugifyActorId,
  updateActorProfileByOwner,
  validateAllCastImages,
} from './server/actorPhotos';
import {
  buildAdminPosterAudit,
  inspectPosterUrl,
  recoverDramaPostersBatch,
} from './server/posterManager';
import {
  addMediaSource,
  buildFullImageAndMetadataAudit,
  deleteMediaSource,
  listMediaSources,
  testMediaSourceConnection,
  updateMediaSource,
} from './server/sourceRegistry';
import {
  deleteBackupById,
  deleteBackupsBatch,
  ensureVerifiedPreOperationBackup,
  getBackupDashboardStatus,
  mergeStoreRecordsSafe,
  restoreFromBackupId,
  restoreFromPermanentBackup,
  restoreMissingFromBackupMerge,
  runRecoveryTest,
  saveOrUpdatePermanentBackup,
  scanAllRecoverySources,
  setCachedOwnerFirebaseToken,
  verifySystemIntegrity,
} from './server/backup';
import { verifyR2StorageConnection } from './server/cloudBackup';
import {
  buildOwnerAnalyticsAndHealth,
  buildReleaseCalendar,
  buildSmartCollections,
  buildUserContinueWatching,
  evaluateInactivityReminders,
  evaluateNewEpisodeNotifications,
  EXCLUDED_CONTENT_IDS,
  getPersonProfile,
  getPersonalizedRecommendations,
  getUrlHealthSummary,
  listPeopleDirectory,
  resolveHomePopularDramas,
  resolveTop10SuggestedDramas,
  runAdvancedSearch,
  runUrlHealthChecks,
  upsertUserWatchProgress,
} from './server/coreSystems';
import {
  appendAryPlaybackEvent,
  buildAryDiagnosticsSnapshot,
  buildLiveBroadcastAnalytics,
  DASTAAN_LIVE_CHANNEL_ID,
  DASTAAN_LIVE_CHANNEL_NAME,
  ensureDastaanLiveChannel,
  getActiveFailedEpisodeIds,
  getEligibleAutoBroadcastEpisodes,
  getOrInitLiveBroadcast,
  resolveCurrentLiveBroadcast,
  runLiveAryPlaybackProbe,
} from './server/liveBroadcast';
import {
  applyConfirmedAgentAction,
  buildRealPktSchedulePreview,
  findMissedEpisodesReport,
  getAutoSyncStatusSummary,
  getLiveAgentFullStatus,
  getLiveAgentQuotaStatus,
  getPktDateString,
  recordLiveAgentExternalEvent,
  runLiveAgentMonitorTick,
  runLiveControlAgentCommand,
  setLiveAgentWorkerEnabled,
  startLiveControlAgentWorker,
  type LiveControlProposedAction,
} from './server/liveControlAgent';
import {
  interpretMultilingualAiIntent,
  loadImprovementProposals,
  loadSpecialistWorkers,
  runAllSpecialistWorkersAudit,
  runSpecialistWorker,
  updateProposalDecision,
  type SpecialistWorkerId,
} from './server/aiOrchestrator';
import {
  getDurableJobById,
  loadDurableJobs,
  startDurableJob,
} from './server/durableJobs';
import {
  addKnowledgeEntry,
  createCustomWorker,
  decideCommandApproval,
  deleteCustomWorker,
  executeMasterCommandPipeline,
  getAiCommandCenterDashboard,
  getOffAirProgressSnapshot,
  listAllManagedWorkers,
  loadKnowledgeStore,
  promoteCustomWorker,
  rollbackCustomWorkerVersion,
  updateCustomWorkerConfig,
  updateOffAirDramaProgress,
  updateWorkerControl,
} from './server/aiCommandEngine';
import {
  auditTimerIntegrity,
  controlDramaTimer,
  ensureAllOnAirTimerRecords,
  getFullTimerDashboardSummary,
  MASTER_AI_TOOL_REGISTRY,
  researchSingleDramaTimerWithGemini,
  updateDramaTimerManual,
  type TimerVerificationStatus,
} from './server/dramaTimers';
import {
  getSearchProvidersStatus,
  loadDiscoveredDramas,
  loadDiscoveryConfig,
  loadDiscoveryRuns,
  loadEvidenceStore,
  runMultiProviderDiscovery,
  saveDiscoveryConfig,
} from './server/multiSearchEngine';
import {
  applyApprovedOffAirNightlySchedule,
  applyDiscoveredDramaToCatalog,
  buildApprovedOffAirNightlySchedule,
  cancelWorkerTask,
  executeChannelAvailabilityCheck,
  getRealSystemHealthMatrix,
  handoffTimerToChannelWorker,
  loadSystemEvents,
  loadWorkerTasks,
  retryWorkerTask,
} from './server/workerOrchestrationBus';
import {
  auditCatalogDurations,
  validateScheduleSecondAccurate,
} from './server/liveScheduleMath';
import {
  listAllProviderMetrics,
  resetProviderCircuit,
} from './server/aiResilience';
import {
  getAiProvidersStatus,
  loadAiRoutingConfig,
  saveAiRoutingConfig,
} from './server/aiProviderManager';
import {
  getEpisodeDurationIntelligenceSummary,
  parseIso8601DurationToSeconds,
  formatSecondsReadable,
  verifyAndSaveEpisodeDurations,
} from './server/episodeDurationEngine';
import {
  addDateSpecificOverride,
  applyAuthoritativeSchedulePlan,
  generateAuthoritativeSchedule,
  getOldDramaRotationStatus,
  loadSchedulerGovernance,
  repairScheduleForEpisodeRuntimeChange,
  setSecondExcludedOldDrama,
  type ScheduleBlockId,
} from './server/authoritativeScheduler';
import {
  createSoftRouteLimiter,
  getRateLimitDiagnosticsSnapshot,
  rateLimitTelemetryMiddleware,
  recordCachedHit,
} from './server/rateLimitTelemetry';
import {
  cleanupLocalMediaCache,
  getLocalMediaCacheStats,
  healLocalMediaFilenameFromStore,
  isLocalMediaCacheAtCap,
  persistContentAssets,
  persistEpisodeThumbnail,
  recoverMissingLocalMediaFromStore,
  resolveLocalMediaVariant,
  saveRemoteImageToLocalStorage,
  saveUploadedImageBufferToLocalStorage,
} from './server/mediaStorage';
import {
  detectCanonicalPakistaniChannel,
  extractExplicitYearFromTitle,
  lookupVerifiedDramaMetadata,
  normalizeDramaIdentityTitle,
  normalizeMediaTitle,
  recoverDramaMetadata,
  stripScheduleAndChannelSuffixes,
} from './server/metadata';
import {
  classifyYouTubePlaylistTitle,
  cleanYouTubeThumbnailUrl,
  discoverChannelDramaPlaylists,
  enrichPlaylistPublishedDates,
  fetchAuthorizedPlaylistUrl,
  fetchYouTubeVideoDescription,
  getPlaylistFetchJob,
  isShortOrNonEpisodeVideo,
  lookupOfficialTmdbMetadata,
  retryPlaylistFetchJob,
  startPlaylistFetchJob,
  testYouTubeDataApiKey,
  type DiscoveredPlaylistItem,
} from './server/playlist';

interface FirebaseAppletConfig {
  projectId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    return parsed?.projectId ? parsed : null;
  } catch {
    return null;
  }
}
import {
  checkRateLimit,
  cleanEnvSecret,
  generateSixDigitCode,
  hashOtpCode,
  hashPassword,
  signSessionToken,
  validateSafeExternalUrl,
  verifyFirebaseIdToken,
  verifyPassword,
  verifySessionToken,
} from './server/security';
import {
  APPROVED_APP_VERSION_NAME,
  AppStoreData,
  DEFAULT_OLD_DRAMA_PRIORITY_POOL,
  getRuntimeEnvironmentInfo,
  getStoreFileStats,
  loadAutoSyncJobs,
  loadStore,
  loadStoreReadOnly,
  registerCatalogChangeHook,
  saveStore,
  StoredUser,
  validateStoreStructure,
  withStoreLock,
} from './server/store';
import {
  extractStableVideoKey,
  getEpisodeIndex,
  getShardsInfo,
  invalidateEpisodeIndex,
  loadImportCheckpoints,
  queryEpisodesIndexed,
  resolvePublicationStatus,
  runIsolatedScaleBenchmark,
  saveImportCheckpoint,
  writeContentEpisodeShard,
  type ImportBatchCheckpoint,
} from './server/episodeIndex';
import type {
  AuditLogEntry,
  Episode,
  LiveChannel,
  MediaContent,
  MediaSourceConfig,
  MetadataRecoveryCandidate,
  MetadataRecoveryDraft,
  NotificationItem,
  PromoCategory,
  PromoPlaylistSource,
  PublicationStatus,
  ReleaseStatus,
  UpcomingPromo,
  UploadJobItem,
  UploadJobMode,
  UserPreferences,
} from './src/types';

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_ADMIN_EMAILS = ['livinglegend9800@gmail.com'];

function getConfiguredAdminEmails(): string[] {
  const fromEnv = cleanEnvSecret(process.env.ADMIN_EMAILS)
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_ADMIN_EMAILS, ...fromEnv]));
}

function isAuthorizedOwnerEmail(email?: string, emailVerified?: boolean): boolean {
  if (!email || !emailVerified) return false;
  return getConfiguredAdminEmails().includes(email.trim().toLowerCase());
}

function sanitizeMediaUrl(input: unknown): string {
  if (typeof input !== 'string') return '';
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

function sanitizeCastMembers(rawCast: unknown): MediaContent['cast'] {
  if (!Array.isArray(rawCast)) return [];
  const seen = new Set<string>();
  const clean: MediaContent['cast'] = [];
  for (const entry of rawCast) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const role = typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim().slice(0, 140) : undefined;
    const imageUrl = sanitizeMediaUrl(obj.imageUrl) || undefined;
    clean.push({
      name,
      ...(role ? { role } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    });
    if (clean.length >= 30) break;
  }
  return clean;
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

function setSessionCookie(req: Request, res: Response, name: string, token: string, maxAgeSec: number) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';
  const attrs = [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response, name: string) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production';
  const attrs = [`${name}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.append('Set-Cookie', attrs.join('; '));
}

function verifyMutationOrigin(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  if (req.headers['x-requested-with'] === 'DastaanMPlus') {
    return true;
  }
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (origin && host) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return false;
}

function computeAutomaticReleaseStatus(
  explicitStatus: ReleaseStatus,
  releaseDate?: string,
  releaseDateConfirmed?: boolean
): ReleaseStatus {
  // Always honor explicit admin editorial statuses: ON AIR, FINISHED, UPCOMING, DELAYED, RELEASED
  if (
    explicitStatus === 'on_air' ||
    explicitStatus === 'finished' ||
    explicitStatus === 'upcoming' ||
    explicitStatus === 'delayed' ||
    explicitStatus === 'released'
  ) {
    return explicitStatus;
  }
  if (!releaseDateConfirmed || !releaseDate) {
    return explicitStatus || 'coming_soon';
  }
  const todayStr = new Date().toISOString().slice(0, 10);
  if (releaseDate === todayStr) return 'releasing_today';
  if (releaseDate > todayStr) return 'upcoming';
  return 'on_air';
}

function isPlayableStatus(status?: ReleaseStatus): boolean {
  return status === 'released' || status === 'on_air' || status === 'finished';
}

function parseSaveMode(
  body: Record<string, unknown>,
  defaultPublish = false
): {
  publishImmediately: boolean;
  publicationStatus: PublicationStatus;
  verificationStatus: 'approved' | 'pending_verification';
} {
  const rawMode = typeof body.saveMode === 'string' ? body.saveMode.trim() : '';
  if (rawMode === 'publish' || rawMode === 'published') {
    return {
      publishImmediately: true,
      publicationStatus: 'published',
      verificationStatus: 'approved',
    };
  }
  if (rawMode === 'draft') {
    return {
      publishImmediately: false,
      publicationStatus: 'draft',
      verificationStatus: 'pending_verification',
    };
  }
  if (rawMode === 'saved') {
    return {
      publishImmediately: false,
      publicationStatus: 'saved',
      verificationStatus: 'pending_verification',
    };
  }
  if (rawMode === 'pending_publication') {
    return {
      publishImmediately: false,
      publicationStatus: 'pending_publication',
      verificationStatus: 'pending_verification',
    };
  }
  if (body.publishImmediately === true) {
    return {
      publishImmediately: true,
      publicationStatus: 'published',
      verificationStatus: 'approved',
    };
  }
  if (body.publishImmediately === false) {
    return {
      publishImmediately: false,
      publicationStatus: 'draft',
      verificationStatus: 'pending_verification',
    };
  }
  return defaultPublish
    ? {
        publishImmediately: true,
        publicationStatus: 'published',
        verificationStatus: 'approved',
      }
    : {
        publishImmediately: false,
        publicationStatus: 'saved',
        verificationStatus: 'pending_verification',
      };
}

const WEEKLY_DAYS_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
const SERVER_BUILD_ID = (() => {
  try {
    const idx = path.resolve(process.cwd(), 'dist', 'index.html');
    if (fs.existsSync(idx)) {
      return `b_${Math.floor(fs.statSync(idx).mtimeMs)}`;
    }
  } catch {
    // ignore
  }
  return `b_${process.env.K_REVISION || 'dev'}`;
})();

function sanitizeWeeklySchedule(raw: unknown): Array<{ day: (typeof WEEKLY_DAYS_ORDER)[number]; time: string }> {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<string>(WEEKLY_DAYS_ORDER);
  const byDay = new Map<string, string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { day?: unknown; time?: unknown };
    const dayStr = typeof rec.day === 'string' ? rec.day.trim() : '';
    if (!allowed.has(dayStr)) continue;
    const timeStr = typeof rec.time === 'string' ? rec.time.trim().slice(0, 20) : '';
    byDay.set(dayStr, timeStr);
  }
  return WEEKLY_DAYS_ORDER.filter((d) => byDay.has(d)).map((d) => ({
    day: d,
    time: byDay.get(d) || '',
  }));
}

function formatWeeklyScheduleSummary(
  entries: Array<{ day: string; time?: string }>
): string {
  if (!entries.length) return '';
  const times = Array.from(new Set(entries.map((e) => (e.time || '').trim()).filter(Boolean)));
  const days = entries.map((e) => e.day.slice(0, 3)).join(', ');
  if (times.length === 1) return `${days} · ${times[0]}`;
  return entries.map((e) => (e.time ? `${e.day.slice(0, 3)} ${e.time}` : e.day.slice(0, 3))).join(', ');
}

function isPubliclyVisible(item: {
  id?: string;
  contentId?: string;
  verificationStatus: string;
  isPublished: boolean;
  publicationStatus?: PublicationStatus;
  scheduledPublishAt?: string;
  expiresAt?: string;
}): boolean {
  if (item.id && EXCLUDED_CONTENT_IDS.has(item.id)) return false;
  if (item.contentId && EXCLUDED_CONTENT_IDS.has(item.contentId)) return false;
  if (item.publicationStatus && item.publicationStatus !== 'published') return false;
  if (item.verificationStatus !== 'approved' || !item.isPublished) return false;
  const now = Date.now();
  if (item.scheduledPublishAt) {
    const schedMs = Date.parse(item.scheduledPublishAt);
    if (!Number.isNaN(schedMs) && schedMs > now) return false;
  }
  if (item.expiresAt) {
    const expMs = Date.parse(item.expiresAt);
    if (!Number.isNaN(expMs) && expMs <= now) return false;
  }
  return true;
}

function defaultUserPreferences(): UserPreferences {
  return {
    language: 'en',
    preferredQuality: 'auto',
    preferredAudio: 'Urdu',
    preferredSubtitle: 'English',
    autoPlayNext: true,
    notifyNewEpisodes: true,
    notifyNewReleases: true,
    notifyPromos: true,
  };
}

function addAuditLog(
  store: AppStoreData,
  actorEmail: string,
  action: string,
  targetType: AuditLogEntry['targetType'],
  targetId: string,
  targetTitle: string,
  summary: string
) {
  const safeActor =
    typeof actorEmail === 'string' && actorEmail.trim()
      ? actorEmail.trim().slice(0, 200)
      : 'livinglegend9800@gmail.com';
  const safeSummary =
    typeof summary === 'string' ? summary.slice(0, 1000) : String(summary || '').slice(0, 1000);
  store.auditLogs.unshift({
    id: `audit_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    actorEmail: safeActor,
    action: typeof action === 'string' ? action.slice(0, 80) : 'update',
    targetType,
    targetId: typeof targetId === 'string' ? targetId.slice(0, 120) : '',
    targetTitle: typeof targetTitle === 'string' ? targetTitle.slice(0, 200) : '',
    summary: safeSummary,
    timestamp: new Date().toISOString(),
  });
  if (store.auditLogs.length > 500) {
    store.auditLogs = store.auditLogs.slice(0, 500);
  }
}

function pushVerifiedNotification(
  store: AppStoreData,
  item: Omit<NotificationItem, 'id' | 'verified' | 'createdAt'>
) {
  store.notifications.unshift({
    ...item,
    id: `notif_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
    verified: true,
    createdAt: new Date().toISOString(),
  });
  if (store.notifications.length > 100) {
    store.notifications = store.notifications.slice(0, 100);
  }
}

function hasPlayableVideoSource(source?: MediaSourceConfig): boolean {
  if (!source || source.kind === 'none') return false;
  return Boolean(source.url?.trim() || source.cloudflareVideoId?.trim());
}

function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      host.includes('youtube.com') ||
      host.includes('youtu.be') ||
      host.includes('youtube-nocookie.com')
    );
  } catch {
    return false;
  }
}

function normalizeImportedMediaSource(raw: Record<string, unknown>): MediaSourceConfig | undefined {
  const emptyLists = {
    availableQualities: ['auto' as const],
    subtitles: [],
    audioTracks: [],
  };

  if (raw.source && typeof raw.source === 'object') {
    const srcObj = raw.source as Record<string, unknown>;
    const rawKind = typeof srcObj.kind === 'string' ? srcObj.kind : '';
    const rawUrl = sanitizeMediaUrl(srcObj.url);
    const cfUid = extractCloudflareUid(
      typeof srcObj.cloudflareVideoId === 'string' ? srcObj.cloudflareVideoId : rawUrl
    );
    if (rawKind && rawKind !== 'none' && (rawUrl || cfUid)) {
      if (rawKind === 'cloudflare_stream' || cfUid) {
        return {
          kind: 'cloudflare_stream',
          url: rawUrl,
          cloudflareVideoId: cfUid || undefined,
          ...emptyLists,
        };
      }
      if (rawKind === 'hls' || rawKind === 'mp4' || rawKind === 'embed') {
        return {
          kind: rawKind,
          url: rawUrl,
          ...emptyLists,
        };
      }
    }
  }

  const cfIdInput =
    typeof raw.cloudflareVideoId === 'string' ? extractCloudflareUid(raw.cloudflareVideoId) : '';
  const candidateUrlRaw = [
    raw.videoUrl,
    raw.hlsUrl,
    raw.mp4Url,
    raw.streamUrl,
    raw.embedUrl,
    raw.url,
  ].find((v) => typeof v === 'string' && v.trim().length > 0);
  const candidateUrl = sanitizeMediaUrl(candidateUrlRaw);

  if (cfIdInput) {
    return {
      kind: 'cloudflare_stream',
      url: candidateUrl,
      cloudflareVideoId: cfIdInput,
      ...emptyLists,
    };
  }

  if (!candidateUrl) return undefined;

  const extCheck = validateSafeExternalUrl(candidateUrl);
  if (!extCheck.valid || !extCheck.url) return undefined;

  const host = extCheck.url.hostname.toLowerCase();
  const pathname = extCheck.url.pathname.toLowerCase();

  if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('youtube-nocookie.com')) {
    let vid = extCheck.url.searchParams.get('v') || '';
    if (!vid && host.includes('youtu.be')) {
      vid = extCheck.url.pathname.slice(1).split('/')[0];
    }
    if (!vid && extCheck.url.pathname.includes('/embed/')) {
      vid = extCheck.url.pathname.split('/embed/')[1]?.split('/')[0] || '';
    }
    if (!vid) return undefined;
    return {
      kind: 'embed',
      url: `https://www.youtube-nocookie.com/embed/${vid}`,
      ...emptyLists,
    };
  }

  const urlCfUid = extractCloudflareUid(candidateUrl);
  if (urlCfUid && host.includes('cloudflarestream.com')) {
    return {
      kind: 'cloudflare_stream',
      url: candidateUrl,
      cloudflareVideoId: urlCfUid,
      ...emptyLists,
    };
  }

  if (pathname.endsWith('.m3u8')) {
    return { kind: 'hls', url: candidateUrl, ...emptyLists };
  }
  if (
    pathname.endsWith('.mp4') ||
    pathname.endsWith('.webm') ||
    pathname.endsWith('.mov') ||
    pathname.endsWith('.mkv') ||
    raw.sourceKind === 'mp4'
  ) {
    return { kind: 'mp4', url: candidateUrl, ...emptyLists };
  }
  if (raw.sourceKind === 'embed') {
    return { kind: 'embed', url: candidateUrl, ...emptyLists };
  }
  return { kind: 'hls', url: candidateUrl, ...emptyLists };
}

let uploadQueueActiveWorkers = 0;
const activeUploadJobIds = new Set<string>();
const MAX_CONCURRENT_UPLOAD_JOBS = 2;

function sleepMs(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function applyResolvedSourceToTarget(
  store: AppStoreData,
  job: UploadJobItem,
  nextSource: MediaSourceConfig,
  thumbnailUrl?: string,
  durationSeconds?: number
) {
  const now = new Date().toISOString();
  if (job.episodeId) {
    const ep = store.episodes.find((e) => e.id === job.episodeId);
    if (ep) {
      ep.source = {
        ...nextSource,
        subtitles: ep.source?.subtitles || [],
        audioTracks: ep.source?.audioTracks || [],
      };
      if (!ep.thumbnailUrl && thumbnailUrl) {
        ep.thumbnailUrl = sanitizeMediaUrl(thumbnailUrl);
      }
      if ((!ep.durationMinutes || ep.durationMinutes <= 0) && durationSeconds && durationSeconds > 0) {
        ep.durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
        ep.durationConfirmed = true;
      }
      if (job.approveImmediately) {
        ep.verificationStatus = 'approved';
        ep.isPublished = true;
      }
      ep.updatedAt = now;

      if (job.approveImmediately && ep.contentId) {
        const parent = store.content.find((c) => c.id === ep.contentId);
        if (parent && parent.verificationStatus === 'pending_verification') {
          parent.verificationStatus = 'approved';
          parent.isPublished = true;
          parent.updatedAt = now;
        }
      }
    }
    return;
  }

  if (job.contentId) {
    const item = store.content.find((c) => c.id === job.contentId);
    if (item) {
      item.source = {
        ...nextSource,
        subtitles: item.source?.subtitles || [],
        audioTracks: item.source?.audioTracks || [],
      };
      if (!item.posterUrl && thumbnailUrl) {
        item.posterUrl = sanitizeMediaUrl(thumbnailUrl);
      }
      if (!item.backdropUrl && thumbnailUrl) {
        item.backdropUrl = sanitizeMediaUrl(thumbnailUrl);
      }
      if ((!item.durationMinutes || item.durationMinutes <= 0) && durationSeconds && durationSeconds > 0) {
        item.durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
        item.durationConfirmed = true;
      }
      if (job.approveImmediately) {
        item.verificationStatus = 'approved';
        item.isPublished = true;
      }
      item.updatedAt = now;
    }
  }
}

async function processSingleUploadJob(jobId: string): Promise<void> {
  if (activeUploadJobIds.has(jobId)) return;
  activeUploadJobIds.add(jobId);

  try {
    const initialStore = loadStore();
    const job = initialStore.uploadJobs.find((j) => j.id === jobId);
    if (!job || job.status === 'completed' || job.status === 'failed') {
      return;
    }

    job.attempts = (job.attempts || 0) + 1;
    job.error = undefined;
    job.updatedAt = new Date().toISOString();

    if (job.targetKind === 'cloudflare_stream') {
      let cfUid = extractCloudflareUid(job.cloudflareVideoId || '');

      if (!cfUid) {
        job.status = 'transferring';
        job.progress = 20;
        saveStore(initialStore);

        const copyRes = await copyUrlToCloudflareStream({
          url: job.sourceUrl,
          name: job.title,
        });

        const latest = loadStore();
        const latestJob = latest.uploadJobs.find((j) => j.id === jobId);
        if (!latestJob) return;

        if (!copyRes.ok || !copyRes.uid) {
          latestJob.status = 'failed';
          latestJob.progress = 0;
          latestJob.error = copyRes.error || 'Failed to transfer video URL to Cloudflare Stream.';
          latestJob.updatedAt = new Date().toISOString();
          saveStore(latest);
          return;
        }

        cfUid = copyRes.uid;
        latestJob.cloudflareVideoId = cfUid;
        latestJob.resolvedPlaybackUrl = copyRes.hlsUrl;
        if (!latestJob.thumbnailUrl && copyRes.thumbnail) {
          latestJob.thumbnailUrl = copyRes.thumbnail;
        }
        latestJob.status = 'processing';
        latestJob.progress = 50;
        latestJob.updatedAt = new Date().toISOString();
        saveStore(latest);
      } else {
        job.status = 'processing';
        job.progress = Math.max(50, job.progress || 50);
        saveStore(initialStore);
      }

      // Poll Cloudflare Stream until adaptive HLS encoding completes
      const maxAttempts = 60;
      for (let pollIdx = 0; pollIdx < maxAttempts; pollIdx++) {
        if (pollIdx > 0) {
          await sleepMs(3000);
        }
        const cfStatus = await getCloudflareVideoPlayback(cfUid);
        const latest = loadStore();
        const latestJob = latest.uploadJobs.find((j) => j.id === jobId);
        if (!latestJob) return;

        if (!cfStatus.ok) {
          if (cfStatus.statusState === 'unconfigured') {
            latestJob.status = 'failed';
            latestJob.progress = 0;
            latestJob.error = cfStatus.error || 'Cloudflare Stream credentials are not configured.';
            latestJob.updatedAt = new Date().toISOString();
            saveStore(latest);
            return;
          }
          if (pollIdx >= maxAttempts - 1) {
            latestJob.status = 'failed';
            latestJob.progress = 0;
            latestJob.error = cfStatus.error || 'Timed out waiting for Cloudflare Stream status.';
            latestJob.updatedAt = new Date().toISOString();
            saveStore(latest);
            return;
          }
          continue;
        }

        if (cfStatus.statusState === 'error') {
          latestJob.status = 'failed';
          latestJob.progress = 0;
          latestJob.error = cfStatus.error || 'Cloudflare Stream encoding reported an error.';
          latestJob.updatedAt = new Date().toISOString();
          saveStore(latest);
          return;
        }

        if (cfStatus.readyToStream) {
          const nowIso = new Date().toISOString();
          latestJob.status = 'completed';
          latestJob.progress = 100;
          latestJob.cloudflareVideoId = cfStatus.uid;
          latestJob.resolvedPlaybackUrl = cfStatus.hlsUrl;
          if (!latestJob.thumbnailUrl && cfStatus.thumbnail) {
            latestJob.thumbnailUrl = cfStatus.thumbnail;
          }
          latestJob.error = undefined;
          latestJob.updatedAt = nowIso;

          applyResolvedSourceToTarget(
            latest,
            latestJob,
            {
              kind: 'cloudflare_stream',
              url: cfStatus.hlsUrl,
              cloudflareVideoId: cfStatus.uid,
              availableQualities: ['auto'],
              subtitles: [],
              audioTracks: [],
            },
            cfStatus.thumbnail,
            cfStatus.durationSeconds
          );

          addAuditLog(
            latest,
            'upload-worker@system',
            'upload_job_completed',
            latestJob.episodeId ? 'episode' : 'content',
            latestJob.episodeId || latestJob.contentId || latestJob.id,
            latestJob.title,
            `Cloudflare Stream upload ready (UID: ${cfStatus.uid}).`
          );
          saveStore(latest);
          return;
        }

        const nextProg = Math.min(94, 52 + pollIdx * 2);
        if (nextProg !== latestJob.progress) {
          latestJob.progress = nextProg;
          latestJob.updatedAt = new Date().toISOString();
          saveStore(latest);
        }
      }

      const timeoutStore = loadStore();
      const timedOutJob = timeoutStore.uploadJobs.find((j) => j.id === jobId);
      if (timedOutJob && timedOutJob.status !== 'completed') {
        timedOutJob.status = 'failed';
        timedOutJob.error = 'Cloudflare Stream encoding is taking longer than expected. Click Retry to resume checking status.';
        timedOutJob.updatedAt = new Date().toISOString();
        saveStore(timeoutStore);
      }
      return;
    }

    // Direct HLS / MP4 / Official Embed verification & attach
    job.status = 'processing';
    job.progress = 45;
    saveStore(initialStore);

    const validated = await validateVideoSource({
      kind: job.targetKind,
      url: job.sourceUrl,
    });

    const latest = loadStore();
    const latestJob = latest.uploadJobs.find((j) => j.id === jobId);
    if (!latestJob) return;

    if (!validated.playable) {
      latestJob.status = 'failed';
      latestJob.progress = 0;
      latestJob.error = validated.details || 'Video source could not be verified for playback.';
      latestJob.updatedAt = new Date().toISOString();
      saveStore(latest);
      return;
    }

    const finalUrl = validated.resolvedUrl || latestJob.sourceUrl;
    latestJob.status = 'completed';
    latestJob.progress = 100;
    latestJob.resolvedPlaybackUrl = finalUrl;
    if (!latestJob.thumbnailUrl && validated.thumbnail) {
      latestJob.thumbnailUrl = validated.thumbnail;
    }
    latestJob.error = undefined;
    latestJob.updatedAt = new Date().toISOString();

    applyResolvedSourceToTarget(
      latest,
      latestJob,
      {
        kind: latestJob.targetKind,
        url: finalUrl,
        availableQualities: ['auto'],
        subtitles: [],
        audioTracks: [],
      },
      validated.thumbnail || latestJob.thumbnailUrl,
      validated.durationMinutes ? validated.durationMinutes * 60 : undefined
    );

    saveStore(latest);
  } catch (err) {
    const latest = loadStore();
    const latestJob = latest.uploadJobs.find((j) => j.id === jobId);
    if (latestJob && latestJob.status !== 'completed') {
      latestJob.status = 'failed';
      latestJob.error = err instanceof Error ? err.message : 'Unexpected upload job error.';
      latestJob.updatedAt = new Date().toISOString();
      saveStore(latest);
    }
  } finally {
    activeUploadJobIds.delete(jobId);
  }
}

function triggerUploadQueueWorker(): void {
  while (uploadQueueActiveWorkers < MAX_CONCURRENT_UPLOAD_JOBS) {
    const store = loadStore();
    const nextJob = store.uploadJobs.find(
      (j) => (j.status === 'queued' || j.status === 'processing') && !activeUploadJobIds.has(j.id)
    );
    if (!nextJob) break;

    uploadQueueActiveWorkers += 1;
    void (async () => {
      try {
        let candidateId: string | undefined = nextJob.id;
        while (candidateId) {
          await processSingleUploadJob(candidateId);
          const refreshed = loadStore();
          const upcoming = refreshed.uploadJobs.find(
            (j) =>
              (j.status === 'queued' || j.status === 'processing') && !activeUploadJobIds.has(j.id)
          );
          candidateId = upcoming?.id;
        }
      } finally {
        uploadQueueActiveWorkers = Math.max(0, uploadQueueActiveWorkers - 1);
      }
    })();
  }
}

interface AuthedUserInfo {
  uid: string;
  email?: string;
  emailVerified: boolean;
  isOwner: boolean;
  authProvider: 'custom' | 'firebase_google';
}

interface AuthedRequest extends Request {
  userSession?: AuthedUserInfo;
  adminSession?: { email: string };
}

function ensureStoredUserForAuth(store: AppStoreData, authUser: AuthedUserInfo): StoredUser {
  let user = store.users.find((u) => u.uid === authUser.uid);
  if (!user && authUser.email) {
    const cleanEmail = authUser.email.trim().toLowerCase();
    const byEmail = store.users.find((u) => u.email === cleanEmail && u.emailVerified);
    if (byEmail) {
      user = byEmail;
    }
  }
  if (!user) {
    const nowIso = new Date().toISOString();
    const cleanEmail = (authUser.email || '').trim().toLowerCase();
    user = {
      uid: authUser.uid,
      email: cleanEmail,
      displayName: authUser.authProvider === 'firebase_google' ? 'Member' : (cleanEmail ? cleanEmail.split('@')[0] : 'Member'),
      passwordHash: '',
      emailVerified: authUser.emailVerified,
      authProvider: authUser.authProvider,
      customUsernameSet: authUser.authProvider === 'firebase_google' ? false : true,
      preferences: defaultUserPreferences(),
      watchlist: [],
      history: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.users.push(user);
    saveStore(store);
  }
  return user;
}

async function resolveUserAuth(req: AuthedRequest): Promise<AuthedUserInfo | null> {
  const authHeader = req.headers.authorization;
  const cookies = parseCookies(req);
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const sessionToken = bearerToken || cookies.dm_user_session;
  if (sessionToken) {
    const verifiedCustom = verifySessionToken(sessionToken);
    if (verifiedCustom && verifiedCustom.role === 'user') {
      const store = loadStore();
      const stored = store.users.find((u) => u.uid === verifiedCustom.sub);
      const email = stored?.email || verifiedCustom.email;
      const emailVerified = Boolean(stored ? stored.emailVerified : true);
      if (!emailVerified) return null;
      return {
        uid: verifiedCustom.sub,
        email,
        emailVerified,
        isOwner: isAuthorizedOwnerEmail(email, emailVerified),
        authProvider: stored?.authProvider || 'custom',
      };
    }
    if (bearerToken) {
      const fbCfg = loadFirebaseConfig();
      if (fbCfg?.projectId) {
        const fbUser = await verifyFirebaseIdToken(bearerToken, fbCfg.projectId);
        if (fbUser && fbUser.email_verified) {
          return {
            uid: fbUser.uid,
            email: fbUser.email,
            emailVerified: true,
            isOwner: isAuthorizedOwnerEmail(fbUser.email, true),
            authProvider: 'firebase_google',
          };
        }
      }
    }
  }
  return null;
}

async function resolveAdminAuth(req: AuthedRequest): Promise<{ email: string } | null> {
  const authHeader = req.headers.authorization;
  const cookies = parseCookies(req);
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const adminToken = cookies.dm_admin_session || bearerToken;
  if (adminToken) {
    const verified = verifySessionToken(adminToken);
    if (verified && verified.role === 'admin') {
      return { email: verified.email || 'livinglegend9800@gmail.com' };
    }
  }
  // Verified backend Owner account (either Firebase Google Sign-In or OTP-verified custom session)
  const userAuth = await resolveUserAuth(req);
  if (userAuth && userAuth.isOwner && userAuth.email) {
    return { email: userAuth.email };
  }
  return null;
}

async function requireUser(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!verifyMutationOrigin(req)) {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }
  const user = await resolveUserAuth(req);
  if (!user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  req.userSession = user;
  return next();
}

async function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!verifyMutationOrigin(req)) {
    return res.status(403).json({ error: 'Invalid request origin.' });
  }
  const admin = await resolveAdminAuth(req);
  if (!admin) {
    return res.status(403).json({ error: 'Administrator authorization required.' });
  }
  req.adminSession = admin;
  return next();
}

async function startServer() {
  // Idempotently ensure permanent DASTAAN M+ LIVE digital channel exists in the store
  try {
    await withStoreLock(() => {
      const bootStore = loadStore();
      const seeded = ensureDastaanLiveChannel(bootStore);
      if (seeded) {
        saveStore(bootStore, { skipEpisodesWrite: true });
      }
    });
  } catch (err) {
    console.warn('[DASTAAN LIVE] Boot channel check skipped:', err);
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  app.use(rateLimitTelemetryMiddleware);
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as unknown as Record<string, unknown>)) {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        return res.status(400).json({ error: 'Invalid JSON request payload.' });
      }
    }
    return next(err);
  });

  // Secret-free in-memory request ring buffer for Owner-only startup diagnostics
  interface ApiDiagEntry {
    seq: number;
    method: string;
    path: string;
    status: number;
    durationMs: number;
    timestamp: string;
  }
  const MAX_API_DIAG_ENTRIES = 150;
  let apiDiagSeq = 0;
  const apiDiagLog: ApiDiagEntry[] = [];
  const apiStatusCounts = { s2xx: 0, s3xx: 0, s4xx: 0, s429: 0, s5xx: 0 };
  const serverBootedAt = new Date().toISOString();

  app.use('/api', (req, res, next) => {
    const reqStartMs = Date.now();
    const isMediaFile = req.path.startsWith('/media/files/');
    if (!isMediaFile) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
    }

    res.on('finish', () => {
      // Never log query strings, headers, cookies, bodies, or tokens
      const cleanPath = String(req.originalUrl || req.path || '/api').split('?')[0].slice(0, 120);
      const status = res.statusCode || 0;
      if (status >= 200 && status < 300) apiStatusCounts.s2xx += 1;
      else if (status >= 300 && status < 400) apiStatusCounts.s3xx += 1;
      else if (status === 429) apiStatusCounts.s429 += 1;
      else if (status >= 400 && status < 500) apiStatusCounts.s4xx += 1;
      else if (status >= 500) apiStatusCounts.s5xx += 1;

      if (!isMediaFile && cleanPath !== '/api/admin/diagnostics/startup') {
        apiDiagLog.unshift({
          seq: ++apiDiagSeq,
          method: req.method,
          path: cleanPath,
          status,
          durationMs: Math.max(0, Date.now() - reqStartMs),
          timestamp: new Date().toISOString(),
        });
        if (apiDiagLog.length > MAX_API_DIAG_ENTRIES) {
          apiDiagLog.length = MAX_API_DIAG_ENTRIES;
        }
      }
    });

    // Transparent zero-dependency gzip compression for large JSON responses (cuts /api/catalog?slim=1 from 1.17 MB to ~206 KB)
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (
      req.path === '/catalog/stream' ||
      isMediaFile ||
      !acceptEncoding.includes('gzip') ||
      req.method !== 'GET'
    ) {
      return next();
    }
    const origJson = res.json.bind(res);
    res.json = (body: unknown) => {
      try {
        const serialized = JSON.stringify(body);
        if (serialized.length >= 2048 && !res.headersSent) {
          const gz = zlib.gzipSync(Buffer.from(serialized, 'utf8'), { level: 6 });
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Length', String(gz.length));
          return res.end(gz);
        }
      } catch {
        // Fallback to standard JSON response
      }
      return origJson(body);
    };
    next();
  });

  // Memoized catalog snapshot cache keyed by signature to prevent rebuilding arrays on burst reads
  let cachedPublicSnap: { signature: string; snap: ReturnType<typeof buildPublicCatalogSnapshot> } | null = null;
  function getCachedPublicCatalogSnapshot(store: AppStoreData, signature: string) {
    if (cachedPublicSnap && cachedPublicSnap.signature === signature) {
      return cachedPublicSnap.snap;
    }
    const snap = buildPublicCatalogSnapshot(store);
    cachedPublicSnap = { signature, snap };
    return snap;
  }

  // Live catalog push notifications via SSE so public clients update without republishing
  let liveCatalogVersion = Date.now();
  let lastCatalogSignature = '';
  const catalogSseClients = new Set<Response>();

  const computeCatalogSignature = (s: AppStoreData): string => {
    let pubContent = 0;
    let maxContentAt = '';
    for (const c of s.content) {
      if (isPubliclyVisible(c)) pubContent += 1;
      if (c.updatedAt && c.updatedAt > maxContentAt) maxContentAt = c.updatedAt;
    }
    let pubEps = 0;
    let maxEpAt = '';
    for (const ep of s.episodes) {
      if (isPubliclyVisible(ep)) pubEps += 1;
      if (ep.updatedAt && ep.updatedAt > maxEpAt) maxEpAt = ep.updatedAt;
    }
    let pubPromos = 0;
    let maxPromoAt = '';
    for (const p of s.promos) {
      if (isPubliclyVisible(p)) pubPromos += 1;
      if (p.updatedAt && p.updatedAt > maxPromoAt) maxPromoAt = p.updatedAt;
    }
    let pubCh = 0;
    let maxChAt = '';
    for (const ch of s.channels) {
      if (isPubliclyVisible(ch)) pubCh += 1;
      if (ch.updatedAt && ch.updatedAt > maxChAt) maxChAt = ch.updatedAt;
    }
    const top10Sig = storeTop10Sig(s);
    return `${s.content.length}:${pubContent}:${maxContentAt}|${s.episodes.length}:${pubEps}:${maxEpAt}|${s.promos.length}:${pubPromos}:${maxPromoAt}|${s.channels.length}:${pubCh}:${maxChAt}|${(s.bannerDramaIds || []).join(',')}|${top10Sig}`;
  };

  const storeTop10Sig = (s: AppStoreData): string => {
    const cfg = s.top10SuggestedConfig;
    if (!cfg) return 'auto';
    return `${cfg.mode}:${(cfg.dramaIds || []).join(',')}:${cfg.updatedAt || ''}`;
  };

  const LATEST_EP_NOISE_RE =
    /\b(?:ost|soundtrack|promo|teaser|trailer|highlight|recap|redcap|short|#short|flashback|interview|behind the scenes|bts)\b/i;

  function buildLatestOnAirEpisodes(store: AppStoreData, limit = 20) {
    const onAirDramas = new Map<string, MediaContent>();
    for (const c of store.content) {
      if (!isPubliclyVisible(c) || c.type !== 'drama') continue;
      if (c.releaseStatus === 'on_air' || c.releaseStatus === 'releasing_today') {
        if (!isExcludedShortsOrClipContent(c)) {
          onAirDramas.set(c.id, c);
        }
      }
    }
    const items: Array<Episode & { dramaTitle: string; dramaPosterUrl: string; channelOrStudio: string }> = [];
    for (const ep of store.episodes) {
      const parent = onAirDramas.get(ep.contentId);
      if (!parent || !isPubliclyVisible(ep)) continue;
      if (isExcludedShortsEpisode(ep, parent.type)) continue;
      if (LATEST_EP_NOISE_RE.test(ep.title || '')) continue;
      items.push({
        ...ep,
        dramaTitle: parent.title,
        dramaPosterUrl: parent.posterUrl || '',
        channelOrStudio: parent.channelOrStudio || '',
      });
    }
    items.sort((a, b) =>
      (b.releaseDate || b.updatedAt || '').localeCompare(a.releaseDate || a.updatedAt || '') ||
      (b.episodeNumber || 0) - (a.episodeNumber || 0)
    );
    return dedupeRecordsById(items).slice(0, limit);
  }

  function broadcastCatalogUpdate(reason = 'catalog_updated') {
    liveCatalogVersion += 1;
    const payload = JSON.stringify({
      version: liveCatalogVersion,
      reason,
      updatedAt: new Date().toISOString(),
    });
    for (const client of catalogSseClients) {
      try {
        client.write(`event: catalog_updated\ndata: ${payload}\n\n`);
      } catch {
        catalogSseClients.delete(client);
      }
    }
  }

  registerCatalogChangeHook((updatedStore) => {
    const nextSig = computeCatalogSignature(updatedStore);
    if (nextSig !== lastCatalogSignature) {
      lastCatalogSignature = nextSig;
      broadcastCatalogUpdate('store_saved');
    }
  });

  app.get('/api/catalog/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    catalogSseClients.add(res);
    const hello = JSON.stringify({
      version: liveCatalogVersion,
      updatedAt: new Date().toISOString(),
    });
    res.write(`event: hello\ndata: ${hello}\n\n`);

    const keepalive = setInterval(() => {
      try {
        res.write(`: keepalive ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepalive);
        catalogSseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepalive);
      catalogSseClients.delete(res);
    });
  });

  // Allow Capacitor Android / iOS WebView local origins safely without wildcarding authenticated endpoints
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (
      origin &&
      (origin === 'https://localhost' ||
        origin === 'http://localhost' ||
        origin === 'capacitor://localhost')
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Firebase-Id-Token'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
    }
    return next();
  });

  function isValidApkArtifact(filePath: string): boolean {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size < 4096) return false;
      const fd = fs.openSync(filePath, 'r');
      try {
        const header = Buffer.alloc(4);
        const bytesRead = fs.readSync(fd, header, 0, 4, 0);
        return (
          bytesRead === 4 &&
          header[0] === 0x50 &&
          header[1] === 0x4b &&
          header[2] === 0x03 &&
          header[3] === 0x04
        );
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  }

  interface ApkManifestInfo {
    version?: string;
    sizeBytes?: number;
    sha256?: string;
    builtAt?: string;
    signedMode?: string;
    fileName?: string;
  }

  function readApkManifest(): ApkManifestInfo | null {
    try {
      const manifestPath = path.resolve(process.cwd(), 'downloads', 'apk-manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ApkManifestInfo;
    } catch {
      return null;
    }
  }

  const apkShaCache = new Map<string, { mtimeMs: number; size: number; sha256: string }>();

  function computeApkSha256(filePath: string): string | null {
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0) return null;
      const cached = apkShaCache.get(filePath);
      if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
        return cached.sha256;
      }
      const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
      apkShaCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, sha256: hash });
      return hash;
    } catch {
      return null;
    }
  }

  function detectAndroidPackagingStatus(): {
    leanbackReady: boolean;
    workflowPresent: boolean;
    manifestPackageReady: boolean;
  } {
    let leanbackReady = false;
    let manifestPackageReady = false;
    try {
      const manifestXmlPath = path.resolve(
        process.cwd(),
        'android',
        'app',
        'src',
        'main',
        'AndroidManifest.xml'
      );
      if (fs.existsSync(manifestXmlPath)) {
        const xml = fs.readFileSync(manifestXmlPath, 'utf8');
        manifestPackageReady = true;
        leanbackReady =
          xml.includes('android.software.leanback') && xml.includes('LEANBACK_LAUNCHER');
      }
    } catch {
      // ignore read failure
    }
    let workflowPresent = false;
    try {
      const wfDir = path.resolve(process.cwd(), '.github', 'workflows');
      if (fs.existsSync(wfDir)) {
        const entries = fs.readdirSync(wfDir).filter((n) => /\.ya?ml$/i.test(n));
        workflowPresent = entries.some((name) => {
          const text = fs.readFileSync(path.join(wfDir, name), 'utf8');
          return /assembleRelease|build:apk|build-apk\.mjs|gradle/i.test(text);
        });
      }
    } catch {
      // ignore read failure
    }
    return { leanbackReady, workflowPresent, manifestPackageReady };
  }

  function detectAndroidBuildTools(): { javaAvailable: boolean; androidSdkPath: string | null } {
    const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    const javaAvailable = pathDirs.some((dir) => fs.existsSync(path.join(dir, 'java')));
    const sdkCandidates = [
      process.env.ANDROID_HOME,
      process.env.ANDROID_SDK_ROOT,
      '/opt/android-sdk',
      '/usr/lib/android-sdk',
      process.env.HOME ? path.join(process.env.HOME, 'Android', 'Sdk') : '',
    ].filter((v): v is string => Boolean(v && v.trim()));
    const androidSdkPath =
      sdkCandidates.find(
        (dir) =>
          fs.existsSync(dir) &&
          (fs.existsSync(path.join(dir, 'platforms')) || fs.existsSync(path.join(dir, 'build-tools')))
      ) || null;
    return { javaAvailable, androidSdkPath };
  }

  function resolveApkPath(): string | null {
    const candidates = [
      path.resolve(process.cwd(), 'downloads', 'dastaan-m-plus-release.apk'),
      path.resolve(process.cwd(), 'public', 'downloads', 'dastaan-m-plus-release.apk'),
      path.resolve(
        process.cwd(),
        'android',
        'app',
        'build',
        'outputs',
        'apk',
        'release',
        'app-release.apk'
      ),
    ];
    for (const candidate of candidates) {
      if (isValidApkArtifact(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function resolveExternalApkUrl(store: AppStoreData): string {
    const raw =
      cleanEnvSecret(store.appSettings?.apkDownloadUrl) ||
      cleanEnvSecret(process.env.APK_DOWNLOAD_URL);
    if (!raw) return '';
    const check = validateSafeExternalUrl(raw);
    return check.valid && check.url ? check.url.toString() : '';
  }

  // Health & integration readiness (never leaks credentials; uses cached read-only store)
  app.get('/api/health', async (req, res) => {
    const store = loadStoreReadOnly();
    const fbCfg = loadFirebaseConfig();
    const apkPath = resolveApkPath();
    const manifest = readApkManifest();
    const externalApkUrl = resolveExternalApkUrl(store);
    let smtpReady: boolean | undefined;
    let smtpError: string | undefined;
    if (req.query.checkSmtp === '1') {
      const smtpStatus = await verifySmtpConnection();
      smtpReady = smtpStatus.ok;
      if (!smtpStatus.ok && smtpStatus.error) {
        smtpError = smtpStatus.error;
      }
    }
    const ytConfigured = Boolean(
      cleanEnvSecret(process.env.YOUTUBE_API_KEY) ||
        cleanEnvSecret(process.env.YOUTUBE_DATA_API_KEY)
    );
    const packagingStatus = detectAndroidPackagingStatus();
    const resolvedApkSha256 = apkPath
      ? computeApkSha256(apkPath)
      : manifest?.sha256 || store.appSettings?.apkSha256 || null;
    res.json({
      status: 'ok',
      buildId: SERVER_BUILD_ID,
      catalogVersion: liveCatalogVersion,
      singleMode: true,
      firebaseConfigured: Boolean(fbCfg?.projectId && fbCfg?.apiKey),
      smtpConfigured: isSmtpConfigured(),
      ...(smtpReady !== undefined ? { smtpReady } : {}),
      ...(smtpError ? { smtpError } : {}),
      cloudflareConfigured: isCloudflareConfigured(),
      youtubeApiConfigured: ytConfigured,
      tmdbApiConfigured: Boolean(cleanEnvSecret(process.env.TMDB_API_KEY)),
      apkAvailable: Boolean(apkPath || externalApkUrl),
      apkExternalRedirect: Boolean(!apkPath && externalApkUrl),
      apkVersion: store.appSettings?.apkVersion || manifest?.version || APPROVED_APP_VERSION_NAME,
      apkSizeBytes: apkPath
        ? fs.statSync(apkPath).size
        : Number(manifest?.sizeBytes || store.appSettings?.apkSizeBytes || 0),
      apkSha256: resolvedApkSha256,
      leanbackReady: packagingStatus.leanbackReady,
      workflowPresent: packagingStatus.workflowPresent,
      apkBuiltAt: manifest?.builtAt || store.appSettings?.apkUpdatedAt,
      allowGuestLivePlayback: store.appSettings?.allowGuestLivePlayback !== false,
      updatePolicy: store.appSettings?.updatePolicy || 'optional',
      minSupportedVersion: store.appSettings?.minSupportedVersion || APPROVED_APP_VERSION_NAME,
    });
  });

  // Direct Android APK download endpoint (serves local verified .apk or redirects to admin-configured release URL)
  const sendApkHandler = (_req: Request, res: Response) => {
    const store = loadStore();
    const manifest = readApkManifest();
    const apkPath = resolveApkPath();
    if (apkPath) {
      const rawVer = (store.appSettings?.apkVersion || manifest?.version || APPROVED_APP_VERSION_NAME)
        .replace(/[^0-9A-Za-z._-]/g, '');
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Dastaan-M-Plus-${rawVer || 'V1.1'}-release.apk"`
      );
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(apkPath);
    }
    const externalApkUrl = resolveExternalApkUrl(store);
    if (externalApkUrl) {
      res.setHeader('Cache-Control', 'no-cache');
      return res.redirect(302, externalApkUrl);
    }
    return res.status(404).json({
      error:
        'No compiled APK artifact or release APK download URL is configured yet. Run npm run build:apk on an Android SDK build host/CI or configure the APK download URL in Admin Settings.',
    });
  };
  app.get('/api/download/apk', sendApkHandler);
  app.get('/downloads/dastaan-m-plus-release.apk', sendApkHandler);

  // SSRF-safe verified cast & poster image proxy fallback for hotlink-restricted CDN images
  const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
    'upload.wikimedia.org',
    'commons.wikimedia.org',
    'en.wikipedia.org',
    'image.tmdb.org',
    'static.tvmaze.com',
    'i.ytimg.com',
    'yt3.ggpht.com',
    'videodelivery.net',
  ]);
  function isAllowedImageProxyHost(hostname: string): boolean {
    const h = hostname.toLowerCase();
    return (
      ALLOWED_IMAGE_PROXY_HOSTS.has(h) ||
      h.endsWith('.videodelivery.net') ||
      h.endsWith('.cloudflarestream.com')
    );
  }

  // Serve locally persisted high-res uncropped posters, backdrops, cast portraits, and episode thumbnails
  app.get('/api/media/files/:filename', async (req, res) => {
    const filename = req.params.filename || '';
    const rawW = Number(req.query.w || 0);
    const widthHint = Number.isFinite(rawW) && rawW > 0 ? rawW : undefined;
    const acceptHeader = String(req.headers.accept || '').toLowerCase();
    const preferWebp = acceptHeader.includes('image/webp');

    let resolved = await resolveLocalMediaVariant(filename, {
      width: widthHint,
      preferWebp,
    });

    if (!resolved) {
      // Self-heal missing local image from preserved upstream URL / catalog episodes under store lock
      const healed = await withStoreLock(async () => {
        const st = loadStore();
        const attempt = await healLocalMediaFilenameFromStore(st, filename);
        if (attempt?.updatedStore) {
          saveStore(st);
        }
        return attempt;
      });
      if (healed) {
        resolved =
          (await resolveLocalMediaVariant(path.basename(healed.filePath), {
            width: widthHint,
            preferWebp,
          })) || { filePath: healed.filePath, contentType: healed.contentType };
      }
    }

    if (!resolved) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: 'Stored media image not found.' });
    }
    res.removeHeader('Pragma');
    res.setHeader('Content-Type', resolved.contentType);
    res.setHeader('Vary', 'Accept');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.sendFile(resolved.filePath);
  });

  app.post('/api/admin/media/heal-missing', requireAdmin, async (req: AuthedRequest, res) => {
    const maxItems = Math.min(200, Math.max(1, Number(req.body?.maxItems || 150)));
    const summary = await withStoreLock(async () => {
      const store = loadStore();
      const result = await recoverMissingLocalMediaFromStore(store, { maxItems });
      if (result.recoveredPosters + result.recoveredBackdrops + result.recoveredCast > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'heal_missing_media',
          'system',
          'media',
          'Media Asset Recovery',
          `Recovered ${result.recoveredPosters} posters, ${result.recoveredBackdrops} backdrops, ${result.recoveredCast} cast photos (${result.stillMissing} still unavailable).`
        );
        saveStore(store);
      }
      return result;
    });
    return res.json({ ok: true, ...summary });
  });

  app.post('/api/admin/media/import-url', requireAdmin, async (req: AuthedRequest, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const rawKind = typeof req.body?.kind === 'string' ? req.body.kind.trim().toLowerCase() : 'poster';
    const kind: 'poster' | 'backdrop' | 'cast' =
      rawKind === 'backdrop' ? 'backdrop' : rawKind === 'cast' ? 'cast' : 'poster';

    if (!rawUrl) {
      return res.status(400).json({ error: 'Please paste a direct image URL (https://...).' });
    }
    if (rawUrl.startsWith('/api/media/files/')) {
      return res.json({ ok: true, url: rawUrl, storedLocally: true, message: 'Image is already saved permanently.' });
    }

    const check = validateSafeExternalUrl(rawUrl);
    if (!check.valid || !check.url) {
      return res.status(400).json({ error: check.reason || 'Please provide a valid public HTTP/HTTPS image URL.' });
    }

    const hostname = check.url.hostname.toLowerCase();
    const fullLower = check.url.toString().toLowerCase();
    if (
      /(?:^|\.)google\.[^/]+$/.test(hostname) &&
      (check.url.pathname.startsWith('/search') ||
        check.url.pathname.startsWith('/imgres') ||
        check.url.pathname.startsWith('/url'))
    ) {
      return res.status(400).json({
        error:
          'That is a Google Search results page link, not a direct image URL. Right-click the actual image and copy the direct image address ending in .jpg, .png, or .webp.',
      });
    }
    if (
      /(?:bing\.com\/images\/search|duckduckgo\.com\/.*ia=images|images\.search\.yahoo\.com)/i.test(
        fullLower
      )
    ) {
      return res.status(400).json({
        error:
          'That is a search results webpage link, not a direct image file. Paste a direct .jpg, .jpeg, .png, or .webp image URL.',
      });
    }
    const isPrivateOrLocal =
      hostname === 'localhost' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname === '::1' ||
      hostname === '[::1]' ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^169\.254\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(hostname) ||
      /^0\./.test(hostname);
    if (isPrivateOrLocal) {
      return res.status(400).json({ error: 'Private or internal network addresses are not allowed.' });
    }

    try {
      const upstream = await fetch(check.url.toString(), {
        redirect: 'follow',
        headers: {
          'User-Agent': 'DastaanMPlus/1.0 (+https://dastaanmplus.app)',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!upstream.ok) {
        return res.status(400).json({
          error: `Could not download image (remote server returned HTTP ${upstream.status}). Try a direct .jpg/.png/.webp image link.`,
        });
      }
      const finalParsed = new URL(upstream.url || check.url.toString());
      const finalCheck = validateSafeExternalUrl(finalParsed.toString());
      if (!finalCheck.valid) {
        return res.status(400).json({ error: 'Image redirect pointed to an unsupported address.' });
      }
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
        return res.status(400).json({
          error:
            'The pasted URL returned an HTML webpage instead of an image file. Please paste a direct .jpg, .jpeg, .png, or .webp image URL.',
        });
      }
      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > 12 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image is too large (maximum 12 MB).' });
      }

      const arrayBuf = await upstream.arrayBuffer();
      const bytes = Buffer.from(arrayBuf);
      if (bytes.length < 128) {
        return res.status(400).json({ error: 'Downloaded file is too small or empty.' });
      }
      if (bytes.length > 12 * 1024 * 1024) {
        return res.status(400).json({ error: 'Image exceeds the 12 MB limit.' });
      }

      const headText = bytes.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
      if (headText.startsWith('<!doctype') || headText.startsWith('<html')) {
        return res.status(400).json({
          error:
            'The URL returned an HTML page instead of an image file. Paste a direct .jpg, .jpeg, .png, or .webp image URL.',
        });
      }

      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      const isPng =
        bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const isGif = bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
      const isWebp =
        bytes.slice(0, 4).toString('ascii') === 'RIFF' &&
        bytes.slice(8, 12).toString('ascii') === 'WEBP';
      const isAvif =
        bytes.length >= 12 && bytes.slice(4, 8).toString('ascii') === 'ftyp' &&
        /avif|avis|heic|mif1/i.test(bytes.slice(8, 12).toString('ascii'));
      const mimeOk = contentType.startsWith('image/') && !contentType.includes('svg');
      if (!(isJpeg || isPng || isGif || isWebp || isAvif) && !mimeOk) {
        return res.status(400).json({
          error: 'The link did not return a valid image file (JPG, JPEG, PNG, or WebP).',
        });
      }

      const savedUrl = await saveRemoteImageToLocalStorage(check.url.toString(), kind, {
        bypassSoftCap: true,
      });
      const cacheStats = getLocalMediaCacheStats();
      const storedLocally = savedUrl.startsWith('/api/media/files/');
      return res.json({
        ok: true,
        url: savedUrl || check.url.toString(),
        originalUrl: check.url.toString(),
        storedLocally,
        sizeBytes: bytes.length,
        cacheAtCap: cacheStats.atCap,
        message: storedLocally
          ? 'Image validated and saved permanently in Dastaan M+ storage.'
          : 'Image validated and linked to verified image URL.',
      });
    } catch (err) {
      return res.status(400).json({
        error:
          err instanceof Error && err.name === 'TimeoutError'
            ? 'Image download timed out. Please try a faster direct image URL.'
            : 'Could not reach the image URL. Check that it is a public direct image link.',
      });
    }
  });

  app.post('/api/admin/media/upload', requireAdmin, async (req: AuthedRequest, res) => {
    const rawKind = typeof req.body?.kind === 'string' ? req.body.kind.trim().toLowerCase() : 'poster';
    const kind: 'poster' | 'backdrop' | 'cast' =
      rawKind === 'backdrop' ? 'backdrop' : rawKind === 'cast' ? 'cast' : 'poster';
    const rawInput =
      typeof req.body?.dataUrl === 'string'
        ? req.body.dataUrl
        : typeof req.body?.dataBase64 === 'string'
          ? req.body.dataBase64
          : '';
    if (!rawInput.trim()) {
      return res.status(400).json({ error: 'Please select a valid JPG, JPEG, PNG, or WebP image file.' });
    }
    const cleanB64 = rawInput.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();
    if (!cleanB64) {
      return res.status(400).json({ error: 'Invalid uploaded image encoding.' });
    }
    try {
      const buf = Buffer.from(cleanB64, 'base64');
      const saved = await saveUploadedImageBufferToLocalStorage(buf, kind);
      return res.json({
        ok: true,
        url: saved.url,
        mimeType: saved.mimeType,
        sizeBytes: saved.sizeBytes,
        storedLocally: true,
        message: 'Image uploaded and saved permanently in Dastaan M+ storage.',
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not save uploaded image file.',
      });
    }
  });

  app.get('/api/media/image-proxy', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      return res.status(400).json({ error: 'url query parameter is required.' });
    }
    const check = validateSafeExternalUrl(rawUrl);
    if (!check.valid || !check.url) {
      return res.status(400).json({ error: check.reason || 'Invalid image URL.' });
    }
    if (check.url.protocol !== 'https:' || !isAllowedImageProxyHost(check.url.hostname)) {
      return res.status(403).json({ error: 'Image host is not in the verified media allowlist.' });
    }

    try {
      const upstream = await fetch(check.url.toString(), {
        headers: {
          'User-Agent': 'DastaanMPlus/1.0 (https://dastaanmplus.app)',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        return res.status(502).json({ error: `Upstream image returned HTTP ${upstream.status}.` });
      }
      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/')) {
        return res.status(415).json({ error: 'Upstream resource is not an image.' });
      }
      const lenHeader = Number(upstream.headers.get('content-length') || '0');
      if (lenHeader > 5 * 1024 * 1024) {
        return res.status(413).json({ error: 'Image exceeds 5MB limit.' });
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
        return res.status(413).json({ error: 'Invalid image payload size.' });
      }
      res.setHeader('Content-Type', contentType.split(';')[0]);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.send(buf);
    } catch {
      return res.status(502).json({ error: 'Unable to retrieve image from upstream source.' });
    }
  });

  function dedupeRecordsById<T extends { id: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }

  function isExcludedShortsOrClipContent(item: MediaContent): boolean {
    if (item.type !== 'drama') return false;
    return classifyYouTubePlaylistTitle(item.title || '').category === 'exclude';
  }

  function isExcludedShortsEpisode(
    ep: Episode,
    parentType?: MediaContent['type']
  ): boolean {
    return isShortOrNonEpisodeVideo({
      title: ep.title,
      description: ep.description,
      url: ep.source?.url || ep.sourceReference,
      playlistMode: parentType === 'ost' ? 'ost' : parentType === 'movie' ? 'movie' : 'drama',
    });
  }

  function normalizePublicContentItem(
    c: MediaContent,
    epDatesByContent: Map<string, string[]>,
    epCountByContent?: Map<string, number>
  ): MediaContent {
    const epDates = epDatesByContent.get(c.id) || [];
    const computedStatus =
      c.type === 'drama' && !c.statusLockedByAdmin
        ? inferDramaReleaseStatus({
            currentStatus: c.releaseStatus,
            statusLockedByAdmin: c.statusLockedByAdmin,
            releaseDate: c.releaseDate,
            releaseDateConfirmed: c.releaseDateConfirmed,
            episodeDates: epDates,
          })
        : computeAutomaticReleaseStatus(
            c.releaseStatus,
            c.releaseDate,
            c.releaseDateConfirmed
          );
    // Broadcast schedule applies to actively On Air / Releasing Today dramas
    const keepSchedule = computedStatus === 'on_air' || computedStatus === 'releasing_today';
    const reviewEval =
      c.type === 'drama' && computedStatus === 'on_air' && c.statusReviewFlag !== null
        ? evaluateDramaStaleOnAirReview({ ...c, releaseStatus: computedStatus }, epDates)
        : { statusReviewFlag: c.statusReviewFlag ?? null, statusReviewReason: c.statusReviewReason };
    const cleanTitle =
      c.type === 'drama' && c.title
        ? stripScheduleAndChannelSuffixes(c.title) || c.title
        : c.title;
    const epCount = epCountByContent?.get(c.id);
    return {
      ...c,
      title: cleanTitle,
      releaseStatus: computedStatus,
      broadcastSchedule: keepSchedule ? c.broadcastSchedule : undefined,
      statusReviewFlag: reviewEval.statusReviewFlag,
      statusReviewReason: reviewEval.statusReviewReason,
      ...(typeof epCount === 'number' ? { episodeCount: epCount } : {}),
    };
  }

  const USERNAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
  const PLAY_DEDUPE_WINDOW_MS = 10 * 60 * 1000;
  const playDedupMap = new Map<string, number>();

  function hasCompletedCustomUsername(user: {
    customUsernameSet?: boolean;
    displayName?: string;
    lastUsernameChangedAt?: string;
  }): boolean {
    const dn = (user.displayName || '').trim();
    const validName = Boolean(dn && !dn.includes('@') && dn.length >= 1 && dn.length <= 10 && dn !== 'Member');
    if (!validName) return false;
    if (user.customUsernameSet === true) return true;
    // Safe backward-compatible migration: if an existing record already recorded a username change timestamp
    // alongside a valid custom name (<=10 chars, non-email, not 'Member'), treat setup as completed.
    if (user.lastUsernameChangedAt && Number.isFinite(Date.parse(user.lastUsernameChangedAt))) {
      return true;
    }
    return false;
  }

  function getUsernameCooldownState(user: {
    customUsernameSet?: boolean;
    lastUsernameChangedAt?: string;
  }) {
    const lastIso = user.lastUsernameChangedAt;
    // 7-day cooldown applies ONLY to optional future changes after initial setup is permanently complete.
    if (user.customUsernameSet !== true || !lastIso) {
      return {
        lastUsernameChangedAt: user.customUsernameSet === true ? lastIso : undefined,
        nextUsernameChangeAt: undefined,
        canChangeUsername: true,
      };
    }
    const lastMs = Date.parse(lastIso);
    if (!Number.isFinite(lastMs)) {
      return {
        lastUsernameChangedAt: lastIso,
        nextUsernameChangeAt: undefined,
        canChangeUsername: true,
      };
    }
    const nextMs = lastMs + USERNAME_COOLDOWN_MS;
    const canChange = Date.now() >= nextMs;
    return {
      lastUsernameChangedAt: lastIso,
      nextUsernameChangeAt: canChange ? undefined : new Date(nextMs).toISOString(),
      canChangeUsername: canChange,
    };
  }

  function computeRealRankings(
    store: AppStoreData,
    publicContent: ReturnType<typeof normalizePublicContentItem>[],
    publicEpisodes: AppStoreData['episodes']
  ) {
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const w7Start = nowMs - 7 * dayMs;
    const w14Start = nowMs - 14 * dayMs;

    const recent7dByContent = new Map<string, number>();
    const prev7dByContent = new Map<string, number>();
    const decayedByContent = new Map<string, number>();
    const recent7dByEp = new Map<string, number>();
    const decayedByEp = new Map<string, number>();

    for (const evt of store.analytics?.recentPlayEvents || []) {
      const ts = Date.parse(evt.timestamp);
      if (!Number.isFinite(ts)) continue;
      if (ts >= w7Start) {
        recent7dByContent.set(evt.contentId, (recent7dByContent.get(evt.contentId) || 0) + 1);
        const ageDays = Math.max(0, (nowMs - ts) / dayMs);
        const weight = Math.exp(-ageDays * 0.25);
        decayedByContent.set(evt.contentId, (decayedByContent.get(evt.contentId) || 0) + weight);
        if (evt.episodeId) {
          recent7dByEp.set(evt.episodeId, (recent7dByEp.get(evt.episodeId) || 0) + 1);
          decayedByEp.set(evt.episodeId, (decayedByEp.get(evt.episodeId) || 0) + weight);
        }
      } else if (ts >= w14Start) {
        prev7dByContent.set(evt.contentId, (prev7dByContent.get(evt.contentId) || 0) + 1);
      }
    }

    const engagementByContent = new Map<string, number>();
    for (const u of store.users || []) {
      const seenWatch = new Set<string>();
      for (const w of u.watchlist || []) {
        if (!seenWatch.has(w.contentId)) {
          seenWatch.add(w.contentId);
          engagementByContent.set(w.contentId, (engagementByContent.get(w.contentId) || 0) + 2);
        }
      }
      const seenHist = new Set<string>();
      for (const h of u.history || []) {
        if (h.progressSeconds >= 15 && !seenHist.has(h.contentId)) {
          seenHist.add(h.contentId);
          engagementByContent.set(
            h.contentId,
            (engagementByContent.get(h.contentId) || 0) + (h.completed ? 3 : 1.5)
          );
        }
      }
    }

    const scoreContent = (c: (typeof publicContent)[number]) => {
      const recent7d = recent7dByContent.get(c.id) || 0;
      const prev7d = prev7dByContent.get(c.id) || 0;
      const decayed = decayedByContent.get(c.id) || 0;
      const growth = Math.max(0, recent7d - prev7d);
      const engagement = engagementByContent.get(c.id) || 0;
      const views = Number(c.viewCount || 0);
      const score = Number(
        (decayed * 10 + growth * 6 + engagement * 2 + Math.log1p(Math.max(0, views)) * 1.5).toFixed(
          2
        )
      );
      return { recent7d, prev7d, score, views };
    };

    const enrichedContent = publicContent.map((c) => {
      const m = scoreContent(c);
      return {
        ...c,
        recentViews7d: m.recent7d,
        recentViewsPrev7d: m.prev7d,
        trendingScore: m.score,
      };
    });

    const contentTypeMap = new Map(enrichedContent.map((c) => [c.id, c.type]));
    const enrichedEpisodes = publicEpisodes.map((ep) => {
      const r7 = recent7dByEp.get(ep.id) || 0;
      const dec = decayedByEp.get(ep.id) || 0;
      const views = Number(ep.viewCount || 0);
      const score = Number((dec * 10 + Math.log1p(Math.max(0, views)) * 2).toFixed(2));
      return { ...ep, recentViews7d: r7, trendingScore: score };
    });

    const dramas = enrichedContent.filter((c) => c.type === 'drama');
    const movies = enrichedContent.filter(
      (c) => c.type === 'movie' && !isMoviePromoOrClipTitle(c.title, c.description || '')
    );

    const trendingDramas = [...dramas]
      .sort((a, b) => {
        if ((b.trendingScore || 0) !== (a.trendingScore || 0)) {
          return (b.trendingScore || 0) - (a.trendingScore || 0);
        }
        if ((b.viewCount || 0) !== (a.viewCount || 0)) {
          return (b.viewCount || 0) - (a.viewCount || 0);
        }
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      })
      .slice(0, 15)
      .map((c) => ({
        id: c.id,
        score: c.trendingScore || 0,
        recentViews7d: c.recentViews7d || 0,
        recentViewsPrev7d: c.recentViewsPrev7d || 0,
        viewCount: c.viewCount || 0,
      }));

    const trendingMovies = [...movies]
      .sort((a, b) => {
        if ((b.trendingScore || 0) !== (a.trendingScore || 0)) {
          return (b.trendingScore || 0) - (a.trendingScore || 0);
        }
        if ((b.viewCount || 0) !== (a.viewCount || 0)) {
          return (b.viewCount || 0) - (a.viewCount || 0);
        }
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      })
      .slice(0, 15)
      .map((c) => ({
        id: c.id,
        score: c.trendingScore || 0,
        recentViews7d: c.recentViews7d || 0,
        recentViewsPrev7d: c.recentViewsPrev7d || 0,
        viewCount: c.viewCount || 0,
      }));

    const mostViewedDramas = dramas
      .filter((c) => (c.viewCount || 0) > 0)
      .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
      .slice(0, 15)
      .map((c) => ({ id: c.id, viewCount: c.viewCount || 0 }));

    const mostViewedMovies = movies
      .filter((c) => (c.viewCount || 0) > 0)
      .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
      .slice(0, 15)
      .map((c) => ({ id: c.id, viewCount: c.viewCount || 0 }));

    const topViewedEpisodes = enrichedEpisodes
      .filter((ep) => contentTypeMap.get(ep.contentId) === 'drama' && (ep.viewCount || 0) > 0)
      .sort((a, b) => {
        if ((b.viewCount || 0) !== (a.viewCount || 0)) {
          return (b.viewCount || 0) - (a.viewCount || 0);
        }
        return (b.recentViews7d || 0) - (a.recentViews7d || 0);
      })
      .slice(0, 12);

    const hasRealViewData =
      enrichedContent.some((c) => (c.viewCount || 0) > 0 || (c.trendingScore || 0) > 0) ||
      (store.analytics?.recentPlayEvents?.length || 0) > 0;
    const hasRealEpisodeViews = topViewedEpisodes.length > 0;

    return {
      enrichedContent,
      enrichedEpisodes,
      rankings: {
        topViewedEpisodes,
        mostViewedDramas,
        mostViewedMovies,
        trendingDramas,
        trendingMovies,
        hasRealViewData,
        hasRealEpisodeViews,
        updatedAt: new Date(nowMs).toISOString(),
      },
    };
  }

  function buildPublicCatalogSnapshot(store: AppStoreData) {
    const epDatesByContent = new Map<string, string[]>();
    const epCountByContent = new Map<string, number>();
    for (const ep of store.episodes) {
      if (isPubliclyVisible(ep)) {
        epCountByContent.set(ep.contentId, (epCountByContent.get(ep.contentId) || 0) + 1);
      }
      if (!ep.releaseDate) continue;
      const arr = epDatesByContent.get(ep.contentId);
      if (arr) arr.push(ep.releaseDate);
      else epDatesByContent.set(ep.contentId, [ep.releaseDate]);
    }

    const baseContent = dedupeRecordsById(
      store.content
        .filter((c) => isPubliclyVisible(c) && !isExcludedShortsOrClipContent(c))
        .map((c) => normalizePublicContentItem(c, epDatesByContent, epCountByContent))
    );
    const publishedIds = new Set(baseContent.map((c) => c.id));
    const contentTypeById = new Map(baseContent.map((c) => [c.id, c.type]));
    const bannerDramaIds = Array.from(
      new Set((store.bannerDramaIds || []).filter((id) => publishedIds.has(id)))
    );
    const baseEpisodes = dedupeRecordsById(
      store.episodes
        .filter(
          (ep) =>
            publishedIds.has(ep.contentId) &&
            isPubliclyVisible(ep) &&
            !isExcludedShortsEpisode(ep, contentTypeById.get(ep.contentId))
        )
        .map((ep) => ({
          ...ep,
          releaseStatus: computeAutomaticReleaseStatus(
            ep.releaseStatus,
            ep.releaseDate,
            ep.releaseDateConfirmed
          ),
        }))
    );
    const promos = dedupeRecordsById(
      store.promos
        .filter((p) => isPubliclyVisible(p))
        .sort((a, b) =>
          (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || '')
        )
        .map((p) => ({
          ...p,
          releaseStatus: computeAutomaticReleaseStatus(
            p.releaseStatus,
            p.releaseDate,
            p.releaseDateConfirmed
          ),
        }))
    );
    const channels = dedupeRecordsById(store.channels.filter((ch) => isPubliclyVisible(ch)));
    const notifications = store.notifications.filter((n) => n.verified).slice(0, 30);
    const { enrichedContent, enrichedEpisodes, rankings } = computeRealRankings(
      store,
      baseContent,
      baseEpisodes
    );
    return {
      content: enrichedContent,
      episodes: enrichedEpisodes,
      promos,
      channels,
      bannerDramaIds,
      notifications,
      rankings,
    };
  }

  // --- Public Catalog, Rankings & Search ---
  app.get('/api/rankings', (_req, res) => {
    const store = loadStoreReadOnly();
    const snap = buildPublicCatalogSnapshot(store);
    res.json({
      ...snap.rankings,
      signature: computeCatalogSignature(store),
    });
  });

  app.get('/api/catalog', (req, res) => {
    const store = loadStoreReadOnly();
    const signature = computeCatalogSignature(store);
    const reqSig = typeof req.query.signature === 'string' ? req.query.signature.trim() : '';
    const reqSinceRaw = typeof req.query.since === 'string' ? req.query.since.trim() : '';
    const slimMode =
      String(req.query.slim || '') === '1' || String(req.query.slim || '') === 'true';
    const serverTime = new Date().toISOString();

    const snap = getCachedPublicCatalogSnapshot(store, signature);

    const top10Suggested = resolveTop10SuggestedDramas(store).items;
    const homePopular = resolveHomePopularDramas(store, 15);
    const latestOnAirEpisodes = buildLatestOnAirEpisodes(store, 20);

    // Fix: check signature match FIRST even when ?since= is also sent, so unchanged syncs return ~200 bytes!
    if (reqSig && reqSig === signature) {
      recordCachedHit();
      res.setHeader('X-Dastaan-Cache', 'HIT');
      return res.json({
        unchanged: true,
        buildId: SERVER_BUILD_ID,
        catalogVersion: liveCatalogVersion,
        signature,
        bannerDramaIds: snap.bannerDramaIds,
        top10Suggested,
        homePopular,
        latestOnAirEpisodes,
        rankings: snap.rankings,
        notifications: snap.notifications,
        serverTime,
      });
    }

    if (reqSinceRaw) {
      const sinceMs = Date.parse(reqSinceRaw);
      if (Number.isFinite(sinceMs)) {
        const isChanged = (iso?: string) => {
          if (!iso) return true;
          const t = Date.parse(iso);
          return !Number.isFinite(t) || t >= sinceMs - 5000;
        };
        return res.json({
          incremental: true,
          buildId: SERVER_BUILD_ID,
          catalogVersion: liveCatalogVersion,
          signature,
          content: snap.content.filter((c) => isChanged(c.updatedAt) || isChanged(c.createdAt)),
          episodes: snap.episodes.filter((ep) => isChanged(ep.updatedAt)),
          promos: [],
          channels: snap.channels.filter((ch) => isChanged(ch.updatedAt)),
          bannerDramaIds: snap.bannerDramaIds,
          top10Suggested,
          latestOnAirEpisodes,
          notifications: snap.notifications,
          rankings: snap.rankings,
          serverTime,
        });
      }
    }

    const totalPublishedEpisodes = snap.episodes.length;
    const responseEpisodes = slimMode
      ? [...snap.episodes]
          .sort((a, b) => (b.releaseDate || b.updatedAt || '').localeCompare(a.releaseDate || a.updatedAt || ''))
          .slice(0, 120)
      : snap.episodes;

    res.json({
      buildId: SERVER_BUILD_ID,
      catalogVersion: liveCatalogVersion,
      signature,
      slim: slimMode,
      totalPublishedEpisodes,
      content: snap.content,
      episodes: responseEpisodes,
      latestOnAirEpisodes,
      top10Suggested,
      homePopular,
      promos: [],
      channels: snap.channels,
      bannerDramaIds: snap.bannerDramaIds,
      notifications: snap.notifications,
      rankings: snap.rankings,
      serverTime,
    });
  });

  // Public cursor-paginated episodes for a single drama/title (scales to 20K–30K+ episodes/channel)
  app.get('/api/content/:id/episodes', (req, res) => {
    const requestedId = String(req.params.id || '').trim();
    if (!requestedId) return res.status(400).json({ error: 'Content ID is required.' });
    const store = loadStoreReadOnly();
    const parent =
      store.content.find((c) => c.id === requestedId) ||
      store.content.find(
        (c) => Array.isArray(c.mergedFromIds) && c.mergedFromIds.includes(requestedId)
      );
    if (!parent || !isPubliclyVisible(parent)) {
      return res.status(404).json({ error: 'Published title not found.' });
    }
    const contentId = parent.id;
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : undefined;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const result = queryEpisodesIndexed(store.episodes, {
      contentId,
      status: 'published',
      publishedOnly: true,
      q: q || undefined,
      page,
      limit,
      cursor,
    });

    const filteredItems = result.items.filter((ep) => !isExcludedShortsEpisode(ep, parent.type));
    res.json({
      contentId,
      requestedId,
      items: filteredItems,
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
      queryTimeMs: result.queryTimeMs,
    });
  });

  app.get('/api/catalog/version', (_req, res) => {
    const store = loadStoreReadOnly();
    const sig = computeCatalogSignature(store);
    const envInfo = getRuntimeEnvironmentInfo();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      catalogVersion: liveCatalogVersion,
      version: liveCatalogVersion,
      signature: sig,
      catalogSignature: sig,
      revision: store.storeMeta?.revision ?? 0,
      schemaVersion: store.storeMeta?.schemaVersion ?? store.version,
      environment: envInfo.environment,
      projectId: envInfo.projectId,
      databaseId: envInfo.databaseId,
      lastModifiedAt: store.storeMeta?.lastModifiedAt || null,
      lastModifiedOrigin: store.storeMeta?.lastModifiedOrigin || envInfo.environment,
    });
  });

  // Authoritative backend identity & sync status (non-sensitive; used by Owner panel & diagnostics)
  app.get('/api/sync/status', (_req, res) => {
    const store = loadStoreReadOnly();
    const envInfo = getRuntimeEnvironmentInfo();
    const sig = computeCatalogSignature(store);
    const rl = getRateLimitDiagnosticsSnapshot();
    const dramaCount = store.content.filter((c) => c.type === 'drama').length;
    const movieCount = store.content.filter((c) => c.type === 'movie').length;
    const ostCount = store.content.filter((c) => c.type === 'ost').length;
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      environment: envInfo.environment,
      serviceName: envInfo.serviceName || null,
      projectId: envInfo.projectId,
      databaseId: envInfo.databaseId,
      revision: store.storeMeta?.revision ?? 0,
      schemaVersion: store.storeMeta?.schemaVersion ?? store.version,
      catalogVersion: liveCatalogVersion,
      signature: sig,
      lastModifiedAt: store.storeMeta?.lastModifiedAt || null,
      lastModifiedBy: store.storeMeta?.lastModifiedBy || null,
      lastModifiedOrigin: store.storeMeta?.lastModifiedOrigin || envInfo.environment,
      counts: {
        content: store.content.length,
        dramas: dramaCount,
        movies: movieCount,
        osts: ostCount,
        episodes: store.episodes.length,
        promos: store.promos.length,
        channels: store.channels.length,
        banners: store.bannerDramaIds.length,
        users: store.users.length,
      },
      rateLimitSummary: {
        total429s: rl.rateLimited429Count ?? 0,
        windowMinutes: Math.max(1, Math.round((rl.uptimeSeconds ?? 0) / 60)),
      },
      syncArchitectureNote:
        'Owner catalog changes replicate live to all tabs, users, and AI Studio Preview via shared Firestore live overlay. Application code/UI changes still require republishing.',
    });
  });

  // Owner-only authoritative snapshot export with SHA-256 checksum & revision metadata
  app.post('/api/admin/sync/export-snapshot', requireAdmin, (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const envInfo = getRuntimeEnvironmentInfo();
    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: req.adminSession!.email,
      sourceEnvironment: envInfo.environment,
      serviceName: envInfo.serviceName || null,
      projectId: envInfo.projectId,
      databaseId: envInfo.databaseId,
      revision: store.storeMeta?.revision ?? 0,
      schemaVersion: store.storeMeta?.schemaVersion ?? store.version,
      store: {
        ...store,
        // Never leak server-only API secrets in exported sync snapshots
        sourceSecrets: undefined,
      },
    };
    const serialized = JSON.stringify(payload);
    const sha256 = crypto.createHash('sha256').update(serialized).digest('hex');
    const includeFull = Boolean(req.body?.includeFull);
    if (!includeFull) {
      res.json({
        ok: true,
        sha256,
        sizeBytes: Buffer.byteLength(serialized, 'utf8'),
        revision: payload.revision,
        environment: envInfo.environment,
        projectId: envInfo.projectId,
        databaseId: envInfo.databaseId,
        counts: {
          content: store.content.length,
          episodes: store.episodes.length,
          promos: store.promos.length,
          channels: store.channels.length,
          banners: store.bannerDramaIds.length,
        },
      });
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('X-Dastaan-Snapshot-Sha256', sha256);
    res.send(serialized);
  });

  // Owner-only conflict-guarded authoritative snapshot apply (blocks stale Preview overwriting newer Production)
  app.post('/api/admin/sync/apply-authoritative', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const incomingRaw = req.body?.store;
      const incomingRevision =
        typeof req.body?.revision === 'number' && Number.isFinite(req.body.revision)
          ? Math.floor(req.body.revision)
          : 0;
      const sourceOrigin =
        req.body?.sourceEnvironment === 'production' || req.body?.sourceEnvironment === 'preview'
          ? req.body.sourceEnvironment
          : 'sync_apply';
      const force = Boolean(req.body?.force);

      const checked = validateStoreStructure(incomingRaw);
      if (!checked.ok || !checked.data) {
        res.status(400).json({
          ok: false,
          error: `Invalid authoritative snapshot: ${checked.errors.join(' ')}`,
        });
        return;
      }

      const currentReadOnly = loadStoreReadOnly();
      const currentRevision = currentReadOnly.storeMeta?.revision ?? 0;

      if (!force && incomingRevision > 0 && currentRevision > 0 && incomingRevision < currentRevision) {
        res.status(409).json({
          ok: false,
          conflict: true,
          currentRevision,
          incomingRevision,
          error: `Rejected stale snapshot (incoming rev ${incomingRevision} < current rev ${currentRevision}) to prevent overwriting newer data.`,
        });
        return;
      }

      const envInfo = getRuntimeEnvironmentInfo();
      const safetyBackup = await ensureVerifiedPreOperationBackup('pre_restore');

      await withStoreLock(() => {
        const live = loadStore();
        // Preserve server-only secrets & admin credential if snapshot omitted them
        const merged: AppStoreData = {
          ...checked.data!,
          sourceSecrets: live.sourceSecrets,
          adminCredential: checked.data!.adminCredential || live.adminCredential,
        };
        addAuditLog(
          merged,
          req.adminSession!.email,
          'sync_apply_authoritative',
          'system',
          `rev_${incomingRevision || live.storeMeta?.revision || 0}`,
          `Authoritative Sync (${sourceOrigin} -> ${envInfo.environment})`,
          `Applied authoritative snapshot (${merged.content.length} titles, ${merged.episodes.length} episodes). Pre-sync backup: ${safetyBackup.fileName}.`
        );
        saveStore(merged, {
          allowCatalogDrop: force,
          modifiedBy: req.adminSession!.email,
          modifiedOrigin: sourceOrigin,
          preserveRevision: Math.max(currentRevision + 1, incomingRevision),
        });
      });

      invalidateEpisodeIndex();
      broadcastCatalogUpdate('sync_apply_authoritative');
      res.json({
        ok: true,
        appliedAt: new Date().toISOString(),
        backupFile: safetyBackup.fileName,
        revision: Math.max(currentRevision + 1, incomingRevision),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to apply authoritative snapshot.',
      });
    }
  });

  // Per-User Personalized Smart Shuffle (Sections 18 & 19)
  // Keyed strictly by authenticated UID (or isolated client visitorId); NEVER leaks another user's watch history;
  // NEVER shuffles main Home page banners (banners remain Owner-controlled).
  app.get('/api/catalog/personalized-home', async (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const authUser = await resolveUserAuth(req).catch(() => null);
    const storedUser = authUser ? store.users.find((u) => u.uid === authUser.uid) : undefined;
    const visitorId =
      typeof req.query.visitorId === 'string' && req.query.visitorId.trim()
        ? req.query.visitorId.trim().slice(0, 80)
        : String(req.headers['x-visitor-id'] || '').trim().slice(0, 80) || 'default';
    const rotationMinutes = Math.min(
      1440,
      Math.max(5, Number(req.query.rotationMinutes) || Number((store.appSettings as { smartShuffleMinutes?: number } | undefined)?.smartShuffleMinutes) || 60)
    );
    const payload = buildPersonalizedHomeOrder(store, {
      user: storedUser,
      visitorId,
      rotationMinutes,
    });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(payload);
  });

  // Paginated Episodes endpoint (supports 17,000+ episodes smoothly without blocking initial catalog)
  app.get('/api/episodes', (req, res) => {
    const contentId = typeof req.query.contentId === 'string' ? req.query.contentId.trim() : '';
    const onAirOnly = String(req.query.onAirOnly || '') === '1' || String(req.query.onAirOnly || '') === 'true';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 30) || 30));

    const store = loadStoreReadOnly();
    const publicDramas = store.content.filter(
      (c) =>
        isPubliclyVisible(c) &&
        !isExcludedShortsOrClipContent(c) &&
        (!contentId ? c.type === 'drama' : c.id === contentId) &&
        (!onAirOnly || c.releaseStatus === 'on_air' || c.releaseStatus === 'releasing_today')
    );
    const dramaMap = new Map(publicDramas.map((d) => [d.id, d]));

    let filtered = dedupeRecordsById(
      store.episodes.filter(
        (ep) =>
          dramaMap.has(ep.contentId) &&
          isPubliclyVisible(ep) &&
          !isExcludedShortsEpisode(ep)
      )
    );

    if (q) {
      filtered = filtered.filter((ep) => {
        const parent = dramaMap.get(ep.contentId);
        return (
          ep.title.toLowerCase().includes(q) ||
          ep.description.toLowerCase().includes(q) ||
          Boolean(parent && parent.title.toLowerCase().includes(q))
        );
      });
    }

    // Sort newest/most recent episodes first for global feed, or S/E order when scoped to one drama
    filtered.sort((a, b) => {
      if (contentId) {
        if (a.seasonNumber !== b.seasonNumber) return a.seasonNumber - b.seasonNumber;
        return a.episodeNumber - b.episodeNumber;
      }
      return (b.releaseDate || b.updatedAt || '').localeCompare(a.releaseDate || a.updatedAt || '');
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * limit;
    const items = filtered.slice(offset, offset + limit).map((ep) => {
      const parent = dramaMap.get(ep.contentId);
      return {
        ...ep,
        dramaTitle: parent?.title || '',
        dramaPosterUrl: parent?.posterUrl || '',
      };
    });

    res.json({
      items,
      total,
      page: safePage,
      limit,
      totalPages,
      hasMore: safePage < totalPages,
    });
  });

  app.get('/api/search', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const type = typeof req.query.type === 'string' ? req.query.type : 'all';
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim().toLowerCase() : '';

    const store = loadStore();
    const epDatesByContent = new Map<string, string[]>();
    for (const ep of store.episodes) {
      if (!ep.releaseDate) continue;
      const arr = epDatesByContent.get(ep.contentId);
      if (arr) arr.push(ep.releaseDate);
      else epDatesByContent.set(ep.contentId, [ep.releaseDate]);
    }
    const publicContent = dedupeRecordsById(
      store.content
        .filter((c) => isPubliclyVisible(c) && !isExcludedShortsOrClipContent(c))
        .map((c) => normalizePublicContentItem(c, epDatesByContent))
    );
    const publishedIds = new Set(publicContent.map((c) => c.id));
    const contentById = new Map(publicContent.map((c) => [c.id, c]));
    const publicEpisodes = dedupeRecordsById(
      store.episodes.filter(
        (e) =>
          publishedIds.has(e.contentId) &&
          isPubliclyVisible(e) &&
          !isExcludedShortsEpisode(e)
      )
    );
    const publicChannels = dedupeRecordsById(store.channels.filter((ch) => isPubliclyVisible(ch)));
    const publicPromos = dedupeRecordsById(
      store.promos.filter(
        (p) => isPubliclyVisible(p) && isPromoPublishedAfterCutoff(p.publishedAt, p.promoCategory)
      )
    );

    const matchedContent = publicContent.filter((c) => {
      if (type === 'drama' && c.type !== 'drama') return false;
      if (type === 'movie' && c.type !== 'movie') return false;
      if (type === 'ost' && c.type !== 'ost') return false;
      if (type === 'channel' || type === 'promo') return false;
      if (genre && !c.genres.some((g) => g.toLowerCase() === genre)) return false;
      if (!q) return true;
      return (
        (c.titleConfirmed && c.title.toLowerCase().includes(q)) ||
        c.description.toLowerCase().includes(q) ||
        c.channelOrStudio.toLowerCase().includes(q) ||
        Boolean(c.director && c.director.toLowerCase().includes(q)) ||
        Boolean(c.producer && c.producer.toLowerCase().includes(q)) ||
        c.genres.some((g) => g.toLowerCase().includes(q)) ||
        c.cast.some(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            Boolean(m.role && m.role.toLowerCase().includes(q))
        )
      );
    });

    const matchedEpisodes =
      type === 'all' || type === 'episode'
        ? publicEpisodes
            .filter((ep) => {
              if (!q) return true;
              const parent = contentById.get(ep.contentId);
              return (
                (ep.titleConfirmed && ep.title.toLowerCase().includes(q)) ||
                ep.description.toLowerCase().includes(q) ||
                Boolean(parent && parent.title.toLowerCase().includes(q))
              );
            })
            .slice(0, 120)
        : [];

    const matchedChannels =
      type === 'all' || type === 'channel'
        ? publicChannels.filter((ch) => {
            if (!q) return true;
            return (
              ch.name.toLowerCase().includes(q) ||
              ch.category.toLowerCase().includes(q)
            );
          })
        : [];

    const matchedPromos =
      type === 'all' || type === 'promo'
        ? publicPromos.filter((p) => {
            if (!q) return true;
            return (
              p.title.toLowerCase().includes(q) ||
              p.dramaTitle.toLowerCase().includes(q) ||
              Boolean(p.channelName && p.channelName.toLowerCase().includes(q)) ||
              Boolean(p.description && p.description.toLowerCase().includes(q))
            );
          })
        : [];

    res.json({
      content: matchedContent,
      episodes: matchedEpisodes,
      channels: matchedChannels,
      promos: matchedPromos,
    });
  });

  const HEARTBEAT_MIN_INTERVAL_MS = 15 * 1000;
  const heartbeatThrottleMap = new Map<string, number>();

  function getPktDateKey(ms: number = Date.now()): string {
    return new Date(ms + 5 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function pruneDailyMetricsMap<T>(mapObj: Record<string, T>, maxDays: number = 90): Record<string, T> {
    const keys = Object.keys(mapObj).sort();
    if (keys.length <= maxDays) return mapObj;
    const pruned: Record<string, T> = {};
    for (const k of keys.slice(-maxDays)) {
      pruned[k] = mapObj[k];
    }
    return pruned;
  }

  app.post('/api/analytics/event', async (req: AuthedRequest, res) => {
    const { event, contentId, episodeId, title, isGuest } = req.body || {};
    const store = loadStore();
    const todayKey = getPktDateKey();
    if (!store.analytics.dailyMetrics) store.analytics.dailyMetrics = {};
    if (!store.analytics.dailyMetrics[todayKey]) {
      store.analytics.dailyMetrics[todayKey] = {
        appSeconds: 0,
        watchSeconds: 0,
        plays: 0,
        guestActiveSessions: 0,
      };
    }

    if (event === 'guest_session') {
      store.analytics.guestSessions += 1;
      store.analytics.dailyMetrics[todayKey].guestActiveSessions += 1;
      store.analytics.dailyMetrics = pruneDailyMetricsMap(store.analytics.dailyMetrics, 120);
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
      return res.json({ ok: true });
    }
    if (event === 'play' && typeof contentId === 'string' && contentId.trim()) {
      const cleanContentId = contentId.trim();
      const cleanEpisodeId =
        typeof episodeId === 'string' && episodeId.trim() ? episodeId.trim() : undefined;

      const authUser = await resolveUserAuth(req).catch(() => null);
      const rawViewerId = authUser?.uid
        ? `u:${authUser.uid}`
        : `a:${req.ip || 'unknown'}:${String(req.headers['user-agent'] || '').slice(0, 80)}`;
      const viewerKey = crypto.createHash('sha256').update(rawViewerId).digest('hex').slice(0, 16);
      const dedupeKey = `${viewerKey}:${cleanContentId}:${cleanEpisodeId || ''}`;
      const nowMs = Date.now();
      const lastMs = playDedupMap.get(dedupeKey);
      if (lastMs && nowMs - lastMs < PLAY_DEDUPE_WINDOW_MS) {
        return res.json({ ok: true, deduplicated: true });
      }
      playDedupMap.set(dedupeKey, nowMs);
      if (playDedupMap.size > 5000) {
        for (const [k, t] of playDedupMap.entries()) {
          if (nowMs - t > PLAY_DEDUPE_WINDOW_MS) playDedupMap.delete(k);
        }
      }

      store.analytics.totalPlays += 1;
      store.analytics.dailyMetrics[todayKey].plays += 1;
      store.analytics.dailyMetrics = pruneDailyMetricsMap(store.analytics.dailyMetrics, 120);

      if (authUser?.uid) {
        const u = store.users.find((x) => x.uid === authUser.uid);
        if (u) {
          u.lastActiveAt = new Date(nowMs).toISOString();
          if (!u.dailyMetrics) u.dailyMetrics = {};
          if (!u.dailyMetrics[todayKey]) {
            u.dailyMetrics[todayKey] = { appSeconds: 0, watchSeconds: 0, plays: 0 };
          }
          u.dailyMetrics[todayKey].plays += 1;
          u.dailyMetrics = pruneDailyMetricsMap(u.dailyMetrics, 90);
        }
      }

      const item = store.content.find((c) => c.id === cleanContentId);
      if (item) item.viewCount = (item.viewCount || 0) + 1;
      if (cleanEpisodeId) {
        const ep = store.episodes.find((e) => e.id === cleanEpisodeId);
        if (ep) ep.viewCount = (ep.viewCount || 0) + 1;
      }
      store.analytics.recentPlayEvents.unshift({
        contentId: cleanContentId,
        episodeId: cleanEpisodeId,
        title: typeof title === 'string' ? title.slice(0, 120) : 'Playback',
        isGuest: Boolean(isGuest),
        viewerKey,
        timestamp: new Date(nowMs).toISOString(),
      });
      store.analytics.recentPlayEvents = store.analytics.recentPlayEvents.slice(0, 2000);
      saveStore(store);
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: 'Unsupported analytics event.' });
  });

  // Separated App Active Time vs Video Watch Time real heartbeat tracker (anti-inflation guarded)
  app.post('/api/analytics/heartbeat', async (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const kind = body.kind === 'watch' ? 'watch' : body.kind === 'app' ? 'app' : null;
    if (!kind) {
      return res.status(400).json({ ok: false, error: 'Invalid heartbeat kind (app | watch).' });
    }
    const rawDelta = Number(body.deltaSeconds);
    const deltaSeconds = Number.isFinite(rawDelta) ? Math.min(60, Math.max(1, Math.round(rawDelta))) : 30;
    const guestId = typeof body.guestId === 'string' ? body.guestId.trim().slice(0, 64) : '';
    const authUser = await resolveUserAuth(req).catch(() => null);

    const rawViewerId = authUser?.uid
      ? `u:${authUser.uid}`
      : guestId
        ? `g:${guestId}`
        : `a:${req.ip || 'unknown'}:${String(req.headers['user-agent'] || '').slice(0, 80)}`;
    const viewerKey = crypto.createHash('sha256').update(rawViewerId).digest('hex').slice(0, 16);
    const throttleKey = `${viewerKey}:${kind}`;
    const nowMs = Date.now();
    const lastBeat = heartbeatThrottleMap.get(throttleKey);
    if (lastBeat && nowMs - lastBeat < HEARTBEAT_MIN_INTERVAL_MS) {
      return res.json({ ok: true, throttled: true });
    }
    heartbeatThrottleMap.set(throttleKey, nowMs);
    if (heartbeatThrottleMap.size > 6000) {
      for (const [k, t] of heartbeatThrottleMap.entries()) {
        if (nowMs - t > 10 * 60 * 1000) heartbeatThrottleMap.delete(k);
      }
    }

    const store = loadStore();
    const todayKey = getPktDateKey(nowMs);
    if (!store.analytics.dailyMetrics) store.analytics.dailyMetrics = {};
    if (!store.analytics.dailyMetrics[todayKey]) {
      store.analytics.dailyMetrics[todayKey] = {
        appSeconds: 0,
        watchSeconds: 0,
        plays: 0,
        guestActiveSessions: 0,
      };
    }
    if (kind === 'watch') {
      store.analytics.dailyMetrics[todayKey].watchSeconds += deltaSeconds;
    } else {
      store.analytics.dailyMetrics[todayKey].appSeconds += deltaSeconds;
    }
    store.analytics.dailyMetrics = pruneDailyMetricsMap(store.analytics.dailyMetrics, 120);

    if (authUser?.uid) {
      const u = store.users.find((x) => x.uid === authUser.uid);
      if (u) {
        u.lastActiveAt = new Date(nowMs).toISOString();
        if (!u.dailyMetrics) u.dailyMetrics = {};
        if (!u.dailyMetrics[todayKey]) {
          u.dailyMetrics[todayKey] = { appSeconds: 0, watchSeconds: 0, plays: 0 };
        }
        if (kind === 'watch') {
          u.watchTimeSeconds = (u.watchTimeSeconds || 0) + deltaSeconds;
          u.dailyMetrics[todayKey].watchSeconds += deltaSeconds;
        } else {
          u.appActiveSeconds = (u.appActiveSeconds || 0) + deltaSeconds;
          u.dailyMetrics[todayKey].appSeconds += deltaSeconds;
        }
        u.dailyMetrics = pruneDailyMetricsMap(u.dailyMetrics, 90);
      }
    }

    saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    return res.json({ ok: true, kind, recordedSeconds: deltaSeconds, date: todayKey });
  });

  // --- Custom Email/Password + 6-Digit Verification Auth ---
  app.post('/api/auth/register', async (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`reg:${ip}`, 8, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Too many registration attempts. Please retry in ${rl.retryAfterSec}s.`,
      });
    }

    const { email, password, displayName } = req.body || {};
    if (
      typeof email !== 'string' ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      email.length > 254
    ) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const cleanName =
      typeof displayName === 'string' && displayName.trim().length > 0
        ? displayName.trim().slice(0, 80)
        : cleanEmail.split('@')[0];

    const store = loadStore();
    const existing = store.users.find((u) => u.email === cleanEmail);
    if (existing && existing.emailVerified) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        emailConfigured: false,
        error:
          'Email delivery provider (SMTP) is not configured on this server. Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in server secrets to send 6-digit verification codes, or use Google Sign-In / Guest Mode.',
      });
    }

    const code = generateSixDigitCode();
    const now = Date.now();
    store.otps = store.otps.filter(
      (o) => !(o.email === cleanEmail && o.purpose === 'verify_email')
    );
    store.otps.push({
      email: cleanEmail,
      purpose: 'verify_email',
      codeHash: hashOtpCode(cleanEmail, 'verify_email', code),
      expiresAt: now + 10 * 60 * 1000,
      resendAvailableAt: now + 60 * 1000,
      attemptsRemaining: 5,
      pendingUserPayload: {
        uid: `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
        displayName: cleanName,
        passwordHash: hashPassword(password),
      },
    });
    saveStore(store);

    try {
      await sendVerificationEmail({
        to: cleanEmail,
        code,
        purpose: 'verify_email',
      });
      return res.json({
        ok: true,
        emailConfigured: true,
        email: cleanEmail,
        expiresInSeconds: 600,
        resendCooldownSeconds: 60,
        maxAttempts: 5,
      });
    } catch (err) {
      // Do not lock the user in a 60s resend cooldown if delivery itself failed
      const latestStore = loadStore();
      latestStore.otps = latestStore.otps.filter(
        (o) => !(o.email === cleanEmail && o.purpose === 'verify_email')
      );
      saveStore(latestStore);
      const msg = err instanceof Error ? err.message : 'Failed to deliver verification email via SMTP.';
      return res.status(502).json({
        error: msg,
      });
    }
  });

  app.post('/api/auth/verify-email', (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`verify:${ip}`, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Too many verification attempts. Retry in ${rl.retryAfterSec}s.`,
      });
    }

    const { email, code } = req.body || {};
    const cleanCode = typeof code === 'string' ? code.replace(/\s+/g, '') : '';
    if (typeof email !== 'string' || !/^\d{6}$/.test(cleanCode)) {
      return res.status(400).json({ error: 'Enter a valid email and 6-digit numeric code.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const store = loadStore();
    const record = store.otps.find(
      (o) => o.email === cleanEmail && o.purpose === 'verify_email'
    );
    if (!record) {
      return res.status(404).json({ error: 'No active verification request found for this email.' });
    }
    if (Date.now() > record.expiresAt) {
      store.otps = store.otps.filter((o) => o !== record);
      saveStore(store);
      return res.status(410).json({ error: 'Verification code has expired. Please request a new code.' });
    }
    if (record.attemptsRemaining <= 0) {
      store.otps = store.otps.filter((o) => o !== record);
      saveStore(store);
      return res.status(429).json({ error: 'Maximum verification attempts exceeded. Please request a new code.' });
    }

    const expectedHash = hashOtpCode(cleanEmail, 'verify_email', cleanCode);
    const valid = crypto.timingSafeEqual(
      Buffer.from(expectedHash, 'hex'),
      Buffer.from(record.codeHash, 'hex')
    );

    if (!valid) {
      record.attemptsRemaining -= 1;
      if (record.attemptsRemaining <= 0) {
        store.otps = store.otps.filter((o) => o !== record);
      }
      saveStore(store);
      return res.status(400).json({
        error: 'Incorrect verification code.',
        attemptsRemaining: record.attemptsRemaining,
      });
    }

    const existingUser = store.users.find((u) => u.email === cleanEmail);
    const nowIso = new Date().toISOString();
    let activeUser: StoredUser;

    if (record.pendingUserPayload) {
      activeUser = {
        uid: record.pendingUserPayload.uid,
        email: cleanEmail,
        displayName: record.pendingUserPayload.displayName,
        passwordHash: record.pendingUserPayload.passwordHash,
        emailVerified: true,
        authProvider: 'custom',
        preferences: existingUser?.preferences || defaultUserPreferences(),
        watchlist: existingUser?.watchlist || [],
        history: existingUser?.history || [],
        createdAt: existingUser?.createdAt || nowIso,
        updatedAt: nowIso,
      };
      store.users = store.users.filter((u) => u.email !== cleanEmail);
      store.users.push(activeUser);
    } else if (existingUser) {
      existingUser.emailVerified = true;
      existingUser.updatedAt = nowIso;
      activeUser = existingUser;
    } else {
      return res.status(400).json({ error: 'Registration payload missing. Please register again.' });
    }

    store.otps = store.otps.filter((o) => o !== record);
    saveStore(store);

    const isOwner = isAuthorizedOwnerEmail(activeUser.email, true);
    const token = signSessionToken({ sub: activeUser.uid, email: activeUser.email, role: 'user' });
    setSessionCookie(req, res, 'dm_user_session', token, 60 * 60 * 24 * 7);

    return res.json({
      ok: true,
      token,
      user: {
        mode: 'registered',
        uid: activeUser.uid,
        email: activeUser.email,
        displayName: activeUser.displayName,
        emailVerified: true,
        isOwner,
        role: isOwner ? 'owner' : 'user',
        authProvider: 'custom',
        preferences: activeUser.preferences,
      },
      watchlist: activeUser.watchlist,
      history: activeUser.history,
    });
  });

  app.post('/api/auth/resend-code', async (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`resend:${ip}`, 8, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Rate limit reached. Retry in ${rl.retryAfterSec}s.`,
      });
    }
    const { email, purpose } = req.body || {};
    if (typeof email !== 'string' || !email.trim()) {
      return res.status(400).json({ error: 'Email is required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const targetPurpose = purpose === 'password_reset' ? 'password_reset' : 'verify_email';

    if (!isSmtpConfigured()) {
      return res.status(503).json({
        emailConfigured: false,
        error: 'Email delivery provider (SMTP) is not configured on this server.',
      });
    }

    const store = loadStore();
    let record = store.otps.find(
      (o) => o.email === cleanEmail && o.purpose === targetPurpose
    );
    if (!record && targetPurpose === 'verify_email') {
      const unverifiedUser = store.users.find((u) => u.email === cleanEmail && !u.emailVerified);
      if (unverifiedUser) {
        record = {
          email: cleanEmail,
          purpose: 'verify_email',
          codeHash: '',
          expiresAt: 0,
          resendAvailableAt: 0,
          attemptsRemaining: 5,
        };
        store.otps.push(record);
      }
    }
    if (!record) {
      return res.status(404).json({
        error: 'No active code request found. Please submit the form again to receive a code.',
      });
    }
    const now = Date.now();
    if (now < record.resendAvailableAt) {
      const waitSec = Math.ceil((record.resendAvailableAt - now) / 1000);
      return res.status(429).json({
        retryAfterSeconds: waitSec,
        error: `Please wait ${waitSec}s before requesting another code.`,
      });
    }

    const prevRecord = { ...record };
    const newCode = generateSixDigitCode();
    record.codeHash = hashOtpCode(cleanEmail, targetPurpose, newCode);
    record.expiresAt = now + 10 * 60 * 1000;
    record.resendAvailableAt = now + 60 * 1000;
    record.attemptsRemaining = 5;
    saveStore(store);

    try {
      await sendVerificationEmail({ to: cleanEmail, code: newCode, purpose: targetPurpose });
      return res.json({ ok: true, resendCooldownSeconds: 60 });
    } catch (err) {
      const latestStore = loadStore();
      const targetRec = latestStore.otps.find(
        (o) => o.email === cleanEmail && o.purpose === targetPurpose
      );
      if (targetRec) {
        targetRec.resendAvailableAt = prevRecord.resendAvailableAt;
        saveStore(latestStore);
      }
      const msg = err instanceof Error ? err.message : 'SMTP failed to deliver new verification code.';
      return res.status(502).json({ error: msg });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`login:${ip}`, 15, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({
        error: `Too many login attempts. Retry in ${rl.retryAfterSec}s.`,
      });
    }
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Email and password are required.' });
    }
    const cleanEmail = email.trim().toLowerCase();
    const store = loadStore();
    const user = store.users.find((u) => u.email === cleanEmail);

    // Handle pending unverified registration attempting to sign in -> send/resume 6-digit code
    if (!user) {
      const pending = store.otps.find(
        (o) => o.email === cleanEmail && o.purpose === 'verify_email' && o.pendingUserPayload
      );
      if (pending?.pendingUserPayload && verifyPassword(password, pending.pendingUserPayload.passwordHash)) {
        const now = Date.now();
        if (now < pending.resendAvailableAt && now < pending.expiresAt) {
          const waitSec = Math.ceil((pending.resendAvailableAt - now) / 1000);
          return res.status(403).json({
            requiresEmailVerification: true,
            email: cleanEmail,
            resendCooldownSeconds: waitSec,
            error: 'Email verification is required. Enter the 6-digit code sent to your inbox.',
          });
        }
        if (isSmtpConfigured()) {
          const code = generateSixDigitCode();
          pending.codeHash = hashOtpCode(cleanEmail, 'verify_email', code);
          pending.expiresAt = now + 10 * 60 * 1000;
          pending.resendAvailableAt = now + 60 * 1000;
          pending.attemptsRemaining = 5;
          saveStore(store);
          try {
            await sendVerificationEmail({ to: cleanEmail, code, purpose: 'verify_email' });
          } catch (err) {
            return res.status(502).json({
              error: err instanceof Error ? err.message : 'SMTP delivery failed.',
            });
          }
        }
        return res.status(403).json({
          requiresEmailVerification: true,
          email: cleanEmail,
          resendCooldownSeconds: 60,
          error: 'A 6-digit verification code has been sent to your email. Verify to finish sign-in.',
        });
      }
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      return res.status(401).json({
        error: user.authProvider === 'firebase_google' && !user.passwordHash
          ? 'This account uses Google Sign-In. Please tap Continue with Google.'
          : 'Invalid email or password.',
      });
    }

    if (!user.emailVerified) {
      const now = Date.now();
      let record = store.otps.find((o) => o.email === cleanEmail && o.purpose === 'verify_email');
      if (!record || now >= record.resendAvailableAt) {
        if (!isSmtpConfigured()) {
          return res.status(503).json({
            error: 'Email verification is required, and SMTP is not configured on this server.',
          });
        }
        const code = generateSixDigitCode();
        store.otps = store.otps.filter(
          (o) => !(o.email === cleanEmail && o.purpose === 'verify_email')
        );
        record = {
          email: cleanEmail,
          purpose: 'verify_email',
          codeHash: hashOtpCode(cleanEmail, 'verify_email', code),
          expiresAt: now + 10 * 60 * 1000,
          resendAvailableAt: now + 60 * 1000,
          attemptsRemaining: 5,
        };
        store.otps.push(record);
        saveStore(store);
        try {
          await sendVerificationEmail({ to: cleanEmail, code, purpose: 'verify_email' });
        } catch (err) {
          return res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to send verification code.',
          });
        }
      }
      return res.status(403).json({
        requiresEmailVerification: true,
        email: cleanEmail,
        resendCooldownSeconds: Math.max(0, Math.ceil((record.resendAvailableAt - now) / 1000)),
        error: 'Email verification is required. Enter the 6-digit verification code sent to your inbox.',
      });
    }

    const nowLoginIso = new Date().toISOString();
    user.loginCount = (user.loginCount || 0) + 1;
    user.lastLoginAt = nowLoginIso;
    user.lastActiveAt = nowLoginIso;
    user.updatedAt = nowLoginIso;
    saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });

    const isOwner = isAuthorizedOwnerEmail(user.email, true);
    const token = signSessionToken({ sub: user.uid, email: user.email, role: 'user' });
    setSessionCookie(req, res, 'dm_user_session', token, 60 * 60 * 24 * 7);
    return res.json({
      ok: true,
      token,
      user: {
        mode: 'registered',
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        emailVerified: true,
        isOwner,
        role: isOwner ? 'owner' : 'user',
        authProvider: user.authProvider || 'custom',
        preferences: user.preferences,
      },
      watchlist: user.watchlist,
      history: user.history,
    });
  });

  app.post('/api/auth/request-reset', async (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`reset:${ip}`, 6, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Please retry in ${rl.retryAfterSec}s.` });
    }
    const { email } = req.body || {};
    if (typeof email !== 'string') {
      return res.status(400).json({ error: 'Valid email is required.' });
    }
    if (!isSmtpConfigured()) {
      return res.status(503).json({
        emailConfigured: false,
        error:
          'SMTP email delivery is not configured on this server. Password reset codes require SMTP_HOST, SMTP_USER, and SMTP_PASS.',
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const store = loadStore();
    const user = store.users.find((u) => u.email === cleanEmail && u.emailVerified);
    if (!user) {
      // Do not reveal account existence
      return res.json({ ok: true, resendCooldownSeconds: 60 });
    }

    const code = generateSixDigitCode();
    const now = Date.now();
    store.otps = store.otps.filter(
      (o) => !(o.email === cleanEmail && o.purpose === 'password_reset')
    );
    store.otps.push({
      email: cleanEmail,
      purpose: 'password_reset',
      codeHash: hashOtpCode(cleanEmail, 'password_reset', code),
      expiresAt: now + 10 * 60 * 1000,
      resendAvailableAt: now + 60 * 1000,
      attemptsRemaining: 5,
    });
    saveStore(store);

    try {
      await sendVerificationEmail({ to: cleanEmail, code, purpose: 'password_reset' });
      return res.json({ ok: true, resendCooldownSeconds: 60 });
    } catch (err) {
      const latestStore = loadStore();
      latestStore.otps = latestStore.otps.filter(
        (o) => !(o.email === cleanEmail && o.purpose === 'password_reset')
      );
      saveStore(latestStore);
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to send password reset code via SMTP.',
      });
    }
  });

  app.post('/api/auth/confirm-reset', (req, res) => {
    const { email, code, newPassword } = req.body || {};
    const cleanCode = typeof code === 'string' ? code.replace(/\s+/g, '') : '';
    if (
      typeof email !== 'string' ||
      !/^\d{6}$/.test(cleanCode) ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8
    ) {
      return res.status(400).json({
        error: 'Provide valid email, 6-digit code, and new password (8+ characters).',
      });
    }
    const cleanEmail = email.trim().toLowerCase();
    const store = loadStore();
    const record = store.otps.find(
      (o) => o.email === cleanEmail && o.purpose === 'password_reset'
    );
    if (!record || Date.now() > record.expiresAt || record.attemptsRemaining <= 0) {
      return res.status(400).json({ error: 'Invalid or expired reset code.' });
    }

    const expectedHash = hashOtpCode(cleanEmail, 'password_reset', cleanCode);
    const valid = crypto.timingSafeEqual(
      Buffer.from(expectedHash, 'hex'),
      Buffer.from(record.codeHash, 'hex')
    );
    if (!valid) {
      record.attemptsRemaining -= 1;
      saveStore(store);
      return res.status(400).json({
        error: 'Incorrect reset code.',
        attemptsRemaining: record.attemptsRemaining,
      });
    }

    const user = store.users.find((u) => u.email === cleanEmail);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }
    user.passwordHash = hashPassword(newPassword);
    user.updatedAt = new Date().toISOString();
    store.otps = store.otps.filter((o) => o !== record);
    saveStore(store);

    return res.json({ ok: true });
  });

  app.post('/api/auth/google', async (req, res) => {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const bodyToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    const idToken = bodyToken || bearerToken;
    if (!idToken) {
      return res.status(400).json({ error: 'Google ID token is required.' });
    }

    const fbCfg = loadFirebaseConfig();
    if (!fbCfg?.projectId) {
      return res.status(503).json({
        error: 'Firebase project configuration is missing on the server.',
      });
    }

    const fbUser = await verifyFirebaseIdToken(idToken, fbCfg.projectId);
    if (!fbUser || !fbUser.email_verified || !fbUser.email) {
      return res.status(401).json({
        error: 'Google authentication could not be verified. Please sign in again.',
      });
    }

    const cleanEmail = fbUser.email.trim().toLowerCase();
    const authInfo: AuthedUserInfo = {
      uid: fbUser.uid,
      email: cleanEmail,
      emailVerified: true,
      isOwner: isAuthorizedOwnerEmail(cleanEmail, true),
      authProvider: 'firebase_google',
    };

    const stored = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, authInfo);
      let dirty = false;
      if (user.authProvider !== 'firebase_google' || !user.emailVerified) {
        user.authProvider = 'firebase_google';
        user.emailVerified = true;
        dirty = true;
      }
      // Never expose full Gmail address as public displayName
      if (user.displayName && user.displayName.includes('@')) {
        user.displayName = 'Member';
        user.customUsernameSet = false;
        dirty = true;
      } else if (!user.customUsernameSet && hasCompletedCustomUsername(user)) {
        // Safe backward-compatible migration for existing users who already saved a username
        user.customUsernameSet = true;
        dirty = true;
      }
      const nowLoginIso = new Date().toISOString();
      user.loginCount = (user.loginCount || 0) + 1;
      user.lastLoginAt = nowLoginIso;
      user.lastActiveAt = nowLoginIso;
      user.updatedAt = nowLoginIso;
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
      return user;
    });

    const hasValidPermanentUsername = hasCompletedCustomUsername(stored);
    const needsUsernameSetup = !hasValidPermanentUsername;
    const cooldown = getUsernameCooldownState({
      customUsernameSet: hasValidPermanentUsername,
      lastUsernameChangedAt: stored.lastUsernameChangedAt,
    });

    const isOwner = isAuthorizedOwnerEmail(cleanEmail, true);
    const userToken = signSessionToken({
      sub: stored.uid,
      email: cleanEmail,
      role: 'user',
    });
    setSessionCookie(req, res, 'dm_user_session', userToken, 60 * 60 * 24 * 7);

    let adminToken: string | undefined;
    if (isOwner) {
      setCachedOwnerFirebaseToken(idToken);
      adminToken = signSessionToken(
        { sub: 'admin', email: cleanEmail, role: 'admin' },
        60 * 60 * 12
      );
      setSessionCookie(req, res, 'dm_admin_session', adminToken, 60 * 60 * 12);
    }

    return res.json({
      ok: true,
      token: userToken,
      ...(adminToken ? { adminToken } : {}),
      isOwner,
      needsUsernameSetup,
      user: {
        mode: 'registered',
        uid: stored.uid,
        email: stored.email,
        displayName: stored.displayName,
        emailVerified: true,
        isOwner,
        role: isOwner ? 'owner' : 'user',
        authProvider: 'firebase_google',
        customUsernameSet: hasValidPermanentUsername,
        lastUsernameChangedAt: cooldown.lastUsernameChangedAt,
        nextUsernameChangeAt: cooldown.nextUsernameChangeAt,
        canChangeUsername: cooldown.canChangeUsername,
        preferences: stored.preferences,
      },
      watchlist: stored.watchlist,
      history: stored.history,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res, 'dm_user_session');
    res.json({ ok: true });
  });

  // --- User Account & Sync ---
  app.get('/api/user/me', async (req: AuthedRequest, res) => {
    const authUser = await resolveUserAuth(req);
    if (!authUser) {
      return res.json({ authenticated: false });
    }
    const readOnly = loadStoreReadOnly();
    const normAuthEmail = authUser.email ? authUser.email.trim().toLowerCase() : '';
    let stored =
      readOnly.users.find((u) => u.uid === authUser.uid) ||
      (normAuthEmail && authUser.emailVerified
        ? readOnly.users.find((u) => u.email?.toLowerCase() === normAuthEmail && u.emailVerified)
        : undefined);
    if (!stored) {
      const store = loadStore();
      stored = ensureStoredUserForAuth(store, authUser);
    }
    const isOwner = isAuthorizedOwnerEmail(stored.email || authUser.email, stored.emailVerified);
    const isCustomSet =
      authUser.authProvider === 'firebase_google'
        ? hasCompletedCustomUsername(stored)
        : Boolean(stored.customUsernameSet ?? true);
    const cooldown = getUsernameCooldownState({
      customUsernameSet: isCustomSet,
      lastUsernameChangedAt: stored.lastUsernameChangedAt,
    });
    const safeDisplayName =
      stored.displayName && stored.displayName.includes('@') ? 'Member' : stored.displayName;
    return res.json({
      authenticated: true,
      needsUsernameSetup: authUser.authProvider === 'firebase_google' ? !isCustomSet : false,
      user: {
        mode: 'registered',
        uid: stored.uid,
        email: stored.email,
        displayName: safeDisplayName,
        emailVerified: stored.emailVerified,
        isOwner,
        role: isOwner ? 'owner' : 'user',
        authProvider: authUser.authProvider,
        customUsernameSet: isCustomSet,
        lastUsernameChangedAt: cooldown.lastUsernameChangedAt,
        nextUsernameChangeAt: cooldown.nextUsernameChangeAt,
        canChangeUsername: cooldown.canChangeUsername,
        preferences: stored.preferences,
      },
      watchlist: stored.watchlist,
      history: stored.history,
    });
  });

  app.post('/api/user/username', requireUser, async (req: AuthedRequest, res) => {
    const raw = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    if (!raw) {
      return res.status(400).json({ error: 'Please enter a username.' });
    }
    if (raw.length > 10) {
      return res.status(400).json({ error: 'Username must be 10 characters or fewer.' });
    }
    if (raw.includes('@')) {
      return res.status(400).json({ error: 'Please choose a nickname, not an email address.' });
    }
    if (!/^[A-Za-z0-9._\- ]+$/.test(raw)) {
      return res.status(400).json({
        error: 'Use only letters, numbers, spaces, dots, hyphens, or underscores.',
      });
    }

    const result = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, req.userSession!);
      const alreadyCompleted = hasCompletedCustomUsername(user);
      const existingCooldown = getUsernameCooldownState({
        customUsernameSet: alreadyCompleted,
        lastUsernameChangedAt: user.lastUsernameChangedAt,
      });
      const unchanged = (user.displayName || '').trim() === raw;
      // 7-day cooldown applies strictly to OPTIONAL changes AFTER initial setup is completed.
      if (alreadyCompleted && !unchanged && !existingCooldown.canChangeUsername) {
        const nextLabel = existingCooldown.nextUsernameChangeAt
          ? new Date(existingCooldown.nextUsernameChangeAt).toLocaleString()
          : 'in 7 days';
        return {
          status: 429 as const,
          error: `You can change your username once every 7 days. Next eligible change: ${nextLabel}.`,
          nextUsernameChangeAt: existingCooldown.nextUsernameChangeAt,
        };
      }
      const normalized = raw.toLowerCase();
      const duplicate = store.users.find(
        (u) => u.uid !== user.uid && (u.displayName || '').trim().toLowerCase() === normalized
      );
      if (duplicate) {
        return {
          status: 409 as const,
          error: 'That username is already taken. Try another one.',
        };
      }
      const nowIso = new Date().toISOString();
      const clientLastIso =
        typeof req.body?.lastUsernameChangedAt === 'string' &&
        Number.isFinite(Date.parse(req.body.lastUsernameChangedAt))
          ? req.body.lastUsernameChangedAt
          : undefined;
      user.displayName = raw;
      user.customUsernameSet = true;
      if (!alreadyCompleted || !unchanged || !user.lastUsernameChangedAt) {
        // Preserve authoritative timestamp when syncing an already-completed Firestore username
        user.lastUsernameChangedAt = !alreadyCompleted && clientLastIso ? clientLastIso : nowIso;
      }
      user.updatedAt = nowIso;
      saveStore(store);
      const nextCooldown = getUsernameCooldownState({
        customUsernameSet: true,
        lastUsernameChangedAt: user.lastUsernameChangedAt,
      });
      return {
        displayName: user.displayName,
        customUsernameSet: true,
        lastUsernameChangedAt: nextCooldown.lastUsernameChangedAt,
        nextUsernameChangeAt: nextCooldown.nextUsernameChangeAt,
        canChangeUsername: nextCooldown.canChangeUsername,
      };
    });

    if ('error' in result) {
      return res.status(result.status ?? 400).json({
        error: result.error,
        ...(result.nextUsernameChangeAt
          ? { nextUsernameChangeAt: result.nextUsernameChangeAt }
          : {}),
      });
    }
    return res.json({ ok: true, ...result });
  });

  app.put('/api/user/preferences', requireUser, (req: AuthedRequest, res) => {
    const store = loadStore();
    const user = ensureStoredUserForAuth(store, req.userSession!);
    const { displayName, preferences } = req.body || {};
    // Prevent bypassing the 7-day username cooldown & uniqueness check through preferences
    if (
      typeof displayName === 'string' &&
      displayName.trim() &&
      !user.customUsernameSet &&
      user.authProvider !== 'firebase_google'
    ) {
      user.displayName = displayName.trim().slice(0, 80);
    }
    if (preferences && typeof preferences === 'object') {
      user.preferences = {
        ...user.preferences,
        language: ['en', 'ur', 'roman_ur'].includes(preferences.language)
          ? preferences.language
          : user.preferences.language,
        preferredQuality: ['auto', '360p', '480p', '720p', '1080p', '1440p', '2160p'].includes(
          preferences.preferredQuality
        )
          ? preferences.preferredQuality
          : user.preferences.preferredQuality,
        preferredAudio:
          typeof preferences.preferredAudio === 'string'
            ? preferences.preferredAudio.slice(0, 40)
            : user.preferences.preferredAudio,
        preferredSubtitle:
          typeof preferences.preferredSubtitle === 'string'
            ? preferences.preferredSubtitle.slice(0, 40)
            : user.preferences.preferredSubtitle,
        autoPlayNext:
          typeof preferences.autoPlayNext === 'boolean'
            ? preferences.autoPlayNext
            : user.preferences.autoPlayNext,
        notifyNewEpisodes:
          typeof preferences.notifyNewEpisodes === 'boolean'
            ? preferences.notifyNewEpisodes
            : user.preferences.notifyNewEpisodes,
        notifyNewReleases:
          typeof preferences.notifyNewReleases === 'boolean'
            ? preferences.notifyNewReleases
            : user.preferences.notifyNewReleases,
        notifyPromos:
          typeof preferences.notifyPromos === 'boolean'
            ? preferences.notifyPromos
            : user.preferences.notifyPromos,
        notifyInactivity:
          typeof preferences.notifyInactivity === 'boolean'
            ? preferences.notifyInactivity
            : user.preferences.notifyInactivity !== false,
      };
    }
    user.lastActiveAt = new Date().toISOString();
    user.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ ok: true, preferences: user.preferences, displayName: user.displayName });
  });

  app.put('/api/user/watchlist', requireUser, (req: AuthedRequest, res) => {
    const { watchlist } = req.body || {};
    if (!Array.isArray(watchlist) || watchlist.length > 500) {
      return res.status(400).json({ error: 'Invalid watchlist payload.' });
    }
    const store = loadStore();
    const user = ensureStoredUserForAuth(store, req.userSession!);
    user.watchlist = watchlist.slice(0, 500);
    user.updatedAt = new Date().toISOString();
    saveStore(store);
    res.json({ ok: true, watchlist: user.watchlist });
  });

  app.put('/api/user/history', requireUser, (req: AuthedRequest, res) => {
    const { history } = req.body || {};
    if (!Array.isArray(history) || history.length > 500) {
      return res.status(400).json({ error: 'Invalid history payload.' });
    }
    const store = loadStore();
    const user = ensureStoredUserForAuth(store, req.userSession!);
    user.history = history.slice(0, 500);
    user.updatedAt = new Date().toISOString();
    saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    res.json({ ok: true, history: user.history });
  });

  app.delete('/api/user/account', requireUser, (req: AuthedRequest, res) => {
    const store = loadStore();
    store.users = store.users.filter((u) => u.uid !== req.userSession!.uid);
    saveStore(store);
    clearSessionCookie(req, res, 'dm_user_session');
    res.json({ ok: true });
  });

  // =========================================================================
  // CORE SYSTEMS: RECOMMENDATIONS, CONTINUE WATCHING, LIBRARY, NOTIFICATIONS,
  // ADVANCED SEARCH, SMART COLLECTIONS, CAST & CREW, RELEASE CALENDAR, HEALTH
  // =========================================================================

  app.get('/api/recommendations', async (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const userAuth = await resolveUserAuth(req);
    const user = userAuth ? store.users.find((u) => u.uid === userAuth.uid) || null : null;
    const contentId = typeof req.query.contentId === 'string' ? req.query.contentId.trim() : undefined;
    const limit = Math.min(24, Math.max(4, Number.parseInt(String(req.query.limit || '12'), 10) || 12));
    res.json(getPersonalizedRecommendations(store, user, { contentId, limit }));
  });

  app.get('/api/user/continue-watching', requireUser, (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const user = store.users.find((u) => u.uid === req.userSession!.uid);
    if (!user) return res.json({ continueWatching: [], completed: [] });
    res.json(buildUserContinueWatching(store, user));
  });

  app.post('/api/user/progress', requireUser, async (req: AuthedRequest, res) => {
    const { contentId, episodeId, progressSeconds, durationSeconds, completed, clientUpdatedAt } =
      req.body || {};
    if (typeof contentId !== 'string' || !contentId.trim()) {
      return res.status(400).json({ error: 'contentId is required.' });
    }
    const result = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, req.userSession!);
      const record = upsertUserWatchProgress(user, {
        contentId: contentId.trim(),
        episodeId: typeof episodeId === 'string' && episodeId.trim() ? episodeId.trim() : undefined,
        progressSeconds: Number(progressSeconds) || 0,
        durationSeconds: Number(durationSeconds) || 0,
        completed: Boolean(completed),
        clientUpdatedAt: typeof clientUpdatedAt === 'string' ? clientUpdatedAt : undefined,
      });
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
      return { record, summary: buildUserContinueWatching(store, user) };
    });
    res.json({ ok: true, ...result });
  });

  app.delete('/api/user/progress/:contentId', requireUser, async (req: AuthedRequest, res) => {
    const targetContentId = String(req.params.contentId || '').trim();
    if (!targetContentId) return res.status(400).json({ error: 'contentId is required.' });
    const summary = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, req.userSession!);
      user.history = (user.history || []).filter((h) => h.contentId !== targetContentId);
      user.updatedAt = new Date().toISOString();
      saveStore(store, { skipAutoBackupHook: true });
      return buildUserContinueWatching(store, user);
    });
    res.json({ ok: true, ...summary });
  });

  app.put('/api/user/ratings', requireUser, async (req: AuthedRequest, res) => {
    const { contentId, rating } = req.body || {};
    const num = Number(rating);
    if (typeof contentId !== 'string' || !contentId.trim() || !Number.isFinite(num) || num < 1 || num > 5) {
      return res.status(400).json({ error: 'Provide a valid contentId and rating between 1 and 5.' });
    }
    const ratings = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, req.userSession!);
      if (!Array.isArray(user.ratings)) user.ratings = [];
      const nowIso = new Date().toISOString();
      const idx = user.ratings.findIndex((r) => r.contentId === contentId.trim());
      if (idx >= 0) {
        user.ratings[idx] = { contentId: contentId.trim(), rating: Math.round(num), updatedAt: nowIso };
      } else {
        user.ratings.unshift({ contentId: contentId.trim(), rating: Math.round(num), updatedAt: nowIso });
      }
      user.lastActiveAt = nowIso;
      user.updatedAt = nowIso;
      saveStore(store, { skipAutoBackupHook: true });
      return user.ratings;
    });
    res.json({ ok: true, ratings });
  });

  app.get('/api/user/notifications', requireUser, (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const user = store.users.find((u) => u.uid === req.userSession!.uid);
    const items = user?.userNotifications || [];
    const unreadCount = items.filter((n) => !n.read).length;
    res.json({ ok: true, items, unreadCount });
  });

  app.post('/api/user/notifications/read', requireUser, async (req: AuthedRequest, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as string[]) : null;
    const markAll = Boolean(req.body?.markAll);
    const unreadCount = await withStoreLock(() => {
      const store = loadStore();
      const user = ensureStoredUserForAuth(store, req.userSession!);
      if (!Array.isArray(user.userNotifications)) user.userNotifications = [];
      for (const n of user.userNotifications) {
        if (markAll || (ids && ids.includes(n.id))) n.read = true;
      }
      user.lastActiveAt = new Date().toISOString();
      user.updatedAt = new Date().toISOString();
      saveStore(store, { skipAutoBackupHook: true });
      return user.userNotifications.filter((n) => !n.read).length;
    });
    res.json({ ok: true, unreadCount });
  });

  app.get('/api/user/library', requireUser, (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const user = store.users.find((u) => u.uid === req.userSession!.uid);
    if (!user) {
      return res.json({
        watchlist: [],
        continueWatching: [],
        completed: [],
        recentlyWatched: [],
        ratings: [],
        recommendations: getPersonalizedRecommendations(store, null),
        unreadNotifications: 0,
      });
    }
    const cw = buildUserContinueWatching(store, user);
    const recentlyWatched = [...(user.history || [])]
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 30);
    res.json({
      displayName: user.displayName,
      preferences: user.preferences,
      watchlist: user.watchlist || [],
      continueWatching: cw.continueWatching,
      completed: cw.completed,
      recentlyWatched,
      ratings: user.ratings || [],
      recommendations: getPersonalizedRecommendations(store, user),
      unreadNotifications: (user.userNotifications || []).filter((n) => !n.read).length,
    });
  });

  app.get('/api/search/advanced', (req, res) => {
    const store = loadStoreReadOnly();
    const result = runAdvancedSearch(store, {
      q: typeof req.query.q === 'string' ? req.query.q : '',
      type: typeof req.query.type === 'string' ? req.query.type : 'all',
      genre: typeof req.query.genre === 'string' ? req.query.genre : '',
      channel: typeof req.query.channel === 'string' ? req.query.channel : '',
      year: typeof req.query.year === 'string' ? req.query.year : '',
      status: typeof req.query.status === 'string' ? req.query.status : '',
      sort: typeof req.query.sort === 'string' ? req.query.sort : 'relevance',
      page: Number.parseInt(String(req.query.page || '1'), 10) || 1,
      limit: Number.parseInt(String(req.query.limit || '24'), 10) || 24,
    });
    res.json(result);
  });

  app.get('/api/collections', (_req, res) => {
    const store = loadStoreReadOnly();
    res.json({ ok: true, collections: buildSmartCollections(store) });
  });

  app.post('/api/admin/collections', requireAdmin, async (req: AuthedRequest, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 80) : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 220) : '';
    const contentIds: string[] = Array.isArray(req.body?.contentIds)
      ? Array.from(
          new Set(
            (req.body.contentIds as unknown[]).filter((id): id is string => typeof id === 'string')
          )
        )
      : [];
    if (!title) return res.status(400).json({ error: 'Collection title is required.' });
    const created = await withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.collections)) store.collections = [];
      const nowIso = new Date().toISOString();
      const item = {
        id: `col_${crypto.randomBytes(6).toString('hex')}`,
        title,
        description,
        kind: 'curated' as const,
        contentIds,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      store.collections.unshift(item);
      addAuditLog(store, req.adminSession!.email, 'create_collection', 'system', item.id, title, `Created curated collection (${contentIds.length} titles).`);
      saveStore(store);
      return item;
    });
    broadcastCatalogUpdate('collection_created');
    res.json({ ok: true, collection: created });
  });

  app.put('/api/admin/collections/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const updated = await withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.collections)) return null;
      const col = store.collections.find((c) => c.id === targetId);
      if (!col) return null;
      if (typeof req.body?.title === 'string' && req.body.title.trim()) {
        col.title = req.body.title.trim().slice(0, 80);
      }
      if (typeof req.body?.description === 'string') {
        col.description = req.body.description.trim().slice(0, 220);
      }
      if (Array.isArray(req.body?.contentIds)) {
        col.contentIds = Array.from(
          new Set(req.body.contentIds.filter((id: unknown): id is string => typeof id === 'string'))
        );
      }
      col.updatedAt = new Date().toISOString();
      saveStore(store);
      return col;
    });
    if (!updated) return res.status(404).json({ error: 'Collection not found.' });
    broadcastCatalogUpdate('collection_updated');
    res.json({ ok: true, collection: updated });
  });

  app.delete('/api/admin/collections/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const removed = await withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.collections)) return false;
      const before = store.collections.length;
      store.collections = store.collections.filter((c) => c.id !== targetId);
      if (store.collections.length === before) return false;
      saveStore(store);
      return true;
    });
    if (!removed) return res.status(404).json({ error: 'Collection not found.' });
    broadcastCatalogUpdate('collection_deleted');
    res.json({ ok: true });
  });

  app.get('/api/people', (req, res) => {
    const store = loadStoreReadOnly();
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const letter = typeof req.query.letter === 'string' ? req.query.letter : undefined;
    res.json({ ok: true, items: listPeopleDirectory(store, q, letter) });
  });

  app.get('/api/people/:name', (req, res) => {
    const store = loadStoreReadOnly();
    const profile = getPersonProfile(store, decodeURIComponent(req.params.name || ''));
    if (!profile) return res.status(404).json({ error: 'Person not found in verified credits.' });
    res.json({ ok: true, ...profile });
  });

  app.get('/api/calendar', async (req: AuthedRequest, res) => {
    const store = loadStoreReadOnly();
    const userAuth = await resolveUserAuth(req);
    const user = userAuth ? store.users.find((u) => u.uid === userAuth.uid) || null : null;
    const savedIds = new Set((user?.watchlist || []).map((w) => w.contentId));
    res.json({ ok: true, ...buildReleaseCalendar(store, savedIds) });
  });

  app.get('/api/admin/analytics/health', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const syncJobs = loadAutoSyncJobs<{ status?: string; updatedAt?: string; error?: string }>();
    const activeAutoSyncJobs = syncJobs.filter((j) => j.status === 'running').length;
    const pausedAutoSyncJobs = syncJobs.filter((j) => j.status === 'paused').length;
    const activeUploadJobs = (store.uploadJobs || []).filter(
      (j) => j.status === 'queued' || j.status === 'transferring' || j.status === 'processing'
    ).length;
    res.json({
      ok: true,
      buildId: SERVER_BUILD_ID,
      ...buildOwnerAnalyticsAndHealth(store),
      urlHealth: getUrlHealthSummary(store),
      aryDiagnostics: buildAryDiagnosticsSnapshot(store),
      liveControlAgentQuota: getLiveAgentQuotaStatus(),
      rateLimitDiagnostics: getRateLimitDiagnosticsSnapshot({
        activeAutoSyncJobs,
        pausedAutoSyncJobs,
        activeUploadJobs,
        lastSyncAt: syncJobs[0]?.updatedAt || null,
        lastSyncError: syncJobs[0]?.error || null,
      }),
    });
  });

  // Playback telemetry endpoint (soft rate-limited, tracks ARY & stream reliability without blocking UI)
  app.post('/api/telemetry/playback', createSoftRouteLimiter(45), async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const contentId = typeof body.contentId === 'string' ? body.contentId.trim().slice(0, 80) : '';
    const episodeId = typeof body.episodeId === 'string' ? body.episodeId.trim().slice(0, 80) : '';
    const eventTypeRaw = typeof body.eventType === 'string' ? body.eventType.trim() : '';
    const allowedEvents = new Set([
      'start',
      'success',
      'error',
      'interruption',
      'expired_url',
      'retry_ok',
      'retry_failed',
    ]);
    if (!contentId || !allowedEvents.has(eventTypeRaw)) {
      return res.status(400).json({ ok: false, error: 'Valid contentId and eventType are required.' });
    }
    const latencyRaw = Number(body.latencyMs);
    const latencyMs =
      Number.isFinite(latencyRaw) && latencyRaw > 0 && latencyRaw < 120_000
        ? Math.round(latencyRaw)
        : undefined;
    const errorCode =
      typeof body.errorCode === 'string' || typeof body.errorCode === 'number'
        ? String(body.errorCode).slice(0, 40)
        : undefined;
    const errorMessage =
      typeof body.errorMessage === 'string' ? body.errorMessage.trim().slice(0, 240) : undefined;
    const sourceUrl =
      typeof body.sourceUrl === 'string' ? body.sourceUrl.trim().slice(0, 300) : undefined;

    try {
      await withStoreLock(() => {
        const store = loadStore();
        const content = store.content.find((c) => c.id === contentId);
        if (!content) return;
        const ch = (content.channelOrStudio || '').toLowerCase();
        const ep = episodeId ? store.episodes.find((e) => e.id === episodeId) : undefined;
        // Record ARY events always; also record errors on any channel so Owner sees interruptions
        if (ch.includes('ary') || eventTypeRaw === 'error' || eventTypeRaw === 'expired_url' || eventTypeRaw === 'interruption') {
          appendAryPlaybackEvent(store, {
            contentId: content.id,
            dramaTitle: content.title,
            episodeId: ep?.id || episodeId || 'unknown',
            episodeNumber: ep?.episodeNumber,
            channelOrStudio: content.channelOrStudio || 'Unknown',
            eventType: eventTypeRaw as 'start' | 'success' | 'error' | 'interruption' | 'expired_url' | 'retry_ok' | 'retry_failed',
            errorCode,
            errorMessage,
            latencyMs,
            sourceUrl,
          });
          saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
        }
      });
      res.json({ ok: true });
    } catch {
      res.json({ ok: false });
    }
  });

  // Owner-only ARY Playback Diagnostics & Live Probe
  app.get('/api/admin/ary-diagnostics', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    res.json({
      ok: true,
      diagnostics: buildAryDiagnosticsSnapshot(store),
      rateLimitDiagnostics: getRateLimitDiagnosticsSnapshot(),
    });
  });

  app.post('/api/admin/ary-diagnostics/probe', requireAdmin, createSoftRouteLimiter(6), async (req: AuthedRequest, res) => {
    const maxPerDrama = Math.min(4, Math.max(1, Number(req.body?.maxPerDrama || 2) || 2));
    try {
      const storeSnapshot = loadStoreReadOnly();
      const { results, probedAt } = await runLiveAryPlaybackProbe(storeSnapshot, maxPerDrama);
      await withStoreLock(() => {
        const store = loadStore();
        store.aryLastProbeResults = results;
        store.aryLastProbedAt = probedAt;
        addAuditLog(
          store,
          req.adminSession!.email,
          'ary_playback_probe',
          'system',
          'ary_diagnostics',
          'ARY Playback Diagnostics',
          `Probed ${results.length} ARY episodes (${results.filter((r) => r.available).length} oEmbed available).`
        );
        saveStore(store, { skipEpisodesWrite: true });
      });
      res.json({
        ok: true,
        probedAt,
        results,
        diagnostics: buildAryDiagnosticsSnapshot(loadStoreReadOnly()),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to probe ARY playback sources.',
      });
    }
  });

  // Public DASTAAN M+ LIVE digital TV channel state.
  // CRITICAL ISOLATION RULE (P18): Public viewer playback failures or arbitrary skip flags
  // MUST NEVER skip or advance the central LIVE broadcast for all viewers.
  const isolatedLiveClientErrors: Array<{
    timestamp: string;
    episodeId: string;
    reason: string;
    ipHash: string;
  }> = [];

  app.post('/api/live-broadcast/report-client-error', (req, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const episodeId = typeof body.episodeId === 'string' ? body.episodeId.trim().slice(0, 120) : 'unknown';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 220) : 'viewer_playback_error';
    const ipHash = String(req.ip || 'unknown').slice(-8);
    isolatedLiveClientErrors.unshift({
      timestamp: new Date().toISOString(),
      episodeId,
      reason,
      ipHash,
    });
    if (isolatedLiveClientErrors.length > 50) isolatedLiveClientErrors.length = 50;
    recordLiveAgentExternalEvent(
      'alert',
      'warning',
      `Isolated viewer playback error on ${episodeId} (central LIVE schedule preserved)`,
      reason
    );
    return res.json({
      ok: true,
      isolated: true,
      globalBroadcastSkipped: false,
      message: 'Playback issue logged locally for diagnostics without skipping the central LIVE broadcast.',
    });
  });

  app.get('/api/live-broadcast/now', async (req, res) => {
    const advance = String(req.query.advance || '') === '1';
    const finishedEpisodeId =
      typeof req.query.finishedEpisodeId === 'string' ? req.query.finishedEpisodeId.trim() : undefined;
    const ignoredClientFailure =
      String(req.query.skip || '') === '1' ||
      (typeof req.query.failedEpisodeId === 'string' && req.query.failedEpisodeId.trim().length > 0);

    // Log ignored client skip attempts safely without disturbing central LIVE broadcast
    if (ignoredClientFailure) {
      const reason =
        typeof req.query.failureReason === 'string'
          ? req.query.failureReason.trim().slice(0, 220)
          : 'viewer_client_failure_ignored';
      const epId =
        typeof req.query.failedEpisodeId === 'string' ? req.query.failedEpisodeId.trim().slice(0, 120) : 'unknown';
      isolatedLiveClientErrors.unshift({
        timestamp: new Date().toISOString(),
        episodeId: epId,
        reason,
        ipHash: String(req.ip || 'unknown').slice(-8),
      });
      if (isolatedLiveClientErrors.length > 50) isolatedLiveClientErrors.length = 50;
    }

    // Only allow natural episode completion to advance when finishedEpisodeId matches the active episode
    if (advance && finishedEpisodeId && !ignoredClientFailure) {
      const result = await withStoreLock(() => {
        const store = loadStore();
        ensureDastaanLiveChannel(store);
        const resolved = resolveCurrentLiveBroadcast(store, {
          advance: true,
          finishedEpisodeId,
        });
        if (resolved.mutated) {
          saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
          recordLiveAgentExternalEvent(
            'advance',
            'ok',
            `Broadcast advanced naturally → Now airing ${resolved.response.current ? `${resolved.response.current.dramaTitle} Ep ${resolved.response.current.episodeNumber}` : 'standby'}`,
            `Reason: ${resolved.response.reason}`
          );
        }
        return resolved.response;
      });
      return res.json(result);
    }

    const store = loadStoreReadOnly();
    const resolved = resolveCurrentLiveBroadcast(store, { advance: false });
    if (resolved.mutated) {
      await withStoreLock(() => {
        const writable = loadStore();
        ensureDastaanLiveChannel(writable);
        const updated = resolveCurrentLiveBroadcast(writable, { advance: false });
        if (updated.mutated) {
          saveStore(writable, { skipEpisodesWrite: true, skipAutoBackupHook: true });
        }
      });
    }
    // Backend guest LIVE playback gate (Section 11.4): keep public listings visible,
    // only gate the stream source URL when Owner sets allowGuestLivePlayback = false.
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const userCookie = typeof req.headers.cookie === 'string'
      ? req.headers.cookie.match(/(?:^|;\s*)dm_(?:user|admin)_session=([^;]+)/)?.[1]
      : undefined;
    const candidateToken = bearerToken || (userCookie ? decodeURIComponent(userCookie) : '');
    const callerAuthenticated = Boolean(candidateToken && verifySessionToken(candidateToken));
    const allowGuestLive = store.appSettings?.allowGuestLivePlayback !== false;
    const gatedResponse =
      !allowGuestLive && !callerAuthenticated && resolved.response.current
        ? {
            ...resolved.response,
            loginRequiredForPlayback: true,
            current: {
              ...resolved.response.current,
              source: {
                kind: 'none' as const,
                url: '',
                availableQualities: [],
                subtitles: [],
                audioTracks: [],
              },
            },
          }
        : {
            ...resolved.response,
            loginRequiredForPlayback: false,
          };

    res.json({
      ...gatedResponse,
      ...(ignoredClientFailure ? { isolatedClientError: true, globalBroadcastSkipped: false } : {}),
    });
  });

  // Owner-only AI Command Center, Workers Control Center CRUD, Knowledge Store,
  // Second-Accurate Duration/Schedule Validation, Off-Air Progress & User Analytics APIs
  app.get('/api/admin/ai/command-center', requireAdmin, (_req, res) => {
    res.json(getAiCommandCenterDashboard());
  });

  app.post('/api/admin/ai/command-center/execute', requireAdmin, async (req: AuthedRequest, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 600) : '';
    const targetWorkerId = typeof req.body?.targetWorkerId === 'string' ? req.body.targetWorkerId.trim() : undefined;
    if (!message) {
      return res.status(400).json({ ok: false, error: 'Please provide an instruction.' });
    }
    try {
      const outcome = await executeMasterCommandPipeline({
        message,
        actorEmail: req.adminSession!.email,
        targetWorkerId: targetWorkerId || undefined,
      });
      await withStoreLock(() => {
        const store = loadStore();
        addAuditLog(
          store,
          req.adminSession!.email,
          'ai_command_execute',
          'system',
          outcome.entry.taskId,
          outcome.entry.intent,
          `Executed AI command (${outcome.entry.language}): ${message.slice(0, 120)}`
        );
        saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
      });
      return res.status(outcome.job ? 202 : 200).json({ ok: true, ...outcome });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Command execution failed.',
      });
    }
  });

  app.post('/api/admin/ai/command-center/commands/:taskId/decision', requireAdmin, (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '').trim();
    const decision = String(req.body?.decision || '');
    if (decision !== 'approved' && decision !== 'dismissed') {
      return res.status(400).json({ ok: false, error: 'Decision must be "approved" or "dismissed".' });
    }
    const updated = decideCommandApproval(taskId, decision, req.adminSession!.email);
    if (!updated) return res.status(404).json({ ok: false, error: 'Command task not found.' });
    return res.json({ ok: true, entry: updated });
  });

  // Owner-only Drama Timers, Grounded Gemini Research & Typed Tool Registry APIs
  app.get('/api/admin/ai/timers', requireAdmin, (_req, res) => {
    res.json(getFullTimerDashboardSummary());
  });

  app.get('/api/admin/ai/timers/audit', requireAdmin, (_req, res) => {
    res.json({ ok: true, ...auditTimerIntegrity() });
  });

  app.get('/api/admin/ai/tools', requireAdmin, (_req, res) => {
    res.json({ ok: true, tools: MASTER_AI_TOOL_REGISTRY });
  });

  // Real 8-Service System Health Matrix (never shows green when unavailable)
  app.get('/api/admin/ai/system-health', requireAdmin, (_req, res) => {
    res.json({ ok: true, ...getRealSystemHealthMatrix() });
  });

  // Multi-Provider Search Status, Discovery, Evidence & Continuous Monitoring Config
  app.get('/api/admin/ai/providers', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      providers: getSearchProvidersStatus(),
      aiProviders: getAiProvidersStatus(),
      routingConfig: loadAiRoutingConfig(),
      resilience: listAllProviderMetrics(),
    });
  });

  app.get('/api/admin/ai/model-providers', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      aiProviders: getAiProvidersStatus(),
      routingConfig: loadAiRoutingConfig(),
      resilience: listAllProviderMetrics(),
    });
  });

  app.put('/api/admin/ai/model-providers/routing', requireAdmin, (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = saveAiRoutingConfig(body);
    res.json({ ok: true, routingConfig: updated, aiProviders: getAiProvidersStatus() });
  });

  app.post('/api/admin/ai/resilience/:providerId/reset', requireAdmin, (req, res) => {
    const providerId = String(req.params.providerId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 60);
    if (!providerId) return res.status(400).json({ ok: false, error: 'Invalid providerId' });
    const metrics = resetProviderCircuit(providerId);
    return res.json({ ok: true, metrics });
  });

  // Episode Duration Intelligence (exact ISO 8601 + official YouTube Data API v3)
  app.get('/api/admin/ai/durations/summary', requireAdmin, (_req, res) => {
    res.json({ ok: true, ...getEpisodeDurationIntelligenceSummary() });
  });

  app.post('/api/admin/ai/durations/verify', requireAdmin, async (req, res) => {
    const contentId = typeof req.body?.contentId === 'string' ? req.body.contentId.trim() : undefined;
    const episodeIds = Array.isArray(req.body?.episodeIds)
      ? req.body.episodeIds.map((id: unknown) => String(id).trim()).filter(Boolean)
      : undefined;
    const limit = typeof req.body?.limit === 'number' ? Math.max(1, Math.min(200, Math.floor(req.body.limit))) : 50;
    const out = await verifyAndSaveEpisodeDurations({ contentId, episodeIds, limit });
    res.json(out);
  });

  app.post('/api/admin/ai/durations/parse-iso', requireAdmin, (req, res) => {
    const iso = typeof req.body?.iso === 'string' ? req.body.iso : '';
    const seconds = parseIso8601DurationToSeconds(iso);
    res.json({ ok: seconds !== null, iso, seconds, readable: formatSecondsReadable(seconds) });
  });

  // 8-Drama Old Drama Rotation Governance (Khuda Aur Mohabbat removed; never guesses 2nd exclusion)
  app.get('/api/admin/ai/rotation', requireAdmin, (_req, res) => {
    res.json({ ok: true, ...getOldDramaRotationStatus() });
  });

  app.put('/api/admin/ai/rotation/second-exclusion', requireAdmin, (req: AuthedRequest, res) => {
    const title = req.body?.title === null ? null : typeof req.body?.title === 'string' ? req.body.title : '';
    const result = setSecondExcludedOldDrama(title, req.adminSession!.email);
    if (!result.ok) return res.status(400).json(result);
    return res.json({ ...result, status: getOldDramaRotationStatus() });
  });

  app.post('/api/admin/ai/rotation/override', requireAdmin, (req: AuthedRequest, res) => {
    const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : '';
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 260) : '';
    const kind =
      req.body?.kind === 'extra_episode' ||
      req.body?.kind === 'replace_drama' ||
      req.body?.kind === 'insert_movie' ||
      req.body?.kind === 'specific_episode'
        ? req.body.kind
        : 'custom_note';
    if (!date || !note) {
      return res.status(400).json({ ok: false, error: 'Valid YYYY-MM-DD date and override note are required.' });
    }
    const entry = addDateSpecificOverride({
      date,
      kind,
      contentId: typeof req.body?.contentId === 'string' ? req.body.contentId : undefined,
      dramaTitle: typeof req.body?.dramaTitle === 'string' ? req.body.dramaTitle : undefined,
      episodeNumber: typeof req.body?.episodeNumber === 'number' ? req.body.episodeNumber : undefined,
      maxDailyEpisodesOverride:
        typeof req.body?.maxDailyEpisodesOverride === 'number' && req.body.maxDailyEpisodesOverride >= 1
          ? Math.min(6, Math.floor(req.body.maxDailyEpisodesOverride))
          : undefined,
      note,
      createdBy: req.adminSession!.email,
    });
    return res.json({ ok: true, override: entry, governance: loadSchedulerGovernance() });
  });

  // Authoritative Daily Scheduler (same engine for manual, NL commands, movie insertion & auto)
  app.post('/api/admin/ai/authoritative-schedule/preview', requireAdmin, (req, res) => {
    const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : undefined;
    const insertOneMovie = Boolean(req.body?.insertOneMovie);
    const requestedMovieTitle = typeof req.body?.requestedMovieTitle === 'string' ? req.body.requestedMovieTitle : null;
    const requestedDramaTitles = Array.isArray(req.body?.requestedDramaTitles)
      ? req.body.requestedDramaTitles.map((t: unknown) => String(t).trim()).filter(Boolean)
      : undefined;
    const includeBlocks = Array.isArray(req.body?.includeBlocks)
      ? (req.body.includeBlocks as ScheduleBlockId[])
      : undefined;
    const plan = generateAuthoritativeSchedule({
      date,
      includeBlocks,
      insertOneMovie,
      requestedMovieTitle,
      requestedDramaTitles,
    });
    res.json(plan);
  });

  app.post('/api/admin/ai/authoritative-schedule/apply', requireAdmin, async (req: AuthedRequest, res) => {
    const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : undefined;
    const insertOneMovie = Boolean(req.body?.insertOneMovie);
    const requestedMovieTitle = typeof req.body?.requestedMovieTitle === 'string' ? req.body.requestedMovieTitle : null;
    const replaceDate = Boolean(req.body?.replaceDate);
    const plan = generateAuthoritativeSchedule({ date, insertOneMovie, requestedMovieTitle });
    const applied = await applyAuthoritativeSchedulePlan(plan, req.adminSession!.email, { replaceDate });
    if (!applied.ok) return res.status(400).json({ ...applied, plan });
    return res.json({ ...applied, plan });
  });

  app.post('/api/admin/ai/authoritative-schedule/repair-runtime', requireAdmin, async (req: AuthedRequest, res) => {
    const episodeId = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
    const newDurationSeconds = Number(req.body?.newDurationSeconds);
    if (!episodeId || !Number.isFinite(newDurationSeconds) || newDurationSeconds <= 0) {
      return res.status(400).json({ ok: false, error: 'Valid episodeId and positive newDurationSeconds are required.' });
    }
    const result = await repairScheduleForEpisodeRuntimeChange({
      episodeId,
      newDurationSeconds,
      actorEmail: req.adminSession!.email,
    });
    return res.status(result.ok ? 200 : 400).json(result);
  });

  app.get('/api/admin/ai/discovery', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      items: loadDiscoveredDramas(),
      runs: loadDiscoveryRuns().slice(0, 20),
      config: loadDiscoveryConfig(),
      providers: getSearchProvidersStatus(),
    });
  });

  app.post('/api/admin/ai/discovery/run', requireAdmin, async (req: AuthedRequest, res) => {
    const mode =
      req.body?.mode === 'upcoming' || req.body?.mode === 'channel_refresh'
        ? (req.body.mode as 'upcoming' | 'channel_refresh')
        : 'full_on_air';
    const channels = Array.isArray(req.body?.channels)
      ? req.body.channels.map((c: unknown) => String(c).trim()).filter(Boolean)
      : undefined;

    const job = startDurableJob({
      type: 'ai_audit',
      label: `Discovery: ${mode === 'upcoming' ? 'Upcoming Dramas' : 'All Channels On-Air'}`,
      actorEmail: req.adminSession!.email,
      idempotencyKey: `discovery_run_${mode}`,
      runner: async ({ updateProgress }) => {
        const result = await runMultiProviderDiscovery({
          mode,
          channels,
          onProgress: (pct, msg) => updateProgress(pct, msg),
        });
        return {
          summary: `Discovered ${result.report.totalDiscovered} drama(s) across ${result.report.channelsSearched.length} channel(s): ${result.report.verifiedOnAir} ON-AIR, ${result.report.upcoming} UPCOMING, ${result.report.pendingVerification} pending (${result.report.providersFailed.length} provider failure(s)).`,
          data: result.report as unknown as Record<string, unknown>,
        };
      },
    });
    return res.status(202).json({ ok: true, job });
  });

  app.post('/api/admin/ai/discovery/items/:id/promote', requireAdmin, async (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const rawTarget = String(req.body?.targetStatus || 'ON-AIR').toUpperCase();
    const targetStatus: 'ON-AIR' | 'UPCOMING' | 'OFF-AIR' =
      rawTarget === 'UPCOMING' ? 'UPCOMING' : rawTarget === 'OFF-AIR' ? 'OFF-AIR' : 'ON-AIR';
    const result = await applyDiscoveredDramaToCatalog(id, targetStatus, req.adminSession!.email);
    if (!result.ok) {
      return res.status(400).json({ ok: false, error: result.error || 'Could not update drama status.' });
    }
    return res.json(result);
  });

  app.get('/api/admin/ai/discovery/config', requireAdmin, (_req, res) => {
    res.json({ ok: true, config: loadDiscoveryConfig() });
  });

  app.put('/api/admin/ai/discovery/config', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const updated = saveDiscoveryConfig({
      continuousMonitoringEnabled:
        typeof body.continuousMonitoringEnabled === 'boolean' ? body.continuousMonitoringEnabled : undefined,
      intervalMinutes: typeof body.intervalMinutes === 'number' ? body.intervalMinutes : undefined,
      configuredChannels: Array.isArray(body.configuredChannels)
        ? body.configuredChannels.map((c) => String(c))
        : undefined,
    });
    res.json({ ok: true, config: updated });
  });

  app.get('/api/admin/ai/evidence', requireAdmin, (_req, res) => {
    res.json({ ok: true, evidence: loadEvidenceStore().slice(0, 200) });
  });

  // Persistent Worker Task Queue & Event Bus
  app.get('/api/admin/ai/tasks', requireAdmin, (_req, res) => {
    res.json({
      ok: true,
      tasks: loadWorkerTasks().slice(0, 120),
      events: loadSystemEvents().slice(0, 120),
    });
  });

  app.get('/api/admin/ai/events', requireAdmin, (_req, res) => {
    res.json({ ok: true, events: loadSystemEvents().slice(0, 150) });
  });

  app.post('/api/admin/ai/tasks/:taskId/retry', requireAdmin, (req: AuthedRequest, res) => {
    const updated = retryWorkerTask(String(req.params.taskId || '').trim());
    if (!updated) return res.status(404).json({ ok: false, error: 'Task not found.' });
    res.json({ ok: true, task: updated });
  });

  app.post('/api/admin/ai/tasks/:taskId/cancel', requireAdmin, (req: AuthedRequest, res) => {
    const updated = cancelWorkerTask(String(req.params.taskId || '').trim());
    if (!updated) return res.status(404).json({ ok: false, error: 'Task not found.' });
    res.json({ ok: true, task: updated });
  });

  // Episode Timer Control & Episode → Channel Worker Handoff
  app.post('/api/admin/ai/timers/:dramaId/handoff-channel', requireAdmin, (req: AuthedRequest, res) => {
    const dramaId = String(req.params.dramaId || '').trim();
    try {
      const handoff = handoffTimerToChannelWorker(dramaId, req.adminSession!.email);
      return res.json({ ok: true, ...handoff });
    } catch (err) {
      return res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Handoff failed.' });
    }
  });

  app.post('/api/admin/ai/timers/:dramaId/control', requireAdmin, (req: AuthedRequest, res) => {
    const dramaId = String(req.params.dramaId || '').trim();
    const action = String(req.body?.action || '');
    if (action !== 'pause' && action !== 'resume' && action !== 'cancel' && action !== 'retry') {
      return res.status(400).json({ ok: false, error: 'action must be pause, resume, cancel, or retry.' });
    }
    const timer = controlDramaTimer(dramaId, action, req.adminSession!.email);
    if (!timer) return res.status(404).json({ ok: false, error: 'Timer not found.' });
    return res.json({ ok: true, timer });
  });

  app.post('/api/admin/ai/channel-tasks/:taskId/execute', requireAdmin, async (req: AuthedRequest, res) => {
    const taskId = String(req.params.taskId || '').trim();
    try {
      const result = await executeChannelAvailabilityCheck(taskId, req.adminSession!.email);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(404).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Channel availability check failed.',
      });
    }
  });

  // Exact Priority 11 Approved 10-Drama Off-Air Scheduler (8:00 PM – 7:00 AM PKT)
  app.get('/api/admin/ai/off-air-schedule/preview', requireAdmin, (req, res) => {
    const startDate = typeof req.query.date === 'string' ? req.query.date.trim() : undefined;
    const estMin = Number(req.query.estimatedFallbackMinutes || 0);
    const estSec = Number.isFinite(estMin) && estMin > 0 ? Math.round(estMin * 60) : null;
    res.json(buildApprovedOffAirNightlySchedule({ startDate, estimatedFallbackSeconds: estSec }));
  });

  app.post('/api/admin/ai/off-air-schedule/apply', requireAdmin, async (req: AuthedRequest, res) => {
    const startDate = typeof req.body?.date === 'string' ? req.body.date.trim() : undefined;
    const estMin = Number(req.body?.estimatedFallbackMinutes || 0);
    const estSec = Number.isFinite(estMin) && estMin > 0 ? Math.round(estMin * 60) : null;
    const result = await applyApprovedOffAirNightlySchedule({
      startDate,
      actorEmail: req.adminSession!.email,
      estimatedFallbackSeconds: estSec,
    });
    if (!result.ok) return res.status(400).json(result);
    return res.json(result);
  });

  app.post('/api/admin/ai/timers/sync-all', requireAdmin, async (req: AuthedRequest, res) => {
    const runGeminiResearch = req.body?.runGeminiResearch === true;
    const synced = ensureAllOnAirTimerRecords();
    await withStoreLock(() => {
      const store = loadStore();
      addAuditLog(
        store,
        req.adminSession!.email,
        'ai_timers_sync_all',
        'system',
        'drama_timers',
        'On-Air Drama Timers',
        `Synced all ${synced.totalOnAir} On-Air dramas (${synced.createdCount} new, ${synced.verifiedCount} verified, ${synced.unknownCount} unknown).`
      );
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    });

    if (!runGeminiResearch) {
      return res.json({ ok: true, ...synced, audit: auditTimerIntegrity() });
    }

    const targets = synced.timers.filter(
      (t) => t.category === 'on_air' && !t.verificationStatus.startsWith('Verified')
    );
    const job = startDurableJob({
      type: 'ai_audit',
      label: `Grounded Timer Research (${targets.length} On-Air dramas)`,
      actorEmail: req.adminSession!.email,
      idempotencyKey: 'drama_timers_batch_research',
      runner: async ({ updateProgress }) => {
        let processed = 0;
        let verified = 0;
        let errors = 0;
        for (const t of targets) {
          processed += 1;
          updateProgress(
            Math.round((processed / Math.max(1, targets.length)) * 95),
            `Researching ${t.dramaTitle} (${processed}/${targets.length})...`
          );
          const result = await researchSingleDramaTimerWithGemini(t.dramaId);
          if (result.lastError) errors += 1;
          else if (result.verificationStatus.startsWith('Verified')) verified += 1;
        }
        return {
          summary: `Completed grounded research across all ${targets.length} unverified On-Air drama(s): ${verified} verified, ${errors} error(s).`,
        };
      },
    });
    return res.status(202).json({ ok: true, ...synced, job });
  });

  app.post('/api/admin/ai/timers/:dramaId/research', requireAdmin, async (req: AuthedRequest, res) => {
    const dramaId = String(req.params.dramaId || '').trim();
    if (!dramaId) {
      return res.status(400).json({ ok: false, error: 'dramaId is required.' });
    }
    try {
      const record = await researchSingleDramaTimerWithGemini(dramaId);
      await withStoreLock(() => {
        const store = loadStore();
        addAuditLog(
          store,
          req.adminSession!.email,
          'ai_timer_research',
          'content',
          dramaId,
          record.dramaTitle,
          `Researched timer for ${record.dramaTitle}: status=${record.verificationStatus}, TV=${record.originalTvBroadcastTime || 'Unknown'}, Online=${record.officialOnlineUploadTime || 'Unknown'}.`
        );
        saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
      });
      return res.json({ ok: true, timer: record });
    } catch (err) {
      return res.status(404).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to research drama timer.',
      });
    }
  });

  app.put('/api/admin/ai/timers/:dramaId', requireAdmin, async (req: AuthedRequest, res) => {
    const dramaId = String(req.params.dramaId || '').trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const allowedStatuses = new Set<TimerVerificationStatus>([
      'Verified Official',
      'Verified from Multiple Reliable Sources',
      'Historically Observed',
      'Estimated',
      'Unverified',
      'Conflicting',
      'Unknown',
    ]);
    const verificationStatus =
      typeof body.verificationStatus === 'string' &&
      allowedStatuses.has(body.verificationStatus as TimerVerificationStatus)
        ? (body.verificationStatus as TimerVerificationStatus)
        : undefined;

    const updated = updateDramaTimerManual(dramaId, req.adminSession!.email, {
      broadcastDays: Array.isArray(body.broadcastDays)
        ? body.broadcastDays.map((d) => String(d))
        : undefined,
      originalTvBroadcastTime:
        body.originalTvBroadcastTime === null || typeof body.originalTvBroadcastTime === 'string'
          ? (body.originalTvBroadcastTime as string | null)
          : undefined,
      officialOnlineUploadTime:
        body.officialOnlineUploadTime === null || typeof body.officialOnlineUploadTime === 'string'
          ? (body.officialOnlineUploadTime as string | null)
          : undefined,
      expectedAvailabilityTime:
        body.expectedAvailabilityTime === null || typeof body.expectedAvailabilityTime === 'string'
          ? (body.expectedAvailabilityTime as string | null)
          : undefined,
      verificationStatus,
      note: typeof body.note === 'string' ? body.note.slice(0, 300) : undefined,
    });
    if (!updated) return res.status(404).json({ ok: false, error: 'Drama timer record not found.' });
    await withStoreLock(() => {
      const store = loadStore();
      addAuditLog(
        store,
        req.adminSession!.email,
        'ai_timer_manual_update',
        'content',
        dramaId,
        updated.dramaTitle,
        `Manually updated timer for ${updated.dramaTitle}: TV=${updated.originalTvBroadcastTime || 'Unknown'}, Upload=${updated.officialOnlineUploadTime || 'Unknown'}, Status=${updated.verificationStatus}.`
      );
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    });
    return res.json({ ok: true, timer: updated });
  });

  app.post('/api/admin/ai/workers/create', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const name = typeof body.name === 'string' ? body.name : '';
    const role = typeof body.role === 'string' ? body.role : '';
    const description = typeof body.description === 'string' ? body.description : '';
    const priority = body.priority === 'low' || body.priority === 'high' ? body.priority : 'normal';
    const authorizedTools = Array.isArray(body.authorizedTools)
      ? body.authorizedTools.map((t) => String(t))
      : undefined;
    const sandboxStatus = body.sandboxStatus === 'active' ? 'active' : 'sandbox';
    const policyRaw = body.executionPolicy && typeof body.executionPolicy === 'object'
      ? (body.executionPolicy as Record<string, unknown>)
      : undefined;
    const executionPolicy = policyRaw
      ? {
          maxRunsPerHour: typeof policyRaw.maxRunsPerHour === 'number' ? policyRaw.maxRunsPerHour : undefined,
          timeoutMs: typeof policyRaw.timeoutMs === 'number' ? policyRaw.timeoutMs : undefined,
          maxBudgetPerRun: typeof policyRaw.maxBudgetPerRun === 'number' ? policyRaw.maxBudgetPerRun : undefined,
        }
      : undefined;
    const result = createCustomWorker({
      name,
      role,
      description,
      priority,
      authorizedTools,
      sandboxStatus,
      executionPolicy,
    });
    if (!result.ok) {
      return res.status(409).json(result);
    }
    return res.status(201).json({ ok: true, worker: result.worker, workers: listAllManagedWorkers() });
  });

  app.put('/api/admin/ai/workers/:id/promote', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '').trim();
    const result = promoteCustomWorker(workerId);
    if (!result.ok) return res.status(404).json(result);
    return res.json({ ok: true, worker: result.worker, workers: listAllManagedWorkers() });
  });

  app.post('/api/admin/ai/workers/:id/rollback', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '').trim();
    const targetVersion = typeof req.body?.version === 'string' ? req.body.version : undefined;
    const result = rollbackCustomWorkerVersion(workerId, targetVersion);
    if (!result.ok) return res.status(400).json(result);
    return res.json({ ok: true, worker: result.worker, workers: listAllManagedWorkers() });
  });

  app.put('/api/admin/ai/workers/:id/config', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = updateCustomWorkerConfig(workerId, {
      role: typeof body.role === 'string' ? body.role : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      authorizedTools: Array.isArray(body.authorizedTools) ? body.authorizedTools.map((t) => String(t)) : undefined,
      priority: body.priority === 'low' || body.priority === 'normal' || body.priority === 'high' ? body.priority : undefined,
      executionPolicy: body.executionPolicy && typeof body.executionPolicy === 'object'
        ? (body.executionPolicy as { maxRunsPerHour?: number; timeoutMs?: number; maxBudgetPerRun?: number })
        : undefined,
    });
    if (!result.ok) return res.status(404).json(result);
    return res.json({ ok: true, worker: result.worker, workers: listAllManagedWorkers() });
  });

  app.delete('/api/admin/ai/workers/:id', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '').trim();
    const result = deleteCustomWorker(workerId);
    if (!result.ok) return res.status(400).json(result);
    return res.json({ ok: true, workers: listAllManagedWorkers() });
  });

  app.put('/api/admin/ai/workers/:id/control', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const action = body.action;
    if (action !== 'pause' && action !== 'resume' && action !== 'retire' && action !== 'update') {
      return res.status(400).json({ ok: false, error: 'Action must be pause, resume, retire, or update.' });
    }
    const priority = body.priority === 'low' || body.priority === 'normal' || body.priority === 'high' ? body.priority : undefined;
    const customNotes = typeof body.customNotes === 'string' ? body.customNotes : undefined;
    const result = updateWorkerControl(workerId, action, { priority, customNotes });
    if (!result.ok) return res.status(404).json(result);
    return res.json({ ok: true, worker: result.worker, workers: listAllManagedWorkers() });
  });

  app.get('/api/admin/ai/knowledge', requireAdmin, (_req, res) => {
    res.json({ ok: true, items: loadKnowledgeStore() });
  });

  app.post('/api/admin/ai/knowledge', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
    const summary = typeof body.summary === 'string' ? body.summary.trim().slice(0, 600) : '';
    if (!title || !summary) {
      return res.status(400).json({ ok: false, error: 'Title and summary are required.' });
    }
    const category =
      body.category === 'research' ||
      body.category === 'procedure' ||
      body.category === 'failure_pattern' ||
      body.category === 'schedule_rule' ||
      body.category === 'performance'
        ? body.category
        : 'research';
    const item = addKnowledgeEntry({
      category,
      title,
      summary,
      source: typeof body.source === 'string' && body.source.trim() ? body.source.trim().slice(0, 80) : req.adminSession!.email,
      confidence: body.confidence === 'estimated' ? 'estimated' : 'verified',
    });
    return res.status(201).json({ ok: true, item });
  });

  app.get('/api/admin/live-broadcast/duration-audit', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    res.json({ ok: true, audit: auditCatalogDurations(store.content, store.episodes) });
  });

  app.get('/api/admin/live-broadcast/validate-schedule', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const cfg = getOrInitLiveBroadcast(store);
    res.json({ ok: true, validation: validateScheduleSecondAccurate(cfg.schedule || []) });
  });

  app.get('/api/admin/live-broadcast/off-air-progress', requireAdmin, (_req, res) => {
    res.json({ ok: true, items: getOffAirProgressSnapshot() });
  });

  app.put('/api/admin/live-broadcast/off-air-progress/:contentId', requireAdmin, async (req: AuthedRequest, res) => {
    const contentId = String(req.params.contentId || '').trim();
    if (!contentId) return res.status(400).json({ ok: false, error: 'contentId is required.' });
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const record = await updateOffAirDramaProgress(contentId, req.adminSession!.email, {
      dramaTitle: typeof body.dramaTitle === 'string' ? body.dramaTitle.trim().slice(0, 120) : undefined,
      currentEpisodeNumber: typeof body.currentEpisodeNumber === 'number' ? body.currentEpisodeNumber : undefined,
      morningSlotTime: typeof body.morningSlotTime === 'string' ? body.morningSlotTime.trim().slice(0, 10) : undefined,
      afternoonSlotTime: typeof body.afternoonSlotTime === 'string' ? body.afternoonSlotTime.trim().slice(0, 10) : undefined,
      completionStatus:
        body.completionStatus === 'active' || body.completionStatus === 'completed' || body.completionStatus === 'paused'
          ? body.completionStatus
          : undefined,
      note: typeof body.note === 'string' ? body.note.trim().slice(0, 200) : undefined,
    });
    res.json({ ok: true, record });
  });

  // Safe Privacy-Preserving User Analytics APIs (NEVER exposes passwordHash or tokens)
  app.get('/api/admin/analytics/users', requireAdmin, (req, res) => {
    const store = loadStoreReadOnly();
    const nowMs = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    const fiveMinMs = 5 * 60 * 1000;

    const rawRange = String(req.query.range || 'all').toLowerCase();
    const range: 'today' | 'week' | 'month' | 'custom' | 'all' =
      rawRange === 'today' || rawRange === 'week' || rawRange === 'month' || rawRange === 'custom'
        ? rawRange
        : 'all';
    const startDate =
      typeof req.query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.startDate)
        ? req.query.startDate
        : '';
    const endDate =
      typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate)
        ? req.query.endDate
        : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit || '50'), 10) || 50));

    const todayKey = getPktDateKey(nowMs);
    const weekStartKey = getPktDateKey(nowMs - 6 * dayMs);
    const monthStartKey = getPktDateKey(nowMs - 29 * dayMs);

    const isDateInRange = (dayKey: string): boolean => {
      if (range === 'today') return dayKey === todayKey;
      if (range === 'week') return dayKey >= weekStartKey && dayKey <= todayKey;
      if (range === 'month') return dayKey >= monthStartKey && dayKey <= todayKey;
      if (range === 'custom') {
        if (startDate && dayKey < startDate) return false;
        if (endDate && dayKey > endDate) return false;
        return true;
      }
      return true;
    };

    const mappedUsers = store.users.map((u) => {
      let rangeAppSeconds = u.appActiveSeconds || 0;
      let rangeWatchSeconds = u.watchTimeSeconds || 0;
      let rangePlays = 0;
      if (range !== 'all') {
        rangeAppSeconds = 0;
        rangeWatchSeconds = 0;
        for (const [dKey, dm] of Object.entries(u.dailyMetrics || {})) {
          if (isDateInRange(dKey)) {
            rangeAppSeconds += dm.appSeconds || 0;
            rangeWatchSeconds += dm.watchSeconds || 0;
            rangePlays += dm.plays || 0;
          }
        }
      } else {
        for (const dm of Object.values(u.dailyMetrics || {})) {
          rangePlays += dm.plays || 0;
        }
      }
      const lastActiveAt = u.lastActiveAt || u.updatedAt || u.createdAt;
      const lastActiveMs = Date.parse(lastActiveAt) || 0;
      const lastActiveDayKey = lastActiveMs > 0 ? getPktDateKey(lastActiveMs) : '';

      return {
        uid: u.uid,
        displayName: u.displayName,
        email: u.email,
        authProvider: u.authProvider || 'custom',
        emailVerified: Boolean(u.emailVerified),
        createdAt: u.createdAt,
        lastActiveAt,
        lastLoginAt: u.lastLoginAt || u.createdAt,
        loginCount: u.loginCount || 1,
        favoritesCount: (u.watchlist || []).length,
        continueWatchingCount: (u.history || []).filter((h) => !h.completed).length,
        historyCount: (u.history || []).length,
        ratingsCount: (u.ratings || []).length,
        appActiveSeconds: range === 'all' ? (u.appActiveSeconds || 0) : rangeAppSeconds,
        watchTimeSeconds: range === 'all' ? (u.watchTimeSeconds || 0) : rangeWatchSeconds,
        lifetimeAppActiveSeconds: u.appActiveSeconds || 0,
        lifetimeWatchTimeSeconds: u.watchTimeSeconds || 0,
        rangePlays,
        activeInRange:
          range === 'all' ||
          rangeAppSeconds > 0 ||
          rangeWatchSeconds > 0 ||
          (lastActiveDayKey ? isDateInRange(lastActiveDayKey) : false),
        accountStatus: u.emailVerified ? 'active' : 'pending_verification',
      };
    });

    const googleUsers = mappedUsers.filter((u) => u.authProvider === 'firebase_google').length;
    const appleUsers = mappedUsers.filter((u) => String(u.authProvider).includes('apple')).length;
    const activeNowCount = mappedUsers.filter((u) => nowMs - Date.parse(u.lastActiveAt) <= fiveMinMs).length;
    const dau = mappedUsers.filter((u) => nowMs - Date.parse(u.lastActiveAt) <= dayMs).length;
    const wau = mappedUsers.filter((u) => nowMs - Date.parse(u.lastActiveAt) <= 7 * dayMs).length;
    const mau = mappedUsers.filter((u) => nowMs - Date.parse(u.lastActiveAt) <= 30 * dayMs).length;
    const returningUsers = mappedUsers.filter((u) => u.loginCount > 1).length;
    const totalLogins = mappedUsers.reduce((sum, u) => sum + u.loginCount, 0);

    const storeDailyEntries = Object.entries(store.analytics.dailyMetrics || {})
      .filter(([dayKey]) => isDateInRange(dayKey))
      .sort(([a], [b]) => a.localeCompare(b));

    let totalAppActiveSeconds = 0;
    let totalWatchTimeSeconds = 0;
    if (storeDailyEntries.length > 0 || range !== 'all') {
      for (const [, dm] of storeDailyEntries) {
        totalAppActiveSeconds += dm.appSeconds || 0;
        totalWatchTimeSeconds += dm.watchSeconds || 0;
      }
    } else {
      totalAppActiveSeconds = mappedUsers.reduce((s, u) => s + u.lifetimeAppActiveSeconds, 0);
      totalWatchTimeSeconds = mappedUsers.reduce((s, u) => s + u.lifetimeWatchTimeSeconds, 0);
    }
    const activeUsersForAvg = mappedUsers.filter((u) => u.appActiveSeconds > 0).length;
    const avgAppActiveSeconds = activeUsersForAvg
      ? Math.round(totalAppActiveSeconds / activeUsersForAvg)
      : 0;

    let filteredUsers = mappedUsers.filter((u) => u.activeInRange);
    if (search) {
      filteredUsers = filteredUsers.filter(
        (u) =>
          (u.displayName || '').toLowerCase().includes(search) ||
          (u.email || '').toLowerCase().includes(search) ||
          u.uid.toLowerCase().includes(search) ||
          u.authProvider.toLowerCase().includes(search)
      );
    }
    filteredUsers.sort((a, b) => Date.parse(b.lastActiveAt) - Date.parse(a.lastActiveAt));

    const totalMatched = filteredUsers.length;
    const totalPages = Math.max(1, Math.ceil(totalMatched / limit));
    const safePage = Math.min(page, totalPages);
    const pagedUsers = filteredUsers.slice((safePage - 1) * limit, safePage * limit);

    res.json({
      ok: true,
      range,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      page: safePage,
      limit,
      totalMatched,
      totalPages,
      summary: {
        totalRegisteredUsers: mappedUsers.length,
        googleUsers,
        appleUsers,
        emailUsers: Math.max(0, mappedUsers.length - googleUsers - appleUsers),
        totalLogins,
        activeNowCount,
        dau,
        wau,
        mau,
        activeLast7Days: wau,
        returningUsers,
        totalAppActiveSeconds,
        totalWatchTimeSeconds,
        avgAppActiveSeconds,
      },
      dailySeries: storeDailyEntries.slice(-30).map(([date, dm]) => ({
        date,
        appSeconds: dm.appSeconds || 0,
        watchSeconds: dm.watchSeconds || 0,
        plays: dm.plays || 0,
        guestActiveSessions: dm.guestActiveSessions || 0,
      })),
      users: pagedUsers,
    });
  });

  app.post('/api/admin/analytics/users/sync-directory', requireAdmin, (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const incoming = Array.isArray(body.users) ? body.users : [];
    if (incoming.length === 0) {
      return res.json({ ok: true, added: 0, updated: 0 });
    }
    const store = loadStore();
    let added = 0;
    let updated = 0;
    const byUid = new Map(store.users.map((u) => [u.uid, u]));
    for (const raw of incoming.slice(0, 500)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const uid = typeof item.uid === 'string' ? item.uid.trim().slice(0, 128) : '';
      const email = typeof item.email === 'string' ? item.email.trim().toLowerCase().slice(0, 254) : '';
      if (!uid) continue;
      const displayName =
        typeof item.displayName === 'string' && item.displayName.trim()
          ? item.displayName.trim().slice(0, 60)
          : email.split('@')[0] || 'Member';
      const existing = byUid.get(uid);
      const nowIso = new Date().toISOString();
      if (!existing) {
        const createdUser: StoredUser = {
          uid,
          email,
          displayName,
          passwordHash: '',
          emailVerified: item.emailVerified !== false,
          authProvider: item.authProvider === 'custom' ? 'custom' : 'firebase_google',
          preferences: {
            language: 'en',
            preferredQuality: 'auto',
            preferredAudio: 'original',
            preferredSubtitle: 'off',
            autoPlayNext: true,
            notifyNewEpisodes: true,
            notifyNewReleases: true,
            notifyPromos: true,
            notifyInactivity: true,
          },
          watchlist: [],
          history: [],
          ratings: [],
          loginCount: 1,
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso,
          updatedAt: nowIso,
          lastActiveAt: typeof item.lastLoginAt === 'string' ? item.lastLoginAt : nowIso,
          lastLoginAt: typeof item.lastLoginAt === 'string' ? item.lastLoginAt : nowIso,
        };
        store.users.push(createdUser);
        byUid.set(uid, createdUser);
        added += 1;
      } else {
        let changed = false;
        if (!existing.email && email) {
          existing.email = email;
          changed = true;
        }
        if ((!existing.displayName || existing.displayName === 'Member') && displayName !== 'Member') {
          existing.displayName = displayName;
          changed = true;
        }
        if (changed) {
          existing.updatedAt = nowIso;
          updated += 1;
        }
      }
    }
    if (added > 0 || updated > 0) {
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    }
    return res.json({ ok: true, added, updated, totalUsers: store.users.length });
  });

  app.get('/api/admin/analytics/users/:uid', requireAdmin, (req, res) => {
    const uid = String(req.params.uid || '').trim();
    const store = loadStoreReadOnly();
    const u = store.users.find((x) => x.uid === uid);
    if (!u) return res.status(404).json({ ok: false, error: 'User not found.' });
    const contentById = new Map(store.content.map((c) => [c.id, c]));
    const dailyBreakdown = Object.entries(u.dailyMetrics || {})
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 30)
      .map(([date, dm]) => ({
        date,
        appSeconds: dm.appSeconds || 0,
        watchSeconds: dm.watchSeconds || 0,
        plays: dm.plays || 0,
      }));
    return res.json({
      ok: true,
      user: {
        uid: u.uid,
        displayName: u.displayName,
        email: u.email,
        authProvider: u.authProvider || 'custom',
        emailVerified: Boolean(u.emailVerified),
        createdAt: u.createdAt,
        lastActiveAt: u.lastActiveAt || u.updatedAt || u.createdAt,
        lastLoginAt: u.lastLoginAt || u.createdAt,
        loginCount: u.loginCount || 1,
        appActiveSeconds: u.appActiveSeconds || 0,
        watchTimeSeconds: u.watchTimeSeconds || 0,
        accountStatus: u.emailVerified ? 'active' : 'pending_verification',
        dailyBreakdown,
        favorites: (u.watchlist || []).slice(0, 30).map((w) => ({
          contentId: w.contentId,
          title: contentById.get(w.contentId)?.title || w.contentId,
          addedAt: w.addedAt,
        })),
        continueWatching: (u.history || []).slice(0, 30).map((h) => ({
          contentId: h.contentId,
          episodeId: h.episodeId,
          title: contentById.get(h.contentId)?.title || h.contentId,
          progressSeconds: h.progressSeconds,
          completed: h.completed,
          updatedAt: h.updatedAt,
        })),
        totalRatings: (u.ratings || []).length,
      },
    });
  });

  // Owner-only Multi-Agent Master AI, Durable Jobs & Old Drama Priority Pool APIs
  const VALID_WORKER_IDS = new Set<SpecialistWorkerId>([
    'scheduling_worker',
    'channel_sync_worker',
    'episode_metadata_worker',
    'upcoming_discovery_worker',
    'timer_worker',
    'backup_worker',
    'data_integrity_worker',
    'player_diagnostics_worker',
    'performance_worker',
    'app_issue_diagnosis_worker',
    'error_monitoring_worker',
    'technology_research_worker',
    'banner_sync_worker',
    'analytics_worker',
    'tv_compatibility_worker',
    'build_release_worker',
  ]);

  app.get('/api/admin/ai/workers', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const cfg = getOrInitLiveBroadcast(store);
    res.json({
      ok: true,
      workers: loadSpecialistWorkers(),
      proposals: loadImprovementProposals(),
      jobs: loadDurableJobs().slice(0, 25),
      isolatedLiveClientErrors: isolatedLiveClientErrors.slice(0, 15),
      oldDramaPriorityPool:
        Array.isArray(cfg.oldDramaPriorityPool) && cfg.oldDramaPriorityPool.length > 0
          ? cfg.oldDramaPriorityPool
          : DEFAULT_OLD_DRAMA_PRIORITY_POOL,
    });
  });

  app.post('/api/admin/ai/workers/:id/run', requireAdmin, (req: AuthedRequest, res) => {
    const workerId = String(req.params.id || '') as SpecialistWorkerId;
    if (!VALID_WORKER_IDS.has(workerId)) {
      return res.status(400).json({ ok: false, error: 'Unknown specialist worker ID.' });
    }
    const job = startDurableJob({
      type: 'worker_run',
      label: `Specialist AI Worker: ${workerId}`,
      actorEmail: req.adminSession!.email,
      idempotencyKey: `worker_${workerId}`,
      runner: async ({ updateProgress }) => {
        updateProgress(25, `Auditing live data for ${workerId}...`);
        const result = runSpecialistWorker(workerId);
        updateProgress(90, `Persisted ${result.worker.name} report.`);
        return {
          summary: result.worker.lastResultSummary || `${result.worker.name} completed.`,
          data: {
            workerId,
            status: result.worker.status,
            newProposals: result.newProposals.length,
          },
        };
      },
    });
    return res.status(202).json({ ok: true, job });
  });

  app.post('/api/admin/ai/workers/run-all', requireAdmin, (req: AuthedRequest, res) => {
    const count = VALID_WORKER_IDS.size;
    const job = startDurableJob({
      type: 'ai_audit',
      label: `Full ${count}-Worker Master AI Audit`,
      actorEmail: req.adminSession!.email,
      idempotencyKey: 'worker_audit_all',
      runner: async ({ updateProgress }) => {
        updateProgress(15, `Running all ${count} real backend specialist workers...`);
        const audit = runAllSpecialistWorkersAudit();
        const errors = audit.workers.filter((w) => w.status === 'error').length;
        const proposedCount = audit.proposals.filter((p) => p.status === 'proposed').length;
        updateProgress(95, `Completed ${audit.workers.length} workers (${errors} error(s)).`);
        return {
          summary: `All ${audit.workers.length} specialist workers completed live audit (${errors} error(s), ${proposedCount} proposed upgrade(s) awaiting approval).`,
          data: {
            workersRun: audit.workers.length,
            errors,
            completedAt: audit.completedAt,
          },
        };
      },
    });
    return res.status(202).json({ ok: true, job });
  });

  app.post('/api/admin/ai/proposals/:id/decision', requireAdmin, async (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    const decision = String(req.body?.decision || '');
    if (decision !== 'approved' && decision !== 'dismissed') {
      return res.status(400).json({ ok: false, error: 'Decision must be "approved" or "dismissed".' });
    }
    const updated = updateProposalDecision(id, decision);
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Improvement proposal not found.' });
    }
    await withStoreLock(() => {
      const store = loadStore();
      addAuditLog(
        store,
        req.adminSession!.email,
        'ai_proposal_decision',
        'system',
        id,
        updated.title,
        `Owner marked AI improvement proposal as ${decision}.`
      );
      saveStore(store, { skipEpisodesWrite: true, skipAutoBackupHook: true });
    });
    return res.json({ ok: true, proposal: updated });
  });

  app.post('/api/admin/ai/command', requireAdmin, async (req: AuthedRequest, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim().slice(0, 600) : '';
    if (!message) {
      return res.status(400).json({ ok: false, error: 'Please provide a command message.' });
    }
    const { intent } = interpretMultilingualAiIntent(message);
    const store = loadStoreReadOnly();

    if (intent === 'worker_status' || intent === 'error_audit') {
      const workerId: SpecialistWorkerId =
        intent === 'error_audit' ? 'error_monitoring_worker' : 'app_issue_diagnosis_worker';
      const result = runSpecialistWorker(workerId);
      return res.json({
        ok: true,
        intent,
        reply: result.worker.lastResultSummary || 'Worker audit completed.',
        workers: loadSpecialistWorkers(),
      });
    }
    if (intent === 'banner_sync_verify') {
      const result = runSpecialistWorker('banner_sync_worker');
      return res.json({ ok: true, intent, reply: result.worker.lastResultSummary || 'Banner check complete.' });
    }
    if (intent === 'database_health') {
      const result = runSpecialistWorker('backup_worker');
      return res.json({ ok: true, intent, reply: result.worker.lastResultSummary || 'Database backup check complete.' });
    }
    if (intent === 'unknown_duration_audit' || intent === 'duplicate_episodes') {
      const result = runSpecialistWorker('episode_metadata_worker');
      return res.json({ ok: true, intent, reply: result.worker.lastResultSummary || 'Episode metadata audit complete.' });
    }
    if (intent === 'improvement_plan') {
      const result = runSpecialistWorker('technology_research_worker');
      return res.json({
        ok: true,
        intent,
        reply: result.worker.lastResultSummary || 'Research audit complete.',
        proposals: loadImprovementProposals(),
      });
    }
    if (intent === 'old_drama_pool') {
      const cfg = getOrInitLiveBroadcast(store);
      const pool =
        Array.isArray(cfg.oldDramaPriorityPool) && cfg.oldDramaPriorityPool.length > 0
          ? cfg.oldDramaPriorityPool
          : DEFAULT_OLD_DRAMA_PRIORITY_POOL;
      return res.json({
        ok: true,
        intent,
        reply: `Owner-approved Old Drama Priority Pool (${pool.length} dramas): ${pool.join(', ')}.`,
        oldDramaPriorityPool: pool,
      });
    }
    if (intent === 'missing_episodes') {
      const missed = findMissedEpisodesReport(store);
      return res.json({
        ok: true,
        intent,
        reply: `Found ${missed.length} On-Air drama(s) needing episode review${missed.length > 0 ? `: ${missed.slice(0, 5).map((m) => m.title).join(', ')}` : '.'}`,
      });
    }
    if (intent === 'on_air_today') {
      const onAir = store.content.filter((c) => c.releaseStatus === 'on_air' && c.isPublished);
      return res.json({
        ok: true,
        intent,
        reply: `Currently ${onAir.length} published On-Air drama(s): ${onAir.slice(0, 10).map((d) => d.title).join(', ')}${onAir.length > 10 ? '…' : ''}.`,
      });
    }
    const agentReply = await runLiveControlAgentCommand(store, message);
    return res.json({ ok: true, intent, reply: agentReply.reply, agent: agentReply });
  });

  app.get('/api/admin/jobs', requireAdmin, (_req, res) => {
    return res.json({ ok: true, jobs: loadDurableJobs() });
  });

  app.get('/api/admin/jobs/:jobId', requireAdmin, (req, res) => {
    const job = getDurableJobById(String(req.params.jobId || ''));
    if (!job) return res.status(404).json({ ok: false, error: 'Job not found.' });
    return res.json({ ok: true, job });
  });

  app.put('/api/admin/live-broadcast/old-drama-pool', requireAdmin, async (req: AuthedRequest, res) => {
    const rawPool = Array.isArray(req.body?.pool) ? (req.body.pool as unknown[]) : null;
    if (!rawPool) {
      return res.status(400).json({ ok: false, error: 'Provide pool as an array of drama titles.' });
    }
    const cleanPool: string[] = Array.from(
      new Set(
        rawPool
          .map((item: unknown) => (typeof item === 'string' ? item.trim() : ''))
          .filter((s: string) => s.length > 0)
          .slice(0, 40)
      )
    );
    const savedPool: string[] =
      cleanPool.length > 0 ? cleanPool : [...DEFAULT_OLD_DRAMA_PRIORITY_POOL];
    await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      cfg.oldDramaPriorityPool = savedPool;
      cfg.updatedAt = new Date().toISOString();
      addAuditLog(
        store,
        req.adminSession!.email,
        'update_old_drama_pool',
        'system',
        'live_broadcast',
        'Old Drama Priority Pool',
        `Updated Owner-approved Old Drama priority pool (${savedPool.length} dramas).`
      );
      saveStore(store, { skipEpisodesWrite: true });
    });
    return res.json({ ok: true, oldDramaPriorityPool: savedPool });
  });

  // Owner-only DASTAAN M+ LIVE Broadcast Management APIs
  app.get('/api/admin/live-broadcast', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const config = getOrInitLiveBroadcast(store);
    const nowState = resolveCurrentLiveBroadcast(store, { advance: false }).response;
    const blockedIds = getActiveFailedEpisodeIds(config);
    const eligibleCount = getEligibleAutoBroadcastEpisodes(store, config.autoIncludeChannels, blockedIds).length;
    const channels = Array.from(
      new Set(
        store.content
          .filter((c) => c.type === 'drama' && c.isPublished && c.channelOrStudio)
          .map((c) => c.channelOrStudio!.trim())
      )
    ).sort();
    const epById = new Map(store.episodes.map((e) => [e.id, e]));
    const contentById = new Map(store.content.map((c) => [c.id, c]));
    const queueDetails = (config.manualQueueEpisodeIds || []).map((id) => {
      const ep = epById.get(id);
      const drama = ep ? contentById.get(ep.contentId) : undefined;
      return {
        episodeId: id,
        contentId: ep?.contentId || '',
        dramaTitle: drama?.title || 'Unknown Title',
        episodeNumber: ep?.episodeNumber || 0,
        episodeTitle: ep?.title || 'Unavailable / Removed',
        channelOrStudio: drama?.channelOrStudio || '',
        playable: Boolean(ep && ep.source?.url && ep.source.kind !== 'none' && !blockedIds.has(id)),
      };
    });
    const missedEpisodes = findMissedEpisodesReport(store);
    const epCountByDrama = new Map<string, number>();
    const latestEpByDrama = new Map<string, { epNum: number; title: string; id: string }>();
    for (const ep of store.episodes) {
      if (!ep.isPublished) continue;
      epCountByDrama.set(ep.contentId, (epCountByDrama.get(ep.contentId) || 0) + 1);
      const prev = latestEpByDrama.get(ep.contentId);
      if (!prev || (ep.episodeNumber || 0) > prev.epNum) {
        latestEpByDrama.set(ep.contentId, { epNum: ep.episodeNumber || 0, title: ep.title, id: ep.id });
      }
    }
    const onAirDramas = store.content
      .filter((c) => c.type === 'drama' && c.isPublished && c.releaseStatus === 'on_air')
      .map((d) => ({
        id: d.id,
        title: d.title,
        channelOrStudio: d.channelOrStudio || 'Unknown',
        episodeCount: epCountByDrama.get(d.id) || 0,
        latestEpisode: latestEpByDrama.get(d.id) || null,
        lastSyncedAt: d.lastSyncedAt || d.updatedAt,
      }))
      .slice(0, 60);
    const weeklyMap = new Map<string, number>();
    for (const s of config.schedule || []) {
      if (!s.enabled) continue;
      weeklyMap.set(s.date, (weeklyMap.get(s.date) || 0) + 1);
    }
    const weeklySummary = Array.from(weeklyMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, count]) => ({ date, count }));
    const movieCount = store.content.filter((c) => c.type === 'movie' && c.isPublished).length;
    res.json({
      ok: true,
      config,
      now: nowState,
      eligibleEpisodesCount: eligibleCount,
      availableChannels: channels,
      queueDetails,
      missedEpisodes,
      failedPrograms: config.failedEpisodes || [],
      onAirDramas,
      autoSyncStatus: getAutoSyncStatusSummary(),
      analytics: buildLiveBroadcastAnalytics(store),
      agentStatus: getLiveAgentFullStatus(),
      weeklySummary,
      movieCount,
    });
  });

  app.put('/api/admin/live-broadcast/config', requireAdmin, async (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const updated = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      if (body.mode === 'auto' || body.mode === 'manual') cfg.mode = body.mode;
      if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
      if (typeof body.broadcastRightsConfirmed === 'boolean') {
        cfg.broadcastRightsConfirmed = body.broadcastRightsConfirmed;
      }
      if (typeof body.broadcastRightsNote === 'string') {
        cfg.broadcastRightsNote = body.broadcastRightsNote.trim().slice(0, 500);
      }
      if (Array.isArray(body.autoIncludeChannels)) {
        cfg.autoIncludeChannels = body.autoIncludeChannels
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 20);
      }
      if (Array.isArray(body.manualQueueEpisodeIds)) {
        cfg.manualQueueEpisodeIds = body.manualQueueEpisodeIds
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 50);
      }
      cfg.updatedAt = new Date().toISOString();
      ensureDastaanLiveChannel(store);
      addAuditLog(
        store,
        req.adminSession!.email,
        'update_live_broadcast_config',
        'channel',
        DASTAAN_LIVE_CHANNEL_ID,
        DASTAAN_LIVE_CHANNEL_NAME,
        `Updated live broadcast mode=${cfg.mode}, enabled=${cfg.enabled}, rightsConfirmed=${cfg.broadcastRightsConfirmed}.`
      );
      saveStore(store, { skipEpisodesWrite: true });
      return {
        config: cfg,
        now: resolveCurrentLiveBroadcast(store, { advance: false }).response,
      };
    });
    res.json({ ok: true, ...updated });
  });

  app.post('/api/admin/live-broadcast/schedule', requireAdmin, async (req: AuthedRequest, res) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const contentId = typeof body.contentId === 'string' ? body.contentId.trim() : '';
    const episodeId = typeof body.episodeId === 'string' ? body.episodeId.trim() : '';
    const date = typeof body.date === 'string' ? body.date.trim() : new Date().toISOString().slice(0, 10);
    const startTime = typeof body.startTime === 'string' ? body.startTime.trim() : '20:00';
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 200) : undefined;
    if (!contentId || !episodeId) {
      return res.status(400).json({ ok: false, error: 'Both drama and episode are required.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(startTime)) {
      return res.status(400).json({ ok: false, error: 'Valid date (YYYY-MM-DD) and startTime (HH:mm) are required.' });
    }

    const result = await withStoreLock(() => {
      const store = loadStore();
      const drama = store.content.find((c) => c.id === contentId);
      const ep = store.episodes.find((e) => e.id === episodeId && e.contentId === contentId);
      if (!drama || !ep) return { error: 'Selected drama or episode was not found.' };
      const cfg = getOrInitLiveBroadcast(store);
      const nowIso = new Date().toISOString();
      const item = {
        id: `lbsched_${crypto.randomBytes(6).toString('hex')}`,
        contentId: drama.id,
        dramaTitle: drama.title,
        episodeId: ep.id,
        episodeNumber: ep.episodeNumber,
        episodeTitle: ep.title,
        channelOrStudio: drama.channelOrStudio,
        date,
        startTime,
        durationMinutes: ep.durationMinutes || 40,
        sortOrder: cfg.schedule.length + 1,
        enabled: true,
        notes,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      cfg.schedule.push(item);
      cfg.updatedAt = nowIso;
      addAuditLog(
        store,
        req.adminSession!.email,
        'add_live_broadcast_schedule',
        'channel',
        DASTAAN_LIVE_CHANNEL_ID,
        DASTAAN_LIVE_CHANNEL_NAME,
        `Scheduled ${drama.title} Ep ${ep.episodeNumber} on ${date} at ${startTime}.`
      );
      saveStore(store, { skipEpisodesWrite: true });
      return { item, config: cfg };
    });

    if ('error' in result) return res.status(404).json({ ok: false, error: result.error });
    res.json({ ok: true, ...result });
  });

  app.put('/api/admin/live-broadcast/schedule/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const schedId = String(req.params.id || '').trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const result = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      const item = cfg.schedule.find((s) => s.id === schedId);
      if (!item) return { error: 'Schedule entry not found.' };
      if (typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())) {
        item.date = body.date.trim();
      }
      if (typeof body.startTime === 'string' && /^\d{2}:\d{2}$/.test(body.startTime.trim())) {
        item.startTime = body.startTime.trim();
      }
      if (typeof body.enabled === 'boolean') item.enabled = body.enabled;
      if (typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)) {
        item.sortOrder = Math.max(0, Math.floor(body.sortOrder));
      }
      if (typeof body.notes === 'string') item.notes = body.notes.trim().slice(0, 200);
      item.updatedAt = new Date().toISOString();
      cfg.updatedAt = item.updatedAt;
      saveStore(store, { skipEpisodesWrite: true });
      return { item, config: cfg };
    });
    if ('error' in result) return res.status(404).json({ ok: false, error: result.error });
    res.json({ ok: true, ...result });
  });

  app.delete('/api/admin/live-broadcast/schedule/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const schedId = String(req.params.id || '').trim();
    const updated = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      const prevLen = cfg.schedule.length;
      cfg.schedule = cfg.schedule.filter((s) => s.id !== schedId);
      if (cfg.schedule.length !== prevLen) {
        cfg.updatedAt = new Date().toISOString();
        saveStore(store, { skipEpisodesWrite: true });
      }
      return cfg;
    });
    res.json({ ok: true, config: updated });
  });

  app.post('/api/admin/live-broadcast/schedule/bulk-delete', requireAdmin, async (req: AuthedRequest, res) => {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ ok: false, error: 'Select at least one schedule entry to delete.' });
    }
    const cleanIds = Array.from(
      new Set(
        rawIds
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter(Boolean)
      )
    ).slice(0, 500);
    if (cleanIds.length === 0) {
      return res.status(400).json({ ok: false, error: 'No valid schedule entry IDs provided.' });
    }

    const result = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      const lockedSet = new Set(Array.isArray(cfg.ownerLockedSlotIds) ? cfg.ownerLockedSlotIds : []);
      const targetSet = new Set(cleanIds);
      const deletedIds: string[] = [];
      const deletedTitles: string[] = [];
      const skipped: Array<{ id: string; reason: string }> = [];
      const foundIds = new Set<string>();

      const remaining = cfg.schedule.filter((item) => {
        if (!targetSet.has(item.id)) return true;
        foundIds.add(item.id);
        if (cfg.currentEpisodeId && item.episodeId === cfg.currentEpisodeId) {
          skipped.push({ id: item.id, reason: `Currently airing (${item.dramaTitle} Ep ${item.episodeNumber})` });
          return true;
        }
        if (item.locked || lockedSet.has(item.id)) {
          skipped.push({ id: item.id, reason: `Owner-locked slot (${item.dramaTitle} Ep ${item.episodeNumber})` });
          return true;
        }
        deletedIds.push(item.id);
        deletedTitles.push(`${item.dramaTitle} Ep ${item.episodeNumber} (${item.date} ${item.startTime})`);
        return false;
      });

      for (const id of cleanIds) {
        if (!foundIds.has(id)) {
          skipped.push({ id, reason: 'Entry no longer exists.' });
        }
      }

      if (deletedIds.length > 0) {
        cfg.schedule = remaining;
        cfg.updatedAt = new Date().toISOString();
        addAuditLog(
          store,
          req.adminSession!.email,
          'bulk_delete_live_broadcast_schedule',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          `Bulk deleted ${deletedIds.length} schedule slot(s) (${skipped.length} skipped). Deleted: ${deletedTitles.slice(0, 12).join('; ')}`
        );
        saveStore(store, { skipEpisodesWrite: true });
      }

      return {
        deletedIds,
        deletedCount: deletedIds.length,
        skipped,
        config: cfg,
      };
    });

    res.json({ ok: true, ...result });
  });

  app.post('/api/admin/live-broadcast/advance', requireAdmin, async (req: AuthedRequest, res) => {
    const forceSkipCurrent = req.body?.forceSkip !== false;
    const updated = await withStoreLock(() => {
      const store = loadStore();
      ensureDastaanLiveChannel(store);
      const resolved = resolveCurrentLiveBroadcast(store, { advance: true, forceSkipCurrent });
      if (resolved.mutated) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'live_broadcast_advance',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          `Advanced live broadcast to ${resolved.response.current ? `${resolved.response.current.dramaTitle} Ep ${resolved.response.current.episodeNumber}` : 'standby'}.`
        );
        saveStore(store, { skipEpisodesWrite: true });
      }
      return {
        config: getOrInitLiveBroadcast(store),
        now: resolved.response,
      };
    });
    recordLiveAgentExternalEvent(
      'advance',
      'ok',
      `Owner advanced broadcast → ${updated.now.current ? `${updated.now.current.dramaTitle} Ep ${updated.now.current.episodeNumber}` : 'standby'}`
    );
    res.json({ ok: true, ...updated });
  });

  app.post('/api/admin/live-broadcast/queue/remove', requireAdmin, async (req: AuthedRequest, res) => {
    const episodeId = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
    const updated = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      cfg.manualQueueEpisodeIds = (cfg.manualQueueEpisodeIds || []).filter((id) => id !== episodeId);
      cfg.updatedAt = new Date().toISOString();
      saveStore(store, { skipEpisodesWrite: true });
      return { config: cfg, now: resolveCurrentLiveBroadcast(store, { advance: false }).response };
    });
    res.json({ ok: true, ...updated });
  });

  app.post('/api/admin/live-broadcast/failed/recover', requireAdmin, async (req: AuthedRequest, res) => {
    const episodeId = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
    const clearAll = Boolean(req.body?.clearAll);
    const updated = await withStoreLock(() => {
      const store = loadStore();
      const cfg = getOrInitLiveBroadcast(store);
      const before = (cfg.failedEpisodes || []).length;
      cfg.failedEpisodes = clearAll
        ? []
        : (cfg.failedEpisodes || []).filter((f) => f.episodeId !== episodeId);
      const cleared = before - cfg.failedEpisodes.length;
      cfg.recoveriesCount = (cfg.recoveriesCount || 0) + Math.max(0, cleared);
      cfg.lastRecoveryAt = new Date().toISOString();
      cfg.updatedAt = cfg.lastRecoveryAt;
      saveStore(store, { skipEpisodesWrite: true });
      return { cleared, config: cfg, now: resolveCurrentLiveBroadcast(store, { advance: false }).response };
    });
    recordLiveAgentExternalEvent(
      'recovery',
      'ok',
      clearAll
        ? `Owner cleared all (${updated.cleared}) failed episode cooldowns.`
        : `Owner cleared cooldown for episode ${episodeId}.`
    );
    res.json({ ok: true, ...updated });
  });

  app.post('/api/admin/live-broadcast/schedule/auto-generate', requireAdmin, async (req: AuthedRequest, res) => {
    const mode = String(req.body?.mode || 'daily');
    const updated = await withStoreLock(() => {
      const store = loadStore();
      let appliedTotal = 0;
      const dates: string[] = [];
      if (mode === 'weekly') {
        for (let d = 0; d < 7; d++) {
          const dateStr = getPktDateString(d);
          dates.push(dateStr);
          const slots = buildRealPktSchedulePreview(store, 'daily', dateStr);
          if (slots.length > 0) {
            const out = applyConfirmedAgentAction(store, {
              actionId: `lact_wk_${d}`,
              actionType: 'create_daily_schedule',
              summary: `Auto-built ${slots.length} PKT slots for ${dateStr}`,
              requiresConfirmation: false,
              previewSlots: slots,
              payload: { date: dateStr, replaceDate: true },
            });
            appliedTotal += out.appliedCount;
          }
        }
      } else if (mode === 'movies_tomorrow') {
        const dateStr = getPktDateString(1);
        dates.push(dateStr);
        const slots = buildRealPktSchedulePreview(store, 'movies_tomorrow', dateStr);
        const out = applyConfirmedAgentAction(store, {
          actionId: `lact_mv_${Date.now()}`,
          actionType: 'schedule_movies_tomorrow',
          summary: `Movies for ${dateStr}`,
          requiresConfirmation: false,
          previewSlots: slots,
          payload: { date: dateStr, replaceDate: false },
        });
        appliedTotal += out.appliedCount;
      } else if (mode === 'evening') {
        const dateStr = getPktDateString(0);
        dates.push(dateStr);
        const slots = buildRealPktSchedulePreview(store, 'evening_new_episodes', dateStr);
        const out = applyConfirmedAgentAction(store, {
          actionId: `lact_ev_${Date.now()}`,
          actionType: 'evening_new_episodes',
          summary: `Evening On-Air episodes for ${dateStr}`,
          requiresConfirmation: false,
          previewSlots: slots,
          payload: { date: dateStr, replaceDate: false },
        });
        appliedTotal += out.appliedCount;
      } else {
        const dateStr = getPktDateString(0);
        dates.push(dateStr);
        const slots = buildRealPktSchedulePreview(store, 'daily', dateStr);
        const out = applyConfirmedAgentAction(store, {
          actionId: `lact_day_${Date.now()}`,
          actionType: 'create_daily_schedule',
          summary: `Daily PKT schedule for ${dateStr}`,
          requiresConfirmation: false,
          previewSlots: slots,
          payload: { date: dateStr, replaceDate: true },
        });
        appliedTotal += out.appliedCount;
      }
      if (appliedTotal > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'auto_generate_live_schedule',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          `Generated ${appliedTotal} PKT schedule slot(s) (${mode}) across ${dates.join(', ')}.`
        );
        saveStore(store, { skipEpisodesWrite: true });
      }
      return {
        appliedCount: appliedTotal,
        dates,
        config: getOrInitLiveBroadcast(store),
        now: resolveCurrentLiveBroadcast(store, { advance: false }).response,
      };
    });
    recordLiveAgentExternalEvent(
      'schedule',
      'ok',
      `Generated ${updated.appliedCount} PKT schedule slot(s) (mode=${mode}).`
    );
    res.json({ ok: true, ...updated });
  });

  // Owner-only DASTAAN M+ LIVE CONTROL AGENT (Persistent background worker + Gemini Director)
  app.get('/api/admin/live-control-agent/status', requireAdmin, (_req, res) => {
    const full = getLiveAgentFullStatus();
    res.json({ ok: true, ...full, quota: full.quota });
  });

  app.post('/api/admin/live-control-agent/run-now', requireAdmin, async (_req, res) => {
    const status = await runLiveAgentMonitorTick('manual');
    res.json({ ok: true, agentStatus: status });
  });

  app.post('/api/admin/live-control-agent/toggle', requireAdmin, (req: AuthedRequest, res) => {
    const enabled = Boolean(req.body?.enabled);
    const status = setLiveAgentWorkerEnabled(enabled);
    res.json({ ok: true, agentStatus: status });
  });

  app.post('/api/admin/live-control-agent/command', requireAdmin, async (req: AuthedRequest, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    if (!command) {
      return res.status(400).json({ ok: false, error: 'Please enter a broadcast command.' });
    }
    const store = loadStoreReadOnly();
    const result = await runLiveControlAgentCommand(store, command);
    return res.json(result);
  });

  app.post('/api/admin/live-control-agent/confirm', requireAdmin, async (req: AuthedRequest, res) => {
    const action = req.body?.action as LiveControlProposedAction | undefined;
    if (!action || !Array.isArray(action.previewSlots) || action.previewSlots.length === 0) {
      return res.status(400).json({ ok: false, error: 'No valid proposed schedule action to confirm.' });
    }
    const applied = await withStoreLock(() => {
      const store = loadStore();
      const out = applyConfirmedAgentAction(store, action);
      if (out.appliedCount > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'live_agent_schedule_applied',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          out.message
        );
        saveStore(store, { skipEpisodesWrite: true });
      }
      const cfg = getOrInitLiveBroadcast(store);
      const now = resolveCurrentLiveBroadcast(store, { advance: false }).response;
      return { ...out, config: cfg, now };
    });
    recordLiveAgentExternalEvent('confirm', 'ok', applied.message);
    res.json({ ok: true, ...applied });
  });

  // System 2 — Separate LIVE Broadcasting Server-Side Paginated Search API
  // Searches full catalog across drama title, channel, actor name, episode number, season, and category
  // without loading the full catalog in the browser or touching On-Air Timing Calendar.
  app.get('/api/admin/live-broadcast/search-catalog', requireAdmin, (req, res) => {
    const store = loadStoreReadOnly();
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const channel = typeof req.query.channel === 'string' ? req.query.channel.trim().toLowerCase() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const seasonFilter = req.query.season !== undefined && String(req.query.season).trim() !== ''
      ? Number(req.query.season)
      : null;
    const epNumFilter = req.query.episodeNumber !== undefined && String(req.query.episodeNumber).trim() !== ''
      ? Number(req.query.episodeNumber)
      : null;
    const page = Math.max(1, Number(req.query.page || 1) || 1);
    const limit = Math.min(40, Math.max(1, Number(req.query.limit || 12) || 12));

    const epsByContent = new Map<string, typeof store.episodes>();
    for (const ep of store.episodes) {
      let arr = epsByContent.get(ep.contentId);
      if (!arr) {
        arr = [];
        epsByContent.set(ep.contentId, arr);
      }
      arr.push(ep);
    }

    const qNumMatch = q.match(/\b(?:ep(?:isode)?\.?\s*)?(\d{1,4})\b/);
    const qAsEpNum = qNumMatch ? Number(qNumMatch[1]) : null;
    const isNumericOnly = /^\d+$/.test(q);

    const matched: Array<{
      id: string;
      title: string;
      type: string;
      channelOrStudio: string;
      posterUrl: string;
      releaseStatus: string;
      genres: string[];
      castNames: string[];
      totalEpisodes: number;
      playableEpisodesCount: number;
      averageDurationSeconds: number;
      availability: 'playable' | 'partial' | 'unavailable';
      episodes: Array<{
        id: string;
        title: string;
        seasonNumber: number;
        episodeNumber: number;
        durationSeconds: number;
        playable: boolean;
        isPublished: boolean;
      }>;
    }> = [];

    for (const c of store.content) {
      if (category && category !== 'all') {
        if (category === 'drama' && c.type !== 'drama') continue;
        else if (category === 'movie' && c.type !== 'movie') continue;
        else if (category === 'on_air' && c.releaseStatus !== 'on_air' && c.releaseStatus !== 'releasing_today') continue;
        else if (category !== 'drama' && category !== 'movie' && category !== 'on_air') {
          const gMatch = (c.genres || []).some((g) => String(g).toLowerCase().includes(category));
          if (!gMatch) continue;
        }
      }
      if (channel && channel !== 'all') {
        if (!String(c.channelOrStudio || '').toLowerCase().includes(channel)) continue;
      }

      const contentEps = (epsByContent.get(c.id) || []).slice().sort((a, b) => {
        const sDiff = (a.seasonNumber || 1) - (b.seasonNumber || 1);
        return sDiff !== 0 ? sDiff : (a.episodeNumber || 0) - (b.episodeNumber || 0);
      });
      const castNames = (c.cast || []).map((m) => String(m?.name || '').trim()).filter(Boolean);

      let matchesQuery = true;
      if (q) {
        const titleHit = String(c.title || '').toLowerCase().includes(q);
        const channelHit = String(c.channelOrStudio || '').toLowerCase().includes(q);
        const actorHit = castNames.some((n) => n.toLowerCase().includes(q));
        const genreHit = (c.genres || []).some((g) => String(g).toLowerCase().includes(q));
        const epHit = qAsEpNum !== null && contentEps.some((e) => Number(e.episodeNumber) === qAsEpNum);
        const epTitleHit = !isNumericOnly && contentEps.some((e) => String(e.title || '').toLowerCase().includes(q));
        matchesQuery = titleHit || channelHit || actorHit || genreHit || epHit || epTitleHit;
      }
      if (!matchesQuery) continue;

      let filteredEps = contentEps;
      if (seasonFilter !== null && Number.isFinite(seasonFilter)) {
        filteredEps = filteredEps.filter((e) => Number(e.seasonNumber || 1) === seasonFilter);
      }
      if (epNumFilter !== null && Number.isFinite(epNumFilter)) {
        filteredEps = filteredEps.filter((e) => Number(e.episodeNumber) === epNumFilter);
      } else if (isNumericOnly && qAsEpNum !== null) {
        const exact = filteredEps.filter((e) => Number(e.episodeNumber) === qAsEpNum);
        if (exact.length > 0) filteredEps = exact;
      }
      if ((seasonFilter !== null || epNumFilter !== null) && filteredEps.length === 0) continue;

      const playableCount = contentEps.filter((e) => Boolean(e.source?.url && e.source.kind !== 'none')).length;
      const getEpSec = (e: (typeof contentEps)[number]) => {
        const raw = e as { durationSeconds?: number; durationMinutes?: number };
        if (Number(raw.durationSeconds) > 0) return Number(raw.durationSeconds);
        if (Number(raw.durationMinutes) > 0) return Number(raw.durationMinutes) * 60;
        return 0;
      };
      const durations = contentEps.map(getEpSec).filter((d) => d > 0);
      const avgDur = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : (Number(c.durationMinutes || 40) * 60);

      matched.push({
        id: c.id,
        title: c.title,
        type: c.type,
        channelOrStudio: c.channelOrStudio || 'Unknown',
        posterUrl: c.posterUrl || c.backdropUrl || '',
        releaseStatus: c.releaseStatus,
        genres: c.genres || [],
        castNames: castNames.slice(0, 6),
        totalEpisodes: contentEps.length,
        playableEpisodesCount: playableCount,
        averageDurationSeconds: avgDur,
        availability: playableCount === 0 ? 'unavailable' : playableCount === contentEps.length ? 'playable' : 'partial',
        episodes: filteredEps.slice(0, 60).map((e) => ({
          id: e.id,
          title: e.title,
          seasonNumber: e.seasonNumber || 1,
          episodeNumber: e.episodeNumber || 0,
          durationSeconds: getEpSec(e) || avgDur || 2400,
          playable: Boolean(e.source?.url && e.source.kind !== 'none'),
          isPublished: Boolean(e.isPublished),
        })),
      });
    }

    matched.sort((a, b) => {
      if (q) {
        const aExact = a.title.toLowerCase().startsWith(q) ? 1 : 0;
        const bExact = b.title.toLowerCase().startsWith(q) ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
      }
      if (a.availability !== b.availability) {
        const rank = (x: string) => (x === 'playable' ? 2 : x === 'partial' ? 1 : 0);
        return rank(b.availability) - rank(a.availability);
      }
      return b.totalEpisodes - a.totalEpisodes;
    });

    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;
    res.json({
      ok: true,
      query: q,
      total,
      page,
      limit,
      totalPages,
      items: matched.slice(offset, offset + limit),
    });
  });

  // System 1 — Dedicated On-Air Drama Timing Calendar APIs (STRICTLY separate from LIVE schedules)
  // Feeds Auto Sync timing hints without ever modifying manual LIVE broadcast schedules.
  app.get('/api/admin/on-air-timings', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const onAirDramas = store.content
      .filter((c) => c.type === 'drama' && (c.releaseStatus === 'on_air' || c.releaseStatus === 'releasing_today' || c.onAirTimingSchedule))
      .map((c) => ({
        id: c.id,
        title: c.title,
        channelOrStudio: c.channelOrStudio || 'Unknown',
        posterUrl: c.posterUrl || c.backdropUrl || '',
        releaseStatus: c.releaseStatus,
        isPublished: c.isPublished,
        broadcastSchedule: c.broadcastSchedule || '',
        weeklySchedule: c.weeklySchedule || [],
        onAirTimingSchedule: c.onAirTimingSchedule || null,
        episodeCount: c.episodeCount || 0,
      }))
      .sort((a, b) => {
        const aHas = a.onAirTimingSchedule ? 1 : 0;
        const bHas = b.onAirTimingSchedule ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        return a.title.localeCompare(b.title);
      });
    res.json({ ok: true, count: onAirDramas.length, scheduledCount: onAirDramas.filter((d) => d.onAirTimingSchedule).length, items: onAirDramas });
  });

  app.put('/api/admin/on-air-timings/:contentId', requireAdmin, async (req: AuthedRequest, res) => {
    const contentId = String(req.params.contentId || '').trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const validDays = new Set(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    const rawDays = Array.isArray(body.broadcastDays) ? body.broadcastDays : [];
    const broadcastDays = rawDays
      .map((d) => String(d))
      .filter((d): d is 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday' => validDays.has(d));
    const recurrence: 'weekly' | 'daily' = body.recurrence === 'daily' ? 'daily' : 'weekly';
    const broadcastTime = typeof body.broadcastTime === 'string' && /^\d{2}:\d{2}$/.test(body.broadcastTime)
      ? body.broadcastTime
      : '20:00';
    const appReleaseTime = typeof body.appReleaseTime === 'string' && /^\d{2}:\d{2}$/.test(body.appReleaseTime)
      ? body.appReleaseTime
      : '21:00';
    const appReleaseDayOffset = Math.min(7, Math.max(0, Number(body.appReleaseDayOffset || 0) || 0));
    const publicationDelayMinutes = Math.min(1440, Math.max(0, Number(body.publicationDelayMinutes || 0) || 0));
    const nextBroadcastDate = typeof body.nextBroadcastDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.nextBroadcastDate)
      ? body.nextBroadcastDate
      : undefined;
    const nextAppReleaseDate = typeof body.nextAppReleaseDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.nextAppReleaseDate)
      ? body.nextAppReleaseDate
      : undefined;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 300) : undefined;

    const updated = await withStoreLock(() => {
      const store = loadStore();
      const drama = store.content.find((c) => c.id === contentId);
      if (!drama) return null;
      const nowIso = new Date().toISOString();
      const schedule = {
        broadcastDays: recurrence === 'daily'
          ? (['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as Array<'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday'>)
          : broadcastDays,
        broadcastTime,
        appReleaseDayOffset,
        appReleaseTime,
        publicationDelayMinutes,
        recurrence,
        nextBroadcastDate,
        nextAppReleaseDate,
        notes,
        updatedAt: nowIso,
      };
      drama.onAirTimingSchedule = schedule;
      drama.weeklySchedule = schedule.broadcastDays.map((day) => ({ day, time: broadcastTime }));
      drama.broadcastSchedule =
        recurrence === 'daily'
          ? `Daily at ${broadcastTime} PKT (App release +${appReleaseDayOffset}d ${appReleaseTime})`
          : `${schedule.broadcastDays.join(', ')} at ${broadcastTime} PKT (App release +${appReleaseDayOffset}d ${appReleaseTime})`;
      drama.updatedAt = nowIso;
      addAuditLog(
        store,
        req.adminSession!.email,
        'update_on_air_timing_calendar',
        'content',
        drama.id,
        drama.title,
        `Saved On-Air timing (${drama.broadcastSchedule}). Delay: ${publicationDelayMinutes}m.`
      );
      saveStore(store);
      return { id: drama.id, title: drama.title, onAirTimingSchedule: schedule, broadcastSchedule: drama.broadcastSchedule };
    });

    if (!updated) return res.status(404).json({ ok: false, error: 'Drama not found.' });
    res.json({ ok: true, item: updated });
  });

  app.delete('/api/admin/on-air-timings/:contentId', requireAdmin, async (req: AuthedRequest, res) => {
    const contentId = String(req.params.contentId || '').trim();
    const removed = await withStoreLock(() => {
      const store = loadStore();
      const drama = store.content.find((c) => c.id === contentId);
      if (!drama) return null;
      delete drama.onAirTimingSchedule;
      drama.weeklySchedule = [];
      drama.broadcastSchedule = '';
      drama.updatedAt = new Date().toISOString();
      addAuditLog(
        store,
        req.adminSession!.email,
        'delete_on_air_timing_calendar',
        'content',
        drama.id,
        drama.title,
        'Removed On-Air timing calendar entry.'
      );
      saveStore(store);
      return { id: drama.id, title: drama.title };
    });
    if (!removed) return res.status(404).json({ ok: false, error: 'Drama not found.' });
    res.json({ ok: true, removed });
  });

  app.get('/api/admin/catalog-cleanup-report', requireAdmin, (_req, res) => {
    try {
      const p = path.resolve(process.cwd(), 'data', 'master-cleanup-report-2026-12-26.json');
      if (!fs.existsSync(p)) return res.status(404).json({ ok: false, error: 'Cleanup report not found.' });
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      res.json({ ok: true, report: parsed });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed reading report.' });
    }
  });

  app.post('/api/admin/live-broadcast/play-now', requireAdmin, async (req: AuthedRequest, res) => {
    const episodeId = typeof req.body?.episodeId === 'string' ? req.body.episodeId.trim() : '';
    const queueOnly = Boolean(req.body?.queueOnly);
    if (!episodeId) {
      return res.status(400).json({ ok: false, error: 'episodeId is required.' });
    }
    const result = await withStoreLock(() => {
      const store = loadStore();
      const ep = store.episodes.find((e) => e.id === episodeId);
      const drama = ep ? store.content.find((c) => c.id === ep.contentId) : undefined;
      if (!ep || !drama) return { error: 'Episode not found.' };
      const cfg = getOrInitLiveBroadcast(store);
      const nowIso = new Date().toISOString();
      if (queueOnly) {
        cfg.manualQueueEpisodeIds = [
          ep.id,
          ...cfg.manualQueueEpisodeIds.filter((id) => id !== ep.id),
        ].slice(0, 50);
        cfg.updatedAt = nowIso;
        addAuditLog(
          store,
          req.adminSession!.email,
          'queue_live_broadcast_next',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          `Queued ${drama.title} Ep ${ep.episodeNumber} to play next.`
        );
      } else {
        if (cfg.history.length > 0 && !cfg.history[0].endedAt) {
          cfg.history[0].endedAt = nowIso;
        }
        cfg.currentEpisodeId = ep.id;
        cfg.currentContentId = drama.id;
        cfg.currentStartedAt = nowIso;
        cfg.updatedAt = nowIso;
        cfg.history.unshift({
          episodeId: ep.id,
          contentId: drama.id,
          title: ep.title,
          dramaTitle: drama.title,
          startedAt: nowIso,
          reason: 'manual_owner_play_now',
        });
        if (cfg.history.length > 60) cfg.history.length = 60;
        addAuditLog(
          store,
          req.adminSession!.email,
          'play_live_broadcast_now',
          'channel',
          DASTAAN_LIVE_CHANNEL_ID,
          DASTAAN_LIVE_CHANNEL_NAME,
          `Owner switched live broadcast to ${drama.title} Ep ${ep.episodeNumber}.`
        );
      }
      ensureDastaanLiveChannel(store);
      saveStore(store, { skipEpisodesWrite: true });
      return {
        config: cfg,
        now: resolveCurrentLiveBroadcast(store, { advance: false }).response,
      };
    });
    if ('error' in result) return res.status(404).json({ ok: false, error: result.error });
    res.json({ ok: true, ...result });
  });

  // Owner-only live searchable drama picker for Single Episode upload
  app.get('/api/admin/dramas/search', requireAdmin, (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const limit = Math.min(40, Math.max(5, Number(req.query.limit || 20) || 20));
    const store = loadStoreReadOnly();
    const epCounts = new Map<string, number>();
    for (const ep of store.episodes) {
      epCounts.set(ep.contentId, (epCounts.get(ep.contentId) || 0) + 1);
    }
    const candidates = store.content
      .filter((c) => c.type === 'drama' && !EXCLUDED_CONTENT_IDS.has(c.id))
      .filter((c) => {
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          (c.channelOrStudio || '').toLowerCase().includes(q) ||
          String(c.releaseYear || '').includes(q)
        );
      })
      .sort((a, b) => {
        if (q) {
          const aStarts = a.title.toLowerCase().startsWith(q) ? 1 : 0;
          const bStarts = b.title.toLowerCase().startsWith(q) ? 1 : 0;
          if (aStarts !== bStarts) return bStarts - aStarts;
        }
        const aOnAir = a.releaseStatus === 'on_air' || a.releaseStatus === 'releasing_today' ? 1 : 0;
        const bOnAir = b.releaseStatus === 'on_air' || b.releaseStatus === 'releasing_today' ? 1 : 0;
        if (aOnAir !== bOnAir) return bOnAir - aOnAir;
        return a.title.localeCompare(b.title);
      })
      .slice(0, limit)
      .map((d) => ({
        id: d.id,
        title: d.title,
        channelOrStudio: d.channelOrStudio || '',
        posterUrl: d.posterUrl || '',
        releaseStatus: d.releaseStatus,
        releaseYear: d.releaseYear,
        episodeCount: epCounts.get(d.id) || 0,
        isPublished: d.isPublished,
      }));
    res.json({ ok: true, items: candidates });
  });

  // Owner-only Top 10 Suggested Dramas management (Auto vs Manual)
  app.get('/api/admin/top10-suggested', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const resolved = resolveTop10SuggestedDramas(store);
    res.json({ ok: true, ...resolved });
  });

  app.put('/api/admin/top10-suggested', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const mode: 'auto' | 'manual' = b.mode === 'manual' ? 'manual' : 'auto';
    const rawIds: unknown[] = Array.isArray(b.dramaIds) ? b.dramaIds : [];
    const nowIso = new Date().toISOString();
    const updated = await withStoreLock(() => {
      const store = loadStore();
      const validDramaIds = new Set(
        store.content
          .filter((c) => c.type === 'drama' && !EXCLUDED_CONTENT_IDS.has(c.id))
          .map((c) => c.id)
      );
      const cleanIds: string[] = [];
      const seen = new Set<string>();
      for (const id of rawIds) {
        if (typeof id !== 'string' || !validDramaIds.has(id) || seen.has(id)) continue;
        seen.add(id);
        cleanIds.push(id);
        if (cleanIds.length >= 10) break;
      }
      store.top10SuggestedConfig = {
        mode,
        dramaIds: cleanIds,
        updatedAt: nowIso,
      };
      addAuditLog(
        store,
        req.adminSession!.email,
        'update_top10_suggested',
        'content',
        'top10_suggested',
        'Top 10 Suggested Dramas',
        `Updated mode=${mode} (${cleanIds.length} manual drama(s)).`
      );
      saveStore(store, { skipEpisodesWrite: true });
      return resolveTop10SuggestedDramas(store);
    });
    res.json({ ok: true, ...updated });
  });

  app.get('/api/admin/health/urls', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    res.json({ ok: true, ...getUrlHealthSummary(store) });
  });

  // Owner-only Content Intelligence Audit (OST duplicates, pre-2017 policy, On Air completeness, Cast photos)
  app.get('/api/admin/audit/intelligence', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const dramas = store.content.filter((c) => c.type === 'drama');
    const movies = store.content.filter((c) => c.type === 'movie');
    const osts = store.content.filter((c) => c.type === 'ost');
    const ostIds = new Set(osts.map((o) => o.id));
    const ostEps = store.episodes.filter((e) => ostIds.has(e.contentId) && e.isPublished);
    const seenOstVid = new Map<string, number>();
    let duplicateOstTracks = 0;
    for (const ep of ostEps) {
      const vid = extractStableVideoId(ep.source?.url) || extractStableVideoId(ep.sourceReference);
      if (!vid) continue;
      const cnt = (seenOstVid.get(vid) || 0) + 1;
      seenOstVid.set(vid, cnt);
      if (cnt > 1) duplicateOstTracks += 1;
    }

    const pre2017PublishedDramas = dramas.filter(
      (d) => d.isPublished && d.releaseYear && d.releaseYear < MIN_DEFAULT_RELEASE_YEAR
    ).length;
    const pre2017PublishedMovies = movies.filter(
      (m) => m.isPublished && m.releaseYear && m.releaseYear < MIN_DEFAULT_RELEASE_YEAR
    ).length;

    const onAirDramas = dramas.filter(
      (d) => d.isPublished && (d.releaseStatus === 'on_air' || d.releaseStatus === 'releasing_today')
    );

    const castSeen = new Map<string, boolean>();
    for (const c of [...dramas, ...movies]) {
      for (const m of c.cast || []) {
        const key = (m.name || '').trim().toLowerCase();
        if (!key) continue;
        const has = Boolean(m.imageUrl && m.imageUrl.trim());
        castSeen.set(key, Boolean(castSeen.get(key) || has));
      }
    }
    const actorsWithPhoto = Array.from(castSeen.values()).filter(Boolean).length;
    res.json({
      ok: true,
      minDefaultReleaseYear: MIN_DEFAULT_RELEASE_YEAR,
      ost: {
        playlists: osts.length,
        publishedTracks: ostEps.length,
        duplicatePublishedTracksByVideoId: duplicateOstTracks,
      },
      releasePolicy: {
        pre2017PublishedDramas,
        pre2017PublishedMovies,
      },
      onAir: {
        totalActive: onAirDramas.length,
        withSchedule: onAirDramas.filter((d) => Boolean(d.broadcastSchedule)).length,
        withPremiereDate: onAirDramas.filter((d) => Boolean(d.releaseDateConfirmed && d.releaseDate)).length,
      },
      cast: {
        totalUniqueActors: castSeen.size,
        actorsWithPhoto,
        actorsMissingPhoto: castSeen.size - actorsWithPhoto,
        danishTaimoorHasPhoto: Boolean(castSeen.get('danish taimoor')),
      },
    });
  });

  // Owner-only complete Cast & Crew Audit + Registry List
  app.get('/api/admin/actors', requireAdmin, (req, res) => {
    const store = loadStore();
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 40);
    res.json({ ok: true, ...buildAdminCastAudit(store, { q, filter, page, limit }) });
  });

  // Owner-only Actor Photo Recovery (multi-source: TVmaze + Wikipedia EN/multilang + Wikidata P18/Commons + IMDb CDN)
  app.post('/api/admin/actors/recover-photos', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const maxExternalLookups = Math.max(0, Math.min(1200, Number(req.body?.maxExternalLookups ?? 120)));
      const retrySearched = Boolean(req.body?.retrySearched);
      const onlyPublished = req.body?.onlyPublished !== false;
      await ensureVerifiedPreOperationBackup('pre_sync');
      const report = await withStoreLock(async () => {
        const store = loadStore();
        const result = await recoverMissingActorPhotos(store, {
          maxExternalLookups,
          concurrency: 6,
          retrySearched,
          onlyPublished,
        });
        addAuditLog(
          store,
          req.adminSession!.email,
          'recover_actor_photos',
          'system',
          'cast_photos',
          'Multi-Source Cast Photo Recovery',
          `Looked up ${result.externalLookupsAttempted} actor(s): ${result.externalPhotosFound} verified portrait(s) found, ${result.externalIdsEnriched} ID(s) enriched, ${result.biosEnriched} bio(s) enriched, ${result.propagatedEntries} credit(s) synced.`
        );
        saveStore(store);
        return result;
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Actor photo recovery failed.',
      });
    }
  });

  // Owner-only automated image validator (HTTP status, local disk, MIME, pixel dimensions, duplicates)
  app.post('/api/admin/actors/validate-images', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const maxChecks = Math.max(1, Math.min(1500, Number(req.body?.maxChecks ?? 500)));
      const onlyUnchecked = Boolean(req.body?.onlyUnchecked);
      const report = await withStoreLock(async () => {
        const store = loadStore();
        const result = await validateAllCastImages(store, { maxChecks, concurrency: 8, onlyUnchecked });
        addAuditLog(
          store,
          req.adminSession!.email,
          'validate_actor_images',
          'system',
          'cast_photos',
          'Cast Image Validation',
          `Checked ${result.checked} portrait(s): ${result.valid} valid, ${result.broken} broken, ${result.missing} missing, ${result.duplicatePhotoGroups.length} duplicate URL group(s).`
        );
        saveStore(store);
        return result;
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Cast image validation failed.',
      });
    }
  });

  // Owner-only single-actor multi-source re-search
  app.post('/api/admin/actors/:actorKey/search', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const actorKey = decodeURIComponent(String(req.params.actorKey || '')).trim();
      if (!actorKey) return res.status(400).json({ error: 'Actor key is required.' });
      const report = await withStoreLock(async () => {
        const store = loadStore();
        const result = await recoverMissingActorPhotos(store, {
          targetActors: [actorKey],
          maxExternalLookups: 1,
          concurrency: 1,
          retrySearched: true,
          onlyPublished: false,
        });
        saveStore(store);
        const audit = buildAdminCastAudit(store, { q: actorKey.replace(/^actor_/, '').replace(/-/g, ' '), limit: 5 });
        return { result, matched: audit.items[0] || null };
      });
      res.json({ ok: true, ...report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Single-actor search failed.',
      });
    }
  });

  // Owner-only update/replace/clear actor photo, attribution, rights, bio, or external IDs
  app.put('/api/admin/actors/:actorKey', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const actorKey = decodeURIComponent(String(req.params.actorKey || '')).trim();
      if (!actorKey) return res.status(400).json({ error: 'Actor key is required.' });
      const body = req.body || {};
      const outcome = await withStoreLock(async () => {
        const store = loadStore();
        const resUpdate = await updateActorProfileByOwner(store, actorKey, {
          photoUrl: body.photoUrl !== undefined ? (body.photoUrl === null ? '' : String(body.photoUrl)) : undefined,
          bio: typeof body.bio === 'string' ? body.bio : undefined,
          imageSource: typeof body.imageSource === 'string' ? body.imageSource : undefined,
          imageAttribution: typeof body.imageAttribution === 'string' ? body.imageAttribution : undefined,
          imageRights: typeof body.imageRights === 'string' ? body.imageRights : undefined,
          wikidataId: typeof body.wikidataId === 'string' ? body.wikidataId : undefined,
          imdbId: typeof body.imdbId === 'string' ? body.imdbId : undefined,
          tmdbId: typeof body.tmdbId === 'string' ? body.tmdbId : undefined,
        });
        addAuditLog(
          store,
          req.adminSession!.email,
          'update_actor_profile',
          'system',
          resUpdate.record.actorId,
          resUpdate.record.name,
          `Updated actor profile/portrait (status: ${resUpdate.record.imageValidationStatus}, synced ${resUpdate.updatedContentCount} title(s)).`
        );
        saveStore(store);
        return resUpdate;
      });
      res.json({ ok: true, ...outcome });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update actor profile.',
      });
    }
  });

  // Owner-only Drama Poster Standardization & Multi-Source Recovery APIs
  app.get('/api/admin/posters', requireAdmin, (req, res) => {
    const store = loadStore();
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 24);
    res.json({ ok: true, ...buildAdminPosterAudit(store, { q, filter, page, limit }) });
  });

  app.post('/api/admin/posters/recover', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const maxLookups = Math.max(1, Math.min(500, Number(req.body?.maxLookups ?? 120)));
      await ensureVerifiedPreOperationBackup('pre_sync');
      const report = await withStoreLock(async () => {
        const store = loadStore();
        const result = await recoverDramaPostersBatch(store, { maxLookups, concurrency: 6 });
        addAuditLog(
          store,
          req.adminSession!.email,
          'recover_drama_posters',
          'system',
          'drama_posters',
          '2:3 Poster Recovery',
          `Scanned ${result.scanned} drama(s), upgraded ${result.upgraded} to verified portrait posters (${result.unchanged} unchanged).`
        );
        saveStore(store);
        return result;
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Poster recovery failed.' });
    }
  });

  app.post('/api/admin/posters/:contentId/discover', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const contentId = String(req.params.contentId || '').trim();
      const report = await withStoreLock(async () => {
        const store = loadStore();
        const result = await recoverDramaPostersBatch(store, {
          contentIds: [contentId],
          maxLookups: 1,
          concurrency: 1,
        });
        if (result.upgraded > 0) saveStore(store);
        return result;
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Poster discovery failed.' });
    }
  });

  app.put('/api/admin/posters/:contentId', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const contentId = String(req.params.contentId || '').trim();
      const posterUrl = String(req.body?.posterUrl || '').trim();
      if (!posterUrl) return res.status(400).json({ error: 'posterUrl is required.' });
      const check = await inspectPosterUrl(posterUrl);
      if (check.status === 'broken' || check.status === 'missing') {
        return res.status(400).json({ error: `Poster validation failed: ${check.error || check.status}` });
      }
      const updated = await withStoreLock(() => {
        const store = loadStore();
        const item = store.content.find((c) => c.id === contentId);
        if (!item) return null;
        if (!item.posterOriginalUrl && item.posterUrl) {
          item.posterOriginalUrl = item.posterUrl;
        }
        item.posterUrl = posterUrl;
        item.metadataSources = {
          ...(item.metadataSources || {}),
          poster: `owner_verified${check.width && check.height ? ` (${check.width}x${check.height})` : ''}`,
        };
        item.updatedAt = new Date().toISOString();
        addAuditLog(
          store,
          req.adminSession!.email,
          'update_drama_poster',
          'content',
          item.id,
          item.title,
          `Updated poster (${check.status}${check.width && check.height ? `, ${check.width}x${check.height}` : ''}). Episodes untouched.`
        );
        saveStore(store);
        return { id: item.id, title: item.title, posterUrl: item.posterUrl, check };
      });
      if (!updated) return res.status(404).json({ error: 'Drama not found.' });
      res.json({ ok: true, ...updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update poster.' });
    }
  });

  // Centralized Media & Metadata Source Manager (Owner-only; secrets stay server-side)
  app.get('/api/admin/sources', requireAdmin, (_req: AuthedRequest, res) => {
    try {
      res.json({ ok: true, sources: listMediaSources() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sources.' });
    }
  });

  app.post('/api/admin/sources', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const source = await addMediaSource(req.body || {});
      res.status(201).json({ ok: true, source });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add source.' });
    }
  });

  app.put('/api/admin/sources/:id', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const source = await updateMediaSource(String(req.params.id), req.body || {});
      res.json({ ok: true, source });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update source.' });
    }
  });

  app.delete('/api/admin/sources/:id', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const result = await deleteMediaSource(String(req.params.id));
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete source.' });
    }
  });

  app.post('/api/admin/sources/:id/test', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const source = await testMediaSourceConnection(String(req.params.id));
      res.json({ ok: true, source });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to test source.' });
    }
  });

  app.get('/api/admin/images/audit', requireAdmin, (_req: AuthedRequest, res) => {
    try {
      res.json({ ok: true, ...buildFullImageAndMetadataAudit() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to run image audit.' });
    }
  });

  app.get('/api/admin/audit/pre2019', requireAdmin, (_req: AuthedRequest, res) => {
    try {
      const reportPath = path.resolve(process.cwd(), 'data', 'pre2019-removal-report.json');
      if (!fs.existsSync(reportPath)) {
        return res.json({ ok: true, report: null });
      }
      const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read pre-2019 audit report.' });
    }
  });

  // Private Owner-only startup & request diagnostics (zero secrets, tokens, or credentials)
  app.get('/api/admin/diagnostics/startup', requireAdmin, (_req: AuthedRequest, res) => {
    const mem = process.memoryUsage();
    const store = loadStoreReadOnly();
    const rateLimitedRecent = apiDiagLog.filter((e) => e.status === 429).slice(0, 15);
    const failedRecent = apiDiagLog.filter((e) => e.status >= 500 || e.status === 429).slice(0, 20);
    return res.json({
      ok: true,
      serverBootedAt,
      uptimeSeconds: Math.round(process.uptime()),
      nodeEnv: process.env.NODE_ENV || 'development',
      activeSseClients: catalogSseClients.size,
      memoryMb: {
        rss: Math.round(mem.rss / 1048576),
        heapUsed: Math.round(mem.heapUsed / 1048576),
        heapTotal: Math.round(mem.heapTotal / 1048576),
      },
      catalogCounts: {
        content: store.content.length,
        episodes: store.episodes.length,
        promos: store.promos.length,
        channels: store.channels.length,
      },
      statusCounts: { ...apiStatusCounts },
      totalLoggedRequests: apiDiagSeq,
      rateLimitedRecent,
      failedRecent,
      recentRequests: apiDiagLog.slice(0, 50),
    });
  });

  app.post('/api/admin/health/verify-r2', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const result = await verifyR2StorageConnection();
      await withStoreLock(() => {
        const store = loadStore();
        addAuditLog(
          store,
          req.adminSession!.email,
          'verify_r2_storage',
          'system',
          'r2_storage',
          'Cloudflare R2 Verification',
          result.verified
            ? 'Live R2 PUT/GET/DELETE probe verified.'
            : `R2 verification did not pass: ${result.error || 'unconfigured or failed'}`
        );
        saveStore(store, { skipAutoBackupHook: true });
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to verify R2 connection.',
      });
    }
  });

  app.post('/api/admin/media-cache/cleanup', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const dryRun = Boolean(req.body?.dryRun);
      const report = await withStoreLock(() => {
        const store = loadStore();
        const result = cleanupLocalMediaCache(store, { dryRun });
        if (!dryRun) {
          addAuditLog(
            store,
            req.adminSession!.email,
            'media_cache_cleanup',
            'system',
            'media_cache',
            'Local Media Cache Cleanup',
            `Freed ${result.mbFreed} MB (${result.removedTempFiles} temp, ${result.removedDuplicateFiles} dup, ${result.removedOrphanFiles} orphan, ${result.removedVariantFiles} variant files). Now ${result.mbAfter} MB / ${result.capMb} MB. Zero content/episode records affected.`
          );
          saveStore(store, { skipAutoBackupHook: true });
        }
        return result;
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clean local media cache.',
      });
    }
  });

  app.post('/api/admin/health/check-urls', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const scope =
        req.body?.scope === 'episodes' || req.body?.scope === 'playlists' ? req.body.scope : 'all';
      const limit = Math.min(40, Math.max(1, Number(req.body?.limit) || 20));
      const rawRetry = req.body?.retryTarget;
      const retryTarget =
        rawRetry &&
        (rawRetry.targetType === 'episode' || rawRetry.targetType === 'promo_playlist') &&
        typeof rawRetry.targetId === 'string' &&
        rawRetry.targetId.trim().length > 0 &&
        rawRetry.targetId.length <= 160
          ? { targetType: rawRetry.targetType, targetId: rawRetry.targetId.trim() }
          : undefined;
      const summary = await withStoreLock(async () => {
        const store = loadStore();
        const result = await runUrlHealthChecks(store, { scope, limit, retryTarget });
        addAuditLog(
          store,
          req.adminSession!.email,
          'url_health_check',
          'system',
          'url_health',
          'URL Health Checker',
          retryTarget
            ? `Retried URL health check for ${retryTarget.targetType}:${retryTarget.targetId}.`
            : `Checked ${limit} URL(s) (scope: ${scope}) — ${result.counts.working} working, ${result.counts.broken} broken, ${result.counts.unavailable} unavailable, ${result.counts.needs_review} needs review.`
        );
        saveStore(store, { skipAutoBackupHook: true });
        return result;
      });
      return res.json({ ok: true, ...summary });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'URL health check failed.',
      });
    }
  });

  app.post('/api/admin/notifications/run-inactivity', requireAdmin, async (req: AuthedRequest, res) => {
    const inactiveDays = Math.min(90, Math.max(1, Number(req.body?.inactiveDays) || 7));
    const cooldownDays = Math.min(90, Math.max(1, Number(req.body?.cooldownDays) || 7));
    const outcome = await withStoreLock(() => {
      const store = loadStore();
      const result = evaluateInactivityReminders(store, { inactiveDays, cooldownDays });
      if (result.sentCount > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'inactivity_reminders',
          'system',
          'notifications',
          '7-Day Inactivity Reminders',
          `Dispatched ${result.sentCount} inactivity reminder(s) (${result.skippedCount} skipped due to activity, cooldown, or opt-out).`
        );
        saveStore(store, { skipAutoBackupHook: true });
      }
      return result;
    });
    res.json({ ok: true, ...outcome });
  });

  // --- Private Admin Authentication & RBAC ---
  app.get('/api/admin/status', async (req: AuthedRequest, res) => {
    const store = loadStore();
    const cookies = parseCookies(req);
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const adminCookieToken = cookies.dm_admin_session || bearerToken;

    let admin: { email: string } | null = null;
    if (adminCookieToken) {
      const verified = verifySessionToken(adminCookieToken);
      if (verified && verified.role === 'admin') {
        admin = { email: verified.email || 'livinglegend9800@gmail.com' };
      }
    }

    // Resolve user session ONCE (eliminates double Google cert verification wait!)
    const userAuth = await resolveUserAuth(req);
    if (!admin && userAuth && userAuth.isOwner && userAuth.email) {
      admin = { email: userAuth.email };
    }

    const fbCfg = loadFirebaseConfig();
    const firebaseConfigured = Boolean(fbCfg?.projectId && fbCfg?.apiKey);
    const envPasscodeConfigured = Boolean(cleanEnvSecret(process.env.ADMIN_PASSCODE));
    const claimed = Boolean(store.adminCredential?.passwordHash);
    res.json({
      authenticated: Boolean(admin),
      isOwner: Boolean(admin || userAuth?.isOwner),
      isSignedInNonOwner: Boolean(!admin && userAuth && !userAuth.isOwner),
      signedInEmail: userAuth?.email || null,
      adminEmail: admin?.email || null,
      firebaseConfigured,
      requiresFirstRunClaim: !firebaseConfigured && !envPasscodeConfigured && !claimed,
      envPasscodeConfigured,
      hasCustomPasscode: claimed,
      passcodeUpdatedAt: store.adminCredential?.claimedAt || null,
    });
  });

  app.post('/api/admin/claim', async (req: AuthedRequest, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`admin-claim:${ip}`, 5, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Retry in ${rl.retryAfterSec}s.` });
    }
    const userAuth = await resolveUserAuth(req);
    if (!userAuth || !userAuth.isOwner) {
      return res.status(403).json({
        error: 'Only the verified Dastaan M+ Owner account can claim administrator access.',
      });
    }
    if (cleanEnvSecret(process.env.ADMIN_PASSCODE)) {
      return res.status(403).json({
        error: 'Admin passcode is already managed via server environment configuration.',
      });
    }
    const store = loadStore();
    if (store.adminCredential?.passwordHash) {
      return res.status(409).json({ error: 'Administrator access has already been claimed.' });
    }
    const { password } = req.body || {};
    if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
      return res.status(400).json({ error: 'Admin passcode must be 10–128 characters.' });
    }
    store.adminCredential = {
      passwordHash: hashPassword(password),
      claimedAt: new Date().toISOString(),
      overriddenByOwner: true,
    };
    addAuditLog(
      store,
      userAuth.email || 'livinglegend9800@gmail.com',
      'admin_claim',
      'system',
      'admin',
      'Dastaan M+ Admin',
      'First-run administrator password claimed and locked by Owner.'
    );
    saveStore(store);

    const token = signSessionToken({
      sub: 'admin',
      email: userAuth.email || 'livinglegend9800@gmail.com',
      role: 'admin',
    });
    setSessionCookie(req, res, 'dm_admin_session', token, 60 * 60 * 12);
    return res.json({
      ok: true,
      token,
      adminEmail: userAuth.email || 'livinglegend9800@gmail.com',
    });
  });

  app.post('/api/admin/passcode/reset', async (req: AuthedRequest, res) => {
    if (!verifyMutationOrigin(req)) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`admin-passcode-reset:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Too many requests. Retry in ${rl.retryAfterSec}s.` });
    }

    const adminAuth = await resolveAdminAuth(req);
    const userAuth = await resolveUserAuth(req);
    const verifiedOwnerEmail =
      adminAuth?.email || (userAuth?.isOwner && userAuth.email ? userAuth.email : '');

    if (!verifiedOwnerEmail) {
      return res.status(403).json({
        error: 'Sign in with the verified Owner Google account before resetting the Administrator Passcode.',
      });
    }

    const rawPasscode =
      typeof req.body?.passcode === 'string'
        ? req.body.passcode.trim()
        : typeof req.body?.password === 'string'
          ? req.body.password.trim()
          : '';
    if (rawPasscode.length < 10 || rawPasscode.length > 128) {
      return res.status(400).json({
        error: 'New Administrator Passcode must be between 10 and 128 characters (10+ digits supported).',
      });
    }

    const updatedAt = new Date().toISOString();
    await withStoreLock(() => {
      const store = loadStore();
      store.adminCredential = {
        passwordHash: hashPassword(rawPasscode),
        claimedAt: updatedAt,
        overriddenByOwner: true,
      };
      addAuditLog(
        store,
        verifiedOwnerEmail,
        'passcode_reset',
        'system',
        'admin_passcode',
        'Administrator Passcode',
        'Owner reset and encrypted a new Administrator Passcode.'
      );
      saveStore(store);
    });

    const adminToken = signSessionToken(
      { sub: 'admin', email: verifiedOwnerEmail, role: 'admin' },
      60 * 60 * 12
    );
    setSessionCookie(req, res, 'dm_admin_session', adminToken, 60 * 60 * 12);

    return res.json({
      ok: true,
      adminToken,
      hasCustomPasscode: true,
      message: 'New 10+ character Administrator Passcode saved and encrypted securely.',
    });
  });

  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip || 'unknown';
    const rl = checkRateLimit(`admin-login:${ip}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) {
      return res.status(429).json({ error: `Too many attempts. Retry in ${rl.retryAfterSec}s.` });
    }
    const { password } = req.body || {};
    if (typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'Admin passcode is required.' });
    }

    const envPasscode = cleanEnvSecret(process.env.ADMIN_PASSCODE);
    const store = loadStore();
    let authorized = false;

    if (store.adminCredential?.overriddenByOwner && store.adminCredential.passwordHash) {
      authorized = verifyPassword(password, store.adminCredential.passwordHash);
    } else if (envPasscode) {
      const a = Buffer.from(password);
      const b = Buffer.from(envPasscode);
      authorized = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (store.adminCredential?.passwordHash) {
      authorized = verifyPassword(password, store.adminCredential.passwordHash);
    } else {
      return res.status(400).json({ error: 'Admin passcode not configured. Sign in with the Owner account.' });
    }

    if (!authorized) {
      return res.status(401).json({ error: 'Invalid administrator credentials.' });
    }

    const token = signSessionToken({
      sub: 'admin',
      email: 'livinglegend9800@gmail.com',
      role: 'admin',
    });
    setSessionCookie(req, res, 'dm_admin_session', token, 60 * 60 * 12);
    return res.json({ ok: true, token, adminEmail: 'livinglegend9800@gmail.com' });
  });

  app.post('/api/admin/logout', (req, res) => {
    clearSessionCookie(req, res, 'dm_admin_session');
    res.json({ ok: true });
  });

  app.post('/api/admin/smtp/verify', requireAdmin, async (_req, res) => {
    const status = await verifySmtpConnection();
    res.json({
      ...status,
      message: status.ok
        ? status.provider && !status.host
          ? `${status.provider} is configured and active for 6-digit OTP email delivery.`
          : status.provider && status.provider.includes('Fallback')
            ? `${status.provider} (${status.host}:${status.port} unreachable, HTTPS API fallback active).`
            : `Connected to ${status.host}:${status.port} (${status.secure ? 'SSL' : 'STARTTLS'}) successfully.`
        : status.error,
    });
  });

  app.post('/api/admin/integrations/youtube-test', requireAdmin, async (_req, res) => {
    const status = await testYouTubeDataApiKey();
    res.json(status);
  });

  app.put('/api/admin/banners', requireAdmin, (req: AuthedRequest, res) => {
    const { bannerDramaIds, mode, dramaId } = req.body || {};
    const store = loadStore();
    const validIds = new Set(store.content.map((c) => c.id));
    let nextRaw: string[];
    if (mode === 'append' && typeof dramaId === 'string') {
      if (!validIds.has(dramaId)) {
        return res.status(404).json({ error: 'Drama not found in catalog.' });
      }
      nextRaw = [...(store.bannerDramaIds || []), dramaId];
    } else if (mode === 'remove' && typeof dramaId === 'string') {
      nextRaw = (store.bannerDramaIds || []).filter((id) => id !== dramaId);
    } else {
      if (!Array.isArray(bannerDramaIds)) {
        return res.status(400).json({ error: 'bannerDramaIds must be an array.' });
      }
      nextRaw = bannerDramaIds.filter(
        (id): id is string => typeof id === 'string' && validIds.has(id)
      );
    }
    const uniqueClean = Array.from(new Set(nextRaw.filter((id) => validIds.has(id))));
    store.bannerDramaIds = uniqueClean;
    const bannerSet = new Set(uniqueClean);
    store.content = store.content.map((c) => {
      const shouldBeFeatured = bannerSet.has(c.id);
      return c.isFeatured === shouldBeFeatured ? c : { ...c, isFeatured: shouldBeFeatured };
    });
    addAuditLog(
      store,
      req.adminSession!.email,
      'update_banners',
      'system',
      'home_banners',
      'Home Banners',
      `Updated Home screen hero banners (${uniqueClean.length} selected${mode ? `, mode: ${mode}` : ''}).`
    );
    saveStore(store, { skipEpisodesWrite: true });
    return res.json({ ok: true, bannerDramaIds: store.bannerDramaIds });
  });

  app.put('/api/admin/settings/apk', requireAdmin, (req: AuthedRequest, res) => {
    const {
      apkDownloadUrl,
      apkVersion,
      apkReleaseNotes,
      allowGuestLivePlayback,
      updatePolicy,
      minSupportedVersion,
      apkSha256,
      apkSizeBytes,
    } = req.body || {};
    const rawUrl = typeof apkDownloadUrl === 'string' ? apkDownloadUrl.trim() : '';
    if (rawUrl) {
      const check = validateSafeExternalUrl(rawUrl);
      if (!check.valid) {
        return res.status(400).json({
          error: check.reason || 'Provide a valid public HTTPS/HTTP direct APK download URL.',
        });
      }
    }
    const cleanSha256 =
      typeof apkSha256 === 'string' && /^[a-fA-F0-9]{64}$/.test(apkSha256.trim())
        ? apkSha256.trim().toLowerCase()
        : undefined;
    const cleanSize =
      typeof apkSizeBytes === 'number' && Number.isFinite(apkSizeBytes) && apkSizeBytes > 0
        ? Math.round(apkSizeBytes)
        : undefined;
    const store = loadStore();
    const prevSettings = store.appSettings;
    store.appSettings = {
      ...prevSettings,
      apkDownloadUrl: rawUrl,
      apkVersion:
        typeof apkVersion === 'string' && apkVersion.trim()
          ? apkVersion.trim().slice(0, 40)
          : prevSettings?.apkVersion || APPROVED_APP_VERSION_NAME,
      apkReleaseNotes:
        typeof apkReleaseNotes === 'string'
          ? apkReleaseNotes.trim().slice(0, 500)
          : '',
      allowGuestLivePlayback:
        typeof allowGuestLivePlayback === 'boolean'
          ? allowGuestLivePlayback
          : prevSettings?.allowGuestLivePlayback !== false,
      updatePolicy:
        updatePolicy === 'forced' || updatePolicy === 'optional'
          ? updatePolicy
          : prevSettings?.updatePolicy || 'optional',
      minSupportedVersion:
        typeof minSupportedVersion === 'string' && minSupportedVersion.trim()
          ? minSupportedVersion.trim().slice(0, 40)
          : prevSettings?.minSupportedVersion || APPROVED_APP_VERSION_NAME,
      ...(apkSha256 !== undefined ? { apkSha256: cleanSha256 } : {}),
      ...(cleanSize !== undefined ? { apkSizeBytes: cleanSize } : {}),
      apkUpdatedAt: new Date().toISOString(),
    };
    addAuditLog(
      store,
      req.adminSession!.email,
      'update_apk_settings',
      'system',
      'apk',
      'Android APK',
      rawUrl
        ? `Updated public APK download link (${store.appSettings.apkVersion}).`
        : 'Cleared custom APK download link.'
    );
    saveStore(store, { skipEpisodesWrite: true });
    return res.json({ ok: true, appSettings: store.appSettings });
  });

  app.get('/api/admin/apk/status', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const apkPath = resolveApkPath();
    const manifest = readApkManifest();
    const tools = detectAndroidBuildTools();
    const packaging = detectAndroidPackagingStatus();
    const externalApkUrl = resolveExternalApkUrl(store);
    const keystorePresent = fs.existsSync(
      path.resolve(process.cwd(), 'android', 'keystore.properties')
    );
    const resolvedSha256 = apkPath
      ? computeApkSha256(apkPath)
      : manifest?.sha256 || store.appSettings?.apkSha256 || null;
    res.json({
      apkAvailable: Boolean(apkPath || externalApkUrl),
      localApkBuilt: Boolean(apkPath),
      localApkPath: apkPath ? path.relative(process.cwd(), apkPath) : null,
      apkSizeBytes: apkPath
        ? fs.statSync(apkPath).size
        : Number(manifest?.sizeBytes || store.appSettings?.apkSizeBytes || 0),
      apkSha256: resolvedSha256,
      leanbackReady: packaging.leanbackReady,
      workflowPresent: packaging.workflowPresent,
      apkVersion: store.appSettings?.apkVersion || manifest?.version || APPROVED_APP_VERSION_NAME,
      allowGuestLivePlayback: store.appSettings?.allowGuestLivePlayback !== false,
      updatePolicy: store.appSettings?.updatePolicy || 'optional',
      minSupportedVersion: store.appSettings?.minSupportedVersion || APPROVED_APP_VERSION_NAME,
      externalApkUrl,
      manifest,
      keystoreConfigured: keystorePresent,
      ...tools,
      canBuildLocally: Boolean(tools.javaAvailable && tools.androidSdkPath),
    });
  });

  app.post('/api/admin/apk/build', requireAdmin, (req: AuthedRequest, res) => {
    const tools = detectAndroidBuildTools();
    if (!tools.javaAvailable || !tools.androidSdkPath) {
      return res.status(412).json({
        ok: false,
        canBuildLocally: false,
        ...tools,
        error:
          'Android build environment (Java JDK and Android SDK) is not installed on this runtime host. Run "npm run build:apk" locally or via the GitHub Actions workflow (.github/workflows/build-android-apk.yml) to generate a genuine installable signed .apk, or paste a release APK URL below.',
      });
    }

    const scriptPath = path.resolve(process.cwd(), 'scripts', 'build-apk.mjs');
    if (!fs.existsSync(scriptPath)) {
      return res.status(500).json({ ok: false, error: 'APK build script not found.' });
    }

    execFile(
      process.execPath,
      [scriptPath],
      { cwd: process.cwd(), timeout: 10 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          return res.status(500).json({
            ok: false,
            error: `APK build failed: ${err.message}`,
            output: `${stdout}\n${stderr}`.trim().slice(-2000),
          });
        }
        const store = loadStore();
        const manifest = readApkManifest();
        if (manifest?.version) {
          store.appSettings = {
            ...store.appSettings,
            apkVersion: manifest.version,
            apkUpdatedAt: manifest.builtAt || new Date().toISOString(),
          };
        }
        addAuditLog(
          store,
          req.adminSession!.email,
          'build_apk',
          'system',
          'apk',
          'Android APK',
          `Generated verified APK artifact (${manifest?.fileName || 'dastaan-m-plus-release.apk'}).`
        );
        saveStore(store);
        return res.json({
          ok: true,
          manifest,
          apkAvailable: Boolean(resolveApkPath()),
          output: stdout.trim().slice(-1500),
        });
      }
    );
  });

  // --- Protected Admin Catalog, Verification, Upload, Import & Analytics ---
  app.get('/api/admin/catalog', requireAdmin, (req, res) => {
    const store = loadStoreReadOnly();
    const summaryOnly = String(req.query.summary || '') === '1' || String(req.query.summary || '') === 'true';

    const epDatesByContent = new Map<string, string[]>();
    const episodeCountsByContentId: Record<string, number> = {};
    const maxEpisodeByContentId: Record<string, { season: number; episode: number }> = {};
    let publishedEpisodesCount = 0;
    let pendingEpisodesCount = 0;

    for (const ep of store.episodes) {
      episodeCountsByContentId[ep.contentId] = (episodeCountsByContentId[ep.contentId] || 0) + 1;
      if (ep.isPublished) publishedEpisodesCount += 1;
      if (ep.verificationStatus === 'pending_verification') pendingEpisodesCount += 1;
      const curMax = maxEpisodeByContentId[ep.contentId];
      const epSeason = ep.seasonNumber || 1;
      const epNum = ep.episodeNumber || 0;
      if (!curMax || epSeason > curMax.season || (epSeason === curMax.season && epNum > curMax.episode)) {
        maxEpisodeByContentId[ep.contentId] = {
          season: Math.max(curMax?.season || 1, epSeason),
          episode: epSeason >= (curMax?.season || 1) ? Math.max(curMax?.episode || 0, epNum) : curMax.episode,
        };
      }
      if (ep.releaseDate) {
        const arr = epDatesByContent.get(ep.contentId);
        if (arr) arr.push(ep.releaseDate);
        else epDatesByContent.set(ep.contentId, [ep.releaseDate]);
      }
    }

    const annotatedContent = store.content.map((c) => {
      const keepSched = c.releaseStatus === 'on_air' || c.releaseStatus === 'releasing_today';
      if (c.type !== 'drama' || c.releaseStatus !== 'on_air' || c.statusReviewFlag === null) {
        return {
          ...c,
          broadcastSchedule: keepSched ? c.broadcastSchedule : undefined,
        };
      }
      const review = evaluateDramaStaleOnAirReview(c, epDatesByContent.get(c.id) || []);
      return {
        ...c,
        statusReviewFlag: review.statusReviewFlag,
        statusReviewReason: review.statusReviewReason,
      };
    });
    const staleOnAirCount = annotatedContent.filter(
      (c) => c.statusReviewFlag === 'needs_finished_review'
    ).length;

    const registeredUsersCount = store.users.length;
    const verifiedUsersCount = store.users.filter((u) => u.emailVerified).length;
    const usersList = [...store.users]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((u) => ({
        uid: u.uid,
        displayName: u.displayName,
        email: u.email,
        emailVerified: u.emailVerified,
        isOwner: isAuthorizedOwnerEmail(u.email, u.emailVerified),
        authProvider: u.authProvider || 'custom',
        watchlistCount: u.watchlist.length,
        historyCount: u.history.length,
        createdAt: u.createdAt,
      }));
    const topContent = [...annotatedContent]
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, 10);
    const topEpisodes = [...store.episodes]
      .sort((a, b) => b.viewCount - a.viewCount)
      .slice(0, 10);

    const responseEpisodes = summaryOnly
      ? [...store.episodes]
          .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
          .slice(0, 80)
      : store.episodes;

    res.json({
      isSummaryPayload: summaryOnly,
      totalEpisodesCount: store.episodes.length,
      publishedEpisodesCount,
      pendingEpisodesCount,
      episodeCountsByContentId,
      maxEpisodeByContentId,
      content: annotatedContent,
      episodes: responseEpisodes,
      promos: store.promos,
      promoPlaylistSources: store.promoPlaylistSources || [],
      channels: store.channels,
      bannerDramaIds: store.bannerDramaIds || [],
      staleOnAirCount,
      appSettings: store.appSettings || { apkDownloadUrl: '', apkVersion: APPROVED_APP_VERSION_NAME },
      auditLogs: store.auditLogs,
      integrations: {
        firebaseConfigured: Boolean(loadFirebaseConfig()?.projectId),
        smtpConfigured: isSmtpConfigured(),
        cloudflareConfigured: isCloudflareConfigured(),
        youtubeApiConfigured: Boolean(
          cleanEnvSecret(process.env.YOUTUBE_API_KEY) ||
            cleanEnvSecret(process.env.YOUTUBE_DATA_API_KEY)
        ),
        tmdbApiConfigured: Boolean(cleanEnvSecret(process.env.TMDB_API_KEY)),
      },
      analytics: {
        registeredUsersCount,
        verifiedUsersCount,
        guestSessions: store.analytics.guestSessions,
        totalPlays: store.analytics.totalPlays,
        recentPlayEvents: store.analytics.recentPlayEvents,
        topContent,
        topEpisodes,
        usersList,
      },
    });
  });

  // Indexed & cursor-paginated Admin Episodes listing (scales to 100K–150K+ episodes)
  app.get('/api/admin/episodes', requireAdmin, (req, res) => {
    const store = loadStoreReadOnly();
    const contentId = typeof req.query.contentId === 'string' ? req.query.contentId.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const cursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : undefined;
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));

    const contentMetaById = new Map<string, { title: string; channel: string }>();
    for (const c of store.content) {
      contentMetaById.set(c.id, { title: c.title, channel: c.channelOrStudio || '' });
    }

    const allowedStatuses = new Set([
      'all',
      'published',
      'draft',
      'saved',
      'pending',
      'pending_publication',
      'unpublished',
    ]);
    const normalizedStatus = (
      rawStatus === 'pending_publication'
        ? 'pending'
        : allowedStatuses.has(rawStatus)
          ? rawStatus
          : 'all'
    ) as 'all' | 'published' | 'draft' | 'saved' | 'pending' | 'unpublished';

    const result = queryEpisodesIndexed(store.episodes, {
      contentId: contentId || undefined,
      status: normalizedStatus,
      q: q || undefined,
      page,
      limit,
      cursor,
      contentTitleById: contentMetaById,
    });

    res.json({
      items: result.items.map((ep) => ({
        ...ep,
        publicationStatus: resolvePublicationStatus(ep),
      })),
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: result.totalPages,
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
      queryTimeMs: result.queryTimeMs,
    });
  });

  // Persistent batch-save with checkpoints, O(1) dedupe & partial-failure reporting (NEVER requires publishing)
  app.post('/api/admin/episodes/batch-save', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const incoming = Array.isArray(b.episodes) ? b.episodes : [];
    if (incoming.length === 0) {
      return res.status(400).json({ error: 'Provide a non-empty episodes array.' });
    }
    if (incoming.length > 5000) {
      return res.status(400).json({
        error: 'Submit at most 5,000 episodes per batch chunk; split larger imports into checkpointed chunks.',
      });
    }

    const batchId =
      typeof b.batchId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(b.batchId.trim())
        ? b.batchId.trim()
        : `batch_${crypto.randomBytes(6).toString('hex')}`;
    const defaultContentId =
      typeof b.contentId === 'string' ? b.contentId.trim() : '';
    const label =
      typeof b.label === 'string' && b.label.trim()
        ? b.label.trim().slice(0, 140)
        : `Batch save (${incoming.length} items)`;
    const chunkIndex = Math.max(0, Number.parseInt(String(b.chunkIndex ?? '0'), 10) || 0);
    const totalChunks = Math.max(1, Number.parseInt(String(b.totalChunks ?? '1'), 10) || 1);
    const mode = parseSaveMode(b, false);
    const now = new Date().toISOString();

    const result = await withStoreLock(() => {
      const store = loadStore();
      const contentIds = new Set(store.content.map((c) => c.id));
      const idxSnapshot = getEpisodeIndex(store.episodes);
      const seenKeys = new Map<string, string>(idxSnapshot.byVideoKey);

      let savedCount = 0;
      let updatedCount = 0;
      let skippedDuplicates = 0;
      const savedEpisodeIdsSample: string[] = [];
      const failedItems: { index: number; title?: string; error: string }[] = [];
      const affectedContentIds = new Set<string>();

      for (let i = 0; i < incoming.length; i++) {
        const raw = incoming[i] as Record<string, unknown>;
        if (!raw || typeof raw !== 'object') {
          failedItems.push({ index: i, error: 'Invalid episode object.' });
          continue;
        }
        const cid =
          typeof raw.contentId === 'string' && raw.contentId.trim()
            ? raw.contentId.trim()
            : defaultContentId;
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 200) : '';
        if (!cid || !contentIds.has(cid)) {
          failedItems.push({ index: i, title, error: 'Parent drama/content ID not found.' });
          continue;
        }
        if (!title) {
          failedItems.push({ index: i, error: 'Episode title is required.' });
          continue;
        }
        const sourceRef =
          typeof raw.sourceReference === 'string' && raw.sourceReference.trim()
            ? raw.sourceReference.trim().slice(0, 1000)
            : typeof (raw.source as MediaSourceConfig | undefined)?.url === 'string'
              ? String((raw.source as MediaSourceConfig).url).slice(0, 1000)
              : 'batch_save';

        const epSource: MediaSourceConfig =
          raw.source && typeof raw.source === 'object'
            ? (raw.source as MediaSourceConfig)
            : {
                kind: 'none',
                url: '',
                availableQualities: [],
                subtitles: [],
                audioTracks: [],
              };

        if (mode.publishImmediately && !hasPlayableVideoSource(epSource)) {
          failedItems.push({
            index: i,
            title,
            error: 'Cannot publish without a playable video source; save as draft instead.',
          });
          continue;
        }

        const dedupeKey = extractStableVideoKey({
          source: epSource,
          sourceReference: sourceRef,
        });
        if (dedupeKey && seenKeys.has(dedupeKey)) {
          if (b.updateExisting === true) {
            const existingId = seenKeys.get(dedupeKey)!;
            const existingEp = idxSnapshot.byId.get(existingId);
            if (existingEp) {
              existingEp.title = title;
              existingEp.description =
                typeof raw.description === 'string' ? raw.description.slice(0, 2000) : existingEp.description;
              existingEp.thumbnailUrl =
                raw.thumbnailUrl !== undefined
                  ? sanitizeMediaUrl(raw.thumbnailUrl)
                  : existingEp.thumbnailUrl;
              existingEp.updatedAt = now;
              updatedCount += 1;
              affectedContentIds.add(existingEp.contentId);
              if (savedEpisodeIdsSample.length < 20) savedEpisodeIdsSample.push(existingEp.id);
              continue;
            }
          }
          skippedDuplicates += 1;
          continue;
        }

        const releaseDateConfirmed = Boolean(raw.releaseDateConfirmed && raw.releaseDate);
        const ep: Episode = {
          id: `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          contentId: cid,
          seasonNumber: Math.max(1, Number(raw.seasonNumber || 1) || 1),
          episodeNumber: Math.max(1, Number(raw.episodeNumber || i + 1) || i + 1),
          episodeNumberConfirmed: raw.episodeNumberConfirmed !== false,
          title,
          titleConfirmed: raw.titleConfirmed !== false,
          description: typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '',
          thumbnailUrl: sanitizeMediaUrl(raw.thumbnailUrl),
          durationMinutes:
            raw.durationConfirmed && raw.durationMinutes ? Number(raw.durationMinutes) : undefined,
          durationConfirmed: Boolean(raw.durationConfirmed && raw.durationMinutes),
          releaseDate: releaseDateConfirmed ? String(raw.releaseDate).slice(0, 20) : undefined,
          releaseDateConfirmed,
          releaseStatus: computeAutomaticReleaseStatus(
            (typeof raw.releaseStatus === 'string' ? raw.releaseStatus : 'released') as ReleaseStatus,
            typeof raw.releaseDate === 'string' ? raw.releaseDate : undefined,
            releaseDateConfirmed
          ),
          source: epSource,
          verificationStatus: mode.verificationStatus,
          isPublished: mode.publishImmediately,
          publicationStatus: mode.publicationStatus,
          savedAt: now,
          publishedAt: mode.publishImmediately ? now : undefined,
          sourceReference: sourceRef,
          viewCount: 0,
          updatedAt: now,
        };
        store.episodes.push(ep);
        if (dedupeKey) seenKeys.set(dedupeKey, ep.id);
        savedCount += 1;
        affectedContentIds.add(cid);
        if (savedEpisodeIdsSample.length < 20) savedEpisodeIdsSample.push(ep.id);
      }

      if (savedCount > 0 || updatedCount > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          mode.publishImmediately ? 'batch_save_publish' : 'batch_save_draft',
          'episode',
          batchId,
          label,
          `Saved ${savedCount}, updated ${updatedCount}, skipped ${skippedDuplicates} duplicates, failed ${failedItems.length} (status: ${mode.publicationStatus}).`
        );
        saveStore(store);
        invalidateEpisodeIndex();
        if (b.writeShards === true) {
          const freshIdx = getEpisodeIndex(store.episodes);
          for (const cid of affectedContentIds) {
            const list = freshIdx.byContentId.get(cid);
            if (list && list.length > 0) {
              writeContentEpisodeShard(cid, list);
            }
          }
        }
      }

      // Update persistent batch checkpoint
      const existingCheckpoints = loadImportCheckpoints();
      const prev = existingCheckpoints.find((cp) => cp.batchId === batchId);
      const checkpoint: ImportBatchCheckpoint = {
        batchId,
        contentId: defaultContentId || prev?.contentId,
        label: prev?.label || label,
        status:
          failedItems.length > 0 && savedCount === 0 && updatedCount === 0 && skippedDuplicates === 0
            ? 'failed'
            : failedItems.length > 0
              ? 'partial_error'
              : chunkIndex + 1 >= totalChunks
                ? 'completed'
                : 'in_progress',
        totalSubmitted: (prev?.totalSubmitted || 0) + incoming.length,
        savedCount: (prev?.savedCount || 0) + savedCount,
        updatedCount: (prev?.updatedCount || 0) + updatedCount,
        skippedDuplicates: (prev?.skippedDuplicates || 0) + skippedDuplicates,
        failedCount: (prev?.failedCount || 0) + failedItems.length,
        lastChunkIndex: chunkIndex,
        totalChunks,
        savedEpisodeIdsSample: [...(prev?.savedEpisodeIdsSample || []), ...savedEpisodeIdsSample].slice(0, 40),
        failedItems: [...(prev?.failedItems || []), ...failedItems].slice(0, 100),
        createdAt: prev?.createdAt || now,
        updatedAt: now,
      };
      saveImportCheckpoint(checkpoint);

      return {
        ok: failedItems.length === 0 || savedCount > 0 || updatedCount > 0 || skippedDuplicates > 0,
        persisted: true,
        persistedAt: now,
        publicationStatus: mode.publicationStatus,
        batchId,
        savedCount,
        updatedCount,
        skippedDuplicates,
        failedItems: failedItems.slice(0, 50),
        checkpoint,
      };
    });

    res.status(200).json(result);
  });

  app.get('/api/admin/import-checkpoints', requireAdmin, (_req, res) => {
    res.json({ checkpoints: loadImportCheckpoints() });
  });

  app.get('/api/admin/import-checkpoints/:batchId', requireAdmin, (req, res) => {
    const target = loadImportCheckpoints().find((cp) => cp.batchId === req.params.batchId);
    if (!target) return res.status(404).json({ error: 'Import checkpoint not found.' });
    res.json({ checkpoint: target });
  });

  // Explicit Publish / Unpublish routes (strictly separate from Save and Delete)
  app.post('/api/admin/content/:id/publish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const item = store.content.find((c) => c.id === req.params.id);
      if (!item) return { errorStatus: 404, error: 'Content item not found.' } as const;
      if (
        item.type === 'movie' &&
        isPlayableStatus(item.releaseStatus) &&
        !hasPlayableVideoSource(item.source)
      ) {
        return {
          errorStatus: 400,
          error: 'Cannot publish an active movie without a playable video source. Edit and add a source first.',
        } as const;
      }
      const now = new Date().toISOString();
      item.verificationStatus = 'approved';
      item.isPublished = true;
      item.publicationStatus = 'published';
      item.publishedAt = now;
      item.unpublishedAt = undefined;
      item.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'publish_content',
        'content',
        item.id,
        item.title,
        `Published ${item.type} live from saved database record.`
      );
      saveStore(store);
      return { item, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/content/:id/unpublish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const item = store.content.find((c) => c.id === req.params.id);
      if (!item) return { errorStatus: 404, error: 'Content item not found.' } as const;
      const now = new Date().toISOString();
      item.isPublished = false;
      item.publicationStatus = 'unpublished';
      item.unpublishedAt = now;
      item.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'unpublish_content',
        'content',
        item.id,
        item.title,
        `Removed ${item.type} from public app listing while preserving record, metadata, and media.`
      );
      saveStore(store);
      return { item, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/content/:id/episodes/publish-all', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const parent = store.content.find((c) => c.id === req.params.id);
      if (!parent) return { errorStatus: 404, error: 'Parent drama not found.' } as const;
      const now = new Date().toISOString();
      let publishedCount = 0;
      let skippedNoSource = 0;
      for (const ep of store.episodes) {
        if (ep.contentId !== parent.id) continue;
        if (ep.isPublished && ep.verificationStatus === 'approved' && ep.publicationStatus === 'published') {
          continue;
        }
        if (isPlayableStatus(ep.releaseStatus) && !hasPlayableVideoSource(ep.source)) {
          skippedNoSource += 1;
          continue;
        }
        ep.isPublished = true;
        ep.verificationStatus = 'approved';
        ep.publicationStatus = 'published';
        ep.publishedAt = now;
        ep.unpublishedAt = undefined;
        ep.updatedAt = now;
        evaluateNewEpisodeNotifications(store, ep);
        publishedCount += 1;
      }
      if (publishedCount > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'publish_all_episodes',
          'content',
          parent.id,
          parent.title,
          `Published ${publishedCount} saved episode(s) live${skippedNoSource ? ` (${skippedNoSource} skipped: missing playable source)` : ''}.`
        );
        saveStore(store);
        invalidateEpisodeIndex();
      }
      return { publishedCount, skippedNoSource, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({
      ok: true,
      persisted: true,
      persistedAt: result.persistedAt,
      publishedCount: result.publishedCount,
      skippedNoSource: result.skippedNoSource,
    });
  });

  app.post('/api/admin/episodes/:id/publish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const ep = store.episodes.find((e) => e.id === req.params.id);
      if (!ep) return { errorStatus: 404, error: 'Episode not found.' } as const;
      if (isPlayableStatus(ep.releaseStatus) && !hasPlayableVideoSource(ep.source)) {
        return {
          errorStatus: 400,
          error: 'Cannot publish an active episode without a playable video source.',
        } as const;
      }
      const now = new Date().toISOString();
      ep.verificationStatus = 'approved';
      ep.isPublished = true;
      ep.publicationStatus = 'published';
      ep.publishedAt = now;
      ep.unpublishedAt = undefined;
      ep.updatedAt = now;
      const notifyRes = evaluateNewEpisodeNotifications(store, ep);
      addAuditLog(
        store,
        req.adminSession!.email,
        'publish_episode',
        'episode',
        ep.id,
        ep.title,
        `Published Episode S${ep.seasonNumber}E${ep.episodeNumber} live (${notifyRes.createdCount} eligible user notification(s)).`
      );
      saveStore(store);
      invalidateEpisodeIndex();
      return { item: ep, persistedAt: now, notificationsSent: notifyRes.createdCount } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/episodes/:id/unpublish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const ep = store.episodes.find((e) => e.id === req.params.id);
      if (!ep) return { errorStatus: 404, error: 'Episode not found.' } as const;
      const now = new Date().toISOString();
      ep.isPublished = false;
      ep.publicationStatus = 'unpublished';
      ep.unpublishedAt = now;
      ep.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'unpublish_episode',
        'episode',
        ep.id,
        ep.title,
        `Removed Episode S${ep.seasonNumber}E${ep.episodeNumber} from public app listing while preserving record.`
      );
      saveStore(store);
      invalidateEpisodeIndex();
      return { item: ep, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/promos/:id/publish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const promo = store.promos.find((p) => p.id === req.params.id);
      if (!promo) return { errorStatus: 404, error: 'Promo not found.' } as const;
      const now = new Date().toISOString();
      promo.verificationStatus = 'approved';
      promo.isPublished = true;
      promo.publicationStatus = 'published';
      promo.publishedAt = promo.publishedAt || now.slice(0, 10);
      promo.unpublishedAt = undefined;
      promo.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'publish_promo',
        'promo',
        promo.id,
        promo.title,
        'Published promo live from saved record.'
      );
      saveStore(store);
      return { item: promo, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/promos/:id/unpublish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const promo = store.promos.find((p) => p.id === req.params.id);
      if (!promo) return { errorStatus: 404, error: 'Promo not found.' } as const;
      const now = new Date().toISOString();
      promo.isPublished = false;
      promo.publicationStatus = 'unpublished';
      promo.unpublishedAt = now;
      promo.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'unpublish_promo',
        'promo',
        promo.id,
        promo.title,
        'Removed promo from public app listing while preserving record.'
      );
      saveStore(store);
      return { item: promo, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/channels/:id/publish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const ch = store.channels.find((c) => c.id === req.params.id);
      if (!ch) return { errorStatus: 404, error: 'Channel not found.' } as const;
      const now = new Date().toISOString();
      ch.verificationStatus = 'approved';
      ch.isPublished = true;
      ch.publicationStatus = 'published';
      ch.publishedAt = now;
      ch.unpublishedAt = undefined;
      ch.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'publish_channel',
        'channel',
        ch.id,
        ch.name,
        'Published live channel from saved record.'
      );
      saveStore(store);
      return { item: ch, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  app.post('/api/admin/channels/:id/unpublish', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const ch = store.channels.find((c) => c.id === req.params.id);
      if (!ch) return { errorStatus: 404, error: 'Channel not found.' } as const;
      const now = new Date().toISOString();
      ch.isPublished = false;
      ch.publicationStatus = 'unpublished';
      ch.unpublishedAt = now;
      ch.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        'unpublish_channel',
        'channel',
        ch.id,
        ch.name,
        'Removed live channel from public listing while preserving record.'
      );
      saveStore(store);
      return { item: ch, persistedAt: now } as const;
    });
    if ('error' in result) return res.status(result.errorStatus ?? 400).json({ error: result.error });
    res.json({ ok: true, persisted: true, persistedAt: result.persistedAt, item: result.item });
  });

  // Scalability diagnostics & isolated sandbox benchmark (NEVER touches production database)
  app.get('/api/admin/scale/diagnostics', requireAdmin, (_req, res) => {
    const store = loadStoreReadOnly();
    const idx = getEpisodeIndex(store.episodes);
    const fileStats = getStoreFileStats();
    const shards = getShardsInfo();
    const mem = process.memoryUsage();
    const bytesPerEpisode =
      store.episodes.length > 0 && fileStats
        ? Math.round((fileStats.sizeBytes * 0.72) / store.episodes.length)
        : 450;
    const est150kMb = Number(((150000 * bytesPerEpisode) / (1024 * 1024)).toFixed(1));

    res.json({
      storeSizeBytes: fileStats?.sizeBytes || 0,
      storeSizeMb: Number(((fileStats?.sizeBytes || 0) / (1024 * 1024)).toFixed(2)),
      episodeCount: idx.total,
      contentCount: store.content.length,
      indexStats: {
        published: idx.publishedCount,
        drafts: idx.draftCount,
        pending: idx.pendingCount,
        unpublished: idx.unpublishedCount,
        indexedContentBuckets: idx.byContentId.size,
        indexedVideoKeys: idx.byVideoKey.size,
      },
      shards,
      checkpointsCount: loadImportCheckpoints().length,
      memory: {
        rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      estimatedJsonMbAt150k: est150kMb,
      capacityNotes: [
        'In-memory read cache + O(1) Map/Set episode index + cursor pagination are active.',
        `At current ~${bytesPerEpisode} bytes/episode, 150,000 episodes ≈ ${est150kMb} MB raw JSON.`,
        'Single-file JSON storage is safe up to ~25K–40K episodes (~20–35 MB). Above 30K–50K episodes, migrate primary storage to PostgreSQL (Cloud SQL) and store backup archives in Cloudflare R2.',
        'Firebase Firestore free-tier daily quota (40K write units/day) cannot absorb full 100K–150K episode backups in one shot.',
      ],
    });
  });

  app.post('/api/admin/scale/benchmark', requireAdmin, (req, res) => {
    const rawSizes = Array.isArray(req.body?.sizes) ? req.body.sizes : [25000, 100000, 150000];
    const safeSizes = rawSizes
      .map((n: unknown) => Number(n))
      .filter((n: number) => Number.isFinite(n) && n >= 1000 && n <= 160000)
      .slice(0, 4);
    const result = runIsolatedScaleBenchmark(safeSizes.length > 0 ? safeSizes : [25000, 100000, 150000]);
    res.json({
      ok: true,
      ...result,
    });
  });

  // Read-only classification diagnostic (never deletes or mutates production data)
  app.get('/api/admin/content/classification-audit', requireAdmin, (_req, res) => {
    const store = loadStore();
    const contentById = new Map(store.content.map((c) => [c.id, c]));
    const countByContent = new Map<string, number>();
    const suspiciousEpisodesByContent = new Map<
      string,
      { count: number; samples: { id: string; title: string; durationMinutes?: number; reason: string }[] }
    >();

    const nonEpPattern =
      /\b(?:upcoming\s+episode|next\s+episode|promo|teaser|trailer|recap|summary|highlights?|best\s+moments?|best\s+scenes?|top\s+moments?|memorable\s+scenes?|funny\s+scenes?|emotional\s+scenes?|deleted\s+scenes?|behind\s+the\s+scenes|bts\b|making\s+of|interview|shorts?\b)\b/i;
    const nonDramaTitlePattern =
      /\b(?:ramzan\s+transmission|ramazan\s+transmission|ramadan\s+transmission|naat\b|hamd\b|qawwali|tilawat|qirat|bayan\b|muharram|majlis|noha\b|eid\s+special|morning\s+show|game\s+show|talk\s+show|news\s+bulletin)\b/i;

    for (const ep of store.episodes) {
      countByContent.set(ep.contentId, (countByContent.get(ep.contentId) || 0) + 1);
      const parent = contentById.get(ep.contentId);
      if (!parent || parent.type !== 'drama') continue;

      let reason = '';
      if (nonEpPattern.test(ep.title || '')) {
        reason = 'Title contains promo/teaser/recap/highlight/non-episode keyword';
      } else if (typeof ep.durationMinutes === 'number' && ep.durationMinutes > 0 && ep.durationMinutes < 15) {
        reason = `Short duration (${ep.durationMinutes}m — typical drama episodes are 25–50m)`;
      }

      if (reason) {
        const bucket = suspiciousEpisodesByContent.get(ep.contentId) || { count: 0, samples: [] };
        bucket.count += 1;
        if (bucket.samples.length < 5) {
          bucket.samples.push({
            id: ep.id,
            title: ep.title,
            durationMinutes: ep.durationMinutes,
            reason,
          });
        }
        suspiciousEpisodesByContent.set(ep.contentId, bucket);
      }
    }

    const flaggedDramas = store.content
      .filter((c) => c.type === 'drama')
      .map((c) => {
        const epCount = countByContent.get(c.id) || 0;
        const susp = suspiciousEpisodesByContent.get(c.id);
        const reasons: string[] = [];
        if (nonDramaTitlePattern.test(c.title || '')) {
          reasons.push('Non-drama transmission/religious/show title');
        }
        if (epCount >= 120) {
          reasons.push(`Unusually high episode count (${epCount})`);
        }
        if (susp && susp.count > 0) {
          reasons.push(`${susp.count} episode(s) look like promo/recap/highlight/short clips`);
        }
        if (reasons.length === 0) return null;
        return {
          id: c.id,
          title: c.title,
          channelOrStudio: c.channelOrStudio,
          episodeCount: epCount,
          suspiciousEpisodeCount: susp?.count || 0,
          reasons,
          samples: susp?.samples || [],
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => b.suspiciousEpisodeCount - a.suspiciousEpisodeCount || b.episodeCount - a.episodeCount);

    res.json({
      readOnly: true,
      note: 'Diagnostic report only. No existing production records were modified or deleted.',
      totalDramas: store.content.filter((c) => c.type === 'drama').length,
      totalEpisodes: store.episodes.length,
      flaggedDramaCount: flaggedDramas.length,
      flaggedDramas,
    });
  });

  function extractPlaylistIdFromUrl(rawUrl?: string): string {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      return new URL(rawUrl.trim()).searchParams.get('list')?.trim() || '';
    } catch {
      return '';
    }
  }

  function findDuplicateContentRecord(
    store: AppStoreData,
    candidate: {
      id?: string;
      type: MediaContent['type'];
      title: string;
      channelOrStudio?: string;
      releaseYear?: number;
      releaseDate?: string;
      linkedPlaylistUrl?: string;
    }
  ): MediaContent | undefined {
    const cid = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (cid) {
      const exactIdMatch =
        store.content.find((c) => c.id === cid) ||
        store.content.find((c) => Array.isArray(c.mergedFromIds) && c.mergedFromIds.includes(cid));
      if (exactIdMatch) return exactIdMatch;
    }

    const candPlaylistId = extractPlaylistIdFromUrl(candidate.linkedPlaylistUrl);
    if (candidate.type !== 'movie' && candPlaylistId) {
      const plMatch = store.content.find(
        (c) =>
          c.type === candidate.type &&
          extractPlaylistIdFromUrl(c.linkedPlaylistUrl) === candPlaylistId
      );
      if (plMatch) return plMatch;
    }

    const normTitle = normalizeDramaIdentityTitle(candidate.title);
    if (!normTitle) return undefined;

    const candChannel = detectCanonicalPakistaniChannel(candidate.channelOrStudio || '').toLowerCase();
    const candYear = extractExplicitYearFromTitle(
      candidate.title,
      candidate.releaseYear,
      candidate.releaseDate
    );

    const candidates = store.content.filter((c) => {
      if (c.type !== candidate.type) return false;
      if (normalizeDramaIdentityTitle(c.title) !== normTitle) return false;
      const existingChannel = detectCanonicalPakistaniChannel(c.channelOrStudio || '').toLowerCase();
      if (candChannel && existingChannel && candChannel !== existingChannel) return false;
      const existingYear = extractExplicitYearFromTitle(c.title, c.releaseYear, c.releaseDate);
      // Never merge separate versions/remakes with distinct release years (e.g. Tere Bin 2022 vs 2021, Deewangi 2019 vs 2021)
      if (candYear && existingYear && candYear !== existingYear) return false;
      return true;
    });

    if (candidates.length === 0) return undefined;
    return candidates.sort((a, b) => {
      const aActive = a.releaseStatus === 'on_air' || a.releaseStatus === 'releasing_today' ? 1 : 0;
      const bActive = b.releaseStatus === 'on_air' || b.releaseStatus === 'releasing_today' ? 1 : 0;
      if (bActive !== aActive) return bActive - aActive;
      const aLocked = a.statusLockedByAdmin ? 1 : 0;
      const bLocked = b.statusLockedByAdmin ? 1 : 0;
      if (bLocked !== aLocked) return bLocked - aLocked;
      return (b.viewCount || 0) - (a.viewCount || 0) || (b.updatedAt || '').localeCompare(a.updatedAt || '');
    })[0];
  }

  app.post('/api/admin/content', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (
      (b.type !== 'drama' && b.type !== 'movie' && b.type !== 'ost') ||
      typeof b.title !== 'string' ||
      !b.title.trim() ||
      typeof b.sourceReference !== 'string' ||
      !b.sourceReference.trim()
    ) {
      return res.status(400).json({
        error: 'Content type (drama, movie, or ost), title, and official verification sourceReference are required.',
      });
    }

    const now = new Date().toISOString();
    const releaseDateConfirmed = Boolean(b.releaseDateConfirmed && b.releaseDate);
    const titleConfirmed = b.titleConfirmed !== false;
    const rawTrimmedTitle = b.title.trim().slice(0, 200);
    const pipeScheduleMatch =
      b.type === 'drama'
        ? rawTrimmedTitle.match(/\|\s*((?:daily|every\s+\w+|mon|tue|wed|thu|fri|sat|sun|at\s+\d).*)$/i)
        : null;
    const cleanSubmittedTitle =
      b.type === 'drama'
        ? (stripScheduleAndChannelSuffixes(rawTrimmedTitle) || rawTrimmedTitle).slice(0, 200)
        : rawTrimmedTitle;
    const extractedSchedule =
      typeof b.broadcastSchedule === 'string' && b.broadcastSchedule.trim()
        ? b.broadcastSchedule.trim().slice(0, 120)
        : pipeScheduleMatch?.[1]?.trim().slice(0, 120);

    const id = `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    // Default new dramas to 'finished' unless explicitly set/verified ON AIR or UPCOMING
    const nextStatus = computeAutomaticReleaseStatus(
      b.releaseStatus || (b.type === 'drama' ? 'finished' : 'released'),
      b.releaseDate,
      releaseDateConfirmed
    );
    const allowSchedule = nextStatus === 'on_air' || nextStatus === 'releasing_today';

    // Independent Save vs Publish: defaults to persistent saved draft unless saveMode:'publish' or publishImmediately:true
    const saveModeMeta = parseSaveMode(b, false);
    const publishImmediately = saveModeMeta.publishImmediately;
    const parsedSource = b.source && typeof b.source === 'object' ? (b.source as MediaSourceConfig) : undefined;
    if (
      publishImmediately &&
      b.type === 'movie' &&
      isPlayableStatus(nextStatus) &&
      !hasPlayableVideoSource(parsedSource)
    ) {
      return res.status(400).json({
        error:
          'Cannot publish an active movie without a valid playable video source (Cloudflare Stream, HLS, MP4, or permitted embed).',
      });
    }

    const newItem: MediaContent = {
      id,
      type: b.type,
      title: titleConfirmed ? cleanSubmittedTitle : 'Coming Soon',
      titleConfirmed,
      description: typeof b.description === 'string' ? b.description.trim().slice(0, 3000) : '',
      channelOrStudio:
        typeof b.channelOrStudio === 'string' ? b.channelOrStudio.trim().slice(0, 120) : '',
      genres: Array.isArray(b.genres)
        ? b.genres.filter((g: unknown) => typeof g === 'string').slice(0, 15)
        : b.type === 'ost'
          ? ['OST', 'Soundtrack']
          : [],
      cast: sanitizeCastMembers(b.cast),
      director:
        typeof b.director === 'string' && b.director.trim()
          ? b.director.trim().slice(0, 300)
          : undefined,
      producer:
        typeof b.producer === 'string' && b.producer.trim()
          ? b.producer.trim().slice(0, 300)
          : undefined,
      posterUrl: sanitizeMediaUrl(b.posterUrl),
      backdropUrl: sanitizeMediaUrl(b.backdropUrl),
      releaseStatus: nextStatus,
      statusLockedByAdmin: Boolean(b.releaseStatus),
      releaseDate: releaseDateConfirmed ? String(b.releaseDate).slice(0, 20) : undefined,
      releaseDateConfirmed,
      releaseYear: b.releaseYearConfirmed && b.releaseYear ? Number(b.releaseYear) : undefined,
      releaseYearConfirmed: Boolean(b.releaseYearConfirmed && b.releaseYear),
      weeklySchedule: b.weeklySchedule !== undefined ? sanitizeWeeklySchedule(b.weeklySchedule) : undefined,
      broadcastSchedule:
        b.weeklySchedule !== undefined && sanitizeWeeklySchedule(b.weeklySchedule).length > 0
          ? formatWeeklyScheduleSummary(sanitizeWeeklySchedule(b.weeklySchedule))
          : allowSchedule && extractedSchedule
            ? extractedSchedule
            : undefined,
      introStartSeconds:
        typeof b.introStartSeconds === 'number' && Number.isFinite(b.introStartSeconds)
          ? Math.max(0, Math.floor(b.introStartSeconds))
          : undefined,
      introEndSeconds:
        typeof b.introEndSeconds === 'number' && Number.isFinite(b.introEndSeconds)
          ? Math.max(0, Math.floor(b.introEndSeconds))
          : undefined,
      durationMinutes: b.durationConfirmed && b.durationMinutes ? Number(b.durationMinutes) : undefined,
      durationConfirmed: Boolean(b.durationConfirmed && b.durationMinutes),
      audioLanguages: Array.isArray(b.audioLanguages) ? b.audioLanguages.slice(0, 15) : [],
      subtitleLanguages: Array.isArray(b.subtitleLanguages) ? b.subtitleLanguages.slice(0, 15) : [],
      source: parsedSource,
      teaserSource: b.teaserSource && typeof b.teaserSource === 'object' ? b.teaserSource : undefined,
      linkedPlaylistUrl:
        typeof b.linkedPlaylistUrl === 'string' && b.linkedPlaylistUrl.trim()
          ? sanitizeMediaUrl(b.linkedPlaylistUrl)
          : undefined,
      verificationStatus: saveModeMeta.verificationStatus,
      isPublished: publishImmediately,
      publicationStatus: saveModeMeta.publicationStatus,
      savedAt: now,
      publishedAt: publishImmediately ? now : undefined,
      scheduledPublishAt:
        typeof b.scheduledPublishAt === 'string' && b.scheduledPublishAt
          ? b.scheduledPublishAt
          : undefined,
      expiresAt: typeof b.expiresAt === 'string' && b.expiresAt ? b.expiresAt : undefined,
      sourceReference: b.sourceReference.trim().slice(0, 1000),
      isFeatured: Boolean(b.isFeatured),
      isTrending: Boolean(b.isTrending),
      isRecommended: Boolean(b.isRecommended),
      viewCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    await persistContentAssets(newItem);

    const saveOutcome = await withStoreLock(() => {
      const store = loadStore();
      const existingDup = findDuplicateContentRecord(store, {
        id: typeof b.id === 'string' ? b.id : undefined,
        type: newItem.type,
        title: newItem.title,
        channelOrStudio: newItem.channelOrStudio,
        releaseYear: newItem.releaseYear,
        releaseDate: newItem.releaseDate,
        linkedPlaylistUrl: newItem.linkedPlaylistUrl,
      });

      if (existingDup) {
        const dupIdx = store.content.findIndex((c) => c.id === existingDup.id);
        const keepPublished = publishImmediately || Boolean(existingDup.isPublished);
        const mergedSchedule = allowSchedule
          ? newItem.broadcastSchedule || existingDup.broadcastSchedule
          : undefined;
        const mergedItem: MediaContent = {
          ...existingDup,
          title:
            newItem.titleConfirmed && newItem.title && newItem.title !== 'Coming Soon'
              ? newItem.title
              : existingDup.title,
          titleConfirmed: existingDup.titleConfirmed || newItem.titleConfirmed,
          description: newItem.description || existingDup.description,
          channelOrStudio: newItem.channelOrStudio || existingDup.channelOrStudio,
          genres: newItem.genres.length > 0 ? newItem.genres : existingDup.genres,
          cast: newItem.cast.length > 0 ? newItem.cast : existingDup.cast,
          director: newItem.director || existingDup.director,
          producer: newItem.producer || existingDup.producer,
          posterUrl: newItem.posterUrl || existingDup.posterUrl,
          backdropUrl: newItem.backdropUrl || existingDup.backdropUrl,
          releaseStatus: b.releaseStatus ? newItem.releaseStatus : existingDup.releaseStatus,
          statusLockedByAdmin: b.releaseStatus ? true : existingDup.statusLockedByAdmin,
          releaseDate: newItem.releaseDate || existingDup.releaseDate,
          releaseDateConfirmed: existingDup.releaseDateConfirmed || newItem.releaseDateConfirmed,
          releaseYear: newItem.releaseYear || existingDup.releaseYear,
          releaseYearConfirmed: existingDup.releaseYearConfirmed || newItem.releaseYearConfirmed,
          broadcastSchedule: mergedSchedule,
          linkedPlaylistUrl: newItem.linkedPlaylistUrl || existingDup.linkedPlaylistUrl,
          source: newItem.source || existingDup.source,
          teaserSource: newItem.teaserSource || existingDup.teaserSource,
          sourceReference: newItem.sourceReference || existingDup.sourceReference,
          isFeatured: typeof b.isFeatured === 'boolean' ? b.isFeatured : existingDup.isFeatured,
          isTrending: typeof b.isTrending === 'boolean' ? b.isTrending : existingDup.isTrending,
          isRecommended:
            typeof b.isRecommended === 'boolean' ? b.isRecommended : existingDup.isRecommended,
          isPublished: keepPublished,
          verificationStatus:
            keepPublished || existingDup.verificationStatus === 'approved'
              ? 'approved'
              : saveModeMeta.verificationStatus,
          publicationStatus: keepPublished
            ? 'published'
            : existingDup.publicationStatus || saveModeMeta.publicationStatus,
          publishedAt: existingDup.publishedAt || (keepPublished ? now : undefined),
          updatedAt: now,
        };
        if (dupIdx >= 0) {
          store.content[dupIdx] = mergedItem;
        }
        if (mergedItem.isFeatured && !store.bannerDramaIds.includes(mergedItem.id)) {
          store.bannerDramaIds.push(mergedItem.id);
        } else if (b.isFeatured === false && store.bannerDramaIds.includes(mergedItem.id)) {
          store.bannerDramaIds = store.bannerDramaIds.filter((bid) => bid !== mergedItem.id);
        }
        addAuditLog(
          store,
          req.adminSession!.email,
          'update_metadata',
          'content',
          mergedItem.id,
          mergedItem.title,
          `Duplicate save prevented: updated existing canonical ${mergedItem.type} (${mergedItem.id}) cleanly.`
        );
        seedAndPropagateActorRegistry(store);
        saveStore(store, { skipEpisodesWrite: true });
        return { item: mergedItem, deduplicated: true as const };
      }

      if (newItem.isFeatured && !store.bannerDramaIds.includes(newItem.id)) {
        store.bannerDramaIds.push(newItem.id);
      }
      store.content.unshift(newItem);
      if (publishImmediately) {
        pushVerifiedNotification(store, {
          type:
            newItem.releaseStatus === 'upcoming' || newItem.releaseStatus === 'coming_soon'
              ? 'upcoming_release'
              : newItem.type === 'drama'
                ? 'new_drama'
                : 'new_movie',
          title: newItem.titleConfirmed ? newItem.title : 'Coming Soon',
          message: newItem.releaseDateConfirmed
            ? `Verified ${newItem.type} confirmed for ${newItem.releaseDate}.`
            : `Verified ${newItem.type} published on Dastaan M+.`,
          contentId: newItem.id,
        });
      }
      addAuditLog(
        store,
        req.adminSession!.email,
        publishImmediately ? 'publish_immediate' : 'submit_pending',
        'content',
        newItem.id,
        newItem.title,
        publishImmediately
          ? `Published ${newItem.type} live immediately (source: ${newItem.sourceReference}).`
          : `Submitted ${newItem.type} to Pending Verification (source: ${newItem.sourceReference}).`
      );
      seedAndPropagateActorRegistry(store);
      saveStore(store, { skipEpisodesWrite: true });
      return { item: newItem, deduplicated: false as const };
    });

    res.status(saveOutcome.deduplicated ? 200 : 201).json({
      item: saveOutcome.item,
      persisted: true,
      persistedAt: now,
      publicationStatus: saveOutcome.item.publicationStatus,
      ...(saveOutcome.deduplicated
        ? { deduplicated: true, mergedIntoExistingId: saveOutcome.item.id }
        : {}),
    });
  });

  app.put('/api/admin/content/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const initialStore = loadStore();
    const existing = initialStore.content.find((c) => c.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Content not found.' });
    const b = req.body || {};

    const releaseDateConfirmed =
      typeof b.releaseDateConfirmed === 'boolean'
        ? b.releaseDateConfirmed && Boolean(b.releaseDate ?? existing.releaseDate)
        : existing.releaseDateConfirmed;
    const nextReleaseDate = releaseDateConfirmed
      ? String(b.releaseDate ?? existing.releaseDate ?? '').slice(0, 20)
      : undefined;

    const computedNextStatus = computeAutomaticReleaseStatus(
      b.releaseStatus || existing.releaseStatus,
      nextReleaseDate,
      releaseDateConfirmed
    );
    // Active On Air / Releasing Today dramas keep broadcastSchedule
    const allowSchedule = computedNextStatus === 'on_air' || computedNextStatus === 'releasing_today';
    const clearReviewFlag =
      b.releaseStatus !== undefined || b.statusReviewFlag === null || computedNextStatus !== 'on_air';

    const nextPosterSanitized =
      b.posterUrl !== undefined ? sanitizeMediaUrl(b.posterUrl) : existing.posterUrl;
    const nextBackdropSanitized =
      b.backdropUrl !== undefined ? sanitizeMediaUrl(b.backdropUrl) : existing.backdropUrl;

    const updated: MediaContent = {
      ...existing,
      title:
        typeof b.title === 'string' && b.title.trim()
          ? (existing.type === 'drama'
              ? stripScheduleAndChannelSuffixes(b.title.trim()) || b.title.trim()
              : b.title.trim()
            ).slice(0, 200)
          : existing.title,
      titleConfirmed:
        typeof b.titleConfirmed === 'boolean' ? b.titleConfirmed : existing.titleConfirmed,
      description:
        typeof b.description === 'string' ? b.description.slice(0, 3000) : existing.description,
      channelOrStudio:
        typeof b.channelOrStudio === 'string'
          ? b.channelOrStudio.slice(0, 120)
          : existing.channelOrStudio,
      genres: Array.isArray(b.genres) ? b.genres.slice(0, 15) : existing.genres,
      cast: b.cast !== undefined ? sanitizeCastMembers(b.cast) : existing.cast,
      director:
        b.director !== undefined
          ? typeof b.director === 'string' && b.director.trim()
            ? b.director.trim().slice(0, 300)
            : undefined
          : existing.director,
      producer:
        b.producer !== undefined
          ? typeof b.producer === 'string' && b.producer.trim()
            ? b.producer.trim().slice(0, 300)
            : undefined
          : existing.producer,
      posterUrl: b.clearPoster === true ? '' : nextPosterSanitized || existing.posterUrl,
      backdropUrl: b.clearBackdrop === true ? '' : nextBackdropSanitized || existing.backdropUrl,
      releaseDate: nextReleaseDate,
      releaseDateConfirmed,
      releaseStatus: computedNextStatus,
      statusLockedByAdmin:
        typeof b.statusLockedByAdmin === 'boolean'
          ? b.statusLockedByAdmin
          : b.releaseStatus !== undefined
            ? true
            : existing.statusLockedByAdmin,
      statusReviewFlag: clearReviewFlag ? null : existing.statusReviewFlag,
      statusReviewReason: clearReviewFlag ? undefined : existing.statusReviewReason,
      introStartSeconds:
        b.introStartSeconds !== undefined
          ? typeof b.introStartSeconds === 'number' && Number.isFinite(b.introStartSeconds)
            ? Math.max(0, Math.floor(b.introStartSeconds))
            : undefined
          : existing.introStartSeconds,
      introEndSeconds:
        b.introEndSeconds !== undefined
          ? typeof b.introEndSeconds === 'number' && Number.isFinite(b.introEndSeconds)
            ? Math.max(0, Math.floor(b.introEndSeconds))
            : undefined
          : existing.introEndSeconds,
      releaseYear:
        b.releaseYearConfirmed && b.releaseYear ? Number(b.releaseYear) : existing.releaseYear,
      releaseYearConfirmed:
        typeof b.releaseYearConfirmed === 'boolean'
          ? b.releaseYearConfirmed
          : existing.releaseYearConfirmed,
      weeklySchedule:
        b.weeklySchedule !== undefined
          ? sanitizeWeeklySchedule(b.weeklySchedule)
          : existing.weeklySchedule,
      broadcastSchedule:
        b.weeklySchedule !== undefined
          ? formatWeeklyScheduleSummary(sanitizeWeeklySchedule(b.weeklySchedule)) || undefined
          : allowSchedule
            ? b.broadcastSchedule !== undefined
              ? typeof b.broadcastSchedule === 'string' && b.broadcastSchedule.trim()
                ? b.broadcastSchedule.trim().slice(0, 120)
                : undefined
              : existing.broadcastSchedule
            : undefined,
      durationMinutes:
        b.durationConfirmed && b.durationMinutes
          ? Number(b.durationMinutes)
          : existing.durationMinutes,
      durationConfirmed:
        typeof b.durationConfirmed === 'boolean'
          ? b.durationConfirmed
          : existing.durationConfirmed,
      audioLanguages: Array.isArray(b.audioLanguages)
        ? b.audioLanguages.slice(0, 15)
        : existing.audioLanguages,
      subtitleLanguages: Array.isArray(b.subtitleLanguages)
        ? b.subtitleLanguages.slice(0, 15)
        : existing.subtitleLanguages,
      source: b.source !== undefined ? b.source : existing.source,
      teaserSource: b.teaserSource !== undefined ? b.teaserSource : existing.teaserSource,
      linkedPlaylistUrl:
        b.linkedPlaylistUrl !== undefined
          ? sanitizeMediaUrl(b.linkedPlaylistUrl) || undefined
          : existing.linkedPlaylistUrl,
      sourceReference:
        typeof b.sourceReference === 'string' && b.sourceReference.trim()
          ? b.sourceReference.trim().slice(0, 1000)
          : existing.sourceReference,
      scheduledPublishAt:
        b.scheduledPublishAt !== undefined ? b.scheduledPublishAt : existing.scheduledPublishAt,
      expiresAt: b.expiresAt !== undefined ? b.expiresAt : existing.expiresAt,
      isFeatured: typeof b.isFeatured === 'boolean' ? b.isFeatured : existing.isFeatured,
      isTrending: typeof b.isTrending === 'boolean' ? b.isTrending : existing.isTrending,
      isRecommended:
        typeof b.isRecommended === 'boolean' ? b.isRecommended : existing.isRecommended,
      verificationStatus:
        b.isPublished === true ? 'approved' : existing.verificationStatus,
      isPublished:
        typeof b.isPublished === 'boolean' ? b.isPublished : existing.isPublished,
      updatedAt: new Date().toISOString(),
    };

    if (
      updated.type === 'movie' &&
      updated.isPublished &&
      isPlayableStatus(updated.releaseStatus) &&
      !hasPlayableVideoSource(updated.source)
    ) {
      return res.status(400).json({
        error:
          'Cannot publish an active movie without a valid playable video source (Cloudflare Stream, HLS, MP4, or permitted embed).',
      });
    }

    await persistContentAssets(updated);

    const saved = await withStoreLock(() => {
      const store = loadStore();
      const idx = store.content.findIndex((c) => c.id === req.params.id);
      if (idx === -1) return null;

      if (
        existing.releaseDate !== updated.releaseDate &&
        updated.releaseDateConfirmed &&
        updated.verificationStatus === 'approved' &&
        updated.isPublished
      ) {
        pushVerifiedNotification(store, {
          type: 'date_change',
          title: `Release Date Confirmed: ${updated.title}`,
          message: `Official release date updated to ${updated.releaseDate}.`,
          contentId: updated.id,
        });
      }

      store.content[idx] = updated;
      if (updated.isFeatured && !store.bannerDramaIds.includes(updated.id)) {
        store.bannerDramaIds.push(updated.id);
      } else if (!updated.isFeatured && store.bannerDramaIds.includes(updated.id)) {
        store.bannerDramaIds = store.bannerDramaIds.filter((bid) => bid !== updated.id);
      }
      addAuditLog(
        store,
        req.adminSession!.email,
        'update_metadata',
        'content',
        updated.id,
        updated.title,
        `Updated metadata / publish status (published: ${updated.isPublished}).`
      );
      // Sync explicit Owner cast image edits into actorProfiles registry so propagation keeps changes
      if (b.cast !== undefined && Array.isArray(updated.cast)) {
        if (!store.actorProfiles || typeof store.actorProfiles !== 'object') {
          store.actorProfiles = {};
        }
        const prevCastBySlug = new Map<string, string>();
        for (const pm of existing.cast || []) {
          if (pm?.name) prevCastBySlug.set(slugifyActorId(pm.name), (pm.imageUrl || '').trim());
        }
        const nowCastIso = new Date().toISOString();
        for (const member of updated.cast) {
          if (!member?.name) continue;
          const slug = slugifyActorId(member.name);
          const nextUrl = (member.imageUrl || '').trim();
          const prevUrl = prevCastBySlug.get(slug) ?? '';
          if (nextUrl && nextUrl !== prevUrl) {
            const cur = store.actorProfiles[slug] || {
              actorId: `actor_${slug}`,
              name: member.name.trim(),
              slug,
              imageValidationStatus: 'valid' as const,
              updatedAt: nowCastIso,
            };
            cur.photoUrl = nextUrl;
            cur.originalPhotoUrl = nextUrl;
            cur.imageSource = 'owner_verified';
            cur.imageRights = 'owner_verified';
            cur.imageValidationStatus = 'valid';
            cur.ownerLocked = true;
            cur.imageVerifiedAt = nowCastIso;
            cur.imageLastCheckedAt = nowCastIso;
            cur.updatedAt = nowCastIso;
            store.actorProfiles[slug] = cur;
          }
        }
      }
      seedAndPropagateActorRegistry(store);
      saveStore(store, { skipEpisodesWrite: true });
      return updated;
    });

    if (!saved) return res.status(404).json({ error: 'Content not found.' });
    res.json({ item: saved });
  });

  app.delete('/api/admin/content/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const checkStore = loadStore();
    const targetExists = checkStore.content.some((c) => c.id === req.params.id);
    if (!targetExists) return res.status(404).json({ error: 'Content not found.' });

    try {
      await ensureVerifiedPreOperationBackup('pre_delete');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Delete aborted: ${err.message}`
            : 'Delete aborted because verified pre-delete backup failed.',
      });
    }

    const deleted = await withStoreLock(() => {
      const store = loadStore();
      const target = store.content.find((c) => c.id === req.params.id);
      if (!target) return false;
      store.content = store.content.filter((c) => c.id !== req.params.id);
      store.episodes = store.episodes.filter((e) => e.contentId !== req.params.id);
      store.promos = store.promos.filter((p) => p.contentId !== req.params.id);
      store.bannerDramaIds = store.bannerDramaIds.filter((bid) => bid !== req.params.id);
      addAuditLog(
        store,
        req.adminSession!.email,
        'delete_content',
        'content',
        target.id,
        target.title,
        `Deleted ${target.type} and associated episodes/promos (pre-delete backup captured).`
      );
      saveStore(store, { allowCatalogDrop: true });
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Content not found.' });
    res.json({ ok: true });
  });

  // Verification Queue Approve / Reject across content, episodes, promos, channels
  app.post('/api/admin/verification/:targetType/:id', requireAdmin, (req: AuthedRequest, res) => {
    const { targetType, id } = req.params;
    const { decision, publishNow, rejectionReason } = req.body || {};
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ error: 'Decision must be approved or rejected.' });
    }
    const store = loadStore();
    const now = new Date().toISOString();

    if (targetType === 'content') {
      const item = store.content.find((c) => c.id === id);
      if (!item) return res.status(404).json({ error: 'Item not found.' });
      const wantsPublish = decision === 'approved' ? Boolean(publishNow ?? true) : false;
      if (
        wantsPublish &&
        item.type === 'movie' &&
        isPlayableStatus(item.releaseStatus) &&
        !hasPlayableVideoSource(item.source)
      ) {
        return res.status(400).json({
          error:
            'Attach a valid playable video source before publishing this active movie.',
        });
      }
      item.verificationStatus = decision;
      item.isPublished = wantsPublish;
      item.rejectionReason =
        decision === 'rejected' && typeof rejectionReason === 'string'
          ? rejectionReason.slice(0, 300)
          : undefined;
      item.updatedAt = now;

      if (decision === 'approved' && item.isPublished) {
        pushVerifiedNotification(store, {
          type:
            item.releaseStatus === 'upcoming' || item.releaseStatus === 'coming_soon'
              ? 'upcoming_release'
              : item.type === 'drama'
                ? 'new_drama'
                : 'new_movie',
          title: item.titleConfirmed ? item.title : 'Coming Soon',
          message: item.releaseDateConfirmed
            ? `Verified ${item.type} confirmed for ${item.releaseDate}.`
            : `Verified ${item.type} published on Dastaan M+.`,
          contentId: item.id,
        });
      }
      addAuditLog(
        store,
        req.adminSession!.email,
        `verify_${decision}`,
        'content',
        item.id,
        item.title,
        decision === 'approved'
          ? `Approved & published=${item.isPublished}`
          : `Rejected (${item.rejectionReason || 'No reason'})`
      );
      saveStore(store);
      return res.json({ ok: true, item });
    }

    if (targetType === 'episode') {
      const ep = store.episodes.find((e) => e.id === id);
      if (!ep) return res.status(404).json({ error: 'Episode not found.' });
      const wantsPublish = decision === 'approved' ? Boolean(publishNow ?? true) : false;
      if (wantsPublish && isPlayableStatus(ep.releaseStatus) && !hasPlayableVideoSource(ep.source)) {
        return res.status(400).json({
          error:
            'Cannot publish an active episode without a valid video source (Cloudflare Stream, HLS, MP4, or permitted embed).',
        });
      }
      ep.verificationStatus = decision;
      ep.isPublished = wantsPublish;
      ep.updatedAt = now;
      // Repetitive per-episode notifications disabled per Master specification
      addAuditLog(
        store,
        req.adminSession!.email,
        `verify_${decision}`,
        'episode',
        ep.id,
        ep.title,
        `Episode verification set to ${decision}.`
      );
      saveStore(store);
      return res.json({ ok: true, item: ep });
    }

    if (targetType === 'promo') {
      const promo = store.promos.find((p) => p.id === id);
      if (!promo) return res.status(404).json({ error: 'Promo not found.' });
      promo.verificationStatus = decision;
      promo.isPublished = decision === 'approved' ? Boolean(publishNow ?? true) : false;
      promo.updatedAt = now;
      if (decision === 'approved' && promo.isPublished) {
        pushVerifiedNotification(store, {
          type: 'new_teaser',
          title: `Official Promo: ${promo.title}`,
          message: promo.dramaTitle,
          contentId: promo.contentId,
        });
      }
      addAuditLog(
        store,
        req.adminSession!.email,
        `verify_${decision}`,
        'promo',
        promo.id,
        promo.title,
        `Promo verification set to ${decision}.`
      );
      saveStore(store);
      return res.json({ ok: true, item: promo });
    }

    if (targetType === 'channel') {
      const ch = store.channels.find((c) => c.id === id);
      if (!ch) return res.status(404).json({ error: 'Channel not found.' });
      ch.verificationStatus = decision;
      ch.isPublished = decision === 'approved' ? Boolean(publishNow ?? true) : false;
      ch.updatedAt = now;
      addAuditLog(
        store,
        req.adminSession!.email,
        `verify_${decision}`,
        'channel',
        ch.id,
        ch.name,
        `Channel verification set to ${decision}.`
      );
      saveStore(store);
      return res.json({ ok: true, item: ch });
    }

    return res.status(400).json({ error: 'Unsupported verification target type.' });
  });

  // Episodes CRUD
  app.post('/api/admin/episodes', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (
      typeof b.contentId !== 'string' ||
      typeof b.title !== 'string' ||
      !b.title.trim() ||
      typeof b.sourceReference !== 'string' ||
      !b.sourceReference.trim()
    ) {
      return res.status(400).json({ error: 'Drama ID, title, and sourceReference are required.' });
    }
    const initialStore = loadStore();
    if (!initialStore.content.some((c) => c.id === b.contentId)) {
      return res.status(404).json({ error: 'Parent drama not found.' });
    }
    const releaseDateConfirmed = Boolean(b.releaseDateConfirmed && b.releaseDate);
    const nextEpStatus = computeAutomaticReleaseStatus(
      b.releaseStatus || 'released',
      b.releaseDate,
      releaseDateConfirmed
    );
    const epSource: MediaSourceConfig = b.source || {
      kind: 'none',
      url: '',
      availableQualities: [],
      subtitles: [],
      audioTracks: [],
    };
    const epSaveMode = parseSaveMode(b, false);
    const publishImmediately = epSaveMode.publishImmediately;
    if (publishImmediately && isPlayableStatus(nextEpStatus) && !hasPlayableVideoSource(epSource)) {
      return res.status(400).json({
        error:
          'Cannot publish an active episode without a valid playable video source (Cloudflare Stream, HLS, MP4, or permitted embed).',
      });
    }
    const epNow = new Date().toISOString();

    const ep: Episode = {
      id: `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      contentId: b.contentId,
      seasonNumber: Math.max(1, Number(b.seasonNumber || 1)),
      episodeNumber: Math.max(1, Number(b.episodeNumber || 1)),
      episodeNumberConfirmed: b.episodeNumberConfirmed !== false,
      title: b.title.trim().slice(0, 200),
      titleConfirmed: b.titleConfirmed !== false,
      description: typeof b.description === 'string' ? b.description.slice(0, 2000) : '',
      thumbnailUrl: sanitizeMediaUrl(b.thumbnailUrl),
      durationMinutes: b.durationConfirmed && b.durationMinutes ? Number(b.durationMinutes) : undefined,
      durationConfirmed: Boolean(b.durationConfirmed && b.durationMinutes),
      releaseDate: releaseDateConfirmed ? String(b.releaseDate).slice(0, 20) : undefined,
      releaseDateConfirmed,
      releaseStatus: nextEpStatus,
      ...(typeof b.introStartSeconds === 'number' && Number.isFinite(b.introStartSeconds) && b.introStartSeconds >= 0
        ? { introStartSeconds: Math.floor(b.introStartSeconds) }
        : {}),
      ...(typeof b.introEndSeconds === 'number' && Number.isFinite(b.introEndSeconds) && b.introEndSeconds > 0
        ? { introEndSeconds: Math.floor(b.introEndSeconds) }
        : {}),
      source: epSource,
      verificationStatus: epSaveMode.verificationStatus,
      isPublished: publishImmediately,
      publicationStatus: epSaveMode.publicationStatus,
      savedAt: epNow,
      publishedAt: publishImmediately ? epNow : undefined,
      sourceReference: b.sourceReference.trim().slice(0, 1000),
      addedVia: b.addedVia === 'full_playlist' ? 'full_playlist' : 'individual_episode',
      viewCount: 0,
      updatedAt: epNow,
    };
    await persistEpisodeThumbnail(ep);

    const created = await withStoreLock(() => {
      const store = loadStore();
      if (!store.content.some((c) => c.id === ep.contentId)) return false;
      store.episodes.push(ep);
      // Repetitive per-episode notifications disabled per Master specification
      addAuditLog(
        store,
        req.adminSession!.email,
        publishImmediately ? 'create_episode_published' : 'create_episode',
        'episode',
        ep.id,
        ep.title,
        publishImmediately
          ? `Published Episode S${ep.seasonNumber}E${ep.episodeNumber} live immediately.`
          : `Created Episode S${ep.seasonNumber}E${ep.episodeNumber} in Pending Verification.`
      );
      saveStore(store);
      return true;
    });
    if (!created) return res.status(404).json({ error: 'Parent drama not found.' });
    invalidateEpisodeIndex();
    res.status(201).json({
      item: ep,
      persisted: true,
      persistedAt: epNow,
      publicationStatus: ep.publicationStatus,
    });
  });

  app.put('/api/admin/episodes/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const idx = store.episodes.findIndex((e) => e.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Episode not found.' });
    const existing = store.episodes[idx];
    const b = req.body || {};
    const releaseDateConfirmed =
      typeof b.releaseDateConfirmed === 'boolean'
        ? b.releaseDateConfirmed && Boolean(b.releaseDate ?? existing.releaseDate)
        : existing.releaseDateConfirmed;
    const nextReleaseDate = releaseDateConfirmed
      ? String(b.releaseDate ?? existing.releaseDate ?? '').slice(0, 20)
      : undefined;
    const updated: Episode = {
      ...existing,
      ...b,
      id: existing.id,
      contentId: existing.contentId,
      releaseDate: nextReleaseDate,
      releaseDateConfirmed,
      releaseStatus: computeAutomaticReleaseStatus(
        b.releaseStatus || existing.releaseStatus,
        nextReleaseDate,
        releaseDateConfirmed
      ),
      thumbnailUrl:
        b.thumbnailUrl !== undefined ? sanitizeMediaUrl(b.thumbnailUrl) : existing.thumbnailUrl,
      verificationStatus:
        b.isPublished === true ? 'approved' : existing.verificationStatus,
      isPublished:
        typeof b.isPublished === 'boolean' ? b.isPublished : existing.isPublished,
      updatedAt: new Date().toISOString(),
    };
    if (
      updated.isPublished &&
      updated.releaseStatus === 'released' &&
      !hasPlayableVideoSource(updated.source)
    ) {
      return res.status(400).json({
        error:
          'Cannot publish a released episode without a valid playable video source (Cloudflare Stream, HLS, MP4, or permitted embed).',
      });
    }
    await persistEpisodeThumbnail(updated);
    store.episodes[idx] = updated;
    addAuditLog(
      store,
      req.adminSession!.email,
      'update_episode',
      'episode',
      updated.id,
      updated.title,
      `Updated episode metadata.`
    );
    saveStore(store);
    res.json({ item: updated });
  });

  app.delete('/api/admin/episodes/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const preStore = loadStore();
    if (!preStore.episodes.some((e) => e.id === req.params.id)) {
      return res.status(404).json({ error: 'Episode not found.' });
    }
    try {
      await ensureVerifiedPreOperationBackup('pre_delete');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Delete aborted: ${err.message}`
            : 'Delete aborted because verified pre-delete backup failed.',
      });
    }
    const deleted = await withStoreLock(() => {
      const store = loadStore();
      const target = store.episodes.find((e) => e.id === req.params.id);
      if (!target) return false;
      store.episodes = store.episodes.filter((e) => e.id !== req.params.id);
      addAuditLog(
        store,
        req.adminSession!.email,
        'delete_episode',
        'episode',
        target.id,
        target.title,
        `Deleted episode (pre-delete backup captured).`
      );
      saveStore(store, { allowCatalogDrop: true });
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Episode not found.' });
    res.json({ ok: true });
  });

  // Promos CRUD (with link-to-released-episode capability)
  app.post('/api/admin/promos', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (
      typeof b.title !== 'string' ||
      !b.title.trim() ||
      typeof b.sourceReference !== 'string' ||
      !b.sourceReference.trim()
    ) {
      return res.status(400).json({ error: 'Promo title and sourceReference are required.' });
    }
    const promoSaveMode = parseSaveMode(b, false);
    const publishImmediately = promoSaveMode.publishImmediately;
    const promoNow = new Date().toISOString();
    const result = await withStoreLock(() => {
      const store = loadStore();
      const drama =
        typeof b.contentId === 'string' && b.contentId.trim()
          ? store.content.find((c) => c.id === b.contentId.trim())
          : undefined;
      if (typeof b.contentId === 'string' && b.contentId.trim() && !drama && !b.dramaTitle) {
        return { errorStatus: 404, error: 'Drama not found.' } as const;
      }
      const releaseDateConfirmed = Boolean(b.releaseDateConfirmed && b.releaseDate);
      const promoCategory = classifyPromoCategory(
        b.title.trim(),
        typeof b.description === 'string' ? b.description : '',
        b.promoCategory === 'upcoming_drama' || b.promoCategory === 'upcoming_episode'
          ? b.promoCategory
          : undefined,
        b.episodeNumber ? Number(b.episodeNumber) : undefined
      );
      const promo: UpcomingPromo = {
        id: `prm_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
        contentId: drama?.id || '',
        dramaTitle:
          drama?.title ||
          (typeof b.dramaTitle === 'string' && b.dramaTitle.trim()
            ? b.dramaTitle.trim().slice(0, 160)
            : b.title.trim().slice(0, 160)),
        channelName:
          typeof b.channelName === 'string' && b.channelName.trim()
            ? b.channelName.trim().slice(0, 120)
            : drama?.channelOrStudio || undefined,
        publishedAt:
          typeof b.publishedAt === 'string' && b.publishedAt.trim()
            ? b.publishedAt.trim().slice(0, 20)
            : new Date().toISOString().slice(0, 10),
        promoCategory,
        episodeNumber: b.episodeNumberConfirmed && b.episodeNumber ? Number(b.episodeNumber) : undefined,
        episodeNumberConfirmed: Boolean(b.episodeNumberConfirmed && b.episodeNumber),
        title: b.title.trim().slice(0, 200),
        description: typeof b.description === 'string' ? b.description.slice(0, 1500) : '',
        thumbnailUrl: sanitizeMediaUrl(b.thumbnailUrl),
        teaserSource: b.teaserSource,
        releaseDate: releaseDateConfirmed ? String(b.releaseDate).slice(0, 20) : undefined,
        releaseDateConfirmed,
        releaseStatus: computeAutomaticReleaseStatus(
          b.releaseStatus || 'upcoming',
          b.releaseDate,
          releaseDateConfirmed
        ),
        linkedEpisodeId: typeof b.linkedEpisodeId === 'string' ? b.linkedEpisodeId : undefined,
        verificationStatus: promoSaveMode.verificationStatus,
        isPublished: publishImmediately,
        publicationStatus: promoSaveMode.publicationStatus,
        savedAt: promoNow,
        sourceReference: b.sourceReference.trim().slice(0, 1000),
        updatedAt: promoNow,
      };
      store.promos.unshift(promo);
      if (publishImmediately) {
        pushVerifiedNotification(store, {
          type: 'new_teaser',
          title: `Official Promo: ${promo.title}`,
          message: promo.dramaTitle,
          contentId: promo.contentId,
        });
      }
      addAuditLog(
        store,
        req.adminSession!.email,
        publishImmediately ? 'create_promo_published' : 'create_promo',
        'promo',
        promo.id,
        promo.title,
        publishImmediately
          ? `Published ${promoCategory === 'upcoming_drama' ? 'Upcoming Drama' : 'Upcoming Episode'} promo live immediately.`
          : `Added ${promoCategory === 'upcoming_drama' ? 'Upcoming Drama' : 'Upcoming Episode'} promo in Pending Verification.`
      );
      saveStore(store);
      return { promo } as const;
    });

    if ('error' in result) {
      return res.status(result.errorStatus ?? 404).json({ error: result.error });
    }
    res.status(201).json({
      item: result.promo,
      persisted: true,
      persistedAt: promoNow,
      publicationStatus: result.promo.publicationStatus,
    });
  });

  app.put('/api/admin/promos/:id', requireAdmin, (req: AuthedRequest, res) => {
    const store = loadStore();
    const idx = store.promos.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Promo not found.' });
    const existing = store.promos[idx];
    const b = req.body || {};
    const nextPromoCategory: PromoCategory =
      b.promoCategory === 'upcoming_drama' || b.promoCategory === 'upcoming_episode'
        ? b.promoCategory
        : existing.promoCategory ||
          classifyPromoCategory(
            typeof b.title === 'string' ? b.title : existing.title,
            typeof b.description === 'string' ? b.description : existing.description,
            undefined,
            existing.episodeNumber
          );
    const updated: UpcomingPromo = {
      ...existing,
      ...b,
      id: existing.id,
      promoCategory: nextPromoCategory,
      updatedAt: new Date().toISOString(),
    };
    store.promos[idx] = updated;
    addAuditLog(
      store,
      req.adminSession!.email,
      'update_promo',
      'promo',
      updated.id,
      updated.title,
      updated.linkedEpisodeId
        ? `Connected promo to released episode ${updated.linkedEpisodeId}.`
        : `Updated promo (${nextPromoCategory === 'upcoming_drama' ? 'Upcoming Drama' : 'Upcoming Episode'}).`
    );
    saveStore(store);
    res.json({ item: updated });
  });

  app.delete('/api/admin/promos/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const preStore = loadStore();
    if (!preStore.promos.some((p) => p.id === req.params.id)) {
      return res.status(404).json({ error: 'Promo not found.' });
    }
    try {
      await ensureVerifiedPreOperationBackup('pre_delete');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Delete aborted: ${err.message}`
            : 'Delete aborted because verified pre-delete backup failed.',
      });
    }
    await withStoreLock(() => {
      const store = loadStore();
      const target = store.promos.find((p) => p.id === req.params.id);
      store.promos = store.promos.filter((p) => p.id !== req.params.id);
      if (target) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'delete_promo',
          'promo',
          target.id,
          target.title,
          'Deleted promo (pre-delete backup captured).'
        );
      }
      saveStore(store, { allowCatalogDrop: true });
    });
    res.json({ ok: true });
  });

  // --- Auto Promo Playlists Manager (Upcoming Drama Promos vs. Upcoming Episode Promos) ---
  const DEFAULT_PROMO_CHANNEL_SOURCES: {
    category: PromoCategory;
    channelName: string;
    label: string;
    playlistUrl: string;
  }[] = [
    {
      category: 'upcoming_drama',
      channelName: 'Geo Entertainment',
      label: 'Geo Entertainment — Upcoming Drama Teasers',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLdZNFVCDo_1cnwWR1gVBii316UPDeU8sf',
    },
    {
      category: 'upcoming_drama',
      channelName: 'ARY Digital',
      label: 'ARY Digital — Upcoming Drama Teasers',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLb2aaNHUy_gEl4G5cIu0raJvAF4Xnoucc',
    },
    {
      category: 'upcoming_drama',
      channelName: 'HUM TV',
      label: 'HUM TV — Upcoming Dramas',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLbVdwtmx18sus1mR3pUUSD6d90_Eq7S7I',
    },
    {
      category: 'upcoming_episode',
      channelName: 'Geo Entertainment',
      label: 'Geo Entertainment — Upcoming Episode Promos',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLdZNFVCDo_1c768zHVpu3qheBmN26srAp',
    },
    {
      category: 'upcoming_episode',
      channelName: 'ARY Digital',
      label: 'ARY Digital — Upcoming Episode Promos',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLb2aaNHUy_gFdASo0H0gW92nEQ4stZq9-',
    },
    {
      category: 'upcoming_episode',
      channelName: 'HUM TV',
      label: 'HUM TV — Upcoming Episode Promos',
      playlistUrl: 'https://www.youtube.com/playlist?list=PLbVdwtmx18stM-CcrYVy1aoJD0Mqugvp5',
    },
  ];

  function seedDefaultPromoSourcesIfMissing(store: AppStoreData, missingOnly = false): number {
    if (!Array.isArray(store.promoPlaylistSources)) {
      store.promoPlaylistSources = [];
    }
    if (!missingOnly && store.promoPlaylistSources.length > 0) {
      return 0;
    }
    const nowIso = new Date().toISOString();
    let added = 0;
    for (const def of DEFAULT_PROMO_CHANNEL_SOURCES) {
      const exists = store.promoPlaylistSources.some(
        (s) =>
          s.category === def.category &&
          s.channelName.trim().toLowerCase() === def.channelName.toLowerCase()
      );
      if (exists) continue;
      store.promoPlaylistSources.push({
        id: `ppl_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        category: def.category,
        channelName: def.channelName,
        label: def.label,
        playlistUrl: def.playlistUrl,
        autoApprove: true,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      added += 1;
    }
    return added;
  }

  async function resolvePromoTargetPlaylistUrl(
    rawUrl: string,
    category: PromoCategory
  ): Promise<{
    playlistUrl: string;
    discoveredFromChannel?: string;
    channelTitle?: string;
  }> {
    const clean = rawUrl.trim();
    try {
      const parsed = new URL(clean);
      if (parsed.searchParams.get('list')) {
        return { playlistUrl: clean };
      }
      if (parsed.hostname.includes('youtube.com')) {
        const disc = await discoverChannelDramaPlaylists(clean);
        if (disc.ok && disc.promoPlaylists.length > 0) {
          const preferred = disc.promoPlaylists.find((p) =>
            category === 'upcoming_drama'
              ? /upcoming\s+drama|launch|teaser|first\s+look|coming\s+soon/i.test(p.title)
              : /digital\s+promo|latest\s+promo|promo\b/i.test(p.title)
          );
          const pick = preferred || disc.promoPlaylists[0];
          return {
            playlistUrl: pick.playlistUrl,
            discoveredFromChannel: pick.title,
            channelTitle: disc.channelTitle,
          };
        }
      }
    } catch {
      // fall through to original URL
    }
    return { playlistUrl: clean };
  }

  async function syncSinglePromoPlaylistSource(
    sourceId: string,
    actorEmail: string
  ): Promise<{
    ok: boolean;
    importedCount: number;
    updatedCount: number;
    duplicateCount: number;
    skippedCount: number;
    needsReviewCount: number;
    source: PromoPlaylistSource;
    message: string;
  }> {
    const preStore = loadStore();
    const srcSnapshot = (preStore.promoPlaylistSources || []).find((s) => s.id === sourceId);
    if (!srcSnapshot) {
      throw new Error('Saved promo playlist source not found.');
    }

    const resolvedTarget = await resolvePromoTargetPlaylistUrl(
      srcSnapshot.playlistUrl,
      srcSnapshot.category
    );
    const plResult = await fetchAuthorizedPlaylistUrl(resolvedTarget.playlistUrl, {
      maxPages: 3,
      maxItems: 120,
    });
    if (!plResult.ok) {
      throw new Error(plResult.error || 'Failed to fetch YouTube playlist items.');
    }

    let skippedCount = 0;
    const cleanItems = plResult.items.filter((item) => {
      const excluded = isShortOrNonEpisodeVideo({
        title: item.title,
        description: item.description,
        channelTitle: srcSnapshot.channelName || plResult.channelTitle,
        url: item.watchUrl,
        durationSeconds: item.durationSeconds,
        playlistMode: 'promo',
      });
      if (excluded) skippedCount += 1;
      return !excluded;
    });

    await enrichPlaylistPublishedDates(cleanItems, {
      playlistId: plResult.playlistId,
      channelId: plResult.channelId,
      maxVideoPageLookups: 20,
    });

    const nowIso = new Date().toISOString();
    return withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.promoPlaylistSources)) {
        store.promoPlaylistSources = [];
      }
      const srcIdx = store.promoPlaylistSources.findIndex((s) => s.id === sourceId);
      if (srcIdx === -1) {
        throw new Error('Promo playlist source was removed before commit.');
      }
      const source = store.promoPlaylistSources[srcIdx];
      let importedCount = 0;
      let updatedCount = 0;
      let duplicateCount = 0;
      let needsReviewCount = 0;

      for (const item of cleanItems) {
        const playUrl = sanitizeMediaUrl(item.directMediaUrl || item.embedUrl);
        if (!playUrl) {
          skippedCount += 1;
          continue;
        }
        // Cutoff enforcement: upcoming_episode strictly after Dec 24, 2026; upcoming_drama on/after Dec 15, 2026
        const verifiedDate = extractVerifiedIsoDate(item.publishedAt);
        const initialDetectedCat = classifyPromoCategory(
          item.title,
          item.description || '',
          source.category,
          item.parsedEpisodeNumber
        );
        if (verifiedDate && !isPromoPublishedAfterCutoff(verifiedDate, initialDetectedCat)) {
          skippedCount += 1;
          continue;
        }
        const hasVerifiedDate = Boolean(verifiedDate);
        const existingPromo = store.promos.find(
          (p) =>
            (item.videoId && p.teaserSource?.url?.includes(item.videoId)) ||
            p.teaserSource?.url === playUrl ||
            p.title.trim().toLowerCase() === item.title.trim().toLowerCase()
        );
        if (existingPromo) {
          let changed = false;
          if (!existingPromo.promoCategory) {
            existingPromo.promoCategory = source.category;
            changed = true;
          }
          if (!existingPromo.channelName && (source.channelName || plResult.channelTitle)) {
            existingPromo.channelName = (source.channelName || plResult.channelTitle || '').slice(0, 120);
            changed = true;
          }
          if (!existingPromo.thumbnailUrl && item.thumbnailUrl) {
            existingPromo.thumbnailUrl = sanitizeMediaUrl(item.thumbnailUrl);
            changed = true;
          }
          if (changed) {
            existingPromo.updatedAt = nowIso;
            updatedCount += 1;
          } else {
            duplicateCount += 1;
          }
          continue;
        }

        const guessedDramaName =
          extractDramaNameFromPromoTitle(item.title) || source.label || item.title;
        const normGuessed = normalizeMediaTitle(guessedDramaName);
        const matchedDrama = store.content.find(
          (c) => c.type === 'drama' && normGuessed && normalizeMediaTitle(c.title) === normGuessed
        );

        // Smart promo classification: auto-detect episode vs new-drama signals and flag uncertain items for Owner review
        const detectedCat = classifyPromoCategory(item.title, item.description);
        const hasStrongEpisodeNumber = Boolean(
          item.episodeNumberConfirmed && item.parsedEpisodeNumber
        );
        let finalCategory: PromoCategory = source.category;
        let classificationUncertain = false;
        let classificationReason: string | undefined;
        if (source.category === 'upcoming_drama' && hasStrongEpisodeNumber) {
          finalCategory = 'upcoming_episode';
          classificationUncertain = true;
          classificationReason = 'Matched episode number inside Upcoming Drama playlist — queued for Owner review.';
          needsReviewCount += 1;
        } else if (
          source.category === 'upcoming_episode' &&
          !hasStrongEpisodeNumber &&
          detectedCat === 'upcoming_drama'
        ) {
          finalCategory = 'upcoming_drama';
          classificationUncertain = true;
          classificationReason = 'Matched upcoming drama teaser signal inside Episode Promo playlist — queued for Owner review.';
          needsReviewCount += 1;
        }

        if (!hasVerifiedDate) {
          classificationUncertain = true;
          classificationReason = `No verified original publication date — queued for Owner review (cutoff: ${PROMO_INITIAL_CUTOFF_DATE}).`;
          needsReviewCount += 1;
        }
        const shouldApprove = hasVerifiedDate && source.autoApprove !== false && !classificationUncertain;
        const promo: UpcomingPromo = {
          id: `prm_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          contentId: matchedDrama?.id || '',
          dramaTitle: matchedDrama?.title || guessedDramaName.slice(0, 160),
          channelName: (
            source.channelName ||
            detectCanonicalPakistaniChannel(plResult.channelTitle || resolvedTarget.channelTitle || '') ||
            'Official Channel'
          ).slice(0, 120),
          publishedAt: verifiedDate || undefined,
          promoCategory: finalCategory,
          episodeNumber: item.parsedEpisodeNumber,
          episodeNumberConfirmed: hasStrongEpisodeNumber,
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
          ...(classificationUncertain
            ? { classificationUncertain: true, classificationReason }
            : {}),
          verificationStatus: shouldApprove ? 'approved' : 'pending_verification',
          publicationStatus: shouldApprove ? 'published' : 'pending_publication',
          isPublished: shouldApprove,
          sourceReference: item.watchUrl || source.playlistUrl,
          updatedAt: nowIso,
        };
        store.promos.unshift(promo);
        importedCount += 1;
      }

      const parts = [`+${importedCount} new`];
      if (updatedCount > 0) parts.push(`${updatedCount} updated`);
      if (duplicateCount > 0) parts.push(`${duplicateCount} duplicate(s) skipped`);
      if (skippedCount > 0) parts.push(`${skippedCount} filtered`);
      if (needsReviewCount > 0) parts.push(`${needsReviewCount} pending review`);
      const statusNote = parts.join(' · ');

      source.lastSyncedAt = nowIso;
      source.lastImportedCount = importedCount;
      source.lastStatusNote = statusNote;
      source.updatedAt = nowIso;

      addAuditLog(
        store,
        actorEmail,
        'refresh_promo_playlist',
        'promo',
        source.id,
        `${source.channelName} · ${source.label}`,
        `Refreshed ${source.category === 'upcoming_drama' ? 'Upcoming Drama Promos' : 'Upcoming Episode Promos'} (${statusNote}).`
      );
      saveStore(store);

      return {
        ok: true,
        importedCount,
        updatedCount,
        duplicateCount,
        skippedCount,
        needsReviewCount,
        source,
        message: `${source.channelName}: ${statusNote}.`,
      };
    });
  }

  app.get('/api/admin/promo-playlists', requireAdmin, (_req, res) => {
    const store = loadStore();
    res.json({ sources: store.promoPlaylistSources || [] });
  });

  app.post('/api/admin/promo-playlists/seed-defaults', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await withStoreLock(() => {
      const store = loadStore();
      const added = seedDefaultPromoSourcesIfMissing(store, true);
      if (added > 0) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'seed_default_promo_channels',
          'promo',
          'promo_defaults',
          'Geo / ARY / HUM Defaults',
          `Initialized ${added} preconfigured channel promo slot(s).`
        );
        saveStore(store);
      }
      return { added, sources: store.promoPlaylistSources || [] };
    });
    res.json({ ok: true, ...result });
  });

  app.post('/api/admin/promo-playlists', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const category: PromoCategory =
      b.category === 'upcoming_drama' ? 'upcoming_drama' : 'upcoming_episode';
    const channelName = typeof b.channelName === 'string' ? b.channelName.trim().slice(0, 120) : '';
    const label = typeof b.label === 'string' ? b.label.trim().slice(0, 140) : '';
    const playlistUrl = typeof b.playlistUrl === 'string' ? b.playlistUrl.trim() : '';

    if (!channelName || !playlistUrl) {
      return res.status(400).json({ error: 'TV Channel name and Playlist URL are required.' });
    }
    const urlCheck = validateSafeExternalUrl(playlistUrl);
    if (!urlCheck.valid) {
      return res.status(400).json({ error: urlCheck.reason || 'Invalid playlist URL.' });
    }

    const nowIso = new Date().toISOString();
    const normPlaylistUrl = playlistUrl.toLowerCase().replace(/\/+$/, '');
    let duplicateError = '';
    const created = await withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.promoPlaylistSources)) {
        store.promoPlaylistSources = [];
      }
      const existingDup = store.promoPlaylistSources.find(
        (s) =>
          s.category === category &&
          s.playlistUrl.trim().toLowerCase().replace(/\/+$/, '') === normPlaylistUrl
      );
      if (existingDup) {
        duplicateError = `This playlist is already saved under ${category === 'upcoming_drama' ? 'Upcoming Drama Promos' : 'Upcoming Episode Promos'} (${existingDup.channelName}).`;
        return null;
      }
      const next: PromoPlaylistSource = {
        id: `ppl_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        category,
        channelName,
        label: label || `${channelName} ${category === 'upcoming_drama' ? 'Upcoming Dramas' : 'Upcoming Episodes'}`,
        playlistUrl,
        autoApprove: b.autoApprove !== false,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      store.promoPlaylistSources.unshift(next);
      addAuditLog(
        store,
        req.adminSession!.email,
        'save_promo_playlist',
        'promo',
        next.id,
        `${next.channelName} · ${next.label}`,
        `Saved Auto Promo Playlist source (${category}).`
      );
      saveStore(store);
      return next;
    });

    if (duplicateError || !created) {
      return res.status(409).json({ error: duplicateError || 'Duplicate promo playlist.' });
    }
    return res.status(201).json({ ok: true, source: created });
  });

  app.put('/api/admin/promo-playlists/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const b = req.body || {};
    const nextUrl = typeof b.playlistUrl === 'string' ? b.playlistUrl.trim() : undefined;
    if (nextUrl !== undefined) {
      if (!nextUrl) return res.status(400).json({ error: 'Playlist URL cannot be empty.' });
      const check = validateSafeExternalUrl(nextUrl);
      if (!check.valid) return res.status(400).json({ error: check.reason || 'Invalid URL.' });
    }

    const updated = await withStoreLock(() => {
      const store = loadStore();
      if (!Array.isArray(store.promoPlaylistSources)) store.promoPlaylistSources = [];
      const idx = store.promoPlaylistSources.findIndex((s) => s.id === req.params.id);
      if (idx === -1) return null;
      const prev = store.promoPlaylistSources[idx];
      const next: PromoPlaylistSource = {
        ...prev,
        category:
          b.category === 'upcoming_drama' || b.category === 'upcoming_episode'
            ? b.category
            : prev.category,
        channelName:
          typeof b.channelName === 'string' && b.channelName.trim()
            ? b.channelName.trim().slice(0, 120)
            : prev.channelName,
        label:
          typeof b.label === 'string' && b.label.trim()
            ? b.label.trim().slice(0, 140)
            : prev.label,
        playlistUrl: nextUrl ?? prev.playlistUrl,
        autoApprove: typeof b.autoApprove === 'boolean' ? b.autoApprove : prev.autoApprove,
        updatedAt: new Date().toISOString(),
      };
      store.promoPlaylistSources[idx] = next;
      saveStore(store);
      return next;
    });

    if (!updated) return res.status(404).json({ error: 'Saved promo playlist not found.' });
    return res.json({ ok: true, source: updated });
  });

  app.delete('/api/admin/promo-playlists/:id', requireAdmin, async (req: AuthedRequest, res) => {
    const removed = await withStoreLock(() => {
      const store = loadStore();
      const prevLen = (store.promoPlaylistSources || []).length;
      store.promoPlaylistSources = (store.promoPlaylistSources || []).filter(
        (s) => s.id !== req.params.id
      );
      if (store.promoPlaylistSources.length === prevLen) return false;
      saveStore(store);
      return true;
    });
    if (!removed) return res.status(404).json({ error: 'Saved promo playlist not found.' });
    return res.json({ ok: true });
  });

  app.post('/api/admin/promo-playlists/refresh-all', requireAdmin, async (req: AuthedRequest, res) => {
    const filterCat =
      req.body?.category === 'upcoming_drama' || req.body?.category === 'upcoming_episode'
        ? (req.body.category as PromoCategory)
        : undefined;
    const store = loadStore();
    const sources = (store.promoPlaylistSources || []).filter(
      (s) => !filterCat || s.category === filterCat
    );
    if (sources.length === 0) {
      return res.status(400).json({ error: 'No saved promo playlists to refresh in this section.' });
    }
    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Promo refresh aborted: ${err.message}`
            : 'Promo refresh aborted because verified pre-sync backup failed.',
      });
    }

    let refreshedSources = 0;
    let importedCount = 0;
    let updatedCount = 0;
    let duplicateCount = 0;
    const errors: string[] = [];

    for (const src of sources) {
      try {
        const result = await syncSinglePromoPlaylistSource(src.id, req.adminSession!.email);
        refreshedSources += 1;
        importedCount += result.importedCount;
        updatedCount += result.updatedCount;
        duplicateCount += result.duplicateCount;
      } catch (err) {
        errors.push(`${src.channelName} (${src.label}): ${err instanceof Error ? err.message : 'Sync failed.'}`);
      }
    }

    return res.json({
      ok: errors.length < sources.length,
      refreshedSources,
      importedCount,
      updatedCount,
      duplicateCount,
      errors,
    });
  });

  app.post('/api/admin/promo-playlists/:id/refresh', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
      const result = await syncSinglePromoPlaylistSource(req.params.id, req.adminSession!.email);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to refresh promo playlist.',
      });
    }
  });

  // Channels CRUD
  app.post('/api/admin/channels', requireAdmin, (req: AuthedRequest, res) => {
    const b = req.body || {};
    if (
      typeof b.name !== 'string' ||
      !b.name.trim() ||
      typeof b.sourceReference !== 'string' ||
      !b.sourceReference.trim()
    ) {
      return res.status(400).json({ error: 'Channel name and sourceReference are required.' });
    }
    const store = loadStore();
    const chSaveMode = parseSaveMode(b, false);
    const publishImmediately = chSaveMode.publishImmediately;
    const chNow = new Date().toISOString();
    const ch: LiveChannel = {
      id: `ch_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
      name: b.name.trim().slice(0, 120),
      logoUrl: sanitizeMediaUrl(b.logoUrl),
      category: typeof b.category === 'string' ? b.category.trim().slice(0, 60) : 'Entertainment',
      isLive: Boolean(b.isLive),
      streamSource: b.streamSource || {
        kind: 'none',
        url: '',
        availableQualities: [],
        subtitles: [],
        audioTracks: [],
      },
      verificationStatus: chSaveMode.verificationStatus,
      isPublished: publishImmediately,
      publicationStatus: chSaveMode.publicationStatus,
      savedAt: chNow,
      publishedAt: publishImmediately ? chNow : undefined,
      sourceReference: b.sourceReference.trim().slice(0, 1000),
      updatedAt: chNow,
    };
    store.channels.unshift(ch);
    addAuditLog(
      store,
      req.adminSession!.email,
      publishImmediately ? 'create_channel_published' : 'create_channel',
      'channel',
      ch.id,
      ch.name,
      publishImmediately
        ? `Published live channel immediately.`
        : `Submitted live channel to Pending Verification.`
    );
    saveStore(store);
    res.status(201).json({
      item: ch,
      persisted: true,
      persistedAt: chNow,
      publicationStatus: ch.publicationStatus,
    });
  });

  app.put('/api/admin/channels/:id', requireAdmin, (req: AuthedRequest, res) => {
    const store = loadStore();
    const idx = store.channels.findIndex((c) => c.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Channel not found.' });
    const existing = store.channels[idx];
    const b = req.body || {};
    const updated: LiveChannel = {
      ...existing,
      name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : existing.name,
      logoUrl: b.logoUrl !== undefined ? sanitizeMediaUrl(b.logoUrl) : existing.logoUrl,
      category:
        typeof b.category === 'string' && b.category.trim()
          ? b.category.trim().slice(0, 60)
          : existing.category,
      isLive: typeof b.isLive === 'boolean' ? b.isLive : existing.isLive,
      streamSource: b.streamSource !== undefined ? b.streamSource : existing.streamSource,
      sourceReference:
        typeof b.sourceReference === 'string' && b.sourceReference.trim()
          ? b.sourceReference.trim().slice(0, 1000)
          : existing.sourceReference,
      verificationStatus:
        b.isPublished === true ? 'approved' : existing.verificationStatus,
      isPublished:
        typeof b.isPublished === 'boolean' ? b.isPublished : existing.isPublished,
      updatedAt: new Date().toISOString(),
    };
    store.channels[idx] = updated;
    addAuditLog(
      store,
      req.adminSession!.email,
      'update_channel',
      'channel',
      updated.id,
      updated.name,
      `Updated channel metadata / publish status (published: ${updated.isPublished}).`
    );
    saveStore(store);
    res.json({ item: updated });
  });

  app.delete('/api/admin/channels/:id', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      await ensureVerifiedPreOperationBackup('pre_delete');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Delete aborted: ${err.message}`
            : 'Delete aborted because verified pre-delete backup failed.',
      });
    }
    await withStoreLock(() => {
      const store = loadStore();
      const target = store.channels.find((c) => c.id === req.params.id);
      store.channels = store.channels.filter((c) => c.id !== req.params.id);
      if (target) {
        addAuditLog(
          store,
          req.adminSession!.email,
          'delete_channel',
          'channel',
          target.id,
          target.name,
          'Deleted live channel (pre-delete backup captured).'
        );
      }
      saveStore(store, { allowCatalogDrop: true });
    });
    res.json({ ok: true });
  });

  // Owner-only live channel connectivity probe (SSRF-safe, never fabricates streams)
  app.post('/api/admin/channels/:id/test', requireAdmin, async (req: AuthedRequest, res) => {
    const store = loadStore();
    const ch = store.channels.find((c) => c.id === req.params.id);
    if (!ch) return res.status(404).json({ error: 'Channel not found.' });
    const streamUrl = (ch.streamSource?.url || '').trim();
    if (!streamUrl) {
      return res.json({
        ok: false,
        reachable: false,
        status: null,
        latencyMs: 0,
        reason: 'No stream URL configured for this channel.',
      });
    }
    const safeCheck = validateSafeExternalUrl(streamUrl);
    if (!safeCheck.valid || !safeCheck.url) {
      return res.json({
        ok: false,
        reachable: false,
        status: null,
        latencyMs: 0,
        reason: safeCheck.reason || 'Stream URL blocked by safety policy.',
      });
    }
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      let resp = await fetch(safeCheck.url.toString(), {
        method: 'HEAD',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'DastaanMPlus-ChannelCheck/1.0' },
      });
      if (resp.status === 405 || resp.status === 403) {
        resp = await fetch(safeCheck.url.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: { 'User-Agent': 'DastaanMPlus-ChannelCheck/1.0', Range: 'bytes=0-0' },
        });
      }
      const latencyMs = Date.now() - startedAt;
      const reachable = resp.ok || resp.status === 206 || (resp.status >= 300 && resp.status < 400);
      return res.json({
        ok: reachable,
        reachable,
        status: resp.status,
        latencyMs,
        reason: reachable ? `HTTP ${resp.status} OK` : `HTTP ${resp.status}`,
      });
    } catch (err) {
      return res.json({
        ok: false,
        reachable: false,
        status: null,
        latencyMs: Date.now() - startedAt,
        reason: err instanceof Error ? err.message.slice(0, 140) : 'Connection failed.',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // Owner-only non-destructive live channel recovery from verified local backup
  app.post('/api/admin/channels/restore-from-backup', requireAdmin, async (req: AuthedRequest, res) => {
    const gzBackupFile = path.resolve(process.cwd(), 'backups', 'latest-complete-backup.json.gz');
    const legacyBackupFile = path.resolve(process.cwd(), 'backups', 'latest-complete-backup.json');
    const backupFile = fs.existsSync(gzBackupFile) ? gzBackupFile : legacyBackupFile;
    if (!fs.existsSync(backupFile)) {
      return res.status(404).json({ error: 'No latest verified backup file found.' });
    }
    try {
      const fileBuf = fs.readFileSync(backupFile);
      const rawText = backupFile.endsWith('.gz')
        ? zlib.gunzipSync(fileBuf).toString('utf8')
        : fileBuf.toString('utf8');
      const raw = JSON.parse(rawText);
      const backupChannels: LiveChannel[] = Array.isArray(raw?.store?.channels)
        ? raw.store.channels
        : Array.isArray(raw?.data?.channels)
          ? raw.data.channels
          : Array.isArray(raw?.channels)
            ? raw.channels
            : [];
      let restoredCount = 0;
      await withStoreLock(() => {
        const store = loadStore();
        const existingIds = new Set(store.channels.map((c) => c.id));
        const existingNames = new Set(store.channels.map((c) => c.name.trim().toLowerCase()));
        for (const ch of backupChannels) {
          if (!ch || !ch.id || !ch.name) continue;
          if (existingIds.has(ch.id) || existingNames.has(ch.name.trim().toLowerCase())) continue;
          store.channels.push(ch);
          existingIds.add(ch.id);
          existingNames.add(ch.name.trim().toLowerCase());
          restoredCount += 1;
        }
        if (restoredCount > 0) {
          addAuditLog(
            store,
            req.adminSession!.email,
            'restore_channels_backup',
            'channel',
            'channels_batch',
            `${restoredCount} channel(s)`,
            `Non-destructively restored ${restoredCount} live channel(s) from latest verified backup.`
          );
          saveStore(store);
        }
      });
      return res.json({
        ok: true,
        backupChannelCount: backupChannels.length,
        restoredCount,
        message:
          backupChannels.length === 0
            ? 'Verified backup contains 0 live channels.'
            : restoredCount > 0
              ? `Restored ${restoredCount} live channel(s) from backup.`
              : 'All live channels from backup are already present.',
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to read backup file.',
      });
    }
  });

  // --- Smart Link Import, Bulk Import, Channel Sync & Duplicate Detection ---
  app.post('/api/admin/import/smart-link', requireAdmin, (req, res) => {
    const { url, title } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'URL is required.' });
    }
    const check = validateSafeExternalUrl(url.trim());
    if (!check.valid || !check.url) {
      return res.status(400).json({ error: check.reason || 'Invalid URL.' });
    }

    const host = check.url.hostname.toLowerCase();
    const pathname = check.url.pathname.toLowerCase();
    const store = loadStore();
    const duplicateContent = store.content.find(
      (c) =>
        (title && c.title.toLowerCase() === String(title).trim().toLowerCase()) ||
        c.source?.url === url.trim() ||
        c.teaserSource?.url === url.trim()
    );

    // Compliance & DRM enforcement: never treat YouTube/Instagram/TV web pages as downloadable direct video files
    if (host.includes('youtube.com') || host.includes('youtu.be')) {
      let videoId = '';
      if (host.includes('youtu.be')) {
        videoId = check.url.pathname.slice(1);
      } else {
        videoId = check.url.searchParams.get('v') || '';
      }
      const embedUrl = videoId ? `https://www.youtube-nocookie.com/embed/${videoId}` : '';
      return res.json({
        mode: 'embed',
        provider: 'YouTube Official Embed',
        embedUrl,
        warning:
          'YouTube links cannot be downloaded as direct files. Dastaan M+ uses the permitted official embed player only.',
        duplicateDetected: Boolean(duplicateContent),
        duplicateTitle: duplicateContent?.title,
      });
    }

    if (host.includes('instagram.com')) {
      return res.status(400).json({
        error:
          'Instagram links cannot be scraped or imported as direct streams. Use an authorized direct HLS/MP4 or Cloudflare Stream asset.',
      });
    }

    const isHls = pathname.endsWith('.m3u8');
    const isMp4 = pathname.endsWith('.mp4') || pathname.endsWith('.webm');

    return res.json({
      mode: isHls ? 'hls' : isMp4 ? 'mp4' : 'hls',
      provider: isHls ? 'Direct Adaptive HLS (.m3u8)' : isMp4 ? 'Direct Video (.mp4/.webm)' : 'Authorized Stream URL',
      streamUrl: check.url.toString(),
      duplicateDetected: Boolean(duplicateContent),
      duplicateTitle: duplicateContent?.title,
    });
  });

  app.post('/api/admin/import/bulk', requireAdmin, async (req: AuthedRequest, res) => {
    const { items, enqueueCloudflareTransfer, approveImmediately } = req.body || {};
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      return res.status(400).json({ error: 'Provide an array of 1 to 200 items.' });
    }
    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Bulk import aborted: ${err.message}`
            : 'Bulk import aborted because verified pre-sync backup failed.',
      });
    }
    const store = loadStore();
    const now = new Date().toISOString();
    const batchId = `bulk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const validStatuses: ReleaseStatus[] = [
      'on_air',
      'finished',
      'upcoming',
      'coming_soon',
      'releasing_today',
      'released',
      'delayed',
    ];

    let importedContentCount = 0;
    let importedEpisodeCount = 0;
    let queuedJobsCount = 0;
    let skippedDuplicates = 0;
    let skippedInvalid = 0;
    let heldPendingForMissingSource = 0;

    const createEpisodeFromRaw = (
      rawEp: Record<string, unknown>,
      parentDrama: MediaContent,
      fallbackEpNum: number
    ) => {
      const epTitle = typeof rawEp.title === 'string' ? rawEp.title.trim() : '';
      const epSourceRef =
        typeof rawEp.sourceReference === 'string' && rawEp.sourceReference.trim()
          ? rawEp.sourceReference.trim().slice(0, 1000)
          : parentDrama.sourceReference;

      if (!epTitle) {
        skippedInvalid += 1;
        return;
      }

      const seasonNum = Math.max(1, Number(rawEp.seasonNumber || 1));
      const episodeNum = Math.max(1, Number(rawEp.episodeNumber || fallbackEpNum));
      const extractedSource = normalizeImportedMediaSource(rawEp);
      const dupEp = store.episodes.some(
        (ep) =>
          ep.contentId === parentDrama.id &&
          ((ep.seasonNumber === seasonNum && ep.episodeNumber === episodeNum) ||
            ep.title.trim().toLowerCase() === epTitle.toLowerCase())
      );
      if (dupEp) {
        skippedDuplicates += 1;
        return;
      }

      const explicitEpStatus: ReleaseStatus = validStatuses.includes(
        rawEp.releaseStatus as ReleaseStatus
      )
        ? (rawEp.releaseStatus as ReleaseStatus)
        : extractedSource
          ? 'released'
          : 'coming_soon';
      const relDateConf = Boolean(rawEp.releaseDateConfirmed && rawEp.releaseDate);
      const computedEpStatus = computeAutomaticReleaseStatus(
        explicitEpStatus,
        typeof rawEp.releaseDate === 'string' ? rawEp.releaseDate : undefined,
        relDateConf
      );

      const shouldTransferCf =
        Boolean(enqueueCloudflareTransfer) &&
        extractedSource &&
        (extractedSource.kind === 'hls' || extractedSource.kind === 'mp4') &&
        Boolean(extractedSource.url) &&
        !isYouTubeUrl(extractedSource.url);

      const canApproveNow =
        Boolean(approveImmediately) &&
        !shouldTransferCf &&
        (computedEpStatus !== 'released' || hasPlayableVideoSource(extractedSource));

      if (Boolean(approveImmediately) && !canApproveNow && !shouldTransferCf) {
        heldPendingForMissingSource += 1;
      }

      const epId = `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const epRecord: Episode = {
        id: epId,
        contentId: parentDrama.id,
        seasonNumber: seasonNum,
        episodeNumber: episodeNum,
        episodeNumberConfirmed: rawEp.episodeNumberConfirmed !== false,
        title: epTitle.slice(0, 200),
        titleConfirmed: rawEp.titleConfirmed !== false,
        description: typeof rawEp.description === 'string' ? rawEp.description.slice(0, 2000) : '',
        thumbnailUrl: sanitizeMediaUrl(rawEp.thumbnailUrl),
        durationMinutes:
          typeof rawEp.durationMinutes === 'number' && rawEp.durationMinutes > 0
            ? rawEp.durationMinutes
            : undefined,
        durationConfirmed: Boolean(
          typeof rawEp.durationMinutes === 'number' && rawEp.durationMinutes > 0
        ),
        releaseDate: relDateConf ? String(rawEp.releaseDate).slice(0, 20) : undefined,
        releaseDateConfirmed: relDateConf,
        releaseStatus: computedEpStatus,
        source: extractedSource || {
          kind: 'none',
          url: '',
          availableQualities: [],
          subtitles: [],
          audioTracks: [],
        },
        verificationStatus: canApproveNow ? 'approved' : 'pending_verification',
        isPublished: canApproveNow,
        sourceReference: epSourceRef,
        viewCount: 0,
        updatedAt: now,
      };
      store.episodes.push(epRecord);
      importedEpisodeCount += 1;

      if (shouldTransferCf && extractedSource?.url) {
        store.uploadJobs.unshift({
          id: `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          batchId,
          mode: 'bulk_import',
          title: `${parentDrama.title} · S${seasonNum}E${episodeNum} — ${epRecord.title}`,
          contentId: parentDrama.id,
          dramaTitle: parentDrama.title,
          episodeId: epId,
          seasonNumber: seasonNum,
          episodeNumber: episodeNum,
          sourceUrl: extractedSource.url,
          thumbnailUrl: epRecord.thumbnailUrl,
          targetKind: 'cloudflare_stream',
          status: 'queued',
          progress: 0,
          attempts: 0,
          approveImmediately: Boolean(approveImmediately),
          createdAt: now,
          updatedAt: now,
        });
        queuedJobsCount += 1;
      }
    };

    for (const rawEntry of items) {
      if (!rawEntry || typeof rawEntry !== 'object') {
        skippedInvalid += 1;
        continue;
      }
      const raw = rawEntry as Record<string, unknown>;
      const cleanTitle = typeof raw.title === 'string' ? raw.title.trim() : '';
      const rawSourceRef = typeof raw.sourceReference === 'string' ? raw.sourceReference.trim() : '';

      // Top-level episode item support
      if (raw.type === 'episode') {
        if (!cleanTitle) {
          skippedInvalid += 1;
          continue;
        }
        const rawDramaName =
          typeof raw.dramaTitle === 'string'
            ? raw.dramaTitle.trim()
            : typeof raw.parentTitle === 'string'
              ? raw.parentTitle.trim()
              : '';
        let parentDrama =
          typeof raw.contentId === 'string' && raw.contentId
            ? store.content.find((c) => c.id === raw.contentId)
            : rawDramaName
              ? store.content.find(
                  (c) => c.type === 'drama' && c.title.toLowerCase() === rawDramaName.toLowerCase()
                )
              : undefined;

        if (!parentDrama && rawDramaName && rawSourceRef) {
          parentDrama = {
            id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
            type: 'drama',
            title: rawDramaName.slice(0, 200),
            titleConfirmed: true,
            description: '',
            channelOrStudio:
              typeof raw.channelOrStudio === 'string' ? raw.channelOrStudio.slice(0, 120) : '',
            genres: ['Drama'],
            cast: [],
            posterUrl: sanitizeMediaUrl(raw.posterUrl || raw.thumbnailUrl),
            backdropUrl: sanitizeMediaUrl(raw.backdropUrl || raw.thumbnailUrl),
            releaseStatus: 'finished',
            releaseDateConfirmed: false,
            audioLanguages: ['Urdu'],
            subtitleLanguages: [],
            verificationStatus: approveImmediately ? 'approved' : 'pending_verification',
            isPublished: Boolean(approveImmediately),
            sourceReference: rawSourceRef.slice(0, 1000),
            viewCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          store.content.unshift(parentDrama);
          importedContentCount += 1;
        }

        if (!parentDrama || !rawSourceRef) {
          skippedInvalid += 1;
          continue;
        }

        const existingEpCount = store.episodes.filter((e) => e.contentId === parentDrama!.id).length;
        createEpisodeFromRaw(raw, parentDrama, existingEpCount + 1);
        continue;
      }

      // Drama or Movie item
      if (!cleanTitle || !rawSourceRef) {
        skippedInvalid += 1;
        continue;
      }

      const itemType: 'drama' | 'movie' | 'ost' =
        raw.type === 'movie' ? 'movie' : raw.type === 'ost' ? 'ost' : 'drama';
      let contentItem = store.content.find(
        (c) => c.title.toLowerCase() === cleanTitle.toLowerCase() && c.type === itemType
      );

      if (contentItem) {
        if (itemType === 'drama' && Array.isArray(raw.episodes) && raw.episodes.length > 0) {
          raw.episodes.forEach((epItem, epIdx) => {
            if (epItem && typeof epItem === 'object') {
              createEpisodeFromRaw(epItem as Record<string, unknown>, contentItem!, epIdx + 1);
            }
          });
        } else {
          skippedDuplicates += 1;
        }
        continue;
      }

      const extractedSource = normalizeImportedMediaSource(raw);
      const explicitStatus: ReleaseStatus = validStatuses.includes(
        raw.releaseStatus as ReleaseStatus
      )
        ? (raw.releaseStatus as ReleaseStatus)
        : itemType === 'drama'
          ? 'finished'
          : extractedSource
            ? 'released'
            : 'coming_soon';
      const relDateConf = Boolean(raw.releaseDateConfirmed && raw.releaseDate);
      const computedStatus = computeAutomaticReleaseStatus(
        explicitStatus,
        typeof raw.releaseDate === 'string' ? raw.releaseDate : undefined,
        relDateConf
      );

      const shouldTransferCf =
        itemType === 'movie' &&
        Boolean(enqueueCloudflareTransfer) &&
        extractedSource &&
        (extractedSource.kind === 'hls' || extractedSource.kind === 'mp4') &&
        Boolean(extractedSource.url) &&
        !isYouTubeUrl(extractedSource.url);

      const canApproveMovie =
        itemType === 'movie' &&
        Boolean(approveImmediately) &&
        !shouldTransferCf &&
        (computedStatus !== 'released' || hasPlayableVideoSource(extractedSource));
      const canApproveDrama = itemType === 'drama' && Boolean(approveImmediately);
      const finalApproved = itemType === 'movie' ? canApproveMovie : canApproveDrama;

      if (itemType === 'movie' && Boolean(approveImmediately) && !canApproveMovie && !shouldTransferCf) {
        heldPendingForMissingSource += 1;
      }

      const newContentId = `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      contentItem = {
        id: newContentId,
        type: itemType,
        title: cleanTitle.slice(0, 200),
        titleConfirmed: raw.titleConfirmed !== false,
        description: typeof raw.description === 'string' ? raw.description.slice(0, 3000) : '',
        channelOrStudio:
          typeof raw.channelOrStudio === 'string' ? raw.channelOrStudio.slice(0, 120) : '',
        genres: Array.isArray(raw.genres)
          ? raw.genres.filter((g): g is string => typeof g === 'string').slice(0, 15)
          : [],
        cast: sanitizeCastMembers(raw.cast),
        director:
          typeof raw.director === 'string' && raw.director.trim()
            ? raw.director.trim().slice(0, 300)
            : undefined,
        producer:
          typeof raw.producer === 'string' && raw.producer.trim()
            ? raw.producer.trim().slice(0, 300)
            : undefined,
        posterUrl: sanitizeMediaUrl(raw.posterUrl),
        backdropUrl: sanitizeMediaUrl(raw.backdropUrl),
        releaseStatus: computedStatus,
        releaseDateConfirmed: relDateConf,
        releaseDate: relDateConf ? String(raw.releaseDate).slice(0, 20) : undefined,
        audioLanguages: Array.isArray(raw.audioLanguages)
          ? raw.audioLanguages.filter((l): l is string => typeof l === 'string')
          : [],
        subtitleLanguages: Array.isArray(raw.subtitleLanguages)
          ? raw.subtitleLanguages.filter((l): l is string => typeof l === 'string')
          : [],
        source: extractedSource,
        verificationStatus: finalApproved ? 'approved' : 'pending_verification',
        isPublished: finalApproved,
        sourceReference: rawSourceRef.slice(0, 1000),
        viewCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      store.content.unshift(contentItem);
      importedContentCount += 1;

      if (shouldTransferCf && extractedSource?.url) {
        store.uploadJobs.unshift({
          id: `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          batchId,
          mode: 'bulk_import',
          title: contentItem.title,
          contentId: contentItem.id,
          sourceUrl: extractedSource.url,
          thumbnailUrl: contentItem.posterUrl,
          targetKind: 'cloudflare_stream',
          status: 'queued',
          progress: 0,
          attempts: 0,
          approveImmediately: Boolean(approveImmediately),
          createdAt: now,
          updatedAt: now,
        });
        queuedJobsCount += 1;
      }

      if (itemType === 'drama' && Array.isArray(raw.episodes) && raw.episodes.length > 0) {
        raw.episodes.forEach((epItem, epIdx) => {
          if (epItem && typeof epItem === 'object') {
            createEpisodeFromRaw(epItem as Record<string, unknown>, contentItem!, epIdx + 1);
          }
        });
      }
    }

    const totalImported = importedContentCount + importedEpisodeCount;
    addAuditLog(
      store,
      req.adminSession!.email,
      'bulk_import',
      'system',
      batchId,
      `Imported ${totalImported} items`,
      `Bulk import: +${importedContentCount} titles, +${importedEpisodeCount} episodes, ${queuedJobsCount} Cloudflare transfers queued, ${skippedDuplicates} duplicates, ${skippedInvalid} invalid.`
    );
    saveStore(store);

    if (queuedJobsCount > 0) {
      triggerUploadQueueWorker();
    }

    res.json({
      ok: true,
      batchId,
      importedCount: totalImported,
      importedContentCount,
      importedEpisodeCount,
      queuedJobsCount,
      skippedDuplicates,
      skippedInvalid,
      heldPendingForMissingSource,
    });
  });

  app.post('/api/admin/import/channel-sync', requireAdmin, async (req: AuthedRequest, res) => {
    const { feedUrl } = req.body || {};
    if (typeof feedUrl !== 'string' || !feedUrl.trim()) {
      return res.status(400).json({ error: 'Authorized JSON feed URL is required.' });
    }
    const check = validateSafeExternalUrl(feedUrl.trim());
    if (!check.valid || !check.url) {
      return res.status(400).json({ error: check.reason || 'Invalid feed URL.' });
    }
    try {
      const resp = await fetch(check.url.toString(), { signal: AbortSignal.timeout(8000) });
      if (!resp.ok) {
        return res.status(502).json({ error: `Feed returned HTTP ${resp.status}.` });
      }
      const data = (await resp.json()) as { items?: unknown[] };
      if (!Array.isArray(data.items)) {
        return res.status(400).json({ error: 'Feed must return a JSON object with an "items" array.' });
      }
      return res.json({ ok: true, count: data.items.length, preview: data.items.slice(0, 10) });
    } catch {
      return res.status(502).json({ error: 'Failed to reach authorized channel metadata feed.' });
    }
  });

  function annotatePlaylistDuplicates(
    items: DiscoveredPlaylistItem[],
    targetContentId?: string
  ) {
    const store = loadStore();
    const candidateEpisodes = targetContentId
      ? store.episodes.filter((e) => e.contentId === targetContentId)
      : store.episodes;
    const existingUrls = new Set(
      candidateEpisodes.map((e) => (e.source?.url || '').trim().toLowerCase()).filter(Boolean)
    );
    return items.map((item) => {
      const candidatePlayUrl = (item.directMediaUrl || item.embedUrl || '').trim().toLowerCase();
      const dupByUrl = Boolean(candidatePlayUrl && existingUrls.has(candidatePlayUrl));
      const dupByVideoId = Boolean(
        item.videoId &&
          candidateEpisodes.some((e) => (e.source?.url || '').includes(item.videoId))
      );
      const dupByScopedTitle = Boolean(
        targetContentId &&
          candidateEpisodes.some(
            (e) => e.title.trim().toLowerCase() === item.title.trim().toLowerCase()
          )
      );
      return {
        ...item,
        alreadyExists: dupByUrl || dupByVideoId || dupByScopedTitle,
      };
    });
  }

  // --- Official Playlist/Channel Importer, Async Paginated Fetch, Auto Sync & Verified Metadata Lookup ---
  app.post('/api/admin/import/channel-playlists', requireAdmin, async (req, res) => {
    const { url } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'YouTube channel or playlist URL is required.' });
    }
    const result = await discoverChannelDramaPlaylists(url.trim());
    const hasAny =
      result.dramaPlaylists.length > 0 ||
      result.moviePlaylists.length > 0 ||
      result.ostPlaylists.length > 0 ||
      result.promoPlaylists.length > 0;
    if (!result.ok && !hasAny) {
      return res.status(400).json({
        error:
          result.error ||
          'No complete drama, movie, OST, or promo playlists found on that channel (Shorts/clip playlists excluded).',
        excludedCount: result.excludedCount,
      });
    }
    return res.json(result);
  });

  app.post('/api/admin/import/youtube-playlist', requireAdmin, async (req, res) => {
    const { url, targetContentId } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({
        error: 'Playlist URL is required (YouTube playlist/channel, M3U playlist, or JSON episode feed).',
      });
    }
    const result = await fetchAuthorizedPlaylistUrl(url.trim());
    if (!result.ok) {
      return res.status(400).json({
        error: result.error || 'Failed to inspect playlist.',
        isChannelDirectory: result.isChannelDirectory,
        dramaPlaylists: result.dramaPlaylists,
        moviePlaylists: result.moviePlaylists,
        ostPlaylists: result.ostPlaylists,
        promoPlaylists: result.promoPlaylists,
        excludedPlaylistsCount: result.excludedPlaylistsCount,
      });
    }
    const enriched = annotatePlaylistDuplicates(
      result.items,
      typeof targetContentId === 'string' && targetContentId ? targetContentId : undefined
    );
    return res.json({
      ...result,
      retrievedCount: enriched.length,
      items: enriched,
    });
  });

  app.post('/api/admin/import/playlist-fetch/start', requireAdmin, (req, res) => {
    const { url } = req.body || {};
    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({
        error: 'Playlist URL is required (YouTube playlist/channel, M3U playlist, or JSON episode feed).',
      });
    }
    const check = validateSafeExternalUrl(url.trim());
    if (!check.valid) {
      return res.status(400).json({ error: check.reason || 'Invalid playlist URL.' });
    }
    const job = startPlaylistFetchJob(url.trim());
    return res.json({ ok: true, job });
  });

  app.get('/api/admin/import/playlist-fetch/:jobId', requireAdmin, (req, res) => {
    const job = getPlaylistFetchJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Playlist fetch session not found.' });
    }
    const targetContentId =
      typeof req.query.targetContentId === 'string' && req.query.targetContentId
        ? req.query.targetContentId
        : undefined;
    const enrichedItems = annotatePlaylistDuplicates(job.items, targetContentId);
    return res.json({
      ok: true,
      job: {
        ...job,
        items: enrichedItems,
      },
    });
  });

  app.post('/api/admin/import/playlist-fetch/:jobId/retry', requireAdmin, (req, res) => {
    const job = retryPlaylistFetchJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Playlist fetch session not found.' });
    }
    return res.json({ ok: true, job });
  });

  app.post('/api/admin/import/playlist-approve', requireAdmin, async (req: AuthedRequest, res) => {
    const {
      contentId,
      newDramaTitle,
      newDramaPosterUrl,
      linkedPlaylistUrl,
      seasonNumber,
      importKind,
      items,
      approveImmediately,
      transferToCloudflare,
    } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Select at least one playlist item to import.' });
    }

    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Playlist import aborted: ${err.message}`
            : 'Playlist import aborted because verified pre-sync backup failed.',
      });
    }

    const store = loadStore();
    const now = new Date().toISOString();
    const batchId = `pl_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const targetImportKind: 'drama' | 'movie' | 'ost' =
      importKind === 'movie' ? 'movie' : importKind === 'ost' ? 'ost' : 'drama';

    // B. Full-Length Movie Playlist Import Branch -> creates standalone type: 'movie' entries cleanly
    if (targetImportKind === 'movie') {
      let importedCount = 0;
      let skippedDuplicates = 0;
      let excludedShorts = 0;
      const failedItems: { index: number; videoId?: string; title: string; error: string }[] = [];
      const importedIds: { index: number; videoId?: string; episodeId: string }[] = [];
      const duplicateIds: { index: number; videoId?: string }[] = [];

      for (let idx = 0; idx < items.length; idx++) {
        const raw = items[idx];
        const rawTitle =
          raw && typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim().slice(0, 200)
            : `Movie ${idx + 1}`;
        const rawPlayUrl = raw?.directMediaUrl || raw?.embedUrl || '';
        const vidId = typeof raw?.videoId === 'string' ? raw.videoId.trim() : '';

        if (
          isShortOrNonEpisodeVideo({
            title: rawTitle,
            description: typeof raw?.description === 'string' ? raw.description : '',
            url: typeof raw?.watchUrl === 'string' ? raw.watchUrl : rawPlayUrl,
            durationSeconds:
              typeof raw?.durationSeconds === 'number' ? raw.durationSeconds : undefined,
            playlistMode: 'movie',
          })
        ) {
          excludedShorts += 1;
          continue;
        }

        if (!raw || typeof raw.title !== 'string' || !raw.title.trim() || !rawPlayUrl) {
          failedItems.push({
            index: idx,
            videoId: vidId || undefined,
            title: rawTitle,
            error: 'Missing movie title or media playback URL.',
          });
          continue;
        }

        const cleanPlayUrl = sanitizeMediaUrl(rawPlayUrl);
        const safeExt = cleanPlayUrl ? validateSafeExternalUrl(cleanPlayUrl) : { valid: false };
        if (!cleanPlayUrl || (!cleanPlayUrl.startsWith('/') && !safeExt.valid)) {
          failedItems.push({
            index: idx,
            videoId: vidId || undefined,
            title: rawTitle,
            error: 'Invalid or unsafe movie playback URL.',
          });
          continue;
        }

        const movieTitle = rawTitle
          .replace(/\s*\|\s*(?:Full Movie|Full Telefilm|Telefilm|HD).*$/i, '')
          .trim()
          .slice(0, 200);

        const isDup = store.content.some(
          (c) =>
            c.type === 'movie' &&
            ((vidId && c.source?.url?.includes(vidId)) ||
              c.source?.url === cleanPlayUrl ||
              c.title.trim().toLowerCase() === movieTitle.toLowerCase())
        );
        if (isDup) {
          skippedDuplicates += 1;
          duplicateIds.push({ index: idx, videoId: vidId || undefined });
          continue;
        }

        const isYt = isYouTubeUrl(cleanPlayUrl);
        const sourceKind: MediaSourceConfig['kind'] = isYt
          ? 'embed'
          : raw.sourceKindHint === 'mp4'
            ? 'mp4'
            : raw.sourceKindHint === 'hls' || cleanPlayUrl.toLowerCase().includes('.m3u8')
              ? 'hls'
              : raw.sourceKindHint === 'embed'
                ? 'embed'
                : 'mp4';

        const moviePoster = sanitizeMediaUrl(
          cleanYouTubeThumbnailUrl(raw.thumbnailUrl || newDramaPosterUrl || '', vidId)
        );

        const movieId = `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
        const movieItem: MediaContent = {
          id: movieId,
          type: 'movie',
          title: movieTitle || rawTitle,
          titleConfirmed: true,
          description: typeof raw.description === 'string' ? raw.description.slice(0, 3000) : '',
          channelOrStudio:
            typeof raw.channelTitle === 'string' ? raw.channelTitle.slice(0, 120) : '',
          genres: ['Movie'],
          cast: [],
          posterUrl: moviePoster,
          backdropUrl: moviePoster,
          releaseStatus: 'released',
          releaseDate:
            typeof raw.publishedAt === 'string' && raw.publishedAt
              ? raw.publishedAt.slice(0, 10)
              : undefined,
          releaseDateConfirmed: Boolean(raw.publishedAt),
          durationMinutes:
            typeof raw.durationSeconds === 'number' && raw.durationSeconds > 60
              ? Math.round(raw.durationSeconds / 60)
              : undefined,
          durationConfirmed: Boolean(
            typeof raw.durationSeconds === 'number' && raw.durationSeconds > 60
          ),
          audioLanguages: ['Urdu'],
          subtitleLanguages: [],
          source: {
            kind: sourceKind,
            url: cleanPlayUrl,
            availableQualities: ['auto'],
            subtitles: [],
            audioTracks: [],
          },
          linkedPlaylistUrl:
            typeof linkedPlaylistUrl === 'string' && linkedPlaylistUrl.trim()
              ? sanitizeMediaUrl(linkedPlaylistUrl.trim())
              : undefined,
          lastSyncedAt: now,
          verificationStatus: approveImmediately ? 'approved' : 'pending_verification',
          isPublished: Boolean(approveImmediately),
          sourceReference:
            typeof raw.watchUrl === 'string' && raw.watchUrl ? raw.watchUrl : cleanPlayUrl,
          viewCount: 0,
          createdAt: now,
          updatedAt: now,
        };

        await persistContentAssets(movieItem);
        store.content.unshift(movieItem);
        importedCount += 1;
        importedIds.push({ index: idx, videoId: vidId || undefined, episodeId: movieId });
      }

      addAuditLog(
        store,
        req.adminSession!.email,
        'movie_playlist_import',
        'content',
        batchId,
        typeof newDramaTitle === 'string' && newDramaTitle.trim()
          ? newDramaTitle.trim()
          : 'Movie Playlist',
        `Imported ${importedCount} full-length movie(s) (${skippedDuplicates} duplicates skipped, ${excludedShorts} short clips excluded).`
      );
      saveStore(store);

      return res.json({
        ok: true,
        batchId,
        importKind: 'movie',
        dramaTitle:
          typeof newDramaTitle === 'string' && newDramaTitle.trim()
            ? newDramaTitle.trim()
            : 'Movie Playlist',
        importedCount,
        skippedDuplicates,
        excludedShorts,
        queuedJobsCount: 0,
        skippedCloudflareForEmbedCount: 0,
        failedItems,
        importedIds,
        duplicateIds,
      });
    }

    // A. Drama OR OST Playlist Items Import Branch
    let targetDrama =
      typeof contentId === 'string' && contentId
        ? store.content.find((c) => c.id === contentId)
        : undefined;

    if (!targetDrama && typeof newDramaTitle === 'string' && newDramaTitle.trim()) {
      const existingByTitle = store.content.find(
        (c) =>
          c.type === targetImportKind &&
          c.title.trim().toLowerCase() === newDramaTitle.trim().toLowerCase()
      );
      if (existingByTitle) {
        targetDrama = existingByTitle;
      } else {
        const firstThumb = sanitizeMediaUrl(
          cleanYouTubeThumbnailUrl(newDramaPosterUrl || items[0]?.thumbnailUrl || '', items[0]?.videoId)
        );
        const firstPlayUrl = sanitizeMediaUrl(items[0]?.directMediaUrl || items[0]?.embedUrl || '');
        targetDrama = {
          id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          type: targetImportKind,
          title: newDramaTitle.trim().slice(0, 200),
          titleConfirmed: true,
          description:
            targetImportKind === 'ost'
              ? `Official OST Playlist${items[0]?.channelTitle ? ` · ${items[0].channelTitle}` : ''}`
              : '',
          channelOrStudio: typeof items[0]?.channelTitle === 'string' ? items[0].channelTitle : '',
          genres: targetImportKind === 'ost' ? ['OST', 'Soundtrack'] : ['Drama'],
          cast: [],
          posterUrl: firstThumb,
          backdropUrl: firstThumb,
          releaseStatus: targetImportKind === 'drama' ? 'finished' : 'released',
          releaseDateConfirmed: false,
          audioLanguages: ['Urdu'],
          subtitleLanguages: [],
          ...(targetImportKind === 'ost' && firstPlayUrl
            ? {
                source: {
                  kind: 'embed',
                  url: firstPlayUrl,
                  availableQualities: ['auto'],
                  subtitles: [],
                  audioTracks: [],
                },
              }
            : {}),
          linkedPlaylistUrl:
            typeof linkedPlaylistUrl === 'string' ? sanitizeMediaUrl(linkedPlaylistUrl) : undefined,
          lastSyncedAt: now,
          verificationStatus: approveImmediately ? 'approved' : 'pending_verification',
          isPublished: Boolean(approveImmediately),
          sourceReference:
            typeof linkedPlaylistUrl === 'string' && linkedPlaylistUrl
              ? linkedPlaylistUrl.trim()
              : 'Authorized Episode Playlist',
          viewCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        await persistContentAssets(targetDrama);
        store.content.unshift(targetDrama);
      }
    }

    if (!targetDrama) {
      return res.status(400).json({ error: 'Select an existing title or enter a new title.' });
    }

    if (typeof linkedPlaylistUrl === 'string' && linkedPlaylistUrl.trim()) {
      targetDrama.linkedPlaylistUrl = sanitizeMediaUrl(linkedPlaylistUrl.trim());
      targetDrama.lastSyncedAt = now;
      targetDrama.updatedAt = now;
    }
    await persistContentAssets(targetDrama);

    let importedCount = 0;
    let skippedDuplicates = 0;
    let excludedShorts = 0;
    let queuedJobsCount = 0;
    let skippedCloudflareForEmbedCount = 0;
    const failedItems: { index: number; videoId?: string; title: string; error: string }[] = [];
    const importedIds: { index: number; videoId?: string; episodeId: string }[] = [];
    const duplicateIds: { index: number; videoId?: string }[] = [];

    const baseSeason = Math.max(1, Number(seasonNumber || 1));
    const orderedItems = [...items].sort((a, b) => {
      const pa = typeof a?.playlistPosition === 'number' ? a.playlistPosition : 0;
      const pb = typeof b?.playlistPosition === 'number' ? b.playlistPosition : 0;
      return pa - pb;
    });

    for (let idx = 0; idx < orderedItems.length; idx++) {
      const raw = orderedItems[idx];
      const itemTitle =
        raw && typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 200)
          : `Episode ${idx + 1}`;
      const rawPlayUrl = raw?.directMediaUrl || raw?.embedUrl || '';
      const vidId = typeof raw?.videoId === 'string' ? raw.videoId.trim() : '';

      if (
        isShortOrNonEpisodeVideo({
          title: itemTitle,
          description: typeof raw?.description === 'string' ? raw.description : '',
          url: typeof raw?.watchUrl === 'string' ? raw.watchUrl : rawPlayUrl,
          durationSeconds:
            typeof raw?.durationSeconds === 'number' ? raw.durationSeconds : undefined,
          playlistMode: targetImportKind,
        })
      ) {
        excludedShorts += 1;
        continue;
      }

      if (!raw || typeof raw.title !== 'string' || !raw.title.trim() || !rawPlayUrl) {
        failedItems.push({
          index: idx,
          videoId: vidId || undefined,
          title: itemTitle,
          error: 'Missing episode title or media playback URL.',
        });
        continue;
      }

      const cleanPlayUrl = sanitizeMediaUrl(rawPlayUrl);
      const safeExt = cleanPlayUrl ? validateSafeExternalUrl(cleanPlayUrl) : { valid: false };
      if (!cleanPlayUrl || (!cleanPlayUrl.startsWith('/') && !safeExt.valid)) {
        failedItems.push({
          index: idx,
          videoId: vidId || undefined,
          title: itemTitle,
          error: 'Invalid or unsafe episode playback URL.',
        });
        continue;
      }

      const epNum =
        typeof raw.episodeNumber === 'number' && raw.episodeNumber > 0
          ? raw.episodeNumber
          : typeof raw.parsedEpisodeNumber === 'number' && raw.parsedEpisodeNumber > 0
            ? raw.parsedEpisodeNumber
            : typeof raw.playlistPosition === 'number' && raw.playlistPosition > 0
              ? raw.playlistPosition
              : idx + 1;
      const epSeason =
        typeof raw.seasonNumber === 'number' && raw.seasonNumber > 0
          ? raw.seasonNumber
          : typeof raw.parsedSeasonNumber === 'number' && raw.parsedSeasonNumber > 0
            ? raw.parsedSeasonNumber
            : baseSeason;

      const isDup = store.episodes.some(
        (ep) =>
          ep.contentId === targetDrama!.id &&
          ((vidId && ep.source?.url?.includes(vidId)) ||
            ep.source?.url === cleanPlayUrl ||
            ep.title.trim().toLowerCase() === itemTitle.toLowerCase())
      );
      if (isDup) {
        skippedDuplicates += 1;
        duplicateIds.push({ index: idx, videoId: vidId || undefined });
        continue;
      }

      const isYt = isYouTubeUrl(cleanPlayUrl);
      const sourceKind: MediaSourceConfig['kind'] = isYt
        ? 'embed'
        : raw.sourceKindHint === 'mp4'
          ? 'mp4'
          : raw.sourceKindHint === 'hls' || cleanPlayUrl.toLowerCase().includes('.m3u8')
            ? 'hls'
            : raw.sourceKindHint === 'embed'
              ? 'embed'
              : 'mp4';

      const shouldTransferCf =
        Boolean(transferToCloudflare) && !isYt && (sourceKind === 'hls' || sourceKind === 'mp4');
      if (Boolean(transferToCloudflare) && isYt) {
        skippedCloudflareForEmbedCount += 1;
      }

      const epId = `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
      const ep: Episode = {
        id: epId,
        contentId: targetDrama.id,
        seasonNumber: epSeason,
        episodeNumber: epNum,
        episodeNumberConfirmed: Boolean(raw.episodeNumberConfirmed || raw.episodeNumber > 0),
        title: itemTitle,
        titleConfirmed: true,
        description: typeof raw.description === 'string' ? raw.description.slice(0, 2000) : '',
        thumbnailUrl: sanitizeMediaUrl(cleanYouTubeThumbnailUrl(raw.thumbnailUrl || '', vidId)),
        releaseDate:
          typeof raw.publishedAt === 'string' && raw.publishedAt
            ? raw.publishedAt.slice(0, 10)
            : undefined,
        releaseDateConfirmed: Boolean(raw.publishedAt),
        releaseStatus: 'released',
        source: {
          kind: sourceKind,
          url: cleanPlayUrl,
          availableQualities: ['auto'],
          subtitles: [],
          audioTracks: [],
        },
        verificationStatus:
          !shouldTransferCf && approveImmediately ? 'approved' : 'pending_verification',
        isPublished: !shouldTransferCf && Boolean(approveImmediately),
        sourceReference:
          typeof raw.watchUrl === 'string' && raw.watchUrl ? raw.watchUrl : cleanPlayUrl,
        viewCount: 0,
        updatedAt: now,
      };
      await persistEpisodeThumbnail(ep);
      store.episodes.push(ep);
      importedCount += 1;
      importedIds.push({ index: idx, videoId: vidId || undefined, episodeId: epId });

      if (shouldTransferCf) {
        store.uploadJobs.unshift({
          id: `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          batchId,
          mode: 'playlist_url',
          title: `${targetDrama.title} · S${epSeason}E${epNum} — ${ep.title}`,
          contentId: targetDrama.id,
          dramaTitle: targetDrama.title,
          episodeId: epId,
          seasonNumber: epSeason,
          episodeNumber: epNum,
          sourceUrl: cleanPlayUrl,
          thumbnailUrl: ep.thumbnailUrl,
          targetKind: 'cloudflare_stream',
          status: 'queued',
          progress: 0,
          attempts: 0,
          approveImmediately: Boolean(approveImmediately),
          createdAt: now,
          updatedAt: now,
        });
        queuedJobsCount += 1;
      }
    }

    addAuditLog(
      store,
      req.adminSession!.email,
      'playlist_import',
      'content',
      targetDrama.id,
      targetDrama.title,
      `Imported ${importedCount} playlist episodes (${skippedDuplicates} duplicates skipped, ${excludedShorts} shorts excluded, ${failedItems.length} failed, ${queuedJobsCount} queued for Cloudflare).`
    );
    saveStore(store);

    if (queuedJobsCount > 0) {
      triggerUploadQueueWorker();
    }

    res.json({
      ok: true,
      batchId,
      importKind: 'drama',
      contentId: targetDrama.id,
      dramaTitle: targetDrama.title,
      importedCount,
      skippedDuplicates,
      excludedShorts,
      queuedJobsCount,
      skippedCloudflareForEmbedCount,
      failedItems,
      importedIds,
      duplicateIds,
    });
  });

  app.post('/api/admin/dramas/:id/auto-sync', requireAdmin, async (req: AuthedRequest, res) => {
    const initialCheck = loadStore();
    const dramaPre = initialCheck.content.find((c) => c.id === req.params.id && c.type === 'drama');
    if (!dramaPre) return res.status(404).json({ error: 'Drama not found.' });
    const playlistUrl =
      (typeof req.body?.playlistUrl === 'string' && req.body.playlistUrl.trim()) ||
      dramaPre.linkedPlaylistUrl;
    if (!playlistUrl) {
      return res.status(400).json({ error: 'No official playlist or channel URL linked to this drama.' });
    }

    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Auto sync aborted: ${err.message}`
            : 'Auto sync aborted because verified pre-sync backup failed.',
      });
    }

    const result = await fetchAuthorizedPlaylistUrl(playlistUrl);
    if (!result.ok) {
      return res.status(502).json({ error: result.error || 'Auto sync failed.' });
    }

    const cleanItems = result.items.filter(
      (item) =>
        !isShortOrNonEpisodeVideo({
          title: item.title,
          description: item.description,
          url: item.watchUrl,
          durationSeconds: item.durationSeconds,
          playlistMode: 'drama',
        })
    );

    const now = new Date().toISOString();
    let bestScheduleMeta: { airStatus?: MediaContent['releaseStatus']; broadcastSchedule?: string } | undefined;
    if (req.body?.refreshMetadata !== false) {
      try {
        const metaLookup = await lookupVerifiedDramaMetadata(dramaPre.title, 'tv', {
          year: dramaPre.releaseYear,
          channel: dramaPre.channelOrStudio,
        });
        bestScheduleMeta = metaLookup.results[0];
      } catch {
        // non-fatal metadata schedule check
      }
    }

    const dramaClone: MediaContent = structuredClone(dramaPre);
    await persistContentAssets(dramaClone);

    const preparedThumbs = new Map<string, string>();
    for (const item of cleanItems) {
      const thumbHolder = {
        thumbnailUrl: sanitizeMediaUrl(item.thumbnailUrl),
        source: { url: item.directMediaUrl || item.embedUrl },
      };
      await persistEpisodeThumbnail(thumbHolder);
      if (thumbHolder.thumbnailUrl) {
        preparedThumbs.set(item.videoId || item.watchUrl || item.title, thumbHolder.thumbnailUrl);
      }
    }

    const syncOutcome = await withStoreLock(() => {
      const store = loadStore();
      const drama = store.content.find((c) => c.id === req.params.id && c.type === 'drama');
      if (!drama) return null;

      drama.linkedPlaylistUrl = sanitizeMediaUrl(playlistUrl);
      drama.lastSyncedAt = now;
      drama.updatedAt = now;
      if (dramaClone.posterUrl) drama.posterUrl = dramaClone.posterUrl;
      if (dramaClone.posterOriginalUrl) drama.posterOriginalUrl = dramaClone.posterOriginalUrl;
      if (dramaClone.backdropUrl) drama.backdropUrl = dramaClone.backdropUrl;
      if (dramaClone.backdropOriginalUrl) drama.backdropOriginalUrl = dramaClone.backdropOriginalUrl;
      if (dramaClone.cast) drama.cast = dramaClone.cast;

      if (req.body?.refreshMetadata !== false) {
        const epDates = store.episodes
          .filter((e) => e.contentId === drama.id && e.releaseDate)
          .map((e) => e.releaseDate!);
        if (!drama.statusLockedByAdmin) {
          drama.releaseStatus = inferDramaReleaseStatus({
            currentStatus: drama.releaseStatus,
            statusLockedByAdmin: drama.statusLockedByAdmin,
            metaAirStatus: bestScheduleMeta?.airStatus,
            releaseDate: drama.releaseDate,
            releaseDateConfirmed: drama.releaseDateConfirmed,
            episodeDates: epDates,
          });
        }
        if (drama.releaseStatus === 'on_air') {
          if (!drama.broadcastSchedule && bestScheduleMeta?.broadcastSchedule) {
            drama.broadcastSchedule = bestScheduleMeta.broadcastSchedule.slice(0, 120);
          }
        } else {
          drama.broadcastSchedule = undefined;
        }
      }

      let syncedNewCount = 0;
      let updatedMetadataCount = 0;
      let skippedCount = 0;
      const existingEps = store.episodes.filter((e) => e.contentId === drama.id);
      let maxEpNum = existingEps.reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0);

      for (const item of cleanItems) {
        const playUrl = item.directMediaUrl || item.embedUrl;
        const playKind: MediaSourceConfig['kind'] =
          item.sourceKindHint === 'mp4'
            ? 'mp4'
            : item.sourceKindHint === 'hls'
              ? 'hls'
              : 'embed';
        const thumbUrl =
          preparedThumbs.get(item.videoId || item.watchUrl || item.title) ||
          sanitizeMediaUrl(item.thumbnailUrl);
        const existing = existingEps.find(
          (ep) =>
            (item.videoId && ep.source?.url?.includes(item.videoId)) ||
            ep.source?.url === playUrl ||
            ep.title.trim().toLowerCase() === item.title.trim().toLowerCase()
        );
        if (existing) {
          let changed = false;
          if (!existing.thumbnailUrl && thumbUrl) {
            existing.thumbnailUrl = thumbUrl;
            changed = true;
          }
          if (!existing.description && item.description) {
            existing.description = item.description.slice(0, 2000);
            changed = true;
          }
          if (changed) {
            existing.updatedAt = now;
            updatedMetadataCount += 1;
          } else {
            skippedCount += 1;
          }
          continue;
        }

        maxEpNum += 1;
        const newEp: Episode = {
          id: `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
          contentId: drama.id,
          seasonNumber: item.parsedSeasonNumber || 1,
          episodeNumber: item.parsedEpisodeNumber || item.playlistPosition || maxEpNum,
          episodeNumberConfirmed: item.episodeNumberConfirmed,
          title: item.title.slice(0, 200),
          titleConfirmed: true,
          description: item.description.slice(0, 2000),
          thumbnailUrl: thumbUrl,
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
          verificationStatus: drama.verificationStatus === 'approved' ? 'approved' : 'pending_verification',
          isPublished: Boolean(drama.verificationStatus === 'approved' && drama.isPublished),
          sourceReference: item.watchUrl,
          viewCount: 0,
          updatedAt: now,
        };
        store.episodes.push(newEp);
        existingEps.push(newEp);
        syncedNewCount += 1;
      }

      // Repetitive per-episode notifications disabled per Master specification

      addAuditLog(
        store,
        req.adminSession!.email,
        'auto_sync_playlist',
        'content',
        drama.id,
        drama.title,
        `Auto Sync checked ${cleanItems.length} items: +${syncedNewCount} new, ${updatedMetadataCount} updated, ${skippedCount} unchanged.`
      );
      saveStore(store);

      return {
        syncedNewCount,
        updatedMetadataCount,
        skippedCount,
        releaseStatus: drama.releaseStatus,
        broadcastSchedule: drama.broadcastSchedule,
      };
    });

    if (!syncOutcome) return res.status(404).json({ error: 'Drama not found.' });

    return res.json({
      ok: true,
      syncedNewCount: syncOutcome.syncedNewCount,
      updatedMetadataCount: syncOutcome.updatedMetadataCount,
      skippedCount: syncOutcome.skippedCount,
      totalFound: cleanItems.length,
      pagesFetched: result.pagesFetched,
      totalResultsReported: result.totalResultsReported,
      failedPages: result.failedPages,
      truncated: result.truncated,
      providerLimitation: result.providerLimitation,
      notice: result.notice,
      lastSyncedAt: now,
      releaseStatus: syncOutcome.releaseStatus,
      broadcastSchedule: syncOutcome.broadcastSchedule,
    });
  });

  const autoSyncHelpers = {
    sanitizeMediaUrl,
    computeAutomaticReleaseStatus,
    pushVerifiedNotification,
    addAuditLog,
  };

  app.get('/api/admin/auto-sync/jobs', requireAdmin, (_req, res) => {
    res.json({
      jobs: listCompleteAutoSyncJobs(),
      promoCutoffDate: PROMO_INITIAL_CUTOFF_DATE,
      episodePromoCutoffDate: UPCOMING_EPISODE_PROMO_CUTOFF_DATE,
    });
  });

  app.post('/api/admin/auto-sync/complete', requireAdmin, async (req: AuthedRequest, res) => {
    const { mode, sourceUrls, refreshMetadata, publishNewDramas } = req.body || {};
    const urls: string[] = Array.isArray(sourceUrls)
      ? sourceUrls
          .filter((u: unknown): u is string => typeof u === 'string')
          .map((u) => u.trim())
          .filter(Boolean)
          .slice(0, 20)
      : [];

    for (const u of urls) {
      const check = validateSafeExternalUrl(u);
      if (!check.valid) {
        return res.status(400).json({ error: `${u}: ${check.reason || 'Invalid source URL.'}` });
      }
    }

    const syncMode: 'catalog_all' | 'source_urls' | 'both' =
      mode === 'source_urls' || mode === 'catalog_all' || mode === 'both'
        ? mode
        : urls.length > 0
          ? 'both'
          : 'catalog_all';

    if (syncMode === 'source_urls' && urls.length === 0) {
      return res.status(400).json({
        error: 'Provide at least one authorized channel or drama playlist URL to discover and sync.',
      });
    }

    // Always capture a verified pre-sync restore point before Auto-Sync mutates catalog
    try {
      await ensureVerifiedPreOperationBackup('pre_sync');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Complete Auto-Sync aborted: ${err.message}`
            : 'Complete Auto-Sync aborted because verified pre-sync backup failed.',
      });
    }

    const job = startCompleteAutoSyncJob({
      actorEmail: req.adminSession!.email,
      mode: syncMode,
      sourceUrls: urls,
      refreshMetadata: refreshMetadata !== false,
      publishNewDramas: publishNewDramas !== false,
      helpers: autoSyncHelpers,
    });
    return res.json({ job });
  });

  app.get('/api/admin/auto-sync/complete/:jobId', requireAdmin, (req, res) => {
    const job = getCompleteAutoSyncJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Complete Auto-Sync job not found.' });
    }
    return res.json({ job });
  });

  app.post('/api/admin/auto-sync/complete/:jobId/pause', requireAdmin, (req, res) => {
    const job = pauseCompleteAutoSyncJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Complete Auto-Sync job not found.' });
    }
    return res.json({ job });
  });

  app.post('/api/admin/auto-sync/complete/:jobId/resume', requireAdmin, (req, res) => {
    const job = resumeCompleteAutoSyncJob(req.params.jobId, autoSyncHelpers);
    if (!job) {
      return res.status(404).json({ error: 'Complete Auto-Sync job not found.' });
    }
    return res.json({ job });
  });

  app.post('/api/admin/auto-sync/complete/:jobId/retry-failed', requireAdmin, (req, res) => {
    const job = retryFailedCompleteAutoSyncTasks(req.params.jobId, autoSyncHelpers);
    if (!job) {
      return res.status(404).json({ error: 'Complete Auto-Sync job not found.' });
    }
    return res.json({ job });
  });

  // --- Backup, Integrity Verification & Restore Testing Dashboard ---
  async function extractVerifiedOwnerFirebaseToken(req: Request): Promise<string | null> {
    const fbCfg = loadFirebaseConfig();
    if (!fbCfg?.projectId) return null;
    const headerToken =
      typeof req.headers['x-firebase-id-token'] === 'string'
        ? req.headers['x-firebase-id-token'].trim()
        : '';
    const bearer = req.headers.authorization?.startsWith('Bearer ')
      ? req.headers.authorization.slice(7).trim()
      : '';
    const candidates = [headerToken, bearer].filter((t) => t.length > 20 && !t.includes('..'));
    for (const candidate of candidates) {
      if (verifySessionToken(candidate)) continue; // internal session JWT, not Firebase ID token
      const fb = await verifyFirebaseIdToken(candidate, fbCfg.projectId);
      if (fb && isAuthorizedOwnerEmail(fb.email, fb.email_verified)) {
        setCachedOwnerFirebaseToken(candidate);
        return candidate;
      }
    }
    return null;
  }

  app.get('/api/admin/backups/status', requireAdmin, async (req, res) => {
    const fbToken = await extractVerifiedOwnerFirebaseToken(req);
    return res.json(getBackupDashboardStatus(fbToken));
  });

  app.post('/api/admin/backups/save-primary', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const allowEmptyOverwrite = Boolean(req.body?.allowEmptyOverwrite);
      const result = await saveOrUpdatePermanentBackup(req.adminSession!.email, fbToken, {
        allowEmptyOverwrite,
      });
      return res.json({
        ok: true,
        backup: result.backup,
        cloudWarnings: result.cloudWarnings,
        status: result.status,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save permanent backup.',
      });
    }
  });

  app.post('/api/admin/backups/restore-primary', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const result = await restoreFromPermanentBackup(req.adminSession!.email, fbToken);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to restore from permanent backup.',
      });
    }
  });

  app.get('/api/admin/recovery/scan', requireAdmin, async (req, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const report = await scanAllRecoverySources(fbToken);
      return res.json({ ok: true, report });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Recovery scan failed.',
      });
    }
  });

  app.post('/api/admin/backups/restore-merge', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const backupId = typeof req.body?.backupId === 'string' ? req.body.backupId.trim() : undefined;
      const includeDemoPlaceholders = Boolean(req.body?.includeDemoPlaceholders);
      const result = await restoreMissingFromBackupMerge(backupId, req.adminSession!.email, {
        includeDemoPlaceholders,
        firebaseIdToken: fbToken,
      });
      if (
        result.recoveredContent > 0 ||
        result.recoveredEpisodes > 0 ||
        result.recoveredPromos > 0 ||
        result.recoveredChannels > 0
      ) {
        broadcastCatalogUpdate('safe_merge_restore');
      }
      return res.json({
        ...result,
        status: getBackupDashboardStatus(fbToken),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Non-destructive merge restore failed.',
      });
    }
  });

  app.post('/api/admin/backups/create', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const result = await saveOrUpdatePermanentBackup(req.adminSession!.email, fbToken);
      return res.json({
        ok: true,
        backup: result.backup,
        cloudWarnings: result.cloudWarnings,
        status: result.status,
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to create verified backup.',
      });
    }
  });

  app.post('/api/admin/backups/verify-integrity', requireAdmin, async (req: AuthedRequest, res) => {
    const fbToken = await extractVerifiedOwnerFirebaseToken(req);
    const report = await verifySystemIntegrity();
    await withStoreLock(() => {
      const st = loadStore();
      addAuditLog(
        st,
        req.adminSession!.email,
        'verify_integrity',
        'system',
        'integrity',
        'System Integrity Check',
        report.ok
          ? `Integrity verified clean (${report.contentCount} titles, ${report.episodesCount} episodes, ${report.localMediaFilesOnDisk} media assets).`
          : `Integrity check detected ${report.issues.length} issue(s): ${report.issues.join('; ')}`
      );
      saveStore(st);
    });
    return res.json({ ok: true, report, status: getBackupDashboardStatus(fbToken) });
  });

  app.post('/api/admin/backups/:id/test-restore', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const result = await runRecoveryTest(req.params.id, fbToken);
      await withStoreLock(() => {
        const st = loadStore();
        addAuditLog(
          st,
          req.adminSession!.email,
          'recovery_test',
          'system',
          result.backupId,
          result.fileName,
          result.message
        );
        saveStore(st);
      });
      return res.json({ ok: true, result, status: getBackupDashboardStatus(fbToken) });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Recovery test failed.',
      });
    }
  });

  app.post('/api/admin/backups/:id/restore', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const fbToken = await extractVerifiedOwnerFirebaseToken(req);
      const result = await restoreFromBackupId(req.params.id, req.adminSession!.email, fbToken);
      return res.json({
        ok: true,
        preRestoreBackup: result.preRestoreBackup,
        restoredFrom: result.restoredFrom,
        report: result.report,
        status: getBackupDashboardStatus(fbToken),
      });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Restore operation failed.',
      });
    }
  });

  app.delete('/api/admin/backups/:id', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const result = await deleteBackupById(req.params.id, req.adminSession!.email);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Backup delete failed.',
      });
    }
  });

  app.post('/api/admin/backups/delete-batch', requireAdmin, async (req: AuthedRequest, res) => {
    try {
      const ids = Array.isArray(req.body?.backupIds) ? req.body.backupIds : [];
      const result = await deleteBackupsBatch(ids, req.adminSession!.email);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Batch backup delete failed.',
      });
    }
  });

  // --- 30-Day ON AIR Review Queue & Smart Drama Metadata Recovery ---
  app.post('/api/admin/dramas/:id/review-status', requireAdmin, async (req: AuthedRequest, res) => {
    const decision = req.body?.decision;
    if (decision !== 'finished' && decision !== 'keep_on_air') {
      return res.status(400).json({ error: 'decision must be "finished" or "keep_on_air".' });
    }
    const updatedItem = await withStoreLock(() => {
      const store = loadStore();
      const drama = store.content.find((c) => c.id === req.params.id && c.type === 'drama');
      if (!drama) return null;
      const nowIso = new Date().toISOString();
      if (decision === 'finished') {
        drama.releaseStatus = 'finished';
        drama.broadcastSchedule = undefined;
      } else {
        drama.releaseStatus = 'on_air';
      }
      drama.statusLockedByAdmin = true;
      drama.statusReviewFlag = null;
      drama.statusReviewReason = undefined;
      drama.updatedAt = nowIso;
      addAuditLog(
        store,
        req.adminSession!.email,
        'review_drama_status',
        'content',
        drama.id,
        drama.title,
        decision === 'finished'
          ? 'Confirmed drama as FINISHED after 30-day review.'
          : 'Confirmed drama remains ON AIR after 30-day review.'
      );
      saveStore(store);
      return drama;
    });
    if (!updatedItem) return res.status(404).json({ error: 'Drama not found.' });
    return res.json({ ok: true, item: updatedItem });
  });

  app.get('/api/admin/metadata/incomplete', requireAdmin, (_req, res) => {
    const store = loadStore();
    const epDatesByContent = new Map<string, string[]>();
    for (const ep of store.episodes) {
      if (!ep.releaseDate) continue;
      const arr = epDatesByContent.get(ep.contentId);
      if (arr) arr.push(ep.releaseDate);
      else epDatesByContent.set(ep.contentId, [ep.releaseDate]);
    }

    const candidates: MetadataRecoveryCandidate[] = [];
    for (const item of store.content) {
      const missingFields: string[] = [];
      if (!item.description || item.description.trim().length < 25) missingFields.push('description');
      if (!item.posterUrl) missingFields.push('posterUrl');
      if (item.type !== 'ost') {
        if (!item.cast || item.cast.length === 0) missingFields.push('cast');
        else if (item.cast.some((c) => !c.imageUrl)) missingFields.push('cast_photos');
        if (!item.director) missingFields.push('director');
        if (!item.producer) missingFields.push('producer');
        if (!item.releaseDateConfirmed) missingFields.push('releaseDate');
      }
      if (!item.channelOrStudio) missingFields.push('channelOrStudio');

      const staleEval =
        item.type === 'drama' && item.releaseStatus === 'on_air' && item.statusReviewFlag !== null
          ? evaluateDramaStaleOnAirReview(item, epDatesByContent.get(item.id) || [])
          : { statusReviewFlag: null, statusReviewReason: undefined };

      if (missingFields.length > 0 || staleEval.statusReviewFlag === 'needs_finished_review') {
        candidates.push({
          id: item.id,
          type: item.type,
          title: item.title,
          channelOrStudio: item.channelOrStudio,
          releaseStatus: item.releaseStatus,
          statusReviewFlag: staleEval.statusReviewFlag,
          missingFields,
          uncertainFields: item.uncertainFields || [],
        });
      }
    }

    return res.json({
      totalIncomplete: candidates.length,
      candidates,
    });
  });

  app.post('/api/admin/metadata/recover-batch', requireAdmin, async (req, res) => {
    const rawIds = req.body?.contentIds;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      return res.status(400).json({ error: 'Provide an array of contentIds to recover.' });
    }
    const targetIds = Array.from(
      new Set(rawIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))
    ).slice(0, 25);

    const store = loadStore();
    const targets = targetIds
      .map((id) => store.content.find((c) => c.id === id))
      .filter((c): c is MediaContent => Boolean(c));

    if (targets.length === 0) {
      return res.status(404).json({ error: 'No matching catalog items found.' });
    }

    const extractYtVid = (url?: string): string => {
      if (!url) return '';
      const embedMatch = url.match(/\/embed\/([a-zA-Z0-9_-]{8,15})/);
      if (embedMatch) return embedMatch[1];
      const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{8,15})/);
      return watchMatch ? watchMatch[1] : '';
    };

    const drafts: MetadataRecoveryDraft[] = new Array(targets.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(5, targets.length) }, async () => {
      while (cursor < targets.length) {
        const idx = cursor;
        cursor += 1;
        const item = targets[idx];
        try {
          const itemEps = store.episodes.filter((e) => e.contentId === item.id);
          const videoDescriptions: string[] = [];
          for (const ep of itemEps) {
            if (ep.description && ep.description.trim().length >= 30) {
              videoDescriptions.push(ep.description);
            }
            if (videoDescriptions.length >= 3) break;
          }

          // If local episodes lack rich descriptions, fetch directly from official YouTube watch pages (up to 3)
          if (videoDescriptions.length < 2) {
            for (const ep of itemEps.slice(0, 3)) {
              const vid = extractYtVid(ep.source?.url || ep.sourceReference);
              if (!vid) continue;
              const fetched = await fetchYouTubeVideoDescription(vid);
              if (fetched.description && fetched.description.length >= 25) {
                videoDescriptions.push(fetched.description);
              }
            }
          }
          if (videoDescriptions.length === 0 && item.source?.url) {
            const vid = extractYtVid(item.source.url);
            if (vid) {
              const fetched = await fetchYouTubeVideoDescription(vid);
              if (fetched.description) videoDescriptions.push(fetched.description);
            }
          }

          let playlistDescription: string | undefined;
          if (item.linkedPlaylistUrl && item.linkedPlaylistUrl.includes('list=')) {
            try {
              const pl = await fetchAuthorizedPlaylistUrl(item.linkedPlaylistUrl);
              if (pl.playlistDescription) playlistDescription = pl.playlistDescription;
            } catch {
              // optional playlist description lookup
            }
          }

          const draft = await recoverDramaMetadata({
            contentId: item.id,
            title: item.title,
            type: item.type,
            channelOrStudio: item.channelOrStudio || detectCanonicalPakistaniChannel(item.sourceReference),
            releaseYear: item.releaseYear,
            current: {
              description: item.description,
              cast: item.cast,
              director: item.director,
              producer: item.producer,
              genres: item.genres,
              channelOrStudio: item.channelOrStudio,
              releaseDate: item.releaseDate,
              releaseDateConfirmed: item.releaseDateConfirmed,
              posterUrl: item.posterUrl,
              backdropUrl: item.backdropUrl,
              broadcastSchedule: item.broadcastSchedule,
              releaseStatus: item.releaseStatus,
              metadataSources: item.metadataSources,
            },
            playlistDescription,
            videoDescriptions,
          });
          drafts[idx] = draft;
        } catch (err) {
          drafts[idx] = {
            contentId: item.id,
            title: item.title,
            ok: false,
            error: err instanceof Error ? err.message : 'Smart recovery failed.',
            proposed: {},
            fieldSources: item.metadataSources || {},
            uncertainFields: [],
            sourceSummary: [],
          };
        }
      }
    });
    await Promise.all(workers);

    return res.json({ ok: true, drafts });
  });

  async function applyMetadataRecoveryEntry(
    item: MediaContent,
    payload: {
      proposed?: MetadataRecoveryDraft['proposed'];
      fieldSources?: Record<string, string>;
      uncertainFields?: string[];
      replaceNonEmpty?: boolean;
    }
  ): Promise<boolean> {
    const p = payload.proposed || {};
    const replace = Boolean(payload.replaceNonEmpty);
    let changed = false;

    if (p.description && (replace || !item.description || item.description.trim().length < 25)) {
      item.description = p.description.trim().slice(0, 3000);
      changed = true;
    }
    if (p.director && (replace || !item.director)) {
      item.director = p.director.trim().slice(0, 300);
      changed = true;
    }
    if (p.producer && (replace || !item.producer)) {
      item.producer = p.producer.trim().slice(0, 300);
      changed = true;
    }
    if (p.channelOrStudio && (replace || !item.channelOrStudio)) {
      item.channelOrStudio = detectCanonicalPakistaniChannel(p.channelOrStudio) || p.channelOrStudio.trim().slice(0, 120);
      changed = true;
    }
    if (Array.isArray(p.genres) && p.genres.length > 0) {
      if (replace || item.genres.length === 0 || (item.genres.length === 1 && item.genres[0] === 'Drama')) {
        item.genres = p.genres.slice(0, 10);
        changed = true;
      }
    }
    if (p.releaseDate && (replace || !item.releaseDateConfirmed)) {
      item.releaseDate = p.releaseDate.slice(0, 20);
      item.releaseDateConfirmed = true;
      const yr = p.releaseYear || Number(p.releaseDate.slice(0, 4));
      if (Number.isFinite(yr) && yr > 1950) {
        item.releaseYear = yr;
        item.releaseYearConfirmed = true;
      }
      changed = true;
    }
    if (p.posterUrl && (replace || !item.posterUrl)) {
      item.posterUrl = sanitizeMediaUrl(p.posterUrl);
      changed = true;
    }
    if (p.backdropUrl && (replace || !item.backdropUrl)) {
      item.backdropUrl = sanitizeMediaUrl(p.backdropUrl);
      changed = true;
    }
    if (Array.isArray(p.cast) && p.cast.length > 0) {
      const merged = sanitizeCastMembers([...(replace ? [] : item.cast), ...p.cast]);
      if (merged.length > 0) {
        item.cast = merged;
        changed = true;
      }
    }
    if (p.releaseStatus && !item.statusLockedByAdmin) {
      item.releaseStatus = p.releaseStatus;
      changed = true;
    }
    if (item.releaseStatus === 'on_air' && p.broadcastSchedule && (replace || !item.broadcastSchedule)) {
      item.broadcastSchedule = p.broadcastSchedule.slice(0, 120);
      changed = true;
    } else if (item.releaseStatus !== 'on_air') {
      item.broadcastSchedule = undefined;
    }
    if (payload.fieldSources) {
      item.metadataSources = { ...(item.metadataSources || {}), ...payload.fieldSources };
    }
    if (Array.isArray(payload.uncertainFields)) {
      item.uncertainFields = payload.uncertainFields;
    }
    if (changed) {
      item.updatedAt = new Date().toISOString();
      await persistContentAssets(item);
    }
    return changed;
  }

  app.post('/api/admin/metadata/:id/apply', requireAdmin, async (req: AuthedRequest, res) => {
    const storePre = loadStore();
    const existing = storePre.content.find((c) => c.id === req.params.id);
    if (!existing) return res.status(404).json({ error: 'Content item not found.' });

    const clone: MediaContent = structuredClone(existing);
    const changed = await applyMetadataRecoveryEntry(clone, req.body || {});
    if (!changed) {
      return res.json({ ok: true, changed: false, item: existing });
    }

    const updated = await withStoreLock(() => {
      const store = loadStore();
      const idx = store.content.findIndex((c) => c.id === req.params.id);
      if (idx === -1) return null;
      store.content[idx] = clone;
      addAuditLog(
        store,
        req.adminSession!.email,
        'apply_metadata_recovery',
        'content',
        clone.id,
        clone.title,
        'Applied smart metadata recovery fields.'
      );
      saveStore(store);
      return clone;
    });
    return res.json({ ok: true, changed: true, item: updated });
  });

  app.post('/api/admin/metadata/apply-batch', requireAdmin, async (req: AuthedRequest, res) => {
    const entries = req.body?.entries;
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'Provide metadata entries array to apply.' });
    }

    try {
      await ensureVerifiedPreOperationBackup('pre_metadata_batch');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Metadata batch aborted: ${err.message}`
            : 'Metadata batch aborted because verified pre-operation backup failed.',
      });
    }

    const snapshot = loadStore();
    const updatedClones: MediaContent[] = [];
    const failedIds: { contentId: string; error: string }[] = [];

    for (const entry of entries.slice(0, 40)) {
      const cid = typeof entry?.contentId === 'string' ? entry.contentId : '';
      const existing = snapshot.content.find((c) => c.id === cid);
      if (!existing) {
        failedIds.push({ contentId: cid, error: 'Item not found.' });
        continue;
      }
      try {
        const clone: MediaContent = structuredClone(existing);
        await applyMetadataRecoveryEntry(clone, entry);
        updatedClones.push(clone);
      } catch (err) {
        failedIds.push({
          contentId: cid,
          error: err instanceof Error ? err.message : 'Failed to persist metadata.',
        });
      }
    }

    await withStoreLock(() => {
      const store = loadStore();
      const byId = new Map(updatedClones.map((c) => [c.id, c]));
      store.content = store.content.map((c) => byId.get(c.id) || c);
      addAuditLog(
        store,
        req.adminSession!.email,
        'apply_metadata_batch',
        'system',
        'metadata_batch',
        `Updated ${updatedClones.length} item(s)`,
        `Applied owner-reviewed Smart Metadata Recovery across ${updatedClones.length} title(s) (pre-batch backup captured).`
      );
      saveStore(store);
    });

    return res.json({
      ok: true,
      appliedCount: updatedClones.length,
      failedIds,
    });
  });

  app.get('/api/admin/metadata/lookup', requireAdmin, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const mediaType = req.query.type === 'movie' ? 'movie' : 'tv';
    const yearRaw = typeof req.query.year === 'string' ? Number(req.query.year) : NaN;
    const year = !Number.isNaN(yearRaw) && yearRaw > 1900 ? yearRaw : undefined;
    const channel =
      typeof req.query.channel === 'string' && req.query.channel.trim()
        ? req.query.channel.trim()
        : undefined;
    if (!q) {
      return res.status(400).json({ error: 'Search query "q" is required.' });
    }
    const result = await lookupOfficialTmdbMetadata(q, mediaType, { year, channel });
    return res.json(result);
  });

  // --- Playback Stream Resolution & Source Validation ---
  app.post('/api/stream/resolve', async (req, res) => {
    const { kind, url, cloudflareVideoId } = req.body || {};
    const uid = extractCloudflareUid(
      typeof cloudflareVideoId === 'string' && cloudflareVideoId.trim()
        ? cloudflareVideoId
        : typeof url === 'string'
          ? url
          : ''
    );

    if (kind === 'cloudflare_stream' || (!url && uid)) {
      if (!uid) {
        return res.status(400).json({ error: 'Cloudflare Stream video ID or HLS URL is required.' });
      }
      if (!isCloudflareConfigured()) {
        if (typeof url === 'string' && url.trim().startsWith('http')) {
          return res.json({
            ok: true,
            kind: 'cloudflare_stream',
            hlsUrl: url.trim(),
            uid,
            readyToStream: true,
            statusState: 'external_url',
          });
        }
        return res.status(503).json({
          error: 'Cloudflare Stream API credentials are required to resolve a Video UID.',
        });
      }
      const cf = await getCloudflareVideoPlayback(uid);
      if (!cf.ok) {
        // Fallback cleanly if public HLS URL was directly stored and Cloudflare API call failed
        if (typeof url === 'string' && url.includes('.m3u8')) {
          return res.json({ ok: true, kind: 'cloudflare_stream', hlsUrl: url.trim(), uid, readyToStream: true });
        }
        return res.status(502).json({ error: cf.error || 'Failed to resolve Cloudflare Stream asset.' });
      }
      return res.json({
        ok: true,
        kind: 'cloudflare_stream',
        uid: cf.uid,
        hlsUrl: cf.hlsUrl,
        readyToStream: cf.readyToStream,
        statusState: cf.statusState,
        thumbnail: cf.thumbnail,
        durationSeconds: cf.durationSeconds,
        error: !cf.readyToStream ? `Cloudflare Stream asset is currently ${cf.statusState}.` : cf.error,
      });
    }

    if (kind === 'embed' && typeof url === 'string') {
      const validated = await validateVideoSource({ kind: 'embed', url });
      return res.json({
        ok: validated.playable,
        kind: 'embed',
        hlsUrl: validated.resolvedUrl || url.trim(),
        readyToStream: validated.playable,
        error: validated.playable ? undefined : validated.details,
      });
    }

    const cleanUrl = typeof url === 'string' ? url.trim() : '';
    return res.json({
      ok: Boolean(cleanUrl),
      kind: kind || 'hls',
      hlsUrl: cleanUrl,
      readyToStream: Boolean(cleanUrl),
    });
  });

  app.post('/api/admin/sources/validate', requireAdmin, async (req, res) => {
    const { kind, url, cloudflareVideoId } = req.body || {};
    const result = await validateVideoSource({ kind, url, cloudflareVideoId });
    return res.json(result);
  });

  // --- Cloudflare Stream Integration (Server-side Credentials Only) ---
  app.get('/api/admin/cloudflare/status', requireAdmin, async (_req, res) => {
    const configured = isCloudflareConfigured();
    res.json({
      configured,
      subdomainConfigured: Boolean(process.env.CLOUDFLARE_STREAM_SUBDOMAIN?.trim()),
    });
  });

  app.post('/api/admin/cloudflare/direct-upload', requireAdmin, async (req, res) => {
    const result = await createCloudflareDirectUpload({
      name: req.body?.name,
      maxDurationSeconds: req.body?.maxDurationSeconds,
    });
    if (!result.ok) {
      return res.status(result.configured === false ? 503 : 502).json(result);
    }
    return res.json(result);
  });

  app.post('/api/admin/cloudflare/import-url', requireAdmin, async (req, res) => {
    const { url, name } = req.body || {};
    const result = await copyUrlToCloudflareStream({
      url: String(url || ''),
      name: typeof name === 'string' ? name : undefined,
    });
    if (!result.ok) {
      const code = result.configured === false ? 503 : result.error?.includes('Invalid') ? 400 : 502;
      return res.status(code).json(result);
    }
    return res.json(result);
  });

  app.get('/api/admin/cloudflare/videos', requireAdmin, async (_req, res) => {
    const result = await listCloudflareVideos(50);
    return res.json(result);
  });

  app.get('/api/admin/cloudflare/video/:uid', requireAdmin, async (req, res) => {
    const result = await getCloudflareVideoPlayback(req.params.uid);
    return res.status(result.ok ? 200 : 404).json(result);
  });

  app.delete('/api/admin/cloudflare/video/:uid', requireAdmin, async (req: AuthedRequest, res) => {
    const result = await deleteCloudflareVideo(req.params.uid);
    if (!result.ok) {
      return res.status(result.configured === false ? 503 : 400).json(result);
    }
    const store = loadStore();
    addAuditLog(
      store,
      req.adminSession!.email,
      'delete_cloudflare_video',
      'system',
      result.uid,
      `Cloudflare UID ${result.uid}`,
      'Deleted video asset from Cloudflare Stream library.'
    );
    saveStore(store);
    return res.json(result);
  });

  // --- Background Upload Jobs Queue, History & Retry ---
  app.get('/api/admin/upload-jobs', requireAdmin, (_req, res) => {
    const store = loadStore();
    const jobs = [...store.uploadJobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const active = jobs.filter(
      (j) => j.status === 'queued' || j.status === 'transferring' || j.status === 'processing'
    ).length;
    const completed = jobs.filter((j) => j.status === 'completed').length;
    const failed = jobs.filter((j) => j.status === 'failed').length;
    res.json({
      jobs,
      summary: {
        total: jobs.length,
        active,
        completed,
        failed,
      },
    });
  });

  app.post('/api/admin/upload-jobs/batch', requireAdmin, (req: AuthedRequest, res) => {
    const {
      mode,
      dramaMode,
      contentId,
      newDramaTitle,
      newDramaChannel,
      newDramaPosterUrl,
      approveImmediately,
      transferToCloudflare,
      items,
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      return res.status(400).json({ error: 'Provide 1 to 200 upload items.' });
    }

    const store = loadStore();
    const now = new Date().toISOString();
    const batchId = `batch_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const validModes: UploadJobMode[] = [
      'single_episode',
      'playlist_url',
      'bulk_import',
      'file_upload',
      'url_copy',
    ];
    const jobMode: UploadJobMode = validModes.includes(mode) ? mode : 'single_episode';

    let targetDrama: MediaContent | undefined;
    if (dramaMode !== 'none') {
      targetDrama =
        typeof contentId === 'string' && contentId
          ? store.content.find((c) => c.id === contentId)
          : undefined;

      if (!targetDrama && dramaMode === 'new' && typeof newDramaTitle === 'string' && newDramaTitle.trim()) {
        const cleanDramaTitle = newDramaTitle.trim().slice(0, 200);
        const existingSame = store.content.find(
          (c) => c.type === 'drama' && c.title.toLowerCase() === cleanDramaTitle.toLowerCase()
        );
        if (existingSame) {
          targetDrama = existingSame;
        } else {
          const thumb = sanitizeMediaUrl(newDramaPosterUrl || items[0]?.thumbnailUrl || '');
          targetDrama = {
            id: `cnt_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
            type: 'drama',
            title: cleanDramaTitle,
            titleConfirmed: true,
            description: '',
            channelOrStudio:
              typeof newDramaChannel === 'string' ? newDramaChannel.trim().slice(0, 120) : '',
            genres: ['Drama'],
            cast: [],
            posterUrl: thumb,
            backdropUrl: thumb,
            releaseStatus: 'finished',
            releaseDateConfirmed: false,
            audioLanguages: ['Urdu'],
            subtitleLanguages: [],
            verificationStatus: approveImmediately ? 'approved' : 'pending_verification',
            isPublished: Boolean(approveImmediately),
            sourceReference: 'Dastaan M+ Upload Center',
            viewCount: 0,
            createdAt: now,
            updatedAt: now,
          };
          store.content.unshift(targetDrama);
        }
      }

      if ((jobMode === 'single_episode' || dramaMode === 'existing' || dramaMode === 'new') && !targetDrama) {
        return res.status(400).json({ error: 'Select an existing drama or provide a new drama title.' });
      }
    }

    const createdJobs: UploadJobItem[] = [];
    let createdEpisodesCount = 0;

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (!raw || typeof raw !== 'object') continue;
      const itemTitle =
        typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim().slice(0, 200)
          : `Upload ${i + 1}`;
      const rawUrl = typeof raw.sourceUrl === 'string' ? raw.sourceUrl.trim() : '';
      const rawCfUid = extractCloudflareUid(
        typeof raw.cloudflareVideoId === 'string' ? raw.cloudflareVideoId : rawUrl
      );

      if (!rawUrl && !rawCfUid) continue;
      if (rawUrl) {
        const ext = validateSafeExternalUrl(rawUrl);
        if (!ext.valid) {
          return res.status(400).json({ error: `${itemTitle}: ${ext.reason || 'Invalid URL.'}` });
        }
      }

      const seasonNum = Math.max(1, Number(raw.seasonNumber || 1));
      const episodeNum = Math.max(1, Number(raw.episodeNumber || i + 1));
      const isYt = rawUrl ? isYouTubeUrl(rawUrl) : false;

      let targetKind: UploadJobItem['targetKind'];
      if (rawCfUid || (transferToCloudflare && !isYt) || jobMode === 'url_copy' || jobMode === 'file_upload') {
        targetKind = 'cloudflare_stream';
      } else if (isYt || raw.targetKind === 'embed') {
        targetKind = 'embed';
      } else if (raw.targetKind === 'mp4' || rawUrl.toLowerCase().includes('.mp4')) {
        targetKind = 'mp4';
      } else {
        targetKind = 'hls';
      }

      let episodeId: string | undefined;
      if (targetDrama) {
        const epId = `ep_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
        const readyImmediately = Boolean(rawCfUid && raw.readyToStream);
        const relStatus: ReleaseStatus =
          raw.releaseStatus === 'on_air' ||
          raw.releaseStatus === 'finished' ||
          raw.releaseStatus === 'coming_soon' ||
          raw.releaseStatus === 'upcoming' ||
          raw.releaseStatus === 'releasing_today' ||
          raw.releaseStatus === 'delayed'
            ? raw.releaseStatus
            : 'released';

        const ep: Episode = {
          id: epId,
          contentId: targetDrama.id,
          seasonNumber: seasonNum,
          episodeNumber: episodeNum,
          episodeNumberConfirmed: true,
          title: itemTitle,
          titleConfirmed: true,
          description: '',
          thumbnailUrl: sanitizeMediaUrl(raw.thumbnailUrl || ''),
          releaseStatus: relStatus,
          releaseDateConfirmed: false,
          source: {
            kind: rawCfUid ? 'cloudflare_stream' : targetKind === 'cloudflare_stream' ? 'none' : targetKind,
            url: rawCfUid ? rawUrl : targetKind === 'cloudflare_stream' ? '' : rawUrl,
            ...(rawCfUid ? { cloudflareVideoId: rawCfUid } : {}),
            availableQualities: ['auto'],
            subtitles: [],
            audioTracks: [],
          },
          verificationStatus:
            readyImmediately && approveImmediately ? 'approved' : 'pending_verification',
          isPublished: Boolean(readyImmediately && approveImmediately),
          sourceReference:
            typeof raw.sourceReference === 'string' && raw.sourceReference.trim()
              ? raw.sourceReference.trim().slice(0, 1000)
              : rawUrl || `Cloudflare Stream UID: ${rawCfUid}`,
          viewCount: 0,
          updatedAt: now,
        };
        store.episodes.push(ep);
        episodeId = epId;
        createdEpisodesCount += 1;
      }

      const job: UploadJobItem = {
        id: `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`,
        batchId,
        mode: jobMode,
        title: targetDrama ? `${targetDrama.title} · S${seasonNum}E${episodeNum} — ${itemTitle}` : itemTitle,
        contentId: targetDrama?.id,
        dramaTitle: targetDrama?.title,
        episodeId,
        seasonNumber: targetDrama ? seasonNum : undefined,
        episodeNumber: targetDrama ? episodeNum : undefined,
        sourceUrl: rawUrl,
        thumbnailUrl: sanitizeMediaUrl(raw.thumbnailUrl || ''),
        targetKind,
        cloudflareVideoId: rawCfUid || undefined,
        status: rawCfUid && raw.readyToStream ? 'completed' : 'queued',
        progress: rawCfUid && raw.readyToStream ? 100 : 0,
        attempts: 0,
        approveImmediately: Boolean(approveImmediately),
        createdAt: now,
        updatedAt: now,
      };
      store.uploadJobs.unshift(job);
      createdJobs.push(job);
    }

    if (createdJobs.length === 0) {
      return res.status(400).json({ error: 'No valid upload items found in request.' });
    }

    addAuditLog(
      store,
      req.adminSession!.email,
      'enqueue_upload_batch',
      'system',
      batchId,
      `${createdJobs.length} upload job(s)`,
      `Queued ${createdJobs.length} job(s) via ${jobMode}${targetDrama ? ` for "${targetDrama.title}"` : ''}.`
    );
    saveStore(store);
    triggerUploadQueueWorker();

    return res.json({
      ok: true,
      batchId,
      contentId: targetDrama?.id,
      dramaTitle: targetDrama?.title,
      createdEpisodesCount,
      jobs: createdJobs,
    });
  });

  app.post('/api/admin/upload-jobs/:id/retry', requireAdmin, (req: AuthedRequest, res) => {
    const store = loadStore();
    const job = store.uploadJobs.find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Upload job not found.' });
    job.status = 'queued';
    job.progress = job.cloudflareVideoId ? 50 : 0;
    job.error = undefined;
    job.updatedAt = new Date().toISOString();
    saveStore(store);
    triggerUploadQueueWorker();
    return res.json({ ok: true, job });
  });

  app.delete('/api/admin/upload-jobs/clear-finished', requireAdmin, (_req, res) => {
    const store = loadStore();
    store.uploadJobs = store.uploadJobs.filter((j) => j.status !== 'completed');
    saveStore(store);
    return res.json({ ok: true });
  });

  // --- Database Backup & Recovery ---
  app.get('/api/admin/backup', requireAdmin, (req: AuthedRequest, res) => {
    const store = loadStore();
    addAuditLog(
      store,
      req.adminSession!.email,
      'export_backup',
      'system',
      'backup',
      'Database Snapshot',
      'Exported full catalog and audit backup.'
    );
    saveStore(store);
    res.json({
      exportedAt: new Date().toISOString(),
      content: store.content,
      episodes: store.episodes,
      promos: store.promos,
      channels: store.channels,
      notifications: store.notifications,
      auditLogs: store.auditLogs,
    });
  });

  app.post('/api/admin/restore', requireAdmin, async (req: AuthedRequest, res) => {
    const { content, episodes, promos, channels } = req.body || {};
    if (!Array.isArray(content) || !Array.isArray(episodes)) {
      return res.status(400).json({ error: 'Invalid backup snapshot structure.' });
    }

    try {
      await ensureVerifiedPreOperationBackup('pre_restore');
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? `Restore aborted: ${err.message}`
            : 'Restore aborted because verified pre-restore backup failed.',
      });
    }

    try {
      await withStoreLock(() => {
        const liveStore = loadStore();
        const candidate = {
          ...liveStore,
          content,
          episodes,
          promos: Array.isArray(promos) ? promos : liveStore.promos,
          channels: Array.isArray(channels) ? channels : liveStore.channels,
        };
        const validated = validateStoreStructure(candidate);
        if (!validated.ok || !validated.data) {
          throw new Error(`Invalid snapshot payload: ${validated.errors.join(' ')}`);
        }
        // SAFE NON-DESTRUCTIVE MERGE: preserve existing live content/episodes/channels & merge missing snapshot records
        const mergeResult = mergeStoreRecordsSafe(liveStore, validated.data);
        const restored = mergeResult.merged;
        addAuditLog(
          restored,
          req.adminSession!.email,
          'restore_backup',
          'system',
          'backup',
          'Database Snapshot',
          `Safely merged snapshot (+${mergeResult.addedContent} titles, +${mergeResult.addedEpisodes} episodes, +${mergeResult.addedPromos} promos; ${mergeResult.preservedNewerLive} newer live records preserved; pre-restore backup captured).`
        );
        saveStore(restored, { skipAutoBackupHook: true });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to safely restore snapshot.',
      });
    }
  });

  // Guarantee every unmatched /api/* route & Express error returns clean JSON (never HTML <!DOCTYPE)
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (req.path === '/api' || req.path.startsWith('/api/')) {
      const msg = err instanceof Error ? err.message : 'Internal server error.';
      return res.status(500).json({ error: msg });
    }
    return next(err);
  });

  // --- Vite Dev Middleware or Production Static Serving ---
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('dist/index.html'));
  if (!isProd) {
    // Ensure any browser that previously installed a production PWA Service Worker
    // on this origin immediately unregisters it and clears stale caches in dev Preview.
    app.get('/sw.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.send(`
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: 'window' });
    clients.forEach((client) => client.navigate(client.url));
  })());
});
`);
    });
    app.get('/registerSW.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.send('/* Dev mode: service worker registration disabled */');
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.includes('.')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      }
      next();
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Recover interrupted upload transfers & seed default channel promo slots if unconfigured
  const bootStore = loadStore();
  let bootModified = false;
  for (const job of bootStore.uploadJobs) {
    if (job.status === 'transferring') {
      job.status = 'queued';
      bootModified = true;
    }
  }
  if ((bootStore.promoPlaylistSources || []).length === 0) {
    const seededCount = seedDefaultPromoSourcesIfMissing(bootStore, false);
    if (seededCount > 0) bootModified = true;
  }
  lastCatalogSignature = computeCatalogSignature(bootStore);
  if (bootModified) {
    saveStore(bootStore);
  }
  if (bootStore.uploadJobs.some((j) => j.status === 'queued' || j.status === 'processing')) {
    triggerUploadQueueWorker();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Dastaan M+ server listening on http://0.0.0.0:${PORT}`);

    // Start the persistent continuous 24/7 DASTAAN M+ LIVE CONTROL AGENT & shared broadcast timeline worker
    startLiveControlAgentWorker();

    // Non-blocking background pass to heal missing local media while respecting the local cache cap
    setTimeout(() => {
      void (async () => {
        try {
          const snapshot = loadStore();
          if (isLocalMediaCacheAtCap()) {
            return;
          }
          const healRes = await recoverMissingLocalMediaFromStore(snapshot, { maxItems: 40 });
          if (healRes.recoveredPosters + healRes.recoveredBackdrops + healRes.recoveredCast > 0) {
            await withStoreLock(() => {
              const latest = loadStore();
              for (const healedItem of snapshot.content) {
                const target = latest.content.find((c) => c.id === healedItem.id);
                if (!target) continue;
                if (healedItem.posterUrl) target.posterUrl = healedItem.posterUrl;
                if (healedItem.posterOriginalUrl) target.posterOriginalUrl = healedItem.posterOriginalUrl;
                if (healedItem.backdropUrl) target.backdropUrl = healedItem.backdropUrl;
                if (healedItem.backdropOriginalUrl) target.backdropOriginalUrl = healedItem.backdropOriginalUrl;
                if (healedItem.cast) target.cast = healedItem.cast;
              }
              saveStore(latest);
            });
          }

          // NOTE: Do NOT auto-mirror external CDN posters/backdrops/cast photos onto container disk on startup.
          // Mirroring external URLs into data/media/ caused the deployment artifact to repeatedly exceed 250 MB.
          // External verified CDN URLs (TVmaze/IMDb/YouTube/Wikimedia) are served directly unless R2 is configured.
        } catch {
          // non-fatal background media recovery pass
        }
      })();
    }, 3500);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
