import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Loader2, Plus, Search, Sparkles, Trash2 } from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import type { MediaContent } from '../types';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';

interface SearchDramaItem {
  id: string;
  title: string;
  channelOrStudio: string;
  posterUrl: string;
  releaseStatus: string;
  releaseYear?: number;
  episodeCount: number;
  isPublished: boolean;
}

interface Top10SuggestedManagerProps {
  effectiveToken: string | null;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

export const Top10SuggestedManager: React.FC<Top10SuggestedManagerProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [selected, setSelected] = useState<MediaContent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchDramaItem[]>([]);
  const [searching, setSearching] = useState(false);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiFetch('/api/admin/top10-suggested', {
        headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined,
      });
      if (resp.ok) {
        const parsed = await safeParseJson<{
          mode?: 'auto' | 'manual';
          items?: MediaContent[];
        }>(resp);
        if (parsed.ok && parsed.data) {
          setMode(parsed.data.mode === 'manual' ? 'manual' : 'auto');
          setSelected(Array.isArray(parsed.data.items) ? parsed.data.items : []);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (mode !== 'manual') return;
    const trimmed = query.trim();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const resp = await apiFetch(
          `/api/admin/dramas/search?q=${encodeURIComponent(trimmed)}&limit=12`,
          {
            headers: effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined,
          }
        );
        if (resp.ok) {
          const parsed = await safeParseJson<{ items?: SearchDramaItem[] }>(resp);
          if (parsed.ok && Array.isArray(parsed.data?.items)) {
            setResults(parsed.data.items);
          }
        }
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, mode, effectiveToken]);

  const handleSave = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/top10-suggested', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
        },
        body: JSON.stringify({
          mode,
          dramaIds: selected.map((d) => d.id).slice(0, 10),
        }),
      });
      const parsed = await safeParseJson<{
        mode?: 'auto' | 'manual';
        items?: MediaContent[];
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        setMode(parsed.data.mode === 'manual' ? 'manual' : 'auto');
        setSelected(Array.isArray(parsed.data.items) ? parsed.data.items : []);
        showNotice(`Top 10 Suggested Dramas saved (${mode.toUpperCase()} mode).`);
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to save Top 10 Suggested Dramas.');
      }
    } finally {
      setSaving(false);
    }
  };

  const addDrama = (item: SearchDramaItem) => {
    if (selected.some((d) => d.id === item.id) || selected.length >= 10) return;
    setSelected((prev) => [
      ...prev,
      {
        id: item.id,
        type: 'drama',
        title: item.title,
        titleConfirmed: true,
        description: '',
        channelOrStudio: item.channelOrStudio,
        genres: [],
        cast: [],
        posterUrl: item.posterUrl,
        backdropUrl: '',
        releaseStatus: item.releaseStatus as MediaContent['releaseStatus'],
        releaseDateConfirmed: false,
        releaseYear: item.releaseYear,
        releaseYearConfirmed: Boolean(item.releaseYear),
        durationConfirmed: false,
        audioLanguages: [],
        subtitleLanguages: [],
        source: { kind: 'none', url: '', availableQualities: [], subtitles: [], audioTracks: [] },
        verificationStatus: 'approved',
        isPublished: item.isPublished,
        sourceReference: 'manual_top10',
        isFeatured: false,
        isTrending: false,
        isRecommended: true,
        viewCount: 0,
        createdAt: '',
        updatedAt: '',
      },
    ]);
  };

  const move = (idx: number, dir: -1 | 1) => {
    setSelected((prev) => {
      const nextIdx = idx + dir;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const tmp = copy[idx];
      copy[idx] = copy[nextIdx];
      copy[nextIdx] = tmp;
      return copy;
    });
  };

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#19BDF2]" />
          <h3 className="font-display font-bold text-sm text-white">
            Top 10 Suggested Dramas
          </h3>
        </div>
        <div className="flex items-center gap-1.5 bg-[#071426] p-1 rounded-full border border-white/10">
          <button
            type="button"
            onClick={() => setMode('auto')}
            className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
              mode === 'auto' ? 'bg-[#19BDF2] text-[#04101F]' : 'text-[#8295AD] hover:text-white'
            }`}
          >
            Auto
          </button>
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
              mode === 'manual' ? 'bg-[#19BDF2] text-[#04101F]' : 'text-[#8295AD] hover:text-white'
            }`}
          >
            Manual ({selected.length}/10)
          </button>
        </div>
      </div>

      <p className="text-[11px] text-[#8295AD]">
        Controls the public <strong className="text-white">Top 10 Suggested Dramas</strong> section on the Home screen. Auto mode prioritizes top verified views and featured favorites; Manual mode locks your exact curated order.
      </p>

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-[#8295AD] py-4">
          <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
          <span>Loading Top 10 configuration...</span>
        </div>
      ) : (
        <div className="space-y-3">
          {mode === 'manual' && (
            <div className="space-y-2 rounded-xl bg-[#071426]/70 border border-white/10 p-3">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search dramas to add to Top 10..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-[#04101F] border border-white/15 text-xs text-white focus:outline-none focus:border-[#19BDF2]"
                />
              </div>
              {searching ? (
                <p className="text-[11px] text-[#8295AD] py-1">Searching...</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto">
                  {results.map((r) => {
                    const already = selected.some((s) => s.id === r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        disabled={already || selected.length >= 10}
                        onClick={() => addDrama(r)}
                        className="flex items-center gap-2 p-1.5 rounded-lg bg-[#0A1930]/80 hover:bg-[#112B4E] border border-white/10 text-left cursor-pointer disabled:opacity-45"
                      >
                        {r.posterUrl ? (
                          <img
                            src={buildResponsiveMediaUrl(r.posterUrl, 320)}
                            alt={r.title}
                            className="h-9 w-6 rounded object-cover shrink-0 bg-[#071426]"
                          />
                        ) : (
                          <div className="h-9 w-6 rounded bg-[#071426] shrink-0" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-semibold text-white truncate">{r.title}</p>
                          <p className="text-[10px] text-[#8295AD] truncate">
                            {r.channelOrStudio}
                            {r.releaseYear ? ` · ${r.releaseYear}` : ''}
                          </p>
                        </div>
                        <Plus className="h-3.5 w-3.5 text-[#19BDF2] shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {selected.map((d, idx) => (
              <div
                key={d.id}
                className="flex items-center gap-2.5 rounded-xl bg-[#071426]/85 border border-white/10 p-2"
              >
                <span className="h-6 min-w-[26px] rounded-md bg-[#19BDF2]/15 text-[#19BDF2] text-[11px] font-bold flex items-center justify-center shrink-0">
                  #{idx + 1}
                </span>
                {d.posterUrl ? (
                  <img
                    src={buildResponsiveMediaUrl(d.posterUrl, 320)}
                    alt={d.title}
                    className="h-10 w-7 rounded object-cover shrink-0"
                  />
                ) : (
                  <div className="h-10 w-7 rounded bg-[#0A1930] shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white truncate">{d.title}</p>
                  <p className="text-[10px] text-[#8295AD] truncate">{d.channelOrStudio}</p>
                </div>
                {mode === 'manual' && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => move(idx, -1)}
                      className="p-1 text-[#8295AD] hover:text-white disabled:opacity-30 cursor-pointer"
                      aria-label="Move up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === selected.length - 1}
                      onClick={() => move(idx, 1)}
                      className="p-1 text-[#8295AD] hover:text-white disabled:opacity-30 cursor-pointer"
                      aria-label="Move down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelected((prev) => prev.filter((x) => x.id !== d.id))}
                      className="p-1 text-[#8295AD] hover:text-red-300 cursor-pointer"
                      aria-label="Remove"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="dm-pill-cta min-h-[36px] px-4 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Save Top 10 Settings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
