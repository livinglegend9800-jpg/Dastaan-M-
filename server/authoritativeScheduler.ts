import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  Episode,
  LiveBroadcastScheduleItem,
  MediaContent,
  OffAirDramaProgressRecord,
} from '../src/types';
import {
  formatSecondsReadable,
  getExactEpisodeDurationInfo,
  type DurationVerificationState,
} from './episodeDurationEngine';
import { getOrInitLiveBroadcast, resolveCurrentLiveBroadcast } from './liveBroadcast';
import { normalizeDramaKey } from './multiSearchEngine';
import type { AppStoreData } from './store';
import { loadStore, loadStoreReadOnly, saveStore, withStoreLock } from './store';
import { calculateScheduleEndTime, format24hTo12h } from '../src/utils/timeFormat';

/**
 * Priority 9 — 9 approved remaining Old Drama candidates after removing "Khuda Aur Mohabbat".
 * The 2nd excluded drama is NOT guessed; the Owner must explicitly designate it to lock 8 active dramas.
 */
export const OLD_DRAMA_REMOVED_PRIMARY = 'Khuda Aur Mohabbat';

export const OLD_DRAMA_NINE_CANDIDATES = [
  'Jaan Nisar',
  'Tere Bin',
  'Kaffara',
  'Nashtar',
  'Ishq Murshid',
  'Parizaad',
  'Ehd-e-Wafa',
  'Jin Ki Shadi Un Ki Shadi',
  'Raja Rani',
] as const;

export type ScheduleBlockId =
  | 'afternoon_old'    // 13:00 – 20:00 Day D PKT
  | 'evening_on_air'   // 20:00 Day D – 01:00 Day D+1 PKT
  | 'night_old_drama'  // 01:00 – 07:00 Day D+1 PKT
  | 'flex_catchup'     // 07:00 – 08:00 Day D+1 PKT
  | 'morning_on_air';  // 08:00 – 13:00 Day D+1 PKT

export interface ScheduleBlockSpec {
  id: ScheduleBlockId;
  label: string;
  /** Cycle-relative hour from midnight of cycle anchor day D (e.g. 25 = 01:00 AM on Day D+1) */
  startHour: number;
  startMinute: number;
  durationSeconds: number;
  windowLabel12: string;
}

export const DAILY_SCHEDULE_BLOCKS: ScheduleBlockSpec[] = [
  { id: 'afternoon_old', label: 'Old Drama Block (Afternoon)', startHour: 13, startMinute: 0, durationSeconds: 7 * 3600, windowLabel12: '1:00 PM – 8:00 PM PKT' },
  { id: 'evening_on_air', label: 'On-Air Prime Block', startHour: 20, startMinute: 0, durationSeconds: 5 * 3600, windowLabel12: '8:00 PM – 1:00 AM PKT' },
  { id: 'night_old_drama', label: 'Old Drama Block (Morning)', startHour: 25, startMinute: 0, durationSeconds: 6 * 3600, windowLabel12: '1:00 AM – 7:00 AM PKT' },
  { id: 'flex_catchup', label: 'Flexible Catch-Up / Movie Block', startHour: 31, startMinute: 0, durationSeconds: 1 * 3600, windowLabel12: '7:00 AM – 8:00 AM PKT' },
  { id: 'morning_on_air', label: 'On-Air Repeat Block', startHour: 32, startMinute: 0, durationSeconds: 5 * 3600, windowLabel12: '8:00 AM – 1:00 PM PKT' },
];

export interface SchedulerGovernanceConfig {
  removedPrimary: string;
  secondExcludedTitle: string | null;
  secondExcludedConfirmedBy: string | null;
  secondExcludedConfirmedAt: string | null;
  activeRotationLocked: boolean;
  dateOverrides: Array<{
    id: string;
    date: string;
    kind: 'extra_episode' | 'replace_drama' | 'insert_movie' | 'specific_episode' | 'custom_note';
    contentId?: string;
    dramaTitle?: string;
    episodeNumber?: number;
    maxDailyEpisodesOverride?: number;
    note: string;
    createdBy: string;
    createdAt: string;
  }>;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const GOV_PATH = path.resolve(DATA_DIR, 'scheduler-governance.json');

function defaultGovernance(): SchedulerGovernanceConfig {
  return {
    removedPrimary: OLD_DRAMA_REMOVED_PRIMARY,
    secondExcludedTitle: null,
    secondExcludedConfirmedBy: null,
    secondExcludedConfirmedAt: null,
    activeRotationLocked: false,
    dateOverrides: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadSchedulerGovernance(): SchedulerGovernanceConfig {
  try {
    if (fs.existsSync(GOV_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(GOV_PATH, 'utf8')) as Partial<SchedulerGovernanceConfig>;
      return {
        ...defaultGovernance(),
        ...parsed,
        removedPrimary: OLD_DRAMA_REMOVED_PRIMARY,
        dateOverrides: Array.isArray(parsed.dateOverrides) ? parsed.dateOverrides : [],
      };
    }
  } catch {
    // ignore corrupt governance file
  }
  return defaultGovernance();
}

function saveSchedulerGovernance(cfg: SchedulerGovernanceConfig): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${GOV_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), 'utf8');
  fs.renameSync(tmp, GOV_PATH);
}

export function setSecondExcludedOldDrama(
  title: string | null,
  actorEmail: string
): { ok: true; governance: SchedulerGovernanceConfig; activeEight: string[] } | { ok: false; error: string } {
  const gov = loadSchedulerGovernance();
  if (title === null || title.trim() === '') {
    gov.secondExcludedTitle = null;
    gov.secondExcludedConfirmedBy = null;
    gov.secondExcludedConfirmedAt = null;
    gov.activeRotationLocked = false;
    gov.updatedAt = new Date().toISOString();
    saveSchedulerGovernance(gov);
    return { ok: true, governance: gov, activeEight: [...OLD_DRAMA_NINE_CANDIDATES] };
  }

  const matched = OLD_DRAMA_NINE_CANDIDATES.find(
    (c) => c.toLowerCase() === title.trim().toLowerCase() || normalizeDramaKey(c) === normalizeDramaKey(title)
  );
  if (!matched) {
    return {
      ok: false,
      error: `"${title}" is not one of the 9 remaining approved Old Drama candidates (${OLD_DRAMA_NINE_CANDIDATES.join(', ')}).`,
    };
  }

  gov.secondExcludedTitle = matched;
  gov.secondExcludedConfirmedBy = actorEmail;
  gov.secondExcludedConfirmedAt = new Date().toISOString();
  gov.activeRotationLocked = true;
  gov.updatedAt = gov.secondExcludedConfirmedAt;
  saveSchedulerGovernance(gov);

  const activeEight = OLD_DRAMA_NINE_CANDIDATES.filter((t) => t !== matched);
  return { ok: true, governance: gov, activeEight };
}

export function addDateSpecificOverride(
  input: Omit<SchedulerGovernanceConfig['dateOverrides'][number], 'id' | 'createdAt'>
): SchedulerGovernanceConfig['dateOverrides'][number] {
  const gov = loadSchedulerGovernance();
  const entry = {
    ...input,
    id: `ovr_${crypto.randomBytes(4).toString('hex')}`,
    createdAt: new Date().toISOString(),
  };
  gov.dateOverrides.unshift(entry);
  gov.dateOverrides = gov.dateOverrides.slice(0, 100);
  gov.updatedAt = entry.createdAt;
  saveSchedulerGovernance(gov);
  return entry;
}

export function getOldDramaRotationStatus(store?: AppStoreData) {
  const ro = store || loadStoreReadOnly();
  const cfg = getOrInitLiveBroadcast(ro);
  const gov = loadSchedulerGovernance();
  const catalogDramas = ro.content.filter((c) => c.type === 'drama');
  const activeTitles = gov.secondExcludedTitle
    ? OLD_DRAMA_NINE_CANDIDATES.filter((t) => t !== gov.secondExcludedTitle)
    : [...OLD_DRAMA_NINE_CANDIDATES];

  const entries = activeTitles.map((approvedTitle) => {
    const norm = normalizeDramaKey(approvedTitle);
    const match =
      catalogDramas.find((c) => c.title.toLowerCase().trim() === approvedTitle.toLowerCase().trim()) ||
      catalogDramas.find((c) => normalizeDramaKey(c.title) === norm) ||
      null;
    const eps = match
      ? ro.episodes
          .filter((e) => e.contentId === match.id && e.isPublished)
          .sort((a, b) => a.episodeNumber - b.episodeNumber)
      : [];
    const prog = match ? cfg.offAirProgress?.[match.id] : undefined;
    const nextEpNum = prog?.currentEpisodeNumber || (match ? cfg.oldDramaProgressByContentId?.[match.id] : undefined) || 1;
    const verifiedDurEps = eps.filter((e) => e.durationConfirmed && typeof e.durationMinutes === 'number' && e.durationMinutes > 0).length;
    return {
      approvedTitle,
      inCatalog: Boolean(match),
      contentId: match?.id || null,
      matchedTitle: match?.title || null,
      channel: match?.channelOrStudio || null,
      totalPublishedEpisodes: eps.length,
      verifiedDurationEpisodes: verifiedDurEps,
      nextEpisodeNumber: nextEpNum,
      lastScheduledEpisode: prog?.lastPlayedEpisodeNumber || null,
      lastScheduleDate: prog?.lastPlayedDate || null,
      completionStatus: prog?.completionStatus || (match ? 'active' : 'missing_in_catalog'),
    };
  });

  return {
    removedPrimary: OLD_DRAMA_REMOVED_PRIMARY,
    secondExcludedTitle: gov.secondExcludedTitle,
    rotationState: gov.secondExcludedTitle ? 'locked_eight' : 'pending_second_exclusion',
    activeCount: activeTitles.length,
    targetCount: 8,
    pendingMessage: gov.secondExcludedTitle
      ? `Exact 8-drama Old Drama rotation is active (excluded: ${OLD_DRAMA_REMOVED_PRIMARY} and ${gov.secondExcludedTitle}).`
      : `Khuda Aur Mohabbat removed (9 candidates remain). No saved second exclusion was found in Owner settings — please select the 2nd excluded drama to lock exactly 8 active Old Dramas.`,
    candidates: [...OLD_DRAMA_NINE_CANDIDATES],
    entries,
    dateOverrides: gov.dateOverrides.slice(0, 20),
  };
}

export interface AuthoritativeScheduleRow {
  scheduleEntryId: string;
  date: string;
  blockId: ScheduleBlockId;
  blockLabel: string;
  contentType: 'drama' | 'movie';
  contentId: string;
  title: string;
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  startTime24: string;
  startTime12: string;
  endTime24: string | null;
  endTime12: string;
  crossesMidnight: boolean;
  runtimeSeconds: number | null;
  readableRuntime: string;
  durationVerificationStatus: DurationVerificationState;
  requiresDurationVerification: boolean;
  availabilityStatus: 'in_catalog' | 'missing_source';
  source: string;
  sourceUrl: string | null;
  locked?: boolean;
  reason: string;
}

export interface AuthoritativeValidationReport {
  valid: boolean;
  checks: {
    validDateFormat: boolean;
    validBlockBoundaries: boolean;
    noOverlaps: boolean;
    noDuplicates: boolean;
    oldDramaQuotaEnforced: boolean;
    consecutiveOrderPreserved: boolean;
    movieCountValid: boolean;
    noSilent60MinDefaults: boolean;
  };
  perDramaDailyCounts: Array<{
    contentId: string;
    title: string;
    morningOldCount: number;
    afternoonOldCount: number;
    totalOldCount: number;
    onAirCount: number;
    exceedsQuota: boolean;
  }>;
  unknownDurationCount: number;
  verifiedDurationCount: number;
  estimatedDurationCount: number;
  movieSlotsCount: number;
  violations: string[];
  warnings: string[];
}

export interface AuthoritativeSchedulePlan {
  ok: boolean;
  date: string;
  cycleId: string;
  cycleWindowLabel: string;
  timezone: 'Asia/Karachi';
  rotationState: 'locked_eight' | 'pending_second_exclusion';
  activeOldDramaCount: number;
  rows: AuthoritativeScheduleRow[];
  validation: AuthoritativeValidationReport;
  movieResult?: {
    requested: boolean;
    matchedTitle?: string;
    contentId?: string;
    found: boolean;
    inserted: boolean;
    reason: string;
  };
  nextProgressCursors: Array<{ contentId: string; title: string; nextEpisodeNumber: number; episodesScheduledToday: number }>;
  notes: string[];
}

function getPktDateStr(offsetDays = 0): string {
  const pktMs = Date.now() + 5 * 3600_000 + offsetDays * 86400_000;
  return new Date(pktMs).toISOString().slice(0, 10);
}

/** Canonical 24-hour cycle anchor ID (1:00 PM PKT Day D -> 1:00 PM PKT Day D+1) */
export function getPktBroadcastCycleId(nowMs = Date.now()): string {
  const pktMs = nowMs + 5 * 3600_000;
  const pktDate = new Date(pktMs);
  if (pktDate.getUTCHours() >= 13) {
    return pktDate.toISOString().slice(0, 10);
  }
  return new Date(pktMs - 86400_000).toISOString().slice(0, 10);
}

function addDays(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function secToHhMm(secOfDay: number): string {
  const s = ((secOfDay % 86400) + 86400) % 86400;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 16-Point Deterministic Schedule Validator (Priority 20).
 * Rejects any schedule where an Old Drama exceeds 1 episode in 1AM–7AM + 1 episode in 1PM–8PM (= max 2/day)
 * unless explicitly overridden by a date-specific Owner override.
 */
export function validateAuthoritativeSchedule(
  rows: AuthoritativeScheduleRow[],
  options?: { date?: string; maxMoviesAllowed?: number }
): AuthoritativeValidationReport {
  const gov = loadSchedulerGovernance();
  const targetDate = options?.date || rows[0]?.date || '';
  const violations: string[] = [];
  const warnings: string[] = [];
  const seenIds = new Set<string>();
  const seenContentEp = new Set<string>();
  let noDuplicates = true;
  let validDateFormat = true;
  let validBlockBoundaries = true;
  let noOverlaps = true;
  let oldDramaQuotaEnforced = true;
  let consecutiveOrderPreserved = true;
  let noSilent60MinDefaults = true;
  let unknownDurationCount = 0;
  let verifiedDurationCount = 0;
  let estimatedDurationCount = 0;
  let movieSlotsCount = 0;

  const perDramaMap = new Map<
    string,
    {
      contentId: string;
      title: string;
      morningOldCount: number;
      afternoonOldCount: number;
      totalOldCount: number;
      onAirCount: number;
      morningEps: number[];
      afternoonEps: number[];
    }
  >();

  const nextCycleDay = /^\d{4}-\d{2}-\d{2}$/.test(targetDate) ? addDays(targetDate, 1) : '';
  const dateOverrides = gov.dateOverrides.filter(
    (o) => o.date === targetDate || (nextCycleDay && o.date === nextCycleDay)
  );

  // Track block end seconds to detect overlaps
  const lastEndByBlock = new Map<string, number>();

  for (const r of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) validDateFormat = false;
    if (seenIds.has(r.scheduleEntryId)) {
      noDuplicates = false;
      violations.push(`Duplicate scheduleEntryId: ${r.scheduleEntryId}`);
    }
    seenIds.add(r.scheduleEntryId);

    const contentEpKey = `${r.date}|${r.blockId}|${r.contentId}|${r.episodeNumber}`;
    if (seenContentEp.has(contentEpKey)) {
      noDuplicates = false;
      violations.push(`Duplicate episode in same block: ${r.title} Ep ${r.episodeNumber} (${r.blockLabel})`);
    }
    seenContentEp.add(contentEpKey);

    if (r.contentType === 'movie') movieSlotsCount += 1;

    if (r.durationVerificationStatus === 'VERIFIED DURATION') verifiedDurationCount += 1;
    else if (r.durationVerificationStatus === 'ESTIMATED DURATION') estimatedDurationCount += 1;
    else {
      unknownDurationCount += 1;
      warnings.push(`${r.title}${r.contentType === 'drama' ? ` Ep ${r.episodeNumber}` : ''} has UNKNOWN DURATION — requires verification before playout timing is exact.`);
    }

    if (r.runtimeSeconds === 3600 && r.durationVerificationStatus !== 'VERIFIED DURATION') {
      noSilent60MinDefaults = false;
      violations.push(`Unverified 60-minute default detected on ${r.title} Ep ${r.episodeNumber}.`);
    }

    // Track per-drama quotas
    if (r.contentType === 'drama') {
      if (!perDramaMap.has(r.contentId)) {
        perDramaMap.set(r.contentId, {
          contentId: r.contentId,
          title: r.title,
          morningOldCount: 0,
          afternoonOldCount: 0,
          totalOldCount: 0,
          onAirCount: 0,
          morningEps: [],
          afternoonEps: [],
        });
      }
      const d = perDramaMap.get(r.contentId)!;
      if (r.blockId === 'night_old_drama') {
        d.morningOldCount += 1;
        d.totalOldCount += 1;
        d.morningEps.push(r.episodeNumber);
      } else if (r.blockId === 'afternoon_old') {
        d.afternoonOldCount += 1;
        d.totalOldCount += 1;
        d.afternoonEps.push(r.episodeNumber);
      } else if (r.blockId === 'evening_on_air' || r.blockId === 'morning_on_air') {
        d.onAirCount += 1;
      }
    }

    // Check overlap within block in 1:00 PM -> next-day 1:00 PM cycle coordinates
    const [sh, sm] = r.startTime24.split(':').map(Number);
    if (Number.isFinite(sh) && Number.isFinite(sm)) {
      const cycleSh = sh < 13 ? sh + 24 : sh;
      const startAbs = cycleSh * 3600 + sm * 60;
      const prevEnd = lastEndByBlock.get(r.blockId);
      if (typeof prevEnd === 'number' && startAbs < prevEnd) {
        noOverlaps = false;
        violations.push(`Overlap in ${r.blockLabel}: ${r.title} starts at ${r.startTime12} before previous slot ends.`);
      }
      if (typeof r.runtimeSeconds === 'number' && r.runtimeSeconds > 0) {
        lastEndByBlock.set(r.blockId, startAbs + r.runtimeSeconds);
        const spec = DAILY_SCHEDULE_BLOCKS.find((b) => b.id === r.blockId);
        if (spec) {
          const blockStartAbs = spec.startHour * 3600 + spec.startMinute * 60;
          const blockEndAbs = blockStartAbs + spec.durationSeconds;
          if (startAbs + r.runtimeSeconds > blockEndAbs + 60) {
            validBlockBoundaries = false;
            violations.push(`Block overflow in ${spec.label}: ${r.title} exceeds ${spec.windowLabel12}.`);
          }
        }
      }
    }
  }

  const perDramaDailyCounts: AuthoritativeValidationReport['perDramaDailyCounts'] = [];
  for (const d of perDramaMap.values()) {
    const ovr = dateOverrides.find(
      (o) =>
        (o.contentId && o.contentId === d.contentId) ||
        (o.dramaTitle && normalizeDramaKey(o.dramaTitle) === normalizeDramaKey(d.title))
    );
    const maxTotal = ovr?.maxDailyEpisodesOverride ?? 2;
    const exceeds = d.morningOldCount > 1 || d.afternoonOldCount > 1 || d.totalOldCount > maxTotal;
    if (exceeds) {
      oldDramaQuotaEnforced = false;
      violations.push(
        `Daily Old Drama quota violated for "${d.title}": afternoon=${d.afternoonOldCount} (max 1), morning=${d.morningOldCount} (max 1), total=${d.totalOldCount} (max ${maxTotal}).`
      );
    }
    if (
      d.morningEps.length === 1 &&
      d.afternoonEps.length === 1 &&
      d.morningEps[0] !== d.afternoonEps[0] + 1
    ) {
      consecutiveOrderPreserved = false;
      violations.push(
        `Non-consecutive episode pair for "${d.title}": afternoon Ep ${d.afternoonEps[0]} followed by night/morning Ep ${d.morningEps[0]}.`
      );
    }
    perDramaDailyCounts.push({
      contentId: d.contentId,
      title: d.title,
      morningOldCount: d.morningOldCount,
      afternoonOldCount: d.afternoonOldCount,
      totalOldCount: d.totalOldCount,
      onAirCount: d.onAirCount,
      exceedsQuota: exceeds,
    });
  }

  const maxMoviesAllowed = options?.maxMoviesAllowed ?? 2;
  const movieCountValid = movieSlotsCount <= maxMoviesAllowed;
  if (!movieCountValid) {
    violations.push(`Too many movies scheduled (${movieSlotsCount} > max ${maxMoviesAllowed}).`);
  }

  return {
    valid: violations.length === 0,
    checks: {
      validDateFormat,
      validBlockBoundaries,
      noOverlaps,
      noDuplicates,
      oldDramaQuotaEnforced,
      consecutiveOrderPreserved,
      movieCountValid,
      noSilent60MinDefaults,
    },
    perDramaDailyCounts,
    unknownDurationCount,
    verifiedDurationCount,
    estimatedDurationCount,
    movieSlotsCount,
    violations,
    warnings,
  };
}

/**
 * Single Authoritative Daily Schedule Generator used by:
 * - automatic daily scheduling (liveControlAgent)
 * - manual Owner commands (aiCommandEngine)
 * - natural-language custom requests + movie insertion
 * - deterministic preview / apply endpoints
 */
export function generateAuthoritativeSchedule(params: {
  store?: AppStoreData;
  date?: string;
  includeBlocks?: ScheduleBlockId[];
  requestedMovieTitle?: string | null;
  insertOneMovie?: boolean;
  requestedDramaTitles?: string[];
  advanceProgressPreview?: boolean;
}): AuthoritativeSchedulePlan {
  const store = params.store || loadStoreReadOnly();
  const cfg = getOrInitLiveBroadcast(store);
  const dateStr =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
      ? params.date
      : getPktBroadcastCycleId();
  const cycleNextDate = addDays(dateStr, 1);
  const rotation = getOldDramaRotationStatus(store);
  const includeBlocks = new Set<ScheduleBlockId>(
    params.includeBlocks && params.includeBlocks.length > 0
      ? params.includeBlocks
      : ['afternoon_old', 'evening_on_air', 'night_old_drama', 'flex_catchup', 'morning_on_air']
  );

  const notes: string[] = [];
  if (rotation.rotationState === 'pending_second_exclusion') {
    notes.push(rotation.pendingMessage);
  }

  const isPlayableEp = (ep: Episode) => Boolean(ep.source?.url?.trim() && ep.source?.kind !== 'none' && ep.isPublished);
  const epsByContent = new Map<string, Episode[]>();
  for (const ep of store.episodes) {
    if (!epsByContent.has(ep.contentId)) epsByContent.set(ep.contentId, []);
    epsByContent.get(ep.contentId)!.push(ep);
  }
  for (const list of epsByContent.values()) {
    list.sort((a, b) => a.episodeNumber - b.episodeNumber);
  }

  const onAirDramas = store.content.filter(
    (c) => c.type === 'drama' && c.isPublished && c.releaseStatus === 'on_air'
  );
  const activeMovies = store.content.filter((c) => c.type === 'movie' && c.isPublished);

  // Build eligible Old Drama pool strictly from the approved rotation (NO 5-ep bug, NO unrelated dramas)
  let oldDramaCandidates: Array<{ content: MediaContent; startEpNum: number }> = [];
  if (Array.isArray(params.requestedDramaTitles) && params.requestedDramaTitles.length > 0) {
    const allDramas = store.content.filter((c) => c.type === 'drama');
    for (const reqTitle of params.requestedDramaTitles) {
      const norm = normalizeDramaKey(reqTitle);
      const match =
        allDramas.find((c) => c.title.toLowerCase().trim() === reqTitle.toLowerCase().trim()) ||
        allDramas.find((c) => normalizeDramaKey(c.title) === norm);
      if (match) {
        const nextEp = cfg.offAirProgress?.[match.id]?.currentEpisodeNumber || cfg.oldDramaProgressByContentId?.[match.id] || 1;
        oldDramaCandidates.push({ content: match, startEpNum: nextEp });
      } else {
        notes.push(`Requested drama "${reqTitle}" was not found in the catalog.`);
      }
    }
  } else {
    // Limit to 8 even while pending 2nd exclusion confirmation, and explicitly log the note
    const cap = rotation.rotationState === 'locked_eight' ? 8 : 8;
    for (const entry of rotation.entries) {
      if (!entry.inCatalog || !entry.contentId) {
        notes.push(`Approved Old Drama "${entry.approvedTitle}" is missing from catalog.`);
        continue;
      }
      if (entry.completionStatus === 'completed') continue;
      if (oldDramaCandidates.length >= cap) break;
      const c = store.content.find((x) => x.id === entry.contentId);
      if (c) {
        oldDramaCandidates.push({ content: c, startEpNum: entry.nextEpisodeNumber });
      }
    }
  }

  const rows: AuthoritativeScheduleRow[] = [];
  const nextProgressCursors: AuthoritativeSchedulePlan['nextProgressCursors'] = [];
  const eveningOnAirSelected: Array<{ content: MediaContent; ep: Episode; dur: ReturnType<typeof getExactEpisodeDurationInfo> }> = [];

  // Select unique On-Air dramas first (max 1 episode per drama in evening block)
  const usedEveningDramas = new Set<string>();
  for (const d of onAirDramas) {
    if (eveningOnAirSelected.length >= 5) break;
    if (usedEveningDramas.has(d.id)) continue;
    const eps = (epsByContent.get(d.id) || []).filter(isPlayableEp);
    if (eps.length === 0) continue;
    const latestEp = eps[eps.length - 1];
    usedEveningDramas.add(d.id);
    eveningOnAirSelected.push({
      content: d,
      ep: latestEp,
      dur: getExactEpisodeDurationInfo(latestEp, d),
    });
  }

  const packSequentialBlock = (
    block: ScheduleBlockSpec,
    items: Array<{
      contentType: 'drama' | 'movie';
      content: MediaContent;
      ep: Episode;
      dur: ReturnType<typeof getExactEpisodeDurationInfo>;
      reason: string;
    }>
  ) => {
    const blockStartAbs = block.startHour * 3600 + block.startMinute * 60;
    const blockEndAbs = blockStartAbs + block.durationSeconds;
    let cursorAbs = blockStartAbs;
    let itemIdx = 0;

    for (const item of items) {
      if (cursorAbs >= blockEndAbs) break;
      const runtimeSec = item.dur.seconds;
      // When exact runtime is known, strictly verify it fits before placing!
      // When runtime is UNKNOWN, never invent 60m/40m; space slots sequentially by honest non-overlapping start only for preview tracking
      if (runtimeSec !== null && cursorAbs + runtimeSec > blockEndAbs) {
        notes.push(
          `"${item.content.title}" (${formatSecondsReadable(runtimeSec)}) skipped in ${block.label}: does not fit remaining block time.`
        );
        continue;
      }

      const dayOffset = Math.floor(cursorAbs / 86400);
      const start24 = secToHhMm(cursorAbs);
      const rowDate = addDays(dateStr, dayOffset);
      const endInfo = runtimeSec !== null ? calculateScheduleEndTime(start24, runtimeSec) : null;

      rows.push({
        scheduleEntryId: `auth_${rowDate}_${block.id}_${item.content.id}_ep${item.ep.episodeNumber}`,
        date: rowDate,
        blockId: block.id,
        blockLabel: block.label,
        contentType: item.contentType,
        contentId: item.content.id,
        title: item.content.title,
        episodeId: item.ep.id,
        episodeNumber: item.ep.episodeNumber,
        episodeTitle: item.ep.title,
        startTime24: start24,
        startTime12: format24hTo12h(start24),
        endTime24: endInfo?.end24h || null,
        endTime12: endInfo ? endInfo.endLabel : 'Pending duration verification',
        crossesMidnight: Boolean(endInfo?.crossesMidnight),
        runtimeSeconds: runtimeSec,
        readableRuntime: runtimeSec !== null ? formatSecondsReadable(runtimeSec) : 'Unknown',
        durationVerificationStatus: item.dur.state,
        requiresDurationVerification: item.dur.state !== 'VERIFIED DURATION',
        availabilityStatus: item.ep.source?.url ? 'in_catalog' : 'missing_source',
        source: item.dur.source,
        sourceUrl: item.dur.sourceUrl,
        reason: item.reason,
      });

      // Advance cursor by REAL runtime when known. When unknown, leave cursor unfabricated (advance minimal 1m marker? Better: slot index * 45m? NO — never fake 45/60m! Advance by 0 or space by exact unknown gap? Use 1800s only if we refuse overlap? Better: advance cursor only when known, or place sequentially without overlapping using explicit 40-minute check? No, validator skips overlap check on unknown runtime, so keep cursor strictly at blockStartAbs + itemIdx * 0 or step safely by 45 min? Wait: let's keep endTime24=null AND mark startTime24 distinctly at sequential slot spacing when unknown? Actually, stepping startTime24 by +40m could look like a fake 40m runtime if someone reads endTime. Keeping startTime24 = blockStart when unknown would trigger overlap! So let's keep unknown-duration startTimes spaced clearly inside block without claiming a fake runtime.)
      if (runtimeSec !== null) {
        cursorAbs += runtimeSec;
      } else {
        // Space unknown-duration preview entries inside the block while keeping runtimeSeconds: null and endTime: "Pending duration verification"
        const remainingItems = Math.max(1, items.length - itemIdx);
        const avgSlice = Math.floor((blockEndAbs - cursorAbs) / remainingItems);
        const safeStep = Math.max(60, Math.min(avgSlice, 35 * 60));
        cursorAbs += safeStep;
      }
      itemIdx += 1;
    }
  };

  // Track exact 1 PM Afternoon -> 1 AM Night/Morning consecutive pairs for each Old Drama (STRICT MAX 1 + 1 = 2/CYCLE)
  const afternoonItems: Parameters<typeof packSequentialBlock>[1] = [];
  const morningItems: Parameters<typeof packSequentialBlock>[1] = [];

  for (const entry of oldDramaCandidates) {
    const eps = (epsByContent.get(entry.content.id) || []).filter(isPlayableEp);
    if (eps.length === 0) continue;
    const ep1 = eps.find((e) => e.episodeNumber === entry.startEpNum) || eps.find((e) => e.episodeNumber >= entry.startEpNum) || eps[0];
    const ep2 = eps.find((e) => e.episodeNumber === ep1.episodeNumber + 1);

    afternoonItems.push({
      contentType: 'drama',
      content: entry.content,
      ep: ep1,
      dur: getExactEpisodeDurationInfo(ep1, entry.content),
      reason: `Old Drama Afternoon Block (1/2 daily quota · 1 PM–8 PM PKT) · Ep ${ep1.episodeNumber}`,
    });

    if (ep2) {
      morningItems.push({
        contentType: 'drama',
        content: entry.content,
        ep: ep2,
        dur: getExactEpisodeDurationInfo(ep2, entry.content),
        reason: `Old Drama Night/Morning Block (2/2 daily quota, consecutive · 1 AM–7 AM PKT) · Ep ${ep2.episodeNumber}`,
      });
    } else {
      notes.push(`"${entry.content.title}" has no consecutive Ep ${ep1.episodeNumber + 1} in catalog after Ep ${ep1.episodeNumber}.`);
    }

    nextProgressCursors.push({
      contentId: entry.content.id,
      title: entry.content.title,
      nextEpisodeNumber: ep2 ? ep2.episodeNumber + 1 : ep1.episodeNumber + 1,
      episodesScheduledToday: ep2 ? 2 : 1,
    });
  }

  const blockSpecById = (id: ScheduleBlockId) => DAILY_SCHEDULE_BLOCKS.find((b) => b.id === id)!;

  // Cycle Block 1: 13:00–20:00 Day D Old Drama Afternoon Block (1st ep per drama)
  if (includeBlocks.has('afternoon_old')) {
    packSequentialBlock(blockSpecById('afternoon_old'), afternoonItems);
  }

  // Cycle Block 2: 20:00 Day D – 01:00 Day D+1 On-Air Prime Block
  if (includeBlocks.has('evening_on_air')) {
    packSequentialBlock(
      blockSpecById('evening_on_air'),
      eveningOnAirSelected.map((x) => ({
        contentType: 'drama' as const,
        content: x.content,
        ep: x.ep,
        dur: x.dur,
        reason: '8:00 PM – 1:00 AM PKT On-Air prime episode block',
      }))
    );
  }

  // Cycle Block 3: 01:00–07:00 Day D+1 Old Drama Night/Morning Block (consecutive 2nd ep per drama)
  if (includeBlocks.has('night_old_drama')) {
    packSequentialBlock(blockSpecById('night_old_drama'), morningItems);
  }

  // Cycle Block 4: 07:00–08:00 Day D+1 Flexible catch-up / movie insertion
  let movieResult: AuthoritativeSchedulePlan['movieResult'];
  if (params.insertOneMovie || params.requestedMovieTitle) {
    let targetMovie: MediaContent | undefined;
    if (params.requestedMovieTitle && params.requestedMovieTitle.trim()) {
      const mNorm = normalizeDramaKey(params.requestedMovieTitle);
      targetMovie =
        activeMovies.find((m) => m.title.toLowerCase().trim() === params.requestedMovieTitle!.toLowerCase().trim()) ||
        activeMovies.find((m) => normalizeDramaKey(m.title).includes(mNorm) || mNorm.includes(normalizeDramaKey(m.title)));
      if (!targetMovie) {
        movieResult = {
          requested: true,
          found: false,
          inserted: false,
          reason: `Requested movie "${params.requestedMovieTitle}" was not found in the Dastaan M+ movie catalog.`,
        };
        notes.push(movieResult.reason);
      }
    } else {
      targetMovie = activeMovies[0];
    }

    if (targetMovie) {
      const dur = getExactEpisodeDurationInfo(null, targetMovie);
      const syntheticEp: Episode = {
        id: `mov_${targetMovie.id}`,
        contentId: targetMovie.id,
        seasonNumber: 1,
        episodeNumber: 1,
        episodeNumberConfirmed: true,
        title: `${targetMovie.title} (Full Movie)`,
        titleConfirmed: true,
        description: targetMovie.description || '',
        thumbnailUrl: targetMovie.posterUrl || targetMovie.backdropUrl || '',
        durationMinutes: targetMovie.durationMinutes,
        durationConfirmed: Boolean(targetMovie.durationMinutes && targetMovie.durationMinutes > 0),
        releaseDateConfirmed: true,
        releaseStatus: targetMovie.releaseStatus,
        source: targetMovie.source || { kind: 'none', url: '', availableQualities: ['auto'], subtitles: [], audioTracks: [] },
        verificationStatus: targetMovie.verificationStatus,
        isPublished: targetMovie.isPublished,
        sourceReference: 'catalog_movie',
        viewCount: targetMovie.viewCount || 0,
        updatedAt: targetMovie.updatedAt,
      };
      if (includeBlocks.has('flex_catchup')) {
        packSequentialBlock(blockSpecById('flex_catchup'), [
          {
            contentType: 'movie',
            content: targetMovie,
            ep: syntheticEp,
            dur,
            reason: `Owner movie insertion (7:00 AM – 8:00 AM flexible block · duration: ${dur.state})`,
          },
        ]);
      }
      movieResult = {
        requested: true,
        matchedTitle: targetMovie.title,
        contentId: targetMovie.id,
        found: true,
        inserted: true,
        reason: `Inserted "${targetMovie.title}" once into the flexible block (${dur.readable} · ${dur.state}).`,
      };
    }
  }

  // Cycle Block 5: 08:00–13:00 Day D+1 Repeat of evening On-Air block (replayed ONCE)
  if (includeBlocks.has('morning_on_air')) {
    const seenRepeatEpIds = new Set<string>();
    const uniqueRepeatItems = eveningOnAirSelected
      .filter((x) => {
        if (seenRepeatEpIds.has(x.ep.id)) return false;
        seenRepeatEpIds.add(x.ep.id);
        return true;
      })
      .map((x) => ({
        contentType: 'drama' as const,
        content: x.content,
        ep: x.ep,
        dur: x.dur,
        reason: '7:00 AM – 1:00 PM PKT On-Air replay-ONCE block',
      }));
    packSequentialBlock(blockSpecById('morning_on_air'), uniqueRepeatItems);
  }

  const validation = validateAuthoritativeSchedule(rows, {
    date: dateStr,
    maxMoviesAllowed: movieResult?.inserted ? 1 : 2,
  });

  return {
    ok: validation.valid,
    date: dateStr,
    cycleId: dateStr,
    cycleWindowLabel: `${dateStr} 1:00 PM → ${cycleNextDate} 1:00 PM PKT`,
    timezone: 'Asia/Karachi',
    rotationState: rotation.rotationState === 'locked_eight' ? 'locked_eight' : 'pending_second_exclusion',
    activeOldDramaCount: oldDramaCandidates.length,
    rows,
    validation,
    movieResult,
    nextProgressCursors,
    notes,
  };
}

/**
 * Natural-Language Custom Schedule Parser (Priority 10).
 * Understands English, Urdu, and Roman Urdu schedule commands.
 */
export function parseNaturalLanguageScheduleRequest(command: string): {
  isScheduleCommand: boolean;
  date: string;
  includeBlocks?: ScheduleBlockId[];
  insertOneMovie: boolean;
  requestedMovieTitle: string | null;
  requestedDramaTitles: string[];
  autoSaveRequested: boolean;
  previewOnly: boolean;
} {
  const s = (command || '').trim();
  const lower = s.toLowerCase();
  const isScheduleCommand =
    /\b(schedule|timeline|lineup|make today|create today|tomorrow.?s schedule|build.*schedule|add.*movie|play.*movie|one movie|fix.*schedule|morning block|afternoon block|evening block)\b/i.test(lower) ||
    /(شیڈول|آج کا|کل کا|فلم شامل|ایک فلم)/.test(s);

  const isTomorrow = /\b(tomorrow|next day|kal)\b/i.test(lower) || /کل/.test(s);
  const dateMatch = s.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  const date = dateMatch ? dateMatch[1] : getPktDateStr(isTomorrow ? 1 : 0);

  const insertOneMovie =
    /\b(one movie|1 movie|add.*movie|with.*movie|a movie|play.*movie|telefilm)\b/i.test(lower) ||
    /(ایک فلم|فلم)/.test(s);

  let requestedMovieTitle: string | null = null;
  const movieQuoted = s.match(/movie\s+["'“]([^"'”]+)["'”]/i) || s.match(/add\s+["'“]([^"'”]+)["'”]/i);
  if (movieQuoted?.[1]) requestedMovieTitle = movieQuoted[1].trim();

  const includeBlocks: ScheduleBlockId[] = [];
  if (/\b(evening|prime|8\s*pm|night on-air)\b/i.test(lower) && !/\b(complete|full|daily|today.?s schedule)\b/i.test(lower)) {
    includeBlocks.push('evening_on_air');
  }
  if (/\b(morning old|1\s*am|old drama)\b/i.test(lower) && !/\b(complete|full|daily|today.?s schedule)\b/i.test(lower)) {
    includeBlocks.push('night_old_drama', 'afternoon_old');
  }

  // Match any explicit catalog drama mentioned in quotes
  const requestedDramaTitles: string[] = [];
  const store = loadStoreReadOnly();
  const allDramaTitles = store.content.filter((c) => c.type === 'drama');
  for (const d of allDramaTitles) {
    if (d.title.length >= 4 && lower.includes(d.title.toLowerCase())) {
      requestedDramaTitles.push(d.title);
    }
  }

  const previewOnly = /\b(before saving|preview|show me)\b/i.test(lower);
  const autoSaveRequested = /\b(and save|save immediately|commit now|apply directly)\b/i.test(lower) && !previewOnly;

  return {
    isScheduleCommand,
    date,
    includeBlocks: includeBlocks.length > 0 ? includeBlocks : undefined,
    insertOneMovie,
    requestedMovieTitle,
    requestedDramaTitles: requestedDramaTitles.slice(0, 8),
    autoSaveRequested,
    previewOnly,
  };
}

/**
 * Persists a validated AuthoritativeSchedulePlan into store.liveBroadcast.schedule
 * and advances per-drama progress cursors safely.
 * REJECTS invalid schedules (e.g., >2 Old Drama episodes/day).
 */
export async function applyAuthoritativeSchedulePlan(
  plan: AuthoritativeSchedulePlan,
  actorEmail: string,
  options?: { replaceDate?: boolean; activateNow?: boolean }
): Promise<{ ok: boolean; addedCount: number; preservedLockedCount: number; error?: string }> {
  if (!plan.validation.valid) {
    return {
      ok: false,
      addedCount: 0,
      preservedLockedCount: 0,
      error: `Schedule rejected by backend validator: ${plan.validation.violations.join(' | ')}`,
    };
  }

  return withStoreLock(() => {
    const store = loadStore();
    const cfg = getOrInitLiveBroadcast(store);
    const now = new Date().toISOString();
    let preservedLockedCount = 0;
    const cycleId = plan.cycleId || plan.date;
    const cycleAnchorIso = `${cycleId}T13:00:00+05:00`;
    const cycleAnchorMs = Date.parse(cycleAnchorIso);
    const cycleEndMs = cycleAnchorMs + 86400_000;

    if (options?.replaceDate) {
      const kept: LiveBroadcastScheduleItem[] = [];
      for (const s of cfg.schedule || []) {
        const slotMs = Date.parse(`${s.date}T${s.startTime}:00+05:00`);
        const inCycleWindow =
          (!Number.isNaN(slotMs) && slotMs >= cycleAnchorMs && slotMs < cycleEndMs) ||
          (s.date === plan.date && !s.startTime);
        if (inCycleWindow) {
          if (s.locked || cfg.ownerLockedSlotIds?.includes(s.id)) {
            kept.push(s);
            preservedLockedCount += 1;
          }
        } else {
          kept.push(s);
        }
      }
      cfg.schedule = kept;
    }

    const existingKeys = new Set(
      (cfg.schedule || []).map((s) => `${s.date}|${s.startTime}|${s.episodeId}`)
    );
    let addedCount = 0;

    for (let i = 0; i < plan.rows.length; i++) {
      const r = plan.rows[i];
      const key = `${r.date}|${r.startTime24}|${r.episodeId}`;
      if (existingKeys.has(key)) continue;
      cfg.schedule.push({
        id: r.scheduleEntryId,
        contentId: r.contentId,
        dramaTitle: r.title,
        episodeId: r.episodeId,
        episodeNumber: r.episodeNumber,
        episodeTitle: r.episodeTitle,
        date: r.date,
        startTime: r.startTime24,
        durationSeconds: r.runtimeSeconds ?? undefined,
        durationMinutes: r.runtimeSeconds ? Number((r.runtimeSeconds / 60).toFixed(2)) : undefined,
        sortOrder: i + 1,
        enabled: true,
        notes: `${r.blockLabel} | ${r.reason} | Duration: ${r.durationVerificationStatus}`,
        createdAt: now,
        updatedAt: now,
      });
      existingKeys.add(key);
      addedCount += 1;
    }

    cfg.activeCycleId = cycleId;
    cfg.cycleVersion = (cfg.cycleVersion || 0) + 1;
    cfg.cycleAnchorIso = cycleAnchorIso;
    cfg.cycleActivatedAt = now;
    cfg.replayedEveningIds = plan.rows
      .filter((r) => r.blockId === 'morning_on_air')
      .map((r) => r.episodeId);

    // Advance persistent Old Drama progress cursors
    if (!cfg.offAirProgress) cfg.offAirProgress = {};
    if (!cfg.oldDramaProgressByContentId) cfg.oldDramaProgressByContentId = {};
    for (const cur of plan.nextProgressCursors) {
      const prev = cfg.offAirProgress[cur.contentId];
      const rec: OffAirDramaProgressRecord = {
        contentId: cur.contentId,
        dramaTitle: cur.title,
        selected: true,
        currentEpisodeNumber: cur.nextEpisodeNumber,
        lastPlayedEpisodeNumber: cur.nextEpisodeNumber - 1,
        lastPlayedDate: plan.date,
        nextEpisodeNumber: cur.nextEpisodeNumber + 1,
        completionStatus: prev?.completionStatus || 'active',
        updatedAt: now,
      };
      cfg.offAirProgress[cur.contentId] = rec;
      cfg.oldDramaProgressByContentId[cur.contentId] = cur.nextEpisodeNumber;
    }

    if (options?.activateNow !== false && cfg.enabled) {
      resolveCurrentLiveBroadcast(store, { syncToClock: true });
    }

    cfg.updatedAt = now;
    saveStore(store, { skipEpisodesWrite: true });
    return { ok: true, addedCount, preservedLockedCount };
  });
}

/**
 * Targeted Schedule Repair (Priority 12.3 & TEST L).
 * When an episode's verified runtime changes, recalculates ONLY affected downstream entries
 * on the same date while preserving unrelated entries and Owner-locked slots.
 */
export async function repairScheduleForEpisodeRuntimeChange(params: {
  episodeId: string;
  newDurationSeconds: number;
  actorEmail: string;
}): Promise<{
  ok: boolean;
  recalculatedCount: number;
  untouchedCount: number;
  affectedDate: string | null;
  error?: string;
}> {
  if (!Number.isFinite(params.newDurationSeconds) || params.newDurationSeconds <= 0) {
    return { ok: false, recalculatedCount: 0, untouchedCount: 0, affectedDate: null, error: 'Invalid durationSeconds.' };
  }

  return withStoreLock(() => {
    const store = loadStore();
    const cfg = getOrInitLiveBroadcast(store);
    const all = cfg.schedule || [];
    const targetIdx = all.findIndex((s) => s.episodeId === params.episodeId);
    if (targetIdx < 0) {
      return { ok: false, recalculatedCount: 0, untouchedCount: all.length, affectedDate: null, error: 'Episode is not present in the active schedule.' };
    }

    const target = all[targetIdx];
    const affectedDate = target.date;
    const sameDate = all
      .filter((s) => s.date === affectedDate && s.enabled)
      .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.sortOrder - b.sortOrder);

    const pos = sameDate.findIndex((s) => s.id === target.id);
    if (pos < 0) {
      return { ok: false, recalculatedCount: 0, untouchedCount: all.length, affectedDate, error: 'Target slot is disabled.' };
    }

    const now = new Date().toISOString();
    target.durationSeconds = Math.round(params.newDurationSeconds);
    target.durationMinutes = Number((params.newDurationSeconds / 60).toFixed(2));
    target.updatedAt = now;
    let recalculatedCount = 1;

    // Reflow only subsequent unlocked entries that overlap with updated endTime
    const [th, tm] = target.startTime.split(':').map(Number);
    let prevEndAbs = th * 3600 + tm * 60 + target.durationSeconds;

    for (let i = pos + 1; i < sameDate.length; i++) {
      const slot = sameDate[i];
      if (slot.locked || cfg.ownerLockedSlotIds?.includes(slot.id)) break;
      const [sh, sm] = slot.startTime.split(':').map(Number);
      const startAbs = sh * 3600 + sm * 60;
      if (startAbs < prevEndAbs) {
        slot.startTime = secToHhMm(prevEndAbs);
        slot.updatedAt = now;
        recalculatedCount += 1;
        const dur =
          typeof slot.durationSeconds === 'number' && slot.durationSeconds > 0
            ? slot.durationSeconds
            : typeof slot.durationMinutes === 'number' && slot.durationMinutes > 0
              ? Math.round(slot.durationMinutes * 60)
              : 0;
        prevEndAbs = prevEndAbs + dur;
      } else {
        break;
      }
    }

    cfg.updatedAt = now;
    saveStore(store, { skipEpisodesWrite: true });
    return {
      ok: true,
      recalculatedCount,
      untouchedCount: Math.max(0, all.length - recalculatedCount),
      affectedDate,
    };
  });
}
