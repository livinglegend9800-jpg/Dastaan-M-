import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type {
  ActorProfileRecord,
  AryPlaybackEvent,
  AryProbeResultItem,
  AuditLogEntry,
  Episode,
  LiveBroadcastConfig,
  LiveChannel,
  MediaContent,
  MediaSourceRecord,
  NotificationItem,
  PromoCategory,
  PromoPlaylistSource,
  SmartCollection,
  Top10SuggestedConfig,
  UpcomingPromo,
  UploadJobItem,
  UrlHealthRecord,
  UserNotificationRecord,
  UserPreferences,
  UserRatingItem,
  WatchHistoryItem,
  WatchlistItem,
} from '../src/types';

export interface StoredUser {
  uid: string;
  email: string;
  displayName: string;
  passwordHash: string;
  emailVerified: boolean;
  authProvider?: 'custom' | 'firebase_google';
  customUsernameSet?: boolean;
  lastUsernameChangedAt?: string;
  preferences: UserPreferences;
  watchlist: WatchlistItem[];
  history: WatchHistoryItem[];
  ratings?: UserRatingItem[];
  userNotifications?: UserNotificationRecord[];
  lastActiveAt?: string;
  lastLoginAt?: string;
  loginCount?: number;
  lastInactivityReminderAt?: string;
  appActiveSeconds?: number;
  watchTimeSeconds?: number;
  dailyMetrics?: Record<string, { appSeconds: number; watchSeconds: number; plays: number }>;
  createdAt: string;
  updatedAt: string;
}

export interface PendingOtpRecord {
  email: string;
  purpose: 'verify_email' | 'password_reset';
  codeHash: string;
  expiresAt: number;
  resendAvailableAt: number;
  attemptsRemaining: number;
  pendingUserPayload?: {
    uid: string;
    displayName: string;
    passwordHash: string;
  };
}

export interface AppSettings {
  apkDownloadUrl: string;
  apkVersion: string;
  apkReleaseNotes?: string;
  apkUpdatedAt?: string;
  minSupportedVersion?: string;
  updatePolicy?: 'optional' | 'forced';
  allowGuestLivePlayback?: boolean;
  apkSha256?: string;
  apkSizeBytes?: number;
}

export interface StoreMeta {
  revision: number;
  environment: 'production' | 'preview' | 'local';
  serviceName: string;
  projectId: string;
  databaseId: string;
  schemaVersion: number;
  lastModifiedAt: string;
  lastModifiedBy: string;
  lastModifiedOrigin: 'production' | 'preview' | 'local' | 'sync_apply' | 'migration';
}

export interface AppStoreData {
  version: number;
  lastMigrationStatus?: string;
  storeMeta?: StoreMeta;
  adminCredential: {
    passwordHash: string;
    claimedAt: string;
    overriddenByOwner?: boolean;
  } | null;
  users: StoredUser[];
  otps: PendingOtpRecord[];
  content: MediaContent[];
  episodes: Episode[];
  promos: UpcomingPromo[];
  promoPlaylistSources?: PromoPlaylistSource[];
  channels: LiveChannel[];
  bannerDramaIds: string[];
  appSettings: AppSettings;
  notifications: NotificationItem[];
  collections?: SmartCollection[];
  auditLogs: AuditLogEntry[];
  uploadJobs: UploadJobItem[];
  urlHealthChecks?: UrlHealthRecord[];
  actorProfiles?: Record<string, ActorProfileRecord>;
  mediaSources?: MediaSourceRecord[];
  /** Server-side-only API credentials keyed by sourceId (NEVER serialized to public or admin GET responses). */
  sourceSecrets?: Record<string, string>;
  /** Top 10 Suggested Dramas configuration (Auto vs Manual mode persisted in backend). */
  top10SuggestedConfig?: Top10SuggestedConfig;
  /** Permanent DASTAAN M+ LIVE digital broadcast scheduler configuration & history. */
  liveBroadcast?: LiveBroadcastConfig;
  /** Rolling ARY Digital playback telemetry events for Owner Health diagnostics. */
  aryPlaybackEvents?: AryPlaybackEvent[];
  /** Latest real server-side ARY oEmbed availability probe results. */
  aryLastProbeResults?: AryProbeResultItem[];
  aryLastProbedAt?: string;
  /** When true, full episodes array is stored losslessly in data/dastaan-episodes.json.gz to keep store slim. */
  episodesExternal?: boolean;
  analytics: {
    guestSessions: number;
    totalPlays: number;
    dailyMetrics?: Record<
      string,
      { appSeconds: number; watchSeconds: number; plays: number; guestActiveSessions: number }
    >;
    recentPlayEvents: {
      contentId: string;
      episodeId?: string;
      title: string;
      isGuest: boolean;
      viewerKey?: string;
      timestamp: string;
    }[];
  };
}

export const CURRENT_STORE_SCHEMA_VERSION = 3;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'dastaan-store.json');
const EPISODES_GZ_PATH = path.resolve(DATA_DIR, 'dastaan-episodes.json.gz');
const SHADOW_STORE_PATH = path.resolve(DATA_DIR, 'dastaan-store.shadow.json');
const SHADOW_STORE_GZ_PATH = path.resolve(DATA_DIR, 'dastaan-store.shadow.json.gz');
const BACKUPS_DIR = path.resolve(process.cwd(), 'backups');
const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const AUTO_SYNC_JOBS_PATH = path.resolve(DATA_DIR, 'autosync-jobs.json');
const FIREBASE_CONFIG_PATH = path.resolve(process.cwd(), 'firebase-applet-config.json');

let cachedRuntimeEnvInfo: {
  environment: 'production' | 'preview' | 'local';
  serviceName: string;
  projectId: string;
  databaseId: string;
} | null = null;

export function getRuntimeEnvironmentInfo(): {
  environment: 'production' | 'preview' | 'local';
  serviceName: string;
  projectId: string;
  databaseId: string;
} {
  if (cachedRuntimeEnvInfo) return cachedRuntimeEnvInfo;
  const serviceName = String(process.env.K_SERVICE || '').trim();
  const environment: 'production' | 'preview' | 'local' = serviceName.startsWith('ais-pre-')
    ? 'production'
    : serviceName.startsWith('ais-dev-')
      ? 'preview'
      : process.env.NODE_ENV === 'production'
        ? 'production'
        : 'local';
  let projectId = '';
  let databaseId = '';
  try {
    if (fs.existsSync(FIREBASE_CONFIG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(FIREBASE_CONFIG_PATH, 'utf8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      projectId = String(cfg.projectId || '').trim();
      databaseId = String(cfg.firestoreDatabaseId || '').trim();
    }
  } catch {
    // ignore missing config
  }
  cachedRuntimeEnvInfo = { environment, serviceName, projectId, databaseId };
  return cachedRuntimeEnvInfo;
}

if (
  !STORE_PATH.startsWith(DATA_DIR + path.sep) ||
  !EPISODES_GZ_PATH.startsWith(DATA_DIR + path.sep) ||
  !SHADOW_STORE_PATH.startsWith(DATA_DIR + path.sep) ||
  !SHADOW_STORE_GZ_PATH.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid store path resolution');
}

// Fast mtime/size-validated memory cache so repeated reads never re-parse multi-MB JSON/gzip files
let storeCache: { data: AppStoreData; mtimeMs: number; size: number; epMtimeMs: number; epSize: number } | null = null;

function readFileTextMaybeGz(filePath: string): string {
  const buf = fs.readFileSync(filePath);
  if (filePath.endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)) {
    return zlib.gunzipSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

function hydrateExternalEpisodes(obj: Partial<AppStoreData>): Partial<AppStoreData> {
  const shouldLoadExternal =
    Boolean(obj.episodesExternal) ||
    ((!Array.isArray(obj.episodes) || obj.episodes.length === 0) && fs.existsSync(EPISODES_GZ_PATH));
  if (shouldLoadExternal && fs.existsSync(EPISODES_GZ_PATH)) {
    const rawEps = readFileTextMaybeGz(EPISODES_GZ_PATH);
    const parsedEps = JSON.parse(rawEps) as unknown;
    if (Array.isArray(parsedEps)) {
      return { ...obj, episodes: parsedEps as Episode[], episodesExternal: true };
    }
  }
  return obj;
}

function readFileStatSafe(fp: string): { mtimeMs: number; size: number } | null {
  try {
    const st = fs.statSync(fp);
    return st.isFile() ? { mtimeMs: st.mtimeMs, size: st.size } : null;
  } catch {
    return null;
  }
}

export function getStoreFileStats(): { sizeBytes: number; mtimeMs: number } | null {
  const st = readFileStatSafe(STORE_PATH);
  const epSt = readFileStatSafe(EPISODES_GZ_PATH);
  if (!st) return null;
  return {
    sizeBytes: st.size + (epSt?.size || 0),
    mtimeMs: Math.max(st.mtimeMs, epSt?.mtimeMs || 0),
  };
}

export function getDataDirPath(): string {
  return DATA_DIR;
}

export function getStoreFilePath(): string {
  return STORE_PATH;
}

export function getEpisodesFilePath(): string {
  return EPISODES_GZ_PATH;
}

export function getShadowStoreFilePath(): string {
  return fs.existsSync(SHADOW_STORE_GZ_PATH) ? SHADOW_STORE_GZ_PATH : SHADOW_STORE_PATH;
}

export function getMediaDirPath(): string {
  return MEDIA_DIR;
}

export const APPROVED_APP_VERSION_NAME = 'V 1.1';

export const DEFAULT_OLD_DRAMA_PRIORITY_POOL: string[] = [
  'Jaan Nisar',
  'Tere Bin',
  'Kaffara',
  'Nashtar',
  'Ishq Murshid',
  'Parizaad',
  'Ehd-e-Wafa',
  'Jin Ki Shadi Un Ki Shadi',
  'Raja Rani',
];

const DEFAULT_APP_SETTINGS: AppSettings = {
  apkDownloadUrl: '',
  apkVersion: APPROVED_APP_VERSION_NAME,
  apkReleaseNotes: '',
  updatePolicy: 'optional',
  allowGuestLivePlayback: true,
};

const DEFAULT_STORE: AppStoreData = {
  version: CURRENT_STORE_SCHEMA_VERSION,
  lastMigrationStatus: `Schema v${CURRENT_STORE_SCHEMA_VERSION} initialized`,
  adminCredential: null,
  users: [],
  otps: [],
  content: [],
  episodes: [],
  promos: [],
  promoPlaylistSources: [],
  channels: [],
  bannerDramaIds: [],
  appSettings: { ...DEFAULT_APP_SETTINGS },
  notifications: [],
  auditLogs: [],
  uploadJobs: [],
  top10SuggestedConfig: {
    mode: 'auto',
    dramaIds: [],
  },
  liveBroadcast: {
    channelId: 'ch_dastaan_live',
    channelName: 'DASTAAN M+ LIVE',
    mode: 'auto',
    enabled: true,
    broadcastRightsConfirmed: false,
    broadcastRightsNote: 'Owner must verify broadcast/embedding rights for each scheduled source before external redistribution.',
    currentEpisodeId: null,
    currentContentId: null,
    currentStartedAt: null,
    manualQueueEpisodeIds: [],
    schedule: [],
    autoIncludeChannels: [],
    autoCursorIndex: 0,
    satelliteReadyMeta: {
      feedFormat: 'HLS / Adaptive Web Stream (MPEG-TS / SRT ready)',
      targetTransport: 'Digital OTT (Future DTH/Cable/IPTV Playout Compatible)',
      slateFallbackEnabled: true,
      epgEnabled: true,
      notes: 'Architecture separates schedule/EPG control from delivery transport so future licensed satellite/cable playout encoders can consume the same schedule API.',
    },
    history: [],
    updatedAt: new Date(0).toISOString(),
  },
  aryPlaybackEvents: [],
  aryLastProbeResults: [],
  analytics: {
    guestSessions: 0,
    totalPlays: 0,
    dailyMetrics: {},
    recentPlayEvents: [],
  },
};

// Serialized async mutex preventing concurrent read-modify-write races across workers
let storeLockChain: Promise<void> = Promise.resolve();

export async function withStoreLock<T>(task: () => Promise<T> | T): Promise<T> {
  const previous = storeLockChain;
  let release!: () => void;
  storeLockChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous.catch(() => {});
  try {
    return await task();
  } finally {
    release();
  }
}

function inferPromoCategoryFallback(promo: Partial<UpcomingPromo>): PromoCategory {
  if (promo.promoCategory === 'upcoming_drama' || promo.promoCategory === 'upcoming_episode') {
    return promo.promoCategory;
  }
  const text = `${promo.title || ''} ${promo.description || ''}`.toLowerCase();
  if (
    typeof promo.episodeNumber === 'number' &&
    Number.isFinite(promo.episodeNumber) &&
    promo.episodeNumber > 0
  ) {
    return 'upcoming_episode';
  }
  if (
    /\b(ep|episode|qist)\s*\d+/i.test(text) ||
    /\b(next episode|upcoming episode|last episode|mega episode|2nd last episode)\b/i.test(text)
  ) {
    return 'upcoming_episode';
  }
  if (
    /\b(new drama|upcoming drama|coming soon|first look|grand entry|new serial|drama promo)\b/i.test(
      text
    )
  ) {
    return 'upcoming_drama';
  }
  return promo.linkedEpisodeId || promo.contentId ? 'upcoming_episode' : 'upcoming_drama';
}

export function migrateStoreData(parsed: Partial<AppStoreData>): AppStoreData {
  const isLegacyDemo = (item: unknown): boolean =>
    Boolean((item as { isDemonstration?: boolean } | null)?.isDemonstration);

  const cleanContent = Array.isArray(parsed.content)
    ? parsed.content
        .filter((c) => c && typeof c === 'object' && !isLegacyDemo(c))
        .map((c) => ({
          ...c,
          genres: Array.isArray(c.genres) ? c.genres : [],
          cast: Array.isArray(c.cast) ? c.cast : [],
          audioLanguages: Array.isArray(c.audioLanguages) ? c.audioLanguages : [],
          subtitleLanguages: Array.isArray(c.subtitleLanguages) ? c.subtitleLanguages : [],
          viewCount: typeof c.viewCount === 'number' && Number.isFinite(c.viewCount) ? c.viewCount : 0,
        }))
    : [];

  const cleanEpisodes = Array.isArray(parsed.episodes)
    ? parsed.episodes.filter((e) => e && typeof e === 'object' && !isLegacyDemo(e))
    : [];
  const cleanPromos = Array.isArray(parsed.promos)
    ? parsed.promos
        .filter((p) => p && typeof p === 'object' && !isLegacyDemo(p))
        .map((p) => ({
          ...p,
          promoCategory: inferPromoCategoryFallback(p),
        }))
    : [];
  const cleanPromoPlaylists: PromoPlaylistSource[] = Array.isArray(parsed.promoPlaylistSources)
    ? parsed.promoPlaylistSources.filter(
        (src): src is PromoPlaylistSource =>
          Boolean(src && typeof src === 'object' && typeof src.playlistUrl === 'string')
      )
    : [];
  const cleanChannels = Array.isArray(parsed.channels)
    ? parsed.channels.filter((ch) => ch && typeof ch === 'object' && !isLegacyDemo(ch))
    : [];

  const validContentIds = new Set(cleanContent.map((c) => c.id));
  const bannerDramaIds = Array.isArray(parsed.bannerDramaIds)
    ? parsed.bannerDramaIds.filter((id) => typeof id === 'string' && validContentIds.has(id))
    : cleanContent.filter((c) => Boolean(c.isFeatured)).map((c) => c.id);

  const prevVersion = typeof parsed.version === 'number' ? parsed.version : 1;
  const migrationNote =
    prevVersion < CURRENT_STORE_SCHEMA_VERSION
      ? `Migrated v${prevVersion} -> v${CURRENT_STORE_SCHEMA_VERSION} cleanly`
      : parsed.lastMigrationStatus || `Schema v${CURRENT_STORE_SCHEMA_VERSION} healthy`;

  return {
    ...structuredClone(DEFAULT_STORE),
    ...parsed,
    version: CURRENT_STORE_SCHEMA_VERSION,
    lastMigrationStatus: migrationNote,
    users: Array.isArray(parsed.users) ? parsed.users : [],
    otps: Array.isArray(parsed.otps) ? parsed.otps : [],
    content: cleanContent,
    episodes: cleanEpisodes,
    promos: cleanPromos,
    promoPlaylistSources: cleanPromoPlaylists,
    channels: cleanChannels,
    bannerDramaIds,
    appSettings: {
      ...DEFAULT_APP_SETTINGS,
      ...(parsed.appSettings || {}),
    },
    notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
    collections: Array.isArray(parsed.collections) ? parsed.collections : [],
    auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
    uploadJobs: Array.isArray(parsed.uploadJobs) ? parsed.uploadJobs : [],
    urlHealthChecks: Array.isArray(parsed.urlHealthChecks) ? parsed.urlHealthChecks : [],
    top10SuggestedConfig:
      parsed.top10SuggestedConfig &&
      typeof parsed.top10SuggestedConfig === 'object' &&
      (parsed.top10SuggestedConfig.mode === 'auto' || parsed.top10SuggestedConfig.mode === 'manual')
        ? {
            mode: parsed.top10SuggestedConfig.mode,
            dramaIds: Array.isArray(parsed.top10SuggestedConfig.dramaIds)
              ? parsed.top10SuggestedConfig.dramaIds.filter((id) => typeof id === 'string')
              : [],
            updatedAt: parsed.top10SuggestedConfig.updatedAt,
          }
        : { mode: 'auto', dramaIds: [] },
    liveBroadcast:
      parsed.liveBroadcast && typeof parsed.liveBroadcast === 'object'
        ? {
            ...structuredClone(DEFAULT_STORE.liveBroadcast!),
            ...parsed.liveBroadcast,
            channelId: 'ch_dastaan_live',
            channelName: 'DASTAAN M+ LIVE',
            mode: parsed.liveBroadcast.mode === 'manual' ? 'manual' : 'auto',
            enabled: parsed.liveBroadcast.enabled !== false,
            broadcastRightsConfirmed: Boolean(parsed.liveBroadcast.broadcastRightsConfirmed),
            manualQueueEpisodeIds: Array.isArray(parsed.liveBroadcast.manualQueueEpisodeIds)
              ? parsed.liveBroadcast.manualQueueEpisodeIds.filter((id) => typeof id === 'string')
              : [],
            schedule: Array.isArray(parsed.liveBroadcast.schedule)
              ? parsed.liveBroadcast.schedule.filter((item) => item && typeof item === 'object')
              : [],
            autoIncludeChannels: Array.isArray(parsed.liveBroadcast.autoIncludeChannels)
              ? parsed.liveBroadcast.autoIncludeChannels.filter((c) => typeof c === 'string')
              : [],
            autoCursorIndex:
              typeof parsed.liveBroadcast.autoCursorIndex === 'number' &&
              Number.isFinite(parsed.liveBroadcast.autoCursorIndex)
                ? Math.max(0, Math.floor(parsed.liveBroadcast.autoCursorIndex))
                : 0,
            satelliteReadyMeta: {
              ...structuredClone(DEFAULT_STORE.liveBroadcast!.satelliteReadyMeta),
              ...(parsed.liveBroadcast.satelliteReadyMeta || {}),
            },
            history: Array.isArray(parsed.liveBroadcast.history)
              ? parsed.liveBroadcast.history.slice(0, 60)
              : [],
          }
        : structuredClone(DEFAULT_STORE.liveBroadcast!),
    aryPlaybackEvents: Array.isArray(parsed.aryPlaybackEvents)
      ? parsed.aryPlaybackEvents.slice(0, 250)
      : [],
    aryLastProbeResults: Array.isArray(parsed.aryLastProbeResults)
      ? parsed.aryLastProbeResults.slice(0, 100)
      : [],
    aryLastProbedAt: typeof parsed.aryLastProbedAt === 'string' ? parsed.aryLastProbedAt : undefined,
    analytics: {
      ...DEFAULT_STORE.analytics,
      ...(parsed.analytics || {}),
      recentPlayEvents: Array.isArray(parsed.analytics?.recentPlayEvents)
        ? parsed.analytics!.recentPlayEvents
        : [],
    },
  };
}

export function validateStoreStructure(
  candidate: unknown
): { ok: boolean; errors: string[]; data?: AppStoreData } {
  const errors: string[] = [];
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, errors: ['Store root payload must be a JSON object.'] };
  }
  const obj = candidate as Partial<AppStoreData>;
  if (!Array.isArray(obj.users)) errors.push('Missing or invalid users array.');
  if (!Array.isArray(obj.content)) errors.push('Missing or invalid content array.');
  if (!Array.isArray(obj.episodes)) errors.push('Missing or invalid episodes array.');
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    errors: [],
    data: migrateStoreData(obj),
  };
}

function tryReadValidStoreFromFile(filePath: string, withExternalEpisodes = false): AppStoreData | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = readFileTextMaybeGz(filePath);
    if (!raw.trim()) return null;
    const parsed = JSON.parse(raw) as unknown;
    const hydrated =
      withExternalEpisodes && parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? hydrateExternalEpisodes(parsed as Partial<AppStoreData>)
        : parsed;
    const checked = validateStoreStructure(hydrated);
    if (!checked.ok || !checked.data) return null;
    return checked.data;
  } catch {
    return null;
  }
}

function scorePopulatedStore(s: AppStoreData): number {
  return (
    s.content.length * 100 +
    s.episodes.length * 5 +
    s.promos.length * 5 +
    s.channels.length * 10 +
    (s.promoPlaylistSources?.length || 0) * 10 +
    s.users.length * 2 +
    (s.adminCredential?.passwordHash ? 5 : 0)
  );
}

function recoverStoreFromShadowOrBackups(): { data: AppStoreData; recoveredFrom: string } | null {
  const candidates: { name: string; full: string; mtimeMs: number; score: number; data: AppStoreData }[] = [];

  for (const sp of [SHADOW_STORE_GZ_PATH, SHADOW_STORE_PATH]) {
    const shadow = tryReadValidStoreFromFile(sp);
    if (shadow) {
      let mtime = 0;
      try {
        mtime = fs.statSync(sp).mtimeMs;
      } catch {
        mtime = 0;
      }
      candidates.push({
        name: path.basename(sp),
        full: sp,
        mtimeMs: mtime,
        score: scorePopulatedStore(shadow),
        data: shadow,
      });
    }
  }

  if (fs.existsSync(BACKUPS_DIR)) {
    try {
      const files = fs
        .readdirSync(BACKUPS_DIR)
        .filter(
          (name) =>
            (name.endsWith('.json') || name.endsWith('.json.gz')) &&
            name !== 'manifest.json' &&
            name !== 'primary-backup-meta.json' &&
            !name.startsWith('pre-master-upgrade-jobs-') &&
            !name.endsWith('.tmp')
        );
      for (const name of files) {
        const full = path.resolve(BACKUPS_DIR, name);
        if (!full.startsWith(BACKUPS_DIR + path.sep)) continue;
        try {
          const stat = fs.statSync(full);
          if (!stat.isFile() || stat.size === 0) continue;
          const rawParsed = JSON.parse(readFileTextMaybeGz(full)) as unknown;
          // Support both raw AppStoreData and wrapped CompleteBackupEnvelope ({ store: AppStoreData })
          const maybeEnvelope =
            rawParsed && typeof rawParsed === 'object' && 'store' in rawParsed
              ? (rawParsed as { store: unknown }).store
              : rawParsed;
          const checked = validateStoreStructure(maybeEnvelope);
          if (checked.ok && checked.data) {
            const isPrimaryFile =
              name === 'latest-complete-backup.json.gz' || name === 'latest-complete-backup.json';
            candidates.push({
              name,
              full,
              mtimeMs: stat.mtimeMs,
              score: scorePopulatedStore(checked.data) + (isPrimaryFile ? 1 : 0),
              data: checked.data,
            });
          }
        } catch {
          // ignore unreadable candidate
        }
      }
    } catch {
      // ignore directory recovery errors
    }
  }

  if (candidates.length === 0) return null;
  // Prefer most populated store first; break ties by newest mtime
  candidates.sort((a, b) => b.score - a.score || b.mtimeMs - a.mtimeMs);
  return { data: candidates[0].data, recoveredFrom: candidates[0].name };
}

export function loadStoreReadOnly(): AppStoreData {
  const st = readFileStatSafe(STORE_PATH);
  const epSt = readFileStatSafe(EPISODES_GZ_PATH);
  const epMtimeMs = epSt?.mtimeMs || 0;
  const epSize = epSt?.size || 0;
  if (
    storeCache &&
    st &&
    storeCache.mtimeMs === st.mtimeMs &&
    storeCache.size === st.size &&
    storeCache.epMtimeMs === epMtimeMs &&
    storeCache.epSize === epSize
  ) {
    return storeCache.data;
  }
  const loaded = loadStore();
  const afterSt = readFileStatSafe(STORE_PATH);
  const afterEp = readFileStatSafe(EPISODES_GZ_PATH);
  if (afterSt) {
    storeCache = {
      data: loaded,
      mtimeMs: afterSt.mtimeMs,
      size: afterSt.size,
      epMtimeMs: afterEp?.mtimeMs || 0,
      epSize: afterEp?.size || 0,
    };
  }
  return loaded;
}

export function loadStore(): AppStoreData {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(STORE_PATH)) {
      const recovered = recoverStoreFromShadowOrBackups();
      if (recovered) {
        console.warn(`[DLP] Primary store missing; recovered from ${recovered.recoveredFrom}.`);
        recovered.data.lastMigrationStatus = `Auto-recovered from ${recovered.recoveredFrom}`;
        saveStore(recovered.data, { allowEmpty: true, allowCatalogDrop: true });
        return recovered.data;
      }
      fs.writeFileSync(STORE_PATH, JSON.stringify(DEFAULT_STORE, null, 2), 'utf8');
      return structuredClone(DEFAULT_STORE);
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    if (!raw.trim()) {
      throw new Error('Store file is empty.');
    }
    const parsed = JSON.parse(raw) as unknown;
    const hydrated =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? hydrateExternalEpisodes(parsed as Partial<AppStoreData>)
        : parsed;
    const checked = validateStoreStructure(hydrated);
    if (!checked.ok || !checked.data) {
      throw new Error(`Invalid primary store: ${checked.errors.join(' ')}`);
    }
    const currentSt = readFileStatSafe(STORE_PATH);
    const currentEp = readFileStatSafe(EPISODES_GZ_PATH);
    if (currentSt) {
      storeCache = {
        data: checked.data,
        mtimeMs: currentSt.mtimeMs,
        size: currentSt.size,
        epMtimeMs: currentEp?.mtimeMs || 0,
        epSize: currentEp?.size || 0,
      };
    }
    const isPrimaryCatalogEmpty =
      checked.data.content.length === 0 &&
      checked.data.episodes.length === 0 &&
      checked.data.promos.length === 0 &&
      checked.data.channels.length === 0;
    if (
      isPrimaryCatalogEmpty &&
      !checked.data.lastMigrationStatus?.toLowerCase().includes('intentional')
    ) {
      const recovered = recoverStoreFromShadowOrBackups();
      if (
        recovered &&
        scorePopulatedStore(recovered.data) > scorePopulatedStore(checked.data) + 50
      ) {
        console.warn(
          `[DLP] Primary store catalog was empty; auto-recovered ${recovered.data.content.length} titles & ${recovered.data.episodes.length} episodes from ${recovered.recoveredFrom}.`
        );
        recovered.data.lastMigrationStatus = `Auto-recovered from ${recovered.recoveredFrom}`;
        saveStore(recovered.data, { allowEmpty: true, allowCatalogDrop: true });
        return recovered.data;
      }
    }
    if (!fs.existsSync(SHADOW_STORE_GZ_PATH)) {
      try {
        const gz = zlib.gzipSync(Buffer.from(JSON.stringify(checked.data), 'utf8'), { level: 6 });
        const tmpShadow = path.resolve(DATA_DIR, `dastaan-store.shadow.${process.pid}.${Date.now()}.gz.tmp`);
        fs.writeFileSync(tmpShadow, gz);
        fs.renameSync(tmpShadow, SHADOW_STORE_GZ_PATH);
      } catch {
        // non-fatal shadow seed error
      }
    }
    return checked.data;
  } catch (err) {
    console.error('[DLP] Failed to load primary store:', err);
    try {
      if (fs.existsSync(STORE_PATH)) {
        const corruptCopy = path.resolve(
          DATA_DIR,
          `dastaan-store.corrupted.${Date.now()}.json`
        );
        if (!fs.existsSync(corruptCopy)) {
          fs.copyFileSync(STORE_PATH, corruptCopy);
        }
      }
    } catch {
      // ignore backup copy error
    }
    const recovered = recoverStoreFromShadowOrBackups();
    if (recovered) {
      console.warn(`[DLP] Auto-recovered corrupted store from ${recovered.recoveredFrom}!`);
      recovered.data.lastMigrationStatus = `Auto-recovered from ${recovered.recoveredFrom}`;
      try {
        saveStore(recovered.data, { allowEmpty: true, allowCatalogDrop: true });
      } catch {
        // ignore recovery write error
      }
      return recovered.data;
    }
    return structuredClone(DEFAULT_STORE);
  }
}

export function saveStore(
  data: AppStoreData,
  options?: {
    allowEmpty?: boolean;
    allowCatalogDrop?: boolean;
    skipAutoBackupHook?: boolean;
    skipEpisodesWrite?: boolean;
    modifiedBy?: string;
    modifiedOrigin?: StoreMeta['lastModifiedOrigin'];
    preserveRevision?: number;
  }
): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const envInfo = getRuntimeEnvironmentInfo();
  const existingRev =
    (storeCache?.data?.storeMeta?.revision ?? data.storeMeta?.revision ?? 0) || 0;
  const nextRevision =
    typeof options?.preserveRevision === 'number' && Number.isFinite(options.preserveRevision)
      ? Math.max(existingRev, Math.floor(options.preserveRevision))
      : existingRev + 1;
  const nextMeta: StoreMeta = {
    revision: nextRevision,
    environment: envInfo.environment,
    serviceName: envInfo.serviceName,
    projectId: envInfo.projectId,
    databaseId: envInfo.databaseId,
    schemaVersion: CURRENT_STORE_SCHEMA_VERSION,
    lastModifiedAt: new Date().toISOString(),
    lastModifiedBy: options?.modifiedBy || data.storeMeta?.lastModifiedBy || 'system',
    lastModifiedOrigin: options?.modifiedOrigin || envInfo.environment,
  };
  const normalized: AppStoreData = {
    ...data,
    version: CURRENT_STORE_SCHEMA_VERSION,
    storeMeta: nextMeta,
    promoPlaylistSources: Array.isArray(data.promoPlaylistSources) ? data.promoPlaylistSources : [],
  };

  const canSkipEpisodesWrite = Boolean(
    options?.skipEpisodesWrite && fs.existsSync(EPISODES_GZ_PATH)
  );

  // Zero-Data-Loss guard: refuse accidental domain-level wipes or massive unexplained catalog drops
  if (fs.existsSync(STORE_PATH)) {
    const stNow = readFileStatSafe(STORE_PATH);
    const epNow = readFileStatSafe(EPISODES_GZ_PATH);
    const existing =
      storeCache &&
      stNow &&
      storeCache.mtimeMs === stNow.mtimeMs &&
      storeCache.size === stNow.size &&
      storeCache.epMtimeMs === (epNow?.mtimeMs || 0) &&
      storeCache.epSize === (epNow?.size || 0)
        ? storeCache.data
        : tryReadValidStoreFromFile(STORE_PATH, true);
    if (existing) {
      const hadRecords =
        existing.users.length > 0 ||
        existing.content.length > 0 ||
        existing.episodes.length > 0 ||
        existing.promos.length > 0 ||
        existing.channels.length > 0;
      const incomingBlank =
        normalized.users.length === 0 &&
        normalized.content.length === 0 &&
        normalized.episodes.length === 0 &&
        normalized.promos.length === 0 &&
        normalized.channels.length === 0;
      if (!options?.allowEmpty && hadRecords && incomingBlank) {
        throw new Error(
          'DLP Guard blocked an unexpected empty overwrite of the populated live store.'
        );
      }

      if (!options?.allowCatalogDrop) {
        const droppedContentToZero = existing.content.length > 0 && normalized.content.length === 0;
        const droppedEpisodesToZero = existing.episodes.length > 0 && normalized.episodes.length === 0;
        const droppedPromosToZero = existing.promos.length > 0 && normalized.promos.length === 0;
        const droppedChannelsToZero = existing.channels.length > 0 && normalized.channels.length === 0;
        const droppedPromoSourcesToZero =
          (existing.promoPlaylistSources?.length || 0) > 0 &&
          (normalized.promoPlaylistSources?.length || 0) === 0;
        const droppedAdminCred =
          Boolean(existing.adminCredential?.passwordHash) &&
          !normalized.adminCredential?.passwordHash;
        const massiveContentDrop =
          existing.content.length >= 10 &&
          normalized.content.length < Math.ceil(existing.content.length * 0.75);
        const massiveEpisodeDrop =
          existing.episodes.length >= 100 &&
          normalized.episodes.length < Math.ceil(existing.episodes.length * 0.75);

        if (
          droppedContentToZero ||
          droppedEpisodesToZero ||
          droppedPromosToZero ||
          droppedChannelsToZero ||
          droppedPromoSourcesToZero ||
          droppedAdminCred ||
          massiveContentDrop ||
          massiveEpisodeDrop
        ) {
          throw new Error(
            `DLP Guard blocked an unexpected catalog/episode drop (content ${existing.content.length} -> ${normalized.content.length}, episodes ${existing.episodes.length} -> ${normalized.episodes.length}). Pass explicit delete/restore confirmation to proceed.`
          );
        }
      }

      // Snapshot valid live store as gzipped shadow copy (~1.5 MB vs 21 MB raw) BEFORE replacing STORE_PATH.
      // Skip expensive re-gzip on fast metadata-only saves when a valid shadow snapshot already exists.
      if (!canSkipEpisodesWrite || !fs.existsSync(SHADOW_STORE_GZ_PATH)) {
        try {
          const shadowBuf = zlib.gzipSync(Buffer.from(JSON.stringify(existing), 'utf8'), { level: 6 });
          const shadowTmp = path.resolve(
            DATA_DIR,
            `dastaan-store.shadow.${process.pid}.${Date.now()}.gz.tmp`
          );
          fs.writeFileSync(shadowTmp, shadowBuf);
          fs.renameSync(shadowTmp, SHADOW_STORE_GZ_PATH);
          if (fs.existsSync(SHADOW_STORE_PATH)) {
            try { fs.unlinkSync(SHADOW_STORE_PATH); } catch { /* ignore */ }
          }
        } catch {
          // non-fatal shadow copy update
        }
      }
    }
  }

  const nonce = crypto.randomBytes(4).toString('hex');

  // 1. Write full episodes array losslessly to gzipped external file (~1.2 MB for 26k episodes, ~6.7 MB for 150k!)
  // When skipEpisodesWrite is requested and EPISODES_GZ_PATH exists, preserve it untouched for ~100x faster metadata writes.
  let expectedEpSize: number | null = null;
  if (!canSkipEpisodesWrite) {
    const epsGzBuf = zlib.gzipSync(Buffer.from(JSON.stringify(normalized.episodes), 'utf8'), { level: 6 });
    expectedEpSize = epsGzBuf.length;
    const epsExpectedSha = crypto.createHash('sha256').update(epsGzBuf).digest('hex');
    const epsTmpPath = path.resolve(DATA_DIR, `dastaan-episodes.${process.pid}.${Date.now()}.${nonce}.gz.tmp`);
    fs.writeFileSync(epsTmpPath, epsGzBuf);
    const epsReadbackSha = crypto.createHash('sha256').update(fs.readFileSync(epsTmpPath)).digest('hex');
    if (epsReadbackSha !== epsExpectedSha) {
      try { fs.unlinkSync(epsTmpPath); } catch { /* ignore */ }
      throw new Error('DLP verification failed: episodes gzip SHA-256 mismatch.');
    }
    fs.renameSync(epsTmpPath, EPISODES_GZ_PATH);
  }

  // 2. Write slim metadata store (~1.8 MB) without duplicating episodes array
  const slimPayload: AppStoreData = {
    ...normalized,
    episodes: [],
    episodesExternal: true,
  };
  const tmpPath = path.resolve(
    DATA_DIR,
    `dastaan-store.${process.pid}.${Date.now()}.${nonce}.tmp`
  );
  const serialized = JSON.stringify(slimPayload);
  const buf = Buffer.from(serialized, 'utf8');
  const expectedSha = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(tmpPath, buf);
  const writtenStat = fs.statSync(tmpPath);
  if (!writtenStat.isFile() || writtenStat.size !== buf.length || writtenStat.size === 0) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw new Error('DLP verification failed: temporary store write size mismatch.');
  }
  const verifySha = crypto.createHash('sha256').update(fs.readFileSync(tmpPath)).digest('hex');
  if (verifySha !== expectedSha) {
    try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
    throw new Error('DLP verification failed: SHA-256 mismatch before atomic rename.');
  }
  fs.renameSync(tmpPath, STORE_PATH);

  const finalStat = readFileStatSafe(STORE_PATH);
  const finalEpStat = readFileStatSafe(EPISODES_GZ_PATH);
  if (
    !finalStat ||
    finalStat.size !== buf.length ||
    !finalEpStat ||
    (expectedEpSize !== null && finalEpStat.size !== expectedEpSize)
  ) {
    throw new Error('DLP read-back verification failed after atomic store save.');
  }
  storeCache = {
    data: normalized,
    mtimeMs: finalStat.mtimeMs,
    size: finalStat.size,
    epMtimeMs: finalEpStat.mtimeMs,
    epSize: finalEpStat.size,
  };

  if (!options?.skipAutoBackupHook && afterStoreSaveHook) {
    try {
      afterStoreSaveHook(normalized);
    } catch {
      // non-fatal post-save hook error
    }
  }

  if (catalogChangeHook) {
    try {
      catalogChangeHook(normalized);
    } catch {
      // non-fatal live broadcast hook error
    }
  }
}

let afterStoreSaveHook: ((store: AppStoreData) => void) | null = null;
export function registerAfterStoreSaveHook(fn: (store: AppStoreData) => void): void {
  afterStoreSaveHook = fn;
}

let catalogChangeHook: ((store: AppStoreData) => void) | null = null;
export function registerCatalogChangeHook(fn: (store: AppStoreData) => void): void {
  catalogChangeHook = fn;
}

export function loadAutoSyncJobs<T>(): T[] {
  try {
    if (!fs.existsSync(AUTO_SYNC_JOBS_PATH)) return [];
    const raw = fs.readFileSync(AUTO_SYNC_JOBS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function saveAutoSyncJobs<T>(jobs: T[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const nonce = crypto.randomBytes(4).toString('hex');
    const tmpPath = path.resolve(
      DATA_DIR,
      `autosync-jobs.${process.pid}.${Date.now()}.${nonce}.tmp`
    );
    fs.writeFileSync(tmpPath, JSON.stringify(jobs), 'utf8');
    fs.renameSync(tmpPath, AUTO_SYNC_JOBS_PATH);
  } catch {
    // non-fatal checkpoint write failure
  }
}

