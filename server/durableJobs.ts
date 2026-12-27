import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type DurableJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'interrupted';

export interface DurableJobRecord {
  jobId: string;
  type:
    | 'ai_audit'
    | 'worker_run'
    | 'tech_research'
    | 'schedule_generation'
    | 'backup'
    | 'restore'
    | 'banner_sync_verify'
    | 'duration_audit'
    | 'integrity_check';
  label: string;
  idempotencyKey?: string;
  status: DurableJobStatus;
  progress: number;
  heartbeatAt: string;
  checkpoint?: string;
  retryCount: number;
  actorEmail: string;
  resultSummary?: string;
  resultData?: Record<string, unknown>;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const JOBS_PATH = path.resolve(DATA_DIR, 'durable-jobs.json');

let memoryJobs: DurableJobRecord[] | null = null;

function persistJobs(jobs: DurableJobRecord[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const bounded = jobs.slice(0, 120);
    const tmp = path.resolve(DATA_DIR, `durable-jobs.${process.pid}.${Date.now()}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(bounded, null, 2), 'utf8');
    fs.renameSync(tmp, JOBS_PATH);
    memoryJobs = bounded;
  } catch {
    // non-fatal disk write fallback
  }
}

export function loadDurableJobs(): DurableJobRecord[] {
  if (memoryJobs) return memoryJobs;
  try {
    if (!fs.existsSync(JOBS_PATH)) {
      memoryJobs = [];
      return memoryJobs;
    }
    const raw = JSON.parse(fs.readFileSync(JOBS_PATH, 'utf8'));
    const list: DurableJobRecord[] = Array.isArray(raw) ? raw : [];
    let touched = false;
    for (const j of list) {
      if (j.status === 'running') {
        j.status = 'interrupted';
        j.checkpoint = j.checkpoint || 'Interrupted by server restart; ready to retry.';
        j.updatedAt = new Date().toISOString();
        touched = true;
      }
    }
    memoryJobs = list;
    if (touched) persistJobs(list);
    return list;
  } catch {
    memoryJobs = [];
    return memoryJobs;
  }
}

export function getDurableJobById(jobId: string): DurableJobRecord | undefined {
  return loadDurableJobs().find((j) => j.jobId === jobId);
}

export function startDurableJob(params: {
  type: DurableJobRecord['type'];
  label: string;
  actorEmail: string;
  idempotencyKey?: string;
  runner: (ctx: {
    updateProgress: (progress: number, checkpoint?: string) => void;
  }) => Promise<{ summary: string; data?: Record<string, unknown> }>;
}): DurableJobRecord {
  const jobs = loadDurableJobs();

  // Idempotency guard: avoid creating duplicate running jobs for the same key
  if (params.idempotencyKey) {
    const existing = jobs.find(
      (j) =>
        j.idempotencyKey === params.idempotencyKey &&
        (j.status === 'queued' || j.status === 'running')
    );
    if (existing) {
      return existing;
    }
  }

  const now = new Date().toISOString();
  const job: DurableJobRecord = {
    jobId: `djob_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    type: params.type,
    label: params.label.slice(0, 160),
    idempotencyKey: params.idempotencyKey,
    status: 'running',
    progress: 5,
    heartbeatAt: now,
    checkpoint: 'Initialized',
    retryCount: 0,
    actorEmail: params.actorEmail,
    createdAt: now,
    updatedAt: now,
  };

  jobs.unshift(job);
  persistJobs(jobs);

  const updateProgress = (progress: number, checkpoint?: string) => {
    const ts = new Date().toISOString();
    job.progress = Math.max(0, Math.min(100, Math.round(progress)));
    job.heartbeatAt = ts;
    job.updatedAt = ts;
    if (checkpoint) job.checkpoint = checkpoint.slice(0, 260);
    persistJobs(jobs);
  };

  // Run asynchronously detached from HTTP request lifecycle so timeouts never cancel backend work
  setImmediate(() => {
    params
      .runner({ updateProgress })
      .then((res) => {
        const doneAt = new Date().toISOString();
        job.status = 'completed';
        job.progress = 100;
        job.heartbeatAt = doneAt;
        job.updatedAt = doneAt;
        job.completedAt = doneAt;
        job.checkpoint = 'Verified complete';
        job.resultSummary = res.summary.slice(0, 600);
        if (res.data) job.resultData = res.data;
        persistJobs(jobs);
      })
      .catch((err) => {
        const failAt = new Date().toISOString();
        job.status = 'failed';
        job.heartbeatAt = failAt;
        job.updatedAt = failAt;
        job.error = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        job.checkpoint = 'Failed — inspect error details';
        persistJobs(jobs);
      });
  });

  return job;
}
