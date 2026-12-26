import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Globe,
  KeyRound,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wifi,
} from 'lucide-react';
import { apiFetch, safeParseJson } from '../api';
import type {
  MediaSourceCategory,
  MediaSourceIntegrationType,
  MediaSourceRecord,
} from '../types';

interface AuditSummary {
  generatedAt: string;
  totals: {
    publishedDramas: number;
    publishedMovies: number;
    publishedOsts: number;
    banners: number;
    uniqueActors: number;
    totalImagesChecked: number;
    workingLocal: number;
    brokenLocal: number;
    missingPoster: number;
    youtubeFallbackCount: number;
    portraitVerifiedCount: number;
    missingCastCount: number;
    missingDescriptionCount: number;
    missingDirectorCount: number;
    missingReleaseYearCount: number;
    missingScheduleOnAirCount: number;
    actorsWithPhoto: number;
    actorsMissingPhoto: number;
  };
  ostAudit: Array<{
    id: string;
    title: string;
    channel: string;
    posterUrl: string;
    trackCount: number;
    isHealthy: boolean;
    issue?: string;
  }>;
  bannerAudit: Array<{
    id: string;
    title: string;
    channel: string;
    posterUrl: string;
    castCount: number;
    hasDirector: boolean;
    isHealthy: boolean;
  }>;
  brokenItems: Array<{
    id: string;
    type: string;
    title: string;
    channel: string;
    issue: string;
  }>;
}

const CATEGORY_LABELS: Record<'all' | MediaSourceCategory, string> = {
  all: 'All Sources',
  pakistani_channel: 'Pakistani Channels',
  production_company: 'Production Houses',
  entertainment_database: 'Databases & APIs',
  pakistani_publication: 'Publications',
  music_ost: 'Music / OST',
  image_discovery: 'Discovery Only',
  custom: 'Custom',
};

const INTEGRATION_LABELS: Record<MediaSourceIntegrationType, string> = {
  official_api: 'Official API',
  public_metadata: 'Public Metadata API',
  authorized_website: 'Official Website',
  search_discovery: 'Discovery Only',
  manual_owner: 'Manual Owner',
};

interface OwnerSourceManagerProps {
  effectiveToken: string | null;
  showNotice: (msg: string) => void;
  setErrorMsg: (msg: string | null) => void;
}

export const OwnerSourceManager: React.FC<OwnerSourceManagerProps> = ({
  effectiveToken,
  showNotice,
  setErrorMsg,
}) => {
  const [sources, setSources] = useState<MediaSourceRecord[]>([]);
  const [audit, setAudit] = useState<AuditSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | MediaSourceCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [keyDraftId, setKeyDraftId] = useState<string | null>(null);
  const [keyDraftValue, setKeyDraftValue] = useState('');

  const [newName, setNewName] = useState('');
  const [newWebsite, setNewWebsite] = useState('');
  const [newCategory, setNewCategory] = useState<MediaSourceCategory>('custom');
  const [newIntegration, setNewIntegration] = useState<MediaSourceIntegrationType>('manual_owner');
  const [newApiEndpoint, setNewApiEndpoint] = useState('');
  const [newApiKey, setNewApiKey] = useState('');
  const [newAttribution, setNewAttribution] = useState('');
  const [savingNew, setSavingNew] = useState(false);

  const authHeaders = useMemo(
    () => (effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : undefined),
    [effectiveToken]
  );

  const loadAll = useCallback(async () => {
    if (!effectiveToken) return;
    setLoading(true);
    try {
      const [srcRes, audRes] = await Promise.all([
        apiFetch('/api/admin/sources', { headers: authHeaders }),
        apiFetch('/api/admin/images/audit', { headers: authHeaders }),
      ]);
      const srcJson = await safeParseJson<{ sources?: MediaSourceRecord[] }>(srcRes);
      const audJson = await safeParseJson<AuditSummary>(audRes);
      if (srcJson.ok && Array.isArray(srcJson.data?.sources)) {
        setSources(srcJson.data.sources);
      }
      if (audJson.ok && audJson.data?.totals) {
        setAudit(audJson.data);
      }
    } catch {
      setErrorMsg('Failed to load media source registry.');
    } finally {
      setLoading(false);
    }
  }, [effectiveToken, authHeaders, setErrorMsg]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleScanAudit = async () => {
    if (!effectiveToken) return;
    setScanning(true);
    try {
      const res = await apiFetch('/api/admin/images/audit', { headers: authHeaders });
      const json = await safeParseJson<AuditSummary>(res);
      if (json.ok && json.data?.totals) {
        setAudit(json.data);
        showNotice(`Scanned ${json.data.totals.totalImagesChecked} published records.`);
      } else {
        setErrorMsg('Image audit scan failed.');
      }
    } finally {
      setScanning(false);
    }
  };

  const handleTest = async (src: MediaSourceRecord) => {
    if (!effectiveToken) return;
    setTestingId(src.id);
    try {
      const res = await apiFetch(`/api/admin/sources/${encodeURIComponent(src.id)}/test`, {
        method: 'POST',
        headers: authHeaders,
      });
      const json = await safeParseJson<{ source?: MediaSourceRecord; error?: string }>(res);
      if (json.ok && json.data?.source) {
        setSources((prev) => prev.map((s) => (s.id === src.id ? json.data!.source! : s)));
        showNotice(`${src.name}: ${json.data.source.lastTestMessage || 'Tested.'}`);
      } else {
        setErrorMsg(json.data?.error || 'Source test failed.');
      }
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleEnabled = async (src: MediaSourceRecord) => {
    if (!effectiveToken) return;
    const res = await apiFetch(`/api/admin/sources/${encodeURIComponent(src.id)}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !src.enabled }),
    });
    const json = await safeParseJson<{ source?: MediaSourceRecord; error?: string }>(res);
    if (json.ok && json.data?.source) {
      setSources((prev) => prev.map((s) => (s.id === src.id ? json.data!.source! : s)));
      showNotice(`${src.name} ${json.data.source.enabled ? 'enabled' : 'disabled'}.`);
    } else {
      setErrorMsg(json.data?.error || 'Failed to update source.');
    }
  };

  const handleSaveKey = async (id: string) => {
    if (!effectiveToken || !keyDraftValue.trim()) return;
    const res = await apiFetch(`/api/admin/sources/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: keyDraftValue.trim() }),
    });
    const json = await safeParseJson<{ source?: MediaSourceRecord; error?: string }>(res);
    if (json.ok && json.data?.source) {
      setSources((prev) => prev.map((s) => (s.id === id ? json.data!.source! : s)));
      setKeyDraftId(null);
      setKeyDraftValue('');
      showNotice('API key saved securely on the backend.');
    } else {
      setErrorMsg(json.data?.error || 'Failed to save API key.');
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveToken || !newName.trim() || !newWebsite.trim()) return;
    setSavingNew(true);
    try {
      const res = await apiFetch('/api/admin/sources', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          officialWebsite: newWebsite.trim(),
          category: newCategory,
          integrationType: newIntegration,
          apiEndpoint: newApiEndpoint.trim() || undefined,
          apiKey: newApiKey.trim() || undefined,
          requiresCredentials: Boolean(newApiKey.trim()),
          attributionRequirement: newAttribution.trim() || 'Credit original source',
          metadataTypes: ['drama_details', 'cast'],
          imageTypes: ['drama_poster', 'cast_photo'],
        }),
      });
      const json = await safeParseJson<{ source?: MediaSourceRecord; error?: string }>(res);
      if (json.ok && json.data?.source) {
        setSources((prev) => [...prev, json.data!.source!]);
        setNewName('');
        setNewWebsite('');
        setNewApiEndpoint('');
        setNewApiKey('');
        setNewAttribution('');
        setShowAddForm(false);
        showNotice(`Added source "${json.data.source.name}" permanently.`);
      } else {
        setErrorMsg(json.data?.error || 'Failed to add source.');
      }
    } finally {
      setSavingNew(false);
    }
  };

  const handleDeleteSource = async (src: MediaSourceRecord) => {
    if (!effectiveToken || src.isSystemDefault) return;
    const res = await apiFetch(`/api/admin/sources/${encodeURIComponent(src.id)}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    const json = await safeParseJson<{ deleted?: boolean; error?: string }>(res);
    if (json.ok && json.data?.deleted) {
      setSources((prev) => prev.filter((s) => s.id !== src.id));
      showNotice(`Removed custom source "${src.name}".`);
    } else {
      setErrorMsg(json.data?.error || 'Could not remove source.');
    }
  };

  const filteredSources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sources.filter((s) => {
      if (categoryFilter !== 'all' && s.category !== categoryFilter) return false;
      if (q && !`${s.name} ${s.officialWebsite} ${s.notes || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [sources, categoryFilter, searchQuery]);

  const statusBadge = (st: MediaSourceRecord['status']) => {
    if (st === 'active') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    if (st === 'needs_credentials') return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    if (st === 'discovery_only') return 'bg-sky-500/15 text-sky-300 border-sky-500/35';
    if (st === 'error') return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    return 'bg-slate-500/15 text-slate-300 border-slate-500/35';
  };

  if (loading) {
    return (
      <div className="rounded-2xl dm-card p-6 flex items-center gap-2 text-sm text-[#8295AD]">
        <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
        Loading Media & Metadata Source Manager...
      </div>
    );
  }

  return (
    <section className="rounded-2xl dm-card p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base sm:text-lg font-bold text-white flex items-center gap-2">
            <Database className="h-5 w-5 text-[#19BDF2]" />
            Media & Metadata Source Manager
          </h3>
          <p className="text-xs text-[#8295AD] mt-0.5">
            Persistent backend source registry ({sources.length} sources) & catalog-wide image/OST/metadata audit.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleScanAudit}
            disabled={scanning}
            className="h-9 px-3.5 rounded-full bg-[#0A1E38] border border-[#DCEBFA]/20 hover:border-[#19BDF2]/60 text-xs font-semibold text-[#DCEBFA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#19BDF2] ${scanning ? 'animate-spin' : ''}`} />
            Scan Entire Catalog
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="h-9 px-3.5 rounded-full dm-pill-cta text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add New Source
          </button>
        </div>
      </div>

      {/* Live Image & Metadata Audit KPI Strip */}
      {audit && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {[
            { label: 'Records Checked', value: audit.totals.totalImagesChecked, tone: 'text-white' },
            { label: 'Verified Portraits', value: audit.totals.portraitVerifiedCount, tone: 'text-emerald-300' },
            { label: 'Local Cached OK', value: audit.totals.workingLocal, tone: 'text-[#38BDF8]' },
            { label: 'Broken / Missing', value: audit.totals.brokenLocal + audit.totals.missingPoster, tone: audit.totals.brokenLocal + audit.totals.missingPoster > 0 ? 'text-rose-300' : 'text-emerald-300' },
            { label: 'Cast Photos OK', value: `${audit.totals.actorsWithPhoto}/${audit.totals.uniqueActors}`, tone: 'text-white' },
            { label: 'Missing Cast Titles', value: audit.totals.missingCastCount, tone: 'text-amber-300' },
          ].map((k) => (
            <div key={k.label} className="rounded-xl bg-[#071426]/80 border border-white/10 p-3">
              <p className="text-[11px] text-[#8295AD]">{k.label}</p>
              <p className={`text-lg font-bold tabular-nums mt-0.5 ${k.tone}`}>{k.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* OST Artwork Health Check */}
      {audit && audit.ostAudit.length > 0 && (
        <div className="rounded-xl bg-[#071426]/65 border border-white/10 p-3.5 space-y-2">
          <p className="text-xs font-semibold text-[#DCEBFA] flex items-center gap-1.5">
            <Music2 className="h-3.5 w-3.5 text-[#19BDF2]" />
            OST Artwork Status ({audit.ostAudit.length} playlists)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {audit.ostAudit.map((o) => (
              <div key={o.id} className="flex items-center gap-2.5 rounded-lg bg-[#0A1930]/80 border border-white/10 p-2">
                <img
                  src={o.posterUrl}
                  alt={o.title}
                  className="h-11 w-11 rounded-md object-cover bg-[#050E1C] shrink-0"
                  referrerPolicy="no-referrer"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-white truncate">{o.title}</p>
                  <p className="text-[11px] text-[#8295AD] truncate">
                    {o.channel} · {o.trackCount} tracks
                  </p>
                </div>
                {o.isHealthy ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Add New Source Form */}
      {showAddForm && (
        <form onSubmit={handleAddSource} className="rounded-xl bg-[#071426]/90 border border-[#19BDF2]/35 p-4 space-y-3">
          <p className="text-xs font-bold text-[#38BDF8]">Register New Persistent Source (No Rebuild Required)</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Source Name (e.g. ARY ZAP Archive)"
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            />
            <input
              type="url"
              required
              value={newWebsite}
              onChange={(e) => setNewWebsite(e.target.value)}
              placeholder="Official Website (https://...)"
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            />
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as MediaSourceCategory)}
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            >
              {Object.entries(CATEGORY_LABELS)
                .filter(([k]) => k !== 'all')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            <select
              value={newIntegration}
              onChange={(e) => setNewIntegration(e.target.value as MediaSourceIntegrationType)}
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            >
              {Object.entries(INTEGRATION_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              type="url"
              value={newApiEndpoint}
              onChange={(e) => setNewApiEndpoint(e.target.value)}
              placeholder="API Endpoint (optional)"
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            />
            <input
              type="password"
              value={newApiKey}
              onChange={(e) => setNewApiKey(e.target.value)}
              placeholder="API Key (stored server-side only, optional)"
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
            />
            <input
              type="text"
              value={newAttribution}
              onChange={(e) => setNewAttribution(e.target.value)}
              placeholder="Attribution / Credit requirement"
              className="h-9 px-3 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white sm:col-span-2"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="h-8 px-3 rounded-full border border-white/15 text-xs text-[#C0C7C4] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingNew}
              className="h-8 px-4 rounded-full dm-pill-cta text-xs font-bold cursor-pointer disabled:opacity-60"
            >
              {savingNew ? 'Saving...' : 'Save Source'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sources by name or URL..."
            className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#071426] border border-white/15 text-xs text-white"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | MediaSourceCategory)}
          className="h-9 px-3 rounded-lg bg-[#071426] border border-white/15 text-xs text-white"
        >
          {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {/* Source Directory List */}
      <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
        {filteredSources.map((s) => (
          <div
            key={s.id}
            className="rounded-xl bg-[#071426]/75 border border-white/10 p-3 flex flex-col gap-2"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Globe className="h-3.5 w-3.5 text-[#19BDF2] shrink-0" />
                  <span className="text-xs sm:text-sm font-semibold text-white">{s.name}</span>
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${statusBadge(s.status)}`}>
                    {s.status.replace('_', ' ')}
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full bg-white/5 text-[#B8CBE0]">
                    {INTEGRATION_LABELS[s.integrationType]}
                  </span>
                </div>
                <p className="text-[11px] text-[#8295AD] mt-0.5 truncate">
                  {s.officialWebsite} · {s.attributionRequirement}
                </p>
                {s.lastTestMessage && (
                  <p className="text-[11px] text-[#38BDF8] mt-0.5">
                    Last test: {s.lastTestMessage}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleTest(s)}
                  disabled={testingId === s.id}
                  className="h-8 px-2.5 rounded-lg bg-[#0A1E38] border border-white/15 hover:border-[#19BDF2]/60 text-[11px] font-medium text-[#DCEBFA] inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                >
                  {testingId === s.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Wifi className="h-3 w-3 text-[#19BDF2]" />
                  )}
                  Test
                </button>
                {s.requiresCredentials && (
                  <button
                    type="button"
                    onClick={() => {
                      setKeyDraftId(keyDraftId === s.id ? null : s.id);
                      setKeyDraftValue('');
                    }}
                    className="h-8 px-2.5 rounded-lg bg-[#0A1E38] border border-amber-500/30 text-[11px] text-amber-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <KeyRound className="h-3 w-3" />
                    {s.hasApiKey ? 'Key Set' : 'Add Key'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleToggleEnabled(s)}
                  className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
                    s.enabled
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : 'bg-slate-500/10 border-slate-500/30 text-slate-300'
                  }`}
                >
                  {s.enabled ? 'Enabled' : 'Disabled'}
                </button>
                {!s.isSystemDefault && (
                  <button
                    type="button"
                    onClick={() => handleDeleteSource(s)}
                    aria-label={`Remove ${s.name}`}
                    className="h-8 w-8 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 inline-flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            {keyDraftId === s.id && (
              <div className="flex gap-2 pt-1">
                <input
                  type="password"
                  value={keyDraftValue}
                  onChange={(e) => setKeyDraftValue(e.target.value)}
                  placeholder={`Enter API key for ${s.name} (stored server-side only)`}
                  className="flex-1 h-8 px-2.5 rounded-lg bg-[#0A1930] border border-white/15 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => handleSaveKey(s.id)}
                  className="h-8 px-3 rounded-lg dm-pill-cta text-xs font-bold cursor-pointer"
                >
                  Save
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};
