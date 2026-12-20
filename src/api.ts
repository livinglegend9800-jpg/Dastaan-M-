import { Capacitor } from '@capacitor/core';
import { getFreshFirebaseIdToken } from './firebase';
import type {
  BackupDashboardStatus,
  BackupPointSummary,
  Episode,
  IntegrityCheckReport,
  MediaContent,
  MetadataRecoveryCandidate,
  MetadataRecoveryDraft,
  PromoCategory,
  PromoPlaylistSource,
  PublicationStatus,
  RestoreExecutionReport,
  UpcomingPromo,
  UserSession,
  WatchHistoryItem,
  WatchlistItem,
} from './types';

const API_BASE_STORAGE_KEY = 'dastaan_api_base_url';
const DEFAULT_NATIVE_SERVER_URL =
  import.meta.env.VITE_API_BASE_URL ||
  'https://ais-pre-zyn2whi3vhbssht2feqt6j-819920391745.asia-southeast1.run.app';

export function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getApiBaseUrl(): string {
  if (!isNativeAndroidApp()) {
    return '';
  }
  const custom = localStorage.getItem(API_BASE_STORAGE_KEY)?.trim();
  return (custom || DEFAULT_NATIVE_SERVER_URL).replace(/\/+$/, '');
}

export function setCustomApiBaseUrl(url: string) {
  const clean = url.trim().replace(/\/+$/, '');
  if (!clean) {
    localStorage.removeItem(API_BASE_STORAGE_KEY);
  } else {
    localStorage.setItem(API_BASE_STORAGE_KEY, clean);
  }
}

export async function apiFetch(
  path: string,
  init: RequestInit & { token?: string | null; includeFirebaseToken?: boolean } = {}
): Promise<Response> {
  const base = getApiBaseUrl();
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const headers = new Headers(init.headers || {});
  headers.set('X-Requested-With', 'DastaanMPlus');
  if (init.token) {
    headers.set('Authorization', `Bearer ${init.token}`);
  }
  if (init.includeFirebaseToken && !headers.has('X-Firebase-Id-Token')) {
    const fbToken = await getFreshFirebaseIdToken().catch(() => null);
    if (fbToken) {
      headers.set('X-Firebase-Id-Token', fbToken);
    }
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(url, {
    ...init,
    headers,
    credentials: isNativeAndroidApp() ? 'omit' : 'include',
  });
}

export async function safeParseJson<T = Record<string, unknown>>(
  resp: Response
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const text = await resp.text();
  const trimmed = text.trim();
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();

  if (!trimmed) {
    return {
      ok: resp.ok,
      status: resp.status,
      data: null,
      error: resp.ok ? undefined : `Server returned HTTP ${resp.status} with an empty response.`,
    };
  }

  if (
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<html') ||
    contentType.includes('text/html')
  ) {
    return {
      ok: false,
      status: resp.status,
      data: null,
      error:
        resp.status === 404
          ? 'Requested API route is not available on this server.'
          : `Server returned HTML instead of JSON (HTTP ${resp.status}). Please refresh or check connection.`,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T & { error?: string; message?: string };
    const errText =
      !resp.ok && parsed && typeof parsed === 'object'
        ? parsed.error || parsed.message || `Request failed (HTTP ${resp.status}).`
        : undefined;
    return {
      ok: resp.ok,
      status: resp.status,
      data: parsed,
      error: errText,
    };
  } catch {
    return {
      ok: false,
      status: resp.status,
      data: null,
      error: `Invalid JSON response from server (HTTP ${resp.status}).`,
    };
  }
}

export async function apiJson<T = Record<string, unknown>>(
  path: string,
  init: RequestInit & { token?: string | null; includeFirebaseToken?: boolean } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  try {
    const resp = await apiFetch(path, init);
    return await safeParseJson<T>(resp);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Network request failed.',
    };
  }
}

export async function fetchBackupDashboardStatus(token?: string | null) {
  return apiJson<BackupDashboardStatus>('/api/admin/backups/status', {
    token,
    includeFirebaseToken: true,
  });
}

export async function savePrimaryBackupNow(
  token?: string | null,
  options?: { allowEmptyOverwrite?: boolean }
) {
  return apiJson<{
    ok: boolean;
    backup: BackupPointSummary;
    cloudWarnings: string[];
    status: BackupDashboardStatus;
  }>('/api/admin/backups/save-primary', {
    method: 'POST',
    token,
    includeFirebaseToken: true,
    body: JSON.stringify({ allowEmptyOverwrite: Boolean(options?.allowEmptyOverwrite) }),
  });
}

export async function restorePrimaryBackupNow(token?: string | null) {
  return apiJson<{
    ok: boolean;
    report: RestoreExecutionReport;
    status: BackupDashboardStatus;
  }>('/api/admin/backups/restore-primary', {
    method: 'POST',
    token,
    includeFirebaseToken: true,
  });
}

export async function createVerifiedBackupNow(token?: string | null) {
  return apiJson<{ ok: boolean; backup: BackupPointSummary; status: BackupDashboardStatus }>(
    '/api/admin/backups/create',
    { method: 'POST', token, includeFirebaseToken: true }
  );
}

export async function verifySystemIntegrityNow(token?: string | null) {
  return apiJson<{ ok: boolean; report: IntegrityCheckReport; status: BackupDashboardStatus }>(
    '/api/admin/backups/verify-integrity',
    { method: 'POST', token, includeFirebaseToken: true }
  );
}

export async function runRecoveryTestNow(backupId: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    result: { backupId: string; fileName: string; message: string };
    status: BackupDashboardStatus;
  }>(`/api/admin/backups/${encodeURIComponent(backupId)}/test-restore`, {
    method: 'POST',
    token,
    includeFirebaseToken: true,
  });
}

export async function restoreFromBackupPointNow(backupId: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    preRestoreBackup: BackupPointSummary;
    restoredFrom: BackupPointSummary;
    report?: RestoreExecutionReport;
    status: BackupDashboardStatus;
  }>(`/api/admin/backups/${encodeURIComponent(backupId)}/restore`, {
    method: 'POST',
    token,
    includeFirebaseToken: true,
  });
}

export async function deleteBackupPointNow(backupId: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    deletedFileName: string;
    status: BackupDashboardStatus;
  }>(`/api/admin/backups/${encodeURIComponent(backupId)}`, {
    method: 'DELETE',
    token,
    includeFirebaseToken: true,
  });
}

export async function deleteBackupsBatchNow(backupIds: string[], token?: string | null) {
  return apiJson<{
    ok: boolean;
    deletedIds: string[];
    deletedFileNames: string[];
    skippedIds: string[];
    status: BackupDashboardStatus;
  }>('/api/admin/backups/delete-batch', {
    method: 'POST',
    token,
    includeFirebaseToken: true,
    body: JSON.stringify({ backupIds }),
  });
}

export async function exchangeGoogleSessionToken(idToken: string) {
  return apiJson<{
    ok: boolean;
    token?: string;
    adminToken?: string;
    isOwner?: boolean;
    needsUsernameSetup?: boolean;
    user: UserSession;
    watchlist: WatchlistItem[];
    history: WatchHistoryItem[];
  }>('/api/auth/google', {
    method: 'POST',
    token: idToken,
    body: JSON.stringify({ idToken }),
  });
}

export async function resetOwnerPasscodeNow(passcode: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    adminToken?: string;
    message?: string;
    hasCustomPasscode?: boolean;
  }>('/api/admin/passcode/reset', {
    method: 'POST',
    token,
    body: JSON.stringify({ passcode }),
  });
}

export async function updatePromoCategoryNow(
  promoId: string,
  promoCategory: PromoCategory,
  token?: string | null
) {
  return apiJson<{ ok: boolean }>(`/api/admin/promos/${encodeURIComponent(promoId)}`, {
    method: 'PUT',
    token,
    body: JSON.stringify({ promoCategory }),
  });
}

export async function savePromoPlaylistSourceNow(
  payload: {
    id?: string;
    category: PromoCategory;
    channelName: string;
    label: string;
    playlistUrl: string;
    autoApprove?: boolean;
  },
  token?: string | null
) {
  const path = payload.id
    ? `/api/admin/promo-playlists/${encodeURIComponent(payload.id)}`
    : '/api/admin/promo-playlists';
  return apiJson<{ ok: boolean; source: PromoPlaylistSource }>(path, {
    method: payload.id ? 'PUT' : 'POST',
    token,
    body: JSON.stringify(payload),
  });
}

export async function deletePromoPlaylistSourceNow(sourceId: string, token?: string | null) {
  return apiJson<{ ok: boolean }>(`/api/admin/promo-playlists/${encodeURIComponent(sourceId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function refreshPromoPlaylistSourceNow(sourceId: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    importedCount: number;
    updatedCount: number;
    duplicateCount?: number;
    skippedCount: number;
    needsReviewCount?: number;
    source: PromoPlaylistSource;
    message?: string;
  }>(`/api/admin/promo-playlists/${encodeURIComponent(sourceId)}/refresh`, {
    method: 'POST',
    token,
  });
}

export async function refreshAllPromoPlaylistsNow(
  category?: PromoCategory,
  token?: string | null
) {
  return apiJson<{
    ok: boolean;
    refreshedSources: number;
    importedCount: number;
    updatedCount: number;
    duplicateCount?: number;
    errors: string[];
  }>('/api/admin/promo-playlists/refresh-all', {
    method: 'POST',
    token,
    body: JSON.stringify({ category }),
  });
}

export async function seedDefaultPromoChannelsNow(token?: string | null) {
  return apiJson<{
    ok: boolean;
    added: number;
    sources: PromoPlaylistSource[];
  }>('/api/admin/promo-playlists/seed-defaults', {
    method: 'POST',
    token,
  });
}

export async function reviewStaleOnAirDrama(
  dramaId: string,
  decision: 'finished' | 'keep_on_air',
  token?: string | null
) {
  return apiJson<{ ok: boolean }>(`/api/admin/dramas/${encodeURIComponent(dramaId)}/review-status`, {
    method: 'POST',
    token,
    body: JSON.stringify({ decision }),
  });
}

export async function fetchIncompleteMetadataItems(token?: string | null) {
  return apiJson<{ totalIncomplete: number; candidates: MetadataRecoveryCandidate[] }>(
    '/api/admin/metadata/incomplete',
    { token }
  );
}

export async function recoverMetadataBatch(contentIds: string[], token?: string | null) {
  return apiJson<{ ok: boolean; drafts: MetadataRecoveryDraft[] }>(
    '/api/admin/metadata/recover-batch',
    {
      method: 'POST',
      token,
      body: JSON.stringify({ contentIds }),
    }
  );
}

export async function applyMetadataBatch(
  entries: {
    contentId: string;
    proposed: MetadataRecoveryDraft['proposed'];
    fieldSources?: Record<string, string>;
    uncertainFields?: string[];
    replaceNonEmpty?: boolean;
  }[],
  token?: string | null
) {
  return apiJson<{
    ok: boolean;
    appliedCount: number;
    failedIds: { contentId: string; error: string }[];
  }>('/api/admin/metadata/apply-batch', {
    method: 'POST',
    token,
    body: JSON.stringify({ entries }),
  });
}

export async function retryFailedAutoSyncTasks(jobId: string, token?: string | null) {
  return apiJson<{ job: Record<string, unknown> }>(
    `/api/admin/auto-sync/complete/${encodeURIComponent(jobId)}/retry-failed`,
    { method: 'POST', token }
  );
}

export async function saveCustomUsernameNow(username: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    displayName: string;
    customUsernameSet: boolean;
    lastUsernameChangedAt?: string;
    nextUsernameChangeAt?: string;
    canChangeUsername?: boolean;
  }>('/api/user/username', {
    method: 'POST',
    token,
    body: JSON.stringify({ username }),
  });
}

export interface BatchSaveEpisodeInput {
  contentId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  durationMinutes?: number;
  durationConfirmed?: boolean;
  releaseDate?: string;
  releaseDateConfirmed?: boolean;
  releaseStatus?: string;
  sourceReference?: string;
  source?: Episode['source'];
}

export interface ImportBatchCheckpointSummary {
  batchId: string;
  contentId?: string;
  label: string;
  status: 'in_progress' | 'completed' | 'partial_error' | 'failed';
  totalSubmitted: number;
  savedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
  failedCount: number;
  lastChunkIndex: number;
  totalChunks: number;
  createdAt: string;
  updatedAt: string;
}

export async function saveEpisodesBatchNow(
  payload: {
    batchId?: string;
    contentId?: string;
    label?: string;
    episodes: BatchSaveEpisodeInput[];
    saveMode?: 'draft' | 'saved' | 'pending_publication' | 'publish';
    chunkIndex?: number;
    totalChunks?: number;
    updateExisting?: boolean;
  },
  token?: string | null
) {
  return apiJson<{
    ok: boolean;
    persisted: boolean;
    persistedAt: string;
    publicationStatus: PublicationStatus;
    batchId: string;
    savedCount: number;
    updatedCount: number;
    skippedDuplicates: number;
    failedItems: { index: number; title?: string; error: string }[];
    checkpoint: ImportBatchCheckpointSummary;
  }>('/api/admin/episodes/batch-save', {
    method: 'POST',
    token,
    body: JSON.stringify(payload),
  });
}

export async function fetchImportCheckpoints(token?: string | null) {
  return apiJson<{ checkpoints: ImportBatchCheckpointSummary[] }>(
    '/api/admin/import-checkpoints',
    { token }
  );
}

export async function publishContentNow(contentId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: MediaContent }>(
    `/api/admin/content/${encodeURIComponent(contentId)}/publish`,
    { method: 'POST', token }
  );
}

export async function unpublishContentNow(contentId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: MediaContent }>(
    `/api/admin/content/${encodeURIComponent(contentId)}/unpublish`,
    { method: 'POST', token }
  );
}

export async function publishAllDramaEpisodesNow(contentId: string, token?: string | null) {
  return apiJson<{
    ok: boolean;
    persisted: boolean;
    persistedAt: string;
    publishedCount: number;
    skippedNoSource: number;
  }>(`/api/admin/content/${encodeURIComponent(contentId)}/episodes/publish-all`, {
    method: 'POST',
    token,
  });
}

export async function publishEpisodeNow(episodeId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: Episode }>(
    `/api/admin/episodes/${encodeURIComponent(episodeId)}/publish`,
    { method: 'POST', token }
  );
}

export async function unpublishEpisodeNow(episodeId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: Episode }>(
    `/api/admin/episodes/${encodeURIComponent(episodeId)}/unpublish`,
    { method: 'POST', token }
  );
}

export async function publishPromoNow(promoId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: UpcomingPromo }>(
    `/api/admin/promos/${encodeURIComponent(promoId)}/publish`,
    { method: 'POST', token }
  );
}

export async function unpublishPromoNow(promoId: string, token?: string | null) {
  return apiJson<{ ok: boolean; persisted: boolean; persistedAt: string; item: UpcomingPromo }>(
    `/api/admin/promos/${encodeURIComponent(promoId)}/unpublish`,
    { method: 'POST', token }
  );
}

export async function fetchAdminEpisodesPage(
  params: {
    contentId?: string;
    q?: string;
    status?: 'all' | 'published' | 'draft' | 'saved' | 'pending' | 'unpublished';
    page?: number;
    limit?: number;
    cursor?: string;
  },
  token?: string | null
) {
  const qs = new URLSearchParams();
  if (params.contentId) qs.set('contentId', params.contentId);
  if (params.q) qs.set('q', params.q);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.page) qs.set('page', String(params.page));
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.cursor) qs.set('cursor', params.cursor);
  return apiJson<{
    items: Episode[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    nextCursor?: string;
    hasMore: boolean;
    queryTimeMs: number;
  }>(`/api/admin/episodes?${qs.toString()}`, { token });
}

export async function fetchScaleDiagnostics(token?: string | null) {
  return apiJson<{
    storeSizeBytes: number;
    storeSizeMb: number;
    episodeCount: number;
    contentCount: number;
    indexStats: {
      published: number;
      drafts: number;
      pending: number;
      unpublished: number;
      indexedContentBuckets: number;
      indexedVideoKeys: number;
    };
    shards: { shardCount: number; totalShardBytes: number };
    checkpointsCount: number;
    memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
    estimatedJsonMbAt150k: number;
    capacityNotes: string[];
  }>('/api/admin/scale/diagnostics', { token });
}

