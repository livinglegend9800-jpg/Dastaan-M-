import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';
import { format24hTo12h, formatDurationExact } from '../utils/timeFormat';

export interface SearchProviderUI {
  id: string;
  name: string;
  category: string;
  configured: boolean;
  status: 'connected' | 'needs_credentials' | 'error';
  envVarsRequired: string[];
  reliabilityTier: number;
  notes: string;
}

export interface DiscoveredDramaUI {
  id: string;
  officialTitle: string;
  broadcaster: string;
  matchedCatalogId: string | null;
  matchedCatalogTitle: string | null;
  isDuplicateOfCatalog: boolean;
  status: string;
  verificationStatus: string;
  confidenceScore: number;
  broadcastDays: string[];
  originalTvBroadcastTime: string | null;
  officialOnlineUploadTime: string | null;
  expectedAvailabilityTime: string | null;
  expectedLaunchDate: string | null;
  latestKnownEpisode: number | null;
  expectedNextEpisode: number | null;
  officialSourceUrl: string | null;
  providersMatched: string[];
  conflicts: string[];
  appliedToCatalog: boolean;
  lastVerifiedAt: string;
}

export interface DiscoveryRunUI {
  runId: string;
  mode: string;
  startedAt: string;
  completedAt: string;
  channelsSearched: string[];
  providersSucceeded: string[];
  providersFailed: Array<{ provider: string; channel: string; error: string }>;
  totalDiscovered: number;
  verifiedOnAir: number;
  offAir: number;
  upcoming: number;
  pendingVerification: number;
  duplicatesMatched: number;
  incomplete: boolean;
  limitations: string[];
}

export interface WorkerTaskUI {
  taskId: string;
  type: string;
  assignedWorker: string;
  fromWorker: string;
  state: string;
  progress: number;
  stage: string;
  retryCount: number;
  error?: string | null;
  result?: Record<string, unknown> | null;
  payload: Record<string, unknown>;
  updatedAt: string;
}

export interface SystemEventUI {
  eventId: string;
  type: string;
  sourceWorker: string;
  targetWorkers: string[];
  summary: string;
  createdAt: string;
}

export const AiDiscoveryPanel: React.FC<{
  effectiveToken: string;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
  onRefreshParent: () => void;
}> = ({ effectiveToken, showNotice, setErrorMsg, onRefreshParent }) => {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<DiscoveredDramaUI[]>([]);
  const [runs, setRuns] = useState<DiscoveryRunUI[]>([]);
  const [providers, setProviders] = useState<SearchProviderUI[]>([]);
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState(360);
  const [searchQ, setSearchQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');

  const loadDiscovery = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/ai/discovery', {
        token: effectiveToken,
        skipCache: true,
        timeoutMs: 15000,
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        items?: DiscoveredDramaUI[];
        runs?: DiscoveryRunUI[];
        providers?: SearchProviderUI[];
        config?: { continuousMonitoringEnabled?: boolean; intervalMinutes?: number };
      }>(resp);
      if (parsed.ok && parsed.data?.ok) {
        setItems(parsed.data.items || []);
        setRuns(parsed.data.runs || []);
        setProviders(parsed.data.providers || []);
        setAutoEnabled(Boolean(parsed.data.config?.continuousMonitoringEnabled));
        setIntervalMin(Number(parsed.data.config?.intervalMinutes || 360));
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken]);

  useEffect(() => {
    void loadDiscovery();
  }, [loadDiscovery]);

  const handleRunDiscovery = async (mode: 'full_on_air' | 'upcoming') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/ai/discovery/run', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ mode }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; job?: { jobId: string }; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.job) {
        setErrorMsg(parsed.error || parsed.data?.error || 'Could not start discovery job.');
        return;
      }
      showNotice(`Started durable discovery job ${parsed.data.job.jobId} across all configured channels.`);
      onRefreshParent();
      setTimeout(() => void loadDiscovery(), 4000);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = async (nextEnabled: boolean, nextInterval: number) => {
    setBusy(true);
    try {
      const resp = await apiFetch('/api/admin/ai/discovery/config', {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({
          continuousMonitoringEnabled: nextEnabled,
          intervalMinutes: nextInterval,
        }),
      });
      if (resp.ok) {
        setAutoEnabled(nextEnabled);
        setIntervalMin(nextInterval);
        showNotice(`Continuous discovery ${nextEnabled ? 'enabled' : 'paused'} (${nextInterval}m interval).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePromote = async (id: string, title: string, targetStatus: 'ON-AIR' | 'UPCOMING' | 'OFF-AIR') => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/discovery/items/${encodeURIComponent(id)}/promote`, {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ targetStatus }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string; channelTask?: { taskId: string } }>(resp);
      if (!parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || `Could not apply status for ${title}.`);
        return;
      }
      showNotice(
        `${title} set to ${targetStatus}${parsed.data.channelTask ? ` · Channel task ${parsed.data.channelTask.taskId} created.` : '.'}`
      );
      await loadDiscovery();
      onRefreshParent();
    } finally {
      setBusy(false);
    }
  };

  const channels = useMemo(
    () => Array.from(new Set(items.map((i) => i.broadcaster).filter(Boolean))).sort(),
    [items]
  );

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return items.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (channelFilter !== 'all' && d.broadcaster !== channelFilter) return false;
      if (!q) return true;
      return (
        d.officialTitle.toLowerCase().includes(q) ||
        d.broadcaster.toLowerCase().includes(q)
      );
    });
  }, [items, searchQ, statusFilter, channelFilter]);

  const latestRun = runs[0] || null;

  return (
    <div className="space-y-4">
      <div className="dm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Search className="h-4 w-4 text-[#19BDF2]" />
            <span>Multi-Provider Drama Research &amp; Discovery</span>
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Queries all configured broadcasters (Geo, ARY, HUM, Green &amp; more) across available engines with zero 5-result limit.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadDiscovery()}
            className="dm-row-btn min-h-[34px] px-3 rounded-full text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRunDiscovery('upcoming')}
            className="min-h-[34px] px-3.5 rounded-full bg-amber-500/15 border border-amber-400/45 text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Discover Upcoming</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRunDiscovery('full_on_air')}
            className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Run Full On-Air Discovery</span>
          </button>
        </div>
      </div>

      {/* Provider Connectivity Grid */}
      <div className="dm-card rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-white">
            Search &amp; Verification Providers ({providers.filter((p) => p.status === 'connected').length}/{providers.length} Connected)
          </h3>
          <div className="flex items-center gap-2 text-[11px] text-slate-300">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={autoEnabled}
                onChange={(e) => void handleSaveConfig(e.target.checked, intervalMin)}
              />
              <span>Continuous Monitoring</span>
            </label>
            <select
              value={intervalMin}
              onChange={(e) => void handleSaveConfig(autoEnabled, Number(e.target.value))}
              className="dm-input h-7 px-2 rounded-lg text-[11px]"
            >
              <option value={60}>Every 1h</option>
              <option value={180}>Every 3h</option>
              <option value={360}>Every 6h</option>
              <option value={720}>Every 12h</option>
              <option value={1440}>Daily</option>
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {providers.map((p) => (
            <div key={p.id} className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white truncate">{p.name}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    p.status === 'connected'
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/35'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-400/35'
                  }`}
                >
                  {p.status === 'connected' ? 'CONNECTED' : 'NEEDS KEY'}
                </span>
              </div>
              <p className="text-[10px] text-slate-400 line-clamp-2">{p.notes}</p>
              {p.status !== 'connected' && p.envVarsRequired.length > 0 && (
                <p className="text-[10px] font-mono text-amber-200/80">
                  Missing: {p.envVarsRequired.join(', ')}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Latest Discovery Report */}
      {latestRun && (
        <div className="dm-card rounded-2xl p-4 space-y-2 border border-[#19BDF2]/30 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-white">
              Latest Discovery Run ({latestRun.runId} · {latestRun.mode})
            </span>
            <span className="text-[11px] font-mono text-[#7DD3FC]">
              {latestRun.channelsSearched.length} channels · {latestRun.providersSucceeded.length} provider(s) OK
              {latestRun.incomplete ? ` · ${latestRun.providersFailed.length} partial error(s)` : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
            <div className="rounded-lg bg-[#071426] p-2">Total: <strong className="text-white">{latestRun.totalDiscovered}</strong></div>
            <div className="rounded-lg bg-[#071426] p-2">ON-AIR: <strong className="text-emerald-400">{latestRun.verifiedOnAir}</strong></div>
            <div className="rounded-lg bg-[#071426] p-2">UPCOMING: <strong className="text-amber-400">{latestRun.upcoming}</strong></div>
            <div className="rounded-lg bg-[#071426] p-2">Pending: <strong className="text-slate-300">{latestRun.pendingVerification}</strong></div>
            <div className="rounded-lg bg-[#071426] p-2">Duplicates: <strong className="text-[#7DD3FC]">{latestRun.duplicatesMatched}</strong></div>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-wrap gap-2">
        <input
          value={searchQ}
          onChange={(e) => setSearchQ(e.target.value)}
          placeholder="Filter discovered dramas..."
          className="dm-input h-9 flex-1 min-w-[200px] px-3 rounded-xl text-xs"
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="dm-input h-9 px-3 rounded-xl text-xs"
        >
          <option value="all">All Statuses</option>
          <option value="ON-AIR">ON-AIR</option>
          <option value="UPCOMING">UPCOMING</option>
          <option value="OFF-AIR">OFF-AIR</option>
          <option value="PENDING VERIFICATION">PENDING VERIFICATION</option>
        </select>
        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          className="dm-input h-9 px-3 rounded-xl text-xs"
        >
          <option value="all">All Channels</option>
          {channels.map((ch) => (
            <option key={ch} value={ch}>{ch}</option>
          ))}
        </select>
      </div>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="dm-card rounded-2xl p-6 text-xs text-slate-400">
          No discovered dramas match this view. Click <strong>Run Full On-Air Discovery</strong> to scan all configured broadcasters.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 max-h-[560px] overflow-y-auto pr-1">
          {filtered.map((d) => (
            <div key={d.id} className="dm-card rounded-2xl p-3.5 space-y-2 border border-white/10">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">{d.officialTitle}</div>
                  <div className="text-[11px] text-slate-400">
                    {d.broadcaster} · {d.verificationStatus} ({d.confidenceScore}%)
                    {d.isDuplicateOfCatalog ? ' · In Catalog' : ' · New Discovery'}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                    d.status === 'ON-AIR'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                      : d.status === 'UPCOMING'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                        : 'bg-white/5 text-slate-300 border border-white/15'
                  }`}
                >
                  {d.status}
                </span>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-300 font-mono">
                <span>TV: {format24hTo12h(d.originalTvBroadcastTime)}</span>
                <span>Online: {format24hTo12h(d.officialOnlineUploadTime)}</span>
                {d.expectedLaunchDate && <span>Launch: {d.expectedLaunchDate}</span>}
                {d.latestKnownEpisode && <span>Ep: {d.latestKnownEpisode}</span>}
              </div>
              {d.conflicts.length > 0 && (
                <div className="rounded-lg bg-rose-950/40 border border-rose-400/35 px-2 py-1 text-[10px] text-rose-200">
                  {d.conflicts.join(' · ')}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2 text-[10px] text-slate-400">
                  <span>{d.providersMatched.join(', ') || 'internal_catalog'}</span>
                  {d.officialSourceUrl && (
                    <a
                      href={d.officialSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#19BDF2] inline-flex items-center gap-0.5 hover:underline"
                    >
                      <span>Source</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
                {d.matchedCatalogId && (
                  <div className="flex gap-1.5">
                    {d.status !== 'ON-AIR' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePromote(d.id, d.officialTitle, 'ON-AIR')}
                        className="h-7 px-2.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold cursor-pointer"
                      >
                        Promote → ON-AIR
                      </button>
                    )}
                    {d.status !== 'OFF-AIR' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handlePromote(d.id, d.officialTitle, 'OFF-AIR')}
                        className="h-7 px-2.5 rounded-full bg-white/5 border border-white/15 text-slate-300 text-[10px] cursor-pointer"
                      >
                        Mark OFF-AIR
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

interface OffAirPlanPayload {
  ok: boolean;
  startDate: string;
  windowLabel: string;
  windowTotalSeconds: number;
  scheduledSeconds: number;
  remainingSeconds: number;
  selectedDramasCount: number;
  rows: Array<{
    scheduleEntryId: string;
    date: string;
    dramaTitle: string;
    episodeNumber: number;
    startTime12: string;
    endTime12: string;
    runtimeLabel: string;
    runtimeStatus: 'actual' | 'estimated_not_verified';
  }>;
  poolAudit: Array<{
    approvedTitle: string;
    matchedId: string | null;
    matchedTitle: string | null;
    channel: string | null;
    totalEpisodes: number;
    withExactRuntime: number;
    nextEpisodeCursor: number;
    selectedForNight: boolean;
    skipReason?: string;
  }>;
  warnings: string[];
}

export const AiOffAirSchedulePanel: React.FC<{
  effectiveToken: string;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}> = ({ effectiveToken, showNotice, setErrorMsg }) => {
  const [date, setDate] = useState(() => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10));
  const [previewEstMin, setPreviewEstMin] = useState('');
  const [plan, setPlan] = useState<OffAirPlanPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  const loadPreview = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ date });
      const est = Number(previewEstMin);
      if (Number.isFinite(est) && est > 0) qs.set('estimatedFallbackMinutes', String(est));
      const resp = await apiFetch(`/api/admin/ai/off-air-schedule/preview?${qs.toString()}`, {
        token: effectiveToken,
        skipCache: true,
      });
      const parsed = await safeParseJson<OffAirPlanPayload>(resp);
      if (parsed.ok && parsed.data?.ok) {
        setPlan(parsed.data);
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, date, previewEstMin]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const handleApply = async () => {
    setApplying(true);
    setErrorMsg(null);
    try {
      const est = Number(previewEstMin);
      const resp = await apiFetch('/api/admin/ai/off-air-schedule/apply', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          date,
          ...(Number.isFinite(est) && est > 0 ? { estimatedFallbackMinutes: est } : {}),
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; addedCount?: number; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Could not apply Off-Air schedule.');
        return;
      }
      showNotice(`Applied ${parsed.data.addedCount || 0} Off-Air episode row(s) and updated next-day cursors.`);
      await loadPreview();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="dm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Calendar className="h-4 w-4 text-[#19BDF2]" />
            <span>Approved 10-Drama Off-Air Scheduler (8:00 PM – 7:00 AM PKT)</span>
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Uses ONLY the 10 approved dramas, 2 consecutive episodes each, exact AM/PM midnight-crossing math, and persistent next-day continuation.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="dm-input h-9 px-3 rounded-xl text-xs"
          />
          <input
            type="number"
            min={0}
            max={120}
            value={previewEstMin}
            onChange={(e) => setPreviewEstMin(e.target.value)}
            placeholder="Opt-in est min (blank = real only)"
            className="dm-input h-9 w-52 px-3 rounded-xl text-xs"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadPreview()}
            className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Preview</span>
          </button>
          <button
            type="button"
            disabled={applying || !plan || plan.rows.length === 0}
            onClick={() => void handleApply()}
            className="dm-pill-cta min-h-[36px] px-4 rounded-full text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
          >
            {applying ? 'Applying...' : 'Apply to LIVE Schedule'}
          </button>
        </div>
      </div>

      {plan && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="dm-card rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400">Selected Pairs</div>
              <div className="text-xl font-bold text-white mt-0.5">{plan.selectedDramasCount} / 10</div>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400">Episode Rows</div>
              <div className="text-xl font-bold text-[#19BDF2] mt-0.5">{plan.rows.length}</div>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400">Scheduled Time</div>
              <div className="text-xl font-bold text-emerald-400 mt-0.5">{formatDurationExact(plan.scheduledSeconds)}</div>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <div className="text-[11px] text-slate-400">Remaining Window</div>
              <div className="text-xl font-bold text-amber-400 mt-0.5">{formatDurationExact(plan.remainingSeconds)}</div>
            </div>
          </div>

          {plan.warnings.length > 0 && (
            <div className="rounded-2xl bg-amber-950/35 border border-amber-400/35 p-3.5 space-y-1 text-xs text-amber-200">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Honest Runtime &amp; Catalog Audit ({plan.warnings.length})</span>
              </div>
              <ul className="list-disc list-inside text-[11px] space-y-0.5 text-amber-100/85">
                {plan.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}

          <div className="dm-card rounded-2xl p-4 space-y-2">
            <h3 className="text-xs font-semibold text-white">Approved 10-Drama Pool Audit</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {plan.poolAudit.map((p) => (
                <div key={p.approvedTitle} className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 text-[11px] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">
                      {p.approvedTitle}
                      {p.matchedTitle && p.matchedTitle !== p.approvedTitle ? ` (${p.matchedTitle})` : ''}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                        p.selectedForNight
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-white/5 text-slate-400'
                      }`}
                    >
                      {p.selectedForNight ? 'SELECTED' : 'SKIPPED'}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    {p.matchedId
                      ? `${p.channel || 'Unknown'} · ${p.totalEpisodes} eps · ${p.withExactRuntime} exact dur · Next Ep ${p.nextEpisodeCursor}`
                      : 'Missing in catalog'}
                  </div>
                  {p.skipReason && <div className="text-[10px] text-amber-300">{p.skipReason}</div>}
                </div>
              ))}
            </div>
          </div>

          {plan.rows.length > 0 && (
            <div className="dm-card rounded-2xl p-4 space-y-2">
              <h3 className="text-xs font-semibold text-white">Generated Episode-by-Episode Timeline (PKT AM/PM)</h3>
              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
                {plan.rows.map((r) => (
                  <div
                    key={r.scheduleEntryId}
                    className="rounded-xl bg-[#071426]/80 border border-white/10 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-[#19BDF2] font-bold">
                        {r.date} · {r.startTime12} – {r.endTime12}
                      </span>
                      <span className="text-white font-semibold">
                        {r.dramaTitle} — Ep {r.episodeNumber}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400">
                      {r.runtimeLabel} ({r.runtimeStatus === 'actual' ? 'actual' : 'preview estimate'})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export const AiTasksEventBusPanel: React.FC<{
  effectiveToken: string;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
  onRefreshParent: () => void;
}> = ({ effectiveToken, showNotice, setErrorMsg, onRefreshParent }) => {
  const [tasks, setTasks] = useState<WorkerTaskUI[]>([]);
  const [events, setEvents] = useState<SystemEventUI[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    if (!effectiveToken) return;
    const resp = await apiFetch('/api/admin/ai/tasks', { token: effectiveToken, skipCache: true });
    const parsed = await safeParseJson<{ ok?: boolean; tasks?: WorkerTaskUI[]; events?: SystemEventUI[] }>(resp);
    if (parsed.ok && parsed.data?.ok) {
      setTasks(parsed.data.tasks || []);
      setEvents(parsed.data.events || []);
    }
  }, [effectiveToken]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  const handleTaskAction = async (taskId: string, action: 'execute_channel' | 'retry' | 'cancel') => {
    setBusyId(taskId);
    setErrorMsg(null);
    try {
      const path =
        action === 'execute_channel'
          ? `/api/admin/ai/channel-tasks/${encodeURIComponent(taskId)}/execute`
          : `/api/admin/ai/tasks/${encodeURIComponent(taskId)}/${action}`;
      const resp = await apiFetch(path, { method: 'POST', token: effectiveToken });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string; task?: WorkerTaskUI }>(resp);
      if (!parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Task action failed.');
        return;
      }
      showNotice(`Task ${taskId}: ${parsed.data.task?.stage || action}`);
      await loadTasks();
      onRefreshParent();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="dm-card rounded-2xl p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-white">Persistent Worker Task Queue ({tasks.length})</h3>
          <button
            type="button"
            onClick={() => void loadTasks()}
            className="text-[11px] text-[#19BDF2] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {tasks.length === 0 ? (
            <p className="text-xs text-slate-400">No inter-worker handoff tasks queued yet.</p>
          ) : (
            tasks.map((t) => (
              <div key={t.taskId} className="rounded-xl bg-[#071426]/80 border border-white/10 p-3 space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#7DD3FC]">{t.taskId}</span>
                  <span className="text-[10px] uppercase font-semibold text-slate-300">{t.state}</span>
                </div>
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <span>{t.fromWorker}</span>
                  <ArrowRight className="h-2.5 w-2.5" />
                  <span className="text-white">{t.assignedWorker}</span>
                </div>
                <p className="text-slate-300">{t.stage}</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {t.type === 'channel_availability_check' && t.state !== 'completed' && t.state !== 'cancelled' && (
                    <button
                      type="button"
                      disabled={busyId === t.taskId}
                      onClick={() => void handleTaskAction(t.taskId, 'execute_channel')}
                      className="h-6 px-2.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      {busyId === t.taskId ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Play className="h-2.5 w-2.5" />}
                      <span>Run Check</span>
                    </button>
                  )}
                  {(t.state === 'failed' || t.state === 'completed') && (
                    <button
                      type="button"
                      disabled={busyId === t.taskId}
                      onClick={() => void handleTaskAction(t.taskId, 'retry')}
                      className="h-6 px-2.5 rounded-full bg-white/5 border border-white/15 text-slate-200 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="h-2.5 w-2.5" /> Retry
                    </button>
                  )}
                  {t.state === 'queued' && (
                    <button
                      type="button"
                      disabled={busyId === t.taskId}
                      onClick={() => void handleTaskAction(t.taskId, 'cancel')}
                      className="h-6 px-2.5 rounded-full bg-rose-500/15 border border-rose-400/35 text-rose-200 text-[10px] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="h-2.5 w-2.5" /> Cancel
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="dm-card rounded-2xl p-4 space-y-2.5">
        <h3 className="text-xs font-semibold text-white">Event-Driven Coordination Log ({events.length})</h3>
        <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
          {events.length === 0 ? (
            <p className="text-xs text-slate-400">No backend orchestration events emitted yet.</p>
          ) : (
            events.map((ev) => (
              <div key={ev.eventId} className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-[#19BDF2]">{ev.type}</span>
                  <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                    <Clock className="h-2.5 w-2.5" />
                    {ev.createdAt.slice(11, 19)}
                  </span>
                </div>
                <p className="text-slate-300">{ev.summary}</p>
                <div className="text-[10px] text-slate-500">
                  {ev.sourceWorker} → {ev.targetWorkers.join(', ')}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
