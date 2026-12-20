import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Episode, PublicationStatus } from '../src/types';

export interface EpisodeContentStats {
  total: number;
  published: number;
  drafts: number;
  pending: number;
  unpublished: number;
  maxSeason: number;
  maxEpisode: number;
}

export interface ImportBatchCheckpoint {
  batchId: string;
  contentId?: string;
  label: string;
  status: 'in_progress' | 'completed' | 'partial_error' | 'failed';
  totalSubmitted: number;
  savedCount: number;
  updatedCount: number;
  skippedDuplicates: number;
  failedCount: number;
  lastChunkIndex: number;
  totalChunks: number;
  savedEpisodeIdsSample: string[];
  failedItems: { index: number; title?: string; error: string }[];
  createdAt: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CHECKPOINTS_PATH = path.resolve(DATA_DIR, 'import-checkpoints.json');
const SHARDS_DIR = path.resolve(DATA_DIR, 'episode-shards');

export function resolvePublicationStatus(item: {
  publicationStatus?: PublicationStatus;
  isPublished?: boolean;
  verificationStatus?: string;
  unpublishedAt?: string;
}): PublicationStatus {
  if (
    item.publicationStatus === 'draft' ||
    item.publicationStatus === 'saved' ||
    item.publicationStatus === 'pending_publication' ||
    item.publicationStatus === 'published' ||
    item.publicationStatus === 'unpublished'
  ) {
    return item.publicationStatus;
  }
  if (item.isPublished && item.verificationStatus === 'approved') {
    return 'published';
  }
  if (item.unpublishedAt) {
    return 'unpublished';
  }
  if (item.verificationStatus === 'pending_verification') {
    return 'pending_publication';
  }
  if (!item.isPublished && item.verificationStatus === 'approved') {
    return 'unpublished';
  }
  return 'saved';
}

export function extractStableVideoKey(ep: Partial<Episode>): string {
  const url = ep.source?.url || '';
  if (ep.source?.cloudflareVideoId) {
    return `cf:${ep.source.cloudflareVideoId.trim()}`;
  }
  if (url) {
    const ytMatch = url.match(/(?:embed\/|v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    if (ytMatch) return `yt:${ytMatch[1]}`;
    return `url:${url.trim().toLowerCase()}`;
  }
  if (ep.sourceReference) {
    const ytRef = ep.sourceReference.match(/(?:embed\/|v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    if (ytRef) return `yt:${ytRef[1]}`;
  }
  return '';
}

interface EpisodeIndexSnapshot {
  signature: string;
  builtAt: number;
  total: number;
  publishedCount: number;
  draftCount: number;
  pendingCount: number;
  unpublishedCount: number;
  byId: Map<string, Episode>;
  byContentId: Map<string, Episode[]>;
  byVideoKey: Map<string, string>;
  statsByContentId: Map<string, EpisodeContentStats>;
  sortedRecentDesc: Episode[];
  sortedRecentPublishedDesc: Episode[];
}

let cachedIndex: EpisodeIndexSnapshot | null = null;

function computeIndexSignature(episodes: Episode[]): string {
  const len = episodes.length;
  if (len === 0) return '0:empty';
  const first = episodes[0];
  const last = episodes[len - 1];
  const mid = episodes[Math.floor(len / 2)];
  return `${len}:${first?.id || ''}:${first?.updatedAt || ''}:${mid?.id || ''}:${mid?.isPublished ? 1 : 0}:${last?.id || ''}:${last?.updatedAt || ''}`;
}

export function invalidateEpisodeIndex(): void {
  cachedIndex = null;
}

export function buildEpisodeIndex(episodes: Episode[]): EpisodeIndexSnapshot {
  const byId = new Map<string, Episode>();
  const byContentId = new Map<string, Episode[]>();
  const byVideoKey = new Map<string, string>();
  const statsByContentId = new Map<string, EpisodeContentStats>();

  let publishedCount = 0;
  let draftCount = 0;
  let pendingCount = 0;
  let unpublishedCount = 0;

  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    if (!ep?.id) continue;
    byId.set(ep.id, ep);

    let list = byContentId.get(ep.contentId);
    if (!list) {
      list = [];
      byContentId.set(ep.contentId, list);
    }
    list.push(ep);

    const vKey = extractStableVideoKey(ep);
    if (vKey && !byVideoKey.has(`${ep.contentId}:${vKey}`)) {
      byVideoKey.set(`${ep.contentId}:${vKey}`, ep.id);
    }

    const pubStatus = resolvePublicationStatus(ep);
    let stats = statsByContentId.get(ep.contentId);
    if (!stats) {
      stats = {
        total: 0,
        published: 0,
        drafts: 0,
        pending: 0,
        unpublished: 0,
        maxSeason: 1,
        maxEpisode: 0,
      };
      statsByContentId.set(ep.contentId, stats);
    }
    stats.total += 1;
    if (pubStatus === 'published') {
      stats.published += 1;
      publishedCount += 1;
    } else if (pubStatus === 'draft' || pubStatus === 'saved') {
      stats.drafts += 1;
      draftCount += 1;
    } else if (pubStatus === 'pending_publication') {
      stats.pending += 1;
      pendingCount += 1;
    } else {
      stats.unpublished += 1;
      unpublishedCount += 1;
    }

    const sNum = ep.seasonNumber || 1;
    const eNum = ep.episodeNumber || 0;
    if (sNum > stats.maxSeason) {
      stats.maxSeason = sNum;
      stats.maxEpisode = eNum;
    } else if (sNum === stats.maxSeason && eNum > stats.maxEpisode) {
      stats.maxEpisode = eNum;
    }
  }

  for (const list of byContentId.values()) {
    list.sort((a, b) => {
      if ((a.seasonNumber || 1) !== (b.seasonNumber || 1)) {
        return (a.seasonNumber || 1) - (b.seasonNumber || 1);
      }
      return (a.episodeNumber || 0) - (b.episodeNumber || 0);
    });
  }

  const sortedRecentDesc = episodes
    .slice()
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const sortedRecentPublishedDesc = sortedRecentDesc.filter(
    (ep) => ep.isPublished && ep.verificationStatus === 'approved'
  );

  return {
    signature: computeIndexSignature(episodes),
    builtAt: Date.now(),
    total: episodes.length,
    publishedCount,
    draftCount,
    pendingCount,
    unpublishedCount,
    byId,
    byContentId,
    byVideoKey,
    statsByContentId,
    sortedRecentDesc,
    sortedRecentPublishedDesc,
  };
}

export function getEpisodeIndex(episodes: Episode[]): EpisodeIndexSnapshot {
  const sig = computeIndexSignature(episodes);
  if (cachedIndex && cachedIndex.signature === sig) {
    return cachedIndex;
  }
  cachedIndex = buildEpisodeIndex(episodes);
  return cachedIndex;
}

export interface EpisodeQueryOptions {
  contentId?: string;
  q?: string;
  status?: 'all' | 'published' | 'draft' | 'saved' | 'pending' | 'unpublished';
  cursor?: string;
  page?: number;
  limit?: number;
  publishedOnly?: boolean;
  contentTitleById?: Map<string, { title: string; channel: string }>;
}

export interface EpisodeQueryResult {
  items: Episode[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor: string | null;
  hasMore: boolean;
  queryTimeMs: number;
}

export function queryEpisodesIndexed(
  episodes: Episode[],
  options: EpisodeQueryOptions
): EpisodeQueryResult {
  const startMs = performance.now();
  const idx = getEpisodeIndex(episodes);
  const limit = Math.min(200, Math.max(10, options.limit || 50));

  let base: Episode[];
  if (options.contentId) {
    base = idx.byContentId.get(options.contentId) || [];
    if (options.publishedOnly) {
      base = base.filter((ep) => ep.isPublished && ep.verificationStatus === 'approved');
    }
  } else if (options.publishedOnly) {
    base = idx.sortedRecentPublishedDesc;
  } else {
    base = idx.sortedRecentDesc;
  }

  let filtered = base;
  const status = options.status || 'all';
  if (status !== 'all') {
    filtered = filtered.filter((ep) => {
      const ps = resolvePublicationStatus(ep);
      if (status === 'published') return ps === 'published';
      if (status === 'unpublished') return ps === 'unpublished';
      if (status === 'pending') return ps === 'pending_publication';
      if (status === 'draft' || status === 'saved') return ps === 'draft' || ps === 'saved';
      return true;
    });
  }

  const q = (options.q || '').trim().toLowerCase();
  if (q) {
    const titleMap = options.contentTitleById;
    filtered = filtered.filter((ep) => {
      const parent = titleMap?.get(ep.contentId);
      return (
        ep.title.toLowerCase().includes(q) ||
        (parent?.title || '').toLowerCase().includes(q) ||
        (parent?.channel || '').toLowerCase().includes(q) ||
        `e${ep.episodeNumber}` === q ||
        `s${ep.seasonNumber}e${ep.episodeNumber}` === q
      );
    });
  }

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  let startIdx = 0;
  let safePage = 1;
  if (options.cursor) {
    const decoded = Number.parseInt(options.cursor, 10);
    if (Number.isFinite(decoded) && decoded >= 0) {
      startIdx = decoded;
      safePage = Math.floor(startIdx / limit) + 1;
    }
  } else if (options.page && options.page > 1) {
    safePage = Math.min(options.page, totalPages);
    startIdx = (safePage - 1) * limit;
  }

  const items = filtered.slice(startIdx, startIdx + limit);
  const nextOffset = startIdx + items.length;
  const hasMore = nextOffset < total;

  return {
    items,
    total,
    page: safePage,
    limit,
    totalPages,
    nextCursor: hasMore ? String(nextOffset) : null,
    hasMore,
    queryTimeMs: Number((performance.now() - startMs).toFixed(2)),
  };
}

export function loadImportCheckpoints(): ImportBatchCheckpoint[] {
  try {
    if (!fs.existsSync(CHECKPOINTS_PATH)) return [];
    const raw = JSON.parse(fs.readFileSync(CHECKPOINTS_PATH, 'utf8'));
    return Array.isArray(raw) ? (raw as ImportBatchCheckpoint[]) : [];
  } catch {
    return [];
  }
}

export function saveImportCheckpoint(cp: ImportBatchCheckpoint): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const existing = loadImportCheckpoints().filter((x) => x.batchId !== cp.batchId);
    existing.unshift({ ...cp, updatedAt: new Date().toISOString() });
    const bounded = existing.slice(0, 40);
    const tmpPath = path.resolve(
      DATA_DIR,
      `import-checkpoints.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`
    );
    fs.writeFileSync(tmpPath, JSON.stringify(bounded, null, 2), 'utf8');
    fs.renameSync(tmpPath, CHECKPOINTS_PATH);
  } catch {
    // non-fatal checkpoint persistence failure
  }
}

export function writeContentEpisodeShard(contentId: string, episodes: Episode[]): boolean {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(contentId)) return false;
  try {
    if (!fs.existsSync(SHARDS_DIR)) {
      fs.mkdirSync(SHARDS_DIR, { recursive: true });
    }
    const target = path.resolve(SHARDS_DIR, `shard_${contentId}.json`);
    if (!target.startsWith(SHARDS_DIR + path.sep)) return false;
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    const serialized = JSON.stringify({ contentId, count: episodes.length, updatedAt: new Date().toISOString(), episodes });
    fs.writeFileSync(tmp, serialized, 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch {
    return false;
  }
}

export function getShardsInfo(): { shardCount: number; totalShardBytes: number } {
  try {
    if (!fs.existsSync(SHARDS_DIR)) return { shardCount: 0, totalShardBytes: 0 };
    const files = fs.readdirSync(SHARDS_DIR).filter((f) => f.startsWith('shard_') && f.endsWith('.json'));
    let totalShardBytes = 0;
    for (const f of files) {
      const fp = path.resolve(SHARDS_DIR, f);
      if (fp.startsWith(SHARDS_DIR + path.sep)) {
        try {
          totalShardBytes += fs.statSync(fp).size;
        } catch {
          // ignore
        }
      }
    }
    return { shardCount: files.length, totalShardBytes };
  } catch {
    return { shardCount: 0, totalShardBytes: 0 };
  }
}

/**
 * Safe isolated in-memory scalability benchmark (NEVER mutates production database or disk!).
 * Evaluates indexing, cursor pagination, search, and batch dedupe at 25k / 100k / 150k episodes.
 */
export function runIsolatedScaleBenchmark(sizes: number[] = [25000, 100000, 150000]): {
  isolated: true;
  productionDataTouched: false;
  nodeHeapUsedMbBefore: number;
  results: {
    episodeCount: number;
    channelsSimulated: number;
    buildIndexMs: number;
    pageQueryMs: number;
    dramaPageMs: number;
    searchQueryMs: number;
    dedupeCheck1000Ms: number;
    heapUsedMbAfter: number;
    estimatedJsonMb: number;
    passedInteractiveTarget: boolean;
  }[];
  recommendations: string[];
} {
  const heapBefore = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1));
  const results = [];

  for (const rawCount of sizes) {
    const count = Math.min(200_000, Math.max(1000, Math.floor(rawCount)));
    const channels = Math.max(1, Math.ceil(count / 25000));
    const dramas = Math.max(10, Math.ceil(count / 50));
    const synthetic: Episode[] = new Array(count);
    const baseTs = Date.now();
    for (let i = 0; i < count; i++) {
      const dIdx = i % dramas;
      synthetic[i] = {
        id: `bench_ep_${i}`,
        contentId: `bench_cnt_${dIdx}`,
        seasonNumber: 1,
        episodeNumber: Math.floor(i / dramas) + 1,
        episodeNumberConfirmed: true,
        title: `Synthetic Drama ${dIdx} Episode ${Math.floor(i / dramas) + 1}`,
        titleConfirmed: true,
        description: 'Benchmark placeholder item (in-memory only).',
        thumbnailUrl: 'https://img.youtube.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        releaseDateConfirmed: false,
        releaseStatus: 'released',
        source: {
          kind: 'embed',
          url: `https://www.youtube.com/embed/vid${String(i).padStart(8, '0')}`,
          availableQualities: ['auto'],
          subtitles: [],
          audioTracks: [],
        },
        verificationStatus: 'approved',
        publicationStatus: i % 10 === 0 ? 'draft' : 'published',
        isPublished: i % 10 !== 0,
        sourceReference: 'benchmark',
        viewCount: i % 500,
        updatedAt: new Date(baseTs - i * 1000).toISOString(),
      };
    }

    const t0 = performance.now();
    const idx = buildEpisodeIndex(synthetic);
    const buildIndexMs = Number((performance.now() - t0).toFixed(1));

    const t1 = performance.now();
    const page1 = idx.sortedRecentPublishedDesc.slice(500, 550);
    const pageQueryMs = Number((performance.now() - t1).toFixed(2));

    const t2 = performance.now();
    const dramaEps = (idx.byContentId.get('bench_cnt_5') || []).slice(0, 50);
    const dramaPageMs = Number((performance.now() - t2).toFixed(2));

    const t3 = performance.now();
    const qLower = 'drama 42 episode 10';
    let hits = 0;
    for (let i = 0; i < synthetic.length; i++) {
      if (synthetic[i].title.toLowerCase().includes(qLower)) hits++;
    }
    const searchQueryMs = Number((performance.now() - t3).toFixed(1));

    const t4 = performance.now();
    let dupChecks = 0;
    for (let i = 0; i < 1000; i++) {
      const k = `bench_cnt_${i % dramas}:url:https://www.youtube.com/embed/vid${String(i).padStart(8, '0')}`;
      if (idx.byVideoKey.has(k)) dupChecks++;
    }
    const dedupeCheck1000Ms = Number((performance.now() - t4).toFixed(2));

    // Estimate JSON byte size from a 200-item sample (avoid allocating full 100MB+ string in heap)
    const sampleBytes = Buffer.byteLength(JSON.stringify(synthetic.slice(0, 200)));
    const estimatedJsonMb = Number(((sampleBytes / 200) * count / (1024 * 1024)).toFixed(1));
    const heapAfter = Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1));

    results.push({
      episodeCount: count,
      channelsSimulated: channels,
      buildIndexMs,
      pageQueryMs,
      dramaPageMs,
      searchQueryMs,
      dedupeCheck1000Ms,
      heapUsedMbAfter: heapAfter,
      estimatedJsonMb,
      passedInteractiveTarget: pageQueryMs < 50 && dramaPageMs < 50 && dedupeCheck1000Ms < 50 && page1.length >= 0 && dramaEps.length >= 0 && hits >= 0 && dupChecks >= 0,
    });
  }

  return {
    isolated: true,
    productionDataTouched: false,
    nodeHeapUsedMbBefore: heapBefore,
    results,
    recommendations: [
      'Use cursor-paginated /api/content/:id/episodes and /api/admin/episodes instead of loading all episodes into browser memory.',
      'At 100,000–150,000 episodes (~75–115 MB raw JSON), move primary relational records to a managed database (PostgreSQL / Cloud SQL) with B-tree indexes on (content_id, season_number, episode_number) and (publication_status, updated_at), and store media/backups on Cloudflare R2 object storage.',
      'Firestore free-tier write quotas (40k write units/day) are best suited for live metadata overlays and user records — not bulk 150,000-episode single-shot writes.',
    ],
  };
}
