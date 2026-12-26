import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import {
  getStartupDiagnostics,
  subscribeStartupDiagnostics,
  type StartupDiagnosticsSnapshot,
} from '../utils/startupDiagnostics';

interface BackendDiagPayload {
  ok: boolean;
  serverBootedAt: string;
  uptimeSeconds: number;
  nodeEnv: string;
  activeSseClients: number;
  memoryMb: { rss: number; heapUsed: number; heapTotal: number };
  catalogCounts: { content: number; episodes: number; promos: number; channels: number };
  statusCounts: { s2xx: number; s3xx: number; s4xx: number; s429: number; s5xx: number };
  totalLoggedRequests: number;
  rateLimitedRecent: Array<{ seq: number; method: string; path: string; status: number; durationMs: number; timestamp: string }>;
  failedRecent: Array<{ seq: number; method: string; path: string; status: number; durationMs: number; timestamp: string }>;
  recentRequests: Array<{ seq: number; method: string; path: string; status: number; durationMs: number; timestamp: string }>;
}

interface OwnerStartupDiagnosticsProps {
  effectiveToken: string | null;
}

export const OwnerStartupDiagnostics: React.FC<OwnerStartupDiagnosticsProps> = ({ effectiveToken }) => {
  const [clientDiag, setClientDiag] = useState<StartupDiagnosticsSnapshot>(() => getStartupDiagnostics());
  const [backendDiag, setBackendDiag] = useState<BackendDiagPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    return subscribeStartupDiagnostics(() => {
      setClientDiag(getStartupDiagnostics());
    });
  }, []);

  const fetchBackendDiag = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const headers: Record<string, string> = {};
      if (effectiveToken) {
        headers.Authorization = `Bearer ${effectiveToken}`;
      }
      const resp = await apiFetch('/api/admin/diagnostics/startup', {
        headers,
        includeFirebaseToken: true,
        maxRetries: 0,
      });
      const parsed = await safeParseJson<BackendDiagPayload>(resp);
      if (!parsed.ok || !parsed.data?.ok) {
        setErrMsg(parsed.error || 'Could not load backend diagnostics.');
        return;
      }
      setBackendDiag(parsed.data);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Diagnostics request failed.');
    } finally {
      setLoading(false);
    }
  }, [effectiveToken]);

  useEffect(() => {
    if (expanded && !backendDiag && !loading) {
      void fetchBackendDiag();
    }
  }, [expanded, backendDiag, loading, fetchBackendDiag]);

  const hasIssues =
    clientDiag.rateLimitHits > 0 ||
    Boolean(clientDiag.failedService) ||
    (backendDiag?.statusCounts.s429 ?? 0) > 0 ||
    (backendDiag?.statusCounts.s5xx ?? 0) > 0;

  return (
    <div className="dm-card rounded-2xl p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {hasIssues ? (
            <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
          )}
          <div>
            <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
              <Activity className="h-3.5 w-3.5 text-[#19BDF2]" />
              <span>Owner Startup &amp; Rate-Limit Diagnostics</span>
            </h3>
            <p className="text-[11px] text-[#8295AD]">
              Private Owner-only log of startup stages, API request timings, retries, and HTTP 429/5xx events (no tokens or secrets shown).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="dm-row-btn min-h-[32px] px-3 rounded-full text-[11px] font-semibold text-white cursor-pointer"
          >
            {expanded ? 'Hide Details' : 'Inspect Startup Logs'}
          </button>
          {expanded && (
            <button
              type="button"
              disabled={loading}
              onClick={() => void fetchBackendDiag()}
              className="dm-pill-cta min-h-[32px] px-3 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              <span>Refresh</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Live Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
        <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
          <p className="text-[10px] text-[#8295AD]">Stage</p>
          <p className="text-xs font-mono font-semibold text-[#19BDF2] truncate">{clientDiag.stage}</p>
        </div>
        <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
          <p className="text-[10px] text-[#8295AD]">Client Requests</p>
          <p className="text-sm font-display font-bold tabular-nums text-white">{clientDiag.totalRequests}</p>
        </div>
        <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
          <p className="text-[10px] text-[#8295AD]">Retries</p>
          <p className="text-sm font-display font-bold tabular-nums text-white">{clientDiag.totalRetries}</p>
        </div>
        <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
          <p className="text-[10px] text-[#8295AD]">Client 429 Hits</p>
          <p className={`text-sm font-display font-bold tabular-nums ${clientDiag.rateLimitHits > 0 ? 'text-amber-300' : 'text-emerald-300'}`}>
            {clientDiag.rateLimitHits}
          </p>
        </div>
        <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
          <p className="text-[10px] text-[#8295AD]">Failed Service</p>
          <p className="text-xs font-mono font-semibold text-white truncate">
            {clientDiag.failedService || 'None'}
          </p>
        </div>
      </div>

      {clientDiag.lastError && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-[11px] text-amber-200">
          Last client error: <span className="font-mono">{clientDiag.lastError}</span>
        </div>
      )}

      {expanded && (
        <div className="space-y-3 pt-2 border-t border-white/10">
          {errMsg && (
            <div className="rounded-xl bg-red-500/10 border border-red-400/30 px-3 py-2 text-[11px] text-red-200">
              {errMsg}
            </div>
          )}

          {/* Client Stage Timeline */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-white">Client Startup Timeline</p>
            <div className="flex flex-wrap gap-1.5">
              {clientDiag.stageHistory.map((step, i) => (
                <span
                  key={`${step.stage}-${i}`}
                  className="px-2 py-1 rounded-lg bg-[#071426]/90 border border-white/10 text-[10px] font-mono text-[#DCEBFA]"
                >
                  {step.stage} <span className="text-[#8295AD]">+{step.atMs}ms</span>
                  {step.note ? <span className="text-[#19BDF2]"> ({step.note})</span> : null}
                </span>
              ))}
            </div>
          </div>

          {/* Client Request Log */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-white">
              Recent Client API Requests ({clientDiag.recentRequests.length})
            </p>
            <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#071426]/90 divide-y divide-white/5">
              {clientDiag.recentRequests.length === 0 ? (
                <p className="px-3 py-2 text-[11px] text-[#8295AD]">No API requests recorded yet.</p>
              ) : (
                clientDiag.recentRequests.slice(0, 25).map((r) => (
                  <div key={r.id} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[10px] font-mono">
                    <div className="min-w-0 truncate text-[#DCEBFA]">
                      <span className="text-[#8295AD]">{r.method}</span> {r.endpoint}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={
                          r.status === 429 || r.status === 'error' || r.status === 'timeout' || (typeof r.status === 'number' && r.status >= 500)
                            ? 'text-amber-300'
                            : r.status === 'cached' || r.status === 'deduped'
                              ? 'text-[#19BDF2]'
                              : 'text-emerald-300'
                        }
                      >
                        {String(r.status)}
                      </span>
                      <span className="text-[#8295AD] tabular-nums">{r.durationMs}ms</span>
                      {r.retries > 0 && <span className="text-amber-300">r:{r.retries}</span>}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Backend Ring Buffer */}
          {backendDiag && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <p className="font-semibold text-white">Backend API Status Counts</p>
                <p className="font-mono text-[10px] text-[#8295AD]">
                  up {backendDiag.uptimeSeconds}s · {backendDiag.nodeEnv} · SSE {backendDiag.activeSseClients} · RSS {backendDiag.memoryMb.rss}MB
                </p>
              </div>
              <div className="grid grid-cols-5 gap-2 text-center text-[10px] font-mono">
                <div className="rounded-lg bg-[#071426]/90 border border-white/10 py-1.5">
                  <span className="text-[#8295AD]">2xx</span>{' '}
                  <strong className="text-emerald-300">{backendDiag.statusCounts.s2xx}</strong>
                </div>
                <div className="rounded-lg bg-[#071426]/90 border border-white/10 py-1.5">
                  <span className="text-[#8295AD]">3xx</span>{' '}
                  <strong className="text-white">{backendDiag.statusCounts.s3xx}</strong>
                </div>
                <div className="rounded-lg bg-[#071426]/90 border border-white/10 py-1.5">
                  <span className="text-[#8295AD]">4xx</span>{' '}
                  <strong className="text-white">{backendDiag.statusCounts.s4xx}</strong>
                </div>
                <div className="rounded-lg bg-[#071426]/90 border border-white/10 py-1.5">
                  <span className="text-[#8295AD]">429</span>{' '}
                  <strong className={backendDiag.statusCounts.s429 > 0 ? 'text-amber-300' : 'text-emerald-300'}>
                    {backendDiag.statusCounts.s429}
                  </strong>
                </div>
                <div className="rounded-lg bg-[#071426]/90 border border-white/10 py-1.5">
                  <span className="text-[#8295AD]">5xx</span>{' '}
                  <strong className={backendDiag.statusCounts.s5xx > 0 ? 'text-red-300' : 'text-emerald-300'}>
                    {backendDiag.statusCounts.s5xx}
                  </strong>
                </div>
              </div>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#071426]/90 divide-y divide-white/5">
                {backendDiag.recentRequests.slice(0, 25).map((r) => (
                  <div key={r.seq} className="px-3 py-1.5 flex items-center justify-between gap-2 text-[10px] font-mono">
                    <div className="min-w-0 truncate text-[#DCEBFA]">
                      <span className="text-[#8295AD]">{r.method}</span> {r.path}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={r.status === 429 || r.status >= 500 ? 'text-amber-300' : 'text-emerald-300'}>
                        {r.status}
                      </span>
                      <span className="text-[#8295AD] tabular-nums">{r.durationMs}ms</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
