import type { Episode, LiveBroadcastScheduleItem, MediaContent } from '../src/types';

export function formatExactDuration(seconds?: number): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Unknown';
  }
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

/**
 * Returns real verified duration in seconds only.
 * NEVER fabricates a 40-minute (2400s) default.
 */
export function getExactMediaDurationSeconds(
  ep?: Partial<Episode>,
  content?: Partial<MediaContent>
): number | undefined {
  if (ep && typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0) {
    return Math.round(ep.durationMinutes * 60);
  }
  if (
    content &&
    typeof content.durationMinutes === 'number' &&
    Number.isFinite(content.durationMinutes) &&
    content.durationMinutes > 0
  ) {
    return Math.round(content.durationMinutes * 60);
  }
  return undefined;
}

export interface DurationAuditSummary {
  totalEpisodes: number;
  verifiedWithRealDuration: number;
  unknownDurationCount: number;
  possibleDefault40mCount: number;
  totalMovies: number;
  moviesWithRealDuration: number;
  moviesUnknownDuration: number;
}

export function auditCatalogDurations(
  content: MediaContent[],
  episodes: Episode[]
): DurationAuditSummary {
  let verifiedWithRealDuration = 0;
  let unknownDurationCount = 0;
  let possibleDefault40mCount = 0;
  for (const ep of episodes) {
    if (typeof ep.durationMinutes === 'number' && Number.isFinite(ep.durationMinutes) && ep.durationMinutes > 0) {
      verifiedWithRealDuration += 1;
      if (ep.durationMinutes === 40) possibleDefault40mCount += 1;
    } else {
      unknownDurationCount += 1;
    }
  }
  const movies = content.filter((c) => c.type === 'movie');
  let moviesWithRealDuration = 0;
  let moviesUnknownDuration = 0;
  for (const m of movies) {
    if (typeof m.durationMinutes === 'number' && Number.isFinite(m.durationMinutes) && m.durationMinutes > 0) {
      moviesWithRealDuration += 1;
    } else {
      moviesUnknownDuration += 1;
    }
  }
  return {
    totalEpisodes: episodes.length,
    verifiedWithRealDuration,
    unknownDurationCount,
    possibleDefault40mCount,
    totalMovies: movies.length,
    moviesWithRealDuration,
    moviesUnknownDuration,
  };
}

export interface ScheduleValidationReport {
  totalSlots: number;
  exactDurationSlots: number;
  unknownDurationSlots: number;
  overlaps: Array<{ firstId: string; secondId: string; reason: string }>;
  gaps: Array<{ afterId: string; beforeId: string; gapSeconds: number }>;
}

/**
 * Second-accurate overlap & gap validator for PKT schedule items.
 * Flags unknown durations honestly rather than pretending they are exact.
 */
export function validateScheduleSecondAccurate(items: LiveBroadcastScheduleItem[]): ScheduleValidationReport {
  const sorted = [...items]
    .filter((i) => i.enabled)
    .sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`) || a.sortOrder - b.sortOrder);

  const overlaps: ScheduleValidationReport['overlaps'] = [];
  const gaps: ScheduleValidationReport['gaps'] = [];
  let exactDurationSlots = 0;
  let unknownDurationSlots = 0;

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    const durSec =
      typeof cur.durationSeconds === 'number' && cur.durationSeconds > 0
        ? cur.durationSeconds
        : typeof cur.durationMinutes === 'number' && cur.durationMinutes > 0
          ? Math.round(cur.durationMinutes * 60)
          : undefined;
    if (durSec !== undefined) exactDurationSlots += 1;
    else unknownDurationSlots += 1;

    if (i < sorted.length - 1 && durSec !== undefined) {
      const next = sorted[i + 1];
      if (next.date === cur.date) {
        const [ch, cm] = cur.startTime.split(':').map(Number);
        const [nh, nm] = next.startTime.split(':').map(Number);
        if (Number.isFinite(ch) && Number.isFinite(cm) && Number.isFinite(nh) && Number.isFinite(nm)) {
          const curEndSec = ch * 3600 + cm * 60 + durSec;
          const nextStartSec = nh * 3600 + nm * 60;
          if (curEndSec > nextStartSec) {
            overlaps.push({
              firstId: cur.id,
              secondId: next.id,
              reason: `${cur.dramaTitle} (${formatExactDuration(durSec)}) overlaps ${next.dramaTitle} at ${next.startTime}`,
            });
          } else if (nextStartSec - curEndSec > 300) {
            gaps.push({
              afterId: cur.id,
              beforeId: next.id,
              gapSeconds: nextStartSec - curEndSec,
            });
          }
        }
      }
    }
  }

  return {
    totalSlots: sorted.length,
    exactDurationSlots,
    unknownDurationSlots,
    overlaps,
    gaps,
  };
}
