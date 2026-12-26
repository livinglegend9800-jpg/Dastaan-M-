export type ImageLoadStage = 'direct' | 'proxy' | 'failed';

const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
  'upload.wikimedia.org',
  'commons.wikimedia.org',
  'en.wikipedia.org',
  'image.tmdb.org',
  'static.tvmaze.com',
  'i.ytimg.com',
  'yt3.ggpht.com',
  'videodelivery.net',
]);

function canUseImageProxy(rawUrl: string): boolean {
  if (!rawUrl.startsWith('https://')) return false;
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return (
      ALLOWED_IMAGE_PROXY_HOSTS.has(h) ||
      h.endsWith('.videodelivery.net') ||
      h.endsWith('.cloudflarestream.com')
    );
  } catch {
    return false;
  }
}

export function getCastImageSrc(
  rawUrl: string | undefined,
  stage: ImageLoadStage | undefined
): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || stage === 'failed') return null;
  if (stage === 'proxy') {
    if (canUseImageProxy(trimmed)) {
      return `/api/media/image-proxy?url=${encodeURIComponent(trimmed)}`;
    }
    return null;
  }
  return trimmed;
}

export function getNextImageLoadStage(
  rawUrl: string | undefined,
  current: ImageLoadStage | undefined
): ImageLoadStage {
  const trimmed = rawUrl?.trim() || '';
  if (!current || current === 'direct') {
    if (canUseImageProxy(trimmed)) return 'proxy';
  }
  return 'failed';
}
