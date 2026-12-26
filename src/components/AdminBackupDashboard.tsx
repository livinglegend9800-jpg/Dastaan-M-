import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  HardDrive,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  apiFetch,
  deleteBackupPointNow,
  deleteBackupsBatchNow,
  fetchBackupDashboardStatus,
  restoreFromBackupPointNow,
  restorePrimaryBackupNow,
  runRecoveryTestNow,
  safeParseJson,
  savePrimaryBackupNow,
  verifySystemIntegrityNow,
} from '../api';
import type {
  BackupDashboardStatus,
  BackupPointSummary,
  RestoreExecutionReport,
} from '../types';

interface AdminBackupDashboardProps {
  effectiveToken: string | null;
  onRestored: () => Promise<void>;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return 'Auto-verified on next save';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

export const AdminBackupDashboard: React.FC<AdminBackupDashboardProps> = ({
  effectiveToken,
  onRestored,
  showNotice,
  setErrorMsg,
}) => {
  const [status, setStatus] = useState<BackupDashboardStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingPrimary, setSavingPrimary] = useState(false);
  const [confirmRestorePrimary, setConfirmRestorePrimary] = useState(false);
  const [restoringPrimary, setRestoringPrimary] = useState(false);
  const [restoreReport, setRestoreReport] = useState<RestoreExecutionReport | null>(null);

  // Secondary internal tools drawer/modal state
  const [toolsModalOpen, setToolsModalOpen] = useState(false);
  const [verifyingIntegrity, setVerifyingIntegrity] = useState(false);
  const [testingRestoreId, setTestingRestoreId] = useState<string | null>(null);
  const [confirmInternalRestore, setConfirmInternalRestore] = useState<BackupPointSummary | null>(
    null
  );
  const [restoringInternalBusy, setRestoringInternalBusy] = useState(false);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState<string[]>([]);
  const [confirmDeleteTargets, setConfirmDeleteTargets] = useState<BackupPointSummary[] | null>(
    null
  );
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Recovery scan & non-destructive merge restore
  const [scanningRecovery, setScanningRecovery] = useState(false);
  const [recoveryScanSummary, setRecoveryScanSummary] = useState<{
    honestSummary: string;
    totalNonDemoRecoverableContent: number;
    totalNonDemoRecoverableEpisodes: number;
    totalDemoPlaceholderEpisodes: number;
    missingLocalMediaRefs: string[];
    cloudLargerSlotAvailable?: {
      slot: 'latest_complete' | 'previous_good';
      contentCount: number;
      dramasCount: number;
      moviesCount: number;
      episodesCount: number;
      createdAt?: string;
    } | null;
  } | null>(null);
  const [mergingMissing, setMergingMissing] = useState(false);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    const res = await fetchBackupDashboardStatus(effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data);
      const validDeletable = new Set(
        (res.data.internalBackups || []).map((rp) => rp.id)
      );
      setSelectedDeleteIds((prev) => prev.filter((id) => validDeletable.has(id)));
    }
    setLoading(false);
  }, [effectiveToken]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleSavePrimaryBackup = async () => {
    setSavingPrimary(true);
    setErrorMsg(null);
    const res = await savePrimaryBackupNow(effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data.status);
      const providers = (res.data.backup.storageLocations || ['local'])
        .map((p) => p.toUpperCase())
        .join(' + ');
      showNotice(
        `Permanent backup saved & verified (${providers}) · ${res.data.backup.counts.content} titles · ${res.data.backup.counts.episodes} episodes · SHA-256: ${res.data.backup.sha256.slice(0, 12)}...`
      );
    } else {
      setErrorMsg(res.error || 'Failed to save permanent backup.');
    }
    setSavingPrimary(false);
  };

  const handleConfirmRestorePrimary = async () => {
    setRestoringPrimary(true);
    setErrorMsg(null);
    const res = await restorePrimaryBackupNow(effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data.status);
      setRestoreReport(res.data.report);
      setConfirmRestorePrimary(false);
      showNotice(
        `Data restored cleanly from ${res.data.report.restoredFromSource.toUpperCase()} (${res.data.report.dramasRestored} dramas, ${res.data.report.moviesRestored} movies, ${res.data.report.episodesRestored} episodes, ${res.data.report.promosRestored} promos).`
      );
      await onRestored();
    } else {
      setErrorMsg(res.error || 'Failed to restore data from permanent backup.');
    }
    setRestoringPrimary(false);
  };

  const handleScanRecovery = async () => {
    setScanningRecovery(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/recovery/scan', {
        token: effectiveToken,
        includeFirebaseToken: true,
        skipCache: true,
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        error?: string;
        report?: {
          honestSummary: string;
          totalNonDemoRecoverableContent: number;
          totalNonDemoRecoverableEpisodes: number;
          totalDemoPlaceholderEpisodes: number;
          missingLocalMediaRefs: string[];
          cloudLargerSlotAvailable?: {
            slot: 'latest_complete' | 'previous_good';
            contentCount: number;
            dramasCount: number;
            moviesCount: number;
            episodesCount: number;
            createdAt?: string;
          } | null;
        };
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        setRecoveryScanSummary(parsed.data.report);
        showNotice('Forensic recovery scan complete across local stores, backups, and cloud slots.');
      } else {
        setErrorMsg(parsed.data?.error || 'Recovery scan failed.');
      }
    } finally {
      setScanningRecovery(false);
    }
  };

  const handleSafeMergeRestore = async (targetBackupId = 'latest') => {
    setMergingMissing(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/backups/restore-merge', {
        method: 'POST',
        token: effectiveToken,
        includeFirebaseToken: true,
        body: JSON.stringify({ backupId: targetBackupId, includeDemoPlaceholders: false }),
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        error?: string;
        recoveredContent?: number;
        recoveredEpisodes?: number;
        conflictsPreserved?: number;
        status?: BackupDashboardStatus;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        if (parsed.data.status) setStatus(parsed.data.status);
        showNotice(
          `Safe merge complete: recovered ${parsed.data.recoveredContent || 0} title(s) and ${parsed.data.recoveredEpisodes || 0} episode(s); preserved ${parsed.data.conflictsPreserved || 0} existing live record(s).`
        );
        if ((parsed.data.recoveredContent || 0) > 0 || (parsed.data.recoveredEpisodes || 0) > 0) {
          await onRestored();
        }
      } else {
        setErrorMsg(parsed.data?.error || 'Safe merge restore failed.');
      }
    } finally {
      setMergingMissing(false);
    }
  };

  const handleVerifyIntegrity = async () => {
    setVerifyingIntegrity(true);
    setErrorMsg(null);
    const res = await verifySystemIntegrityNow(effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data.status);
      if (res.data.report.ok) {
        showNotice(
          `Integrity verified clean: ${res.data.report.contentCount} titles, ${res.data.report.episodesCount} episodes, ${res.data.report.localMediaFilesOnDisk} media files.`
        );
      } else {
        setErrorMsg(`Integrity issues detected: ${res.data.report.issues.join('; ')}`);
      }
    } else {
      setErrorMsg(res.error || 'Failed to verify system integrity.');
    }
    setVerifyingIntegrity(false);
  };

  const handleTestRestore = async (backupId: string) => {
    setTestingRestoreId(backupId);
    setErrorMsg(null);
    const res = await runRecoveryTestNow(backupId, effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data.status);
      showNotice(res.data.result.message);
    } else {
      setErrorMsg(res.error || 'Recovery readability test failed.');
    }
    setTestingRestoreId(null);
  };

  const handleConfirmInternalRestore = async () => {
    if (!confirmInternalRestore) return;
    setRestoringInternalBusy(true);
    setErrorMsg(null);
    const res = await restoreFromBackupPointNow(confirmInternalRestore.id, effectiveToken);
    if (res.ok && res.data) {
      setStatus(res.data.status);
      if (res.data.report) {
        setRestoreReport(res.data.report);
      }
      showNotice(
        `Restored internal snapshot "${res.data.restoredFrom.fileName}". Current state was saved first to "${res.data.preRestoreBackup.fileName}".`
      );
      setConfirmInternalRestore(null);
      await onRestored();
    } else {
      setErrorMsg(res.error || 'Failed to restore selected internal snapshot.');
    }
    setRestoringInternalBusy(false);
  };

  const handleConfirmDeleteInternal = async () => {
    if (!confirmDeleteTargets || confirmDeleteTargets.length === 0) return;
    setDeletingBusy(true);
    setErrorMsg(null);
    try {
      if (confirmDeleteTargets.length === 1) {
        const res = await deleteBackupPointNow(confirmDeleteTargets[0].id, effectiveToken);
        if (res.ok && res.data) {
          setStatus(res.data.status);
          setSelectedDeleteIds((prev) =>
            prev.filter((id) => id !== confirmDeleteTargets[0].id)
          );
          showNotice(
            `Removed internal checkpoint "${res.data.deletedFileName}". Live database and permanent backup remain untouched.`
          );
          setConfirmDeleteTargets(null);
        } else {
          setErrorMsg(res.error || 'Failed to delete internal backup.');
        }
      } else {
        const ids = confirmDeleteTargets.map((rp) => rp.id);
        const res = await deleteBackupsBatchNow(ids, effectiveToken);
        if (res.ok && res.data) {
          setStatus(res.data.status);
          const deletedSet = new Set(res.data.deletedIds);
          setSelectedDeleteIds((prev) => prev.filter((id) => !deletedSet.has(id)));
          showNotice(
            `Cleaned up ${res.data.deletedIds.length} internal checkpoint(s). Permanent backup remains protected.`
          );
          setConfirmDeleteTargets(null);
        } else {
          setErrorMsg(res.error || 'Failed to delete selected internal backups.');
        }
      }
    } finally {
      setDeletingBusy(false);
    }
  };

  const primary = status?.primaryBackup || status?.restorePoints?.[0] || null;
  const internalBackups = status?.internalBackups || [];
  const report = status?.latestIntegrityReport || null;
  const liveCounts = status?.liveCounts;

  return (
    <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-base font-display font-bold text-white">
            <Database className="h-4 w-4 text-[#0EA5E9]" />
            <span>Permanent Zero-Data-Loss Cloud Backup</span>
          </div>
          <p className="text-xs text-[#C0C7C4]">
            Single authoritative cloud &amp; verified mirror backup protecting all dramas, movies,
            episodes, OSTs, promos, playlists, channels, cast, users, and media assets.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setToolsModalOpen(true)}
          className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-xs font-medium text-[#C0C7C4] hover:text-white inline-flex items-center gap-1.5 self-start sm:self-auto shrink-0 cursor-pointer"
        >
          <Wrench className="h-3.5 w-3.5 text-[#38BDF8]" />
          <span>
            Internal Recovery Files &amp; JSON Tools
            {status?.internalBackupsCount ? ` (${status.internalBackupsCount})` : ''}
          </span>
        </button>
      </div>

      {loading && !status ? (
        <div className="py-6 flex items-center gap-2 text-xs text-[#C0C7C4]">
          <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
          <span>Checking permanent backup &amp; cloud sync status...</span>
        </div>
      ) : status ? (
        <>
          {/* Concise Status Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-xl bg-[#060D1A] border border-white/10 space-y-1">
              <p className="text-[11px] text-[#C0C7C4] uppercase tracking-wider">Backup Storage</p>
              <p className="text-xs font-semibold text-[#38BDF8] inline-flex items-center gap-1.5">
                <Cloud className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{status.cloudStatus?.primaryCloudLabel || 'Local Mirror'}</span>
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#060D1A] border border-white/10 space-y-1">
              <p className="text-[11px] text-[#C0C7C4] uppercase tracking-wider">
                Backup Integrity Status
              </p>
              <p
                className={`text-xs font-bold uppercase inline-flex items-center gap-1.5 ${
                  status.dataIntegrityStatus === 'verified'
                    ? 'text-[#38BDF8]'
                    : status.dataIntegrityStatus === 'issues_detected'
                      ? 'text-red-400'
                      : 'text-[#C0C7C4]'
                }`}
              >
                {status.dataIntegrityStatus === 'verified' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                <span>{status.dataIntegrityStatus.replace(/_/g, ' ')}</span>
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#060D1A] border border-white/10 space-y-1">
              <p className="text-[11px] text-[#C0C7C4] uppercase tracking-wider">
                Total Backed-Up Records
              </p>
              <p className="text-xs font-semibold text-white tabular-nums">
                {primary
                  ? `${primary.counts.content + primary.counts.episodes + primary.counts.promos + primary.counts.users} records`
                  : '0 records'}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#060D1A] border border-white/10 space-y-1">
              <p className="text-[11px] text-[#C0C7C4] uppercase tracking-wider">
                Last Successful Backup
              </p>
              <p className="text-xs font-semibold text-white">
                {formatTimestamp(status.lastSuccessfulBackupAt)}
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-[#060D1A] border border-white/10 space-y-1">
              <p className="text-[11px] text-[#C0C7C4] uppercase tracking-wider">
                Last Recovery Test
              </p>
              <p className="text-xs font-semibold text-white">
                {formatTimestamp(status.lastSuccessfulRecoveryTestAt)}
              </p>
            </div>
          </div>

          {/* Integrity Issues Notice (only shown if issues detected) */}
          {report && !report.ok && report.issues.length > 0 && (
            <div className="rounded-xl p-3.5 border border-red-500/40 bg-red-500/10 text-xs text-red-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <span>Integrity Warning</span>
              </div>
              <ul className="list-disc pl-5 text-[11px] space-y-0.5">
                {report.issues.map((issue, idx) => (
                  <li key={idx}>{issue}</li>
                ))}
              </ul>
            </div>
          )}

          {/* ONLY ONE PERMANENT VISIBLE BACKUP CARD */}
          <div className="rounded-2xl p-4 sm:p-5 bg-[#060D1A] border border-[#0EA5E9]/35 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8]">
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                  <h3 className="text-sm sm:text-base font-display font-bold text-white">
                    LATEST BACKUP
                  </h3>
                  {primary ? (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8] border border-[#0EA5E9]/45 rounded px-2 py-0.5">
                      Verified Protected
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold uppercase tracking-wider text-[#C0C7C4] border border-white/20 rounded px-2 py-0.5">
                      Not Saved Yet
                    </span>
                  )}
                </div>

                {primary ? (
                  <p className="text-xs text-[#C0C7C4] font-mono break-all">
                    Saved: {formatTimestamp(primary.createdAt)} · Size:{' '}
                    {formatBytes(primary.sizeBytes)} · SHA-256: {primary.sha256.slice(0, 16)}...
                  </p>
                ) : (
                  <p className="text-xs text-[#C0C7C4]">
                    Click <strong className="text-white">SAVE / UPDATE BACKUP</strong> to lock
                    your complete live database and media inventory permanently.
                  </p>
                )}

                {primary?.storageLocations && primary.storageLocations.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {primary.storageLocations.map((loc) => (
                      <span
                        key={loc}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase px-2 py-0.5 rounded bg-[#112242] border border-[#0EA5E9]/30 text-[#38BDF8]"
                      >
                        <HardDrive className="h-2.5 w-2.5" />
                        <span>
                          {loc === 'r2'
                            ? 'Cloudflare R2'
                            : loc === 'firestore'
                              ? 'Firebase Firestore'
                              : 'Local Verified Mirror'}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* ONLY TWO MAIN BUTTONS */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={savingPrimary || restoringPrimary}
                  onClick={handleSavePrimaryBackup}
                  className="dm-pill-cta min-h-[42px] px-5 rounded-full font-semibold text-xs inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  {savingPrimary ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  <span>{savingPrimary ? 'Saving Backup...' : 'SAVE / UPDATE BACKUP'}</span>
                </button>

                <button
                  type="button"
                  disabled={!primary || savingPrimary || restoringPrimary}
                  onClick={() => setConfirmRestorePrimary(true)}
                  className="dm-row-btn min-h-[42px] px-5 rounded-full font-semibold text-xs text-white border border-[#0EA5E9]/45 hover:border-[#38BDF8] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-40"
                >
                  {restoringPrimary ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#38BDF8]" />
                  ) : (
                    <RotateCcw className="h-4 w-4 text-[#38BDF8]" />
                  )}
                  <span>{restoringPrimary ? 'Restoring...' : 'RESTORE DATA TO APP'}</span>
                </button>
              </div>
            </div>

            {/* Backup Contents Breakdown */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-white/10">
              {(() => {
                const counts = primary?.counts || liveCounts;
                const metrics = [
                  { label: 'Dramas', value: counts?.dramas ?? 0 },
                  { label: 'Movies', value: counts?.movies ?? 0 },
                  { label: 'Episodes', value: counts?.episodes ?? 0 },
                  { label: 'OSTs', value: counts?.osts ?? 0 },
                  { label: 'Promos', value: counts?.promos ?? 0 },
                  { label: 'Promo Links', value: counts?.promoPlaylistSources ?? 0 },
                  { label: 'Channels', value: counts?.channels ?? 0 },
                  { label: 'Banners', value: counts?.banners ?? 0 },
                  { label: 'Users', value: counts?.users ?? 0 },
                  { label: 'Media Files', value: counts?.mediaAssets ?? 0 },
                ];
                return metrics.map((m) => (
                  <div
                    key={m.label}
                    className="rounded-xl bg-[#0B172E]/85 border border-white/10 px-3 py-2"
                  >
                    <p className="text-[10px] text-[#C0C7C4] uppercase tracking-wider">
                      {m.label}
                    </p>
                    <p className="text-sm font-display font-bold tabular-nums text-white">
                      {m.value}
                    </p>
                  </div>
                ));
              })()}
            </div>

            {/* Publication Status Breakdown inside Backup */}
            {(() => {
              const counts = primary?.counts || liveCounts;
              const pubContent = counts?.publishedContent ?? counts?.content ?? 0;
              const draftContent = counts?.savedDraftContent ?? 0;
              const unpubContent = counts?.unpublishedContent ?? 0;
              const pubEps = counts?.publishedEpisodes ?? counts?.episodes ?? 0;
              const draftEps = counts?.savedDraftEpisodes ?? 0;
              const unpubEps = counts?.unpublishedEpisodes ?? 0;
              return (
                <div className="pt-2 border-t border-white/10 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-[#C0C7C4]">
                    <span>
                      Titles:{' '}
                      <strong className="text-emerald-300 tabular-nums">{pubContent} published</strong>
                      {' · '}
                      <strong className="text-amber-300 tabular-nums">{draftContent} saved draft</strong>
                      {' · '}
                      <strong className="text-slate-300 tabular-nums">{unpubContent} unpublished</strong>
                    </span>
                    <span>
                      Episodes:{' '}
                      <strong className="text-emerald-300 tabular-nums">{pubEps.toLocaleString()} published</strong>
                      {' · '}
                      <strong className="text-amber-300 tabular-nums">{draftEps.toLocaleString()} saved draft</strong>
                      {' · '}
                      <strong className="text-slate-300 tabular-nums">{unpubEps.toLocaleString()} unpublished</strong>
                    </span>
                  </div>
                  {(status.incompleteBackupsDetected ?? 0) > 0 && (
                    <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/35 rounded-xl px-3 py-2 flex items-center gap-2">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                      <span>
                        {status.incompleteBackupsDetected} incomplete or out-of-sync backup file(s) detected. Incomplete snapshots are never marked verified.
                      </span>
                    </p>
                  )}
                  <div className="rounded-xl bg-[#0B172E]/70 border border-white/10 px-3 py-2.5 text-[11px] text-[#C0C7C4] space-y-1">
                    <p className="font-semibold text-white">
                      Save ≠ Publish ≠ Backup
                    </p>
                    {(status.capacityNotes || [
                      'Saving stores content permanently in the backend database immediately (even as draft). Publishing controls public app visibility. Backup creates a SHA-256 verified recovery snapshot including drafts and unpublished items.',
                    ]).map((note, idx) => (
                      <p key={idx} className="leading-relaxed">
                        {note}
                      </p>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={scanningRecovery}
                      onClick={handleScanRecovery}
                      className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-[11px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {scanningRecovery ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
                      )}
                      <span>{scanningRecovery ? 'Scanning...' : 'Scan All Recovery Sources'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={mergingMissing}
                      onClick={() => void handleSafeMergeRestore('latest')}
                      className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-[11px] font-semibold text-emerald-200 border-emerald-500/35 hover:border-emerald-400 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {mergingMissing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-300" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                      )}
                      <span>{mergingMissing ? 'Merging...' : 'Safe Merge Missing Only'}</span>
                    </button>
                    {recoveryScanSummary?.cloudLargerSlotAvailable && (
                      <button
                        type="button"
                        disabled={mergingMissing}
                        onClick={() =>
                          void handleSafeMergeRestore(
                            recoveryScanSummary.cloudLargerSlotAvailable?.slot === 'previous_good'
                              ? 'cloud_previous'
                              : 'cloud_latest'
                          )
                        }
                        className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-[11px] font-semibold text-[#38BDF8] border-[#0EA5E9]/50 hover:border-[#38BDF8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Cloud className="h-3.5 w-3.5" />
                        <span>
                          Merge from Cloud ({recoveryScanSummary.cloudLargerSlotAvailable.contentCount} titles / {recoveryScanSummary.cloudLargerSlotAvailable.episodesCount} eps)
                        </span>
                      </button>
                    )}
                  </div>
                  {recoveryScanSummary && (
                    <div className="rounded-xl bg-[#071426]/90 border border-[#19BDF2]/30 px-3 py-2.5 text-[11px] text-[#DCEBFA] space-y-1">
                      <p>{recoveryScanSummary.honestSummary}</p>
                      {recoveryScanSummary.missingLocalMediaRefs.length > 0 && (
                        <p className="text-amber-200">
                          Missing local media file(s): {recoveryScanSummary.missingLocalMediaRefs.join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Post-Restore Detailed Verification Report */}
          {restoreReport && (
            <div className="rounded-2xl p-4 bg-[#0B172E] border border-[#0EA5E9]/45 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display font-bold text-white inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#38BDF8]" />
                  <span>
                    Restoration Report ({formatTimestamp(restoreReport.restoredAt)})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setRestoreReport(null)}
                  className="text-[11px] text-[#C0C7C4] hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <p className="text-[#C0C7C4]">
                Restored from{' '}
                <strong className="text-[#38BDF8]">
                  {restoreReport.restoredFromSource.toUpperCase()}
                </strong>{' '}
                {restoreReport.backupCreatedAt
                  ? `(${formatTimestamp(restoreReport.backupCreatedAt)})`
                  : ''}{' '}
                · {restoreReport.dramasRestored} dramas · {restoreReport.moviesRestored} movies ·{' '}
                {restoreReport.episodesRestored} episodes · {restoreReport.ostsRestored} OSTs ·{' '}
                {restoreReport.promosRestored} promos · {restoreReport.promoPlaylistsRestored}{' '}
                promo playlists · {restoreReport.channelsRestored} channels ·{' '}
                {restoreReport.usersRestored} users · {restoreReport.mediaFilesVerified} media
                files verified.
              </p>
              {typeof restoreReport.missingMediaCount === 'number' &&
                restoreReport.missingMediaCount > 0 && (
                  <p className="text-[11px] text-red-300 bg-red-500/10 border border-red-500/35 rounded-xl px-3 py-2">
                    Missing local image files detected ({restoreReport.missingMediaCount}):{' '}
                    {(restoreReport.missingMediaFiles || []).slice(0, 6).join(', ')}
                    {(restoreReport.missingMediaFiles || []).length > 6 ? ' ...' : ''} — missing images will self-heal automatically on load or via Fix Missing Details.
                  </p>
                )}
              {restoreReport.preRestoreBackupFileName && (
                <p className="text-[11px] text-[#38BDF8] font-mono">
                  Safety checkpoint before restore: {restoreReport.preRestoreBackupFileName}
                </p>
              )}
            </div>
          )}
        </>
      ) : (
        <p className="text-xs text-[#C0C7C4]">Backup status unavailable.</p>
      )}

      {/* Confirm Primary Restore Modal */}
      {confirmRestorePrimary && primary && (
        <div className="fixed inset-0 z-50 bg-[#060D1A]/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-md w-full rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-[#38BDF8]" />
                <span>Restore Data to App</span>
              </h3>
              <button
                type="button"
                onClick={() => !restoringPrimary && setConfirmRestorePrimary(false)}
                className="p-1.5 rounded-full text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#C0C7C4] leading-relaxed">
              Restore your live catalog and settings from{' '}
              <strong className="text-white">{primary.label || primary.fileName}</strong> (saved{' '}
              <strong className="text-white">{formatTimestamp(primary.createdAt)}</strong> ·{' '}
              {primary.counts.dramas || 0} dramas, {primary.counts.movies || 0} movies,{' '}
              {primary.counts.episodes} episodes, {primary.counts.promos} promos,{' '}
              {primary.counts.users} users, {primary.counts.mediaAssets} media references)?
            </p>
            <p className="text-[11px] text-[#38BDF8] bg-[#0EA5E9]/10 border border-[#0EA5E9]/30 rounded-xl p-3">
              A safety rollback of your current live database will be stored automatically in
              Internal Recovery Files before applying this restore.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={restoringPrimary}
                onClick={() => setConfirmRestorePrimary(false)}
                className="dm-row-btn min-h-[40px] px-4 rounded-full text-xs text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringPrimary}
                onClick={handleConfirmRestorePrimary}
                className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {restoringPrimary && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{restoringPrimary ? 'Restoring...' : 'Confirm Restore'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Secondary Modal: Internal Recovery Files & JSON Tools */}
      {toolsModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#060D1A]/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-3xl w-full max-h-[90vh] overflow-y-auto rounded-3xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                  <Wrench className="h-4 w-4 text-[#38BDF8]" />
                  <span>Internal Recovery Files &amp; JSON Tools</span>
                </h3>
                <p className="text-xs text-[#C0C7C4] mt-0.5">
                  Diagnostics, automated safety checkpoints, and manual JSON export/import.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setToolsModalOpen(false)}
                className="p-2 rounded-full text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Diagnostic & Export/Import Toolbar */}
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={verifyingIntegrity}
                onClick={handleVerifyIntegrity}
                className="dm-row-btn min-h-[38px] px-4 rounded-full font-semibold text-xs text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {verifyingIntegrity ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                )}
                <span>{verifyingIntegrity ? 'Verifying...' : 'Run Integrity Check'}</span>
              </button>

              {primary && (
                <button
                  type="button"
                  disabled={Boolean(testingRestoreId)}
                  onClick={() => handleTestRestore(primary.id)}
                  className="dm-row-btn min-h-[38px] px-4 rounded-full font-semibold text-xs text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  {testingRestoreId === primary.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8]" />
                  )}
                  <span>Test Primary Readability</span>
                </button>
              )}

              <button
                type="button"
                onClick={async () => {
                  const resp = await apiFetch('/api/admin/backup', { token: effectiveToken });
                  const parsed = await safeParseJson(resp);
                  if (parsed.ok && parsed.data) {
                    const blob = new Blob([JSON.stringify(parsed.data, null, 2)], {
                      type: 'application/json',
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `dastaan-m-plus-backup-${new Date().toISOString().slice(0, 10)}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                    showNotice('Exported full JSON backup snapshot.');
                  } else {
                    setErrorMsg(parsed.error || 'Failed to export backup JSON.');
                  }
                }}
                className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs text-white inline-flex items-center gap-2 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Export Backup JSON</span>
              </button>

              <label className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs text-white inline-flex items-center gap-2 cursor-pointer">
                <Upload className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Import Backup JSON</span>
                <input
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const text = await file.text();
                      const parsedBody = JSON.parse(text);
                      const resp = await apiFetch('/api/admin/restore', {
                        method: 'POST',
                        token: effectiveToken,
                        body: JSON.stringify(parsedBody),
                      });
                      const parsedResp = await safeParseJson(resp);
                      if (parsedResp.ok) {
                        showNotice('Backup snapshot imported safely (pre-restore checkpoint saved).');
                        await loadStatus();
                        await onRestored();
                      } else {
                        setErrorMsg(parsedResp.error || 'Invalid backup JSON structure.');
                      }
                    } catch {
                      setErrorMsg('Failed to parse backup file.');
                    }
                  }}
                />
              </label>
            </div>

            {/* Internal Recovery Checkpoints */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#C0C7C4] uppercase tracking-wider">
                  Internal Checkpoints ({internalBackups.length})
                </p>

                {internalBackups.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedDeleteIds.length === internalBackups.length) {
                          setSelectedDeleteIds([]);
                        } else {
                          setSelectedDeleteIds(internalBackups.map((d) => d.id));
                        }
                      }}
                      className="min-h-[30px] px-3 rounded-lg bg-[#060D1A] border border-white/15 text-[11px] text-[#C0C7C4] hover:text-white cursor-pointer"
                    >
                      {selectedDeleteIds.length === internalBackups.length
                        ? 'Clear Selection'
                        : `Select All (${internalBackups.length})`}
                    </button>

                    {selectedDeleteIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const targets = internalBackups.filter((rp) =>
                            selectedDeleteIds.includes(rp.id)
                          );
                          if (targets.length > 0) setConfirmDeleteTargets(targets);
                        }}
                        className="min-h-[30px] px-3 rounded-lg bg-red-500/15 border border-red-500/45 text-[11px] font-semibold text-red-200 hover:bg-red-500/25 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete Selected ({selectedDeleteIds.length})</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {internalBackups.length === 0 ? (
                <p className="text-xs text-[#C0C7C4] py-4">
                  No internal checkpoints recorded yet. Automatic safety files are created before
                  deletions, restores, or sync rollbacks.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                  {internalBackups.map((rp) => {
                    const isChecked = selectedDeleteIds.includes(rp.id);
                    return (
                      <div
                        key={rp.id}
                        className="p-3 rounded-xl bg-[#060D1A] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            aria-label={`Select internal backup ${rp.fileName}`}
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedDeleteIds((prev) =>
                                  prev.includes(rp.id) ? prev : [...prev, rp.id]
                                );
                              } else {
                                setSelectedDeleteIds((prev) => prev.filter((id) => id !== rp.id));
                              }
                            }}
                            className="mt-1 h-4 w-4 accent-[#0EA5E9] rounded cursor-pointer shrink-0"
                          />
                          <div className="min-w-0 space-y-0.5">
                            <p className="font-semibold text-white truncate">{rp.fileName}</p>
                            <p className="text-[11px] text-[#C0C7C4] font-mono truncate">
                              {formatTimestamp(rp.createdAt)} · {rp.counts.content} titles ·{' '}
                              {rp.counts.episodes} eps · {formatBytes(rp.sizeBytes)}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={Boolean(testingRestoreId)}
                            onClick={() => handleTestRestore(rp.id)}
                            className="dm-row-btn min-h-[32px] px-2.5 rounded-lg text-[11px] font-semibold text-[#C0C7C4] hover:text-white cursor-pointer disabled:opacity-40"
                          >
                            {testingRestoreId === rp.id ? 'Testing...' : 'Test'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmInternalRestore(rp)}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/45 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restore</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTargets([rp])}
                            className="min-h-[32px] px-2.5 rounded-lg bg-red-500/10 border border-red-500/35 text-[11px] font-semibold text-red-300 hover:bg-red-500/20 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Internal Restore Confirmation Modal */}
      {confirmInternalRestore && (
        <div className="fixed inset-0 z-[60] bg-[#060D1A]/90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-md w-full rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-[#38BDF8]" />
                <span>Restore Internal Checkpoint</span>
              </h3>
              <button
                type="button"
                onClick={() => !restoringInternalBusy && setConfirmInternalRestore(null)}
                className="p-1.5 rounded-full text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#C0C7C4] leading-relaxed">
              Restore catalog &amp; user store from{' '}
              <strong className="text-white">{confirmInternalRestore.fileName}</strong> (
              {confirmInternalRestore.counts.content} titles,{' '}
              {confirmInternalRestore.counts.episodes} episodes)?
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={restoringInternalBusy}
                onClick={() => setConfirmInternalRestore(null)}
                className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringInternalBusy}
                onClick={handleConfirmInternalRestore}
                className="dm-pill-cta min-h-[38px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {restoringInternalBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{restoringInternalBusy ? 'Restoring...' : 'Confirm Restore'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Internal Checkpoints Confirmation Modal */}
      {confirmDeleteTargets && confirmDeleteTargets.length > 0 && (
        <div className="fixed inset-0 z-[60] bg-[#060D1A]/90 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-md w-full rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-red-400" />
                <span>
                  Confirm Delete{' '}
                  {confirmDeleteTargets.length === 1
                    ? 'Internal Backup'
                    : `${confirmDeleteTargets.length} Internal Backups`}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => !deletingBusy && setConfirmDeleteTargets(null)}
                className="p-1.5 rounded-full text-[#C0C7C4] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[#C0C7C4] leading-relaxed">
              This will delete only older internal checkpoint files. Your live database, media
              files, and <strong className="text-white">LATEST BACKUP</strong>{' '}
              remain 100% protected.
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setConfirmDeleteTargets(null)}
                className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={handleConfirmDeleteInternal}
                className="min-h-[38px] px-5 rounded-full bg-red-600 hover:bg-red-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {deletingBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{deletingBusy ? 'Deleting...' : 'Delete Permanently'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
