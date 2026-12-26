import fs from 'fs';
import path from 'path';
import type { MediaContent } from '../src/types';
import type { AppStoreData } from './store';

const MEDIA_DIR = path.resolve(process.cwd(), 'data', 'media');
const PK_NETWORK_RE = /\b(?:geo|green|hum|ary|express|ptv|urdu\s*1|bol|a[-\s]?plus|aan|pakistan|pakistani|urdu|lollywood)\b/i;
const DRAMA_HINT_RE = /\b(?:drama|serial|television|tv\s+series|miniseries|soap|pakistani|urdu|geo|hum|ary|green)\b/i;

export type PosterQualityStatus =
  | 'portrait_hd'
  | 'portrait_lowres'
  | 'landscape_or_square'
  | 'broken'
  | 'missing';

export interface PosterCheckResult {
  status: PosterQualityStatus;
  width?: number;
  height?: number;
  aspectRatio?: number;
  mimeType?: string;
  error?: string;
}

function normTitle(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\|.*$/, '')
    .replace(/\b(?:ost|drama|serial|full|hd|4k|season\s*\d+|all\s+episodes?|complete)\b/gi, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isExactTitleMatch(dramaTitle: string, candidateTitle: string): boolean {
  const a = normTitle(dramaTitle);
  const b = normTitle(candidateTitle);
  if (!a || !b) return false;
  return a === b;
}

function parseDims(buf: Buffer): { width?: number; height?: number; mime?: string } {
  if (buf.length < 16) return {};
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), mime: 'image/png' };
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), mime: 'image/gif' };
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf.length >= 30 &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunk = buf.subarray(12, 16).toString('ascii');
    if (chunk === 'VP8X' && buf.length >= 30) {
      return {
        width: 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16)),
        height: 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16)),
        mime: 'image/webp',
      };
    }
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff,
        mime: 'image/webp',
      };
    }
    return { mime: 'image/webp' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i += 1;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xd8 || marker === 0xd9) {
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 9 < buf.length) {
          return {
            height: buf.readUInt16BE(i + 5),
            width: buf.readUInt16BE(i + 7),
            mime: 'image/jpeg',
          };
        }
        break;
      }
      if (len < 2) break;
      i += 2 + len;
    }
    return { mime: 'image/jpeg' };
  }
  return {};
}

function classifyDims(width?: number, height?: number, mime?: string): PosterCheckResult {
  if (!width || !height) {
    return { status: 'portrait_lowres', mimeType: mime };
  }
  const ratio = Number((width / height).toFixed(3));
  if (ratio > 0.85) {
    return { status: 'landscape_or_square', width, height, aspectRatio: ratio, mimeType: mime };
  }
  if (width >= 400 && height >= 600) {
    return { status: 'portrait_hd', width, height, aspectRatio: ratio, mimeType: mime };
  }
  return { status: 'portrait_lowres', width, height, aspectRatio: ratio, mimeType: mime };
}

export async function inspectPosterUrl(url?: string): Promise<PosterCheckResult> {
  if (!url || !url.trim()) return { status: 'missing', error: 'No poster URL set.' };
  const trimmed = url.trim();

  if (trimmed.startsWith('/api/media/files/')) {
    const filename = path.basename(trimmed.slice('/api/media/files/'.length));
    const full = path.resolve(MEDIA_DIR, filename);
    if (!full.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(full)) {
      return { status: 'broken', error: 'Local poster file missing on disk.' };
    }
    try {
      const stat = fs.statSync(full);
      const fd = fs.openSync(full, 'r');
      const header = Buffer.alloc(Math.min(stat.size, 65536));
      fs.readSync(fd, header, 0, header.length, 0);
      fs.closeSync(fd);
      const d = parseDims(header);
      return classifyDims(d.width, d.height, d.mime || 'image/jpeg');
    } catch (err) {
      return { status: 'broken', error: (err as Error).message };
    }
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return { status: 'broken', error: 'Unsupported URL scheme.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(trimmed, {
      method: 'GET',
      headers: {
        'User-Agent': 'DastaanMPlus/1.0 (https://dastaan-m-plus.app; poster-validator)',
        Range: 'bytes=0-65535',
        Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok && resp.status !== 206) {
      return { status: 'broken', error: `HTTP ${resp.status}` };
    }
    const ct = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') {
      return { status: 'broken', error: `Non-image response: ${ct}` };
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 256) {
      return { status: 'broken', error: `Payload too small (${buf.length} bytes)` };
    }
    const d = parseDims(buf);
    return classifyDims(d.width, d.height, d.mime || ct || 'image/jpeg');
  } catch (err) {
    return { status: 'broken', error: (err as Error).message || 'Fetch error' };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'DastaanMPlus/1.0 (https://dastaan-m-plus.app; poster-discovery)',
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return (await resp.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface DiscoveredPoster {
  url: string;
  source: string;
  width?: number;
  height?: number;
  aspectRatio?: number;
}

async function findTvmazePortraitPoster(item: MediaContent): Promise<DiscoveredPoster | null> {
  const q = item.title.replace(/\|.*$/, '').trim();
  const rows = await fetchJson<
    {
      show?: {
        name?: string;
        language?: string;
        premiered?: string;
        network?: { name?: string; country?: { code?: string } };
        webChannel?: { name?: string; country?: { code?: string } };
        image?: { original?: string; medium?: string };
      };
    }[]
  >(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`);

  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const show = row?.show;
    if (!show?.name || !show.image?.original) continue;
    if (!isExactTitleMatch(q, show.name)) continue;

    const netName = show.network?.name || show.webChannel?.name || '';
    const country = show.network?.country?.code || show.webChannel?.country?.code || '';
    const lang = show.language || '';
    const isPkOrUrdu =
      lang.toLowerCase() === 'urdu' ||
      country.toUpperCase() === 'PK' ||
      PK_NETWORK_RE.test(netName);

    const showYear = show.premiered ? Number(show.premiered.slice(0, 4)) : 0;
    const itemYear = item.releaseYearConfirmed && item.releaseYear ? item.releaseYear : 0;
    const yearMatches = itemYear > 0 && showYear > 0 && Math.abs(showYear - itemYear) <= 1;

    if (!isPkOrUrdu && !yearMatches) continue;
    if (isPkOrUrdu || yearMatches) {
      const check = await inspectPosterUrl(show.image.original);
      if (check.status === 'portrait_hd' || check.status === 'portrait_lowres') {
        return {
          url: show.image.original,
          source: 'tvmaze',
          width: check.width,
          height: check.height,
          aspectRatio: check.aspectRatio,
        };
      }
    }
  }
  return null;
}

async function findImdbPortraitPoster(item: MediaContent): Promise<DiscoveredPoster | null> {
  const cleanTitle = normTitle(item.title);
  if (!cleanTitle) return null;
  const slug = cleanTitle.replace(/\s+/g, '_');
  const url = `https://v3.sg.media-imdb.com/suggestion/${slug[0]}/${encodeURIComponent(slug)}.json`;
  const data = await fetchJson<{
    d?: {
      id?: string;
      l?: string;
      q?: string;
      qid?: string;
      s?: string;
      y?: number;
      i?: { imageUrl?: string; width?: number; height?: number };
    }[];
  }>(url);

  const castLower = new Set((item.cast || []).map((c) => (c.name || '').trim().toLowerCase()).filter(Boolean));
  const itemYear = item.releaseYearConfirmed && item.releaseYear ? item.releaseYear : 0;

  for (const entry of data?.d || []) {
    if (!entry?.id?.startsWith('tt') || !entry.l || !entry.i?.imageUrl) continue;
    if (!isExactTitleMatch(item.title, entry.l)) continue;

    const qid = (entry.qid || '').toLowerCase();
    if (item.type === 'drama' && !['tvseries', 'tvminiseries', 'tvepisode'].includes(qid)) continue;
    if (item.type === 'movie' && !['movie', 'tvmovie'].includes(qid)) continue;

    const w = entry.i.width || 0;
    const h = entry.i.height || 0;
    if (w > 0 && h > 0 && w / h > 0.85) continue; // Portrait only!

    const starsText = (entry.s || '').toLowerCase();
    const castOverlap = Array.from(castLower).some((n) => n.length >= 5 && starsText.includes(n));
    const yearMatches = itemYear > 0 && typeof entry.y === 'number' && Math.abs(entry.y - itemYear) <= 1;
    const pkHint = PK_NETWORK_RE.test(starsText);

    if (!castOverlap && !yearMatches && !pkHint) continue;

    // Request 1200px-class width variant on Amazon media CDN (preserves exact native aspect ratio)
    const highRes = entry.i.imageUrl.includes('._V1_.jpg')
      ? entry.i.imageUrl.replace('._V1_.jpg', '._V1_UX1200_.jpg')
      : entry.i.imageUrl;

    const check = await inspectPosterUrl(highRes);
    if (check.status === 'portrait_hd' || check.status === 'portrait_lowres') {
      return {
        url: highRes,
        source: `imdb:${entry.id}`,
        width: check.width,
        height: check.height,
        aspectRatio: check.aspectRatio,
      };
    }
  }
  return null;
}

async function findWikipediaPortraitPoster(item: MediaContent): Promise<DiscoveredPoster | null> {
  const base = item.title.replace(/\|.*$/, '').trim();
  const candidates = [base, `${base} (TV series)`, `${base} (Pakistani TV series)`];
  for (const title of candidates) {
    const data = await fetchJson<{
      type?: string;
      description?: string;
      extract?: string;
      originalimage?: { source?: string; width?: number; height?: number };
      thumbnail?: { source?: string; width?: number; height?: number };
    }>(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/\s+/g, '_'))}`);
    if (!data || data.type === 'disambiguation') continue;
    const text = `${data.description || ''} ${data.extract || ''}`;
    if (!DRAMA_HINT_RE.test(text) || !PK_NETWORK_RE.test(text)) continue;

    const img = data.originalimage || data.thumbnail;
    if (!img?.source || /\.(svg|ico)(\?|$)/i.test(img.source)) continue;
    if (img.width && img.height && img.width / img.height > 0.85) continue;

    const check = await inspectPosterUrl(img.source);
    if (check.status === 'portrait_hd' || check.status === 'portrait_lowres') {
      return {
        url: img.source,
        source: 'wikipedia:en',
        width: check.width,
        height: check.height,
        aspectRatio: check.aspectRatio,
      };
    }
  }
  return null;
}

export async function discoverPortraitPosterForContent(
  item: MediaContent
): Promise<DiscoveredPoster | null> {
  // 1. TVmaze Shows API (exact source matching Shaidai & Zabt!)
  const tv = await findTvmazePortraitPoster(item);
  if (tv) return tv;

  // 2. IMDb public suggestion CDN (strict exact title + cast/year/PK match + portrait only)
  const imdb = await findImdbPortraitPoster(item);
  if (imdb) return imdb;

  // 3. Wikipedia EN summary (strict Pakistani drama verification + portrait only)
  const wiki = await findWikipediaPortraitPoster(item);
  if (wiki) return wiki;

  return null;
}

export function buildPosterDiscoveryLinks(title: string, channel?: string) {
  const q = encodeURIComponent(channel ? `${title} ${channel} drama poster` : `${title} Pakistani drama poster`);
  const t = encodeURIComponent(title);
  return [
    { label: 'IMDb', url: `https://www.imdb.com/find/?q=${t}&s=tt` },
    { label: 'TMDB', url: `https://www.themoviedb.org/search?query=${t}` },
    { label: 'TVmaze', url: `https://www.tvmaze.com/search?q=${t}` },
    { label: 'Wikipedia', url: `https://en.wikipedia.org/wiki/Special:Search?search=${t}` },
    { label: 'Geo TV', url: `https://harpalgeo.tv/search/?q=${t}` },
    { label: 'Green TV', url: `https://greenentertainment.tv/?s=${t}` },
    { label: 'HUM TV', url: `https://hum.tv/?s=${t}` },
    { label: 'ARY Digital', url: `https://arydigital.tv/?s=${t}` },
    { label: 'Google Images', url: `https://www.google.com/search?tbm=isch&q=${q}` },
    { label: 'Bing Images', url: `https://www.bing.com/images/search?q=${q}` },
  ];
}

export async function recoverDramaPostersBatch(
  store: AppStoreData,
  options?: { maxLookups?: number; concurrency?: number; contentIds?: string[]; includeMovies?: boolean }
) {
  const maxLookups = Math.max(1, Math.min(500, options?.maxLookups ?? 120));
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 6));
  const idSet = options?.contentIds ? new Set(options.contentIds) : null;

  const candidates = store.content
    .filter((c) => {
      if (idSet) return idSet.has(c.id);
      if (c.isPublished === false) return false;
      if (c.type !== 'drama' && !(options?.includeMovies && c.type === 'movie')) return false;
      // Target missing or non-portrait / YouTube-thumbnail posters first
      const u = (c.posterUrl || '').trim();
      if (!u) return true;
      if (u.includes('i.ytimg.com') || u.includes('img.youtube.com')) return true;
      return false;
    })
    .slice(0, maxLookups);

  let upgraded = 0;
  let unchanged = 0;
  const upgradedItems: { id: string; title: string; source: string; dims: string }[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < candidates.length; i += concurrency) {
    const batch = candidates.slice(i, i + concurrency);
    const hits = await Promise.all(
      batch.map(async (item) => ({ item, hit: await discoverPortraitPosterForContent(item) }))
    );
    for (const { item, hit } of hits) {
      if (hit?.url) {
        if (!item.posterOriginalUrl && item.posterUrl) {
          item.posterOriginalUrl = item.posterUrl;
        }
        item.posterUrl = hit.url;
        if (!item.backdropUrl || item.backdropUrl.includes('i.ytimg.com')) {
          // Keep existing real landscape backdrop if present; otherwise preserve portrait cleanly
          if (!item.backdropUrl) item.backdropUrl = hit.url;
        }
        item.metadataSources = {
          ...(item.metadataSources || {}),
          poster: `${hit.source}${hit.width && hit.height ? ` (${hit.width}x${hit.height})` : ''}`,
        };
        item.updatedAt = nowIso;
        upgraded += 1;
        upgradedItems.push({
          id: item.id,
          title: item.title,
          source: hit.source,
          dims: hit.width && hit.height ? `${hit.width}x${hit.height}` : 'portrait',
        });
      } else {
        unchanged += 1;
      }
    }
  }

  return {
    scanned: candidates.length,
    upgraded,
    unchanged,
    upgradedItems,
  };
}

export function buildAdminPosterAudit(
  store: AppStoreData,
  opts?: { q?: string; filter?: string; page?: number; limit?: number }
) {
  const pubDramas = store.content.filter((c) => c.type === 'drama' && c.isPublished !== false);
  const rows = pubDramas.map((d) => {
    const url = (d.posterUrl || '').trim();
    const isMissing = !url;
    const isYoutube = /i\.ytimg\.com|img\.youtube\.com/i.test(url);
    const isTvmaze = /static\.tvmaze\.com/i.test(url);
    const isImdb = /media-amazon\.com/i.test(url);
    const isWiki = /wikimedia\.org|wikipedia\.org/i.test(url);
    const isLocal = url.startsWith('/api/media/files/');
    const sourceMeta = d.metadataSources?.poster || '';
    const category: 'missing' | 'youtube_wide' | 'portrait_source' | 'local' = isMissing
      ? 'missing'
      : isYoutube
        ? 'youtube_wide'
        : isLocal
          ? 'local'
          : 'portrait_source';
    return {
      id: d.id,
      title: d.title,
      channelOrStudio: d.channelOrStudio,
      releaseYear: d.releaseYearConfirmed ? d.releaseYear : undefined,
      posterUrl: d.posterUrl,
      posterOriginalUrl: d.posterOriginalUrl,
      source: isTvmaze
        ? 'tvmaze'
        : isImdb
          ? 'imdb'
          : isWiki
            ? 'wikimedia'
            : isLocal
              ? 'local_cached'
              : isYoutube
                ? 'youtube_16x9'
                : isMissing
                  ? 'missing'
                  : 'remote',
      sourceMeta,
      category,
      isReference: /^(shaidai|zabt)$/i.test(d.title.trim()),
      discoveryLinks: buildPosterDiscoveryLinks(d.title, d.channelOrStudio),
    };
  });

  const stats = {
    totalPublishedDramas: rows.length,
    portraitSourceCount: rows.filter((r) => r.category === 'portrait_source').length,
    localCachedCount: rows.filter((r) => r.category === 'local').length,
    youtubeWideCount: rows.filter((r) => r.category === 'youtube_wide').length,
    missingCount: rows.filter((r) => r.category === 'missing').length,
    tvmazeCount: rows.filter((r) => r.source === 'tvmaze').length,
    imdbCount: rows.filter((r) => r.source === 'imdb').length,
    wikimediaCount: rows.filter((r) => r.source === 'wikimedia').length,
    referenceTarget: '1200 x 1800 (2:3 portrait — Shaidai & Zabt)',
  };

  let filtered = rows;
  const filter = (opts?.filter || 'all').toLowerCase();
  if (filter === 'needs_upgrade' || filter === 'youtube_wide') {
    filtered = filtered.filter((r) => r.category === 'youtube_wide' || r.category === 'missing');
  } else if (filter === 'missing') {
    filtered = filtered.filter((r) => r.category === 'missing');
  } else if (filter === 'portrait') {
    filtered = filtered.filter((r) => r.category === 'portrait_source' || r.category === 'local');
  }

  const q = (opts?.q || '').trim().toLowerCase();
  if (q) {
    filtered = filtered.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.channelOrStudio || '').toLowerCase().includes(q)
    );
  }

  filtered.sort((a, b) => {
    if (a.isReference && !b.isReference) return -1;
    if (!a.isReference && b.isReference) return 1;
    return a.title.localeCompare(b.title);
  });

  const page = Math.max(1, Number(opts?.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(opts?.limit) || 24));
  const start = (page - 1) * limit;

  return {
    stats,
    totalFiltered: filtered.length,
    page,
    limit,
    items: filtered.slice(start, start + limit),
  };
}
