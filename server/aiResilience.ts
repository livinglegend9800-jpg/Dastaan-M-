import fs from 'fs';
import path from 'path';

export type ErrorCategory =
  | 'timeout'
  | 'rate_limit'
  | 'auth'
  | 'not_found'
  | 'invalid_request'
  | 'upstream_5xx'
  | 'network'
  | 'unknown';

export type CircuitState = 'closed' | 'open' | 'half_open';

export interface ProviderResilienceMetrics {
  providerId: string;
  circuitState: CircuitState;
  circuitOpenUntil: string | null;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  retryCount: number;
  timeoutCount: number;
  rateLimitCount: number;
  consecutiveFailures: number;
  avgLatencyMs: number;
  lastLatencyMs: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastErrorCategory: ErrorCategory | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TELEMETRY_PATH = path.resolve(DATA_DIR, 'ai-resilience-telemetry.json');

interface PersistedTelemetry {
  providers: Record<string, ProviderResilienceMetrics>;
  updatedAt: string;
}

let memoryTelemetry: Record<string, ProviderResilienceMetrics> | null = null;
let lastPersistMs = 0;

function defaultMetrics(providerId: string): ProviderResilienceMetrics {
  return {
    providerId,
    circuitState: 'closed',
    circuitOpenUntil: null,
    totalRequests: 0,
    successCount: 0,
    failureCount: 0,
    retryCount: 0,
    timeoutCount: 0,
    rateLimitCount: 0,
    consecutiveFailures: 0,
    avgLatencyMs: 0,
    lastLatencyMs: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastError: null,
    lastErrorCategory: null,
  };
}

function loadTelemetryMap(): Record<string, ProviderResilienceMetrics> {
  if (memoryTelemetry) return memoryTelemetry;
  try {
    if (fs.existsSync(TELEMETRY_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TELEMETRY_PATH, 'utf8')) as Partial<PersistedTelemetry>;
      if (parsed && parsed.providers && typeof parsed.providers === 'object') {
        memoryTelemetry = parsed.providers;
        return memoryTelemetry;
      }
    }
  } catch {
    // ignore corrupt telemetry file
  }
  memoryTelemetry = {};
  return memoryTelemetry;
}

function persistTelemetry(force = false): void {
  const now = Date.now();
  if (!force && now - lastPersistMs < 2000) return;
  lastPersistMs = now;
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${TELEMETRY_PATH}.${process.pid}.tmp`;
    const payload: PersistedTelemetry = {
      providers: loadTelemetryMap(),
      updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, TELEMETRY_PATH);
  } catch {
    // non-fatal telemetry write error
  }
}

export function getProviderMetrics(providerId: string): ProviderResilienceMetrics {
  const map = loadTelemetryMap();
  if (!map[providerId]) {
    map[providerId] = defaultMetrics(providerId);
  }
  const m = map[providerId];
  // Automatically transition open → half_open once cooldown expires
  if (m.circuitState === 'open' && m.circuitOpenUntil) {
    const until = Date.parse(m.circuitOpenUntil);
    if (Number.isFinite(until) && Date.now() >= until) {
      m.circuitState = 'half_open';
    }
  }
  return m;
}

export function listAllProviderMetrics(): ProviderResilienceMetrics[] {
  const map = loadTelemetryMap();
  return Object.keys(map)
    .map((id) => ({ ...getProviderMetrics(id) }))
    .sort((a, b) => a.providerId.localeCompare(b.providerId));
}

export function resetProviderCircuit(providerId: string): ProviderResilienceMetrics {
  const m = getProviderMetrics(providerId);
  m.circuitState = 'closed';
  m.circuitOpenUntil = null;
  m.consecutiveFailures = 0;
  persistTelemetry(true);
  return { ...m };
}

export function isCircuitOpen(providerId: string): { open: boolean; retryAfterSec: number; reason?: string } {
  const m = getProviderMetrics(providerId);
  if (m.circuitState === 'open' && m.circuitOpenUntil) {
    const remMs = Date.parse(m.circuitOpenUntil) - Date.now();
    if (remMs > 0) {
      return {
        open: true,
        retryAfterSec: Math.ceil(remMs / 1000),
        reason: m.lastError || `Circuit breaker open for ${providerId}`,
      };
    }
    m.circuitState = 'half_open';
  }
  return { open: false, retryAfterSec: 0 };
}

export function classifyNetworkError(err: unknown, httpStatus?: number): {
  category: ErrorCategory;
  retryable: boolean;
  message: string;
} {
  const msg = err instanceof Error ? err.message : String(err || 'Unknown network error');
  const lower = msg.toLowerCase();

  if (httpStatus === 429 || /\b429\b|resource_exhausted|quota|rate.?limit/i.test(lower)) {
    // Quota exhaustion is temporarily blocked — do NOT burn retries hammering a 429 immediately
    const isQuotaExhausted = /exceeded your current quota|billing|insufficient_quota/i.test(lower);
    return { category: 'rate_limit', retryable: !isQuotaExhausted, message: msg.slice(0, 320) };
  }
  if (httpStatus === 401 || httpStatus === 403 || /api_key_invalid|permission_denied|unauthorized|forbidden/i.test(lower)) {
    return { category: 'auth', retryable: false, message: msg.slice(0, 320) };
  }
  if (httpStatus === 404 || /\b404\b|not_found/i.test(lower)) {
    return { category: 'not_found', retryable: false, message: msg.slice(0, 320) };
  }
  if (httpStatus === 400 || httpStatus === 422 || /invalid_argument/i.test(lower)) {
    return { category: 'invalid_request', retryable: false, message: msg.slice(0, 320) };
  }
  if (httpStatus === 408 || /timeout|timed out|aborted|aborterror|timeouterror/i.test(lower)) {
    return { category: 'timeout', retryable: true, message: msg.slice(0, 320) };
  }
  if ((httpStatus && httpStatus >= 500 && httpStatus <= 504) || /\b50[0234]\b|overloaded|unavailable/i.test(lower)) {
    return { category: 'upstream_5xx', retryable: true, message: msg.slice(0, 320) };
  }
  if (/econnreset|econnrefused|enotfound|fetch failed|socket hang up|network/i.test(lower)) {
    return { category: 'network', retryable: true, message: msg.slice(0, 320) };
  }
  return { category: 'unknown', retryable: false, message: msg.slice(0, 320) };
}

export function parseRetryAfterMs(headerVal: string | null | undefined, attempt: number, baseMs = 800): number {
  if (headerVal) {
    const secs = Number(headerVal);
    if (Number.isFinite(secs) && secs >= 0) {
      return Math.min(30_000, Math.round(secs * 1000));
    }
    const dt = Date.parse(headerVal);
    if (Number.isFinite(dt) && dt > Date.now()) {
      return Math.min(30_000, dt - Date.now());
    }
  }
  const exp = baseMs * Math.pow(2, attempt);
  const jitter = Math.floor(Math.random() * Math.max(150, Math.round(exp * 0.35)));
  return Math.min(20_000, exp + jitter);
}

export function recordProviderSuccess(providerId: string, latencyMs: number): void {
  const m = getProviderMetrics(providerId);
  m.totalRequests += 1;
  m.successCount += 1;
  m.consecutiveFailures = 0;
  m.circuitState = 'closed';
  m.circuitOpenUntil = null;
  m.lastLatencyMs = Math.round(latencyMs);
  m.avgLatencyMs =
    m.successCount === 1
      ? Math.round(latencyMs)
      : Math.round(m.avgLatencyMs * 0.8 + latencyMs * 0.2);
  m.lastSuccessAt = new Date().toISOString();
  persistTelemetry();
}

export function recordProviderFailure(
  providerId: string,
  err: unknown,
  opts?: { httpStatus?: number; latencyMs?: number; openCircuitMs?: number; threshold?: number }
): { category: ErrorCategory; retryable: boolean; circuitOpened: boolean } {
  const m = getProviderMetrics(providerId);
  const info = classifyNetworkError(err, opts?.httpStatus);
  m.totalRequests += 1;
  m.failureCount += 1;
  m.consecutiveFailures += 1;
  if (info.category === 'timeout') m.timeoutCount += 1;
  if (info.category === 'rate_limit') m.rateLimitCount += 1;
  if (typeof opts?.latencyMs === 'number') m.lastLatencyMs = Math.round(opts.latencyMs);
  m.lastFailureAt = new Date().toISOString();
  m.lastError = info.message;
  m.lastErrorCategory = info.category;

  const threshold = opts?.threshold ?? (info.category === 'rate_limit' ? 1 : 3);
  let circuitOpened = false;
  if (m.consecutiveFailures >= threshold || info.category === 'rate_limit') {
    const cooldownMs =
      opts?.openCircuitMs ??
      (info.category === 'rate_limit'
        ? 120_000
        : info.category === 'auth'
          ? 300_000
          : 45_000);
    m.circuitState = 'open';
    m.circuitOpenUntil = new Date(Date.now() + cooldownMs).toISOString();
    circuitOpened = true;
  }
  persistTelemetry(true);
  return { category: info.category, retryable: info.retryable, circuitOpened };
}

export async function withDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = 'operation'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Timeout after ${timeoutMs}ms during ${label}`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeWithResilience<T>(params: {
  providerId: string;
  label: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  fn: (attempt: number) => Promise<T>;
}): Promise<T> {
  const gate = isCircuitOpen(params.providerId);
  if (gate.open) {
    throw new Error(
      `[${params.providerId}] Temporarily paused (circuit breaker open, retry in ${gate.retryAfterSec}s): ${gate.reason || 'recent upstream failure'}`
    );
  }

  const maxRetries = Math.max(0, Math.min(3, params.maxRetries ?? 2));
  const timeoutMs = Math.max(2000, params.timeoutMs ?? 12_000);
  const startedAll = Date.now();
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStart = Date.now();
    try {
      const value = await withDeadline(params.fn(attempt), timeoutMs, params.label);
      recordProviderSuccess(params.providerId, Date.now() - attemptStart);
      return value;
    } catch (err) {
      lastErr = err;
      const cls = classifyNetworkError(err);
      if (attempt < maxRetries && cls.retryable) {
        const m = getProviderMetrics(params.providerId);
        m.retryCount += 1;
        persistTelemetry();
        const waitMs = parseRetryAfterMs(undefined, attempt, params.baseBackoffMs ?? 700);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      recordProviderFailure(params.providerId, err, {
        latencyMs: Date.now() - startedAll,
      });
      throw err;
    }
  }
  throw lastErr;
}

export async function fetchWithResilience(
  providerId: string,
  url: string,
  init: RequestInit & { timeoutMs?: number; maxRetries?: number } = {}
): Promise<Response> {
  const gate = isCircuitOpen(providerId);
  if (gate.open) {
    throw new Error(
      `[${providerId}] Temporarily paused (circuit breaker open, retry in ${gate.retryAfterSec}s).`
    );
  }

  const timeoutMs = Math.max(2000, init.timeoutMs ?? 9000);
  const maxRetries = Math.max(0, Math.min(3, init.maxRetries ?? 2));
  let lastErr: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const started = Date.now();
    try {
      const resp = await fetch(url, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        recordProviderSuccess(providerId, Date.now() - started);
        return resp;
      }
      const errText = await resp.text().catch(() => '');
      const cls = classifyNetworkError(
        new Error(`${providerId} HTTP ${resp.status}: ${errText.slice(0, 180)}`),
        resp.status
      );
      if (attempt < maxRetries && cls.retryable) {
        const m = getProviderMetrics(providerId);
        m.retryCount += 1;
        persistTelemetry();
        const waitMs = parseRetryAfterMs(resp.headers.get('Retry-After'), attempt);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      const err = new Error(`${providerId} HTTP ${resp.status}${errText ? `: ${errText.slice(0, 160)}` : ''}`);
      recordProviderFailure(providerId, err, {
        httpStatus: resp.status,
        latencyMs: Date.now() - started,
      });
      throw err;
    } catch (err) {
      lastErr = err;
      const cls = classifyNetworkError(err);
      if (attempt < maxRetries && cls.retryable && !/HTTP 4\d\d/.test(String(err))) {
        const m = getProviderMetrics(providerId);
        m.retryCount += 1;
        persistTelemetry();
        const waitMs = parseRetryAfterMs(undefined, attempt);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!/HTTP \d{3}/.test(String(err))) {
        recordProviderFailure(providerId, err, { latencyMs: Date.now() - started });
      }
      throw err;
    }
  }
  throw lastErr;
}
