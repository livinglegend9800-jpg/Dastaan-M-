import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { apiFetch, importOwnerImageUrl, safeParseJson, uploadOwnerImageFile } from '../api';
import { StandardPoster } from './StandardPoster';

interface PosterAuditItem {
  id: string;
  title: string;
  channelOrStudio: string;
  releaseYear?: number;
  posterUrl: string;
  posterOriginalUrl?: string;
  source: string;
  sourceMeta: string;
  category: 'missing' | 'youtube_wide' | 'portrait_source' | 'local';
  isReference: boolean;
  discoveryLinks: { label: string; url: string }[];
}

interface PosterAuditStats {
  totalPublishedDramas: number;
  portraitSourceCount: number;
  localCachedCount: number;
  youtubeWideCount: number;
  missingCount: number;
  tvmazeCount: number;
  imdbCount: number;
  wikimediaCount: number;
  referenceTarget: string;
}

interface OwnerPosterManagerProps {
  effectiveToken: string | null;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

export const OwnerPosterManager: React.FC<OwnerPosterManagerProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [stats, setStats] = useState<PosterAuditStats | null>(null);
  const [items, setItems] = useState<PosterAuditItem[]>([]);
  const [totalFiltered, setTotalFiltered] = useState(0);
  const [filter, setFilter] = useState<'needs_upgrade' | 'portrait' | 'missing' | 'all'>('needs_upgrade');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const limit = 16;

  const [loading, setLoading] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [editing, setEditing] = useState<PosterAuditItem | null>(null);
  const [newPosterUrl, setNewPosterUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [checkingUrl, setCheckingUrl] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const authHeaders = useCallback((): Record<string, string> => {
    return effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {};
  }, [effectiveToken]);

  const loadPosters = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        filter,
        page: String(page),
        limit: String(limit),
      });
      if (appliedQuery.trim()) qs.set('q', appliedQuery.trim());
      const resp = await apiFetch(`/api/admin/posters?${qs.toString()}`, { headers: authHeaders() });
      const parsed = await safeParseJson<{
        ok?: boolean;
        stats?: PosterAuditStats;
        items?: PosterAuditItem[];
        totalFiltered?: number;
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data) {
        if (parsed.data.stats) setStats(parsed.data.stats);
        if (Array.isArray(parsed.data.items)) setItems(parsed.data.items);
        if (typeof parsed.data.totalFiltered === 'number') setTotalFiltered(parsed.data.totalFiltered);
      } else {
        setErrorMsg(parsed.data?.error || 'Failed to load poster audit.');
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, filter, page, appliedQuery, authHeaders, setErrorMsg]);

  useEffect(() => {
    void loadPosters();
  }, [loadPosters]);

  const handleBatchRecover = async () => {
    setRecovering(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/posters/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ maxLookups: 120 }),
      });
      const parsed = await safeParseJson<{
        report?: { scanned: number; upgraded: number; unchanged: number };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok && parsed.data?.report) {
        const r = parsed.data.report;
        showNotice(
          `Poster recovery done: scanned ${r.scanned}, upgraded ${r.upgraded} to verified 2:3 portrait posters (${r.unchanged} unchanged).`
        );
        await loadPosters();
      } else {
        setErrorMsg(parsed.data?.error || 'Poster recovery failed.');
      }
    } finally {
      setRecovering(false);
    }
  };

  const handleSingleRetry = async (item: PosterAuditItem) => {
    setRetryingId(item.id);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/posters/${encodeURIComponent(item.id)}/discover`, {
        method: 'POST',
        headers: authHeaders(),
      });
      const parsed = await safeParseJson<{
        report?: { upgraded: number };
        error?: string;
      }>(resp);
      if (resp.ok && parsed.ok) {
        showNotice(
          (parsed.data?.report?.upgraded || 0) > 0
            ? `Upgraded "${item.title}" to a verified 2:3 portrait poster!`
            : `No verified 2:3 portrait found yet for "${item.title}". Use the source links to review manually.`
        );
        await loadPosters();
      } else {
        setErrorMsg(parsed.data?.error || 'Retry failed.');
      }
    } finally {
      setRetryingId(null);
    }
  };

  const handleImportPosterUrl = async () => {
    const raw = newPosterUrl.trim();
    if (!raw) {
      setModalError('Paste a direct JPG, PNG, or WebP poster URL first.');
      return;
    }
    setCheckingUrl(true);
    setModalError(null);
    const res = await importOwnerImageUrl(raw, 'poster', effectiveToken);
    if (!res.ok || !res.url) {
      setModalError(res.error || 'Could not validate or import image URL.');
    } else {
      setNewPosterUrl(res.url);
      showNotice(res.message || 'Poster validated & staged. Click Validate & Save Poster to apply.');
    }
    setCheckingUrl(false);
  };

  const handleUploadPosterFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingFile(true);
    setModalError(null);
    const res = await uploadOwnerImageFile(file, 'poster', effectiveToken);
    if (!res.ok || !res.url) {
      setModalError(res.error || 'Could not upload poster file.');
    } else {
      setNewPosterUrl(res.url);
      showNotice('Poster uploaded & preview ready. Click Validate & Save Poster to apply.');
    }
    setUploadingFile(false);
  };

  const handleSavePoster = async () => {
    if (!editing || !newPosterUrl.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    setModalError(null);
    try {
      let targetUrl = newPosterUrl.trim();
      if (/^https?:\/\//i.test(targetUrl)) {
        const importRes = await importOwnerImageUrl(targetUrl, 'poster', effectiveToken);
        if (!importRes.ok || !importRes.url) {
          const msg = importRes.error || 'Could not download and validate image URL.';
          setModalError(msg);
          setErrorMsg(msg);
          return;
        }
        targetUrl = importRes.url;
      }
      const resp = await apiFetch(`/api/admin/posters/${encodeURIComponent(editing.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ posterUrl: targetUrl }),
      });
      const parsed = await safeParseJson<{ error?: string }>(resp);
      if (resp.ok && parsed.ok) {
        showNotice(`Updated poster for "${editing.title}" — episodes and metadata untouched.`);
        setEditing(null);
        setNewPosterUrl('');
        await loadPosters();
      } else {
        const msg = parsed.data?.error || 'Poster validation failed.';
        setModalError(msg);
        setErrorMsg(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));

  return (
    <div className="dm-card rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-[#19BDF2]" />
            <span>Drama Poster Standardization (2:3 · 1200×1800 Standard)</span>
          </h3>
          <p className="text-[11px] text-[#8295AD]">
            Visual reference: Shaidai &amp; Zabt. Replace 16:9 YouTube thumbnails with verified 2:3 portrait posters without touching episodes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={recovering}
            onClick={() => void handleBatchRecover()}
            className="dm-pill-cta min-h-[32px] px-3.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {recovering ? <Loader2 className="h-3 w-3 animate-spin" /> : <ImageIcon className="h-3 w-3" />}
            <span>{recovering ? 'Recovering...' : 'Recover 2:3 Posters (120)'}</span>
          </button>
          <button
            type="button"
            onClick={() => void loadPosters()}
            aria-label="Refresh poster audit"
            className="dm-row-btn h-8 w-8 rounded-full inline-flex items-center justify-center text-[#DCEBFA] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Published Dramas</p>
            <p className="text-sm font-display font-bold tabular-nums text-white">{stats.totalPublishedDramas}</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">TVmaze / IMDb / Wiki</p>
            <p className="text-sm font-display font-bold tabular-nums text-emerald-300">
              {stats.portraitSourceCount}
            </p>
            <p className="text-[10px] text-[#8295AD]">
              {stats.tvmazeCount} TV · {stats.imdbCount} IMDb · {stats.wikimediaCount} Wiki
            </p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Local Cached</p>
            <p className="text-sm font-display font-bold tabular-nums text-sky-300">{stats.localCachedCount}</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">YouTube 16:9 Fallback</p>
            <p className="text-sm font-display font-bold tabular-nums text-amber-300">{stats.youtubeWideCount}</p>
          </div>
          <div className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5">
            <p className="text-[10px] text-[#8295AD]">Missing</p>
            <p className={`text-sm font-display font-bold tabular-nums ${stats.missingCount === 0 ? 'text-emerald-300' : 'text-red-300'}`}>
              {stats.missingCount}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'needs_upgrade' as const, label: 'Needs 2:3 Upgrade' },
            { id: 'portrait' as const, label: 'Portrait / Local' },
            { id: 'missing' as const, label: 'Missing' },
            { id: 'all' as const, label: 'All' },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFilter(f.id);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-full text-[11px] font-semibold border cursor-pointer ${
                filter === f.id
                  ? 'bg-[#19BDF2] text-[#04101F] border-[#19BDF2]'
                  : 'bg-[#071426] border-white/10 text-[#DCEBFA]'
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
              placeholder="Search drama..."
              className="dm-input h-8 pl-8 pr-3 rounded-full text-xs w-44"
            />
          </div>
          <button type="submit" className="dm-row-btn h-8 px-3 rounded-full text-[11px] text-white cursor-pointer">
            Go
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-h-[520px] overflow-y-auto pr-1">
        {items.map((item) => (
          <div
            key={item.id}
            className="rounded-xl bg-[#071426]/85 border border-white/10 p-2.5 flex flex-col gap-2"
          >
            <div className="flex gap-2.5">
              <div className="w-16 rounded-lg overflow-hidden border border-white/15 shrink-0">
                <StandardPoster
                  posterUrl={item.posterUrl}
                  originalPosterUrl={item.posterOriginalUrl}
                  title={item.title}
                  widthHint={320}
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{item.title}</p>
                <p className="text-[10px] text-[#8295AD] truncate">{item.channelOrStudio}</p>
                <span
                  className={`inline-block px-1.5 py-0.5 rounded border text-[9px] font-semibold ${
                    item.isReference
                      ? 'border-[#19BDF2] text-[#19BDF2] bg-[#19BDF2]/10'
                      : item.category === 'youtube_wide'
                        ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                        : 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                  }`}
                >
                  {item.isReference ? 'REF STANDARD' : item.source}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={retryingId === item.id}
                onClick={() => void handleSingleRetry(item)}
                className="dm-row-btn flex-1 h-7 rounded-full text-[10px] font-semibold text-[#DCEBFA] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
              >
                {retryingId === item.id && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>Retry Auto</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(item);
                  setNewPosterUrl(item.posterUrl || '');
                }}
                className="dm-row-btn flex-1 h-7 rounded-full text-[10px] font-semibold text-white cursor-pointer"
              >
                Replace URL
              </button>
            </div>

            <div className="flex flex-wrap gap-1">
              {item.discoveryLinks.slice(0, 4).map((l) => (
                <a
                  key={l.label}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-1.5 py-0.5 rounded bg-white/5 text-[9px] text-[#8295AD] hover:text-[#38BDF8] inline-flex items-center gap-0.5"
                >
                  <span>{l.label}</span>
                  <ExternalLink className="h-2 w-2" />
                </a>
              ))}
            </div>
          </div>
        ))}
      </div>

      {totalFiltered > limit && (
        <div className="flex items-center justify-between pt-2 border-t border-white/10 text-[11px] text-[#8295AD]">
          <span>
            {(page - 1) * limit + 1}–{Math.min(page * limit, totalFiltered)} of {totalFiltered}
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
            <span className="text-white tabular-nums">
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

      {editing && (
        <div
          className="fixed inset-0 z-50 bg-[#040B16]/90 backdrop-blur-sm flex items-center justify-center p-3"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditing(null)}
        >
          <div
            className="dm-card max-w-md w-full rounded-2xl border border-sky-400/25 p-5 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h4 className="font-display font-bold text-sm text-white truncate">
                Replace Poster: {editing.title}
              </h4>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 w-8 rounded-full hover:bg-white/10 text-slate-300 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-start gap-3 rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <div className="w-16 shrink-0">
                <StandardPoster
                  posterUrl={newPosterUrl.trim() || editing.posterUrl}
                  title={editing.title}
                  className="rounded-lg"
                />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                <p className="font-semibold text-white">Live Poster Preview (before saving)</p>
                <p className="text-[10px] text-[#8295AD] break-all line-clamp-2">
                  {newPosterUrl.trim() || editing.posterUrl || 'No poster selected'}
                </p>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] cursor-pointer">
                  {uploadingFile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  <span>{uploadingFile ? 'Uploading...' : 'Method B: Upload Image File (JPG/PNG/WebP)'}</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    disabled={uploadingFile || checkingUrl || saving}
                    onChange={(e) => void handleUploadPosterFile(e)}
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
            <div className="flex items-center gap-1.5">
              <input
                type="url"
                value={newPosterUrl}
                onChange={(e) => {
                  setModalError(null);
                  setNewPosterUrl(e.target.value);
                }}
                placeholder="Method A: Paste direct image URL (2:3 portrait recommended)"
                className="dm-input flex-1 min-w-0 h-9 px-3 rounded-xl text-xs"
              />
              <button
                type="button"
                disabled={checkingUrl || uploadingFile || saving || !newPosterUrl.trim() || newPosterUrl.trim().startsWith('/api/media/files/')}
                onClick={() => void handleImportPosterUrl()}
                className="h-9 px-3 rounded-xl bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] whitespace-nowrap disabled:opacity-40 cursor-pointer"
              >
                {checkingUrl ? 'Checking...' : newPosterUrl.trim().startsWith('/api/media/files/') ? 'Saved' : 'Save URL'}
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {editing.discoveryLinks.map((l) => (
                <a
                  key={l.label}
                  href={l.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-[10px] text-[#8295AD] hover:text-[#38BDF8] inline-flex items-center gap-1"
                >
                  <span>{l.label}</span>
                  <ExternalLink className="h-2.5 w-2.5" />
                </a>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving || uploadingFile || checkingUrl || !newPosterUrl.trim()}
                onClick={() => void handleSavePoster()}
                className="dm-pill-cta min-h-[34px] px-4 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                <span>Validate &amp; Save Poster</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
