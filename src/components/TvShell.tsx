import { Film, Home, Play, Radio, Search, Tv, User, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LiveChannel, MediaContent } from '../types';
import { BrandLogo } from './BrandLogo';

type TvTab = 'home' | 'dramas' | 'movies' | 'live' | 'search' | 'profile';

interface TvShellProps {
  content: MediaContent[];
  channels: LiveChannel[];
  bannerIds: string[];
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

/**
 * Dedicated Android TV Interface with D-pad Arrow Up/Down/Left/Right, OK/Enter, and Back/Escape navigation,
 * safe overscan margins, clear focus highlighting, horizontal rows, and remote-friendly on-screen keyboard.
 */
export const TvShell: React.FC<TvShellProps> = ({
  content,
  channels,
  bannerIds,
  displayName,
  onSelectContent,
  onPlayContent,
  onPlayChannel,
  onExitTvMode,
  onOpenProfile,
}) => {
  const [tab, setTab] = useState<TvTab>('home');
  const [searchQuery, setSearchQuery] = useState('');
  const [focusRow, setFocusRow] = useState(0); // 0 = nav bar, 1+ = content rows
  const [focusCol, setFocusCol] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  const navTabs: { id: TvTab; label: string; icon: React.ReactNode }[] = useMemo(
    () => [
      { id: 'home', label: 'Home', icon: <Home className="h-5 w-5" /> },
      { id: 'dramas', label: 'Dramas', icon: <Tv className="h-5 w-5" /> },
      { id: 'movies', label: 'Movies', icon: <Film className="h-5 w-5" /> },
      { id: 'live', label: 'LIVE', icon: <Radio className="h-5 w-5" /> },
      { id: 'search', label: 'Search', icon: <Search className="h-5 w-5" /> },
      { id: 'profile', label: displayName || 'Profile', icon: <User className="h-5 w-5" /> },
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
        { title: 'On-Air Dramas', items: onAirDramas.slice(0, 14) },
        { title: 'All Pakistani Dramas', items: dramas.slice(0, 14) },
      ];
    }
    if (tab === 'movies') {
      return [{ title: 'Movies & Telefilms', items: movies.slice(0, 18) }];
    }
    if (tab === 'search') {
      return [{ title: searchQuery ? `Results for "${searchQuery}"` : 'Browse Popular Titles', items: searchResults }];
    }
    if (tab === 'live') {
      return [];
    }
    return [
      { title: 'Featured on Dastaan M+', items: featured.slice(0, 12) },
      { title: 'On-Air Now', items: onAirDramas.slice(0, 12) },
      { title: 'Popular Movies', items: movies.slice(0, 12) },
    ].filter((r) => r.items.length > 0);
  }, [tab, featured, onAirDramas, dramas, movies, searchResults, searchQuery]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape', 'Backspace'].includes(e.key)) {
        if (e.key === 'Escape' || (e.key === 'Backspace' && tab !== 'search')) {
          e.preventDefault();
          if (focusRow > 0) {
            setFocusRow(0);
            setFocusCol(navTabs.findIndex((t) => t.id === tab));
          } else if (tab !== 'home') {
            setTab('home');
          } else {
            onExitTvMode();
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (focusRow === 0) setFocusCol((c) => Math.min(navTabs.length - 1, c + 1));
          else if (tab === 'live') setFocusCol((c) => Math.min(Math.max(0, channels.length - 1), c + 1));
          else {
            const curRow = rows[focusRow - 1];
            if (curRow) setFocusCol((c) => Math.min(Math.max(0, curRow.items.length - 1), c + 1));
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setFocusCol((c) => Math.max(0, c - 1));
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          const maxRow = tab === 'live' ? (channels.length > 0 ? 1 : 0) : rows.length;
          setFocusRow((r) => {
            const next = Math.min(maxRow, r + 1);
            if (next !== r) setFocusCol(0);
            return next;
          });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setFocusRow((r) => {
            const next = Math.max(0, r - 1);
            if (next !== r) setFocusCol(0);
            return next;
          });
        } else if (e.key === 'Enter') {
          if (document.activeElement?.tagName === 'BUTTON' || document.activeElement?.tagName === 'INPUT') {
            return;
          }
          e.preventDefault();
          if (focusRow === 0) {
            const selected = navTabs[focusCol];
            if (selected) {
              if (selected.id === 'profile') onOpenProfile();
              else setTab(selected.id);
            }
          } else if (tab === 'live') {
            const ch = channels[focusCol];
            if (ch) onPlayChannel(ch);
          } else {
            const item = rows[focusRow - 1]?.items[focusCol];
            if (item) onSelectContent(item);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [focusRow, focusCol, navTabs, rows, channels, tab, onSelectContent, onPlayChannel, onOpenProfile, onExitTvMode]);

  const handleVirtualKey = (key: string) => {
    if (key === 'SPACE') setSearchQuery((q) => q + ' ');
    else if (key === 'DEL') setSearchQuery((q) => q.slice(0, -1));
    else if (key === 'CLEAR') setSearchQuery('');
    else setSearchQuery((q) => q + key);
  };

  const hero = featured[0];

  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-[#040B16] text-white px-8 sm:px-14 py-8 space-y-8 select-none"
    >
      {/* Overscan-safe TV Top Navigation Bar */}
      <header className="flex items-center justify-between gap-6">
        <div className="flex items-center gap-6">
          <BrandLogo size="md" />
          <nav className="flex items-center gap-2.5" aria-label="Android TV Navigation">
            {navTabs.map((t, idx) => {
              const focused = focusRow === 0 && focusCol === idx;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    if (t.id === 'profile') onOpenProfile();
                    else {
                      setTab(t.id);
                      setFocusRow(0);
                      setFocusCol(idx);
                    }
                  }}
                  className={`h-12 px-5 rounded-full text-sm font-semibold inline-flex items-center gap-2 transition-all cursor-pointer ${
                    focused
                      ? 'bg-[#19BDF2] text-[#040B16] ring-4 ring-white/80 scale-105 shadow-[0_0_28px_rgba(25,189,242,0.55)]'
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
          onClick={onExitTvMode}
          className="h-11 px-4 rounded-full bg-white/5 border border-white/15 text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-2 cursor-pointer"
        >
          <X className="h-4 w-4" />
          <span>Exit TV Mode</span>
        </button>
      </header>

      {/* TV Hero Banner (Home) */}
      {tab === 'home' && hero && (
        <section className="rounded-3xl bg-gradient-to-r from-[#0A1930] to-[#071426] border border-white/10 p-8 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-2xl">
            <div className="text-xs font-semibold tracking-widest uppercase text-[#19BDF2]">
              {hero.channelOrStudio || 'Dastaan M+'} · {hero.releaseStatus === 'on_air' ? 'ON AIR' : 'FEATURED'}
            </div>
            <h1 className="font-display text-4xl font-bold text-white leading-tight">{hero.title}</h1>
            <p className="text-sm text-slate-300 line-clamp-2">{hero.description}</p>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onPlayContent(hero)}
                className="dm-pill-cta h-12 px-7 rounded-full text-sm font-bold text-white inline-flex items-center gap-2 cursor-pointer focus:ring-4 focus:ring-white/80"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>Watch Now</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectContent(hero)}
                className="h-12 px-6 rounded-full bg-white/10 border border-white/20 text-sm font-semibold text-white cursor-pointer focus:ring-4 focus:ring-white/80"
              >
                Details
              </button>
            </div>
          </div>
          {hero.posterUrl && (
            <img
              src={hero.posterUrl}
              alt={hero.title}
              className="w-56 h-80 object-cover rounded-2xl border border-white/15 shadow-2xl shrink-0"
            />
          )}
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
              placeholder="Use remote keyboard below or type..."
              className="dm-input h-12 flex-1 px-4 rounded-2xl text-base"
            />
          </div>
          <div className="space-y-2">
            {TV_KEYBOARD_ROWS.map((kRow, rIdx) => (
              <div key={rIdx} className="flex flex-wrap gap-2">
                {kRow.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => handleVirtualKey(k)}
                    className={`h-11 px-4 rounded-xl bg-white/10 hover:bg-[#19BDF2] hover:text-[#040B16] border border-white/15 text-sm font-bold transition-colors cursor-pointer focus:ring-2 focus:ring-white ${
                      k.length > 1 ? 'min-w-[88px]' : 'w-11 px-0'
                    }`}
                  >
                    {k}
                  </button>
                ))}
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

      {/* TV Horizontal Content Rows */}
      {rows.map((row, rIdx) => (
        <section key={row.title} className="space-y-3">
          <h2 className="font-display text-xl font-bold text-white">{row.title}</h2>
          <div className="flex gap-5 overflow-x-auto pb-4">
            {row.items.map((item, cIdx) => {
              const focused = focusRow === rIdx + 1 && focusCol === cIdx;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectContent(item)}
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
        </section>
      ))}
    </div>
  );
};
