import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Film,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

export type AnalyticsDateRange = 'all' | 'today' | 'week' | 'month' | 'custom';

interface UserSummaryRow {
  uid: string;
  displayName: string;
  email: string;
  authProvider: string;
  emailVerified: boolean;
  createdAt: string;
  lastActiveAt: string;
  lastLoginAt: string;
  loginCount: number;
  favoritesCount: number;
  continueWatchingCount: number;
  historyCount: number;
  ratingsCount: number;
  appActiveSeconds?: number;
  watchTimeSeconds?: number;
  rangePlays?: number;
  accountStatus: string;
}

interface DailySeriesPoint {
  date: string;
  appSeconds: number;
  watchSeconds: number;
  plays: number;
  guestActiveSessions: number;
}

interface AnalyticsUsersPayload {
  ok: boolean;
  range?: AnalyticsDateRange;
  page?: number;
  limit?: number;
  totalMatched?: number;
  totalPages?: number;
  summary: {
    totalRegisteredUsers: number;
    googleUsers: number;
    appleUsers: number;
    emailUsers: number;
    totalLogins: number;
    activeNowCount?: number;
    dau?: number;
    wau?: number;
    mau?: number;
    activeLast7Days: number;
    returningUsers: number;
    totalAppActiveSeconds?: number;
    totalWatchTimeSeconds?: number;
    avgAppActiveSeconds?: number;
  };
  dailySeries?: DailySeriesPoint[];
  users: UserSummaryRow[];
}

interface UserDetailPayload {
  ok: boolean;
  user: {
    uid: string;
    displayName: string;
    email: string;
    authProvider: string;
    emailVerified: boolean;
    createdAt: string;
    lastActiveAt: string;
    lastLoginAt: string;
    loginCount: number;
    appActiveSeconds?: number;
    watchTimeSeconds?: number;
    accountStatus: string;
    dailyBreakdown?: Array<{ date: string; appSeconds: number; watchSeconds: number; plays: number }>;
    favorites: Array<{ contentId: string; title: string; addedAt: string }>;
    continueWatching: Array<{
      contentId: string;
      episodeId?: string;
      title: string;
      progressSeconds: number;
      completed: boolean;
      updatedAt: string;
    }>;
    totalRatings: number;
  };
}

function formatDurationCompact(seconds?: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (s === 0) return '0m';
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const remSec = s % 60;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${remSec}s`;
  return `${remSec}s`;
}

export const AdminUserAnalyticsStrip: React.FC<{
  effectiveToken: string;
  onSyncDirectory?: () => Promise<void>;
  syncingDirectory?: boolean;
}> = ({ effectiveToken, onSyncDirectory, syncingDirectory = false }) => {
  const [payload, setPayload] = useState<AnalyticsUsersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<UserDetailPayload['user'] | null>(null);
  const [range, setRange] = useState<AnalyticsDateRange>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        range,
        page: String(page),
        limit: '50',
      });
      if (search.trim()) qs.set('search', search.trim());
      if (range === 'custom') {
        if (startDate) qs.set('startDate', startDate);
        if (endDate) qs.set('endDate', endDate);
      }
      const resp = await apiFetch(`/api/admin/analytics/users?${qs.toString()}`, {
        token: effectiveToken,
        skipCache: true,
      });
      const parsed = await safeParseJson<AnalyticsUsersPayload>(resp);
      if (parsed.ok && parsed.data?.ok) setPayload(parsed.data);
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, range, page, search, startDate, endDate]);

  useEffect(() => {
    void load();
  }, [load]);

  const openDetail = async (uid: string) => {
    const resp = await apiFetch(`/api/admin/analytics/users/${encodeURIComponent(uid)}`, {
      token: effectiveToken,
      skipCache: true,
    });
    const parsed = await safeParseJson<UserDetailPayload>(resp);
    if (parsed.ok && parsed.data?.user) {
      setDetail(parsed.data.user);
    }
  };

  if (!payload) return null;

  const currentPage = payload.page || page;
  const totalPages = payload.totalPages || 1;
  const totalMatched = payload.totalMatched ?? payload.users.length;
  const series = payload.dailySeries || [];

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4 border border-[#19BDF2]/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Users className="h-4 w-4 text-[#19BDF2]" />
          <h2 className="font-display font-semibold text-sm text-white">
            Live User Engagement, Watch Time &amp; Retention Analytics
          </h2>
          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
            <ShieldCheck className="h-3 w-3" />
            Privacy-Safe (no credentials shown)
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onSyncDirectory && (
            <button
              type="button"
              onClick={async () => {
                await onSyncDirectory();
                await load();
              }}
              disabled={syncingDirectory || loading}
              className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-slate-200 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncingDirectory ? 'animate-spin' : ''}`} />
              <span>Sync Google Accounts</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-[#19BDF2] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Date Range & Search Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All Time' },
              { id: 'today', label: 'Today' },
              { id: 'week', label: '7 Days' },
              { id: 'month', label: '30 Days' },
              { id: 'custom', label: 'Custom' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setRange(opt.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${
                range === opt.id
                  ? 'bg-[#0EA5E9] text-white'
                  : 'bg-[#071426] border border-white/10 text-slate-300 hover:border-[#19BDF2]/40'
              }`}
            >
              {opt.label}
            </button>
          ))}
          {range === 'custom' && (
            <div className="flex flex-wrap items-center gap-1.5 ml-1">
              <Calendar className="h-3.5 w-3.5 text-[#38BDF8]" />
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="h-7 px-2 rounded-lg bg-[#071426] border border-white/15 text-[11px] text-white"
              />
              <span className="text-[11px] text-slate-400">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="h-7 px-2 rounded-lg bg-[#071426] border border-white/15 text-[11px] text-white"
              />
            </div>
          )}
        </div>

        <div className="relative w-full lg:w-64">
          <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search username, email, ID..."
            className="w-full h-8 pl-8 pr-3 rounded-full bg-[#071426]/90 border border-white/15 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-[#19BDF2]"
          />
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-center">
        {[
          { label: 'Active Now', val: String(payload.summary.activeNowCount ?? 0), accent: 'text-emerald-400' },
          { label: 'DAU (24h)', val: String(payload.summary.dau ?? 0), accent: 'text-[#38BDF8]' },
          { label: 'WAU (7d)', val: String(payload.summary.wau ?? payload.summary.activeLast7Days), accent: 'text-white' },
          { label: 'MAU (30d)', val: String(payload.summary.mau ?? 0), accent: 'text-white' },
          {
            label: 'App Active Time',
            val: formatDurationCompact(payload.summary.totalAppActiveSeconds),
            accent: 'text-[#38BDF8]',
          },
          {
            label: 'Video Watch Time',
            val: formatDurationCompact(payload.summary.totalWatchTimeSeconds),
            accent: 'text-emerald-300',
          },
          {
            label: 'Google / Email',
            val: `${payload.summary.googleUsers} / ${payload.summary.emailUsers}`,
            accent: 'text-white',
          },
          {
            label: 'Returning',
            val: String(payload.summary.returningUsers),
            accent: 'text-white',
          },
        ].map((item) => (
          <div key={item.label} className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
            <div className="text-[10px] text-slate-400">{item.label}</div>
            <div className={`text-base font-display font-bold tabular-nums mt-0.5 ${item.accent}`}>
              {item.val}
            </div>
          </div>
        ))}
      </div>

      {/* Daily Trend Snapshot (when recorded) */}
      {series.length > 0 && (
        <div className="rounded-xl bg-[#071426]/70 border border-white/10 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-white inline-flex items-center gap-1.5">
              <Activity className="h-3.5 w-3.5 text-[#38BDF8]" />
              Daily App Active vs Video Watch Breakdown ({series.length}d)
            </span>
            <span className="text-[11px] text-slate-400">PKT Date</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-36 overflow-y-auto pr-1">
            {series
              .slice()
              .reverse()
              .slice(0, 12)
              .map((pt) => (
                <div
                  key={pt.date}
                  className="rounded-lg bg-[#060D1A]/80 border border-white/5 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-slate-300">{pt.date}</span>
                  <div className="text-right tabular-nums">
                    <div className="text-[#38BDF8]">App: {formatDurationCompact(pt.appSeconds)}</div>
                    <div className="text-emerald-300">
                      Watch: {formatDurationCompact(pt.watchSeconds)} · {pt.plays}p
                    </div>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Full Paginated User Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/10">
              <th className="py-2 pr-3">Username</th>
              <th className="py-2 pr-3">Provider</th>
              <th className="py-2 pr-3">Logins</th>
              <th className="py-2 pr-3">App Active</th>
              <th className="py-2 pr-3">Watch Time</th>
              <th className="py-2 pr-3">Favorites</th>
              <th className="py-2 pr-3">Continue</th>
              <th className="py-2 pr-3">Last Active</th>
            </tr>
          </thead>
          <tbody>
            {payload.users.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-4 text-center text-slate-400">
                  No users match the selected date filter or search.
                </td>
              </tr>
            ) : (
              payload.users.map((u) => (
                <tr key={u.uid} className="border-b border-white/5 hover:bg-white/[0.03]">
                  <td className="py-2 pr-3">
                    <button
                      type="button"
                      onClick={() => void openDetail(u.uid)}
                      className="font-semibold text-[#38BDF8] hover:underline cursor-pointer"
                    >
                      {u.displayName || 'Member'}
                    </button>
                  </td>
                  <td className="py-2 pr-3 text-slate-300">{u.authProvider}</td>
                  <td className="py-2 pr-3 tabular-nums text-white">{u.loginCount}</td>
                  <td className="py-2 pr-3 tabular-nums text-[#38BDF8]">
                    {formatDurationCompact(u.appActiveSeconds)}
                  </td>
                  <td className="py-2 pr-3 tabular-nums text-emerald-300">
                    {formatDurationCompact(u.watchTimeSeconds)}
                  </td>
                  <td className="py-2 pr-3 tabular-nums text-slate-300">{u.favoritesCount}</td>
                  <td className="py-2 pr-3 tabular-nums text-slate-300">{u.continueWatchingCount}</td>
                  <td className="py-2 pr-3 text-slate-400">
                    {new Date(u.lastActiveAt).toLocaleDateString()}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs text-slate-300">
        <span>
          Showing page {currentPage} of {totalPages} ({totalMatched} matched users)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={currentPage <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="px-3 py-1 rounded-full border border-white/15 hover:border-[#19BDF2] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>Prev</span>
          </button>
          <button
            type="button"
            disabled={currentPage >= totalPages || loading}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="px-3 py-1 rounded-full border border-white/15 hover:border-[#19BDF2] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {detail && (
        <div className="fixed inset-0 z-[130] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card w-full max-w-lg rounded-3xl p-6 space-y-4 border border-[#19BDF2]/40 max-h-[85vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-lg font-bold text-white">{detail.displayName}</h3>
                <p className="text-xs text-slate-400">
                  {detail.authProvider} · Status: {detail.accountStatus} · {detail.loginCount} login(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="h-8 w-8 rounded-full bg-white/5 flex items-center justify-center text-slate-300 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-[#071426] p-3">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 text-emerald-400" /> Created
                </div>
                <div className="text-white mt-0.5">{new Date(detail.createdAt).toLocaleDateString()}</div>
              </div>
              <div className="rounded-xl bg-[#071426] p-3">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Clock className="h-3 w-3 text-[#19BDF2]" /> Last Login
                </div>
                <div className="text-white mt-0.5">{new Date(detail.lastLoginAt).toLocaleDateString()}</div>
              </div>
              <div className="rounded-xl bg-[#071426] p-3">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Activity className="h-3 w-3 text-[#38BDF8]" /> App Active
                </div>
                <div className="text-[#38BDF8] font-semibold mt-0.5 tabular-nums">
                  {formatDurationCompact(detail.appActiveSeconds)}
                </div>
              </div>
              <div className="rounded-xl bg-[#071426] p-3">
                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                  <Film className="h-3 w-3 text-emerald-400" /> Watch Time
                </div>
                <div className="text-emerald-300 font-semibold mt-0.5 tabular-nums">
                  {formatDurationCompact(detail.watchTimeSeconds)}
                </div>
              </div>
            </div>

            {detail.dailyBreakdown && detail.dailyBreakdown.length > 0 && (
              <div className="space-y-1.5 text-xs">
                <div className="font-semibold text-slate-200">Recent Daily Breakdown</div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {detail.dailyBreakdown.slice(0, 10).map((d) => (
                    <div
                      key={d.date}
                      className="flex items-center justify-between text-[11px] bg-[#071426] rounded-lg px-3 py-1.5"
                    >
                      <span className="font-mono text-slate-300">{d.date}</span>
                      <span className="text-slate-200 tabular-nums">
                        App {formatDurationCompact(d.appSeconds)} · Watch{' '}
                        {formatDurationCompact(d.watchSeconds)} · {d.plays} plays
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-slate-200">
                Favorites ({detail.favorites.length})
              </div>
              {detail.favorites.length === 0 ? (
                <p className="text-slate-400">No favorites saved yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {detail.favorites.slice(0, 12).map((f) => (
                    <span
                      key={f.contentId}
                      className="px-2.5 py-1 rounded-full bg-white/5 text-slate-200 text-[11px]"
                    >
                      {f.title}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-slate-200">
                Continue Watching ({detail.continueWatching.length})
              </div>
              {detail.continueWatching.length === 0 ? (
                <p className="text-slate-400">No playback history yet.</p>
              ) : (
                <div className="space-y-1">
                  {detail.continueWatching.slice(0, 10).map((h, i) => (
                    <div
                      key={`${h.contentId}-${i}`}
                      className="flex items-center justify-between text-[11px] bg-[#071426] rounded-lg px-3 py-1.5"
                    >
                      <span className="text-slate-200 truncate">{h.title}</span>
                      <span className="text-[#19BDF2] tabular-nums">
                        {Math.floor(h.progressSeconds / 60)}m {h.progressSeconds % 60}s
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
