export type ImageLoadStage = 'direct' | 'proxy' | 'failed';

export function getCastImageSrc(
  rawUrl: string | undefined,
  stage: ImageLoadStage | undefined
): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || stage === 'failed') return null;
  if (stage === 'proxy') {
    if (trimmed.startsWith('https://')) {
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
    if (trimmed.startsWith('https://')) return 'proxy';
  }
  return 'failed';
}
