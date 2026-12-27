/**
 * Canonical PKT (Asia/Karachi, UTC+5) 12-hour AM/PM time formatting,
 * end-time calculation across midnight boundaries, and non-negative countdown helpers.
 * Never produces malformed strings like "16 PM", "18 AM", or "4 PM AM".
 */

export const PKT_TIMEZONE = 'Asia/Karachi';

export function format24hTo12h(rawTime?: string | null): string {
  if (!rawTime || typeof rawTime !== 'string') return 'Unknown';
  const cleaned = rawTime.trim().replace(/\s*(am|pm|pkt)\s*/gi, '');
  const match = cleaned.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return 'Unknown';
  const h24 = Number(match[1]);
  const mins = Number(match[2]);
  if (!Number.isFinite(h24) || !Number.isFinite(mins) || h24 < 0 || h24 > 23 || mins < 0 || mins > 59) {
    return 'Unknown';
  }
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(mins).padStart(2, '0')} ${period}`;
}

export function formatDurationExact(seconds?: number | null): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Duration unknown';
  }
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m ${String(s).padStart(2, '0')}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function calculateScheduleEndTime(
  start24h: string,
  durationSeconds?: number | null
): { endLabel: string; crossesMidnight: boolean; end24h: string | null } {
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return { endLabel: 'Unknown', crossesMidnight: false, end24h: null };
  }
  const m = start24h.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return { endLabel: 'Unknown', crossesMidnight: false, end24h: null };
  const startSec = Number(m[1]) * 3600 + Number(m[2]) * 60;
  const endTotalSec = startSec + Math.round(durationSeconds);
  const crossesMidnight = endTotalSec >= 86400;
  const wrapped = ((endTotalSec % 86400) + 86400) % 86400;
  const eh = Math.floor(wrapped / 3600);
  const em = Math.floor((wrapped % 3600) / 60);
  const end24h = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
  return {
    endLabel: `${format24hTo12h(end24h)}${crossesMidnight ? ' (next day)' : ''}`,
    crossesMidnight,
    end24h,
  };
}

export function formatCountdownLabel(targetIso?: string | null, verificationStatus?: string): {
  label: string;
  state: 'upcoming' | 'available' | 'delayed' | 'pending';
  remainingSeconds: number;
} {
  if (!targetIso) {
    return { label: 'Verification pending', state: 'pending', remainingSeconds: 0 };
  }
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) {
    return { label: 'Verification pending', state: 'pending', remainingSeconds: 0 };
  }
  const diffSec = Math.floor((targetMs - Date.now()) / 1000);
  if (diffSec <= 0) {
    if (verificationStatus === 'Delayed' || verificationStatus === 'Unverified') {
      return { label: 'Delayed', state: 'delayed', remainingSeconds: 0 };
    }
    return { label: 'Available now', state: 'available', remainingSeconds: 0 };
  }
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return { label: `Starts in ${days}d ${hours}h`, state: 'upcoming', remainingSeconds: diffSec };
  if (hours > 0) return { label: `Starts in ${hours}h ${minutes}m`, state: 'upcoming', remainingSeconds: diffSec };
  return { label: `Starts in ${Math.max(1, minutes)} min`, state: 'upcoming', remainingSeconds: diffSec };
}

/**
 * Computes the next PKT (UTC+5) ISO timestamp for a given HH:mm time string.
 */
export function getNextPktOccurrenceIso(time24h?: string | null): string | null {
  if (!time24h) return null;
  const m = time24h.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const PKT_OFFSET_MS = 5 * 3600 * 1000;
  const nowPktMs = Date.now() + PKT_OFFSET_MS;
  const nowPkt = new Date(nowPktMs);
  const targetPktMs = Date.UTC(
    nowPkt.getUTCFullYear(),
    nowPkt.getUTCMonth(),
    nowPkt.getUTCDate(),
    hh,
    mm,
    0
  );
  const finalPktMs = targetPktMs > nowPktMs ? targetPktMs : targetPktMs + 86400 * 1000;
  return new Date(finalPktMs - PKT_OFFSET_MS).toISOString();
}
