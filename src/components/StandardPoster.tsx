import React, { useEffect, useState } from 'react';
import { Tv } from 'lucide-react';
import { buildResponsiveMediaUrl } from '../utils/mediaUrl';

// Shared in-memory cache so revisiting sections renders posters immediately without flicker
const loadedPosterCache = new Set<string>();
const failedPosterCache = new Set<string>();
const ratioCache = new Map<string, number>();

interface StandardPosterProps {
  posterUrl?: string;
  originalPosterUrl?: string;
  title: string;
  widthHint?: 320 | 360 | 480 | 720 | 800 | 1280;
  priority?: boolean;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Centralized 2:3 portrait poster renderer matching the Shaidai & Zabt visual standard.
 * - Reference resolution standard: 1200 x 1800 (2:3 portrait).
 * - True portrait images (naturalWidth/naturalHeight <= 0.85) fill the full 2:3 card cleanly with object-cover object-top.
 * - Square or landscape fallback images (e.g. YouTube 16:9 thumbnails when no 2:3 poster exists yet)
 *   render with a full-bleed blurred backdrop copy behind the complete uncropped foreground artwork
 *   so there are NO black bars, NO stretching, and NO cut-off actor faces or titles.
 */
export const StandardPoster: React.FC<StandardPosterProps> = ({
  posterUrl,
  originalPosterUrl,
  title,
  widthHint = 480,
  priority = false,
  className = '',
  children,
}) => {
  const primaryCandidate = buildResponsiveMediaUrl(posterUrl, widthHint);
  const originalCandidate = buildResponsiveMediaUrl(originalPosterUrl, widthHint);

  const [stage, setStage] = useState<'primary' | 'original' | 'failed'>(() => {
    if (primaryCandidate && !failedPosterCache.has(primaryCandidate)) return 'primary';
    if (originalCandidate && !failedPosterCache.has(originalCandidate)) return 'original';
    return primaryCandidate || originalCandidate ? 'primary' : 'failed';
  });

  const activeSrc =
    stage === 'primary'
      ? primaryCandidate
      : stage === 'original'
        ? originalCandidate
        : '';

  const [loaded, setLoaded] = useState<boolean>(() =>
    Boolean(activeSrc && loadedPosterCache.has(activeSrc))
  );
  const [naturalRatio, setNaturalRatio] = useState<number | null>(() =>
    activeSrc && ratioCache.has(activeSrc) ? ratioCache.get(activeSrc)! : null
  );

  useEffect(() => {
    const nextStage =
      primaryCandidate && !failedPosterCache.has(primaryCandidate)
        ? 'primary'
        : originalCandidate && !failedPosterCache.has(originalCandidate)
          ? 'original'
          : primaryCandidate || originalCandidate
            ? 'primary'
            : 'failed';
    setStage(nextStage);
    const nextSrc =
      nextStage === 'primary'
        ? primaryCandidate
        : nextStage === 'original'
          ? originalCandidate
          : '';
    setLoaded(Boolean(nextSrc && loadedPosterCache.has(nextSrc)));
    setNaturalRatio(nextSrc && ratioCache.has(nextSrc) ? ratioCache.get(nextSrc)! : null);
  }, [primaryCandidate, originalCandidate]);

  // Portrait images (<= 0.85 ratio) fill edge-to-edge matching Shaidai & Zabt;
  // Wide/square artwork (> 0.85) uses ambient blurred backdrop + complete uncropped artwork (no black bars!)
  const isWideArtwork = naturalRatio !== null && naturalRatio > 0.85;

  return (
    <div
      className={`relative aspect-[2/3] w-full bg-[#071426] overflow-hidden ${className}`}
    >
      {activeSrc && !loaded && (
        <div aria-hidden="true" className="absolute inset-0 dm-poster-shimmer pointer-events-none" />
      )}

      {activeSrc ? (
        <>
          {isWideArtwork && (
            <img
              src={activeSrc}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="absolute inset-0 h-full w-full object-cover scale-125 blur-2xl opacity-55 brightness-75 pointer-events-none select-none"
            />
          )}
          <img
            src={activeSrc}
            alt={title}
            width={400}
            height={600}
            loading={priority ? 'eager' : 'lazy'}
            decoding={priority ? 'sync' : 'async'}
            fetchPriority={priority ? 'high' : 'low'}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                const r = el.naturalWidth / el.naturalHeight;
                ratioCache.set(activeSrc, r);
                setNaturalRatio(r);
              }
              loadedPosterCache.add(activeSrc);
              failedPosterCache.delete(activeSrc);
              setLoaded(true);
            }}
            onError={() => {
              failedPosterCache.add(activeSrc);
              if (stage === 'primary' && originalCandidate && originalCandidate !== primaryCandidate) {
                setLoaded(loadedPosterCache.has(originalCandidate));
                setNaturalRatio(ratioCache.get(originalCandidate) ?? null);
                setStage('original');
              } else {
                setStage('failed');
              }
            }}
            className={`relative z-0 h-full w-full transition-all duration-300 group-hover:scale-[1.03] ${
              isWideArtwork ? 'object-contain drop-shadow-[0_10px_24px_rgba(0,0,0,0.65)]' : 'object-cover object-top'
            } ${loaded ? 'opacity-100' : 'opacity-0'}`}
          />
        </>
      ) : (
        <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-[#101F38] to-[#071426]">
          <Tv className="h-8 w-8 text-[#19BDF2]/80 mb-2" />
          <span className="text-xs font-medium text-[#8295AD] line-clamp-2">{title}</span>
        </div>
      )}

      {children}
    </div>
  );
};
