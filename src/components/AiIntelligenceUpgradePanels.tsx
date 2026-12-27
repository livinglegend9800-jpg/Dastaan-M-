import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Film,
  Loader2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

interface PanelProps {
  effectiveToken: string | null;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
  onRefreshParent?: () => void;
}

interface AiProviderUI {
  id: 'gemini' | 'openai' | 'anthropic';
  name: string;
  envVarsRequired: string[];
  configured: boolean;
  status: 'operational' | 'rate_limited' | 'degraded' | 'needs_credentials' | 'error';
  modelsAvailable: string[];
  defaultModel: string;
  circuitState: 'closed' | 'open' | 'half_open';
  circuitOpenUntil: string | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  totalRequests: number;
  successRatePct: number | null;
  avgLatencyMs: number;
  notes: string;
}

interface RoutingConfigUI {
  primaryProvider: 'gemini' | 'openai' | 'anthropic';
  primaryModel: string;
  backupProvider: 'gemini' | 'openai' | 'anthropic' | 'none';
  backupModel: string;
  researchProvider: 'gemini' | 'openai' | 'anthropic';
  researchModel: string;
  verificationProvider: 'gemini' | 'openai' | 'anthropic' | 'none';
  verificationModel: string;
  costPreference: 'balanced' | 'quality' | 'speed';
  autoRoutingEnabled: boolean;
  crossModelVerificationEnabled: boolean;
}

interface ResilienceMetricUI {
  providerId: string;
  circuitState: 'closed' | 'open' | 'half_open';
  totalRequests: number;
  successCount: number;
  failureCount: number;
  retryCount: number;
  timeoutCount: number;
  rateLimitCount: number;
  avgLatencyMs: number;
  lastError: string | null;
}

export const AiModelProvidersPanel: React.FC<PanelProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
  onRefreshParent,
}) => {
  const [providers, setProviders] = useState<AiProviderUI[]>([]);
  const [routing, setRouting] = useState<RoutingConfigUI | null>(null);
  const [resilience, setResilience] = useState<ResilienceMetricUI[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/ai/model-providers', {
        token: effectiveToken,
        includeFirebaseToken: true,
        skipCache: true,
      });
      const json = (await safeParseJson<{
        ok?: boolean;
        aiProviders?: AiProviderUI[];
        routingConfig?: RoutingConfigUI;
        resilience?: ResilienceMetricUI[];
      }>(resp)).data;
      if (resp.ok && json?.ok) {
        setProviders(json.aiProviders || []);
        setRouting(json.routingConfig || null);
        setResilience(json.resilience || []);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load AI provider status.');
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, setErrorMsg]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveRouting = async () => {
    if (!routing) return;
    setSaving(true);
    try {
      const resp = await apiFetch('/api/admin/ai/model-providers/routing', {
        method: 'PUT',
        token: effectiveToken,
        includeFirebaseToken: true,
        body: JSON.stringify(routing),
      });
      const json = (await safeParseJson<{ ok?: boolean; routingConfig?: RoutingConfigUI; aiProviders?: AiProviderUI[] }>(resp)).data;
      if (resp.ok && json?.ok) {
        setRouting(json.routingConfig || routing);
        if (json.aiProviders) setProviders(json.aiProviders);
        showNotice('Model routing configuration saved.');
        onRefreshParent?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save routing config.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetCircuit = async (providerId: string) => {
    try {
      const resp = await apiFetch(`/api/admin/ai/resilience/${encodeURIComponent(providerId)}/reset`, {
        method: 'POST',
        token: effectiveToken,
        includeFirebaseToken: true,
      });
      if (resp.ok) {
        showNotice(`Circuit breaker reset for ${providerId}.`);
        void load();
        onRefreshParent?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset circuit breaker.');
    }
  };

  const statusTone = (status: AiProviderUI['status']) =>
    status === 'operational'
      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
      : status === 'rate_limited'
        ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
        : status === 'needs_credentials'
          ? 'bg-slate-500/15 border-white/15 text-slate-300'
          : 'bg-rose-500/15 border-rose-400/40 text-rose-300';

  return (
    <div className="space-y-4">
      <div className="dm-card rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Multi-Model AI Providers & Failover</h2>
            <p className="text-xs text-slate-400">
              Live server-side provider health. Add provider secrets in Settings &gt; Secrets (keys are never stored or entered in the browser).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="h-9 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {providers.map((p) => (
            <div key={p.id} className="rounded-xl bg-[#071426]/80 border border-white/10 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">{p.name}</div>
                <span className={`px-2 py-0.5 rounded-full text-[10px] border font-semibold ${statusTone(p.status)}`}>
                  {p.status.replace('_', ' ').toUpperCase()}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">{p.notes}</div>
              <div className="grid grid-cols-2 gap-1.5 text-[10px] text-slate-300 pt-1">
                <div>Circuit: <strong className="text-white">{p.circuitState}</strong></div>
                <div>Requests: <strong className="text-white">{p.totalRequests}</strong></div>
                <div>Success: <strong className="text-white">{p.successRatePct ?? '—'}%</strong></div>
                <div>Avg Latency: <strong className="text-white">{p.avgLatencyMs}ms</strong></div>
              </div>
              {p.lastError && (
                <div className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-400/20 rounded-lg p-2 break-words">
                  {p.lastError}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {routing && (
        <div className="dm-card rounded-2xl p-5 space-y-4">
          <h3 className="text-xs font-semibold text-white">Model Routing Preferences</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Primary Provider</span>
              <select
                value={routing.primaryProvider}
                onChange={(e) => setRouting({ ...routing, primaryProvider: e.target.value as RoutingConfigUI['primaryProvider'] })}
                className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI API</option>
                <option value="anthropic">Anthropic API</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Backup Failover</span>
              <select
                value={routing.backupProvider}
                onChange={(e) => setRouting({ ...routing, backupProvider: e.target.value as RoutingConfigUI['backupProvider'] })}
                className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              >
                <option value="openai">OpenAI API</option>
                <option value="gemini">Google Gemini</option>
                <option value="anthropic">Anthropic API</option>
                <option value="none">None</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Research Provider</span>
              <select
                value={routing.researchProvider}
                onChange={(e) => setRouting({ ...routing, researchProvider: e.target.value as RoutingConfigUI['researchProvider'] })}
                className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              >
                <option value="gemini">Google Gemini</option>
                <option value="openai">OpenAI API</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Cost / Speed Mode</span>
              <select
                value={routing.costPreference}
                onChange={(e) => setRouting({ ...routing, costPreference: e.target.value as RoutingConfigUI['costPreference'] })}
                className="dm-input h-9 w-full px-3 rounded-xl text-xs"
              >
                <option value="balanced">Balanced</option>
                <option value="speed">Fastest</option>
                <option value="quality">Highest Quality</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={routing.autoRoutingEnabled}
                onChange={(e) => setRouting({ ...routing, autoRoutingEnabled: e.target.checked })}
              />
              <span>Automatic model routing &amp; failover</span>
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveRouting()}
              className="h-9 px-4 rounded-xl bg-[#19BDF2] text-[#050E1B] font-semibold text-xs cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Routing</span>
            </button>
          </div>
        </div>
      )}

      <div className="dm-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-[#19BDF2]" />
          <h3 className="text-xs font-semibold text-white">Network Resilience &amp; Circuit Breakers</h3>
        </div>
        {resilience.length === 0 ? (
          <p className="text-xs text-slate-400">No external provider calls recorded yet in this telemetry window.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2 pr-3">Provider</th>
                  <th className="py-2 pr-3">Circuit</th>
                  <th className="py-2 pr-3">OK / Fail</th>
                  <th className="py-2 pr-3">Retries</th>
                  <th className="py-2 pr-3">Timeouts / 429</th>
                  <th className="py-2 pr-3">Avg ms</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-slate-200">
                {resilience.map((r) => (
                  <tr key={r.providerId}>
                    <td className="py-2 pr-3 font-medium text-white">{r.providerId}</td>
                    <td className="py-2 pr-3">
                      <span className={r.circuitState === 'open' ? 'text-amber-300 font-semibold' : 'text-emerald-300'}>
                        {r.circuitState.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 pr-3">{r.successCount} / {r.failureCount}</td>
                    <td className="py-2 pr-3">{r.retryCount}</td>
                    <td className="py-2 pr-3">{r.timeoutCount} / {r.rateLimitCount}</td>
                    <td className="py-2 pr-3">{r.avgLatencyMs}ms</td>
                    <td className="py-2 text-right">
                      {r.circuitState !== 'closed' && (
                        <button
                          type="button"
                          onClick={() => void handleResetCircuit(r.providerId)}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] text-white cursor-pointer"
                        >
                          Reset Circuit
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

interface DurationSummaryUI {
  youtubeApiConfigured: boolean;
  totalEpisodes: number;
  episodesWithYouTubeVideoId: number;
  verifiedDurationCount: number;
  estimatedDurationCount: number;
  conflictDurationCount: number;
  unknownDurationCount: number;
  totalMovies: number;
  moviesWithYouTubeVideoId: number;
  moviesWithDuration: number;
  recentEvidence: Array<{
    episodeId: string;
    dramaTitle: string;
    episodeNumber: number;
    youtubeVideoId: string | null;
    durationIso: string | null;
    readableDuration: string;
    verificationState: string;
    source: string;
    note?: string;
  }>;
}

export const AiDurationIntelligencePanel: React.FC<PanelProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [summary, setSummary] = useState<DurationSummaryUI | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [isoInput, setIsoInput] = useState('PT42M18S');
  const [isoResult, setIsoResult] = useState<{ seconds: number | null; readable: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/ai/durations/summary', {
        token: effectiveToken,
        includeFirebaseToken: true,
        skipCache: true,
      });
      const json = (await safeParseJson<{ ok?: boolean } & DurationSummaryUI>(resp)).data;
      if (resp.ok && json?.ok) setSummary(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load duration intelligence summary.');
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, setErrorMsg]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleVerifyBatch = async () => {
    setVerifying(true);
    try {
      const resp = await apiFetch('/api/admin/ai/durations/verify', {
        method: 'POST',
        token: effectiveToken,
        includeFirebaseToken: true,
        body: JSON.stringify({ limit: 50 }),
      });
      const json = (await safeParseJson<{ ok?: boolean; note?: string; verifiedCount?: number; unknownCount?: number }>(resp)).data;
      if (resp.ok && json?.ok) {
        showNotice(json.note || `Verified ${json.verifiedCount || 0}, unknown ${json.unknownCount || 0}.`);
        void load();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Duration batch verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleParseIso = async () => {
    const resp = await apiFetch('/api/admin/ai/durations/parse-iso', {
      method: 'POST',
      token: effectiveToken,
      includeFirebaseToken: true,
      body: JSON.stringify({ iso: isoInput }),
    });
    const json = (await safeParseJson<{ seconds: number | null; readable: string }>(resp)).data;
    if (json) setIsoResult(json);
  };

  return (
    <div className="space-y-4">
      <div className="dm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Exact Episode Duration Intelligence</h2>
            <p className="text-xs text-slate-400">
              Parses official ISO 8601 durations (no generic 60m or 40m fallbacks). Unknown and estimated durations stay strictly labeled.
            </p>
          </div>
          <button
            type="button"
            disabled={verifying}
            onClick={() => void handleVerifyBatch()}
            className="h-9 px-4 rounded-xl bg-[#19BDF2] text-[#050E1B] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />}
            <span>Check Next 50 Episodes</span>
          </button>
        </div>

        {loading || !summary ? (
          <div className="text-xs text-slate-400">Loading duration telemetry...</div>
        ) : (
          <>
            {!summary.youtubeApiConfigured && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3 flex items-start gap-2.5 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <div>
                  <strong>YOUTUBE_API_KEY is not configured.</strong> All {summary.episodesWithYouTubeVideoId.toLocaleString()} episodes and {summary.moviesWithYouTubeVideoId} movies have valid YouTube video IDs ready for exact second-level verification as soon as YOUTUBE_API_KEY is added in Settings &gt; Secrets.
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: 'Verified Duration', value: summary.verifiedDurationCount, tone: 'text-emerald-300' },
                { label: 'Estimated Duration', value: summary.estimatedDurationCount, tone: 'text-amber-300' },
                { label: 'Unknown Duration', value: summary.unknownDurationCount.toLocaleString(), tone: 'text-rose-300' },
                { label: 'Movies w/ Runtime', value: `${summary.moviesWithDuration}/${summary.totalMovies}`, tone: 'text-[#19BDF2]' },
              ].map((stat) => (
                <div key={stat.label} className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
                  <div className="text-[10px] text-slate-400">{stat.label}</div>
                  <div className={`text-lg font-bold ${stat.tone}`}>{stat.value}</div>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
          <span className="text-xs text-slate-400">ISO 8601 Parser Test:</span>
          <input
            value={isoInput}
            onChange={(e) => setIsoInput(e.target.value)}
            className="dm-input h-8 w-36 px-2.5 rounded-lg text-xs"
            placeholder="PT42M18S"
          />
          <button
            type="button"
            onClick={() => void handleParseIso()}
            className="h-8 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-xs text-white cursor-pointer"
          >
            Parse
          </button>
          {isoResult && (
            <span className="text-xs text-emerald-300">
              {isoResult.seconds !== null ? `${isoResult.seconds}s → ${isoResult.readable}` : 'Invalid ISO 8601 duration'}
            </span>
          )}
        </div>
      </div>

      {summary && summary.recentEvidence.length > 0 && (
        <div className="dm-card rounded-2xl p-5 space-y-2">
          <h3 className="text-xs font-semibold text-white">Recent Duration Verification Evidence</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[11px]">
              <thead className="text-slate-400 border-b border-white/10">
                <tr>
                  <th className="py-2 pr-3">Drama / Ep</th>
                  <th className="py-2 pr-3">YouTube ID</th>
                  <th className="py-2 pr-3">ISO</th>
                  <th className="py-2 pr-3">Readable</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-slate-200">
                {summary.recentEvidence.slice(0, 15).map((ev) => (
                  <tr key={ev.episodeId}>
                    <td className="py-2 pr-3 text-white">{ev.dramaTitle} Ep {ev.episodeNumber}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]">{ev.youtubeVideoId || '—'}</td>
                    <td className="py-2 pr-3 font-mono text-[10px]">{ev.durationIso || '—'}</td>
                    <td className="py-2 pr-3">{ev.readableDuration}</td>
                    <td className="py-2 pr-3">
                      <span className={ev.verificationState === 'VERIFIED DURATION' ? 'text-emerald-300' : 'text-amber-300'}>
                        {ev.verificationState}
                      </span>
                    </td>
                    <td className="py-2 text-slate-400">{ev.source}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

interface RotationStatusUI {
  removedPrimary: string;
  secondExcludedTitle: string | null;
  rotationState: 'locked_eight' | 'pending_second_exclusion';
  activeCount: number;
  targetCount: number;
  pendingMessage: string;
  candidates: string[];
  entries: Array<{
    approvedTitle: string;
    inCatalog: boolean;
    contentId: string | null;
    matchedTitle: string | null;
    totalPublishedEpisodes: number;
    verifiedDurationEpisodes: number;
    nextEpisodeNumber: number;
    completionStatus: string;
  }>;
}

interface AuthoritativePlanUI {
  ok: boolean;
  date: string;
  rotationState: string;
  rows: Array<{
    scheduleEntryId: string;
    date: string;
    blockLabel: string;
    contentType: 'drama' | 'movie';
    title: string;
    episodeNumber: number;
    startTime12: string;
    endTime12: string;
    readableRuntime: string;
    durationVerificationStatus: string;
    source: string;
  }>;
  validation: {
    valid: boolean;
    checks: Record<string, boolean>;
    perDramaDailyCounts: Array<{
      title: string;
      morningOldCount: number;
      afternoonOldCount: number;
      totalOldCount: number;
      exceedsQuota: boolean;
    }>;
    violations: string[];
    warnings: string[];
  };
  movieResult?: {
    matchedTitle?: string;
    found: boolean;
    inserted: boolean;
    reason: string;
  };
  notes: string[];
}

export const AiAuthoritativeSchedulePanel: React.FC<PanelProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [rotation, setRotation] = useState<RotationStatusUI | null>(null);
  const [date, setDate] = useState(() => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10));
  const [insertOneMovie, setInsertOneMovie] = useState(true);
  const [movieTitle, setMovieTitle] = useState('');
  const [plan, setPlan] = useState<AuthoritativePlanUI | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);

  const loadRotation = useCallback(async () => {
    try {
      const resp = await apiFetch('/api/admin/ai/rotation', {
        token: effectiveToken,
        includeFirebaseToken: true,
        skipCache: true,
      });
      const json = (await safeParseJson<{ ok?: boolean } & RotationStatusUI>(resp)).data;
      if (resp.ok && json?.ok) setRotation(json);
    } catch {
      // ignore transient error
    }
  }, [effectiveToken]);

  useEffect(() => {
    void loadRotation();
  }, [loadRotation]);

  const handleSetSecondExclusion = async (title: string | null) => {
    const resp = await apiFetch('/api/admin/ai/rotation/second-exclusion', {
      method: 'PUT',
      token: effectiveToken,
      includeFirebaseToken: true,
      body: JSON.stringify({ title }),
    });
    const json = (await safeParseJson<{ ok?: boolean; status?: RotationStatusUI; error?: string }>(resp)).data;
    if (resp.ok && json?.ok && json.status) {
      setRotation(json.status);
      showNotice(
        title
          ? `Excluded "${title}" — exact 8-drama rotation locked.`
          : 'Cleared 2nd exclusion — awaiting selection.'
      );
    } else if (json?.error) {
      setErrorMsg(json.error);
    }
  };

  const handlePreview = async () => {
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/ai/authoritative-schedule/preview', {
        method: 'POST',
        token: effectiveToken,
        includeFirebaseToken: true,
        body: JSON.stringify({
          date,
          insertOneMovie,
          requestedMovieTitle: movieTitle.trim() || null,
        }),
      });
      const json = (await safeParseJson<AuthoritativePlanUI>(resp)).data;
      if (resp.ok && json) setPlan(json);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Preview failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    setApplying(true);
    try {
      const resp = await apiFetch('/api/admin/ai/authoritative-schedule/apply', {
        method: 'POST',
        token: effectiveToken,
        includeFirebaseToken: true,
        body: JSON.stringify({
          date,
          insertOneMovie,
          requestedMovieTitle: movieTitle.trim() || null,
          replaceDate: true,
        }),
      });
      const json = (await safeParseJson<{ ok?: boolean; addedCount?: number; error?: string }>(resp)).data;
      if (resp.ok && json?.ok) {
        showNotice(`Saved ${json.addedCount || 0} validated schedule slots for ${date}.`);
        void loadRotation();
      } else {
        setErrorMsg(json?.error || 'Schedule validation rejected apply.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Apply failed.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-4">
      {rotation && (
        <div className="dm-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">8-Drama Old Drama Rotation Governance</h2>
              <p className="text-xs text-slate-400">{rotation.pendingMessage}</p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
                rotation.rotationState === 'locked_eight'
                  ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-400/40 text-amber-300'
              }`}
            >
              {rotation.rotationState === 'locked_eight' ? '8 / 8 LOCKED' : 'NEEDS 2ND EXCLUSION'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400">Excluded #1:</span>
            <span className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-rose-200">
              {rotation.removedPrimary}
            </span>
            <span className="text-slate-400 ml-2">Excluded #2:</span>
            <select
              value={rotation.secondExcludedTitle || ''}
              onChange={(e) => void handleSetSecondExclusion(e.target.value || null)}
              className="dm-input h-8 px-2.5 rounded-lg text-xs"
            >
              <option value="">Select 2nd drama to exclude...</option>
              {rotation.candidates.map((title) => (
                <option key={title} value={title}>{title}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
            {rotation.entries.map((e) => (
              <div key={e.approvedTitle} className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5 text-[11px] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{e.approvedTitle}</div>
                  <div className="text-[10px] text-slate-400">
                    {e.inCatalog ? `${e.totalPublishedEpisodes} eps · Next Ep ${e.nextEpisodeNumber}` : 'Missing in catalog'}
                  </div>
                </div>
                <span className={`text-[10px] px-2 py-0.5 rounded-full ${e.inCatalog ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-300'}`}>
                  {e.inCatalog ? 'Ready' : 'Missing'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="dm-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs">
            <span className="text-slate-400">Schedule Date (PKT)</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="dm-input h-9 px-3 rounded-xl text-xs"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 h-9 px-3 rounded-xl bg-[#071426]/80 border border-white/10 cursor-pointer">
            <input
              type="checkbox"
              checked={insertOneMovie}
              onChange={(e) => setInsertOneMovie(e.target.checked)}
            />
            <Film className="h-3.5 w-3.5 text-[#19BDF2]" />
            <span>Insert 1 Movie (7–8 AM block)</span>
          </label>
          {insertOneMovie && (
            <input
              value={movieTitle}
              onChange={(e) => setMovieTitle(e.target.value)}
              placeholder="Optional movie title..."
              className="dm-input h-9 px-3 rounded-xl text-xs w-52"
            />
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void handlePreview()}
            className="h-9 px-4 rounded-xl bg-[#19BDF2] text-[#050E1B] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>Generate Authoritative Preview</span>
          </button>
          {plan && (
            <button
              type="button"
              disabled={applying || !plan.validation.valid}
              onClick={() => void handleApply()}
              className="h-9 px-4 rounded-xl bg-emerald-500 text-[#050E1B] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {applying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
              <span>Save Validated Schedule</span>
            </button>
          )}
        </div>

        {plan && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 text-[10px]">
              {Object.entries(plan.validation.checks).map(([k, ok]) => (
                <span
                  key={k}
                  className={`px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                    ok
                      ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-400/30 text-rose-300'
                  }`}
                >
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{k}</span>
                </span>
              ))}
            </div>

            {plan.movieResult && (
              <div className={`text-xs rounded-xl p-2.5 border ${plan.movieResult.inserted ? 'bg-[#19BDF2]/10 border-[#19BDF2]/30 text-cyan-200' : 'bg-amber-500/10 border-amber-400/30 text-amber-200'}`}>
                <strong>Movie Check:</strong> {plan.movieResult.reason}
              </div>
            )}

            {plan.validation.perDramaDailyCounts.length > 0 && (
              <div className="text-[11px] text-slate-300 bg-[#071426]/60 border border-white/10 rounded-xl p-3">
                <strong className="text-white">Per-Drama Daily Quota Audit (Max 1 Morning + 1 Afternoon = 2/day):</strong>{' '}
                {plan.validation.perDramaDailyCounts
                  .map((d) => `${d.title}: ${d.morningOldCount} AM / ${d.afternoonOldCount} PM`)
                  .join(' · ')}
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="text-slate-400 border-b border-white/10">
                  <tr>
                    <th className="py-2 pr-3">Block</th>
                    <th className="py-2 pr-3">Title</th>
                    <th className="py-2 pr-3">Ep</th>
                    <th className="py-2 pr-3">Start</th>
                    <th className="py-2 pr-3">End</th>
                    <th className="py-2 pr-3">Runtime</th>
                    <th className="py-2">Duration Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-slate-200">
                  {plan.rows.map((r) => (
                    <tr key={r.scheduleEntryId}>
                      <td className="py-2 pr-3 text-slate-400">{r.blockLabel}</td>
                      <td className="py-2 pr-3 text-white font-medium">
                        {r.contentType === 'movie' ? '🎬 ' : ''}{r.title}
                      </td>
                      <td className="py-2 pr-3">{r.contentType === 'movie' ? 'Movie' : `Ep ${r.episodeNumber}`}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{r.startTime12}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{r.endTime12}</td>
                      <td className="py-2 pr-3 whitespace-nowrap">{r.readableRuntime}</td>
                      <td className="py-2">
                        <span className={r.durationVerificationStatus === 'VERIFIED DURATION' ? 'text-emerald-300' : 'text-amber-300'}>
                          {r.durationVerificationStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
