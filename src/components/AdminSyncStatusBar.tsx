import {
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

interface SyncStatusResponse {
  ok: boolean;
  environment: 'production' | 'preview' | 'local';
  serviceName: string | null;
  projectId: string;
  databaseId: string;
  revision: number;
  schemaVersion: number;
  catalogVersion: number;
  lastModifiedAt: string | null;
  lastModifiedOrigin: string;
  counts: {
    content: number;
    dramas: number;
    movies: number;
    osts: number;
    episodes: number;
    promos: number;
    channels: number;
    banners: number;
    users: number;
  };
  rateLimitSummary?: {
    total429s: number;
    windowMinutes: number;
  };
  syncArchitectureNote?: string;
}

interface SpecialistWorkerUI {
  id: string;
  name: string;
  role: string;
  status: 'idle' | 'running' | 'completed' | 'error';
  lastRunAt: string | null;
  lastResultSummary: string | null;
}

interface ProposalUI {
  id: string;
  title: string;
  category: string;
  finding: string;
  proposedAction: string;
  riskLevel: 'low' | 'medium' | 'high';
  status: 'proposed' | 'approved' | 'dismissed';
}

interface DurableJobUI {
  jobId: string;
  label: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'interrupted';
  progress: number;
  checkpoint?: string;
  resultSummary?: string;
  updatedAt: string;
}

interface WorkersResponse {
  ok: boolean;
  workers: SpecialistWorkerUI[];
  proposals: ProposalUI[];
  jobs: DurableJobUI[];
  isolatedLiveClientErrors: Array<{ timestamp: string; episodeId: string; reason: string }>;
  oldDramaPriorityPool: string[];
}

export function AdminSyncStatusBar({ adminToken }: { adminToken?: string | null }) {
  const [status, setStatus] = useState<SyncStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [aiOpen, setAiOpen] = useState(false);
  const [workersData, setWorkersData] = useState<WorkersResponse | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [cmdInput, setCmdInput] = useState('');
  const [cmdReply, setCmdReply] = useState<string | null>(null);

  const loadStatus = useCallback(async (skipCache = false) => {
    setLoading(true);
    setNotice(null);
    try {
      const resp = await apiFetch('/api/sync/status', { skipCache });
      const parsed = await safeParseJson<SyncStatusResponse>(resp);
      if (parsed.ok && parsed.data?.ok) {
        setStatus(parsed.data);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadWorkers = useCallback(async () => {
    if (!adminToken) return;
    const resp = await apiFetch('/api/admin/ai/workers', { token: adminToken, skipCache: true });
    const parsed = await safeParseJson<WorkersResponse>(resp);
    if (parsed.ok && parsed.data?.ok) {
      setWorkersData(parsed.data);
    }
  }, [adminToken]);

  useEffect(() => {
    void loadStatus(false);
  }, [loadStatus]);

  useEffect(() => {
    if (aiOpen && adminToken) {
      void loadWorkers();
    }
  }, [aiOpen, adminToken, loadWorkers]);

  const handleExportSnapshot = async () => {
    if (!adminToken || exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const resp = await apiFetch('/api/admin/sync/export-snapshot', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ includeFull: true }),
      });
      if (!resp.ok) {
        const parsed = await safeParseJson<{ error?: string }>(resp);
        setNotice(parsed.error || 'Snapshot export failed.');
        return;
      }
      const text = await resp.text();
      const rev = status?.revision ?? 0;
      const envLabel = status?.environment ?? 'local';
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `dastaan-snapshot-${envLabel}-rev${rev}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Exported rev ${rev} snapshot (${Math.round(blob.size / 1024)} KB).`);
    } catch {
      setNotice('Could not export snapshot.');
    } finally {
      setExporting(false);
    }
  };

  const handleRunFullAudit = async () => {
    if (!adminToken || aiBusy) return;
    setAiBusy(true);
    setCmdReply(null);
    try {
      const resp = await apiFetch('/api/admin/ai/workers/run-all', {
        method: 'POST',
        token: adminToken,
      });
      const parsed = await safeParseJson<{ ok?: boolean; job?: DurableJobUI; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.job) {
        setCmdReply(parsed.error || 'Could not start full AI audit job.');
        return;
      }
      setCmdReply(`Started durable job ${parsed.data.job.jobId} — auditing all 11 workers...`);
      setTimeout(() => void loadWorkers(), 1200);
      setTimeout(() => void loadWorkers(), 3200);
    } catch {
      setCmdReply('Network error launching AI audit.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleProposalDecision = async (id: string, decision: 'approved' | 'dismissed') => {
    if (!adminToken || aiBusy) return;
    setAiBusy(true);
    try {
      const resp = await apiFetch(`/api/admin/ai/proposals/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ decision }),
      });
      if (resp.ok) {
        setNotice(`Proposal marked ${decision}.`);
        await loadWorkers();
      }
    } finally {
      setAiBusy(false);
    }
  };

  const handleSendCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !cmdInput.trim() || aiBusy) return;
    setAiBusy(true);
    setCmdReply(null);
    try {
      const resp = await apiFetch('/api/admin/ai/command', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ message: cmdInput.trim() }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; reply?: string; error?: string }>(resp);
      if (parsed.ok && parsed.data?.reply) {
        setCmdReply(parsed.data.reply);
        setCmdInput('');
        await loadWorkers();
      } else {
        setCmdReply(parsed.error || 'Command failed.');
      }
    } catch {
      setCmdReply('Network error sending command.');
    } finally {
      setAiBusy(false);
    }
  };

  if (!status && loading) {
    return (
      <div className="dm-card rounded-2xl px-5 py-3.5 flex items-center gap-2.5 text-xs text-slate-300">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0EA5E9]" />
        <span>Checking authoritative backend sync status...</span>
      </div>
    );
  }

  if (!status) return null;

  const envLabel =
    status.environment === 'production'
      ? 'PRODUCTION'
      : status.environment === 'preview'
        ? 'PREVIEW'
        : 'LOCAL';

  return (
    <div className="dm-card rounded-2xl p-4 sm:p-5 space-y-3 border border-white/10">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div className="h-9 w-9 shrink-0 rounded-xl bg-[#0EA5E9]/15 border border-[#0EA5E9]/30 flex items-center justify-center">
            <Database className="h-4 w-4 text-[#38BDF8]" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-semibold text-white">
              <span>Authoritative Backend · {envLabel}</span>
              <span className="text-[#38BDF8] font-mono">rev {status.revision}</span>
              <span className="text-slate-400 font-normal">v{status.schemaVersion}</span>
              {status.rateLimitSummary && status.rateLimitSummary.total429s === 0 && (
                <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  0 rate limits ({status.rateLimitSummary.windowMinutes}m)
                </span>
              )}
              {status.rateLimitSummary && status.rateLimitSummary.total429s > 0 && (
                <span className="text-amber-400 font-medium">
                  {status.rateLimitSummary.total429s} HTTP 429 ({status.rateLimitSummary.windowMinutes}m)
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 break-all">
              Project: <span className="text-slate-200">{status.projectId || 'local'}</span>
              {' · '}DB: <span className="text-slate-200">{status.databaseId || 'local'}</span>
              {' · '}Catalog:{' '}
              <span className="text-slate-200">
                {status.counts.dramas} dramas, {status.counts.movies} movies, {status.counts.osts} OSTs,{' '}
                {status.counts.episodes.toLocaleString()} episodes
              </span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {adminToken && (
            <button
              type="button"
              onClick={() => setAiOpen((o) => !o)}
              className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-medium text-[#19BDF2] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Bot className="h-3.5 w-3.5" />
              <span>AI Command Center</span>
              {aiOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadStatus(true)}
            disabled={loading}
            className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-medium text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {adminToken && (
            <button
              type="button"
              onClick={() => void handleExportSnapshot()}
              disabled={exporting}
              className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-medium text-[#38BDF8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>Export Snapshot</span>
            </button>
          )}
        </div>
      </div>

      {status.syncArchitectureNote && (
        <p className="text-[11px] text-slate-400 leading-relaxed">
          {status.syncArchitectureNote}
          {status.lastModifiedAt
            ? ` Last write: ${new Date(status.lastModifiedAt).toLocaleString()} (${status.lastModifiedOrigin}).`
            : ''}
        </p>
      )}
      {notice && <p className="text-[11px] text-[#38BDF8]">{notice}</p>}

      {aiOpen && adminToken && (
        <div className="pt-3 border-t border-white/10 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#19BDF2]" />
              <span>11 Specialist Workers · Durable Jobs · Owner-Approved Proposals</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadWorkers()}
                className="dm-row-btn min-h-[32px] px-3 rounded-full text-[11px] text-slate-200 cursor-pointer"
              >
                Reload
              </button>
              <button
                type="button"
                onClick={() => void handleRunFullAudit()}
                disabled={aiBusy}
                className="dm-pill-cta min-h-[32px] px-3.5 rounded-full text-[11px] font-semibold text-white cursor-pointer disabled:opacity-60"
              >
                {aiBusy ? 'Running...' : 'Run Full AI Audit'}
              </button>
            </div>
          </div>

          <form onSubmit={handleSendCommand} className="flex flex-col sm:flex-row gap-2">
            <input
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              placeholder="Ask in English, Urdu, or Roman Urdu (e.g. 'aaj ke on-air', 'banner sync verify', 'errors')"
              className="dm-input h-9 flex-1 px-3.5 rounded-xl text-xs"
            />
            <button
              type="submit"
              disabled={aiBusy || !cmdInput.trim()}
              className="dm-row-btn h-9 px-4 rounded-xl text-xs font-medium text-[#19BDF2] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Run Command</span>
            </button>
          </form>

          {cmdReply && (
            <div className="rounded-xl bg-[#0EA5E9]/10 border border-[#0EA5E9]/35 px-3.5 py-2.5 text-xs text-sky-100 leading-relaxed">
              {cmdReply}
            </div>
          )}

          {workersData && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {workersData.workers.map((w) => {
                  const statusColor =
                    w.status === 'completed'
                      ? 'text-emerald-400'
                      : w.status === 'running'
                        ? 'text-[#38BDF8]'
                        : w.status === 'error'
                          ? 'text-rose-400'
                          : 'text-slate-400';
                  return (
                    <div
                      key={w.id}
                      className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                        <span className="text-white truncate">{w.name}</span>
                        <span className={`uppercase tracking-wider text-[10px] ${statusColor}`}>
                          {w.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug line-clamp-2">
                        {w.lastResultSummary || `${w.role} — ready for live audit.`}
                      </p>
                    </div>
                  );
                })}
              </div>

              {workersData.proposals.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-slate-300">
                    Continuous Improvement Proposals (Requires Owner Approval)
                  </p>
                  <div className="space-y-1.5">
                    {workersData.proposals.slice(0, 6).map((p) => (
                      <div
                        key={p.id}
                        className="rounded-xl bg-[#071426]/80 border border-white/10 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-xs font-medium text-white">
                            {p.title}{' '}
                            <span className="text-[10px] text-slate-400">
                              ({p.status} · {p.riskLevel} risk)
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-400 leading-snug">{p.finding}</p>
                        </div>
                        {p.status === 'proposed' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleProposalDecision(p.id, 'approved')}
                              className="min-h-[28px] px-2.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="h-3 w-3" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleProposalDecision(p.id, 'dismissed')}
                              className="min-h-[28px] px-2.5 rounded-full bg-white/5 border border-white/15 text-slate-300 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <X className="h-3 w-3" />
                              <span>Dismiss</span>
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                <span>
                  Durable jobs tracked: <strong className="text-slate-200">{workersData.jobs.length}</strong>
                </span>
                <span>
                  Isolated viewer LIVE errors:{' '}
                  <strong className="text-slate-200">
                    {workersData.isolatedLiveClientErrors.length}
                  </strong>{' '}
                  (0 global skips)
                </span>
                <span>
                  Old Drama priority pool:{' '}
                  <strong className="text-slate-200">{workersData.oldDramaPriorityPool.length}</strong>
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
