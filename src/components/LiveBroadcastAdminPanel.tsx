import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Calendar,
  CheckCircle2,
  Clock,
  Film,
  History,
  ListOrdered,
  Loader2,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Satellite,
  Send,
  ShieldCheck,
  SkipForward,
  CheckSquare,
  Square,
  Trash2,
} from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import type {
  Episode,
  LiveBroadcastConfig,
  LiveBroadcastFailedEntry,
  LiveBroadcastNowResponse,
  LiveBroadcastScheduleItem,
  MediaContent,
} from '../types';
import { OFFICIAL_LOGO_URL } from './BrandLogo';
import { LiveServerSearchScheduler } from './LiveServerSearchScheduler';
import {
  calculateScheduleEndTime,
  format24hTo12h,
  formatDurationExact,
} from '../utils/timeFormat';

interface LiveBroadcastAdminPanelProps {
  effectiveToken: string;
  catalog: MediaContent[];
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string) => void;
}

interface AgentActivityEntry {
  id: string;
  timestamp: string;
  pktTime: string;
  type: string;
  status: 'ok' | 'warning' | 'error';
  summary: string;
  details?: string;
}

interface AgentAlert {
  id: string;
  timestamp: string;
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

interface LiveAgentStatusPayload {
  agentName: string;
  workerActive: boolean;
  workerEnabled: boolean;
  status: 'running' | 'monitoring' | 'processing' | 'waiting' | 'recovering' | 'error' | 'offline';
  workerStartedAt: string | null;
  lastTickAt: string | null;
  nextScheduledTickAt: string | null;
  tickIntervalSeconds: number;
  ticksCompleted: number;
  recoveriesPerformed: number;
  schedulesAutoCreated: number;
  autoAdvancesPerformed: number;
  consecutiveWorkerErrors: number;
  lastError: string | null;
  lastActionSummary: string;
  alerts: AgentAlert[];
  activityLog: AgentActivityEntry[];
  quota?: {
    model: string;
    configured: boolean;
    cooldownActive: boolean;
    cooldownSecondsRemaining: number;
    totalCalls: number;
    rateLimitHits: number;
    lastError: string | null;
  };
  autoSync?: {
    available: boolean;
    totalJobs: number;
    runningCount: number;
    latestJob: {
      jobId: string;
      status: string;
      mode: string;
      importedEpisodes: number;
      updatedAt: string;
      error?: string;
    } | null;
  };
}

interface AdminLiveBroadcastPayload {
  ok: boolean;
  config: LiveBroadcastConfig;
  now: LiveBroadcastNowResponse;
  eligibleEpisodesCount: number;
  availableChannels: string[];
  queueDetails?: Array<{
    episodeId: string;
    contentId: string;
    dramaTitle: string;
    episodeNumber: number;
    episodeTitle: string;
    channelOrStudio: string;
    playable: boolean;
  }>;
  missedEpisodes?: Array<{
    contentId: string;
    title: string;
    channel: string;
    episodeCount: number;
    missingNumbers: number[];
    firstPlayableEpisodeId?: string;
  }>;
  failedPrograms?: LiveBroadcastFailedEntry[];
  onAirDramas?: Array<{
    id: string;
    title: string;
    channelOrStudio: string;
    episodeCount: number;
    latestEpisode: { epNum: number; title: string; id: string } | null;
    lastSyncedAt?: string;
  }>;
  autoSyncStatus?: LiveAgentStatusPayload['autoSync'];
  analytics?: {
    eligiblePoolCount: number;
    queueDepth: number;
    scheduledSlotsTotal: number;
    episodesAired24h: number;
    totalHistoryRecorded: number;
    activeFailedCount: number;
    totalFailedLogged: number;
    recoveriesCount: number;
    lastRecoveryAt: string | null;
    errors24h: number;
    successes24h: number;
    healthScorePct: number;
    channelBreakdown: Record<string, number>;
  };
  agentStatus?: LiveAgentStatusPayload;
  weeklySummary?: Array<{ date: string; count: number }>;
  movieCount?: number;
}

type StudioTab = 'overview' | 'schedule' | 'queue' | 'recovery' | 'analytics';

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function agentStatusStyle(status?: string) {
  switch (status) {
    case 'running':
    case 'monitoring':
    case 'processing':
      return 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200';
    case 'waiting':
      return 'bg-sky-500/20 border-sky-400/50 text-sky-200';
    case 'recovering':
      return 'bg-amber-500/20 border-amber-400/50 text-amber-200';
    case 'error':
      return 'bg-rose-500/25 border-rose-500/60 text-rose-200';
    default:
      return 'bg-slate-600/30 border-slate-500/40 text-slate-300';
  }
}

export const LiveBroadcastAdminPanel: React.FC<LiveBroadcastAdminPanelProps> = ({
  effectiveToken,
  catalog,
  showNotice,
  setErrorMsg,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('overview');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [data, setData] = useState<AdminLiveBroadcastPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [localCatalog, setLocalCatalog] = useState<MediaContent[]>([]);

  // Add / Edit Schedule form state (Dramas & Movies)
  const [contentTypeFilter, setContentTypeFilter] = useState<'drama' | 'movie'>('drama');
  const [dramaSearch, setDramaSearch] = useState('');
  const [selectedDramaId, setSelectedDramaId] = useState('');
  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [schedDate, setSchedDate] = useState(() => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10));
  const [schedTime, setSchedTime] = useState('20:00');
  const [schedNote, setSchedNote] = useState('');
  const [scheduleDateFilter, setScheduleDateFilter] = useState<'all' | string>('all');
  const [editingSlot, setEditingSlot] = useState<LiveBroadcastScheduleItem | null>(null);
  const [bulkDeleteMode, setBulkDeleteMode] = useState(false);
  const [selectedScheduleIds, setSelectedScheduleIds] = useState<string[]>([]);
  const [bulkDeleteConfirmOpen, setBulkDeleteConfirmOpen] = useState(false);
  const [bulkDeleteFeedback, setBulkDeleteFeedback] = useState<string | null>(null);

  // Agent console state
  const [agentBusy, setAgentBusy] = useState(false);
  const [agentWorkerBusy, setAgentWorkerBusy] = useState(false);
  const [agentConfirming, setAgentConfirming] = useState(false);
  const [agentCommand, setAgentCommand] = useState('');
  const [agentResult, setAgentResult] = useState<{
    ok: boolean;
    pktNow: string;
    modelUsed: string;
    reply: string;
    reasoning: string;
    findings?: Array<{ label: string; detail: string }>;
    proposedAction?: {
      actionId: string;
      actionType: string;
      summary: string;
      requiresConfirmation: boolean;
      previewSlots?: Array<{
        date: string;
        startTime: string;
        dramaTitle: string;
        episodeNumber: number;
        episodeTitle: string;
        contentId: string;
        episodeId: string;
        type: string;
        reason: string;
        durationMinutes: number;
      }>;
      payload?: Record<string, unknown>;
    } | null;
    error?: string;
  } | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = {};
    if (effectiveToken) h.Authorization = `Bearer ${effectiveToken}`;
    return h;
  }, [effectiveToken]);

  const loadState = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const res = await apiFetch('/api/admin/live-broadcast', { headers: authHeaders(), skipCache: true });
      const parsed = await safeParseJson<AdminLiveBroadcastPayload & { error?: string }>(res);
      const json = parsed.data;
      if (!res.ok || !json?.ok) {
        const msg = json?.error || parsed.error || 'Could not load DASTAAN M+ LIVE broadcast state.';
        setLoadError(msg);
        if (!silent) setErrorMsg(msg);
        return;
      }
      setData(json);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load broadcast state.';
      setLoadError(msg);
      if (!silent) setErrorMsg(msg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [authHeaders, setErrorMsg]);

  useEffect(() => {
    void loadState(false);
    const id = setInterval(() => {
      void loadState(true);
    }, 20_000);
    return () => clearInterval(id);
  }, [loadState]);

  // If parent catalog wasn't loaded yet, fetch slim public catalog once for drama/movie picker
  useEffect(() => {
    if (catalog.length > 0) return;
    let cancelled = false;
    apiFetch('/api/catalog?slim=1')
      .then((r) => safeParseJson<{ content?: MediaContent[] }>(r))
      .then((p) => {
        if (!cancelled && Array.isArray(p.data?.content)) setLocalCatalog(p.data!.content!);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [catalog.length]);

  const effectiveCatalog = catalog.length > 0 ? catalog : localCatalog;

  const loadDramaEpisodes = useCallback(
    async (contentId: string) => {
      setSelectedDramaId(contentId);
      setSelectedEpisodeId('');
      setEpisodes([]);
      if (!contentId) return;
      setLoadingEpisodes(true);
      try {
        const res = await apiFetch(`/api/content/${encodeURIComponent(contentId)}/episodes?limit=200`);
        const parsed = await safeParseJson<{ items?: Episode[]; episodes?: Episode[] }>(res);
        const list = Array.isArray(parsed.data?.items)
          ? parsed.data!.items
          : Array.isArray(parsed.data?.episodes)
            ? parsed.data!.episodes
            : [];
        setEpisodes(list);
        if (list.length > 0) setSelectedEpisodeId(list[0].id);
      } catch {
        setErrorMsg('Failed to load episodes for selected title.');
      } finally {
        setLoadingEpisodes(false);
      }
    },
    [setErrorMsg]
  );

  const updateConfig = async (patch: Partial<LiveBroadcastConfig>) => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(patch),
      });
      const parsed = await safeParseJson<{ ok?: boolean; config?: LiveBroadcastConfig; now?: LiveBroadcastNowResponse; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Failed to update broadcast settings.');
        return;
      }
      showNotice('DASTAAN M+ LIVE broadcast settings saved.');
      await loadState(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save broadcast settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleAdvanceNext = async () => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/advance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ forceSkip: true }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; now?: LiveBroadcastNowResponse; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Could not advance broadcast.');
        return;
      }
      showNotice(
        parsed.data.now?.current
          ? `Advanced to ${parsed.data.now.current.dramaTitle} Ep ${parsed.data.now.current.episodeNumber}`
          : 'Broadcast advanced.'
      );
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handleAddSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDramaId || !selectedEpisodeId) {
      setErrorMsg('Please select a title and episode first.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          contentId: selectedDramaId,
          episodeId: selectedEpisodeId,
          date: schedDate,
          startTime: schedTime,
          notes: schedNote.trim() || undefined,
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Failed to add schedule entry.');
        return;
      }
      setSchedNote('');
      showNotice('Added item to DASTAAN M+ LIVE schedule.');
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSlotEdit = async () => {
    if (!editingSlot) return;
    setSaving(true);
    try {
      const res = await apiFetch(`/api/admin/live-broadcast/schedule/${encodeURIComponent(editingSlot.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          date: editingSlot.date,
          startTime: editingSlot.startTime,
          enabled: editingSlot.enabled,
          notes: editingSlot.notes || '',
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Failed to update schedule slot.');
        return;
      }
      setEditingSlot(null);
      showNotice('Schedule slot updated.');
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSlotEnabled = async (slot: LiveBroadcastScheduleItem) => {
    setSaving(true);
    try {
      const res = await apiFetch(`/api/admin/live-broadcast/schedule/${encodeURIComponent(slot.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ enabled: !slot.enabled }),
      });
      if (res.ok) {
        showNotice(slot.enabled ? 'Schedule slot paused.' : 'Schedule slot enabled.');
        await loadState(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    setSaving(true);
    try {
      const res = await apiFetch(`/api/admin/live-broadcast/schedule/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (res.ok) {
        showNotice('Removed entry from broadcast schedule.');
        await loadState(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleScheduleIdSelection = (id: string) => {
    setBulkDeleteFeedback(null);
    setSelectedScheduleIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBulkDeleteButtonClick = () => {
    setBulkDeleteFeedback(null);
    if (!bulkDeleteMode) {
      setBulkDeleteMode(true);
      setSelectedScheduleIds([]);
      setBulkDeleteConfirmOpen(false);
      return;
    }
    if (selectedScheduleIds.length === 0) {
      setBulkDeleteFeedback('Select at least one schedule entry to delete.');
      return;
    }
    setBulkDeleteConfirmOpen(true);
  };

  const handleCancelBulkDelete = () => {
    setBulkDeleteMode(false);
    setSelectedScheduleIds([]);
    setBulkDeleteConfirmOpen(false);
    setBulkDeleteFeedback(null);
  };

  const handleConfirmBulkDelete = async () => {
    if (selectedScheduleIds.length === 0) return;
    setSaving(true);
    setBulkDeleteFeedback(null);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/schedule/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ ids: selectedScheduleIds }),
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        deletedCount?: number;
        skipped?: Array<{ id: string; reason: string }>;
        error?: string;
      }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Bulk delete failed.');
        return;
      }
      const deletedCount = parsed.data.deletedCount || 0;
      const skippedList = parsed.data.skipped || [];
      const skippedNote =
        skippedList.length > 0
          ? ` Skipped ${skippedList.length} protected/missing: ${skippedList
              .slice(0, 3)
              .map((s) => s.reason)
              .join(', ')}.`
          : '';
      showNotice(`Deleted ${deletedCount} schedule entr${deletedCount === 1 ? 'y' : 'ies'}.${skippedNote}`);
      setBulkDeleteMode(false);
      setSelectedScheduleIds([]);
      setBulkDeleteConfirmOpen(false);
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handleAutoGenerateSchedule = async (mode: 'daily' | 'weekly' | 'movies_tomorrow' | 'evening') => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/schedule/auto-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ mode }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; appliedCount?: number; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Could not generate schedule.');
        return;
      }
      showNotice(`Scheduled ${parsed.data.appliedCount || 0} verified PKT slot(s) (${mode}).`);
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handlePlayOrQueue = async (episodeId: string, queueOnly: boolean) => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/play-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ episodeId, queueOnly }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Broadcast action failed.');
        return;
      }
      showNotice(queueOnly ? 'Queued episode to play next.' : 'DASTAAN M+ LIVE switched to selected program.');
      await loadState(true);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveQueueItem = async (episodeId: string) => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/queue/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ episodeId }),
      });
      if (res.ok) {
        showNotice('Removed episode from playback queue.');
        await loadState(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleRecoverFailed = async (episodeId?: string, clearAll = false) => {
    setSaving(true);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/failed/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ episodeId, clearAll }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; cleared?: number }>(res);
      if (res.ok && parsed.data?.ok) {
        showNotice(clearAll ? `Cleared ${parsed.data.cleared || 0} failure cooldown(s).` : 'Episode restored to rotation.');
        await loadState(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleAgentRunNow = async () => {
    setAgentWorkerBusy(true);
    try {
      const res = await apiFetch('/api/admin/live-control-agent/run-now', {
        method: 'POST',
        headers: authHeaders(),
      });
      if (res.ok) {
        showNotice('DASTAAN M+ LIVE CONTROL AGENT completed a monitoring & recovery cycle.');
        await loadState(true);
      } else {
        setErrorMsg('Failed to execute monitoring cycle.');
      }
    } finally {
      setAgentWorkerBusy(false);
    }
  };

  const handleAgentToggle = async (enabled: boolean) => {
    setAgentWorkerBusy(true);
    try {
      const res = await apiFetch('/api/admin/live-control-agent/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ enabled }),
      });
      if (res.ok) {
        showNotice(enabled ? 'Continuous LIVE Control Agent started.' : 'Continuous LIVE Control Agent paused.');
        await loadState(true);
      }
    } finally {
      setAgentWorkerBusy(false);
    }
  };

  const handleRunAgentCommand = async (cmdOverride?: string) => {
    const command = (cmdOverride ?? agentCommand).trim();
    if (!command) return;
    setAgentBusy(true);
    try {
      const res = await apiFetch('/api/admin/live-control-agent/command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ command }),
      });
      const parsed = await safeParseJson<typeof agentResult & { error?: string }>(res);
      if (parsed.data) {
        setAgentResult(parsed.data);
        if (cmdOverride) setAgentCommand('');
        await loadState(true);
      } else {
        setErrorMsg(parsed.error || 'DASTAAN M+ LIVE CONTROL AGENT request failed.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error reaching LIVE Control Agent.');
    } finally {
      setAgentBusy(false);
    }
  };

  const handleConfirmAgentAction = async () => {
    if (!agentResult?.proposedAction) return;
    setAgentConfirming(true);
    try {
      const res = await apiFetch('/api/admin/live-control-agent/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ action: agentResult.proposedAction }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Could not apply confirmed schedule.');
        return;
      }
      setAgentResult((prev) => (prev ? { ...prev, proposedAction: null } : prev));
      showNotice(parsed.data.message || 'Confirmed schedule applied.');
      await loadState(true);
    } finally {
      setAgentConfirming(false);
    }
  };

  const filteredTitles = useMemo(() => {
    return effectiveCatalog
      .filter((c) => c.type === contentTypeFilter && c.isPublished)
      .filter((c) =>
        dramaSearch.trim()
          ? c.title.toLowerCase().includes(dramaSearch.trim().toLowerCase()) ||
            (c.channelOrStudio || '').toLowerCase().includes(dramaSearch.trim().toLowerCase())
          : true
      )
      .slice(0, 50);
  }, [effectiveCatalog, contentTypeFilter, dramaSearch]);

  if (loading && !data) {
    return (
      <div className="rounded-3xl dm-card p-10 flex items-center justify-center gap-3 text-sm text-[#DCEBFA]">
        <Loader2 className="h-5 w-5 animate-spin text-[#19BDF2]" />
        Loading DASTAAN M+ LIVE broadcast studio...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="rounded-3xl dm-card p-6 space-y-3 border border-rose-500/40">
        <p className="text-sm font-bold text-rose-300">Unable to load DASTAAN M+ LIVE broadcast controls</p>
        <p className="text-xs text-[#8295AD]">{loadError || 'Please check your admin session and retry.'}</p>
        <button
          type="button"
          onClick={() => void loadState(false)}
          className="px-4 py-2 rounded-full dm-pill-cta text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  const {
    config,
    now,
    eligibleEpisodesCount,
    queueDetails = [],
    missedEpisodes = [],
    failedPrograms = [],
    onAirDramas = [],
    autoSyncStatus,
    analytics,
    agentStatus,
    weeklySummary = [],
    movieCount = 0,
  } = data;

  const sortedSchedule = [...(config.schedule || [])].sort((a, b) =>
    `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`)
  );
  const filteredSchedule =
    scheduleDateFilter === 'all'
      ? sortedSchedule
      : sortedSchedule.filter((s) => s.date === scheduleDateFilter);

  const curElapsed = now.current?.elapsedSeconds || 0;
  const curDur = now.current?.durationSeconds || (now.current?.durationMinutes || 40) * 60;
  const curPct = curDur > 0 ? Math.min(100, Math.round((curElapsed / curDur) * 100)) : 0;

  return (
    <div className="space-y-5 animate-dm-fade-up">
      {/* Header & Global Live Controls */}
      <div className="rounded-3xl dm-card border border-[#19BDF2]/40 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <img src={OFFICIAL_LOGO_URL} alt="DASTAAN M+" className="h-9 w-auto object-contain" />
            <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
              DASTAAN M+ LIVE CONTROL
            </h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 border ${
                config.enabled && now.isLive
                  ? 'bg-rose-600/25 border-rose-500/60 text-rose-300'
                  : 'bg-slate-700/40 border-slate-500/40 text-slate-300'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${config.enabled && now.isLive ? 'bg-rose-400 animate-pulse' : 'bg-slate-400'}`} />
              {config.enabled && now.isLive ? 'On Air 24/7' : 'Paused'}
            </span>
            {agentStatus && (
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${agentStatusStyle(agentStatus.status)}`}>
                Agent: {agentStatus.status}
              </span>
            )}
          </div>
          <p className="text-xs text-[#8295AD]">
            Single shared 24/7 broadcast timeline · {eligibleEpisodesCount.toLocaleString()} eligible episodes · {movieCount} published movies · Auto-recovers failures safely.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void updateConfig({ mode: config.mode === 'auto' ? 'manual' : 'auto' })}
            className="min-h-[38px] px-3.5 rounded-full border border-[#19BDF2]/45 bg-[#0A203D] text-[#DCEBFA] text-xs font-bold hover:border-[#19BDF2] cursor-pointer"
          >
            Mode: {config.mode === 'auto' ? 'Auto' : 'Manual'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleAdvanceNext()}
            className="min-h-[38px] px-3.5 rounded-full border border-emerald-400/45 bg-emerald-500/15 text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:bg-emerald-500/25"
          >
            <SkipForward className="h-3.5 w-3.5" /> Skip / Next
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void updateConfig({ enabled: !config.enabled })}
            className={`min-h-[38px] px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              config.enabled
                ? 'bg-rose-600/25 border border-rose-500/50 text-rose-200 hover:bg-rose-600/35'
                : 'bg-emerald-600/25 border border-emerald-500/50 text-emerald-200 hover:bg-emerald-600/35'
            }`}
          >
            {config.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {config.enabled ? 'Pause LIVE' : 'Start / Resume'}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadState(false)}
            className="min-h-[38px] px-3 rounded-full border border-white/15 bg-white/5 text-xs text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#19BDF2]/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'overview', label: 'Overview & Agent', icon: <Bot className="h-3.5 w-3.5" /> },
            { id: 'schedule', label: `24/7 Schedule (${sortedSchedule.length})`, icon: <Calendar className="h-3.5 w-3.5" /> },
            { id: 'queue', label: `Queue & History (${queueDetails.length})`, icon: <ListOrdered className="h-3.5 w-3.5" /> },
            { id: 'recovery', label: `Missing & Recovery (${missedEpisodes.length + failedPrograms.length})`, icon: <AlertTriangle className="h-3.5 w-3.5" /> },
            { id: 'analytics', label: 'On-Air & Health', icon: <BarChart3 className="h-3.5 w-3.5" /> },
          ] as Array<{ id: StudioTab; label: string; icon: React.ReactNode }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border cursor-pointer transition-colors ${
              activeTab === tab.id
                ? 'bg-[#19BDF2] border-[#19BDF2] text-[#041122]'
                : 'bg-[#071426] border-white/15 text-[#DCEBFA] hover:border-[#19BDF2]/50'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Current Playing & Next Program (always visible) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-3xl dm-card p-5 space-y-2 border border-emerald-500/25">
          <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
            <span className="inline-flex items-center gap-1.5">
              <Radio className="h-4 w-4" /> Now Airing (Shared Timeline)
            </span>
            {now.current && (
              <span className="font-mono text-[11px] text-white">
                {formatClock(curElapsed)} / {formatClock(curDur)}
              </span>
            )}
          </div>
          {now.current ? (
            <div className="space-y-2">
              <div className="flex gap-3 items-start">
                {now.current.thumbnailUrl && (
                  <img
                    src={now.current.thumbnailUrl}
                    alt={now.current.dramaTitle}
                    className="h-14 w-24 rounded-lg object-cover border border-white/10 shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="font-display text-lg font-bold text-white truncate">{now.current.dramaTitle}</p>
                  <p className="text-xs text-[#19BDF2] font-semibold">
                    Episode {now.current.episodeNumber} · {now.current.channelOrStudio || 'DASTAAN M+'}
                  </p>
                  <p className="text-xs text-[#8295AD] line-clamp-1">{now.current.episodeTitle}</p>
                </div>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#19BDF2] to-emerald-400 transition-all"
                  style={{ width: `${curPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-400">
                Timeline reason: <span className="font-mono text-[#DCEBFA]">{now.reason}</span>
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#8295AD]">Channel is paused or waiting for an eligible program.</p>
          )}
        </div>

        <div className="rounded-3xl dm-card p-5 space-y-2 border border-[#19BDF2]/25">
          <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-[#19BDF2]">
            <span className="inline-flex items-center gap-1.5">
              <SkipForward className="h-4 w-4" /> Next Program
            </span>
            <span className="font-mono text-[10px] text-[#8295AD]">
              Queue: {queueDetails.length}
            </span>
          </div>
          {now.next ? (
            <div className="space-y-1">
              <p className="font-display text-lg font-bold text-white truncate">{now.next.dramaTitle}</p>
              <p className="text-xs text-[#19BDF2] font-semibold">
                Episode {now.next.episodeNumber}
                {now.next.scheduledStart ? ` · ${now.next.scheduledStart}` : ' · Auto Rotation'}
              </p>
              <p className="text-xs text-[#8295AD] line-clamp-2">{now.next.episodeTitle}</p>
            </div>
          ) : (
            <p className="text-xs text-[#8295AD]">Continuous auto-rotation will select the next eligible published episode.</p>
          )}
          <div className="pt-2 flex flex-wrap gap-2">
            <span className="text-[10px] px-2.5 py-1 rounded-full bg-[#061224] border border-white/10 text-[#DCEBFA]">
              Auto Sync: {autoSyncStatus?.runningCount ? `${autoSyncStatus.runningCount} running` : autoSyncStatus?.latestJob?.status || 'idle'}
            </span>
            <span className="text-[10px] px-2.5 py-1 rounded-full bg-[#061224] border border-white/10 text-[#DCEBFA]">
              On-Air Dramas: {onAirDramas.length}
            </span>
          </div>
        </div>
      </div>

      {/* TAB 1: OVERVIEW & CONTINUOUS LIVE CONTROL AGENT */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {/* Continuous Agent Worker Telemetry Card */}
          <div className="rounded-3xl dm-card border border-[#38BDF8]/40 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="h-10 w-10 rounded-xl bg-[#19BDF2]/15 border border-[#19BDF2]/45 flex items-center justify-center shrink-0">
                  <Bot className="h-5 w-5 text-[#19BDF2]" />
                </div>
                <div>
                  <h3 className="font-display font-bold text-base text-white">
                    DASTAAN M+ LIVE CONTROL AGENT (24/7 Worker)
                  </h3>
                  <p className="text-[11px] text-[#8295AD]">
                    Persistent backend monitor & scheduler (runs every {agentStatus?.tickIntervalSeconds || 60}s even when the Owner closes the app). Independent of Gemini availability.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={agentWorkerBusy}
                  onClick={() => void handleAgentRunNow()}
                  className="h-9 px-3.5 rounded-xl bg-[#19BDF2]/15 border border-[#19BDF2]/50 text-[#7DD3FC] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#19BDF2]/25 disabled:opacity-40"
                >
                  {agentWorkerBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Activity className="h-3.5 w-3.5" />}
                  Run Monitor Now
                </button>
                <button
                  type="button"
                  disabled={agentWorkerBusy}
                  onClick={() => void handleAgentToggle(!agentStatus?.workerEnabled)}
                  className={`h-9 px-3.5 rounded-xl text-xs font-bold border cursor-pointer disabled:opacity-40 ${
                    agentStatus?.workerEnabled
                      ? 'bg-amber-500/15 border-amber-400/45 text-amber-200'
                      : 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200'
                  }`}
                >
                  {agentStatus?.workerEnabled ? 'Pause Worker' : 'Start Worker'}
                </button>
              </div>
            </div>

            {agentStatus && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="rounded-xl bg-[#061224] border border-white/10 p-3">
                  <p className="text-[10px] text-[#8295AD] uppercase">Worker Status</p>
                  <p className="font-bold text-white uppercase mt-0.5">{agentStatus.status}</p>
                </div>
                <div className="rounded-xl bg-[#061224] border border-white/10 p-3">
                  <p className="text-[10px] text-[#8295AD] uppercase">Monitor Cycles</p>
                  <p className="font-mono font-bold text-[#19BDF2] mt-0.5">{agentStatus.ticksCompleted}</p>
                </div>
                <div className="rounded-xl bg-[#061224] border border-white/10 p-3">
                  <p className="text-[10px] text-[#8295AD] uppercase">Auto Advances</p>
                  <p className="font-mono font-bold text-emerald-300 mt-0.5">{agentStatus.autoAdvancesPerformed}</p>
                </div>
                <div className="rounded-xl bg-[#061224] border border-white/10 p-3">
                  <p className="text-[10px] text-[#8295AD] uppercase">Last Heartbeat</p>
                  <p className="font-mono text-[11px] text-white mt-0.5 truncate">
                    {agentStatus.lastTickAt ? new Date(agentStatus.lastTickAt).toLocaleTimeString() : 'Starting...'}
                  </p>
                </div>
              </div>
            )}

            {/* Alerts Feed */}
            {agentStatus && agentStatus.alerts.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">Active Alerts</p>
                {agentStatus.alerts.slice(0, 4).map((a) => (
                  <div
                    key={a.id}
                    className={`rounded-xl px-3 py-2 text-xs border flex items-start gap-2 ${
                      a.severity === 'error'
                        ? 'bg-rose-950/30 border-rose-500/40 text-rose-200'
                        : a.severity === 'warning'
                          ? 'bg-amber-950/25 border-amber-500/35 text-amber-200'
                          : 'bg-sky-950/25 border-sky-500/35 text-sky-200'
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    <span className="flex-1">{a.message}</span>
                    <span className="font-mono text-[10px] opacity-75 shrink-0">
                      {new Date(a.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Gemini AI Director Command Console */}
            <div className="pt-2 border-t border-white/10 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  "Create today's schedule",
                  'Show weekly schedule',
                  'Put new episodes in the evening',
                  'Schedule two movies tomorrow',
                  'Find missed episodes',
                  'Why did playback fail?',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={agentBusy}
                    onClick={() => void handleRunAgentCommand(preset)}
                    className="px-2.5 py-1 rounded-full bg-[#071426] hover:bg-[#19BDF2]/15 border border-white/15 hover:border-[#19BDF2]/50 text-[11px] text-[#DCEBFA] cursor-pointer disabled:opacity-40"
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunAgentCommand();
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={agentCommand}
                  onChange={(e) => setAgentCommand(e.target.value)}
                  placeholder="Command the LIVE Control Agent (e.g. Create today's PKT schedule)..."
                  className="flex-1 min-w-0 h-10 px-3.5 rounded-xl bg-[#061224] border border-white/15 text-xs text-white focus:border-[#19BDF2] outline-none"
                />
                <button
                  type="submit"
                  disabled={agentBusy || !agentCommand.trim()}
                  className="h-10 px-4 rounded-xl dm-pill-cta text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  {agentBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  <span>{agentBusy ? 'Running...' : 'Run'}</span>
                </button>
              </form>

              {agentResult && (
                <div className={`rounded-2xl p-4 space-y-3 border ${agentResult.ok ? 'bg-[#061529]/90 border-[#19BDF2]/35' : 'bg-amber-950/20 border-amber-500/40'}`}>
                  <p className="text-xs text-white leading-relaxed">{agentResult.reply}</p>
                  <p className="text-[11px] text-[#8295AD]">
                    <strong className="text-[#7DD3FC]">Director Reasoning:</strong> {agentResult.reasoning}
                  </p>
                  {agentResult.findings && agentResult.findings.length > 0 && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-40 overflow-y-auto">
                      {agentResult.findings.map((f, idx) => (
                        <div key={idx} className="rounded-lg bg-[#04101F] border border-white/10 px-2.5 py-1.5 text-[11px]">
                          <p className="font-semibold text-[#DCEBFA]">{f.label}</p>
                          <p className="text-[#8295AD]">{f.detail}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {agentResult.proposedAction?.previewSlots && agentResult.proposedAction.previewSlots.length > 0 && (
                    <div className="rounded-xl bg-[#04101F] border border-emerald-500/35 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-emerald-300">
                          Confirm Schedule: {agentResult.proposedAction.summary}
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setAgentResult((prev) => (prev ? { ...prev, proposedAction: null } : prev))}
                            className="px-3 py-1 rounded-lg border border-white/15 text-[11px] text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={agentConfirming}
                            onClick={() => void handleConfirmAgentAction()}
                            className="px-3 py-1 rounded-lg bg-emerald-500/25 border border-emerald-400/50 text-[11px] font-bold text-emerald-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                          >
                            {agentConfirming ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />}
                            Confirm &amp; Apply
                          </button>
                        </div>
                      </div>
                      <div className="max-h-44 overflow-y-auto space-y-1 text-[11px]">
                        {agentResult.proposedAction.previewSlots.map((slot, i) => (
                          <div key={i} className="flex items-center justify-between gap-2 py-1 border-b border-white/5 last:border-0">
                            <span className="font-mono text-[#7DD3FC] shrink-0">
                              {slot.date} {format24hTo12h(slot.startTime)} PKT
                            </span>
                            <span className="text-white truncate flex-1">{slot.dramaTitle} — Ep {slot.episodeNumber}</span>
                            <span className="text-[#8295AD] hidden sm:inline shrink-0">{slot.reason}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Agent Activity & Execution History */}
            <div className="space-y-2 pt-2 border-t border-white/10">
              <p className="text-[10px] font-bold uppercase tracking-wider text-[#8295AD]">
                Agent Activity &amp; Task History ({agentStatus?.activityLog.length || 0})
              </p>
              <div className="max-h-52 overflow-y-auto space-y-1.5 pr-1">
                {(agentStatus?.activityLog || []).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl bg-[#04101F] border border-white/10 px-3 py-2 flex items-start justify-between gap-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span
                        className={`font-mono uppercase text-[9px] mr-1.5 px-1.5 py-0.5 rounded ${
                          log.status === 'error'
                            ? 'bg-rose-500/20 text-rose-300'
                            : log.status === 'warning'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {log.type}
                      </span>
                      <span className="text-[#DCEBFA]">{log.summary}</span>
                      {log.details && <p className="text-[10px] text-[#8295AD] mt-0.5">{log.details}</p>}
                    </div>
                    <span className="font-mono text-[10px] text-[#8295AD] shrink-0">{log.pktTime}</span>
                  </div>
                ))}
                {(!agentStatus?.activityLog || agentStatus.activityLog.length === 0) && (
                  <p className="text-xs text-[#8295AD]">Waiting for first monitoring cycle...</p>
                )}
              </div>
            </div>
          </div>

          {/* Rights & Satellite Meta */}
          <div className="rounded-3xl dm-card p-5 space-y-3 border border-amber-400/25">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {config.broadcastRightsConfirmed ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="text-sm font-bold text-white">Broadcast Rights &amp; Distribution Confirmation</p>
                  <p className="text-xs text-[#8295AD]">
                    Confirm scheduled drama/movie sources carry permission for digital broadcast.
                  </p>
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#DCEBFA] cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={Boolean(config.broadcastRightsConfirmed)}
                  onChange={(e) => void updateConfig({ broadcastRightsConfirmed: e.target.checked })}
                  className="accent-[#19BDF2] h-4 w-4"
                />
                Rights Confirmed
              </label>
            </div>
            <div className="rounded-2xl bg-[#071426]/80 border border-white/10 p-3 flex items-start gap-2.5 text-[11px] text-[#8295AD]">
              <Satellite className="h-4 w-4 text-[#19BDF2] shrink-0 mt-0.5" />
              <p>
                <strong className="text-[#DCEBFA]">{config.satelliteReadyMeta.feedFormat}</strong> · {config.satelliteReadyMeta.targetTransport}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: 24/7 DAILY & WEEKLY SCHEDULE + ADD/EDIT DRAMAS/EPISODES/MOVIES */}
      {activeTab === 'schedule' && (
        <div className="space-y-5">
          {/* System 2 — Server-Side Search Drama & LIVE Schedule (strictly separate from On-Air Timing Calendar) */}
          <LiveServerSearchScheduler
            effectiveToken={effectiveToken}
            availableChannels={data?.availableChannels || []}
            onRefreshBroadcast={() => loadState(true)}
            showNotice={showNotice}
            setErrorMsg={(m) => setErrorMsg(m || '')}
          />

          {/* Quick Daily/Weekly PKT Schedule Actions */}
          <div className="rounded-3xl dm-card p-5 space-y-3 border border-[#19BDF2]/30">
            <h3 className="font-display text-sm font-bold text-white">
              One-Click PKT Schedule Builder (Zero AI Dependency)
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAutoGenerateSchedule('daily')}
                className="min-h-[38px] px-4 rounded-xl dm-pill-cta text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                Auto-Fill Today (24/7 PKT)
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAutoGenerateSchedule('weekly')}
                className="min-h-[38px] px-4 rounded-xl border border-[#19BDF2]/50 bg-[#0A203D] text-[#DCEBFA] text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                Auto-Fill 7-Day Week
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAutoGenerateSchedule('evening')}
                className="min-h-[38px] px-4 rounded-xl border border-emerald-400/45 bg-emerald-500/15 text-emerald-200 text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                Prime-Time New Episodes
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleAutoGenerateSchedule('movies_tomorrow')}
                className="min-h-[38px] px-4 rounded-xl border border-amber-400/45 bg-amber-500/15 text-amber-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                <Film className="h-3.5 w-3.5" /> Schedule Movies Tomorrow
              </button>
            </div>
            {weeklySummary.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => setScheduleDateFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border cursor-pointer ${
                    scheduleDateFilter === 'all' ? 'bg-[#19BDF2] text-[#041122] border-[#19BDF2] font-bold' : 'bg-[#071426] text-[#DCEBFA] border-white/15'
                  }`}
                >
                  All ({sortedSchedule.length})
                </button>
                {weeklySummary.map((w) => (
                  <button
                    key={w.date}
                    type="button"
                    onClick={() => setScheduleDateFilter(w.date)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border cursor-pointer ${
                      scheduleDateFilter === w.date ? 'bg-[#19BDF2] text-[#041122] border-[#19BDF2] font-bold' : 'bg-[#071426] text-[#DCEBFA] border-white/15'
                    }`}
                  >
                    {w.date} ({w.count})
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Add Drama / Episode / Movie to Schedule or Queue */}
          <form onSubmit={handleAddSchedule} className="rounded-3xl dm-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                <Calendar className="h-4 w-4 text-[#19BDF2]" /> Add Drama Episode or Movie to Schedule
              </h3>
              <div className="flex gap-1.5">
                {(['drama', 'movie'] as const).map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => {
                      setContentTypeFilter(tp);
                      setSelectedDramaId('');
                      setSelectedEpisodeId('');
                      setEpisodes([]);
                    }}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      contentTypeFilter === tp ? 'bg-[#19BDF2] text-[#041122] border-[#19BDF2]' : 'bg-[#071426] text-[#DCEBFA] border-white/15'
                    }`}
                  >
                    {tp === 'drama' ? 'Dramas' : `Movies (${movieCount})`}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <input
                type="text"
                value={dramaSearch}
                onChange={(e) => setDramaSearch(e.target.value)}
                placeholder={`Search ${contentTypeFilter} title or channel...`}
                className="h-10 px-3.5 rounded-xl dm-input text-xs"
              />
              <select
                value={selectedDramaId}
                onChange={(e) => void loadDramaEpisodes(e.target.value)}
                className="h-10 px-3 rounded-xl dm-input text-xs bg-[#071426]"
              >
                <option value="">Choose a {contentTypeFilter}...</option>
                {filteredTitles.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({d.channelOrStudio || d.type})
                  </option>
                ))}
              </select>
              <select
                value={selectedEpisodeId}
                onChange={(e) => setSelectedEpisodeId(e.target.value)}
                disabled={!selectedDramaId || loadingEpisodes}
                className="h-10 px-3 rounded-xl dm-input text-xs bg-[#071426] disabled:opacity-50"
              >
                <option value="">{loadingEpisodes ? 'Loading episodes...' : 'Choose an episode / stream...'}</option>
                {episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    Ep {ep.episodeNumber} — {ep.title.slice(0, 60)}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={schedDate}
                onChange={(e) => setSchedDate(e.target.value)}
                className="h-10 px-3.5 rounded-xl dm-input text-xs"
              />
              <input
                type="time"
                value={schedTime}
                onChange={(e) => setSchedTime(e.target.value)}
                className="h-10 px-3.5 rounded-xl dm-input text-xs"
              />
              <input
                type="text"
                value={schedNote}
                onChange={(e) => setSchedNote(e.target.value)}
                placeholder="Slot note (Prime Time, Finale...)"
                className="h-10 px-3.5 rounded-xl dm-input text-xs"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving || !selectedEpisodeId}
                className="min-h-[38px] px-4 rounded-full dm-pill-cta text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add to Schedule
              </button>
              <button
                type="button"
                disabled={saving || !selectedEpisodeId}
                onClick={() => void handlePlayOrQueue(selectedEpisodeId, true)}
                className="min-h-[38px] px-4 rounded-full border border-[#19BDF2]/45 bg-[#0A203D] text-[#DCEBFA] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <SkipForward className="h-3.5 w-3.5" /> Queue Next
              </button>
              <button
                type="button"
                disabled={saving || !selectedEpisodeId}
                onClick={() => void handlePlayOrQueue(selectedEpisodeId, false)}
                className="min-h-[38px] px-4 rounded-full border border-emerald-400/50 bg-emerald-500/15 text-emerald-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5 fill-current" /> Play Live Now
              </button>
            </div>
          </form>

          {/* Edit Slot Inline Dialog */}
          {editingSlot && (
            <div className="rounded-2xl bg-[#04101F] border border-[#19BDF2]/50 p-4 space-y-3">
              <p className="text-xs font-bold text-[#7DD3FC]">
                Editing Slot: {editingSlot.dramaTitle} — Ep {editingSlot.episodeNumber}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="date"
                  value={editingSlot.date}
                  onChange={(e) => setEditingSlot({ ...editingSlot, date: e.target.value })}
                  className="h-9 px-3 rounded-lg dm-input text-xs"
                />
                <input
                  type="time"
                  value={editingSlot.startTime}
                  onChange={(e) => setEditingSlot({ ...editingSlot, startTime: e.target.value })}
                  className="h-9 px-3 rounded-lg dm-input text-xs"
                />
                <input
                  type="text"
                  value={editingSlot.notes || ''}
                  onChange={(e) => setEditingSlot({ ...editingSlot, notes: e.target.value })}
                  placeholder="Slot note"
                  className="h-9 px-3 rounded-lg dm-input text-xs"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveSlotEdit()}
                  className="px-4 py-1.5 rounded-lg dm-pill-cta text-xs font-bold cursor-pointer"
                >
                  Save Changes
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Complete Schedule Table */}
          <div className="rounded-3xl dm-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#19BDF2]" /> Broadcast Schedule ({filteredSchedule.length})
              </h3>
              {filteredSchedule.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {bulkDeleteMode && (
                    <>
                      <span className="px-2.5 py-1 rounded-lg bg-[#19BDF2]/15 border border-[#19BDF2]/40 text-[11px] font-mono font-bold text-[#7DD3FC]">
                        {selectedScheduleIds.length} selected
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setBulkDeleteFeedback(null);
                          setSelectedScheduleIds(filteredSchedule.map((item) => item.id));
                        }}
                        className="h-8 px-2.5 rounded-lg border border-white/15 bg-[#071426] text-[11px] text-[#DCEBFA] cursor-pointer hover:border-[#19BDF2]/50"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedScheduleIds([])}
                        className="h-8 px-2.5 rounded-lg border border-white/15 bg-[#071426] text-[11px] text-slate-300 cursor-pointer"
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        onClick={handleCancelBulkDelete}
                        className="h-8 px-2.5 rounded-lg border border-white/15 bg-[#071426] text-[11px] text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleBulkDeleteButtonClick}
                    className={`h-8 px-3 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 ${
                      bulkDeleteMode && selectedScheduleIds.length > 0
                        ? 'bg-rose-500 text-white border border-rose-400'
                        : 'bg-rose-500/15 border border-rose-500/40 text-rose-200 hover:bg-rose-500/25'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>
                      {bulkDeleteMode && selectedScheduleIds.length > 0
                        ? `Delete (${selectedScheduleIds.length})`
                        : 'Delete'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {bulkDeleteFeedback && (
              <div className="rounded-xl bg-amber-500/15 border border-amber-400/40 px-3 py-2 text-xs text-amber-200">
                {bulkDeleteFeedback}
              </div>
            )}

            {bulkDeleteConfirmOpen && (
              <div className="rounded-2xl bg-rose-950/50 border border-rose-400/50 p-4 space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-bold text-rose-200">
                    Confirm deleting {selectedScheduleIds.length} selected schedule entr{selectedScheduleIds.length === 1 ? 'y' : 'ies'}?
                  </p>
                  <p className="text-[11px] text-rose-100/80">
                    Currently airing and Owner-locked slots are automatically protected and skipped. Every deletion is recorded in the audit log.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleConfirmBulkDelete()}
                    className="h-8 px-4 rounded-lg bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {saving ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setBulkDeleteConfirmOpen(false)}
                    className="h-8 px-3 rounded-lg border border-white/20 text-xs text-slate-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {filteredSchedule.length === 0 ? (
              <p className="text-xs text-[#8295AD]">
                No schedule entries for this view. Click <strong>Auto-Fill Today (24/7 PKT)</strong> or add a slot above.
              </p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {filteredSchedule.map((item) => {
                  const isSelected = selectedScheduleIds.includes(item.id);
                  const isCurrent = Boolean(
                    data?.config?.currentEpisodeId && item.episodeId === data.config.currentEpisodeId
                  );
                  const isLocked = Boolean(
                    item.locked || data?.config?.ownerLockedSlotIds?.includes(item.id)
                  );
                  const start12 = format24hTo12h(item.startTime);
                  const exactDurSec =
                    typeof item.durationSeconds === 'number' && item.durationSeconds > 0
                      ? item.durationSeconds
                      : null;
                  const endInfo = calculateScheduleEndTime(item.startTime, exactDurSec);
                  return (
                    <div
                      key={item.id}
                      className={`rounded-2xl bg-[#071426]/80 border p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        isSelected
                          ? 'border-rose-400/70 bg-rose-950/25'
                          : item.enabled
                            ? 'border-white/10'
                            : 'border-slate-600/30 opacity-60'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {bulkDeleteMode && (
                          <button
                            type="button"
                            onClick={() => toggleScheduleIdSelection(item.id)}
                            aria-label={`Select ${item.dramaTitle} Ep ${item.episodeNumber}`}
                            className="mt-0.5 shrink-0 text-[#19BDF2] cursor-pointer"
                          >
                            {isSelected ? (
                              <CheckSquare className="h-4 w-4 text-rose-400" />
                            ) : (
                              <Square className="h-4 w-4 text-slate-400" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-[11px] font-bold text-[#19BDF2]">
                              {item.date} · {start12}
                              {exactDurSec ? ` – ${endInfo.endLabel}` : ''} PKT
                            </span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {exactDurSec ? formatDurationExact(exactDurSec) : 'Duration unknown'}
                            </span>
                            <span className="text-sm font-bold text-white truncate">
                              {item.dramaTitle} — Ep {item.episodeNumber}
                            </span>
                            {isCurrent && (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
                                Airing
                              </span>
                            )}
                            {isLocked && (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/40 text-amber-300">
                                Locked
                              </span>
                            )}
                            {!item.enabled && (
                              <span className="text-[10px] px-2 py-0.5 rounded bg-slate-700 text-slate-300">Paused</span>
                            )}
                          </div>
                          <p className="text-xs text-[#8295AD] truncate">{item.notes || item.episodeTitle}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingSlot(item)}
                          className="h-8 px-2.5 rounded-lg border border-white/15 text-[11px] text-[#DCEBFA] cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleSlotEnabled(item)}
                          className="h-8 px-2.5 rounded-lg border border-white/15 text-[11px] text-[#DCEBFA] cursor-pointer"
                        >
                          {item.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handlePlayOrQueue(item.episodeId, false)}
                          className="h-8 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold cursor-pointer"
                        >
                          Play
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDeleteSchedule(item.id)}
                          aria-label="Remove schedule item"
                          className="h-8 w-8 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: PLAYBACK QUEUE & BROADCAST HISTORY */}
      {activeTab === 'queue' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-3xl dm-card p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <ListOrdered className="h-4 w-4 text-[#19BDF2]" /> Playback Queue ({queueDetails.length})
            </h3>
            {queueDetails.length === 0 ? (
              <p className="text-xs text-[#8295AD]">
                Manual queue is empty. Continuous playback pulls from the 24/7 PKT schedule and auto-rotation pool.
              </p>
            ) : (
              <div className="space-y-2">
                {queueDetails.map((q, idx) => (
                  <div key={q.episodeId} className="rounded-xl bg-[#071426] border border-white/10 p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        #{idx + 1} · {q.dramaTitle} — Ep {q.episodeNumber}
                      </p>
                      <p className="text-[11px] text-[#8295AD] truncate">{q.episodeTitle}</p>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handlePlayOrQueue(q.episodeId, false)}
                        className="h-7 px-2.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] cursor-pointer"
                      >
                        Play Now
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveQueueItem(q.episodeId)}
                        className="h-7 w-7 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-3xl dm-card p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <History className="h-4 w-4 text-[#19BDF2]" /> Broadcast History ({config.history.length})
            </h3>
            <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
              {config.history.map((h, i) => (
                <div key={`${h.episodeId}-${h.startedAt}-${i}`} className="rounded-xl bg-[#071426] border border-white/10 p-3 text-xs space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-white truncate">{h.dramaTitle}</span>
                    <span className="font-mono text-[10px] text-[#7DD3FC] shrink-0">
                      {new Date(h.startedAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8295AD] truncate">{h.title}</p>
                  <p className="text-[10px] font-mono text-emerald-300">reason: {h.reason}</p>
                </div>
              ))}
              {config.history.length === 0 && (
                <p className="text-xs text-[#8295AD]">No broadcast history recorded yet.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MISSING EPISODES & FAILED PLAYBACK RECOVERY */}
      {activeTab === 'recovery' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-3xl dm-card p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-amber-300" /> Failed Programs &amp; Recovery ({failedPrograms.length})
              </h3>
              {failedPrograms.length > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRecoverFailed(undefined, true)}
                  className="px-3 py-1 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold cursor-pointer"
                >
                  Clear All Cooldowns
                </button>
              )}
            </div>
            {failedPrograms.length === 0 ? (
              <p className="text-xs text-emerald-300">No failed live episodes are currently flagged or on cooldown.</p>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {failedPrograms.map((f) => (
                  <div key={f.episodeId} className="rounded-xl bg-[#071426] border border-amber-500/30 p-3 flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{f.dramaTitle} — Ep {f.episodeNumber}</p>
                      <p className="text-[11px] text-amber-200">{f.reason}</p>
                      <p className="text-[10px] font-mono text-[#8295AD]">
                        Failures: {f.failureCount} · Cooldown until {new Date(f.skippedUntil).toLocaleTimeString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleRecoverFailed(f.episodeId, false)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold shrink-0 cursor-pointer"
                    >
                      Recover
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-3xl dm-card p-5 space-y-3">
            <h3 className="font-display text-base font-bold text-white flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-[#19BDF2]" /> Missing On-Air Episodes ({missedEpisodes.length})
            </h3>
            {missedEpisodes.length === 0 ? (
              <p className="text-xs text-emerald-300">All monitored On-Air dramas have continuous episode sequences.</p>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {missedEpisodes.map((m) => (
                  <div key={m.contentId} className="rounded-xl bg-[#071426] border border-white/10 p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">{m.title} ({m.channel})</p>
                      <p className="text-[11px] text-[#8295AD]">
                        {m.episodeCount} stored · Missing ep #{m.missingNumbers.join(', ')}
                      </p>
                    </div>
                    {m.firstPlayableEpisodeId && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handlePlayOrQueue(m.firstPlayableEpisodeId!, true)}
                        className="px-2.5 py-1 rounded-lg bg-[#19BDF2]/15 border border-[#19BDF2]/45 text-[#7DD3FC] text-[11px] shrink-0 cursor-pointer"
                      >
                        Queue Latest
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: ON-AIR MONITORING, AUTO SYNC & ANALYTICS */}
      {activeTab === 'analytics' && (
        <div className="space-y-5">
          {analytics && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Playback Health', val: `${analytics.healthScorePct}%`, color: 'text-emerald-300' },
                { label: 'Aired (24h)', val: String(analytics.episodesAired24h), color: 'text-[#19BDF2]' },
                { label: 'Auto Pool', val: analytics.eligiblePoolCount.toLocaleString(), color: 'text-white' },
                { label: 'Recoveries', val: String(analytics.recoveriesCount), color: 'text-amber-300' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-2xl dm-card p-4">
                  <p className="text-[10px] uppercase tracking-wider text-[#8295AD]">{stat.label}</p>
                  <p className={`font-display text-2xl font-bold mt-1 ${stat.color}`}>{stat.val}</p>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-3xl dm-card p-5 space-y-3">
              <h3 className="font-display text-base font-bold text-white">Auto Sync Status</h3>
              {autoSyncStatus?.latestJob ? (
                <div className="rounded-xl bg-[#071426] border border-white/10 p-3.5 text-xs space-y-1">
                  <p className="text-white font-bold">
                    Latest Job: <span className="text-[#19BDF2]">{autoSyncStatus.latestJob.status.toUpperCase()}</span> ({autoSyncStatus.latestJob.mode})
                  </p>
                  <p className="text-[#8295AD]">
                    Total jobs: {autoSyncStatus.totalJobs} · Running: {autoSyncStatus.runningCount} · Imported: {autoSyncStatus.latestJob.importedEpisodes}
                  </p>
                  {autoSyncStatus.latestJob.updatedAt && (
                    <p className="font-mono text-[10px] text-slate-400">
                      Updated: {new Date(autoSyncStatus.latestJob.updatedAt).toLocaleString()}
                    </p>
                  )}
                  {autoSyncStatus.latestJob.error && (
                    <p className="text-rose-300 text-[11px]">{autoSyncStatus.latestJob.error}</p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-[#8295AD]">No Auto Sync jobs recorded yet.</p>
              )}

              {analytics && (
                <div className="space-y-1.5 pt-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#8295AD]">Channel Pool Distribution</p>
                  {Object.entries(analytics.channelBreakdown).map(([ch, n]) => (
                    <div key={ch} className="flex items-center justify-between text-xs py-1 border-b border-white/5">
                      <span className="text-[#DCEBFA]">{ch}</span>
                      <span className="font-mono text-[#19BDF2]">{n.toLocaleString()} eps</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-3xl dm-card p-5 space-y-3">
              <h3 className="font-display text-base font-bold text-white">
                On-Air Drama Monitoring ({onAirDramas.length})
              </h3>
              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                {onAirDramas.map((d) => (
                  <div key={d.id} className="rounded-xl bg-[#071426] border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-white truncate">{d.title}</p>
                      <p className="text-[10px] text-[#8295AD]">
                        {d.channelOrStudio} · {d.episodeCount} eps {d.latestEpisode ? `· Latest Ep ${d.latestEpisode.epNum}` : ''}
                      </p>
                    </div>
                    {d.latestEpisode && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handlePlayOrQueue(d.latestEpisode!.id, true)}
                        className="px-2 py-1 rounded bg-[#19BDF2]/15 border border-[#19BDF2]/40 text-[#7DD3FC] text-[10px] shrink-0 cursor-pointer"
                      >
                        Queue Ep {d.latestEpisode.epNum}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
