import fs from 'fs';
import path from 'path';
import type { ActorProfileRecord, CastMember, MediaContent } from '../src/types';
import type { AppStoreData } from './store';

const ACTOR_BIO_HINT_RE =
  /\b(?:actor|actress|model|television|tv|film|cinema|pakistan|pakistani|lollywood|dramas?|serials?|performer|comedian|singer|host|entertainment|writer|director|producer)\b/i;

const MANDATORY_RANK_ONE_NORM = 'danish taimoor';
const MEDIA_DIR = path.resolve(process.cwd(), 'data', 'media');

export function normalizeActorKey(input: string): string {
  return (input || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function slugifyActorId(name: string): string {
  const slug = normalizeActorKey(name)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'unknown';
}

export function makeActorId(name: string): string {
  return `actor_${slugifyActorId(name)}`;
}

const ACTOR_ALIAS_MAP: Record<string, string> = {
  'faysal qureshi': 'Faysal Quraishi',
  'faisal qureshi': 'Faysal Quraishi',
  'faisal quraishi': 'Faysal Quraishi',
  'usmaan peerzada': 'Usman Peerzada',
  'usmaan pirzada': 'Usman Peerzada',
  'usman pirzada': 'Usman Peerzada',
  'tariq jamil': 'Tariq Jameel',
  'sajal ali': 'Sajal Aly',
  'dure fishan saleem': 'Durefishan Saleem',
  'dur e fishan saleem': 'Durefishan Saleem',
  'noor ul hassan': 'Noor Ul Hassan',
  'noor-ul-hassan': 'Noor Ul Hassan',
  'bilal abbas': 'Bilal Abbas Khan',
  'be-hiss': 'Bayhiss',
};

export function canonicalizeActorDisplayName(input: string): string {
  const cleaned = (input || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const folded = cleaned
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ACTOR_ALIAS_MAP[folded] || cleaned;
}

function canonicalActorKey(input: string): string {
  return normalizeActorKey(canonicalizeActorDisplayName(input))
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bmuhammad\b|\bmohammed\b|\bmohammad\b|\bmohd\b/g, 'muhammad')
    .replace(/\baly\b/g, 'ali')
    .replace(/\bqureshi\b/g, 'quraishi')
    .replace(/\busmaan\b/g, 'usman')
    .replace(/\bjamil\b/g, 'jameel')
    .replace(/\bsyed\b/g, 'syed')
    .replace(/\s+/g, ' ')
    .trim();
}

function isStrictActorNameMatch(queryName: string, candidateName: string): boolean {
  const q = normalizeActorKey(queryName).replace(/\s*\(.*?\)\s*/g, '');
  const c = normalizeActorKey(candidateName).replace(/\s*\(.*?\)\s*/g, '');
  if (!q || !c) return false;
  if (q === c) return true;
  const qCanon = canonicalActorKey(q);
  const cCanon = canonicalActorKey(c);
  return qCanon.length > 0 && qCanon === cCanon;
}

export function isUsablePortraitUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/media/files/')) return true;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/\.(svg|ico)(\?|$)/i.test(trimmed)) return false;
  if (/placeholder|no[-_]?image|default[-_]?avatar|flag[_-]of|logo|favicon|blank\.gif/i.test(trimmed)) {
    return false;
  }
  if (/official[_-]?poster|drama[_-]?poster|wikipedia\/en\/.*poster/i.test(trimmed)) {
    return false;
  }
  return true;
}

function isSafeExternalHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// Parse PNG, JPEG, GIF, or WebP pixel dimensions from binary header safely
function parseImageDimensions(buf: Buffer): { width?: number; height?: number; mime?: string } {
  if (buf.length < 16) return {};
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), mime: 'image/png' };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf.length >= 10) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), mime: 'image/gif' };
  }
  // WebP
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
      const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
      const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
      return { width: w, height: h, mime: 'image/webp' };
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
  // JPEG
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

export interface ImageValidationOutcome {
  ok: boolean;
  status: 'valid' | 'broken' | 'missing';
  error?: string;
  mimeType?: string;
  width?: number;
  height?: number;
}

export async function validatePortraitReference(url?: string): Promise<ImageValidationOutcome> {
  if (!url || !url.trim()) return { ok: false, status: 'missing', error: 'No image URL assigned.' };
  const trimmed = url.trim();
  if (!isUsablePortraitUrl(trimmed)) {
    return { ok: false, status: 'broken', error: 'Invalid or placeholder image URL.' };
  }

  // Local media cache file validation
  if (trimmed.startsWith('/api/media/files/')) {
    const filename = path.basename(trimmed.slice('/api/media/files/'.length));
    if (!filename || filename.includes('..') || filename.includes('/')) {
      return { ok: false, status: 'broken', error: 'Invalid local filename.' };
    }
    const fullPath = path.resolve(MEDIA_DIR, filename);
    if (!fullPath.startsWith(MEDIA_DIR + path.sep) || !fs.existsSync(fullPath)) {
      return { ok: false, status: 'broken', error: 'Local media file missing on disk.' };
    }
    try {
      const stat = fs.statSync(fullPath);
      if (stat.size < 256) {
        return { ok: false, status: 'broken', error: `File too small (${stat.size} bytes).` };
      }
      const fd = fs.openSync(fullPath, 'r');
      const header = Buffer.alloc(Math.min(stat.size, 65536));
      fs.readSync(fd, header, 0, header.length, 0);
      fs.closeSync(fd);
      const dims = parseImageDimensions(header);
      if (dims.width && dims.height && (dims.width < 48 || dims.height < 48)) {
        return {
          ok: false,
          status: 'broken',
          error: `Image dimensions too small (${dims.width}x${dims.height}).`,
          width: dims.width,
          height: dims.height,
          mimeType: dims.mime,
        };
      }
      return {
        ok: true,
        status: 'valid',
        mimeType: dims.mime || 'image/jpeg',
        width: dims.width,
        height: dims.height,
      };
    } catch (err) {
      return { ok: false, status: 'broken', error: (err as Error).message };
    }
  }

  if (!isSafeExternalHttpUrl(trimmed)) {
    return { ok: false, status: 'broken', error: 'Blocked non-public image host.' };
  }

  // Remote image validation via Range GET (checks status, content-type, header dimensions)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(trimmed, {
      method: 'GET',
      headers: {
        'User-Agent': 'DastaanMPlus/1.0 (https://dastaan-m-plus.app; portrait-validator)',
        Range: 'bytes=0-65535',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok && resp.status !== 206) {
      return { ok: false, status: 'broken', error: `HTTP ${resp.status}` };
    }
    const ct = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ct && !ct.startsWith('image/') && ct !== 'application/octet-stream') {
      return { ok: false, status: 'broken', error: `Non-image content-type: ${ct}` };
    }
    if (ct.includes('svg')) {
      return { ok: false, status: 'broken', error: 'SVG icons are not accepted as actor portraits.' };
    }
    const arr = await resp.arrayBuffer();
    const buf = Buffer.from(arr);
    if (buf.length < 256) {
      return { ok: false, status: 'broken', error: `Image payload too small (${buf.length} bytes).` };
    }
    const dims = parseImageDimensions(buf);
    if (!ct.startsWith('image/') && !dims.mime) {
      return { ok: false, status: 'broken', error: 'Unrecognized image header.' };
    }
    if (dims.width && dims.height && (dims.width < 48 || dims.height < 48)) {
      return {
        ok: false,
        status: 'broken',
        error: `Image dimensions too small (${dims.width}x${dims.height}).`,
        width: dims.width,
        height: dims.height,
        mimeType: dims.mime || ct,
      };
    }
    return {
      ok: true,
      status: 'valid',
      mimeType: dims.mime || ct || 'image/jpeg',
      width: dims.width,
      height: dims.height,
    };
  } catch (err) {
    return { ok: false, status: 'broken', error: (err as Error).message || 'Fetch failed' };
  } finally {
    clearTimeout(timer);
  }
}

export interface DiscoveryHit {
  url?: string;
  source?: string;
  attribution?: string;
  rights?: string;
  bio?: string;
  wikidataId?: string;
  imdbId?: string;
  tmdbId?: string;
  sourcesChecked: string[];
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'DastaanMPlus/1.0 (https://dastaan-m-plus.app; verified-cast-portraits)',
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

function cleanBio(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  const sentences = trimmed.match(/[^.!?]+[.!?]+/g);
  if (sentences && sentences.length > 0) {
    return sentences.slice(0, 2).join(' ').slice(0, 320).trim();
  }
  return trimmed.slice(0, 320);
}

async function fetchTvmazeActor(actorName: string): Promise<{
  url?: string;
  source?: string;
  attribution?: string;
  rights?: string;
} | null> {
  const endpoint = `https://api.tvmaze.com/search/people?q=${encodeURIComponent(actorName)}`;
  const rows = await fetchJsonWithTimeout<
    { person?: { id?: number; name?: string; url?: string; image?: { medium?: string; original?: string } } }[]
  >(endpoint, 5000);
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    const p = row?.person;
    if (!p?.name || !isStrictActorNameMatch(actorName, p.name)) continue;
    const candidate = p.image?.original || p.image?.medium || '';
    if (isUsablePortraitUrl(candidate)) {
      return {
        url: candidate,
        source: 'tvmaze',
        attribution: `TVmaze (${p.name})`,
        rights: 'public_api_verified',
      };
    }
  }
  return null;
}

async function fetchWikipediaSummary(
  title: string,
  lang = 'en'
): Promise<{
  url?: string;
  bio?: string;
  wikidataId?: string;
  source?: string;
  attribution?: string;
  rights?: string;
} | null> {
  const endpoint = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
    title.replace(/\s+/g, '_')
  )}`;
  const data = await fetchJsonWithTimeout<{
    type?: string;
    title?: string;
    description?: string;
    extract?: string;
    wikibase_item?: string;
    thumbnail?: { source?: string };
    originalimage?: { source?: string };
  }>(endpoint, 5000);
  if (!data || data.type === 'disambiguation') return null;
  const bioText = `${data.description || ''} ${data.extract || ''}`;
  if (lang === 'en' && !ACTOR_BIO_HINT_RE.test(bioText)) return null;
  const candidate = data.thumbnail?.source || data.originalimage?.source || '';
  return {
    url: isUsablePortraitUrl(candidate) ? candidate : undefined,
    bio: lang === 'en' ? cleanBio(data.extract || data.description) : undefined,
    wikidataId: data.wikibase_item,
    source: isUsablePortraitUrl(candidate) ? `wikipedia:${lang}` : undefined,
    attribution: isUsablePortraitUrl(candidate) ? `Wikipedia (${lang.toUpperCase()}: ${data.title || title})` : undefined,
    rights: isUsablePortraitUrl(candidate) ? 'cc_by_sa_wikimedia' : undefined,
  };
}

async function searchWikipediaActorPageTitle(actorName: string): Promise<string | null> {
  const q = `${actorName} Pakistani actor`;
  const endpoint = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    q
  )}&srlimit=3&format=json&origin=*`;
  const json = await fetchJsonWithTimeout<{
    query?: { search?: { title?: string }[] };
  }>(endpoint, 5000);
  for (const r of json?.query?.search || []) {
    const t = (r.title || '').trim();
    if (isStrictActorNameMatch(actorName, t)) return t;
  }
  return null;
}

async function fetchWikidataDetails(
  actorName: string,
  knownWikidataId?: string
): Promise<{
  wikidataId?: string;
  imdbId?: string;
  tmdbId?: string;
  bio?: string;
  url?: string;
  source?: string;
  attribution?: string;
  rights?: string;
  otherWikiSitelinks?: { lang: string; title: string }[];
} | null> {
  let qid = knownWikidataId;
  if (!qid) {
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
      actorName
    )}&language=en&limit=4&format=json`;
    const sr = await fetchJsonWithTimeout<{
      search?: { id?: string; label?: string; description?: string }[];
    }>(searchUrl, 5500);
    for (const hit of sr?.search || []) {
      if (!hit.id || !hit.label) continue;
      if (!isStrictActorNameMatch(actorName, hit.label)) continue;
      if (hit.description && !ACTOR_BIO_HINT_RE.test(hit.description)) continue;
      qid = hit.id;
      break;
    }
  }
  if (!qid) return null;

  const entUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
    qid
  )}&props=claims|descriptions|sitelinks&languages=en&format=json`;
  const entJson = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      {
        descriptions?: { en?: { value?: string } };
        claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]>;
        sitelinks?: Record<string, { title?: string }>;
      }
    >;
  }>(entUrl, 5500);

  const entity = entJson?.entities?.[qid];
  if (!entity) return null;
  const claims = entity.claims || {};
  const desc = entity.descriptions?.en?.value || '';
  if (desc && !ACTOR_BIO_HINT_RE.test(desc)) {
    return null;
  }

  const p18 = claims.P18?.[0]?.mainsnak?.datavalue?.value;
  const p345 = claims.P345?.[0]?.mainsnak?.datavalue?.value;
  const p4985 = claims.P4985?.[0]?.mainsnak?.datavalue?.value;

  let commonsUrl: string | undefined;
  let commonsFile: string | undefined;
  if (typeof p18 === 'string' && p18.trim()) {
    commonsFile = p18.trim();
    const infoUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
      `File:${commonsFile}`
    )}&prop=imageinfo&iiprop=url|size|mime&iiurlwidth=500&format=json`;
    const iiJson = await fetchJsonWithTimeout<{
      query?: { pages?: Record<string, { imageinfo?: { thumburl?: string; url?: string; mime?: string }[] }> };
    }>(infoUrl, 5500);
    const pages = iiJson?.query?.pages || {};
    const firstPage = Object.values(pages)[0];
    const info = firstPage?.imageinfo?.[0];
    const candidate = info?.thumburl || info?.url || '';
    if (info?.mime?.startsWith('image/') && !info.mime.includes('svg') && isUsablePortraitUrl(candidate)) {
      commonsUrl = candidate;
    }
  }

  const otherWikiSitelinks: { lang: string; title: string }[] = [];
  for (const lang of ['ur', 'hi', 'pa', 'fr', 'de', 'es', 'simple']) {
    const sl = entity.sitelinks?.[`${lang}wiki`]?.title;
    if (sl) otherWikiSitelinks.push({ lang, title: sl });
  }

  return {
    wikidataId: qid,
    imdbId: typeof p345 === 'string' && /^nm\d+$/.test(p345) ? p345 : undefined,
    tmdbId: typeof p4985 === 'string' && /^\d+$/.test(p4985) ? p4985 : undefined,
    bio: desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : undefined,
    url: commonsUrl,
    source: commonsUrl ? 'wikidata:P18' : undefined,
    attribution: commonsUrl ? `Wikimedia Commons (File:${commonsFile})` : undefined,
    rights: commonsUrl ? 'cc_wikimedia_commons' : undefined,
    otherWikiSitelinks,
  };
}

async function fetchImdbSuggestActor(actorName: string): Promise<{
  url?: string;
  imdbId?: string;
  source?: string;
  attribution?: string;
  rights?: string;
} | null> {
  const clean = normalizeActorKey(actorName).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const firstChar = clean[0];
  if (!/[a-z0-9]/.test(firstChar)) return null;
  const endpoint = `https://v3.sg.media-imdb.com/suggestion/${firstChar}/${encodeURIComponent(clean)}.json`;
  const json = await fetchJsonWithTimeout<{
    d?: { id?: string; l?: string; s?: string; i?: { imageUrl?: string } }[];
  }>(endpoint, 5000);
  for (const entry of json?.d || []) {
    if (!entry?.id?.startsWith('nm') || !entry.l) continue;
    if (!isStrictActorNameMatch(actorName, entry.l)) continue;
    const roleHint = entry.s || '';
    if (!/\b(?:actor|actress|writer|director|producer|composer|singer|host|cinematographer|editor)\b/i.test(roleHint)) {
      continue;
    }
    const raw = entry.i?.imageUrl || '';
    if (!isUsablePortraitUrl(raw)) {
      return { imdbId: entry.id };
    }
    const optimized = raw.includes('._V1_.jpg') ? raw.replace('._V1_.jpg', '._V1_UX500_.jpg') : raw;
    return {
      url: optimized,
      imdbId: entry.id,
      source: 'imdb',
      attribution: `IMDb (${entry.l}, ${entry.id})`,
      rights: 'public_cdn_verified',
    };
  }
  return null;
}

export async function lookupVerifiedActorAcrossSources(
  actorName: string,
  existingHints?: { wikidataId?: string }
): Promise<DiscoveryHit> {
  const hit: DiscoveryHit = { sourcesChecked: [] };

  // 1. TVmaze strictly matched portrait
  hit.sourcesChecked.push('tvmaze');
  const tv = await fetchTvmazeActor(actorName);
  if (tv?.url) {
    hit.url = tv.url;
    hit.source = tv.source;
    hit.attribution = tv.attribution;
    hit.rights = tv.rights;
  }

  // 2. Wikipedia EN summary (portrait + bio + Wikidata Q-ID)
  hit.sourcesChecked.push('wikipedia:en');
  let wiki = await fetchWikipediaSummary(actorName, 'en');
  if (!wiki) {
    wiki = await fetchWikipediaSummary(`${actorName} (actor)`, 'en');
  }
  if (!wiki) {
    const title = await searchWikipediaActorPageTitle(actorName);
    if (title && normalizeActorKey(title) !== normalizeActorKey(actorName)) {
      wiki = await fetchWikipediaSummary(title, 'en');
    }
  }
  if (wiki) {
    if (wiki.wikidataId) hit.wikidataId = wiki.wikidataId;
    if (wiki.bio && !hit.bio) hit.bio = wiki.bio;
    if (wiki.url && !hit.url) {
      hit.url = wiki.url;
      hit.source = wiki.source;
      hit.attribution = wiki.attribution;
      hit.rights = wiki.rights;
    }
  }

  // 3. Wikidata (Q-ID, IMDb ID, TMDB ID, Wikimedia Commons P18 image, multilingual Wikipedia sitelinks)
  hit.sourcesChecked.push('wikidata');
  const wd = await fetchWikidataDetails(actorName, hit.wikidataId || existingHints?.wikidataId);
  if (wd) {
    if (wd.wikidataId && !hit.wikidataId) hit.wikidataId = wd.wikidataId;
    if (wd.imdbId && !hit.imdbId) hit.imdbId = wd.imdbId;
    if (wd.tmdbId && !hit.tmdbId) hit.tmdbId = wd.tmdbId;
    if (wd.bio && !hit.bio) hit.bio = wd.bio;
    if (wd.url && !hit.url) {
      hit.sourcesChecked.push('wikimedia_commons');
      hit.url = wd.url;
      hit.source = wd.source;
      hit.attribution = wd.attribution;
      hit.rights = wd.rights;
    }
    // Check alternative-language Wikipedia sitelinks when English lacks a portrait
    if (!hit.url && wd.otherWikiSitelinks && wd.otherWikiSitelinks.length > 0) {
      for (const sl of wd.otherWikiSitelinks.slice(0, 4)) {
        hit.sourcesChecked.push(`wikipedia:${sl.lang}`);
        const altWiki = await fetchWikipediaSummary(sl.title, sl.lang);
        if (altWiki?.url) {
          hit.url = altWiki.url;
          hit.source = altWiki.source;
          hit.attribution = altWiki.attribution;
          hit.rights = altWiki.rights;
          break;
        }
      }
    }
  }

  // 4. IMDb Public Suggestion CDN (strict exact-name + acting credit match)
  hit.sourcesChecked.push('imdb');
  const imdb = await fetchImdbSuggestActor(actorName);
  if (imdb) {
    if (imdb.imdbId && !hit.imdbId) hit.imdbId = imdb.imdbId;
    if (imdb.url && !hit.url) {
      hit.url = imdb.url;
      hit.source = imdb.source;
      hit.attribution = imdb.attribution;
      hit.rights = imdb.rights;
    }
  }

  return hit;
}

export function buildActorDiscoveryLinks(
  actorName: string,
  meta?: { wikidataId?: string; imdbId?: string; tmdbId?: string },
  sampleDramaTitle?: string
): { label: string; url: string }[] {
  const q = encodeURIComponent(actorName);
  const qDrama = encodeURIComponent(sampleDramaTitle ? `${actorName} ${sampleDramaTitle}` : `${actorName} Pakistani actor`);
  const links: { label: string; url: string }[] = [];
  if (meta?.imdbId) {
    links.push({ label: 'IMDb Profile', url: `https://www.imdb.com/name/${meta.imdbId}/` });
  } else {
    links.push({ label: 'IMDb Search', url: `https://www.imdb.com/find/?q=${q}&s=nm` });
  }
  if (meta?.tmdbId) {
    links.push({ label: 'TMDB Profile', url: `https://www.themoviedb.org/person/${meta.tmdbId}` });
  } else {
    links.push({ label: 'TMDB Search', url: `https://www.themoviedb.org/search/person?query=${q}` });
  }
  if (meta?.wikidataId) {
    links.push({ label: 'Wikidata', url: `https://www.wikidata.org/wiki/${meta.wikidataId}` });
  }
  links.push(
    { label: 'Wikimedia Commons', url: `https://commons.wikimedia.org/w/index.php?search=${q}&title=Special:MediaSearch&type=image` },
    { label: 'Wikipedia', url: `https://en.wikipedia.org/wiki/Special:Search?search=${q}` },
    { label: 'Geo TV', url: `https://harpalgeo.tv/search/?q=${q}` },
    { label: 'Green TV', url: `https://greenentertainment.tv/?s=${q}` },
    { label: 'HUM TV', url: `https://hum.tv/?s=${q}` },
    { label: 'ARY Digital', url: `https://arydigital.tv/?s=${q}` },
    { label: 'Reviewit.pk', url: `https://reviewit.pk/?s=${q}` },
    { label: 'Galaxy Lollywood', url: `https://galaxylollywood.com/?s=${q}` },
    { label: 'HIP in Pakistan', url: `https://www.hipinpakistan.com/?s=${q}` },
    { label: 'Google Images', url: `https://www.google.com/search?tbm=isch&q=${qDrama}` },
    { label: 'Bing Images', url: `https://www.bing.com/images/search?q=${qDrama}` }
  );
  return links;
}

function ensureRegistry(store: AppStoreData): Record<string, ActorProfileRecord> {
  if (!store.actorProfiles || typeof store.actorProfiles !== 'object') {
    store.actorProfiles = {};
  }
  return store.actorProfiles;
}

function applyRecordToCastMember(member: CastMember, rec: ActorProfileRecord): boolean {
  let changed = false;
  if (member.actorId !== rec.actorId) {
    member.actorId = rec.actorId;
    changed = true;
  }
  if (rec.photoUrl && isUsablePortraitUrl(rec.photoUrl)) {
    if (member.imageUrl !== rec.photoUrl) {
      member.imageUrl = rec.photoUrl;
      changed = true;
    }
    if (!member.originalImageUrl) {
      member.originalImageUrl = rec.originalPhotoUrl || rec.photoUrl;
      changed = true;
    }
  } else if (rec.ownerLocked && !rec.photoUrl && member.imageUrl) {
    member.imageUrl = undefined;
    changed = true;
  }
  if (rec.bio && member.bio !== rec.bio) {
    member.bio = rec.bio;
    changed = true;
  }
  if (rec.imageSource && member.imageSource !== rec.imageSource) {
    member.imageSource = rec.imageSource;
    changed = true;
  }
  if (rec.imageAttribution && member.imageAttribution !== rec.imageAttribution) {
    member.imageAttribution = rec.imageAttribution;
    changed = true;
  }
  if (rec.imageRights && member.imageRights !== rec.imageRights) {
    member.imageRights = rec.imageRights;
    changed = true;
  }
  if (rec.imageVerifiedAt && member.imageVerifiedAt !== rec.imageVerifiedAt) {
    member.imageVerifiedAt = rec.imageVerifiedAt;
    changed = true;
  }
  if (member.imageValidationStatus !== rec.imageValidationStatus) {
    member.imageValidationStatus = rec.imageValidationStatus;
    changed = true;
  }
  if (rec.imageLastCheckedAt && member.imageLastCheckedAt !== rec.imageLastCheckedAt) {
    member.imageLastCheckedAt = rec.imageLastCheckedAt;
    changed = true;
  }
  if (rec.imageWidth && member.imageWidth !== rec.imageWidth) {
    member.imageWidth = rec.imageWidth;
    changed = true;
  }
  if (rec.imageHeight && member.imageHeight !== rec.imageHeight) {
    member.imageHeight = rec.imageHeight;
    changed = true;
  }
  if (rec.wikidataId && member.wikidataId !== rec.wikidataId) {
    member.wikidataId = rec.wikidataId;
    changed = true;
  }
  if (rec.imdbId && member.imdbId !== rec.imdbId) {
    member.imdbId = rec.imdbId;
    changed = true;
  }
  if (rec.tmdbId && member.tmdbId !== rec.tmdbId) {
    member.tmdbId = rec.tmdbId;
    changed = true;
  }
  return changed;
}

export function seedAndPropagateActorRegistry(store: AppStoreData): {
  totalUniqueActors: number;
  propagatedEntries: number;
} {
  const registry = ensureRegistry(store);
  const nowIso = new Date().toISOString();

  // Normalize spelling aliases and strip drama poster URLs accidentally assigned to actors
  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    for (const m of c.cast || []) {
      const canonicalName = canonicalizeActorDisplayName(m.name || '');
      if (canonicalName && canonicalName !== m.name) m.name = canonicalName;
      if (m.imageUrl && !isUsablePortraitUrl(m.imageUrl)) m.imageUrl = undefined;
      if (m.originalImageUrl && !isUsablePortraitUrl(m.originalImageUrl)) m.originalImageUrl = undefined;
    }
  }
  for (const [key, rec] of Object.entries(registry)) {
    if (rec.photoUrl && !isUsablePortraitUrl(rec.photoUrl)) {
      rec.photoUrl = undefined;
      rec.originalPhotoUrl = undefined;
      rec.imageValidationStatus = 'missing';
      rec.updatedAt = nowIso;
    }
    const canonName = canonicalizeActorDisplayName(rec.name);
    const canonSlug = slugifyActorId(canonName);
    if (canonSlug !== key && !registry[canonSlug]) {
      registry[canonSlug] = { ...rec, name: canonName, slug: canonSlug, actorId: `actor_${canonSlug}` };
      delete registry[key];
    }
  }

  // Collect all unique actors and best existing verified photos across all dramas/movies
  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    for (const m of c.cast || []) {
      const clean = canonicalizeActorDisplayName(m.name || '');
      if (!clean || clean.length < 2) continue;
      const slug = slugifyActorId(clean);
      const actorId = `actor_${slug}`;
      let rec = registry[slug];
      if (!rec) {
        rec = {
          actorId,
          name: clean,
          slug,
          imageValidationStatus: 'missing',
          updatedAt: nowIso,
        };
        registry[slug] = rec;
      }
      if (!rec.ownerLocked && !rec.photoUrl) {
        const candidate = isUsablePortraitUrl(m.imageUrl)
          ? m.imageUrl!.trim()
          : isUsablePortraitUrl(m.originalImageUrl)
            ? m.originalImageUrl!.trim()
            : '';
        if (candidate) {
          rec.photoUrl = candidate;
          rec.originalPhotoUrl = m.originalImageUrl || candidate;
          rec.imageSource = m.imageSource || inferSourceFromUrl(candidate);
          rec.imageValidationStatus = m.imageValidationStatus === 'broken' ? 'broken' : 'valid';
          rec.imageVerifiedAt = m.imageVerifiedAt || nowIso;
          rec.updatedAt = nowIso;
        }
      }
      if (!rec.bio && m.bio) rec.bio = m.bio;
      if (!rec.wikidataId && m.wikidataId) rec.wikidataId = m.wikidataId;
      if (!rec.imdbId && m.imdbId) rec.imdbId = m.imdbId;
      if (!rec.tmdbId && m.tmdbId) rec.tmdbId = m.tmdbId;
    }
  }

  let propagatedEntries = 0;
  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    let changed = false;
    for (const m of c.cast || []) {
      const clean = canonicalizeActorDisplayName(m.name || '');
      if (!clean || clean.length < 2) continue;
      const rec = registry[slugifyActorId(clean)];
      if (!rec) continue;
      if (applyRecordToCastMember(m, rec)) {
        propagatedEntries += 1;
        changed = true;
      }
    }
    if (changed) c.updatedAt = nowIso;
  }

  return {
    totalUniqueActors: Object.keys(registry).length,
    propagatedEntries,
  };
}

function inferSourceFromUrl(url: string): string {
  if (url.startsWith('/api/media/files/')) return 'local_cached';
  try {
    const h = new URL(url).hostname.toLowerCase();
    if (h.includes('tvmaze')) return 'tvmaze';
    if (h.includes('wikimedia') || h.includes('wikipedia')) return 'wikimedia';
    if (h.includes('media-amazon') || h.includes('imdb')) return 'imdb';
    if (h.includes('themoviedb') || h.includes('tmdb')) return 'tmdb';
    return h;
  } catch {
    return 'unknown';
  }
}

export interface ActorPhotoRecoveryReport {
  totalUniqueActors: number;
  propagatedEntries: number;
  externalLookupsAttempted: number;
  externalPhotosFound: number;
  externalIdsEnriched: number;
  biosEnriched: number;
  foundNames: string[];
  actorsWithPhotoAfter: number;
  actorsStillMissing: number;
  danishTaimoorHasPhoto: boolean;
}

export async function recoverMissingActorPhotos(
  store: AppStoreData,
  options?: {
    maxExternalLookups?: number;
    concurrency?: number;
    targetActors?: string[];
    retrySearched?: boolean;
    onlyPublished?: boolean;
  }
): Promise<ActorPhotoRecoveryReport> {
  const maxExternalLookups = Math.max(0, Math.min(1200, options?.maxExternalLookups ?? 120));
  const concurrency = Math.max(1, Math.min(8, options?.concurrency ?? 5));
  const retrySearched = Boolean(options?.retrySearched);
  const targetSet = options?.targetActors
    ? new Set(options.targetActors.map((n) => slugifyActorId(n)))
    : null;

  const registry = ensureRegistry(store);
  seedAndPropagateActorRegistry(store);

  const stats = new Map<string, { name: string; count: number; views: number; published: boolean }>();
  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    const isPub = c.isPublished !== false;
    for (const m of c.cast || []) {
      const clean = (m.name || '').trim();
      if (!clean || clean.length < 2) continue;
      const slug = slugifyActorId(clean);
      const cur = stats.get(slug) || { name: clean, count: 0, views: 0, published: false };
      cur.count += 1;
      cur.views += Number(c.viewCount || 0);
      if (isPub) cur.published = true;
      stats.set(slug, cur);
    }
  }

  const queue = Array.from(stats.entries())
    .filter(([slug, meta]) => {
      if (targetSet && !targetSet.has(slug)) return false;
      if (options?.onlyPublished && !meta.published) return false;
      const rec = registry[slug];
      if (!targetSet) {
        if (rec?.photoUrl && rec.imageValidationStatus !== 'broken') return false;
        if (rec?.ownerLocked) return false;
        if (!retrySearched && rec?.lastSearchedAt) return false;
      }
      return true;
    })
    .sort(([sA, a], [sB, b]) => {
      if (normalizeActorKey(a.name) === MANDATORY_RANK_ONE_NORM) return -1;
      if (normalizeActorKey(b.name) === MANDATORY_RANK_ONE_NORM) return 1;
      if (a.published !== b.published) return a.published ? -1 : 1;
      if (b.views !== a.views) return b.views - a.views;
      return b.count - a.count;
    })
    .slice(0, maxExternalLookups);

  const nowIso = new Date().toISOString();
  let externalPhotosFound = 0;
  let externalIdsEnriched = 0;
  let biosEnriched = 0;
  const foundNames: string[] = [];

  for (let i = 0; i < queue.length; i += concurrency) {
    const batch = queue.slice(i, i + concurrency);
    const results = await Promise.all(
      batch.map(async ([slug, meta]) => {
        const rec = registry[slug];
        const hit = await lookupVerifiedActorAcrossSources(meta.name, {
          wikidataId: rec?.wikidataId,
        });
        let validatedUrl: string | undefined;
        let validation: ImageValidationOutcome | undefined;
        if (hit.url) {
          validation = await validatePortraitReference(hit.url);
          if (validation.ok) {
            validatedUrl = hit.url;
          }
        }
        return { slug, name: meta.name, hit, validatedUrl, validation };
      })
    );

    for (const r of results) {
      const rec = registry[r.slug] || {
        actorId: `actor_${r.slug}`,
        name: r.name,
        slug: r.slug,
        imageValidationStatus: 'missing' as const,
        updatedAt: nowIso,
      };
      rec.sourcesChecked = Array.from(new Set([...(rec.sourcesChecked || []), ...r.hit.sourcesChecked]));
      rec.lastSearchedAt = nowIso;
      rec.updatedAt = nowIso;

      if ((r.hit.wikidataId && !rec.wikidataId) || (r.hit.imdbId && !rec.imdbId) || (r.hit.tmdbId && !rec.tmdbId)) {
        externalIdsEnriched += 1;
      }
      if (r.hit.wikidataId && !rec.wikidataId) rec.wikidataId = r.hit.wikidataId;
      if (r.hit.imdbId && !rec.imdbId) rec.imdbId = r.hit.imdbId;
      if (r.hit.tmdbId && !rec.tmdbId) rec.tmdbId = r.hit.tmdbId;
      if (r.hit.bio && !rec.bio) {
        rec.bio = r.hit.bio;
        biosEnriched += 1;
      }

      if (r.validatedUrl && r.validation?.ok) {
        rec.photoUrl = r.validatedUrl;
        rec.originalPhotoUrl = r.validatedUrl;
        rec.imageSource = r.hit.source;
        rec.imageAttribution = r.hit.attribution;
        rec.imageRights = r.hit.rights;
        rec.imageVerifiedAt = nowIso;
        rec.imageLastCheckedAt = nowIso;
        rec.imageValidationStatus = 'valid';
        rec.imageError = undefined;
        rec.imageWidth = r.validation.width;
        rec.imageHeight = r.validation.height;
        rec.imageMimeType = r.validation.mimeType;
        externalPhotosFound += 1;
        foundNames.push(r.name);
      } else if (!rec.photoUrl) {
        rec.imageValidationStatus = 'missing';
      }
      registry[r.slug] = rec;
    }
  }

  const prop = seedAndPropagateActorRegistry(store);
  const allRecords = Object.values(registry);
  const withPhoto = allRecords.filter((r) => r.photoUrl && r.imageValidationStatus !== 'broken').length;
  const danish = registry[slugifyActorId('Danish Taimoor')];

  return {
    totalUniqueActors: allRecords.length,
    propagatedEntries: prop.propagatedEntries,
    externalLookupsAttempted: queue.length,
    externalPhotosFound,
    externalIdsEnriched,
    biosEnriched,
    foundNames,
    actorsWithPhotoAfter: withPhoto,
    actorsStillMissing: Math.max(0, allRecords.length - withPhoto),
    danishTaimoorHasPhoto: Boolean(danish?.photoUrl && danish.imageValidationStatus !== 'broken'),
  };
}

export async function validateAllCastImages(
  store: AppStoreData,
  options?: { maxChecks?: number; concurrency?: number; onlyUnchecked?: boolean }
): Promise<{
  checked: number;
  valid: number;
  broken: number;
  missing: number;
  duplicatePhotoGroups: { url: string; actors: string[] }[];
}> {
  const registry = ensureRegistry(store);
  seedAndPropagateActorRegistry(store);

  const maxChecks = Math.max(1, Math.min(1500, options?.maxChecks ?? 500));
  const concurrency = Math.max(1, Math.min(12, options?.concurrency ?? 8));
  const nowIso = new Date().toISOString();

  const candidates = Object.values(registry)
    .filter((r) => {
      if (!r.photoUrl) return false;
      if (options?.onlyUnchecked && r.imageLastCheckedAt) return false;
      return true;
    })
    .slice(0, maxChecks);

  let valid = 0;
  let broken = 0;

  for (let i = 0; i < candidates.length; i += concurrency) {
    const batch = candidates.slice(i, i + concurrency);
    const outcomes = await Promise.all(
      batch.map(async (rec) => ({
        rec,
        res: await validatePortraitReference(rec.photoUrl),
      }))
    );
    for (const { rec, res } of outcomes) {
      rec.imageLastCheckedAt = nowIso;
      rec.updatedAt = nowIso;
      rec.imageValidationStatus = res.status;
      rec.imageError = res.error;
      if (res.width) rec.imageWidth = res.width;
      if (res.height) rec.imageHeight = res.height;
      if (res.mimeType) rec.imageMimeType = res.mimeType;
      if (res.ok) valid += 1;
      else broken += 1;
    }
  }

  // Detect duplicate photo URLs assigned to DIFFERENT actors
  const actorsByUrl = new Map<string, string[]>();
  let missing = 0;
  for (const rec of Object.values(registry)) {
    if (!rec.photoUrl) {
      rec.imageValidationStatus = 'missing';
      missing += 1;
      continue;
    }
    const key = rec.photoUrl.trim();
    const list = actorsByUrl.get(key) || [];
    list.push(rec.name);
    actorsByUrl.set(key, list);
  }
  const duplicatePhotoGroups = Array.from(actorsByUrl.entries())
    .filter(([, actors]) => actors.length > 1)
    .map(([url, actors]) => ({ url, actors }));

  seedAndPropagateActorRegistry(store);
  return { checked: candidates.length, valid, broken, missing, duplicatePhotoGroups };
}

export interface AdminActorRow {
  actorId: string;
  slug: string;
  name: string;
  photoUrl?: string;
  bio?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageRights?: string;
  imageValidationStatus: 'valid' | 'broken' | 'missing' | 'pending';
  imageError?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageLastCheckedAt?: string;
  wikidataId?: string;
  imdbId?: string;
  tmdbId?: string;
  sourcesChecked: string[];
  lastSearchedAt?: string;
  ownerLocked?: boolean;
  creditsCount: number;
  publishedCreditsCount: number;
  projects: { id: string; title: string; type: 'drama' | 'movie'; posterUrl: string; releaseYear?: number }[];
  discoveryLinks: { label: string; url: string }[];
  isPinnedRank1: boolean;
}

export function buildAdminCastAudit(
  store: AppStoreData,
  opts?: { q?: string; filter?: string; page?: number; limit?: number }
) {
  const registry = ensureRegistry(store);
  const projectMap = new Map<string, MediaContent[]>();
  const displayNameMap = new Map<string, string>();
  const publishedSlugs = new Set<string>();

  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    const isPub = c.isPublished !== false;
    for (const m of c.cast || []) {
      const clean = (m.name || '').trim();
      if (!clean || clean.length < 2) continue;
      const slug = slugifyActorId(clean);
      if (!displayNameMap.has(slug)) displayNameMap.set(slug, clean);
      if (isPub) publishedSlugs.add(slug);
      const list = projectMap.get(slug) || [];
      if (!list.some((x) => x.id === c.id)) list.push(c);
      projectMap.set(slug, list);
    }
  }

  // Merge registry keys + live content cast keys
  const allSlugs = new Set<string>([...Object.keys(registry), ...projectMap.keys()]);
  const urlUsage = new Map<string, number>();
  for (const slug of allSlugs) {
    const rec = registry[slug];
    if (rec?.photoUrl) urlUsage.set(rec.photoUrl, (urlUsage.get(rec.photoUrl) || 0) + 1);
  }
  const duplicatePhotoUrls = Array.from(urlUsage.entries()).filter(([, count]) => count > 1).length;

  let verifiedPhotos = 0;
  let missingPhotos = 0;
  let brokenImages = 0;
  let pendingSearches = 0;
  let withBioCount = 0;
  let withExternalIdsCount = 0;

  const rows: AdminActorRow[] = [];
  for (const slug of allSlugs) {
    const rec = registry[slug];
    const projects = projectMap.get(slug) || [];
    const name = rec?.name || displayNameMap.get(slug) || slug;
    const hasPhoto = Boolean(rec?.photoUrl && isUsablePortraitUrl(rec.photoUrl));
    const status: AdminActorRow['imageValidationStatus'] =
      hasPhoto
        ? rec?.imageValidationStatus === 'broken'
          ? 'broken'
          : 'valid'
        : 'missing';

    if (status === 'valid') verifiedPhotos += 1;
    else if (status === 'broken') brokenImages += 1;
    else missingPhotos += 1;

    if (!hasPhoto && !rec?.lastSearchedAt) pendingSearches += 1;
    if (rec?.bio) withBioCount += 1;
    if (rec?.wikidataId || rec?.imdbId || rec?.tmdbId) withExternalIdsCount += 1;

    rows.push({
      actorId: rec?.actorId || `actor_${slug}`,
      slug,
      name,
      photoUrl: rec?.photoUrl,
      bio: rec?.bio,
      imageSource: rec?.imageSource,
      imageAttribution: rec?.imageAttribution,
      imageRights: rec?.imageRights,
      imageValidationStatus: status,
      imageError: rec?.imageError,
      imageWidth: rec?.imageWidth,
      imageHeight: rec?.imageHeight,
      imageLastCheckedAt: rec?.imageLastCheckedAt,
      wikidataId: rec?.wikidataId,
      imdbId: rec?.imdbId,
      tmdbId: rec?.tmdbId,
      sourcesChecked: rec?.sourcesChecked || [],
      lastSearchedAt: rec?.lastSearchedAt,
      ownerLocked: rec?.ownerLocked,
      creditsCount: projects.length,
      publishedCreditsCount: projects.filter((p) => p.isPublished !== false).length,
      projects: projects.slice(0, 12).map((p) => ({
        id: p.id,
        title: p.title,
        type: p.type as 'drama' | 'movie',
        posterUrl: p.posterUrl,
        releaseYear: p.releaseYearConfirmed ? p.releaseYear : undefined,
      })),
      discoveryLinks: buildActorDiscoveryLinks(name, rec, projects[0]?.title),
      isPinnedRank1: normalizeActorKey(name) === MANDATORY_RANK_ONE_NORM,
    });
  }

  rows.sort((a, b) => {
    if (a.isPinnedRank1 && !b.isPinnedRank1) return -1;
    if (!a.isPinnedRank1 && b.isPinnedRank1) return 1;
    if (b.publishedCreditsCount !== a.publishedCreditsCount) {
      return b.publishedCreditsCount - a.publishedCreditsCount;
    }
    return b.creditsCount - a.creditsCount || a.name.localeCompare(b.name);
  });

  const q = (opts?.q || '').trim().toLowerCase();
  const filter = (opts?.filter || 'all').toLowerCase();
  let filtered = rows;
  if (filter === 'missing') filtered = filtered.filter((r) => r.imageValidationStatus === 'missing');
  else if (filter === 'verified') filtered = filtered.filter((r) => r.imageValidationStatus === 'valid');
  else if (filter === 'broken') filtered = filtered.filter((r) => r.imageValidationStatus === 'broken');
  else if (filter === 'pending') filtered = filtered.filter((r) => r.imageValidationStatus === 'missing' && !r.lastSearchedAt);
  if (q) {
    filtered = filtered.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.projects.some((p) => p.title.toLowerCase().includes(q))
    );
  }

  const page = Math.max(1, Number(opts?.page) || 1);
  const limit = Math.max(1, Math.min(100, Number(opts?.limit) || 40));
  const start = (page - 1) * limit;
  const danish = registry[slugifyActorId('Danish Taimoor')];

  return {
    stats: {
      totalUniqueActors: rows.length,
      publishedUniqueActors: publishedSlugs.size,
      verifiedPhotos,
      missingPhotos,
      brokenImages,
      pendingSearches,
      duplicatePhotoUrls,
      withBioCount,
      withExternalIdsCount,
      danishTaimoorHasPhoto: Boolean(danish?.photoUrl && danish.imageValidationStatus !== 'broken'),
    },
    totalFiltered: filtered.length,
    page,
    limit,
    items: filtered.slice(start, start + limit),
  };
}

export async function updateActorProfileByOwner(
  store: AppStoreData,
  actorKey: string,
  payload: {
    photoUrl?: string | null;
    bio?: string;
    imageSource?: string;
    imageAttribution?: string;
    imageRights?: string;
    wikidataId?: string;
    imdbId?: string;
    tmdbId?: string;
  }
): Promise<{ record: ActorProfileRecord; updatedContentCount: number; validation: ImageValidationOutcome }> {
  const registry = ensureRegistry(store);
  const slug = slugifyActorId(actorKey.replace(/^actor_/, ''));
  const nowIso = new Date().toISOString();
  const existing = registry[slug];
  let displayName = existing?.name || actorKey.replace(/^actor_/, '').replace(/-/g, ' ');
  if (!existing) {
    for (const c of store.content) {
      for (const m of c.cast || []) {
        if (slugifyActorId(m.name) === slug) {
          displayName = m.name.trim();
          break;
        }
      }
    }
  }

  const rec: ActorProfileRecord = existing || {
    actorId: `actor_${slug}`,
    name: displayName,
    slug,
    imageValidationStatus: 'missing',
    updatedAt: nowIso,
  };

  let validation: ImageValidationOutcome = { ok: false, status: 'missing' };
  if (payload.photoUrl !== undefined) {
    const cleaned = (payload.photoUrl || '').trim();
    if (!cleaned) {
      rec.photoUrl = undefined;
      rec.originalPhotoUrl = undefined;
      rec.imageSource = undefined;
      rec.imageAttribution = undefined;
      rec.imageRights = undefined;
      rec.imageVerifiedAt = undefined;
      rec.imageError = undefined;
      rec.imageValidationStatus = 'missing';
      rec.ownerLocked = true;
      validation = { ok: false, status: 'missing' };
    } else {
      validation = await validatePortraitReference(cleaned);
      if (!validation.ok) {
        throw new Error(`Portrait validation failed: ${validation.error || 'Image could not be loaded.'}`);
      }
      rec.photoUrl = cleaned;
      rec.originalPhotoUrl = cleaned;
      rec.imageSource = (payload.imageSource || 'owner_verified').trim();
      rec.imageAttribution = (payload.imageAttribution || '').trim() || undefined;
      rec.imageRights = (payload.imageRights || 'owner_verified').trim();
      rec.imageVerifiedAt = nowIso;
      rec.imageLastCheckedAt = nowIso;
      rec.imageValidationStatus = 'valid';
      rec.imageError = undefined;
      rec.imageWidth = validation.width;
      rec.imageHeight = validation.height;
      rec.imageMimeType = validation.mimeType;
      rec.ownerLocked = true;
    }
  }

  if (payload.bio !== undefined) rec.bio = payload.bio.trim() || undefined;
  if (payload.wikidataId !== undefined) rec.wikidataId = payload.wikidataId.trim() || undefined;
  if (payload.imdbId !== undefined) rec.imdbId = payload.imdbId.trim() || undefined;
  if (payload.tmdbId !== undefined) rec.tmdbId = payload.tmdbId.trim() || undefined;
  rec.updatedAt = nowIso;
  registry[slug] = rec;

  let updatedContentCount = 0;
  for (const c of store.content) {
    if (c.type !== 'drama' && c.type !== 'movie') continue;
    let changed = false;
    for (const m of c.cast || []) {
      if (slugifyActorId(m.name) === slug) {
        if (applyRecordToCastMember(m, rec)) changed = true;
      }
    }
    if (changed) {
      c.updatedAt = nowIso;
      updatedContentCount += 1;
    }
  }

  return { record: rec, updatedContentCount, validation };
}
