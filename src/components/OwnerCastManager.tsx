import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, importOwnerImageUrl, safeParseJson, uploadOwnerImageFile } from '../api';
import { ActorPortrait } from './ActorProfileModal';

interface AdminActorProject {
  id: string;
  title: string;
  type: 'drama' | 'movie';
  posterUrl: string;
  releaseYear?: number;
}

interface AdminActorItem {
  actorId: string;
  slug: string;
  name: string;
  photoUrl?: string;
  bio?: string;
  imageSource?: string;
  imageAttribution?: string;
  imageRights?: string;
  imageValidationStatus: 'valid' | 'broken' | 'missing' | 'pending';
  imageError?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageLastCheckedAt?: string;
  wikidataId?: string;
  imdbId?: string;
  tmdbId?: string;
  sourcesChecked: string[];
  lastSearchedAt?: string;
  ownerLocked?: boolean;
  creditsCount: number;
  publishedCreditsCount: number;
  projects: AdminActorProject[];
  discoveryLinks: { label: string; url: string }[];
  isPinnedRank1: boolean;
}

interface AdminActorStats {
  totalUniqueActors: number;
  publishedUniqueActors: number;
  verifiedPhotos: number;
  missingPhotos: number;
  brokenImages: number;
  pendingSearches: number;
  duplicatePhotoUrls: number;
  withBioCount: number;
  withExternalIdsCount: number;
  danishTaimoorHasPhoto: boolean;
}

interface OwnerCastManagerProps {
  effectiveToken: string | null;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

type CastFilter = 'all' | 'missing' | 'verified' | 'broken' | 'pending';

export const OwnerCastManager: React.FC<OwnerCastManagerProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [stats, setStats] = useState<AdminActorStats | null>(null);
  const [items, setItems] = useState<AdminActorItem[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [filter, setFilter] = useState<CastFilter>('missing');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const limit = 20;

  const [loading, setLoading] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [validating, setValidating] = useState(false);
  const [searchingSlug, setSearchingSlug] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminActorItem | null>(null);
  const [editForm, setEditForm] = useState({
    photoUrl: '',
    bio: '',
    imageSource: 'owner_verified',
    imageAttribution: '',
    imageRights: 'owner_verified',
    imdbId: '',
    wikidataId: '',
    tmdbId: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [importingModalUrl, setImportingModalUrl] = useState(false);
  const [uploadingModalFile, setUploadingModalFile] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    return effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {};
  }, [effectiveToken]);

  const loadActors = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        filter,
        page: String(page),
        limit: String(limit),
      });
      if (appliedQuery.trim()) qs.set('q', appliedQuery.trim());
      const resp = await apiFetch(`/api/admin/actors?${qs.toString()}`, {
        headers: authHeaders(),
      });
      const parsed = await safeParseJson<{
        ok?: boolean;
        stats?: AdminActorStats;
        items?: AdminActorItem[];
        totalFiltered?: number;
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        if (parsed.data.stats) setStats(parsed.data.stats);
        if (Array.isArray(parsed.data.items)) setItems(parsed.data.items);
        if (typeof parsed.data.totalFiltered === 'number') setTotalFiltered(parsed.data.totalFiltered);
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to load cast audit.');
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, filter, page, appliedQuery, authHeaders, setErrorMsg]);

  useEffect(() => {
    void loadActors();
  }, [loadActors]);

  const handleBatchRecover = async () => {
    setRecovering(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/actors/recover-photos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ maxExternalLookups: 150, onlyPublished: true }),
      });
      const parsed = await safeParseJson<{
        report?: {
          externalLookupsAttempted: number;
          externalPhotosFound: number;
          externalIdsEnriched: number;
          biosEnriched: number;
          propagatedEntries: number;
        };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        const r = parsed.data.report;
        showNotice(
          `Checked ${r.externalLookupsAttempted} actor(s): ${r.externalPhotosFound} verified portrait(s) added, ${r.externalIdsEnriched} ID(s) linked, ${r.biosEnriched} bio(s) added, ${r.propagatedEntries} credit(s) synced.`
        );
        await loadActors();
      } else {
        setErrorMsg(parsed.data?.error || 'Batch recovery failed.');
      }
    } finally {
      setRecovering(false);
    }
  };

  const handleValidateAll = async () => {
    setValidating(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/actors/validate-images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ maxChecks: 500 }),
      });
      const parsed = await safeParseJson<{
        report?: {
          checked: number;
          valid: number;
          broken: number;
          missing: number;
          duplicatePhotoGroups: { url: string; actors: string[] }[];
        };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        const r = parsed.data.report;
        showNotice(
          `Validation complete: ${r.checked} checked (${r.valid} valid, ${r.broken} broken, ${r.missing} missing, ${r.duplicatePhotoGroups.length} duplicate URL group(s)).`
        );
        await loadActors();
      } else {
        setErrorMsg(parsed.data?.error || 'Image validation failed.');
      }
    } finally {
      setValidating(false);
    }
  };

  const handleSingleSearch = async (actor: AdminActorItem) => {
    setSearchingSlug(actor.slug);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/actors/${encodeURIComponent(actor.slug)}/search`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const parsed = await safeParseJson<{
        result?: { externalPhotosFound: number; externalIdsEnriched: number; biosEnriched: number };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.result) {
        const r = parsed.data.result;
        showNotice(
          r.externalPhotosFound > 0
            ? `Verified portrait found and synced for ${actor.name}!`
            : `All reachable APIs checked for ${actor.name} — no verified portrait returned yet. Use the source links below to review manually.`
        );
        await loadActors();
      } else {
        setErrorMsg(parsed.data?.error || `Failed to search ${actor.name}.`);
      }
    } finally {
      setSearchingSlug(null);
    }
  };

  const openEditor = (actor: AdminActorItem) => {
    setEditing(actor);
    setModalError(null);
    setEditForm({
      photoUrl: actor.photoUrl || '',
      bio: actor.bio || '',
      imageSource: actor.imageSource || 'owner_verified',
      imageAttribution: actor.imageAttribution || '',
      imageRights: actor.imageRights || 'owner_verified',
      imdbId: actor.imdbId || '',
      wikidataId: actor.wikidataId || '',
      tmdbId: actor.tmdbId || '',
    });
  };

  const handleImportModalUrl = async () => {
    const raw = editForm.photoUrl.trim();
    if (!raw) {
      setModalError('Paste a direct JPG, PNG, or WebP portrait URL first.');
      return;
    }
    setImportingModalUrl(true);
    setModalError(null);
    const res = await importOwnerImageUrl(raw, 'cast', effectiveToken);
    if (!res.ok || !res.url) {
      setModalError(res.error || 'Could not validate or import image URL.');
    } else {
      setEditForm((f) => ({ ...f, photoUrl: res.url!, imageSource: 'owner_verified' }));
      showNotice(res.message || 'Portrait validated & staged for preview. Click Validate & Save to apply.');
    }
    setImportingModalUrl(false);
  };

  const handleUploadModalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingModalFile(true);
    setModalError(null);
    const res = await uploadOwnerImageFile(file, 'cast', effectiveToken);
    if (!res.ok || !res.url) {
      setModalError(res.error || 'Could not upload portrait image file.');
    } else {
      setEditForm((f) => ({ ...f, photoUrl: res.url!, imageSource: 'owner_uploaded' }));
      showNotice('Portrait uploaded & preview ready. Click Validate & Save to apply across all titles.');
    }
    setUploadingModalFile(false);
  };

  const handleSaveEdit = async (clearPhoto = false) => {
    if (!editing) return;
    setSavingEdit(true);
    setErrorMsg(null);
    setModalError(null);
    try {
      let finalPhotoUrl = clearPhoto ? '' : editForm.photoUrl.trim();
      if (!clearPhoto && finalPhotoUrl && /^https?:\/\//i.test(finalPhotoUrl)) {
        const imp = await importOwnerImageUrl(finalPhotoUrl, 'cast', effectiveToken);
        if (!imp.ok || !imp.url) {
          setModalError(imp.error || 'Image URL validation failed.');
          setErrorMsg(imp.error || 'Image URL validation failed.');
          return;
        }
        finalPhotoUrl = imp.url;
      }
      const resp = await apiFetch(`/api/admin/actors/${encodeURIComponent(editing.slug)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          photoUrl: finalPhotoUrl,
          bio: editForm.bio,
          imageSource: editForm.imageSource,
          imageAttribution: editForm.imageAttribution,
          imageRights: editForm.imageRights,
          imdbId: editForm.imdbId,
          wikidataId: editForm.wikidataId,
          tmdbId: editForm.tmdbId,
        }),
      });
      const parsed = await safeParseJson<{
        updatedContentCount?: number;
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok) {
        showNotice(
          clearPhoto
            ? `Removed portrait for ${editing.name} across ${parsed.data?.updatedContentCount || 0} title(s).`
            : `Saved & validated ${editing.name} across ${parsed.data?.updatedContentCount || 0} title(s).`
        );
        setEditing(null);
        await loadActors();
      } else {
        const msg = parsed.data?.error || 'Could not save actor profile.';
        setModalError(msg);
        setErrorMsg(msg);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
            <Users className="h-4 w-4 text-[#19BDF2]" />
            <span>Cast &amp; Crew Photo Manager</span>
          </h3>
          <p className="text-[11px] text-[#8295AD]">
            Permanent actor registry synced across Home Cast, Drama Details, and Movie Details. Real verified counts only.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={validating || recovering}
            onClick={() => void handleValidateAll()}
            className="dm-row-btn min-h-[32px] px-3 rounded-full text-[11px] font-semibold text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {validating ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3 text-[#19BDF2]" />}
            <span>{validating ? 'Validating...' : 'Validate Images'}</span>
          </button>
          <button
            type="button"
            disabled={recovering || validating}
            onClick={() => void handleBatchRecover()}
            className="dm-pill-cta min-h-[32px] px-3.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {recovering ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImageIcon className="h-3 w-3" />}
            <span>{recovering ? 'Searching...' : 'Recover Batch (150)'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadActors()}
            aria-label="Refresh cast list"
            className="dm-row-btn h-8 w-8 rounded-full inline-flex items-center justify-center text-[#DCEBFA] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Real Database Statistics (zero fabricated completion percentages) */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Total Cast Members</p>
            <p className="text-sm font-display font-bold tabular-nums text-white">
              {stats.totalUniqueActors.toLocaleString()}
            </p>
            <p className="text-[10px] text-[#8295AD]">{stats.publishedUniqueActors} in published</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Verified Photos</p>
            <p className="text-sm font-display font-bold tabular-nums text-emerald-300">
              {stats.verifiedPhotos.toLocaleString()}
            </p>
            <p className="text-[10px] text-[#8295AD]">{stats.withExternalIdsCount} with IDs</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Missing Photos</p>
            <p className="text-sm font-display font-bold tabular-nums text-amber-300">
              {stats.missingPhotos.toLocaleString()}
            </p>
            <p className="text-[10px] text-[#8295AD]">
              Danish Taimoor: {stats.danishTaimoorHasPhoto ? 'OK' : 'Missing'}
            </p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Broken References</p>
            <p className={`text-sm font-display font-bold tabular-nums ${stats.brokenImages > 0 ? 'text-red-300' : 'text-emerald-300'}`}>
              {stats.brokenImages.toLocaleString()}
            </p>
            <p className="text-[10px] text-[#8295AD]">{stats.duplicatePhotoUrls} duplicate URLs</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Pending Searches</p>
            <p className="text-sm font-display font-bold tabular-nums text-sky-300">
              {stats.pendingSearches.toLocaleString()}
            </p>
            <p className="text-[10px] text-[#8295AD]">{stats.withBioCount} with bio</p>
          </div>
        </div>
      )}

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'missing', label: 'Missing Photo' },
              { id: 'verified', label: 'Verified' },
              { id: 'broken', label: 'Broken' },
              { id: 'pending', label: 'Pending Search' },
            ] as { id: CastFilter; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer transition-colors ${
                filter === f.id
                  ? 'bg-[#19BDF2] text-[#04101F] border-[#19BDF2]'
                  : 'bg-[#071426] border-white/10 text-[#DCEBFA] hover:border-white/25'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            setAppliedQuery(searchInput);
            setPage(1);
          }}
        >
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search actor or drama..."
              className="dm-input h-8 pl-8 pr-3 rounded-full text-xs w-48 sm:w-56"
            />
          </div>
          <button
            type="submit"
            className="dm-row-btn h-8 px-3 rounded-full text-[11px] font-semibold text-white cursor-pointer"
          >
            Go
          </button>
        </form>
      </div>

      {/* Actor Audit List */}
      {loading && items.length === 0 ? (
        <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#8295AD]">
          <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
          <span>Loading cast records...</span>
        </div>
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-xs text-[#8295AD]">No cast members match this filter.</p>
      ) : (
        <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
          {items.map((actor) => (
            <div
              key={actor.slug}
              className="rounded-xl bg-[#071426]/85 border border-white/10 p-3 flex flex-col sm:flex-row sm:items-start gap-3"
            >
              <ActorPortrait
                name={actor.name}
                photoUrl={actor.photoUrl}
                className="h-14 w-14"
                roundedClass="rounded-xl"
                textClass="text-sm"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-white truncate">{actor.name}</p>
                    {actor.isPinnedRank1 && (
                      <span className="px-1.5 py-0.5 rounded bg-[#19BDF2] text-[#04101F] text-[9px] font-bold">
                        #1 PINNED
                      </span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-semibold uppercase ${
                        actor.imageValidationStatus === 'valid'
                          ? 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                          : actor.imageValidationStatus === 'broken'
                            ? 'border-red-500/40 text-red-300 bg-red-500/10'
                            : 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                      }`}
                    >
                      {actor.imageValidationStatus}
                    </span>
                    <span className="text-[10px] text-[#8295AD] tabular-nums">
                      {actor.creditsCount} credit{actor.creditsCount === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={searchingSlug === actor.slug}
                      onClick={() => void handleSingleSearch(actor)}
                      className="dm-row-btn h-7 px-2.5 rounded-full text-[10px] font-semibold text-[#DCEBFA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {searchingSlug === actor.slug ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Search className="h-3 w-3 text-[#19BDF2]" />
                      )}
                      <span>Re-Search</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditor(actor)}
                      className="dm-row-btn h-7 px-2.5 rounded-full text-[10px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3 text-[#19BDF2]" />
                      <span>Edit / Set Photo</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-[#8295AD]">
                  {actor.imageSource && <span>Source: {actor.imageSource}</span>}
                  {actor.imageWidth && actor.imageHeight && (
                    <span className="tabular-nums">
                      {actor.imageWidth}×{actor.imageHeight}
                    </span>
                  )}
                  {actor.imdbId && <span>IMDb: {actor.imdbId}</span>}
                  {actor.wikidataId && <span>Wikidata: {actor.wikidataId}</span>}
                  {actor.tmdbId && <span>TMDB: {actor.tmdbId}</span>}
                  {actor.imageError && <span className="text-red-300">Error: {actor.imageError}</span>}
                </div>

                {actor.projects.length > 0 && (
                  <p className="text-[10px] text-[#DCEBFA]/75 truncate">
                    Projects: {actor.projects.slice(0, 5).map((p) => p.title).join(', ')}
                    {actor.projects.length > 5 ? ` +${actor.projects.length - 5}` : ''}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {actor.discoveryLinks.slice(0, 9).map((lnk) => (
                    <a
                      key={lnk.label}
                      href={lnk.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 border border-white/10 text-[9px] text-[#8295AD] hover:text-[#38BDF8] inline-flex items-center gap-1"
                    >
                      <span>{lnk.label}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalFiltered > limit && (
        <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px] text-[#8295AD]">
          <span className="tabular-nums">
            Showing {(page - 1) * limit + 1}–{Math.min(page * limit, totalFiltered)} of {totalFiltered}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="dm-row-btn h-7 px-3 rounded-full text-[11px] text-white cursor-pointer disabled:opacity-40"
            >
              Prev
            </button>
            <span className="tabular-nums text-white">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="dm-row-btn h-7 px-3 rounded-full text-[11px] text-white cursor-pointer disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Inline Editor Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 bg-[#040B16]/90 backdrop-blur-sm flex items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditing(null)}
        >
          <div
            className="dm-card max-w-lg w-full rounded-2xl border border-sky-400/25 p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-white">
                Edit Actor Profile: {editing.name}
              </h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 w-8 rounded-full hover:bg-white/10 text-slate-300 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-3 rounded-xl bg-[#071426]/80 border border-white/10 p-3">
                <ActorPortrait
                  name={editing.name}
                  photoUrl={editForm.photoUrl.trim() || undefined}
                  className="h-16 w-16"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-[11px] font-semibold text-white">Live Portrait Preview (before saving)</p>
                  <p className="text-[10px] text-[#8295AD] truncate">
                    {editForm.photoUrl.trim()
                      ? editForm.photoUrl.trim()
                      : 'No portrait selected yet — paste a direct image URL or upload a file.'}
                  </p>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] cursor-pointer">
                    {uploadingModalFile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    <span>{uploadingModalFile ? 'Uploading...' : 'Upload Portrait File (JPG/PNG/WebP)'}</span>
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      disabled={uploadingModalFile || importingModalUrl || savingEdit}
                      onChange={(e) => void handleUploadModalFile(e)}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {modalError && (
                <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded-xl px-3 py-2">
                  {modalError}
                </p>
              )}

              <div>
                <label className="text-[10px] text-[#8295AD]">Method A: Paste Direct Portrait URL (JPG / PNG / WebP)</label>
                <div className="flex items-center gap-1.5 mt-1">
                  <input
                    type="url"
                    value={editForm.photoUrl}
                    onChange={(e) => {
                      setModalError(null);
                      setEditForm((f) => ({ ...f, photoUrl: e.target.value }));
                    }}
                    placeholder="https://example.com/actor.jpg"
                    className="dm-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs"
                  />
                  <button
                    type="button"
                    disabled={importingModalUrl || uploadingModalFile || savingEdit || !editForm.photoUrl.trim() || editForm.photoUrl.trim().startsWith('/api/media/files/')}
                    onClick={() => void handleImportModalUrl()}
                    className="h-9 px-3 rounded-xl bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    {importingModalUrl ? 'Checking...' : editForm.photoUrl.trim().startsWith('/api/media/files/') ? 'Saved' : 'Save URL'}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-[#8295AD]">Source</label>
                  <input
                    type="text"
                    value={editForm.imageSource}
                    onChange={(e) => setEditForm((f) => ({ ...f, imageSource: e.target.value }))}
                    className="dm-input w-full h-9 px-3 rounded-xl mt-1 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#8295AD]">Usage Rights</label>
                  <input
                    type="text"
                    value={editForm.imageRights}
                    onChange={(e) => setEditForm((f) => ({ ...f, imageRights: e.target.value }))}
                    className="dm-input w-full h-9 px-3 rounded-xl mt-1 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] text-[#8295AD]">Image Attribution</label>
                <input
                  type="text"
                  value={editForm.imageAttribution}
                  onChange={(e) => setEditForm((f) => ({ ...f, imageAttribution: e.target.value }))}
                  placeholder="e.g., Wikimedia Commons / Official Geo TV"
                  className="dm-input w-full h-9 px-3 rounded-xl mt-1 text-xs"
                />
              </div>
              <div>
                <label className="text-[10px] text-[#8295AD]">Verified Biography</label>
                <textarea
                  rows={3}
                  value={editForm.bio}
                  onChange={(e) => setEditForm((f) => ({ ...f, bio: e.target.value }))}
                  className="dm-input w-full p-3 rounded-xl mt-1 text-xs resize-none"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] text-[#8295AD]">IMDb ID</label>
                  <input
                    type="text"
                    value={editForm.imdbId}
                    onChange={(e) => setEditForm((f) => ({ ...f, imdbId: e.target.value }))}
                    placeholder="nm..."
                    className="dm-input w-full h-8 px-2.5 rounded-lg mt-1 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#8295AD]">Wikidata ID</label>
                  <input
                    type="text"
                    value={editForm.wikidataId}
                    onChange={(e) => setEditForm((f) => ({ ...f, wikidataId: e.target.value }))}
                    placeholder="Q..."
                    className="dm-input w-full h-8 px-2.5 rounded-lg mt-1 text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-[#8295AD]">TMDB ID</label>
                  <input
                    type="text"
                    value={editForm.tmdbId}
                    onChange={(e) => setEditForm((f) => ({ ...f, tmdbId: e.target.value }))}
                    className="dm-input w-full h-8 px-2.5 rounded-lg mt-1 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveEdit(true)}
                className="text-[11px] text-red-300 hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                <span>Clear Photo</span>
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveEdit(false)}
                className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>Validate &amp; Save Across All Titles</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
