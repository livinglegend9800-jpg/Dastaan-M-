import React, { useEffect, useMemo, useState } from 'react';
import { Bookmark, Calendar, Clock, Loader2, Tv } from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import type { MediaContent } from '../types';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';

interface CalendarDramaEntry {
  id: string;
  title: string;
  type?: string;
  posterUrl: string;
  channelOrStudio: string;
  releaseStatus: string;
  releaseDate?: string;
  releaseYear?: number;
  dateConfirmed?: boolean;
  broadcastSchedule?: string;
  weeklySchedule?: Array<{ day: string; time?: string }>;
  castNames: string[];
  isSavedByUser: boolean;
}

interface CalendarEpisodeEntry {
  episodeId: string;
  contentId: string;
  dramaTitle: string;
  posterUrl: string;
  channelOrStudio: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  releaseDate: string;
  isSavedByUser: boolean;
}

interface CalendarPromoEntry {
  id: string;
  title: string;
  dramaTitle: string;
  thumbnailUrl: string;
  channelName: string;
  category: string;
  publishedAt?: string;
  linkedContentId?: string;
  isSavedByUser: boolean;
}

interface SmartCalendarPayload {
  upcomingDramas: CalendarDramaEntry[];
  currentlyAiring: CalendarDramaEntry[];
  finishedDramas: CalendarDramaEntry[];
  recentEpisodeReleases: CalendarEpisodeEntry[];
  promoReleases: CalendarPromoEntry[];
  channels?: string[];
}

interface SmartCalendarScreenProps {
  content: MediaContent[];
  authToken?: string | null;
  onOpenContent: (item: MediaContent) => void;
}

type StatusFilter = 'all' | 'on_air' | 'upcoming' | 'finished';

export const SmartCalendarScreen: React.FC<SmartCalendarScreenProps> = ({
  content,
  authToken,
  onOpenContent,
}) => {
  const [data, setData] = useState<SmartCalendarPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [channelFilter, setChannelFilter] = useState<string>('all');

  const contentMap = useMemo(() => new Map(content.map((c) => [c.id, c])), [content]);
  const matchesChannel = (ch?: string) =>
    channelFilter === 'all' || (ch || '').trim().toLowerCase() === channelFilter.toLowerCase();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const resp = await apiFetch('/api/calendar', {
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });
        if (!cancelled && resp.ok) {
          const parsed = await safeParseJson<SmartCalendarPayload>(resp);
          if (parsed.ok && parsed.data) {
            setData(parsed.data);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authToken]);

  const openDramaById = (id: string) => {
    const found = contentMap.get(id);
    if (found) onOpenContent(found);
  };

  const renderDramaCard = (d: CalendarDramaEntry, badgeLabel: string, badgeCls: string) => (
    <button
      key={d.id}
      type="button"
      onClick={() => openDramaById(d.id)}
      className="dm-card dm-card-hover rounded-2xl p-3 flex gap-3 text-left cursor-pointer w-full"
    >
      <div className="w-[74px] aspect-[2/3] shrink-0 rounded-xl overflow-hidden bg-[#071426] border border-white/10">
        {d.posterUrl ? (
          <img
            src={buildResponsiveMediaUrl(d.posterUrl, 320)}
            alt={d.title}
            loading="lazy"
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="h-full w-full flex items-center justify-center">
            <Tv className="h-5 w-5 text-[#19BDF2]/70" />
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0 space-y-1.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-display font-bold text-sm text-white line-clamp-2 leading-tight">
            {d.title}
          </h3>
          {d.isSavedByUser && (
            <Bookmark className="h-3.5 w-3.5 text-[#19BDF2] fill-current shrink-0 mt-0.5" />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className={`px-2 py-0.5 rounded border font-bold uppercase tracking-wider ${badgeCls}`}>
            {badgeLabel}
          </span>
          {d.channelOrStudio && <span className="text-[#8295AD] truncate">{d.channelOrStudio}</span>}
        </div>
        <div className="space-y-0.5 text-[11px] text-[#DCEBFA]">
          <p className="flex items-center gap-1">
            <Clock className="h-3 w-3 text-[#19BDF2] shrink-0" />
            <span className="truncate">
              {Array.isArray(d.weeklySchedule) && d.weeklySchedule.length > 0
                ? d.weeklySchedule
                    .map((w) => (w.time ? `${w.day.slice(0, 3)} ${w.time}` : w.day.slice(0, 3)))
                    .join(', ')
                : d.broadcastSchedule
                  ? d.broadcastSchedule
                  : 'Schedule not announced'}
            </span>
          </p>
          <p className="text-[10px] text-[#8295AD] truncate tabular-nums">
            Premiere:{' '}
            {d.dateConfirmed && d.releaseDate
              ? d.releaseDate
              : d.releaseYear
                ? String(d.releaseYear)
                : 'Not verified'}
          </p>
        </div>
        {d.castNames.length > 0 && (
          <p className="text-[10px] text-[#8295AD] truncate">
            Cast: {d.castNames.join(', ')}
          </p>
        )}
      </div>
    </button>
  );

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Calendar className="h-6 w-6 text-[#19BDF2]" />
            <span>Smart Release Calendar</span>
          </h1>
          <p className="text-xs sm:text-sm text-[#8295AD]">
            Central Release Calendar for verified upcoming Pakistani dramas, currently airing schedules, and weekly broadcast timings.
          </p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'on_air', label: 'On Air' },
              { id: 'upcoming', label: 'Upcoming' },
              { id: 'finished', label: 'Finished' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold border whitespace-nowrap cursor-pointer ${
                statusFilter === f.id
                  ? 'bg-[#19BDF2]/20 border-[#19BDF2] text-white'
                  : 'bg-[#0A1930]/80 border-white/10 text-[#8295AD] hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {data && Array.isArray(data.channels) && data.channels.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setChannelFilter('all')}
            className={`min-h-[30px] px-3 rounded-full text-[11px] font-semibold border whitespace-nowrap cursor-pointer ${
              channelFilter === 'all'
                ? 'bg-[#19BDF2] border-[#19BDF2] text-[#04101F]'
                : 'bg-[#071426]/80 border-white/10 text-[#8295AD] hover:text-white'
            }`}
          >
            All Channels
          </button>
          {data.channels.map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannelFilter(ch)}
              className={`min-h-[30px] px-3 rounded-full text-[11px] font-semibold border whitespace-nowrap cursor-pointer ${
                channelFilter === ch
                  ? 'bg-[#19BDF2] border-[#19BDF2] text-[#04101F]'
                  : 'bg-[#071426]/80 border-white/10 text-[#8295AD] hover:text-white'
              }`}
            >
              {ch}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="dm-card rounded-2xl p-6 flex items-center gap-2 text-xs text-[#DCEBFA]">
          <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
          <span>Loading verified release schedule...</span>
        </div>
      ) : data ? (
        <div className="space-y-7">
          {(statusFilter === 'all' || statusFilter === 'on_air') && data.currentlyAiring.filter((d) => matchesChannel(d.channelOrStudio)).length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Currently On Air</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.currentlyAiring
                  .filter((d) => matchesChannel(d.channelOrStudio))
                  .map((d) =>
                    renderDramaCard(d, 'On Air', 'border-[#19BDF2]/65 bg-[#19BDF2]/10 text-[#19BDF2]')
                  )}
              </div>
            </section>
          )}

          {(statusFilter === 'all' || statusFilter === 'upcoming') && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Upcoming Dramas</h2>
              {data.upcomingDramas.filter((d) => matchesChannel(d.channelOrStudio)).length === 0 ? (
                <p className="text-xs text-[#8295AD]">
                  No upcoming dramas with verified release entries yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {data.upcomingDramas
                    .filter((d) => matchesChannel(d.channelOrStudio))
                    .map((d) =>
                      renderDramaCard(d, 'Upcoming', 'border-amber-400/50 bg-amber-400/10 text-amber-200')
                    )}
                </div>
              )}
            </section>
          )}

          {statusFilter === 'all' && data.recentEpisodeReleases.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Verified Episode Release Dates</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {data.recentEpisodeReleases.slice(0, 12).map((ep) => (
                  <button
                    key={ep.episodeId}
                    type="button"
                    onClick={() => openDramaById(ep.contentId)}
                    className="rounded-xl bg-[#0A1930]/90 border border-white/10 hover:border-[#19BDF2] p-3 text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{ep.dramaTitle}</p>
                      <p className="text-[11px] text-[#8295AD] truncate">
                        S{ep.seasonNumber} E{ep.episodeNumber}
                        {ep.episodeTitle ? ` · ${ep.episodeTitle}` : ''}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-[#19BDF2] shrink-0">
                      {ep.releaseDate}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {(statusFilter === 'all' || statusFilter === 'finished') && data.finishedDramas.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Finished Series</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {data.finishedDramas.slice(0, 12).map((d) =>
                  renderDramaCard(d, 'Finished', 'border-slate-400/40 bg-slate-400/10 text-slate-200')
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        <p className="text-xs text-[#8295AD]">Calendar data is temporarily unavailable.</p>
      )}
    </div>
  );
};
