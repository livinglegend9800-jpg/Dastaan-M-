import type { NextFunction, Request, Response } from 'express';
import type { RateLimitDiagnosticsSnapshot } from '../src/types';

interface EndpointStat {
  count: number;
  errors: number;
  rateLimited: number;
  totalMs: number;
}

const startedAtMs = Date.now();
let totalRequests = 0;
let cachedHits = 0;
let rateLimited429Count = 0;
let error5xxCount = 0;
let duplicateRequestCount = 0;
let retryCount = 0;
let peakRequestsPerMinute = 0;
let lastSuccessfulRequestAt: string | null = null;
let lastSuccessfulEndpoint: string | null = null;

// Sliding 60-second request timestamps (capped to avoid unbounded memory)
const recentTimestamps: number[] = [];
const endpointStats = new Map<string, EndpointStat>();
const recentErrors: { path: string; method: string; status: number; timestamp: string }[] = [];
const recentDuplicates: { path: string; method: string; countInWindow: number; timestamp: string }[] = [];
const rapidRequestTracker = new Map<string, { lastAt: number; count: number }>();

// Lightweight per-IP burst limiter for non-admin telemetry/public endpoints
const ipWindows = new Map<string, { count: number; resetAt: number }>();

function normalizeRouteKey(rawPath: string): string {
  const clean = rawPath.split('?')[0] || '/';
  return clean
    .replace(/\/(cnt|ep|ch|prm|usr|job|pl|bak)_[A-Za-z0-9_-]+/g, '/:id')
    .replace(/\/\d+/g, '/:num');
}

export function recordCachedHit(): void {
  cachedHits += 1;
}

export function rateLimitTelemetryMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }
  const t0 = Date.now();
  const routeKey = normalizeRouteKey(req.path);
  totalRequests += 1;
  recentTimestamps.push(t0);
  const cutoff = t0 - 60_000;
  while (recentTimestamps.length > 0 && recentTimestamps[0] < cutoff) {
    recentTimestamps.shift();
  }
  if (recentTimestamps.length > peakRequestsPerMinute) {
    peakRequestsPerMinute = recentTimestamps.length;
  }

  // Track client-indicated retries via X-Dastaan-Retry header
  const retryHeader = Number(req.headers['x-dastaan-retry'] || 0);
  if (Number.isFinite(retryHeader) && retryHeader >= 1) {
    retryCount += 1;
  }

  // Detect duplicate identical endpoint hits from same client within 2.5s (excluding SSE & chunked uploads)
  const isStreamOrUpload =
    routeKey === '/api/catalog/stream' ||
    routeKey.includes('/upload') ||
    routeKey.includes('/media/files');
  if (!isStreamOrUpload && req.method === 'GET') {
    const dupKey = `${req.ip || 'local'}:${req.method}:${routeKey}`;
    const prevHit = rapidRequestTracker.get(dupKey);
    if (prevHit && t0 - prevHit.lastAt < 2_500) {
      prevHit.count += 1;
      prevHit.lastAt = t0;
      duplicateRequestCount += 1;
      if (recentDuplicates[0]?.path === routeKey && t0 - Date.parse(recentDuplicates[0].timestamp) < 3_000) {
        recentDuplicates[0].countInWindow = prevHit.count;
        recentDuplicates[0].timestamp = new Date(t0).toISOString();
      } else {
        recentDuplicates.unshift({
          path: routeKey,
          method: req.method,
          countInWindow: prevHit.count,
          timestamp: new Date(t0).toISOString(),
        });
        if (recentDuplicates.length > 20) recentDuplicates.length = 20;
      }
    } else {
      rapidRequestTracker.set(dupKey, { lastAt: t0, count: 1 });
      if (rapidRequestTracker.size > 1500) {
        for (const [k, v] of rapidRequestTracker.entries()) {
          if (t0 - v.lastAt > 10_000) rapidRequestTracker.delete(k);
        }
      }
    }
  }

  res.on('finish', () => {
    const durationMs = Math.max(0, Date.now() - t0);
    const status = res.statusCode;
    const prev = endpointStats.get(routeKey) || { count: 0, errors: 0, rateLimited: 0, totalMs: 0 };
    prev.count += 1;
    prev.totalMs += durationMs;
    if (status < 400 && routeKey !== '/api/admin/analytics/health') {
      lastSuccessfulRequestAt = new Date().toISOString();
      lastSuccessfulEndpoint = `${req.method} ${routeKey}`;
    }
    if (status === 429) {
      prev.rateLimited += 1;
      rateLimited429Count += 1;
    }
    if (status >= 500) {
      prev.errors += 1;
      error5xxCount += 1;
    }
    if (status >= 400 && status !== 401 && status !== 403 && status !== 404) {
      recentErrors.unshift({
        path: routeKey,
        method: req.method,
        status,
        timestamp: new Date().toISOString(),
      });
      if (recentErrors.length > 30) recentErrors.length = 30;
    }
    endpointStats.set(routeKey, prev);

    // Track cache hits transparently if downstream sets X-Dastaan-Cache: HIT
    const cacheHeader = res.getHeader('x-dastaan-cache');
    if (typeof cacheHeader === 'string' && cacheHeader.toUpperCase() === 'HIT') {
      cachedHits += 1;
    }
  });

  next();
}

/**
 * Simple in-memory sliding-window guard for high-frequency write routes like playback telemetry.
 * Never blocks normal browsing; protects against accidental client retry storms.
 */
export function createSoftRouteLimiter(maxPerMinute: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const key = `${req.ip || 'local'}:${normalizeRouteKey(req.path)}`;
    const win = ipWindows.get(key);
    if (!win || now >= win.resetAt) {
      ipWindows.set(key, { count: 1, resetAt: now + 60_000 });
      if (ipWindows.size > 2000) {
        for (const [k, v] of ipWindows.entries()) {
          if (now >= v.resetAt) ipWindows.delete(k);
        }
      }
      next();
      return;
    }
    if (win.count >= maxPerMinute) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((win.resetAt - now) / 1000))));
      res.status(429).json({
        ok: false,
        error: 'Rate limit protection active for this endpoint. Please slow down briefly.',
        retryAfterSeconds: Math.max(1, Math.ceil((win.resetAt - now) / 1000)),
      });
      return;
    }
    win.count += 1;
    next();
  };
}

export function getRateLimitDiagnosticsSnapshot(
  syncStatus?: RateLimitDiagnosticsSnapshot['syncStatus']
): RateLimitDiagnosticsSnapshot {
  const now = Date.now();
  const cutoff = now - 60_000;
  while (recentTimestamps.length > 0 && recentTimestamps[0] < cutoff) {
    recentTimestamps.shift();
  }
  const requestsLastMinute = recentTimestamps.length;
  const topEndpoints = Array.from(endpointStats.entries())
    .map(([p, s]) => ({
      path: p,
      count: s.count,
      errors: s.errors,
      rateLimited: s.rateLimited,
      avgMs: s.count > 0 ? Math.round(s.totalMs / s.count) : 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  const errorRatePercent =
    totalRequests > 0
      ? Number((((rateLimited429Count + error5xxCount) / totalRequests) * 100).toFixed(2))
      : 0;

  let alertLevel: 'healthy' | 'warning' | 'critical' = 'healthy';
  let alertMessage = 'API traffic is normal with zero active rate-limit pressure.';
  if (rateLimited429Count >= 10 || requestsLastMinute > 240) {
    alertLevel = 'critical';
    alertMessage = `Elevated traffic or rate-limiting detected (${rateLimited429Count} HTTP 429s, ${requestsLastMinute} req/min).`;
  } else if (rateLimited429Count > 0 || error5xxCount > 0 || requestsLastMinute > 120) {
    alertLevel = 'warning';
    alertMessage = `Watchlist: ${rateLimited429Count} HTTP 429s, ${error5xxCount} 5xx errors, ${requestsLastMinute} req/min.`;
  }

  let rootCauseSummary =
    'Traffic healthy — request deduplication, short-TTL caching, SSE-aware focus throttling, and debounced backups are preventing rate-limit spikes.';
  if (rateLimited429Count > 0 && duplicateRequestCount > 0) {
    const topPath = topEndpoints[0]?.path || 'multiple endpoints';
    rootCauseSummary = `Detected ${rateLimited429Count} HTTP 429 response(s) alongside ${duplicateRequestCount} rapid duplicate GET burst(s) (heaviest route: ${topPath}).`;
  } else if (rateLimited429Count > 0) {
    const limitedEp = topEndpoints.find((e) => e.rateLimited > 0)?.path || topEndpoints[0]?.path || '/api/*';
    rootCauseSummary = `Upstream/route rate limit hit (${rateLimited429Count}x HTTP 429) around ${limitedEp}; global Retry-After cooldown paused further bursts automatically.`;
  } else if (duplicateRequestCount >= 5) {
    const dupEp = recentDuplicates[0]?.path || topEndpoints[0]?.path || '/api/*';
    rootCauseSummary = `Detected ${duplicateRequestCount} rapid duplicate GETs (<2.5s apart) primarily on ${dupEp}.`;
  } else if (retryCount >= 5) {
    rootCauseSummary = `Detected ${retryCount} client retry attempts triggered by transient errors.`;
  } else if (requestsLastMinute > 150) {
    rootCauseSummary = `High request velocity (${requestsLastMinute} req/min) led by ${topEndpoints[0]?.path || '/api/*'}.`;
  }

  return {
    uptimeSeconds: Math.floor((now - startedAtMs) / 1000),
    totalRequests,
    cachedHits,
    rateLimited429Count,
    error5xxCount,
    errorRatePercent,
    duplicateRequestCount,
    retryCount,
    requestsLastMinute,
    peakRequestsPerMinute,
    lastSuccessfulRequestAt,
    lastSuccessfulEndpoint,
    syncStatus: syncStatus || {
      activeAutoSyncJobs: 0,
      pausedAutoSyncJobs: 0,
      activeUploadJobs: 0,
      lastSyncAt: null,
      lastSyncError: null,
    },
    rootCauseSummary,
    topEndpoints,
    recentDuplicates: [...recentDuplicates],
    recentErrors: [...recentErrors],
    alertLevel,
    alertMessage,
    updatedAt: new Date(now).toISOString(),
  };
}

