import { Calendar, Clock, Loader2, Play, Plus, Search, Tv, Film } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';

interface SearchEpisode {
  id: string;
  title: string;
  seasonNumber: number;
  episodeNumber: number;
  durationSeconds: number;
  playable: boolean;
  isPublished: boolean;
}

interface SearchCatalogItem {
  id: string;
  title: string;
  type: string;
  channelOrStudio: string;
  posterUrl: string;
  releaseStatus: string;
  genres: string[];
  castNames: string[];
  totalEpisodes: number;
  playableEpisodesCount: number;
  averageDurationSeconds: number;
  availability: 'playable' | 'partial' | 'unavailable';
  episodes: SearchEpisode[];
}

interface LiveServerSearchSchedulerProps {
  effectiveToken: string;
  availableChannels: string[];
  onRefreshBroadcast: () => Promise<void>;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)}h ${m % 60}m`;
  return `${m}m`;
}

function getTodayPktDate(): string {
  try {
    const now = new Date();
    const pkt = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    return pkt.toISOString().slice(0, 10);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export const LiveServerSearchScheduler: React.FC<LiveServerSearchSchedulerProps> = ({
  effectiveToken,
  availableChannels,
  onRefreshBroadcast,
  showNotice,
  setErrorMsg,
}) => {
  const [query, setQuery] = useState('');
  const [channel, setChannel] = useState('all');
  const [category, setCategory] = useState('all');
  const [season, setSeason] = useState('');
  const [episodeNumber, setEpisodeNumber] = useState('');
  const [page, setPage] = useState(1);

  const [results, setResults] = useState<SearchCatalogItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  const [selectedItem, setSelectedItem] = useState<SearchCatalogItem | null>(null);
  const [selectedEpisodeId, setSelectedEpisodeId] = useState('');
  const [scheduleDate, setScheduleDate] = useState(getTodayPktDate);
  const [scheduleTime, setScheduleTime] = useState('20:00');
  const [slotTitle, setSlotTitle] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const runSearch = useCallback(
    async (targetPage = 1) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (query.trim()) params.set('q', query.trim());
        if (channel !== 'all') params.set('channel', channel);
        if (category !== 'all') params.set('category', category);
        if (season.trim()) params.set('season', season.trim());
        if (episodeNumber.trim()) params.set('episodeNumber', episodeNumber.trim());
        params.set('page', String(targetPage));
        params.set('limit', '8');

        const res = await apiFetch(`/api/admin/live-broadcast/search-catalog?${params.toString()}`, {
          headers: { Authorization: `Bearer ${effectiveToken}` },
        });
        const parsed = await safeParseJson<{
          ok?: boolean;
          items?: SearchCatalogItem[];
          total?: number;
          totalPages?: number;
          error?: string;
        }>(res);
        const data = parsed.data;
        if (!res.ok || !parsed.ok || !data?.ok) {
          setErrorMsg(data?.error || parsed.error || 'Server-side LIVE catalog search failed.');
          return;
        }
        setResults(data.items || []);
        setTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
        setPage(targetPage);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Search failed.');
      } finally {
        setLoading(false);
      }
    },
    [query, channel, category, season, episodeNumber, effectiveToken, setErrorMsg]
  );

  // Initial load & debounced search
  useEffect(() => {
    const t = setTimeout(() => {
      void runSearch(1);
    }, 260);
    return () => clearTimeout(t);
  }, [runSearch]);

  const handleSelectItem = (item: SearchCatalogItem) => {
    setSelectedItem(item);
    const firstPlayable = item.episodes.find((e) => e.playable) || item.episodes[0];
    setSelectedEpisodeId(firstPlayable?.id || '');
    setSlotTitle(
      firstPlayable
        ? `${item.title} — Ep ${firstPlayable.episodeNumber}`
        : item.title
    );
  };

  const handlePlayOrQueueNow = async (queueOnly: boolean) => {
    if (!selectedEpisodeId) {
      setErrorMsg('Please select a specific episode first.');
      return;
    }
    setBusyAction(queueOnly ? 'queue' : 'play');
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/play-now', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${effectiveToken}`,
        },
        body: JSON.stringify({ episodeId: selectedEpisodeId, queueOnly }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Could not update LIVE playback.');
        return;
      }
      showNotice(
        queueOnly
          ? `Queued "${selectedItem?.title}" to play next on LIVE.`
          : `Now airing "${selectedItem?.title}" on DASTAAN M+ LIVE!`
      );
      await onRefreshBroadcast();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleScheduleForLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedItem || !selectedEpisodeId) {
      setErrorMsg('Select a drama and episode before scheduling for LIVE.');
      return;
    }
    const ep = selectedItem.episodes.find((x) => x.id === selectedEpisodeId);
    setBusyAction('schedule');
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/admin/live-broadcast/schedule', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${effectiveToken}`,
        },
        body: JSON.stringify({
          date: scheduleDate,
          startTime: scheduleTime,
          contentId: selectedItem.id,
          episodeId: selectedEpisodeId,
          label: slotTitle.trim() || `${selectedItem.title} Ep ${ep?.episodeNumber || 1}`,
          durationMinutes: Math.max(5, Math.round((ep?.durationSeconds || selectedItem.averageDurationSeconds || 2400) / 60)),
          enabled: true,
        }),
      });
      const parsed = await safeParseJson<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !parsed.ok || !parsed.data?.ok) {
        setErrorMsg(parsed.data?.error || parsed.error || 'Failed to schedule LIVE slot.');
        return;
      }
      showNotice(`Scheduled "${slotTitle || selectedItem.title}" for LIVE on ${scheduleDate} at ${scheduleTime} PKT.`);
      await onRefreshBroadcast();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to schedule LIVE slot.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="rounded-2xl border border-[#19BDF2]/35 bg-[#081629]/90 p-4 sm:p-5 space-y-4">
      <div className="space-y-1">
        <div className="flex items-center gap-2 text-[#19BDF2]">
          <Search className="h-4 w-4" />
          <h3 className="font-display font-bold text-sm sm:text-base text-white">
            Search Drama &amp; Schedule for LIVE (Server-Side)
          </h3>
        </div>
        <p className="text-xs text-[#8295AD]">
          Search across the full catalog by title, channel, actor name, episode number, season, or category. Select an episode to air immediately, queue next, or schedule on the LIVE 24/7 calendar. Separate from On-Air Timing Calendar.
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
        <div className="relative lg:col-span-2">
          <Search className="h-3.5 w-3.5 text-[#19BDF2] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Drama, Actor, Channel, or Ep..."
            className="w-full rounded-xl bg-[#040D1A] border border-[#19BDF2]/30 pl-9 pr-3 py-2 text-xs text-white placeholder-[#5B6E86]"
          />
        </div>
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
        >
          <option value="all">All Channels</option>
          {availableChannels.map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
        >
          <option value="all">All Categories</option>
          <option value="drama">Dramas</option>
          <option value="on_air">On-Air Dramas</option>
          <option value="movie">Movies</option>
          <option value="romance">Romance</option>
          <option value="family">Family</option>
          <option value="thriller">Thriller</option>
          <option value="comedy">Comedy</option>
        </select>
        <input
          type="number"
          min={1}
          value={season}
          onChange={(e) => setSeason(e.target.value)}
          placeholder="Season #"
          className="rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white placeholder-[#5B6E86]"
        />
        <input
          type="number"
          min={1}
          value={episodeNumber}
          onChange={(e) => setEpisodeNumber(e.target.value)}
          placeholder="Episode #"
          className="rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white placeholder-[#5B6E86]"
        />
      </div>

      {/* Results Grid */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-[11px] text-[#8295AD]">
          <span>
            {loading ? 'Searching server catalog...' : `${total} match${total === 1 ? '' : 'es'} found`}
          </span>
          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => void runSearch(page - 1)}
                className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              >
                Prev
              </button>
              <span className="font-mono">{page}/{totalPages}</span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => void runSearch(page + 1)}
                className="px-2 py-1 rounded bg-white/5 hover:bg-white/10 disabled:opacity-40 cursor-pointer"
              >
                Next
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {results.map((item) => {
            const isSelected = selectedItem?.id === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectItem(item)}
                className={`text-left flex gap-2.5 p-2 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#10294A] border-[#19BDF2]'
                    : 'bg-[#040D1A]/80 border-white/10 hover:border-[#19BDF2]/40'
                }`}
              >
                {item.posterUrl ? (
                  <img
                    src={item.posterUrl}
                    alt={item.title}
                    className="h-16 w-12 rounded-lg object-cover shrink-0 bg-white/5"
                  />
                ) : (
                  <div className="h-16 w-12 rounded-lg bg-white/10 shrink-0 flex items-center justify-center text-[#5B6E86]">
                    {item.type === 'movie' ? <Film className="h-4 w-4" /> : <Tv className="h-4 w-4" />}
                  </div>
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-xs font-bold text-[#DCEBFA] line-clamp-1">{item.title}</p>
                  <p className="text-[10px] text-[#38BDF8] truncate">{item.channelOrStudio}</p>
                  <p className="text-[10px] text-[#8295AD]">
                    {item.playableEpisodesCount}/{item.totalEpisodes} eps · {formatDuration(item.averageDurationSeconds)}
                  </p>
                  <span
                    className={`inline-block text-[9px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      item.availability === 'playable'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : item.availability === 'partial'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-rose-500/20 text-rose-300'
                    }`}
                  >
                    {item.availability}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        {!loading && results.length === 0 && (
          <p className="text-xs text-[#8295AD] text-center py-4 rounded-xl border border-white/5 bg-[#040D1A]/40">
            No matching dramas or episodes found. Try another title, actor, channel, or episode number.
          </p>
        )}
      </div>

      {/* Selected Drama -> Episode Picker -> Play Now / Queue Next / Schedule */}
      {selectedItem && (
        <form
          onSubmit={handleScheduleForLive}
          className="rounded-2xl border border-[#19BDF2]/45 bg-[#0A1C36] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-[#19BDF2] font-bold">
                Selected for LIVE Broadcast
              </p>
              <h4 className="text-sm font-bold text-white">
                {selectedItem.title} — {selectedItem.channelOrStudio}
              </h4>
              {selectedItem.castNames.length > 0 && (
                <p className="text-[10px] text-[#8295AD]">
                  Cast: {selectedItem.castNames.join(', ')}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedItem(null)}
              className="text-xs text-[#8295AD] hover:text-white cursor-pointer"
            >
              Clear
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 lg:col-span-2">
              <span className="text-[11px] text-[#8295AD]">Choose Episode</span>
              <select
                value={selectedEpisodeId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedEpisodeId(id);
                  const ep = selectedItem.episodes.find((x) => x.id === id);
                  if (ep) setSlotTitle(`${selectedItem.title} — Ep ${ep.episodeNumber}`);
                }}
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              >
                {selectedItem.episodes.length === 0 && (
                  <option value="">No episodes available</option>
                )}
                {selectedItem.episodes.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    S{ep.seasonNumber} E{ep.episodeNumber} — {ep.title.slice(0, 48)} ({formatDuration(ep.durationSeconds)})
                    {ep.playable ? '' : ' [Unavailable]'}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD] inline-flex items-center gap-1">
                <Calendar className="h-3 w-3 text-[#19BDF2]" /> LIVE Date (PKT)
              </span>
              <input
                type="date"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                required
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8295AD] inline-flex items-center gap-1">
                <Clock className="h-3 w-3 text-[#19BDF2]" /> Start Time (PKT)
              </span>
              <input
                type="time"
                value={scheduleTime}
                onChange={(e) => setScheduleTime(e.target.value)}
                required
                className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#8295AD]">Slot Label</span>
            <input
              type="text"
              value={slotTitle}
              onChange={(e) => setSlotTitle(e.target.value)}
              className="w-full rounded-xl bg-[#040D1A] border border-white/15 px-3 py-2 text-xs text-white"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={!selectedEpisodeId || busyAction !== null}
              onClick={() => void handlePlayOrQueueNow(false)}
              className="px-4 py-2 rounded-xl bg-[#19BDF2] text-[#041122] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'play' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              <span>Play on LIVE Now</span>
            </button>
            <button
              type="button"
              disabled={!selectedEpisodeId || busyAction !== null}
              onClick={() => void handlePlayOrQueueNow(true)}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'queue' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Queue Next</span>
            </button>
            <button
              type="submit"
              disabled={!selectedEpisodeId || busyAction !== null}
              className="px-4 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/45 text-emerald-200 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'schedule' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              <span>Schedule for LIVE</span>
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
