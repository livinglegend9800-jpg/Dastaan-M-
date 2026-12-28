import {
  Activity,
  AlertTriangle,
  Archive,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  History,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';
import {
  format24hTo12h,
  formatCountdownLabel,
  getNextPktOccurrenceIso,
} from '../utils/timeFormat';
import {
  AiDiscoveryPanel,
  AiOffAirSchedulePanel,
  AiTasksEventBusPanel,
} from './AiDiscoveryAndOffAirPanels';
import {
  AiAuthoritativeSchedulePanel,
  AiDurationIntelligencePanel,
  AiModelProvidersPanel,
} from './AiIntelligenceUpgradePanels';

interface ManagedWorkerUI {
  id: string;
  name: string;
  role: string;
  description: string;
  responsibilities: string[];
  permissions: string[];
  status: 'idle' | 'running' | 'completed' | 'error';
  healthStatus: 'healthy' | 'paused' | 'retired' | 'error' | 'idle';
  lastRunAt: string | null;
  lastResultSummary: string | null;
  lastError: string | null;
  runsCount: number;
  isCustom: boolean;
  version: string;
  priority: 'low' | 'normal' | 'high';
  paused: boolean;
  retired: boolean;
  recentTasksCount: number;
  authorizedTools?: string[];
  sandboxStatus?: 'sandbox' | 'active';
  executionPolicy?: {
    maxRunsPerHour: number;
    timeoutMs: number;
    maxBudgetPerRun: number;
  };
  versionHistory?: Array<{
    version: string;
    updatedAt: string;
    role: string;
    description: string;
    authorizedTools: string[];
    priority: 'low' | 'normal' | 'high';
    sandboxStatus: 'sandbox' | 'active';
  }>;
}

interface CommandSubtaskUI {
  id: string;
  label: string;
  worker: string;
  status: 'completed' | 'pending_approval' | 'running' | 'failed';
  detail?: string;
}

interface CommandHistoryUI {
  taskId: string;
  jobId?: string;
  command: string;
  language: 'en' | 'ur' | 'roman_ur';
  intent: string;
  requestedBy: string;
  assignedWorkers: string[];
  priority: string;
  status: 'completed' | 'pending_approval' | 'running' | 'failed';
  requiresApproval: boolean;
  approvalSummary?: string;
  approvalAffectedRecords?: string;
  approvalReversible?: boolean;
  approvalRiskLevel?: 'low' | 'medium' | 'high';
  approvalStatus?: 'pending' | 'approved' | 'dismissed';
  subtasks: CommandSubtaskUI[];
  logs: Array<{ at: string; message: string }>;
  resultSummary: string;
  verificationStatus: string;
  createdAt: string;
  completedAt?: string;
}

interface ProposalUI {
  id: string;
  title: string;
  category: string;
  finding: string;
  proposedAction: string;
  riskLevel: 'low' | 'medium' | 'high';
  status: 'proposed' | 'approved' | 'dismissed';
  createdAt: string;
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

interface KnowledgeUI {
  id: string;
  category: string;
  title: string;
  summary: string;
  source: string;
  confidence: 'verified' | 'estimated';
  createdAt: string;
}

interface SystemHealthServiceUI {
  id: string;
  name: string;
  status: 'operational' | 'degraded' | 'unavailable';
  detail: string;
}

interface DashboardPayload {
  ok: boolean;
  workers: ManagedWorkerUI[];
  proposals: ProposalUI[];
  commandHistory: CommandHistoryUI[];
  jobs: DurableJobUI[];
  knowledge: KnowledgeUI[];
  approvedVersion: string;
  systemHealth?: {
    checkedAt: string;
    services: SystemHealthServiceUI[];
  };
  providersCount?: number;
  connectedProvidersCount?: number;
  discoveredCount?: number;
  workerTasksCount?: number;
  eventsCount?: number;
}

interface DramaTimerUI {
  dramaId: string;
  dramaTitle: string;
  channel: string;
  category: 'on_air' | 'off_air';
  timezone: 'Asia/Karachi';
  episodeNumber?: number | null;
  broadcastDays: string[];
  originalTvBroadcastTime?: string | null;
  officialOnlineUploadTime?: string | null;
  expectedAvailabilityTime?: string | null;
  verificationStatus: string;
  timerState?: string;
  confidence: 'high' | 'medium' | 'low' | 'none';
  channelTaskId?: string | null;
  paused?: boolean;
  evidence: Array<{
    claim: string;
    sourceName: string;
    sourceUrl?: string;
    sourceType: string;
    accessedAt: string;
    summary: string;
  }>;
  lastVerifiedAt: string | null;
  updatedAt: string;
  lastError?: string | null;
}

interface AiToolUI {
  name: string;
  category: string;
  description: string;
  responsibleWorker: string;
  requiredPermissions: string[];
  timeoutMs: number;
  retryable: boolean;
}

interface TimersPayloadUI {
  ok: boolean;
  timers: DramaTimerUI[];
  totalOnAir: number;
  verifiedCount: number;
  estimatedCount: number;
  unknownCount: number;
  audit?: {
    issuesCount: number;
    issues: Array<{ severity: string; dramaId: string; dramaTitle: string; issue: string }>;
  };
  tools: AiToolUI[];
  geminiConfigured: boolean;
  searchGroundingAvailable: boolean;
}

type CenterSubTab =
  | 'command'
  | 'workers'
  | 'ai_models'
  | 'durations'
  | 'authoritative_schedule'
  | 'discovery'
  | 'timers'
  | 'off_air'
  | 'approvals'
  | 'knowledge'
  | 'tools';

const QUICK_COMMANDS = [
  'Find every drama without a verified timer',
  'تمام On-Air ڈراموں کے اصل اوقات تلاش کرو',
  'Find all current GEO On-Air dramas',
  'aaj ke on-air dramas dikhao',
  'آج کے آن ایئر ڈرامے دکھاؤ',
  'Check missing episodes',
  'Check all incorrect durations',
  'Show registered AI tools',
  'Verify banner sync everywhere',
  'Show all active workers',
  'Check the complete database backup',
  'Show user analytics',
  'Check the latest APK',
];

export const AdminAiCommandCenter: React.FC<{
  effectiveToken: string;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}> = ({ effectiveToken, showNotice, setErrorMsg }) => {
  const [subTab, setSubTab] = useState<CenterSubTab>('command');
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [timersData, setTimersData] = useState<TimersPayloadUI | null>(null);
  const [timersLoading, setTimersLoading] = useState(false);
  const [researchingDramaId, setResearchingDramaId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [cmdText, setCmdText] = useState('');
  const [lastOutcome, setLastOutcome] = useState<CommandHistoryUI | null>(null);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  const [workerSearch, setWorkerSearch] = useState('');
  const [workerStatusFilter, setWorkerStatusFilter] = useState<'all' | 'healthy' | 'paused' | 'retired' | 'error'>('all');
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const [directWorkerCmd, setDirectWorkerCmd] = useState('');

  const [showCreateWorker, setShowCreateWorker] = useState(false);
  const [newWName, setNewWName] = useState('');
  const [newWRole, setNewWRole] = useState('');
  const [newWDesc, setNewWDesc] = useState('');
  const [newWPriority, setNewWPriority] = useState<'low' | 'normal' | 'high'>('normal');
  const [newWTools, setNewWTools] = useState<string[]>(['system_health_check', 'audit_catalog_durations']);
  const [newWSandbox, setNewWSandbox] = useState<'sandbox' | 'active'>('sandbox');
  const [newWMaxRunsPerHour, setNewWMaxRunsPerHour] = useState(12);
  const [newWTimeoutMs, setNewWTimeoutMs] = useState(25000);

  const [newKTitle, setNewKTitle] = useState('');
  const [newKSummary, setNewKSummary] = useState('');

  const loadTimers = useCallback(async () => {
    if (!effectiveToken) return;
    setTimersLoading(true);
    try {
      const resp = await apiFetch('/api/admin/ai/timers', {
        token: effectiveToken,
        skipCache: true,
        timeoutMs: 15000,
      });
      const parsed = await safeParseJson<TimersPayloadUI>(resp);
      if (parsed.ok && parsed.data?.ok) {
        setTimersData(parsed.data);
      }
    } catch {
      // Non-fatal: keep main Command Center open even if timers endpoint times out
    } finally {
      setTimersLoading(false);
    }
  }, [effectiveToken]);

  const loadDashboard = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    setLoadError(null);
    try {
      const resp = await apiFetch('/api/admin/ai/command-center', {
        token: effectiveToken,
        skipCache: true,
        timeoutMs: 15000,
      });
      const parsed = await safeParseJson<DashboardPayload>(resp);
      if (parsed.ok && parsed.data?.ok) {
        setData(parsed.data);
      } else {
        const msg = parsed.error || 'Could not load AI Command Center state.';
        setLoadError(msg);
        setErrorMsg(msg);
      }
    } catch {
      const msg = 'Network error loading AI Command Center.';
      setLoadError(msg);
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, setErrorMsg]);

  useEffect(() => {
    void loadDashboard();
    void loadTimers();
  }, [loadDashboard, loadTimers]);

  const handleSyncAllTimers = async (runGeminiResearch: boolean) => {
    if (!effectiveToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/ai/timers/sync-all', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ runGeminiResearch }),
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        totalOnAir?: number;
        createdCount?: number;
        job?: DurableJobUI;
        error?: string;
      }>(resp);
      if (!parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.error || parsed.data?.error || 'Could not sync On-Air drama timers.');
        return;
      }
      if (runGeminiResearch && parsed.data.job) {
        showNotice(`Started grounded Gemini research job ${parsed.data.job.jobId} for unverified On-Air dramas.`);
      } else {
        showNotice(`Synced all ${parsed.data.totalOnAir || 0} On-Air drama(s) (${parsed.data.createdCount || 0} new).`);
      }
      await loadTimers();
      await loadDashboard();
    } catch {
      setErrorMsg('Network error syncing drama timers.');
    } finally {
      setBusy(false);
    }
  };

  const handleResearchSingleDrama = async (dramaId: string, dramaTitle: string) => {
    if (!effectiveToken || researchingDramaId) return;
    setResearchingDramaId(dramaId);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/timers/${encodeURIComponent(dramaId)}/research`, {
        method: 'POST',
        token: effectiveToken,
        timeoutMs: 35000,
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        timer?: DramaTimerUI;
        error?: string;
      }>(resp);
      if (!parsed.ok || !parsed.data?.timer) {
        setErrorMsg(parsed.error || parsed.data?.error || `Research failed for ${dramaTitle}.`);
        return;
      }
      const t = parsed.data.timer;
      if (t.lastError) {
        setErrorMsg(`${dramaTitle}: ${t.lastError}`);
      } else {
        showNotice(`${dramaTitle}: ${t.verificationStatus} (TV: ${format24hTo12h(t.originalTvBroadcastTime)})`);
      }
      await loadTimers();
    } catch {
      setErrorMsg(`Network timeout researching ${dramaTitle}.`);
    } finally {
      setResearchingDramaId(null);
    }
  };

  const executeCommand = async (rawMessage: string, targetWorkerId?: string) => {
    const clean = rawMessage.trim();
    if (!clean || !effectiveToken || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/ai/command-center/execute', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ message: clean, targetWorkerId }),
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        entry?: CommandHistoryUI;
        error?: string;
      }>(resp);
      if (!parsed.ok || !parsed.data?.entry) {
        setErrorMsg(parsed.error || 'AI command failed to execute.');
        return;
      }
      setLastOutcome(parsed.data.entry);
      if (targetWorkerId) setDirectWorkerCmd('');
      else setCmdText('');
      showNotice(`Task ${parsed.data.entry.taskId} (${parsed.data.entry.status.replace('_', ' ')}).`);
      await loadDashboard();
    } catch {
      setErrorMsg('Network error executing AI command.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setErrorMsg('Voice input is not supported in this browser. Use text input instead.');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.onresult = (ev) => {
      const text = ev.results?.[0]?.[0]?.transcript || '';
      if (text) setCmdText((prev) => (prev ? `${prev} ${text}` : text));
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleRunFullAudit = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/ai/workers/run-all', {
        method: 'POST',
        token: effectiveToken,
      });
      const parsed = await safeParseJson<{ ok?: boolean; job?: DurableJobUI; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.job) {
        setErrorMsg(parsed.error || 'Could not launch full worker audit.');
        return;
      }
      showNotice(`Launched durable audit job ${parsed.data.job.jobId}.`);
      setTimeout(() => void loadDashboard(), 1500);
      setTimeout(() => void loadDashboard(), 3500);
    } finally {
      setBusy(false);
    }
  };

  const handleWorkerControl = async (
    workerId: string,
    action: 'pause' | 'resume' | 'retire' | 'update',
    priority?: 'low' | 'normal' | 'high'
  ) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/workers/${encodeURIComponent(workerId)}/control`, {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({ action, priority }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Could not update worker control state.');
        return;
      }
      showNotice(`Worker ${action} applied.`);
      await loadDashboard();
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWName.trim() || !newWRole.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/ai/workers/create', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          name: newWName.trim(),
          role: newWRole.trim(),
          description: newWDesc.trim(),
          priority: newWPriority,
          authorizedTools: newWTools,
          sandboxStatus: newWSandbox,
          executionPolicy: {
            maxRunsPerHour: newWMaxRunsPerHour,
            timeoutMs: newWTimeoutMs,
            maxBudgetPerRun: 5,
          },
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Could not create worker.');
        return;
      }
      setNewWName('');
      setNewWRole('');
      setNewWDesc('');
      setShowCreateWorker(false);
      showNotice(`Created custom worker in ${newWSandbox.toUpperCase()} mode.`);
      await loadDashboard();
    } finally {
      setBusy(false);
    }
  };

  const handlePromoteWorker = async (workerId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/workers/${encodeURIComponent(workerId)}/promote`, {
        method: 'PUT',
        token: effectiveToken,
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Could not promote worker.');
        return;
      }
      showNotice('Worker promoted from Sandbox to Active mode.');
      await loadDashboard();
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackWorker = async (workerId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/workers/${encodeURIComponent(workerId)}/rollback`, {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({}),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Could not roll back worker version.');
        return;
      }
      showNotice('Rolled back worker to previous version snapshot.');
      await loadDashboard();
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCustomWorker = async (workerId: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/ai/workers/${encodeURIComponent(workerId)}`, {
        method: 'DELETE',
        token: effectiveToken,
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Could not delete custom worker.');
        return;
      }
      if (selectedWorkerId === workerId) setSelectedWorkerId(null);
      showNotice('Deleted custom worker.');
      await loadDashboard();
    } finally {
      setBusy(false);
    }
  };

  const handleCommandDecision = async (taskId: string, decision: 'approved' | 'dismissed') => {
    setBusy(true);
    try {
      const resp = await apiFetch(
        `/api/admin/ai/command-center/commands/${encodeURIComponent(taskId)}/decision`,
        {
          method: 'POST',
          token: effectiveToken,
          body: JSON.stringify({ decision }),
        }
      );
      if (resp.ok) {
        showNotice(`Task ${taskId} marked ${decision}.`);
        await loadDashboard();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleProposalDecision = async (id: string, decision: 'approved' | 'dismissed') => {
    setBusy(true);
    try {
      const resp = await apiFetch(`/api/admin/ai/proposals/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ decision }),
      });
      if (resp.ok) {
        showNotice(`Proposal marked ${decision}.`);
        await loadDashboard();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKTitle.trim() || !newKSummary.trim()) return;
    setBusy(true);
    try {
      const resp = await apiFetch('/api/admin/ai/knowledge', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          title: newKTitle.trim(),
          summary: newKSummary.trim(),
          category: 'research',
          confidence: 'verified',
        }),
      });
      if (resp.ok) {
        setNewKTitle('');
        setNewKSummary('');
        showNotice('Saved verified knowledge entry.');
        await loadDashboard();
      }
    } finally {
      setBusy(false);
    }
  };

  const filteredWorkers = useMemo(() => {
    const list = data?.workers || [];
    const q = workerSearch.trim().toLowerCase();
    return list.filter((w) => {
      if (workerStatusFilter !== 'all' && w.healthStatus !== workerStatusFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        w.role.toLowerCase().includes(q) ||
        w.id.toLowerCase().includes(q)
      );
    });
  }, [data?.workers, workerSearch, workerStatusFilter]);

  const selectedWorker = useMemo(
    () => (data?.workers || []).find((w) => w.id === selectedWorkerId) || null,
    [data?.workers, selectedWorkerId]
  );

  const pendingApprovalsCount =
    (data?.commandHistory || []).filter((c) => c.status === 'pending_approval').length +
    (data?.proposals || []).filter((p) => p.status === 'proposed').length;

  return (
    <div className="space-y-6 animate-dm-fade-up">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-white flex items-center gap-2.5">
            <Bot className="h-6 w-6 text-[#19BDF2]" />
            <span>AI Command Center</span>
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Central autonomous orchestration for Urdu, Roman Urdu &amp; English commands, specialist workers, approvals, and durable jobs · Version {data?.approvedVersion || 'V 1.1'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={() => void handleRunFullAudit()}
            disabled={busy}
            className="dm-pill-cta min-h-[36px] px-4 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Run All Workers Audit</span>
          </button>
        </div>
      </div>

      {/* Real 8-Service System Health Matrix (Never displays green when unavailable) */}
      {data?.systemHealth?.services && data.systemHealth.services.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {data.systemHealth.services.map((svc) => {
            const dotClass =
              svc.status === 'operational'
                ? 'bg-emerald-400'
                : svc.status === 'degraded'
                  ? 'bg-amber-400'
                  : 'bg-rose-500';
            const borderClass =
              svc.status === 'operational'
                ? 'border-emerald-400/25'
                : svc.status === 'degraded'
                  ? 'border-amber-400/30'
                  : 'border-rose-500/40';
            return (
              <div
                key={svc.id}
                title={svc.detail}
                className={`rounded-xl bg-[#071426]/85 border ${borderClass} px-2.5 py-2 space-y-0.5`}
              >
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full shrink-0 ${dotClass}`} />
                  <span className="text-[10px] font-bold text-white truncate">{svc.name}</span>
                </div>
                <p className="text-[9px] text-slate-400 truncate">{svc.detail}</p>
              </div>
            );
          })}
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="dm-card rounded-2xl p-4">
          <p className="text-[11px] text-slate-400">Registered Workers</p>
          <p className="text-2xl font-display font-bold text-white mt-1">
            {(data?.workers || []).filter((w) => !w.retired).length}
          </p>
        </div>
        <div className="dm-card rounded-2xl p-4">
          <p className="text-[11px] text-slate-400">Pending Approvals</p>
          <p className="text-2xl font-display font-bold text-amber-400 mt-1">
            {pendingApprovalsCount}
          </p>
        </div>
        <div className="dm-card rounded-2xl p-4">
          <p className="text-[11px] text-slate-400">Commands Executed</p>
          <p className="text-2xl font-display font-bold text-[#19BDF2] mt-1">
            {(data?.commandHistory || []).length}
          </p>
        </div>
        <div className="dm-card rounded-2xl p-4">
          <p className="text-[11px] text-slate-400">Durable Jobs Tracked</p>
          <p className="text-2xl font-display font-bold text-emerald-400 mt-1">
            {(data?.jobs || []).length}
          </p>
        </div>
      </div>

      {loadError && (
        <div className="rounded-2xl bg-rose-950/50 border border-rose-400/45 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              void loadDashboard();
              void loadTimers();
            }}
            className="min-h-[32px] px-3 rounded-full bg-rose-500/20 border border-rose-400/50 text-xs font-semibold text-rose-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
        {[
          { id: 'command' as CenterSubTab, label: 'Command Console', icon: <Bot className="h-3.5 w-3.5" /> },
          { id: 'workers' as CenterSubTab, label: 'WORKERS CONTROL CENTER', icon: <Cpu className="h-3.5 w-3.5" /> },
          {
            id: 'discovery' as CenterSubTab,
            label: `Research & Discovery${data?.discoveredCount ? ` (${data.discoveredCount})` : ''}`,
            icon: <Search className="h-3.5 w-3.5" />,
          },
          {
            id: 'timers' as CenterSubTab,
            label: `Timers & Handoffs${timersData ? ` (${timersData.totalOnAir})` : ''}`,
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            id: 'ai_models' as CenterSubTab,
            label: 'AI Providers & Resilience',
            icon: <Sparkles className="h-3.5 w-3.5" />,
          },
          {
            id: 'durations' as CenterSubTab,
            label: 'Episode Durations',
            icon: <Clock className="h-3.5 w-3.5" />,
          },
          {
            id: 'authoritative_schedule' as CenterSubTab,
            label: '8-Drama Schedule Engine',
            icon: <Activity className="h-3.5 w-3.5" />,
          },
          {
            id: 'off_air' as CenterSubTab,
            label: 'Off-Air 8PM–7AM',
            icon: <Activity className="h-3.5 w-3.5" />,
          },
          {
            id: 'approvals' as CenterSubTab,
            label: `Approvals${pendingApprovalsCount > 0 ? ` (${pendingApprovalsCount})` : ''}`,
            icon: <ShieldAlert className="h-3.5 w-3.5" />,
          },
          { id: 'knowledge' as CenterSubTab, label: 'Knowledge', icon: <BookOpen className="h-3.5 w-3.5" /> },
          {
            id: 'tools' as CenterSubTab,
            label: `Tools${timersData?.tools ? ` (${timersData.tools.length})` : ''}`,
            icon: <Wrench className="h-3.5 w-3.5" />,
          },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            className={`min-h-[36px] px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              subTab === tab.id
                ? 'bg-[#19BDF2]/20 border border-[#19BDF2]/60 text-[#19BDF2]'
                : 'bg-[#071426]/80 border border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* 1. COMMAND CONSOLE */}
      {subTab === 'command' && (
        <div className="space-y-5">
          <div className="dm-card rounded-2xl p-5 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void executeCommand(cmdText);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <input
                value={cmdText}
                onChange={(e) => setCmdText(e.target.value)}
                placeholder="Write or speak an instruction in English, Urdu, or Roman Urdu..."
                className="dm-input h-11 flex-1 px-4 rounded-xl text-xs"
              />
              <button
                type="button"
                onClick={handleToggleVoice}
                title="Voice Command Input"
                className={`h-11 w-11 shrink-0 rounded-xl border flex items-center justify-center cursor-pointer ${
                  listening
                    ? 'bg-rose-500/20 border-rose-400 text-rose-300 animate-pulse'
                    : 'bg-[#071426] border-white/15 text-slate-300 hover:text-[#19BDF2]'
                }`}
              >
                {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="submit"
                disabled={busy || !cmdText.trim()}
                className="dm-pill-cta h-11 px-5 rounded-xl text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                <span>Execute</span>
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {QUICK_COMMANDS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void executeCommand(q)}
                  className="px-2.5 py-1 rounded-full bg-white/5 hover:bg-[#19BDF2]/15 border border-white/10 hover:border-[#19BDF2]/40 text-[11px] text-slate-300 hover:text-white cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {lastOutcome && (
            <div className="dm-card rounded-2xl p-5 space-y-3 border border-[#19BDF2]/35">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 font-semibold text-white">
                  {lastOutcome.status === 'pending_approval' ? (
                    <AlertTriangle className="h-4 w-4 text-amber-400" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  )}
                  <span>Task {lastOutcome.taskId}</span>
                  <span className="text-[11px] font-mono text-[#19BDF2]">
                    {lastOutcome.language.toUpperCase()} · {lastOutcome.intent}
                  </span>
                </div>
                <span className="text-[11px] uppercase tracking-wider text-slate-400">
                  {lastOutcome.verificationStatus.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs text-sky-100 leading-relaxed">{lastOutcome.resultSummary}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {lastOutcome.subtasks.map((st) => (
                  <div
                    key={st.id}
                    className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 text-[11px]"
                  >
                    <div className="font-medium text-white">{st.label}</div>
                    <div className="text-slate-400 mt-0.5">
                      {st.worker} · {st.status.replace('_', ' ')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Command History + Durable Jobs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="dm-card rounded-2xl p-4 space-y-3">
              <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-[#19BDF2]" />
                <span>Command History</span>
              </h2>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {(data?.commandHistory || []).length === 0 ? (
                  <p className="text-xs text-slate-400">No commands executed yet.</p>
                ) : (
                  (data?.commandHistory || []).slice(0, 15).map((h) => (
                    <div
                      key={h.taskId}
                      className="rounded-xl bg-[#071426]/75 border border-white/10 p-3 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-white truncate">{h.command}</span>
                        <span className="text-[10px] font-mono text-[#19BDF2] shrink-0">
                          {h.taskId}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-2">{h.resultSummary}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="dm-card rounded-2xl p-4 space-y-3">
              <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-emerald-400" />
                <span>Persistent Background Jobs</span>
              </h2>
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {(data?.jobs || []).length === 0 ? (
                  <p className="text-xs text-slate-400">No durable jobs recorded yet.</p>
                ) : (
                  (data?.jobs || []).slice(0, 15).map((j) => (
                    <div
                      key={j.jobId}
                      className="rounded-xl bg-[#071426]/75 border border-white/10 p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-white truncate">{j.label}</span>
                        <span className="text-[10px] uppercase text-[#19BDF2]">{j.status}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-[#19BDF2]"
                          style={{ width: `${Math.min(100, Math.max(0, j.progress))}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-400 truncate">
                        {j.resultSummary || j.checkpoint || j.jobId}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. WORKERS CONTROL CENTER */}
      {subTab === 'workers' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={workerSearch}
                  onChange={(e) => setWorkerSearch(e.target.value)}
                  placeholder="Search workers by name or role..."
                  className="dm-input h-9 w-full pl-9 pr-3 rounded-xl text-xs"
                />
              </div>
              <select
                value={workerStatusFilter}
                onChange={(e) =>
                  setWorkerStatusFilter(
                    e.target.value as 'all' | 'healthy' | 'paused' | 'retired' | 'error'
                  )
                }
                className="dm-input h-9 px-3 rounded-xl text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="healthy">Healthy</option>
                <option value="paused">Paused</option>
                <option value="error">Error</option>
                <option value="retired">Retired</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateWorker((v) => !v)}
              className="dm-pill-cta min-h-[36px] px-4 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create New Worker</span>
            </button>
          </div>

          {showCreateWorker && (
            <form onSubmit={handleCreateWorker} className="dm-card rounded-2xl p-4 space-y-3">
              <div className="text-xs font-semibold text-white">
                Register Specialist Worker (Duplicate Capability Check &amp; Sandbox Governance Enabled)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  value={newWName}
                  onChange={(e) => setNewWName(e.target.value)}
                  placeholder="Worker Name (e.g. Custom Genre Auditor)"
                  className="dm-input h-9 px-3 rounded-xl text-xs"
                  required
                />
                <input
                  value={newWRole}
                  onChange={(e) => setNewWRole(e.target.value)}
                  placeholder="Role (unique responsibility)"
                  className="dm-input h-9 px-3 rounded-xl text-xs"
                  required
                />
                <select
                  value={newWPriority}
                  onChange={(e) => setNewWPriority(e.target.value as 'low' | 'normal' | 'high')}
                  className="dm-input h-9 px-3 rounded-xl text-xs"
                >
                  <option value="low">Low Priority</option>
                  <option value="normal">Normal Priority</option>
                  <option value="high">High Priority</option>
                </select>
              </div>
              <input
                value={newWDesc}
                onChange={(e) => setNewWDesc(e.target.value)}
                placeholder="Description of what this worker audits or executes..."
                className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px]">
                <label className="space-y-1 text-slate-300">
                  <span>Initial Mode</span>
                  <select
                    value={newWSandbox}
                    onChange={(e) => setNewWSandbox(e.target.value as 'sandbox' | 'active')}
                    className="dm-input h-8 w-full px-2.5 rounded-lg text-xs"
                  >
                    <option value="sandbox">Sandbox (Safe Test First)</option>
                    <option value="active">Active (Production)</option>
                  </select>
                </label>
                <label className="space-y-1 text-slate-300">
                  <span>Rate Limit (Runs/Hour)</span>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={newWMaxRunsPerHour}
                    onChange={(e) => setNewWMaxRunsPerHour(Number(e.target.value) || 12)}
                    className="dm-input h-8 w-full px-2.5 rounded-lg text-xs"
                  />
                </label>
                <label className="space-y-1 text-slate-300">
                  <span>Timeout (ms)</span>
                  <input
                    type="number"
                    min={3000}
                    max={60000}
                    step={1000}
                    value={newWTimeoutMs}
                    onChange={(e) => setNewWTimeoutMs(Number(e.target.value) || 25000)}
                    className="dm-input h-8 w-full px-2.5 rounded-lg text-xs"
                  />
                </label>
              </div>
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-slate-300 block">
                  Authorized Tool Allowlist ({newWTools.length} selected)
                </span>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 rounded-xl bg-[#071426]/80 border border-white/10">
                  {(timersData?.tools || []).map((t) => {
                    const checked = newWTools.includes(t.name);
                    return (
                      <button
                        key={t.name}
                        type="button"
                        onClick={() =>
                          setNewWTools((prev) =>
                            checked ? prev.filter((x) => x !== t.name) : [...prev, t.name]
                          )
                        }
                        className={`px-2 py-0.5 rounded-md text-[10px] font-mono border cursor-pointer ${
                          checked
                            ? 'bg-[#19BDF2]/20 border-[#19BDF2]/60 text-[#19BDF2]'
                            : 'bg-white/5 border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold text-white cursor-pointer"
                >
                  Save Worker
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateWorker(false)}
                  className="dm-row-btn min-h-[34px] px-4 rounded-full text-xs text-slate-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {filteredWorkers.map((w) => {
                const badgeColor =
                  w.healthStatus === 'healthy'
                    ? 'text-emerald-400'
                    : w.healthStatus === 'paused'
                      ? 'text-amber-400'
                      : w.healthStatus === 'error'
                        ? 'text-rose-400'
                        : w.healthStatus === 'retired'
                          ? 'text-slate-500'
                          : 'text-[#38BDF8]';
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setSelectedWorkerId(w.id)}
                    className={`dm-card text-left rounded-2xl p-4 space-y-2 border cursor-pointer transition-colors ${
                      selectedWorkerId === w.id
                        ? 'border-[#19BDF2]/65 bg-[#0EA5E9]/10'
                        : 'border-white/10 hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">{w.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">{w.role}</div>
                      </div>
                      <span className={`text-[10px] font-semibold uppercase ${badgeColor}`}>
                        {w.healthStatus}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 line-clamp-2">
                      {w.lastResultSummary || 'Ready for live execution.'}
                    </p>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                      <span>Runs: {w.runsCount} · Priority: {w.priority}</span>
                      <span>v{w.version}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Individual Worker Control Inspector */}
            <div className="dm-card rounded-2xl p-4 space-y-3 h-fit">
              {!selectedWorker ? (
                <p className="text-xs text-slate-400">
                  Select a worker from the list to inspect its health, permissions, history, and send direct commands.
                </p>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-white">{selectedWorker.name}</h3>
                      <p className="text-[11px] text-slate-400">{selectedWorker.role}</p>
                    </div>
                    <span className="text-[10px] uppercase font-mono text-[#19BDF2]">
                      {selectedWorker.healthStatus}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {!selectedWorker.paused && !selectedWorker.retired && (
                      <button
                        type="button"
                        onClick={() => void handleWorkerControl(selectedWorker.id, 'pause')}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-amber-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pause className="h-3 w-3" />
                        <span>Pause</span>
                      </button>
                    )}
                    {(selectedWorker.paused || selectedWorker.retired) && (
                      <button
                        type="button"
                        onClick={() => void handleWorkerControl(selectedWorker.id, 'resume')}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="h-3 w-3" />
                        <span>Resume</span>
                      </button>
                    )}
                    {!selectedWorker.retired && (
                      <button
                        type="button"
                        onClick={() => void handleWorkerControl(selectedWorker.id, 'retire')}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-slate-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Archive className="h-3 w-3" />
                        <span>Retire</span>
                      </button>
                    )}
                    {selectedWorker.isCustom && selectedWorker.sandboxStatus === 'sandbox' && (
                      <button
                        type="button"
                        onClick={() => void handlePromoteWorker(selectedWorker.id)}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>Promote Active</span>
                      </button>
                    )}
                    {selectedWorker.isCustom && (selectedWorker.versionHistory?.length || 0) >= 2 && (
                      <button
                        type="button"
                        onClick={() => void handleRollbackWorker(selectedWorker.id)}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-[#38BDF8] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Rollback</span>
                      </button>
                    )}
                    {selectedWorker.isCustom && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteCustomWorker(selectedWorker.id)}
                        className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>

                  {selectedWorker.isCustom && (
                    <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center justify-between text-slate-300">
                        <span>Mode: <strong className="text-white uppercase">{selectedWorker.sandboxStatus || 'sandbox'}</strong></span>
                        <span>Version <strong className="font-mono text-[#19BDF2]">v{selectedWorker.version}</strong></span>
                      </div>
                      {selectedWorker.executionPolicy && (
                        <div className="text-[10px] text-slate-400">
                          Limit: {selectedWorker.executionPolicy.maxRunsPerHour}/hr · Timeout: {Math.round(selectedWorker.executionPolicy.timeoutMs / 1000)}s
                        </div>
                      )}
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void executeCommand(directWorkerCmd, selectedWorker.id);
                    }}
                    className="space-y-2"
                  >
                    <label className="text-[11px] font-semibold text-slate-300 block">
                      Direct Command to Worker
                    </label>
                    <div className="flex gap-2">
                      <input
                        value={directWorkerCmd}
                        onChange={(e) => setDirectWorkerCmd(e.target.value)}
                        placeholder="Send direct task..."
                        className="dm-input h-9 flex-1 px-3 rounded-xl text-xs"
                      />
                      <button
                        type="submit"
                        disabled={busy || !directWorkerCmd.trim() || selectedWorker.retired}
                        className="dm-pill-cta h-9 px-3 rounded-xl text-xs text-white cursor-pointer disabled:opacity-50"
                      >
                        Run
                      </button>
                    </div>
                  </form>

                  <div className="space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-300">Responsibilities</div>
                    <ul className="list-disc list-inside text-slate-400 space-y-0.5">
                      {selectedWorker.responsibilities.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </div>

                  {selectedWorker.authorizedTools && selectedWorker.authorizedTools.length > 0 && (
                    <div className="space-y-1 text-[11px]">
                      <div className="font-semibold text-slate-300">Authorized Tool Allowlist</div>
                      <div className="flex flex-wrap gap-1">
                        {selectedWorker.authorizedTools.map((toolName) => (
                          <span
                            key={toolName}
                            className="px-2 py-0.5 rounded bg-[#19BDF2]/10 border border-[#19BDF2]/30 font-mono text-[10px] text-[#38BDF8]"
                          >
                            {toolName}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="space-y-1 text-[11px]">
                    <div className="font-semibold text-slate-300 flex items-center gap-1">
                      <Wrench className="h-3 w-3 text-[#19BDF2]" />
                      <span>Least-Privilege Permissions</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {selectedWorker.permissions.map((perm) => (
                        <span
                          key={perm}
                          className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-slate-300"
                        >
                          {perm}
                        </span>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
          <AiTasksEventBusPanel
            effectiveToken={effectiveToken}
            showNotice={showNotice}
            setErrorMsg={setErrorMsg}
            onRefreshParent={() => {
              void loadDashboard();
              void loadTimers();
            }}
          />
        </div>
      )}

      {/* 2B. RESEARCH & MULTI-PROVIDER DISCOVERY */}
      {subTab === 'discovery' && (
        <AiDiscoveryPanel
          effectiveToken={effectiveToken}
          showNotice={showNotice}
          setErrorMsg={setErrorMsg}
          onRefreshParent={() => {
            void loadDashboard();
            void loadTimers();
          }}
        />
      )}

      {/* 2C. APPROVED 10-DRAMA OFF-AIR SCHEDULER (8:00 PM – 7:00 AM PKT) */}
      {subTab === 'off_air' && (
        <AiOffAirSchedulePanel
          effectiveToken={effectiveToken}
          showNotice={showNotice}
          setErrorMsg={setErrorMsg}
        />
      )}

      {/* 2D. MULTI-MODEL AI PROVIDERS, ROUTING & NETWORK RESILIENCE */}
      {subTab === 'ai_models' && (
        <AiModelProvidersPanel
          effectiveToken={effectiveToken}
          showNotice={showNotice}
          setErrorMsg={setErrorMsg}
          onRefreshParent={() => {
            void loadDashboard();
          }}
        />
      )}

      {/* 2E. EXACT EPISODE DURATION INTELLIGENCE */}
      {subTab === 'durations' && (
        <AiDurationIntelligencePanel
          effectiveToken={effectiveToken}
          showNotice={showNotice}
          setErrorMsg={setErrorMsg}
        />
      )}

      {/* 2F. 8-DRAMA AUTHORITATIVE DAILY SCHEDULE ENGINE */}
      {subTab === 'authoritative_schedule' && (
        <AiAuthoritativeSchedulePanel
          effectiveToken={effectiveToken}
          showNotice={showNotice}
          setErrorMsg={setErrorMsg}
        />
      )}

      {/* 3. APPROVALS & PROPOSALS */}
      {subTab === 'approvals' && (
        <div className="space-y-4">
          <div className="dm-card rounded-2xl p-5 space-y-3">
            <h2 className="text-xs font-semibold text-white">Sensitive Command Approvals</h2>
            {(data?.commandHistory || []).filter((c) => c.requiresApproval).length === 0 ? (
              <p className="text-xs text-slate-400">No sensitive commands awaiting approval.</p>
            ) : (
              (data?.commandHistory || [])
                .filter((c) => c.requiresApproval)
                .map((c) => (
                  <div
                    key={c.taskId}
                    className="rounded-xl bg-[#071426]/80 border border-amber-500/35 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="font-semibold text-white">
                        {c.command}{' '}
                        <span className="text-[10px] text-amber-300">({c.approvalStatus || c.status})</span>
                      </div>
                      <p className="text-[11px] text-slate-400">{c.approvalAffectedRecords}</p>
                    </div>
                    {c.status === 'pending_approval' && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCommandDecision(c.taskId, 'approved')}
                          className="min-h-[32px] px-3 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCommandDecision(c.taskId, 'dismissed')}
                          className="min-h-[32px] px-3 rounded-full bg-white/5 border border-white/15 text-slate-300 text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                          <span>Dismiss</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))
            )}
          </div>

          <div className="dm-card rounded-2xl p-5 space-y-3">
            <h2 className="text-xs font-semibold text-white">
              Continuous Improvement Proposals (Owner-Approved Only)
            </h2>
            {(data?.proposals || []).length === 0 ? (
              <p className="text-xs text-slate-400">Run a worker audit to generate verified proposals.</p>
            ) : (
              (data?.proposals || []).map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl bg-[#071426]/80 border border-white/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <div className="font-semibold text-white">
                      {p.title}{' '}
                      <span className="text-[10px] text-slate-400">
                        ({p.status} · {p.riskLevel} risk)
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">{p.finding}</p>
                    <p className="text-[11px] text-[#38BDF8]">{p.proposedAction}</p>
                  </div>
                  {p.status === 'proposed' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleProposalDecision(p.id, 'approved')}
                        className="min-h-[32px] px-3 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs cursor-pointer"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleProposalDecision(p.id, 'dismissed')}
                        className="min-h-[32px] px-3 rounded-full bg-white/5 border border-white/15 text-slate-300 text-xs cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 4. KNOWLEDGE & RESEARCH */}
      {subTab === 'knowledge' && (
        <div className="space-y-4">
          <form onSubmit={handleAddKnowledge} className="dm-card rounded-2xl p-4 space-y-2.5">
            <div className="text-xs font-semibold text-white">
              Add Verified Operational Knowledge (No Private Credentials Stored)
            </div>
            <input
              value={newKTitle}
              onChange={(e) => setNewKTitle(e.target.value)}
              placeholder="Title (e.g. YouTube retry backoff threshold)"
              className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              required
            />
            <textarea
              value={newKSummary}
              onChange={(e) => setNewKSummary(e.target.value)}
              placeholder="Verified finding or approved procedure..."
              rows={2}
              className="dm-input w-full px-3 py-2 rounded-xl text-xs"
              required
            />
            <button
              type="submit"
              disabled={busy}
              className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold text-white cursor-pointer"
            >
              Save Verified Entry
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(data?.knowledge || []).map((k) => (
              <div key={k.id} className="dm-card rounded-2xl p-4 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">{k.title}</span>
                  <span className="text-[10px] uppercase text-[#19BDF2]">{k.confidence}</span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{k.summary}</p>
                <div className="text-[10px] text-slate-500 flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  <span>{k.source} · {k.category}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* 5. ON-AIR TIMERS & GROUNDED GEMINI RESEARCH (ALL DRAMAS, NO 5-DRAMA LIMIT) */}
      {subTab === 'timers' && (
        <div className="space-y-4">
          <div className="dm-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Clock className="h-4 w-4 text-[#19BDF2]" />
                <span>On-Air Drama Timers &amp; Grounded Research (PKT · 12-Hour AM/PM)</span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Covers ALL published On-Air dramas (no 5-drama limit). TV Broadcast, Official Online Upload, and Expected Availability times are tracked separately and never fabricated.
                {' '}Gemini Search Grounding: <span className={timersData?.searchGroundingAvailable ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>{timersData?.searchGroundingAvailable ? 'Connected' : 'Not configured'}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || timersLoading}
                onClick={() => void handleSyncAllTimers(false)}
                className="dm-row-btn min-h-[34px] px-3.5 rounded-full text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${timersLoading ? 'animate-spin' : ''}`} />
                <span>Sync All On-Air Timers</span>
              </button>
              <button
                type="button"
                disabled={busy || !timersData?.searchGroundingAvailable}
                onClick={() => void handleSyncAllTimers(true)}
                className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Research All Unverified</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="dm-card rounded-2xl p-3.5">
              <p className="text-[11px] text-slate-400">Total On-Air Tracked</p>
              <p className="text-xl font-display font-bold text-white mt-0.5">{timersData?.totalOnAir ?? 0}</p>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <p className="text-[11px] text-slate-400">Verified</p>
              <p className="text-xl font-display font-bold text-emerald-400 mt-0.5">{timersData?.verifiedCount ?? 0}</p>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <p className="text-[11px] text-slate-400">Estimated / Historical</p>
              <p className="text-xl font-display font-bold text-amber-400 mt-0.5">{timersData?.estimatedCount ?? 0}</p>
            </div>
            <div className="dm-card rounded-2xl p-3.5">
              <p className="text-[11px] text-slate-400">Unknown / Pending</p>
              <p className="text-xl font-display font-bold text-slate-300 mt-0.5">{timersData?.unknownCount ?? 0}</p>
            </div>
          </div>

          {timersLoading && !timersData ? (
            <div className="dm-card rounded-2xl p-6 text-center text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin inline mr-2" />
              Loading all On-Air drama timer records...
            </div>
          ) : (timersData?.timers || []).length === 0 ? (
            <div className="dm-card rounded-2xl p-6 text-xs text-slate-400">
              No On-Air drama timer records found yet. Click <strong>Sync All On-Air Timers</strong> to index every eligible On-Air drama.
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {(timersData?.timers || []).map((t) => {
                const targetTime24 = t.expectedAvailabilityTime || t.officialOnlineUploadTime || t.originalTvBroadcastTime || null;
                const countdown = formatCountdownLabel(
                  getNextPktOccurrenceIso(targetTime24),
                  t.verificationStatus
                );
                const statusColor = t.verificationStatus.startsWith('Verified')
                  ? 'text-emerald-300 border-emerald-400/40 bg-emerald-500/15'
                  : t.verificationStatus === 'Estimated' || t.verificationStatus === 'Historically Observed'
                    ? 'text-amber-300 border-amber-400/40 bg-amber-500/15'
                    : t.verificationStatus === 'Conflicting'
                      ? 'text-rose-300 border-rose-400/40 bg-rose-500/15'
                      : 'text-slate-300 border-white/15 bg-white/5';
                const latestEvidence = t.evidence?.[0];
                return (
                  <div key={t.dramaId} className="dm-card rounded-2xl p-4 space-y-3 border border-white/10">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-white truncate">
                          {t.dramaTitle}
                          {t.episodeNumber ? <span className="text-[#19BDF2] text-xs font-mono ml-1.5">Ep {t.episodeNumber}</span> : null}
                        </h3>
                        <p className="text-[11px] text-slate-400">
                          {t.channel}
                          {t.broadcastDays?.length > 0 ? ` · ${t.broadcastDays.join(', ')}` : ' · Days pending verification'}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusColor}`}>
                          {t.verificationStatus}
                        </span>
                        <span className="text-[9px] font-mono uppercase text-slate-400">
                          {t.paused ? 'PAUSED' : t.timerState || 'UNKNOWN'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-2">
                        <div className="text-slate-400 text-[10px]">TV Broadcast</div>
                        <div className="font-mono font-bold text-white mt-0.5">
                          {format24hTo12h(t.originalTvBroadcastTime)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-2">
                        <div className="text-slate-400 text-[10px]">YouTube Upload</div>
                        <div className="font-mono font-bold text-[#7DD3FC] mt-0.5">
                          {format24hTo12h(t.officialOnlineUploadTime)}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#071426]/80 border border-white/10 p-2">
                        <div className="text-slate-400 text-[10px]">Expected Ready</div>
                        <div className="font-mono font-bold text-emerald-300 mt-0.5">
                          {format24hTo12h(t.expectedAvailabilityTime)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-[#19BDF2]">{countdown.label}</span>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(researchingDramaId) || !timersData?.searchGroundingAvailable}
                          onClick={() => void handleResearchSingleDrama(t.dramaId, t.dramaTitle)}
                          className="min-h-[28px] px-2.5 rounded-full bg-[#19BDF2]/15 border border-[#19BDF2]/45 text-[#7DD3FC] text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                        >
                          {researchingDramaId === t.dramaId ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Search className="h-3 w-3" />
                          )}
                          <span>{researchingDramaId === t.dramaId ? 'Researching...' : 'Gemini Research'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const r = await apiFetch(`/api/admin/ai/timers/${encodeURIComponent(t.dramaId)}/handoff-channel`, {
                                method: 'POST',
                                token: effectiveToken,
                              });
                              const p = await safeParseJson<{ ok?: boolean; task?: { taskId: string }; error?: string }>(r);
                              if (!p.ok || !p.data?.ok) setErrorMsg(p.data?.error || p.error || 'Handoff failed.');
                              else {
                                showNotice(`Handed off ${t.dramaTitle} to Channel Worker (Task ${p.data.task?.taskId}).`);
                                await loadTimers();
                                await loadDashboard();
                              }
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="min-h-[28px] px-2.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold cursor-pointer disabled:opacity-40"
                        >
                          Hand off → Channel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            const action = t.paused ? 'resume' : 'pause';
                            setBusy(true);
                            try {
                              const r = await apiFetch(`/api/admin/ai/timers/${encodeURIComponent(t.dramaId)}/control`, {
                                method: 'POST',
                                token: effectiveToken,
                                body: JSON.stringify({ action }),
                              });
                              if (r.ok) {
                                showNotice(`${t.dramaTitle} timer ${action}d.`);
                                await loadTimers();
                              }
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="min-h-[28px] px-2.5 rounded-full bg-white/5 border border-white/15 text-slate-300 text-[10px] cursor-pointer"
                        >
                          {t.paused ? 'Resume' : 'Pause'}
                        </button>
                      </div>
                    </div>

                    {t.lastError && (
                      <p className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-400/30 rounded-lg px-2.5 py-1.5">
                        {t.lastError}
                      </p>
                    )}

                    {latestEvidence && (
                      <div className="rounded-lg bg-[#04101F]/80 border border-white/5 px-2.5 py-2 text-[10px] text-slate-400 space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-slate-300 font-semibold">
                          <span className="truncate">{latestEvidence.sourceName}</span>
                          {latestEvidence.sourceUrl && (
                            <a
                              href={latestEvidence.sourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#19BDF2] inline-flex items-center gap-0.5 shrink-0 hover:underline"
                            >
                              <span>Source</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                        <p className="line-clamp-2">{latestEvidence.summary}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 6. MASTER AI TOOL REGISTRY */}
      {subTab === 'tools' && (
        <div className="space-y-4">
          <div className="dm-card rounded-2xl p-4">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Wrench className="h-4 w-4 text-[#19BDF2]" />
              <span>Typed Master AI Tool Registry ({timersData?.tools?.length || 0})</span>
            </h2>
            <p className="text-[11px] text-slate-400 mt-1">
              Every tool below maps directly to a live, Owner-authorized backend handler with explicit permissions, timeout bounds, and retry semantics.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(timersData?.tools || []).map((tool) => (
              <div key={tool.name} className="dm-card rounded-2xl p-4 space-y-2 border border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-bold text-[#7DD3FC]">{tool.name}</span>
                  <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                    {tool.category}
                  </span>
                </div>
                <p className="text-[11px] text-slate-300 leading-relaxed">{tool.description}</p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400 pt-1">
                  <span>Worker: {tool.responsibleWorker}</span>
                  <span>
                    Timeout: {Math.round(tool.timeoutMs / 1000)}s · {tool.retryable ? 'Retryable' : 'Non-retryable'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {tool.requiredPermissions.map((p) => (
                    <span
                      key={p}
                      className="px-1.5 py-0.5 rounded bg-[#071426] border border-white/10 font-mono text-[10px] text-slate-300"
                    >
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
