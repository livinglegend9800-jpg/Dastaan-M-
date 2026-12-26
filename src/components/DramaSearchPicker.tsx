import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Search, Tv, X } from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';

interface DramaOption {
  id: string;
  title: string;
  channelOrStudio: string;
  posterUrl: string;
  releaseStatus: string;
  releaseYear?: number;
  episodeCount: number;
}

interface DramaSearchPickerProps {
  value: string;
  onChange: (dramaId: string) => void;
  fallbackDramas: Array<{
    id: string;
    title: string;
    channelOrStudio?: string;
    posterUrl?: string;
    releaseYear?: number;
  }>;
  authToken?: string | null;
  className?: string;
}

export const DramaSearchPicker: React.FC<DramaSearchPickerProps> = ({
  value,
  onChange,
  fallbackDramas,
  authToken,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<DramaOption[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const selected =
    options.find((o) => o.id === value) ||
    fallbackDramas.find((d) => d.id === value) ||
    null;

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const resp = await apiFetch(
          `/api/admin/dramas/search?q=${encodeURIComponent(query.trim())}&limit=20`,
          {
            headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
          }
        );
        if (resp.ok) {
          const parsed = await safeParseJson<{ items?: DramaOption[] }>(resp);
          if (parsed.ok && Array.isArray(parsed.data?.items)) {
            setOptions(parsed.data.items);
            return;
          }
        }
      } catch {
        // Fallback to already loaded drama list
      } finally {
        setLoading(false);
      }
      const q = query.trim().toLowerCase();
      setOptions(
        fallbackDramas
          .filter(
            (d) =>
              !q ||
              d.title.toLowerCase().includes(q) ||
              (d.channelOrStudio || '').toLowerCase().includes(q)
          )
          .slice(0, 20)
          .map((d) => ({
            id: d.id,
            title: d.title,
            channelOrStudio: d.channelOrStudio || '',
            posterUrl: d.posterUrl || '',
            releaseStatus: '',
            releaseYear: d.releaseYear,
            episodeCount: 0,
          }))
      );
    }, 180);
    return () => clearTimeout(timer);
  }, [open, query, authToken, fallbackDramas]);

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full dm-input min-h-[40px] px-3 rounded-xl text-xs flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        {selected ? (
          <div className="flex items-center gap-2 min-w-0">
            {selected.posterUrl ? (
              <img
                src={buildResponsiveMediaUrl(selected.posterUrl, 320)}
                alt={selected.title}
                className="h-6 w-4 rounded object-cover shrink-0"
              />
            ) : (
              <Tv className="h-3.5 w-3.5 text-[#19BDF2] shrink-0" />
            )}
            <span className="truncate text-white font-semibold">{selected.title}</span>
            {selected.channelOrStudio && (
              <span className="text-[10px] text-[#8295AD] shrink-0 truncate">
                · {selected.channelOrStudio}
                {selected.releaseYear ? ` (${selected.releaseYear})` : ''}
              </span>
            )}
          </div>
        ) : (
          <span className="text-[#8295AD] flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>Search &amp; Select Target Drama *</span>
          </span>
        )}
        {selected && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear selected drama"
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="text-[#8295AD] hover:text-white p-0.5 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </span>
        )}
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-2xl bg-[#071426] border border-[#19BDF2]/40 shadow-2xl p-2 space-y-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type drama title, channel, or year..."
              className="w-full h-9 pl-8 pr-3 rounded-xl bg-[#0A1930] border border-white/15 text-xs text-white focus:outline-none focus:border-[#19BDF2]"
            />
          </div>
          <div className="max-h-60 overflow-y-auto space-y-1">
            {loading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-[#8295AD]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#19BDF2]" />
                <span>Searching dramas...</span>
              </div>
            ) : options.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#8295AD]">No matching dramas found.</p>
            ) : (
              options.map((opt) => {
                const isSelected = opt.id === value;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      onChange(opt.id);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 p-2 rounded-xl text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#19BDF2]/20 border border-[#19BDF2]/60' : 'hover:bg-white/10'
                    }`}
                  >
                    {opt.posterUrl ? (
                      <img
                        src={buildResponsiveMediaUrl(opt.posterUrl, 320)}
                        alt={opt.title}
                        className="h-11 w-7 rounded object-cover shrink-0 bg-[#0A1930]"
                      />
                    ) : (
                      <div className="h-11 w-7 rounded bg-[#0A1930] flex items-center justify-center shrink-0">
                        <Tv className="h-3.5 w-3.5 text-[#19BDF2]/70" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-white truncate">{opt.title}</p>
                      <p className="text-[10px] text-[#8295AD] truncate">
                        {opt.channelOrStudio || 'Channel N/A'}
                        {opt.releaseYear ? ` · ${opt.releaseYear}` : ''}
                        {opt.episodeCount > 0 ? ` · ${opt.episodeCount} ep` : ''}
                      </p>
                    </div>
                    {isSelected && <Check className="h-4 w-4 text-[#19BDF2] shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
