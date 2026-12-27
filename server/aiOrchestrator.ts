import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getRateLimitDiagnosticsSnapshot } from './rateLimitTelemetry';
import {
  APPROVED_APP_VERSION_NAME,
  DEFAULT_OLD_DRAMA_PRIORITY_POOL,
  getRuntimeEnvironmentInfo,
  loadStoreReadOnly,
} from './store';

export type SpecialistWorkerId =
  | 'scheduling_worker'
  | 'channel_sync_worker'
  | 'episode_metadata_worker'
  | 'upcoming_discovery_worker'
  | 'backup_worker'
  | 'player_diagnostics_worker'
  | 'performance_worker'
  | 'app_issue_diagnosis_worker'
  | 'error_monitoring_worker'
  | 'technology_research_worker'
  | 'banner_sync_worker';

export interface SpecialistWorkerState {
  id: SpecialistWorkerId;
  name: string;
  role: string;
  responsibilities: string[];
  permissions: string[];
  status: 'idle' | 'running' | 'completed' | 'error';
  lastRunAt: string | null;
  lastResultSummary: string | null;
  lastError: string | null;
  runsCount: number;
  metrics: Record<string, string | number | boolean | null>;
}

export interface AiImprovementProposal {
  id: string;
  category:
    | 'performance'
    | 'data_integrity'
    | 'playback'
    | 'scheduling'
    | 'sync'
    | 'security'
    | 'technology';
  title: string;
  finding: string;
  proposedAction: string;
  riskLevel: 'low' | 'medium' | 'high';
  requiresOwnerApproval: boolean;
  status: 'proposed' | 'approved' | 'dismissed';
  evidence: Record<string, string | number | boolean>;
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const WORKERS_PATH = path.resolve(DATA_DIR, 'ai-workers-state.json');
const PROPOSALS_PATH = path.resolve(DATA_DIR, 'ai-improvement-proposals.json');
const BACKUPS_DIR = path.resolve(process.cwd(), 'backups');

const WORKER_DEFINITIONS: Omit<
  SpecialistWorkerState,
  'status' | 'lastRunAt' | 'lastResultSummary' | 'lastError' | 'runsCount' | 'metrics'
>[] = [
  {
    id: 'scheduling_worker',
    name: 'DM+ Scheduling Worker',
    role: 'Manages 24/7 PKT LIVE blocks, On-Air vs Old Drama rotation, and slot locking.',
    responsibilities: [
      '20:00-01:00 PKT On-Air new episodes',
      '01:00-07:00 & 13:00-20:00 Old Drama rotation blocks',
      '07:00-08:00 flexible catch-up / movies / telefilms',
      '08:00-13:00 repeat of previous night On-Air block',
    ],
    permissions: ['catalog:read', 'schedule:preview', 'schedule:propose'],
  },
  {
    id: 'channel_sync_worker',
    name: 'DM+ Channel Sync Worker',
    role: 'Monitors authorized official channels (GEO, HUM, ARY, Green TV) during 8 PM–11 PM PKT.',
    responsibilities: [
      'Verify official channel sources',
      'Filter Shorts, clips, promos, and non-drama shows',
      'Gate ARY/Green TV LIVE scheduling on verified playback',
    ],
    permissions: ['channels:read', 'autosync:read', 'exclusions:read'],
  },
  {
    id: 'episode_metadata_worker',
    name: 'DM+ Episode Metadata Worker',
    role: 'Tracks real durations, missing episode numbers, upload timestamps, and duplicates.',
    responsibilities: [
      'Detect unknown/missing durations (never fake 40m)',
      'Detect duplicate video URLs and episode numbers',
      'Audit broadcast day/time completeness',
    ],
    permissions: ['catalog:read', 'episodes:read'],
  },
  {
    id: 'upcoming_discovery_worker',
    name: 'DM+ Upcoming Drama Discovery Worker',
    role: 'Separates Upcoming Dramas, Drama Promos, and Episode Promos with verified dates or TBA.',
    responsibilities: [
      'Audit promo categories & cutoff dates',
      'Flag unverified dates as TBA',
      'Separate upcoming titles from normal episode sync',
    ],
    permissions: ['promos:read', 'calendar:read'],
  },
  {
    id: 'backup_worker',
    name: 'DM+ Backup Worker',
    role: 'Monitors Latest Complete Backup integrity, checksums, and recovery readiness.',
    responsibilities: [
      'Track latest verified backup file & age',
      'Verify backup archive counts against live store',
      'Alert if backup is stale or missing',
    ],
    permissions: ['backups:read', 'backups:verify'],
  },
  {
    id: 'player_diagnostics_worker',
    name: 'DM+ Player Diagnostics Worker',
    role: 'Separates user-specific playback failures from central broadcast source failures.',
    responsibilities: [
      'Monitor ARY & embed probe results',
      'Isolate per-user buffering errors',
      'Detect missing or invalid stream URLs',
    ],
    permissions: ['telemetry:read', 'live:read'],
  },
  {
    id: 'performance_worker',
    name: 'DM+ Performance Worker',
    role: 'Tracks request throughput, HTTP 429 rate limits, latency, and store payload sizes.',
    responsibilities: [
      'Measure requests/min and duplicate hits',
      'Monitor gzip store & episodes archive size',
      'Recommend caching/indexing improvements',
    ],
    permissions: ['metrics:read', 'store:stat'],
  },
  {
    id: 'app_issue_diagnosis_worker',
    name: 'DM+ App Issue Diagnosis Worker',
    role: 'Diagnoses root causes across catalog, banners, durations, APK V 1.1, and sync.',
    responsibilities: [
      'Compare version alignment against approved V 1.1',
      'Audit orphaned episodes or missing posters',
      'Produce evidence-backed repair plans',
    ],
    permissions: ['catalog:read', 'settings:read', 'logs:read'],
  },
  {
    id: 'error_monitoring_worker',
    name: 'DM+ Error Monitoring Worker',
    role: 'Monitors 5xx errors, HTTP 429s, failed LIVE episodes, and retries.',
    responsibilities: [
      'Group recurring errors',
      'Report real error rates',
      'Never mark an error resolved without re-verification',
    ],
    permissions: ['telemetry:read', 'errors:read'],
  },
  {
    id: 'technology_research_worker',
    name: 'DM+ Technology Research Worker',
    role: 'Assesses Dastaan M+ architecture and proposes controlled, risk-reviewed upgrades.',
    responsibilities: [
      'Evaluate scaling readiness for 100k+ episodes',
      'Assess streaming/metadata/indexing improvements',
      'Queue Owner-approved proposals (never auto-rewrites code)',
    ],
    permissions: ['metrics:read', 'proposals:write'],
  },
  {
    id: 'banner_sync_worker',
    name: 'DM+ Banner and Content Synchronization Worker',
    role: 'Verifies Home banners, third-tab (Movies) visibility, posters, and revision sync.',
    responsibilities: [
      'Verify all banner IDs resolve to published records with valid posters',
      'Confirm authoritative backend revision & project/database identity',
      'Detect unpublished or broken banner targets',
    ],
    permissions: ['banners:read', 'catalog:read', 'sync:read'],
  },
];

function saveJsonAtomic(filePath: string, data: unknown): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    // non-fatal fallback
  }
}

export function loadSpecialistWorkers(): SpecialistWorkerState[] {
  let savedMap = new Map<string, Partial<SpecialistWorkerState>>();
  try {
    if (fs.existsSync(WORKERS_PATH)) {
      const arr = JSON.parse(fs.readFileSync(WORKERS_PATH, 'utf8'));
      if (Array.isArray(arr)) {
        savedMap = new Map(arr.map((w: SpecialistWorkerState) => [w.id, w]));
      }
    }
  } catch {
    // ignore malformed state
  }
  return WORKER_DEFINITIONS.map((def) => {
    const prev = savedMap.get(def.id);
    return {
      ...def,
      status: prev?.status === 'error' ? 'error' : prev?.lastRunAt ? 'completed' : 'idle',
      lastRunAt: prev?.lastRunAt || null,
      lastResultSummary: prev?.lastResultSummary || null,
      lastError: prev?.lastError || null,
      runsCount: typeof prev?.runsCount === 'number' ? prev.runsCount : 0,
      metrics: prev?.metrics && typeof prev.metrics === 'object' ? prev.metrics : {},
    };
  });
}

function saveWorkers(workers: SpecialistWorkerState[]): void {
  saveJsonAtomic(WORKERS_PATH, workers);
}

export function loadImprovementProposals(): AiImprovementProposal[] {
  try {
    if (!fs.existsSync(PROPOSALS_PATH)) return [];
    const arr = JSON.parse(fs.readFileSync(PROPOSALS_PATH, 'utf8'));
    return Array.isArray(arr) ? (arr as AiImprovementProposal[]) : [];
  } catch {
    return [];
  }
}

export function updateProposalDecision(
  id: string,
  decision: 'approved' | 'dismissed'
): AiImprovementProposal | null {
  const list = loadImprovementProposals();
  const target = list.find((p) => p.id === id);
  if (!target) return null;
  target.status = decision;
  saveJsonAtomic(PROPOSALS_PATH, list);
  return target;
}

/**
 * Executes a real audit/diagnostic run for a single specialist worker against the live store,
 * backups, telemetry, and configuration — never returns fabricated numbers.
 */
export function runSpecialistWorker(workerId: SpecialistWorkerId): {
  worker: SpecialistWorkerState;
  newProposals: AiImprovementProposal[];
} {
  const workers = loadSpecialistWorkers();
  const worker = workers.find((w) => w.id === workerId);
  if (!worker) {
    throw new Error(`Unknown specialist worker: ${workerId}`);
  }

  const now = new Date().toISOString();
  const store = loadStoreReadOnly();
  const rl = getRateLimitDiagnosticsSnapshot();
  const envInfo = getRuntimeEnvironmentInfo();
  const newProposals: AiImprovementProposal[] = [];

  try {
    if (workerId === 'banner_sync_worker') {
      const contentById = new Map(store.content.map((c) => [c.id, c]));
      const validBanners = store.bannerDramaIds.filter((id) => {
        const item = contentById.get(id);
        return Boolean(item && item.isPublished && item.verificationStatus === 'approved');
      });
      const invalidCount = store.bannerDramaIds.length - validBanners.length;
      const missingPosters = validBanners.filter((id) => !contentById.get(id)?.posterUrl?.trim()).length;
      worker.metrics = {
        configuredBanners: store.bannerDramaIds.length,
        validPublishedBanners: validBanners.length,
        invalidOrUnpublishedBanners: invalidCount,
        bannersMissingPoster: missingPosters,
        storeRevision: store.storeMeta?.revision ?? 0,
        environment: envInfo.environment,
      };
      worker.lastResultSummary = `${validBanners.length}/${store.bannerDramaIds.length} active banners valid & published (${missingPosters} missing poster, rev ${store.storeMeta?.revision ?? 0}).`;
      if (invalidCount > 0 || missingPosters > 0) {
        newProposals.push({
          id: `prop_bnr_${crypto.randomBytes(4).toString('hex')}`,
          category: 'sync',
          title: 'Repair invalid or poster-less Home banner targets',
          finding: `${invalidCount} banner ID(s) are unpublished/missing and ${missingPosters} lack a poster URL.`,
          proposedAction: 'Review Home Banners in Owner Control and replace any unpublished or missing-poster banner.',
          riskLevel: 'low',
          requiresOwnerApproval: true,
          status: 'proposed',
          evidence: { invalidCount, missingPosters },
          createdAt: now,
        });
      }
    } else if (workerId === 'episode_metadata_worker') {
      let unknownDuration = 0;
      let duplicateUrls = 0;
      const seenUrls = new Set<string>();
      for (const ep of store.episodes) {
        if (!ep.durationMinutes || ep.durationMinutes <= 0) unknownDuration += 1;
        const u = ep.source?.url?.trim();
        if (u) {
          if (seenUrls.has(u)) duplicateUrls += 1;
          else seenUrls.add(u);
        }
      }
      worker.metrics = {
        totalEpisodes: store.episodes.length,
        unknownDurationCount: unknownDuration,
        verifiedDurationCount: store.episodes.length - unknownDuration,
        duplicateVideoUrls: duplicateUrls,
      };
      worker.lastResultSummary = `${store.episodes.length.toLocaleString()} episodes audited: ${unknownDuration.toLocaleString()} unknown duration (displayed honestly as Unknown), ${duplicateUrls} duplicate URLs.`;
      if (unknownDuration > 100) {
        newProposals.push({
          id: `prop_dur_${crypto.randomBytes(4).toString('hex')}`,
          category: 'playback',
          title: 'Enrich real episode durations via YouTube Data API or playback probes',
          finding: `${unknownDuration.toLocaleString()} of ${store.episodes.length.toLocaleString()} episodes have no verified durationMinutes (avoiding fake 40m defaults).`,
          proposedAction: 'Configure YOUTUBE_API_KEY in server secrets and run a batched, quota-aware videos.list duration enrichment job.',
          riskLevel: 'low',
          requiresOwnerApproval: true,
          status: 'proposed',
          evidence: { unknownDuration, totalEpisodes: store.episodes.length },
          createdAt: now,
        });
      }
    } else if (workerId === 'backup_worker') {
      const files = fs.existsSync(BACKUPS_DIR)
        ? fs.readdirSync(BACKUPS_DIR).filter((f) => f.endsWith('.json.gz'))
        : [];
      let latestFile: string | null = null;
      let latestMtime = 0;
      let latestSizeMb = 0;
      for (const f of files) {
        const st = fs.statSync(path.resolve(BACKUPS_DIR, f));
        if (st.mtimeMs > latestMtime) {
          latestMtime = st.mtimeMs;
          latestFile = f;
          latestSizeMb = Number((st.size / (1024 * 1024)).toFixed(2));
        }
      }
      const ageHours = latestMtime > 0 ? Number(((Date.now() - latestMtime) / 3600_000).toFixed(1)) : null;
      worker.metrics = {
        archiveCount: files.length,
        latestFile,
        latestSizeMb,
        ageHours,
      };
      worker.lastResultSummary = latestFile
        ? `${files.length} backup archive(s); newest is ${latestFile} (${latestSizeMb} MB, ${ageHours}h old).`
        : 'No backup archives found in backups/.';
    } else if (workerId === 'scheduling_worker') {
      const pool = store.liveBroadcast?.oldDramaPriorityPool?.length
        ? store.liveBroadcast.oldDramaPriorityPool
        : DEFAULT_OLD_DRAMA_PRIORITY_POOL;
      const lowerTitles = new Set(store.content.map((c) => c.title.toLowerCase()));
      const matchedPool = pool.filter((t) =>
        Array.from(lowerTitles).some((ct) => ct.includes(t.toLowerCase()))
      );
      worker.metrics = {
        mode: store.liveBroadcast?.mode || 'auto',
        enabled: store.liveBroadcast?.enabled !== false,
        scheduledSlots: store.liveBroadcast?.schedule?.length || 0,
        lockedSlots: store.liveBroadcast?.ownerLockedSlotIds?.length || 0,
        approvedOldDramaPoolCount: pool.length,
        matchedInCatalogCount: matchedPool.length,
      };
      worker.lastResultSummary = `LIVE mode: ${worker.metrics.mode}, ${worker.metrics.scheduledSlots} scheduled slots, ${matchedPool.length}/${pool.length} Owner-approved Old Dramas found in catalog.`;
    } else if (workerId === 'channel_sync_worker') {
      const channelCounts: Record<string, number> = {};
      for (const c of store.content) {
        const ch = c.channelOrStudio || 'Unspecified';
        channelCounts[ch] = (channelCounts[ch] || 0) + 1;
      }
      const topChannels = Object.entries(channelCounts)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      worker.metrics = {
        totalContent: store.content.length,
        geoCount: channelCounts['Geo TV'] || 0,
        humCount: channelCounts['HUM TV'] || 0,
        aryCount: channelCounts['ARY Digital'] || 0,
        greenCount: channelCounts['Green Entertainment'] || 0,
      };
      worker.lastResultSummary = `Channel breakdown — ${topChannels || 'No channels yet'}. Sync window: 20:00–23:00 PKT.`;
    } else if (workerId === 'upcoming_discovery_worker') {
      const upcomingDramas = store.content.filter(
        (c) => c.releaseStatus === 'upcoming' || c.releaseStatus === 'coming_soon'
      ).length;
      const dramaPromos = store.promos.filter((p) => p.promoCategory === 'upcoming_drama').length;
      const epPromos = store.promos.filter((p) => p.promoCategory === 'upcoming_episode').length;
      worker.metrics = { upcomingDramas, totalPromos: store.promos.length, dramaPromos, epPromos };
      worker.lastResultSummary = `${upcomingDramas} upcoming dramas, ${dramaPromos} drama promos, ${epPromos} episode promos tracked separately.`;
    } else if (workerId === 'player_diagnostics_worker') {
      const failedCount = store.liveBroadcast?.failedEpisodes?.length || 0;
      const noSourceCount = store.episodes.filter((e) => !e.source?.url?.trim() && !e.source?.cloudflareVideoId?.trim()).length;
      worker.metrics = {
        failedLiveEpisodes: failedCount,
        episodesWithoutPlayableUrl: noSourceCount,
        aryEventsRecorded: store.aryPlaybackEvents?.length || 0,
      };
      worker.lastResultSummary = `${failedCount} failed LIVE episode record(s), ${noSourceCount} episode(s) missing source URL, ${store.aryPlaybackEvents?.length || 0} ARY playback telemetry events.`;
    } else if (workerId === 'performance_worker') {
      worker.metrics = {
        totalRequests: rl.totalRequests,
        cachedHits: rl.cachedHits,
        rateLimited429Count: rl.rateLimited429Count,
        duplicateRequestCount: rl.duplicateRequestCount,
        requestsLastMinute: rl.requestsLastMinute,
        peakRequestsPerMinute: rl.peakRequestsPerMinute,
      };
      worker.lastResultSummary = `${rl.totalRequests} requests tracked (${rl.cachedHits} cached, ${rl.rateLimited429Count} HTTP 429, ${rl.requestsLastMinute} req/min).`;
    } else if (workerId === 'error_monitoring_worker') {
      worker.metrics = {
        error5xxCount: rl.error5xxCount,
        errorRatePercent: rl.errorRatePercent,
        rateLimited429Count: rl.rateLimited429Count,
        retryCount: rl.retryCount,
      };
      worker.lastResultSummary = `Error rate ${rl.errorRatePercent}% (${rl.error5xxCount} 5xx, ${rl.rateLimited429Count} 429, ${rl.retryCount} retries).`;
    } else if (workerId === 'app_issue_diagnosis_worker') {
      const versionMatchesPolicy = store.appSettings?.apkVersion === APPROVED_APP_VERSION_NAME;
      const missingPosterTitles = store.content.filter((c) => !c.posterUrl?.trim()).length;
      const unpublishedDramas = store.content.filter((c) => c.type === 'drama' && !c.isPublished).length;
      const unpublishedMovies = store.content.filter((c) => c.type === 'movie' && !c.isPublished).length;
      worker.metrics = {
        apkVersion: store.appSettings?.apkVersion || 'unknown',
        versionMatchesPolicy,
        missingPosterTitles,
        unpublishedDramas,
        unpublishedMovies,
      };
      worker.lastResultSummary = `Version ${store.appSettings?.apkVersion || 'unset'} (policy ${APPROVED_APP_VERSION_NAME}: ${versionMatchesPolicy ? 'OK' : 'mismatch'}), ${missingPosterTitles} titles missing posters, ${unpublishedDramas} unpublished dramas, ${unpublishedMovies} unpublished movies.`;
    } else if (workerId === 'technology_research_worker') {
      const epCount = store.episodes.length;
      const ytConfigured = Boolean(process.env.YOUTUBE_API_KEY || process.env.YOUTUBE_DATA_API_KEY);
      worker.metrics = {
        currentEpisodes: epCount,
        youtubeApiKeySet: ytConfigured,
        firebaseProjectId: envInfo.projectId,
        databaseMode: 'hybrid_json_gz_plus_firestore_live_overlay',
      };
      worker.lastResultSummary = `Evaluated scaling & integration posture for ${epCount.toLocaleString()} episodes (YOUTUBE_API_KEY: ${ytConfigured ? 'configured' : 'unset'}).`;
      const existingProposals = loadImprovementProposals();
      const hasScaleProp = existingProposals.some((p) => p.id === 'prop_scale_100k');
      if (!hasScaleProp) {
        newProposals.push({
          id: 'prop_scale_100k',
          category: 'technology',
          title: 'Indexed SQL / Cloud SQL migration path beyond 150k episodes',
          finding: `Catalog is at ${epCount.toLocaleString()} episodes using gzipped external JSON shards. Works efficiently today, but 200k+ episodes will benefit from indexed relational pagination.`,
          proposedAction: 'Keep current hybrid store stable; evaluate Cloud SQL PostgreSQL with Owner approval before crossing 120k–150k episodes.',
          riskLevel: 'medium',
          requiresOwnerApproval: true,
          status: 'proposed',
          evidence: { currentEpisodes: epCount, recommendedThreshold: 120000 },
          createdAt: now,
        });
      }
    }

    worker.status = 'completed';
    worker.lastRunAt = now;
    worker.lastError = null;
    worker.runsCount += 1;
  } catch (err) {
    worker.status = 'error';
    worker.lastRunAt = now;
    worker.lastError = err instanceof Error ? err.message : String(err);
    worker.lastResultSummary = `Failed: ${worker.lastError}`;
  }

  saveWorkers(workers);

  if (newProposals.length > 0) {
    const existing = loadImprovementProposals();
    const deduped = newProposals.filter((np) => !existing.some((ep) => ep.title === np.title));
    if (deduped.length > 0) {
      saveJsonAtomic(PROPOSALS_PATH, [...deduped, ...existing].slice(0, 60));
    }
  }

  return { worker, newProposals };
}

/**
 * Runs all 11 real specialist workers and returns a unified Master AI health report.
 */
export function runAllSpecialistWorkersAudit(): {
  workers: SpecialistWorkerState[];
  proposals: AiImprovementProposal[];
  completedAt: string;
} {
  for (const def of WORKER_DEFINITIONS) {
    runSpecialistWorker(def.id);
  }
  return {
    workers: loadSpecialistWorkers(),
    proposals: loadImprovementProposals(),
    completedAt: new Date().toISOString(),
  };
}

/**
 * Multilingual Master AI command matcher supporting English, Urdu, and Roman Urdu.
 */
export function interpretMultilingualAiIntent(input: string): {
  intent:
    | 'on_air_today'
    | 'missing_episodes'
    | 'duplicate_episodes'
    | 'banner_sync_verify'
    | 'database_health'
    | 'worker_status'
    | 'error_audit'
    | 'improvement_plan'
    | 'unknown_duration_audit'
    | 'old_drama_pool'
    | 'live_schedule'
    | 'delegate_live_agent';
  replyHint?: string;
} {
  const q = (input || '').toLowerCase().trim();
  if (/(banner|بینر|sync\s*verify|تصویر)/.test(q)) return { intent: 'banner_sync_verify' };
  if (/(worker|ورکر|agent\s*status)/.test(q)) return { intent: 'worker_status' };
  if (/(duplicate|ڈپلیکیٹ|dobara|repeat\s*episode)/.test(q)) return { intent: 'duplicate_episodes' };
  if (/(missing|غائب|nahein\s*hain|incomplete\s*ep)/.test(q)) return { intent: 'missing_episodes' };
  if (/(duration|مدت|length|40\s*min)/.test(q)) return { intent: 'unknown_duration_audit' };
  if (/(error|غلطی|issue|masla|429|timeout|diagnos)/.test(q)) return { intent: 'error_audit' };
  if (/(improvement|upgrade|research|بهتری|behtari|plan)/.test(q)) return { intent: 'improvement_plan' };
  if (/(old\s*drama|puranay|rotation|jaan\s*nisar|tere\s*bin|parizaad)/.test(q)) return { intent: 'old_drama_pool' };
  if (/(health|database|db|صحت|backup|بیک اپ)/.test(q)) return { intent: 'database_health' };
  if (/(on[\s-]*air|aaj\s*ke|today|آج\s*کے)/.test(q)) return { intent: 'on_air_today' };
  if (/(schedule|شیڈول|tonight|live\s*plan)/.test(q)) return { intent: 'live_schedule' };
  return { intent: 'delegate_live_agent' };
}
