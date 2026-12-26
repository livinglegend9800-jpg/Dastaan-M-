import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Database,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import type {
  AryDiagnosticsSnapshot,
  MediaContent,
  RateLimitDiagnosticsSnapshot,
  SmartCollection,
  UrlHealthRecord,
  UrlHealthStatus,
} from '../types';
import { OwnerCastManager } from './OwnerCastManager';
import { OwnerPosterManager } from './OwnerPosterManager';
import { OwnerSourceManager } from './OwnerSourceManager';
import { OwnerStartupDiagnostics } from './OwnerStartupDiagnostics';
import { Top10SuggestedManager } from './Top10SuggestedManager';

interface UrlHealthPayload {
  totalTrackedUrls: number;
  checkedCount: number;
  counts: Record<UrlHealthStatus, number>;
  records: UrlHealthRecord[];
}

type CheckStatus = 'healthy' | 'warning' | 'needs_attention' | 'failed';

interface HealthCheckRow {
  id: string;
  label: string;
  status: CheckStatus;
  summary: string;
}

interface OwnerHealthPayload {
  generatedAt: string;
  queryTimeMs: number;
  buildId?: string;
  overallStatus?: CheckStatus;
  checks?: HealthCheckRow[];
  aryDiagnostics?: AryDiagnosticsSnapshot;
  rateLimitDiagnostics?: RateLimitDiagnosticsSnapshot;
  dataIntegrity?: {
    missingPostersCount: number;
    castNeedsReviewCount: number;
    duplicateDramasCount: number;
    onAirDramasCount: number;
    scheduledDramasCount: number;
    excludedIds: string[];
    ostsByChannel: Record<string, number>;
    top10Mode: 'auto' | 'manual';
    top10Count: number;
    catalogVersion: number;
    singleModeActive: boolean;
  };
  contentAnalytics: {
    totalDramas: number;
    totalMovies: number;
    totalActiveMovies?: number;
    totalExcludedMovies?: number;
    totalOsts: number;
    totalOstTracks?: number;
    totalEpisodes: number;
    totalPromos: number;
    totalChannels?: number;
    databaseRecordCount?: number;
    totalImagesCount?: number;
    localImageCount?: number;
    remoteImageCount?: number;
    missingImageCount?: number;
    publishedContent: number;
    unpublishedContent: number;
    publishedEpisodes: number;
    unpublishedEpisodes: number;
    episodeStatusBreakdown?: {
      published: number;
      draft: number;
      saved: number;
      pending_publication: number;
      unpublished: number;
    };
    totalPlays: number;
    guestSessions: number;
    topDramas: { id: string; title: string; viewCount: number; channel: string }[];
  };
  userAnalytics: {
    totalRegisteredUsers: number;
    activeUsers7d: number;
    activeUsers30d: number;
    newUsers7d: number;
    totalWatchlistItems: number;
    totalHistoryItems: number;
  };
  systemHealth: {
    backendStoreStatus?: string;
    backendStoreLabel?: string;
    storeSizeMb: number;
    shadowStoreSizeMb?: number;
    shardsSizeMb?: number;
    shardCount?: number;
    backupsSizeMb?: number;
    androidSizeMb?: number;
    workspaceTotalMb?: number;
    workspaceWithin250MbLimit?: boolean;
    totalLocalStorageMb?: number;
    totalCloudStorageMb?: number;
    distSizeMb: number;
    distWithin250MbLimit: boolean;
    deployablePackageMb?: number;
    deployableWithin250MbLimit?: boolean;
    mediaCacheSizeMb: number;
    mediaFileCount?: number;
    mediaCapMb?: number;
    mediaAtCap?: boolean;
    missingMediaCount?: number;
    r2Configured?: boolean;
    r2Verified?: boolean;
    r2StatusMessage?: string;
    firestoreConfigured?: boolean;
    cloudflareConfigured?: boolean;
    storeWritable?: boolean;
    memoryRssMb: number;
    memoryHeapUsedMb: number;
    uptimeSeconds: number;
    backupStatus: string;
    integrityOk: boolean;
    lastBackupAt: string | null;
    lastRecoveryTestAt: string | null;
    failedSyncJobs: number;
    partialErrorSyncJobs?: number;
    pendingSyncJobs: number;
    failedUploadJobs: number;
  };
  alerts: { severity: 'warning' | 'critical' | 'info'; message: string; timestamp: string }[];
  urlHealth?: UrlHealthPayload;
}

interface OwnerHealthPanelProps {
  effectiveToken: string | null;
  catalog: MediaContent[];
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

export const OwnerHealthPanel: React.FC<OwnerHealthPanelProps> = ({
  effectiveToken,
  catalog,
  showNotice,
  setErrorMsg,
}) => {
  const [data, setData] = useState<OwnerHealthPayload | null>(null);
  const [urlHealth, setUrlHealth] = useState<UrlHealthPayload | null>(null);
  const [urlFilter, setUrlFilter] = useState<'all' | UrlHealthStatus>('all');
  const [retryingUrlId, setRetryingUrlId] = useState<string | null>(null);
  const [browserCacheMb, setBrowserCacheMb] = useState<number | null>(null);
  const [checkingUrls, setCheckingUrls] = useState(false);
  const [cleaningCache, setCleaningCache] = useState(false);
  const [verifyingR2, setVerifyingR2] = useState(false);
  const [collections, setCollections] = useState<SmartCollection[]>([]);
  const [loading, setLoading] = useState(true);
  const [runningSweep, setRunningSweep] = useState(false);

  const [newColTitle, setNewColTitle] = useState('');
  const [newColDesc, setNewColDesc] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [creatingCol, setCreatingCol] = useState(false);
  const [intelligence, setIntelligence] = useState<{
    ost?: { totalPublishedTracks: number; duplicateVideoIdGroups: number };
    releaseYear?: { pre2017PublishedCount: number; minDefaultYear: number };
    onAir?: { totalOnAir: number; withSchedule: number; withConfirmedPremiereDate: number };
    cast?: {
      totalUniqueActors: number;
      actorsWithPhoto: number;
      actorsMissingPhoto: number;
      danishTaimoorHasPhoto: boolean;
    };
  } | null>(null);
  const [loadingIntel, setLoadingIntel] = useState(false);
  const [recoveringPhotos, setRecoveringPhotos] = useState(false);

  const measureBrowserCache = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') {
          setBrowserCacheMb(Number((est.usage / (1024 * 1024)).toFixed(2)));
          return;
        }
      }
    } catch {
      // unsupported browser
    }
    setBrowserCacheMb(null);
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const headers = effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined;
    try {
      const [hResp, cResp] = await Promise.all([
        apiFetch('/api/admin/analytics/health', { headers }),
        apiFetch('/api/collections'),
        measureBrowserCache(),
      ]);
      if (hResp.ok) {
        const parsed = await safeParseJson<OwnerHealthPayload>(hResp);
        if (parsed.ok && parsed.data) {
          setData(parsed.data);
          if (parsed.data.urlHealth) setUrlHealth(parsed.data.urlHealth);
        }
      }
      if (cResp.ok) {
        const parsed = await safeParseJson<{ collections?: SmartCollection[] }>(cResp);
        if (parsed.ok && Array.isArray(parsed.data?.collections)) {
          setCollections(parsed.data.collections);
        }
      }
      if (effectiveToken) {
        setLoadingIntel(true);
        try {
          const iResp = await apiFetch('/api/admin/audit/intelligence', { headers });
          if (iResp.ok) {
            const parsed = await safeParseJson<typeof intelligence>(iResp);
            if (parsed.ok && parsed.data) setIntelligence(parsed.data);
          }
        } finally {
          setLoadingIntel(false);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, measureBrowserCache]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleRunUrlCheck = async (
    scope: 'all' | 'episodes' | 'playlists',
    retryTarget?: { targetType: 'episode' | 'promo_playlist'; targetId: string }
  ) => {
    if (retryTarget) setRetryingUrlId(`${retryTarget.targetType}:${retryTarget.targetId}`);
    else setCheckingUrls(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/health/check-urls', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify(retryTarget ? { scope, limit: 1, retryTarget } : { scope, limit: 20 }),
      });
      const parsed = await safeParseJson<UrlHealthPayload & { error?: string }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        setUrlHealth(parsed.data);
        showNotice(
          retryTarget
            ? 'URL check retried successfully.'
            : `URL check complete (${scope}): ${parsed.data.counts.working} working, ${parsed.data.counts.broken} broken, ${parsed.data.counts.unavailable} unavailable.`
        );
      } else {
        setErrorMsg(parsed.data?.error || 'URL health check failed.');
      }
    } finally {
      setCheckingUrls(false);
      setRetryingUrlId(null);
    }
  };

  const handleRunInactivitySweep = async () => {
    setRunningSweep(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/notifications/run-inactivity', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify({ inactiveDays: 7, cooldownDays: 7 }),
      });
      const parsed = await safeParseJson<{ sentCount?: number; skippedCount?: number; error?: string }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        showNotice(
          `Inactivity sweep done: ${parsed.data.sentCount || 0} reminder(s) sent, ${parsed.data.skippedCount || 0} skipped.`
        );
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to run inactivity reminder sweep.');
      }
    } finally {
      setRunningSweep(false);
    }
  };

  const handleCleanupCache = async () => {
    setCleaningCache(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/media-cache/cleanup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify({ dryRun: false }),
      });
      const parsed = await safeParseJson<{
        report?: {
          mbFreed: number;
          mbAfter: number;
          capMb: number;
          removedTempFiles: number;
          removedDuplicateFiles: number;
          removedOrphanFiles: number;
          removedVariantFiles: number;
        };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        const r = parsed.data.report;
        showNotice(
          `Cache cleaned: freed ${r.mbFreed} MB (${r.removedOrphanFiles} orphan, ${r.removedVariantFiles} variant, ${r.removedDuplicateFiles} dup, ${r.removedTempFiles} temp). Now ${r.mbAfter} MB / ${r.capMb} MB. Zero episodes or live records affected.`
        );
        await loadAll();
      } else {
        setErrorMsg(parsed.data?.error || 'Cache cleanup failed.');
      }
    } finally {
      setCleaningCache(false);
    }
  };

  const handleVerifyR2 = async () => {
    setVerifyingR2(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/health/verify-r2', {
        method: 'POST',
        headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined,
      });
      const parsed = await safeParseJson<{ verified?: boolean; error?: string }>(resp);
      if (resp.ok && parsed.ok) {
        if (parsed.data?.verified) {
          showNotice('Cloudflare R2 verified: live PUT, GET, and DELETE probe succeeded.');
        } else {
          showNotice(parsed.data?.error || 'R2 is not verified (credentials missing or test failed).');
        }
        await loadAll();
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to verify R2 storage.');
      }
    } finally {
      setVerifyingR2(false);
    }
  };

  const handleRecoverActorPhotos = async () => {
    setRecoveringPhotos(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/actors/recover-photos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify({ maxExternalLookups: 80 }),
      });
      const parsed = await safeParseJson<{
        report?: {
          propagatedEntries: number;
          externalPhotosFound: number;
          actorsWithPhotoAfter: number;
          actorsStillMissing: number;
        };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        const r = parsed.data.report;
        showNotice(
          `Cast photo audit finished: ${r.externalPhotosFound} verified portrait(s) fetched, ${r.propagatedEntries} credit(s) synced across dramas. ${r.actorsWithPhotoAfter} actors now have photos (${r.actorsStillMissing} still missing).`
        );
        await loadAll();
      } else {
        setErrorMsg(parsed.data?.error || 'Actor photo recovery failed.');
      }
    } finally {
      setRecoveringPhotos(false);
    }
  };

  const handleCreateCollection = async () => {
    if (!newColTitle.trim()) return;
    setCreatingCol(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/collections', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify({
          title: newColTitle.trim(),
          description: newColDesc.trim(),
          contentIds: selectedIds,
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (resp.ok && parsed.ok) {
        setNewColTitle('');
        setNewColDesc('');
        setSelectedIds([]);
        showNotice('Curated collection saved.');
        await loadAll();
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to create collection.');
      }
    } finally {
      setCreatingCol(false);
    }
  };

  const handleDeleteCollection = async (id: string) => {
    const resp = await apiFetch(`/api/admin/collections/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined,
    });
    if (resp.ok) {
      showNotice('Curated collection removed.');
      await loadAll();
    }
  };

  if (loading && !data) {
    return (
      <div className="dm-card rounded-2xl p-6 flex items-center gap-2 text-xs text-[#DCEBFA]">
        <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
        <span>Loading real-time analytics &amp; system health...</span>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="dm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#19BDF2]" />
            <h3 className="font-display font-bold text-sm text-white">
              Owner Analytics &amp; System Health
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={runningSweep}
              onClick={handleRunInactivitySweep}
              className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-semibold text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {runningSweep ? <Loader2 className="h-3 w-3 animate-spin" /> : <Bell className="h-3 w-3 text-[#19BDF2]" />}
              <span>Run 7-Day Reminders</span>
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3 text-[#19BDF2]" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {data && (() => {
          const overall = data.overallStatus || (data.alerts.some((a) => a.severity === 'critical') ? 'failed' : data.alerts.length > 0 ? 'warning' : 'healthy');
          const statusStyle = (st: CheckStatus) =>
            st === 'healthy'
              ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
              : st === 'failed'
                ? 'border-red-500/40 text-red-300 bg-red-500/10'
                : st === 'warning'
                  ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                  : 'border-sky-400/40 text-sky-300 bg-sky-400/10';
          const statusLabel = (st: CheckStatus) =>
            st === 'needs_attention' ? 'Needs Attention' : st.charAt(0).toUpperCase() + st.slice(1);
          const epBreak = data.contentAnalytics.episodeStatusBreakdown;
          return (
            <>
              <div className={`rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 border ${statusStyle(overall)}`}>
                <div className="flex items-center gap-2 font-semibold">
                  {overall === 'healthy' ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertTriangle className="h-4 w-4 shrink-0" />}
                  <span>Overall System Status: {statusLabel(overall)}</span>
                </div>
                <span className="text-[11px] opacity-85 tabular-nums">
                  Measured {new Date(data.generatedAt).toLocaleTimeString()} · Query {data.queryTimeMs} ms
                </span>
              </div>

              {data.alerts.length > 0 && (
                <div className="space-y-1.5">
                  {data.alerts.map((al, i) => (
                    <div
                      key={i}
                      className={`rounded-xl px-3 py-2 text-[11px] flex items-center gap-2 border ${
                        al.severity === 'critical'
                          ? 'bg-red-500/10 border-red-500/40 text-red-200'
                          : al.severity === 'info'
                            ? 'bg-sky-500/10 border-sky-400/35 text-sky-200'
                            : 'bg-amber-500/10 border-amber-500/35 text-amber-200'
                      }`}
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="flex-1">{al.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* 13-Item Accurate Storage & Catalog Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD] flex items-center gap-1"><Database className="h-3 w-3 text-emerald-400" />1. Permanent Backend DB</p>
                  <p className="text-sm font-display font-bold tabular-nums text-emerald-300">
                    {data.systemHealth.backendStoreLabel || (data.systemHealth.storeWritable ? 'Local JSON Store (Active)' : 'Active')}
                  </p>
                  <p className="text-[10px] text-[#8295AD] tabular-nums">
                    {data.systemHealth.storeSizeMb} MB live · {data.systemHealth.shadowStoreSizeMb ?? 0} MB shadow · {data.systemHealth.shardsSizeMb ?? 0} MB shards
                  </p>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-1">
                  <p className="text-[10px] text-[#8295AD]">2. Permanent Cloud Media (R2)</p>
                  <p className={`text-sm font-display font-bold ${data.systemHealth.r2Verified ? 'text-emerald-300' : data.systemHealth.r2Configured ? 'text-amber-300' : 'text-slate-300'}`}>
                    {data.systemHealth.r2Verified ? 'Verified' : data.systemHealth.r2Configured ? 'Unverified' : 'Not Configured'}
                  </p>
                  <button
                    type="button"
                    disabled={verifyingR2}
                    onClick={() => void handleVerifyR2()}
                    className="text-[10px] text-[#19BDF2] hover:underline disabled:opacity-50 cursor-pointer"
                  >
                    {verifyingR2 ? 'Testing...' : 'Verify R2'}
                  </button>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-1">
                  <p className="text-[10px] text-[#8295AD] flex items-center gap-1"><HardDrive className="h-3 w-3" />3. Temp Local Media Cache</p>
                  <p className={`text-sm font-display font-bold tabular-nums ${data.systemHealth.mediaCacheSizeMb <= (data.systemHealth.mediaCapMb || 120) ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {data.systemHealth.mediaCacheSizeMb} MB
                    {data.systemHealth.mediaCapMb ? ` / ${data.systemHealth.mediaCapMb} MB` : ''}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-[#8295AD]">
                    <span className="tabular-nums">{data.systemHealth.mediaFileCount ?? 0} files</span>
                    <button
                      type="button"
                      disabled={cleaningCache}
                      onClick={() => void handleCleanupCache()}
                      className="text-[#19BDF2] hover:underline disabled:opacity-50 cursor-pointer"
                    >
                      {cleaningCache ? 'Cleaning...' : 'Clean Cache'}
                    </button>
                  </div>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD]">4. Browser Cache (Device)</p>
                  <p className="text-sm font-display font-bold tabular-nums text-white">
                    {browserCacheMb !== null ? `${browserCacheMb} MB` : 'Unavailable'}
                  </p>
                  <p className="text-[10px] text-[#8295AD]">
                    Heap {data.systemHealth.memoryHeapUsedMb} MB · RSS {data.systemHealth.memoryRssMb} MB
                  </p>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD]">5. Deployable App Package</p>
                  <p className={`text-sm font-display font-bold tabular-nums ${(data.systemHealth.deployableWithin250MbLimit ?? true) ? 'text-emerald-300' : 'text-red-300'}`}>
                    {data.systemHealth.deployablePackageMb ?? '—'} MB / 250 MB
                  </p>
                  <p className="text-[10px] text-[#8295AD] tabular-nums">
                    dist/: {data.systemHealth.distSizeMb} MB (excl. data/media &amp; backups)
                  </p>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD]">6. Total Cloud Storage</p>
                  <p className="text-sm font-display font-bold tabular-nums text-white">
                    {data.systemHealth.totalCloudStorageMb ?? 0} MB
                  </p>
                  <p className="text-[10px] text-[#8295AD]">
                    {data.systemHealth.r2Verified ? 'Cloudflare R2 active' : 'No external bucket connected'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD]">7. Total Local Storage</p>
                  <p className="text-sm font-display font-bold tabular-nums text-white">
                    {data.systemHealth.totalLocalStorageMb ?? '—'} MB
                  </p>
                  <p className="text-[10px] text-[#8295AD] tabular-nums">
                    Backups: {data.systemHealth.backupsSizeMb ?? 0} MB · Android: {data.systemHealth.androidSizeMb ?? 0} MB
                  </p>
                </div>
                <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 space-y-0.5">
                  <p className="text-[10px] text-[#8295AD]">Workspace Total (Excl. node_modules)</p>
                  <p className={`text-sm font-display font-bold tabular-nums ${(data.systemHealth.workspaceWithin250MbLimit ?? true) ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {data.systemHealth.workspaceTotalMb ?? '—'} MB
                  </p>
                  <p className="text-[10px] text-[#8295AD]">
                    Includes local data/media + backups/ + android/
                  </p>
                </div>
              </div>

              {/* Live Health Checks Matrix */}
              {data.checks && data.checks.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  {data.checks.map((chk) => (
                    <div
                      key={chk.id}
                      className="rounded-xl bg-[#071426]/80 border border-white/10 p-3 flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs font-semibold text-white">{chk.label}</p>
                        <p className="text-[11px] text-[#8295AD] leading-snug">{chk.summary}</p>
                      </div>
                      <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0 ${statusStyle(chk.status)}`}>
                        {statusLabel(chk.status)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Catalog & Media Record Counts (Items 8–13) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
                {[
                  { label: '8. DB Records', value: (data.contentAnalytics.databaseRecordCount ?? (data.contentAnalytics.totalDramas + data.contentAnalytics.totalMovies + data.contentAnalytics.totalOsts + data.contentAnalytics.totalEpisodes + data.contentAnalytics.totalPromos)).toLocaleString() },
                  { label: '9. Total Dramas', value: data.contentAnalytics.totalDramas.toLocaleString() },
                  { label: '10. Total Episodes', value: data.contentAnalytics.totalEpisodes.toLocaleString() },
                  { label: '11. Movies (Act/Excl)', value: `${data.contentAnalytics.totalActiveMovies ?? data.contentAnalytics.totalMovies} / ${data.contentAnalytics.totalExcludedMovies ?? 0}` },
                  { label: '12. OSTs (Tracks)', value: `${data.contentAnalytics.totalOsts} (${data.contentAnalytics.totalOstTracks ?? 0})` },
                  { label: '13. Posters & Images', value: `${data.contentAnalytics.totalImagesCount ?? 0} (${data.contentAnalytics.missingImageCount ?? data.systemHealth.missingMediaCount ?? 0} miss)` },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl bg-[#0B172E]/85 border border-white/10 px-2.5 py-2">
                    <p className="text-[10px] text-[#8295AD]">{m.label}</p>
                    <p className="text-sm font-display font-bold tabular-nums text-white">{m.value}</p>
                  </div>
                ))}
              </div>

              {/* Explicit Episode Publication Status Breakdown */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[#8295AD]">
                <span><Users className="inline h-3 w-3 mr-1" />New users (7d): <strong className="text-white tabular-nums">{data.userAnalytics.newUsers7d}</strong></span>
                <span>Published titles: <strong className="text-emerald-300 tabular-nums">{data.contentAnalytics.publishedContent}</strong></span>
                <span>Unpublished titles: <strong className="text-amber-300 tabular-nums">{data.contentAnalytics.unpublishedContent}</strong></span>
                <span>Published episodes: <strong className="text-emerald-300 tabular-nums">{data.contentAnalytics.publishedEpisodes.toLocaleString()}</strong></span>
                {epBreak && (epBreak.draft + epBreak.saved + epBreak.pending_publication + epBreak.unpublished) > 0 && (
                  <span>
                    Non-published breakdown:{' '}
                    <strong className="text-amber-300 tabular-nums">
                      {epBreak.draft} draft · {epBreak.saved} saved · {epBreak.pending_publication} pending · {epBreak.unpublished} unpublished
                    </strong>
                  </span>
                )}
                <span>Failed jobs: <strong className="text-white tabular-nums">{data.systemHealth.failedSyncJobs + data.systemHealth.failedUploadJobs}</strong></span>
              </div>
            </>
          );
        })()}
      </div>

      {/* Content Intelligence & Cast Photo Recovery */}
      {intelligence && (
        <div className="dm-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-sm text-white">
                Content Intelligence &amp; Cast Photo Audit
              </h3>
              <p className="text-[11px] text-[#8295AD]">
                Live audit for OST duplicates, 2017+ release policy, On Air schedule sync, and verified actor portraits.
              </p>
            </div>
            <button
              type="button"
              disabled={recoveringPhotos || loadingIntel}
              onClick={() => void handleRecoverActorPhotos()}
              className="dm-pill-cta min-h-[32px] px-3.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {recoveringPhotos && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>{recoveringPhotos ? 'Recovering...' : 'Recover Missing Cast Photos'}</span>
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
            <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
              <p className="text-[10px] text-[#8295AD]">Cast Photos</p>
              <p className="text-sm font-display font-bold tabular-nums text-white">
                {intelligence.cast ? `${intelligence.cast.actorsWithPhoto} / ${intelligence.cast.totalUniqueActors}` : '—'}
              </p>
              <p className="text-[10px] text-[#8295AD]">
                {intelligence.cast?.actorsMissingPhoto ?? 0} missing
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
              <p className="text-[10px] text-[#8295AD]">On Air Coverage</p>
              <p className="text-sm font-display font-bold tabular-nums text-white">
                {intelligence.onAir ? `${intelligence.onAir.withSchedule} / ${intelligence.onAir.totalOnAir}` : '—'}
              </p>
              <p className="text-[10px] text-[#8295AD]">
                {intelligence.onAir?.withConfirmedPremiereDate ?? 0} confirmed date(s)
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
              <p className="text-[10px] text-[#8295AD]">OST Duplicate Groups</p>
              <p className={`text-sm font-display font-bold tabular-nums ${(intelligence.ost?.duplicateVideoIdGroups ?? 0) === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                {intelligence.ost?.duplicateVideoIdGroups ?? 0}
              </p>
              <p className="text-[10px] text-[#8295AD]">
                {intelligence.ost?.totalPublishedTracks ?? 0} published tracks
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
              <p className="text-[10px] text-[#8295AD]">Pre-2017 Published</p>
              <p className={`text-sm font-display font-bold tabular-nums ${(intelligence.releaseYear?.pre2017PublishedCount ?? 0) === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
                {intelligence.releaseYear?.pre2017PublishedCount ?? 0}
              </p>
              <p className="text-[10px] text-[#8295AD]">
                Default min year {intelligence.releaseYear?.minDefaultYear ?? 2017}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Private Owner-only Startup & Rate-Limit Diagnostics */}
      <OwnerStartupDiagnostics effectiveToken={effectiveToken} />

      {/* Centralized Media & Metadata Source Manager + Full Image Audit */}
      <OwnerSourceManager
        effectiveToken={effectiveToken}
        showNotice={showNotice}
        setErrorMsg={setErrorMsg}
      />

      {/* 2:3 Drama Poster Standardization Manager */}
      <OwnerPosterManager
        effectiveToken={effectiveToken}
        showNotice={showNotice}
        setErrorMsg={setErrorMsg}
      />

      {/* Full Cast & Crew Photo Manager */}
      <OwnerCastManager
        effectiveToken={effectiveToken}
        showNotice={showNotice}
        setErrorMsg={setErrorMsg}
      />

      {/* URL Health Checker (SSRF-safe, non-destructive — never auto-deletes records) */}
      <div className="dm-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display font-bold text-sm text-white">URL Health Checker</h3>
            <p className="text-[11px] text-[#8295AD]">
              Checks stored episode &amp; promo playlist URLs. Broken or unavailable links are flagged for review — never auto-deleted.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={checkingUrls}
              onClick={() => void handleRunUrlCheck('playlists')}
              className="dm-row-btn min-h-[32px] px-3 rounded-full text-[11px] font-semibold text-white cursor-pointer disabled:opacity-50"
            >
              Check Playlists
            </button>
            <button
              type="button"
              disabled={checkingUrls}
              onClick={() => void handleRunUrlCheck('episodes')}
              className="dm-pill-cta min-h-[32px] px-3.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {checkingUrls && <Loader2 className="h-3 w-3 animate-spin" />}
              <span>{checkingUrls ? 'Checking...' : 'Check Episode URLs'}</span>
            </button>
          </div>
        </div>

        {urlHealth && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
              {[
                { key: 'working' as const, label: 'Working', val: urlHealth.counts.working, cls: 'text-emerald-300' },
                { key: 'unavailable' as const, label: 'Unavailable', val: urlHealth.counts.unavailable, cls: 'text-amber-300' },
                { key: 'broken' as const, label: 'Broken', val: urlHealth.counts.broken, cls: 'text-red-300' },
                { key: 'needs_review' as const, label: 'Needs Review', val: urlHealth.counts.needs_review, cls: 'text-sky-300' },
                { key: 'not_checked' as const, label: 'Not Checked', val: urlHealth.counts.not_checked, cls: 'text-slate-300' },
              ].map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setUrlFilter((prev) => (prev === s.key ? 'all' : s.key))}
                  className={`rounded-xl bg-[#071426]/85 border py-2 px-2 cursor-pointer transition-colors ${
                    urlFilter === s.key ? 'border-[#19BDF2]' : 'border-white/10 hover:border-white/25'
                  }`}
                >
                  <p className="text-[10px] text-[#8295AD]">{s.label}</p>
                  <p className={`text-sm font-display font-bold tabular-nums ${s.cls}`}>
                    {s.val.toLocaleString()}
                  </p>
                </button>
              ))}
            </div>
            {urlHealth.records.length > 0 && (
              <div className="max-h-60 overflow-y-auto space-y-1.5 pt-1">
                {urlHealth.records
                  .filter((r) => urlFilter === 'all' || r.status === urlFilter)
                  .slice(0, 30)
                  .map((r) => {
                    const retryKey = `${r.targetType}:${r.targetId}`;
                    const retrying = retryingUrlId === retryKey;
                    return (
                      <div
                        key={r.id}
                        className="rounded-xl bg-[#071426]/75 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{r.title}</p>
                          <p className="text-[10px] text-[#8295AD] truncate">
                            {r.targetType === 'promo_playlist' ? 'Playlist' : 'Episode'} · {r.url || '(empty URL)'}
                            {r.reason ? ` — ${r.reason}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${
                              r.status === 'working'
                                ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                                : r.status === 'broken'
                                  ? 'border-red-500/40 text-red-300 bg-red-500/10'
                                  : r.status === 'unavailable'
                                    ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                                    : 'border-sky-400/40 text-sky-300 bg-sky-400/10'
                            }`}
                          >
                            {r.status.replace('_', ' ')}
                          </span>
                          <button
                            type="button"
                            disabled={retrying || checkingUrls}
                            onClick={() =>
                              void handleRunUrlCheck(
                                r.targetType === 'promo_playlist' ? 'playlists' : 'episodes',
                                { targetType: r.targetType, targetId: r.targetId }
                              )
                            }
                            aria-label="Retry URL check"
                            title="Retry check"
                            className="h-7 w-7 rounded-lg border border-white/10 hover:border-[#19BDF2] text-[#8295AD] hover:text-white inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3 w-3 ${retrying ? 'animate-spin' : ''}`} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </>
        )}
      </div>

      {/* Curated Smart Collections Manager */}
      <div className="dm-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <FolderPlus className="h-4 w-4 text-[#19BDF2]" />
          <h3 className="font-display font-bold text-sm text-white">Smart Collections Manager</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={newColTitle}
            onChange={(e) => setNewColTitle(e.target.value)}
            placeholder="Collection title (e.g., Weekend Classics)"
            className="dm-input rounded-xl px-3 py-2 text-xs"
          />
          <input
            type="text"
            value={newColDesc}
            onChange={(e) => setNewColDesc(e.target.value)}
            placeholder="Short description"
            className="dm-input rounded-xl px-3 py-2 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
          {catalog.slice(0, 30).map((item) => {
            const active = selectedIds.includes(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  setSelectedIds((prev) =>
                    prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
                  )
                }
                className={`px-2.5 py-1 rounded-full text-[10px] border cursor-pointer ${
                  active
                    ? 'bg-[#19BDF2]/20 border-[#19BDF2] text-white'
                    : 'bg-[#071426] border-white/10 text-[#8295AD] hover:text-white'
                }`}
              >
                {item.title}
              </button>
            );
          })}
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            disabled={creatingCol || !newColTitle.trim()}
            onClick={handleCreateCollection}
            className="dm-pill-cta min-h-[34px] px-4 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {creatingCol && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Save Curated Collection</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-white/10">
          {collections.map((col) => (
            <div
              key={col.id}
              className="rounded-xl bg-[#071426]/80 border border-white/10 px-3 py-2 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">{col.title}</p>
                <p className="text-[10px] text-[#8295AD]">
                  {col.kind === 'automatic' ? 'Auto' : 'Curated'} · {col.contentIds.length} title(s)
                </p>
              </div>
              {col.kind === 'curated' && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCollection(col.id)}
                  className="p-1.5 rounded-full text-[#8295AD] hover:text-red-300 cursor-pointer"
                  title="Delete curated collection"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Top 10 Suggested Dramas Management (Auto vs Manual) */}
      <Top10SuggestedManager
        effectiveToken={effectiveToken}
        showNotice={showNotice}
        setErrorMsg={setErrorMsg}
      />

      {/* Expanded P15 Data Integrity & Single-Mode Diagnostics */}
      {data?.dataIntegrity && (
        <div className="dm-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-[#19BDF2]" />
              <span>Data Integrity &amp; Single-Mode Audit</span>
            </h3>
            <span className="text-[10px] font-mono text-[#19BDF2] bg-[#19BDF2]/10 border border-[#19BDF2]/35 rounded-full px-2.5 py-0.5">
              Single Mode · v{data.dataIntegrity.catalogVersion}
              {data.buildId ? ` · ${data.buildId}` : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Missing Posters</p>
              <p className="text-base font-bold text-white tabular-nums">{data.dataIntegrity.missingPostersCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Cast Needs Review</p>
              <p className="text-base font-bold text-amber-300 tabular-nums">{data.dataIntegrity.castNeedsReviewCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Duplicate Dramas</p>
              <p className="text-base font-bold text-white tabular-nums">{data.dataIntegrity.duplicateDramasCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">On Air Dramas</p>
              <p className="text-base font-bold text-[#19BDF2] tabular-nums">{data.dataIntegrity.onAirDramasCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Weekly Scheduled</p>
              <p className="text-base font-bold text-emerald-300 tabular-nums">{data.dataIntegrity.scheduledDramasCount}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8295AD]">
            <span className="text-white/80 font-semibold">OSTs by Channel:</span>
            {Object.entries(data.dataIntegrity.ostsByChannel).map(([ch, count]) => (
              <span
                key={ch}
                className="px-2.5 py-0.5 rounded-full bg-[#071426] border border-white/10 text-[#DCEBFA]"
              >
                {ch}: {count}
              </span>
            ))}
          </div>
          <div className="text-[10px] text-[#8295AD]">
            Excluded IDs active: <span className="font-mono text-[#DCEBFA]">{data.dataIntegrity.excludedIds.join(', ') || 'None'}</span>
            {' · '}Top 10 mode: <span className="uppercase text-[#19BDF2] font-semibold">{data.dataIntegrity.top10Mode}</span> ({data.dataIntegrity.top10Count})
          </div>
        </div>
      )}

      {/* ARY Playback Diagnostics & Live Reachability Probe */}
      {data?.aryDiagnostics && (
        <div className="rounded-3xl bg-[#0A1930]/80 border border-[#19BDF2]/30 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <Activity className="h-4 w-4 text-[#19BDF2]" />
                <span>ARY Playback Diagnostics</span>
              </h3>
              <p className="text-[11px] text-[#8295AD] mt-0.5">
                Tracks real playback requests, failures, interruptions, expired URLs, response times, and authorized YouTube oEmbed checks.
              </p>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await apiFetch('/api/admin/ary-diagnostics/probe', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
                    },
                    body: JSON.stringify({ maxPerDrama: 2 }),
                  });
                  const parsed = await safeParseJson<{
                    ok?: boolean;
                    results?: { available: boolean }[];
                    diagnostics?: AryDiagnosticsSnapshot;
                    error?: string;
                  }>(res);
                  const json = parsed.data;
                  if (!res.ok || !json?.ok) {
                    setErrorMsg(json?.error || parsed.error || 'ARY playback probe failed.');
                    return;
                  }
                  const okCount = (json.results || []).filter((r) => r.available).length;
                  showNotice(`ARY probe complete: ${okCount}/${(json.results || []).length} sample episodes oEmbed-available.`);
                  void loadAll();
                } catch {
                  setErrorMsg('Failed to run ARY playback probe.');
                }
              }}
              className="min-h-[36px] px-4 rounded-full dm-pill-cta text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Run Live ARY Probe
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Successful</p>
              <p className="text-base font-bold text-emerald-300 tabular-nums">{data.aryDiagnostics.successCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Errors</p>
              <p className="text-base font-bold text-rose-300 tabular-nums">{data.aryDiagnostics.errorCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Interruptions</p>
              <p className="text-base font-bold text-amber-300 tabular-nums">{data.aryDiagnostics.interruptionCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Expired / Invalid</p>
              <p className="text-base font-bold text-rose-400 tabular-nums">{data.aryDiagnostics.expiredUrlCount}</p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Avg Load (ms)</p>
              <p className="text-base font-bold text-[#19BDF2] tabular-nums">{data.aryDiagnostics.avgLatencyMs}</p>
            </div>
          </div>

          {data.aryDiagnostics.duplicateEpisodeWarnings.length > 0 && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 p-3 text-[11px] text-amber-200 space-y-1">
              <p className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5" /> Duplicate Episode Numbering Detected (Preserved Safely)
              </p>
              <ul className="space-y-0.5 ps-5 list-disc">
                {data.aryDiagnostics.duplicateEpisodeWarnings.map((w) => (
                  <li key={w.contentId}>
                    {w.dramaTitle}: duplicate ep #{w.duplicateEpisodeNumbers.join(', #')}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.aryDiagnostics.lastProbeResults.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-[#DCEBFA]">
                Latest Probe ({data.aryDiagnostics.lastProbedAt ? new Date(data.aryDiagnostics.lastProbedAt).toLocaleString() : '—'})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                {data.aryDiagnostics.lastProbeResults.map((p) => (
                  <div
                    key={p.episodeId}
                    className="rounded-xl bg-[#071426]/80 border border-white/10 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">
                        {p.dramaTitle} · Ep {p.episodeNumber}
                      </p>
                      <p className="text-[10px] text-[#8295AD] truncate">
                        HTTP {p.oembedStatus || 'ERR'} · {p.latencyMs}ms · {p.author || p.reason}
                      </p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                      p.available ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                    }`}>
                      {p.available ? 'OK' : 'Fail'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Permanent Rate Limit & API Protection Diagnostics */}
      {data?.rateLimitDiagnostics && (
        <div className="rounded-3xl bg-[#0A1930]/80 border border-[#19BDF2]/30 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <Database className="h-4 w-4 text-[#19BDF2]" />
                <span>Rate Limit &amp; API Protection Diagnostics</span>
              </h3>
              <p className="text-[11px] text-[#8295AD] mt-0.5">
                {data.rateLimitDiagnostics.alertMessage}
              </p>
            </div>
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
              data.rateLimitDiagnostics.alertLevel === 'critical'
                ? 'bg-rose-500/20 border border-rose-500/50 text-rose-300'
                : data.rateLimitDiagnostics.alertLevel === 'warning'
                ? 'bg-amber-500/20 border border-amber-400/50 text-amber-200'
                : 'bg-emerald-500/20 border border-emerald-400/50 text-emerald-300'
            }`}>
              {data.rateLimitDiagnostics.alertLevel}
            </span>
          </div>

          <div className="rounded-xl bg-[#071426]/85 border border-white/10 px-3.5 py-2.5 text-[11px] text-[#DCEBFA]">
            <span className="font-semibold text-[#19BDF2]">Root Cause Analysis: </span>
            {data.rateLimitDiagnostics.rootCauseSummary}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Total API Requests</p>
              <p className="text-base font-bold text-white tabular-nums">{data.rateLimitDiagnostics.totalRequests}</p>
              <p className="text-[10px] text-emerald-300/90 mt-0.5 tabular-nums">
                {data.rateLimitDiagnostics.cachedHits} cache hits
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Request Frequency</p>
              <p className="text-base font-bold text-[#19BDF2] tabular-nums">
                {data.rateLimitDiagnostics.requestsLastMinute}/min
              </p>
              <p className="text-[10px] text-amber-300/90 mt-0.5 tabular-nums">
                Peak {data.rateLimitDiagnostics.peakRequestsPerMinute}/min
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Error &amp; 429 Frequency</p>
              <p className="text-base font-bold text-rose-300 tabular-nums">
                {data.rateLimitDiagnostics.rateLimited429Count} × 429
              </p>
              <p className="text-[10px] text-[#8295AD] mt-0.5 tabular-nums">
                {data.rateLimitDiagnostics.error5xxCount} × 5xx ({data.rateLimitDiagnostics.errorRatePercent}%)
              </p>
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[10px] text-[#8295AD]">Duplicate / Retry Activity</p>
              <p className="text-base font-bold text-amber-200 tabular-nums">
                {data.rateLimitDiagnostics.duplicateRequestCount} dups
              </p>
              <p className="text-[10px] text-[#8295AD] mt-0.5 tabular-nums">
                {data.rateLimitDiagnostics.retryCount} retries
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8295AD]">Sync Status</p>
              <p className="text-[#DCEBFA]">
                Auto-Sync: {data.rateLimitDiagnostics.syncStatus.activeAutoSyncJobs} running ·{' '}
                {data.rateLimitDiagnostics.syncStatus.pausedAutoSyncJobs} paused ·{' '}
                Uploads: {data.rateLimitDiagnostics.syncStatus.activeUploadJobs} active
              </p>
              {data.rateLimitDiagnostics.syncStatus.lastSyncAt && (
                <p className="text-[10px] text-[#8295AD]">
                  Last sync activity: {new Date(data.rateLimitDiagnostics.syncStatus.lastSyncAt).toLocaleString()}
                </p>
              )}
            </div>
            <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-3 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#8295AD]">Last Successful Request</p>
              <p className="text-[#DCEBFA] font-mono truncate">
                {data.rateLimitDiagnostics.lastSuccessfulEndpoint || 'Awaiting request'}
              </p>
              <p className="text-[10px] text-[#8295AD]">
                {data.rateLimitDiagnostics.lastSuccessfulRequestAt
                  ? new Date(data.rateLimitDiagnostics.lastSuccessfulRequestAt).toLocaleString()
                  : 'No completed requests yet'}
              </p>
            </div>
          </div>

          {data.rateLimitDiagnostics.topEndpoints.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-[#DCEBFA]">Affected Endpoints</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                {data.rateLimitDiagnostics.topEndpoints.map((ep) => (
                  <div
                    key={ep.path}
                    className="rounded-xl bg-[#071426]/75 border border-white/10 px-3 py-1.5 text-[11px] flex items-center justify-between gap-2"
                  >
                    <span className="font-mono text-[#DCEBFA] truncate">{ep.path}</span>
                    <span className="text-[10px] text-[#8295AD] shrink-0 tabular-nums">
                      {ep.count} req · {ep.avgMs}ms
                      {ep.errors > 0 ? ` · ${ep.errors}x err` : ''}
                      {ep.rateLimited > 0 ? ` · ${ep.rateLimited}x429` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(data.rateLimitDiagnostics.recentDuplicates.length > 0 ||
            data.rateLimitDiagnostics.recentErrors.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
              {data.rateLimitDiagnostics.recentDuplicates.length > 0 && (
                <div className="rounded-xl bg-[#071426]/75 border border-amber-400/20 p-3 space-y-1 max-h-36 overflow-y-auto">
                  <p className="text-[10px] font-semibold text-amber-300">Recent Duplicate Bursts</p>
                  {data.rateLimitDiagnostics.recentDuplicates.slice(0, 6).map((d, idx) => (
                    <div key={`${d.path}-${idx}`} className="flex justify-between gap-2 text-[10px] text-[#DCEBFA]">
                      <span className="font-mono truncate">{d.method} {d.path}</span>
                      <span className="shrink-0 text-amber-300">{d.countInWindow}x</span>
                    </div>
                  ))}
                </div>
              )}
              {data.rateLimitDiagnostics.recentErrors.length > 0 && (
                <div className="rounded-xl bg-[#071426]/75 border border-rose-400/20 p-3 space-y-1 max-h-36 overflow-y-auto">
                  <p className="text-[10px] font-semibold text-rose-300">Recent Rate-Limit / Server Errors</p>
                  {data.rateLimitDiagnostics.recentErrors.slice(0, 6).map((err, idx) => (
                    <div key={`${err.path}-${idx}`} className="flex justify-between gap-2 text-[10px] text-[#DCEBFA]">
                      <span className="font-mono truncate">{err.method} {err.path}</span>
                      <span className="shrink-0 text-rose-300">HTTP {err.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
