import { cleanEnvSecret, validateSafeExternalUrl } from './security';

export interface CloudflareNormalizedVideo {
  uid: string;
  name: string;
  readyToStream: boolean;
  statusState: string;
  requireSignedURLs: boolean;
  hlsUrl: string;
  thumbnail: string;
  durationSeconds: number;
  created: string;
}

let cachedDiscoveredSubdomain = '';

export function isCloudflareConfigured(): boolean {
  return Boolean(
    cleanEnvSecret(process.env.CLOUDFLARE_ACCOUNT_ID) &&
      cleanEnvSecret(process.env.CLOUDFLARE_API_TOKEN)
  );
}

export function normalizeCfSubdomain(raw?: string): string {
  const cleanedRaw = cleanEnvSecret(raw);
  if (!cleanedRaw) return '';
  let clean = cleanedRaw.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!clean) return '';
  if (!clean.includes('.')) {
    clean = `${clean}.cloudflarestream.com`;
  }
  return clean;
}

export function extractCloudflareUid(input?: string): string {
  if (!input) return '';
  const trimmed = input.trim();
  if (/^[a-f0-9]{32}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  const urlMatch = trimmed.match(/\/([a-f0-9]{32})(?:\/|\?|$)/i);
  if (urlMatch) {
    return urlMatch[1].toLowerCase();
  }
  // Signed JWT playback URL or iframe URL could contain UID elsewhere; check 32-hex segment
  const anyHex = trimmed.match(/\b([a-f0-9]{32})\b/i);
  return anyHex ? anyHex[1].toLowerCase() : '';
}

function getCfCreds(): { accountId: string; apiToken: string } | null {
  const accountId = cleanEnvSecret(process.env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = cleanEnvSecret(process.env.CLOUDFLARE_API_TOKEN);
  if (!accountId || !apiToken) return null;
  return { accountId, apiToken };
}

export async function discoverCfSubdomain(): Promise<string> {
  const fromEnv = normalizeCfSubdomain(process.env.CLOUDFLARE_STREAM_SUBDOMAIN);
  if (fromEnv) return fromEnv;
  if (cachedDiscoveredSubdomain) return cachedDiscoveredSubdomain;

  const creds = getCfCreds();
  if (!creds) return 'videodelivery.net';

  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream?limit=1`,
      {
        headers: { Authorization: `Bearer ${creds.apiToken}` },
        signal: AbortSignal.timeout(7000),
      }
    );
    const data = (await resp.json()) as {
      success?: boolean;
      result?: { playback?: { hls?: string }; thumbnail?: string }[];
    };
    const sampleUrl = data.result?.[0]?.playback?.hls || data.result?.[0]?.thumbnail || '';
    if (sampleUrl) {
      const host = new URL(sampleUrl).host;
      if (host) {
        cachedDiscoveredSubdomain = host;
        return host;
      }
    }
  } catch {
    // fallback below
  }
  return 'videodelivery.net';
}

function buildHlsUrl(subdomain: string, uidOrToken: string): string {
  const host = subdomain || 'videodelivery.net';
  return `https://${host}/${uidOrToken}/manifest/video.m3u8`;
}

export async function listCloudflareVideos(limit = 50): Promise<{
  configured: boolean;
  subdomain: string;
  videos: CloudflareNormalizedVideo[];
  error?: string;
}> {
  const creds = getCfCreds();
  if (!creds) {
    return {
      configured: false,
      subdomain: '',
      videos: [],
      error: 'Cloudflare Stream credentials are not configured.',
    };
  }

  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream?limit=${Math.min(100, Math.max(1, limit))}`,
      {
        headers: { Authorization: `Bearer ${creds.apiToken}` },
        signal: AbortSignal.timeout(10000),
      }
    );
    const data = (await resp.json()) as {
      success?: boolean;
      errors?: { message: string }[];
      result?: {
        uid: string;
        meta?: { name?: string };
        readyToStream?: boolean;
        status?: { state?: string };
        requireSignedURLs?: boolean;
        playback?: { hls?: string };
        thumbnail?: string;
        duration?: number;
        created?: string;
      }[];
    };

    if (!resp.ok || !data.success) {
      return {
        configured: true,
        subdomain: await discoverCfSubdomain(),
        videos: [],
        error: data.errors?.[0]?.message || `Cloudflare API returned HTTP ${resp.status}`,
      };
    }

    const envSub = normalizeCfSubdomain(process.env.CLOUDFLARE_STREAM_SUBDOMAIN);
    const firstPlayback = data.result?.find((v) => v.playback?.hls)?.playback?.hls;
    if (!envSub && firstPlayback) {
      try {
        cachedDiscoveredSubdomain = new URL(firstPlayback).host;
      } catch {
        // ignore
      }
    }
    const subdomain = envSub || cachedDiscoveredSubdomain || 'videodelivery.net';

    const videos: CloudflareNormalizedVideo[] = (data.result || []).map((v) => ({
      uid: v.uid,
      name: v.meta?.name || v.uid,
      readyToStream: Boolean(v.readyToStream),
      statusState: v.status?.state || (v.readyToStream ? 'ready' : 'processing'),
      requireSignedURLs: Boolean(v.requireSignedURLs),
      hlsUrl: v.playback?.hls || buildHlsUrl(subdomain, v.uid),
      thumbnail:
        v.thumbnail || `https://${subdomain}/${v.uid}/thumbnails/thumbnail.jpg`,
      durationSeconds: Number(v.duration || 0),
      created: v.created || '',
    }));

    return { configured: true, subdomain, videos };
  } catch {
    return {
      configured: true,
      subdomain: '',
      videos: [],
      error: 'Unable to reach Cloudflare Stream API.',
    };
  }
}

export async function getCloudflareVideoPlayback(uidInput: string): Promise<{
  ok: boolean;
  uid: string;
  name?: string;
  readyToStream: boolean;
  statusState: string;
  requireSignedURLs: boolean;
  hlsUrl: string;
  thumbnail: string;
  durationSeconds: number;
  error?: string;
}> {
  const uid = extractCloudflareUid(uidInput);
  const creds = getCfCreds();
  if (!uid) {
    return {
      ok: false,
      uid: '',
      readyToStream: false,
      statusState: 'invalid',
      requireSignedURLs: false,
      hlsUrl: '',
      thumbnail: '',
      durationSeconds: 0,
      error: 'Invalid Cloudflare Stream video UID.',
    };
  }
  if (!creds) {
    return {
      ok: false,
      uid,
      readyToStream: false,
      statusState: 'unconfigured',
      requireSignedURLs: false,
      hlsUrl: '',
      thumbnail: '',
      durationSeconds: 0,
      error: 'Cloudflare Stream credentials are not configured on this server.',
    };
  }

  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream/${uid}`,
      {
        headers: { Authorization: `Bearer ${creds.apiToken}` },
        signal: AbortSignal.timeout(9000),
      }
    );
    const data = (await resp.json()) as {
      success?: boolean;
      errors?: { message: string }[];
      result?: {
        uid: string;
        meta?: { name?: string };
        readyToStream?: boolean;
        status?: { state?: string; errorReasonText?: string };
        requireSignedURLs?: boolean;
        playback?: { hls?: string };
        thumbnail?: string;
        duration?: number;
      };
    };

    if (!resp.ok || !data.success || !data.result) {
      return {
        ok: false,
        uid,
        readyToStream: false,
        statusState: 'error',
        requireSignedURLs: false,
        hlsUrl: '',
        thumbnail: '',
        durationSeconds: 0,
        error: data.errors?.[0]?.message || 'Cloudflare Stream video not found.',
      };
    }

    const v = data.result;
    let subdomain = normalizeCfSubdomain(process.env.CLOUDFLARE_STREAM_SUBDOMAIN);
    if (!subdomain && v.playback?.hls) {
      try {
        subdomain = new URL(v.playback.hls).host;
        cachedDiscoveredSubdomain = subdomain;
      } catch {
        // ignore
      }
    }
    if (!subdomain) {
      subdomain = await discoverCfSubdomain();
    }

    let hlsUrl = v.playback?.hls || buildHlsUrl(subdomain, v.uid);

    // Mint a short-lived playback token server-side if Signed URLs are required
    if (v.requireSignedURLs) {
      try {
        const tokenResp = await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream/${v.uid}/token`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${creds.apiToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              exp: Math.floor(Date.now() / 1000) + 6 * 60 * 60,
            }),
            signal: AbortSignal.timeout(7000),
          }
        );
        const tokenJson = (await tokenResp.json()) as {
          success?: boolean;
          result?: { token?: string };
        };
        if (tokenJson.success && tokenJson.result?.token) {
          hlsUrl = buildHlsUrl(subdomain, tokenJson.result.token);
        }
      } catch {
        // Fall back to base URL if token call temporarily fails
      }
    }

    const state = v.status?.state || (v.readyToStream ? 'ready' : 'processing');
    return {
      ok: true,
      uid: v.uid,
      name: v.meta?.name || v.uid,
      readyToStream: Boolean(v.readyToStream),
      statusState: state,
      requireSignedURLs: Boolean(v.requireSignedURLs),
      hlsUrl,
      thumbnail:
        v.thumbnail || `https://${subdomain}/${v.uid}/thumbnails/thumbnail.jpg`,
      durationSeconds: Number(v.duration || 0),
      ...(v.status?.errorReasonText ? { error: v.status.errorReasonText } : {}),
    };
  } catch {
    return {
      ok: false,
      uid,
      readyToStream: false,
      statusState: 'network_error',
      requireSignedURLs: false,
      hlsUrl: '',
      thumbnail: '',
      durationSeconds: 0,
      error: 'Unable to reach Cloudflare Stream API.',
    };
  }
}

export async function createCloudflareDirectUpload(params: {
  name?: string;
  maxDurationSeconds?: number;
}) {
  const creds = getCfCreds();
  if (!creds) {
    return {
      ok: false,
      configured: false,
      error:
        'Cloudflare Stream is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in server environment secrets.',
    };
  }
  const maxDurationSeconds = Math.min(21600, Math.max(60, Number(params.maxDurationSeconds || 7200)));
  const cleanName = typeof params.name === 'string' && params.name.trim() ? params.name.trim().slice(0, 120) : 'Dastaan M+ Upload';

  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream/direct_upload`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          maxDurationSeconds,
          meta: { name: cleanName },
          requireSignedURLs: false,
        }),
        signal: AbortSignal.timeout(10000),
      }
    );
    const data = (await resp.json()) as {
      success?: boolean;
      result?: { uploadURL: string; uid: string };
      errors?: { message: string }[];
    };
    if (!resp.ok || !data.success || !data.result) {
      return {
        ok: false,
        configured: true,
        error: data.errors?.[0]?.message || 'Cloudflare Stream direct upload request failed.',
      };
    }

    const subdomain = await discoverCfSubdomain();
    return {
      ok: true,
      configured: true,
      uploadURL: data.result.uploadURL,
      uid: data.result.uid,
      hlsUrl: buildHlsUrl(subdomain, data.result.uid),
      thumbnail: `https://${subdomain}/${data.result.uid}/thumbnails/thumbnail.jpg`,
    };
  } catch {
    return {
      ok: false,
      configured: true,
      error: 'Unable to reach Cloudflare Stream API.',
    };
  }
}

export async function deleteCloudflareVideo(uidInput: string): Promise<{
  ok: boolean;
  uid: string;
  configured: boolean;
  error?: string;
}> {
  const uid = extractCloudflareUid(uidInput);
  const creds = getCfCreds();
  if (!uid) {
    return { ok: false, uid: '', configured: Boolean(creds), error: 'Invalid Cloudflare Stream video UID.' };
  }
  if (!creds) {
    return {
      ok: false,
      uid,
      configured: false,
      error: 'Cloudflare Stream credentials are not configured on this server.',
    };
  }
  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream/${uid}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${creds.apiToken}` },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!resp.ok) {
      let msg = `Cloudflare delete returned HTTP ${resp.status}`;
      try {
        const j = (await resp.json()) as { errors?: { message: string }[] };
        if (j.errors?.[0]?.message) msg = j.errors[0].message;
      } catch {
        // ignore parse error
      }
      return { ok: false, uid, configured: true, error: msg };
    }
    return { ok: true, uid, configured: true };
  } catch {
    return { ok: false, uid, configured: true, error: 'Unable to reach Cloudflare Stream API.' };
  }
}

export async function copyUrlToCloudflareStream(params: {
  url: string;
  name?: string;
}) {
  const creds = getCfCreds();
  if (!creds) {
    return {
      ok: false,
      configured: false,
      error:
        'Cloudflare Stream is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in server secrets.',
    };
  }

  const check = validateSafeExternalUrl(params.url);
  if (!check.valid || !check.url) {
    return {
      ok: false,
      configured: true,
      error: check.reason || 'Invalid video URL.',
    };
  }

  const host = check.url.hostname.toLowerCase();
  if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('instagram.com')) {
    return {
      ok: false,
      configured: true,
      error:
        'Social/webpage URLs (like YouTube or Instagram) cannot be copied directly into Cloudflare Stream. Provide a direct media file URL (.mp4, .mov, .mkv, .webm) or use the official YouTube embed mode.',
    };
  }

  // Verify the URL does not return an HTML webpage before asking Cloudflare to pull it
  try {
    const headResp = await fetch(check.url.toString(), {
      method: 'HEAD',
      signal: AbortSignal.timeout(6000),
    });
    const contentType = (headResp.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      return {
        ok: false,
        configured: true,
        error: 'The provided URL returned an HTML webpage instead of a direct video file.',
      };
    }
    if (headResp.status >= 400 && headResp.status !== 405 && headResp.status !== 501) {
      return {
        ok: false,
        configured: true,
        error: `Source URL returned HTTP ${headResp.status} and cannot be transferred.`,
      };
    }
  } catch {
    // Allow Cloudflare edge to attempt pull if local HEAD timed out or blocked
  }

  try {
    const resp = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${creds.accountId}/stream/copy`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${creds.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          url: check.url.toString(),
          meta: {
            name:
              typeof params.name === 'string' && params.name.trim()
                ? params.name.trim().slice(0, 120)
                : 'Dastaan M+ Asset',
          },
          requireSignedURLs: false,
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = (await resp.json()) as {
      success?: boolean;
      result?: {
        uid: string;
        readyToStream?: boolean;
        status?: { state?: string };
        thumbnail?: string;
        playback?: { hls?: string; dash?: string };
      };
      errors?: { message: string }[];
    };
    if (!resp.ok || !data.success || !data.result) {
      return {
        ok: false,
        configured: true,
        error: data.errors?.[0]?.message || 'Cloudflare Stream import failed.',
      };
    }
    const subdomain = await discoverCfSubdomain();
    const hlsUrl = data.result.playback?.hls || buildHlsUrl(subdomain, data.result.uid);
    return {
      ok: true,
      configured: true,
      uid: data.result.uid,
      hlsUrl,
      thumbnail:
        data.result.thumbnail || `https://${subdomain}/${data.result.uid}/thumbnails/thumbnail.jpg`,
      readyToStream: Boolean(data.result.readyToStream),
      statusState: data.result.status?.state || 'queued',
    };
  } catch {
    return {
      ok: false,
      configured: true,
      error: 'Unable to reach Cloudflare Stream API.',
    };
  }
}

export async function validateVideoSource(source: {
  kind?: string;
  url?: string;
  cloudflareVideoId?: string;
}): Promise<{
  playable: boolean;
  statusLabel: string;
  resolvedUrl: string;
  cloudflareVideoId?: string;
  thumbnail?: string;
  durationMinutes?: number;
  details: string;
}> {
  const kind = source?.kind || 'none';
  const rawUrl = (source?.url || '').trim();
  const cfUid = extractCloudflareUid(source?.cloudflareVideoId || rawUrl);

  if (kind === 'none' || (!rawUrl && !cfUid)) {
    return {
      playable: false,
      statusLabel: 'Not Configured',
      resolvedUrl: '',
      details: 'No playback URL or Cloudflare Stream video ID attached yet.',
    };
  }

  if (kind === 'cloudflare_stream' || (!rawUrl && cfUid) || (cfUid && rawUrl.includes('cloudflarestream.com'))) {
    if (!isCloudflareConfigured()) {
      const urlCheck = rawUrl ? validateSafeExternalUrl(rawUrl) : { valid: false };
      return {
        playable: Boolean(urlCheck.valid),
        statusLabel: urlCheck.valid ? 'HLS URL Provided' : 'Cloudflare Unconfigured',
        resolvedUrl: rawUrl,
        cloudflareVideoId: cfUid || undefined,
        details: urlCheck.valid
          ? 'External Cloudflare HLS URL detected (backend API credentials optional for public URLs).'
          : 'Configure Cloudflare API credentials to resolve Video ID.',
      };
    }

    const cfStatus = await getCloudflareVideoPlayback(cfUid || rawUrl);
    if (!cfStatus.ok) {
      return {
        playable: false,
        statusLabel: 'Asset Not Found',
        resolvedUrl: rawUrl,
        cloudflareVideoId: cfUid || undefined,
        details: cfStatus.error || 'Could not locate this Cloudflare Stream asset.',
      };
    }
    return {
      playable: cfStatus.readyToStream,
      statusLabel: cfStatus.readyToStream ? 'Configured & Playable' : `Processing (${cfStatus.statusState})`,
      resolvedUrl: cfStatus.hlsUrl,
      cloudflareVideoId: cfStatus.uid,
      thumbnail: cfStatus.thumbnail,
      durationMinutes: cfStatus.durationSeconds > 0 ? Math.round(cfStatus.durationSeconds / 60) : undefined,
      details: cfStatus.readyToStream
        ? `Cloudflare Stream asset ready (${cfStatus.requireSignedURLs ? 'Signed HLS' : 'Adaptive HLS'}).`
        : `Cloudflare Stream state: ${cfStatus.statusState}.`,
    };
  }

  if (kind === 'embed') {
    const check = validateSafeExternalUrl(rawUrl);
    if (!check.valid || !check.url) {
      return {
        playable: false,
        statusLabel: 'Invalid URL',
        resolvedUrl: '',
        details: check.reason || 'Embed URL is invalid.',
      };
    }
    const host = check.url.hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('youtube-nocookie.com')) {
      let vid = check.url.searchParams.get('v') || '';
      if (!vid && host.includes('youtu.be')) vid = check.url.pathname.slice(1).split('/')[0];
      if (!vid && check.url.pathname.includes('/embed/')) {
        vid = check.url.pathname.split('/embed/')[1]?.split('/')[0] || '';
      }
      const embedUrl = vid ? `https://www.youtube-nocookie.com/embed/${vid}` : check.url.toString();
      return {
        playable: Boolean(vid || check.url.pathname.includes('/embed/')),
        statusLabel: 'Official Embed Ready',
        resolvedUrl: embedUrl,
        thumbnail: vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : undefined,
        details: 'Verified YouTube official embed player URL.',
      };
    }
    return {
      playable: true,
      statusLabel: 'Embed URL Ready',
      resolvedUrl: check.url.toString(),
      details: 'Permitted iframe embed URL verified.',
    };
  }

  // HLS / MP4 external stream check
  const check = validateSafeExternalUrl(rawUrl);
  if (!check.valid || !check.url) {
    return {
      playable: false,
      statusLabel: 'Invalid URL',
      resolvedUrl: '',
      details: check.reason || 'Stream URL is invalid or blocked.',
    };
  }

  try {
    let resp = await fetch(check.url.toString(), {
      method: 'HEAD',
      signal: AbortSignal.timeout(6500),
    });
    if (resp.status === 405 || resp.status === 501) {
      resp = await fetch(check.url.toString(), {
        method: 'GET',
        headers: { Range: 'bytes=0-1024' },
        signal: AbortSignal.timeout(6500),
      });
    }
    if (resp.ok || resp.status === 206) {
      return {
        playable: true,
        statusLabel: 'Configured & Reachable',
        resolvedUrl: check.url.toString(),
        details: `Stream responded with HTTP ${resp.status}.`,
      };
    }
    return {
      playable: false,
      statusLabel: `HTTP ${resp.status}`,
      resolvedUrl: check.url.toString(),
      details: `Remote stream endpoint returned HTTP ${resp.status}.`,
    };
  } catch {
    return {
      playable: false,
      statusLabel: 'Unreachable',
      resolvedUrl: check.url.toString(),
      details: 'Could not reach stream URL from server probe (may be CORS/geo-restricted or offline).',
    };
  }
}
