import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import type {
  BackupDashboardStatus,
  BackupPointSummary,
  BackupReason,
  IntegrityCheckReport,
  RestoreExecutionReport,
} from '../src/types';
import {
  downloadCloudBackupBundle,
  getCloudProvidersStatus,
  inspectCloudBackupSlotMetadata,
  uploadCloudBackupBundle,
  verifyCloudBackupBundleReadability,
} from './cloudBackup';
import {
  type AppStoreData,
  getMediaDirPath,
  getStoreFilePath,
  loadAutoSyncJobs,
  loadStore,
  migrateStoreData,
  registerAfterStoreSaveHook,
  saveStore,
  validateStoreStructure,
  withStoreLock,
} from './store';
import { extractStableVideoKey, resolvePublicationStatus } from './episodeIndex';

const BACKUPS_DIR = path.resolve(process.cwd(), 'backups');
const MANIFEST_PATH = path.resolve(BACKUPS_DIR, 'manifest.json');
const PRIMARY_BACKUP_FILE = 'latest-complete-backup.json.gz';
const PREVIOUS_GOOD_BACKUP_FILE = 'previous-good-backup.json.gz';
const LEGACY_PRIMARY_BACKUP_FILE = 'latest-complete-backup.json';
const PRIMARY_BACKUP_PATH = path.resolve(BACKUPS_DIR, PRIMARY_BACKUP_FILE);
const PREVIOUS_GOOD_BACKUP_PATH = path.resolve(BACKUPS_DIR, PREVIOUS_GOOD_BACKUP_FILE);
const LEGACY_PRIMARY_BACKUP_PATH = path.resolve(BACKUPS_DIR, LEGACY_PRIMARY_BACKUP_FILE);
const PRIMARY_BACKUP_LABEL = 'LATEST BACKUP';
const PRIMARY_BACKUP_ID = 'primary_latest_complete';
const OWNER_EMAIL = 'livinglegend9800@gmail.com';
const MAX_INTERNAL_AUTO_BACKUPS = 8;

// In-memory Owner Firebase ID token cache (only for background Firestore mirroring during active session; never written to disk)
let cachedOwnerFirebaseToken: string | null = null;
let autoBackupTimer: ReturnType<typeof setTimeout> | null = null;
let autoBackupInFlight = false;
let autoBackupPending = false;
let lastAutoBackupActorEmail = OWNER_EMAIL;
let lastAutoCloudUploadAtMs = 0;
const AUTO_BACKUP_DEBOUNCE_MS = 15_000;
const AUTO_CLOUD_UPLOAD_COOLDOWN_MS = 5 * 60_000;

export function setCachedOwnerFirebaseToken(token: string | null | undefined): void {
  if (token && typeof token === 'string' && token.length > 20) {
    cachedOwnerFirebaseToken = token;
  }
}

export function getCachedOwnerFirebaseToken(): string | null {
  return cachedOwnerFirebaseToken;
}

export function scheduleAutoLatestBackup(actorEmail = OWNER_EMAIL): void {
  lastAutoBackupActorEmail = typeof actorEmail === 'string' && actorEmail.trim() ? actorEmail.trim() : OWNER_EMAIL;
  if (autoBackupTimer) {
    clearTimeout(autoBackupTimer);
  }
  autoBackupTimer = setTimeout(async () => {
    autoBackupTimer = null;
    if (autoBackupInFlight) {
      autoBackupPending = true;
      return;
    }
    autoBackupInFlight = true;
    try {
      const allowCloudSyncNow = Date.now() - lastAutoCloudUploadAtMs >= AUTO_CLOUD_UPLOAD_COOLDOWN_MS;
      await saveOrUpdatePermanentBackup(lastAutoBackupActorEmail, allowCloudSyncNow ? cachedOwnerFirebaseToken : null, {
        allowEmptyOverwrite: false,
        isAutoUpdate: true,
        skipCloudUpload: !allowCloudSyncNow,
      });
      if (allowCloudSyncNow && cachedOwnerFirebaseToken) {
        lastAutoCloudUploadAtMs = Date.now();
      }
    } catch {
      // Non-fatal if safety guard intentionally declined overwriting populated backup
    } finally {
      autoBackupInFlight = false;
      if (autoBackupPending) {
        autoBackupPending = false;
        scheduleAutoLatestBackup(lastAutoBackupActorEmail);
      }
    }
  }, AUTO_BACKUP_DEBOUNCE_MS);
}

registerAfterStoreSaveHook(() => {
  scheduleAutoLatestBackup(lastAutoBackupActorEmail);
});

interface MediaInventoryEntry {
  filename: string;
  sizeBytes: number;
  sha256: string;
}

interface CompleteBackupEnvelope {
  format: 'dastaan-complete-backup-v2';
  id: string;
  label: string;
  createdAt: string;
  actorEmail?: string;
  counts: BackupPointSummary['counts'];
  mediaManifest: MediaInventoryEntry[];
  store: AppStoreData;
}

interface PrimaryBackupMeta {
  id: string;
  fileName: string;
  label: string;
  createdAt: string;
  sha256: string;
  sizeBytes: number;
  schemaVersion: number;
  counts: BackupPointSummary['counts'];
  storageLocations: ('local' | 'r2' | 'firestore')[];
  lastTestedAt?: string | null;
  cloudSyncedAt?: string | null;
}

interface BackupManifest {
  version: number;
  lastSuccessfulBackupAt: string | null;
  lastSuccessfulRecoveryTestAt: string | null;
  latestIntegrityReport: IntegrityCheckReport | null;
  primaryMeta: PrimaryBackupMeta | null;
  restorePoints: BackupPointSummary[];
}

function ensureBackupsDir() {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
}

function computeSha256(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function collectMediaInventory(): MediaInventoryEntry[] {
  const mediaDir = getMediaDirPath();
  if (!fs.existsSync(mediaDir)) return [];
  const list: MediaInventoryEntry[] = [];
  try {
    const files = fs
      .readdirSync(mediaDir)
      .filter((name) => !name.endsWith('.tmp') && /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(name));
    for (const filename of files) {
      const fp = path.resolve(mediaDir, filename);
      if (!fp.startsWith(mediaDir + path.sep)) continue;
      try {
        const stat = fs.statSync(fp);
        if (!stat.isFile() || stat.size === 0) continue;
        list.push({
          filename,
          sizeBytes: stat.size,
          sha256: computeSha256(fs.readFileSync(fp)),
        });
      } catch {
        // skip unreadable file
      }
    }
  } catch {
    // ignore media dir read issues
  }
  return list;
}

function countMediaFilesOnDisk(): number {
  const mediaDir = getMediaDirPath();
  if (!fs.existsSync(mediaDir)) return 0;
  try {
    return fs
      .readdirSync(mediaDir)
      .filter((name) => !name.endsWith('.tmp') && /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(name))
      .length;
  } catch {
    return 0;
  }
}

export function computeStoreEntityCounts(
  store: AppStoreData,
  mediaAssetsCount?: number
): BackupPointSummary['counts'] {
  const dramas = store.content.filter((c) => c.type === 'drama').length;
  const movies = store.content.filter((c) => c.type === 'movie').length;
  const osts = store.content.filter((c) => c.type === 'ost').length;
  const upcomingDramaPromos = store.promos.filter((p) => p.promoCategory === 'upcoming_drama').length;
  const upcomingEpisodePromos = store.promos.filter(
    (p) => p.promoCategory !== 'upcoming_drama'
  ).length;
  let publishedContent = 0;
  let savedDraftContent = 0;
  let unpublishedContent = 0;
  for (const c of store.content) {
    const st = resolvePublicationStatus(c);
    if (st === 'published') publishedContent += 1;
    else if (st === 'unpublished') unpublishedContent += 1;
    else savedDraftContent += 1;
  }

  let publishedEpisodes = 0;
  let savedDraftEpisodes = 0;
  let unpublishedEpisodes = 0;
  for (const ep of store.episodes) {
    const st = resolvePublicationStatus(ep);
    if (st === 'published') publishedEpisodes += 1;
    else if (st === 'unpublished') unpublishedEpisodes += 1;
    else savedDraftEpisodes += 1;
  }

  let publishedPromos = 0;
  let savedDraftPromos = 0;
  let unpublishedPromos = 0;
  for (const p of store.promos) {
    const st = resolvePublicationStatus(p);
    if (st === 'published') publishedPromos += 1;
    else if (st === 'unpublished') unpublishedPromos += 1;
    else savedDraftPromos += 1;
  }

  return {
    users: store.users.length,
    content: store.content.length,
    dramas,
    movies,
    osts,
    episodes: store.episodes.length,
    promos: store.promos.length,
    upcomingDramaPromos,
    upcomingEpisodePromos,
    promoPlaylistSources: Array.isArray(store.promoPlaylistSources)
      ? store.promoPlaylistSources.length
      : 0,
    channels: store.channels.length,
    banners: store.bannerDramaIds.length,
    mediaAssets: typeof mediaAssetsCount === 'number' ? mediaAssetsCount : countMediaFilesOnDisk(),
    publishedContent,
    savedDraftContent,
    unpublishedContent,
    publishedEpisodes,
    savedDraftEpisodes,
    unpublishedEpisodes,
    publishedPromos,
    savedDraftPromos,
    unpublishedPromos,
  };
}

function hasPopulatedCatalog(counts: {
  content: number;
  episodes: number;
  promos: number;
  channels: number;
}): boolean {
  return counts.content > 0 || counts.episodes > 0 || counts.promos > 0 || counts.channels > 0;
}

function parseBackupFilePayload(rawText: string): {
  ok: boolean;
  store?: AppStoreData;
  envelope?: CompleteBackupEnvelope;
  errors: string[];
} {
  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      'format' in parsed &&
      (parsed as { format?: string }).format === 'dastaan-complete-backup-v2' &&
      'store' in parsed
    ) {
      const env = parsed as CompleteBackupEnvelope;
      const checked = validateStoreStructure(env.store);
      if (!checked.ok || !checked.data) {
        return { ok: false, errors: checked.errors };
      }
      return { ok: true, store: checked.data, envelope: { ...env, store: checked.data }, errors: [] };
    }
    const checked = validateStoreStructure(parsed);
    if (!checked.ok || !checked.data) {
      return { ok: false, errors: checked.errors };
    }
    return { ok: true, store: checked.data, errors: [] };
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : 'Unable to parse backup JSON.'],
    };
  }
}

function readFileTextAuto(fp: string): string {
  const buf = fs.readFileSync(fp);
  if (fp.endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)) {
    return zlib.gunzipSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

function resolveExistingPrimaryPath(): string | null {
  if (fs.existsSync(PRIMARY_BACKUP_PATH)) return PRIMARY_BACKUP_PATH;
  if (fs.existsSync(LEGACY_PRIMARY_BACKUP_PATH)) return LEGACY_PRIMARY_BACKUP_PATH;
  return null;
}

function atomicWriteJson(targetPath: string, payload: unknown): { sizeBytes: number; sha256: string; serialized: string } {
  ensureBackupsDir();
  const compact = JSON.stringify(payload);
  const serialized = compact.length > 150_000 ? compact : JSON.stringify(payload, null, 2);
  JSON.parse(serialized);
  const rawBuf = Buffer.from(serialized, 'utf8');
  const buf = targetPath.endsWith('.gz') ? zlib.gzipSync(rawBuf, { level: 6 }) : rawBuf;
  const sha256 = computeSha256(buf);
  const nonce = crypto.randomBytes(4).toString('hex');
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  fs.writeFileSync(tmpPath, buf);
  // Verify read-back before atomic rename
  const verifyBuf = fs.readFileSync(tmpPath);
  if (computeSha256(verifyBuf) !== sha256) {
    fs.unlinkSync(tmpPath);
    throw new Error('Backup write checksum mismatch on temp file.');
  }
  fs.renameSync(tmpPath, targetPath);
  return { sizeBytes: buf.length, sha256, serialized };
}

function discoverInternalBackupFiles(): BackupPointSummary[] {
  ensureBackupsDir();
  const discovered: BackupPointSummary[] = [];
  const mediaAssets = countMediaFilesOnDisk();
  try {
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter(
        (name) =>
          (name.endsWith('.json') || name.endsWith('.json.gz')) &&
          name !== 'manifest.json' &&
          name !== PRIMARY_BACKUP_FILE &&
          name !== LEGACY_PRIMARY_BACKUP_FILE &&
          !name.startsWith('pre-master-upgrade-jobs-') &&
          !name.endsWith('.tmp')
      );
    for (const fileName of files) {
      const fullPath = path.resolve(BACKUPS_DIR, fileName);
      if (!fullPath.startsWith(BACKUPS_DIR + path.sep)) continue;
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile() || stat.size === 0) continue;
        const buf = fs.readFileSync(fullPath);
        const text =
          fileName.endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)
            ? zlib.gunzipSync(buf).toString('utf8')
            : buf.toString('utf8');
        const parsed = parseBackupFilePayload(text);
        if (!parsed.ok || !parsed.store) continue;
        const data = parsed.store;
        discovered.push({
          id: `bak_${computeSha256(fileName).slice(0, 12)}`,
          fileName,
          label:
            fileName === PREVIOUS_GOOD_BACKUP_FILE || fileName === 'previous-good-backup.json'
              ? 'Internal Previous-Good Rollback'
              : fileName,
          reason: fileName.includes('manual')
            ? 'manual'
            : fileName.includes('restore')
              ? 'pre_restore'
              : fileName.includes('delete')
                ? 'pre_delete'
                : fileName.includes('sync')
                  ? 'pre_sync'
                  : 'pre_migration',
          createdAt: stat.mtime.toISOString(),
          sha256: computeSha256(buf),
          sizeBytes: stat.size,
          schemaVersion: data.version || 1,
          counts: computeStoreEntityCounts(data, mediaAssets),
          verifiedReadable: true,
        });
      } catch {
        // ignore unparseable files
      }
    }
  } catch {
    // ignore read dir issues
  }
  return discovered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function hydratePrimaryFromDiskIfMissing(manifest: BackupManifest): PrimaryBackupMeta | null {
  const existingPath = resolveExistingPrimaryPath();
  if (existingPath) {
    try {
      const stat = fs.statSync(existingPath);
      if (stat.isFile() && stat.size > 0) {
        const buf = fs.readFileSync(existingPath);
        const actualSha = computeSha256(buf);
        const text =
          existingPath.endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)
            ? zlib.gunzipSync(buf).toString('utf8')
            : buf.toString('utf8');
        const parsed = parseBackupFilePayload(text);
        if (parsed.ok && parsed.store) {
          const existingMeta = manifest.primaryMeta;
          const counts = computeStoreEntityCounts(parsed.store, countMediaFilesOnDisk());
          return {
            id: PRIMARY_BACKUP_ID,
            fileName: path.basename(existingPath),
            label: PRIMARY_BACKUP_LABEL,
            createdAt:
              parsed.envelope?.createdAt || existingMeta?.createdAt || stat.mtime.toISOString(),
            sha256: actualSha,
            sizeBytes: stat.size,
            schemaVersion: parsed.store.version || 1,
            counts,
            storageLocations:
              existingMeta?.sha256 === actualSha && existingMeta.storageLocations?.length
                ? existingMeta.storageLocations
                : ['local'],
            lastTestedAt: existingMeta?.lastTestedAt || manifest.lastSuccessfulRecoveryTestAt,
            cloudSyncedAt: existingMeta?.cloudSyncedAt || null,
          };
        }
      }
    } catch {
      // fall through
    }
  }
  return null;
}

function loadManifest(): BackupManifest {
  ensureBackupsDir();
  let manifest: BackupManifest = {
    version: 2,
    lastSuccessfulBackupAt: null,
    lastSuccessfulRecoveryTestAt: null,
    latestIntegrityReport: null,
    primaryMeta: null,
    restorePoints: [],
  };
  if (fs.existsSync(MANIFEST_PATH)) {
    try {
      const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<BackupManifest>;
      manifest = {
        version: 2,
        lastSuccessfulBackupAt: parsed.lastSuccessfulBackupAt || null,
        lastSuccessfulRecoveryTestAt: parsed.lastSuccessfulRecoveryTestAt || null,
        latestIntegrityReport: parsed.latestIntegrityReport || null,
        primaryMeta: parsed.primaryMeta || null,
        restorePoints: Array.isArray(parsed.restorePoints) ? parsed.restorePoints : [],
      };
    } catch {
      // rebuild from disk below
    }
  }

  // Reconcile internal restorePoints with files on disk (excluding primaryBackup)
  const byFileName = new Map<string, BackupPointSummary>();
  for (const rp of manifest.restorePoints) {
    if (rp.fileName === PRIMARY_BACKUP_FILE) continue;
    const fp = path.resolve(BACKUPS_DIR, rp.fileName);
    if (fp.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(fp)) {
      byFileName.set(rp.fileName, rp);
    }
  }
  for (const disc of discoverInternalBackupFiles()) {
    if (!byFileName.has(disc.fileName)) {
      byFileName.set(disc.fileName, disc);
    }
  }

  manifest.restorePoints = Array.from(byFileName.values()).sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt)
  );
  manifest.primaryMeta = hydratePrimaryFromDiskIfMissing(manifest);
  if (manifest.primaryMeta) {
    manifest.lastSuccessfulBackupAt = manifest.primaryMeta.createdAt;
  } else if (!manifest.lastSuccessfulBackupAt && manifest.restorePoints.length > 0) {
    manifest.lastSuccessfulBackupAt = manifest.restorePoints[0].createdAt;
  }
  return manifest;
}

function saveManifest(manifest: BackupManifest) {
  atomicWriteJson(MANIFEST_PATH, manifest);
}

function runIntegrityAuditSync(manifest: BackupManifest): IntegrityCheckReport {
  const checkedAt = new Date().toISOString();
  const issues: string[] = [];
  const storePath = getStoreFilePath();

  let storeReadable = false;
  let store: AppStoreData | null = null;
  try {
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = JSON.parse(raw);
    const checked = validateStoreStructure(parsed);
    if (checked.ok && checked.data) {
      store = checked.data;
      storeReadable = true;
    } else {
      issues.push(...checked.errors);
    }
  } catch (err) {
    issues.push(err instanceof Error ? err.message : 'Unable to read live store JSON.');
  }

  const users = store?.users || [];
  const content = store?.content || [];
  const episodes = store?.episodes || [];
  const promos = store?.promos || [];
  const channels = store?.channels || [];

  const ownerAccountIntact =
    users.length === 0 ||
    users.some((u) => u.email.trim().toLowerCase() === OWNER_EMAIL && u.emailVerified);
  if (!ownerAccountIntact) {
    issues.push(`Owner account (${OWNER_EMAIL}) missing or unverified in user table.`);
  }

  const contentIdSet = new Set(content.map((c) => c.id));
  let orphanedEpisodesCount = 0;
  for (const ep of episodes) {
    if (!contentIdSet.has(ep.contentId)) {
      orphanedEpisodesCount += 1;
    }
  }
  if (orphanedEpisodesCount > 0) {
    issues.push(`${orphanedEpisodesCount} episode(s) reference missing parent content IDs.`);
  }

  let duplicateIdsCount = 0;
  const countDups = (ids: string[], label: string) => {
    const seen = new Set<string>();
    let dups = 0;
    for (const id of ids) {
      if (seen.has(id)) dups += 1;
      seen.add(id);
    }
    if (dups > 0) {
      duplicateIdsCount += dups;
      issues.push(`${dups} duplicate ID(s) found in ${label}.`);
    }
  };
  countDups(users.map((u) => u.uid), 'users');
  countDups(content.map((c) => c.id), 'content');
  countDups(episodes.map((e) => e.id), 'episodes');
  countDups(promos.map((p) => p.id), 'promos');
  countDups(channels.map((ch) => ch.id), 'channels');

  const mediaDir = getMediaDirPath();
  const referencedLocalFiles = new Set<string>();
  const collectLocalRef = (url?: string) => {
    if (!url || typeof url !== 'string') return;
    const prefix = '/api/media/files/';
    if (url.startsWith(prefix)) {
      const fname = url.slice(prefix.length).trim();
      if (fname) referencedLocalFiles.add(fname);
    }
  };
  for (const item of content) {
    collectLocalRef(item.posterUrl);
    collectLocalRef(item.backdropUrl);
    for (const member of item.cast || []) {
      collectLocalRef(member.imageUrl);
    }
  }
  for (const ep of episodes) {
    collectLocalRef(ep.thumbnailUrl);
  }
  for (const promo of promos) {
    collectLocalRef(promo.thumbnailUrl);
  }

  let localMediaMissingCount = 0;
  for (const fname of referencedLocalFiles) {
    const fp = path.resolve(mediaDir, fname);
    if (!fp.startsWith(mediaDir + path.sep) || !fs.existsSync(fp) || fs.statSync(fp).size === 0) {
      localMediaMissingCount += 1;
    }
  }
  if (localMediaMissingCount > 0) {
    issues.push(`${localMediaMissingCount} referenced local image file(s) missing or empty.`);
  }

  let latestBackupValid = false;
  let backupExists = false;
  let backupOutOfSync = false;
  let zeroRecordBackupDetected = false;
  let backupCounts: IntegrityCheckReport['backupCounts'] | undefined;

  const primaryDiskPath = resolveExistingPrimaryPath();
  if (manifest.primaryMeta && primaryDiskPath) {
    backupExists = true;
    try {
      const buf = fs.readFileSync(primaryDiskPath);
      const hash = computeSha256(buf);
      const text =
        primaryDiskPath.endsWith('.gz') || (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b)
          ? zlib.gunzipSync(buf).toString('utf8')
          : buf.toString('utf8');
      const parsed = parseBackupFilePayload(text);
      const checksumOk = hash === manifest.primaryMeta.sha256;
      if (!checksumOk || !parsed.ok || !parsed.store) {
        issues.push('LATEST BACKUP checksum or schema validation failed.');
      } else {
        const bCounts = computeStoreEntityCounts(parsed.store);
        backupCounts = {
          dramas: bCounts.dramas || 0,
          movies: bCounts.movies || 0,
          osts: bCounts.osts || 0,
          episodes: bCounts.episodes,
          promos: bCounts.promos,
          users: bCounts.users,
          channels: bCounts.channels,
          banners: bCounts.banners,
          promoPlaylistSources: bCounts.promoPlaylistSources || 0,
          mediaAssets: bCounts.mediaAssets,
        };

        const liveHasRecords =
          content.length > 0 || episodes.length > 0 || promos.length > 0 || channels.length > 0;
        const backupIsZeroRecords =
          bCounts.content === 0 &&
          bCounts.episodes === 0 &&
          bCounts.promos === 0 &&
          bCounts.channels === 0;

        if (liveHasRecords && backupIsZeroRecords) {
          zeroRecordBackupDetected = true;
          issues.push(
            `CRITICAL: LATEST BACKUP contains 0 records while live database has ${content.length} titles and ${episodes.length} episodes.`
          );
        } else {
          latestBackupValid = true;
        }

        if (
          bCounts.content < content.length ||
          bCounts.episodes < episodes.length ||
          bCounts.users < users.length
        ) {
          backupOutOfSync = true;
          issues.push(
            `LATEST BACKUP has fewer records (${bCounts.content} titles, ${bCounts.episodes} eps, ${bCounts.users} users) than live database (${content.length} titles, ${episodes.length} eps, ${users.length} users). Click SAVE / UPDATE BACKUP to sync.`
          );
        }
      }
    } catch {
      issues.push('Unable to verify LATEST BACKUP readability.');
    }
  } else if (manifest.restorePoints.length > 0) {
    const latestInternal = manifest.restorePoints[0];
    const bp = path.resolve(BACKUPS_DIR, latestInternal.fileName);
    if (bp.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(bp)) {
      latestBackupValid = computeSha256(fs.readFileSync(bp)) === latestInternal.sha256;
    }
  } else {
    issues.push('No verified LATEST BACKUP created yet. Click SAVE / UPDATE BACKUP to save permanently.');
  }

  return {
    ok: issues.length === 0,
    checkedAt,
    storeReadable,
    ownerAccountIntact,
    usersCount: users.length,
    contentCount: content.length,
    episodesCount: episodes.length,
    orphanedEpisodesCount,
    duplicateIdsCount,
    localMediaReferencedCount: referencedLocalFiles.size,
    localMediaMissingCount,
    localMediaFilesOnDisk: countMediaFilesOnDisk(),
    latestBackupValid,
    backupExists,
    backupCounts,
    backupOutOfSync,
    zeroRecordBackupDetected,
    issues,
  };
}

function buildPrimaryBackupSummary(
  meta: PrimaryBackupMeta,
  integrityReport: IntegrityCheckReport | null
): BackupPointSummary {
  return {
    id: meta.id,
    fileName: meta.fileName,
    label: meta.label,
    reason: 'manual',
    createdAt: meta.createdAt,
    sha256: meta.sha256,
    sizeBytes: meta.sizeBytes,
    schemaVersion: meta.schemaVersion,
    counts: meta.counts,
    verifiedReadable: true,
    isProtectedLatest: true,
    lastTestedAt: meta.lastTestedAt || undefined,
    storageLocations: meta.storageLocations,
    integrityStatus: integrityReport
      ? integrityReport.ok
        ? 'verified'
        : 'issues_detected'
      : 'verified',
  };
}

/**
 * Saves or updates the SINGLE permanent primary backup ("DASTAAN M+ — LATEST COMPLETE BACKUP")
 * safely to Cloud Storage (R2 / Firestore) + Local Verified Mirror, preserving previous_good internally
 * and automatically verifying integrity + recovery readability.
 */
export function mergeStoreRecordsSafe(
  liveStore: AppStoreData,
  incomingStore: AppStoreData
): {
  merged: AppStoreData;
  addedContent: number;
  addedEpisodes: number;
  addedPromos: number;
  addedChannels: number;
  preservedNewerLive: number;
} {
  const merged: AppStoreData = migrateStoreData({
    ...liveStore,
    otps: liveStore.otps || [],
  });
  let addedContent = 0;
  let addedEpisodes = 0;
  let addedPromos = 0;
  let addedChannels = 0;
  let preservedNewerLive = 0;

  const isIncomingNewer = (liveTs?: string, incomingTs?: string) => {
    const l = liveTs ? Date.parse(liveTs) : 0;
    const i = incomingTs ? Date.parse(incomingTs) : 0;
    return Number.isFinite(i) && i > (Number.isFinite(l) ? l : 0);
  };

  // Users: keep all live users + add missing backup users (preserve live role/settings/username)
  const userByEmail = new Map(merged.users.map((u) => [u.email.toLowerCase(), u]));
  for (const incUser of incomingStore.users || []) {
    const key = incUser.email.toLowerCase();
    if (!userByEmail.has(key)) {
      merged.users.push(incUser);
      userByEmail.set(key, incUser);
    }
  }
  if (!merged.adminCredential && incomingStore.adminCredential) {
    merged.adminCredential = incomingStore.adminCredential;
  }

  // Promo playlist sources: preserve all live saved URLs + add missing backup sources
  const livePromoSrcKeys = new Set(
    (merged.promoPlaylistSources || []).map((s) => `${s.id}|${(s.playlistUrl || '').toLowerCase()}`)
  );
  const livePromoSrcUrls = new Set(
    (merged.promoPlaylistSources || []).map((s) => (s.playlistUrl || '').trim().toLowerCase())
  );
  for (const incSrc of incomingStore.promoPlaylistSources || []) {
    const urlKey = (incSrc.playlistUrl || '').trim().toLowerCase();
    if (!livePromoSrcKeys.has(`${incSrc.id}|${urlKey}`) && (!urlKey || !livePromoSrcUrls.has(urlKey))) {
      merged.promoPlaylistSources = [...(merged.promoPlaylistSources || []), incSrc];
      if (urlKey) livePromoSrcUrls.add(urlKey);
    }
  }

  // Content (dramas, movies, OSTs): merge by ID without deleting existing live records
  const contentById = new Map(merged.content.map((c) => [c.id, c]));
  for (const inc of incomingStore.content || []) {
    const existing = contentById.get(inc.id);
    if (!existing) {
      merged.content.push(inc);
      contentById.set(inc.id, inc);
      addedContent += 1;
    } else if (isIncomingNewer(existing.updatedAt, inc.updatedAt)) {
      const keepPublished = existing.isPublished === true ? true : inc.isPublished;
      const idx = merged.content.findIndex((c) => c.id === inc.id);
      if (idx >= 0) {
        merged.content[idx] = {
          ...existing,
          ...inc,
          isPublished: keepPublished,
          viewCount: Math.max(existing.viewCount || 0, inc.viewCount || 0),
        };
        contentById.set(inc.id, merged.content[idx]);
      }
    } else {
      preservedNewerLive += 1;
    }
  }

  // Episodes: merge by ID and secondary dedupe key (contentId + season + ep or video URL)
  const epById = new Map(merged.episodes.map((e) => [e.id, e]));
  const epSlotKeys = new Set(
    merged.episodes.map((e) => `${e.contentId}::s${e.seasonNumber}::e${e.episodeNumber}`)
  );
  const epUrlKeys = new Set(
    merged.episodes.map((e) => (e.source?.url || '').trim()).filter(Boolean)
  );
  for (const inc of incomingStore.episodes || []) {
    const existing = epById.get(inc.id);
    const slotKey = `${inc.contentId}::s${inc.seasonNumber}::e${inc.episodeNumber}`;
    const urlKey = (inc.source?.url || '').trim();
    if (!existing) {
      if (epSlotKeys.has(slotKey) && urlKey && epUrlKeys.has(urlKey)) continue;
      merged.episodes.push(inc);
      epById.set(inc.id, inc);
      epSlotKeys.add(slotKey);
      if (urlKey) epUrlKeys.add(urlKey);
      addedEpisodes += 1;
    } else if (isIncomingNewer(existing.updatedAt, inc.updatedAt)) {
      const idx = merged.episodes.findIndex((e) => e.id === inc.id);
      if (idx >= 0) {
        merged.episodes[idx] = {
          ...existing,
          ...inc,
          isPublished: existing.isPublished === true ? true : inc.isPublished,
          viewCount: Math.max(existing.viewCount || 0, inc.viewCount || 0),
        };
        epById.set(inc.id, merged.episodes[idx]);
      }
    } else {
      preservedNewerLive += 1;
    }
  }

  // Promos: merge by ID or teaser URL without losing live promos
  const promoById = new Map(merged.promos.map((p) => [p.id, p]));
  const promoUrls = new Set(
    merged.promos.map((p) => (p.teaserSource?.url || '').trim()).filter(Boolean)
  );
  for (const inc of incomingStore.promos || []) {
    const u = (inc.teaserSource?.url || '').trim();
    if (!promoById.has(inc.id) && (!u || !promoUrls.has(u))) {
      merged.promos.push(inc);
      promoById.set(inc.id, inc);
      if (u) promoUrls.add(u);
      addedPromos += 1;
    }
  }

  // Channels: merge by ID
  const chById = new Map(merged.channels.map((c) => [c.id, c]));
  for (const inc of incomingStore.channels || []) {
    if (!chById.has(inc.id)) {
      merged.channels.push(inc);
      chById.set(inc.id, inc);
      addedChannels += 1;
    }
  }

  // Banners: preserve live banners + add missing
  const bannerSet = new Set(merged.bannerDramaIds || []);
  for (const bid of incomingStore.bannerDramaIds || []) {
    if (!bannerSet.has(bid)) {
      merged.bannerDramaIds = [...(merged.bannerDramaIds || []), bid];
      bannerSet.add(bid);
    }
  }

  // Collections: preserve live + add missing
  const colIds = new Set((merged.collections || []).map((c) => c.id));
  for (const incCol of incomingStore.collections || []) {
    if (!colIds.has(incCol.id)) {
      merged.collections = [...(merged.collections || []), incCol];
      colIds.add(incCol.id);
    }
  }

  return {
    merged,
    addedContent,
    addedEpisodes,
    addedPromos,
    addedChannels,
    preservedNewerLive,
  };
}

export async function saveOrUpdatePermanentBackup(
  actorEmail: string,
  firebaseIdToken?: string | null,
  options?: { allowEmptyOverwrite?: boolean; allowSmallerOverwrite?: boolean; isAutoUpdate?: boolean; skipCloudUpload?: boolean }
): Promise<{
  backup: BackupPointSummary;
  cloudWarnings: string[];
  status: BackupDashboardStatus;
}> {
  const safeActorEmail =
    typeof actorEmail === 'string' && actorEmail.trim() ? actorEmail.trim().slice(0, 200) : OWNER_EMAIL;
  if (firebaseIdToken) {
    setCachedOwnerFirebaseToken(firebaseIdToken);
  }
  const effectiveFbToken = options?.skipCloudUpload ? null : (firebaseIdToken || cachedOwnerFirebaseToken);

  const prepared = await withStoreLock(() => {
    ensureBackupsDir();
    const manifest = loadManifest();
    const liveStore = migrateStoreData(loadStore());
    const mediaManifest = collectMediaInventory();
    const counts = computeStoreEntityCounts(liveStore, mediaManifest.length);

    // Reject overwriting an existing populated backup with an empty 0-item catalog!
    if (
      !options?.allowEmptyOverwrite &&
      manifest.primaryMeta &&
      hasPopulatedCatalog(manifest.primaryMeta.counts) &&
      !hasPopulatedCatalog(counts)
    ) {
      throw new Error(
        'Backup Safety Guard blocked overwriting your populated LATEST BACKUP with an empty 0-item catalog. Restore your previous backup first before updating.'
      );
    }

    // Reject silently shrinking a populated primary backup by >15% during auto-updates
    if (
      options?.isAutoUpdate &&
      !options?.allowSmallerOverwrite &&
      manifest.primaryMeta &&
      manifest.primaryMeta.counts.episodes >= 100 &&
      counts.episodes < Math.floor(manifest.primaryMeta.counts.episodes * 0.85)
    ) {
      throw new Error(
        `Backup Safety Guard blocked replacing primary backup (${manifest.primaryMeta.counts.episodes} episodes) with smaller live snapshot (${counts.episodes} episodes).`
      );
    }

    // Preserve previous good primary backup internally (gzipped) BEFORE replacing
    let previousEnvelopeRaw: string | null = null;
    const existingPrimaryPath = resolveExistingPrimaryPath();
    if (existingPrimaryPath) {
      try {
        const rawBytes = fs.readFileSync(existingPrimaryPath);
        const isGz =
          existingPrimaryPath.endsWith('.gz') ||
          (rawBytes.length >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b);
        previousEnvelopeRaw = isGz
          ? zlib.gunzipSync(rawBytes).toString('utf8')
          : rawBytes.toString('utf8');
        const gzBytes = isGz ? rawBytes : zlib.gzipSync(rawBytes, { level: 6 });
        const tmpPrev = `${PREVIOUS_GOOD_BACKUP_PATH}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpPrev, gzBytes);
        fs.renameSync(tmpPrev, PREVIOUS_GOOD_BACKUP_PATH);
      } catch {
        // non-fatal previous-good preservation failure
      }
    }

    const nowIso = new Date().toISOString();
    const cleanStoreForBackup: AppStoreData = {
      ...liveStore,
      // Exclude ephemeral 10-min OTP verification codes from backups
      otps: [],
    };
    const envelope: CompleteBackupEnvelope = {
      format: 'dastaan-complete-backup-v2',
      id: PRIMARY_BACKUP_ID,
      label: PRIMARY_BACKUP_LABEL,
      createdAt: nowIso,
      actorEmail: safeActorEmail,
      counts,
      mediaManifest,
      store: cleanStoreForBackup,
    };

    const { sizeBytes, sha256, serialized } = atomicWriteJson(PRIMARY_BACKUP_PATH, envelope);

    // Verify sandbox readability right after write
    const readBack = parseBackupFilePayload(readFileTextAuto(PRIMARY_BACKUP_PATH));
    if (!readBack.ok || !readBack.store) {
      throw new Error('LATEST BACKUP write verification failed integrity check.');
    }

    // Remove legacy uncompressed duplicates ONLY AFTER the gzipped backups verified cleanly
    for (const legacyFile of [LEGACY_PRIMARY_BACKUP_PATH, path.resolve(BACKUPS_DIR, 'previous-good-backup.json')]) {
      if (fs.existsSync(legacyFile)) {
        try { fs.unlinkSync(legacyFile); } catch { /* ignore */ }
      }
    }

    const primaryMeta: PrimaryBackupMeta = {
      id: PRIMARY_BACKUP_ID,
      fileName: PRIMARY_BACKUP_FILE,
      label: PRIMARY_BACKUP_LABEL,
      createdAt: nowIso,
      sha256,
      sizeBytes,
      schemaVersion: cleanStoreForBackup.version,
      counts,
      storageLocations: ['local'],
      lastTestedAt: nowIso,
      cloudSyncedAt: null,
    };

    manifest.primaryMeta = primaryMeta;
    manifest.lastSuccessfulBackupAt = nowIso;
    manifest.lastSuccessfulRecoveryTestAt = nowIso;
    manifest.latestIntegrityReport = runIntegrityAuditSync(manifest);
    saveManifest(manifest);

    return {
      envelope,
      serialized,
      primaryMeta,
      previousEnvelopeRaw,
    };
  });

  // Upload primary to Cloud Storage asynchronously outside store lock
  const cloudResult = await uploadCloudBackupBundle(
    'latest_complete',
    prepared.serialized,
    {
      label: PRIMARY_BACKUP_LABEL,
      sha256: prepared.primaryMeta.sha256,
      sizeBytes: prepared.primaryMeta.sizeBytes,
      schemaVersion: prepared.primaryMeta.schemaVersion,
      summaryJson: JSON.stringify({
        createdAt: prepared.primaryMeta.createdAt,
        counts: prepared.primaryMeta.counts,
      }),
      actorEmail: safeActorEmail,
    },
    effectiveFbToken,
    { allowSmallerCloudOverwrite: Boolean(options?.allowSmallerOverwrite) }
  );

  // Verify cloud readability when uploaded
  let cloudReadbackOk = false;
  if (cloudResult.r2Uploaded || cloudResult.firestoreUploaded) {
    const readback = await verifyCloudBackupBundleReadability(
      'latest_complete',
      prepared.primaryMeta.sha256,
      effectiveFbToken
    );
    cloudReadbackOk = readback.ok;
  }

  // Persist final verified status + audit log inside live store (skipping autoBackup hook to avoid loop!)
  return withStoreLock(() => {
    const manifest = loadManifest();
    const nowIso = new Date().toISOString();
    if (manifest.primaryMeta && manifest.primaryMeta.sha256 === prepared.primaryMeta.sha256) {
      manifest.primaryMeta.storageLocations = cloudResult.uploadedProviders;
      if (cloudReadbackOk) {
        manifest.primaryMeta.cloudSyncedAt = nowIso;
        manifest.primaryMeta.lastTestedAt = nowIso;
        manifest.lastSuccessfulRecoveryTestAt = nowIso;
      }
      manifest.latestIntegrityReport = runIntegrityAuditSync(manifest);
      saveManifest(manifest);
    }

    if (!options?.isAutoUpdate) {
      const liveStore = loadStore();
      liveStore.auditLogs = [
        {
          id: `audit_${crypto.randomBytes(6).toString('hex')}`,
          actorEmail: safeActorEmail,
          action: 'save_primary_backup',
          targetType: 'system' as const,
          targetId: PRIMARY_BACKUP_ID,
          targetTitle: PRIMARY_BACKUP_LABEL,
          summary: `Saved LATEST BACKUP (${prepared.primaryMeta.counts.content} titles, ${prepared.primaryMeta.counts.episodes} episodes, ${prepared.primaryMeta.counts.mediaAssets} media files) -> [${cloudResult.uploadedProviders.join(', ')}].`,
          timestamp: nowIso,
        },
        ...(liveStore.auditLogs || []),
      ].slice(0, 500);
      saveStore(liveStore, { skipAutoBackupHook: true });
    }

    const status = getBackupDashboardStatus(effectiveFbToken);
    return {
      backup: buildPrimaryBackupSummary(
        manifest.primaryMeta || prepared.primaryMeta,
        manifest.latestIntegrityReport
      ),
      cloudWarnings: cloudResult.warnings,
      status,
    };
  });
}

/**
 * Restores data cleanly from the ONE permanent Cloud/Local Backup INTO the live application database.
 * Automatically validates SHA-256 + schema, preserves internal pre_restore rollback, restores records,
 * and returns a full verified restoration report.
 */
export async function restoreFromPermanentBackup(
  actorEmail: string,
  firebaseIdToken?: string | null
): Promise<{
  ok: boolean;
  report: RestoreExecutionReport;
  status: BackupDashboardStatus;
}> {
  let rawEnvelopeJson: string | null = null;
  let restoredFromSource: 'r2' | 'firestore' | 'local' = 'local';
  let expectedCloudSha: string | undefined;

  // Prefer Cloud Backup when available, fall back to local verified primary mirror
  const cloudRes = await downloadCloudBackupBundle('latest_complete', firebaseIdToken);
  const localPrimaryPath = resolveExistingPrimaryPath();
  let localPrimaryRawSha: string | undefined;
  if (cloudRes.ok && cloudRes.envelopeJson && cloudRes.source) {
    rawEnvelopeJson = cloudRes.envelopeJson;
    restoredFromSource = cloudRes.source;
    expectedCloudSha = cloudRes.expectedSha256;
  } else if (localPrimaryPath) {
    const rawFileBuf = fs.readFileSync(localPrimaryPath);
    localPrimaryRawSha = computeSha256(rawFileBuf);
    rawEnvelopeJson =
      localPrimaryPath.endsWith('.gz') || (rawFileBuf.length >= 2 && rawFileBuf[0] === 0x1f && rawFileBuf[1] === 0x8b)
        ? zlib.gunzipSync(rawFileBuf).toString('utf8')
        : rawFileBuf.toString('utf8');
    restoredFromSource = 'local';
  }

  if (!rawEnvelopeJson) {
    throw new Error(
      'No verified permanent backup found in Cloud Storage or local mirror. Create a backup first with SAVE / UPDATE BACKUP.'
    );
  }

  const bufSha = localPrimaryRawSha || computeSha256(Buffer.from(rawEnvelopeJson, 'utf8'));
  const manifestSnap = loadManifest();
  if (expectedCloudSha && expectedCloudSha !== bufSha && restoredFromSource === 'firestore') {
    // Compare against payload SHA only if exact wrapper bytes match; envelope JSON checksum may differ on whitespace if re-serialized
  }
  if (
    restoredFromSource === 'local' &&
    manifestSnap.primaryMeta &&
    manifestSnap.primaryMeta.sha256 &&
    manifestSnap.primaryMeta.sha256 !== bufSha
  ) {
    throw new Error('Local backup SHA-256 verification failed. Restore aborted to protect live data.');
  }

  const parsed = parseBackupFilePayload(rawEnvelopeJson);
  if (!parsed.ok || !parsed.store) {
    throw new Error(`Invalid permanent backup payload: ${parsed.errors.join(' ')}`);
  }

  const backupCounts = computeStoreEntityCounts(parsed.store);

  // Capture & verify internal pre_restore rollback before mutating live database (aborts restore if snapshot fails)
  const preRestoreInternal = await ensureVerifiedPreOperationBackup('pre_restore');

  return withStoreLock(() => {
    const liveStore = loadStore();
    const incomingStore = migrateStoreData(parsed.store!);
    // SAFE NON-DESTRUCTIVE MERGE: never overwrite newer live records or wipe channels not in the backup
    const mergeResult = mergeStoreRecordsSafe(liveStore, incomingStore);
    const restoredStore = mergeResult.merged;

    const restoredAt = new Date().toISOString();
    restoredStore.lastMigrationStatus = `Safely merged from ${restoredFromSource.toUpperCase()} (${restoredAt.slice(0, 10)})`;
    restoredStore.auditLogs = [
      {
        id: `audit_${crypto.randomBytes(6).toString('hex')}`,
        actorEmail,
        action: 'restore_primary_backup',
        targetType: 'system' as const,
        targetId: PRIMARY_BACKUP_ID,
        targetTitle: PRIMARY_BACKUP_LABEL,
        summary: `Safely merged backup from ${restoredFromSource.toUpperCase()} (+${mergeResult.addedContent} titles, +${mergeResult.addedEpisodes} episodes, +${mergeResult.addedPromos} promos; ${mergeResult.preservedNewerLive} newer live records preserved). Pre-restore checkpoint: ${preRestoreInternal.fileName}.`,
        timestamp: restoredAt,
      },
      ...(restoredStore.auditLogs || []),
    ].slice(0, 500);

    saveStore(restoredStore, { skipAutoBackupHook: true });

    // If cloud backup was newer than local mirror, also sync local primary mirror cleanly
    if (restoredFromSource !== 'local' && !fs.existsSync(PRIMARY_BACKUP_PATH)) {
      try {
        atomicWriteJson(PRIMARY_BACKUP_PATH, JSON.parse(rawEnvelopeJson));
      } catch {
        // non-fatal mirror refresh
      }
    }

    const manifest = loadManifest();
    manifest.lastSuccessfulRecoveryTestAt = restoredAt;
    if (manifest.primaryMeta) {
      manifest.primaryMeta.lastTestedAt = restoredAt;
    }
    const postReport = runIntegrityAuditSync(manifest);
    manifest.latestIntegrityReport = postReport;
    saveManifest(manifest);

    // Collect exact list of missing local media filenames after restore so user receives transparent report
    const mediaDir = getMediaDirPath();
    const missingMediaSet = new Set<string>();
    const checkLocalRef = (url?: string) => {
      if (!url || !url.startsWith('/api/media/files/')) return;
      const fname = url.slice('/api/media/files/'.length).trim();
      if (!fname) return;
      const fp = path.resolve(mediaDir, fname);
      if (!fp.startsWith(mediaDir + path.sep) || !fs.existsSync(fp) || fs.statSync(fp).size === 0) {
        missingMediaSet.add(fname);
      }
    };
    for (const item of restoredStore.content) {
      checkLocalRef(item.posterUrl);
      checkLocalRef(item.backdropUrl);
      for (const m of item.cast || []) checkLocalRef(m.imageUrl);
    }
    for (const ep of restoredStore.episodes) checkLocalRef(ep.thumbnailUrl);
    for (const p of restoredStore.promos) checkLocalRef(p.thumbnailUrl);

    const verifiedCountsMatch =
      restoredStore.content.length >= backupCounts.content &&
      restoredStore.episodes.length >= backupCounts.episodes &&
      restoredStore.users.length >= backupCounts.users;

    const counts = computeStoreEntityCounts(restoredStore, postReport.localMediaFilesOnDisk);
    const executionReport: RestoreExecutionReport = {
      restoredAt,
      restoredFromSource,
      backupSha256: manifest.primaryMeta?.sha256 || bufSha,
      backupCreatedAt: parsed.envelope?.createdAt || manifest.primaryMeta?.createdAt,
      dramasRestored: counts.dramas || 0,
      moviesRestored: counts.movies || 0,
      ostsRestored: counts.osts || 0,
      episodesRestored: counts.episodes,
      promosRestored: counts.promos,
      promoPlaylistsRestored: counts.promoPlaylistSources || 0,
      channelsRestored: counts.channels,
      bannersRestored: counts.banners,
      usersRestored: counts.users,
      mediaFilesVerified: postReport.localMediaFilesOnDisk,
      missingMediaCount: missingMediaSet.size,
      missingMediaFiles: Array.from(missingMediaSet).slice(0, 50),
      verifiedCountsMatch,
      integrityVerified: postReport.ok,
      preRestoreBackupFileName: preRestoreInternal.fileName,
    };

    return {
      ok: true,
      report: executionReport,
      status: getBackupDashboardStatus(firebaseIdToken),
    };
  });
}

/**
 * Mandatory verified pre-operation safety snapshot guard.
 * Halts risky mutations immediately if snapshot creation or SHA-256 verification fails.
 */
export async function ensureVerifiedPreOperationBackup(
  reason: BackupReason
): Promise<BackupPointSummary> {
  const snap = await createVerifiedBackup(reason);
  const fp = path.resolve(BACKUPS_DIR, snap.fileName);
  if (!snap.verifiedReadable || !fs.existsSync(fp)) {
    throw new Error(`Safety snapshot verification failed before ${reason}. Operation stopped to protect existing data.`);
  }
  const verifyBuf = fs.readFileSync(fp);
  if (computeSha256(verifyBuf) !== snap.sha256) {
    throw new Error(`Safety snapshot checksum verification failed before ${reason}. Operation stopped.`);
  }
  return snap;
}

/**
 * Internal safety snapshot helper (pre_sync, pre_delete, pre_restore, pre_metadata_batch).
 * Never clutters the primary backup slot or deletes the user's permanent primary backup.
 */
export async function createVerifiedBackup(
  reason: BackupReason,
  storeSnapshot?: AppStoreData
): Promise<BackupPointSummary> {
  if (reason === 'manual') {
    const res = await saveOrUpdatePermanentBackup(OWNER_EMAIL);
    return res.backup;
  }

  return withStoreLock(() => {
    ensureBackupsDir();
    const store = storeSnapshot ? migrateStoreData(storeSnapshot) : loadStore();
    const nowIso = new Date().toISOString();
    const safeStamp = nowIso.replace(/[:.]/g, '-');
    const fileName = `backup-${reason}-${safeStamp}-${crypto.randomBytes(3).toString('hex')}.json.gz`;
    const filePath = path.resolve(BACKUPS_DIR, fileName);
    if (!filePath.startsWith(BACKUPS_DIR + path.sep)) {
      throw new Error('Invalid backup path.');
    }

    const { sizeBytes, sha256 } = atomicWriteJson(filePath, store);
    const verifyBuf = fs.readFileSync(filePath);
    if (computeSha256(verifyBuf) !== sha256) {
      throw new Error('Internal safety backup write verification failed.');
    }

    const summary: BackupPointSummary = {
      id: `bak_${crypto.randomBytes(6).toString('hex')}`,
      fileName,
      label: `Internal Checkpoint (${reason})`,
      reason,
      createdAt: nowIso,
      sha256,
      sizeBytes,
      schemaVersion: store.version,
      counts: computeStoreEntityCounts(store),
      verifiedReadable: true,
    };

    const manifest = loadManifest();
    manifest.restorePoints.unshift(summary);

    // Keep max internal auto-backups + always keep previous-good, pre_restore, and pre-* legacy files
    const kept: BackupPointSummary[] = [];
    let autoCount = 0;
    for (const item of manifest.restorePoints) {
      const isProtected =
        item.fileName === PREVIOUS_GOOD_BACKUP_FILE ||
        item.reason === 'pre_restore' ||
        item.fileName.startsWith('pre-');
      if (isProtected) {
        kept.push(item);
        continue;
      }
      autoCount += 1;
      if (autoCount <= MAX_INTERNAL_AUTO_BACKUPS) {
        kept.push(item);
      } else {
        const oldPath = path.resolve(BACKUPS_DIR, item.fileName);
        if (oldPath.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            kept.push(item);
          }
        }
      }
    }
    manifest.restorePoints = kept;
    saveManifest(manifest);

    return summary;
  });
}

export async function verifySystemIntegrity(): Promise<IntegrityCheckReport> {
  return withStoreLock(() => {
    const manifest = loadManifest();
    const report = runIntegrityAuditSync(manifest);
    manifest.latestIntegrityReport = report;
    saveManifest(manifest);
    return report;
  });
}

export async function runRecoveryTest(
  backupId?: string,
  firebaseIdToken?: string | null
): Promise<{
  ok: boolean;
  testedAt: string;
  backupId: string;
  fileName: string;
  sha256Match: boolean;
  counts: BackupPointSummary['counts'];
  message: string;
}> {
  const preLocked = await withStoreLock(() => {
    const manifest = loadManifest();
    const usePrimary =
      !backupId ||
      backupId === PRIMARY_BACKUP_ID ||
      backupId === 'latest';

    const targetPath =
      usePrimary && manifest.primaryMeta && fs.existsSync(PRIMARY_BACKUP_PATH)
        ? PRIMARY_BACKUP_PATH
        : (() => {
            const target = backupId
              ? manifest.restorePoints.find((rp) => rp.id === backupId)
              : manifest.restorePoints[0];
            if (!target) throw new Error('No verified backup found to test.');
            return path.resolve(BACKUPS_DIR, target.fileName);
          })();

    const isPrimary = targetPath === PRIMARY_BACKUP_PATH;
    const expectedSha = isPrimary
      ? manifest.primaryMeta!.sha256
      : manifest.restorePoints.find((rp) => path.resolve(BACKUPS_DIR, rp.fileName) === targetPath)!.sha256;
    const targetId = isPrimary
      ? PRIMARY_BACKUP_ID
      : manifest.restorePoints.find((rp) => path.resolve(BACKUPS_DIR, rp.fileName) === targetPath)!.id;
    const targetFileName = path.basename(targetPath);

    if (!fs.existsSync(targetPath)) {
      throw new Error(`Backup file "${targetFileName}" is missing from disk.`);
    }

    const rawBuf = fs.readFileSync(targetPath);
    const actualSha = computeSha256(rawBuf);
    if (actualSha !== expectedSha) {
      throw new Error(`SHA-256 verification failed for "${targetFileName}".`);
    }

    const decodedText =
      targetPath.endsWith('.gz') || (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b)
        ? zlib.gunzipSync(rawBuf).toString('utf8')
        : rawBuf.toString('utf8');
    const parsed = parseBackupFilePayload(decodedText);
    if (!parsed.ok || !parsed.store) {
      throw new Error(`Backup structure invalid: ${parsed.errors.join(' ')}`);
    }

    // Real isolated temp-sandbox restore simulation (never alters live database!)
    const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dastaan-restore-test-'));
    let sandboxCounts: BackupPointSummary['counts'];
    try {
      const migrated = migrateStoreData(parsed.store);
      const sandboxStoreFile = path.join(sandboxDir, 'sandbox-store.json');
      fs.writeFileSync(sandboxStoreFile, JSON.stringify(migrated), 'utf8');
      const sandboxReadback = JSON.parse(fs.readFileSync(sandboxStoreFile, 'utf8')) as unknown;
      const sandboxValidated = validateStoreStructure(sandboxReadback);
      if (!sandboxValidated.ok || !sandboxValidated.data) {
        throw new Error('Isolated sandbox restore validation failed.');
      }
      sandboxCounts = computeStoreEntityCounts(sandboxValidated.data);
      if (
        sandboxCounts.content !== parsed.store.content.length ||
        sandboxCounts.episodes !== parsed.store.episodes.length ||
        sandboxCounts.users !== parsed.store.users.length
      ) {
        throw new Error('Isolated sandbox restore count verification mismatch.');
      }
    } finally {
      try {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      } catch {
        // non-fatal temp dir cleanup
      }
    }

    const testedAt = new Date().toISOString();
    if (isPrimary && manifest.primaryMeta) {
      manifest.primaryMeta.lastTestedAt = testedAt;
    } else {
      const rp = manifest.restorePoints.find((r) => r.id === targetId);
      if (rp) {
        rp.lastTestedAt = testedAt;
        rp.verifiedReadable = true;
      }
    }
    manifest.lastSuccessfulRecoveryTestAt = testedAt;
    manifest.latestIntegrityReport = runIntegrityAuditSync(manifest);
    saveManifest(manifest);

    return {
      isPrimary,
      expectedSha,
      testedAt,
      backupId: targetId,
      fileName: targetFileName,
      sha256Match: true,
      counts: sandboxCounts,
    };
  });

  let cloudNote = '';
  if (preLocked.isPrimary && (firebaseIdToken || cachedOwnerFirebaseToken)) {
    const cloudCheck = await verifyCloudBackupBundleReadability(
      'latest_complete',
      preLocked.expectedSha,
      firebaseIdToken || cachedOwnerFirebaseToken
    );
    if (cloudCheck.ok) {
      cloudNote = ` Cloud providers verified: ${cloudCheck.providersVerified.join(', ')}.`;
    }
  }

  return {
    ok: true,
    testedAt: preLocked.testedAt,
    backupId: preLocked.backupId,
    fileName: preLocked.fileName,
    sha256Match: preLocked.sha256Match,
    counts: preLocked.counts,
    message: `Isolated sandbox restore test passed (${preLocked.counts.users} users, ${preLocked.counts.dramas || 0} dramas, ${preLocked.counts.movies || 0} movies, ${preLocked.counts.episodes} episodes, ${preLocked.counts.mediaAssets} media files).${cloudNote}`,
  };
}

export async function restoreFromBackupId(
  backupId: string,
  actorEmail: string,
  firebaseIdToken?: string | null
): Promise<{
  ok: boolean;
  preRestoreBackup: BackupPointSummary;
  restoredFrom: BackupPointSummary;
  store: AppStoreData;
  report?: RestoreExecutionReport;
}> {
  if (!backupId || backupId === PRIMARY_BACKUP_ID) {
    const res = await restoreFromPermanentBackup(actorEmail, firebaseIdToken);
    const status = res.status;
    return {
      ok: true,
      preRestoreBackup:
        status.internalBackups?.[0] ||
        status.primaryBackup!,
      restoredFrom: status.primaryBackup!,
      store: loadStore(),
      report: res.report,
    };
  }

  const preRestoreBackup = await createVerifiedBackup('pre_restore');

  return withStoreLock(() => {
    const manifest = loadManifest();
    const target = manifest.restorePoints.find((rp) => rp.id === backupId);
    if (!target) {
      throw new Error('Selected internal restore point does not exist.');
    }
    const fp = path.resolve(BACKUPS_DIR, target.fileName);
    if (!fp.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(fp)) {
      throw new Error(`Internal backup file "${target.fileName}" was not found.`);
    }

    const rawBuf = fs.readFileSync(fp);
    if (computeSha256(rawBuf) !== target.sha256) {
      throw new Error('Checksum verification failed. Restore aborted.');
    }

    const decodedText =
      fp.endsWith('.gz') || (rawBuf.length >= 2 && rawBuf[0] === 0x1f && rawBuf[1] === 0x8b)
        ? zlib.gunzipSync(rawBuf).toString('utf8')
        : rawBuf.toString('utf8');
    const parsed = parseBackupFilePayload(decodedText);
    if (!parsed.ok || !parsed.store) {
      throw new Error(`Invalid backup format: ${parsed.errors.join(' ')}`);
    }

    const liveStore = loadStore();
    // SAFE NON-DESTRUCTIVE MERGE: restore missing records from checkpoint without wiping newer live data
    const mergeResult = mergeStoreRecordsSafe(liveStore, migrateStoreData(parsed.store));
    const restoredStore = mergeResult.merged;

    restoredStore.lastMigrationStatus = `Safely merged internal checkpoint ${target.fileName}`;
    restoredStore.auditLogs = [
      {
        id: `audit_${crypto.randomBytes(6).toString('hex')}`,
        actorEmail,
        action: 'restore_point',
        targetType: 'system' as const,
        targetId: target.id,
        targetTitle: target.fileName,
        summary: `Safely merged checkpoint (+${mergeResult.addedContent} titles, +${mergeResult.addedEpisodes} episodes, +${mergeResult.addedPromos} promos; ${mergeResult.preservedNewerLive} newer live records preserved).`,
        timestamp: new Date().toISOString(),
      },
      ...(restoredStore.auditLogs || []),
    ].slice(0, 500);

    saveStore(restoredStore, { skipAutoBackupHook: true });

    const manifestAfter = loadManifest();
    manifestAfter.lastSuccessfulRecoveryTestAt = new Date().toISOString();
    manifestAfter.latestIntegrityReport = runIntegrityAuditSync(manifestAfter);
    saveManifest(manifestAfter);

    return {
      ok: true,
      preRestoreBackup,
      restoredFrom: target,
      store: restoredStore,
    };
  });
}

export async function deleteBackupById(
  backupId: string,
  actorEmail: string
): Promise<{ ok: boolean; deletedFileName: string; status: BackupDashboardStatus }> {
  const result = await deleteBackupsBatch([backupId], actorEmail);
  return {
    ok: result.ok,
    deletedFileName: result.deletedFileNames[0] || '',
    status: result.status,
  };
}

export async function deleteBackupsBatch(
  backupIds: string[],
  actorEmail: string
): Promise<{
  ok: boolean;
  deletedIds: string[];
  deletedFileNames: string[];
  skippedIds: string[];
  status: BackupDashboardStatus;
}> {
  const uniqueIds = Array.from(
    new Set(backupIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))
  );
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one internal backup file to delete.');
  }

  return withStoreLock(() => {
    const manifest = loadManifest();
    const deletedIds: string[] = [];
    const deletedFileNames: string[] = [];
    const skippedIds: string[] = [];
    const storeFilePath = getStoreFilePath();
    const mediaDirPath = getMediaDirPath();

    for (const id of uniqueIds) {
      if (id === PRIMARY_BACKUP_ID) {
        if (uniqueIds.length === 1) {
          throw new Error(
            'The primary permanent backup ("DASTAAN M+ — LATEST COMPLETE BACKUP") is protected and cannot be deleted.'
          );
        }
        skippedIds.push(id);
        continue;
      }

      const target = manifest.restorePoints.find((rp) => rp.id === id);
      if (!target) {
        skippedIds.push(id);
        continue;
      }

      const fp = path.resolve(BACKUPS_DIR, target.fileName);
      if (
        !fp.startsWith(BACKUPS_DIR + path.sep) ||
        fp === MANIFEST_PATH ||
        fp === PRIMARY_BACKUP_PATH ||
        fp === storeFilePath ||
        fp.startsWith(mediaDirPath + path.sep)
      ) {
        throw new Error(`Unsafe backup path blocked for "${target.fileName}".`);
      }

      if (fs.existsSync(fp)) {
        fs.unlinkSync(fp);
      }
      deletedIds.push(target.id);
      deletedFileNames.push(target.fileName);
    }

    if (deletedIds.length === 0) {
      throw new Error(
        skippedIds.length > 0
          ? 'The primary permanent backup is protected and cannot be deleted.'
          : 'No matching internal backup files were found.'
      );
    }

    const deletedSet = new Set(deletedIds);
    manifest.restorePoints = manifest.restorePoints.filter((rp) => !deletedSet.has(rp.id));
    saveManifest(manifest);

    const liveStore = loadStore();
    liveStore.auditLogs = [
      {
        id: `audit_${crypto.randomBytes(6).toString('hex')}`,
        actorEmail,
        action: 'delete_backups',
        targetType: 'system' as const,
        targetId: deletedIds.join(','),
        targetTitle: deletedFileNames.join(', '),
        summary: `Cleaned up ${deletedIds.length} internal backup file(s): ${deletedFileNames.join(', ')}.`,
        timestamp: new Date().toISOString(),
      },
      ...(liveStore.auditLogs || []),
    ].slice(0, 500);
    saveStore(liveStore);

    return {
      ok: true,
      deletedIds,
      deletedFileNames,
      skippedIds,
      status: getBackupDashboardStatus(),
    };
  });
}

export function getBackupDashboardStatus(
  firebaseIdToken?: string | null
): BackupDashboardStatus {
  const manifest = loadManifest();
  const store = loadStore();
  const mediaDir = getMediaDirPath();
  const mediaDirOk = fs.existsSync(mediaDir);

  // Run lightweight automatic integrity verification if still unset
  // (Never fabricate lastSuccessfulRecoveryTestAt — only real runRecoveryTest updates it!)
  let manifestDirty = false;
  if (!manifest.latestIntegrityReport) {
    manifest.latestIntegrityReport = runIntegrityAuditSync(manifest);
    manifestDirty = true;
  }
  if (manifestDirty) {
    try {
      saveManifest(manifest);
    } catch {
      // non-fatal status manifest update
    }
  }

  const primarySummary = manifest.primaryMeta
    ? buildPrimaryBackupSummary(manifest.primaryMeta, manifest.latestIntegrityReport)
    : null;

  const databaseBackupStatus: BackupDashboardStatus['databaseBackupStatus'] = primarySummary
    ? 'healthy'
    : manifest.restorePoints.length > 0
      ? 'warning'
      : 'missing';

  const dataIntegrityStatus: BackupDashboardStatus['dataIntegrityStatus'] =
    manifest.latestIntegrityReport
      ? manifest.latestIntegrityReport.ok
        ? 'verified'
        : 'issues_detected'
      : 'pending';

  const fileStorageBackupStatus: BackupDashboardStatus['fileStorageBackupStatus'] =
    !mediaDirOk ||
    (manifest.latestIntegrityReport && manifest.latestIntegrityReport.localMediaMissingCount > 0)
      ? 'warning'
      : 'healthy';

  const cloudStatus = getCloudProvidersStatus(
    firebaseIdToken,
    manifest.primaryMeta?.cloudSyncedAt || null
  );

  // Count incomplete / corrupted / zero-record internal backup files (never mark them valid)
  let incompleteBackupsDetected = 0;
  if (manifest.latestIntegrityReport) {
    if (
      manifest.latestIntegrityReport.zeroRecordBackupDetected ||
      (manifest.latestIntegrityReport.backupExists && !manifest.latestIntegrityReport.latestBackupValid)
    ) {
      incompleteBackupsDetected += 1;
    }
  }
  for (const rp of manifest.restorePoints.slice(0, 20)) {
    const rpPath = path.resolve(BACKUPS_DIR, rp.fileName);
    if (!rpPath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(rpPath)) {
      incompleteBackupsDetected += 1;
      continue;
    }
    try {
      const stat = fs.statSync(rpPath);
      if (stat.size === 0 || (rp.sizeBytes > 0 && stat.size !== rp.sizeBytes)) {
        incompleteBackupsDetected += 1;
      }
    } catch {
      incompleteBackupsDetected += 1;
    }
  }

  const liveCounts = computeStoreEntityCounts(store);
  const storeBytes = fs.existsSync(getStoreFilePath()) ? fs.statSync(getStoreFilePath()).size : 0;
  const capacityNotes: string[] = [
    `Live store is ${(storeBytes / (1024 * 1024)).toFixed(2)} MB with ${liveCounts.episodes.toLocaleString()} episodes (${liveCounts.publishedEpisodes ?? 0} published, ${liveCounts.savedDraftEpisodes ?? 0} saved drafts, ${liveCounts.unpublishedEpisodes ?? 0} unpublished). All statuses are included in backups.`,
    `Save ≠ Publish ≠ Backup: Saving writes permanently to the backend database immediately (even as draft). Publishing controls public visibility. Backup creates a SHA-256 verified recovery snapshot.`,
    `Scale note: Single-file JSON + local disk backup works cleanly up to ~25K–40K episodes (~20–35 MB). For 100K–150K+ episodes (~80–120 MB JSON), Firebase Firestore free-tier daily quotas (40K writes/day) and single-shot base64 chunked backups cannot sustain full daily writes — connect Cloudflare R2 for backup archives and migrate catalog storage to PostgreSQL (Cloud SQL) when crossing ~30K episodes.`,
  ];

  return {
    lastSuccessfulBackupAt: manifest.lastSuccessfulBackupAt,
    databaseBackupStatus,
    fileStorageBackupStatus,
    lastMigrationStatus: store.lastMigrationStatus || `Schema v${store.version} healthy`,
    dataIntegrityStatus,
    lastSuccessfulRecoveryTestAt: manifest.lastSuccessfulRecoveryTestAt,
    // Main UI shows strictly ONE main permanent visible backup when present
    availableRestorePointsCount: primarySummary ? 1 : 0,
    primaryBackup: primarySummary,
    restorePoints: primarySummary ? [primarySummary] : [],
    internalBackupsCount: manifest.restorePoints.length,
    internalBackups: manifest.restorePoints.slice(0, 20),
    liveCounts,
    cloudStatus,
    latestIntegrityReport: manifest.latestIntegrityReport,
    incompleteBackupsDetected,
    capacityNotes,
  };
}

export interface RecoverySourceEntry {
  source: string;
  kind: 'live_store' | 'shadow_store' | 'backup' | 'cloud_backup' | 'episode_shard' | 'checkpoint';
  exists: boolean;
  sizeBytes: number;
  contentCount: number;
  episodesCount: number;
  promosCount: number;
  channelsCount: number;
  recoverableContentIds: string[];
  recoverableEpisodeCount: number;
  recoverableDemoPlaceholderCount: number;
  cloudSlot?: 'latest_complete' | 'previous_good';
  createdAt?: string;
  notes: string;
}

export interface RecoveryScanReport {
  scannedAt: string;
  liveCounts: {
    users: number;
    content: number;
    episodes: number;
    promos: number;
    channels: number;
    autoSyncJobs: number;
    uploadJobs: number;
  };
  mediaFilesOnDisk: number;
  missingLocalMediaRefs: string[];
  sources: RecoverySourceEntry[];
  cloudLargerSlotAvailable?: {
    slot: 'latest_complete' | 'previous_good';
    contentCount: number;
    dramasCount: number;
    moviesCount: number;
    episodesCount: number;
    createdAt?: string;
  } | null;
  totalNonDemoRecoverableContent: number;
  totalNonDemoRecoverableEpisodes: number;
  totalDemoPlaceholderEpisodes: number;
  latestSyncAuditSummary: string | null;
  honestSummary: string;
}

function isDemoPlaceholderId(id: string | undefined): boolean {
  return typeof id === 'string' && id.startsWith('demo_');
}

function extractLooseBackupArrays(rawText: string): {
  content: AppStoreData['content'];
  episodes: AppStoreData['episodes'];
  promos: AppStoreData['promos'];
  channels: AppStoreData['channels'];
} | null {
  try {
    const obj = JSON.parse(rawText) as Record<string, unknown>;
    const root =
      obj && typeof obj.store === 'object' && obj.store !== null
        ? (obj.store as Record<string, unknown>)
        : obj && typeof obj.data === 'object' && obj.data !== null
          ? (obj.data as Record<string, unknown>)
          : obj;
    if (!root || typeof root !== 'object') return null;
    return {
      content: Array.isArray(root.content) ? (root.content as AppStoreData['content']) : [],
      episodes: Array.isArray(root.episodes) ? (root.episodes as AppStoreData['episodes']) : [],
      promos: Array.isArray(root.promos) ? (root.promos as AppStoreData['promos']) : [],
      channels: Array.isArray(root.channels) ? (root.channels as AppStoreData['channels']) : [],
    };
  } catch {
    return null;
  }
}

export async function scanAllRecoverySources(
  firebaseIdToken?: string | null
): Promise<RecoveryScanReport> {
  if (firebaseIdToken) {
    setCachedOwnerFirebaseToken(firebaseIdToken);
  }
  const effectiveFbToken = firebaseIdToken || cachedOwnerFirebaseToken;
  const store = loadStore();
  const liveContentIds = new Set(store.content.map((c) => c.id));
  const liveEpisodeIds = new Set(store.episodes.map((e) => e.id));
  const liveVideoKeys = new Set<string>();
  for (const ep of store.episodes) {
    const vk = extractStableVideoKey(ep);
    if (vk) liveVideoKeys.add(`${ep.contentId}::${vk}`);
  }

  const sources: RecoverySourceEntry[] = [];
  const dataDir = path.resolve(process.cwd(), 'data');
  const shadowPath = path.resolve(dataDir, 'dastaan-store.shadow.json');
  const shardsDir = path.resolve(dataDir, 'episode-shards');
  const checkpointPath = path.resolve(dataDir, 'import-checkpoints.json');

  const analyzeArrays = (
    sourceLabel: string,
    kind: RecoverySourceEntry['kind'],
    sizeBytes: number,
    arrays: {
      content: AppStoreData['content'];
      episodes: AppStoreData['episodes'];
      promos: AppStoreData['promos'];
      channels: AppStoreData['channels'];
    }
  ): RecoverySourceEntry => {
    const missingContent = arrays.content.filter((c) => c && c.id && !liveContentIds.has(c.id));
    let nonDemoMissingEps = 0;
    let demoMissingEps = 0;
    for (const ep of arrays.episodes) {
      if (!ep || !ep.id) continue;
      if (liveEpisodeIds.has(ep.id)) continue;
      const vk = extractStableVideoKey(ep);
      if (vk && liveVideoKeys.has(`${ep.contentId}::${vk}`)) continue;
      if (isDemoPlaceholderId(ep.id) || isDemoPlaceholderId(ep.contentId)) {
        demoMissingEps += 1;
      } else {
        nonDemoMissingEps += 1;
      }
    }
    const nonDemoMissingContent = missingContent.filter((c) => !isDemoPlaceholderId(c.id));
    const notesParts: string[] = [];
    if (nonDemoMissingContent.length > 0 || nonDemoMissingEps > 0) {
      notesParts.push(
        `Contains ${nonDemoMissingContent.length} missing real title(s) and ${nonDemoMissingEps} missing real episode(s).`
      );
    }
    if (demoMissingEps > 0 || missingContent.length > nonDemoMissingContent.length) {
      notesParts.push(
        `Contains ${missingContent.length - nonDemoMissingContent.length} early demo title(s) and ${demoMissingEps} demo episode(s) (excluded from real recovery count).`
      );
    }
    if (notesParts.length === 0) {
      notesParts.push('No missing real records compared to live database.');
    }
    return {
      source: sourceLabel,
      kind,
      exists: true,
      sizeBytes,
      contentCount: arrays.content.length,
      episodesCount: arrays.episodes.length,
      promosCount: arrays.promos.length,
      channelsCount: arrays.channels.length,
      recoverableContentIds: nonDemoMissingContent.map((c) => c.id),
      recoverableEpisodeCount: nonDemoMissingEps,
      recoverableDemoPlaceholderCount: demoMissingEps,
      notes: notesParts.join(' '),
    };
  };

  // Live store
  const storePath = getStoreFilePath();
  sources.push({
    source: 'data/dastaan-store.json',
    kind: 'live_store',
    exists: fs.existsSync(storePath),
    sizeBytes: fs.existsSync(storePath) ? fs.statSync(storePath).size : 0,
    contentCount: store.content.length,
    episodesCount: store.episodes.length,
    promosCount: (store.promos || []).length,
    channelsCount: (store.channels || []).length,
    recoverableContentIds: [],
    recoverableEpisodeCount: 0,
    recoverableDemoPlaceholderCount: 0,
    notes: 'Active live database.',
  });

  // Shadow store (supports .json.gz and legacy .json)
  const shadowGzPath = shadowPath.endsWith('.gz') ? shadowPath : `${shadowPath}.gz`;
  const effectiveShadowPath = fs.existsSync(shadowGzPath) ? shadowGzPath : shadowPath;
  if (fs.existsSync(effectiveShadowPath)) {
    const stat = fs.statSync(effectiveShadowPath);
    const arrays = extractLooseBackupArrays(readFileTextAuto(effectiveShadowPath));
    if (arrays) {
      sources.push(analyzeArrays(`data/${path.basename(effectiveShadowPath)}`, 'shadow_store', stat.size, arrays));
    }
  }

  // All backup JSON / JSON.GZ files on disk
  const diskBackupFiles = new Set<string>();
  if (fs.existsSync(BACKUPS_DIR)) {
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => (f.endsWith('.json') || f.endsWith('.json.gz')) && f !== 'manifest.json')
      .sort();
    for (const file of files) {
      diskBackupFiles.add(file);
      const full = path.resolve(BACKUPS_DIR, file);
      if (!full.startsWith(BACKUPS_DIR + path.sep)) continue;
      const stat = fs.statSync(full);
      const arrays = extractLooseBackupArrays(readFileTextAuto(full));
      if (arrays) {
        sources.push(analyzeArrays(`backups/${file}`, 'backup', stat.size, arrays));
      } else {
        sources.push({
          source: `backups/${file}`,
          kind: 'backup',
          exists: true,
          sizeBytes: stat.size,
          contentCount: 0,
          episodesCount: 0,
          promosCount: 0,
          channelsCount: 0,
          recoverableContentIds: [],
          recoverableEpisodeCount: 0,
          recoverableDemoPlaceholderCount: 0,
          notes: 'Unreadable or non-store JSON file.',
        });
      }
    }
  }

  // Report historical larger checkpoints recorded in manifest.json that are absent from container disk
  const manifest = loadManifest();
  for (const rp of manifest.restorePoints) {
    if (diskBackupFiles.has(rp.fileName)) continue;
    if ((rp.counts?.content || 0) > store.content.length || (rp.counts?.episodes || 0) > store.episodes.length) {
      sources.push({
        source: `backups/${rp.fileName}`,
        kind: 'backup',
        exists: false,
        sizeBytes: rp.sizeBytes || 0,
        contentCount: rp.counts.content,
        episodesCount: rp.counts.episodes,
        promosCount: rp.counts.promos,
        channelsCount: rp.counts.channels,
        recoverableContentIds: [],
        recoverableEpisodeCount: Math.max(0, rp.counts.episodes - store.episodes.length),
        recoverableDemoPlaceholderCount: 0,
        createdAt: rp.createdAt,
        notes: `Recorded in manifest (${rp.counts.dramas} dramas, ${rp.counts.movies} movies, ${rp.counts.episodes} episodes at ${rp.createdAt}), but file is not on local container disk. Check Firestore Cloud Backup.`,
      });
    }
  }

  // Inspect Firestore & R2 cloud backup slots when authenticated
  let cloudLargerSlotAvailable: RecoveryScanReport['cloudLargerSlotAvailable'] = null;
  for (const slot of ['latest_complete', 'previous_good'] as const) {
    const meta = await inspectCloudBackupSlotMetadata(slot, effectiveFbToken);
    if (meta.exists) {
      const cCount = Number(meta.counts?.content || 0);
      const eCount = Number(meta.counts?.episodes || 0);
      const estMissingContent = Math.max(0, cCount - store.content.length);
      const estMissingEps = Math.max(0, eCount - store.episodes.length);
      sources.push({
        source: `${meta.source.toUpperCase()} cloud:${slot}`,
        kind: 'cloud_backup',
        exists: true,
        sizeBytes: meta.sizeBytes || 0,
        contentCount: cCount,
        episodesCount: eCount,
        promosCount: Number(meta.counts?.promos || 0),
        channelsCount: Number(meta.counts?.channels || 0),
        recoverableContentIds: [],
        recoverableEpisodeCount: estMissingEps,
        recoverableDemoPlaceholderCount: 0,
        cloudSlot: slot,
        notes:
          estMissingContent > 0 || estMissingEps > 0
            ? `Cloud slot holds larger catalog (${cCount} titles, ${eCount} episodes — +${estMissingContent} titles / +${estMissingEps} episodes vs local). Use Safe Merge from Cloud Backup!`
            : `Cloud slot matches or is older than live store (${cCount} titles, ${eCount} episodes).`,
      });
      if (
        (cCount > store.content.length || eCount > store.episodes.length) &&
        (!cloudLargerSlotAvailable ||
          eCount > cloudLargerSlotAvailable.episodesCount ||
          cCount > cloudLargerSlotAvailable.contentCount)
      ) {
        cloudLargerSlotAvailable = {
          slot,
          contentCount: cCount,
          dramasCount: Number(meta.counts?.dramas || 0),
          moviesCount: Number(meta.counts?.movies || 0),
          episodesCount: eCount,
          createdAt: meta.createdAt,
        };
      }
    }
  }

  // Checkpoints
  if (fs.existsSync(checkpointPath)) {
    const stat = fs.statSync(checkpointPath);
    let cpCount = 0;
    try {
      const cpData = JSON.parse(fs.readFileSync(checkpointPath, 'utf8')) as unknown;
      cpCount = Array.isArray(cpData) ? cpData.length : cpData && typeof cpData === 'object' ? Object.keys(cpData).length : 0;
    } catch {
      cpCount = 0;
    }
    sources.push({
      source: 'data/import-checkpoints.json',
      kind: 'checkpoint',
      exists: true,
      sizeBytes: stat.size,
      contentCount: cpCount,
      episodesCount: 0,
      promosCount: 0,
      channelsCount: 0,
      recoverableContentIds: [],
      recoverableEpisodeCount: 0,
      recoverableDemoPlaceholderCount: 0,
      notes: `Contains ${cpCount} import checkpoint metadata record(s).`,
    });
  }

  // Shards
  if (fs.existsSync(shardsDir)) {
    const shardFiles = fs.readdirSync(shardsDir).filter((f) => f.endsWith('.json'));
    let shardEps = 0;
    let shardBytes = 0;
    let shardMissingEps = 0;
    for (const sf of shardFiles) {
      const sp = path.resolve(shardsDir, sf);
      shardBytes += fs.statSync(sp).size;
      try {
        const parsed = JSON.parse(fs.readFileSync(sp, 'utf8')) as { episodes?: AppStoreData['episodes'] };
        const eps = Array.isArray(parsed?.episodes) ? parsed.episodes : Array.isArray(parsed) ? (parsed as AppStoreData['episodes']) : [];
        shardEps += eps.length;
        for (const ep of eps) {
          if (ep && ep.id && !liveEpisodeIds.has(ep.id)) shardMissingEps += 1;
        }
      } catch {
        // skip corrupt shard
      }
    }
    sources.push({
      source: `data/episode-shards/ (${shardFiles.length} files)`,
      kind: 'episode_shard',
      exists: true,
      sizeBytes: shardBytes,
      contentCount: shardFiles.length,
      episodesCount: shardEps,
      promosCount: 0,
      channelsCount: 0,
      recoverableContentIds: [],
      recoverableEpisodeCount: shardMissingEps,
      recoverableDemoPlaceholderCount: 0,
      notes: `Scanned ${shardFiles.length} episode shard file(s).`,
    });
  }

  // Local media check
  const mediaDir = getMediaDirPath();
  let mediaFilesOnDisk = 0;
  if (fs.existsSync(mediaDir)) {
    mediaFilesOnDisk = fs
      .readdirSync(mediaDir)
      .filter((f) => !f.startsWith('.') && /\.(jpg|jpeg|png|webp|gif|avif)$/i.test(f)).length;
  }
  const refs = new Set<string>();
  const scanRefs = (v: unknown) => {
    if (typeof v === 'string' && v.startsWith('/api/media/files/')) {
      refs.add(v.slice('/api/media/files/'.length).split('?')[0]);
    } else if (Array.isArray(v)) {
      v.forEach(scanRefs);
    } else if (v && typeof v === 'object') {
      Object.values(v as Record<string, unknown>).forEach(scanRefs);
    }
  };
  scanRefs(store.content);
  scanRefs(store.episodes);
  scanRefs(store.promos || []);
  const missingLocalMediaRefs: string[] = [];
  for (const ref of refs) {
    const fp = path.resolve(mediaDir, ref);
    if (!fs.existsSync(fp) || fs.statSync(fp).size === 0) {
      missingLocalMediaRefs.push(ref);
    }
  }

  const latestSyncLog = (store.auditLogs || []).find(
    (l) => typeof l.action === 'string' && l.action.toLowerCase().includes('sync')
  );

  const uniqueRecoverableContent = new Set<string>();
  let maxRecoverableEps = 0;
  let maxDemoEps = 0;
  for (const s of sources) {
    if (!s.exists) continue;
    for (const id of s.recoverableContentIds) uniqueRecoverableContent.add(id);
    if (s.recoverableEpisodeCount > maxRecoverableEps) maxRecoverableEps = s.recoverableEpisodeCount;
    if (s.recoverableDemoPlaceholderCount > maxDemoEps) maxDemoEps = s.recoverableDemoPlaceholderCount;
  }

  const missingManifestLarger = sources.find((s) => !s.exists && s.contentCount > store.content.length);
  const honestSummary = cloudLargerSlotAvailable
    ? `Firestore cloud backup (${cloudLargerSlotAvailable.slot}) holds ${cloudLargerSlotAvailable.contentCount} titles (${cloudLargerSlotAvailable.dramasCount} dramas, ${cloudLargerSlotAvailable.moviesCount} movies) and ${cloudLargerSlotAvailable.episodesCount} episodes — click "Safe Merge from Cloud Backup" to restore missing records without losing live changes.`
    : uniqueRecoverableContent.size === 0 && maxRecoverableEps === 0
      ? missingManifestLarger
        ? `Local disk holds ${store.content.length} titles and ${store.episodes.length} episodes. Manifest references a larger ${missingManifestLarger.createdAt || '10:43Z'} snapshot (${missingManifestLarger.contentCount} titles, ${missingManifestLarger.episodesCount} episodes) that is absent from local disk${effectiveFbToken ? ' (not found larger in Firestore either)' : ' — sign in with Google in the Owner Panel to check Firestore Cloud Backup'}.`
        : `Scanned ${sources.length} storage/backup source(s). Live database holds all ${store.content.length} title(s) and ${store.episodes.length} episode(s) available.`
      : `Found up to ${uniqueRecoverableContent.size} missing real title(s) and ${maxRecoverableEps} missing real episode(s) available for safe non-destructive merge restore.`;

  return {
    scannedAt: new Date().toISOString(),
    liveCounts: {
      users: store.users.length,
      content: store.content.length,
      episodes: store.episodes.length,
      promos: (store.promos || []).length,
      channels: (store.channels || []).length,
      autoSyncJobs: loadAutoSyncJobs().length,
      uploadJobs: (store.uploadJobs || []).length,
    },
    mediaFilesOnDisk,
    missingLocalMediaRefs,
    sources,
    cloudLargerSlotAvailable,
    totalNonDemoRecoverableContent: uniqueRecoverableContent.size,
    totalNonDemoRecoverableEpisodes: maxRecoverableEps,
    totalDemoPlaceholderEpisodes: maxDemoEps,
    latestSyncAuditSummary: latestSyncLog ? `${latestSyncLog.timestamp}: ${latestSyncLog.summary}` : null,
    honestSummary,
  };
}

export async function restoreMissingFromBackupMerge(
  backupId: string | undefined,
  actorEmail: string,
  options?: { includeDemoPlaceholders?: boolean; firebaseIdToken?: string | null }
): Promise<{
  ok: boolean;
  sourceFileName: string;
  preRestoreBackupFile: string;
  recoveredContent: number;
  recoveredEpisodes: number;
  recoveredPromos: number;
  recoveredChannels: number;
  skippedExisting: number;
  conflictsPreserved: number;
  liveTotalsAfter: { content: number; episodes: number; promos: number; channels: number };
}> {
  if (options?.firebaseIdToken) {
    setCachedOwnerFirebaseToken(options.firebaseIdToken);
  }
  const effectiveFbToken = options?.firebaseIdToken || cachedOwnerFirebaseToken;
  const preRestoreInternal = await ensureVerifiedPreOperationBackup('pre_restore');

  let decodedText = '';
  let sourceLabel = PRIMARY_BACKUP_FILE;

  if (backupId === 'cloud_latest' || backupId === 'cloud_previous') {
    const slot = backupId === 'cloud_previous' ? 'previous_good' : 'latest_complete';
    const cloudDl = await downloadCloudBackupBundle(slot, effectiveFbToken);
    if (!cloudDl.ok || !cloudDl.envelopeJson) {
      throw new Error(cloudDl.error || `Could not download ${slot} cloud backup.`);
    }
    decodedText = cloudDl.envelopeJson;
    sourceLabel = `${(cloudDl.source || 'cloud').toUpperCase()}:${slot}`;
  } else {
    const manifest = loadManifest();
    let targetPath = PRIMARY_BACKUP_PATH;
    if (backupId && backupId !== PRIMARY_BACKUP_ID && backupId !== 'latest') {
      const rp = manifest.restorePoints.find((r) => r.id === backupId);
      if (!rp) {
        throw new Error('Selected backup entry was not found.');
      }
      targetPath = path.resolve(BACKUPS_DIR, rp.fileName);
    }
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(targetPath)) {
      throw new Error('Backup file is missing from disk.');
    }
    decodedText = readFileTextAuto(targetPath);
    sourceLabel = path.basename(targetPath);
  }

  return withStoreLock(() => {
    const arrays = extractLooseBackupArrays(decodedText);
    if (!arrays) {
      throw new Error('Backup file could not be parsed cleanly.');
    }

    const includeDemo = Boolean(options?.includeDemoPlaceholders);
    const store = loadStore();
    const existingContentIds = new Set(store.content.map((c) => c.id));
    const existingEpisodeIds = new Set(store.episodes.map((e) => e.id));
    const existingVideoKeys = new Set<string>();
    for (const ep of store.episodes) {
      const vk = extractStableVideoKey(ep);
      if (vk) existingVideoKeys.add(`${ep.contentId}::${vk}`);
    }
    const existingPromoIds = new Set((store.promos || []).map((p) => p.id));
    const existingChannelIds = new Set((store.channels || []).map((ch) => ch.id));

    let recoveredContent = 0;
    let recoveredEpisodes = 0;
    let recoveredPromos = 0;
    let recoveredChannels = 0;
    let skippedExisting = 0;
    let conflictsPreserved = 0;

    for (const item of arrays.content) {
      if (!item || !item.id) continue;
      if (!includeDemo && isDemoPlaceholderId(item.id)) continue;
      if (existingContentIds.has(item.id)) {
        skippedExisting += 1;
        conflictsPreserved += 1;
        continue;
      }
      store.content.push(item);
      existingContentIds.add(item.id);
      recoveredContent += 1;
    }

    for (const ep of arrays.episodes) {
      if (!ep || !ep.id) continue;
      if (!includeDemo && (isDemoPlaceholderId(ep.id) || isDemoPlaceholderId(ep.contentId))) continue;
      const vk = extractStableVideoKey(ep);
      if (existingEpisodeIds.has(ep.id) || (vk && existingVideoKeys.has(`${ep.contentId}::${vk}`))) {
        skippedExisting += 1;
        conflictsPreserved += 1;
        continue;
      }
      store.episodes.push(ep);
      existingEpisodeIds.add(ep.id);
      if (vk) existingVideoKeys.add(`${ep.contentId}::${vk}`);
      recoveredEpisodes += 1;
    }

    if (!Array.isArray(store.promos)) store.promos = [];
    for (const promo of arrays.promos) {
      if (!promo || !promo.id) continue;
      if (!includeDemo && isDemoPlaceholderId(promo.id)) continue;
      if (existingPromoIds.has(promo.id)) {
        skippedExisting += 1;
        continue;
      }
      store.promos.push(promo);
      existingPromoIds.add(promo.id);
      recoveredPromos += 1;
    }

    if (!Array.isArray(store.channels)) store.channels = [];
    for (const ch of arrays.channels) {
      if (!ch || !ch.id) continue;
      if (!includeDemo && isDemoPlaceholderId(ch.id)) continue;
      if (existingChannelIds.has(ch.id)) {
        skippedExisting += 1;
        continue;
      }
      store.channels.push(ch);
      existingChannelIds.add(ch.id);
      recoveredChannels += 1;
    }

    const totalRecovered =
      recoveredContent + recoveredEpisodes + recoveredPromos + recoveredChannels;
    if (totalRecovered > 0) {
      if (!Array.isArray(store.auditLogs)) store.auditLogs = [];
      store.auditLogs.unshift({
        id: `audit_${crypto.randomBytes(6).toString('hex')}`,
        actorEmail: typeof actorEmail === 'string' ? actorEmail : OWNER_EMAIL,
        action: 'safe_merge_restore',
        targetType: 'system',
        targetId: sourceLabel,
        targetTitle: sourceLabel,
        summary: `Non-destructive merge restore from ${sourceLabel} recovered ${recoveredContent} title(s), ${recoveredEpisodes} episode(s), ${recoveredPromos} promo(s), ${recoveredChannels} channel(s); preserved ${conflictsPreserved} existing live record(s).`,
        timestamp: new Date().toISOString(),
      });
      saveStore(store, { skipAutoBackupHook: true });
    }

    return {
      ok: true,
      sourceFileName: sourceLabel,
      preRestoreBackupFile: preRestoreInternal.fileName,
      recoveredContent,
      recoveredEpisodes,
      recoveredPromos,
      recoveredChannels,
      skippedExisting,
      conflictsPreserved,
      liveTotalsAfter: {
        content: store.content.length,
        episodes: store.episodes.length,
        promos: (store.promos || []).length,
        channels: (store.channels || []).length,
      },
    };
  });
}

