import { Calendar, Clock, Edit3, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

type DayName = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';

const ALL_DAYS: DayName[] = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

interface OnAirTimingSchedule {
  broadcastDays: DayName[];
  broadcastTime: string;
  appReleaseDayOffset: number;
  appReleaseTime: string;
  publicationDelayMinutes: number;
  recurrence: 'weekly' | 'daily';
  nextBroadcastDate?: string;
  nextAppReleaseDate?: string;
  notes?: string;
  updatedAt: string;
}

interface OnAirTimingDramaItem {
  id: string;
  title: string;
  channelOrStudio: string;
  posterUrl: string;
  releaseStatus: string;
  isPublished: boolean;
  broadcastSchedule: string;
  onAirTimingSchedule: OnAirTimingSchedule | null;
  episodeCount: number;
}

interface OnAirTimingCalendarProps {
  adminToken: string;
  onFeedback?: (msg: string) => void;
}

export const OnAirTimingCalendar: React.FC<OnAirTimingCalendarProps> = ({
  adminToken,
  onFeedback,
}) => {
  const [items, setItems] = useState<OnAirTimingDramaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<OnAirTimingDramaItem | null>(null);

  // Form state
  const [recurrence, setRecurrence] = useState<'weekly' | 'daily'>('weekly');
  const [days, setDays] = useState<DayName[]>(['Monday', 'Tuesday']);
  const [broadcastTime, setBroadcastTime] = useState('20:00');
  const [appReleaseTime, setAppReleaseTime] = useState('21:00');
  const [appReleaseDayOffset, setAppReleaseDayOffset] = useState(0);
  const [publicationDelayMinutes, setPublicationDelayMinutes] = useState(60);
  const [nextBroadcastDate, setNextBroadcastDate] = useState('');
  const [nextAppReleaseDate, setNextAppReleaseDate] = useState('');
  const [notes, setNotes] = useState('');

  const loadTimings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/admin/on-air-timings', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await safeParseJson<{ ok?: boolean; items?: OnAirTimingDramaItem[]; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.ok) {
        setError(parsed.data?.error || parsed.error || 'Could not load On-Air timing calendar.');
      } else {
        setItems(parsed.data.items || []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error loading On-Air timings.');
    } finally {
      setLoading(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void loadTimings();
  }, [loadTimings]);

  const openEditor = (item: OnAirTimingDramaItem) => {
    setEditing(item);
    const existing = item.onAirTimingSchedule;
    if (existing) {
      setRecurrence(existing.recurrence || 'weekly');
      setDays(existing.broadcastDays?.length ? existing.broadcastDays : ['Monday']);
      setBroadcastTime(existing.broadcastTime || '20:00');
      setAppReleaseTime(existing.appReleaseTime || '21:00');
      setAppReleaseDayOffset(existing.appReleaseDayOffset ?? 0);
      setPublicationDelayMinutes(existing.publicationDelayMinutes ?? 60);
      setNextBroadcastDate(existing.nextBroadcastDate || '');
      setNextAppReleaseDate(existing.nextAppReleaseDate || '');
      setNotes(existing.notes || '');
    } else {
      setRecurrence('weekly');
      setDays(['Monday', 'Tuesday']);
      setBroadcastTime('20:00');
      setAppReleaseTime('21:00');
      setAppReleaseDayOffset(0);
      setPublicationDelayMinutes(60);
      setNextBroadcastDate('');
      setNextAppReleaseDate('');
      setNotes('');
    }
  };

  const toggleDay = (day: DayName) => {
    setDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (recurrence === 'weekly' && days.length === 0) {
      setError('Select at least one broadcast day for weekly recurrence.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/admin/on-air-timings/${encodeURIComponent(editing.id)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          recurrence,
          broadcastDays: recurrence === 'daily' ? ALL_DAYS : days,
          broadcastTime,
          appReleaseTime,
          appReleaseDayOffset,
          publicationDelayMinutes,
          nextBroadcastDate: nextBroadcastDate || undefined,
          nextAppReleaseDate: nextAppReleaseDate || undefined,
          notes: notes.trim() || undefined,
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.ok) {
        setError(parsed.data?.error || parsed.error || 'Failed to save On-Air timing.');
      } else {
        onFeedback?.(`Saved On-Air timing for "${editing.title}".`);
        setEditing(null);
        await loadTimings();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save timing.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (item: OnAirTimingDramaItem) => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/admin/on-air-timings/${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.ok) {
        setError(parsed.data?.error || parsed.error || 'Failed to remove timing.');
      } else {
        onFeedback?.(`Removed On-Air timing for "${item.title}".`);
        if (editing?.id === item.id) setEditing(null);
        await loadTimings();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove timing.');
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.channelOrStudio.toLowerCase().includes(q)
    );
  }, [items, search]);

  const calendarByDay = useMemo(() => {
    const map = new Map<DayName, OnAirTimingDramaItem[]>();
    for (const d of ALL_DAYS) map.set(d, []);
    for (const item of items) {
      const sched = item.onAirTimingSchedule;
      if (!sched) continue;
      const targetDays = sched.recurrence === 'daily' ? ALL_DAYS : sched.broadcastDays || [];
      for (const day of targetDays) {
        map.get(day)?.push(item);
      }
    }
    return map;
  }, [items]);

  const scheduledCount = useMemo(() => items.filter((i) => i.onAirTimingSchedule).length, [items]);

  return (
    <section className="rounded-2xl border border-[#19BDF2]/25 bg-[#081629]/85 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#19BDF2]">
            <Calendar className="h-4 w-4" />
            <h3 className="font-display font-bold text-sm sm:text-base text-[#DCEBFA]">
              On-Air Drama Timing Calendar
            </h3>
          </div>
          <p className="text-xs text-[#8295AD]">
            Original TV broadcast &amp; expected DASTAAN M+ release timings (PKT) for Auto Sync. Strictly separate from the 24/7 LIVE Broadcast Schedule.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadTimings()}
          disabled={loading}
          className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh ({scheduledCount}/{items.length} scheduled)</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Weekly Calendar Grid View */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2">
        {ALL_DAYS.map((day) => {
          const dayItems = calendarByDay.get(day) || [];
          return (
            <div key={day} className="rounded-xl border border-white/10 bg-[#040D1A]/70 p-2.5 min-h-[96px] flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#19BDF2] uppercase tracking-wider">
                  {day.slice(0, 3)}
                </span>
                <span className="text-[10px] font-mono text-[#8295AD]">{dayItems.length}</span>
              </div>
              {dayItems.length === 0 ? (
                <p className="text-[10px] text-[#5B6E86] italic">No timings</p>
              ) : (
                <div className="space-y-1.5">
                  {dayItems.map((it) => (
                    <button
                      key={`${day}_${it.id}`}
                      type="button"
                      onClick={() => openEditor(it)}
                      className="w-full text-left rounded-lg bg-[#10223D] hover:bg-[#173054] border border-[#19BDF2]/20 p-1.5 cursor-pointer transition-colors"
                    >
                      <p className="text-[10px] font-bold text-[#DCEBFA] truncate">{it.title}</p>
                      <p className="text-[9px] text-[#38BDF8] font-mono">
                        TV {it.onAirTimingSchedule?.broadcastTime} → App {it.onAirTimingSchedule?.appReleaseTime}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Inline Editor Modal/Card */}
      {editing && (
        <form onSubmit={handleSave} className="rounded-2xl border border-[#19BDF2]/50 bg-[#0A1A32] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[#19BDF2] font-bold">
                Edit On-Air Timing
              </p>
              <h4 className="text-sm font-bold text-white">{editing.title} ({editing.channelOrStudio})</h4>
            </div>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="p-1.5 rounded-lg hover:bg-white/10 text-[#8295AD] cursor-pointer"
              aria-label="Close editor"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#8295AD]">Recurrence:</span>
            {(['weekly', 'daily'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setRecurrence(mode)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                  recurrence === mode
                    ? 'bg-[#19BDF2] border-[#19BDF2] text-[#041122]'
                    : 'bg-white/5 border-white/15 text-[#DCEBFA]'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {recurrence === 'weekly' && (
            <div className="flex flex-wrap gap-1.5">
              {ALL_DAYS.map((day) => {
                const active = days.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleDay(day)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${
                      active
                        ? 'bg-[#19BDF2]/20 border-[#19BDF2] text-[#19BDF2]'
                        : 'bg-white/5 border-white/10 text-[#8295AD]'
                    }`}
                  >
                    {day.slice(0, 3)}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD] inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-[#19BDF2]" /> TV Broadcast Time (PKT)
              </span>
              <input
                type="time"
                value={broadcastTime}
                onChange={(e) => setBroadcastTime(e.target.value)}
                required
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD] inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-emerald-400" /> App Release Time (PKT)
              </span>
              <input
                type="time"
                value={appReleaseTime}
                onChange={(e) => setAppReleaseTime(e.target.value)}
                required
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD]">Release Day Offset (days)</span>
              <input
                type="number"
                min={0}
                max={7}
                value={appReleaseDayOffset}
                onChange={(e) => setAppReleaseDayOffset(Number(e.target.value) || 0)}
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD]">Publication Delay (mins)</span>
              <input
                type="number"
                min={0}
                max={1440}
                value={publicationDelayMinutes}
                onChange={(e) => setPublicationDelayMinutes(Number(e.target.value) || 0)}
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD]">Next TV Broadcast Date (optional)</span>
              <input
                type="date"
                value={nextBroadcastDate}
                onChange={(e) => setNextBroadcastDate(e.target.value)}
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD]">Next App Release Date (optional)</span>
              <input
                type="date"
                value={nextAppReleaseDate}
                onChange={(e) => setNextAppReleaseDate(e.target.value)}
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD]">Notes</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g., Double episode Friday"
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#19BDF2] text-[#041122] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Timing</span>
            </button>
            {editing.onAirTimingSchedule && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleRemove(editing)}
                className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove Timing</span>
              </button>
            )}
          </div>
        </form>
      )}

      {/* Searchable On-Air Drama List */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter On-Air dramas by title or channel..."
            className="w-full rounded-xl bg-[#040D1A] border border-white/15 pl-9 pr-3 py-2 text-xs text-white placeholder-[#5B6E86]"
          />
        </div>
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-[#8295AD] py-4">
            <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" /> Loading On-Air dramas...
          </div>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#040D1A]/60">
            {filteredItems.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 p-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  {item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      className="h-10 w-8 rounded object-cover shrink-0 bg-white/5"
                    />
                  ) : (
                    <div className="h-10 w-8 rounded bg-white/10 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#DCEBFA] truncate">{item.title}</p>
                    <p className="text-[11px] text-[#8295AD] truncate">
                      {item.channelOrStudio} · {item.episodeCount} eps
                      {item.onAirTimingSchedule
                        ? ` · ${item.onAirTimingSchedule.recurrence === 'daily' ? 'Daily' : item.onAirTimingSchedule.broadcastDays.map((d) => d.slice(0, 3)).join('/')} ${item.onAirTimingSchedule.broadcastTime} → App ${item.onAirTimingSchedule.appReleaseTime} (+${item.onAirTimingSchedule.publicationDelayMinutes}m)`
                        : ' · Not scheduled yet'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEditor(item)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#19BDF2]/15 hover:bg-[#19BDF2]/25 border border-[#19BDF2]/40 text-[#19BDF2] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>{item.onAirTimingSchedule ? 'Edit' : 'Schedule'}</span>
                  </button>
                  {item.onAirTimingSchedule && (
                    <button
                      type="button"
                      onClick={() => void handleRemove(item)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                      aria-label={`Remove timing for ${item.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
            {filteredItems.length === 0 && (
              <p className="text-xs text-[#8295AD] p-4 text-center">No matching On-Air dramas.</p>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
