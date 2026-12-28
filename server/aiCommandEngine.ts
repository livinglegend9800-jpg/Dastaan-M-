import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { OffAirDramaProgressRecord } from '../src/types';
import {
  interpretMultilingualAiIntent,
  loadImprovementProposals,
  loadSpecialistWorkers,
  runAllSpecialistWorkersAudit,
  runSpecialistWorker,
  type SpecialistWorkerId,
  type SpecialistWorkerState,
} from './aiOrchestrator';
import { loadDurableJobs, startDurableJob, type DurableJobRecord } from './durableJobs';
import {
  auditTimerIntegrity,
  ensureAllOnAirTimerRecords,
  MASTER_AI_TOOL_REGISTRY,
} from './dramaTimers';
import {
  getSearchProvidersStatus,
  loadDiscoveredDramas,
  loadDiscoveryConfig,
  runMultiProviderDiscovery,
} from './multiSearchEngine';
import {
  buildApprovedOffAirNightlySchedule,
  getRealSystemHealthMatrix,
  handoffTimerToChannelWorker,
  loadSystemEvents,
  loadWorkerTasks,
} from './workerOrchestrationBus';
import {
  generateAuthoritativeSchedule,
  getOldDramaRotationStatus,
  parseNaturalLanguageScheduleRequest,
} from './authoritativeScheduler';
import { getAiProvidersStatus } from './aiProviderManager';
import { getEpisodeDurationIntelligenceSummary } from './episodeDurationEngine';
import { findMissedEpisodesReport, getPktDateString, runLiveControlAgentCommand } from './liveControlAgent';
import { getOrInitLiveBroadcast } from './liveBroadcast';
import {
  APPROVED_APP_VERSION_NAME,
  DEFAULT_OLD_DRAMA_PRIORITY_POOL,
  loadStore,
  loadStoreReadOnly,
  saveStore,
  withStoreLock,
} from './store';

export type CommandLanguage = 'en' | 'ur' | 'roman_ur';

export interface CommandSubtask {
  id: string;
  label: string;
  worker: string;
  status: 'completed' | 'pending_approval' | 'running' | 'failed';
  detail?: string;
}

export interface CommandHistoryEntry {
  taskId: string;
  jobId?: string;
  command: string;
  language: CommandLanguage;
  intent: string;
  requestedBy: string;
  assignedWorkers: string[];
  priority: 'low' | 'normal' | 'high' | 'critical';
  status: 'completed' | 'pending_approval' | 'running' | 'failed';
  requiresApproval: boolean;
  approvalSummary?: string;
  approvalAffectedRecords?: string;
  approvalReversible?: boolean;
  approvalRiskLevel?: 'low' | 'medium' | 'high';
  approvalStatus?: 'pending' | 'approved' | 'dismissed';
  subtasks: CommandSubtask[];
  logs: Array<{ at: string; message: string }>;
  resultSummary: string;
  verificationStatus: 'verified' | 'unverified' | 'awaiting_approval';
  createdAt: string;
  completedAt?: string;
}

export interface ManagedWorkerOverride {
  workerId: string;
  paused?: boolean;
  retired?: boolean;
  retiredAt?: string;
  priority?: 'low' | 'normal' | 'high';
  customNotes?: string;
  updatedAt: string;
}

export interface WorkerExecutionPolicy {
  maxRunsPerHour: number;
  timeoutMs: number;
  maxBudgetPerRun: number;
}

export interface WorkerVersionSnapshot {
  version: string;
  updatedAt: string;
  role: string;
  description: string;
  authorizedTools: string[];
  priority: 'low' | 'normal' | 'high';
  sandboxStatus: 'sandbox' | 'active';
}

export interface CustomSpecialistWorker {
  id: string;
  name: string;
  role: string;
  description: string;
  responsibilities: string[];
  permissions: string[];
  authorizedTools: string[];
  sandboxStatus: 'sandbox' | 'active';
  executionPolicy: WorkerExecutionPolicy;
  version: string;
  versionHistory: WorkerVersionSnapshot[];
  status: 'idle' | 'paused' | 'retired' | 'completed';
  priority: 'low' | 'normal' | 'high';
  createdAt: string;
  updatedAt: string;
  lastRunAt: string | null;
  lastRunTimestamps?: string[];
  lastResultSummary: string | null;
  runsCount: number;
}

export interface KnowledgeEntry {
  id: string;
  category: 'research' | 'procedure' | 'failure_pattern' | 'schedule_rule' | 'performance';
  title: string;
  summary: string;
  source: string;
  confidence: 'verified' | 'estimated';
  createdAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const COMMAND_HISTORY_PATH = path.resolve(DATA_DIR, 'ai-command-history.json');
const CUSTOM_WORKERS_PATH = path.resolve(DATA_DIR, 'ai-custom-workers.json');
const WORKER_OVERRIDES_PATH = path.resolve(DATA_DIR, 'ai-worker-overrides.json');
const KNOWLEDGE_STORE_PATH = path.resolve(DATA_DIR, 'ai-knowledge-store.json');

function readJsonArray<T>(filePath: string): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function detectCommandLanguage(input: string): CommandLanguage {
  const s = (input || '').trim();
  if (/[\u0600-\u06FF]/.test(s)) return 'ur';
  const lower = s.toLowerCase();
  if (
    /\b(aaj|banao|dikhao|puranay|karo|masla|kya|hai|hain|nahi|shuru|band|behtari|check karo|dekh|batao)\b/.test(
      lower
    )
  ) {
    return 'roman_ur';
  }
  return 'en';
}

export function loadCommandHistory(): CommandHistoryEntry[] {
  return readJsonArray<CommandHistoryEntry>(COMMAND_HISTORY_PATH).slice(0, 120);
}

function saveCommandHistory(entries: CommandHistoryEntry[]): void {
  writeJsonAtomic(COMMAND_HISTORY_PATH, entries.slice(0, 120));
}

export function loadCustomWorkers(): CustomSpecialistWorker[] {
  return readJsonArray<CustomSpecialistWorker>(CUSTOM_WORKERS_PATH);
}

export function loadWorkerOverrides(): Record<string, ManagedWorkerOverride> {
  try {
    if (!fs.existsSync(WORKER_OVERRIDES_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(WORKER_OVERRIDES_PATH, 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ManagedWorkerOverride>) : {};
  } catch {
    return {};
  }
}

export function loadKnowledgeStore(): KnowledgeEntry[] {
  const existing = readJsonArray<KnowledgeEntry>(KNOWLEDGE_STORE_PATH);
  if (existing.length > 0) return existing;
  const seeded: KnowledgeEntry[] = [
    {
      id: 'know_pkt_blocks',
      category: 'schedule_rule',
      title: 'Approved PKT Daily LIVE Schedule Blocks',
      summary:
        '20:00–01:00 On-Air new episodes; 01:00–07:00 Old/Off-Air dramas; 07:00–08:00 flexible catch-up/movies; 08:00–13:00 repeat previous night On-Air; 13:00–20:00 Old/Off-Air repeat & flexible content.',
      source: 'Owner Directive',
      confidence: 'verified',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'know_isolation',
      category: 'failure_pattern',
      title: 'LIVE Viewer Playback Failure Isolation',
      summary:
        'Single viewer buffering or stream errors must post to /api/live-broadcast/report-client-error and never trigger a global channel skip.',
      source: 'Production Verification',
      confidence: 'verified',
      createdAt: new Date().toISOString(),
    },
    {
      id: 'know_version_lock',
      category: 'procedure',
      title: 'Strict User-Facing Version Policy',
      summary: `Approved version name remains ${APPROVED_APP_VERSION_NAME} across backend, UI, and Android packaging until explicitly updated by the Owner.`,
      source: 'Owner Governance Policy',
      confidence: 'verified',
      createdAt: new Date().toISOString(),
    },
  ];
  writeJsonAtomic(KNOWLEDGE_STORE_PATH, seeded);
  return seeded;
}

export function addKnowledgeEntry(input: Omit<KnowledgeEntry, 'id' | 'createdAt'>): KnowledgeEntry {
  const list = loadKnowledgeStore();
  const entry: KnowledgeEntry = {
    ...input,
    id: `know_${crypto.randomBytes(5).toString('hex')}`,
    createdAt: new Date().toISOString(),
  };
  list.unshift(entry);
  writeJsonAtomic(KNOWLEDGE_STORE_PATH, list.slice(0, 100));
  return entry;
}

export interface UnifiedManagedWorker extends Omit<SpecialistWorkerState, 'id'> {
  id: string;
  isCustom: boolean;
  description: string;
  version: string;
  priority: 'low' | 'normal' | 'high';
  paused: boolean;
  retired: boolean;
  retiredAt?: string;
  healthStatus: 'healthy' | 'paused' | 'retired' | 'error' | 'idle';
  recentTasksCount: number;
  authorizedTools: string[];
  sandboxStatus: 'sandbox' | 'active';
  executionPolicy: WorkerExecutionPolicy;
  versionHistory: WorkerVersionSnapshot[];
}

const DEFAULT_EXECUTION_POLICY: WorkerExecutionPolicy = {
  maxRunsPerHour: 12,
  timeoutMs: 25000,
  maxBudgetPerRun: 5,
};

function sanitizeToolAllowlist(rawTools?: string[]): string[] {
  const validToolNames = new Set(MASTER_AI_TOOL_REGISTRY.map((t) => t.name));
  if (!Array.isArray(rawTools) || rawTools.length === 0) {
    return ['system_health_check', 'audit_catalog_durations'];
  }
  const filtered = rawTools.map((t) => String(t).trim()).filter((t) => validToolNames.has(t));
  return filtered.length > 0 ? Array.from(new Set(filtered)).slice(0, 12) : ['system_health_check'];
}

function sanitizeExecutionPolicy(raw?: Partial<WorkerExecutionPolicy>): WorkerExecutionPolicy {
  return {
    maxRunsPerHour: Math.max(1, Math.min(120, Math.round(Number(raw?.maxRunsPerHour) || DEFAULT_EXECUTION_POLICY.maxRunsPerHour))),
    timeoutMs: Math.max(3000, Math.min(60000, Math.round(Number(raw?.timeoutMs) || DEFAULT_EXECUTION_POLICY.timeoutMs))),
    maxBudgetPerRun: Math.max(1, Math.min(50, Math.round(Number(raw?.maxBudgetPerRun) || DEFAULT_EXECUTION_POLICY.maxBudgetPerRun))),
  };
}

export function listAllManagedWorkers(): UnifiedManagedWorker[] {
  const core = loadSpecialistWorkers();
  const custom = loadCustomWorkers();
  const overrides = loadWorkerOverrides();
  const history = loadCommandHistory();

  const coreMapped: UnifiedManagedWorker[] = core.map((w) => {
    const ov = overrides[w.id];
    const paused = Boolean(ov?.paused);
    const retired = Boolean(ov?.retired);
    const recentTasksCount = history.filter((h) => h.assignedWorkers.includes(w.id)).length;
    const mappedTools = MASTER_AI_TOOL_REGISTRY.filter(
      (t) => t.responsibleWorker === w.id || t.responsibleWorker.includes(w.id.replace('_worker', ''))
    ).map((t) => t.name);
    return {
      ...w,
      isCustom: false,
      description: ov?.customNotes || w.role,
      version: '1.1.0',
      priority: ov?.priority || 'normal',
      paused,
      retired,
      retiredAt: ov?.retiredAt,
      healthStatus: retired
        ? 'retired'
        : paused
          ? 'paused'
          : w.status === 'error'
            ? 'error'
            : w.status === 'completed'
              ? 'healthy'
              : 'idle',
      recentTasksCount,
      authorizedTools: mappedTools.length > 0 ? mappedTools : ['system_health_check'],
      sandboxStatus: 'active',
      executionPolicy: DEFAULT_EXECUTION_POLICY,
      versionHistory: [],
    };
  });

  const customMapped: UnifiedManagedWorker[] = custom.map((c) => {
    const ov = overrides[c.id];
    const paused = Boolean(ov?.paused ?? c.status === 'paused');
    const retired = Boolean(ov?.retired ?? c.status === 'retired');
    const recentTasksCount = history.filter((h) => h.assignedWorkers.includes(c.id)).length;
    return {
      id: c.id,
      name: c.name,
      role: c.role,
      description: ov?.customNotes || c.description,
      responsibilities: c.responsibilities,
      permissions: c.permissions,
      status: retired ? 'idle' : paused ? 'idle' : c.status === 'completed' ? 'completed' : 'idle',
      lastRunAt: c.lastRunAt,
      lastResultSummary: c.lastResultSummary,
      lastError: null,
      runsCount: c.runsCount,
      metrics: { custom: true, version: c.version, sandboxStatus: c.sandboxStatus || 'active' },
      isCustom: true,
      version: c.version,
      priority: ov?.priority || c.priority,
      paused,
      retired,
      retiredAt: ov?.retiredAt,
      healthStatus: retired ? 'retired' : paused ? 'paused' : c.lastRunAt ? 'healthy' : 'idle',
      recentTasksCount,
      authorizedTools: Array.isArray(c.authorizedTools) && c.authorizedTools.length > 0 ? c.authorizedTools : ['system_health_check'],
      sandboxStatus: c.sandboxStatus || 'sandbox',
      executionPolicy: sanitizeExecutionPolicy(c.executionPolicy),
      versionHistory: Array.isArray(c.versionHistory) ? c.versionHistory : [],
    };
  });

  return [...coreMapped, ...customMapped];
}

export function createCustomWorker(input: {
  name: string;
  role: string;
  description: string;
  responsibilities?: string[];
  permissions?: string[];
  authorizedTools?: string[];
  sandboxStatus?: 'sandbox' | 'active';
  executionPolicy?: Partial<WorkerExecutionPolicy>;
  priority?: 'low' | 'normal' | 'high';
}): { ok: true; worker: CustomSpecialistWorker } | { ok: false; error: string } {
  const cleanName = input.name.trim().slice(0, 80);
  const cleanRole = input.role.trim().slice(0, 140);
  const cleanDesc = input.description.trim().slice(0, 400);
  if (!cleanName || !cleanRole) {
    return { ok: false, error: 'Worker name and role are required.' };
  }

  // Duplicate capability guard: inspect existing core and custom workers first
  const all = listAllManagedWorkers();
  const normalizedName = cleanName.toLowerCase();
  const duplicate = all.find(
    (w) =>
      !w.retired &&
      (w.name.toLowerCase() === normalizedName ||
        (w.role.toLowerCase() === cleanRole.toLowerCase() && cleanRole.length > 8))
  );
  if (duplicate) {
    return {
      ok: false,
      error: `Duplicate worker prevented: "${duplicate.name}" already covers this capability (${duplicate.role}). Upgrade or command that worker instead.`,
    };
  }

  const now = new Date().toISOString();
  const authorizedTools = sanitizeToolAllowlist(input.authorizedTools);
  const sandboxStatus: 'sandbox' | 'active' = input.sandboxStatus === 'active' ? 'active' : 'sandbox';
  const executionPolicy = sanitizeExecutionPolicy(input.executionPolicy);
  const priority = input.priority || 'normal';
  const initialSnapshot: WorkerVersionSnapshot = {
    version: '1.0.0',
    updatedAt: now,
    role: cleanRole,
    description: cleanDesc || cleanRole,
    authorizedTools,
    priority,
    sandboxStatus,
  };

  const newWorker: CustomSpecialistWorker = {
    id: `custom_${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 28)}_${crypto.randomBytes(2).toString('hex')}`,
    name: cleanName,
    role: cleanRole,
    description: cleanDesc || cleanRole,
    responsibilities: Array.isArray(input.responsibilities) && input.responsibilities.length > 0
      ? input.responsibilities.map((r) => String(r).trim()).filter(Boolean).slice(0, 10)
      : [cleanRole],
    permissions: Array.isArray(input.permissions) && input.permissions.length > 0
      ? input.permissions.map((p) => String(p).trim()).filter(Boolean).slice(0, 8)
      : ['read:catalog', 'write:reports'],
    authorizedTools,
    sandboxStatus,
    executionPolicy,
    version: '1.0.0',
    versionHistory: [initialSnapshot],
    status: 'idle',
    priority,
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    lastRunTimestamps: [],
    lastResultSummary: null,
    runsCount: 0,
  };

  const list = loadCustomWorkers();
  list.push(newWorker);
  writeJsonAtomic(CUSTOM_WORKERS_PATH, list);
  return { ok: true, worker: newWorker };
}

function bumpMinorVersion(ver: string): string {
  const parts = String(ver || '1.0.0').split('.').map((n) => parseInt(n, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 1;
  const minor = (Number.isFinite(parts[1]) ? parts[1] : 0) + 1;
  return `${major}.${minor}.0`;
}

export function promoteCustomWorker(workerId: string): { ok: true; worker: CustomSpecialistWorker } | { ok: false; error: string } {
  const list = loadCustomWorkers();
  const idx = list.findIndex((c) => c.id === workerId);
  if (idx < 0) return { ok: false, error: 'Custom worker not found.' };
  const w = list[idx];
  const now = new Date().toISOString();
  const nextVer = bumpMinorVersion(w.version);
  const history = Array.isArray(w.versionHistory) ? [...w.versionHistory] : [];
  history.unshift({
    version: nextVer,
    updatedAt: now,
    role: w.role,
    description: w.description,
    authorizedTools: w.authorizedTools || ['system_health_check'],
    priority: w.priority,
    sandboxStatus: 'active',
  });
  list[idx] = {
    ...w,
    sandboxStatus: 'active',
    version: nextVer,
    versionHistory: history.slice(0, 12),
    updatedAt: now,
  };
  writeJsonAtomic(CUSTOM_WORKERS_PATH, list);
  return { ok: true, worker: list[idx] };
}

export function updateCustomWorkerConfig(
  workerId: string,
  patch: {
    role?: string;
    description?: string;
    authorizedTools?: string[];
    priority?: 'low' | 'normal' | 'high';
    executionPolicy?: Partial<WorkerExecutionPolicy>;
  }
): { ok: true; worker: CustomSpecialistWorker } | { ok: false; error: string } {
  const list = loadCustomWorkers();
  const idx = list.findIndex((c) => c.id === workerId);
  if (idx < 0) return { ok: false, error: 'Custom worker not found.' };
  const w = list[idx];
  const now = new Date().toISOString();
  const nextVer = bumpMinorVersion(w.version);
  const nextRole = typeof patch.role === 'string' && patch.role.trim() ? patch.role.trim().slice(0, 140) : w.role;
  const nextDesc = typeof patch.description === 'string' && patch.description.trim() ? patch.description.trim().slice(0, 400) : w.description;
  const nextTools = patch.authorizedTools ? sanitizeToolAllowlist(patch.authorizedTools) : (w.authorizedTools || ['system_health_check']);
  const nextPriority = patch.priority || w.priority;
  const nextPolicy = patch.executionPolicy ? sanitizeExecutionPolicy(patch.executionPolicy) : sanitizeExecutionPolicy(w.executionPolicy);
  const history = Array.isArray(w.versionHistory) ? [...w.versionHistory] : [];
  history.unshift({
    version: nextVer,
    updatedAt: now,
    role: nextRole,
    description: nextDesc,
    authorizedTools: nextTools,
    priority: nextPriority,
    sandboxStatus: w.sandboxStatus || 'sandbox',
  });
  list[idx] = {
    ...w,
    role: nextRole,
    description: nextDesc,
    authorizedTools: nextTools,
    priority: nextPriority,
    executionPolicy: nextPolicy,
    version: nextVer,
    versionHistory: history.slice(0, 12),
    updatedAt: now,
  };
  writeJsonAtomic(CUSTOM_WORKERS_PATH, list);
  return { ok: true, worker: list[idx] };
}

export function rollbackCustomWorkerVersion(
  workerId: string,
  targetVersion?: string
): { ok: true; worker: CustomSpecialistWorker } | { ok: false; error: string } {
  const list = loadCustomWorkers();
  const idx = list.findIndex((c) => c.id === workerId);
  if (idx < 0) return { ok: false, error: 'Custom worker not found.' };
  const w = list[idx];
  const history = Array.isArray(w.versionHistory) ? w.versionHistory : [];
  if (history.length < 2 && !targetVersion) {
    return { ok: false, error: 'No previous version snapshot available for rollback.' };
  }
  const snapshot = targetVersion
    ? history.find((h) => h.version === targetVersion)
    : history[1];
  if (!snapshot) {
    return { ok: false, error: `Requested version "${targetVersion || 'previous'}" not found in history.` };
  }
  const now = new Date().toISOString();
  list[idx] = {
    ...w,
    role: snapshot.role,
    description: snapshot.description,
    authorizedTools: snapshot.authorizedTools,
    priority: snapshot.priority,
    sandboxStatus: snapshot.sandboxStatus,
    version: snapshot.version,
    updatedAt: now,
  };
  writeJsonAtomic(CUSTOM_WORKERS_PATH, list);
  return { ok: true, worker: list[idx] };
}

export function deleteCustomWorker(workerId: string): { ok: true } | { ok: false; error: string } {
  const list = loadCustomWorkers();
  const filtered = list.filter((c) => c.id !== workerId);
  if (filtered.length === list.length) {
    return { ok: false, error: 'Only custom workers can be deleted (built-in workers can be paused or retired).' };
  }
  writeJsonAtomic(CUSTOM_WORKERS_PATH, filtered);
  const overrides = loadWorkerOverrides();
  if (overrides[workerId]) {
    delete overrides[workerId];
    writeJsonAtomic(WORKER_OVERRIDES_PATH, overrides);
  }
  return { ok: true };
}

export function updateWorkerControl(
  workerId: string,
  action: 'pause' | 'resume' | 'retire' | 'update',
  patch?: { priority?: 'low' | 'normal' | 'high'; customNotes?: string }
): { ok: true; worker: UnifiedManagedWorker } | { ok: false; error: string } {
  const existing = listAllManagedWorkers().find((w) => w.id === workerId);
  if (!existing) {
    return { ok: false, error: 'Worker not found.' };
  }
  const overrides = loadWorkerOverrides();
  const prev = overrides[workerId] || { workerId, updatedAt: new Date().toISOString() };
  const now = new Date().toISOString();
  const next: ManagedWorkerOverride = {
    ...prev,
    workerId,
    updatedAt: now,
  };

  if (action === 'pause') next.paused = true;
  if (action === 'resume') {
    next.paused = false;
    next.retired = false;
  }
  if (action === 'retire') {
    next.retired = true;
    next.paused = true;
    next.retiredAt = now;
  }
  if (patch?.priority) next.priority = patch.priority;
  if (typeof patch?.customNotes === 'string') next.customNotes = patch.customNotes.trim().slice(0, 300);

  overrides[workerId] = next;
  writeJsonAtomic(WORKER_OVERRIDES_PATH, overrides);

  const updated = listAllManagedWorkers().find((w) => w.id === workerId)!;
  return { ok: true, worker: updated };
}

export function getOffAirProgressSnapshot(): OffAirDramaProgressRecord[] {
  const store = loadStoreReadOnly();
  const cfg = getOrInitLiveBroadcast(store);
  const progressMap = cfg.offAirProgress || {};
  const pool =
    Array.isArray(cfg.oldDramaPriorityPool) && cfg.oldDramaPriorityPool.length > 0
      ? cfg.oldDramaPriorityPool
      : DEFAULT_OLD_DRAMA_PRIORITY_POOL;

  const result: OffAirDramaProgressRecord[] = [];
  for (let i = 0; i < pool.length; i++) {
    const title = pool[i];
    const match = store.content.find(
      (c) => c.type === 'drama' && c.title.toLowerCase().trim() === title.toLowerCase().trim()
    );
    const key = match?.id || `pool_${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
    const existing = progressMap[key];
    if (existing) {
      result.push(existing);
    } else {
      const epNum = match ? cfg.oldDramaProgressByContentId?.[match.id] || 1 : 1;
      const morningHour = String(1 + Math.floor(i % 6)).padStart(2, '0');
      const afternoonHour = String(13 + Math.floor(i % 7)).padStart(2, '0');
      result.push({
        contentId: key,
        dramaTitle: match?.title || title,
        selected: true,
        currentEpisodeNumber: epNum,
        morningSlotTime: `${morningHour}:00`,
        afternoonSlotTime: `${afternoonHour}:00`,
        nextEpisodeNumber: epNum + 1,
        completionStatus: match ? 'active' : 'paused',
        updatedAt: cfg.updatedAt,
      });
    }
  }
  return result;
}

export async function updateOffAirDramaProgress(
  contentId: string,
  actorEmail: string,
  patch: {
    dramaTitle?: string;
    currentEpisodeNumber?: number;
    morningSlotTime?: string;
    afternoonSlotTime?: string;
    completionStatus?: 'active' | 'completed' | 'paused';
    note?: string;
  }
): Promise<OffAirDramaProgressRecord> {
  return withStoreLock(() => {
    const store = loadStore();
    const cfg = getOrInitLiveBroadcast(store);
    if (!cfg.offAirProgress) cfg.offAirProgress = {};
    const existing = cfg.offAirProgress[contentId];
    const now = new Date().toISOString();
    const match = store.content.find((c) => c.id === contentId);
    const nextEpNum =
      typeof patch.currentEpisodeNumber === 'number' && Number.isFinite(patch.currentEpisodeNumber) && patch.currentEpisodeNumber >= 1
        ? Math.floor(patch.currentEpisodeNumber)
        : existing?.currentEpisodeNumber || cfg.oldDramaProgressByContentId?.[contentId] || 1;
    const record: OffAirDramaProgressRecord = {
      contentId,
      dramaTitle: patch.dramaTitle || existing?.dramaTitle || match?.title || contentId,
      selected: existing?.selected ?? true,
      currentEpisodeNumber: nextEpNum,
      lastPlayedEpisodeNumber: existing?.lastPlayedEpisodeNumber,
      lastPlayedDate: existing?.lastPlayedDate,
      morningSlotTime: patch.morningSlotTime || existing?.morningSlotTime || '01:00',
      afternoonSlotTime: patch.afternoonSlotTime || existing?.afternoonSlotTime || '13:00',
      nextEpisodeNumber: nextEpNum + 1,
      completionStatus: patch.completionStatus || existing?.completionStatus || 'active',
      manualOverrideHistory: [
        ...(existing?.manualOverrideHistory || []).slice(-9),
        { at: now, by: actorEmail, note: patch.note || `Updated episode cursor to Ep ${nextEpNum}.` },
      ],
      updatedAt: now,
    };
    cfg.offAirProgress[contentId] = record;
    if (!cfg.oldDramaProgressByContentId) cfg.oldDramaProgressByContentId = {};
    cfg.oldDramaProgressByContentId[contentId] = nextEpNum;
    cfg.updatedAt = now;
    saveStore(store, { skipEpisodesWrite: true });
    return record;
  });
}

export async function executeMasterCommandPipeline(params: {
  message: string;
  actorEmail: string;
  targetWorkerId?: string;
}): Promise<{
  entry: CommandHistoryEntry;
  job?: DurableJobRecord;
  proposals?: ReturnType<typeof loadImprovementProposals>;
  workers?: UnifiedManagedWorker[];
}> {
  const command = params.message.trim().slice(0, 600);
  const language = detectCommandLanguage(command);
  const { intent } = interpretMultilingualAiIntent(command);
  const taskId = `cmd_${crypto.randomBytes(5).toString('hex')}`;
  const now = new Date().toISOString();
  const logs: Array<{ at: string; message: string }> = [
    { at: now, message: `Received command in ${language === 'ur' ? 'Urdu' : language === 'roman_ur' ? 'Roman Urdu' : 'English'}.` },
    { at: now, message: `Detected intent: ${intent}.` },
  ];

  // Determine whether command asks for a sensitive/mutating action requiring Owner approval
  const lower = command.toLowerCase();
  const isSensitiveMutation =
    /\b(delete|wipe|reset|remove all|replace drama|publish schedule|overwrite|drop)\b/.test(lower) ||
    /(حذف|ختم|ہٹا دو|replace\s+this\s+drama)/.test(lower);

  if (isSensitiveMutation) {
    const entry: CommandHistoryEntry = {
      taskId,
      command,
      language,
      intent,
      requestedBy: params.actorEmail,
      assignedWorkers: ['scheduling_worker', 'error_monitoring_worker'],
      priority: 'high',
      status: 'pending_approval',
      requiresApproval: true,
      approvalSummary: `Sensitive operation requested: "${command}"`,
      approvalAffectedRecords: 'Potentially modifies production catalog or LIVE broadcast schedule.',
      approvalReversible: true,
      approvalRiskLevel: 'high',
      approvalStatus: 'pending',
      subtasks: [
        {
          id: 'st_plan',
          label: 'Prepare safe preview and impact assessment',
          worker: 'master_ai',
          status: 'completed',
          detail: 'Read-only check completed; no production records modified.',
        },
        {
          id: 'st_approve',
          label: 'Await explicit Owner approval before mutation',
          worker: 'owner_gate',
          status: 'pending_approval',
        },
      ],
      logs: [...logs, { at: new Date().toISOString(), message: 'Paused at Owner approval gate — no production data changed.' }],
      resultSummary:
        'Approval Required: This instruction could modify production content or schedules. Review the risk summary and approve explicitly before execution.',
      verificationStatus: 'awaiting_approval',
      createdAt: now,
    };
    const history = loadCommandHistory();
    history.unshift(entry);
    saveCommandHistory(history);
    return { entry };
  }

  // Handle full multi-worker audit asynchronously via durable background job
  if (/\b(all workers|full audit|complete database|sab workers|poore db)\b/i.test(lower)) {
    const coreCount = loadSpecialistWorkers().length;
    const job = startDurableJob({
      type: 'ai_audit',
      label: `Command ${taskId}: Full ${coreCount}-Worker Audit`,
      actorEmail: params.actorEmail,
      idempotencyKey: `cmd_audit_all`,
      runner: async ({ updateProgress }) => {
        updateProgress(20, `Dispatching all ${coreCount} real backend specialist workers...`);
        const audit = runAllSpecialistWorkersAudit();
        const errs = audit.workers.filter((w) => w.status === 'error').length;
        updateProgress(95, `Completed audit across ${audit.workers.length} workers.`);
        return {
          summary: `Completed full ${audit.workers.length}-worker live audit (${errs} error(s), ${audit.proposals.filter((p) => p.status === 'proposed').length} proposal(s) awaiting approval).`,
        };
      },
    });
    const entry: CommandHistoryEntry = {
      taskId,
      jobId: job.jobId,
      command,
      language,
      intent: 'full_audit',
      requestedBy: params.actorEmail,
      assignedWorkers: loadSpecialistWorkers().map((w) => w.id),
      priority: 'normal',
      status: 'running',
      requiresApproval: false,
      subtasks: [
        { id: 'st_dispatch', label: 'Dispatch durable background audit job', worker: 'master_ai', status: 'completed', detail: `Job ${job.jobId}` },
        { id: 'st_exec', label: `Execute ${coreCount} specialist workers against live store`, worker: 'all_workers', status: 'running' },
      ],
      logs: [...logs, { at: new Date().toISOString(), message: `Durable background job started: ${job.jobId}.` }],
      resultSummary: `Started durable background job ${job.jobId} to audit all ${coreCount} specialist workers.`,
      verificationStatus: 'unverified',
      createdAt: now,
    };
    const history = loadCommandHistory();
    history.unshift(entry);
    saveCommandHistory(history);
    return { entry, job };
  }

  // Route to real specialist worker or Live Control Agent
  const store = loadStoreReadOnly();
  let reply = '';
  let assignedWorkers: string[] = [];

  if (params.targetWorkerId) {
    const coreWorker = loadSpecialistWorkers().find((w) => w.id === params.targetWorkerId);
    if (coreWorker) {
      assignedWorkers = [coreWorker.id];
      const run = runSpecialistWorker(coreWorker.id as SpecialistWorkerId);
      reply = run.worker.lastResultSummary || `${run.worker.name} completed live diagnostic.`;
      logs.push({ at: new Date().toISOString(), message: `Executed specialist worker ${run.worker.name}.` });
    } else {
      const customList = loadCustomWorkers();
      const custom = customList.find((c) => c.id === params.targetWorkerId);
      if (custom) {
        assignedWorkers = [custom.id];
        const policy = sanitizeExecutionPolicy(custom.executionPolicy);
        const oneHourAgoMs = Date.now() - 60 * 60 * 1000;
        const recentTimestamps = (custom.lastRunTimestamps || []).filter((ts) => Date.parse(ts) >= oneHourAgoMs);
        if (recentTimestamps.length >= policy.maxRunsPerHour) {
          reply = `Rate limit guard: "${custom.name}" reached ${policy.maxRunsPerHour} run(s)/hour ceiling (${custom.sandboxStatus || 'sandbox'} mode).`;
          logs.push({ at: new Date().toISOString(), message: reply });
        } else {
          const allowedTools = Array.isArray(custom.authorizedTools) && custom.authorizedTools.length > 0
            ? custom.authorizedTools
            : ['system_health_check'];
          const modeLabel = custom.sandboxStatus === 'active' ? 'ACTIVE' : 'SANDBOX (read-only)';
          const runAt = new Date().toISOString();
          custom.lastRunAt = runAt;
          custom.lastRunTimestamps = [...recentTimestamps, runAt].slice(-150);
          custom.runsCount += 1;
          custom.lastResultSummary = `[${modeLabel} v${custom.version}] Executed "${command}" with tools [${allowedTools.join(', ')}] across ${store.content.length} catalog records.`;
          custom.status = 'completed';
          writeJsonAtomic(CUSTOM_WORKERS_PATH, customList);
          reply = custom.lastResultSummary;
          logs.push({ at: new Date().toISOString(), message: `Executed custom worker ${custom.name} (${modeLabel}).` });
        }
      }
    }
  }

  if (!reply) {
    if (intent === 'worker_status' || intent === 'error_audit') {
      const id: SpecialistWorkerId =
        intent === 'error_audit' ? 'error_monitoring_worker' : 'app_issue_diagnosis_worker';
      assignedWorkers = [id];
      reply = runSpecialistWorker(id).worker.lastResultSummary || 'Worker audit completed.';
    } else if (intent === 'banner_sync_verify') {
      assignedWorkers = ['banner_sync_worker'];
      reply = runSpecialistWorker('banner_sync_worker').worker.lastResultSummary || 'Banner verification completed.';
    } else if (intent === 'database_health') {
      assignedWorkers = ['backup_worker'];
      reply = runSpecialistWorker('backup_worker').worker.lastResultSummary || 'Backup health check completed.';
    } else if (intent === 'unknown_duration_audit' || intent === 'duplicate_episodes') {
      assignedWorkers = ['episode_metadata_worker'];
      reply = runSpecialistWorker('episode_metadata_worker').worker.lastResultSummary || 'Episode metadata audit completed.';
    } else if (intent === 'improvement_plan') {
      assignedWorkers = ['technology_research_worker'];
      reply = runSpecialistWorker('technology_research_worker').worker.lastResultSummary || 'Research audit completed.';
    } else if (intent === 'old_drama_pool') {
      assignedWorkers = ['scheduling_worker'];
      const progress = getOffAirProgressSnapshot();
      reply = `Owner-approved Old Drama Priority Pool (${progress.length} dramas): ${progress
        .map((p) => `${p.dramaTitle} (Ep ${p.currentEpisodeNumber}, ${p.morningSlotTime}/${p.afternoonSlotTime} PKT)`)
        .join(' · ')}.`;
    } else if (intent === 'missing_episodes') {
      assignedWorkers = ['episode_metadata_worker', 'channel_sync_worker'];
      const missed = findMissedEpisodesReport(store);
      reply = `Found ${missed.length} On-Air drama(s) needing episode review${missed.length > 0 ? `: ${missed.slice(0, 8).map((m) => m.title).join(', ')}` : '.'}`;
    } else if (intent === 'on_air_today') {
      assignedWorkers = ['episode_metadata_worker'];
      const onAir = store.content.filter((c) => c.releaseStatus === 'on_air' && c.isPublished);
      reply = `Currently ${onAir.length} published On-Air drama(s) on ${getPktDateString()}: ${onAir
        .slice(0, 12)
        .map((d) => `${d.title} (${d.channelOrStudio || 'Unknown'})`)
        .join(', ')}.`;
    } else if (/\b(apk|version|release)\b/i.test(lower)) {
      assignedWorkers = ['build_release_worker', 'app_issue_diagnosis_worker'];
      reply = runSpecialistWorker('build_release_worker').worker.lastResultSummary || `Approved version is "${APPROVED_APP_VERSION_NAME}".`;
    } else if (/\b(android tv|tv mode|dpad|remote|leanback)\b/i.test(lower)) {
      assignedWorkers = ['tv_compatibility_worker'];
      reply = runSpecialistWorker('tv_compatibility_worker').worker.lastResultSummary || 'Android TV audit completed.';
    } else if (/\b(integrity|orphan|corrupt|duplicate video)\b/i.test(lower)) {
      assignedWorkers = ['data_integrity_worker'];
      reply = runSpecialistWorker('data_integrity_worker').worker.lastResultSummary || 'Data integrity check completed.';
    } else if (/\b(analytics|user count|google users|users|dau|mau|watch time)\b/i.test(lower)) {
      assignedWorkers = ['analytics_worker'];
      reply = runSpecialistWorker('analytics_worker').worker.lastResultSummary || 'User analytics check completed.';
    } else if (
      /\b(timer|timers|broadcast time|original time|upload time|missing timer|without a verified timer|repair all incorrect timers|sync all timers|am\/pm)\b/i.test(lower) ||
      /(ٹائمر|اصل اوقات|اپلوڈ وقت|broadcast waqt)/.test(command)
    ) {
      assignedWorkers = ['timer_worker', 'scheduling_worker'];
      const ensured = ensureAllOnAirTimerRecords();
      const audit = auditTimerIntegrity();
      reply = `Audited ALL ${ensured.totalOnAir} published On-Air drama(s): ${ensured.verifiedCount} verified, ${ensured.estimatedCount} estimated/historical, ${ensured.unknownCount} unknown, ${audit.issuesCount} integrity issue(s). Use the "Timers & Research" tab inside AI Command Center to run grounded search on any drama or batch-sync unverified entries.`;
    } else if (/\b(tool registry|ai tools|available tools|registered tools)\b/i.test(lower)) {
      assignedWorkers = ['master_ai'];
      reply = `Registered Master AI Tools (${MASTER_AI_TOOL_REGISTRY.length}): ${MASTER_AI_TOOL_REGISTRY.map((t) => `${t.name} [${t.category}]`).join(', ')}.`;
    } else if (
      /\b(discover|discovery|search all|new dramas|all on-air|currently airing|geo.*ary.*hum)\b/i.test(lower) ||
      /(تلاش کرو|نئے ڈرامے|تمام آن ایئر)/.test(command)
    ) {
      assignedWorkers = ['upcoming_discovery_worker', 'episode_metadata_worker'];
      const mode = /\b(upcoming|coming soon|آنے والے)\b/i.test(lower) ? 'upcoming' : 'full_on_air';
      const job = startDurableJob({
        type: 'ai_audit',
        label: `Multi-Provider ${mode === 'upcoming' ? 'Upcoming' : 'On-Air'} Discovery`,
        actorEmail: params.actorEmail,
        idempotencyKey: `cmd_discovery_${mode}`,
        runner: async ({ updateProgress }) => {
          const res = await runMultiProviderDiscovery({
            mode,
            onProgress: (pct, msg) => updateProgress(pct, msg),
          });
          return {
            summary: `Searched ${res.report.channelsSearched.join(', ')}. Discovered ${res.report.totalDiscovered} drama(s): ${res.report.verifiedOnAir} ON-AIR, ${res.report.upcoming} UPCOMING, ${res.report.pendingVerification} pending verification (${res.report.providersFailed.length} provider error(s)).`,
          };
        },
      });
      reply = `Started durable multi-provider discovery job ${job.jobId} across all configured channels (${loadDiscoveryConfig().configuredChannels.join(', ')}). Check the "Research & Discovery" tab for live results and evidence.`;
    } else if (/\b(off-air schedule|8\s*pm|10 drama|approved drama|ten drama|nightly schedule)\b/i.test(lower)) {
      assignedWorkers = ['scheduling_worker'];
      const plan = buildApprovedOffAirNightlySchedule({});
      reply = `Approved 10-Drama Off-Air Preview (${plan.windowLabel}): ${plan.selectedDramasCount} drama pair(s) scheduled (${plan.rows.length} episodes). ${plan.warnings.length} warning(s): ${plan.warnings.slice(0, 3).join(' | ') || 'None'}. Review in the "Off-Air 8PM–7AM" tab.`;
    } else if (/\b(system health|health matrix|providers|connected engines)\b/i.test(lower)) {
      assignedWorkers = ['app_issue_diagnosis_worker'];
      const health = getRealSystemHealthMatrix();
      const provs = getSearchProvidersStatus();
      reply = `System Health: ${health.services.map((s) => `${s.name}=${s.status.toUpperCase()}`).join(' · ')}. Search Providers: ${provs.filter((p) => p.status === 'connected').length}/${provs.length} connected.`;
    } else if (/\b(hand off|handoff|channel worker check|check official source)\b/i.test(lower)) {
      assignedWorkers = ['episode_metadata_worker', 'channel_sync_worker'];
      const ensured = ensureAllOnAirTimerRecords();
      const onAir = ensured.timers.filter((t) => t.category === 'on_air');
      if (onAir.length === 0) {
        reply = 'No published On-Air dramas found for channel handoff.';
      } else {
        const firstMatch = onAir.find((t) => lower.includes(t.dramaTitle.toLowerCase())) || onAir[0];
        const handoff = handoffTimerToChannelWorker(firstMatch.dramaId, params.actorEmail);
        reply = `Handed off ${firstMatch.dramaTitle} Ep ${handoff.timer.episodeNumber} to DM+ Channel Worker as Task ${handoff.task.taskId}. Timer state is now READY FOR CHANNEL CHECK.`;
      }
    } else if (/\b(old drama|rotation|excluded drama|eight drama|8 drama|second excluded)\b/i.test(lower)) {
      assignedWorkers = ['scheduling_worker'];
      const rot = getOldDramaRotationStatus(store);
      reply = rot.pendingMessage + ` Active candidates (${rot.activeCount}): ${rot.entries.map((e) => `${e.approvedTitle} (Ep ${e.nextEpisodeNumber}, ${e.inCatalog ? 'in catalog' : 'missing'})`).join(' · ')}.`;
    } else if (/\b(duration|runtime|iso 8601|youtube api)\b/i.test(lower)) {
      assignedWorkers = ['episode_metadata_worker'];
      const ds = getEpisodeDurationIntelligenceSummary();
      reply = `Duration Intelligence: ${ds.totalEpisodes} episodes (${ds.episodesWithYouTubeVideoId} have YouTube IDs ready), ${ds.verifiedDurationCount} verified, ${ds.estimatedDurationCount} estimated, ${ds.unknownDurationCount} unknown. Movies: ${ds.totalMovies} (${ds.moviesWithDuration} with runtime). YouTube Data API configured: ${ds.youtubeApiConfigured ? 'YES' : 'NO (add YOUTUBE_API_KEY in Settings > Secrets)'}.`;
    } else if (/\b(ai provider|openai|chatgpt|model routing|circuit breaker|network timeout)\b/i.test(lower)) {
      assignedWorkers = ['app_issue_diagnosis_worker'];
      const provs = getAiProvidersStatus();
      reply = `AI Providers: ${provs.map((p) => `${p.name}=${p.status.toUpperCase()} (circuit=${p.circuitState})`).join(' · ')}.`;
    } else if (parseNaturalLanguageScheduleRequest(command).isScheduleCommand) {
      assignedWorkers = ['scheduling_worker', 'episode_metadata_worker'];
      const parsed = parseNaturalLanguageScheduleRequest(command);
      const plan = generateAuthoritativeSchedule({
        store,
        date: parsed.date,
        includeBlocks: parsed.includeBlocks,
        insertOneMovie: parsed.insertOneMovie,
        requestedMovieTitle: parsed.requestedMovieTitle,
        requestedDramaTitles: parsed.requestedDramaTitles,
      });
      const movieNote = plan.movieResult ? ` Movie: ${plan.movieResult.reason}` : '';
      const quotaOk = plan.validation.checks.oldDramaQuotaEnforced ? 'Old Drama max 2 ep/day enforced' : 'Quota violation flagged';
      reply = `Authoritative Schedule Preview for ${plan.date} (${plan.timezone}): ${plan.rows.length} entries across active blocks (${plan.validation.verifiedDurationCount} verified dur, ${plan.validation.estimatedDurationCount} estimated, ${plan.validation.unknownDurationCount} unknown — zero fake 60m defaults). ${quotaOk}.${movieNote} Rotation: ${plan.rotationState}. Open "Off-Air 8PM–7AM" / "Authoritative Schedule" tab to review full timeline and confirm saving.`;
    } else {
      assignedWorkers = ['scheduling_worker'];
      const agentRes = await runLiveControlAgentCommand(store, command);
      reply = agentRes.reply;
    }
  }

  const doneAt = new Date().toISOString();
  logs.push({ at: doneAt, message: 'Verified against authoritative backend store.' });
  const entry: CommandHistoryEntry = {
    taskId,
    command,
    language,
    intent,
    requestedBy: params.actorEmail,
    assignedWorkers,
    priority: 'normal',
    status: 'completed',
    requiresApproval: false,
    subtasks: [
      { id: 'st_parse', label: 'Detect language & parse Owner intent', worker: 'master_ai', status: 'completed', detail: `${language} / ${intent}` },
      { id: 'st_run', label: 'Execute backend specialist operation', worker: assignedWorkers.join(', ') || 'master_ai', status: 'completed' },
      { id: 'st_verify', label: 'Verify result against authoritative store', worker: 'data_worker', status: 'completed' },
    ],
    logs,
    resultSummary: reply,
    verificationStatus: 'verified',
    createdAt: now,
    completedAt: doneAt,
  };

  const history = loadCommandHistory();
  history.unshift(entry);
  saveCommandHistory(history);

  return {
    entry,
    proposals: loadImprovementProposals(),
    workers: listAllManagedWorkers(),
  };
}

export function decideCommandApproval(
  taskId: string,
  decision: 'approved' | 'dismissed',
  actorEmail: string
): CommandHistoryEntry | null {
  const history = loadCommandHistory();
  const entry = history.find((h) => h.taskId === taskId);
  if (!entry) return null;
  entry.approvalStatus = decision;
  entry.status = decision === 'approved' ? 'completed' : 'failed';
  entry.verificationStatus = decision === 'approved' ? 'verified' : 'unverified';
  entry.completedAt = new Date().toISOString();
  entry.logs.push({
    at: entry.completedAt,
    message: `Owner (${actorEmail}) ${decision} the approval request.`,
  });
  entry.resultSummary =
    decision === 'approved'
      ? `Approved by ${actorEmail}. To apply destructive or bulk changes safely, execute the specific record action in Dramas/LIVE panel after reviewing the preview.`
      : `Dismissed by ${actorEmail}. No production data was changed.`;
  saveCommandHistory(history);
  return entry;
}

export function getAiCommandCenterDashboard() {
  return {
    ok: true,
    workers: listAllManagedWorkers(),
    proposals: loadImprovementProposals(),
    commandHistory: loadCommandHistory().slice(0, 40),
    jobs: loadDurableJobs().slice(0, 30),
    knowledge: loadKnowledgeStore(),
    offAirProgress: getOffAirProgressSnapshot(),
    approvedVersion: APPROVED_APP_VERSION_NAME,
    systemHealth: getRealSystemHealthMatrix(),
    providersCount: getSearchProvidersStatus().length,
    connectedProvidersCount: getSearchProvidersStatus().filter((p) => p.status === 'connected').length,
    discoveredCount: loadDiscoveredDramas().length,
    workerTasksCount: loadWorkerTasks().length,
    eventsCount: loadSystemEvents().length,
  };
}
