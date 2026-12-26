export type StartupStage =
  | 'idle'
  | 'shell_mounted'
  | 'auth_init'
  | 'config_load'
  | 'backend_check'
  | 'catalog_load'
  | 'home_rendered'
  | 'progressive_services'
  | 'degraded';

export interface StartupRequestLog {
  id: number;
  method: string;
  endpoint: string;
  status: number | 'error' | 'timeout' | 'cached' | 'deduped';
  durationMs: number;
  retries: number;
  timestamp: string;
  error?: string;
}

export interface StartupDiagnosticsSnapshot {
  stage: StartupStage;
  stageHistory: Array<{ stage: StartupStage; atMs: number; iso: string; note?: string }>;
  bootStartedAtMs: number;
  currentRequest: string | null;
  failedService: string | null;
  lastError: string | null;
  totalRequests: number;
  totalRetries: number;
  rateLimitHits: number;
  rateLimitedUntilMs: number;
  recentRequests: StartupRequestLog[];
}

const MAX_RECENT_REQUESTS = 60;
const bootStartedAtMs = Date.now();
let seq = 0;

function sanitizeEndpoint(rawPath: string): string {
  try {
    const clean = rawPath.replace(/^https?:\/\/[^/]+/i, '');
    const [pathOnly] = clean.split('?');
    return (pathOnly || clean).slice(0, 120);
  } catch {
    return rawPath.slice(0, 120);
  }
}

function sanitizeError(msg?: string): string | undefined {
  if (!msg) return undefined;
  return msg
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(token|key|secret|password)=([^&\s]+)/gi, '$1=[REDACTED]')
    .slice(0, 200);
}

const state: StartupDiagnosticsSnapshot = {
  stage: 'idle',
  stageHistory: [],
  bootStartedAtMs,
  currentRequest: null,
  failedService: null,
  lastError: null,
  totalRequests: 0,
  totalRetries: 0,
  rateLimitHits: 0,
  rateLimitedUntilMs: 0,
  recentRequests: [],
};

const listeners = new Set<() => void>();
function notify() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function setStartupStage(stage: StartupStage, note?: string): void {
  state.stage = stage;
  state.stageHistory.push({
    stage,
    atMs: Math.max(0, Date.now() - state.bootStartedAtMs),
    iso: new Date().toISOString(),
    ...(note ? { note: sanitizeError(note) } : {}),
  });
  if (state.stageHistory.length > 30) {
    state.stageHistory.shift();
  }
  notify();
}

export function markRequestStart(method: string, path: string): void {
  state.currentRequest = `${method.toUpperCase()} ${sanitizeEndpoint(path)}`;
  notify();
}

export function recordStartupRequest(entry: {
  method: string;
  path: string;
  status: number | 'error' | 'timeout' | 'cached' | 'deduped';
  durationMs: number;
  retries?: number;
  error?: string;
  rateLimitedUntilMs?: number;
}): void {
  const endpoint = sanitizeEndpoint(entry.path);
  const retries = entry.retries ?? 0;
  if (entry.status !== 'cached' && entry.status !== 'deduped') {
    state.totalRequests += 1;
  }
  if (retries > 0) {
    state.totalRetries += retries;
  }
  if (entry.status === 429) {
    state.rateLimitHits += 1;
    state.failedService = endpoint;
    state.lastError = sanitizeError(entry.error || 'HTTP 429 Rate limit reached') ?? null;
  } else if (entry.status === 'error' || entry.status === 'timeout' || (typeof entry.status === 'number' && entry.status >= 500)) {
    state.failedService = endpoint;
    state.lastError = sanitizeError(entry.error || `Request ${String(entry.status)}`) ?? null;
  }
  if (entry.rateLimitedUntilMs && entry.rateLimitedUntilMs > state.rateLimitedUntilMs) {
    state.rateLimitedUntilMs = entry.rateLimitedUntilMs;
  }

  state.recentRequests.unshift({
    id: ++seq,
    method: entry.method.toUpperCase(),
    endpoint,
    status: entry.status,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
    retries,
    timestamp: new Date().toISOString(),
    ...(entry.error ? { error: sanitizeError(entry.error) } : {}),
  });
  if (state.recentRequests.length > MAX_RECENT_REQUESTS) {
    state.recentRequests.length = MAX_RECENT_REQUESTS;
  }
  state.currentRequest = null;
  notify();
}

export function getStartupDiagnostics(): StartupDiagnosticsSnapshot {
  return {
    ...state,
    stageHistory: [...state.stageHistory],
    recentRequests: [...state.recentRequests],
  };
}

export function subscribeStartupDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetStartupDiagnostics(): void {
  state.stageHistory = [];
  state.failedService = null;
  state.lastError = null;
  state.totalRequests = 0;
  state.totalRetries = 0;
  state.rateLimitHits = 0;
  state.recentRequests = [];
  state.currentRequest = null;
  notify();
}
