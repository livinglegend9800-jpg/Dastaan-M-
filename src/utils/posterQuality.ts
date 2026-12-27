/**
 * Shared Poster & Thumbnail Quality Filtering Utility (Section 17)
 * Excludes missing, broken, invalid, or known placeholder/tiny default images
 * from featured placements (Banners, Home sections, Recommendations, Trending)
 * WITHOUT deleting any genuine drama, movie, or episode records.
 */

const INVALID_POSTER_PATTERNS =
  /placeholder|no[_-]?image|not[_-]?found|coming[_-]?soon[_-]?(?:poster|img)|image[_-]?unavailable|missing[_-]?poster|dummyimage|via\.placeholder\.com|placehold\.co|data:image\/svg\+xml|1x1\.(?:png|gif|jpg|webp)|blank\.(?:png|gif|jpg|webp)|spacer\.gif/i;

// Note: YouTube hqdefault (480x360), mqdefault (320x180), sddefault (640x480), maxresdefault (1280x720)
// are legitimate broadcast drama thumbnails; only /default.jpg (120x90) is considered too tiny for featured slots.
const TINY_YOUTUBE_DEFAULT_REGEX = /i\.ytimg\.com\/vi\/[^/]+\/default\.jpg(?:\?|$)/i;

export function isValidPosterUrl(rawUrl?: string | null): boolean {
  const url = String(rawUrl || '').trim();
  if (!url || url.length < 6) return false;
  if (url === 'null' || url === 'undefined' || url === '#') return false;
  if (INVALID_POSTER_PATTERNS.test(url)) return false;
  if (TINY_YOUTUBE_DEFAULT_REGEX.test(url)) return false;
  if (url.startsWith('/api/media/') || url.startsWith('/assets/')) return true;
  if (/^https?:\/\/[^\s/]+\.[^\s]+/i.test(url)) return true;
  return false;
}

export function getBestContentImageUrl(item: {
  posterUrl?: string | null;
  backdropUrl?: string | null;
  thumbnailUrl?: string | null;
}): string | null {
  if (isValidPosterUrl(item.posterUrl)) return String(item.posterUrl).trim();
  if (isValidPosterUrl(item.backdropUrl)) return String(item.backdropUrl).trim();
  if (isValidPosterUrl(item.thumbnailUrl)) return String(item.thumbnailUrl).trim();
  return null;
}

export function hasSuitableFeaturedPoster(item: {
  posterUrl?: string | null;
  backdropUrl?: string | null;
  thumbnailUrl?: string | null;
}): boolean {
  return Boolean(getBestContentImageUrl(item));
}
