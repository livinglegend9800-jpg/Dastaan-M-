import type { CastMember } from '../src/types';
import { cleanEnvSecret } from './security';

export interface VerifiedMetadataResult {
  tmdbId: number;
  title: string;
  description: string;
  posterUrl: string;
  backdropUrl: string;
  releaseDate: string;
  airStatus?: 'on_air' | 'finished' | 'upcoming';
  broadcastSchedule?: string;
  channelOrStudio: string;
  director: string;
  producer: string;
  genres: string[];
  cast: CastMember[];
  sourceReference: string;
  sourcesUsed: string[];
  matchConfidence: 'exact' | 'verified_candidate';
  castStatus: 'complete' | 'partial' | 'unavailable';
  verificationNote?: string;
}

export interface MetadataLookupResponse {
  configured: boolean;
  results: VerifiedMetadataResult[];
  message?: string;
  error?: string;
}

const WIKI_HEADERS = {
  'User-Agent': 'DastaanMPlus/1.0 (https://dastaanmplus.app; support@dastaanmplus.app)',
  Accept: 'application/json',
};

const WIKI_MIN_INTERVAL_MS = 85;
let lastWikiRequestAt = 0;
let wikiQueueChain: Promise<void> = Promise.resolve();
const ACTOR_PORTRAIT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const actorPortraitCache = new Map<string, { expiresAt: number; imageUrl: string }>();

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForWikiSlot(): Promise<void> {
  const prev = wikiQueueChain;
  let release!: () => void;
  wikiQueueChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    const elapsed = Date.now() - lastWikiRequestAt;
    if (elapsed < WIKI_MIN_INTERVAL_MS) {
      await delayMs(WIKI_MIN_INTERVAL_MS - elapsed);
    }
    lastWikiRequestAt = Date.now();
  } finally {
    release();
  }
}

async function wikiFetchJson<T>(url: string, timeoutMs = 8000): Promise<T | null> {
  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await waitForWikiSlot();
    try {
      const resp = await fetch(url, {
        headers: WIKI_HEADERS,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const retryAfterHeader = resp.headers.get('retry-after');
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      const rawText = await resp.text();
      const trimmed = rawText.trim();

      const isRateLimited =
        resp.status === 429 ||
        resp.status === 503 ||
        /too many requests|rate limit/i.test(trimmed);

      if (isRateLimited && attempt < maxAttempts - 1) {
        const retrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const backoff = Number.isFinite(retrySec) && retrySec > 0
          ? Math.min(4000, Math.max(500, retrySec * 1000))
          : 1000 * (attempt + 1);
        await delayMs(backoff);
        continue;
      }

      if (!resp.ok) {
        return null;
      }
      if (!contentType.includes('json') && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
        return null;
      }
      return JSON.parse(trimmed) as T;
    } catch {
      if (attempt < maxAttempts - 1) {
        await delayMs(700 * (attempt + 1));
        continue;
      }
      return null;
    }
  }
  return null;
}

function stableNumericId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) || 1;
}

function normalizeHttpUrl(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    // Strip Wikimedia API UTM tracking query params for clean URLs
    if (
      parsed.hostname.endsWith('wikimedia.org') &&
      parsed.searchParams.has('utm_source')
    ) {
      parsed.search = '';
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function normalizeMediaTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\((?:tv series|pakistani tv series|indian tv series|television series|miniseries|film|movie|drama|serial|season\s*\d+|\d{4}\s*(?:tv series|film))\)/gi, ' ')
    .replace(/['’`"]/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripScheduleAndChannelSuffixes(raw: string): string {
  return String(raw || '')
    .replace(
      /\s*\|\s*(?:daily|every\s+\w+|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|weekends?|nightly|at\s+\d)\b.*$/i,
      ''
    )
    .replace(
      /\s*(?:\||[-–—])\s*(?:har\s*pal\s*geo|geo\s*tv|geo\s*entertainment|hum\s*tv|ary\s*digital|green\s*(?:tv\s*)?entertainment|express\s*(?:tv|entertainment)|ptv\s*home|full\s*episodes?|all\s*episodes?)\s*$/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractExplicitYearFromTitle(raw: string, explicitYear?: number, releaseDate?: string): number | undefined {
  if (typeof explicitYear === 'number' && Number.isFinite(explicitYear) && explicitYear >= 1950 && explicitYear <= 2100) {
    return explicitYear;
  }
  if (typeof releaseDate === 'string' && /^\d{4}/.test(releaseDate.trim())) {
    const parsed = Number(releaseDate.trim().slice(0, 4));
    if (Number.isFinite(parsed) && parsed >= 1950 && parsed <= 2100) return parsed;
  }
  const m = String(raw || '').match(/\b(19\d{2}|20\d{2})\b/);
  if (m) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 1950 && parsed <= 2100) return parsed;
  }
  return undefined;
}

export function normalizeDramaIdentityTitle(raw: string): string {
  return normalizeMediaTitle(stripScheduleAndChannelSuffixes(raw));
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = tmp;
    }
  }
  return dp[n];
}

export function scoreTitleMatch(
  query: string,
  candidateTitle: string,
  opts?: { year?: number; candidateDate?: string; channel?: string; candidateChannel?: string }
): { accepted: boolean; score: number; confidence: 'exact' | 'verified_candidate' } {
  const nq = normalizeMediaTitle(query);
  const nc = normalizeMediaTitle(candidateTitle);
  if (!nq || !nc) return { accepted: false, score: 0, confidence: 'verified_candidate' };

  let score = 0;
  let confidence: 'exact' | 'verified_candidate' = 'verified_candidate';

  if (nq === nc) {
    score = 1.0;
    confidence = 'exact';
  } else {
    const qTokens = nq.split(' ').filter((t) => t.length > 0);
    const cTokens = nc.split(' ').filter((t) => t.length > 0);
    const qSet = new Set(qTokens);
    const cSet = new Set(cTokens);
    const overlap = qTokens.filter((t) => cSet.has(t)).length;
    const missingFromCandidate = qTokens.filter((t) => !cSet.has(t)).length;
    const extraInCandidate = cTokens.filter((t) => !qSet.has(t)).length;

    const maxLen = Math.max(nq.length, nc.length);
    const editSim = 1 - levenshteinDistance(nq, nc) / maxLen;

    if (qTokens.length >= 2 && missingFromCandidate === 0 && extraInCandidate <= 2) {
      score = 0.88 - extraInCandidate * 0.04;
    } else if (overlap === qTokens.length && overlap === cTokens.length) {
      score = 0.95;
      confidence = 'exact';
    } else if (editSim >= 0.84 && overlap >= Math.min(qTokens.length, 1)) {
      score = editSim;
    } else if (
      qTokens.length >= 2 &&
      overlap / Math.max(qTokens.length, cTokens.length) >= 0.72
    ) {
      score = overlap / Math.max(qTokens.length, cTokens.length);
    } else if (qTokens.length === 1 && cTokens.length === 1 && editSim >= 0.82) {
      score = editSim;
    }
  }

  if (score < 0.72) {
    return { accepted: false, score, confidence: 'verified_candidate' };
  }

  if (opts?.year && opts.candidateDate && /^\d{4}/.test(opts.candidateDate)) {
    const candYear = Number(opts.candidateDate.slice(0, 4));
    const diff = Math.abs(candYear - opts.year);
    if (diff > 2) {
      score -= 0.25;
      if (score < 0.72) {
        return { accepted: false, score, confidence: 'verified_candidate' };
      }
    } else if (diff === 0) {
      score = Math.min(1.0, score + 0.05);
    }
  }

  if (opts?.channel && opts.candidateChannel) {
    const qc = opts.channel.toLowerCase().trim();
    const cc = opts.candidateChannel.toLowerCase().trim();
    if (qc && cc && (cc.includes(qc) || qc.includes(cc))) {
      score = Math.min(1.0, score + 0.05);
    }
  }

  return { accepted: score >= 0.72, score, confidence };
}

function computeCastStatus(cast: CastMember[]): VerifiedMetadataResult['castStatus'] {
  if (cast.length === 0) return 'unavailable';
  const withPhoto = cast.filter((c) => Boolean(c.imageUrl)).length;
  if (withPhoto >= Math.min(3, cast.length)) return 'complete';
  return 'partial';
}

function buildVerificationNote(
  cast: CastMember[],
  director: string,
  producer: string,
  sourcesUsed: string[]
): string | undefined {
  const missing: string[] = [];
  if (cast.length === 0) {
    missing.push('verified cast list unavailable');
  } else {
    const photoCount = cast.filter((c) => Boolean(c.imageUrl)).length;
    if (photoCount === 0) {
      missing.push('verified actor portraits unavailable from public sources');
    } else if (photoCount < cast.length) {
      missing.push(`${photoCount}/${cast.length} actor portraits verified`);
    }
  }
  if (!director) missing.push('director unlisted');
  if (!producer) missing.push('producer unlisted');
  if (missing.length === 0) {
    return `Verified via ${sourcesUsed.join(' + ')}.`;
  }
  return `Sources: ${sourcesUsed.join(' + ')} (${missing.join('; ')}).`;
}

// --- Wikipedia + Wikidata Helpers ---

function cleanWikitextValue(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .replace(/\{\{(?:plainlist|plain list|ubl|unbulleted list|flatlist|hlist|collapsible list)\s*\|/gi, '\n')
    .replace(/\{\{(?:small|nowrap|abbr|lang\|[a-z-]+)\|([^|{}]+)\}\}/gi, '$1')
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/''+/g, '')
    .replace(/^\s*[*•|]+\s*/gm, '')
    .replace(/[{}]/g, ' ')
    .replace(/\s*\n\s*/g, ', ')
    .replace(/,\s*,+/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;|]+|[\s,;|]+$/g, '')
    .trim();
}

function extractBalancedTemplate(wikitext: string, templatePrefixRegex: RegExp): string {
  const match = templatePrefixRegex.exec(wikitext);
  if (!match) return '';
  const start = match.index;
  let depth = 0;
  for (let i = start; i < wikitext.length - 1; i++) {
    if (wikitext[i] === '{' && wikitext[i + 1] === '{') {
      depth += 1;
      i += 1;
    } else if (wikitext[i] === '}' && wikitext[i + 1] === '}') {
      depth -= 1;
      i += 1;
      if (depth <= 0) {
        return wikitext.slice(start, i + 1);
      }
    }
  }
  return wikitext.slice(start, start + 6000);
}

function parseInfoboxParams(infobox: string): Record<string, string> {
  const params: Record<string, string> = {};
  if (!infobox) return params;
  // Walk top-level |key = value pairs respecting nested {{ }} and [[ ]]
  let braceDepth = 0;
  let bracketDepth = 0;
  let currentKey = '';
  let currentVal = '';
  let readingKey = false;
  let readingVal = false;

  const commit = () => {
    const k = currentKey.trim().toLowerCase().replace(/\s+/g, '_');
    if (k) params[k] = currentVal.trim();
    currentKey = '';
    currentVal = '';
  };

  for (let i = 0; i < infobox.length; i++) {
    const two = infobox.slice(i, i + 2);
    if (two === '{{') {
      braceDepth += 1;
      if (readingVal) currentVal += '{{';
      i += 1;
      continue;
    }
    if (two === '}}') {
      braceDepth -= 1;
      if (braceDepth <= 0) {
        if (readingVal) commit();
        break;
      }
      if (readingVal) currentVal += '}}';
      i += 1;
      continue;
    }
    if (two === '[[') {
      bracketDepth += 1;
      if (readingVal) currentVal += '[[';
      i += 1;
      continue;
    }
    if (two === ']]') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      if (readingVal) currentVal += ']]';
      i += 1;
      continue;
    }

    const ch = infobox[i];
    if (braceDepth === 1 && bracketDepth === 0) {
      if (ch === '|') {
        if (readingVal) commit();
        readingKey = true;
        readingVal = false;
        currentKey = '';
        currentVal = '';
        continue;
      }
      if (ch === '=' && readingKey) {
        readingKey = false;
        readingVal = true;
        continue;
      }
    }

    if (readingKey) currentKey += ch;
    else if (readingVal) currentVal += ch;
  }

  return params;
}

function extractReleaseDateFromInfobox(params: Record<string, string>): string {
  const raw = params.first_aired || params.released || params.release_date || params.airdate || '';
  if (!raw) return '';
  const tplMatch = raw.match(
    /\{\{(?:start\s*date|film\s*date)[\s\S]*?\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i
  );
  if (tplMatch) {
    const y = tplMatch[1];
    const m = tplMatch[2].padStart(2, '0');
    const d = tplMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) return isoMatch[1];

  const months: Record<string, string> = {
    january: '01',
    february: '02',
    march: '03',
    april: '04',
    may: '05',
    june: '06',
    july: '07',
    august: '08',
    september: '09',
    october: '10',
    november: '11',
    december: '12',
  };
  const clean = cleanWikitextValue(raw);
  const dmy = clean.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/);
  if (dmy && months[dmy[2].toLowerCase()]) {
    return `${dmy[3]}-${months[dmy[2].toLowerCase()]}-${dmy[1].padStart(2, '0')}`;
  }
  const mdy = clean.match(/\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (mdy && months[mdy[1].toLowerCase()]) {
    return `${mdy[3]}-${months[mdy[1].toLowerCase()]}-${mdy[2].padStart(2, '0')}`;
  }
  const yearOnly = clean.match(/\b((?:19|20)\d{2})\b/);
  if (yearOnly) return `${yearOnly[1]}-01-01`;
  return '';
}

function parseInfoboxSingleDate(raw: string): string {
  if (!raw) return '';
  const tplMatch = raw.match(
    /\{\{(?:start\s*date|end\s*date|film\s*date)[\s\S]*?\|(\d{4})\|(\d{1,2})\|(\d{1,2})/i
  );
  if (tplMatch) {
    return `${tplMatch[1]}-${tplMatch[2].padStart(2, '0')}-${tplMatch[3].padStart(2, '0')}`;
  }
  const isoMatch = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  return isoMatch ? isoMatch[1] : '';
}

function extractAirStatusAndScheduleFromInfobox(
  params: Record<string, string>,
  firstAirDate: string
): {
  airStatus?: 'on_air' | 'finished' | 'upcoming';
  broadcastSchedule?: string;
} {
  const todayIso = new Date().toISOString().slice(0, 10);
  const rawStatus = cleanWikitextValue(params.status || '').toLowerCase();
  const rawLastAired = cleanWikitextValue(params.last_aired || '').toLowerCase();

  let airStatus: 'on_air' | 'finished' | 'upcoming' | undefined;
  if (/\b(?:present|ongoing|current|airing)\b/i.test(rawLastAired) || /\b(?:ongoing|running|returning|airing)\b/i.test(rawStatus)) {
    airStatus = 'on_air';
  } else if (/\b(?:ended|finished|completed|canceled|cancelled)\b/i.test(rawStatus)) {
    airStatus = 'finished';
  } else if (/\b(?:upcoming|announced|filming|in production)\b/i.test(rawStatus)) {
    airStatus = 'upcoming';
  } else {
    const endDate = parseInfoboxSingleDate(params.last_aired || '');
    if (endDate) {
      airStatus = endDate > todayIso ? 'on_air' : 'finished';
    } else if (firstAirDate && firstAirDate > todayIso) {
      airStatus = 'upcoming';
    }
  }

  const rawSchedule = cleanWikitextValue(
    params.broadcast || params.time_slot || params.air_time || params.airtime || params.schedule || ''
  );
  const cleanSchedule =
    rawSchedule &&
    rawSchedule.length >= 3 &&
    rawSchedule.length <= 120 &&
    !/(?:start date|end date|plainlist)/i.test(rawSchedule)
      ? rawSchedule
      : undefined;

  return { airStatus, broadcastSchedule: cleanSchedule };
}

function formatTvMazeSchedule(schedule?: { time?: string; days?: string[] }): string | undefined {
  if (!schedule) return undefined;
  const days = Array.isArray(schedule.days)
    ? schedule.days.map((d) => d.trim()).filter(Boolean)
    : [];
  let timeFormatted = '';
  const rawTime = (schedule.time || '').trim();
  const tm = rawTime.match(/^(\d{1,2}):(\d{2})$/);
  if (tm) {
    const h24 = Number(tm[1]);
    const mins = tm[2];
    const ampm = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 || 12;
    timeFormatted = mins === '00' ? `${h12}:00 ${ampm}` : `${h12}:${mins} ${ampm}`;
  } else if (rawTime) {
    timeFormatted = rawTime;
  }

  let dayLabel = '';
  if (days.length === 7) {
    dayLabel = 'Daily';
  } else if (
    days.length === 5 &&
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].every((d) => days.includes(d))
  ) {
    dayLabel = 'Mon–Fri';
  } else if (days.length === 1) {
    dayLabel = `${days[0]}s`;
  } else if (days.length > 1) {
    dayLabel = days.map((d) => d.slice(0, 3)).join(' & ');
  }

  if (dayLabel && timeFormatted) return `${dayLabel} at ${timeFormatted}`.slice(0, 120);
  if (dayLabel) return dayLabel.slice(0, 120);
  if (timeFormatted) return `at ${timeFormatted}`.slice(0, 120);
  return undefined;
}

interface ParsedWikiCastEntry {
  name: string;
  wikiTitle?: string;
  role?: string;
}

function cleanActorLineLink(fragment: string): { name: string; wikiTitle?: string } | null {
  const cleaned = fragment
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[\s\S]*?<\/ref>/gi, '')
    .trim();
  const linkMatch = cleaned.match(/^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/);
  if (linkMatch) {
    const wikiTitle = linkMatch[1].trim();
    const display = (linkMatch[2] || linkMatch[1]).trim();
    if (!display || display.startsWith('#') || display.toLowerCase().startsWith('file:')) {
      return null;
    }
    return { name: display, wikiTitle };
  }
  const plain = cleanWikitextValue(cleaned)
    .replace(/\(.*?\)/g, '')
    .trim();
  if (!plain || plain.length < 2 || plain.length > 80) return null;
  if (/^(see full cast|cast|main|recurring|guest|cameo|references)$/i.test(plain)) return null;
  return { name: plain };
}

function parseCastFromWikitext(
  wikitext: string,
  infoboxParams: Record<string, string>
): ParsedWikiCastEntry[] {
  const entries: ParsedWikiCastEntry[] = [];
  const seenNames = new Set<string>();

  const pushEntry = (item: ParsedWikiCastEntry | null) => {
    if (!item || !item.name) return;
    const norm = item.name.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!norm || norm.length < 2 || seenNames.has(norm)) return;
    // Skip obvious non-person entries
    if (/(?:special appearance|guest appearance|see full cast|external links|episode)/i.test(norm)) {
      return;
    }
    seenNames.add(norm);
    entries.push({
      name: item.name,
      ...(item.wikiTitle ? { wikiTitle: item.wikiTitle } : {}),
      ...(item.role ? { role: item.role.slice(0, 140) } : {}),
    });
  };

  // 1. Parse == Cast == / == Cast and characters == / == Starring == section
  const castSectionMatch = wikitext.match(
    /==\s*(?:Cast(?:\s+and\s+characters)?|Starring|Main\s+cast)\s*==[\s\S]*?(?=\n==[^=]|$)/i
  );
  if (castSectionMatch) {
    const section = castSectionMatch[0];
    const lines = section.split(/\r?\n/);
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed.startsWith('*') && !trimmed.startsWith('|')) continue;
      if (trimmed.startsWith('|-') || trimmed.startsWith('|}')) continue;

      // Bullet format: * [[Actor]] as Character – notes
      if (trimmed.startsWith('*')) {
        const lineBody = trimmed
          .replace(/^\*+\s*/, '')
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/<ref[^>]*\/>/gi, '')
          .replace(/<ref[\s\S]*?<\/ref>/gi, '')
          .trim();

        // Split on " as " outside brackets
        const asMatch = lineBody.match(/^(\[\[[^\]]+\]\]|[^[\n:–—-]+?)\s+as\s+([\s\S]+)$/i);
        if (asMatch) {
          const actor = cleanActorLineLink(asMatch[1]);
          if (actor) {
            let rolePart = cleanWikitextValue(asMatch[2]);
            rolePart = rolePart.split(/\s+[–—-]\s+|;\s+|\.\s+/)[0]?.trim() || rolePart;
            pushEntry({
              ...actor,
              role: rolePart ? rolePart.slice(0, 120) : undefined,
            });
          }
          continue;
        }

        // Colon or dash format: * [[Actor]]: Role  or * [[Actor]] – Role
        const sepMatch = lineBody.match(/^(\[\[[^\]]+\]\])\s*[:–—-]\s*([\s\S]+)$/);
        if (sepMatch) {
          const actor = cleanActorLineLink(sepMatch[1]);
          if (actor) {
            const rolePart = cleanWikitextValue(sepMatch[2]).split(/\s+[–—]\s+/)[0]?.trim();
            pushEntry({ ...actor, role: rolePart ? rolePart.slice(0, 120) : undefined });
          }
          continue;
        }

        const bareActor = cleanActorLineLink(lineBody);
        if (bareActor) pushEntry(bareActor);
      }
    }
  }

  // 2. Fallback / supplement from Infobox starring
  const starringRaw = infoboxParams.starring || '';
  if (starringRaw) {
    const linkRe = /\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g;
    let m: RegExpExecArray | null;
    let foundLinks = false;
    while ((m = linkRe.exec(starringRaw)) !== null) {
      foundLinks = true;
      const wikiTitle = m[1].trim();
      const display = (m[2] || m[1]).trim();
      if (!wikiTitle.startsWith('#') && !wikiTitle.toLowerCase().startsWith('file:')) {
        pushEntry({ name: display, wikiTitle });
      }
    }
    if (!foundLinks) {
      const cleaned = cleanWikitextValue(starringRaw);
      for (const part of cleaned.split(/,\s*/)) {
        if (part && !/see full cast/i.test(part)) {
          pushEntry({ name: part });
        }
      }
    }
  }

  return entries.slice(0, 24);
}

async function resolveWikipediaAndWikidataActorImages(
  actors: ParsedWikiCastEntry[]
): Promise<CastMember[]> {
  if (actors.length === 0) return [];
  const lookupActors = actors.slice(0, 24);
  const now = Date.now();
  const imageByTitleLower = new Map<string, string>();
  const qidByTitleLower = new Map<string, string>();
  const uncachedTitles: string[] = [];

  for (const a of lookupActors) {
    const key = (a.wikiTitle || a.name).trim();
    if (!key) continue;
    const keyLower = key.toLowerCase();
    const cached = actorPortraitCache.get(keyLower);
    if (cached && cached.expiresAt > now) {
      if (cached.imageUrl) {
        imageByTitleLower.set(keyLower, cached.imageUrl);
      }
    } else if (!uncachedTitles.some((t) => t.toLowerCase() === keyLower)) {
      uncachedTitles.push(key);
    }
  }

  const titlesToQuery = uncachedTitles;

  // Step A: Batch Wikipedia pageimages + wikibase_item (up to 20 titles per call)
  if (titlesToQuery.length > 0) {
    try {
      const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
        titlesToQuery.join('|')
      )}&prop=pageimages|pageprops&piprop=thumbnail|original&pithumbsize=320&redirects=1&format=json`;
      const json = await wikiFetchJson<{
        query?: {
          normalized?: { from: string; to: string }[];
          redirects?: { from: string; to: string }[];
          pages?: Record<
            string,
            {
              title?: string;
              missing?: string;
              thumbnail?: { source?: string };
              original?: { source?: string };
              pageprops?: { wikibase_item?: string; disambiguation?: string };
            }
          >;
        };
      }>(url, 8000);
      if (json) {
        const redirectMap = new Map<string, string>();
        for (const n of json.query?.normalized || []) {
          redirectMap.set(n.from.toLowerCase(), n.to.toLowerCase());
        }
        for (const r of json.query?.redirects || []) {
          redirectMap.set(r.from.toLowerCase(), r.to.toLowerCase());
        }

        const pageByLower = new Map<
          string,
          { img: string; qid?: string; isDisambig: boolean }
        >();
        for (const p of Object.values(json.query?.pages || {})) {
          if (!p.title || p.missing !== undefined) continue;
          const isDisambig = p.pageprops?.disambiguation !== undefined;
          const img = normalizeHttpUrl(p.thumbnail?.source || p.original?.source);
          pageByLower.set(p.title.toLowerCase(), {
            img,
            qid: p.pageprops?.wikibase_item,
            isDisambig,
          });
        }

        for (const requested of titlesToQuery) {
          let resolved = requested.toLowerCase();
          for (let hop = 0; hop < 3; hop++) {
            const next = redirectMap.get(resolved);
            if (!next) break;
            resolved = next;
          }
          const pageInfo = pageByLower.get(resolved) || pageByLower.get(requested.toLowerCase());
          if (!pageInfo || pageInfo.isDisambig) continue;
          if (pageInfo.img) {
            imageByTitleLower.set(requested.toLowerCase(), pageInfo.img);
          } else if (pageInfo.qid) {
            qidByTitleLower.set(requested.toLowerCase(), pageInfo.qid);
          }
        }
      }
    } catch {
      // keep going with verified names even if image batch fails
    }
  }

  // Step B: For human actors lacking Wikipedia pageimages, check Wikidata P18 verified portrait (only if P31 includes Q5 Human!)
  const missingQids = Array.from(new Set(qidByTitleLower.values()));
  if (missingQids.length > 0) {
    try {
      const wdUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        missingQids.join('|')
      )}&props=claims|labels&languages=en&format=json`;
      const wdJson = await wikiFetchJson<{
        entities?: Record<
          string,
          {
            labels?: { en?: { value?: string } };
            claims?: {
              P31?: { mainsnak?: { datavalue?: { value?: { id?: string } } } }[];
              P18?: { mainsnak?: { datavalue?: { value?: string } } }[];
            };
          }
        >;
      }>(wdUrl, 8000);
      if (wdJson) {
        const fileByQid = new Map<string, string>();
        for (const qid of missingQids) {
          const ent = wdJson.entities?.[qid];
          if (!ent) continue;
          const instanceOf = (ent.claims?.P31 || []).map(
            (c) => c.mainsnak?.datavalue?.value?.id
          );
          if (!instanceOf.includes('Q5')) continue; // Strictly verify entity is a human person!
          const p18File = ent.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
          if (typeof p18File === 'string' && p18File.trim()) {
            fileByQid.set(qid, p18File.trim());
          }
        }

        const uniqueFiles = Array.from(new Set(fileByQid.values()));
        if (uniqueFiles.length > 0) {
          const fileTitles = uniqueFiles.map((f) => `File:${f}`).join('|');
          const imgUrl = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
            fileTitles
          )}&prop=imageinfo&iiprop=url&iiurlwidth=320&format=json`;
          const imgJson = await wikiFetchJson<{
            query?: {
              normalized?: { from: string; to: string }[];
              pages?: Record<
                string,
                {
                  title?: string;
                  imageinfo?: { thumburl?: string; url?: string }[];
                }
              >;
            };
          }>(imgUrl, 8000);
          if (imgJson) {
            const normMap = new Map<string, string>();
            for (const n of imgJson.query?.normalized || []) {
              normMap.set(n.from.toLowerCase(), n.to.toLowerCase());
            }
            const urlByFileTitleLower = new Map<string, string>();
            for (const p of Object.values(imgJson.query?.pages || {})) {
              const u = normalizeHttpUrl(
                p.imageinfo?.[0]?.thumburl || p.imageinfo?.[0]?.url
              );
              if (p.title && u) {
                urlByFileTitleLower.set(p.title.toLowerCase(), u);
              }
            }
            for (const [titleKey, qid] of qidByTitleLower.entries()) {
              const file = fileByQid.get(qid);
              if (!file) continue;
              const rawKey = `file:${file.toLowerCase()}`;
              const normKey = normMap.get(rawKey) || rawKey;
              const resolvedUrl =
                urlByFileTitleLower.get(normKey) || urlByFileTitleLower.get(rawKey);
              if (resolvedUrl) {
                imageByTitleLower.set(titleKey, resolvedUrl);
              }
            }
          }
        }
      }
    } catch {
      // ignore optional commons resolution error
    }
  }

  // Cache resolved portraits (and confirmed misses) for fast cross-drama recovery
  const cacheExpiry = Date.now() + ACTOR_PORTRAIT_CACHE_TTL_MS;
  for (const queried of titlesToQuery) {
    const ql = queried.toLowerCase();
    const foundUrl = imageByTitleLower.get(ql) || '';
    if (actorPortraitCache.size > 1200) {
      const oldest = actorPortraitCache.keys().next().value;
      if (oldest) actorPortraitCache.delete(oldest);
    }
    actorPortraitCache.set(ql, { expiresAt: cacheExpiry, imageUrl: foundUrl });
  }

  return lookupActors.map((a) => {
    const key = (a.wikiTitle || a.name).toLowerCase();
    const imageUrl = imageByTitleLower.get(key);
    return {
      name: a.name,
      ...(a.role ? { role: a.role } : {}),
      ...(imageUrl ? { imageUrl } : {}),
    };
  });
}

async function resolveWikipediaFileImageUrl(filename: string): Promise<string> {
  const cleanFile = filename.replace(/^(?:File|Image):/i, '').trim();
  if (!cleanFile) return '';
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
      `File:${cleanFile}`
    )}&prop=imageinfo&iiprop=url&iiurlwidth=600&format=json`;
    const json = await wikiFetchJson<{
      query?: {
        pages?: Record<
          string,
          { imageinfo?: { url?: string; thumburl?: string }[] }
        >;
      };
    }>(url, 6000);
    if (!json) return '';
    const first = Object.values(json.query?.pages || {})[0];
    return normalizeHttpUrl(first?.imageinfo?.[0]?.url || first?.imageinfo?.[0]?.thumburl);
  } catch {
    return '';
  }
}

async function searchWikipediaVerifiedMetadata(
  query: string,
  type: 'tv' | 'movie',
  opts?: { year?: number; channel?: string }
): Promise<(VerifiedMetadataResult & { _score: number })[]> {
  try {
    const directCandidates =
      type === 'tv'
        ? [
            query,
            `${query} (TV series)`,
            `${query} (Pakistani TV series)`,
            `${query} (television series)`,
          ]
        : [query, `${query} (film)`];

    const candidateTitles: string[] = [];
    const seenTitleLower = new Set<string>();
    const pushCandidateTitle = (t: string) => {
      const clean = t.trim();
      if (!clean) return;
      const low = clean.toLowerCase();
      if (!seenTitleLower.has(low)) {
        seenTitleLower.add(low);
        candidateTitles.push(clean);
      }
    };

    // Single search call instead of bursting multiple srsearch queries in parallel
    const searchJson = await wikiFetchJson<{
      query?: { search?: { title?: string }[] };
    }>(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=6&srsearch=${encodeURIComponent(
        query
      )}&format=json`,
      7000
    );

    const searchHits = (searchJson?.query?.search || [])
      .map((h) => h.title?.trim() || '')
      .filter(Boolean);

    // Put actual existing Wikipedia search hits first, then disambiguated direct fallbacks
    for (const hit of searchHits) pushCandidateTitle(hit);
    for (const d of directCandidates) pushCandidateTitle(d);

    if (candidateTitles.length === 0) return [];

    // Pre-filter and rank candidates by title match BEFORE fetching wikitext
    const preFiltered = candidateTitles
      .filter((t) => !/\((?:novel|book|album|song|disambiguation)\)$/i.test(t))
      .map((t) => ({
        title: t,
        inSearchResults: searchHits.some((h) => h.toLowerCase() === t.toLowerCase()),
        match: scoreTitleMatch(query, t),
      }))
      .filter((x) => x.match.accepted)
      .sort((a, b) => {
        if (b.match.score !== a.match.score) return b.match.score - a.match.score;
        return Number(b.inSearchResults) - Number(a.inSearchResults);
      })
      .slice(0, 3)
      .map((x) => x.title);

    if (preFiltered.length === 0) return [];

    type WikiPagePayload = {
      pageid?: number;
      title?: string;
      missing?: string;
      extract?: string;
      original?: { source?: string };
      thumbnail?: { source?: string };
      pageprops?: { disambiguation?: string };
      revisions?: { slots?: { main?: { '*'?: string } } }[];
    };

    const seenPageIds = new Set<number>();
    const candidates: (VerifiedMetadataResult & { _score: number })[] = [];

    // Fetch top candidates sequentially with polite rate limiting & early stop once an exact verified record is built
    for (const candTitle of preFiltered) {
      const detailJson = await wikiFetchJson<{
        query?: { pages?: Record<string, WikiPagePayload> };
      }>(
        `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(
          candTitle
        )}&prop=revisions|pageimages|extracts|pageprops&exintro=1&explaintext=1&rvprop=content&rvslots=main&piprop=original|thumbnail&pithumbsize=600&redirects=1&format=json`,
        8000
      );
      if (!detailJson) continue;

      for (const page of Object.values(detailJson.query?.pages || {})) {
        if (!page.title || page.missing !== undefined || !page.pageid) continue;
        if (seenPageIds.has(page.pageid)) continue;
        seenPageIds.add(page.pageid);
        if (page.pageprops?.disambiguation !== undefined) continue;

        const wt = page.revisions?.[0]?.slots?.main?.['*'] || '';
        if (!wt) continue;

        const hasTvInfobox = /\{\{\s*Infobox\s+(?:television|drama|soap\s+opera)/i.test(wt);
        const hasFilmInfobox = /\{\{\s*Infobox\s+film/i.test(wt);
        const extractLower = (page.extract || '').toLowerCase();

        if (type === 'tv') {
          if (
            !hasTvInfobox &&
            !/\b(?:television\s+series|drama\s+series|tv\s+series|serial|miniseries|soap\s+opera)\b/i.test(
              extractLower
            )
          ) {
            continue;
          }
          if (/\{\{\s*Infobox\s+(?:person|book|novel|album|song)\b/i.test(wt) && !hasTvInfobox) {
            continue;
          }
        } else {
          if (!hasFilmInfobox && !/\b(?:film|movie)\b/i.test(extractLower)) {
            continue;
          }
        }

        const infobox = extractBalancedTemplate(
          wt,
          type === 'tv'
            ? /\{\{\s*Infobox\s+(?:television|drama|soap\s+opera)/i
            : /\{\{\s*Infobox\s+film/i
        );
        const params = parseInfoboxParams(infobox);
        const releaseDate = extractReleaseDateFromInfobox(params);
        const channelOrStudio = cleanWikitextValue(
          params.network || params.channel || params.distributor || params.studio || ''
        );

        const cleanTitle = page.title
          .replace(
            /\s*\((?:TV series|Pakistani TV series|Indian TV series|television series|miniseries|\d{4}\s+film|film)\)\s*$/i,
            ''
          )
          .trim();

        const match = scoreTitleMatch(query, cleanTitle, {
          year: opts?.year,
          candidateDate: releaseDate,
          channel: opts?.channel,
          candidateChannel: channelOrStudio,
        });
        if (!match.accepted) continue;

        const director = cleanWikitextValue(
          params.director || params.directors || params.creative_director || ''
        );
        const producer = cleanWikitextValue(
          params.producer || params.producers || params.executive_producer || params.developer || ''
        );
        const genres = cleanWikitextValue(params.genre || '')
          .split(/,\s*/)
          .map((g) => g.trim())
          .filter((g) => g && g.length < 40)
          .slice(0, 6);

        let posterUrl = normalizeHttpUrl(page.original?.source || page.thumbnail?.source);
        if (!posterUrl && params.image) {
          posterUrl = await resolveWikipediaFileImageUrl(cleanWikitextValue(params.image));
        }

        const rawCast = parseCastFromWikitext(wt, params);
        const verifiedCast = await resolveWikipediaAndWikidataActorImages(rawCast);
        const sourcesUsed = ['Wikipedia', 'Wikidata'];
        const castStatus = computeCastStatus(verifiedCast);
        const scheduleMeta =
          type === 'tv' ? extractAirStatusAndScheduleFromInfobox(params, releaseDate) : {};

        candidates.push({
          tmdbId: stableNumericId(`wiki:${page.pageid || cleanTitle}`),
          title: cleanTitle,
          description: (page.extract || '').trim().slice(0, 2000),
          posterUrl,
          backdropUrl: posterUrl,
          releaseDate,
          ...(scheduleMeta.airStatus ? { airStatus: scheduleMeta.airStatus } : {}),
          ...(scheduleMeta.broadcastSchedule
            ? { broadcastSchedule: scheduleMeta.broadcastSchedule }
            : {}),
          channelOrStudio,
          director,
          producer,
          genres,
          cast: verifiedCast,
          sourceReference: `https://en.wikipedia.org/wiki/${encodeURIComponent(
            page.title.replace(/ /g, '_')
          )}`,
          sourcesUsed,
          matchConfidence: match.confidence,
          castStatus,
          verificationNote: buildVerificationNote(verifiedCast, director, producer, sourcesUsed),
          _score: match.score + (verifiedCast.length > 0 ? 0.04 : 0),
        });
      }

      // Stop early once we have an exact verified match with cast so we avoid extra Wikipedia calls
      if (
        candidates.some(
          (c) => c.matchConfidence === 'exact' && c.cast.length > 0
        )
      ) {
        break;
      }
    }

    return candidates;
  } catch {
    return [];
  }
}

// --- TVMaze Official API Helpers ---

async function searchTvMazeVerifiedMetadata(
  query: string,
  opts?: { year?: number; channel?: string }
): Promise<(VerifiedMetadataResult & { _score: number })[]> {
  try {
    const resp = await fetch(
      `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!resp.ok) return [];
    const list = (await resp.json()) as {
      score?: number;
      show?: {
        id: number;
        name?: string;
        status?: string;
        ended?: string | null;
        schedule?: { time?: string; days?: string[] };
        summary?: string;
        premiered?: string;
        genres?: string[];
        url?: string;
        image?: { medium?: string; original?: string };
        network?: { name?: string };
        webChannel?: { name?: string };
      };
    }[];

    const matched = list
      .map((entry) => {
        const show = entry.show;
        if (!show?.id || !show.name) return null;
        const channel = show.network?.name || show.webChannel?.name || '';
        const scoreRes = scoreTitleMatch(query, show.name, {
          year: opts?.year,
          candidateDate: show.premiered,
          channel: opts?.channel,
          candidateChannel: channel,
        });
        if (!scoreRes.accepted) return null;
        return { show, channel, scoreRes };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 3);

    const results: (VerifiedMetadataResult & { _score: number })[] = [];

    await Promise.all(
      matched.map(async ({ show, channel, scoreRes }) => {
        let cast: CastMember[] = [];
        let director = '';
        let producer = '';
        try {
          const detResp = await fetch(
            `https://api.tvmaze.com/shows/${show.id}?embed[]=cast&embed[]=crew`,
            { signal: AbortSignal.timeout(6000) }
          );
          if (detResp.ok) {
            const det = (await detResp.json()) as {
              _embedded?: {
                cast?: {
                  person?: { name?: string; image?: { medium?: string; original?: string } };
                  character?: { name?: string };
                }[];
                crew?: {
                  type?: string;
                  person?: { name?: string };
                }[];
              };
            };
            const seenCast = new Set<string>();
            for (const c of det._embedded?.cast || []) {
              const name = c.person?.name?.trim();
              if (!name || seenCast.has(name.toLowerCase())) continue;
              seenCast.add(name.toLowerCase());
              const img = normalizeHttpUrl(
                c.person?.image?.medium || c.person?.image?.original
              );
              cast.push({
                name,
                ...(c.character?.name?.trim() ? { role: c.character.name.trim() } : {}),
                ...(img ? { imageUrl: img } : {}),
              });
              if (cast.length >= 16) break;
            }
            const directors = Array.from(
              new Set(
                (det._embedded?.crew || [])
                  .filter((cr) => /director/i.test(cr.type || '') && cr.person?.name)
                  .map((cr) => cr.person!.name!.trim())
              )
            );
            const producers = Array.from(
              new Set(
                (det._embedded?.crew || [])
                  .filter((cr) => /producer|creator/i.test(cr.type || '') && cr.person?.name)
                  .map((cr) => cr.person!.name!.trim())
              )
            );
            director = directors.slice(0, 3).join(', ');
            producer = producers.slice(0, 4).join(', ');
          }
        } catch {
          // ignore partial embed error
        }

        const cleanDesc = (show.summary || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        const poster = normalizeHttpUrl(show.image?.original || show.image?.medium);
        const sourcesUsed = ['TVMaze'];
        const tvStatusLower = (show.status || '').toLowerCase();
        const airStatus: VerifiedMetadataResult['airStatus'] =
          tvStatusLower === 'running'
            ? 'on_air'
            : tvStatusLower === 'ended'
              ? 'finished'
              : tvStatusLower === 'to be determined' || tvStatusLower === 'in development'
                ? 'upcoming'
                : undefined;
        const broadcastSchedule = formatTvMazeSchedule(show.schedule);
        results.push({
          tmdbId: stableNumericId(`tvmaze:${show.id}`),
          title: show.name || '',
          description: cleanDesc.slice(0, 2000),
          posterUrl: poster,
          backdropUrl: poster,
          releaseDate: show.premiered || '',
          ...(airStatus ? { airStatus } : {}),
          ...(broadcastSchedule ? { broadcastSchedule } : {}),
          channelOrStudio: channel,
          director,
          producer,
          genres: (show.genres || []).slice(0, 6),
          cast,
          sourceReference: show.url || `https://www.tvmaze.com/shows/${show.id}`,
          sourcesUsed,
          matchConfidence: scoreRes.confidence,
          castStatus: computeCastStatus(cast),
          verificationNote: buildVerificationNote(cast, director, producer, sourcesUsed),
          _score: scoreRes.score + (cast.length > 0 ? 0.05 : 0),
        });
      })
    );

    return results;
  } catch {
    return [];
  }
}

// --- TMDB Official API v3 Helpers (when TMDB_API_KEY is configured) ---

async function searchTmdbVerifiedMetadata(
  query: string,
  type: 'tv' | 'movie',
  apiKey: string,
  opts?: { year?: number; channel?: string }
): Promise<(VerifiedMetadataResult & { _score: number })[]> {
  try {
    const searchUrl = `https://api.themoviedb.org/3/search/${type}?api_key=${encodeURIComponent(
      apiKey
    )}&query=${encodeURIComponent(query)}&include_adult=false`;
    const searchResp = await fetch(searchUrl, { signal: AbortSignal.timeout(7000) });
    if (!searchResp.ok) return [];
    const searchJson = (await searchResp.json()) as {
      results?: {
        id: number;
        name?: string;
        title?: string;
        overview?: string;
        poster_path?: string;
        backdrop_path?: string;
        first_air_date?: string;
        release_date?: string;
      }[];
    };

    const strictCandidates = (searchJson.results || [])
      .map((item) => {
        const title = item.name || item.title || '';
        const date = item.first_air_date || item.release_date || '';
        const scoreRes = scoreTitleMatch(query, title, {
          year: opts?.year,
          candidateDate: date,
        });
        if (!scoreRes.accepted) return null;
        return { item, title, date, scoreRes };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .slice(0, 4);

    const results: (VerifiedMetadataResult & { _score: number })[] = [];

    await Promise.all(
      strictCandidates.map(async ({ item, title, date, scoreRes }) => {
        let cast: CastMember[] = [];
        let genres: string[] = [];
        let director = '';
        let producer = '';
        let channelOrStudio = '';
        let tmdbAirStatus: VerifiedMetadataResult['airStatus'];
        try {
          const detResp = await fetch(
            `https://api.themoviedb.org/3/${type}/${item.id}?api_key=${encodeURIComponent(
              apiKey
            )}&append_to_response=credits`,
            { signal: AbortSignal.timeout(6000) }
          );
          if (detResp.ok) {
            const det = (await detResp.json()) as {
              status?: string;
              last_air_date?: string;
              next_episode_to_air?: unknown;
              genres?: { name: string }[];
              networks?: { name: string }[];
              production_companies?: { name: string }[];
              created_by?: { name: string }[];
              credits?: {
                cast?: { name?: string; character?: string; profile_path?: string }[];
                crew?: { name?: string; job?: string; department?: string }[];
              };
            };
            const st = (det.status || '').toLowerCase();
            if (type === 'tv') {
              if (st === 'returning series') tmdbAirStatus = 'on_air';
              else if (st === 'ended' || st === 'canceled') tmdbAirStatus = 'finished';
              else if (st === 'planned' || st === 'in production') {
                tmdbAirStatus = date && date <= new Date().toISOString().slice(0, 10) ? 'on_air' : 'upcoming';
              }
            } else {
              if (st === 'released') tmdbAirStatus = 'finished';
              else if (st === 'planned' || st === 'in production' || st === 'post production') tmdbAirStatus = 'upcoming';
            }
            genres = (det.genres || []).map((g) => g.name).filter(Boolean);
            channelOrStudio =
              det.networks?.[0]?.name || det.production_companies?.[0]?.name || '';
            cast = (det.credits?.cast || [])
              .filter((c) => Boolean(c.name?.trim()))
              .slice(0, 16)
              .map((c) => ({
                name: c.name!.trim(),
                ...(c.character?.trim() ? { role: c.character.trim() } : {}),
                ...(c.profile_path
                  ? { imageUrl: `https://image.tmdb.org/t/p/w185${c.profile_path}` }
                  : {}),
              }));
            const directors = Array.from(
              new Set(
                (det.credits?.crew || [])
                  .filter((cr) => cr.job === 'Director' && cr.name)
                  .map((cr) => cr.name!.trim())
              )
            );
            const producers = Array.from(
              new Set(
                [
                  ...(det.credits?.crew || [])
                    .filter(
                      (cr) =>
                        (cr.job === 'Producer' || cr.job === 'Executive Producer') &&
                        cr.name
                    )
                    .map((cr) => cr.name!.trim()),
                  ...(det.created_by || []).map((cb) => cb.name.trim()).filter(Boolean),
                ]
              )
            );
            director = directors.slice(0, 3).join(', ');
            producer = producers.slice(0, 4).join(', ');
          }
        } catch {
          // ignore detail lookup failure
        }

        const sourcesUsed = ['TMDB'];
        results.push({
          tmdbId: item.id,
          title,
          description: item.overview || '',
          posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/original${item.poster_path}` : '',
          backdropUrl: item.backdrop_path
            ? `https://image.tmdb.org/t/p/original${item.backdrop_path}`
            : '',
          releaseDate: date,
          ...(tmdbAirStatus ? { airStatus: tmdbAirStatus } : {}),
          channelOrStudio,
          director,
          producer,
          genres,
          cast,
          sourceReference: `https://www.themoviedb.org/${type}/${item.id}`,
          sourcesUsed,
          matchConfidence: scoreRes.confidence,
          castStatus: computeCastStatus(cast),
          verificationNote: buildVerificationNote(cast, director, producer, sourcesUsed),
          _score: scoreRes.score + (cast.length > 0 ? 0.06 : 0),
        });
      })
    );

    return results;
  } catch {
    return [];
  }
}

// Merge exact/near-exact verified records for the same title across official providers
function mergeVerifiedCandidates(
  candidates: (VerifiedMetadataResult & { _score: number })[]
): VerifiedMetadataResult[] {
  const sorted = [...candidates].sort((a, b) => b._score - a._score);
  const grouped: (VerifiedMetadataResult & { _score: number })[] = [];

  for (const item of sorted) {
    const key = `${normalizeMediaTitle(item.title)}::${(item.releaseDate || '').slice(0, 4)}`;
    const existing = grouped.find((g) => {
      const gKey = `${normalizeMediaTitle(g.title)}::${(g.releaseDate || '').slice(0, 4)}`;
      if (gKey === key) return true;
      // Also merge when normalized titles are identical and one record has no date
      if (
        normalizeMediaTitle(g.title) === normalizeMediaTitle(item.title) &&
        (!g.releaseDate || !item.releaseDate)
      ) {
        return true;
      }
      return false;
    });

    if (!existing) {
      grouped.push({ ...item, cast: [...item.cast], sourcesUsed: [...item.sourcesUsed] });
      continue;
    }

    // Cross-enrich missing verified fields without overwriting existing primary data
    for (const src of item.sourcesUsed) {
      if (!existing.sourcesUsed.includes(src)) existing.sourcesUsed.push(src);
    }
    if (!existing.description && item.description) existing.description = item.description;
    if (!existing.posterUrl && item.posterUrl) existing.posterUrl = item.posterUrl;
    if (!existing.backdropUrl && item.backdropUrl) existing.backdropUrl = item.backdropUrl;
    if (!existing.releaseDate && item.releaseDate) existing.releaseDate = item.releaseDate;
    if (!existing.airStatus && item.airStatus) existing.airStatus = item.airStatus;
    if (!existing.broadcastSchedule && item.broadcastSchedule) {
      existing.broadcastSchedule = item.broadcastSchedule;
    }
    if (!existing.channelOrStudio && item.channelOrStudio) {
      existing.channelOrStudio = item.channelOrStudio;
    }
    if (!existing.director && item.director) existing.director = item.director;
    if (!existing.producer && item.producer) existing.producer = item.producer;
    if (existing.genres.length === 0 && item.genres.length > 0) {
      existing.genres = item.genres;
    }

    // Merge verified cast photos/roles without inventing anyone
    if (existing.cast.length === 0 && item.cast.length > 0) {
      existing.cast = [...item.cast];
    } else if (item.cast.length > 0) {
      const existingByName = new Map(
        existing.cast.map((c) => [c.name.toLowerCase().trim(), c])
      );
      for (const incoming of item.cast) {
        const match = existingByName.get(incoming.name.toLowerCase().trim());
        if (match) {
          if (!match.imageUrl && incoming.imageUrl) match.imageUrl = incoming.imageUrl;
          if (!match.role && incoming.role) match.role = incoming.role;
        } else if (existing.cast.length < 18) {
          existing.cast.push(incoming);
        }
      }
    }

    existing.castStatus = computeCastStatus(existing.cast);
    existing.verificationNote = buildVerificationNote(
      existing.cast,
      existing.director,
      existing.producer,
      existing.sourcesUsed
    );
  }

  return grouped.slice(0, 6).map(({ _score: _, ...rest }) => rest);
}

const LOOKUP_CACHE_TTL_MS = 10 * 60 * 1000;
const metadataLookupCache = new Map<string, { expiresAt: number; data: MetadataLookupResponse }>();

export async function lookupVerifiedDramaMetadata(
  query: string,
  type: 'tv' | 'movie' = 'tv',
  opts?: { year?: number; channel?: string }
): Promise<MetadataLookupResponse> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    return { configured: true, results: [], message: 'Enter a title to search.' };
  }

  const cacheKey = `${type}:${cleanQuery.toLowerCase()}:${opts?.year || ''}:${(opts?.channel || '').toLowerCase().trim()}`;
  const cached = metadataLookupCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const tmdbKey = cleanEnvSecret(process.env.TMDB_API_KEY);
  const tasks: Promise<(VerifiedMetadataResult & { _score: number })[]>[] = [
    searchWikipediaVerifiedMetadata(cleanQuery, type, opts),
  ];
  if (type === 'tv') {
    tasks.push(searchTvMazeVerifiedMetadata(cleanQuery, opts));
  }
  if (tmdbKey) {
    tasks.push(searchTmdbVerifiedMetadata(cleanQuery, type, tmdbKey, opts));
  }

  const settled = await Promise.all(tasks);
  const allCandidates = settled.flat();
  const merged = mergeVerifiedCandidates(allCandidates);

  const response: MetadataLookupResponse =
    merged.length === 0
      ? {
          configured: true,
          results: [],
          message: 'No matching verified title found.',
        }
      : {
          configured: true,
          results: merged,
        };

  if (merged.length > 0) {
    if (metadataLookupCache.size > 200) {
      const oldestKey = metadataLookupCache.keys().next().value;
      if (oldestKey) metadataLookupCache.delete(oldestKey);
    }
    metadataLookupCache.set(cacheKey, {
      expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS,
      data: response,
    });
  }

  return response;
}

// --- Smart Drama Metadata Recovery Engine (Prioritized Official Sources) ---

export interface ExtractedYouTubeDescriptionMeta {
  description?: string;
  cast: CastMember[];
  director?: string;
  producer?: string;
  genres: string[];
  channelOrStudio?: string;
  broadcastSchedule?: string;
  releaseDate?: string;
  releaseYear?: number;
}

const KNOWN_CHANNEL_PATTERNS: { pattern: RegExp; canonical: string; siteBase?: string }[] = [
  { pattern: /\b(?:har\s+pal\s+geo|geo\s+entertainment|geo\s+tv)\b/i, canonical: 'Geo TV', siteBase: 'https://harpalgeo.tv' },
  { pattern: /\bary\s+digital\b/i, canonical: 'ARY Digital', siteBase: 'https://arydigital.tv' },
  { pattern: /\bhum\s+tv\b/i, canonical: 'HUM TV', siteBase: 'https://www.hum.tv' },
  { pattern: /\bgreen\s+(?:tv\s+)?entertainment\b/i, canonical: 'Green Entertainment', siteBase: 'https://greenentertainment.tv' },
  { pattern: /\bexpress\s+(?:tv|entertainment)\b/i, canonical: 'Express Entertainment' },
  { pattern: /\bptv\s+home\b/i, canonical: 'PTV Home' },
  { pattern: /\baaj\s+entertainment\b/i, canonical: 'Aaj Entertainment' },
];

export function detectCanonicalPakistaniChannel(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  for (const entry of KNOWN_CHANNEL_PATTERNS) {
    if (entry.pattern.test(raw)) return entry.canonical;
  }
  return raw.trim().slice(0, 120);
}

function cleanParsedCreditValue(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/#\w+/g, '')
    .replace(/\|.*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/^[:\-\s,]+|[:\-\s,]+$/g, '')
    .trim();
}

export function extractMetadataFromYouTubeDescription(
  rawText: string,
  dramaTitle?: string,
  channelHint?: string
): ExtractedYouTubeDescriptionMeta {
  const result: ExtractedYouTubeDescriptionMeta = {
    cast: [],
    genres: [],
  };
  if (!rawText || typeof rawText !== 'string') {
    if (channelHint) result.channelOrStudio = detectCanonicalPakistaniChannel(channelHint);
    return result;
  }

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Extract Cast (explicit lines like "Cast:", "Starring:", "Actors:", or inline bullet lists)
  const castNames: CastMember[] = [];
  const seenCast = new Set<string>();
  const pushCastName = (rawName: string, role?: string) => {
    const cleaned = cleanParsedCreditValue(rawName)
      .replace(/^(?:and|featuring|with)\s+/i, '')
      .trim();
    if (!cleaned || cleaned.length < 3 || cleaned.length > 60) return;
    if (/(?:youtube|subscribe|episode|channel|copyright|watch|promo|teaser|ost|drama|directed|written|produced)/i.test(cleaned)) {
      return;
    }
    const key = cleaned.toLowerCase();
    if (seenCast.has(key)) return;
    seenCast.add(key);
    castNames.push({
      name: cleaned,
      ...(role && role.trim() ? { role: role.trim().slice(0, 80) } : {}),
    });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const castMatch = line.match(/^(?:cast|starring|actors|star\s+cast)\s*[:\-–]\s*(.+)$/i);
    if (castMatch) {
      let body = castMatch[1];
      // Collect continuation lines if they don't start a new field header
      for (let j = i + 1; j < Math.min(lines.length, i + 6); j++) {
        if (/^(?:director|directed|writer|written|producer|produced|ost|singer|music|timing|schedule|watch|subscribe|http|#)/i.test(lines[j])) {
          break;
        }
        if (lines[j].includes(',') || lines[j].startsWith('•') || lines[j].startsWith('-')) {
          body += `, ${lines[j]}`;
        } else {
          break;
        }
      }
      const parts = body.split(/[,•|;&]+|\s+and\s+/i);
      for (const p of parts) {
        const asMatch = p.match(/^(.+?)\s+as\s+(.+)$/i);
        if (asMatch) {
          pushCastName(asMatch[1], asMatch[2]);
        } else {
          pushCastName(p);
        }
      }
      continue;
    }

    if (!result.director) {
      const dirMatch = line.match(/^(?:director|directed\s+by)\s*[:\-–]\s*(.+)$/i);
      if (dirMatch) {
        const val = cleanParsedCreditValue(dirMatch[1]);
        if (val && val.length >= 3 && val.length <= 150) {
          result.director = val;
        }
      }
    }

    if (!result.producer) {
      const prodMatch = line.match(/^(?:producer|produced\s+by|production(?:\s+house)?|presented\s+by)\s*[:\-–]\s*(.+)$/i);
      if (prodMatch) {
        const val = cleanParsedCreditValue(prodMatch[1]);
        if (val && val.length >= 3 && val.length <= 150) {
          result.producer = val;
        }
      }
    }

    if (!result.broadcastSchedule) {
      const schedMatch = line.match(
        /^(?:timing|schedule|watch\s+(?:it\s+)?(?:on|every)|air\s*time|broadcast)\s*[:\-–]?\s*(.+)$/i
      );
      if (schedMatch) {
        const val = cleanParsedCreditValue(schedMatch[1]);
        if (
          val &&
          val.length >= 6 &&
          val.length <= 100 &&
          /\b(?:am|pm|daily|mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\s*:\s*\d{2}|\d{1,2}\s*(?:am|pm))\b/i.test(val)
        ) {
          result.broadcastSchedule = val;
        }
      } else {
        const inlineSched = line.match(
          /\b((?:Daily|Mon(?:day)?\s*(?:-|to|–|&)\s*(?:Thu(?:rsday)?|Fri(?:day)?|Sun(?:day)?)|Every\s+(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*(?:\s*(?:&|and|,)\s*(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*)*)\s+at\s+\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i
        );
        if (inlineSched) {
          result.broadcastSchedule = inlineSched[1].trim().slice(0, 100);
        }
      }
    }

    if (result.genres.length === 0) {
      const genreMatch = line.match(/^(?:genre|genres|category)\s*[:\-–]\s*(.+)$/i);
      if (genreMatch) {
        result.genres = cleanParsedCreditValue(genreMatch[1])
          .split(/[,/]+/)
          .map((g) => g.trim())
          .filter((g) => g.length >= 2 && g.length <= 32)
          .slice(0, 6);
      }
    }
  }

  result.cast = castNames.slice(0, 20);

  // 2. Extract synopsis / storyline paragraphs (skipping promotional boilerplate / links / hashtags)
  const storyParagraphs: string[] = [];
  for (const line of lines) {
    if (line.length < 35) continue;
    if (
      /^(?:cast|starring|director|directed|writer|written|producer|produced|ost|singer|music|http|www\.|#|subscribe|follow\s+us|watch\s+more|download\s+(?:our\s+)?app|disclaimer|for\s+more)/i.test(
        line
      )
    ) {
      continue;
    }
    if (/https?:\/\//i.test(line) && line.length < 90) continue;
    const stripped = line.replace(/https?:\/\/\S+/gi, '').replace(/#\w+/g, '').trim();
    if (stripped.length >= 35 && (!dramaTitle || stripped.toLowerCase() !== dramaTitle.toLowerCase())) {
      storyParagraphs.push(stripped);
      if (storyParagraphs.join(' ').length >= 650) break;
    }
  }
  if (storyParagraphs.length > 0) {
    result.description = storyParagraphs.join('\n\n').slice(0, 2000);
  }

  // 3. Release year / date if explicitly noted (e.g. "Release Date: 12 Jan 2025" or ISO date)
  const dateLine = rawText.match(/(?:release\s*date|premiered|first\s*aired)\s*[:\-]\s*(\d{4}-\d{2}-\d{2})/i);
  if (dateLine) {
    result.releaseDate = dateLine[1];
    result.releaseYear = Number(dateLine[1].slice(0, 4));
  }

  const channelMatch =
    detectCanonicalPakistaniChannel(channelHint) ||
    detectCanonicalPakistaniChannel(rawText.slice(0, 600));
  if (channelMatch) {
    result.channelOrStudio = channelMatch;
  }

  return result;
}

async function fetchOfficialChannelWebsiteMeta(
  title: string,
  channelName?: string
): Promise<Partial<ExtractedYouTubeDescriptionMeta> & { posterUrl?: string; sourceUrl?: string }> {
  const detected = detectCanonicalPakistaniChannel(channelName);
  const channelCfg = KNOWN_CHANNEL_PATTERNS.find(
    (c) => c.canonical.toLowerCase() === detected.toLowerCase() && c.siteBase
  );
  if (!channelCfg?.siteBase) return {};

  const slug = normalizeMediaTitle(title).replace(/\s+/g, '-');
  if (!slug || slug.length < 2) return {};

  const candidateUrls = [
    `${channelCfg.siteBase}/shows/${encodeURIComponent(slug)}/`,
    `${channelCfg.siteBase}/${encodeURIComponent(slug)}/`,
  ];

  for (const targetUrl of candidateUrls) {
    try {
      const resp = await fetch(targetUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; DastaanMPlus/1.0)',
          Accept: 'text/html',
        },
        signal: AbortSignal.timeout(4500),
      });
      if (!resp.ok) continue;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html')) continue;
      const html = await resp.text();
      if (!html.toLowerCase().includes(normalizeMediaTitle(title).split(' ')[0] || title.toLowerCase())) {
        continue;
      }

      const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i)?.[1]?.trim() ||
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1]?.trim() || '';
      const ogImg = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1]?.trim() || '';
      const parsedBody = extractMetadataFromYouTubeDescription(ogDesc, title, channelCfg.canonical);

      return {
        description: ogDesc.length >= 30 ? ogDesc.slice(0, 2000) : parsedBody.description,
        posterUrl: normalizeHttpUrl(ogImg) || undefined,
        channelOrStudio: channelCfg.canonical,
        sourceUrl: targetUrl,
      };
    } catch {
      // best-effort official site check
    }
  }
  return {};
}

export async function recoverDramaMetadata(input: {
  contentId: string;
  title: string;
  type: 'drama' | 'movie' | 'ost';
  channelOrStudio?: string;
  releaseYear?: number;
  current: {
    description?: string;
    cast?: CastMember[];
    director?: string;
    producer?: string;
    genres?: string[];
    channelOrStudio?: string;
    releaseDate?: string;
    releaseDateConfirmed?: boolean;
    posterUrl?: string;
    backdropUrl?: string;
    broadcastSchedule?: string;
    releaseStatus?: string;
    metadataSources?: Record<string, string>;
  };
  playlistDescription?: string;
  videoDescriptions?: string[];
}): Promise<{
  contentId: string;
  title: string;
  ok: boolean;
  error?: string;
  proposed: {
    description?: string;
    cast?: CastMember[];
    director?: string;
    producer?: string;
    genres?: string[];
    channelOrStudio?: string;
    releaseDate?: string;
    releaseYear?: number;
    posterUrl?: string;
    backdropUrl?: string;
    broadcastSchedule?: string;
    releaseStatus?: 'on_air' | 'finished' | 'upcoming';
  };
  fieldSources: Record<string, string>;
  uncertainFields: string[];
  sourceSummary: string[];
}> {
  const fieldSources: Record<string, string> = { ...(input.current.metadataSources || {}) };
  const sourceSummary: string[] = [];
  const proposed: {
    description?: string;
    cast?: CastMember[];
    director?: string;
    producer?: string;
    genres?: string[];
    channelOrStudio?: string;
    releaseDate?: string;
    releaseYear?: number;
    posterUrl?: string;
    backdropUrl?: string;
    broadcastSchedule?: string;
    releaseStatus?: 'on_air' | 'finished' | 'upcoming';
  } = {};

  // Helper: fill missing or weak fields in strict priority order without clobbering higher-priority data
  const applyLayer = (
    sourceLabel: string,
    layer: {
      description?: string;
      cast?: CastMember[];
      director?: string;
      producer?: string;
      genres?: string[];
      channelOrStudio?: string;
      releaseDate?: string;
      releaseYear?: number;
      posterUrl?: string;
      backdropUrl?: string;
      broadcastSchedule?: string;
      releaseStatus?: 'on_air' | 'finished' | 'upcoming';
    }
  ) => {
    let usedThisLayer = false;

    if (
      !proposed.description &&
      (!input.current.description || input.current.description.trim().length < 25) &&
      layer.description &&
      layer.description.trim().length >= 25
    ) {
      proposed.description = layer.description.trim().slice(0, 2500);
      fieldSources.description = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.director && !input.current.director && layer.director) {
      proposed.director = layer.director.slice(0, 250);
      fieldSources.director = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.producer && !input.current.producer && layer.producer) {
      proposed.producer = layer.producer.slice(0, 250);
      fieldSources.producer = sourceLabel;
      usedThisLayer = true;
    }

    if (
      (!proposed.genres || proposed.genres.length === 0) &&
      (!input.current.genres || input.current.genres.length === 0 || (input.current.genres.length === 1 && input.current.genres[0] === 'Drama')) &&
      layer.genres &&
      layer.genres.length > 0
    ) {
      proposed.genres = layer.genres.slice(0, 10);
      fieldSources.genres = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.channelOrStudio && !input.current.channelOrStudio && layer.channelOrStudio) {
      proposed.channelOrStudio = layer.channelOrStudio.slice(0, 120);
      fieldSources.channelOrStudio = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.releaseDate && !input.current.releaseDateConfirmed && layer.releaseDate) {
      proposed.releaseDate = layer.releaseDate.slice(0, 20);
      const yr = layer.releaseYear || Number(layer.releaseDate.slice(0, 4));
      if (Number.isFinite(yr) && yr > 1950) proposed.releaseYear = yr;
      fieldSources.releaseDate = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.posterUrl && !input.current.posterUrl && layer.posterUrl) {
      proposed.posterUrl = layer.posterUrl;
      fieldSources.posterUrl = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.backdropUrl && !input.current.backdropUrl && layer.backdropUrl) {
      proposed.backdropUrl = layer.backdropUrl;
      fieldSources.backdropUrl = sourceLabel;
      usedThisLayer = true;
    }

    if (
      !proposed.broadcastSchedule &&
      !input.current.broadcastSchedule &&
      layer.broadcastSchedule
    ) {
      proposed.broadcastSchedule = layer.broadcastSchedule.slice(0, 120);
      fieldSources.broadcastSchedule = sourceLabel;
      usedThisLayer = true;
    }

    if (!proposed.releaseStatus && layer.releaseStatus) {
      proposed.releaseStatus = layer.releaseStatus;
      fieldSources.releaseStatus = sourceLabel;
      usedThisLayer = true;
    }

    // Cast merging: add verified cast names & enrich portraits cleanly without deleting existing cast
    if (layer.cast && layer.cast.length > 0) {
      const baseCast = [...(proposed.cast || input.current.cast || [])];
      const byName = new Map(baseCast.map((c) => [c.name.toLowerCase().trim(), { ...c }]));
      let castChanged = false;
      for (const incoming of layer.cast) {
        const key = incoming.name.toLowerCase().trim();
        const existing = byName.get(key);
        if (existing) {
          if (!existing.imageUrl && incoming.imageUrl) {
            existing.imageUrl = incoming.imageUrl;
            byName.set(key, existing);
            castChanged = true;
          }
          if (!existing.role && incoming.role) {
            existing.role = incoming.role;
            byName.set(key, existing);
            castChanged = true;
          }
        } else if (byName.size < 24) {
          byName.set(key, { ...incoming });
          castChanged = true;
        }
      }
      if (castChanged) {
        proposed.cast = Array.from(byName.values());
        if (!fieldSources.cast) fieldSources.cast = sourceLabel;
        usedThisLayer = true;
      }
    }

    if (usedThisLayer && !sourceSummary.includes(sourceLabel)) {
      sourceSummary.push(sourceLabel);
    }
  };

  // Priority 1: Official YouTube video descriptions
  for (const vidDesc of (input.videoDescriptions || []).slice(0, 4)) {
    if (!vidDesc || vidDesc.trim().length < 20) continue;
    const parsed = extractMetadataFromYouTubeDescription(vidDesc, input.title, input.channelOrStudio);
    applyLayer('YouTube Video Description', parsed);
  }

  // Priority 2: Official YouTube playlist description
  if (input.playlistDescription && input.playlistDescription.trim().length >= 20) {
    const parsedPl = extractMetadataFromYouTubeDescription(
      input.playlistDescription,
      input.title,
      input.channelOrStudio
    );
    applyLayer('YouTube Playlist Description', parsedPl);
  }

  // Priority 3: Official TV Channel Website (if title/channel still missing key fields)
  const needsCoreDetails =
    (!proposed.description && (!input.current.description || input.current.description.length < 25)) ||
    (!proposed.posterUrl && !input.current.posterUrl);
  if (needsCoreDetails) {
    const officialSite = await fetchOfficialChannelWebsiteMeta(
      input.title,
      proposed.channelOrStudio || input.channelOrStudio
    );
    if (officialSite.description || officialSite.posterUrl) {
      applyLayer('Official TV Channel Website', officialSite);
    }
  }

  // Priority 4 & 5: Verified Secondary Sources (Wikipedia + Wikidata + TVMaze + TMDB) for cast portraits, credits & dates
  const stillMissingSomething =
    !proposed.description && (!input.current.description || input.current.description.length < 25) ||
    !proposed.director && !input.current.director ||
    !proposed.producer && !input.current.producer ||
    !proposed.releaseDate && !input.current.releaseDateConfirmed ||
    ((proposed.cast || input.current.cast || []).length === 0) ||
    ((proposed.cast || input.current.cast || []).some((c) => !c.imageUrl));

  if (stillMissingSomething && input.type !== 'ost') {
    const metaLookup = await lookupVerifiedDramaMetadata(
      input.title,
      input.type === 'movie' ? 'movie' : 'tv',
      {
        year: input.releaseYear,
        channel: proposed.channelOrStudio || input.channelOrStudio,
      }
    );
    const best = metaLookup.results[0];
    if (best) {
      applyLayer(best.sourcesUsed.join(' + ') || 'Verified Reference Database', {
        description: best.description,
        cast: best.cast,
        director: best.director,
        producer: best.producer,
        genres: best.genres,
        channelOrStudio: best.channelOrStudio,
        releaseDate: best.releaseDate,
        posterUrl: best.posterUrl,
        backdropUrl: best.backdropUrl,
        broadcastSchedule: best.broadcastSchedule,
        releaseStatus: best.airStatus,
      });
    } else if (
      (proposed.cast && proposed.cast.some((c) => !c.imageUrl)) ||
      (!proposed.cast && input.current.cast && input.current.cast.some((c) => !c.imageUrl))
    ) {
      // Even if drama article isn't on Wikipedia, resolve verified Wikipedia/Wikidata portraits for cast extracted from YouTube descriptions!
      const curCast = proposed.cast || input.current.cast || [];
      const enrichedCast = await resolveWikipediaAndWikidataActorImages(
        curCast.map((c) => ({ name: c.name, role: c.role }))
      );
      if (enrichedCast.some((c, idx) => Boolean(c.imageUrl) && !curCast[idx]?.imageUrl)) {
        applyLayer('Wikipedia + Wikidata Actor Portraits', { cast: enrichedCast });
      }
    }
  }

  const finalDesc = proposed.description ?? input.current.description ?? '';
  const finalCast = proposed.cast ?? input.current.cast ?? [];
  const finalDirector = proposed.director ?? input.current.director ?? '';
  const finalProducer = proposed.producer ?? input.current.producer ?? '';
  const finalDate = proposed.releaseDate ?? input.current.releaseDate ?? '';

  const uncertainFields: string[] = [];
  if (!finalDesc || finalDesc.length < 25) uncertainFields.push('description');
  if (finalCast.length === 0) uncertainFields.push('cast');
  else if (finalCast.every((c) => !c.imageUrl)) uncertainFields.push('cast_photos');
  if (!finalDirector) uncertainFields.push('director');
  if (!finalProducer) uncertainFields.push('producer');
  if (!finalDate && !input.current.releaseDateConfirmed) uncertainFields.push('releaseDate');

  return {
    contentId: input.contentId,
    title: input.title,
    ok: Object.keys(proposed).length > 0 || sourceSummary.length > 0,
    proposed,
    fieldSources,
    uncertainFields,
    sourceSummary,
  };
}

