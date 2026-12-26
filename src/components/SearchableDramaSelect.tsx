import { Search, X } from 'lucide-react';
import React, { useMemo, useState } from 'react';
import type { MediaContent } from '../types';

interface SearchableDramaSelectProps {
  items: MediaContent[];
  value: string;
  onChange: (id: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  selectClassName?: string;
}

/**
 * Reusable mobile-friendly searchable drama/OST picker for Owner Panel forms.
 * Filters quickly in memory by full/partial title or channel so Owners never scroll
 * through hundreds/thousands of titles to find one entry.
 */
export const SearchableDramaSelect: React.FC<SearchableDramaSelectProps> = ({
  items,
  value,
  onChange,
  placeholder = 'Select Drama *',
  searchPlaceholder = 'Search title or channel...',
  disabled = false,
  required = false,
  className = '',
  selectClassName = 'dm-input h-10 px-3 rounded-xl text-xs',
}) => {
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? items.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            (item.channelOrStudio || '').toLowerCase().includes(q) ||
            (item.releaseYear ? String(item.releaseYear).includes(q) : false)
        )
      : items;
    if (value && !list.some((i) => i.id === value)) {
      const selected = items.find((i) => i.id === value);
      if (selected) return [selected, ...list];
    }
    return list;
  }, [items, query, value]);

  return (
    <div className={`space-y-1.5 min-w-0 ${className}`}>
      {!disabled && items.length > 8 && (
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-[#8295AD] absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full h-8 ps-8 pe-7 rounded-lg bg-[#060D1A]/85 border border-white/15 focus:border-[#19BDF2] focus:outline-none text-[11px] text-white placeholder:text-[#8295AD]/70"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 text-[#8295AD] hover:text-white cursor-pointer"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}
      <select
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full ${selectClassName}`}
      >
        <option value="">
          {placeholder}
          {query.trim() ? ` (${filtered.length} match${filtered.length === 1 ? '' : 'es'})` : ''}
        </option>
        {filtered.slice(0, 120).map((d) => (
          <option key={d.id} value={d.id}>
            {d.title}
            {d.channelOrStudio ? ` — ${d.channelOrStudio}` : ''}
            {d.releaseYear ? ` (${d.releaseYear})` : ''}
          </option>
        ))}
      </select>
    </div>
  );
};
