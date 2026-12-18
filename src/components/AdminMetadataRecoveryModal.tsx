import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  applyMetadataBatch,
  fetchIncompleteMetadataItems,
  recoverMetadataBatch,
} from '../api';
import type { MetadataRecoveryCandidate, MetadataRecoveryDraft } from '../types';

interface AdminMetadataRecoveryModalProps {
  open: boolean;
  effectiveToken: string | null;
  onClose: () => void;
  onApplied: () => Promise<void>;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

export const AdminMetadataRecoveryModal: React.FC<AdminMetadataRecoveryModalProps> = ({
  open,
  effectiveToken,
  onClose,
  onApplied,
  showNotice,
  setErrorMsg,
}) => {
  const [scanning, setScanning] = useState(false);
  const [candidates, setCandidates] = useState<MetadataRecoveryCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [recovering, setRecovering] = useState(false);
  const [drafts, setDrafts] = useState<MetadataRecoveryDraft[]>([]);
  const [approvedIds, setApprovedIds] = useState<Record<string, boolean>>({});
  const [applying, setApplying] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const scanIncomplete = useCallback(async () => {
    setScanning(true);
    setLocalError(null);
    setDrafts([]);
    const res = await fetchIncompleteMetadataItems(effectiveToken);
    if (res.ok && res.data) {
      setCandidates(res.data.candidates);
      setSelectedIds(res.data.candidates.slice(0, 10).map((c) => c.id));
    } else {
      setLocalError(res.error || 'Failed to scan incomplete metadata items.');
    }
    setScanning(false);
  }, [effectiveToken]);

  useEffect(() => {
    if (open) {
      scanIncomplete();
    }
  }, [open, scanIncomplete]);

  if (!open) return null;

  const handleRunRecovery = async () => {
    if (selectedIds.length === 0) {
      setLocalError('Select at least one title to recover.');
      return;
    }
    setRecovering(true);
    setLocalError(null);
    const res = await recoverMetadataBatch(selectedIds.slice(0, 25), effectiveToken);
    if (res.ok && res.data) {
      setDrafts(res.data.drafts);
      const initialApproved: Record<string, boolean> = {};
      for (const d of res.data.drafts) {
        if (d.ok && Object.keys(d.proposed).length > 0) {
          initialApproved[d.contentId] = true;
        }
      }
      setApprovedIds(initialApproved);
    } else {
      setLocalError(res.error || 'Smart metadata recovery failed.');
    }
    setRecovering(false);
  };

  const handleUpdateDraftField = (
    contentId: string,
    field: keyof MetadataRecoveryDraft['proposed'],
    value: string
  ) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.contentId !== contentId) return d;
        const nextProposed = { ...d.proposed };
        if (field === 'genres') {
          nextProposed.genres = value
            .split(',')
            .map((g) => g.trim())
            .filter(Boolean);
        } else if (field === 'releaseYear') {
          const yr = Number(value);
          nextProposed.releaseYear = Number.isFinite(yr) ? yr : undefined;
        } else {
          (nextProposed as Record<string, unknown>)[field] = value;
        }
        return { ...d, proposed: nextProposed };
      })
    );
  };

  const handleApplyApproved = async () => {
    const entries = drafts
      .filter((d) => approvedIds[d.contentId] && d.ok)
      .map((d) => ({
        contentId: d.contentId,
        proposed: d.proposed,
        fieldSources: d.fieldSources,
        uncertainFields: d.uncertainFields,
        replaceNonEmpty: true,
      }));

    if (entries.length === 0) {
      setLocalError('Select at least one recovered draft to apply.');
      return;
    }

    setApplying(true);
    setLocalError(null);
    const res = await applyMetadataBatch(entries, effectiveToken);
    if (res.ok && res.data) {
      showNotice(
        `Applied smart metadata recovery to ${res.data.appliedCount} title(s) (verified pre-batch backup created).`
      );
      await onApplied();
      onClose();
    } else {
      const msg = res.error || 'Failed to apply metadata updates.';
      setLocalError(msg);
      setErrorMsg(msg);
    }
    setApplying(false);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#060D1A]/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="dm-card max-w-4xl w-full rounded-3xl p-5 sm:p-6 space-y-4 max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between gap-3 shrink-0">
          <div className="space-y-0.5">
            <h3 className="font-display font-bold text-lg text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#0EA5E9]" />
              <span>Fix Missing Details · Smart Drama Metadata Recovery</span>
            </h3>
            <p className="text-xs text-[#C0C7C4]">
              Priority: YouTube video descriptions → Playlist description → Official TV channel pages → Wikipedia / TVMaze / TMDB. Every recovered field displays its source.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-[#C0C7C4] hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {localError && (
          <div className="rounded-xl bg-red-500/10 border border-red-500/35 px-3.5 py-2.5 text-xs text-red-200 flex items-center justify-between shrink-0">
            <span>{localError}</span>
            <button type="button" onClick={() => setLocalError(null)} className="cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="overflow-y-auto space-y-4 pr-1 flex-1">
          {scanning ? (
            <div className="py-10 flex items-center justify-center gap-2.5 text-xs text-[#C0C7C4]">
              <Loader2 className="h-4 w-4 animate-spin text-[#0EA5E9]" />
              <span>Scanning catalog for incomplete synopses, cast, directors, producers &amp; dates...</span>
            </div>
          ) : drafts.length === 0 ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-[#C0C7C4]">
                  Found <strong className="text-white">{candidates.length}</strong> catalog title(s) with missing or uncertain details.
                </span>
                {candidates.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedIds(candidates.slice(0, 25).map((c) => c.id))}
                      className="text-[#38BDF8] hover:underline cursor-pointer"
                    >
                      Select Up to 25
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedIds([])}
                      className="text-[#C0C7C4] hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {candidates.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[#060D1A] border border-white/10 text-center space-y-2">
                  <CheckCircle2 className="h-7 w-7 text-[#0EA5E9] mx-auto" />
                  <p className="text-sm font-semibold text-white">All catalog titles look complete!</p>
                  <p className="text-xs text-[#C0C7C4]">
                    No missing synopsis, cast, director, producer, channel, or poster gaps detected.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {candidates.map((cand) => {
                    const checked = selectedIds.includes(cand.id);
                    return (
                      <label
                        key={cand.id}
                        className={`p-3 rounded-xl border flex items-start justify-between gap-3 cursor-pointer ${
                          checked
                            ? 'bg-[#0B172E] border-[#0EA5E9]/55'
                            : 'bg-[#060D1A] border-white/10'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev.slice(0, 24), cand.id]
                                  : prev.filter((id) => id !== cand.id)
                              );
                            }}
                            className="mt-1 accent-[#0EA5E9]"
                          />
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-xs font-semibold text-white truncate">
                              {cand.title}
                            </p>
                            <p className="text-[11px] text-[#C0C7C4]">
                              {cand.type.toUpperCase()} · {cand.channelOrStudio || 'Unknown Channel'} · Missing:{' '}
                              <span className="text-[#38BDF8]">
                                {cand.missingFields.join(', ') || 'review'}
                              </span>
                            </p>
                          </div>
                        </div>
                        {cand.statusReviewFlag === 'needs_finished_review' && (
                          <span className="text-[10px] font-semibold text-[#38BDF8] shrink-0">
                            30d Inactive Review
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-white font-semibold">
                  Review Recovered Metadata ({drafts.length} title{drafts.length === 1 ? '' : 's'})
                </span>
                <button
                  type="button"
                  onClick={() => setDrafts([])}
                  className="text-[#C0C7C4] hover:text-white cursor-pointer"
                >
                  ← Back to Selection
                </button>
              </div>

              {drafts.map((draft) => {
                const isChecked = Boolean(approvedIds[draft.contentId]);
                const p = draft.proposed;
                return (
                  <div
                    key={draft.contentId}
                    className="p-4 rounded-2xl bg-[#060D1A] border border-white/15 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) =>
                            setApprovedIds((prev) => ({
                              ...prev,
                              [draft.contentId]: e.target.checked,
                            }))
                          }
                          className="accent-[#0EA5E9]"
                        />
                        <span className="font-display font-bold text-sm text-white">
                          {draft.title}
                        </span>
                      </label>
                      {draft.sourceSummary.length > 0 && (
                        <span className="text-[11px] text-[#38BDF8]">
                          Sources: {draft.sourceSummary.join(' · ')}
                        </span>
                      )}
                    </div>

                    {draft.uncertainFields.length > 0 && (
                      <div className="rounded-lg bg-[#0EA5E9]/10 border border-[#0EA5E9]/30 px-3 py-1.5 text-[11px] text-[#E5E7EB] flex items-center gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
                        <span>
                          Uncertain / unverified fields: {draft.uncertainFields.join(', ')}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="space-y-1">
                        <span className="text-[10px] text-[#C0C7C4]">
                          Channel {draft.fieldSources.channelOrStudio ? `(${draft.fieldSources.channelOrStudio})` : ''}
                        </span>
                        <input
                          value={p.channelOrStudio || ''}
                          onChange={(e) =>
                            handleUpdateDraftField(draft.contentId, 'channelOrStudio', e.target.value)
                          }
                          placeholder="Channel / Studio"
                          className="dm-input w-full h-9 px-3 rounded-lg text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] text-[#C0C7C4]">
                          Director {draft.fieldSources.director ? `(${draft.fieldSources.director})` : ''}
                        </span>
                        <input
                          value={p.director || ''}
                          onChange={(e) =>
                            handleUpdateDraftField(draft.contentId, 'director', e.target.value)
                          }
                          placeholder="Director"
                          className="dm-input w-full h-9 px-3 rounded-lg text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] text-[#C0C7C4]">
                          Producer {draft.fieldSources.producer ? `(${draft.fieldSources.producer})` : ''}
                        </span>
                        <input
                          value={p.producer || ''}
                          onChange={(e) =>
                            handleUpdateDraftField(draft.contentId, 'producer', e.target.value)
                          }
                          placeholder="Producer"
                          className="dm-input w-full h-9 px-3 rounded-lg text-xs"
                        />
                      </div>

                      <div className="space-y-1">
                        <span className="text-[10px] text-[#C0C7C4]">
                          Release Date {draft.fieldSources.releaseDate ? `(${draft.fieldSources.releaseDate})` : ''}
                        </span>
                        <input
                          value={p.releaseDate || ''}
                          onChange={(e) =>
                            handleUpdateDraftField(draft.contentId, 'releaseDate', e.target.value)
                          }
                          placeholder="YYYY-MM-DD"
                          className="dm-input w-full h-9 px-3 rounded-lg text-xs"
                        />
                      </div>

                      <div className="space-y-1 sm:col-span-2">
                        <span className="text-[10px] text-[#C0C7C4]">
                          Synopsis {draft.fieldSources.description ? `(${draft.fieldSources.description})` : ''}
                        </span>
                        <textarea
                          rows={2}
                          value={p.description || ''}
                          onChange={(e) =>
                            handleUpdateDraftField(draft.contentId, 'description', e.target.value)
                          }
                          placeholder="Drama synopsis..."
                          className="dm-input w-full p-2.5 rounded-lg text-xs"
                        />
                      </div>

                      {p.cast && p.cast.length > 0 && (
                        <div className="sm:col-span-2 text-[11px] text-[#C0C7C4]">
                          <strong className="text-white">Cast Recovered ({p.cast.length}):</strong>{' '}
                          {p.cast
                            .slice(0, 8)
                            .map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}`)
                            .join(', ')}
                          {draft.fieldSources.cast ? ` · Source: ${draft.fieldSources.cast}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/10 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="dm-row-btn min-h-[40px] px-4 rounded-full text-xs text-white cursor-pointer"
          >
            Close
          </button>

          {drafts.length === 0 ? (
            <button
              type="button"
              disabled={recovering || selectedIds.length === 0}
              onClick={handleRunRecovery}
              className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {recovering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                {recovering ? 'Recovering Details...' : `Recover Selected (${selectedIds.length})`}
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={applying}
              onClick={handleApplyApproved}
              className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
              <span>{applying ? 'Saving Updates...' : 'Approve & Apply Updates'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
