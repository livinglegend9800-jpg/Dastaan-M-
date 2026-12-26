import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  MediaContent,
  MediaSourceCategory,
  MediaSourceIntegrationType,
  MediaSourceRecord,
} from '../src/types';
import { type AppStoreData, loadStore, saveStore, withStoreLock } from './store';

const NOW_ISO = () => new Date().toISOString();

function makeDefaultSources(): MediaSourceRecord[] {
  const ts = NOW_ISO();
  const base = (
    id: string,
    name: string,
    category: MediaSourceCategory,
    officialWebsite: string,
    integrationType: MediaSourceIntegrationType,
    priority: number,
    opts: {
      apiEndpoint?: string;
      requiresCredentials?: boolean;
      apiKeyEnvVar?: string;
      metadataTypes: string[];
      imageTypes: string[];
      attributionRequirement: string;
      usageRestrictions: string;
      notes?: string;
      status: MediaSourceRecord['status'];
    }
  ): MediaSourceRecord => ({
    id,
    name,
    category,
    officialWebsite,
    apiEndpoint: opts.apiEndpoint,
    integrationType,
    requiresCredentials: Boolean(opts.requiresCredentials),
    apiKeyEnvVar: opts.apiKeyEnvVar,
    hasApiKey: opts.apiKeyEnvVar ? Boolean(process.env[opts.apiKeyEnvVar]) : false,
    enabled: opts.status !== 'restricted',
    priority,
    metadataTypes: opts.metadataTypes,
    imageTypes: opts.imageTypes,
    attributionRequirement: opts.attributionRequirement,
    usageRestrictions: opts.usageRestrictions,
    notes: opts.notes,
    status: opts.status,
    isSystemDefault: true,
    updatedAt: ts,
  });

  return [
    // A. Official Pakistani TV Channels & Production Companies
    base('src_geo', 'Geo Entertainment (Har Pal Geo)', 'pakistani_channel', 'https://harpalgeo.tv', 'authorized_website', 1, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'description', 'release_date'],
      imageTypes: ['drama_poster', 'banner', 'cast_photo', 'ost_artwork'],
      attributionRequirement: 'Credit Har Pal Geo / Geo Entertainment',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission before commercial redistribution.',
      status: 'active',
    }),
    base('src_green', 'Green Entertainment', 'pakistani_channel', 'https://greenentertainment.tv', 'authorized_website', 2, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'description', 'release_date'],
      imageTypes: ['drama_poster', 'banner', 'cast_photo', 'ost_artwork'],
      attributionRequirement: 'Credit Green Entertainment',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission before commercial redistribution.',
      status: 'active',
    }),
    base('src_hum', 'HUM TV / HUM Network', 'pakistani_channel', 'https://hum.tv', 'authorized_website', 3, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'description', 'release_date'],
      imageTypes: ['drama_poster', 'banner', 'cast_photo', 'ost_artwork'],
      attributionRequirement: 'Credit HUM TV / HUM Network',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_ary_digital', 'ARY Digital', 'pakistani_channel', 'https://arydigital.tv', 'authorized_website', 4, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'description', 'release_date'],
      imageTypes: ['drama_poster', 'banner', 'cast_photo', 'ost_artwork'],
      attributionRequirement: 'Credit ARY Digital',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_ary_films', 'ARY Films', 'production_company', 'https://aryfilms.com', 'authorized_website', 5, {
      metadataTypes: ['movie_details', 'cast', 'crew', 'release_date'],
      imageTypes: ['movie_poster', 'banner'],
      attributionRequirement: 'Credit ARY Films',
      usageRestrictions: 'Official studio artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_express', 'Express Entertainment', 'pakistani_channel', 'https://expressentertainment.tv', 'authorized_website', 6, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'description'],
      imageTypes: ['drama_poster', 'banner', 'ost_artwork'],
      attributionRequirement: 'Credit Express Entertainment',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_ptv', 'PTV Home / Pakistan Television', 'pakistani_channel', 'https://ptv.com.pk', 'authorized_website', 7, {
      metadataTypes: ['drama_details', 'schedule', 'cast', 'release_date'],
      imageTypes: ['drama_poster', 'banner'],
      attributionRequirement: 'Credit Pakistan Television Corporation (PTV)',
      usageRestrictions: 'Official broadcaster artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_youtube_official', 'Official YouTube Channels & Data API', 'pakistani_channel', 'https://www.youtube.com', 'official_api', 8, {
      apiEndpoint: 'https://www.googleapis.com/youtube/v3',
      requiresCredentials: true,
      apiKeyEnvVar: 'YOUTUBE_API_KEY',
      metadataTypes: ['episodes', 'playlists', 'ost_tracks', 'promos', 'descriptions', 'release_date'],
      imageTypes: ['episode_thumbnail', 'ost_artwork', 'movie_poster'],
      attributionRequirement: 'Embed official player & credit channel',
      usageRestrictions: 'Respect YouTube Terms of Service; never download/rehost copyrighted video.',
      status: process.env.YOUTUBE_API_KEY ? 'active' : 'needs_credentials',
    }),
    base('src_7th_sky', '7th Sky Entertainment', 'production_company', 'https://7thsky.biz', 'authorized_website', 9, {
      metadataTypes: ['drama_details', 'cast', 'crew', 'description'],
      imageTypes: ['drama_poster', 'banner'],
      attributionRequirement: 'Credit 7th Sky Entertainment',
      usageRestrictions: 'Production house artwork; verify reuse permission.',
      status: 'active',
    }),
    base('src_md_productions', 'Momina Duraid Productions', 'production_company', 'https://hum.tv', 'manual_owner', 10, {
      metadataTypes: ['drama_details', 'cast', 'crew'],
      imageTypes: ['drama_poster', 'banner'],
      attributionRequirement: 'Credit MD Productions',
      usageRestrictions: 'Manual verification required.',
      status: 'discovery_only',
    }),

    // B. Entertainment Databases & Metadata APIs
    base('src_tvmaze', 'TVmaze (also listed as "TV M AZ")', 'entertainment_database', 'https://www.tvmaze.com', 'public_metadata', 11, {
      apiEndpoint: 'https://api.tvmaze.com',
      requiresCredentials: false,
      metadataTypes: ['drama_details', 'cast', 'crew', 'schedule', 'description', 'release_date', 'episodes'],
      imageTypes: ['drama_poster', 'cast_photo', 'banner'],
      attributionRequirement: 'Data & images courtesy of TVmaze (CC BY-SA)',
      usageRestrictions: 'Verified identity for previously supplied name "TV M AZ". Public rate-limited REST API.',
      notes: 'Actively wired into cast recovery, poster recovery, and drama metadata enrichment.',
      status: 'active',
    }),
    base('src_wikidata', 'Wikidata', 'entertainment_database', 'https://www.wikidata.org', 'public_metadata', 12, {
      apiEndpoint: 'https://www.wikidata.org/w/api.php',
      requiresCredentials: false,
      metadataTypes: ['cast', 'crew', 'external_ids', 'release_date', 'director', 'writer', 'producer'],
      imageTypes: ['cast_photo', 'drama_poster'],
      attributionRequirement: 'Wikidata (CC0 structured data; P18 images follow Wikimedia Commons license)',
      usageRestrictions: 'Free public API; respect User-Agent and rate limits.',
      status: 'active',
    }),
    base('src_wikipedia', 'Wikipedia (EN & Multilingual)', 'entertainment_database', 'https://en.wikipedia.org', 'public_metadata', 13, {
      apiEndpoint: 'https://en.wikipedia.org/w/api.php',
      requiresCredentials: false,
      metadataTypes: ['drama_details', 'movie_details', 'cast', 'crew', 'actor_bio', 'schedule', 'release_date'],
      imageTypes: ['drama_poster', 'movie_poster', 'cast_photo'],
      attributionRequirement: 'Wikipedia / CC BY-SA (check per-image license; fair-use posters are restricted)',
      usageRestrictions: 'Never store Wikipedia fair-use posters as unrestricted commercial assets.',
      status: 'active',
    }),
    base('src_commons', 'Wikimedia Commons', 'entertainment_database', 'https://commons.wikimedia.org', 'public_metadata', 14, {
      apiEndpoint: 'https://commons.wikimedia.org/w/api.php',
      requiresCredentials: false,
      metadataTypes: ['actor_bio', 'external_ids'],
      imageTypes: ['cast_photo', 'banner'],
      attributionRequirement: 'Per-file license (CC BY / CC BY-SA / Public Domain)',
      usageRestrictions: 'Always preserve author attribution and license metadata.',
      status: 'active',
    }),
    base('src_imdb', 'IMDb (Public Suggestion Metadata)', 'entertainment_database', 'https://www.imdb.com', 'public_metadata', 15, {
      apiEndpoint: 'https://v3.sg.media-imdb.com/suggestion',
      requiresCredentials: false,
      metadataTypes: ['drama_details', 'movie_details', 'cast', 'release_year', 'external_ids'],
      imageTypes: ['drama_poster', 'movie_poster', 'cast_photo'],
      attributionRequirement: 'Credit IMDb metadata reference',
      usageRestrictions: 'Public suggestion endpoint only (no official free REST API; respect IMDb terms).',
      status: 'active',
    }),
    base('src_tmdb', 'TMDB — The Movie Database', 'entertainment_database', 'https://www.themoviedb.org', 'official_api', 16, {
      apiEndpoint: 'https://api.themoviedb.org/3',
      requiresCredentials: true,
      apiKeyEnvVar: 'TMDB_API_KEY',
      metadataTypes: ['drama_details', 'movie_details', 'cast', 'crew', 'actor_bio', 'release_date', 'episodes'],
      imageTypes: ['drama_poster', 'movie_poster', 'cast_photo', 'banner'],
      attributionRequirement: 'Required: "This product uses the TMDB API but is not endorsed or certified by TMDB."',
      usageRestrictions: 'Requires valid TMDB API key; non-commercial or commercial terms apply.',
      status: process.env.TMDB_API_KEY ? 'active' : 'needs_credentials',
    }),
    base('src_thetvdb', 'TheTVDB', 'entertainment_database', 'https://thetvdb.com', 'official_api', 17, {
      apiEndpoint: 'https://api4.thetvdb.com/v4',
      requiresCredentials: true,
      apiKeyEnvVar: 'TVDB_API_KEY',
      metadataTypes: ['drama_details', 'cast', 'crew', 'episodes', 'schedule'],
      imageTypes: ['drama_poster', 'banner', 'cast_photo'],
      attributionRequirement: 'Credit TheTVDB',
      usageRestrictions: 'Requires v4 API key & active subscription/licensing for commercial use.',
      status: process.env.TVDB_API_KEY ? 'active' : 'needs_credentials',
    }),
    base('src_tvguide', 'TV Guide', 'entertainment_database', 'https://www.tvguide.com', 'search_discovery', 18, {
      metadataTypes: ['drama_details', 'schedule', 'cast'],
      imageTypes: ['drama_poster'],
      attributionRequirement: 'Reference verification only',
      usageRestrictions: 'No open public API; discovery/verification only.',
      status: 'discovery_only',
    }),
    base('src_rottentomatoes', 'Rotten Tomatoes', 'entertainment_database', 'https://www.rottentomatoes.com', 'search_discovery', 19, {
      metadataTypes: ['movie_details', 'cast', 'release_date'],
      imageTypes: ['movie_poster'],
      attributionRequirement: 'Reference verification only',
      usageRestrictions: 'No open public API; discovery/verification only.',
      status: 'discovery_only',
    }),

    // C. Pakistani Entertainment & News Publications (Discovery & Verification)
    base('src_somethinghaute', 'Something Haute', 'pakistani_publication', 'https://www.somethinghaute.com', 'search_discovery', 20, {
      metadataTypes: ['drama_details', 'cast', 'schedule', 'actor_bio', 'interviews'],
      imageTypes: ['cast_photo', 'drama_poster'],
      attributionRequirement: 'Credit photographer & Something Haute (permission required for reuse)',
      usageRestrictions: 'Editorial publication; search/verification only unless reuse permission obtained.',
      status: 'discovery_only',
    }),
    base('src_galaxylollywood', 'Galaxy Lollywood', 'pakistani_publication', 'https://galaxylollywood.com', 'search_discovery', 21, {
      metadataTypes: ['movie_details', 'drama_details', 'cast', 'release_date'],
      imageTypes: ['movie_poster', 'cast_photo'],
      attributionRequirement: 'Credit Galaxy Lollywood (permission required for reuse)',
      usageRestrictions: 'Editorial publication; search/verification only.',
      status: 'discovery_only',
    }),
    base('src_dawn_images', 'Dawn Images', 'pakistani_publication', 'https://images.dawn.com', 'search_discovery', 22, {
      metadataTypes: ['drama_details', 'movie_details', 'cast', 'actor_bio', 'schedule'],
      imageTypes: ['cast_photo', 'drama_poster'],
      attributionRequirement: 'Credit Dawn Images (permission required for reuse)',
      usageRestrictions: 'Editorial publication; search/verification only.',
      status: 'discovery_only',
    }),
    base('src_reviewit', 'Reviewit.pk', 'pakistani_publication', 'https://reviewit.pk', 'search_discovery', 23, {
      metadataTypes: ['drama_details', 'cast', 'schedule', 'release_date'],
      imageTypes: ['drama_poster', 'cast_photo'],
      attributionRequirement: 'Credit Reviewit.pk (permission required for reuse)',
      usageRestrictions: 'Editorial publication; search/verification only.',
      status: 'discovery_only',
    }),
    base('src_youlin', 'Youlin Magazine', 'pakistani_publication', 'https://www.youlinmagazine.com', 'search_discovery', 24, {
      metadataTypes: ['drama_details', 'movie_details', 'actor_bio'],
      imageTypes: ['cast_photo'],
      attributionRequirement: 'Credit Youlin Magazine',
      usageRestrictions: 'Editorial publication; search/verification only.',
      status: 'discovery_only',
    }),
    base('src_hip', 'HIP in Pakistan', 'pakistani_publication', 'https://www.hipinpakistan.com', 'search_discovery', 25, {
      metadataTypes: ['drama_details', 'cast', 'schedule'],
      imageTypes: ['drama_poster', 'cast_photo'],
      attributionRequirement: 'Credit HIP in Pakistan',
      usageRestrictions: 'Editorial publication; search/verification only.',
      status: 'discovery_only',
    }),

    // D. Music & OST Metadata Sources
    base('src_musicbrainz', 'MusicBrainz', 'music_ost', 'https://musicbrainz.org', 'public_metadata', 26, {
      apiEndpoint: 'https://musicbrainz.org/ws/2',
      requiresCredentials: false,
      metadataTypes: ['ost_tracks', 'singer', 'release_date', 'credits'],
      imageTypes: [],
      attributionRequirement: 'MusicBrainz (CC0 core metadata; descriptive User-Agent required)',
      usageRestrictions: 'Rate limit: 1 req/sec.',
      status: 'active',
    }),
    base('src_coverartarchive', 'Cover Art Archive', 'music_ost', 'https://coverartarchive.org', 'public_metadata', 27, {
      apiEndpoint: 'https://coverartarchive.org',
      requiresCredentials: false,
      metadataTypes: ['ost_tracks'],
      imageTypes: ['ost_artwork'],
      attributionRequirement: 'Credit Cover Art Archive / MusicBrainz release',
      usageRestrictions: 'Free public API linked to MusicBrainz release MBIDs.',
      status: 'active',
    }),
    base('src_theaudiodb', 'TheAudioDB', 'music_ost', 'https://www.theaudiodb.com', 'official_api', 28, {
      apiEndpoint: 'https://www.theaudiodb.com/api/v1/json',
      requiresCredentials: true,
      apiKeyEnvVar: 'THEAUDIODB_API_KEY',
      metadataTypes: ['ost_tracks', 'singer', 'credits'],
      imageTypes: ['ost_artwork', 'cast_photo'],
      attributionRequirement: 'Credit TheAudioDB',
      usageRestrictions: 'Free test key has strict limits; API key required for production.',
      status: process.env.THEAUDIODB_API_KEY ? 'active' : 'needs_credentials',
    }),

    // E. Image Discovery Sources (Discovery Only — NEVER auto-copy without license check)
    base('src_google_images', 'Google Images (Discovery Only)', 'image_discovery', 'https://images.google.com', 'search_discovery', 29, {
      metadataTypes: ['discovery'],
      imageTypes: ['drama_poster', 'movie_poster', 'cast_photo', 'ost_artwork', 'banner'],
      attributionRequirement: 'Verify copyright & original publisher before use',
      usageRestrictions: 'Discovery tool only — does NOT grant download or redistribution rights.',
      status: 'discovery_only',
    }),
    base('src_bing_images', 'Bing Images (Discovery Only)', 'image_discovery', 'https://www.bing.com/images', 'search_discovery', 30, {
      metadataTypes: ['discovery'],
      imageTypes: ['drama_poster', 'movie_poster', 'cast_photo', 'ost_artwork', 'banner'],
      attributionRequirement: 'Verify copyright & original publisher before use',
      usageRestrictions: 'Discovery tool only — does NOT grant download or redistribution rights.',
      status: 'discovery_only',
    }),
  ];
}

function sanitizeForPublic(src: MediaSourceRecord, secrets?: Record<string, string>): MediaSourceRecord {
  const hasStoredKey = Boolean(secrets && secrets[src.id]);
  const hasEnvKey = Boolean(src.apiKeyEnvVar && process.env[src.apiKeyEnvVar]);
  return {
    ...src,
    hasApiKey: hasStoredKey || hasEnvKey,
  };
}

export function ensureDefaultMediaSources(store: AppStoreData): MediaSourceRecord[] {
  const defaults = makeDefaultSources();
  if (!Array.isArray(store.mediaSources) || store.mediaSources.length === 0) {
    store.mediaSources = defaults;
    return store.mediaSources;
  }
  const existingIds = new Set(store.mediaSources.map((s) => s.id));
  for (const d of defaults) {
    if (!existingIds.has(d.id)) {
      store.mediaSources.push(d);
    }
  }
  return store.mediaSources;
}

export function listMediaSources(): MediaSourceRecord[] {
  const store = loadStore();
  const list = ensureDefaultMediaSources(store);
  return [...list]
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
    .map((s) => sanitizeForPublic(s, store.sourceSecrets));
}

export function addMediaSource(
  payload: Partial<MediaSourceRecord> & { apiKey?: string }
): Promise<MediaSourceRecord> {
  return withStoreLock(() => {
    const store = loadStore();
    ensureDefaultMediaSources(store);
    const id = `src_custom_${crypto.randomBytes(5).toString('hex')}`;
    const name = String(payload.name || '').trim();
    const officialWebsite = String(payload.officialWebsite || '').trim();
    if (!name || !officialWebsite) {
      throw new Error('Source name and official website URL are required.');
    }
    const nowIso = NOW_ISO();
    const record: MediaSourceRecord = {
      id,
      name,
      category: payload.category || 'custom',
      officialWebsite,
      apiEndpoint: payload.apiEndpoint?.trim() || undefined,
      integrationType: payload.integrationType || 'manual_owner',
      requiresCredentials: Boolean(payload.requiresCredentials),
      apiKeyEnvVar: payload.apiKeyEnvVar?.trim() || undefined,
      hasApiKey: false,
      enabled: payload.enabled !== false,
      priority: Number.isFinite(Number(payload.priority)) ? Number(payload.priority) : (store.mediaSources!.length + 1),
      metadataTypes: Array.isArray(payload.metadataTypes) ? payload.metadataTypes : [],
      imageTypes: Array.isArray(payload.imageTypes) ? payload.imageTypes : [],
      attributionRequirement: String(payload.attributionRequirement || 'Credit original source').trim(),
      usageRestrictions: String(payload.usageRestrictions || 'Verify license before redistribution').trim(),
      notes: payload.notes?.trim() || undefined,
      status:
        payload.integrationType === 'search_discovery'
          ? 'discovery_only'
          : payload.requiresCredentials && !payload.apiKey?.trim()
            ? 'needs_credentials'
            : payload.enabled === false
              ? 'disabled'
              : 'active',
      isSystemDefault: false,
      updatedAt: nowIso,
    };
    if (payload.apiKey && payload.apiKey.trim()) {
      store.sourceSecrets = { ...(store.sourceSecrets || {}), [id]: payload.apiKey.trim() };
      record.hasApiKey = true;
    }
    store.mediaSources!.push(record);
    saveStore(store);
    return sanitizeForPublic(record, store.sourceSecrets);
  });
}

export function updateMediaSource(
  id: string,
  patch: Partial<MediaSourceRecord> & { apiKey?: string; clearApiKey?: boolean }
): Promise<MediaSourceRecord> {
  return withStoreLock(() => {
    const store = loadStore();
    ensureDefaultMediaSources(store);
    const idx = store.mediaSources!.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Source not found.');
    const cur = store.mediaSources![idx];
    const next: MediaSourceRecord = {
      ...cur,
      ...(patch.name !== undefined ? { name: String(patch.name).trim() || cur.name } : {}),
      ...(patch.category !== undefined ? { category: patch.category } : {}),
      ...(patch.officialWebsite !== undefined ? { officialWebsite: String(patch.officialWebsite).trim() || cur.officialWebsite } : {}),
      ...(patch.apiEndpoint !== undefined ? { apiEndpoint: patch.apiEndpoint?.trim() || undefined } : {}),
      ...(patch.integrationType !== undefined ? { integrationType: patch.integrationType } : {}),
      ...(patch.requiresCredentials !== undefined ? { requiresCredentials: Boolean(patch.requiresCredentials) } : {}),
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.priority !== undefined && Number.isFinite(Number(patch.priority)) ? { priority: Number(patch.priority) } : {}),
      ...(Array.isArray(patch.metadataTypes) ? { metadataTypes: patch.metadataTypes } : {}),
      ...(Array.isArray(patch.imageTypes) ? { imageTypes: patch.imageTypes } : {}),
      ...(patch.attributionRequirement !== undefined ? { attributionRequirement: String(patch.attributionRequirement).trim() } : {}),
      ...(patch.usageRestrictions !== undefined ? { usageRestrictions: String(patch.usageRestrictions).trim() } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes?.trim() || undefined } : {}),
      updatedAt: NOW_ISO(),
    };
    if (patch.clearApiKey && store.sourceSecrets) {
      delete store.sourceSecrets[id];
    } else if (patch.apiKey && patch.apiKey.trim()) {
      store.sourceSecrets = { ...(store.sourceSecrets || {}), [id]: patch.apiKey.trim() };
    }
    const hasKey = Boolean(
      (store.sourceSecrets && store.sourceSecrets[id]) ||
        (next.apiKeyEnvVar && process.env[next.apiKeyEnvVar])
    );
    next.hasApiKey = hasKey;
    if (!next.enabled) next.status = 'disabled';
    else if (next.integrationType === 'search_discovery') next.status = 'discovery_only';
    else if (next.requiresCredentials && !hasKey) next.status = 'needs_credentials';
    else next.status = 'active';
    store.mediaSources![idx] = next;
    saveStore(store);
    return sanitizeForPublic(next, store.sourceSecrets);
  });
}

export function deleteMediaSource(id: string): Promise<{ deleted: boolean }> {
  return withStoreLock(() => {
    const store = loadStore();
    ensureDefaultMediaSources(store);
    const cur = store.mediaSources!.find((s) => s.id === id);
    if (!cur) throw new Error('Source not found.');
    if (cur.isSystemDefault) {
      throw new Error('Default system sources cannot be deleted — disable them instead.');
    }
    store.mediaSources = store.mediaSources!.filter((s) => s.id !== id);
    if (store.sourceSecrets) delete store.sourceSecrets[id];
    saveStore(store);
    return { deleted: true };
  });
}

export async function testMediaSourceConnection(id: string): Promise<MediaSourceRecord> {
  const storeRead = loadStore();
  ensureDefaultMediaSources(storeRead);
  const src = storeRead.mediaSources!.find((s) => s.id === id);
  if (!src) throw new Error('Source not found.');
  const storedKey = storeRead.sourceSecrets?.[id] || (src.apiKeyEnvVar ? process.env[src.apiKeyEnvVar] : '');

  let testUrl = src.apiEndpoint || src.officialWebsite;
  if (src.id === 'src_tvmaze') testUrl = 'https://api.tvmaze.com/search/shows?q=tere+bin';
  if (src.id === 'src_wikipedia') testUrl = 'https://en.wikipedia.org/w/api.php?action=query&titles=Tere_Bin_(2022_TV_series)&format=json';
  if (src.id === 'src_wikidata') testUrl = 'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=Danish+Taimoor&language=en&format=json';
  if (src.id === 'src_imdb') testUrl = 'https://v3.sg.media-imdb.com/suggestion/t/tere_bin.json';
  if (src.id === 'src_musicbrainz') testUrl = 'https://musicbrainz.org/ws/2/artist?query=rahat+fateh+ali+khan&limit=1&fmt=json';
  if (src.id === 'src_commons') testUrl = 'https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=Pakistan&srlimit=1&format=json';
  if (src.id === 'src_coverartarchive') testUrl = 'https://coverartarchive.org/release/76df3287-6cda-33eb-8e9a-044b5e15ffdd';

  let status: 'ok' | 'warning' | 'error' = 'ok';
  let msg = '';
  let lastError: string | undefined;

  if (src.integrationType === 'search_discovery') {
    status = 'warning';
    msg = 'Discovery-only source (no open API). Verified URL configured.';
  } else if (src.requiresCredentials && !storedKey) {
    status = 'warning';
    msg = `Credentials missing${src.apiKeyEnvVar ? ` (${src.apiKeyEnvVar})` : ''}. Add API key to enable live queries.`;
  } else {
    try {
      const resp = await fetch(testUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(7000),
        headers: { 'User-Agent': 'DastaanMPlus/1.0 (https://dastaanmplus.app; media-audit)' },
      });
      if (resp.ok) {
        status = 'ok';
        msg = `Reachable (HTTP ${resp.status}).`;
      } else if (resp.status === 429 || resp.status === 403 || resp.status === 401) {
        status = 'warning';
        msg = `Responded HTTP ${resp.status} (rate limit or auth/bot protection).`;
        lastError = msg;
      } else {
        status = 'error';
        msg = `Unexpected HTTP ${resp.status}.`;
        lastError = msg;
      }
    } catch (err: unknown) {
      status = 'error';
      msg = err instanceof Error ? err.message : 'Network error';
      lastError = msg;
    }
  }

  return withStoreLock(() => {
    const store = loadStore();
    ensureDefaultMediaSources(store);
    const idx = store.mediaSources!.findIndex((s) => s.id === id);
    if (idx === -1) throw new Error('Source not found.');
    const cur = store.mediaSources![idx];
    const nowIso = NOW_ISO();
    const updated: MediaSourceRecord = {
      ...cur,
      lastTestedAt: nowIso,
      lastTestStatus: status,
      lastTestMessage: msg,
      ...(status === 'ok' ? { lastSuccessAt: nowIso, lastError: undefined } : { lastError }),
      updatedAt: nowIso,
    };
    store.mediaSources![idx] = updated;
    saveStore(store);
    return sanitizeForPublic(updated, store.sourceSecrets);
  });
}

export interface FullImageAuditReport {
  generatedAt: string;
  totals: {
    publishedDramas: number;
    publishedMovies: number;
    publishedOsts: number;
    banners: number;
    uniqueActors: number;
    totalImagesChecked: number;
    workingLocal: number;
    brokenLocal: number;
    missingPoster: number;
    youtubeFallbackCount: number;
    portraitVerifiedCount: number;
    missingCastCount: number;
    missingDescriptionCount: number;
    missingDirectorCount: number;
    missingReleaseYearCount: number;
    missingScheduleOnAirCount: number;
    actorsWithPhoto: number;
    actorsMissingPhoto: number;
  };
  ostAudit: Array<{
    id: string;
    title: string;
    channel: string;
    posterUrl: string;
    trackCount: number;
    isHealthy: boolean;
    issue?: string;
  }>;
  bannerAudit: Array<{
    id: string;
    title: string;
    channel: string;
    posterUrl: string;
    backdropUrl: string;
    castCount: number;
    hasDirector: boolean;
    isHealthy: boolean;
  }>;
  brokenItems: Array<{
    id: string;
    type: string;
    title: string;
    channel: string;
    posterUrl: string;
    issue: string;
  }>;
}

export function buildFullImageAndMetadataAudit(): FullImageAuditReport {
  const store = loadStore();
  const mediaDir = path.resolve(process.cwd(), 'data', 'media');
  const pub = store.content.filter((c) => c.isPublished !== false);
  const dramas = pub.filter((c) => c.type === 'drama');
  const movies = pub.filter((c) => c.type === 'movie');
  const osts = pub.filter((c) => c.type === 'ost');

  const localExists = (u?: string) => {
    if (!u || !u.startsWith('/api/media/files/')) return false;
    return fs.existsSync(path.join(mediaDir, path.basename(u)));
  };
  const isPlaceholder = (u?: string) =>
    !u || !u.trim() || /placeholder|no[-_]?image|default\.png|missing/i.test(u);

  let workingLocal = 0;
  let brokenLocal = 0;
  let missingPoster = 0;
  let youtubeFallbackCount = 0;
  let portraitVerifiedCount = 0;
  let missingCastCount = 0;
  let missingDescriptionCount = 0;
  let missingDirectorCount = 0;
  let missingReleaseYearCount = 0;
  let missingScheduleOnAirCount = 0;
  const brokenItems: FullImageAuditReport['brokenItems'] = [];

  for (const c of pub) {
    const p = c.posterUrl || '';
    if (isPlaceholder(p)) {
      missingPoster++;
      brokenItems.push({
        id: c.id,
        type: c.type,
        title: c.title,
        channel: c.channelOrStudio || 'Unknown',
        posterUrl: p,
        issue: 'Missing or placeholder poster URL',
      });
    } else if (p.startsWith('/api/media/files/')) {
      if (localExists(p)) workingLocal++;
      else {
        brokenLocal++;
        brokenItems.push({
          id: c.id,
          type: c.type,
          title: c.title,
          channel: c.channelOrStudio || 'Unknown',
          posterUrl: p,
          issue: 'Local image file missing on disk',
        });
      }
    } else if (/ytimg\.com|youtube\.com/i.test(p)) {
      youtubeFallbackCount++;
    } else if (/tvmaze|media-amazon|imdb|tmdb|wikimedia|wikipedia/i.test(p)) {
      portraitVerifiedCount++;
    }

    if (c.type === 'drama' || c.type === 'movie') {
      if (!c.cast || c.cast.length === 0) missingCastCount++;
      if (!c.description || c.description.trim().length < 15) missingDescriptionCount++;
      if (!c.director) missingDirectorCount++;
      if (!c.releaseYear) missingReleaseYearCount++;
      if (c.releaseStatus === 'on_air' && !c.broadcastSchedule) missingScheduleOnAirCount++;
    }
  }

  const ostAudit = osts.map((o: MediaContent) => {
    const trackCount = store.episodes.filter((e) => e.contentId === o.id && e.isPublished !== false).length;
    const p = o.posterUrl || '';
    const okLocal = p.startsWith('/api/media/files/') && localExists(p);
    const bad = isPlaceholder(p) || (p.startsWith('/api/media/files/') && !okLocal);
    return {
      id: o.id,
      title: o.title,
      channel: o.channelOrStudio || 'Unknown',
      posterUrl: p,
      trackCount,
      isHealthy: !bad,
      issue: bad ? 'Missing or broken OST artwork' : undefined,
    };
  });

  const bannerAudit = (store.bannerDramaIds || [])
    .map((id) => store.content.find((c) => c.id === id))
    .filter((c): c is MediaContent => Boolean(c))
    .map((c) => {
      const p = c.posterUrl || '';
      const ok = !isPlaceholder(p) && (!p.startsWith('/api/media/files/') || localExists(p));
      return {
        id: c.id,
        title: c.title,
        channel: c.channelOrStudio || 'Unknown',
        posterUrl: p,
        backdropUrl: c.backdropUrl || '',
        castCount: c.cast?.length || 0,
        hasDirector: Boolean(c.director),
        isHealthy: ok,
      };
    });

  const actors = Object.values(store.actorProfiles || {});
  const actorsWithPhoto = actors.filter((a) => Boolean(a.photoUrl)).length;

  return {
    generatedAt: NOW_ISO(),
    totals: {
      publishedDramas: dramas.length,
      publishedMovies: movies.length,
      publishedOsts: osts.length,
      banners: bannerAudit.length,
      uniqueActors: actors.length,
      totalImagesChecked: pub.length,
      workingLocal,
      brokenLocal,
      missingPoster,
      youtubeFallbackCount,
      portraitVerifiedCount,
      missingCastCount,
      missingDescriptionCount,
      missingDirectorCount,
      missingReleaseYearCount,
      missingScheduleOnAirCount,
      actorsWithPhoto,
      actorsMissingPhoto: actors.length - actorsWithPhoto,
    },
    ostAudit,
    bannerAudit,
    brokenItems: brokenItems.slice(0, 100),
  };
}
