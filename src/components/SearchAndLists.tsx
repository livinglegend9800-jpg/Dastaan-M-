import { Bookmark, Clock, Music, Play, Radio, Search, Sparkles, Trash2, Tv, X } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import type { Translations } from '../i18n';
import type {
  AppScreen,
  Episode,
  LiveChannel,
  MediaContent,
  UpcomingPromo,
  WatchHistoryItem,
  WatchlistItem,
} from '../types';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';
import { ContentCard } from './ContentCard';

const RECENT_SEARCHES_KEY = 'dastaan_recent_searches_v1';

interface SearchScreenProps {
  t: Translations;
  content: MediaContent[];
  episodes: Episode[];
  channels: LiveChannel[];
  promos?: UpcomingPromo[];
  watchlist: WatchlistItem[];
  onPlayContent: (item: MediaContent) => void;
  onPlayEpisode: (ep: Episode, parent?: MediaContent) => void;
  onPlayChannel: (ch: LiveChannel) => void;
  onPlayPromo?: (promo: UpcomingPromo) => void;
  onDetails: (item: MediaContent) => void;
  onToggleSave: (item: MediaContent) => void;
}

export const SearchScreen: React.FC<SearchScreenProps> = ({
  t,
  content,
  episodes,
  channels,
  promos = [],
  watchlist,
  onPlayContent,
  onPlayEpisode,
  onPlayChannel,
  onPlayPromo,
  onDetails,
  onToggleSave,
}) => {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterType, setFilterType] = useState<
    'all' | 'drama' | 'movie' | 'ost' | 'episode' | 'promo' | 'channel'
  >('all');
  const [filterChannel, setFilterChannel] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterYear, setFilterYear] = useState<string>('all');
  const [epVisibleLimit, setEpVisibleLimit] = useState(30);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const savedSet = useMemo(() => new Set(watchlist.map((w) => w.contentId)), [watchlist]);
  const contentById = useMemo(() => new Map(content.map((c) => [c.id, c])), [content]);
  const q = debouncedQuery.trim().toLowerCase();

  const saveRecentSearch = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    const next = [clean, ...recentSearches.filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(
      0,
      8
    );
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const channelOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of content) {
      const ch = (item.channelOrStudio || '').trim();
      if (ch) set.add(ch);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [content]);

  const yearOptions = useMemo(() => {
    const set = new Set<number>();
    for (const item of content) {
      if (item.releaseYear && Number.isFinite(item.releaseYear)) set.add(item.releaseYear);
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [content]);

  const hasFacetFilter =
    filterChannel !== 'all' || filterStatus !== 'all' || filterYear !== 'all';

  const matchesMetadata = (item: MediaContent) => {
    if (filterChannel !== 'all' && (item.channelOrStudio || '').trim() !== filterChannel) return false;
    if (filterStatus !== 'all' && (item.releaseStatus || '') !== filterStatus) return false;
    if (filterYear !== 'all' && String(item.releaseYear || '') !== filterYear) return false;
    return true;
  };

  const matchedContent = useMemo(() => {
    if (!q && !hasFacetFilter) return [];
    if (filterType === 'episode' || filterType === 'channel' || filterType === 'promo') return [];
    return content.filter((item) => {
      if (filterType === 'drama' && item.type !== 'drama') return false;
      if (filterType === 'movie' && item.type !== 'movie') return false;
      if (filterType === 'ost' && item.type !== 'ost') return false;
      if (!matchesMetadata(item)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.channelOrStudio.toLowerCase().includes(q) ||
        item.genres.some((g) => g.toLowerCase().includes(q)) ||
        item.cast.some((c) => c.name.toLowerCase().includes(q))
      );
    });
  }, [content, filterType, q, filterChannel, filterStatus, filterYear, hasFacetFilter]);

  const matchedEpisodes = useMemo(() => {
    if (!q || (filterType !== 'all' && filterType !== 'episode')) return [];
    return episodes.filter((ep) => {
      const parent = contentById.get(ep.contentId);
      if (parent && parent.type === 'ost') return false;
      if (parent && !matchesMetadata(parent)) return false;
      return (
        ep.title.toLowerCase().includes(q) ||
        (ep.description && ep.description.toLowerCase().includes(q)) ||
        (parent && parent.title.toLowerCase().includes(q))
      );
    });
  }, [episodes, contentById, filterType, q, filterChannel, filterStatus, filterYear]);

  const matchedPromos = useMemo(() => {
    if (!q || (filterType !== 'all' && filterType !== 'promo')) return [];
    return promos.filter((p) => {
      if (filterChannel !== 'all' && (p.channelName || '').trim() !== filterChannel) return false;
      return (
        p.title.toLowerCase().includes(q) ||
        p.dramaTitle.toLowerCase().includes(q) ||
        (p.channelName && p.channelName.toLowerCase().includes(q)) ||
        (p.description && p.description.toLowerCase().includes(q))
      );
    });
  }, [promos, filterType, q, filterChannel]);

  const matchedChannels = useMemo(() => {
    if (!q || (filterType !== 'all' && filterType !== 'channel')) return [];
    return channels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) || ch.category.toLowerCase().includes(q)
    );
  }, [channels, filterType, q]);

  const popularTitles = useMemo(
    () =>
      [...content]
        .sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))
        .slice(0, 6),
    [content]
  );

  const hasMatches =
    matchedContent.length > 0 ||
    matchedEpisodes.length > 0 ||
    matchedPromos.length > 0 ||
    matchedChannels.length > 0;

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
        {t.nav.search}
      </h1>

      {/* Glowing Search Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveRecentSearch(query);
        }}
        className="relative"
      >
        <Search className="h-5 w-5 text-[#19BDF2] absolute start-4 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setEpVisibleLimit(30);
          }}
          placeholder={t.labels.searchPlaceholder}
          className="w-full min-w-0 h-12 sm:h-14 ps-12 pe-12 rounded-full bg-[#0A1930]/85 backdrop-blur-xl border border-[#19BDF2]/45 focus:border-[#19BDF2] shadow-[inset_0_1px_0_rgba(220,235,250,0.16),0_0_28px_rgba(25,189,242,0.16)] focus:shadow-[inset_0_1px_0_rgba(220,235,250,0.24),0_0_32px_rgba(25,189,242,0.32)] focus:outline-none text-sm sm:text-base text-[#DCEBFA] placeholder:text-[#8295AD]/75 text-start transition-all"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setDebouncedQuery('');
            }}
            aria-label="Clear search"
            className="absolute end-3.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] rounded-full hover:bg-white/10 text-[#8295AD] hover:text-white inline-flex items-center justify-center cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </form>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'drama', label: t.nav.dramas },
            { id: 'movie', label: t.nav.movies },
            { id: 'ost', label: t.nav.osts },
            { id: 'episode', label: t.actions.episodes },
            { id: 'promo', label: t.labels.promos },
            { id: 'channel', label: t.nav.liveChannels },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterType(tab.id)}
            className={`min-h-[38px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-all ${
              filterType === tab.id
                ? 'dm-pill-cta'
                : 'dm-row-btn text-[#8295AD] hover:text-white'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Metadata Filters (Channel, Status, Year — client-side, zero extra API calls) */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Filter by channel"
          value={filterChannel}
          onChange={(e) => setFilterChannel(e.target.value)}
          className="h-9 px-3 rounded-full bg-[#0A1930]/85 border border-white/15 focus:border-[#19BDF2] text-xs text-[#DCEBFA] focus:outline-none cursor-pointer"
        >
          <option value="all">All Channels</option>
          {channelOptions.map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by status"
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="h-9 px-3 rounded-full bg-[#0A1930]/85 border border-white/15 focus:border-[#19BDF2] text-xs text-[#DCEBFA] focus:outline-none cursor-pointer"
        >
          <option value="all">All Statuses</option>
          <option value="on_air">On Air</option>
          <option value="releasing_today">Releasing Today</option>
          <option value="finished">Finished</option>
          <option value="upcoming">Upcoming</option>
        </select>
        <select
          aria-label="Filter by year"
          value={filterYear}
          onChange={(e) => setFilterYear(e.target.value)}
          className="h-9 px-3 rounded-full bg-[#0A1930]/85 border border-white/15 focus:border-[#19BDF2] text-xs text-[#DCEBFA] focus:outline-none cursor-pointer"
        >
          <option value="all">All Years</option>
          {yearOptions.map((yr) => (
            <option key={yr} value={String(yr)}>
              {yr}
            </option>
          ))}
        </select>
        {hasFacetFilter && (
          <button
            type="button"
            onClick={() => {
              setFilterChannel('all');
              setFilterStatus('all');
              setFilterYear('all');
            }}
            className="h-9 px-3 rounded-full text-xs text-[#19BDF2] hover:text-white cursor-pointer"
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* Empty Query State: Popular Searches Showcase + Recent Searches */}
      {!q && !hasFacetFilter ? (
        <div className="space-y-8">
          {recentSearches.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8295AD]">
                  Recent Searches
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setRecentSearches([]);
                    localStorage.removeItem(RECENT_SEARCHES_KEY);
                  }}
                  className="text-xs text-[#C0C7C4] hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setQuery(term);
                      setDebouncedQuery(term);
                    }}
                    className="min-h-[36px] px-4 rounded-full dm-row-btn text-xs text-white hover:text-[#19BDF2] cursor-pointer"
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )}

          {popularTitles.length > 0 ? (
            <div className="space-y-4">
              <h2 className="font-display text-lg font-bold text-white">
                {t.labels.popularSearches}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {popularTitles.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onDetails(item)}
                    className="group rounded-2xl dm-card dm-card-hover overflow-hidden text-left cursor-pointer"
                  >
                    <div className="aspect-[2/3] bg-[radial-gradient(ellipse_at_top,#162C54_0%,#0A1930_60%,#071426_100%)] relative overflow-hidden">
                      {item.posterUrl ? (
                        <img
                          src={buildResponsiveMediaUrl(item.posterUrl, 360)}
                          alt={item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="relative h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.02]"
                        />
                      ) : (
                        <div className="h-full w-full flex items-center justify-center">
                          {item.type === 'ost' ? (
                            <Music className="h-7 w-7 text-[#38BDF8]/75" />
                          ) : (
                            <Tv className="h-7 w-7 text-[#38BDF8]/75" />
                          )}
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-[#060D1A] via-[#060D1A]/70 to-transparent" />
                      <div className="absolute inset-x-0 bottom-0 p-2.5">
                        <p className="font-display font-bold text-xs text-white truncate">
                          {item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                        </p>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="rounded-3xl dm-card p-8 text-center text-sm text-[#C0C0C0]">
              Type a drama, movie, OST, cast member, episode, or channel name to search verified catalog items.
            </div>
          )}
        </div>
      ) : !hasMatches ? (
        <div className="rounded-3xl dm-card p-10 text-center space-y-2">
          <p className="font-display font-bold text-base text-white">{t.labels.noResults}</p>
          <p className="text-xs text-[#C0C0C0]">
            Try searching by channel, genre, OST, or verified title.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {matchedContent.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display font-bold text-lg text-white">
                Titles ({matchedContent.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {matchedContent.slice(0, 60).map((item) => (
                  <ContentCard
                    key={item.id}
                    item={item}
                    t={t}
                    isSaved={savedSet.has(item.id)}
                    onPlay={onPlayContent}
                    onDetails={onDetails}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
            </section>
          )}

          {matchedEpisodes.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display font-bold text-lg text-white">
                {t.actions.episodes} ({matchedEpisodes.length})
              </h2>
              <div className="space-y-2.5">
                {matchedEpisodes.map((ep) => {
                  const parent = contentById.get(ep.contentId);
                  return (
                    <div
                      key={ep.id}
                      onClick={() => onPlayEpisode(ep, parent)}
                      className="p-3.5 rounded-2xl dm-card dm-card-hover flex items-center justify-between gap-4 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-[#38BDF8] font-semibold truncate">
                          {parent?.title || 'Drama'} · S{ep.seasonNumber} E{ep.episodeNumber}
                        </p>
                        <p className="text-sm font-bold text-white truncate">
                          {ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle}
                        </p>
                      </div>
                      <span className="h-10 w-10 rounded-full dm-pill-cta flex items-center justify-center shrink-0">
                        <Play className="h-4 w-4 fill-current ml-0.5" />
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {matchedPromos.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display font-bold text-lg text-white">
                {t.sections.upcomingPromos} ({matchedPromos.length})
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {matchedPromos.slice(0, 24).map((promo) => (
                  <div
                    key={promo.id}
                    role="button"
                    tabIndex={0}
                    data-tv-focusable="true"
                    onClick={() => onPlayPromo?.(promo)}
                    className="p-4 rounded-2xl dm-card dm-card-hover space-y-1.5 cursor-pointer"
                  >
                    <p className="text-xs text-[#38BDF8] font-semibold truncate flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {promo.channelName ? `${promo.channelName} · ` : ''}
                        {promo.dramaTitle}
                      </span>
                    </p>
                    <p className="text-sm font-bold text-white line-clamp-2">{promo.title}</p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {matchedChannels.length > 0 && (
            <section className="space-y-3">
              <h2 className="font-display font-bold text-lg text-white">
                {t.nav.liveChannels} ({matchedChannels.length})
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
                {matchedChannels.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => onPlayChannel(ch)}
                    className="p-4 rounded-2xl dm-card dm-card-hover flex items-center gap-3 text-left cursor-pointer"
                  >
                    <Radio className="h-5 w-5 text-[#38BDF8] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{ch.name}</p>
                      <p className="text-xs text-[#C0C7C4] truncate">{ch.category}</p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};

interface MyListScreenProps {
  t: Translations;
  watchlist: WatchlistItem[];
  history: WatchHistoryItem[];
  content: MediaContent[];
  episodes: Episode[];
  onPlayContent: (item: MediaContent) => void;
  onPlayEpisode: (ep: Episode, parent?: MediaContent) => void;
  onResume: (item: MediaContent, ep: Episode | undefined, resumeSeconds: number) => void;
  onDetails: (item: MediaContent) => void;
  onRemoveItem: (item: WatchlistItem) => void;
  onRemoveHistoryItem: (id: string) => void;
  onNavigate: (screen: AppScreen) => void;
}

export const MyListScreen: React.FC<MyListScreenProps> = ({
  t,
  watchlist,
  history,
  content,
  episodes,
  onPlayContent,
  onPlayEpisode,
  onResume,
  onDetails,
  onRemoveItem,
  onRemoveHistoryItem,
  onNavigate,
}) => {
  const [tab, setTab] = useState<'saved' | 'watched'>('saved');

  const watchedEntries = useMemo(
    () => [...history].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [history]
  );

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
        {t.nav.myList}
      </h1>

      {/* Blue Liquid Glass Segmented Tabs */}
      <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl dm-glass-dock">
        <button
          type="button"
          onClick={() => setTab('saved')}
          className={`min-h-[42px] rounded-xl text-sm font-bold transition-all cursor-pointer ${
            tab === 'saved'
              ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
              : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
          }`}
        >
          {t.labels.savedTab} ({watchlist.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('watched')}
          className={`min-h-[42px] rounded-xl text-sm font-bold transition-all cursor-pointer ${
            tab === 'watched'
              ? 'bg-gradient-to-r from-[#19BDF2]/28 to-[#3978FF]/24 border border-[#19BDF2]/55 text-[#DCEBFA] shadow-[inset_0_1px_0_rgba(220,235,250,0.45),0_0_20px_rgba(25,189,242,0.28)]'
              : 'border border-transparent text-[#8295AD] hover:text-[#DCEBFA]'
          }`}
        >
          {t.labels.watchedTab} ({watchedEntries.length})
        </button>
      </div>

      {tab === 'saved' ? (
        watchlist.length === 0 ? (
          <div className="rounded-3xl dm-card p-10 text-center space-y-4">
            <Bookmark className="h-9 w-9 text-[#38BDF8] mx-auto" />
            <h2 className="font-display text-lg font-bold text-white">
              Your Saved List is Empty
            </h2>
            <p className="text-sm text-[#C0C7C4] max-w-md mx-auto">
              Save dramas, movies, or episodes to quickly find and watch them anytime.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('dramas')}
              className="min-h-[42px] px-6 rounded-full dm-pill-cta font-bold text-xs cursor-pointer"
            >
              Browse {t.nav.dramas}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {watchlist.map((entry) => {
              const item = content.find((c) => c.id === entry.contentId);
              if (!item) return null;
              const ep = entry.episodeId
                ? episodes.find((e) => e.id === entry.episodeId)
                : undefined;
              const title = item.titleConfirmed ? item.title : t.labels.comingSoonTitle;
              return (
                <div
                  key={entry.id}
                  className="p-3.5 rounded-2xl dm-card dm-card-hover flex items-center justify-between gap-4"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    data-tv-focusable="true"
                    onClick={() => onDetails(item)}
                    className="flex items-center gap-4 min-w-0 cursor-pointer flex-1 rounded-xl"
                  >
                    <div className="h-16 w-28 rounded-xl bg-[#0A1930] border border-white/10 overflow-hidden shrink-0">
                      {(ep?.thumbnailUrl || item.backdropUrl || item.posterUrl) && (
                        <img
                          src={ep?.thumbnailUrl || item.backdropUrl || item.posterUrl}
                          alt={title}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain"
                        />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="font-display font-bold text-sm sm:text-base text-white truncate">
                        {title}
                      </p>
                      <p className="text-xs text-[#38BDF8] font-medium truncate">
                        {ep
                          ? `Season ${ep.seasonNumber} · Episode ${ep.episodeNumber}`
                          : item.channelOrStudio || (item.type === 'drama' ? t.nav.dramas : t.nav.movies)}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => (ep ? onPlayEpisode(ep, item) : onPlayContent(item))}
                      aria-label={t.actions.play}
                      className="h-10 w-10 rounded-full dm-pill-cta flex items-center justify-center cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current ml-0.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveItem(entry)}
                      aria-label={t.actions.remove}
                      className="min-h-[40px] min-w-[40px] rounded-full border border-[#C0C7C4]/25 text-[#C0C7C4] hover:text-red-400 hover:border-red-500/40 flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : watchedEntries.length === 0 ? (
        <div className="rounded-3xl dm-card p-10 text-center space-y-2">
          <Clock className="h-9 w-9 text-[#38BDF8] mx-auto" />
          <h2 className="font-display text-lg font-bold text-white">No Watch History Yet</h2>
          <p className="text-sm text-[#C0C7C4]">
            Episodes and movies you start watching will appear here with resume support.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {watchedEntries.map((h) => {
            const item = content.find((c) => c.id === h.contentId);
            if (!item) return null;
            const ep = h.episodeId ? episodes.find((e) => e.id === h.episodeId) : undefined;
            const pct =
              h.durationSeconds > 0
                ? Math.min(100, Math.round((h.progressSeconds / h.durationSeconds) * 100))
                : 0;
            return (
              <div
                key={h.id}
                className="p-3.5 rounded-2xl dm-card dm-card-hover flex items-center justify-between gap-4"
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-tv-focusable="true"
                  onClick={() => onResume(item, ep, h.completed ? 0 : h.progressSeconds)}
                  className="flex items-center gap-4 min-w-0 flex-1 cursor-pointer rounded-xl"
                >
                  <div className="relative h-16 w-28 rounded-xl bg-[#0B172E] border border-white/10 overflow-hidden shrink-0">
                    {(ep?.thumbnailUrl || item.backdropUrl || item.posterUrl) && (
                      <img
                        src={ep?.thumbnailUrl || item.backdropUrl || item.posterUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain"
                      />
                    )}
                    {pct > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                        <div className="h-full bg-[#19BDF2]" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="font-display font-bold text-sm sm:text-base text-white truncate">
                      {item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                    </p>
                    <p className="text-xs text-[#38BDF8] font-medium tabular-nums truncate">
                      {ep ? `S${ep.seasonNumber} E${ep.episodeNumber} · ` : ''}
                      {h.completed ? 'Completed' : `${pct}% watched`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onResume(item, ep, h.completed ? 0 : h.progressSeconds)}
                    aria-label={h.completed ? t.actions.play : t.actions.resume}
                    className="h-10 w-10 rounded-full dm-pill-cta flex items-center justify-center cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveHistoryItem(h.id)}
                    aria-label={t.actions.remove}
                    className="min-h-[40px] min-w-[40px] rounded-full border border-[#C0C7C4]/25 text-[#C0C7C4] hover:text-red-400 hover:border-red-500/40 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface WatchHistoryScreenProps {
  t: Translations;
  onlyInProgress?: boolean;
  history: WatchHistoryItem[];
  content: MediaContent[];
  episodes: Episode[];
  onResume: (item: MediaContent, ep: Episode | undefined, resumeSeconds: number) => void;
  onRemoveItem: (historyId: string) => void;
  onClearAll: () => void;
}

export const WatchHistoryScreen: React.FC<WatchHistoryScreenProps> = ({
  t,
  onlyInProgress = false,
  history,
  content,
  episodes,
  onResume,
  onRemoveItem,
  onClearAll,
}) => {
  const items = useMemo(() => {
    const sorted = [...history].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return onlyInProgress ? sorted.filter((h) => !h.completed && h.progressSeconds > 0) : sorted;
  }, [history, onlyInProgress]);

  return (
    <div className="space-y-6 animate-dm-fade-up">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
          {onlyInProgress ? t.sections.continueWatching : t.sections.watchHistory}
        </h1>
        {items.length > 0 && !onlyInProgress && (
          <button
            type="button"
            onClick={onClearAll}
            className="min-h-[38px] px-4 rounded-full dm-row-btn text-xs font-semibold text-white hover:text-red-300 cursor-pointer"
          >
            {t.actions.clearHistory}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-3xl dm-card p-10 text-center space-y-2">
          <Clock className="h-9 w-9 text-[#38BDF8] mx-auto" />
          <h2 className="font-display text-lg font-bold text-white">
            {onlyInProgress ? 'Nothing to Resume' : 'No Watch History Yet'}
          </h2>
          <p className="text-sm text-[#C0C7C4]">
            Start watching any verified drama or movie and your progress will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((h) => {
            const item = content.find((c) => c.id === h.contentId);
            if (!item) return null;
            const ep = h.episodeId ? episodes.find((e) => e.id === h.episodeId) : undefined;
            const pct =
              h.durationSeconds > 0
                ? Math.min(100, Math.round((h.progressSeconds / h.durationSeconds) * 100))
                : 0;
            return (
              <div
                key={h.id}
                className="p-3.5 rounded-2xl dm-card dm-card-hover flex items-center justify-between gap-4"
              >
                <div
                  role="button"
                  tabIndex={0}
                  data-tv-focusable="true"
                  onClick={() => onResume(item, ep, h.completed ? 0 : h.progressSeconds)}
                  className="flex items-center gap-4 min-w-0 flex-1 cursor-pointer rounded-xl"
                >
                  <div className="relative h-16 w-28 rounded-xl bg-[#0B172E] border border-white/10 overflow-hidden shrink-0">
                    {(ep?.thumbnailUrl || item.backdropUrl || item.posterUrl) && (
                      <img
                        src={ep?.thumbnailUrl || item.backdropUrl || item.posterUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain"
                      />
                    )}
                    {pct > 0 && (
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
                        <div className="h-full bg-[#3978FF]" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 space-y-1">
                    <p className="font-display font-bold text-sm sm:text-base text-white truncate">
                      {item.titleConfirmed ? item.title : t.labels.comingSoonTitle}
                    </p>
                    <p className="text-xs text-[#38BDF8] font-medium tabular-nums truncate">
                      {ep ? `S${ep.seasonNumber} E${ep.episodeNumber} · ` : ''}
                      {h.completed ? 'Completed' : `${pct}% watched`}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onResume(item, ep, h.completed ? 0 : h.progressSeconds)}
                    className="min-h-[40px] px-4 rounded-full dm-pill-cta font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current" />
                    <span>{h.completed ? t.actions.play : t.actions.resume}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveItem(h.id)}
                    aria-label={t.actions.remove}
                    className="min-h-[40px] min-w-[40px] rounded-full border border-[#C0C7C4]/25 text-[#C0C7C4] hover:text-red-400 hover:border-red-500/40 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
