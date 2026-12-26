import { apiFetch } from '../api';

export interface ProgressSyncPayload {
  contentId: string;
  episodeId?: string;
  progressSeconds: number;
  durationSeconds: number;
  completed?: boolean;
  clientUpdatedAt: string;
}

const OFFLINE_QUEUE_KEY = 'dm_offline_progress_queue_v1';

function readQueue(): ProgressSyncPayload[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ProgressSyncPayload[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: ProgressSyncPayload[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(items.slice(-50)));
  } catch {
    // ignore quota errors
  }
}

export function enqueueOfflineProgress(payload: ProgressSyncPayload): void {
  const queue = readQueue();
  const key = `${payload.contentId}::${payload.episodeId || ''}`;
  const filtered = queue.filter((p) => `${p.contentId}::${p.episodeId || ''}` !== key);
  filtered.push(payload);
  writeQueue(filtered);
}

export async function syncWatchProgressNow(
  payload: Omit<ProgressSyncPayload, 'clientUpdatedAt'>,
  token?: string | null
): Promise<boolean> {
  const full: ProgressSyncPayload = {
    ...payload,
    clientUpdatedAt: new Date().toISOString(),
  };
  try {
    const resp = await apiFetch('/api/user/progress', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(full),
    });
    if (resp.ok) {
      return true;
    }
    if (resp.status >= 500 || resp.status === 0) {
      enqueueOfflineProgress(full);
    }
    return false;
  } catch {
    enqueueOfflineProgress(full);
    return false;
  }
}

export async function flushOfflineProgressQueue(token?: string | null): Promise<number> {
  const queue = readQueue();
  if (queue.length === 0) return 0;
  const remaining: ProgressSyncPayload[] = [];
  let flushed = 0;
  let rateLimited = false;
  for (let i = 0; i < queue.length; i++) {
    const item = queue[i];
    if (rateLimited) {
      remaining.push(item);
      continue;
    }
    try {
      const resp = await apiFetch('/api/user/progress', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(item),
      });
      if (resp.ok) {
        flushed += 1;
      } else if (resp.status === 429) {
        remaining.push(item);
        rateLimited = true;
      } else if (resp.status >= 500) {
        remaining.push(item);
      }
    } catch {
      remaining.push(item);
    }
  }
  writeQueue(remaining);
  return flushed;
}
