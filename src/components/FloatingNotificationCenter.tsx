import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';

export type FloatingNoticeSeverity =
  | 'success'
  | 'info'
  | 'warning'
  | 'error'
  | 'critical'
  | 'recovery'
  | 'progress';

export interface FloatingNoticeItem {
  id: string;
  key: string;
  severity: FloatingNoticeSeverity;
  title: string;
  message: string;
  details?: string;
  sectionLabel?: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  dismissed: boolean;
  onRetry?: () => void;
  onOpenSection?: () => void;
}

interface FloatingNotificationCenterProps {
  notices: FloatingNoticeItem[];
  onDismissToast: (id: string) => void;
  onDismissAllActive: () => void;
}

const SEVERITY_STYLES: Record<
  FloatingNoticeSeverity,
  { border: string; bg: string; icon: React.ReactNode; label: string }
> = {
  success: {
    border: 'border-emerald-500/45',
    bg: 'bg-[#071A19]/95',
    icon: <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />,
    label: 'Success',
  },
  recovery: {
    border: 'border-emerald-400/45',
    bg: 'bg-[#071B22]/95',
    icon: <CheckCircle2 className="h-4 w-4 text-[#19BDF2] shrink-0" />,
    label: 'Recovered',
  },
  info: {
    border: 'border-[#19BDF2]/45',
    bg: 'bg-[#0A1930]/95',
    icon: <Info className="h-4 w-4 text-[#19BDF2] shrink-0" />,
    label: 'Info',
  },
  progress: {
    border: 'border-[#3978FF]/45',
    bg: 'bg-[#0A1930]/95',
    icon: <Loader2 className="h-4 w-4 text-[#3978FF] animate-spin shrink-0" />,
    label: 'Running',
  },
  warning: {
    border: 'border-amber-500/50',
    bg: 'bg-[#1C1608]/95',
    icon: <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />,
    label: 'Warning',
  },
  error: {
    border: 'border-red-500/55',
    bg: 'bg-[#1D0B0E]/95',
    icon: <AlertCircle className="h-4 w-4 text-red-400 shrink-0" />,
    label: 'Error',
  },
  critical: {
    border: 'border-rose-500/75',
    bg: 'bg-[#26070C]/95',
    icon: <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />,
    label: 'Critical',
  },
};

export const FloatingNotificationCenter: React.FC<FloatingNotificationCenterProps> = ({
  notices,
  onDismissToast,
  onDismissAllActive,
}) => {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const activeNotices = useMemo(
    () => notices.filter((n) => !n.dismissed).slice(0, 4),
    [notices]
  );
  const errorHistoryCount = useMemo(
    () => notices.filter((n) => n.severity === 'error' || n.severity === 'critical').length,
    [notices]
  );

  if (notices.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-[120] flex flex-col items-end gap-2.5 max-w-[calc(100vw-2rem)] sm:max-w-sm pointer-events-none">
      {/* Persistent History Drawer (never deletes underlying logs on dismiss) */}
      {historyOpen && (
        <div className="pointer-events-auto w-full rounded-2xl border border-[#DCEBFA]/15 bg-[#071426]/98 shadow-2xl backdrop-blur-xl overflow-hidden">
          <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#DCEBFA]">
              <Bell className="h-3.5 w-3.5 text-[#19BDF2]" />
              <span>Notification History ({notices.length})</span>
            </div>
            <button
              type="button"
              onClick={() => setHistoryOpen(false)}
              className="p-1 text-[#8295AD] hover:text-white cursor-pointer"
              aria-label="Close Notification History"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-white/5">
            {notices.slice(0, 40).map((item) => {
              const st = SEVERITY_STYLES[item.severity] || SEVERITY_STYLES.info;
              return (
                <div key={item.id} className="px-4 py-2.5 text-[11px] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-white min-w-0">
                      {st.icon}
                      <span className="truncate">
                        {item.title}
                        {item.count > 1 ? ` (×${item.count})` : ''}
                      </span>
                    </span>
                    <span className="text-[10px] text-[#8295AD] shrink-0">
                      {new Date(item.updatedAt).toLocaleTimeString()}
                    </span>
                  </div>
                  <p className="text-[#C0C7C4] break-words leading-snug">{item.message}</p>
                  {item.details && (
                    <p className="text-[10px] text-[#8295AD] break-words bg-black/25 rounded-lg px-2 py-1 font-mono">
                      {item.details}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Floating Toasts (scroll-independent, visible above all Owner Panel content) */}
      {activeNotices.map((item) => {
        const st = SEVERITY_STYLES[item.severity] || SEVERITY_STYLES.info;
        const expanded = expandedId === item.id;
        return (
          <div
            key={item.id}
            role={item.severity === 'error' || item.severity === 'critical' ? 'alert' : 'status'}
            className={`pointer-events-auto w-full rounded-2xl border ${st.border} ${st.bg} px-4 py-3 shadow-2xl backdrop-blur-xl text-xs space-y-2 transition-all`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <div className="mt-0.5">{st.icon}</div>
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-white leading-tight flex items-center gap-1.5 flex-wrap">
                    <span>{item.title}</span>
                    {item.count > 1 && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-[#DCEBFA] font-mono">
                        ×{item.count}
                      </span>
                    )}
                  </p>
                  <p className="text-[#DCEBFA]/90 text-[11px] leading-snug break-words">
                    {item.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => onDismissToast(item.id)}
                className="p-0.5 text-[#8295AD] hover:text-white shrink-0 cursor-pointer"
                aria-label="Dismiss notification"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {expanded && item.details && (
              <p className="text-[10px] text-[#C0C7C4] bg-black/35 rounded-lg p-2 font-mono break-words max-h-28 overflow-y-auto">
                {item.details}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {item.details && (
                <button
                  type="button"
                  onClick={() => setExpandedId(expanded ? null : item.id)}
                  className="text-[10px] font-medium text-[#19BDF2] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                >
                  {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                  <span>{expanded ? 'Hide Details' : 'View Details'}</span>
                </button>
              )}
              {item.onRetry && (
                <button
                  type="button"
                  onClick={item.onRetry}
                  className="text-[10px] font-medium text-emerald-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
              {item.onOpenSection && (
                <button
                  type="button"
                  onClick={item.onOpenSection}
                  className="text-[10px] font-medium text-[#DCEBFA] hover:underline cursor-pointer"
                >
                  Open {item.sectionLabel || 'Section'}
                </button>
              )}
            </div>
          </div>
        );
      })}

      {/* Compact History Toggle Button */}
      <div className="pointer-events-auto flex items-center gap-1.5">
        {activeNotices.length > 1 && (
          <button
            type="button"
            onClick={onDismissAllActive}
            className="px-2.5 py-1.5 rounded-full bg-[#0A1930]/95 border border-white/15 text-[10px] font-medium text-[#C0C7C4] hover:text-white shadow-lg cursor-pointer"
          >
            Dismiss all
          </button>
        )}
        <button
          type="button"
          onClick={() => setHistoryOpen((o) => !o)}
          className="px-3 py-1.5 rounded-full bg-[#0A1930]/95 border border-[#19BDF2]/35 text-[11px] font-semibold text-[#DCEBFA] hover:border-[#19BDF2] shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Bell className="h-3.5 w-3.5 text-[#19BDF2]" />
          <span>Alerts ({notices.length})</span>
          {errorHistoryCount > 0 && (
            <span className="h-4 min-w-[16px] px-1 rounded-full bg-red-500/90 text-[10px] text-white inline-flex items-center justify-center font-bold">
              {errorHistoryCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
};
