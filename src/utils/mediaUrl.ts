/**
 * Builds crisp, responsive image URLs without artificial blur or distortion.
 * For local stored media (`/api/media/files/...`), passes the target display width (`?w=...`)
 * so the backend serves fast WebP/sharp cached variants sized for the card or hero banner.
 */
export function buildResponsiveMediaUrl(
  rawUrl: string | undefined,
  targetWidth?: 320 | 360 | 480 | 720 | 800 | 1280
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('/api/media/files/')) {
    if (!targetWidth) return trimmed;
    const base = trimmed.split('?')[0];
    return `${base}?w=${targetWidth}`;
  }

  // Upgrade legacy YouTube thumbnail sizes cleanly when shown in wide hero/detail banners
  if (
    targetWidth &&
    targetWidth >= 720 &&
    /^https:\/\/i\.ytimg\.com\/vi\/([a-zA-Z0-9_-]{8,15})\/(?:hqdefault|mqdefault)\.jpg(?:\?.*)?$/i.test(
      trimmed
    )
  ) {
    return trimmed.replace(/\/(?:hqdefault|mqdefault)\.jpg(?:\?.*)?$/i, '/sddefault.jpg');
  }

  return trimmed;
}
