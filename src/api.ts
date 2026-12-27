import { Capacitor } from '@capacitor/core';
import { getFreshFirebaseIdToken } from './firebase';
import { markRequestStart, recordStartupRequest } from './utils/startupDiagnostics';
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

// --- Request Management: Deduplication, Short-TTL Cache & Scoped Rate-Limit Backoff ---
export type ApiRouteFamily = 'catalog' | 'admin' | 'auth' | 'live' | 'youtube' | 'default';

const inFlightGetRequests = new Map<string, Promise<{ status: number; statusText: string; headers: Headers; body: string }>>();
const shortTtlCache = new Map<string, { expiresAt: number; status: number; statusText: string; headers: Headers; body: string }>();
const routeFamilyRateLimitUntil = new Map<ApiRouteFamily, number>();

export function resolveApiRouteFamily(path: string): ApiRouteFamily {
  const base = path.split('?')[0].toLowerCase();
  if (base.startsWith('/api/admin')) return 'admin';
  if (base.startsWith('/api/auth')) return 'auth';
  if (base.startsWith('/api/live-broadcast') || base.startsWith('/api/live')) return 'live';
  if (base.includes('youtube')) return 'youtube';
  if (
    base.startsWith('/api/catalog') ||
    base.startsWith('/api/episodes') ||
    base.startsWith('/api/calendar') ||
    base.startsWith('/api/recommendations') ||
    base.startsWith('/api/collections') ||
    base.startsWith('/api/people')
  ) {
    return 'catalog';
  }
  return 'default';
}

const CACHE_TTLS_MS: Record<string, number> = {
  '/api/health': 30_000,
  '/api/sync/status': 15_000,
  '/api/people': 60_000,
  '/api/catalog/version': 10_000,
  '/api/recommendations': 25_000,
  '/api/calendar': 30_000,
  '/api/collections': 25_000,
  '/api/admin/analytics/health': 10_000,
  '/api/admin/backups/status': 12_000,
  '/api/admin/catalog': 8_000,
  '/api/admin/actors': 10_000,
  '/api/admin/posters': 10_000,
  '/api/admin/sources': 15_000,
};

const MAX_CONCURRENT_API_REQUESTS = 4;
let activeApiRequests = 0;
const apiRequestQueue: (() => void)[] = [];

async function acquireRequestSlot(): Promise<() => void> {
  if (activeApiRequests < MAX_CONCURRENT_API_REQUESTS) {
    activeApiRequests += 1;
    return () => {
      activeApiRequests = Math.max(0, activeApiRequests - 1);
      const next = apiRequestQueue.shift();
      if (next) next();
    };
  }
  await new Promise<void>((resolve) => {
    apiRequestQueue.push(resolve);
  });
  activeApiRequests += 1;
  return () => {
    activeApiRequests = Math.max(0, activeApiRequests - 1);
    const next = apiRequestQueue.shift();
    if (next) next();
  };
}

function resolveCacheTtlMs(path: string): number {
  if (CACHE_TTLS_MS[path]) return CACHE_TTLS_MS[path];
  const basePath = path.split('?')[0];
  return CACHE_TTLS_MS[basePath] || 0;
}

export function isApiRateLimited(family?: ApiRouteFamily): boolean {
  const now = Date.now();
  if (family) {
    return now < (routeFamilyRateLimitUntil.get(family) || 0);
  }
  // When no family is passed, only report limited if catalog itself is currently cooling down
  return now < (routeFamilyRateLimitUntil.get('catalog') || 0);
}

export function getRateLimitRemainingSec(family?: ApiRouteFamily): number {
  const now = Date.now();
  const target = family
    ? routeFamilyRateLimitUntil.get(family) || 0
    : routeFamilyRateLimitUntil.get('catalog') || 0;
  return Math.max(0, Math.ceil((target - now) / 1000));
}

export function invalidateApiCache(prefix?: string): void {
  if (!prefix) {
    shortTtlCache.clear();
    return;
  }
  for (const key of shortTtlCache.keys()) {
    if (key.includes(prefix)) shortTtlCache.delete(key);
  }
}

function parseRetryAfterMs(headerVal: string | null, attempt: number): number {
  if (headerVal) {
    const secs = Number(headerVal);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(30_000, Math.max(1000, secs * 1000));
    }
    const dateMs = Date.parse(headerVal);
    if (Number.isFinite(dateMs)) {
      return Math.min(30_000, Math.max(1000, dateMs - Date.now()));
    }
  }
  const base = 1200 * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * 400);
  return Math.min(15_000, base + jitter);
}

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function sanitizeSnapshotHeaders(source: Headers): Headers {
  const clean = new Headers(source);
  // fetch() already transparently decoded the body, so copying gzip/length headers corrupts cloned Responses
  clean.delete('content-encoding');
  clean.delete('content-length');
  clean.delete('transfer-encoding');
  return clean;
}

function buildResponseFromSnapshot(snap: { status: number; statusText: string; headers: Headers; body: string }): Response {
  const safeStatus = snap.status >= 200 && snap.status <= 599 ? snap.status : 500;
  const responseBody = NULL_BODY_STATUSES.has(safeStatus) ? null : snap.body;
  return new Response(responseBody, {
    status: safeStatus,
    statusText: snap.statusText,
    headers: sanitizeSnapshotHeaders(snap.headers),
  });
}

export async function apiFetch(
  path: string,
  init: RequestInit & {
    token?: string | null;
    includeFirebaseToken?: boolean;
    skipCache?: boolean;
    maxRetries?: number;
    timeoutMs?: number;
  } = {}
): Promise<Response> {
  const base = getApiBaseUrl();
  const url = path.startsWith('http') ? path : `${base}${path}`;
  const method = (init.method || 'GET').toUpperCase();
  const isGet = method === 'GET' && !init.body;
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

  // Respect scoped per-route-family cooldown so one rate-limited endpoint never blanks Home/Preview
  const routeFamily = resolveApiRouteFamily(path);
  const familyCooldownUntil = routeFamilyRateLimitUntil.get(routeFamily) || 0;
  if (isGet && Date.now() < familyCooldownUntil && !init.skipCache) {
    const retryAfterSec = getRateLimitRemainingSec(routeFamily);
    return new Response(
      JSON.stringify({ error: `Temporarily rate limited (${routeFamily}). Please retry in ${retryAfterSec}s.` }),
      {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(retryAfterSec),
        },
      }
    );
  }

  const authDedupePart = init.token ? `:tok:${init.token.slice(-10)}` : '';
  const dedupeKey = isGet ? `${url}${authDedupePart}` : '';
  // Allow short-TTL caching on authenticated admin/user GETs because dedupeKey already isolates by token tail
  // and any write mutation automatically clears relevant caches.
  const ttlMs = isGet && !init.skipCache ? resolveCacheTtlMs(path) : 0;

  if (ttlMs > 0 && dedupeKey) {
    const cached = shortTtlCache.get(dedupeKey);
    if (cached && cached.expiresAt > Date.now()) {
      recordStartupRequest({ method, path, status: 'cached', durationMs: 0 });
      return buildResponseFromSnapshot(cached);
    }
  }

  if (!isGet) {
    invalidateApiCache('/api/admin');
    invalidateApiCache('/api/catalog');
    invalidateApiCache('/api/user');
  }

  if (dedupeKey) {
    const inflight = inFlightGetRequests.get(dedupeKey);
    if (inflight) {
      recordStartupRequest({ method, path, status: 'deduped', durationMs: 0 });
      return buildResponseFromSnapshot(await inflight);
    }
  }

  const maxRetries = isGet ? Math.min(1, init.maxRetries ?? 1) : 0;
  const defaultGetTimeoutMs = routeFamily === 'admin' ? 25_000 : 12_000;
  const timeoutMs = init.timeoutMs ?? (isGet ? defaultGetTimeoutMs : 30_000);

  const executeFetch = async (): Promise<{ status: number; statusText: string; headers: Headers; body: string }> => {
    const startedAt = Date.now();
    let retriesUsed = 0;
    markRequestStart(method, path);
    const releaseSlot = await acquireRequestSlot();

    try {
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        const controller = !init.signal && timeoutMs > 0 ? new AbortController() : null;
        const timer = controller
          ? setTimeout(
              () =>
                controller.abort(
                  new DOMException(`Timeout after ${timeoutMs}ms: ${method} ${path}`, 'TimeoutError')
                ),
              timeoutMs
            )
          : null;
        try {
          const reqHeaders = new Headers(headers);
          if (attempt > 0) {
            reqHeaders.set('X-Dastaan-Retry', String(attempt));
          }
          const resp = await fetch(url, {
            ...init,
            method,
            headers: reqHeaders,
            signal: init.signal ?? controller?.signal,
            credentials: isNativeAndroidApp() ? 'omit' : 'include',
          });

          if (resp.status === 429) {
            const waitMs = parseRetryAfterMs(resp.headers.get('Retry-After'), attempt);
            const until = Math.max(
              routeFamilyRateLimitUntil.get(routeFamily) || 0,
              Date.now() + Math.min(waitMs, 25_000)
            );
            routeFamilyRateLimitUntil.set(routeFamily, until);
            const body = await resp.text();
            recordStartupRequest({
              method,
              path,
              status: 429,
              durationMs: Date.now() - startedAt,
              retries: retriesUsed,
              error: `HTTP 429 Rate limit reached (${routeFamily})`,
              rateLimitedUntilMs: until,
            });
            return {
              status: resp.status,
              statusText: resp.statusText,
              headers: sanitizeSnapshotHeaders(resp.headers),
              body,
            };
          } else if (resp.status >= 502 && resp.status <= 504 && attempt < maxRetries) {
            retriesUsed += 1;
            const waitMs = parseRetryAfterMs(resp.headers.get('Retry-After'), attempt);
            await new Promise((r) => setTimeout(r, Math.min(waitMs, 2500)));
            continue;
          }

          const body = await resp.text();
          recordStartupRequest({
            method,
            path,
            status: resp.status,
            durationMs: Date.now() - startedAt,
            retries: retriesUsed,
          });
          return {
            status: resp.status,
            statusText: resp.statusText,
            headers: sanitizeSnapshotHeaders(resp.headers),
            body,
          };
        } catch (err) {
          const isAbort =
            err instanceof DOMException && (err.name === 'AbortError' || err.name === 'TimeoutError');
          if (attempt < maxRetries && !isAbort) {
            retriesUsed += 1;
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          const cleanMessage = isAbort
            ? `Request timed out after ${Math.round(timeoutMs / 1000)}s. Please retry.`
            : err instanceof Error
              ? err.message
              : String(err);
          recordStartupRequest({
            method,
            path,
            status: isAbort ? 'timeout' : 'error',
            durationMs: Date.now() - startedAt,
            retries: retriesUsed,
            error: cleanMessage,
          });
          if (isAbort && !init.signal) {
            throw new Error(cleanMessage);
          }
          throw err;
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      throw new Error('Request retry limit reached.');
    } finally {
      releaseSlot();
    }
  };

  if (dedupeKey) {
    const promise = executeFetch()
      .then((snap) => {
        if (ttlMs > 0 && snap.status >= 200 && snap.status < 300) {
          shortTtlCache.set(dedupeKey, { ...snap, expiresAt: Date.now() + ttlMs });
        }
        return snap;
      })
      .finally(() => {
        inFlightGetRequests.delete(dedupeKey);
      });
    inFlightGetRequests.set(dedupeKey, promise);
    return buildResponseFromSnapshot(await promise);
  }

  return buildResponseFromSnapshot(await executeFetch());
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

  if (resp.status === 429 || /rate exceeded|too many requests/i.test(trimmed)) {
    return {
      ok: false,
      status: resp.status || 429,
      data: null,
      error: 'Service is temporarily busy (rate limit reached). Please wait a few seconds and retry.',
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

export async function importOwnerImageUrl(
  url: string,
  kind: 'poster' | 'backdrop' | 'cast',
  token?: string | null
): Promise<{
  ok: boolean;
  url?: string;
  originalUrl?: string;
  storedLocally?: boolean;
  message?: string;
  error?: string;
}> {
  const clean = url.trim();
  if (!clean) {
    return { ok: false, error: 'Please paste a direct image URL.' };
  }
  const resp = await apiFetch('/api/admin/media/import-url', {
    method: 'POST',
    token,
    body: JSON.stringify({ url: clean, kind }),
  });
  const parsed = await safeParseJson<{
    ok?: boolean;
    url?: string;
    originalUrl?: string;
    storedLocally?: boolean;
    message?: string;
    error?: string;
  }>(resp);
  if (!resp.ok || !parsed.ok || !parsed.data?.url) {
    return {
      ok: false,
      error: parsed.data?.error || parsed.error || 'Could not validate or import image URL.',
    };
  }
  return {
    ok: true,
    url: parsed.data.url,
    originalUrl: parsed.data.originalUrl,
    storedLocally: parsed.data.storedLocally,
    message: parsed.data.message,
  };
}

export async function uploadOwnerImageFile(
  file: File,
  kind: 'poster' | 'backdrop' | 'cast',
  token?: string | null
): Promise<{
  ok: boolean;
  url?: string;
  mimeType?: string;
  sizeBytes?: number;
  message?: string;
  error?: string;
}> {
  const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
  const nameOk = /\.(jpe?g|png|webp|gif|avif)$/i.test(file.name || '');
  if (!allowedMimes.has((file.type || '').toLowerCase()) && !nameOk) {
    return { ok: false, error: 'Unsupported file format. Please upload a JPG, JPEG, PNG, or WebP image.' };
  }
  if (file.size <= 0) {
    return { ok: false, error: 'Selected image file is empty.' };
  }
  if (file.size > 8 * 1024 * 1024) {
    return { ok: false, error: 'Image file exceeds the 8 MB upload limit.' };
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.readAsDataURL(file);
  }).catch(() => '');

  if (!dataUrl) {
    return { ok: false, error: 'Could not read the selected image file.' };
  }

  const resp = await apiFetch('/api/admin/media/upload', {
    method: 'POST',
    token,
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      kind,
      dataUrl,
    }),
  });
  const parsed = await safeParseJson<{
    ok?: boolean;
    url?: string;
    mimeType?: string;
    sizeBytes?: number;
    message?: string;
    error?: string;
  }>(resp);
  if (!resp.ok || !parsed.ok || !parsed.data?.url) {
    return {
      ok: false,
      error: parsed.data?.error || parsed.error || 'Failed to upload image file.',
    };
  }
  return {
    ok: true,
    url: parsed.data.url,
    mimeType: parsed.data.mimeType,
    sizeBytes: parsed.data.sizeBytes,
    message: parsed.data.message,
  };
}


