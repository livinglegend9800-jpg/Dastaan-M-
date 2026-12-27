import crypto from 'crypto';
import { cleanEnvSecret, validateSafeExternalUrl } from './security';
import {
  lookupVerifiedDramaMetadata,
  type MetadataLookupResponse,
} from './metadata';

function getConfiguredYouTubeApiKey(): string {
  return (
    cleanEnvSecret(process.env.YOUTUBE_API_KEY) ||
    cleanEnvSecret(process.env.YOUTUBE_DATA_API_KEY)
  );
}

export interface DiscoveredPlaylistItem {
  videoId: string;
  playlistPosition?: number;
  title: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string;
  watchUrl: string;
  embedUrl: string;
  directMediaUrl?: string;
  sourceKindHint?: 'embed' | 'hls' | 'mp4';
  parsedEpisodeNumber?: number;
  episodeNumberConfirmed: boolean;
  parsedSeasonNumber: number;
  durationSeconds?: number;
}

export interface FailedPlaylistPage {
  pageNumber: number;
  pageToken?: string;
  pageUrl?: string;
  statusCode?: number;
  error: string;
  retryable: boolean;
}

export type PlaylistContentCategory = 'drama' | 'movie' | 'ost' | 'promo';

export interface DiscoveredChannelPlaylist {
  playlistId: string;
  playlistUrl: string;
  title: string;
  channelTitle: string;
  playlistKind: PlaylistContentCategory;
  thumbnailUrl?: string;
  itemCount?: number;
}

export interface DiscoveredPlaylistResult {
  ok: boolean;
  sourceKind: 'youtube_playlist' | 'youtube_channel' | 'youtube_video' | 'm3u_playlist' | 'json_feed';
  playlistId?: string;
  channelId?: string;
  channelTitle: string;
  playlistTitle: string;
  playlistDescription?: string;
  playlistCategory?: PlaylistContentCategory;
  canonicalFeedUrl: string;
  items: DiscoveredPlaylistItem[];
  usedApi:
    | 'youtube_data_api_v3'
    | 'youtube_public_playlist'
    | 'official_atom_feed'
    | 'oembed'
    | 'm3u_parser'
    | 'json_feed';
  pagesFetched?: number;
  totalResultsReported?: number;
  remainingCount?: number;
  excludedCount?: number;
  isChannelDirectory?: boolean;
  dramaPlaylists?: DiscoveredChannelPlaylist[];
  moviePlaylists?: DiscoveredChannelPlaylist[];
  ostPlaylists?: DiscoveredChannelPlaylist[];
  promoPlaylists?: DiscoveredChannelPlaylist[];
  excludedPlaylistsCount?: number;
  failedPages?: FailedPlaylistPage[];
  truncated?: boolean;
  providerLimitation?: string;
  notice?: string;
  error?: string;
}

export interface PlaylistProgressSnapshot {
  sourceKind?: DiscoveredPlaylistResult['sourceKind'];
  usedApi?: DiscoveredPlaylistResult['usedApi'];
  playlistId?: string;
  channelId?: string;
  channelTitle?: string;
  playlistTitle?: string;
  playlistCategory?: PlaylistContentCategory;
  canonicalFeedUrl?: string;
  pagesFetched: number;
  retrievedCount: number;
  totalResultsReported?: number;
  remainingCount?: number;
  excludedCount?: number;
  items: DiscoveredPlaylistItem[];
  failedPages: FailedPlaylistPage[];
  truncated: boolean;
  providerLimitation?: string;
  notice?: string;
}

export interface PlaylistFetchJobState {
  jobId: string;
  url: string;
  status: 'fetching' | 'completed' | 'partial_error' | 'failed';
  sourceKind: DiscoveredPlaylistResult['sourceKind'];
  usedApi: DiscoveredPlaylistResult['usedApi'];
  playlistId?: string;
  channelId?: string;
  channelTitle: string;
  playlistTitle: string;
  playlistCategory?: PlaylistContentCategory;
  canonicalFeedUrl: string;
  pagesFetched: number;
  retrievedCount: number;
  totalResultsReported?: number;
  remainingCount?: number;
  excludedCount?: number;
  isChannelDirectory?: boolean;
  dramaPlaylists?: DiscoveredChannelPlaylist[];
  moviePlaylists?: DiscoveredChannelPlaylist[];
  ostPlaylists?: DiscoveredChannelPlaylist[];
  promoPlaylists?: DiscoveredChannelPlaylist[];
  excludedPlaylistsCount?: number;
  items: DiscoveredPlaylistItem[];
  failedPages: FailedPlaylistPage[];
  truncated: boolean;
  providerLimitation?: string;
  notice?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export function cleanYouTubeThumbnailUrl(rawUrl: string | undefined, videoId?: string): string {
  const trimmed = (rawUrl || '').trim();
  if (trimmed) {
    try {
      const normalized = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
      const u = new URL(normalized);
      if (u.hostname.includes('ytimg.com')) {
        const m = u.pathname.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{8,15})\//);
        const vid = m?.[1] || videoId;
        if (vid) {
          // Strip cropped Shorts ?sqp= query params; prefer crisp maxres/hq base
          if (u.pathname.includes('maxresdefault')) {
            return `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
          }
          if (u.pathname.includes('sddefault')) {
            return `https://i.ytimg.com/vi/${vid}/sddefault.jpg`;
          }
          return `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        }
      }
      return normalized;
    } catch {
      // fall through
    }
  }
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}

export function parseIso8601DurationSeconds(iso?: string): number | undefined {
  if (!iso || typeof iso !== 'string') return undefined;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return undefined;
  const hours = Number(m[1] || 0);
  const mins = Number(m[2] || 0);
  const secs = Number(m[3] || 0);
  const total = hours * 3600 + mins * 60 + secs;
  return total > 0 ? total : undefined;
}

export function parseClockDurationSeconds(text?: string): number | undefined {
  if (!text || typeof text !== 'string') return undefined;
  const clean = text.trim();
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return undefined;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return undefined;
}

export function classifyYouTubePlaylistTitle(title: string): {
  category: PlaylistContentCategory | 'exclude';
  reason?: string;
} {
  const clean = (title || '').trim();
  if (!clean) return { category: 'exclude', reason: 'Empty playlist title' };

  // Strictly exclude Shorts playlists & vertical micro-clip playlists across ALL categories
  if (
    /\bshorts?\b/i.test(clean) ||
    /#\s*(?:shorts?|ytshorts?|youtubeshorts)\b/i.test(clean) ||
    /\b(?:yt\s*shorts?|reels?|short\s+clips?|status\s+videos?|whatsapp\s+status)\b/i.test(clean)
  ) {
    return { category: 'exclude', reason: 'YouTube Shorts / vertical clips playlist' };
  }

  // Strictly exclude Cooking / Recipe / Kitchen / Geo Turk food playlists
  if (
    /\b(?:recipes?|cooking|kitchen|chef|foodie|food\s+fusion|geo\s+turk|baba\s+food|ijaz\s+ansari|hum\s+masala|masala\s+tv|dastarkhwan|biryani|karahi|kabab|halwa|ramzan\s+recipes?|iftar\s+recipes?|baking)\b/i.test(
      clean
    )
  ) {
    return { category: 'exclude', reason: 'Cooking / Recipe / Kitchen non-drama playlist' };
  }

  // Strictly exclude channel branding/ideology/news/talk/game/morning/religious transmission shows & awards
  if (
    /\b(?:ideology|philosophy|anthems?|news\b|bulletins?|headlines?|talk\s+shows?|morning\s+shows?|game\s+shows?|comedy\s+shows?|hasna\s+mana\s+hai|jeeto\s+pakistan|sahulat\s+bazaar|good\s+morning|ramzan|ramazan|ramadan|mehfil[\s-]*e[\s-]*ram[a]?zan|shan[\s-]*e[\s-]*ram[a]?zan|shan[\s-]*e[\s-]*(?:sehr|sehri|iftar|iftaar)|shab[\s-]*e[\s-]*(?:meraj|mairaj|tauba)|sehri|iftari|iftar|loose\s+talk|sandeep\s+da\s+scene|muharram|majlis|noha\b|naat\b|hamd\b|qawwali|tilawat|qirat|bayan\b|istikhara|ya\s+rabana|pakistan\s+idol|celebrity\s+gossip|audience\s+favorites?|awards?|channel\s+id|station\s+id|promo\s+schedule|documentaries|documentary)\b/i.test(
      clean
    )
  ) {
    return {
      category: 'exclude',
      reason: 'News / Talk / Game / Religious / Ramadan / Non-drama playlist',
    };
  }

  // Strictly exclude non-series compilations, episode scenes playlists, BTS, best scenes/moments, recaps, interviews, bloopers, memes
  if (
    /\b(?:rewind\s+button|pasandeeda\s+scenes?|favou?rite\s+scenes?|scene\s+stealers|exceptional\s+scenes?|love\s+scenes?|romantic\s+scenes?|comedy\s+scenes?|best\s+comedy\s+scene|(?:episode|episdoe|epi|ep)\s*\d+[\s\w-]*scenes?|six\s+scenes?|best\s+(?:scenes?|moments?|dialogues?|of\s+)|top\s+moments?|unseen\s+moments?|memorable\s+scenes?|funny\s+scenes?|emotional\s+scenes?|highlights?|recaps?\b|compilations?|clips?\b|bts\b|behind\s+the\s+scenes|making\s+of|interviews?|red\s+carpet\s+events?|podcasts?|deleted\s+scenes?|bloopers?|memes?|reviews?|reactions?|fashion|makeup|vlog|comedy\s+kings|comedy\s+adda|knock\s+knock\s+show|got\s+talent)\b/i.test(
      clean
    ) ||
    /(?:['’]s\s+journey|\(journey\))\b/i.test(clean) ||
    /^(?:promotions?|recap|buzz|best\s+scenes?|best\s+moments?|eid\s+show|eid\s+special(?:\s+\d{4})?|feedback|what['’]?s\s+new)$/i.test(clean)
  ) {
    return { category: 'exclude', reason: 'Scene clips / Best Moments / Recap / BTS / Compilation / non-drama playlist' };
  }

  const hasExplicitCompleteSeriesMarker = /\b(?:full\s+episodes?|all\s+episodes?|complete\s+drama|drama\s+serial|full\s+movie|full\s+film|telefilm)\b/i.test(
    clean
  );

  // Identify OST Playlists (Pakistani drama original soundtracks & title songs)
  if (
    !hasExplicitCompleteSeriesMarker &&
    /\b(?:osts?|o\.s\.t\.?|original\s+soundtracks?|title\s+songs?|title\s+tracks?|soundtracks?|drama\s+songs?|ost\s+collection|ost\s+jukebox|lyrical\s+ost)\b/i.test(
      clean
    )
  ) {
    return { category: 'ost' };
  }

  // Identify Upcoming Drama Promo / Teaser Playlists
  if (
    !hasExplicitCompleteSeriesMarker &&
    /\b(?:upcoming\s+(?:dramas?|serials?|shows?|promos?|teasers?)|promos?\b|teasers?\b|first\s+look|coming\s+soon)\b/i.test(
      clean
    )
  ) {
    return { category: 'promo' };
  }

  // Exclude miscellaneous music/trailers unless clearly OST or Promo
  if (
    !hasExplicitCompleteSeriesMarker &&
    /\b(?:trailers?|audio\s+songs?|music\s+videos?|songs?\b|jukebox)\b/i.test(clean)
  ) {
    return { category: 'exclude', reason: 'Non-drama music / miscellaneous trailer playlist' };
  }

  // Identify complete Movie / Telefilm playlists
  if (
    /\b(?:movies?|telefilms?|tele\s*films?|feature\s+films?|full\s+films?|pakistani\s+films?|lollywood|eid\s+(?:special\s+)?(?:movie|telefilm|film)|cinema\s+films?)\b/i.test(
      clean
    )
  ) {
    return { category: 'movie' };
  }

  return { category: 'drama' };
}

export function isShortOrNonEpisodeVideo(meta: {
  title?: string;
  description?: string;
  channelTitle?: string;
  url?: string;
  durationSeconds?: number;
  playlistMode?: PlaylistContentCategory;
  isShortHint?: boolean;
}): boolean {
  if (meta.isShortHint) return true;
  const url = (meta.url || '').toLowerCase();
  if (url.includes('/shorts/')) return true;

  const title = (meta.title || '').normalize('NFKD').trim();
  const desc = (meta.description || '').normalize('NFKD').slice(0, 350);
  const channel = (meta.channelTitle || '').normalize('NFKD').trim();
  const combined = `${title} ${desc} ${channel}`;

  // Strong Shorts markers (always excluded regardless of drama/movie/ost/promo)
  if (
    /#\s*(?:shorts?|sorts|ytshorts?|youtubeshorts?|shortsfeed)\b/i.test(combined) ||
    /\byoutube\s+shorts?\b/i.test(title) ||
    /\bshorts?\s*(?:clip|video|reel|status)\b/i.test(title) ||
    /\[\s*shorts?\s*\]|\(\s*shorts?\s*\)|\|\s*shorts?\s*$/i.test(title) ||
    /\bwhatsapp\s+status\b/i.test(title)
  ) {
    return true;
  }

  // Strictly exclude Cooking / Recipes / Kitchen / Geo Turk / News / Channel Ideology / Talk & Game shows across ALL modes
  if (
    /\b(?:recipes?|cooking|kitchen|chef|food\s+fusion|geo\s+turk|baba\s+food|ijaz\s+ansari|hum\s+masala|masala\s+tv|dastarkhwan)\b/i.test(
      `${title} ${channel}`
    ) ||
    /\b(?:best\s+(?:scenes?|moments?|dialogues?|comedy\s+scenes?)|top\s+moments?|unseen\s+moments?|memorable\s+scenes?|viral\s+scene|red\s+carpet\s+event|celebrity\s+gossip|audience\s+favorites?)\b/i.test(
      title
    ) ||
    /\b(?:ideology|philosophy|anthems?|news\s+bulletin|breaking\s+news|headlines?|hasna\s+mana\s+hai|jeeto\s+pakistan|sahulat\s+bazaar|good\s+morning\s+pakistan|morning\s+show|game\s+show|comedy\s+show|talk\s+show|ramzan\s+transmission|mehfil[\s-]*e[\s-]*ram[a]?zan|shan[\s-]*e[\s-]*(?:sehr|sehri|iftar|iftaar)|shab[\s-]*e[\s-]*(?:meraj|mairaj|tauba)|pakistan\s+idol)\b/i.test(
      title
    )
  ) {
    return true;
  }

  const mode = meta.playlistMode || 'drama';

  if (mode === 'promo') {
    // Promos are genuine TV promo/teaser videos (landscape 12s-600s), excluding Shorts & non-promo vlogs/BTS
    if (typeof meta.durationSeconds === 'number' && meta.durationSeconds > 0) {
      if (meta.durationSeconds < 12 || meta.durationSeconds > 600) {
        return true;
      }
    }
    if (
      /\b(?:behind\s+the\s+scenes|bts\b|making\s+of|interview|podcast|review|reaction|bloopers?|memes?|ost\b|audio\s+song|shorts?\b|awards?\b)\b/i.test(
        title
      )
    ) {
      return true;
    }
    return false;
  }

  // Duration-based Shorts & clip filtering for dramas, movies, and OSTs
  if (typeof meta.durationSeconds === 'number' && meta.durationSeconds > 0) {
    if (meta.durationSeconds <= 75) {
      return true;
    }
    if (mode === 'movie' && meta.durationSeconds < 1500) {
      return true;
    }
    if (mode === 'ost' && meta.durationSeconds > 1200) {
      return true;
    }
  }

  if (mode === 'ost') {
    if (
      /\b(?:behind\s+the\s+scenes|bts\b|making\s+of|interview|podcast|promo\b|teaser\b|trailer\b|episode\s+\d+|ep\.?\s*\d+|short\s+clip|shorts?\b)\b/i.test(
        title
      ) &&
      !/\b(?:ost\b|o\.s\.t\.?|title\s+song|title\s+track|soundtrack)\b/i.test(title)
    ) {
      return true;
    }
    return false;
  }

  if (mode === 'movie') {
    const isFullMovieTitle = /\b(?:full\s+movie|full\s+film|telefilm|complete\s+movie)\b/i.test(title);
    if (
      !isFullMovieTitle &&
      /\b(?:trailer|teaser|promo|first\s+look|ost\b|audio\s+song|full\s+song|lyrical|behind\s+the\s+scenes|bts\b|making\s+of|interview|best\s+scene|dialogue\s+promo|short\s+clip)\b/i.test(
        title
      )
    ) {
      return true;
    }
  } else {
    // STRICT: Always exclude promos, teasers, recaps, redcaps, flashbacks, highlights, summaries, best moments/scenes, BTS, reactions, and interviews
    // Normalize Unicode styled bold/italic letters (e.g. "𝐁𝐞𝐬𝐭 𝐒𝐜𝐞𝐧𝐞") so bypasses never slip through.
    const normalizedMarkerTitle = title.normalize('NFKD');
    const hardNonEpisodeMarker =
      /\b(?:upcoming\s+episode|next\s+episode|episode\s+promo|ep\.?\s*promo|promo\b|promotions?\b|coming\s+soon|starting\s+from\s+(?:tonight|tomorrow|this|\d)|daily\s+at\s+\d{1,2}[:.]\d{2}|(?:tonight|tomorrow|every\s+(?:mon|tue|wed|thu|fri|sat|sun)\w*)\s+at\s+\d{1,2}[:.]\d{2}|teaser\b|trailer\b|first\s+look|ost\b|title\s+song|soundtrack|behind\s+the\s+scenes|bts\b|making\s+of|interviews?|(?:best|comedy|horror|romantic|emotional|sad|funny|heartbreak|dramatic|viral|deleted|unseen|memorable|action|final|last|top)\s+(?:\w+\s+)?(?:scenes?|moments?|clips?)|reactions?|highlights?|recaps?|redcap\b|flashbacks?|episode\s+summary|summary\b|short\s+clip|shorts?\b|dialogue\s+promo|special\s+clip|sneak\s+peek)\b/i.test(
        normalizedMarkerTitle
      );
    if (hardNonEpisodeMarker) {
      return true;
    }

    // Duration signal: genuine Pakistani drama episodes are ~25–50 minutes (allow generous 180s+ floor for hard reject,
    // and let classifyEpisodeConfidence flag 3–18 min ambiguous videos for review rather than blind auto-insertion).
    if (typeof meta.durationSeconds === 'number' && meta.durationSeconds > 0 && meta.durationSeconds < 180) {
      return true;
    }

    // Also exclude religious/transmission single videos masquerading as episodes
    if (
      /\b(?:ramzan\s+transmission|ramazan\s+transmission|ramadan\s+transmission|naat\b|hamd\b|tilawat|qirat|majlis|noha\b)\b/i.test(
        title
      )
    ) {
      return true;
    }
  }

  return false;
}

export function classifyEpisodeConfidence(meta: {
  title?: string;
  durationSeconds?: number;
  playlistMode?: PlaylistContentCategory;
}): 'episode' | 'review_required' | 'exclude' {
  if (isShortOrNonEpisodeVideo(meta)) return 'exclude';
  const mode = meta.playlistMode || 'drama';
  if (mode === 'drama' && typeof meta.durationSeconds === 'number' && meta.durationSeconds > 0) {
    // Pakistani drama episodes are typically ~25-50 min; 3-18 min items are likely extended recaps/clips/mini-summaries
    if (meta.durationSeconds < 1080) {
      return 'review_required';
    }
  }
  return 'episode';
}

export function normalizeUnicodeFancyText(input: string): string {
  // Normalize mathematical bold/italic/serif Unicode letters often used in HUM TV/ARY YouTube titles
  return (input || '')
    .normalize('NFKC')
    .replace(/[\u{1D400}-\u{1D7FF}]/gu, (ch) => {
      const cp = ch.codePointAt(0) || 0;
      const ranges: [number, number, number][] = [
        [0x1d400, 0x1d419, 65],
        [0x1d41a, 0x1d433, 97],
        [0x1d434, 0x1d44d, 65],
        [0x1d44e, 0x1d467, 97],
        [0x1d468, 0x1d481, 65],
        [0x1d482, 0x1d49b, 97],
        [0x1d5d4, 0x1d5ed, 65],
        [0x1d5ee, 0x1d607, 97],
        [0x1d608, 0x1d621, 65],
        [0x1d622, 0x1d63b, 97],
        [0x1d670, 0x1d689, 65],
        [0x1d68a, 0x1d6a3, 97],
        [0x1d7ce, 0x1d7d7, 48],
        [0x1d7ec, 0x1d7f5, 48],
      ];
      for (const [start, end, base] of ranges) {
        if (cp >= start && cp <= end) {
          return String.fromCharCode(base + (cp - start));
        }
      }
      return ch;
    })
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractOstTrackMetadata(
  rawTitle: string,
  rawDescription?: string
): {
  cleanTitle: string;
  dramaTitle?: string;
  singer?: string;
} {
  const title = normalizeUnicodeFancyText(rawTitle);
  const desc = normalizeUnicodeFancyText((rawDescription || '').slice(0, 1500));

  // 1. Extract explicit singer ONLY from authoritative label patterns or dedicated OST middle pipe
  let singer: string | undefined;
  const labelPatterns = [
    /\[\s*(?:singer|sung\s*by|vocals?|voice)\s*[:\-–]\s*([^\[\]\n|]{2,70}?)\s*\]/i,
    /\(\s*(?:singer|sung\s*by|vocals?|voice)\s*[:\-–]\s*([^\(\)\n|]{2,70}?)\s*\)/i,
    /\b(?:singer|sung\s*by|vocals?|ost\s+by)\s*[:\-–]\s*([^\n|•]{2,70}?)(?:\s*(?:\||$|•|\n|\[|\())/i,
  ];
  for (const pat of labelPatterns) {
    const m = title.match(pat) || desc.match(pat);
    if (m?.[1]) {
      const candidate = m[1]
        .replace(/\b(?:har\s+pal\s+geo|ary\s+digital|hum\s+tv|green\s+entertainment)\b.*$/i, '')
        .trim();
      if (candidate.length >= 2 && candidate.length <= 70) {
        singer = candidate;
        break;
      }
    }
  }

  // Dedicated channel pattern: "<Drama> | Full OST | <Singer> | ..."
  if (!singer) {
    const pipeParts = title
      .split(/\s*\|\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const ostIdx = pipeParts.findIndex((p) => /\b(?:full\s+)?(?:ost|o\.s\.t\.|title\s+song|title\s+track|soundtrack)\b/i.test(p));
    if (ostIdx !== -1 && ostIdx + 1 < pipeParts.length) {
      const nextSeg = pipeParts[ostIdx + 1];
      const looksLikeNonSinger =
        /\b(?:ft\.?|feat\.?|starring|starting|daily|tonight|coming\s+soon|promo|teaser|episode|har\s+pal\s+geo|geo\s+entertainment|ary\s+digital|hum\s+tv|green\s+tv|green\s+entertainment|pm\b|am\b|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
          nextSeg
        ) ||
        nextSeg.split(',').length >= 3 ||
        nextSeg.length > 55 ||
        nextSeg.length < 3;
      if (!looksLikeNonSinger) {
        singer = nextSeg;
      }
    }
  }

  // 2. Extract clean drama name from OST title
  let dramaTitle: string | undefined;
  const pipeParts = title
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const ostSeg = pipeParts.find((p) => /\b(?:ost|o\.s\.t\.|title\s+song|title\s+track|soundtrack)\b/i.test(p));
  if (pipeParts.length >= 2 && ostSeg) {
    const ostIdx = pipeParts.indexOf(ostSeg);
    const cleanedOstSeg = ostSeg
      .replace(/\b(?:full\s+)?(?:ost|o\.s\.t\.|official\s+soundtrack|soundtrack|title\s+song|title\s+track|lyrical)\b/gi, '')
      .replace(/[-–:|•]+$/g, '')
      .trim();
    if (cleanedOstSeg.length >= 2) {
      dramaTitle = cleanedOstSeg;
    } else if (ostIdx > 0) {
      dramaTitle = pipeParts[0];
    }
  } else {
    const m = title.match(/^(.+?)\s*[-–|:]\s*(?:full\s+|official\s+|lyrical\s+)?(?:ost|o\.s\.t\.|title\s+song|title\s+track|soundtrack)\b/i);
    if (m?.[1] && m[1].trim().length >= 2) {
      dramaTitle = m[1].trim();
    }
  }

  if (dramaTitle) {
    dramaTitle = dramaTitle
      .replace(/\b(?:har\s+pal\s+geo|geo\s+entertainment|ary\s+digital|hum\s+tv|green\s+entertainment)\b/gi, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
    if (dramaTitle.length < 2) dramaTitle = undefined;
  }

  return {
    cleanTitle: title.slice(0, 200) || rawTitle.slice(0, 200),
    ...(dramaTitle ? { dramaTitle } : {}),
    ...(singer ? { singer } : {}),
  };
}

export function evaluateClassificationConfidence(input: {
  title: string;
  category: PlaylistContentCategory | 'exclude';
  description?: string;
  itemCount?: number;
}): { uncertain: boolean; reason?: string } {
  const clean = normalizeUnicodeFancyText(input.title).toLowerCase();
  if (!clean || clean.length < 3) {
    return { uncertain: true, reason: 'Title is too short or ambiguous for automatic classification.' };
  }
  if (
    /\b(?:special|mega|grand\s+finale|highlights?|mashup|collection|promotions?|various|misc|archive|episode\s+teaser)\b/i.test(
      clean
    ) &&
    input.category !== 'ost'
  ) {
    return {
      uncertain: true,
      reason: 'Title contains compilation/special keywords — queued for Owner review.',
    };
  }
  if (input.category === 'drama' && typeof input.itemCount === 'number' && input.itemCount > 0 && input.itemCount < 2) {
    return {
      uncertain: true,
      reason: 'Playlist contains fewer than 2 episodes — queued for Owner verification.',
    };
  }
  return { uncertain: false };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithBackoff(
  url: string,
  init?: RequestInit,
  maxAttempts = 3,
  timeoutMs = 12000
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const resp = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
        if (attempt < maxAttempts) {
          const retryAfterRaw = resp.headers.get('retry-after');
          const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
          const waitMs =
            !Number.isNaN(retryAfterSec) && retryAfterSec > 0
              ? Math.min(5000, retryAfterSec * 1000)
              : Math.min(4000, 600 * Math.pow(2, attempt - 1));
          await sleep(waitMs);
          continue;
        }
      }
      return resp;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await sleep(Math.min(3500, 500 * Math.pow(2, attempt - 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

export function extractEpisodeAndSeasonFromTitle(title: string): {
  parsedEpisodeNumber?: number;
  episodeNumberConfirmed: boolean;
  parsedSeasonNumber: number;
} {
  let parsedSeasonNumber = 1;
  const seasonMatch = title.match(/\b(?:season|s)\s*0*(\d{1,2})\b/i);
  if (seasonMatch) {
    parsedSeasonNumber = Math.max(1, Number(seasonMatch[1]));
  }

  // S01E12 / S1E12
  const seMatch = title.match(/\bS0*(\d{1,2})\s*[Ex]0*(\d{1,4})\b/i);
  if (seMatch) {
    return {
      parsedSeasonNumber: Math.max(1, Number(seMatch[1])),
      parsedEpisodeNumber: Number(seMatch[2]),
      episodeNumberConfirmed: true,
    };
  }

  // "Episode 12", "Ep 12", "Ep. 12", "E12"
  const epMatch =
    title.match(/\b(?:episode|ep\.?)\s*[-:#]?\s*0*(\d{1,4})\b/i) ||
    title.match(/\bE(\d{1,4})\b/);
  if (epMatch) {
    return {
      parsedSeasonNumber,
      parsedEpisodeNumber: Number(epMatch[1]),
      episodeNumberConfirmed: true,
    };
  }

  // "#12" or "Part 12"
  const hashMatch = title.match(/(?:#|part\s+)0*(\d{1,4})\b/i);
  if (hashMatch) {
    return {
      parsedSeasonNumber,
      parsedEpisodeNumber: Number(hashMatch[1]),
      episodeNumberConfirmed: true,
    };
  }

  return {
    parsedSeasonNumber,
    episodeNumberConfirmed: false,
  };
}

function parseAtomFeedXml(xml: string): {
  channelTitle: string;
  feedTitle: string;
  items: DiscoveredPlaylistItem[];
} {
  const feedTitleMatch = xml.match(/<feed[\s\S]*?<title>([\s\S]*?)<\/title>/i);
  const authorMatch = xml.match(/<feed[\s\S]*?<author>\s*<name>([\s\S]*?)<\/name>/i);
  const feedTitle = feedTitleMatch ? decodeXmlEntities(feedTitleMatch[1]) : 'Official Playlist';
  const channelTitle = authorMatch ? decodeXmlEntities(authorMatch[1]) : feedTitle;

  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const items: DiscoveredPlaylistItem[] = [];
  const seenIds = new Set<string>();

  for (const entry of entries) {
    const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i);
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/i);
    const pubMatch = entry.match(/<published>([^<]+)<\/published>/i);
    const descMatch = entry.match(/<media:description>([\s\S]*?)<\/media:description>/i);
    const thumbMatch = entry.match(/<media:thumbnail[^>]+url=["']([^"']+)["']/i);

    const videoId = vidMatch?.[1]?.trim();
    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    if (!videoId || !title || seenIds.has(videoId)) continue;
    const description = descMatch ? decodeXmlEntities(descMatch[1]).slice(0, 1000) : '';
    const linkMatch = entry.match(/<link[^>]+href=["']([^"']+)["']/i);
    const linkUrl = linkMatch?.[1] || `https://www.youtube.com/watch?v=${videoId}`;
    const cat = classifyYouTubePlaylistTitle(feedTitle).category;
    const playlistMode: PlaylistContentCategory = cat === 'exclude' ? 'drama' : cat;
    if (isShortOrNonEpisodeVideo({ title, description, url: linkUrl, playlistMode })) {
      continue;
    }
    seenIds.add(videoId);

    const epInfo = extractEpisodeAndSeasonFromTitle(title);
    items.push({
      videoId,
      playlistPosition: items.length + 1,
      title,
      description,
      thumbnailUrl: cleanYouTubeThumbnailUrl(thumbMatch?.[1], videoId),
      publishedAt: pubMatch?.[1] || '',
      watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      sourceKindHint: 'embed',
      parsedEpisodeNumber: epInfo.parsedEpisodeNumber,
      episodeNumberConfirmed: epInfo.episodeNumberConfirmed,
      parsedSeasonNumber: epInfo.parsedSeasonNumber,
    });
  }

  return { channelTitle, feedTitle, items };
}

async function fetchGoogleApiWithRefererFallback(
  url: string,
  timeoutMs = 12000
): Promise<Response> {
  const resp = await fetchWithBackoff(url, undefined, 3, timeoutMs);
  if (resp.status === 403) {
    const appUrl = cleanEnvSecret(process.env.APP_URL);
    const referer = appUrl || 'https://dastaanmplus.app/';
    try {
      const cloneText = await resp.clone().text();
      if (/referer|referrer|API_KEY_HTTP_REFERRER_BLOCKED/i.test(cloneText)) {
        return await fetchWithBackoff(
          url,
          { headers: { Referer: referer, Origin: referer.replace(/\/$/, '') } },
          2,
          timeoutMs
        );
      }
    } catch {
      // ignore clone read failure
    }
  }
  return resp;
}

export async function testYouTubeDataApiKey(): Promise<{
  configured: boolean;
  ok: boolean;
  status?: number;
  reason?: string;
  message: string;
}> {
  const ytKey = getConfiguredYouTubeApiKey();
  if (!ytKey) {
    return {
      configured: false,
      ok: false,
      message:
        'YOUTUBE_API_KEY is not set in server environment secrets. Public multi-page playlist import still works automatically without an API key.',
    };
  }
  try {
    const resp = await fetchGoogleApiWithRefererFallback(
      `https://www.googleapis.com/youtube/v3/videos?part=id&id=dQw4w9WgXcQ&key=${encodeURIComponent(
        ytKey
      )}`,
      8000
    );
    if (resp.ok) {
      return {
        configured: true,
        ok: true,
        status: resp.status,
        message: 'YouTube Data API v3 key verified and active.',
      };
    }
    let reason = `HTTP_${resp.status}`;
    let detail = `YouTube Data API returned HTTP ${resp.status}.`;
    try {
      const j = (await resp.json()) as {
        error?: {
          message?: string;
          errors?: { reason?: string }[];
          details?: { reason?: string }[];
        };
      };
      reason =
        j?.error?.details?.[0]?.reason ||
        j?.error?.errors?.[0]?.reason ||
        reason;
      if (j?.error?.message) detail = j.error.message;
    } catch {
      // ignore parse failure
    }
    return {
      configured: true,
      ok: false,
      status: resp.status,
      reason,
      message: `${detail} (${reason}). Public multi-page playlist fallback remains active so complete playlists still import.`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      message:
        err instanceof Error
          ? `Unable to reach YouTube Data API: ${err.message}`
          : 'Unable to reach YouTube Data API.',
    };
  }
}

async function resolveChannelIdFromUrl(
  urlObj: URL
): Promise<{ channelId: string | null; uploadsPlaylistId?: string; channelTitle?: string }> {
  const parts = urlObj.pathname.split('/').filter(Boolean);
  const ytKey = getConfiguredYouTubeApiKey();

  if (parts[0] === 'channel' && parts[1]?.startsWith('UC')) {
    const chId = parts[1];
    if (ytKey) {
      try {
        const apiResp = await fetchGoogleApiWithRefererFallback(
          `https://www.googleapis.com/youtube/v3/channels?part=contentDetails,snippet&id=${encodeURIComponent(
            chId
          )}&key=${encodeURIComponent(ytKey)}`,
          8000
        );
        if (apiResp.ok) {
          const apiJson = (await apiResp.json()) as {
            items?: {
              id: string;
              snippet?: { title?: string };
              contentDetails?: { relatedPlaylists?: { uploads?: string } };
            }[];
          };
          const first = apiJson.items?.[0];
          if (first) {
            return {
              channelId: first.id,
              uploadsPlaylistId: first.contentDetails?.relatedPlaylists?.uploads,
              channelTitle: first.snippet?.title,
            };
          }
        }
      } catch {
        // fall through
      }
    }
    return { channelId: chId };
  }

  if (ytKey && parts[0]?.startsWith('@')) {
    try {
      const handle = parts[0].slice(1);
      const apiResp = await fetchGoogleApiWithRefererFallback(
        `https://www.googleapis.com/youtube/v3/channels?part=id,contentDetails,snippet&forHandle=${encodeURIComponent(
          handle
        )}&key=${encodeURIComponent(ytKey)}`,
        8000
      );
      if (apiResp.ok) {
        const apiJson = (await apiResp.json()) as {
          items?: {
            id: string;
            snippet?: { title?: string };
            contentDetails?: { relatedPlaylists?: { uploads?: string } };
          }[];
        };
        const first = apiJson.items?.[0];
        if (first?.id) {
          return {
            channelId: first.id,
            uploadsPlaylistId: first.contentDetails?.relatedPlaylists?.uploads,
            channelTitle: first.snippet?.title,
          };
        }
      }
    } catch {
      // fall through
    }
  }

  // Fallback: read canonical channelId metadata tag from official YouTube channel page
  try {
    const resp = await fetch(urlObj.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; DastaanMPlus/1.0)',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return { channelId: null };
    const html = await resp.text();
    const m =
      html.match(/<meta\s+itemprop="identifier"\s+content="(UC[a-zA-Z0-9_-]{20,})"/i) ||
      html.match(/"channelId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"/) ||
      html.match(/"externalId"\s*:\s*"(UC[a-zA-Z0-9_-]{20,})"/);
    return { channelId: m?.[1] || null };
  } catch {
    return { channelId: null };
  }
}

export async function fetchYouTubePlaylistAllPages(
  playlistId: string,
  ytKey: string,
  options?: {
    startPageToken?: string;
    startingPageNumber?: number;
    existingItems?: DiscoveredPlaylistItem[];
    maxPages?: number;
    maxItems?: number;
    onProgress?: (snap: PlaylistProgressSnapshot) => void;
  }
): Promise<{
  ok: boolean;
  channelTitle: string;
  playlistTitle: string;
  playlistDescription?: string;
  items: DiscoveredPlaylistItem[];
  pagesFetched: number;
  totalResultsReported?: number;
  remainingCount?: number;
  failedPages: FailedPlaylistPage[];
  truncated: boolean;
  error?: string;
}> {
  let channelTitle = '';
  let playlistTitle = '';
  let playlistDescription = '';
  try {
    const metaResp = await fetchGoogleApiWithRefererFallback(
      `https://www.googleapis.com/youtube/v3/playlists?part=snippet&id=${encodeURIComponent(
        playlistId
      )}&key=${encodeURIComponent(ytKey)}`,
      8000
    );
    if (metaResp.ok) {
      const metaJson = (await metaResp.json()) as {
        items?: { snippet?: { title?: string; channelTitle?: string; description?: string } }[];
      };
      channelTitle = metaJson.items?.[0]?.snippet?.channelTitle || '';
      playlistTitle = metaJson.items?.[0]?.snippet?.title || '';
      playlistDescription = metaJson.items?.[0]?.snippet?.description || '';
    }
  } catch {
    // non-fatal metadata read
  }

  const items: DiscoveredPlaylistItem[] = options?.existingItems
    ? [...options.existingItems]
    : [];
  const seenVideoIds = new Set<string>(items.map((i) => i.videoId));
  const seenPageTokens = new Set<string>();
  const failedPages: FailedPlaylistPage[] = [];

  let pageToken = options?.startPageToken || '';
  let pageNumber = options?.startingPageNumber || 1;
  let pagesFetched = options?.startingPageNumber ? Math.max(0, options.startingPageNumber - 1) : 0;
  let totalResultsReported: number | undefined;
  let fatalError: string | undefined;

  while (true) {
    if (pageToken) {
      if (seenPageTokens.has(pageToken)) {
        break;
      }
      seenPageTokens.add(pageToken);
    }

    const tokenQuery = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const pageUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(
      playlistId
    )}${tokenQuery}&key=${encodeURIComponent(ytKey)}`;

    let listResp: Response;
    try {
      listResp = await fetchGoogleApiWithRefererFallback(pageUrl, 12000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network timeout fetching playlist page.';
      failedPages.push({
        pageNumber,
        pageToken: pageToken || undefined,
        error: msg,
        retryable: true,
      });
      fatalError = msg;
      break;
    }

    if (!listResp.ok) {
      let apiMsg = `YouTube Data API returned HTTP ${listResp.status}`;
      try {
        const errJson = (await listResp.json()) as {
          error?: {
            message?: string;
            errors?: { reason?: string }[];
            details?: { reason?: string }[];
          };
        };
        const reason =
          errJson?.error?.details?.[0]?.reason ||
          errJson?.error?.errors?.[0]?.reason;
        if (errJson?.error?.message) {
          apiMsg = `${apiMsg}: ${errJson.error.message}${reason ? ` [${reason}]` : ''}`;
        }
      } catch {
        // ignore JSON parse error
      }
      failedPages.push({
        pageNumber,
        pageToken: pageToken || undefined,
        statusCode: listResp.status,
        error: apiMsg,
        retryable: listResp.status === 429 || listResp.status >= 500,
      });
      fatalError = apiMsg;
      break;
    }

    const listJson = (await listResp.json()) as {
      nextPageToken?: string;
      pageInfo?: { totalResults?: number };
      items?: {
        snippet?: {
          position?: number;
          title?: string;
          description?: string;
          publishedAt?: string;
          channelTitle?: string;
          videoOwnerChannelTitle?: string;
          thumbnails?: {
            maxres?: { url?: string };
            standard?: { url?: string };
            high?: { url?: string };
            medium?: { url?: string };
          };
          resourceId?: { videoId?: string };
        };
        contentDetails?: { videoPublishedAt?: string };
      }[];
    };

    pagesFetched += 1;
    if (typeof listJson.pageInfo?.totalResults === 'number') {
      totalResultsReported = listJson.pageInfo.totalResults;
    }

    const batchVideoIds: string[] = [];
    const batchItems: DiscoveredPlaylistItem[] = [];
    const playlistCategory = classifyYouTubePlaylistTitle(playlistTitle).category;
    const playlistMode: PlaylistContentCategory =
      playlistCategory === 'exclude' ? 'drama' : playlistCategory;

    for (const rawItem of listJson.items || []) {
      const vid = rawItem.snippet?.resourceId?.videoId?.trim();
      const title = rawItem.snippet?.title?.trim();
      if (!vid || !title || title === 'Deleted video' || title === 'Private video') continue;
      if (seenVideoIds.has(vid)) continue;
      seenVideoIds.add(vid);

      if (!channelTitle) {
        channelTitle =
          rawItem.snippet?.videoOwnerChannelTitle || rawItem.snippet?.channelTitle || '';
      }

      const desc = (rawItem.snippet?.description || '').slice(0, 1000);
      if (
        isShortOrNonEpisodeVideo({
          title,
          description: desc,
          url: `https://www.youtube.com/watch?v=${vid}`,
          playlistMode,
        })
      ) {
        continue;
      }

      const playlistPosition =
        typeof rawItem.snippet?.position === 'number'
          ? rawItem.snippet.position + 1
          : items.length + batchItems.length + 1;

      const rawThumb =
        rawItem.snippet?.thumbnails?.maxres?.url ||
        rawItem.snippet?.thumbnails?.standard?.url ||
        rawItem.snippet?.thumbnails?.high?.url ||
        rawItem.snippet?.thumbnails?.medium?.url;

      const epInfo = extractEpisodeAndSeasonFromTitle(title);
      batchVideoIds.push(vid);
      batchItems.push({
        videoId: vid,
        playlistPosition,
        title,
        description: desc,
        thumbnailUrl: cleanYouTubeThumbnailUrl(rawThumb, vid),
        publishedAt:
          rawItem.contentDetails?.videoPublishedAt || rawItem.snippet?.publishedAt || '',
        watchUrl: `https://www.youtube.com/watch?v=${vid}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${vid}`,
        sourceKindHint: 'embed',
        parsedEpisodeNumber: epInfo.parsedEpisodeNumber,
        episodeNumberConfirmed: epInfo.episodeNumberConfirmed,
        parsedSeasonNumber: epInfo.parsedSeasonNumber,
      });
    }

    // Fetch exact durations for batch to strictly drop Shorts (<= 75s) and non-feature clips in movie playlists
    if (batchVideoIds.length > 0) {
      const durationById = new Map<string, number>();
      try {
        const durResp = await fetchGoogleApiWithRefererFallback(
          `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(
            batchVideoIds.join(',')
          )}&key=${encodeURIComponent(ytKey)}`,
          8000
        );
        if (durResp.ok) {
          const durJson = (await durResp.json()) as {
            items?: { id?: string; contentDetails?: { duration?: string } }[];
          };
          for (const v of durJson.items || []) {
            const sec = parseIso8601DurationSeconds(v.contentDetails?.duration);
            if (v.id && sec) durationById.set(v.id, sec);
          }
        }
      } catch {
        // non-fatal duration enrichment
      }
      for (const candidate of batchItems) {
        const durSec = durationById.get(candidate.videoId);
        if (durSec !== undefined) candidate.durationSeconds = durSec;
        if (
          isShortOrNonEpisodeVideo({
            title: candidate.title,
            description: candidate.description,
            url: candidate.watchUrl,
            durationSeconds: durSec,
            playlistMode,
          })
        ) {
          continue;
        }
        items.push(candidate);
      }
    }

    items.sort((a, b) => (a.playlistPosition ?? 0) - (b.playlistPosition ?? 0));

    const remainingCount =
      typeof totalResultsReported === 'number'
        ? Math.max(0, totalResultsReported - items.length)
        : undefined;

    options?.onProgress?.({
      sourceKind: 'youtube_playlist',
      usedApi: 'youtube_data_api_v3',
      playlistId,
      channelTitle: channelTitle || 'YouTube Channel',
      playlistTitle: playlistTitle || 'YouTube Playlist',
      pagesFetched,
      retrievedCount: items.length,
      totalResultsReported,
      remainingCount,
      items: [...items],
      failedPages: [...failedPages],
      truncated: false,
    });

    pageToken = listJson.nextPageToken || '';
    const hitMaxPages = Boolean(options?.maxPages && pagesFetched >= options.maxPages);
    const hitMaxItems = Boolean(options?.maxItems && items.length >= options.maxItems);
    if (!pageToken || hitMaxPages || hitMaxItems) break;
    pageNumber += 1;
  }

  const remainingCount =
    typeof totalResultsReported === 'number'
      ? Math.max(0, totalResultsReported - items.length)
      : undefined;

  return {
    ok: items.length > 0 && (failedPages.length === 0 || items.length > 0),
    channelTitle: channelTitle || 'YouTube Channel',
    playlistTitle: playlistTitle || 'YouTube Playlist',
    playlistDescription,
    items,
    pagesFetched,
    totalResultsReported,
    remainingCount,
    failedPages,
    truncated: failedPages.length > 0,
    error: failedPages.length > 0 && items.length === 0 ? fatalError : undefined,
  };
}

function extractJsonObjectAfterMarker(source: string, markerRegex: RegExp): unknown | null {
  const m = markerRegex.exec(source);
  if (!m) return null;
  const start = source.indexOf('{', m.index);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function readYtText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as {
    simpleText?: string;
    content?: string;
    runs?: { text?: string }[];
  };
  if (typeof n.simpleText === 'string') return n.simpleText.trim();
  if (typeof n.content === 'string') return n.content.trim();
  if (Array.isArray(n.runs)) {
    return n.runs
      .map((r) => (typeof r?.text === 'string' ? r.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function extractItemsAndContinuationsFromPlaylistContainer(
  root: unknown,
  out: {
    entries: {
      videoId: string;
      title: string;
      thumbnailUrl: string;
      channelTitle?: string;
      indexHint?: number;
      durationSeconds?: number;
      isShortHint?: boolean;
    }[];
    continuationTokens: string[];
  }
) {
  if (!root || typeof root !== 'object') return;
  if (Array.isArray(root)) {
    for (const child of root) {
      extractItemsAndContinuationsFromPlaylistContainer(child, out);
    }
    return;
  }

  const obj = root as Record<string, unknown>;

  // Strictly skip YouTube Shorts / Reel renderers
  if (obj.shortsLockupViewModel || obj.reelItemRenderer) {
    return;
  }

  if (obj.playlistVideoRenderer && typeof obj.playlistVideoRenderer === 'object') {
    const r = obj.playlistVideoRenderer as {
      videoId?: string;
      title?: unknown;
      index?: unknown;
      shortBylineText?: unknown;
      lengthSeconds?: string;
      lengthText?: unknown;
      navigationEndpoint?: {
        commandMetadata?: { webCommandMetadata?: { url?: string } };
        reelWatchEndpoint?: unknown;
      };
      thumbnail?: { thumbnails?: { url?: string }[] };
    };
    const videoId = typeof r.videoId === 'string' ? r.videoId.trim() : '';
    const title = readYtText(r.title);
    if (videoId && title && title !== '[Deleted video]' && title !== '[Private video]') {
      const thumbs = r.thumbnail?.thumbnails || [];
      const bestThumb = cleanYouTubeThumbnailUrl(thumbs[thumbs.length - 1]?.url, videoId);
      const idxText = readYtText(r.index);
      const parsedIdx = idxText && /^\d+$/.test(idxText) ? Number(idxText) : undefined;
      const lenSecNum = r.lengthSeconds && /^\d+$/.test(r.lengthSeconds) ? Number(r.lengthSeconds) : undefined;
      const lenTextSec = parseClockDurationSeconds(readYtText(r.lengthText));
      const navUrl = r.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || '';
      const isShortHint = Boolean(r.navigationEndpoint?.reelWatchEndpoint || navUrl.includes('/shorts/'));
      out.entries.push({
        videoId,
        title,
        thumbnailUrl: bestThumb,
        channelTitle: readYtText(r.shortBylineText) || undefined,
        indexHint: parsedIdx,
        durationSeconds: lenSecNum || lenTextSec,
        isShortHint,
      });
    }
    return;
  }

  if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
    const lvm = obj.lockupViewModel as {
      contentId?: string;
      contentType?: string;
      rendererContext?: {
        commandContext?: {
          onTap?: {
            innertubeCommand?: {
              watchEndpoint?: { videoId?: string };
              reelWatchEndpoint?: unknown;
            };
          };
        };
      };
      metadata?: {
        lockupMetadataViewModel?: {
          title?: { content?: string };
          metadata?: {
            contentMetadataViewModel?: {
              metadataRows?: {
                metadataParts?: { text?: { content?: string } }[];
              }[];
            };
          };
        };
      };
      contentImage?: {
        thumbnailViewModel?: {
          image?: { sources?: { url?: string }[] };
          overlays?: unknown[];
        };
      };
    };
    const videoId = (
      lvm.contentId ||
      lvm.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId ||
      ''
    ).trim();
    const title = lvm.metadata?.lockupMetadataViewModel?.title?.content?.trim() || '';
    const isShortHint = Boolean(
      lvm.rendererContext?.commandContext?.onTap?.innertubeCommand?.reelWatchEndpoint ||
        lvm.contentType === 'LOCKUP_CONTENT_TYPE_SHORT'
    );
    if (
      !isShortHint &&
      videoId &&
      /^[a-zA-Z0-9_-]{8,15}$/.test(videoId) &&
      title &&
      title !== '[Deleted video]' &&
      title !== '[Private video]'
    ) {
      const sources = lvm.contentImage?.thumbnailViewModel?.image?.sources || [];
      const bestThumb = cleanYouTubeThumbnailUrl(sources[sources.length - 1]?.url, videoId);
      const channelTitle =
        lvm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel
          ?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content?.trim() || undefined;
      out.entries.push({
        videoId,
        title,
        thumbnailUrl: bestThumb,
        channelTitle,
      });
    }
    return;
  }

  if (obj.continuationItemViewModel && typeof obj.continuationItemViewModel === 'object') {
    const cvm = obj.continuationItemViewModel as {
      continuationCommand?: {
        innertubeCommand?: {
          continuationCommand?: { token?: string };
        };
      };
    };
    const token = cvm.continuationCommand?.innertubeCommand?.continuationCommand?.token?.trim();
    if (token) out.continuationTokens.push(token);
    return;
  }

  if (obj.continuationItemRenderer && typeof obj.continuationItemRenderer === 'object') {
    const cir = obj.continuationItemRenderer as {
      continuationEndpoint?: {
        continuationCommand?: { token?: string };
      };
    };
    const token = cir.continuationEndpoint?.continuationCommand?.token?.trim();
    if (token) out.continuationTokens.push(token);
    return;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      extractItemsAndContinuationsFromPlaylistContainer(val, out);
    }
  }
}

export async function fetchYouTubePlaylistPublicAllPages(
  playlistId: string,
  options?: {
    existingItems?: DiscoveredPlaylistItem[];
    maxPages?: number;
    maxItems?: number;
    onProgress?: (snap: PlaylistProgressSnapshot) => void;
  }
): Promise<{
  ok: boolean;
  channelTitle: string;
  playlistTitle: string;
  playlistDescription?: string;
  items: DiscoveredPlaylistItem[];
  pagesFetched: number;
  totalResultsReported?: number;
  remainingCount?: number;
  failedPages: FailedPlaylistPage[];
  truncated: boolean;
  error?: string;
}> {
  const pageHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  let html = '';
  try {
    const resp = await fetchWithBackoff(
      `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}&hl=en`,
      { headers: pageHeaders },
      2,
      12000
    );
    if (!resp.ok) {
      return {
        ok: false,
        channelTitle: '',
        playlistTitle: '',
        items: options?.existingItems ? [...options.existingItems] : [],
        pagesFetched: 0,
        failedPages: [
          {
            pageNumber: 1,
            statusCode: resp.status,
            error: `YouTube playlist page returned HTTP ${resp.status}. Ensure the playlist is public.`,
            retryable: resp.status >= 500 || resp.status === 429,
          },
        ],
        truncated: false,
        error: `YouTube playlist page returned HTTP ${resp.status}.`,
      };
    }
    html = await resp.text();
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach YouTube playlist page.';
    return {
      ok: false,
      channelTitle: '',
      playlistTitle: '',
      items: options?.existingItems ? [...options.existingItems] : [],
      pagesFetched: 0,
      failedPages: [{ pageNumber: 1, error: msg, retryable: true }],
      truncated: false,
      error: msg,
    };
  }

  const initialData = extractJsonObjectAfterMarker(
    html,
    /(?:var\s+ytInitialData\s*=|window\["ytInitialData"\]\s*=)/
  ) as Record<string, unknown> | null;

  if (!initialData) {
    return {
      ok: false,
      channelTitle: '',
      playlistTitle: '',
      items: options?.existingItems ? [...options.existingItems] : [],
      pagesFetched: 0,
      failedPages: [
        {
          pageNumber: 1,
          error: 'Could not extract initial playlist data from YouTube.',
          retryable: false,
        },
      ],
      truncated: false,
      error: 'Could not extract initial playlist data from YouTube.',
    };
  }

  const innertubeKey =
    html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1] || '';
  const innertubeClientVersion =
    html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || '2.20250101.00.00';

  const headerObj = (initialData.header || {}) as {
    playlistHeaderRenderer?: {
      title?: unknown;
      ownerText?: unknown;
      numVideosText?: unknown;
      descriptionText?: unknown;
    };
    pageHeaderRenderer?: {
      pageTitle?: string;
    };
  };
  const metaObj = (initialData.metadata || {}) as {
    playlistMetadataRenderer?: { title?: string; description?: string };
  };

  let playlistTitle =
    readYtText(headerObj.playlistHeaderRenderer?.title) ||
    metaObj.playlistMetadataRenderer?.title ||
    headerObj.pageHeaderRenderer?.pageTitle ||
    'YouTube Playlist';
  const playlistDescription =
    readYtText(headerObj.playlistHeaderRenderer?.descriptionText) ||
    metaObj.playlistMetadataRenderer?.description ||
    '';
  let channelTitle = readYtText(headerObj.playlistHeaderRenderer?.ownerText) || '';

  let totalResultsReported: number | undefined;
  const numText = readYtText(headerObj.playlistHeaderRenderer?.numVideosText);
  const countMatch = numText.replace(/,/g, '').match(/(\d+)/);
  if (countMatch) {
    totalResultsReported = Number(countMatch[1]);
  }

  const items: DiscoveredPlaylistItem[] = options?.existingItems
    ? [...options.existingItems]
    : [];
  const seenVideoIds = new Set<string>(items.map((i) => i.videoId));
  const seenContinuations = new Set<string>();
  const failedPages: FailedPlaylistPage[] = [];

  const appendParsedEntries = (
    entries: {
      videoId: string;
      title: string;
      thumbnailUrl: string;
      channelTitle?: string;
      indexHint?: number;
      durationSeconds?: number;
      isShortHint?: boolean;
    }[]
  ) => {
    const plCategory = classifyYouTubePlaylistTitle(playlistTitle).category;
    const playlistMode: PlaylistContentCategory = plCategory === 'exclude' ? 'drama' : plCategory;
    for (const e of entries) {
      if (!channelTitle && e.channelTitle) channelTitle = e.channelTitle;
      if (seenVideoIds.has(e.videoId)) continue;
      if (
        isShortOrNonEpisodeVideo({
          title: e.title,
          url: `https://www.youtube.com/watch?v=${e.videoId}`,
          durationSeconds: e.durationSeconds,
          isShortHint: e.isShortHint,
          playlistMode,
        })
      ) {
        continue;
      }
      seenVideoIds.add(e.videoId);
      const pos = items.length + 1;
      const epInfo = extractEpisodeAndSeasonFromTitle(e.title);
      items.push({
        videoId: e.videoId,
        playlistPosition: e.indexHint && e.indexHint > 0 ? e.indexHint : pos,
        title: e.title,
        description: '',
        thumbnailUrl: cleanYouTubeThumbnailUrl(e.thumbnailUrl, e.videoId),
        publishedAt: '',
        watchUrl: `https://www.youtube.com/watch?v=${e.videoId}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${e.videoId}`,
        sourceKindHint: 'embed',
        parsedEpisodeNumber: epInfo.parsedEpisodeNumber,
        episodeNumberConfirmed: epInfo.episodeNumberConfirmed,
        parsedSeasonNumber: epInfo.parsedSeasonNumber,
        durationSeconds: e.durationSeconds,
      });
    }
  };

  // Page 1 comes directly from initialData primary browse contents
  const page1Container =
    (initialData.contents as Record<string, unknown>) || initialData;
  const page1Extracted = {
    entries: [] as {
      videoId: string;
      title: string;
      thumbnailUrl: string;
      channelTitle?: string;
      indexHint?: number;
      durationSeconds?: number;
      isShortHint?: boolean;
    }[],
    continuationTokens: [] as string[],
  };
  extractItemsAndContinuationsFromPlaylistContainer(page1Container, page1Extracted);
  appendParsedEntries(page1Extracted.entries);

  let pagesFetched = page1Extracted.entries.length > 0 ? 1 : 0;
  let nextToken = page1Extracted.continuationTokens[0] || '';

  options?.onProgress?.({
    sourceKind: 'youtube_playlist',
    usedApi: 'youtube_public_playlist',
    playlistId,
    channelTitle: channelTitle || 'YouTube Channel',
    playlistTitle: playlistTitle || 'YouTube Playlist',
    pagesFetched,
    retrievedCount: items.length,
    totalResultsReported,
    remainingCount:
      typeof totalResultsReported === 'number'
        ? Math.max(0, totalResultsReported - items.length)
        : undefined,
    items: [...items],
    failedPages: [],
    truncated: false,
  });

  // Paginate remaining playlist pages via YouTube's /youtubei/v1/browse continuation endpoint
  const MAX_CONTINUATION_PAGES = options?.maxPages ? Math.max(1, options.maxPages) : 100;
  while (
    nextToken &&
    innertubeKey &&
    pagesFetched < MAX_CONTINUATION_PAGES &&
    (!options?.maxItems || items.length < options.maxItems)
  ) {
    if (seenContinuations.has(nextToken)) break;
    seenContinuations.add(nextToken);

    const pageNumber = pagesFetched + 1;
    try {
      const contResp = await fetchWithBackoff(
        `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(innertubeKey)}&prettyPrint=false`,
        {
          method: 'POST',
          headers: {
            ...pageHeaders,
            'Content-Type': 'application/json',
            Origin: 'https://www.youtube.com',
            Referer: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB',
                clientVersion: innertubeClientVersion,
                hl: 'en',
                gl: 'US',
              },
            },
            continuation: nextToken,
          }),
        },
        3,
        12000
      );

      if (!contResp.ok) {
        failedPages.push({
          pageNumber,
          pageToken: nextToken,
          statusCode: contResp.status,
          error: `Continuation page ${pageNumber} returned HTTP ${contResp.status}`,
          retryable: contResp.status === 429 || contResp.status >= 500,
        });
        break;
      }

      const contJson = (await contResp.json()) as Record<string, unknown>;
      const contExtracted = {
        entries: [] as {
          videoId: string;
          title: string;
          thumbnailUrl: string;
          channelTitle?: string;
          indexHint?: number;
          durationSeconds?: number;
          isShortHint?: boolean;
        }[],
        continuationTokens: [] as string[],
      };
      extractItemsAndContinuationsFromPlaylistContainer(
        contJson.onResponseReceivedActions || contJson,
        contExtracted
      );

      pagesFetched += 1;
      const beforeCount = items.length;
      appendParsedEntries(contExtracted.entries);

      nextToken = contExtracted.continuationTokens[0] || '';
      options?.onProgress?.({
        sourceKind: 'youtube_playlist',
        usedApi: 'youtube_public_playlist',
        playlistId,
        channelTitle: channelTitle || 'YouTube Channel',
        playlistTitle: playlistTitle || 'YouTube Playlist',
        pagesFetched,
        retrievedCount: items.length,
        totalResultsReported,
        remainingCount:
          typeof totalResultsReported === 'number'
            ? Math.max(0, totalResultsReported - items.length)
            : undefined,
        items: [...items],
        failedPages: [...failedPages],
        truncated: false,
      });

      if (contExtracted.entries.length === 0 && items.length === beforeCount && !nextToken) {
        break;
      }
    } catch (err) {
      failedPages.push({
        pageNumber,
        pageToken: nextToken,
        error: err instanceof Error ? err.message : 'Network error loading next playlist page.',
        retryable: true,
      });
      break;
    }
  }

  const finalRemaining =
    typeof totalResultsReported === 'number'
      ? Math.max(0, totalResultsReported - items.length)
      : 0;

  return {
    ok: items.length > 0,
    channelTitle: channelTitle || 'YouTube Channel',
    playlistTitle: playlistTitle || 'YouTube Playlist',
    playlistDescription,
    items,
    pagesFetched,
    totalResultsReported: totalResultsReported ?? items.length,
    remainingCount: finalRemaining,
    failedPages,
    truncated: failedPages.length > 0,
    error: items.length === 0 ? 'No playable public videos found in this playlist.' : undefined,
  };
}

export async function fetchOfficialYouTubePlaylistOrChannel(
  rawUrl: string,
  options?: {
    maxPages?: number;
    maxItems?: number;
    onProgress?: (snap: PlaylistProgressSnapshot) => void;
  }
): Promise<DiscoveredPlaylistResult> {
  const check = validateSafeExternalUrl(rawUrl.trim());
  if (!check.valid || !check.url) {
    return {
      ok: false,
      sourceKind: 'youtube_playlist',
      channelTitle: '',
      playlistTitle: '',
      canonicalFeedUrl: rawUrl,
      items: [],
      usedApi: 'official_atom_feed',
      error: check.reason || 'Invalid YouTube URL.',
    };
  }

  const u = check.url;
  const host = u.hostname.toLowerCase();
  if (!host.includes('youtube.com') && !host.includes('youtu.be')) {
    return {
      ok: false,
      sourceKind: 'youtube_playlist',
      channelTitle: '',
      playlistTitle: '',
      canonicalFeedUrl: rawUrl,
      items: [],
      usedApi: 'official_atom_feed',
      error: 'Provide a YouTube playlist/channel URL, M3U playlist URL, or JSON episode feed URL.',
    };
  }

  const listParam = u.searchParams.get('list')?.trim();
  const ytKey = getConfiguredYouTubeApiKey();

  // Strictly block direct /shorts/ URLs
  if (u.pathname.toLowerCase().includes('/shorts/')) {
    return {
      ok: false,
      sourceKind: 'youtube_video',
      channelTitle: '',
      playlistTitle: '',
      canonicalFeedUrl: rawUrl,
      items: [],
      usedApi: 'oembed',
      error:
        'YouTube Shorts are strictly excluded. Paste a complete Drama Playlist, Movie Playlist, or YouTube Channel URL.',
    };
  }

  // 1. Official YouTube Playlist URL
  if (listParam) {
    let apiAttemptError: string | undefined;
    if (ytKey) {
      const paginated = await fetchYouTubePlaylistAllPages(listParam, ytKey, {
        maxPages: options?.maxPages,
        maxItems: options?.maxItems,
        onProgress: options?.onProgress,
      });
      if (paginated.items.length > 0 && paginated.failedPages.length === 0) {
        const cls = classifyYouTubePlaylistTitle(paginated.playlistTitle);
        if (cls.category === 'exclude') {
          return {
            ok: false,
            sourceKind: 'youtube_playlist',
            playlistId: listParam,
            channelTitle: paginated.channelTitle,
            playlistTitle: paginated.playlistTitle,
            canonicalFeedUrl: u.toString(),
            items: [],
            usedApi: 'youtube_data_api_v3',
            error: `Playlist "${paginated.playlistTitle}" was excluded (${cls.reason || 'Shorts / promo / non-episode playlist'}). Only complete drama or movie playlists are allowed.`,
          };
        }
        return {
          ok: true,
          sourceKind: 'youtube_playlist',
          playlistId: listParam,
          channelTitle: paginated.channelTitle,
          playlistTitle: paginated.playlistTitle,
          playlistDescription: paginated.playlistDescription,
          playlistCategory: cls.category,
          canonicalFeedUrl: u.toString(),
          items: paginated.items,
          usedApi: 'youtube_data_api_v3',
          pagesFetched: paginated.pagesFetched,
          totalResultsReported: paginated.totalResultsReported,
          remainingCount: paginated.remainingCount,
          failedPages: paginated.failedPages,
          truncated: false,
        };
      }
      if (paginated.items.length > 0 && paginated.failedPages.length > 0) {
        apiAttemptError = paginated.failedPages[0].error;
      } else {
        apiAttemptError = paginated.error;
      }
    }

    // Complete multi-page public playlist retrieval (no 15-episode RSS cap!)
    const publicPaginated = await fetchYouTubePlaylistPublicAllPages(listParam, {
      maxPages: options?.maxPages,
      maxItems: options?.maxItems,
      onProgress: options?.onProgress,
    });
    if (publicPaginated.items.length > 0) {
      const cls = classifyYouTubePlaylistTitle(publicPaginated.playlistTitle);
      if (cls.category === 'exclude') {
        return {
          ok: false,
          sourceKind: 'youtube_playlist',
          playlistId: listParam,
          channelTitle: publicPaginated.channelTitle,
          playlistTitle: publicPaginated.playlistTitle,
          canonicalFeedUrl: u.toString(),
          items: [],
          usedApi: 'youtube_public_playlist',
          error: `Playlist "${publicPaginated.playlistTitle}" was excluded (${cls.reason || 'Shorts / promo / non-episode playlist'}). Only complete drama or movie playlists are allowed.`,
        };
      }
      const hasFailures = publicPaginated.failedPages.length > 0;
      const fallbackNote = apiAttemptError
        ? `Retrieved ${publicPaginated.items.length} filtered items via full playlist pagination (YouTube Data API reported: ${apiAttemptError}).`
        : hasFailures
          ? `Retrieved ${publicPaginated.items.length}${
              publicPaginated.totalResultsReported ? ` of ${publicPaginated.totalResultsReported}` : ''
            } items before page ${publicPaginated.failedPages[0].pageNumber} failed.`
          : undefined;
      return {
        ok: true,
        sourceKind: 'youtube_playlist',
        playlistId: listParam,
        channelTitle: publicPaginated.channelTitle,
        playlistTitle: publicPaginated.playlistTitle,
        playlistDescription: publicPaginated.playlistDescription,
        playlistCategory: cls.category,
        canonicalFeedUrl: u.toString(),
        items: publicPaginated.items,
        usedApi: 'youtube_public_playlist',
        pagesFetched: publicPaginated.pagesFetched,
        totalResultsReported: publicPaginated.totalResultsReported,
        remainingCount: publicPaginated.remainingCount,
        failedPages: publicPaginated.failedPages,
        truncated: hasFailures,
        notice: fallbackNote,
      };
    }

    // Last-resort RSS Atom fallback if HTML/browse fails
    const atomUrl = `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(
      listParam
    )}`;
    try {
      const resp = await fetchWithBackoff(atomUrl, undefined, 2, 9000);
      if (!resp.ok) {
        return {
          ok: false,
          sourceKind: 'youtube_playlist',
          playlistId: listParam,
          channelTitle: '',
          playlistTitle: '',
          canonicalFeedUrl: atomUrl,
          items: [],
          usedApi: 'official_atom_feed',
          error:
            apiAttemptError ||
            publicPaginated.error ||
            `YouTube playlist feed returned HTTP ${resp.status}. Ensure the playlist is public.`,
        };
      }
      const xml = await resp.text();
      const parsed = parseAtomFeedXml(xml);
      const cls = classifyYouTubePlaylistTitle(parsed.feedTitle);
      if (cls.category === 'exclude') {
        return {
          ok: false,
          sourceKind: 'youtube_playlist',
          playlistId: listParam,
          channelTitle: parsed.channelTitle,
          playlistTitle: parsed.feedTitle,
          canonicalFeedUrl: u.toString(),
          items: [],
          usedApi: 'official_atom_feed',
          error: `Playlist "${parsed.feedTitle}" was excluded (${cls.reason || 'Shorts / promo'}).`,
        };
      }
      const isRssCapped = parsed.items.length >= 15;
      const limitationMsg = apiAttemptError
        ? `YouTube Data API error (${apiAttemptError}). Fallback Atom RSS feed returns at most 15 items.`
        : isRssCapped
          ? 'Fallback Atom RSS feed returns at most 15 recent videos.'
          : undefined;

      return {
        ok: true,
        sourceKind: 'youtube_playlist',
        playlistId: listParam,
        channelTitle: parsed.channelTitle,
        playlistTitle: parsed.feedTitle,
        playlistCategory: cls.category,
        canonicalFeedUrl: u.toString(),
        items: parsed.items,
        usedApi: 'official_atom_feed',
        pagesFetched: 1,
        truncated: isRssCapped,
        providerLimitation: limitationMsg,
        notice: limitationMsg,
      };
    } catch {
      return {
        ok: false,
        sourceKind: 'youtube_playlist',
        playlistId: listParam,
        channelTitle: '',
        playlistTitle: '',
        canonicalFeedUrl: atomUrl,
        items: [],
        usedApi: 'official_atom_feed',
        error: apiAttemptError || publicPaginated.error || 'Unable to fetch official YouTube playlist feed.',
      };
    }
  }

  // 2. Single Video URL -> Official oEmbed (never import Shorts; only single explicit full movie/episode video)
  const singleVid =
    u.searchParams.get('v') ||
    (host.includes('youtu.be') ? u.pathname.slice(1).split('/')[0] : '');
  if (singleVid && !u.pathname.startsWith('/channel/') && !u.pathname.startsWith('/@')) {
    try {
      const oeResp = await fetchWithBackoff(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(
          `https://www.youtube.com/watch?v=${singleVid}`
        )}&format=json`,
        undefined,
        2,
        7000
      );
      if (oeResp.ok) {
        const oe = (await oeResp.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
        const title = oe.title || `Video ${singleVid}`;
        if (isShortOrNonEpisodeVideo({ title, url: `https://www.youtube.com/watch?v=${singleVid}` })) {
          return {
            ok: false,
            sourceKind: 'youtube_video',
            channelTitle: oe.author_name || 'YouTube',
            playlistTitle: title,
            canonicalFeedUrl: u.toString(),
            items: [],
            usedApi: 'oembed',
            error:
              'Short clips, promos, and YouTube Shorts are strictly excluded. Provide a complete drama or movie playlist URL.',
          };
        }
        const epInfo = extractEpisodeAndSeasonFromTitle(title);
        return {
          ok: true,
          sourceKind: 'youtube_video',
          channelTitle: oe.author_name || 'YouTube',
          playlistTitle: title,
          canonicalFeedUrl: u.toString(),
          usedApi: 'oembed',
          pagesFetched: 1,
          totalResultsReported: 1,
          remainingCount: 0,
          truncated: false,
          items: [
            {
              videoId: singleVid,
              playlistPosition: 1,
              title,
              description: '',
              thumbnailUrl: cleanYouTubeThumbnailUrl(oe.thumbnail_url, singleVid),
              publishedAt: '',
              watchUrl: `https://www.youtube.com/watch?v=${singleVid}`,
              embedUrl: `https://www.youtube-nocookie.com/embed/${singleVid}`,
              sourceKindHint: 'embed',
              parsedEpisodeNumber: epInfo.parsedEpisodeNumber,
              episodeNumberConfirmed: epInfo.episodeNumberConfirmed,
              parsedSeasonNumber: epInfo.parsedSeasonNumber,
            },
          ],
        };
      }
    } catch {
      // fall through
    }
  }

  // 3. Official YouTube Channel URL (/channel/UC... or /@handle):
  // STRICT RULE: Never dump raw channel uploads (which mix Shorts & unrelated clips) as episodes.
  // Instead, discover organized Drama, Movie, OST, and Promo playlists cleanly.
  const disc = await discoverChannelDramaPlaylists(u.toString());
  return {
    ok: false,
    sourceKind: 'youtube_channel',
    channelTitle: disc.channelTitle || 'YouTube Channel',
    playlistTitle: disc.channelTitle || 'Channel Playlists',
    canonicalFeedUrl: u.toString(),
    items: [],
    usedApi: ytKey ? 'youtube_data_api_v3' : 'youtube_public_playlist',
    isChannelDirectory: true,
    dramaPlaylists: disc.dramaPlaylists,
    moviePlaylists: disc.moviePlaylists,
    ostPlaylists: disc.ostPlaylists,
    promoPlaylists: disc.promoPlaylists,
    excludedPlaylistsCount: disc.excludedCount,
    error: disc.ok
      ? `Found ${disc.dramaPlaylists.length} Drama, ${disc.moviePlaylists.length} Movie, ${disc.ostPlaylists.length} OST, and ${disc.promoPlaylists.length} Promo playlist(s) (${disc.excludedCount} Shorts/clip playlists excluded). Select a playlist below to load items, or run Complete Auto-Sync.`
      : disc.error ||
        'Channel uploads are blocked to prevent Shorts/unrelated clips. Paste a specific Drama/Movie/OST/Promo Playlist URL or discover playlists from a channel that publishes organized playlists.',
  };
}

export async function fetchPaginatedJsonPlaylist(
  startPageUrl: string,
  options?: {
    startingPageNumber?: number;
    existingItems?: DiscoveredPlaylistItem[];
    onProgress?: (snap: PlaylistProgressSnapshot) => void;
  }
): Promise<DiscoveredPlaylistResult> {
  const startCheck = validateSafeExternalUrl(startPageUrl.trim());
  if (!startCheck.valid || !startCheck.url) {
    return {
      ok: false,
      sourceKind: 'json_feed',
      channelTitle: '',
      playlistTitle: '',
      canonicalFeedUrl: startPageUrl,
      items: [],
      usedApi: 'json_feed',
      error: startCheck.reason || 'Invalid JSON playlist URL.',
    };
  }

  const items: DiscoveredPlaylistItem[] = options?.existingItems
    ? [...options.existingItems]
    : [];
  const seenKeys = new Set<string>(
    items.map((it) => `${it.videoId}::${(it.directMediaUrl || it.embedUrl).toLowerCase()}`)
  );
  const seenPageUrls = new Set<string>();
  const failedPages: FailedPlaylistPage[] = [];

  let currentUrl: string | null = startCheck.url.toString();
  let pageNumber = options?.startingPageNumber || 1;
  let pagesFetched = options?.startingPageNumber ? Math.max(0, options.startingPageNumber - 1) : 0;
  let totalResultsReported: number | undefined;
  let channelTitle = startCheck.url.hostname;
  let playlistTitle = 'JSON Episode Playlist';
  let fatalError: string | undefined;

  while (currentUrl) {
    if (seenPageUrls.has(currentUrl)) break;
    const urlCheck = validateSafeExternalUrl(currentUrl);
    if (!urlCheck.valid || !urlCheck.url) {
      failedPages.push({
        pageNumber,
        pageUrl: currentUrl,
        error: urlCheck.reason || 'Unsafe pagination URL blocked.',
        retryable: false,
      });
      fatalError = urlCheck.reason || 'Unsafe pagination URL blocked.';
      break;
    }
    seenPageUrls.add(currentUrl);

    let resp: Response;
    try {
      resp = await fetchWithBackoff(urlCheck.url.toString(), undefined, 3, 12000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error fetching JSON playlist page.';
      failedPages.push({
        pageNumber,
        pageUrl: currentUrl,
        error: msg,
        retryable: true,
      });
      fatalError = msg;
      break;
    }

    if (!resp.ok) {
      const msg = `Playlist URL returned HTTP ${resp.status}.`;
      failedPages.push({
        pageNumber,
        pageUrl: currentUrl,
        statusCode: resp.status,
        error: msg,
        retryable: resp.status === 429 || resp.status >= 500,
      });
      fatalError = msg;
      break;
    }

    const body = await resp.text();
    const trimmed = body.trim();

    if (pageNumber === 1 && trimmed.startsWith('#EXTM3U')) {
      return parseM3uPlaylistBody(trimmed, urlCheck.url, startPageUrl);
    }

    let parsedJson:
      | {
          title?: string;
          playlistTitle?: string;
          channelTitle?: string;
          totalCount?: number;
          totalResults?: number;
          total?: number;
          nextPageUrl?: string | null;
          next?: string | null;
          nextPage?: string | null;
          links?: { next?: string | null };
          pagination?: {
            next?: string | null;
            nextPageUrl?: string | null;
            total?: number;
            totalResults?: number;
          };
          items?: Record<string, unknown>[];
          episodes?: Record<string, unknown>[];
        }
      | Record<string, unknown>[];

    try {
      parsedJson = JSON.parse(trimmed);
    } catch {
      const msg = 'Playlist page did not return valid JSON or M3U format.';
      failedPages.push({
        pageNumber,
        pageUrl: currentUrl,
        error: msg,
        retryable: false,
      });
      fatalError = msg;
      break;
    }

    const feedObj = !Array.isArray(parsedJson) ? parsedJson : undefined;
    if (feedObj?.channelTitle) channelTitle = feedObj.channelTitle;
    if (feedObj?.playlistTitle || feedObj?.title) {
      playlistTitle = feedObj.playlistTitle || feedObj.title || playlistTitle;
    }
    const reported =
      feedObj?.totalResults ??
      feedObj?.totalCount ??
      feedObj?.total ??
      feedObj?.pagination?.totalResults ??
      feedObj?.pagination?.total;
    if (typeof reported === 'number' && reported >= 0) {
      totalResultsReported = reported;
    }

    const rawList = Array.isArray(parsedJson)
      ? parsedJson
      : Array.isArray(parsedJson.items)
        ? parsedJson.items
        : Array.isArray(parsedJson.episodes)
          ? parsedJson.episodes
          : [];

    pagesFetched += 1;

    for (let i = 0; i < rawList.length; i++) {
      const entry = rawList[i];
      if (!entry || typeof entry !== 'object') continue;
      const title = String(entry.title || `Episode ${items.length + 1}`).trim();
      const mediaRaw = String(
        entry.videoUrl || entry.mp4Url || entry.hlsUrl || entry.streamUrl || entry.url || ''
      ).trim();
      const mediaCheck = mediaRaw ? validateSafeExternalUrl(mediaRaw) : { valid: false };
      if (!mediaCheck.valid) continue;

      const vidId = String(entry.id || `feed_${items.length + 1}_${mediaRaw.slice(-12)}`);
      const dedupKey = `${vidId}::${mediaRaw.toLowerCase()}`;
      const urlOnlyMatch = items.some(
        (existing) => (existing.directMediaUrl || existing.embedUrl).toLowerCase() === mediaRaw.toLowerCase()
      );
      if (seenKeys.has(dedupKey) || urlOnlyMatch) continue;
      seenKeys.add(dedupKey);

      const epInfo = extractEpisodeAndSeasonFromTitle(title);
      const lowerMedia = mediaRaw.toLowerCase();
      const sourceKindHint: 'embed' | 'hls' | 'mp4' =
        entry.kind === 'embed' ? 'embed' : lowerMedia.includes('.m3u8') ? 'hls' : 'mp4';
      const position = items.length + 1;

      items.push({
        videoId: vidId,
        playlistPosition: position,
        title,
        description: typeof entry.description === 'string' ? entry.description.slice(0, 1000) : '',
        thumbnailUrl: typeof entry.thumbnailUrl === 'string' ? entry.thumbnailUrl : '',
        publishedAt: typeof entry.publishedAt === 'string' ? entry.publishedAt : '',
        watchUrl: mediaRaw,
        embedUrl: mediaRaw,
        directMediaUrl: mediaRaw,
        sourceKindHint,
        parsedEpisodeNumber:
          typeof entry.episodeNumber === 'number' && entry.episodeNumber > 0
            ? entry.episodeNumber
            : epInfo.parsedEpisodeNumber || position,
        episodeNumberConfirmed: true,
        parsedSeasonNumber:
          typeof entry.seasonNumber === 'number' && entry.seasonNumber > 0
            ? entry.seasonNumber
            : epInfo.parsedSeasonNumber,
      });
    }

    const nextCandidate =
      feedObj?.nextPageUrl ||
      feedObj?.next ||
      feedObj?.nextPage ||
      feedObj?.links?.next ||
      feedObj?.pagination?.nextPageUrl ||
      feedObj?.pagination?.next ||
      null;

    let resolvedNext: string | null = null;
    if (typeof nextCandidate === 'string' && nextCandidate.trim()) {
      try {
        resolvedNext = new URL(nextCandidate.trim(), urlCheck.url).toString();
      } catch {
        resolvedNext = null;
      }
    }

    const remainingCount =
      typeof totalResultsReported === 'number'
        ? Math.max(0, totalResultsReported - items.length)
        : undefined;

    options?.onProgress?.({
      sourceKind: 'json_feed',
      usedApi: 'json_feed',
      channelTitle,
      playlistTitle,
      canonicalFeedUrl: startPageUrl,
      pagesFetched,
      retrievedCount: items.length,
      totalResultsReported,
      remainingCount,
      items: [...items],
      failedPages: [...failedPages],
      truncated: false,
    });

    currentUrl = resolvedNext;
    pageNumber += 1;
  }

  const remainingCount =
    typeof totalResultsReported === 'number'
      ? Math.max(0, totalResultsReported - items.length)
      : undefined;

  const hasFailures = failedPages.length > 0;
  return {
    ok: items.length > 0,
    sourceKind: 'json_feed',
    channelTitle,
    playlistTitle,
    canonicalFeedUrl: startPageUrl,
    items,
    usedApi: 'json_feed',
    pagesFetched,
    totalResultsReported,
    remainingCount,
    failedPages,
    truncated: hasFailures,
    notice: hasFailures && items.length > 0
      ? `Retrieved ${items.length} episodes across ${pagesFetched} page(s) before page ${failedPages[0].pageNumber} failed (${failedPages[0].error}). Retry failed page to complete.`
      : undefined,
    error:
      items.length === 0
        ? fatalError || 'JSON feed did not contain any valid playable video entries.'
        : undefined,
  };
}

function parseM3uPlaylistBody(
  trimmed: string,
  baseUrl: URL,
  canonicalFeedUrl: string
): DiscoveredPlaylistResult {
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const isHlsMaster = lines.some((l) => l.startsWith('#EXT-X-STREAM-INF'));
  if (isHlsMaster) {
    return {
      ok: false,
      sourceKind: 'm3u_playlist',
      channelTitle: baseUrl.hostname,
      playlistTitle: 'HLS Master Stream',
      canonicalFeedUrl,
      items: [],
      usedApi: 'm3u_parser',
      error:
        'This .m3u8 URL is a single video ABR master playlist, not an episode playlist. Use "Add Video by URL" or "Upload Single Episode" to attach it directly.',
    };
  }

  const items: DiscoveredPlaylistItem[] = [];
  const seenMediaUrls = new Set<string>();
  let pendingTitle = '';
  let pendingLogo = '';

  for (const line of lines) {
    if (line.startsWith('#EXTINF')) {
      const logoMatch = line.match(/tvg-logo=["']([^"']+)["']/i);
      pendingLogo = logoMatch?.[1] || '';
      const commaIdx = line.indexOf(',');
      pendingTitle = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : '';
      continue;
    }
    if (line.startsWith('#')) continue;
    let resolvedUrl = line;
    try {
      resolvedUrl = new URL(line, baseUrl).toString();
    } catch {
      continue;
    }
    const mCheck = validateSafeExternalUrl(resolvedUrl);
    if (!mCheck.valid) continue;
    if (seenMediaUrls.has(resolvedUrl.toLowerCase())) {
      pendingTitle = '';
      pendingLogo = '';
      continue;
    }
    seenMediaUrls.add(resolvedUrl.toLowerCase());

    const idx = items.length + 1;
    const title = pendingTitle || `Episode ${idx}`;
    const epInfo = extractEpisodeAndSeasonFromTitle(title);
    const lower = resolvedUrl.toLowerCase();
    items.push({
      videoId: `m3u_${idx}_${resolvedUrl.slice(-10)}`,
      playlistPosition: idx,
      title,
      description: '',
      thumbnailUrl: pendingLogo,
      publishedAt: '',
      watchUrl: resolvedUrl,
      embedUrl: resolvedUrl,
      directMediaUrl: resolvedUrl,
      sourceKindHint: lower.includes('.m3u8') ? 'hls' : 'mp4',
      parsedEpisodeNumber: epInfo.parsedEpisodeNumber || idx,
      episodeNumberConfirmed: true,
      parsedSeasonNumber: epInfo.parsedSeasonNumber,
    });
    pendingTitle = '';
    pendingLogo = '';
  }

  return {
    ok: items.length > 0,
    sourceKind: 'm3u_playlist',
    channelTitle: baseUrl.hostname,
    playlistTitle: 'M3U Episode Playlist',
    canonicalFeedUrl,
    items,
    usedApi: 'm3u_parser',
    pagesFetched: 1,
    totalResultsReported: items.length,
    remainingCount: 0,
    truncated: false,
    error: items.length === 0 ? 'No valid episode media URLs found in the M3U playlist.' : undefined,
  };
}

export async function fetchAuthorizedPlaylistUrl(
  rawUrl: string,
  options?: {
    maxPages?: number;
    maxItems?: number;
    onProgress?: (snap: PlaylistProgressSnapshot) => void;
  }
): Promise<DiscoveredPlaylistResult> {
  const cleanUrl = rawUrl.trim();
  const check = validateSafeExternalUrl(cleanUrl);
  if (!check.valid || !check.url) {
    return {
      ok: false,
      sourceKind: 'youtube_playlist',
      channelTitle: '',
      playlistTitle: '',
      canonicalFeedUrl: cleanUrl,
      items: [],
      usedApi: 'official_atom_feed',
      error: check.reason || 'Invalid playlist URL.',
    };
  }

  const host = check.url.hostname.toLowerCase();
  if (host.includes('youtube.com') || host.includes('youtu.be')) {
    return fetchOfficialYouTubePlaylistOrChannel(cleanUrl, options);
  }

  return fetchPaginatedJsonPlaylist(cleanUrl, options);
}

// --- Async Background Playlist Fetch Job Store ---
const playlistFetchJobs = new Map<string, PlaylistFetchJobState>();

function pruneOldPlaylistJobs() {
  if (playlistFetchJobs.size <= 30) return;
  const entries = Array.from(playlistFetchJobs.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  while (playlistFetchJobs.size > 20 && entries.length > 0) {
    const oldest = entries.shift();
    if (oldest) playlistFetchJobs.delete(oldest.jobId);
  }
}

export function startPlaylistFetchJob(rawUrl: string): PlaylistFetchJobState {
  pruneOldPlaylistJobs();
  const now = new Date().toISOString();
  const jobId = `plfetch_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
  const job: PlaylistFetchJobState = {
    jobId,
    url: rawUrl.trim(),
    status: 'fetching',
    sourceKind: 'youtube_playlist',
    usedApi: 'youtube_data_api_v3',
    channelTitle: '',
    playlistTitle: 'Loading Playlist...',
    canonicalFeedUrl: rawUrl.trim(),
    pagesFetched: 0,
    retrievedCount: 0,
    items: [],
    failedPages: [],
    truncated: false,
    createdAt: now,
    updatedAt: now,
  };
  playlistFetchJobs.set(jobId, job);

  void (async () => {
    try {
      const result = await fetchAuthorizedPlaylistUrl(job.url, {
        onProgress: (snap) => {
          const current = playlistFetchJobs.get(jobId);
          if (!current) return;
          current.sourceKind = snap.sourceKind || current.sourceKind;
          current.usedApi = snap.usedApi || current.usedApi;
          current.playlistId = snap.playlistId || current.playlistId;
          current.channelId = snap.channelId || current.channelId;
          current.channelTitle = snap.channelTitle || current.channelTitle;
          current.playlistTitle = snap.playlistTitle || current.playlistTitle;
          current.canonicalFeedUrl = snap.canonicalFeedUrl || current.canonicalFeedUrl;
          current.pagesFetched = snap.pagesFetched;
          current.retrievedCount = snap.retrievedCount;
          current.totalResultsReported = snap.totalResultsReported;
          current.remainingCount = snap.remainingCount;
          current.items = snap.items;
          current.failedPages = snap.failedPages;
          current.updatedAt = new Date().toISOString();
        },
      });

      const current = playlistFetchJobs.get(jobId);
      if (!current) return;
      current.sourceKind = result.sourceKind;
      current.usedApi = result.usedApi;
      current.playlistId = result.playlistId;
      current.channelId = result.channelId;
      current.channelTitle = result.channelTitle;
      current.playlistTitle = result.playlistTitle;
      current.playlistCategory = result.playlistCategory;
      current.canonicalFeedUrl = result.canonicalFeedUrl;
      current.pagesFetched = result.pagesFetched ?? current.pagesFetched;
      current.retrievedCount = result.items.length;
      current.totalResultsReported = result.totalResultsReported;
      current.remainingCount = result.remainingCount;
      current.isChannelDirectory = result.isChannelDirectory;
      current.dramaPlaylists = result.dramaPlaylists;
      current.moviePlaylists = result.moviePlaylists;
      current.ostPlaylists = result.ostPlaylists;
      current.promoPlaylists = result.promoPlaylists;
      current.excludedPlaylistsCount = result.excludedPlaylistsCount;
      current.items = result.items;
      current.failedPages = result.failedPages || [];
      current.truncated = Boolean(result.truncated);
      current.providerLimitation = result.providerLimitation;
      current.notice = result.notice;
      current.error = result.error;
      current.status = !result.ok
        ? 'failed'
        : current.failedPages.length > 0
          ? 'partial_error'
          : 'completed';
      current.updatedAt = new Date().toISOString();
    } catch (err) {
      const current = playlistFetchJobs.get(jobId);
      if (!current) return;
      current.status = 'failed';
      current.error = err instanceof Error ? err.message : 'Unexpected playlist fetch failure.';
      current.updatedAt = new Date().toISOString();
    }
  })();

  return job;
}

export function getPlaylistFetchJob(jobId: string): PlaylistFetchJobState | undefined {
  return playlistFetchJobs.get(jobId);
}

export function retryPlaylistFetchJob(jobId: string): PlaylistFetchJobState | null {
  const job = playlistFetchJobs.get(jobId);
  if (!job) return null;
  if (job.status === 'fetching') return job;

  const firstFailed = job.failedPages[0];
  job.status = 'fetching';
  job.error = undefined;
  job.notice = undefined;
  job.updatedAt = new Date().toISOString();

  void (async () => {
    try {
      let result: DiscoveredPlaylistResult;
      const ytKey = getConfiguredYouTubeApiKey();

      if (
        job.usedApi === 'youtube_data_api_v3' &&
        job.playlistId &&
        ytKey &&
        firstFailed
      ) {
        const resumed = await fetchYouTubePlaylistAllPages(job.playlistId, ytKey, {
          startPageToken: firstFailed.pageToken,
          startingPageNumber: firstFailed.pageNumber,
          existingItems: job.items,
          onProgress: (snap) => {
            const cur = playlistFetchJobs.get(jobId);
            if (!cur) return;
            cur.pagesFetched = snap.pagesFetched;
            cur.retrievedCount = snap.retrievedCount;
            cur.totalResultsReported = snap.totalResultsReported ?? cur.totalResultsReported;
            cur.remainingCount = snap.remainingCount;
            cur.items = snap.items;
            cur.failedPages = snap.failedPages;
            cur.updatedAt = new Date().toISOString();
          },
        });
        result = {
          ok: resumed.items.length > 0,
          sourceKind: job.sourceKind,
          playlistId: job.playlistId,
          channelId: job.channelId,
          channelTitle: resumed.channelTitle || job.channelTitle,
          playlistTitle: resumed.playlistTitle || job.playlistTitle,
          canonicalFeedUrl: job.canonicalFeedUrl,
          items: resumed.items,
          usedApi: 'youtube_data_api_v3',
          pagesFetched: resumed.pagesFetched,
          totalResultsReported: resumed.totalResultsReported ?? job.totalResultsReported,
          remainingCount: resumed.remainingCount,
          failedPages: resumed.failedPages,
          truncated: resumed.failedPages.length > 0,
          notice:
            resumed.failedPages.length > 0
              ? `Retrieved ${resumed.items.length} episodes before page ${resumed.failedPages[0].pageNumber} failed (${resumed.failedPages[0].error}).`
              : undefined,
          error: resumed.error,
        };
      } else if (job.usedApi === 'json_feed' && firstFailed?.pageUrl) {
        result = await fetchPaginatedJsonPlaylist(firstFailed.pageUrl, {
          startingPageNumber: firstFailed.pageNumber,
          existingItems: job.items,
          onProgress: (snap) => {
            const cur = playlistFetchJobs.get(jobId);
            if (!cur) return;
            cur.pagesFetched = snap.pagesFetched;
            cur.retrievedCount = snap.retrievedCount;
            cur.totalResultsReported = snap.totalResultsReported ?? cur.totalResultsReported;
            cur.remainingCount = snap.remainingCount;
            cur.items = snap.items;
            cur.failedPages = snap.failedPages;
            cur.updatedAt = new Date().toISOString();
          },
        });
      } else {
        result = await fetchAuthorizedPlaylistUrl(job.url, {
          onProgress: (snap) => {
            const cur = playlistFetchJobs.get(jobId);
            if (!cur) return;
            cur.pagesFetched = snap.pagesFetched;
            cur.retrievedCount = snap.retrievedCount;
            cur.totalResultsReported = snap.totalResultsReported;
            cur.remainingCount = snap.remainingCount;
            cur.items = snap.items;
            cur.failedPages = snap.failedPages;
            cur.updatedAt = new Date().toISOString();
          },
        });
      }

      const cur = playlistFetchJobs.get(jobId);
      if (!cur) return;
      cur.items = result.items;
      cur.retrievedCount = result.items.length;
      cur.pagesFetched = result.pagesFetched ?? cur.pagesFetched;
      cur.totalResultsReported = result.totalResultsReported ?? cur.totalResultsReported;
      cur.remainingCount = result.remainingCount;
      cur.failedPages = result.failedPages || [];
      cur.truncated = Boolean(result.truncated);
      cur.providerLimitation = result.providerLimitation;
      cur.notice = result.notice;
      cur.error = result.error;
      cur.status = !result.ok
        ? 'failed'
        : cur.failedPages.length > 0
          ? 'partial_error'
          : 'completed';
      cur.updatedAt = new Date().toISOString();
    } catch (err) {
      const cur = playlistFetchJobs.get(jobId);
      if (!cur) return;
      cur.status = 'failed';
      cur.error = err instanceof Error ? err.message : 'Retry failed.';
      cur.updatedAt = new Date().toISOString();
    }
  })();

  return job;
}

function parseAtomChannelOrPlaylistPublishedDates(xml: string): Map<string, string> {
  const publishedMap = new Map<string, string>();
  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  for (const entry of entries) {
    const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/i);
    const pubMatch = entry.match(/<published>([^<]+)<\/published>/i);
    const vid = vidMatch?.[1]?.trim();
    const pub = pubMatch?.[1]?.trim();
    if (vid && pub) publishedMap.set(vid, pub);
  }
  return publishedMap;
}

export async function enrichPlaylistPublishedDates(
  items: DiscoveredPlaylistItem[],
  opts?: { playlistId?: string; channelId?: string; maxVideoPageLookups?: number }
): Promise<DiscoveredPlaylistItem[]> {
  if (items.length === 0 || items.every((i) => Boolean(i.publishedAt))) {
    return items;
  }
  const dateByVid = new Map<string, string>();
  if (opts?.playlistId) {
    try {
      const resp = await fetchWithBackoff(
        `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(opts.playlistId)}`,
        undefined,
        2,
        7000
      );
      if (resp.ok) {
        const map = parseAtomChannelOrPlaylistPublishedDates(await resp.text());
        map.forEach((v, k) => dateByVid.set(k, v));
      }
    } catch {
      // ignore atom lookup failure
    }
  }
  if (opts?.channelId) {
    try {
      const resp = await fetchWithBackoff(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(opts.channelId)}`,
        undefined,
        2,
        7000
      );
      if (resp.ok) {
        const map = parseAtomChannelOrPlaylistPublishedDates(await resp.text());
        map.forEach((v, k) => {
          if (!dateByVid.has(k)) dateByVid.set(k, v);
        });
      }
    } catch {
      // ignore channel atom failure
    }
  }

  for (const it of items) {
    if (!it.publishedAt && dateByVid.has(it.videoId)) {
      it.publishedAt = dateByVid.get(it.videoId) || '';
    }
  }

  // Fallback video page meta lookup (limited batch) for missing publishedAt when filtering promos
  const maxLookups = opts?.maxVideoPageLookups ?? 0;
  if (maxLookups > 0) {
    const missing = items.filter((i) => !i.publishedAt && i.videoId).slice(0, maxLookups);
    for (let i = 0; i < missing.length; i += 4) {
      const chunk = missing.slice(i, i + 4);
      await Promise.all(
        chunk.map(async (it) => {
          try {
            const resp = await fetchWithBackoff(
              `https://www.youtube.com/watch?v=${encodeURIComponent(it.videoId)}&hl=en`,
              {
                headers: {
                  'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                },
              },
              1,
              7000
            );
            if (!resp.ok) return;
            const html = await resp.text();
            const m =
              html.match(/<meta[^>]+itemprop=["']datePublished["'][^>]+content=["']([^"']+)["']/i) ||
              html.match(/"publishDate"\s*:\s*"(\d{4}-\d{2}-\d{2}[^"]*)"/i);
            if (m?.[1]) {
              it.publishedAt = m[1].trim();
            }
          } catch {
            // non-fatal
          }
        })
      );
    }
  }

  return items;
}

function extractChannelPlaylistsFromContainer(
  root: unknown,
  out: { playlists: DiscoveredChannelPlaylist[]; continuationTokens: string[] },
  fallbackChannelTitle: string
) {
  if (!root || typeof root !== 'object') return;
  if (Array.isArray(root)) {
    for (const child of root) {
      extractChannelPlaylistsFromContainer(child, out, fallbackChannelTitle);
    }
    return;
  }
  const obj = root as Record<string, unknown>;

  const rawPlaylist = (obj.playlistRenderer || obj.gridPlaylistRenderer) as
    | {
        playlistId?: string;
        title?: unknown;
        videoCountText?: unknown;
        thumbnail?: { thumbnails?: { url?: string }[] };
        thumbnails?: { thumbnails?: { url?: string }[] }[];
      }
    | undefined;
  if (rawPlaylist && typeof rawPlaylist === 'object' && rawPlaylist.playlistId) {
    const pid = String(rawPlaylist.playlistId).trim();
    const title = readYtText(rawPlaylist.title);
    if (pid && title) {
      const cls = classifyYouTubePlaylistTitle(title);
      if (cls.category === 'exclude') return;
      const thumbs =
        rawPlaylist.thumbnail?.thumbnails ||
        rawPlaylist.thumbnails?.[0]?.thumbnails ||
        [];
      const thumb = thumbs[thumbs.length - 1]?.url;
      const countText = readYtText(rawPlaylist.videoCountText).replace(/,/g, '');
      const countMatch = countText.match(/(\d+)/);
      out.playlists.push({
        playlistId: pid,
        playlistUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(pid)}`,
        title,
        channelTitle: fallbackChannelTitle,
        playlistKind: cls.category,
        ...(thumb ? { thumbnailUrl: cleanYouTubeThumbnailUrl(thumb) } : {}),
        ...(countMatch ? { itemCount: Number(countMatch[1]) } : {}),
      });
    }
    return;
  }

  if (obj.lockupViewModel && typeof obj.lockupViewModel === 'object') {
    const lvm = obj.lockupViewModel as {
      contentId?: string;
      contentType?: string;
      metadata?: { lockupMetadataViewModel?: { title?: { content?: string } } };
      contentImage?: {
        collectionThumbnailViewModel?: {
          primaryThumbnail?: {
            thumbnailViewModel?: { image?: { sources?: { url?: string }[] } };
          };
        };
      };
    };
    const pid = (lvm.contentId || '').trim();
    const title = lvm.metadata?.lockupMetadataViewModel?.title?.content?.trim() || '';
    const isPlaylist =
      lvm.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' ||
      pid.startsWith('PL') ||
      pid.startsWith('OLAK');
    if (pid && isPlaylist && title) {
      const cls = classifyYouTubePlaylistTitle(title);
      if (cls.category === 'exclude') return;
      const sources =
        lvm.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel
          ?.image?.sources || [];
      const thumb = sources[sources.length - 1]?.url;
      out.playlists.push({
        playlistId: pid,
        playlistUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(pid)}`,
        title,
        channelTitle: fallbackChannelTitle,
        playlistKind: cls.category,
        ...(thumb ? { thumbnailUrl: cleanYouTubeThumbnailUrl(thumb) } : {}),
      });
      return;
    }
  }

  if (obj.continuationItemViewModel && typeof obj.continuationItemViewModel === 'object') {
    const cvm = obj.continuationItemViewModel as {
      continuationCommand?: { innertubeCommand?: { continuationCommand?: { token?: string } } };
    };
    const tok = cvm.continuationCommand?.innertubeCommand?.continuationCommand?.token?.trim();
    if (tok) out.continuationTokens.push(tok);
    return;
  }

  if (obj.continuationItemRenderer && typeof obj.continuationItemRenderer === 'object') {
    const cir = obj.continuationItemRenderer as {
      continuationEndpoint?: { continuationCommand?: { token?: string } };
    };
    const tok = cir.continuationEndpoint?.continuationCommand?.token?.trim();
    if (tok) out.continuationTokens.push(tok);
    return;
  }

  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      extractChannelPlaylistsFromContainer(val, out, fallbackChannelTitle);
    }
  }
}

export async function discoverChannelDramaPlaylists(
  rawUrl: string
): Promise<{
  ok: boolean;
  channelId?: string;
  channelTitle: string;
  playlists: DiscoveredChannelPlaylist[];
  dramaPlaylists: DiscoveredChannelPlaylist[];
  moviePlaylists: DiscoveredChannelPlaylist[];
  ostPlaylists: DiscoveredChannelPlaylist[];
  promoPlaylists: DiscoveredChannelPlaylist[];
  excludedCount: number;
  error?: string;
}> {
  const clean = rawUrl.trim();
  const check = validateSafeExternalUrl(clean);
  if (!check.valid || !check.url) {
    return {
      ok: false,
      channelTitle: '',
      playlists: [],
      dramaPlaylists: [],
      moviePlaylists: [],
      ostPlaylists: [],
      promoPlaylists: [],
      excludedCount: 0,
      error: check.reason || 'Invalid channel or feed URL.',
    };
  }

  const u = check.url;
  const host = u.hostname.toLowerCase();
  if (!host.includes('youtube.com') && !host.includes('youtu.be')) {
    const pl: DiscoveredChannelPlaylist = {
      playlistId: `feed_${crypto.createHash('md5').update(clean).digest('hex').slice(0, 10)}`,
      playlistUrl: clean,
      title: 'Authorized Drama Playlist Feed',
      channelTitle: u.hostname,
      playlistKind: 'drama',
    };
    return {
      ok: true,
      channelTitle: u.hostname,
      playlists: [pl],
      dramaPlaylists: [pl],
      moviePlaylists: [],
      ostPlaylists: [],
      promoPlaylists: [],
      excludedCount: 0,
    };
  }

  const listParam = u.searchParams.get('list')?.trim();
  if (listParam) {
    const plUrl = `https://www.youtube.com/playlist?list=${encodeURIComponent(listParam)}`;
    const pl: DiscoveredChannelPlaylist = {
      playlistId: listParam,
      playlistUrl: plUrl,
      title: '',
      channelTitle: '',
      playlistKind: 'drama',
    };
    return {
      ok: true,
      channelTitle: '',
      playlists: [pl],
      dramaPlaylists: [pl],
      moviePlaylists: [],
      ostPlaylists: [],
      promoPlaylists: [],
      excludedCount: 0,
    };
  }

  const chMeta = await resolveChannelIdFromUrl(u);
  if (!chMeta.channelId) {
    return {
      ok: false,
      channelTitle: '',
      playlists: [],
      dramaPlaylists: [],
      moviePlaylists: [],
      ostPlaylists: [],
      promoPlaylists: [],
      excludedCount: 0,
      error: 'Could not identify a YouTube channel or playlist ID from that URL.',
    };
  }

  const ytKey = getConfiguredYouTubeApiKey();
  const seen = new Set<string>();
  const collected: DiscoveredChannelPlaylist[] = [];
  let excludedCount = 0;
  let resolvedChannelTitle = chMeta.channelTitle || '';

  if (ytKey) {
    let pageToken = '';
    let pageCount = 0;
    while (pageCount < 30) {
      const tokenQ = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
      try {
        const resp = await fetchGoogleApiWithRefererFallback(
          `https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&channelId=${encodeURIComponent(
            chMeta.channelId
          )}&maxResults=50${tokenQ}&key=${encodeURIComponent(ytKey)}`,
          10000
        );
        if (!resp.ok) break;
        const json = (await resp.json()) as {
          nextPageToken?: string;
          items?: {
            id?: string;
            snippet?: {
              title?: string;
              channelTitle?: string;
              thumbnails?: { maxres?: { url?: string }; high?: { url?: string }; medium?: { url?: string } };
            };
            contentDetails?: { itemCount?: number };
          }[];
        };
        for (const it of json.items || []) {
          const pid = it.id?.trim();
          const title = it.snippet?.title?.trim();
          if (!pid || !title || seen.has(pid)) continue;
          seen.add(pid);
          const cls = classifyYouTubePlaylistTitle(title);
          if (cls.category === 'exclude') {
            excludedCount += 1;
            continue;
          }
          if (!resolvedChannelTitle && it.snippet?.channelTitle) {
            resolvedChannelTitle = it.snippet.channelTitle;
          }
          const rawThumb =
            it.snippet?.thumbnails?.maxres?.url ||
            it.snippet?.thumbnails?.high?.url ||
            it.snippet?.thumbnails?.medium?.url;
          collected.push({
            playlistId: pid,
            playlistUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(pid)}`,
            title,
            channelTitle: it.snippet?.channelTitle || resolvedChannelTitle,
            playlistKind: cls.category,
            thumbnailUrl: rawThumb ? cleanYouTubeThumbnailUrl(rawThumb) : undefined,
            itemCount: it.contentDetails?.itemCount,
          });
        }
        pageToken = json.nextPageToken || '';
        pageCount += 1;
        if (!pageToken) break;
      } catch {
        break;
      }
    }
  }

  if (collected.length === 0) {
    try {
      const playlistsUrl = `https://www.youtube.com/channel/${encodeURIComponent(
        chMeta.channelId
      )}/playlists?hl=en`;
      const pageHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      };
      const resp = await fetchWithBackoff(playlistsUrl, { headers: pageHeaders }, 2, 12000);
      if (resp.ok) {
        const html = await resp.text();
        const initialData = extractJsonObjectAfterMarker(
          html,
          /(?:var\s+ytInitialData\s*=|window\["ytInitialData"\]\s*=)/
        ) as Record<string, unknown> | null;
        if (initialData) {
          const innertubeKey = html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/)?.[1] || '';
          const innertubeClientVersion =
            html.match(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([^"]+)"/)?.[1] || '2.20250101.00.00';
          const out = { playlists: [] as DiscoveredChannelPlaylist[], continuationTokens: [] as string[] };
          extractChannelPlaylistsFromContainer(initialData.contents || initialData, out, resolvedChannelTitle);
          for (const pl of out.playlists) {
            if (!seen.has(pl.playlistId)) {
              seen.add(pl.playlistId);
              const cls = classifyYouTubePlaylistTitle(pl.title);
              if (cls.category === 'exclude') {
                excludedCount += 1;
                continue;
              }
              collected.push({ ...pl, playlistKind: cls.category });
            }
          }
          let nextTok = out.continuationTokens[0] || '';
          const seenCont = new Set<string>();
          let pages = 0;
          while (nextTok && innertubeKey && !seenCont.has(nextTok) && pages < 25) {
            seenCont.add(nextTok);
            pages += 1;
            const cResp = await fetchWithBackoff(
              `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(innertubeKey)}&prettyPrint=false`,
              {
                method: 'POST',
                headers: { ...pageHeaders, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  context: {
                    client: {
                      clientName: 'WEB',
                      clientVersion: innertubeClientVersion,
                      hl: 'en',
                      gl: 'US',
                    },
                  },
                  continuation: nextTok,
                }),
              },
              2,
              10000
            );
            if (!cResp.ok) break;
            const cJson = (await cResp.json()) as Record<string, unknown>;
            const cOut = { playlists: [] as DiscoveredChannelPlaylist[], continuationTokens: [] as string[] };
            extractChannelPlaylistsFromContainer(cJson.onResponseReceivedActions || cJson, cOut, resolvedChannelTitle);
            for (const pl of cOut.playlists) {
              if (!seen.has(pl.playlistId)) {
                seen.add(pl.playlistId);
                const cls = classifyYouTubePlaylistTitle(pl.title);
                if (cls.category === 'exclude') {
                  excludedCount += 1;
                  continue;
                }
                collected.push({ ...pl, playlistKind: cls.category });
              }
            }
            nextTok = cOut.continuationTokens[0] || '';
          }
        }
      }
    } catch {
      // fall through
    }
  }

  const dramaPlaylists = collected.filter((p) => p.playlistKind === 'drama');
  const moviePlaylists = collected.filter((p) => p.playlistKind === 'movie');
  const ostPlaylists = collected.filter((p) => p.playlistKind === 'ost');
  const promoPlaylists = collected.filter((p) => p.playlistKind === 'promo');

  return {
    ok: collected.length > 0,
    channelId: chMeta.channelId,
    channelTitle: resolvedChannelTitle || 'Official Channel',
    playlists: collected,
    dramaPlaylists,
    moviePlaylists,
    ostPlaylists,
    promoPlaylists,
    excludedCount,
    error:
      collected.length === 0
        ? 'No complete drama, movie, OST, or promo playlists were found on this YouTube channel (Shorts and clip playlists are excluded).'
        : undefined,
  };
}

// Extract full video description from official YouTube watch page or Data API for metadata recovery
export async function fetchYouTubeVideoDescription(videoId: string): Promise<{
  description: string;
  channelTitle?: string;
  publishedAt?: string;
}> {
  const cleanId = videoId.trim();
  if (!/^[a-zA-Z0-9_-]{8,15}$/.test(cleanId)) {
    return { description: '' };
  }
  const ytKey = getConfiguredYouTubeApiKey();
  if (ytKey) {
    try {
      const apiResp = await fetchGoogleApiWithRefererFallback(
        `https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(
          cleanId
        )}&key=${encodeURIComponent(ytKey)}`,
        7000
      );
      if (apiResp.ok) {
        const j = (await apiResp.json()) as {
          items?: {
            snippet?: { description?: string; channelTitle?: string; publishedAt?: string };
          }[];
        };
        const snip = j.items?.[0]?.snippet;
        if (snip?.description) {
          return {
            description: snip.description.trim(),
            channelTitle: snip.channelTitle,
            publishedAt: snip.publishedAt,
          };
        }
      }
    } catch {
      // fall through to public watch page
    }
  }

  try {
    const resp = await fetchWithBackoff(
      `https://www.youtube.com/watch?v=${encodeURIComponent(cleanId)}&hl=en`,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      },
      1,
      8000
    );
    if (!resp.ok) return { description: '' };
    const html = await resp.text();
    const playerData = extractJsonObjectAfterMarker(
      html,
      /(?:var\s+ytInitialPlayerResponse\s*=|window\["ytInitialPlayerResponse"\]\s*=)/
    ) as {
      videoDetails?: { shortDescription?: string; author?: string };
      microformat?: { playerMicroformatRenderer?: { publishDate?: string; ownerChannelName?: string } };
    } | null;
    const desc = playerData?.videoDetails?.shortDescription?.trim() || '';
    const author =
      playerData?.videoDetails?.author ||
      playerData?.microformat?.playerMicroformatRenderer?.ownerChannelName;
    const pub = playerData?.microformat?.playerMicroformatRenderer?.publishDate;
    return {
      description: desc,
      channelTitle: author,
      publishedAt: pub,
    };
  } catch {
    return { description: '' };
  }
}

// Re-export unified verified metadata lookup preserving existing symbol name
export async function lookupOfficialTmdbMetadata(
  query: string,
  type: 'tv' | 'movie' = 'tv',
  opts?: { year?: number; channel?: string }
): Promise<MetadataLookupResponse> {
  return lookupVerifiedDramaMetadata(query, type, opts);
}
