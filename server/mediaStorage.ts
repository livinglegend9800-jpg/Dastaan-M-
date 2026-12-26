import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { Episode, MediaContent } from '../src/types';
import { downloadMediaFileFromR2, uploadMediaFileToR2 } from './cloudBackup';
import { validateSafeExternalUrl } from './security';
import type { AppStoreData } from './store';

const execFileAsync = promisify(execFile);

export type StoredMediaKind = 'poster' | 'backdrop' | 'thumbnail' | 'cast';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MEDIA_DIR = path.resolve(DATA_DIR, 'media');
const VARIANTS_DIR = path.resolve(MEDIA_DIR, '.variants');
const LOCAL_MEDIA_URL_PREFIX = '/api/media/files/';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_LOCAL_MEDIA_FILES = (() => {
  const parsed = Number.parseInt(process.env.DASTAAN_MAX_LOCAL_MEDIA_FILES || '', 10);
  return Number.isFinite(parsed) && parsed >= 500 ? parsed : 10000;
})();
export const MAX_LOCAL_MEDIA_BYTES = (() => {
  const parsedMb = Number.parseInt(process.env.DASTAAN_MAX_LOCAL_MEDIA_MB || '', 10);
  const mb = Number.isFinite(parsedMb) && parsedMb >= 20 ? parsedMb : 40;
  return mb * 1024 * 1024;
})();

let mediaStatsCache: { bytes: number; fileCount: number; measuredAt: number } | null = null;

export function getLocalMediaCacheStats(force = false): {
  bytes: number;
  fileCount: number;
  capBytes: number;
  atCap: boolean;
} {
  const now = Date.now();
  if (!force && mediaStatsCache && now - mediaStatsCache.measuredAt < 15_000) {
    return {
      bytes: mediaStatsCache.bytes,
      fileCount: mediaStatsCache.fileCount,
      capBytes: MAX_LOCAL_MEDIA_BYTES,
      atCap:
        mediaStatsCache.bytes >= MAX_LOCAL_MEDIA_BYTES ||
        mediaStatsCache.fileCount >= MAX_LOCAL_MEDIA_FILES,
    };
  }
  let bytes = 0;
  let fileCount = 0;
  const walk = (dir: string) => {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const e of entries) {
        const fp = path.join(dir, e.name);
        if (e.isDirectory()) {
          walk(fp);
        } else if (e.isFile()) {
          try {
            bytes += fs.statSync(fp).size;
            fileCount += 1;
          } catch {
            // ignore transient file
          }
        }
      }
    } catch {
      // ignore missing dir
    }
  };
  walk(MEDIA_DIR);
  mediaStatsCache = { bytes, fileCount, measuredAt: now };
  return {
    bytes,
    fileCount,
    capBytes: MAX_LOCAL_MEDIA_BYTES,
    atCap: bytes >= MAX_LOCAL_MEDIA_BYTES || fileCount >= MAX_LOCAL_MEDIA_FILES,
  };
}

export function isLocalMediaCacheAtCap(): boolean {
  return getLocalMediaCacheStats().atCap;
}

export function invalidateLocalMediaStatsCache(): void {
  mediaStatsCache = null;
}

export function collectReferencedLocalMediaFilenames(store: AppStoreData): Set<string> {
  const refs = new Set<string>();
  const addRef = (url?: string) => {
    const fname = extractLocalMediaFilename(url);
    if (fname) refs.add(fname);
  };
  for (const item of store.content || []) {
    addRef(item.posterUrl);
    addRef(item.backdropUrl);
    for (const m of item.cast || []) addRef(m.imageUrl);
  }
  for (const ep of store.episodes || []) addRef(ep.thumbnailUrl);
  for (const p of store.promos || []) addRef(p.thumbnailUrl);
  for (const ch of store.channels || []) addRef(ch.logoUrl);
  return refs;
}

export interface MediaCacheCleanupReport {
  dryRun: boolean;
  bytesBefore: number;
  bytesAfter: number;
  mbBefore: number;
  mbAfter: number;
  mbFreed: number;
  capMb: number;
  filesBefore: number;
  filesAfter: number;
  removedTempFiles: number;
  removedVariantFiles: number;
  removedOrphanFiles: number;
  removedDuplicateFiles: number;
  preservedReferencedFiles: number;
  withinCapAfter: boolean;
}

/**
 * Safely cleans temporary cached files, regenerable resized variants, orphaned unreferenced
 * files, and duplicate unreferenced copies from data/media/ using LRU order.
 * NEVER deletes database records, episode records, playlist URLs, backups, or referenced live assets.
 */
export function cleanupLocalMediaCache(
  store: AppStoreData,
  options?: { maxBytes?: number; dryRun?: boolean }
): MediaCacheCleanupReport {
  const maxBytes = Math.max(20 * 1024 * 1024, options?.maxBytes ?? MAX_LOCAL_MEDIA_BYTES);
  const dryRun = Boolean(options?.dryRun);
  const referenced = collectReferencedLocalMediaFilenames(store);
  const before = getLocalMediaCacheStats(true);

  let bytesCurrent = before.bytes;
  let removedTempFiles = 0;
  let removedVariantFiles = 0;
  let removedOrphanFiles = 0;
  let removedDuplicateFiles = 0;

  const unlinkSafe = (fp: string, size: number, allowedRoot: string): boolean => {
    const resolved = path.resolve(fp);
    if (!resolved.startsWith(allowedRoot + path.sep)) return false;
    if (!dryRun) {
      try {
        fs.unlinkSync(resolved);
      } catch {
        return false;
      }
    }
    bytesCurrent = Math.max(0, bytesCurrent - size);
    return true;
  };

  interface FileEntry {
    filePath: string;
    name: string;
    size: number;
    atimeMs: number;
  }

  const readEntries = (dir: string): FileEntry[] => {
    const out: FileEntry[] = [];
    if (!fs.existsSync(dir)) return out;
    try {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!e.isFile()) continue;
        const fp = path.join(dir, e.name);
        try {
          const st = fs.statSync(fp);
          out.push({
            filePath: fp,
            name: e.name,
            size: st.size,
            atimeMs: Math.min(st.atimeMs || st.mtimeMs, st.mtimeMs),
          });
        } catch {
          // ignore transient file
        }
      }
    } catch {
      // ignore missing dir
    }
    return out;
  };

  // Pass 1: Remove leftover temporary files (*.tmp, *.r2tmp, *.opt.*) in media/ and .variants/
  for (const dir of [MEDIA_DIR, VARIANTS_DIR]) {
    for (const f of readEntries(dir)) {
      if (/\.(tmp|r2tmp)$/i.test(f.name) || /\.opt\.\d+\./i.test(f.name)) {
        if (unlinkSafe(f.filePath, f.size, MEDIA_DIR)) {
          removedTempFiles += 1;
        }
      }
    }
  }

  // Pass 2: Remove orphaned unreferenced base files (LRU first — always safe since zero live references)
  const baseEntries = readEntries(MEDIA_DIR);
  const unreferencedOrphans = baseEntries
    .filter((f) => !referenced.has(f.name))
    .sort((a, b) => a.atimeMs - b.atimeMs);

  // Deduplicate exact-content unreferenced files first regardless of cap
  const refHashes = new Set<string>();
  for (const f of baseEntries) {
    if (!referenced.has(f.name)) continue;
    try {
      const h = crypto.createHash('sha256').update(fs.readFileSync(f.filePath)).digest('hex');
      refHashes.add(h);
    } catch {
      // ignore unreadable file
    }
  }

  const remainingOrphans: FileEntry[] = [];
  for (const f of unreferencedOrphans) {
    let isDup = false;
    try {
      const h = crypto.createHash('sha256').update(fs.readFileSync(f.filePath)).digest('hex');
      if (refHashes.has(h)) {
        isDup = true;
      } else {
        refHashes.add(h);
      }
    } catch {
      // ignore unreadable file
    }
    if (isDup) {
      if (unlinkSafe(f.filePath, f.size, MEDIA_DIR)) {
        removedDuplicateFiles += 1;
      }
    } else {
      remainingOrphans.push(f);
    }
  }

  // Evict remaining unreferenced orphans (oldest first) when above cap
  for (const f of remainingOrphans) {
    if (bytesCurrent <= maxBytes) break;
    if (unlinkSafe(f.filePath, f.size, MEDIA_DIR)) {
      removedOrphanFiles += 1;
    }
  }

  // Pass 3: If still above cap, evict regenerable resized cached variants (LRU first)
  if (bytesCurrent > maxBytes) {
    const variantEntries = readEntries(VARIANTS_DIR).sort((a, b) => a.atimeMs - b.atimeMs);
    for (const f of variantEntries) {
      if (bytesCurrent <= maxBytes) break;
      if (unlinkSafe(f.filePath, f.size, VARIANTS_DIR)) {
        removedVariantFiles += 1;
      }
    }
  }

  if (!dryRun) {
    invalidateLocalMediaStatsCache();
  }
  const after = dryRun
    ? { bytes: bytesCurrent, fileCount: before.fileCount - removedTempFiles - removedDuplicateFiles - removedOrphanFiles - removedVariantFiles }
    : getLocalMediaCacheStats(true);

  const freedBytes = Math.max(0, before.bytes - after.bytes);
  return {
    dryRun,
    bytesBefore: before.bytes,
    bytesAfter: after.bytes,
    mbBefore: Number((before.bytes / (1024 * 1024)).toFixed(2)),
    mbAfter: Number((after.bytes / (1024 * 1024)).toFixed(2)),
    mbFreed: Number((freedBytes / (1024 * 1024)).toFixed(2)),
    capMb: Number((maxBytes / (1024 * 1024)).toFixed(0)),
    filesBefore: before.fileCount,
    filesAfter: after.fileCount,
    removedTempFiles,
    removedVariantFiles,
    removedOrphanFiles,
    removedDuplicateFiles,
    preservedReferencedFiles: referenced.size,
    withinCapAfter: after.bytes <= maxBytes,
  };
}

const ALLOWED_IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const EXT_TO_CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function ensureMediaDir() {
  if (!fs.existsSync(MEDIA_DIR)) {
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
  }
}

function ensureVariantsDir() {
  if (!fs.existsSync(VARIANTS_DIR)) {
    fs.mkdirSync(VARIANTS_DIR, { recursive: true });
  }
}

export function isLocalMediaUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(LOCAL_MEDIA_URL_PREFIX);
}

export function extractLocalMediaFilename(url: unknown): string | null {
  if (!isLocalMediaUrl(url)) return null;
  const raw = url.slice(LOCAL_MEDIA_URL_PREFIX.length).split('?')[0].trim();
  if (!raw || !/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|avif)$/i.test(raw)) {
    return null;
  }
  return raw;
}

export function resolveSafeLocalMediaFilePath(
  filename: string
): { filePath: string; contentType: string } | null {
  const cleanName = filename.split('?')[0].trim();
  if (!cleanName || !/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|avif)$/i.test(cleanName)) {
    return null;
  }
  const resolved = path.resolve(MEDIA_DIR, cleanName);
  if (!resolved.startsWith(MEDIA_DIR + path.sep)) {
    return null;
  }
  if (!fs.existsSync(resolved)) {
    return null;
  }
  const ext = path.extname(cleanName).slice(1).toLowerCase();
  return {
    filePath: resolved,
    contentType: EXT_TO_CONTENT_TYPE[ext] || 'application/octet-stream',
  };
}

export async function resolveLocalMediaVariant(
  filename: string,
  options?: { width?: number; preferWebp?: boolean }
): Promise<{ filePath: string; contentType: string } | null> {
  const cleanName = filename.split('?')[0].trim();
  if (!cleanName || !/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp|gif|avif)$/i.test(cleanName)) {
    return null;
  }

  let base = resolveSafeLocalMediaFilePath(cleanName);
  if (!base) {
    const r2Hit = await downloadMediaFileFromR2(cleanName);
    if (r2Hit && r2Hit.buffer.length > 0) {
      ensureMediaDir();
      const destPath = path.resolve(MEDIA_DIR, cleanName);
      if (destPath.startsWith(MEDIA_DIR + path.sep)) {
        const tmp = `${destPath}.${process.pid}.r2tmp`;
        fs.writeFileSync(tmp, r2Hit.buffer);
        fs.renameSync(tmp, destPath);
        base = resolveSafeLocalMediaFilePath(cleanName);
      }
    }
  }
  if (!base) return null;

  const allowedWidths = [320, 360, 480, 720, 800, 1280];
  const rawW = Number(options?.width || 0);
  const targetWidth =
    rawW > 0
      ? allowedWidths.find((w) => w >= rawW) || allowedWidths[allowedWidths.length - 1]
      : 0;
  const useWebp = Boolean(options?.preferWebp);

  if (!targetWidth && !useWebp) {
    return base;
  }

  const ext = useWebp ? 'webp' : path.extname(cleanName).slice(1).toLowerCase();
  if (ext === 'gif' || ext === 'avif') {
    return base;
  }

  try {
    ensureVariantsDir();
    const stem = cleanName.replace(/\.[^.]+$/, '');
    const variantName = `${stem}_w${targetWidth || 'orig'}.${ext}`;
    const variantPath = path.resolve(VARIANTS_DIR, variantName);
    if (!variantPath.startsWith(VARIANTS_DIR + path.sep)) {
      return base;
    }
    if (fs.existsSync(variantPath) && fs.statSync(variantPath).size > 0) {
      return {
        filePath: variantPath,
        contentType: EXT_TO_CONTENT_TYPE[ext] || base.contentType,
      };
    }

    const tmpOut = `${variantPath}.${process.pid}.tmp.${ext}`;
    const args = [base.filePath, '-auto-orient', '-strip'];
    if (targetWidth > 0) {
      args.push('-resize', `${targetWidth}x>`);
    }
    args.push('-quality', useWebp ? '86' : '88', tmpOut);
    await execFileAsync('convert', args, { timeout: 6000 });
    if (fs.existsSync(tmpOut)) {
      const vSize = fs.statSync(tmpOut).size;
      const origSize = fs.statSync(base.filePath).size;
      if (vSize > 0 && (useWebp || vSize <= origSize)) {
        fs.renameSync(tmpOut, variantPath);
        return {
          filePath: variantPath,
          contentType: EXT_TO_CONTENT_TYPE[ext] || base.contentType,
        };
      }
      fs.unlinkSync(tmpOut);
    }
  } catch {
    // fallback cleanly to full-res base image
  }
  return base;
}

function detectImageTypeFromBuffer(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  // GIF: GIF87a / GIF89a
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return { ext: 'gif', mime: 'image/gif' };
  }
  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  // AVIF: ....ftypavif / avis
  if (
    buf.length >= 16 &&
    buf[4] === 0x66 &&
    buf[5] === 0x74 &&
    buf[6] === 0x79 &&
    buf[7] === 0x70 &&
    (buf.subarray(8, 12).toString('ascii') === 'avif' ||
      buf.subarray(8, 12).toString('ascii') === 'avis')
  ) {
    return { ext: 'avif', mime: 'image/avif' };
  }
  return null;
}

function getJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    // Skip padding FF bytes or standalone markers
    if (marker === 0xff || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 8 < buf.length) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    offset += 2 + segLen;
  }
  return null;
}

export function getCandidateOriginalImageUrls(rawUrl: string): string[] {
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];
  const candidates: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !candidates.includes(u)) candidates.push(u);
  };

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();

    // 1. YouTube CDN -> prioritize highest crisp uncropped HD resolution (1280x720 -> 720p -> 640x480 -> 480x360)
    if (host === 'i.ytimg.com' || host === 'img.youtube.com' || host === 'i9.ytimg.com') {
      const viMatch = parsed.pathname.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{8,15})\//);
      if (viMatch) {
        const vid = viMatch[1];
        pushUnique(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
        pushUnique(`https://i.ytimg.com/vi/${vid}/hq720.jpg`);
        pushUnique(`https://i.ytimg.com/vi/${vid}/sddefault.jpg`);
        pushUnique(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`);
      }
      if (parsed.searchParams.has('sqp') || parsed.searchParams.has('rs')) {
        const cleanYt = new URL(parsed.toString());
        cleanYt.search = '';
        pushUnique(cleanYt.toString());
      }
      pushUnique(trimmed);
      return candidates;
    }

    // 2. TMDB -> prioritize sharp w780/w1280 assets for crisp posters & hero banners
    if (host === 'image.tmdb.org' && parsed.pathname.includes('/t/p/')) {
      const filePart = parsed.pathname.replace(/^\/t\/p\/[^/]+/, '');
      if (filePart) {
        pushUnique(`https://image.tmdb.org/t/p/w780${filePart}`);
        pushUnique(`https://image.tmdb.org/t/p/w1280${filePart}`);
        pushUnique(`https://image.tmdb.org/t/p/w500${filePart}`);
      }
      pushUnique(trimmed);
      return candidates;
    }

    // 3. TVMaze -> prefer original_untouched before medium
    if (host === 'static.tvmaze.com' && parsed.pathname.includes('/uploads/images/')) {
      const origPath = parsed.pathname.replace(
        /\/uploads\/images\/(?:medium_portrait|medium_landscape|medium)\//,
        '/uploads/images/original_untouched/'
      );
      if (origPath !== parsed.pathname) {
        pushUnique(`${parsed.origin}${origPath}`);
      }
      pushUnique(trimmed);
      return candidates;
    }

    // 4. Wikimedia Commons / Wikipedia -> prefer original full raster image when clean
    if (host === 'upload.wikimedia.org' && parsed.pathname.includes('/thumb/')) {
      const m = parsed.pathname.match(/^(\/wikipedia\/[^/]+)\/thumb\/([^/]+\/[^/]+\/([^/]+))\/\d+px-[^/]+$/);
      if (m && /\.(?:jpe?g|png|webp)$/i.test(m[3])) {
        pushUnique(`${parsed.origin}${m[1]}/${m[2]}`);
      }
    }
  } catch {
    // ignore URL parse error
  }

  pushUnique(trimmed);
  return candidates;
}

const inflightDownloads = new Map<string, Promise<string>>();

function extractYouTubeVideoIdFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const match =
    trimmed.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{8,15})/) ||
    trimmed.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{8,15})\//);
  return match ? match[1] : null;
}

function normalizeRemoteEpisodeThumbnailUrl(rawUrl: string | undefined, sourceUrl?: string): string {
  const fromSource = extractYouTubeVideoIdFromUrl(sourceUrl);
  if (rawUrl && typeof rawUrl === 'string') {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/api/media/image-proxy?')) {
      try {
        const parsed = new URL(trimmed, 'http://localhost');
        const inner = parsed.searchParams.get('url');
        if (inner) return normalizeRemoteEpisodeThumbnailUrl(inner, sourceUrl);
      } catch {
        // ignore parse issue
      }
    }
    const fromThumb = extractYouTubeVideoIdFromUrl(trimmed);
    if (fromThumb) {
      if (trimmed.includes('maxresdefault') || trimmed.includes('sddefault') || trimmed.includes('hq720')) {
        return trimmed;
      }
      return `https://i.ytimg.com/vi/${fromThumb}/hqdefault.jpg`;
    }
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      return trimmed;
    }
  }
  if (fromSource) {
    return `https://i.ytimg.com/vi/${fromSource}/hqdefault.jpg`;
  }
  return rawUrl?.trim() || '';
}

async function optimizeSavedLocalImage(filePath: string, kind: StoredMediaKind): Promise<void> {
  // High-definition caps preserve full sharpness without artificial blur or excessive compression
  const resizeSpec =
    kind === 'cast'
      ? '600x800>'
      : kind === 'poster'
        ? '900x1350>'
        : kind === 'backdrop'
          ? '1920x1080>'
          : '1280x720>';
  const quality = kind === 'cast' ? '86' : '88';
  const outTmp = `${filePath}.opt.${process.pid}.jpg`;
  try {
    await execFileAsync(
      'convert',
      [filePath, '-auto-orient', '-strip', '-resize', resizeSpec, '-sampling-factor', '4:2:0', '-quality', quality, outTmp],
      { timeout: 8000 }
    );
    if (fs.existsSync(outTmp)) {
      const origSize = fs.statSync(filePath).size;
      const optSize = fs.statSync(outTmp).size;
      if (optSize > 0 && optSize < origSize && filePath.toLowerCase().endsWith('.jpg')) {
        fs.renameSync(outTmp, filePath);
      } else {
        fs.unlinkSync(outTmp);
      }
    }
  } catch {
    if (fs.existsSync(outTmp)) {
      try {
        fs.unlinkSync(outTmp);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}

export async function saveRemoteImageToLocalStorage(
  rawUrl: string | undefined,
  kind: StoredMediaKind,
  options?: { bypassSoftCap?: boolean }
): Promise<string> {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  // Never download thousands of episode thumbnails onto local disk — serve by external CDN URL at runtime
  if (kind === 'thumbnail') {
    if (trimmed.startsWith(LOCAL_MEDIA_URL_PREFIX)) {
      const file = trimmed.slice(LOCAL_MEDIA_URL_PREFIX.length);
      if (resolveSafeLocalMediaFilePath(file)) return trimmed;
      return '';
    }
    return normalizeRemoteEpisodeThumbnailUrl(trimmed);
  }

  const normalized: string = trimmed;

  // Preserve already-stored local files
  if (normalized.startsWith(LOCAL_MEDIA_URL_PREFIX)) {
    const file = normalized.slice(LOCAL_MEDIA_URL_PREFIX.length);
    if (resolveSafeLocalMediaFilePath(file)) {
      return normalized;
    }
    return '';
  }

  // Also unwrap local proxy URLs back to their upstream URL before persisting locally
  let effectiveUrl: string = normalized;
  if (normalized.startsWith('/api/media/image-proxy?')) {
    try {
      const proxyParsed = new URL(normalized, 'http://localhost');
      const inner = proxyParsed.searchParams.get('url');
      if (inner) effectiveUrl = inner;
    } catch {
      return normalized;
    }
  } else if (normalized.startsWith('/')) {
    return normalized;
  }

  const dedupeKey = `${kind}::${effectiveUrl}`;
  const existingPromise = inflightDownloads.get(dedupeKey);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async (): Promise<string> => {
    ensureMediaDir();
    // Never download passive remote images once local disk cache hits its byte/file cap.
    // Manual Owner URL imports get a higher 80 MB ceiling so Owner edits always persist locally.
    const stats = getLocalMediaCacheStats();
    const hardOwnerCeiling = Math.max(MAX_LOCAL_MEDIA_BYTES, 80 * 1024 * 1024);
    if (options?.bypassSoftCap ? stats.bytes >= hardOwnerCeiling : stats.atCap) {
      return effectiveUrl;
    }
    const candidates = getCandidateOriginalImageUrls(effectiveUrl);

    for (const candidateUrl of candidates) {
      const check = validateSafeExternalUrl(candidateUrl);
      if (!check.valid || !check.url) continue;

      const urlHash = crypto
        .createHash('sha256')
        .update(`${kind}:${candidateUrl}`)
        .digest('hex')
        .slice(0, 20);

      // Fast disk cache hit across known extensions
      for (const ext of ['jpg', 'png', 'webp', 'gif', 'avif']) {
        const existingName = `${kind}_${urlHash}.${ext}`;
        const hit = resolveSafeLocalMediaFilePath(existingName);
        if (hit && fs.statSync(hit.filePath).size > 0) {
          return `${LOCAL_MEDIA_URL_PREFIX}${existingName}`;
        }
      }

      try {
        const resp = await fetch(check.url.toString(), {
          headers: {
            'User-Agent': 'DastaanMPlus/1.0 (https://dastaanmplus.app)',
            Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          },
          signal: AbortSignal.timeout(9000),
        });
        if (!resp.ok) continue;

        const ct = (resp.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
        const lenHeader = Number(resp.headers.get('content-length') || '0');
        if (lenHeader > MAX_IMAGE_BYTES) continue;

        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) continue;

        const detected = detectImageTypeFromBuffer(buf);
        const ext = detected?.ext || ALLOWED_IMAGE_MIME_TO_EXT[ct];
        if (!ext) continue;

        // Guard against YouTube's tiny 120x90 grey "no thumbnail" placeholder on maxresdefault/hq720
        if (check.url.hostname.includes('ytimg.com') && detected?.ext === 'jpg') {
          const dims = getJpegDimensions(buf);
          if (dims && dims.width <= 160 && dims.height <= 120) {
            continue;
          }
        }

        const filename = `${kind}_${urlHash}.${ext}`;
        const destPath = path.resolve(MEDIA_DIR, filename);
        if (!destPath.startsWith(MEDIA_DIR + path.sep)) continue;

        const tmpPath = path.resolve(MEDIA_DIR, `${filename}.${process.pid}.${Date.now()}.tmp`);
        fs.writeFileSync(tmpPath, buf);
        fs.renameSync(tmpPath, destPath);
        if (buf.length > 180 * 1024 && (ext === 'jpg' || ext === 'jpeg')) {
          await optimizeSavedLocalImage(destPath, kind);
        }
        invalidateLocalMediaStatsCache();
        try {
          const finalBuf = fs.readFileSync(destPath);
          void uploadMediaFileToR2(filename, finalBuf, detected?.mime || ct || 'image/jpeg');
        } catch {
          // non-fatal R2 background sync
        }

        return `${LOCAL_MEDIA_URL_PREFIX}${filename}`;
      } catch {
        // Try next candidate URL
      }
    }

    // Fallback cleanly to normalized HTTP URL if remote server was unreachable
    return effectiveUrl;
  })();

  inflightDownloads.set(dedupeKey, task);
  try {
    return await task;
  } finally {
    inflightDownloads.delete(dedupeKey);
  }
}

export async function saveUploadedImageBufferToLocalStorage(
  buffer: Buffer,
  kind: Exclude<StoredMediaKind, 'thumbnail'>
): Promise<{
  ok: true;
  url: string;
  mimeType: string;
  sizeBytes: number;
}> {
  if (!Buffer.isBuffer(buffer) || buffer.length < 128) {
    throw new Error('Uploaded file is empty or too small to be a valid image.');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error('Uploaded image exceeds the 8 MB maximum file size limit.');
  }
  const detected = detectImageTypeFromBuffer(buffer);
  if (!detected) {
    throw new Error('Unsupported or corrupted file. Upload a real JPG, JPEG, PNG, or WebP image.');
  }

  ensureMediaDir();
  const hardCeiling = Math.max(MAX_LOCAL_MEDIA_BYTES, 80 * 1024 * 1024);
  const stats = getLocalMediaCacheStats();
  if (stats.bytes >= hardCeiling && !process.env.R2_BUCKET_NAME) {
    throw new Error('Server media storage limit reached. Run Safe Media Cache Cleanup first.');
  }

  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 20);
  const filename = `${kind}_up_${hash}.${detected.ext}`;
  const destPath = path.resolve(MEDIA_DIR, filename);
  if (!destPath.startsWith(MEDIA_DIR + path.sep)) {
    throw new Error('Invalid destination media path.');
  }

  const tmpPath = path.resolve(MEDIA_DIR, `${filename}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, destPath);
  if (buffer.length > 180 * 1024 && (detected.ext === 'jpg' || detected.ext === 'jpeg')) {
    await optimizeSavedLocalImage(destPath, kind);
  }
  invalidateLocalMediaStatsCache();
  const finalBuf = fs.readFileSync(destPath);
  try {
    void uploadMediaFileToR2(filename, finalBuf, detected.mime);
  } catch {
    // non-fatal R2 background sync
  }
  return {
    ok: true,
    url: `${LOCAL_MEDIA_URL_PREFIX}${filename}`,
    mimeType: detected.mime,
    sizeBytes: finalBuf.length,
  };
}

export async function persistContentAssets(
  content: Pick<
    MediaContent,
    'posterUrl' | 'backdropUrl' | 'posterOriginalUrl' | 'backdropOriginalUrl' | 'cast'
  >
): Promise<boolean> {
  // Prevent external CDN images from ballooning the Cloud Run container image past 250 MB.
  // Only mirror remote URLs when external R2 object storage is configured or explicitly opted in.
  const shouldMirrorExternal =
    Boolean(process.env.R2_BUCKET_NAME && process.env.R2_ACCESS_KEY_ID) ||
    process.env.DASTAAN_MIRROR_LOCAL_MEDIA === 'true';
  if (!shouldMirrorExternal) {
    return false;
  }

  let changed = false;

  if (content.posterUrl && !isLocalMediaUrl(content.posterUrl)) {
    if (!content.posterOriginalUrl) {
      content.posterOriginalUrl = content.posterUrl;
      changed = true;
    }
    const savedPoster = await saveRemoteImageToLocalStorage(content.posterUrl, 'poster');
    if (savedPoster && savedPoster !== content.posterUrl) {
      content.posterUrl = savedPoster;
      changed = true;
    }
  } else if (content.posterUrl && isLocalMediaUrl(content.posterUrl)) {
    const file = extractLocalMediaFilename(content.posterUrl);
    if (file && !resolveSafeLocalMediaFilePath(file) && content.posterOriginalUrl) {
      const healed = await saveRemoteImageToLocalStorage(content.posterOriginalUrl, 'poster');
      if (healed && healed !== content.posterUrl) {
        content.posterUrl = healed;
        changed = true;
      }
    }
  }

  if (content.backdropUrl && !isLocalMediaUrl(content.backdropUrl)) {
    if (!content.backdropOriginalUrl) {
      content.backdropOriginalUrl = content.backdropUrl;
      changed = true;
    }
    const savedBackdrop = await saveRemoteImageToLocalStorage(content.backdropUrl, 'backdrop');
    if (savedBackdrop && savedBackdrop !== content.backdropUrl) {
      content.backdropUrl = savedBackdrop;
      changed = true;
    }
  } else if (content.backdropUrl && isLocalMediaUrl(content.backdropUrl)) {
    const file = extractLocalMediaFilename(content.backdropUrl);
    if (file && !resolveSafeLocalMediaFilePath(file) && content.backdropOriginalUrl) {
      const healed = await saveRemoteImageToLocalStorage(content.backdropOriginalUrl, 'backdrop');
      if (healed && healed !== content.backdropUrl) {
        content.backdropUrl = healed;
        changed = true;
      }
    }
  }

  if (Array.isArray(content.cast) && content.cast.length > 0) {
    const updatedCast = await Promise.all(
      content.cast.map(async (member) => {
        if (!member.imageUrl) return member;
        if (!isLocalMediaUrl(member.imageUrl)) {
          const orig = member.originalImageUrl || member.imageUrl;
          const savedCastImg = await saveRemoteImageToLocalStorage(member.imageUrl, 'cast');
          if (savedCastImg && savedCastImg !== member.imageUrl) {
            changed = true;
            return { ...member, imageUrl: savedCastImg, originalImageUrl: orig };
          }
          return member.originalImageUrl ? member : { ...member, originalImageUrl: orig };
        }
        const file = extractLocalMediaFilename(member.imageUrl);
        if (file && !resolveSafeLocalMediaFilePath(file) && member.originalImageUrl) {
          const healed = await saveRemoteImageToLocalStorage(member.originalImageUrl, 'cast');
          if (healed && healed !== member.imageUrl) {
            changed = true;
            return { ...member, imageUrl: healed };
          }
        }
        return member;
      })
    );
    content.cast = updatedCast;
  }

  return changed;
}

export async function persistEpisodeThumbnail(
  episode: Pick<Episode, 'thumbnailUrl'> & { source?: { url?: string } }
): Promise<boolean> {
  const nextUrl = normalizeRemoteEpisodeThumbnailUrl(episode.thumbnailUrl, episode.source?.url);
  if (nextUrl && nextUrl !== episode.thumbnailUrl) {
    episode.thumbnailUrl = nextUrl;
    return true;
  }
  return false;
}

function findItemYoutubeImageCandidates(item: MediaContent, episodes: Episode[]): string[] {
  const urls: string[] = [];
  const push = (u?: string) => {
    if (u && !urls.includes(u)) urls.push(u);
  };
  if (item.source?.url) {
    const vid = extractYouTubeVideoIdFromUrl(item.source.url);
    if (vid) push(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
  }
  if (item.teaserSource?.url) {
    const vid = extractYouTubeVideoIdFromUrl(item.teaserSource.url);
    if (vid) push(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
  }
  for (const ep of episodes) {
    if (ep.contentId !== item.id) continue;
    const vid =
      extractYouTubeVideoIdFromUrl(ep.source?.url) ||
      extractYouTubeVideoIdFromUrl(ep.thumbnailUrl) ||
      extractYouTubeVideoIdFromUrl(ep.sourceReference);
    if (vid) {
      push(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
      if (urls.length >= 3) break;
    } else if (ep.thumbnailUrl && /^https?:\/\//i.test(ep.thumbnailUrl)) {
      push(ep.thumbnailUrl);
      if (urls.length >= 3) break;
    }
  }
  return urls;
}

async function lookupVerifiedActorImageFromWikipedia(actorName: string): Promise<string | null> {
  const cleanName = actorName.trim();
  if (!cleanName || cleanName.length < 3) return null;
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
      cleanName
    )}&prop=pageimages|pageprops&piprop=thumbnail|original&pithumbsize=500&redirects=1&format=json`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'DastaanMPlus/1.0 (https://dastaanmplus.app)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            missing?: string;
            thumbnail?: { source?: string };
            original?: { source?: string };
            pageprops?: { disambiguation?: string };
          }
        >;
      };
    };
    for (const page of Object.values(json.query?.pages || {})) {
      if (page.missing !== undefined || page.pageprops?.disambiguation !== undefined) continue;
      const src = page.thumbnail?.source || page.original?.source;
      if (src && src.startsWith('https://')) {
        return src;
      }
    }
  } catch {
    // non-fatal external lookup failure
  }
  return null;
}

export async function healLocalMediaFilenameFromStore(
  store: AppStoreData,
  filename: string
): Promise<{ filePath: string; contentType: string; updatedStore: boolean } | null> {
  const cleanName = extractLocalMediaFilename(`${LOCAL_MEDIA_URL_PREFIX}${filename}`) || filename.split('?')[0].trim();
  const existing = resolveSafeLocalMediaFilePath(cleanName);
  if (existing) {
    return { ...existing, updatedStore: false };
  }

  const r2Restored = await resolveLocalMediaVariant(cleanName);
  if (r2Restored) {
    return { ...r2Restored, updatedStore: false };
  }

  const targetLocalUrl = `${LOCAL_MEDIA_URL_PREFIX}${cleanName}`;
  for (const item of store.content) {
    if (item.posterUrl === targetLocalUrl) {
      const candidates = [
        ...(item.posterOriginalUrl ? [item.posterOriginalUrl] : []),
        ...findItemYoutubeImageCandidates(item, store.episodes),
      ];
      for (const candidate of candidates) {
        const saved = await saveRemoteImageToLocalStorage(candidate, 'poster');
        const savedName = extractLocalMediaFilename(saved);
        if (savedName) {
          const hit = resolveSafeLocalMediaFilePath(savedName);
          if (hit) {
            item.posterOriginalUrl = item.posterOriginalUrl || candidate;
            item.posterUrl = saved;
            return { ...hit, updatedStore: true };
          }
        }
      }
    }

    if (item.backdropUrl === targetLocalUrl) {
      const candidates = [
        ...(item.backdropOriginalUrl ? [item.backdropOriginalUrl] : []),
        ...findItemYoutubeImageCandidates(item, store.episodes),
      ];
      for (const candidate of candidates) {
        const saved = await saveRemoteImageToLocalStorage(candidate, 'backdrop');
        const savedName = extractLocalMediaFilename(saved);
        if (savedName) {
          const hit = resolveSafeLocalMediaFilePath(savedName);
          if (hit) {
            item.backdropOriginalUrl = item.backdropOriginalUrl || candidate;
            item.backdropUrl = saved;
            return { ...hit, updatedStore: true };
          }
        }
      }
    }

    if (Array.isArray(item.cast)) {
      for (const member of item.cast) {
        if (member.imageUrl === targetLocalUrl) {
          const fallbackSrc =
            member.originalImageUrl ||
            (await lookupVerifiedActorImageFromWikipedia(member.name));
          if (fallbackSrc) {
            const saved = await saveRemoteImageToLocalStorage(fallbackSrc, 'cast');
            const savedName = extractLocalMediaFilename(saved);
            if (savedName) {
              const hit = resolveSafeLocalMediaFilePath(savedName);
              if (hit) {
                member.originalImageUrl = member.originalImageUrl || fallbackSrc;
                member.imageUrl = saved;
                return { ...hit, updatedStore: true };
              }
            }
          }
        }
      }
    }
  }

  return null;
}

export async function recoverMissingLocalMediaFromStore(
  store: AppStoreData,
  options?: { maxItems?: number }
): Promise<{
  scannedItems: number;
  recoveredPosters: number;
  recoveredBackdrops: number;
  recoveredCast: number;
  stillMissing: number;
}> {
  const maxItems = Math.max(1, options?.maxItems ?? store.content.length);
  let scannedItems = 0;
  let recoveredPosters = 0;
  let recoveredBackdrops = 0;
  let recoveredCast = 0;
  let stillMissing = 0;

  for (const item of store.content) {
    if (scannedItems >= maxItems) break;

    const posterFile = extractLocalMediaFilename(item.posterUrl);
    const backdropFile = extractLocalMediaFilename(item.backdropUrl);
    const missingPoster = Boolean(posterFile && !resolveSafeLocalMediaFilePath(posterFile));
    const missingBackdrop = Boolean(backdropFile && !resolveSafeLocalMediaFilePath(backdropFile));
    const missingCastIdx: number[] = [];
    if (Array.isArray(item.cast)) {
      item.cast.forEach((m, idx) => {
        const cf = extractLocalMediaFilename(m.imageUrl);
        if (cf && !resolveSafeLocalMediaFilePath(cf)) {
          missingCastIdx.push(idx);
        }
      });
    }

    if (!missingPoster && !missingBackdrop && missingCastIdx.length === 0) {
      continue;
    }

    scannedItems += 1;

    if (missingPoster && posterFile) {
      const healed = await healLocalMediaFilenameFromStore(store, posterFile);
      if (healed) {
        recoveredPosters += 1;
      } else {
        stillMissing += 1;
      }
    }

    if (missingBackdrop && backdropFile) {
      const healed = await healLocalMediaFilenameFromStore(store, backdropFile);
      if (healed) {
        recoveredBackdrops += 1;
      } else {
        stillMissing += 1;
      }
    }

    for (const idx of missingCastIdx) {
      const member = item.cast[idx];
      const cf = extractLocalMediaFilename(member.imageUrl);
      if (!cf) continue;
      const healed = await healLocalMediaFilenameFromStore(store, cf);
      if (healed) {
        recoveredCast += 1;
      } else {
        // Clear dead unrecoverable local cast file URL (preserving actor name & role cleanly)
        member.imageUrl = '';
        stillMissing += 1;
      }
    }
  }

  return {
    scannedItems,
    recoveredPosters,
    recoveredBackdrops,
    recoveredCast,
    stillMissing,
  };
}

