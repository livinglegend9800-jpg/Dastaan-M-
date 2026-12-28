import {
  Bookmark,
  Clock,
  Film,
  Grid,
  Home,
  Play,
  Radio,
  Search,
  Tv,
  User,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveChannel, MediaContent, WatchHistoryItem, WatchlistItem } from '../types';
import { BrandLogo } from './BrandLogo';

export type TvTab =
  | 'home'
  | 'dramas'
  | 'movies'
  | 'live'
  | 'categories'
  | 'favorites'
  | 'continue_watching'
  | 'search'
  | 'profile';

interface TvShellProps {
  content: MediaContent[];
  channels: LiveChannel[];
  bannerIds: string[];
  watchlist: WatchlistItem[];
  history: WatchHistoryItem[];
  displayName: string;
  onSelectContent: (item: MediaContent) => void;
  onPlayContent: (item: MediaContent) => void;
  onPlayChannel: (ch: LiveChannel) => void;
  onExitTvMode: () => void;
  onOpenProfile: () => void;
}

const TV_KEYBOARD_ROWS = [
  ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
  ['K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T'],
  ['U', 'V', 'W', 'X', 'Y', 'Z', '0', '1', '2', '3'],
  ['4', '5', '6', '7', '8', '9', 'SPACE', 'DEL', 'CLEAR'],
];

const TV_CATEGORIES = [
  'All',
  'Geo Entertainment',
  'ARY Digital',
  'HUM TV',
  'Green TV',
  'Romantic',
  'Thriller',
  'Family',
  'Comedy',
];

/**
 * Full Android TV / Google TV Interface with unified DPAD Arrow Up/Down/Left/Right, OK/Enter,
 * and Back/Escape navigation, scrollIntoView card alignment, focus memory, overscan safe margins,
 * and all 9 core Dastaan M+ sections.
 */
export const TvShell: React.FC<TvShellProps> = ({
  content,
  channels,
  bannerIds,
  watchlist,
  history,
  displayName,
  onSelectContent,
  onPlayContent,
  onPlayChannel,
  onExitTvMode,
  onOpenProfile,
}) => {
  const [tab, setTab] = useState<TvTab>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [focusRow, setFocusRow] = useState(0); // 0 = nav bar + Exit button
  const [focusCol, setFocusCol] = useState(0);
  const focusMemoryRef = useRef<Partial<Record<TvTab, { row: number; col: number }>>>({});
  const containerRef = useRef<HTMLDivElement>(null);

  const navTabs: { id: TvTab; label: string; icon: React.ReactNode }[] = useMemo(
    () => [
      { id: 'home', label: 'Home', icon: <Home className="h-4 w-4" /> },
      { id: 'dramas', label: 'Dramas', icon: <Tv className="h-4 w-4" /> },
      { id: 'movies', label: 'Movies', icon: <Film className="h-4 w-4" /> },
      { id: 'live', label: 'LIVE', icon: <Radio className="h-4 w-4" /> },
      { id: 'categories', label: 'Categories', icon: <Grid className="h-4 w-4" /> },
      { id: 'favorites', label: 'Favorites', icon: <Bookmark className="h-4 w-4" /> },
      { id: 'continue_watching', label: 'Continue', icon: <Clock className="h-4 w-4" /> },
      { id: 'search', label: 'Search', icon: <Search className="h-4 w-4" /> },
      { id: 'profile', label: displayName || 'Profile', icon: <User className="h-4 w-4" /> },
    ],
    [displayName]
  );

  const published = useMemo(() => content.filter((c) => c.isPublished), [content]);
  const featured = useMemo(() => {
    const idSet = new Set(bannerIds);
    const list = published.filter((c) => idSet.has(c.id));
    return list.length > 0 ? list : published.slice(0, 8);
  }, [published, bannerIds]);

  const dramas = useMemo(() => published.filter((c) => c.type === 'drama'), [published]);
  const onAirDramas = useMemo(() => dramas.filter((d) => d.releaseStatus === 'on_air'), [dramas]);
  const movies = useMemo(() => published.filter((c) => c.type === 'movie'), [published]);

  const favoriteItems = useMemo(() => {
    const idSet = new Set(watchlist.map((w) => w.contentId));
    return published.filter((c) => idSet.has(c.id));
  }, [published, watchlist]);

  const continueItems = useMemo(() => {
    const seen = new Set<string>();
    const out: MediaContent[] = [];
    const sorted = [...history].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    for (const h of sorted) {
      if (h.completed || seen.has(h.contentId)) continue;
      const item = published.find((c) => c.id === h.contentId);
      if (item) {
        seen.add(h.contentId);
        out.push(item);
      }
    }
    return out;
  }, [published, history]);

  const categoryFiltered = useMemo(() => {
    if (selectedCategory === 'All') return published.slice(0, 24);
    const q = selectedCategory.toLowerCase();
    return published
      .filter(
        (c) =>
          (c.channelOrStudio || '').toLowerCase().includes(q) ||
          (c.genres || []).some((g) => g.toLowerCase().includes(q))
      )
      .slice(0, 24);
  }, [published, selectedCategory]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return published.slice(0, 12);
    return published
      .filter((c) => c.title.toLowerCase().includes(q) || (c.channelOrStudio || '').toLowerCase().includes(q))
      .slice(0, 18);
  }, [published, searchQuery]);

  const rows: Array<{ title: string; items: MediaContent[] }> = useMemo(() => {
    if (tab === 'dramas') {
      return [
        { title: 'On-Air Dramas', items: onAirDramas.slice(0, 16) },
        { title: 'All Pakistani Dramas', items: dramas.slice(0, 16) },
      ];
    }
    if (tab === 'movies') {
      return [{ title: 'Movies & Telefilms', items: movies.slice(0, 20) }];
    }
    if (tab === 'categories') {
      return [{ title: `${selectedCategory} (${categoryFiltered.length})`, items: categoryFiltered }];
    }
    if (tab === 'favorites') {
      return [{ title: 'My Favorites', items: favoriteItems }];
    }
    if (tab === 'continue_watching') {
      return [{ title: 'Continue Watching', items: continueItems }];
    }
    if (tab === 'search') {
      return [{ title: searchQuery ? `Results for "${searchQuery}"` : 'Browse Popular Titles', items: searchResults }];
    }
    if (tab === 'live') {
      return [];
    }
    return [
      ...(continueItems.length > 0 ? [{ title: 'Continue Watching', items: continueItems.slice(0, 12) }] : []),
      { title: 'Featured on Dastaan M+', items: featured.slice(0, 12) },
      { title: 'On-Air Now', items: onAirDramas.slice(0, 12) },
      { title: 'Popular Movies', items: movies.slice(0, 12) },
    ].filter((r) => r.items.length > 0);
  }, [tab, featured, onAirDramas, dramas, movies, searchResults, searchQuery, selectedCategory, categoryFiltered, favoriteItems, continueItems]);

  const hero = featured[0];
  const heroOffset = tab === 'home' && hero ? 1 : 0;
  const categoriesOffset = tab === 'categories' ? 1 : 0;
  const keyboardOffset = tab === 'search' ? TV_KEYBOARD_ROWS.length : 0;
  const contentStartRow = 1 + heroOffset + categoriesOffset + keyboardOffset;

  const getRowLength = (r: number): number => {
    if (r === 0) return navTabs.length + 1; // + Exit TV Mode button
    if (tab === 'home' && hero && r === 1) return 2; // Watch Now, Details
    if (tab === 'categories' && r === 1) return TV_CATEGORIES.length;
    if (tab === 'live' && r === 1) return channels.length;
    if (tab === 'search' && r >= 1 && r <= TV_KEYBOARD_ROWS.length) {
      return TV_KEYBOARD_ROWS[r - 1].length;
    }
    const contentIdx = r - contentStartRow;
    if (contentIdx >= 0 && contentIdx < rows.length) {
      return rows[contentIdx].items.length;
    }
    return 0;
  };

  const maxRow = useMemo(() => {
    if (tab === 'live') return channels.length > 0 ? 1 : 0;
    return Math.max(0, contentStartRow + rows.length - 1);
  }, [tab, channels.length, contentStartRow, rows.length]);

  const switchTab = (nextTab: TvTab) => {
    focusMemoryRef.current[tab] = { row: focusRow, col: focusCol };
    if (nextTab === 'profile') {
      onOpenProfile();
      return;
    }
    setTab(nextTab);
    const saved = focusMemoryRef.current[nextTab];
    if (saved) {
      setFocusRow(saved.row);
      setFocusCol(saved.col);
    } else {
      setFocusRow(0);
      setFocusCol(navTabs.findIndex((t) => t.id === nextTab));
    }
  };

  const handleVirtualKey = (key: string) => {
    if (key === 'SPACE') setSearchQuery((q) => q + ' ');
    else if (key === 'DEL') setSearchQuery((q) => q.slice(0, -1));
    else if (key === 'CLEAR') setSearchQuery('');
    else setSearchQuery((q) => q + key);
  };

  // Auto-scroll active DPAD card/chip cleanly into view on Android TV / Desktop
  useEffect(() => {
    const focusedEl = containerRef.current?.querySelector<HTMLElement>('[data-tv-focused="true"]');
    focusedEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }, [focusRow, focusCol, tab, selectedCategory]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const code = e.keyCode;
      const isUp = e.key === 'ArrowUp' || code === 19;
      const isDown = e.key === 'ArrowDown' || code === 20;
      const isLeft = e.key === 'ArrowLeft' || code === 21;
      const isRight = e.key === 'ArrowRight' || code === 22;
      const isOk = e.key === 'Enter' || e.key === 'NumpadEnter' || code === 23;
      const isBack =
        e.key === 'Escape' ||
        e.key === 'GoBack' ||
        e.key === 'BrowserBack' ||
        code === 4 ||
        (e.key === 'Backspace' && document.activeElement?.tagName !== 'INPUT');

      if (!isUp && !isDown && !isLeft && !isRight && !isOk && !isBack) return;

      if (isBack) {
        e.preventDefault();
        if (focusRow > 0) {
          setFocusRow(0);
          setFocusCol(Math.max(0, navTabs.findIndex((t) => t.id === tab)));
        } else if (tab !== 'home') {
          switchTab('home');
        } else {
          onExitTvMode();
        }
        return;
      }

      if (isRight) {
        e.preventDefault();
        const len = getRowLength(focusRow);
        if (len > 0) setFocusCol((c) => Math.min(len - 1, c + 1));
        return;
      }

      if (isLeft) {
        e.preventDefault();
        setFocusCol((c) => Math.max(0, c - 1));
        return;
      }

      if (isDown) {
        e.preventDefault();
        setFocusRow((r) => {
          let next = Math.min(maxRow, r + 1);
          while (next <= maxRow && getRowLength(next) === 0 && next < maxRow) {
            next += 1;
          }
          if (next !== r) {
            const nextLen = getRowLength(next);
            setFocusCol((prevC) => Math.min(Math.max(0, nextLen - 1), prevC));
          }
          return next;
        });
        return;
      }

      if (isUp) {
        e.preventDefault();
        setFocusRow((r) => {
          let next = Math.max(0, r - 1);
          while (next > 0 && getRowLength(next) === 0) {
            next -= 1;
          }
          if (next !== r) {
            const nextLen = getRowLength(next);
            setFocusCol((prevC) => (next === 0 ? Math.max(0, navTabs.findIndex((t) => t.id === tab)) : Math.min(Math.max(0, nextLen - 1), prevC)));
          }
          return next;
        });
        return;
      }

      if (isOk) {
        if (document.activeElement?.tagName === 'INPUT') return;
        e.preventDefault();
        if (focusRow === 0) {
          if (focusCol === navTabs.length) {
            onExitTvMode();
            return;
          }
          const selected = navTabs[focusCol];
          if (selected) switchTab(selected.id);
          return;
        }
        if (tab === 'home' && hero && focusRow === 1) {
          if (focusCol === 0) onPlayContent(hero);
          else onSelectContent(hero);
          return;
        }
        if (tab === 'categories' && focusRow === 1) {
          const cat = TV_CATEGORIES[focusCol];
          if (cat) setSelectedCategory(cat);
          return;
        }
        if (tab === 'search' && focusRow >= 1 && focusRow <= TV_KEYBOARD_ROWS.length) {
          const key = TV_KEYBOARD_ROWS[focusRow - 1]?.[focusCol];
          if (key) handleVirtualKey(key);
          return;
        }
        if (tab === 'live' && focusRow === 1) {
          const ch = channels[focusCol];
          if (ch) onPlayChannel(ch);
          return;
        }
        const item = rows[focusRow - contentStartRow]?.items[focusCol];
        if (item) {
          focusMemoryRef.current[tab] = { row: focusRow, col: focusCol };
          onSelectContent(item);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-[#040B16] text-white px-6 sm:px-12 py-7 space-y-7 select-none"
    >
      {/* Overscan-safe TV Top Navigation Bar */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <BrandLogo size="md" />
          <nav className="flex flex-wrap items-center gap-2" aria-label="Android TV Navigation">
            {navTabs.map((t, idx) => {
              const focused = focusRow === 0 && focusCol === idx;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  data-tv-focused={focused ? 'true' : undefined}
                  onClick={() => switchTab(t.id)}
                  className={`h-10 px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                    focused
                      ? 'bg-[#19BDF2] text-[#040B16] ring-4 ring-white/85 scale-105 shadow-[0_0_24px_rgba(25,189,242,0.55)]'
                      : active
                        ? 'bg-white/15 text-white border border-[#19BDF2]/60'
                        : 'bg-white/5 text-slate-300 border border-white/10'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          data-tv-focused={focusRow === 0 && focusCol === navTabs.length ? 'true' : undefined}
          onClick={onExitTvMode}
          className={`h-10 px-4 rounded-full text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-all ${
            focusRow === 0 && focusCol === navTabs.length
              ? 'bg-[#19BDF2] text-[#040B16] ring-4 ring-white/85 scale-105'
              : 'bg-white/5 border border-white/15 text-slate-300 hover:text-white'
          }`}
        >
          <X className="h-4 w-4" />
          <span>Exit TV Mode</span>
        </button>
      </header>

      {/* TV Hero Banner (Home) */}
      {tab === 'home' && hero && (
        <section className="rounded-3xl bg-gradient-to-r from-[#0A1930] to-[#071426] border border-white/10 p-7 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="text-xs font-semibold tracking-widest uppercase text-[#19BDF2]">
              {hero.channelOrStudio || 'Dastaan M+'} · {hero.releaseStatus === 'on_air' ? 'ON AIR' : 'FEATURED'}
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white leading-tight">{hero.title}</h1>
            <p className="text-sm text-slate-300 line-clamp-2">{hero.description}</p>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                data-tv-focused={focusRow === 1 && focusCol === 0 ? 'true' : undefined}
                onClick={() => onPlayContent(hero)}
                className={`dm-pill-cta h-12 px-7 rounded-full text-sm font-bold text-white inline-flex items-center gap-2 cursor-pointer transition-all ${
                  focusRow === 1 && focusCol === 0 ? 'ring-4 ring-white scale-105 shadow-[0_0_26px_rgba(25,189,242,0.65)]' : ''
                }`}
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Watch Now</span>
              </button>
              <button
                type="button"
                data-tv-focused={focusRow === 1 && focusCol === 1 ? 'true' : undefined}
                onClick={() => onSelectContent(hero)}
                className={`h-12 px-6 rounded-full text-sm font-semibold cursor-pointer transition-all ${
                  focusRow === 1 && focusCol === 1
                    ? 'bg-[#19BDF2] text-[#040B16] ring-4 ring-white scale-105'
                    : 'bg-white/10 border border-white/20 text-white'
                }`}
              >
                Details
              </button>
            </div>
          </div>
          {hero.posterUrl && (
            <img
              src={hero.posterUrl}
              alt={hero.title}
              className="w-52 h-72 object-cover rounded-2xl border border-white/15 shadow-2xl shrink-0"
            />
          )}
        </section>
      )}

      {/* Categories DPAD Chips */}
      {tab === 'categories' && (
        <section className="flex flex-wrap gap-2.5">
          {TV_CATEGORIES.map((cat, idx) => {
            const focused = focusRow === 1 && focusCol === idx;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                data-tv-focused={focused ? 'true' : undefined}
                onClick={() => setSelectedCategory(cat)}
                className={`h-10 px-4 rounded-full text-xs font-semibold transition-all cursor-pointer ${
                  focused
                    ? 'bg-[#19BDF2] text-[#040B16] ring-4 ring-white scale-105'
                    : active
                      ? 'bg-[#19BDF2]/25 border border-[#19BDF2] text-white'
                      : 'bg-white/5 border border-white/15 text-slate-300'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </section>
      )}

      {/* Remote-Friendly On-Screen Keyboard (Search Tab Only) */}
      {tab === 'search' && (
        <section className="rounded-3xl bg-[#071426] border border-white/10 p-6 space-y-4">
          <div className="flex items-center gap-3">
            <Search className="h-5 w-5 text-[#19BDF2]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Use remote DPAD keyboard below or type..."
              className="dm-input h-12 flex-1 px-4 rounded-2xl text-base"
            />
          </div>
          <div className="space-y-2">
            {TV_KEYBOARD_ROWS.map((kRow, rIdx) => (
              <div key={rIdx} className="flex flex-wrap gap-2">
                {kRow.map((k, kIdx) => {
                  const focused = focusRow === rIdx + 1 && focusCol === kIdx;
                  return (
                    <button
                      key={k}
                      type="button"
                      data-tv-focused={focused ? 'true' : undefined}
                      onClick={() => handleVirtualKey(k)}
                      className={`h-11 px-4 rounded-xl border text-sm font-bold transition-all cursor-pointer ${
                        focused
                          ? 'bg-[#19BDF2] text-[#040B16] border-white ring-4 ring-white/85 scale-105'
                          : 'bg-white/10 hover:bg-[#19BDF2] hover:text-[#040B16] border-white/15 text-white'
                      } ${k.length > 1 ? 'min-w-[88px]' : 'w-11 px-0'}`}
                    >
                      {k}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TV LIVE Channels */}
      {tab === 'live' && (
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-white">LIVE TV Channels</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {channels.map((ch, idx) => {
              const focused = focusRow === 1 && focusCol === idx;
              return (
                <button
                  key={ch.id}
                  type="button"
                  data-tv-focused={focused ? 'true' : undefined}
                  onClick={() => onPlayChannel(ch)}
                  className={`rounded-3xl bg-[#0A1930] border p-6 text-left space-y-3 transition-all cursor-pointer ${
                    focused
                      ? 'border-white ring-4 ring-[#19BDF2] scale-[1.03]'
                      : 'border-white/15 hover:border-[#19BDF2]/60'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Radio className="h-6 w-6 text-[#19BDF2]" />
                    <span className="font-display text-xl font-bold text-white">{ch.name}</span>
                  </div>
                  <p className="text-sm text-slate-300">{ch.category}</p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Empty States for Favorites / Continue Watching */}
      {(tab === 'favorites' || tab === 'continue_watching') && rows[0]?.items.length === 0 && (
        <div className="rounded-3xl bg-[#0A1930] border border-white/10 p-10 text-center text-sm text-slate-400">
          {tab === 'favorites'
            ? 'No titles saved to Favorites yet. Open any drama or movie to save it.'
            : 'No unfinished episodes in Continue Watching yet.'}
        </div>
      )}

      {/* TV Horizontal Content Rows */}
      {rows.map((row, rIdx) => (
        <section key={row.title} className="space-y-3">
          {row.items.length > 0 && (
            <>
              <h2 className="font-display text-xl font-bold text-white">{row.title}</h2>
              <div className="flex gap-5 overflow-x-auto pb-4">
                {row.items.map((item, cIdx) => {
                  const focused = focusRow === rIdx + contentStartRow && focusCol === cIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-tv-focused={focused ? 'true' : undefined}
                      onClick={() => {
                        focusMemoryRef.current[tab] = { row: rIdx + contentStartRow, col: cIdx };
                        onSelectContent(item);
                      }}
                      className={`shrink-0 w-48 rounded-2xl overflow-hidden bg-[#0A1930] border text-left transition-all cursor-pointer ${
                        focused
                          ? 'border-white ring-4 ring-[#19BDF2] scale-105 shadow-[0_0_28px_rgba(25,189,242,0.5)]'
                          : 'border-white/10 hover:border-[#19BDF2]/60'
                      }`}
                    >
                      <div className="h-64 bg-[#071426] flex items-center justify-center overflow-hidden">
                        {item.posterUrl ? (
                          <img src={item.posterUrl} alt={item.title} className="w-full h-full object-cover" />
                        ) : (
                          <Film className="h-10 w-10 text-slate-600" />
                        )}
                      </div>
                      <div className="p-3 space-y-0.5">
                        <div className="text-sm font-bold text-white truncate">{item.title}</div>
                        <div className="text-xs text-slate-400 truncate">
                          {item.channelOrStudio || item.type.toUpperCase()}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </section>
      ))}
    </div>
  );
};
