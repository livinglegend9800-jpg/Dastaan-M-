import { AlertTriangle, Clock, RefreshCw, Repeat, Save } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';
import type { OffAirDramaProgressRecord } from '../types';

interface DurationAudit {
  totalEpisodes: number;
  verifiedWithRealDuration: number;
  unknownDurationCount: number;
  possibleDefault40mCount: number;
  totalMovies: number;
  moviesWithRealDuration: number;
  moviesUnknownDuration: number;
}

interface ScheduleValidation {
  totalSlots: number;
  exactDurationSlots: number;
  unknownDurationSlots: number;
  overlaps: Array<{ firstId: string; secondId: string; reason: string }>;
  gaps: Array<{ afterId: string; beforeId: string; gapSeconds: number }>;
}

export const LiveOffAirMemoryBar: React.FC<{
  effectiveToken: string;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}> = ({ effectiveToken, showNotice, setErrorMsg }) => {
  const [audit, setAudit] = useState<DurationAudit | null>(null);
  const [validation, setValidation] = useState<ScheduleValidation | null>(null);
  const [items, setItems] = useState<OffAirDramaProgressRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const [aRes, vRes, oRes] = await Promise.all([
        apiFetch('/api/admin/live-broadcast/duration-audit', { token: effectiveToken, skipCache: true }),
        apiFetch('/api/admin/live-broadcast/validate-schedule', { token: effectiveToken, skipCache: true }),
        apiFetch('/api/admin/live-broadcast/off-air-progress', { token: effectiveToken, skipCache: true }),
      ]);
      const [a, v, o] = await Promise.all([
        safeParseJson<{ audit?: DurationAudit }>(aRes),
        safeParseJson<{ validation?: ScheduleValidation }>(vRes),
        safeParseJson<{ items?: OffAirDramaProgressRecord[] }>(oRes),
      ]);
      if (a.ok && a.data?.audit) setAudit(a.data.audit);
      if (v.ok && v.data?.validation) setValidation(v.data.validation);
      if (o.ok && o.data?.items) setItems(o.data.items);
    } finally {
      setLoading(false);
    }
  }, [effectiveToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleBumpEpisode = async (item: OffAirDramaProgressRecord, delta: number) => {
    const nextEp = Math.max(1, (item.currentEpisodeNumber || 1) + delta);
    const resp = await apiFetch(
      `/api/admin/live-broadcast/off-air-progress/${encodeURIComponent(item.contentId)}`,
      {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({
          dramaTitle: item.dramaTitle,
          currentEpisodeNumber: nextEp,
          morningSlotTime: item.morningSlotTime,
          afternoonSlotTime: item.afternoonSlotTime,
          note: `Owner adjusted Off-Air episode cursor to Ep ${nextEp}.`,
        }),
      }
    );
    if (resp.ok) {
      showNotice(`Saved ${item.dramaTitle} Off-Air progress → Ep ${nextEp} (morning + afternoon repeat).`);
      await load();
    } else {
      setErrorMsg('Could not save Off-Air progress update.');
    }
  };

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4 border border-[#19BDF2]/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Repeat className="h-4 w-4 text-[#19BDF2]" />
          <span>PKT Daily Blocks · Second-Accurate Audit · Off-Air Rotation Memory</span>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="dm-row-btn min-h-[30px] px-3 rounded-full text-[11px] text-[#19BDF2] inline-flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Audit</span>
        </button>
      </div>

      {/* Exact PKT Daily Block Reference */}
      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 text-[11px]">
        {[
          { time: '8:00 PM – 1:00 AM', label: 'New On-Air Episodes' },
          { time: '1:00 AM – 7:00 AM', label: 'Old / Off-Air Dramas' },
          { time: '7:00 AM – 8:00 AM', label: 'Catch-up & Flexible' },
          { time: '8:00 AM – 1:00 PM', label: 'Repeat On-Air Eps' },
          { time: '1:00 PM – 8:00 PM', label: 'Off-Air Repeat & Flex' },
        ].map((b) => (
          <div key={b.time} className="rounded-xl bg-[#071426]/80 border border-white/10 p-2.5">
            <div className="font-mono text-[#19BDF2] text-[10px]">{b.time}</div>
            <div className="text-white font-medium mt-0.5">{b.label}</div>
          </div>
        ))}
      </div>

      {audit && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-300 bg-[#071426]/70 border border-white/10 rounded-xl px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5 text-[#19BDF2]" />
            Episodes with verified duration:{' '}
            <strong className="text-emerald-400">{audit.verifiedWithRealDuration}</strong> / {audit.totalEpisodes.toLocaleString()}
          </span>
          <span className="inline-flex items-center gap-1">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            Unknown (no fake 40m): <strong className="text-amber-300">{audit.unknownDurationCount.toLocaleString()}</strong>
          </span>
          {validation && (
            <span>
              Schedule check: <strong className="text-white">{validation.totalSlots}</strong> slots ·{' '}
              <strong className={validation.overlaps.length > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                {validation.overlaps.length} overlaps
              </strong>{' '}
              · {validation.unknownDurationSlots} awaiting exact seconds
            </span>
          )}
        </div>
      )}

      {/* Owner-Approved Off-Air Pool & Permanent Progress */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
        {items.map((item) => (
          <div
            key={item.contentId}
            className="rounded-xl bg-[#071426]/80 border border-white/10 p-3 space-y-2 text-[11px]"
          >
            <div className="font-semibold text-white truncate">{item.dramaTitle}</div>
            <div className="text-slate-400 font-mono text-[10px]">
              AM {item.morningSlotTime} · PM {item.afternoonSlotTime}
            </div>
            <div className="flex items-center justify-between gap-1">
              <span className="text-[#19BDF2] font-semibold">Ep {item.currentEpisodeNumber}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleBumpEpisode(item, -1)}
                  className="h-6 w-6 rounded bg-white/5 hover:bg-white/15 text-slate-200 cursor-pointer"
                  title="Previous episode"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => void handleBumpEpisode(item, 1)}
                  className="h-6 w-6 rounded bg-[#19BDF2]/20 hover:bg-[#19BDF2]/35 text-[#19BDF2] cursor-pointer"
                  title="Next episode"
                >
                  +
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="text-[10px] text-slate-500 flex items-center gap-1">
        <Save className="h-3 w-3" />
        <span>Same episode airs in both Off-Air blocks daily and persists permanently across refreshes.</span>
      </div>
    </div>
  );
};
