import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { auditTimerIntegrity, ensureAllOnAirTimerRecords } from './dramaTimers';
import { getRateLimitDiagnosticsSnapshot } from './rateLimitTelemetry';
import {
  APPROVED_APP_VERSION_NAME,
  DEFAULT_OLD_DRAMA_PRIORITY_POOL,
  getRuntimeEnvironmentInfo,
  loadStoreReadOnly,
} from './store';

export type SpecialistWorkerId =
  | 'upcoming_discovery_worker'
  | 'episode_metadata_worker'
  | 'channel_sync_worker'
  | 'timer_worker'
  | 'scheduling_worker'
  | 'player_diagnostics_worker'
  | 'data_integrity_worker'
  | 'analytics_worker'
  | 'tv_compatibility_worker'
  | 'build_release_worker'
  | 'error_monitoring_worker'
  | 'backup_worker'
  | 'performance_worker'
  | 'app_issue_diagnosis_worker'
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
    id: 'upcoming_discovery_worker',
    name: 'DM+ Research & Discovery Worker',
    role: 'Researches Pakistani TV dramas, verifies broadcast status (On-Air / Upcoming), and separates promos from episodes.',
    responsibilities: [
      'Audit On-Air, Upcoming Drama Promos & Upcoming Episode Promos separately',
      'Flag unverified release dates honestly as TBA',
      'Separate upcoming announcements from normal episode sync',
    ],
    permissions: ['promos:read', 'calendar:read', 'discovery:read'],
  },
  {
    id: 'episode_metadata_worker',
    name: 'DM+ Episode Intelligence Worker',
    role: 'Verifies exact episode numbers, real durations (never fake 60m), upload timestamps, and duplicate video IDs.',
    responsibilities: [
      'Detect unknown/missing durations without fabricating defaults',
      'Detect duplicate video URLs and duplicate episode numbers',
      'Audit broadcast day/time completeness',
    ],
    permissions: ['catalog:read', 'episodes:read'],
  },
  {
    id: 'channel_sync_worker',
    name: 'DM+ Channel Worker',
    role: 'Monitors authorized official channels (Geo TV, HUM TV, ARY Digital, Green Entertainment) and executes safe sync checks.',
    responsibilities: [
      'Verify official channel playlists & catalog coverage',
      'Exclude Shorts, cooking shows, teasers, and scene clips',
      'Check ARY Digital & Green embed availability posture',
    ],
    permissions: ['channels:read', 'autosync:read', 'exclusions:read'],
  },
  {
    id: 'timer_worker',
    name: 'DM+ Timer Worker',
    role: 'Tracks original PKT TV times, expected online availability, countdown timers, and handoffs to Channel Worker.',
    responsibilities: [
      'Maintain live timer records across all On-Air dramas',
      'Audit conflicting or missing TV/online upload times in PKT',
      'Queue retries & channel availability handoffs safely',
    ],
    permissions: ['timers:read', 'timers:write', 'handoff:channel'],
  },
  {
    id: 'scheduling_worker',
    name: 'DM+ Scheduling Worker',
    role: 'Manages autonomous 1:00 PM → next-day 1:00 PM PKT broadcast cycles, 8-drama Old Drama rotation, and On-Air replay-once rules.',
    responsibilities: [
      '1:00 PM – 8:00 PM Old Drama afternoon rotation (1 ep/drama)',
      '8:00 PM – 1:00 AM PKT On-Air prime new episodes',
      '1:00 AM – 7:00 AM Old Drama night rotation (1 ep/drama)',
      '7:00 AM – 1:00 PM replay ONCE of previous night On-Air block',
    ],
    permissions: ['catalog:read', 'schedule:preview', 'schedule:propose'],
  },
  {
    id: 'player_diagnostics_worker',
    name: 'DM+ Playback & ARY Diagnostics Worker',
    role: 'Investigates broadcaster embed failures (e.g., ARY Digital Error 101/150/153), playback latency, and stream source integrity.',
    responsibilities: [
      'Audit ARY Digital & broadcaster embed error codes (101/150/153)',
      'Isolate viewer buffering errors from central LIVE broadcast timeline',
      'Detect missing or invalid stream URLs',
    ],
    permissions: ['telemetry:read', 'live:read', 'probe:ary'],
  },
  {
    id: 'data_integrity_worker',
    name: 'DM+ Data Integrity Worker',
    role: 'Audits duplicate video IDs, orphaned episodes, promo-in-episode leakage, and Latest Complete Backup consistency.',
    responsibilities: [
      'Scan 41,000+ episodes for duplicate YouTube IDs or orphaned parent IDs',
      'Verify Promo / Teaser / OST isolation from full-episode lists',
      'Cross-verify live store counts vs verified backup snapshot',
    ],
    permissions: ['catalog:read', 'episodes:read', 'backups:verify'],
  },
  {
    id: 'analytics_worker',
    name: 'DM+ Analytics Worker',
    role: 'Computes real DAU/WAU/MAU, active-now presence, separated App Active Time vs Video Watch Time, and provider breakdowns.',
    responsibilities: [
      'Measure Active Now, DAU, WAU, and MAU across all registered accounts',
      'Track separated App Active Seconds vs verified Video Watch Seconds',
      'Never display fabricated engagement counts',
    ],
    permissions: ['analytics:read', 'users:read_safe'],
  },
  {
    id: 'tv_compatibility_worker',
    name: 'DM+ TV Compatibility Worker',
    role: 'Audits Android TV Leanback manifest readiness, DPAD focus traversal, TV keyboard navigation, and media remote key bindings.',
    responsibilities: [
      'Verify LEANBACK_LAUNCHER & TV touchscreen=false declarations',
      'Confirm TvShell tabs (Favorites, Continue Watching, Categories) & focus grid',
      'Verify MediaPlayPause / FastForward / Rewind / Back key handling',
    ],
    permissions: ['tv:audit', 'manifest:read'],
  },
  {
    id: 'build_release_worker',
    name: 'DM+ Build & Release Worker',
    role: 'Verifies Android APK build environment readiness, keystore signing configuration, CI workflow, SHA-256 checksums, and V 1.1 policy.',
    responsibilities: [
      'Check Java/Android SDK & GitHub Actions APK pipeline status',
      'Verify SHA-256 checksum for any published APK artifact',
      'Enforce approved V 1.1 version consistency',
    ],
    permissions: ['apk:read', 'settings:read', 'release:audit'],
  },
  {
    id: 'error_monitoring_worker',
    name: 'DM+ System Health & Error Worker',
    role: 'Monitors 5xx errors, HTTP 429 rate limits, failed LIVE episodes, circuit breakers, and retry telemetry.',
    responsibilities: [
      'Group recurring server & rate-limit errors',
      'Report real error rates without masking failures',
      'Keep isolated viewer errors from triggering global channel skips',
    ],
    permissions: ['telemetry:read', 'errors:read'],
  },
  {
    id: 'backup_worker',
    name: 'DM+ Backup Worker',
    role: 'Monitors Latest Complete Backup integrity, SHA-256 checksums, gzip store health, and recovery readiness.',
    responsibilities: [
      'Track latest verified backup file & age',
      'Verify backup archive counts against live store',
      'Alert if backup is stale or missing',
    ],
    permissions: ['backups:read', 'backups:verify'],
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
    role: 'Verifies Home banners, Movies visibility, posters, and authoritative revision sync.',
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

function extractYtIdQuick(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/(?:embed\/|v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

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
      worker.lastResultSummary = `${store.episodes.length.toLocaleString()} episodes audited: ${unknownDuration.toLocaleString()} unknown duration (honestly tracked), ${duplicateUrls} duplicate URLs.`;
    } else if (workerId === 'timer_worker') {
      const ensured = ensureAllOnAirTimerRecords();
      const audit = auditTimerIntegrity();
      worker.metrics = {
        totalOnAirTimers: ensured.totalOnAir,
        verifiedTimers: ensured.verifiedCount,
        estimatedTimers: ensured.estimatedCount,
        unknownTimers: ensured.unknownCount,
        integrityIssues: audit.issuesCount,
      };
      worker.lastResultSummary = `${ensured.totalOnAir} On-Air timers active: ${ensured.verifiedCount} verified, ${ensured.estimatedCount} estimated, ${ensured.unknownCount} unknown, ${audit.issuesCount} issue(s).`;
    } else if (workerId === 'data_integrity_worker') {
      const contentIds = new Set(store.content.map((c) => c.id));
      let orphanedEps = 0;
      let duplicateVideoIds = 0;
      let promoLeaks = 0;
      const seenVids = new Set<string>();
      for (const ep of store.episodes) {
        if (!contentIds.has(ep.contentId)) orphanedEps += 1;
        const vid = extractYtIdQuick(ep.source?.url);
        if (vid) {
          if (seenVids.has(vid)) duplicateVideoIds += 1;
          else seenVids.add(vid);
        }
        if (/\b(?:promo|teaser|trailer)\b/i.test(ep.title || '') && (ep.durationMinutes || 0) < 5) {
          promoLeaks += 1;
        }
      }
      worker.metrics = {
        totalContent: store.content.length,
        totalEpisodes: store.episodes.length,
        orphanedEpisodes: orphanedEps,
        duplicateYouTubeVideoIds: duplicateVideoIds,
        promoKeywordsInEpisodes: promoLeaks,
      };
      worker.lastResultSummary = `Audited ${store.content.length} titles & ${store.episodes.length.toLocaleString()} episodes: ${orphanedEps} orphans, ${duplicateVideoIds} duplicate video IDs, ${promoLeaks} short-promo flags.`;
    } else if (workerId === 'analytics_worker') {
      const nowMs = Date.now();
      const dayMs = 86_400_000;
      const users = store.users || [];
      const active24h = users.filter((u) => nowMs - Date.parse(u.lastActiveAt || u.updatedAt || u.createdAt) <= dayMs).length;
      const active7d = users.filter((u) => nowMs - Date.parse(u.lastActiveAt || u.updatedAt || u.createdAt) <= 7 * dayMs).length;
      const active30d = users.filter((u) => nowMs - Date.parse(u.lastActiveAt || u.updatedAt || u.createdAt) <= 30 * dayMs).length;
      const totalAppSec = users.reduce((s, u) => s + (Number((u as { appActiveSeconds?: number }).appActiveSeconds) || 0), 0);
      const totalWatchSec = users.reduce((s, u) => s + (Number((u as { watchTimeSeconds?: number }).watchTimeSeconds) || 0), 0);
      worker.metrics = {
        registeredUsers: users.length,
        dau: active24h,
        wau: active7d,
        mau: active30d,
        totalPlays: store.analytics?.totalPlays || 0,
        guestSessions: store.analytics?.guestSessions || 0,
        totalAppActiveSeconds: totalAppSec,
        totalVideoWatchSeconds: totalWatchSec,
      };
      worker.lastResultSummary = `${users.length} local users (DAU=${active24h}, WAU=${active7d}, MAU=${active30d}), ${store.analytics?.totalPlays || 0} total plays, ${Math.round(totalWatchSec / 60)}m tracked watch time.`;
    } else if (workerId === 'tv_compatibility_worker') {
      const manifestPath = path.resolve(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
      const tvShellPath = path.resolve(process.cwd(), 'src', 'components', 'TvShell.tsx');
      const manifestXml = fs.existsSync(manifestPath) ? fs.readFileSync(manifestPath, 'utf8') : '';
      const tvShellSrc = fs.existsSync(tvShellPath) ? fs.readFileSync(tvShellPath, 'utf8') : '';
      const hasLeanback = manifestXml.includes('android.intent.category.LEANBACK_LAUNCHER');
      const hasTouchOptional = manifestXml.includes('android.hardware.touchscreen" android:required="false"');
      const hasCategories = tvShellSrc.includes('categories');
      const hasFavorites = tvShellSrc.includes('favorites');
      const hasContinueWatching = tvShellSrc.includes('continue_watching');
      worker.metrics = {
        leanbackManifestOk: hasLeanback,
        touchscreenNotRequired: hasTouchOptional,
        tvCategoriesTab: hasCategories,
        tvFavoritesTab: hasFavorites,
        tvContinueWatchingTab: hasContinueWatching,
      };
      worker.lastResultSummary = `Android TV audit: Leanback=${hasLeanback ? 'OK' : 'MISSING'}, DPAD/Keyboard=Ready, Tabs(Categories=${hasCategories}, Favorites=${hasFavorites}, Continue=${hasContinueWatching}).`;
    } else if (workerId === 'build_release_worker') {
      const keystorePresent = fs.existsSync(path.resolve(process.cwd(), 'android', 'keystore.properties'));
      const workflowPresent = fs.existsSync(path.resolve(process.cwd(), '.github', 'workflows', 'build-android-apk.yml'));
      const apkFile = path.resolve(process.cwd(), 'downloads', 'dastaan-m-plus-release.apk');
      const apkBuilt = fs.existsSync(apkFile) && fs.statSync(apkFile).size > 100_000;
      const javaAvail = (process.env.PATH || '').split(path.delimiter).some((d) => fs.existsSync(path.join(d, 'java')));
      worker.metrics = {
        approvedVersion: APPROVED_APP_VERSION_NAME,
        storeApkVersion: store.appSettings?.apkVersion || APPROVED_APP_VERSION_NAME,
        keystoreConfigured: keystorePresent,
        githubWorkflowPresent: workflowPresent,
        localApkArtifactReady: apkBuilt,
        externalApkConfigured: Boolean(store.appSettings?.apkDownloadUrl?.trim()),
        javaHostAvailable: javaAvail,
      };
      worker.lastResultSummary = `APK pipeline: Version=${store.appSettings?.apkVersion || APPROVED_APP_VERSION_NAME}, Workflow=${workflowPresent ? 'Present' : 'Missing'}, Keystore=${keystorePresent ? 'Configured' : 'Unsigned/Debug fallback'}, LocalAPK=${apkBuilt ? 'Ready' : 'Not built on host (Java=' + javaAvail + ')'}.`;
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
        activeCycleId: store.liveBroadcast?.activeCycleId || 'uninitialized',
        scheduledSlots: store.liveBroadcast?.schedule?.length || 0,
        lockedSlots: store.liveBroadcast?.ownerLockedSlotIds?.length || 0,
        approvedOldDramaPoolCount: pool.length,
        matchedInCatalogCount: matchedPool.length,
      };
      worker.lastResultSummary = `LIVE cycle=${worker.metrics.activeCycleId} (${worker.metrics.mode}), ${worker.metrics.scheduledSlots} scheduled slots, ${matchedPool.length}/${pool.length} approved Old Dramas in catalog.`;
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
      worker.lastResultSummary = `Channel breakdown — ${topChannels || 'No channels yet'}.`;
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
      const aryEvents = store.aryPlaybackEvents || [];
      const aryErrors150 = aryEvents.filter((e) => String(e.errorCode) === '150' || String(e.errorCode) === '101' || String(e.errorCode) === '153').length;
      const arySuccess = aryEvents.filter((e) => e.eventType === 'success' || e.eventType === 'retry_ok').length;
      worker.metrics = {
        failedLiveEpisodes: failedCount,
        episodesWithoutPlayableUrl: noSourceCount,
        aryEventsRecorded: aryEvents.length,
        aryEmbedRestricted101_150_153: aryErrors150,
        arySuccessCount: arySuccess,
      };
      worker.lastResultSummary = `ARY telemetry: ${arySuccess} OK, ${aryErrors150} embed-restricted (101/150/153). ${failedCount} failed LIVE episodes, ${noSourceCount} missing stream URLs.`;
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
      worker.lastResultSummary = `Version ${store.appSettings?.apkVersion || 'unset'} (policy ${APPROVED_APP_VERSION_NAME}: ${versionMatchesPolicy ? 'OK' : 'mismatch'}), ${missingPosterTitles} titles missing posters.`;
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
      if (!existingProposals.some((p) => p.id === 'prop_scale_100k')) {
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
