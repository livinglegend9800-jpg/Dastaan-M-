import React from 'react';
import { Bookmark, Info, Play } from 'lucide-react';
import type { MediaContent } from '../types';
import type { Translations } from '../i18n';
import { StandardPoster } from './StandardPoster';

interface ContentCardProps {
  item: MediaContent;
  t: Translations;
  isSaved: boolean;
  onPlay: (item: MediaContent) => void;
  onDetails: (item: MediaContent) => void;
  onToggleSave: (item: MediaContent) => void;
  progressPercent?: number;
  priority?: boolean;
}

const ContentCardInner: React.FC<ContentCardProps> = ({
  item,
  t,
  isSaved,
  onPlay,
  onDetails,
  onToggleSave,
  progressPercent,
  priority = false,
}) => {
  const displayTitle = item.titleConfirmed ? item.title : t.labels.comingSoonTitle;
  const releaseDisplay =
    item.releaseDateConfirmed && item.releaseDate
      ? item.releaseDate
      : item.releaseYearConfirmed && item.releaseYear
        ? String(item.releaseYear)
        : t.labels.dateNotAnnounced;

  const primaryGenre =
    item.genres[0] ||
    (item.type === 'ost' ? t.labels.ost : item.type === 'drama' ? t.nav.dramas : t.nav.movies);

  const isOnAir = item.releaseStatus === 'on_air';

  const statusMeta = (() => {
    if (item.type === 'ost') {
      return {
        label: t.labels.ost,
        cls: 'border-[#19BDF2]/65 bg-[#071426]/85 text-[#19BDF2]',
      };
    }
    if (isOnAir) {
      return {
        label: t.statuses.on_air,
        cls: 'border-[#19BDF2]/75 bg-[#071426]/85 text-[#19BDF2]',
      };
    }
    if (item.releaseStatus === 'finished') {
      return {
        label: item.type === 'movie' ? t.statuses.released : t.statuses.finished,
        cls: 'border-[#8295AD]/45 bg-[#071426]/85 text-[#DCEBFA]',
      };
    }
    return {
      label: t.statuses[item.releaseStatus] || t.statuses.upcoming,
      cls: 'border-[#DCEBFA]/30 bg-[#071426]/85 text-[#DCEBFA]',
    };
  })();

  return (
    <article className="group relative flex flex-col rounded-2xl dm-card dm-card-hover overflow-hidden w-full max-w-[230px] mx-auto min-w-0 focus-within:border-[#19BDF2]">
      {/* Standardized 2:3 Portrait Poster Stage (Shaidai & Zabt Reference Standard) */}
      <div
        role="button"
        tabIndex={0}
        data-tv-focusable="true"
        aria-label={`${displayTitle} ${t.actions.details}`}
        onClick={() => onDetails(item)}
        className="relative w-full cursor-pointer"
      >
        <StandardPoster
          posterUrl={item.posterUrl}
          originalPosterUrl={item.posterOriginalUrl}
          title={displayTitle}
          widthHint={480}
          priority={priority}
        >

        {/* Deep Cinematic Scrim */}
        <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#071426] via-[#071426]/75 to-transparent pointer-events-none" />

        {/* Normalized Status Tag Top-Left */}
        <span
          className={`absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-bold tracking-wider uppercase ${statusMeta.cls}`}
        >
          <span>{statusMeta.label}</span>
        </span>

        {/* Quick Save Button Top-Right (Hidden once item is saved to Favorites — manage removal from My List) */}
        {!isSaved && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSave(item);
            }}
            aria-label={t.actions.saveForLater}
            title={t.actions.saveForLater}
            className="absolute top-2.5 right-2.5 min-h-[34px] min-w-[34px] rounded-full border border-[#DCEBFA]/20 bg-[#071426]/85 text-[#8295AD] hover:border-[#19BDF2]/75 hover:text-[#DCEBFA] flex items-center justify-center transition-colors cursor-pointer"
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Bottom Poster Overlay Title & Unboxed Inline Metadata */}
        <div className="absolute inset-x-0 bottom-0 p-3 space-y-1 min-w-0">
          <h3 className="font-display font-bold text-sm text-[#DCEBFA] leading-tight line-clamp-2 drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] group-hover:text-[#19BDF2] transition-colors">
            {displayTitle}
          </h3>
          <div className="flex items-center gap-1.5 text-[11px] text-[#8295AD] min-w-0">
            <span className="truncate">{item.channelOrStudio || primaryGenre}</span>
            <span aria-hidden="true" className="shrink-0">·</span>
            <span className="tabular-nums shrink-0">{releaseDisplay}</span>
          </div>
          {isOnAir && item.broadcastSchedule && (
            <p className="text-[10px] font-medium text-[#19BDF2] truncate">
              {item.broadcastSchedule}
            </p>
          )}
        </div>

        {/* Resume Progress Track */}
        {typeof progressPercent === 'number' && progressPercent > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
            <div
              className="h-full bg-[#19BDF2] shadow-[0_0_8px_rgba(25,189,242,0.85)]"
              style={{ width: `${Math.min(100, Math.max(4, progressPercent))}%` }}
            />
          </div>
        )}
        </StandardPoster>
      </div>

      {/* Compact Glass Action Strip */}
      <div className="px-2.5 py-2 bg-[#0A1930]/95 border-t border-[#DCEBFA]/12 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPlay(item)}
          className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-full dm-pill-cta font-bold text-xs px-3 py-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          <span>{progressPercent ? t.actions.resume : t.actions.play}</span>
        </button>

        <button
          type="button"
          onClick={() => onDetails(item)}
          aria-label={t.actions.details}
          title={t.actions.details}
          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-full border border-[#8295AD]/30 bg-white/5 hover:border-[#19BDF2]/75 hover:bg-[#19BDF2]/12 text-[#8295AD] hover:text-[#DCEBFA] transition-colors shrink-0 cursor-pointer"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </div>
    </article>
  );
};

export const ContentCard = React.memo(ContentCardInner);
