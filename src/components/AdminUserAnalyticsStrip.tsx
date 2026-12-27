import { CheckCircle2, Clock, RefreshCw, ShieldCheck, Users, X } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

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
  accountStatus: string;
}

interface AnalyticsUsersPayload {
  ok: boolean;
  summary: {
    totalRegisteredUsers: number;
    googleUsers: number;
    appleUsers: number;
    emailUsers: number;
    totalLogins: number;
    activeLast7Days: number;
    returningUsers: number;
  };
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
    accountStatus: string;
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

export const AdminUserAnalyticsStrip: React.FC<{ effectiveToken: string }> = ({ effectiveToken }) => {
  const [payload, setPayload] = useState<AnalyticsUsersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<UserDetailPayload['user'] | null>(null);

  const load = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/analytics/users', { token: effectiveToken, skipCache: true });
      const parsed = await safeParseJson<AnalyticsUsersPayload>(resp);
      if (parsed.ok && parsed.data?.ok) setPayload(parsed.data);
    } finally {
      setLoading(false);
    }
  }, [effectiveToken]);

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

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4 border border-[#19BDF2]/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-[#19BDF2]" />
          <h2 className="font-display font-semibold text-sm text-white">
            Verified User Engagement &amp; Provider Breakdown
          </h2>
          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
            <ShieldCheck className="h-3 w-3" />
            Privacy-Safe (no credentials shown)
          </span>
        </div>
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

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-center">
        {[
          { label: 'Google Users', val: payload.summary.googleUsers },
          { label: 'Apple Users', val: payload.summary.appleUsers },
          { label: 'Email / Other', val: payload.summary.emailUsers },
          { label: 'Total Logins', val: payload.summary.totalLogins },
          { label: 'Active (7d)', val: payload.summary.activeLast7Days },
          { label: 'Returning', val: payload.summary.returningUsers },
        ].map((item) => (
          <div key={item.label} className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
            <div className="text-[10px] text-slate-400">{item.label}</div>
            <div className="text-lg font-display font-bold text-white tabular-nums mt-0.5">
              {item.val}
            </div>
          </div>
        ))}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-[10px] uppercase tracking-wider text-slate-400 border-b border-white/10">
              <th className="py-2 pr-3">Username</th>
              <th className="py-2 pr-3">Provider</th>
              <th className="py-2 pr-3">Logins</th>
              <th className="py-2 pr-3">Favorites</th>
              <th className="py-2 pr-3">Continue</th>
              <th className="py-2 pr-3">Last Active</th>
            </tr>
          </thead>
          <tbody>
            {payload.users.slice(0, 25).map((u) => (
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
                <td className="py-2 pr-3 tabular-nums text-slate-300">{u.favoritesCount}</td>
                <td className="py-2 pr-3 tabular-nums text-slate-300">{u.continueWatchingCount}</td>
                <td className="py-2 pr-3 text-slate-400">
                  {new Date(u.lastActiveAt).toLocaleDateString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
            <div className="grid grid-cols-2 gap-2 text-xs">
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
                <div className="text-white mt-0.5">{new Date(detail.lastLoginAt).toLocaleString()}</div>
              </div>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="font-semibold text-slate-200">
                Favorites ({detail.favorites.length})
              </div>
              {detail.favorites.length === 0 ? (
                <p className="text-slate-400">No favorites saved yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {detail.favorites.slice(0, 12).map((f) => (
                    <span key={f.contentId} className="px-2.5 py-1 rounded-full bg-white/5 text-slate-200 text-[11px]">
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
                    <div key={`${h.contentId}-${i}`} className="flex items-center justify-between text-[11px] bg-[#071426] rounded-lg px-3 py-1.5">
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
