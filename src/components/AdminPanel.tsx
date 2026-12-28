import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  Database,
  Download,
  Eye,
  FileJson,
  Film,
  FolderOpen,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  LogOut,
  MailCheck,
  Music,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Smartphone,
  Save,
  Sparkles,
  Star,
  Trash2,
  Tv,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AdminSyncStatusBar } from './AdminSyncStatusBar';
import { AdminAiCommandCenter } from './AdminAiCommandCenter';
import { ErrorBoundary } from './ErrorBoundary';
import { AdminUserAnalyticsStrip } from './AdminUserAnalyticsStrip';
import { LiveOffAirMemoryBar } from './LiveOffAirMemoryBar';
import {
  FloatingNotificationCenter,
  type FloatingNoticeItem,
  type FloatingNoticeSeverity,
} from './FloatingNotificationCenter';
import {
  apiFetch,
  deletePromoPlaylistSourceNow,
  exchangeGoogleSessionToken,
  fetchAdminEpisodesPage,
  importOwnerImageUrl,
  isApiRateLimited,
  publishAllDramaEpisodesNow,
  publishContentNow,
  publishEpisodeNow,
  refreshAllPromoPlaylistsNow,
  refreshPromoPlaylistSourceNow,
  resetOwnerPasscodeNow,
  retryFailedAutoSyncTasks,
  reviewStaleOnAirDrama,
  safeParseJson,
  saveEpisodesBatchNow,
  savePromoPlaylistSourceNow,
  seedDefaultPromoChannelsNow,
  unpublishContentNow,
  unpublishEpisodeNow,
  updatePromoCategoryNow,
  uploadOwnerImageFile,
} from '../api';
import {
  bumpFirestoreCatalogLiveMeta,
  deleteChannelFromFirestore,
  deleteContentFromFirestore,
  deleteEpisodeFromFirestore,
  deletePromoFromFirestore,
  fetchAllUsersForOwnerFromFirestore,
  isFirebaseConfigured,
  publishChannelToFirestore,
  publishContentToFirestore,
  publishEpisodeToFirestore,
  publishPromoToFirestore,
  signInWithGoogleFirebase,
} from '../firebase';
import { TRANSLATIONS } from '../i18n';
import type {
  ApkSettings,
  AppScreen,
  AuditLogEntry,
  CastMember,
  Episode,
  LiveChannel,
  MediaContent,
  MediaSourceConfig,
  PromoCategory,
  PromoPlaylistSource,
  ReleaseStatus,
  UpcomingPromo,
  UploadJobItem,
  UploadJobMode,
  UserSession,
  WeeklyDayName,
  WeeklyScheduleEntry,
} from '../types';
import { getCastImageSrc, getNextImageLoadStage, type ImageLoadStage } from '../utils/imageFallback';
import { AdminBackupDashboard } from './AdminBackupDashboard';
import { DramaSearchPicker } from './DramaSearchPicker';
import { LiveBroadcastAdminPanel } from './LiveBroadcastAdminPanel';
import { OnAirTimingCalendar } from './OnAirTimingCalendar';
import { OwnerHealthPanel } from './OwnerHealthPanel';
import { SearchableDramaSelect } from './SearchableDramaSelect';
import { AdminMetadataRecoveryModal } from './AdminMetadataRecoveryModal';
import { BrandLogo, OFFICIAL_LOGO_URL } from './BrandLogo';
import { type PlayerTarget, VideoPlayerScreen } from './VideoPlayerModal';

interface AdminUserSummary {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  authProvider?: string;
  isOwner?: boolean;
  createdAt: string;
}

interface AdminCatalogState {
  isSummaryPayload?: boolean;
  totalEpisodesCount?: number;
  publishedEpisodesCount?: number;
  pendingEpisodesCount?: number;
  episodeCountsByContentId?: Record<string, number>;
  maxEpisodeByContentId?: Record<string, { season: number; episode: number }>;
  content: MediaContent[];
  bannerDramaIds?: string[];
  staleOnAirCount?: number;
  appSettings?: ApkSettings;
  episodes: Episode[];
  promos: UpcomingPromo[];
  promoPlaylistSources?: PromoPlaylistSource[];
  channels: LiveChannel[];
  auditLogs: AuditLogEntry[];
  integrations: {
    firebaseConfigured: boolean;
    smtpConfigured: boolean;
    cloudflareConfigured: boolean;
    youtubeApiConfigured?: boolean;
    tmdbApiConfigured?: boolean;
  };
  analytics: {
    registeredUsersCount: number;
    verifiedUsersCount: number;
    guestSessions: number;
    totalPlays: number;
    recentPlayEvents: {
      contentId: string;
      episodeId?: string;
      title: string;
      isGuest: boolean;
      timestamp: string;
    }[];
    topContent: MediaContent[];
    topEpisodes: Episode[];
    usersList?: AdminUserSummary[];
  };
}

interface CloudflareVideoAsset {
  uid: string;
  name: string;
  readyToStream: boolean;
  statusState: string;
  requireSignedURLs: boolean;
  hlsUrl: string;
  thumbnail: string;
  durationSeconds: number;
  created: string;
}

interface SourceValidationState {
  checking: boolean;
  playable?: boolean;
  statusLabel?: string;
  resolvedUrl?: string;
  cloudflareVideoId?: string;
  thumbnail?: string;
  details?: string;
}

interface DiscoveredPlaylistItemUI {
  videoId: string;
  playlistPosition?: number;
  title: string;
  description: string;
  thumbnailUrl: string;
  publishedAt: string;
  watchUrl: string;
  embedUrl: string;
  directMediaUrl?: string;
  sourceKindHint?: 'embed' | 'hls' | 'mp4';
  parsedEpisodeNumber?: number;
  episodeNumberConfirmed: boolean;
  parsedSeasonNumber: number;
  alreadyExists?: boolean;
  selected: boolean;
  customEpisodeNumber: string;
  customSeasonNumber: string;
  customTitle: string;
  customThumbnailUrl: string;
  importStatus?: 'pending' | 'imported' | 'duplicate' | 'failed';
  importError?: string;
}

interface FailedPlaylistPageUI {
  pageNumber: number;
  pageToken?: string;
  pageUrl?: string;
  statusCode?: number;
  error: string;
  retryable: boolean;
}

interface TmdbLookupResult {
  tmdbId: number;
  title: string;
  description: string;
  posterUrl: string;
  backdropUrl: string;
  releaseDate: string;
  airStatus?: 'on_air' | 'finished' | 'upcoming';
  broadcastSchedule?: string;
  channelOrStudio?: string;
  director?: string;
  producer?: string;
  genres: string[];
  cast: CastMember[];
  sourceReference: string;
  sourcesUsed?: string[];
  matchConfidence?: 'exact' | 'verified_candidate';
  castStatus?: 'complete' | 'partial' | 'unavailable';
  verificationNote?: string;
}

interface CompleteAutoSyncDramaResultUI {
  dramaId: string;
  title: string;
  resultType?: 'drama' | 'movie' | 'ost' | 'promo';
  action: 'created' | 'synced' | 'metadata_only' | 'skipped' | 'error';
  newEpisodes: number;
  updatedEpisodes: number;
  skippedDuplicates: number;
  totalPlaylistItems: number;
  metadataUpdated: boolean;
  releaseStatus?: ReleaseStatus;
  broadcastSchedule?: string;
  error?: string;
}

interface CompleteAutoSyncJobUI {
  jobId: string;
  status: 'running' | 'paused' | 'completed' | 'partial_error' | 'failed';
  mode: 'catalog_all' | 'source_urls' | 'both';
  phase: string;
  totalDramas: number;
  processedDramas: number;
  currentDramaTitle: string;
  currentChannel?: string;
  currentCategory?: string;
  discoveredCount?: number;
  importedCount?: number;
  failedCount?: number;
  lastSyncAt?: string;
  dramasCreated: number;
  dramasUpdated: number;
  moviesCreated?: number;
  moviesUpdated?: number;
  ostsCreated?: number;
  ostsUpdated?: number;
  promosCreated?: number;
  promosSkippedOld?: number;
  metadataUpdatedCount: number;
  newEpisodesAdded: number;
  skippedDuplicates: number;
  itemsPerMin?: number;
  etaSeconds?: number | null;
  failedTasks?: {
    taskKey: string;
    label: string;
    taskType: 'playlist' | 'catalog';
    error: string;
  }[];
  errors: string[];
  results: CompleteAutoSyncDramaResultUI[];
}

interface DiscoveredChannelPlaylistUI {
  playlistId: string;
  playlistUrl: string;
  title: string;
  channelTitle: string;
  playlistKind: 'drama' | 'movie' | 'ost' | 'promo';
  thumbnailUrl?: string;
  itemCount?: number;
}

interface AdminApkStatusUI {
  apkAvailable: boolean;
  localApkBuilt: boolean;
  localApkPath: string | null;
  apkSizeBytes: number;
  apkSha256?: string | null;
  leanbackReady?: boolean;
  workflowPresent?: boolean;
  apkVersion: string;
  externalApkUrl?: string;
  manifest?: {
    fileName?: string;
    version?: string;
    versionCode?: number;
    signedMode?: string;
    builtAt?: string;
    sizeBytes?: number;
    sha256?: string;
  } | null;
  keystoreConfigured: boolean;
  javaAvailable: boolean;
  androidSdkPath: string | null;
  canBuildLocally: boolean;
}

interface PreviewTargetState {
  title: string;
  badge: string;
  description?: string;
  sourceReference?: string;
  playerTarget: PlayerTarget;
}

interface AdminPanelProps {
  screen: AppScreen;
  user?: UserSession;
  authToken?: string | null;
  authBooting?: boolean;
  onNavigate: (screen: AppScreen) => void;
  onCatalogUpdated: () => void;
  onBannersUpdated?: (ids: string[]) => void;
  onContentItemUpdated?: (item: MediaContent) => void;
}

function parseCastInput(text: string): CastMember[] {
  return text
    .split(/\n|,(?![^|]*\|)/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      if (entry.includes('|')) {
        const [name, role, imageUrl] = entry.split('|').map((s) => s.trim());
        return {
          name: name || entry,
          ...(role ? { role } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        };
      }
      return { name: entry };
    });
}

function formatCastInput(cast: CastMember[]): string {
  return cast
    .map((c) => {
      if (c.role || c.imageUrl) {
        return [c.name, c.role || '', c.imageUrl || ''].join(' | ').replace(/\s+\|\s+$/, '');
      }
      return c.name;
    })
    .join('\n');
}

function getSourceBadgeText(source?: MediaSourceConfig): string {
  if (!source || source.kind === 'none' || (!source.url && !source.cloudflareVideoId)) {
    return 'No Video Attached';
  }
  if (source.kind === 'cloudflare_stream' || source.cloudflareVideoId) {
    return 'Cloudflare Stream';
  }
  if (source.kind === 'embed') return 'Official Embed';
  if (source.kind === 'hls') return 'HLS Stream';
  return 'MP4 Stream';
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  screen,
  user,
  authToken = null,
  authBooting = false,
  onNavigate,
  onCatalogUpdated,
  onBannersUpdated,
  onContentItemUpdated,
}) => {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [isSignedInNonOwner, setIsSignedInNonOwner] = useState(false);
  const [signedInEmail, setSignedInEmail] = useState<string | null>(null);
  const [requiresFirstRunClaim, setRequiresFirstRunClaim] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const effectiveToken = adminToken || authToken || null;

  const [data, setData] = useState<AdminCatalogState | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [floatingNotices, setFloatingNotices] = useState<FloatingNoticeItem[]>([]);
  const pushFloatingNotice = useCallback(
    (severity: FloatingNoticeSeverity, title: string, message: string, details?: string) => {
      const cleanMsg = message.trim();
      if (!cleanMsg) return;
      const key = `${severity}:${cleanMsg.slice(0, 120)}`;
      const nowIso = new Date().toISOString();
      setFloatingNotices((prev) => {
        const idx = prev.findIndex((n) => n.key === key);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = {
            ...updated[idx],
            count: updated[idx].count + 1,
            updatedAt: nowIso,
            dismissed: false,
            details: details || updated[idx].details,
          };
          return updated;
        }
        return [
          {
            id: `fn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            key,
            severity,
            title,
            message: cleanMsg,
            details,
            count: 1,
            createdAt: nowIso,
            updatedAt: nowIso,
            dismissed: false,
          },
          ...prev,
        ].slice(0, 60);
      });
    },
    []
  );
  useEffect(() => {
    if (bannerMsg) pushFloatingNotice('success', 'Owner Update', bannerMsg);
  }, [bannerMsg, pushFloatingNotice]);
  useEffect(() => {
    if (errorMsg) pushFloatingNotice('error', 'Action Failed', errorMsg);
  }, [errorMsg, pushFloatingNotice]);
  const [previewTarget, setPreviewTarget] = useState<PreviewTargetState | null>(null);
  const [previewValidation, setPreviewValidation] = useState<SourceValidationState | null>(null);
  const [smtpTestBusy, setSmtpTestBusy] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [ytTestBusy, setYtTestBusy] = useState(false);
  const [ytTestResult, setYtTestResult] = useState<{
    ok: boolean;
    configured?: boolean;
    message: string;
    reason?: string;
  } | null>(null);
  const [apkDownloadUrl, setApkDownloadUrl] = useState('');
  const [apkVersion, setApkVersion] = useState('V 1.1');
  const [apkReleaseNotes, setApkReleaseNotes] = useState('');
  const [allowGuestLivePlayback, setAllowGuestLivePlayback] = useState(true);
  const [apkSaveBusy, setApkSaveBusy] = useState(false);
  const [apkStatus, setApkStatus] = useState<AdminApkStatusUI | null>(null);
  const [apkBuildBusy, setApkBuildBusy] = useState(false);
  const [apkBuildResult, setApkBuildResult] = useState<{
    ok: boolean;
    message: string;
    output?: string;
  } | null>(null);
  const [bannerBusy, setBannerBusy] = useState(false);
  const [bannerTab, setBannerTab] = useState<'drama' | 'movie' | 'banners'>('drama');
  const [bannerSearchInput, setBannerSearchInput] = useState('');
  const [bannerSearchApplied, setBannerSearchApplied] = useState('');
  const [adminContentLimit, setAdminContentLimit] = useState(60);
  const [adminEpLimit, setAdminEpLimit] = useState(50);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [metadataRecoveryOpen, setMetadataRecoveryOpen] = useState(false);
  const [reviewStatusBusyId, setReviewStatusBusyId] = useState<string | null>(null);
  const [ownerSearchQuery, setOwnerSearchQuery] = useState('');
  const [ownerSearchCategory, setOwnerSearchCategory] = useState<
    'all' | 'drama' | 'on_air' | 'movie' | 'ost' | 'episode' | 'promo' | 'banner'
  >('all');
  const [showPasscodeForm, setShowPasscodeForm] = useState(false);
  const [hasCustomPasscode, setHasCustomPasscode] = useState(false);
  const [passcodeUpdatedAt, setPasscodeUpdatedAt] = useState<string | null>(null);
  const [passcodeResetInput, setPasscodeResetInput] = useState('');
  const [passcodeResetConfirm, setPasscodeResetConfirm] = useState('');
  const [passcodeResetBusy, setPasscodeResetBusy] = useState(false);
  const [passcodeResetMsg, setPasscodeResetMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showLoginPasscodeRecovery, setShowLoginPasscodeRecovery] = useState(false);
  const [onAirScheduleEdits, setOnAirScheduleEdits] = useState<Record<string, string>>({});
  const [savingScheduleId, setSavingScheduleId] = useState<string | null>(null);
  const [savingContent, setSavingContent] = useState(false);
  const [onAirQuickAddId, setOnAirQuickAddId] = useState('');

  // Content form state
  const [contentType, setContentType] = useState<'drama' | 'movie' | 'ost'>('drama');
  const [title, setTitle] = useState('');
  const [titleConfirmed, setTitleConfirmed] = useState(true);
  const [channelOrStudio, setChannelOrStudio] = useState('');
  const [director, setDirector] = useState('');
  const [producer, setProducer] = useState('');
  const [description, setDescription] = useState('');
  const [genresText, setGenresText] = useState('Drama');
  const [castMembers, setCastMembers] = useState<CastMember[]>([]);
  const [castText, setCastText] = useState('');
  const [showBulkCastText, setShowBulkCastText] = useState(false);
  const [lookupCastStages, setLookupCastStages] = useState<Record<string, ImageLoadStage>>({});
  const [formCastStages, setFormCastStages] = useState<Record<number, ImageLoadStage>>({});
  const [posterUrl, setPosterUrl] = useState('');
  const [backdropUrl, setBackdropUrl] = useState('');
  const [importingMediaKind, setImportingMediaKind] = useState<string | null>(null);
  const [releaseDate, setReleaseDate] = useState('');
  const [releaseDateConfirmed, setReleaseDateConfirmed] = useState(false);
  const [releaseStatus, setReleaseStatus] = useState<ReleaseStatus>('finished');
  const [broadcastSchedule, setBroadcastSchedule] = useState('');
  const [weeklySchedule, setWeeklySchedule] = useState<WeeklyScheduleEntry[]>([]);
  const [durationMinutes, setDurationMinutes] = useState('');
  const [audioLangsText, setAudioLangsText] = useState('Urdu, English');
  const [subLangsText, setSubLangsText] = useState('English');
  const [videoKind, setVideoKind] = useState<MediaSourceConfig['kind']>('cloudflare_stream');
  const [videoCfId, setVideoCfId] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [teaserUrl, setTeaserUrl] = useState('');
  const [linkedPlaylistUrl, setLinkedPlaylistUrl] = useState('');
  const [scheduledPublishAt, setScheduledPublishAt] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [introStartSeconds, setIntroStartSeconds] = useState('');
  const [introEndSeconds, setIntroEndSeconds] = useState('');
  const [sourceReference, setSourceReference] = useState('');
  const [isFeatured, setIsFeatured] = useState(false);
  const [isTrending, setIsTrending] = useState(false);
  const [isRecommended, setIsRecommended] = useState(false);
  const [publishNowOnSubmit, setPublishNowOnSubmit] = useState(false);
  const [editingContentId, setEditingContentId] = useState<string | null>(null);
  const [contentValidation, setContentValidation] = useState<SourceValidationState | null>(null);

  // Official TMDB Metadata Lookup state
  const [metaQuery, setMetaQuery] = useState('');
  const [metaBusy, setMetaBusy] = useState(false);
  const [metaNotice, setMetaNotice] = useState<string | null>(null);
  const [metaResults, setMetaResults] = useState<TmdbLookupResult[]>([]);

  // Drama Auto-Sync state (per-drama + complete catalog/channel auto-sync)
  const [syncingDramaId, setSyncingDramaId] = useState<string | null>(null);
  const [quickSyncUrlByDrama, setQuickSyncUrlByDrama] = useState<Record<string, string>>({});
  const [completeSyncMode, setCompleteSyncMode] = useState<'catalog_all' | 'source_urls' | 'both'>('catalog_all');
  const [completeSyncUrlsText, setCompleteSyncUrlsText] = useState('');
  const [completeSyncRefreshMeta, setCompleteSyncRefreshMeta] = useState(true);
  const [completeSyncPublishNew, setCompleteSyncPublishNew] = useState(true);
  const [completeSyncJob, setCompleteSyncJob] = useState<CompleteAutoSyncJobUI | null>(null);
  const [completeSyncBusy, setCompleteSyncBusy] = useState(false);
  const completeSyncPollRef = useRef<number>(0);

  // Episode / Promo / Channel forms
  const [editingEpisodeId, setEditingEpisodeId] = useState<string | null>(null);
  const [epContentId, setEpContentId] = useState('');
  const [epSeason, setEpSeason] = useState('1');
  const [epNumber, setEpNumber] = useState('1');
  const [epNumberConfirmed, setEpNumberConfirmed] = useState(true);
  const [epTitle, setEpTitle] = useState('');
  const [epTitleConfirmed, setEpTitleConfirmed] = useState(true);
  const [epThumbUrl, setEpThumbUrl] = useState('');
  const [epDuration, setEpDuration] = useState('42');
  const [epReleaseStatus, setEpReleaseStatus] = useState<ReleaseStatus>('released');
  const [epDate, setEpDate] = useState('');
  const [epDateConfirmed, setEpDateConfirmed] = useState(false);
  const [epVideoKind, setEpVideoKind] = useState<MediaSourceConfig['kind']>('cloudflare_stream');
  const [epVideoCfId, setEpVideoCfId] = useState('');
  const [epVideoUrl, setEpVideoUrl] = useState('');
  const [epSubLabel, setEpSubLabel] = useState('English');
  const [epSubUrl, setEpSubUrl] = useState('');
  const [epIntroStart, setEpIntroStart] = useState('');
  const [epIntroEnd, setEpIntroEnd] = useState('');
  const [epSourceRef, setEpSourceRef] = useState('');
  const [epPublishNow, setEpPublishNow] = useState(false);
  const [epValidation, setEpValidation] = useState<SourceValidationState | null>(null);
  const [epFilterStatus, setEpFilterStatus] = useState<'all' | 'published' | 'draft' | 'saved' | 'pending' | 'unpublished'>('all');
  const [epFilterQuery, setEpFilterQuery] = useState('');
  const [epServerPage, setEpServerPage] = useState(1);
  const [epServerResult, setEpServerResult] = useState<{
    items: Episode[];
    total: number;
    page: number;
    totalPages: number;
    queryTimeMs: number;
  } | null>(null);
  const [epServerLoading, setEpServerLoading] = useState(false);
  const [publishBusyId, setPublishBusyId] = useState<string | null>(null);

  const getPublicationBadge = (item: {
    publicationStatus?: string;
    isPublished?: boolean;
    verificationStatus?: string;
    unpublishedAt?: string;
  }) => {
    const st =
      item.publicationStatus ||
      (item.isPublished && item.verificationStatus === 'approved'
        ? 'published'
        : item.unpublishedAt
          ? 'unpublished'
          : item.verificationStatus === 'pending_verification'
            ? 'pending_publication'
            : !item.isPublished && item.verificationStatus === 'approved'
              ? 'unpublished'
              : 'saved');
    if (st === 'published') return { label: 'Published', className: 'text-emerald-300' };
    if (st === 'unpublished') return { label: 'Unpublished', className: 'text-slate-300' };
    if (st === 'pending_publication')
      return { label: 'Pending Publication', className: 'text-amber-300' };
    return { label: 'Saved (Draft)', className: 'text-amber-300' };
  };

  const loadServerEpisodesPage = useCallback(
    async (opts?: {
      page?: number;
      status?: 'all' | 'published' | 'draft' | 'saved' | 'pending' | 'unpublished';
      q?: string;
    }) => {
      const targetPage = opts?.page ?? epServerPage;
      const targetStatus = opts?.status ?? epFilterStatus;
      const targetQ = opts?.q ?? epFilterQuery;
      setEpServerLoading(true);
      try {
        const res = await fetchAdminEpisodesPage(
          {
            page: targetPage,
            limit: 50,
            status: targetStatus,
            q: targetQ.trim() || undefined,
          },
          effectiveToken
        );
        if (!res.ok || !res.data) {
          throw new Error(res.error || 'Failed to load indexed episodes.');
        }
        setEpServerResult({
          items: res.data.items,
          total: res.data.total,
          page: res.data.page,
          totalPages: res.data.totalPages,
          queryTimeMs: res.data.queryTimeMs,
        });
        setEpServerPage(res.data.page);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to load indexed episodes.');
      } finally {
        setEpServerLoading(false);
      }
    },
    [effectiveToken, epFilterQuery, epFilterStatus, epServerPage]
  );

  const [editingPromoId, setEditingPromoId] = useState<string | null>(null);
  const [promoCategory, setPromoCategory] = useState<PromoCategory>('upcoming_episode');
  const [promoContentId, setPromoContentId] = useState('');
  const [promoChannelName, setPromoChannelName] = useState('');
  const [promoEpNum, setPromoEpNum] = useState('');
  const [promoEpConfirmed, setPromoEpConfirmed] = useState(false);
  const [promoTitle, setPromoTitle] = useState('');
  const [promoDate, setPromoDate] = useState('');
  const [promoDateConfirmed, setPromoDateConfirmed] = useState(false);
  const [promoTeaserUrl, setPromoTeaserUrl] = useState('');
  const [promoSourceRef, setPromoSourceRef] = useState('');
  const [promoPublishNow, setPromoPublishNow] = useState(true);
  const [promoCategoryBusyId, setPromoCategoryBusyId] = useState<string | null>(null);
  const [promoPlaylistBusyId, setPromoPlaylistBusyId] = useState<string | null>(null);
  const [busyPromoRefreshIds, setBusyPromoRefreshIds] = useState<Record<string, boolean>>({});
  const [seedDefaultPromosBusy, setSeedDefaultPromosBusy] = useState(false);
  const [promoPlaylistRefreshAllBusy, setPromoPlaylistRefreshAllBusy] = useState<PromoCategory | null>(null);
  const [newDramaPromoPlaylistUrl, setNewDramaPromoPlaylistUrl] = useState('');
  const [newDramaPromoPlaylistChannel, setNewDramaPromoPlaylistChannel] = useState('');
  const [newDramaPromoPlaylistTitle, setNewDramaPromoPlaylistTitle] = useState('');
  const [newEpisodePromoPlaylistUrl, setNewEpisodePromoPlaylistUrl] = useState('');
  const [newEpisodePromoPlaylistChannel, setNewEpisodePromoPlaylistChannel] = useState('');
  const [newEpisodePromoPlaylistTitle, setNewEpisodePromoPlaylistTitle] = useState('');
  const [editingPromoPlaylist, setEditingPromoPlaylist] = useState<{
    id: string;
    category: PromoCategory;
    channelName: string;
    label: string;
    playlistUrl: string;
  } | null>(null);

  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);
  const [chName, setChName] = useState('');
  const [chLogoUrl, setChLogoUrl] = useState('');
  const [chCategory, setChCategory] = useState('Entertainment');
  const [chIsLive, setChIsLive] = useState(true);
  const [chStreamKind, setChStreamKind] = useState<MediaSourceConfig['kind']>('hls');
  const [chStreamCfId, setChStreamCfId] = useState('');
  const [chStreamUrl, setChStreamUrl] = useState('');
  const [chSourceRef, setChSourceRef] = useState('');
  const [chValidation, setChValidation] = useState<SourceValidationState | null>(null);

  const [cfVideos, setCfVideos] = useState<CloudflareVideoAsset[]>([]);
  const [cfLibraryLoading, setCfLibraryLoading] = useState(false);
  const [cfLibraryError, setCfLibraryError] = useState<string | null>(null);
  const [cfPickerTarget, setCfPickerTarget] = useState<'content' | 'episode' | 'channel' | null>(null);
  const [confirmCfDeleteUid, setConfirmCfDeleteUid] = useState<string | null>(null);
  const [deletingCfUid, setDeletingCfUid] = useState<string | null>(null);

  const contentSourceSectionRef = useRef<HTMLDivElement | null>(null);
  const epSourceSectionRef = useRef<HTMLDivElement | null>(null);

  // 5-Mode Upload Center & Background Queue state
  const [activeUploadMode, setActiveUploadMode] = useState<UploadJobMode>('single_episode');
  const [uploadJobs, setUploadJobs] = useState<UploadJobItem[]>([]);
  const [uploadSummary, setUploadSummary] = useState({
    total: 0,
    active: 0,
    completed: 0,
    failed: 0,
  });
  const [uploadJobsLoading, setUploadJobsLoading] = useState(false);
  const prevActiveJobsRef = useRef(0);

  // Single Episode Uploader state
  const [singleEpDramaMode, setSingleEpDramaMode] = useState<'existing' | 'new'>('existing');
  const [singleEpContentId, setSingleEpContentId] = useState('');
  const [singleEpNewDramaTitle, setSingleEpNewDramaTitle] = useState('');
  const [singleEpNewDramaChannel, setSingleEpNewDramaChannel] = useState('');
  const [singleEpSeason, setSingleEpSeason] = useState('1');
  const [singleEpNumber, setSingleEpNumber] = useState('1');
  const [singleEpTitle, setSingleEpTitle] = useState('');
  const [singleEpThumbnailUrl, setSingleEpThumbnailUrl] = useState('');
  const [singleEpSourceKind, setSingleEpSourceKind] = useState<'file' | 'url'>('file');
  const [singleEpFile, setSingleEpFile] = useState<File | null>(null);
  const [singleEpUrl, setSingleEpUrl] = useState('');
  const [singleEpTransferCf, setSingleEpTransferCf] = useState(true);
  const [singleEpApproveNow, setSingleEpApproveNow] = useState(true);
  const [singleEpBusy, setSingleEpBusy] = useState(false);
  const [singleEpProgress, setSingleEpProgress] = useState<number | null>(null);
  const [singleEpStatusText, setSingleEpStatusText] = useState<string | null>(null);

  // Upload Video File state
  const [selectedVideoFile, setSelectedVideoFile] = useState<File | null>(null);
  const [cfUploadProgress, setCfUploadProgress] = useState<number | null>(null);
  const [cfUploadStatusText, setCfUploadStatusText] = useState<string | null>(null);
  const [cfUploadedAsset, setCfUploadedAsset] = useState<CloudflareVideoAsset | null>(null);
  const [cfUploadBusy, setCfUploadBusy] = useState(false);
  const cfPollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [fileAttachMode, setFileAttachMode] = useState<'library_only' | 'new_episode'>('library_only');
  const [fileAttachDramaId, setFileAttachDramaId] = useState('');
  const [fileAttachSeason, setFileAttachSeason] = useState('1');
  const [fileAttachEpNumber, setFileAttachEpNumber] = useState('1');
  const [fileAttachEpTitle, setFileAttachEpTitle] = useState('');
  const [fileAttachApproveNow, setFileAttachApproveNow] = useState(true);

  // Add Video by URL state
  const [cfImportUrl, setCfImportUrl] = useState('');
  const [cfVideoName, setCfVideoName] = useState('');
  const [urlCopyAttachMode, setUrlCopyAttachMode] = useState<'library_only' | 'existing_drama'>(
    'library_only'
  );
  const [urlCopyDramaId, setUrlCopyDramaId] = useState('');
  const [urlCopySeason, setUrlCopySeason] = useState('1');
  const [urlCopyEpNumber, setUrlCopyEpNumber] = useState('1');
  const [urlCopyApproveNow, setUrlCopyApproveNow] = useState(true);
  const [urlCopyBusy, setUrlCopyBusy] = useState(false);

  // Full Playlist Importer state
  const [playlistUrlInput, setPlaylistUrlInput] = useState('');
  const [playlistBusy, setPlaylistBusy] = useState(false);
  const [playlistFetchJobId, setPlaylistFetchJobId] = useState<string | null>(null);
  const [playlistFetchProgress, setPlaylistFetchProgress] = useState<{
    status: 'fetching' | 'completed' | 'partial_error' | 'failed';
    pagesFetched: number;
    retrievedCount: number;
    totalResultsReported?: number;
    remainingCount?: number;
    failedPages: FailedPlaylistPageUI[];
  } | null>(null);
  const [playlistMeta, setPlaylistMeta] = useState<{
    playlistTitle: string;
    channelTitle: string;
    playlistCategory?: 'drama' | 'movie' | 'ost' | 'promo';
    usedApi: string;
    canonicalFeedUrl: string;
    pagesFetched?: number;
    totalResultsReported?: number;
    remainingCount?: number;
    truncated?: boolean;
    providerLimitation?: string;
    notice?: string;
    format?: string;
  } | null>(null);
  const [playlistItems, setPlaylistItems] = useState<DiscoveredPlaylistItemUI[]>([]);
  const [playlistImportKind, setPlaylistImportKind] = useState<'drama' | 'movie' | 'ost'>('drama');
  const [channelDirectory, setChannelDirectory] = useState<{
    channelTitle: string;
    dramaPlaylists: DiscoveredChannelPlaylistUI[];
    moviePlaylists: DiscoveredChannelPlaylistUI[];
    ostPlaylists: DiscoveredChannelPlaylistUI[];
    promoPlaylists: DiscoveredChannelPlaylistUI[];
    excludedCount: number;
  } | null>(null);
  const [playlistTargetMode, setPlaylistTargetMode] = useState<'existing' | 'new'>('existing');
  const [playlistTargetDramaId, setPlaylistTargetDramaId] = useState('');
  const [playlistNewDramaTitle, setPlaylistNewDramaTitle] = useState('');
  const [playlistApproveNow, setPlaylistApproveNow] = useState(true);
  const [playlistTransferCf, setPlaylistTransferCf] = useState(true);
  const [playlistImportBusy, setPlaylistImportBusy] = useState(false);
  const [playlistImportProgress, setPlaylistImportProgress] = useState<{
    total: number;
    processed: number;
    imported: number;
    duplicates: number;
    failed: number;
    remaining: number;
  } | null>(null);
  const playlistPollCancelledRef = useRef(false);

  // Smart link & Bulk JSON & Channel Feed
  const [smartLinkUrl, setSmartLinkUrl] = useState('');
  const [smartLinkTitle, setSmartLinkTitle] = useState('');
  const [smartLinkResult, setSmartLinkResult] = useState<Record<string, unknown> | null>(null);
  const [bulkJsonText, setBulkJsonText] = useState('');
  const [bulkTransferCf, setBulkTransferCf] = useState(false);
  const [bulkApproveNow, setBulkApproveNow] = useState(true);
  const [analyticsUserSearch, setAnalyticsUserSearch] = useState('');
  const [analyticsUserPage, setAnalyticsUserPage] = useState(1);
  const [loadingFsUsers, setLoadingFsUsers] = useState(false);
  const [firestoreUsersCache, setFirestoreUsersCache] = useState<AdminUserSummary[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkImportStats, setBulkImportStats] = useState<{
    importedContentCount: number;
    importedEpisodeCount: number;
    queuedJobsCount: number;
    skippedDuplicates: number;
    skippedInvalid: number;
    heldPendingForMissingSource: number;
  } | null>(null);
  const [feedUrl, setFeedUrl] = useState('');

  const screenRef = useRef(screen);
  screenRef.current = screen;

  const checkAdminStatus = useCallback(async () => {
    if (!adminEmail) {
      setAuthChecking(true);
    }
    setAuthError(null);
    try {
      const resp = await apiFetch('/api/admin/status', { token: effectiveToken });
      const parsed = await safeParseJson<{
        authenticated?: boolean;
        adminEmail?: string | null;
        requiresFirstRunClaim?: boolean;
        isSignedInNonOwner?: boolean;
        signedInEmail?: string | null;
        hasCustomPasscode?: boolean;
        passcodeUpdatedAt?: string | null;
      }>(resp);
      if (!parsed.ok || !parsed.data) {
        setAuthError(parsed.error || 'Unable to verify Owner status.');
        setAdminEmail(null);
        return;
      }
      const st = parsed.data;
      setRequiresFirstRunClaim(Boolean(st.requiresFirstRunClaim));
      setIsSignedInNonOwner(Boolean(st.isSignedInNonOwner));
      setSignedInEmail(st.signedInEmail || user?.email || null);
      if (typeof st.hasCustomPasscode === 'boolean') {
        setHasCustomPasscode(st.hasCustomPasscode);
      }
      if (st.passcodeUpdatedAt !== undefined) {
        setPasscodeUpdatedAt(st.passcodeUpdatedAt || null);
      }
      if (st.authenticated) {
        setAdminEmail(st.adminEmail || 'livinglegend9800@gmail.com');
        if (screenRef.current === 'admin_login') {
          onNavigate('admin_dashboard');
        }
      } else {
        setAdminEmail(null);
      }
    } catch {
      setAuthError('Unable to reach server admin status endpoint.');
    } finally {
      setAuthChecking(false);
    }
  }, [adminEmail, effectiveToken, onNavigate, user?.email]);

  useEffect(() => {
    if (!authBooting) {
      checkAdminStatus();
    }
  }, [checkAdminStatus, authBooting]);

  useEffect(() => {
    if (adminEmail && screen === 'admin_login') {
      onNavigate('admin_dashboard');
    }
  }, [adminEmail, screen, onNavigate]);

  useEffect(() => {
    return () => {
      if (cfPollTimerRef.current) clearTimeout(cfPollTimerRef.current);
      completeSyncPollRef.current += 1;
    };
  }, []);

  const loadFirestoreUsersForAnalytics = useCallback(async () => {
    if (!adminEmail || !isFirebaseConfigured) return [];
    setLoadingFsUsers(true);
    try {
      const rows = await fetchAllUsersForOwnerFromFirestore();
      setFirestoreUsersCache(rows);
      if (rows.length > 0 && effectiveToken) {
        await apiFetch('/api/admin/analytics/users/sync-directory', {
          method: 'POST',
          token: effectiveToken,
          body: JSON.stringify({ users: rows }),
        }).catch(() => {});
      }
      return rows;
    } catch {
      return [];
    } finally {
      setLoadingFsUsers(false);
    }
  }, [adminEmail, effectiveToken]);

  const adminCatalogLoadedForRef = useRef<string | null>(null);
  const apkStatusLoadedRef = useRef(false);
  const syncJobsLoadedRef = useRef(false);

  const loadAdminCatalog = useCallback(async (opts?: { forceFull?: boolean }) => {
    if (!adminEmail) return;
    setLoadingCatalog(true);
    try {
      const url = opts?.forceFull ? '/api/admin/catalog' : '/api/admin/catalog?summary=1';
      const resp = await apiFetch(url, { token: effectiveToken });
      if (resp.ok) {
        const json = (await resp.json()) as AdminCatalogState;
        setData(json);
        adminCatalogLoadedForRef.current = adminEmail;
        if (json.appSettings) {
          setApkDownloadUrl(json.appSettings.apkDownloadUrl || '');
          setApkVersion(json.appSettings.apkVersion || 'V 1.1');
          setApkReleaseNotes(json.appSettings.apkReleaseNotes || '');
          setAllowGuestLivePlayback(json.appSettings.allowGuestLivePlayback !== false);
        }
        const firstDrama = json.content.find((c) => c.type === 'drama') || json.content[0];
        if (firstDrama) {
          setEpContentId((prev) => prev || firstDrama.id);
          setPromoContentId((prev) => prev || firstDrama.id);
          setPlaylistTargetDramaId((prev) => prev || firstDrama.id);
          setSingleEpContentId((prev) => prev || firstDrama.id);
          setFileAttachDramaId((prev) => prev || firstDrama.id);
          setUrlCopyDramaId((prev) => prev || firstDrama.id);
        }
      } else {
        setErrorMsg('Could not load administrator catalog. You can still manage LIVE or retry.');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Network error while loading administrator catalog.'
      );
    } finally {
      setLoadingCatalog(false);
    }
    // Fetch Firestore user list asynchronously in background so it never blocks Owner Panel rendering
    if (isFirebaseConfigured) {
      fetchAllUsersForOwnerFromFirestore()
        .then((fsUsers) => {
          if (Array.isArray(fsUsers) && fsUsers.length > 0) {
            setFirestoreUsersCache(fsUsers);
          }
        })
        .catch(() => {});
    }
  }, [adminEmail, effectiveToken]);

  const loadApkStatus = useCallback(async () => {
    if (!adminEmail) return;
    try {
      const resp = await apiFetch('/api/admin/apk/status', { token: effectiveToken });
      if (resp.ok) {
        setApkStatus((await resp.json()) as AdminApkStatusUI);
      }
    } catch {
      // ignore network error
    }
  }, [adminEmail, effectiveToken]);

  const pollCompleteAutoSyncJob = useCallback(
    async (jobId: string) => {
      const pollSession = ++completeSyncPollRef.current;
      setCompleteSyncBusy(true);
      let consecutiveFailures = 0;

      try {
        while (completeSyncPollRef.current === pollSession) {
          const delayMs =
            consecutiveFailures > 0
              ? Math.min(30_000, 3_500 * Math.pow(2, consecutiveFailures))
              : 3_500;
          await new Promise((r) => setTimeout(r, delayMs));
          if (completeSyncPollRef.current !== pollSession) return;
          if (
            (typeof document !== 'undefined' && document.visibilityState === 'hidden') ||
            isApiRateLimited()
          ) {
            continue;
          }
          try {
            const pollResp = await apiFetch(`/api/admin/auto-sync/complete/${jobId}`, {
              token: effectiveToken,
              skipCache: true,
            });
            if (pollResp.status === 429) {
              consecutiveFailures = Math.min(4, consecutiveFailures + 1);
              continue;
            }
            if (!pollResp.ok) {
              consecutiveFailures += 1;
              if (consecutiveFailures >= 6) {
                setErrorMsg('Lost connection while monitoring Auto-Sync job.');
                break;
              }
              continue;
            }
            consecutiveFailures = 0;
            const pollJson = await pollResp.json();
            if (!pollJson.job) break;
            const job = pollJson.job as CompleteAutoSyncJobUI;
            setCompleteSyncJob(job);
            if (job.status === 'paused') {
              showNotice('Complete Auto-Sync paused. Progress checkpoint saved on server.');
              await loadAdminCatalog();
              onCatalogUpdated();
              break;
            }
            if (job.status !== 'running') {
              await loadAdminCatalog();
              onCatalogUpdated();
              showNotice(
                `Complete Auto-Sync finished: +${job.dramasCreated} dramas, +${job.moviesCreated || 0} movies, +${job.ostsCreated || 0} OSTs, +${job.promosCreated || 0} promos, +${job.newEpisodesAdded} episodes.`
              );
              break;
            }
          } catch {
            consecutiveFailures += 1;
            if (consecutiveFailures >= 6) {
              setErrorMsg('Network error polling Auto-Sync progress. Refresh or click Resume.');
              break;
            }
          }
        }
      } finally {
        if (completeSyncPollRef.current === pollSession) {
          setCompleteSyncBusy(false);
        }
      }
    },
    [effectiveToken, loadAdminCatalog, onCatalogUpdated]
  );

  const loadCompleteAutoSyncJobs = useCallback(async () => {
    if (!adminEmail) return;
    try {
      const resp = await apiFetch('/api/admin/auto-sync/jobs', { token: effectiveToken });
      if (!resp.ok) return;
      const json = await resp.json();
      const jobs: CompleteAutoSyncJobUI[] = Array.isArray(json.jobs) ? json.jobs : [];
      if (jobs.length > 0) {
        setCompleteSyncJob((curr) => curr || jobs[0]);
        if (jobs[0].status === 'running') {
          pollCompleteAutoSyncJob(jobs[0].jobId);
        }
      }
    } catch {
      // ignore transient error loading saved jobs
    }
  }, [adminEmail, effectiveToken, pollCompleteAutoSyncJob]);

  useEffect(() => {
    if (!adminEmail) {
      adminCatalogLoadedForRef.current = null;
      apkStatusLoadedRef.current = false;
      syncJobsLoadedRef.current = false;
      return;
    }
    if (adminCatalogLoadedForRef.current !== adminEmail) {
      loadAdminCatalog();
    }
    if (screen === 'admin_dashboard' && !apkStatusLoadedRef.current) {
      apkStatusLoadedRef.current = true;
      loadApkStatus();
    }
    if ((screen === 'admin_content' || screen === 'admin_dashboard') && !syncJobsLoadedRef.current) {
      syncJobsLoadedRef.current = true;
      loadCompleteAutoSyncJobs();
    }
  }, [adminEmail, screen, loadAdminCatalog, loadApkStatus, loadCompleteAutoSyncJobs]);

  const loadCloudflareLibrary = useCallback(async () => {
    if (!adminEmail) return;
    setCfLibraryLoading(true);
    setCfLibraryError(null);
    try {
      const resp = await apiFetch('/api/admin/cloudflare/videos', { token: effectiveToken });
      const json = await resp.json();
      if (!json.configured) {
        setCfLibraryError(json.error || 'Cloudflare Stream API credentials are not configured.');
        setCfVideos([]);
      } else if (json.error) {
        setCfLibraryError(json.error);
        setCfVideos(json.videos || []);
      } else {
        setCfVideos(json.videos || []);
      }
    } catch {
      setCfLibraryError('Failed to query Cloudflare Stream asset library.');
    } finally {
      setCfLibraryLoading(false);
    }
  }, [adminEmail, effectiveToken]);

  const loadUploadJobs = useCallback(
    async (silent = false) => {
      if (!adminEmail) return;
      if (!silent) setUploadJobsLoading(true);
      try {
        const resp = await apiFetch('/api/admin/upload-jobs', { token: effectiveToken });
        if (resp.ok) {
          const json = await resp.json();
          const nextSummary = json.summary || { total: 0, active: 0, completed: 0, failed: 0 };
          setUploadJobs(json.jobs || []);
          setUploadSummary(nextSummary);
          if (prevActiveJobsRef.current > 0 && nextSummary.active === 0) {
            loadAdminCatalog();
            onCatalogUpdated();
            if (data?.integrations.cloudflareConfigured) {
              loadCloudflareLibrary();
            }
          }
          prevActiveJobsRef.current = nextSummary.active;
        }
      } finally {
        if (!silent) setUploadJobsLoading(false);
      }
    },
    [
      adminEmail,
      data?.integrations.cloudflareConfigured,
      effectiveToken,
      loadAdminCatalog,
      loadCloudflareLibrary,
      onCatalogUpdated,
    ]
  );

  useEffect(() => {
    if (adminEmail && screen === 'admin_upload_import') {
      loadUploadJobs();
      if (data?.integrations.cloudflareConfigured) {
        loadCloudflareLibrary();
      }
    }
  }, [
    adminEmail,
    screen,
    data?.integrations.cloudflareConfigured,
    loadCloudflareLibrary,
    loadUploadJobs,
  ]);

  useEffect(() => {
    if (!adminEmail) return;
    if (screen !== 'admin_upload_import' && uploadSummary.active === 0) return;
    const shouldPoll = uploadSummary.active > 0 || screen === 'admin_upload_import';
    if (!shouldPoll) return;
    const interval = setInterval(() => {
      if (
        uploadSummary.active > 0 &&
        document.visibilityState === 'visible' &&
        !isApiRateLimited()
      ) {
        loadUploadJobs(true);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [adminEmail, screen, uploadSummary.active, loadUploadJobs]);

  const showNotice = (msg: string) => {
    setErrorMsg(null);
    setBannerMsg(msg);
    setTimeout(() => setBannerMsg(null), 6000);
  };

  const validateSourceNow = async (
    payload: { kind: string; url: string; cloudflareVideoId?: string },
    setter: React.Dispatch<React.SetStateAction<SourceValidationState | null>>
  ) => {
    setter({ checking: true });
    try {
      const resp = await apiFetch('/api/admin/sources/validate', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify(payload),
      });
      const json = await resp.json();
      setter({ checking: false, ...json });
    } catch {
      setter({
        checking: false,
        playable: false,
        statusLabel: 'Check Failed',
        details: 'Network error validating playback source.',
      });
    }
  };

  const openLivePreview = async (target: PreviewTargetState) => {
    setPreviewTarget(target);
    setPreviewValidation({ checking: true });
    try {
      const resp = await apiFetch('/api/admin/sources/validate', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify(target.playerTarget.source),
      });
      const json = await resp.json();
      setPreviewValidation({ checking: false, ...json });
    } catch {
      setPreviewValidation({ checking: false, playable: false, statusLabel: 'Check Error' });
    }
  };

  const handleAttachCloudflareAsset = (
    asset: CloudflareVideoAsset,
    target: 'content' | 'episode' | 'channel'
  ) => {
    if (target === 'content') {
      setVideoKind('cloudflare_stream');
      setVideoCfId(asset.uid);
      setVideoUrl(asset.hlsUrl);
      if (!posterUrl && asset.thumbnail) setPosterUrl(asset.thumbnail);
      if (!backdropUrl && asset.thumbnail) setBackdropUrl(asset.thumbnail);
      if (!durationMinutes && asset.durationSeconds > 0) {
        setDurationMinutes(String(Math.max(1, Math.round(asset.durationSeconds / 60))));
      }
      setContentValidation({
        checking: false,
        playable: asset.readyToStream,
        statusLabel: asset.readyToStream ? 'Configured & Playable' : `Processing (${asset.statusState})`,
        resolvedUrl: asset.hlsUrl,
        cloudflareVideoId: asset.uid,
        details: `Attached Cloudflare Stream asset "${asset.name}".`,
      });
    } else if (target === 'episode') {
      setEpVideoKind('cloudflare_stream');
      setEpVideoCfId(asset.uid);
      setEpVideoUrl(asset.hlsUrl);
      if (!epThumbUrl && asset.thumbnail) setEpThumbUrl(asset.thumbnail);
      if (asset.durationSeconds > 0) {
        setEpDuration(String(Math.max(1, Math.round(asset.durationSeconds / 60))));
      }
      setEpValidation({
        checking: false,
        playable: asset.readyToStream,
        statusLabel: asset.readyToStream ? 'Configured & Playable' : `Processing (${asset.statusState})`,
        resolvedUrl: asset.hlsUrl,
        cloudflareVideoId: asset.uid,
        details: `Attached Cloudflare Stream asset "${asset.name}".`,
      });
    } else if (target === 'channel') {
      setChStreamKind('cloudflare_stream');
      setChStreamCfId(asset.uid);
      setChStreamUrl(asset.hlsUrl);
      setChValidation({
        checking: false,
        playable: asset.readyToStream,
        statusLabel: asset.readyToStream ? 'Configured & Playable' : `Processing (${asset.statusState})`,
        resolvedUrl: asset.hlsUrl,
        cloudflareVideoId: asset.uid,
        details: `Attached Cloudflare Stream asset "${asset.name}".`,
      });
    }
    setCfPickerTarget(null);
    showNotice(`Attached Cloudflare video "${asset.name}" (${asset.uid}).`);
  };

  const handleDirectFileUpload = async () => {
    if (!selectedVideoFile) {
      setErrorMsg('Choose a video file from your device first.');
      return;
    }
    setErrorMsg(null);
    setCfUploadBusy(true);
    setCfUploadProgress(0);
    setCfUploadStatusText('Requesting signed Cloudflare direct upload slot...');
    setCfUploadedAsset(null);

    try {
      const slotResp = await apiFetch('/api/admin/cloudflare/direct-upload', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          name: cfVideoName.trim() || selectedVideoFile.name,
          maxDurationSeconds: 14400,
        }),
      });
      const slotJson = await slotResp.json();
      if (!slotResp.ok || !slotJson.uploadURL) {
        setCfUploadBusy(false);
        setCfUploadProgress(null);
        setErrorMsg(slotJson.error || 'Failed to obtain Cloudflare direct upload URL.');
        return;
      }

      const uid: string = slotJson.uid;
      setCfUploadStatusText(`Uploading ${selectedVideoFile.name} to Cloudflare Stream...`);

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', slotJson.uploadURL, true);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            const pct = Math.min(99, Math.round((ev.loaded / ev.total) * 100));
            setCfUploadProgress(pct);
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            setCfUploadProgress(100);
            resolve();
          } else {
            reject(new Error(`Cloudflare upload failed with HTTP ${xhr.status}.`));
          }
        };
        xhr.onerror = () => reject(new Error('Network error during direct file upload to Cloudflare.'));
        const formData = new FormData();
        formData.append('file', selectedVideoFile);
        xhr.send(formData);
      });

      setCfUploadStatusText(`Upload complete (UID: ${uid}). Waiting for adaptive HLS encoding...`);

      const pollVideoStatus = async (attempt: number) => {
        try {
          const stResp = await apiFetch(`/api/admin/cloudflare/video/${uid}`, {
            token: effectiveToken,
          });
          const stJson = await stResp.json();
          if (stJson.readyToStream) {
            const normalized: CloudflareVideoAsset = {
              uid: stJson.uid,
              name: stJson.name || cfVideoName || selectedVideoFile.name,
              readyToStream: true,
              statusState: stJson.statusState || 'ready',
              requireSignedURLs: Boolean(stJson.requireSignedURLs),
              hlsUrl: stJson.hlsUrl,
              thumbnail: stJson.thumbnail,
              durationSeconds: Number(stJson.durationSeconds || 0),
              created: new Date().toISOString(),
            };
            setCfUploadedAsset(normalized);
            setCfUploadStatusText('Cloudflare Stream adaptive HLS encoding complete and ready to play.');
            setCfUploadBusy(false);

            if (fileAttachMode === 'new_episode' && fileAttachDramaId) {
              await apiFetch('/api/admin/upload-jobs/batch', {
                method: 'POST',
                token: effectiveToken,
                body: JSON.stringify({
                  mode: 'file_upload',
                  dramaMode: 'existing',
                  contentId: fileAttachDramaId,
                  approveImmediately: fileAttachApproveNow,
                  items: [
                    {
                      title:
                        fileAttachEpTitle.trim() ||
                        cfVideoName.trim() ||
                        selectedVideoFile.name.replace(/\.[^.]+$/, ''),
                      seasonNumber: Number(fileAttachSeason || 1),
                      episodeNumber: Number(fileAttachEpNumber || 1),
                      cloudflareVideoId: normalized.uid,
                      sourceUrl: normalized.hlsUrl,
                      thumbnailUrl: normalized.thumbnail,
                      readyToStream: true,
                      sourceReference: `Cloudflare Stream UID: ${normalized.uid}`,
                    },
                  ],
                }),
              });
              showNotice(`Uploaded and attached "${normalized.name}" as episode!`);
              await loadUploadJobs(true);
              await loadAdminCatalog();
              onCatalogUpdated();
            }

            loadCloudflareLibrary();
            return;
          }
          if (stJson.statusState === 'error') {
            setCfUploadBusy(false);
            setErrorMsg(stJson.error || 'Cloudflare encoding reported an error.');
            return;
          }
          setCfUploadStatusText(
            `Encoding video on Cloudflare (${stJson.statusState || 'processing'})...`
          );
        } catch {
          // keep polling briefly
        }
        if (attempt < 20) {
          cfPollTimerRef.current = setTimeout(() => pollVideoStatus(attempt + 1), 3000);
        } else {
          if (fileAttachMode === 'new_episode' && fileAttachDramaId) {
            await apiFetch('/api/admin/upload-jobs/batch', {
              method: 'POST',
              token: effectiveToken,
              body: JSON.stringify({
                mode: 'file_upload',
                dramaMode: 'existing',
                contentId: fileAttachDramaId,
                approveImmediately: fileAttachApproveNow,
                items: [
                  {
                    title:
                      fileAttachEpTitle.trim() ||
                      cfVideoName.trim() ||
                      selectedVideoFile.name.replace(/\.[^.]+$/, ''),
                    seasonNumber: Number(fileAttachSeason || 1),
                    episodeNumber: Number(fileAttachEpNumber || 1),
                    cloudflareVideoId: uid,
                    readyToStream: false,
                    sourceReference: `Cloudflare Stream UID: ${uid}`,
                  },
                ],
              }),
            });
            await loadUploadJobs(true);
          }
          setCfUploadStatusText(
            `Uploaded (UID: ${uid}). Encoding continues in Upload Queue — refresh shortly.`
          );
          setCfUploadBusy(false);
          loadCloudflareLibrary();
        }
      };

      cfPollTimerRef.current = setTimeout(() => pollVideoStatus(0), 2500);
    } catch (err) {
      setCfUploadBusy(false);
      setCfUploadProgress(null);
      setErrorMsg(err instanceof Error ? err.message : 'Direct upload to Cloudflare failed.');
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setErrorMsg(null);
    const resp = await apiFetch(`/api/admin/upload-jobs/${jobId}/retry`, {
      method: 'POST',
      token: effectiveToken,
    });
    const json = await resp.json();
    if (!resp.ok) {
      setErrorMsg(json.error || 'Unable to retry job.');
      return;
    }
    showNotice('Re-queued upload job.');
    await loadUploadJobs(true);
  };

  const handleClearFinishedJobs = async () => {
    const resp = await apiFetch('/api/admin/upload-jobs/clear-finished', {
      method: 'DELETE',
      token: effectiveToken,
    });
    if (resp.ok) {
      showNotice('Cleared completed upload jobs.');
      await loadUploadJobs(true);
    }
  };

  const handleDeleteCfVideo = async (uid: string) => {
    setDeletingCfUid(uid);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/cloudflare/video/${encodeURIComponent(uid)}`, {
        method: 'DELETE',
        token: effectiveToken,
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) {
        setErrorMsg(json.error || 'Failed to delete Cloudflare video.');
        return;
      }
      setConfirmCfDeleteUid(null);
      showNotice(`Deleted Cloudflare asset (${uid}).`);
      await loadCloudflareLibrary();
    } catch {
      setErrorMsg('Network error deleting Cloudflare video.');
    } finally {
      setDeletingCfUid(null);
    }
  };

  const handleSingleEpisodeUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (singleEpDramaMode === 'existing' && !singleEpContentId) {
      setErrorMsg('Please select a target drama.');
      return;
    }
    if (singleEpDramaMode === 'new' && !singleEpNewDramaTitle.trim()) {
      setErrorMsg('Please enter a new drama title.');
      return;
    }
    if (!singleEpTitle.trim()) {
      setErrorMsg('Please enter the episode title.');
      return;
    }

    setSingleEpBusy(true);
    setSingleEpProgress(null);
    setSingleEpStatusText(null);

    try {
      if (singleEpSourceKind === 'file') {
        if (!singleEpFile) {
          setErrorMsg('Please select a video file to upload.');
          setSingleEpBusy(false);
          return;
        }
        setSingleEpProgress(0);
        setSingleEpStatusText('Requesting signed Cloudflare upload slot...');
        const slotResp = await apiFetch('/api/admin/cloudflare/direct-upload', {
          method: 'POST',
          token: effectiveToken,
          body: JSON.stringify({
            name: singleEpTitle.trim() || singleEpFile.name,
            maxDurationSeconds: 14400,
          }),
        });
        const slotJson = await slotResp.json();
        if (!slotResp.ok || !slotJson.uploadURL) {
          setErrorMsg(slotJson.error || 'Failed to allocate Cloudflare direct upload URL.');
          setSingleEpBusy(false);
          setSingleEpProgress(null);
          return;
        }
        const uid: string = slotJson.uid;
        setSingleEpStatusText(`Uploading ${singleEpFile.name} (${(singleEpFile.size / (1024 * 1024)).toFixed(1)} MB)...`);

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', slotJson.uploadURL, true);
          xhr.upload.onprogress = (ev) => {
            if (ev.lengthComputable) {
              setSingleEpProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              setSingleEpProgress(100);
              resolve();
            } else {
              reject(new Error(`Upload failed with HTTP ${xhr.status}.`));
            }
          };
          xhr.onerror = () => reject(new Error('Network error uploading video file.'));
          const fd = new FormData();
          fd.append('file', singleEpFile);
          xhr.send(fd);
        });

        setSingleEpStatusText('Registering episode & starting Cloudflare encoding tracker...');
        const batchResp = await apiFetch('/api/admin/upload-jobs/batch', {
          method: 'POST',
          token: effectiveToken,
          body: JSON.stringify({
            mode: 'single_episode',
            dramaMode: singleEpDramaMode,
            contentId: singleEpDramaMode === 'existing' ? singleEpContentId : undefined,
            newDramaTitle: singleEpDramaMode === 'new' ? singleEpNewDramaTitle.trim() : undefined,
            newDramaChannel: singleEpDramaMode === 'new' ? singleEpNewDramaChannel.trim() : undefined,
            newDramaPosterUrl: singleEpThumbnailUrl.trim() || undefined,
            approveImmediately: singleEpApproveNow,
            items: [
              {
                title: singleEpTitle.trim(),
                seasonNumber: Number(singleEpSeason || 1),
                episodeNumber: Number(singleEpNumber || 1),
                cloudflareVideoId: uid,
                thumbnailUrl: singleEpThumbnailUrl.trim(),
                readyToStream: false,
                sourceReference: `Cloudflare Stream UID: ${uid}`,
              },
            ],
          }),
        });
        const batchJson = await batchResp.json();
        if (!batchResp.ok) {
          setErrorMsg(batchJson.error || 'Failed to register uploaded episode.');
          return;
        }
        showNotice(
          `Uploaded episode "${singleEpTitle.trim()}" into "${batchJson.dramaTitle}" — encoding tracked below.`
        );
        setSingleEpTitle('');
        setSingleEpFile(null);
        setSingleEpNumber((n) => String(Math.max(1, Number(n || 1) + 1)));
        if (batchJson.contentId && singleEpDramaMode === 'new') {
          setSingleEpDramaMode('existing');
          setSingleEpContentId(batchJson.contentId);
        }
        await loadUploadJobs(true);
        await loadAdminCatalog();
        onCatalogUpdated();
      } else {
        if (!singleEpUrl.trim()) {
          setErrorMsg('Please paste a valid MP4, HLS (.m3u8), Cloudflare, or YouTube URL.');
          setSingleEpBusy(false);
          return;
        }
        const batchResp = await apiFetch('/api/admin/upload-jobs/batch', {
          method: 'POST',
          token: effectiveToken,
          body: JSON.stringify({
            mode: 'single_episode',
            dramaMode: singleEpDramaMode,
            contentId: singleEpDramaMode === 'existing' ? singleEpContentId : undefined,
            newDramaTitle: singleEpDramaMode === 'new' ? singleEpNewDramaTitle.trim() : undefined,
            newDramaChannel: singleEpDramaMode === 'new' ? singleEpNewDramaChannel.trim() : undefined,
            newDramaPosterUrl: singleEpThumbnailUrl.trim() || undefined,
            transferToCloudflare: singleEpTransferCf,
            approveImmediately: singleEpApproveNow,
            items: [
              {
                title: singleEpTitle.trim(),
                seasonNumber: Number(singleEpSeason || 1),
                episodeNumber: Number(singleEpNumber || 1),
                sourceUrl: singleEpUrl.trim(),
                thumbnailUrl: singleEpThumbnailUrl.trim(),
                sourceReference: singleEpUrl.trim(),
              },
            ],
          }),
        });
        const batchJson = await batchResp.json();
        if (!batchResp.ok) {
          setErrorMsg(batchJson.error || 'Failed to queue episode upload.');
          return;
        }
        showNotice(
          `Queued episode "${singleEpTitle.trim()}" for "${batchJson.dramaTitle}". Check progress below.`
        );
        setSingleEpTitle('');
        setSingleEpUrl('');
        setSingleEpNumber((n) => String(Math.max(1, Number(n || 1) + 1)));
        if (batchJson.contentId && singleEpDramaMode === 'new') {
          setSingleEpDramaMode('existing');
          setSingleEpContentId(batchJson.contentId);
        }
        await loadUploadJobs(true);
        await loadAdminCatalog();
        onCatalogUpdated();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Single episode upload failed.');
    } finally {
      setSingleEpBusy(false);
    }
  };

  const handleUrlCopyEnqueue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfImportUrl.trim()) {
      setErrorMsg('Enter a valid direct MP4/HLS video URL.');
      return;
    }
    setUrlCopyBusy(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/admin/upload-jobs/batch', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          mode: 'url_copy',
          dramaMode: urlCopyAttachMode === 'existing_drama' ? 'existing' : 'none',
          contentId: urlCopyAttachMode === 'existing_drama' ? urlCopyDramaId : undefined,
          transferToCloudflare: true,
          approveImmediately: urlCopyApproveNow,
          items: [
            {
              title: cfVideoName.trim() || `Video Import (${new Date().toLocaleTimeString()})`,
              sourceUrl: cfImportUrl.trim(),
              seasonNumber: Number(urlCopySeason || 1),
              episodeNumber: Number(urlCopyEpNumber || 1),
              sourceReference: cfImportUrl.trim(),
            },
          ],
        }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        setErrorMsg(json.error || 'Failed to queue URL upload.');
        return;
      }
      showNotice('Added video URL to Cloudflare background upload queue.');
      setCfImportUrl('');
      setCfVideoName('');
      await loadUploadJobs(true);
      await loadAdminCatalog();
      onCatalogUpdated();
    } catch {
      setErrorMsg('Network error queuing video URL upload.');
    } finally {
      setUrlCopyBusy(false);
    }
  };

  const handleClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const endpoint = requiresFirstRunClaim ? '/api/admin/claim' : '/api/admin/login';
      const resp = await apiFetch(endpoint, {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({ password: passwordInput }),
      });
      const parsed = await safeParseJson<{ token?: string; adminEmail?: string; error?: string }>(resp);
      if (!parsed.ok || !parsed.data) {
        setAuthError(parsed.error || 'Authentication failed.');
        return;
      }
      setAdminToken(parsed.data.token || null);
      setAdminEmail(parsed.data.adminEmail || 'livinglegend9800@gmail.com');
      setRequiresFirstRunClaim(false);
      setIsSignedInNonOwner(false);
      setPasswordInput('');
      onNavigate('admin_dashboard');
    } catch {
      setAuthError('Network error authenticating administrator.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAdminGoogleSignIn = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const cred = await signInWithGoogleFirebase();
      const idToken = await cred.user.getIdToken();
      const exchangeRes = await exchangeGoogleSessionToken(idToken);
      const preferredToken =
        (exchangeRes.ok && exchangeRes.data?.adminToken) || idToken;
      const resp = await apiFetch('/api/admin/status', { token: preferredToken });
      const parsed = await safeParseJson<{
        authenticated?: boolean;
        adminEmail?: string;
        hasCustomPasscode?: boolean;
        passcodeUpdatedAt?: string | null;
        error?: string;
      }>(resp);
      if (parsed.ok && parsed.data?.authenticated) {
        setAdminToken(preferredToken);
        setAdminEmail(parsed.data.adminEmail || 'livinglegend9800@gmail.com');
        if (typeof parsed.data.hasCustomPasscode === 'boolean') {
          setHasCustomPasscode(parsed.data.hasCustomPasscode);
        }
        if (parsed.data.passcodeUpdatedAt !== undefined) {
          setPasscodeUpdatedAt(parsed.data.passcodeUpdatedAt || null);
        }
        setIsSignedInNonOwner(false);
        onNavigate('admin_dashboard');
      } else {
        setAuthError(
          parsed.error ||
            exchangeRes.error ||
            'Access denied: Only the verified Owner account (livinglegend9800@gmail.com) is authorized.'
        );
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google admin sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleResetOwnerPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeResetMsg(null);
    if (passcodeResetInput.length < 10) {
      setPasscodeResetMsg({
        ok: false,
        text: 'Administrator passcode must be at least 10 characters.',
      });
      return;
    }
    if (passcodeResetInput !== passcodeResetConfirm) {
      setPasscodeResetMsg({
        ok: false,
        text: 'Passcodes do not match. Enter the same passcode twice.',
      });
      return;
    }
    setPasscodeResetBusy(true);
    try {
      const res = await resetOwnerPasscodeNow(passcodeResetInput, effectiveToken);
      if (!res.ok || !res.data?.ok) {
        setPasscodeResetMsg({
          ok: false,
          text: res.error || 'Failed to update administrator passcode.',
        });
        return;
      }
      if (res.data.adminToken) {
        setAdminToken(res.data.adminToken);
      }
      setHasCustomPasscode(true);
      setPasscodeUpdatedAt(new Date().toISOString());
      setPasscodeResetInput('');
      setPasscodeResetConfirm('');
      setPasscodeResetMsg({
        ok: true,
        text: 'New 10+ digit administrator passcode saved securely.',
      });
      showNotice('Administrator passcode updated successfully.');
    } finally {
      setPasscodeResetBusy(false);
    }
  };

  const handleAdminLogout = async () => {
    await apiFetch('/api/admin/logout', { method: 'POST', token: effectiveToken });
    setAdminToken(null);
    setAdminEmail(null);
    setData(null);
    onNavigate('home');
  };

  const handleMetadataLookup = async () => {
    const q = (metaQuery.trim() || title.trim()).trim();
    if (!q) return;
    if (!metaQuery.trim()) setMetaQuery(q);
    setMetaBusy(true);
    setMetaNotice(null);
    setMetaResults([]);
    try {
      const yearParam =
        releaseDate && /^\d{4}/.test(releaseDate) ? `&year=${encodeURIComponent(releaseDate.slice(0, 4))}` : '';
      const channelParam = channelOrStudio.trim()
        ? `&channel=${encodeURIComponent(channelOrStudio.trim())}`
        : '';
      const resp = await apiFetch(
        `/api/admin/metadata/lookup?q=${encodeURIComponent(q)}&type=${
          contentType === 'movie' ? 'movie' : 'tv'
        }${yearParam}${channelParam}`,
        { token: effectiveToken }
      );
      const parsed = await safeParseJson<{
        error?: string;
        message?: string;
        results?: TmdbLookupResult[];
      }>(resp);
      if (!parsed.ok || parsed.data?.error) {
        setMetaNotice(parsed.data?.error || parsed.error || 'Metadata lookup failed.');
      } else if (!parsed.data?.results || parsed.data.results.length === 0) {
        setMetaNotice(parsed.data?.message || 'No matching verified title found.');
      } else {
        setMetaResults(parsed.data.results);
      }
    } catch {
      setMetaNotice('Failed to reach metadata lookup endpoint.');
    } finally {
      setMetaBusy(false);
    }
  };

  const applyCastList = (nextCast: CastMember[]) => {
    setCastMembers(nextCast);
    setFormCastStages({});
    setCastText(formatCastInput(nextCast));
  };

  const applyTmdbResult = (res: TmdbLookupResult) => {
    setTitle(res.title);
    setTitleConfirmed(true);
    if (res.channelOrStudio) setChannelOrStudio(res.channelOrStudio);
    if (res.director) setDirector(res.director);
    if (res.producer) setProducer(res.producer);
    if (res.description) setDescription(res.description);
    if (res.posterUrl) setPosterUrl(res.posterUrl);
    if (res.backdropUrl) setBackdropUrl(res.backdropUrl);
    if (res.genres.length > 0) setGenresText(res.genres.join(', '));
    if (res.cast.length > 0) applyCastList(res.cast);
    if (res.broadcastSchedule) setBroadcastSchedule(res.broadcastSchedule);
    if (res.releaseDate) {
      setReleaseDate(res.releaseDate);
      setReleaseDateConfirmed(true);
    }
    if (res.airStatus) {
      setReleaseStatus(res.airStatus);
    } else if (res.releaseDate) {
      const todayStr = new Date().toISOString().slice(0, 10);
      setReleaseStatus(res.releaseDate > todayStr ? 'upcoming' : 'on_air');
    }
    setSourceReference(res.sourceReference);
    setMetaResults([]);
    setLookupCastStages({});
    const castCountText =
      res.cast.length > 0
        ? `${res.cast.length} verified cast members`
        : 'no verified cast available';
    showNotice(`Applied verified metadata (${castCountText}) for "${res.title}".`);
  };

  const resetContentForm = () => {
    setEditingContentId(null);
    setTitle('');
    setTitleConfirmed(true);
    setChannelOrStudio('');
    setDirector('');
    setProducer('');
    setDescription('');
    setGenresText('Drama');
    setCastMembers([]);
    setFormCastStages({});
    setCastText('');
    setShowBulkCastText(false);
    setPosterUrl('');
    setBackdropUrl('');
    setReleaseDate('');
    setReleaseDateConfirmed(false);
    setReleaseStatus('finished');
    setBroadcastSchedule('');
    setWeeklySchedule([]);
    setDurationMinutes('');
    setSourceReference('');
    setVideoKind('cloudflare_stream');
    setVideoCfId('');
    setVideoUrl('');
    setTeaserUrl('');
    setLinkedPlaylistUrl('');
    setScheduledPublishAt('');
    setExpiresAt('');
    setIntroStartSeconds('');
    setIntroEndSeconds('');
    setIsFeatured(false);
    setIsTrending(false);
    setIsRecommended(false);
    setContentValidation(null);
  };

  const handleSaveBanners = async (nextBannerIds: string[]) => {
    if (bannerBusy) return;
    const cleanNext = Array.from(new Set(nextBannerIds.filter((id) => typeof id === 'string' && id.trim())));
    const prevIds = data?.bannerDramaIds || [];
    setBannerBusy(true);
    setErrorMsg(null);
    // Instant optimistic update in AdminPanel AND parent App shell so navigating Home reflects banners immediately
    const optimisticSet = new Set(cleanNext);
    setData((prev) =>
      prev
        ? {
            ...prev,
            bannerDramaIds: cleanNext,
            content: prev.content.map((c) => {
              const shouldBe = optimisticSet.has(c.id);
              return c.isFeatured === shouldBe ? c : { ...c, isFeatured: shouldBe };
            }),
          }
        : prev
    );
    onBannersUpdated?.(cleanNext);
    try {
      const resp = await apiFetch('/api/admin/banners', {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({ bannerDramaIds: cleanNext, mode: 'replace' }),
      });
      const parsed = await safeParseJson<{ error?: string; bannerDramaIds?: string[] }>(resp);
      if (!parsed.ok) {
        setData((prev) => (prev ? { ...prev, bannerDramaIds: prevIds } : prev));
        onBannersUpdated?.(prevIds);
        setErrorMsg(parsed.error || 'Failed to update Home Screen banners.');
        return;
      }
      const persistedIds = Array.isArray(parsed.data?.bannerDramaIds)
        ? parsed.data.bannerDramaIds
        : cleanNext;
      const persistedSet = new Set(persistedIds);
      setData((prev) =>
        prev
          ? {
              ...prev,
              bannerDramaIds: persistedIds,
              content: prev.content.map((c) => {
                const shouldBe = persistedSet.has(c.id);
                return c.isFeatured === shouldBe ? c : { ...c, isFeatured: shouldBe };
              }),
            }
          : prev
      );
      onBannersUpdated?.(persistedIds);
      bumpFirestoreCatalogLiveMeta('banners_updated', { bannerDramaIds: persistedIds }).catch((err) => {
        pushFloatingNotice(
          'warning',
          'Live Sync Pending',
          'Banners saved on backend, but live Firestore signal failed to push.',
          err instanceof Error ? err.message : String(err)
        );
      });
      showNotice(`Home Screen banners saved live (${persistedIds.length} active).`);
    } catch {
      setData((prev) => (prev ? { ...prev, bannerDramaIds: prevIds } : prev));
      onBannersUpdated?.(prevIds);
      setErrorMsg('Network error updating Home Screen banners.');
    } finally {
      setBannerBusy(false);
    }
  };

  const handleQuickStatusChange = async (item: MediaContent, nextStatus: ReleaseStatus) => {
    if (statusBusyId) return;
    setStatusBusyId(item.id);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/content/${item.id}`, {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({
          releaseStatus: nextStatus,
          ...(nextStatus === 'finished' ? { broadcastSchedule: '' } : {}),
        }),
      });
      const parsed = await safeParseJson<{ error?: string; item?: MediaContent }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Failed to update drama status.');
        return;
      }
      const updatedItem = parsed.data?.item;
      if (updatedItem) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                content: prev.content.map((c) => (c.id === updatedItem.id ? updatedItem : c)),
              }
            : prev
        );
        onContentItemUpdated?.(updatedItem);
        publishContentToFirestore(updatedItem).catch(() => {});
      }
      if (nextStatus === 'finished') {
        setOnAirScheduleEdits((prev) => ({ ...prev, [item.id]: '' }));
      }
      showNotice(`Updated "${item.title}" status to ${nextStatus.replace('_', ' ').toUpperCase()}.`);
    } catch {
      setErrorMsg('Network error updating status.');
    } finally {
      setStatusBusyId(null);
    }
  };

  const handleSaveBroadcastSchedule = async (item: MediaContent, overrideSchedule?: string) => {
    if (item.releaseStatus !== 'on_air' && item.releaseStatus !== 'releasing_today') return;
    const schedule = (overrideSchedule ?? onAirScheduleEdits[item.id] ?? item.broadcastSchedule ?? '').trim();
    setSavingScheduleId(item.id);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/content/${item.id}`, {
        method: 'PUT',
        token: effectiveToken,
        body: JSON.stringify({ broadcastSchedule: schedule }),
      });
      const parsed = await safeParseJson<{ error?: string; item?: MediaContent }>(resp);
      if (!parsed.ok) {
        setErrorMsg(parsed.error || 'Failed to save broadcast schedule.');
        return;
      }
      const updatedItem = parsed.data?.item;
      if (updatedItem) {
        setData((prev) =>
          prev
            ? {
                ...prev,
                content: prev.content.map((c) => (c.id === updatedItem.id ? updatedItem : c)),
              }
            : prev
        );
        onContentItemUpdated?.(updatedItem);
        publishContentToFirestore(updatedItem).catch(() => {});
      }
      setOnAirScheduleEdits((prev) => ({ ...prev, [item.id]: schedule }));
      showNotice(
        schedule
          ? `Saved schedule "${schedule}" for "${item.title}".`
          : `Cleared schedule for "${item.title}".`
      );
    } catch {
      setErrorMsg('Network error saving broadcast schedule.');
    } finally {
      setSavingScheduleId(null);
    }
  };

  const handleUpdatePromoCategory = async (promo: UpcomingPromo, nextCat: PromoCategory) => {
    setPromoCategoryBusyId(promo.id);
    setErrorMsg(null);
    try {
      const res = await updatePromoCategoryNow(promo.id, nextCat, effectiveToken);
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to move promo category.');
        return;
      }
      showNotice(
        nextCat === 'upcoming_drama'
          ? `Moved "${promo.title}" to Upcoming Drama Promos.`
          : `Moved "${promo.title}" to Upcoming Episode Promos.`
      );
      await loadAdminCatalog();
      onCatalogUpdated();
    } finally {
      setPromoCategoryBusyId(null);
    }
  };

  const handleSavePromoPlaylist = async (
    category: PromoCategory,
    urlValue: string,
    channelValue: string,
    titleValue: string
  ) => {
    if (!urlValue.trim()) {
      setErrorMsg('Please paste a valid YouTube playlist or channel URL.');
      return;
    }
    setPromoPlaylistBusyId(`add_${category}`);
    setErrorMsg(null);
    try {
      const res = await savePromoPlaylistSourceNow(
        {
          playlistUrl: urlValue.trim(),
          category,
          channelName: channelValue.trim(),
          label: titleValue.trim(),
        },
        effectiveToken
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to save promo playlist source.');
        return;
      }
      if (category === 'upcoming_drama') {
        setNewDramaPromoPlaylistUrl('');
        setNewDramaPromoPlaylistChannel('');
        setNewDramaPromoPlaylistTitle('');
      } else {
        setNewEpisodePromoPlaylistUrl('');
        setNewEpisodePromoPlaylistChannel('');
        setNewEpisodePromoPlaylistTitle('');
      }
      showNotice(
        `Saved Auto Promo Playlist for ${
          category === 'upcoming_drama' ? 'Upcoming Drama Promos' : 'Upcoming Episode Promos'
        }.`
      );
      await loadAdminCatalog();
    } finally {
      setPromoPlaylistBusyId(null);
    }
  };

  const handleDeletePromoPlaylist = async (src: PromoPlaylistSource) => {
    setPromoPlaylistBusyId(src.id);
    setErrorMsg(null);
    try {
      const res = await deletePromoPlaylistSourceNow(src.id, effectiveToken);
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to remove promo playlist source.');
        return;
      }
      showNotice(`Removed "${src.label || src.playlistUrl}".`);
      await loadAdminCatalog();
    } finally {
      setPromoPlaylistBusyId(null);
    }
  };

  const handleUpdatePromoPlaylist = async () => {
    if (!editingPromoPlaylist) return;
    if (!editingPromoPlaylist.channelName.trim() || !editingPromoPlaylist.playlistUrl.trim()) {
      setErrorMsg('TV Channel name and Playlist URL are required.');
      return;
    }
    setPromoPlaylistBusyId(editingPromoPlaylist.id);
    setErrorMsg(null);
    try {
      const res = await savePromoPlaylistSourceNow(
        {
          id: editingPromoPlaylist.id,
          category: editingPromoPlaylist.category,
          channelName: editingPromoPlaylist.channelName.trim(),
          label: editingPromoPlaylist.label.trim(),
          playlistUrl: editingPromoPlaylist.playlistUrl.trim(),
        },
        effectiveToken
      );
      if (!res.ok) {
        setErrorMsg(res.error || 'Failed to update promo playlist.');
        return;
      }
      setEditingPromoPlaylist(null);
      showNotice('Promo playlist source updated.');
      await loadAdminCatalog();
    } finally {
      setPromoPlaylistBusyId(null);
    }
  };

  const handleRefreshPromoPlaylist = async (src: PromoPlaylistSource) => {
    if (busyPromoRefreshIds[src.id]) return;
    setBusyPromoRefreshIds((prev) => ({ ...prev, [src.id]: true }));
    setErrorMsg(null);
    try {
      const res = await refreshPromoPlaylistSourceNow(src.id, effectiveToken);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Failed to refresh promo playlist.');
        return;
      }
      const dupText =
        typeof res.data.duplicateCount === 'number'
          ? `, ${res.data.duplicateCount} duplicate(s) skipped`
          : '';
      const reviewText =
        typeof res.data.needsReviewCount === 'number' && res.data.needsReviewCount > 0
          ? ` (${res.data.needsReviewCount} flagged for Owner review)`
          : '';
      showNotice(
        `Refreshed "${src.label || src.channelName || 'Promo Playlist'}": +${res.data.importedCount} new, ${res.data.updatedCount} updated${dupText}${reviewText}.`
      );
      await loadAdminCatalog();
      onCatalogUpdated();
    } finally {
      setBusyPromoRefreshIds((prev) => {
        const next = { ...prev };
        delete next[src.id];
        return next;
      });
    }
  };

  const handleSeedDefaultPromoChannels = async () => {
    if (seedDefaultPromosBusy) return;
    setSeedDefaultPromosBusy(true);
    setErrorMsg(null);
    try {
      const res = await seedDefaultPromoChannelsNow(effectiveToken);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Failed to restore default channel promo playlists.');
        return;
      }
      showNotice(
        res.data.added > 0
          ? `Added ${res.data.added} preconfigured Geo Entertainment, ARY Digital & HUM TV promo channel(s).`
          : 'All preconfigured Geo Entertainment, ARY Digital & HUM TV promo channels are already present.'
      );
      await loadAdminCatalog();
    } finally {
      setSeedDefaultPromosBusy(false);
    }
  };

  const handleRefreshAllPromoPlaylists = async (category: PromoCategory) => {
    setPromoPlaylistRefreshAllBusy(category);
    setErrorMsg(null);
    try {
      const res = await refreshAllPromoPlaylistsNow(category, effectiveToken);
      if (!res.ok || !res.data) {
        setErrorMsg(res.error || 'Failed to refresh promo playlists.');
        return;
      }
      const dupText =
        typeof res.data.duplicateCount === 'number'
          ? `, ${res.data.duplicateCount} duplicates skipped`
          : '';
      showNotice(
        `Refreshed ${res.data.refreshedSources} ${
          category === 'upcoming_drama' ? 'Upcoming Drama' : 'Upcoming Episode'
        } Promo playlist(s): +${res.data.importedCount} new, ${res.data.updatedCount} updated${dupText}.`
      );
      await loadAdminCatalog();
      onCatalogUpdated();
    } finally {
      setPromoPlaylistRefreshAllBusy(null);
    }
  };

  const handleReviewStaleOnAir = async (
    drama: MediaContent,
    decision: 'finished' | 'keep_on_air'
  ) => {
    setReviewStatusBusyId(drama.id);
    setErrorMsg(null);
    const res = await reviewStaleOnAirDrama(drama.id, decision, effectiveToken);
    if (res.ok) {
      showNotice(
        decision === 'finished'
          ? `Confirmed "${drama.title}" as FINISHED (broadcast schedule cleared).`
          : `Confirmed "${drama.title}" remains ON AIR.`
      );
      await loadAdminCatalog();
      onCatalogUpdated();
    } else {
      setErrorMsg(res.error || 'Failed to save drama status review.');
    }
    setReviewStatusBusyId(null);
  };

  const handleAddNextEpisodeForDrama = (drama: MediaContent) => {
    const serverMax = data?.maxEpisodeByContentId?.[drama.id];
    const eps = (data?.episodes || []).filter((e) => e.contentId === drama.id);
    const maxEp = serverMax ? serverMax.episode : eps.reduce((m, e) => Math.max(m, e.episodeNumber || 0), 0);
    const maxSeason = serverMax ? serverMax.season : eps.reduce((m, e) => Math.max(m, e.seasonNumber || 1), 1);
    setSingleEpDramaMode('existing');
    setSingleEpContentId(drama.id);
    setSingleEpSeason(String(maxSeason || 1));
    setSingleEpNumber(String(maxEp + 1));
    setActiveUploadMode('single_episode');
    onNavigate('admin_upload_import');
    showNotice(`Prepared Episode ${maxEp + 1} for "${drama.title}".`);
  };

  const handleSaveContent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingContent) return;
    setErrorMsg(null);
    setSavingContent(true);
    try {
      const isActiveOrCompleted =
        releaseStatus === 'on_air' ||
        releaseStatus === 'releasing_today' ||
        releaseStatus === 'finished' ||
        releaseStatus === 'released';
      const effectiveTitleConfirmed = isActiveOrCompleted ? true : titleConfirmed;
      const effectiveDateConfirmed = Boolean(releaseDate && (isActiveOrCompleted || releaseDateConfirmed));
      const hasVideo = Boolean(videoUrl.trim() || videoCfId.trim()) && videoKind !== 'none';
      const allowsSchedule =
        contentType === 'drama' &&
        (releaseStatus === 'on_air' || releaseStatus === 'releasing_today' || releaseStatus === 'released');

      const cleanedCast = castMembers
        .map((c) => ({
          name: c.name.trim(),
          ...(c.role?.trim() ? { role: c.role.trim() } : {}),
          ...(c.imageUrl?.trim() ? { imageUrl: c.imageUrl.trim() } : {}),
        }))
        .filter((c) => c.name.length > 0);

      const payload = {
        type: contentType,
        title,
        titleConfirmed: effectiveTitleConfirmed,
        channelOrStudio,
        director: director.trim() || undefined,
        producer: producer.trim() || undefined,
        description,
        genres: genresText
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean),
        cast: cleanedCast.length > 0 ? cleanedCast : parseCastInput(castText),
        posterUrl,
        backdropUrl,
        releaseDate: effectiveDateConfirmed ? releaseDate : undefined,
        releaseDateConfirmed: effectiveDateConfirmed,
        releaseStatus,
        weeklySchedule: contentType === 'drama' ? weeklySchedule : undefined,
        broadcastSchedule:
          contentType === 'drama' && weeklySchedule.length > 0
            ? weeklySchedule
                .map((w) => (w.time ? `${w.day.slice(0, 3)} ${w.time}` : w.day.slice(0, 3)))
                .join(', ')
            : allowsSchedule && broadcastSchedule.trim()
              ? broadcastSchedule.trim()
              : undefined,
        releaseYear: releaseDate ? Number(releaseDate.slice(0, 4)) : undefined,
        releaseYearConfirmed: Boolean(effectiveDateConfirmed && releaseDate),
        durationMinutes: durationMinutes ? Number(durationMinutes) : undefined,
        durationConfirmed: Boolean(durationMinutes),
        audioLanguages: audioLangsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        subtitleLanguages: subLangsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        ...(introStartSeconds.trim() !== '' && Number.isFinite(Number(introStartSeconds))
          ? { introStartSeconds: Math.max(0, Math.floor(Number(introStartSeconds))) }
          : {}),
        ...(introEndSeconds.trim() !== '' && Number.isFinite(Number(introEndSeconds))
          ? { introEndSeconds: Math.max(0, Math.floor(Number(introEndSeconds))) }
          : {}),
        source: hasVideo
          ? {
              kind: videoCfId.trim() && !videoUrl.trim() ? 'cloudflare_stream' : videoKind,
              url: videoUrl.trim(),
              ...(videoCfId.trim() ? { cloudflareVideoId: videoCfId.trim() } : {}),
              availableQualities: ['auto'],
              subtitles: [],
              audioTracks: [],
            }
          : undefined,
        teaserSource: teaserUrl.trim()
          ? {
              kind: teaserUrl.includes('youtube') || teaserUrl.includes('youtu.be') ? 'embed' : 'hls',
              url: teaserUrl.trim(),
              availableQualities: ['auto'],
              subtitles: [],
              audioTracks: [],
            }
          : undefined,
        linkedPlaylistUrl: linkedPlaylistUrl.trim() || undefined,
        sourceReference,
        scheduledPublishAt: scheduledPublishAt || undefined,
        expiresAt: expiresAt || undefined,
        isFeatured,
        isTrending,
        isRecommended,
        ...(!editingContentId
          ? {
              publishImmediately: publishNowOnSubmit,
              saveMode: publishNowOnSubmit ? 'publish' : 'draft',
            }
          : {}),
      };

      const url = editingContentId ? `/api/admin/content/${editingContentId}` : '/api/admin/content';
      const method = editingContentId ? 'PUT' : 'POST';
      const resp = await apiFetch(url, {
        method,
        token: effectiveToken,
        body: JSON.stringify(payload),
      });
      const parsed = await safeParseJson<{
        error?: string;
        item?: MediaContent;
        persisted?: boolean;
        persistedAt?: string;
        deduplicated?: boolean;
      }>(resp);
      if (!parsed.ok || (!editingContentId && parsed.data?.persisted === false)) {
        setErrorMsg(parsed.error || 'Failed to save content permanently.');
        return;
      }
      if (parsed.data?.item) {
        onContentItemUpdated?.(parsed.data.item);
        publishContentToFirestore(parsed.data.item).catch(() => {});
      }
      showNotice(
        editingContentId
          ? 'Changes saved permanently to backend database!'
          : parsed.data?.deduplicated
            ? 'Existing drama found and updated cleanly (duplicate prevented)!'
            : publishNowOnSubmit
              ? 'Saved permanently & published live to all users!'
              : 'Saved permanently as Draft in backend database (not published yet — survives refresh).'
      );
      resetContentForm();
      await loadAdminCatalog();
      onCatalogUpdated();
    } finally {
      setSavingContent(false);
    }
  };

  const handleAutoSyncDrama = async (drama: MediaContent, playlistOverride?: string) => {
    setSyncingDramaId(drama.id);
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/dramas/${drama.id}/auto-sync`, {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          playlistUrl: playlistOverride?.trim() || drama.linkedPlaylistUrl,
        }),
      });
      const parsed = await safeParseJson<{
        error?: string;
        syncedNewCount?: number;
        updatedMetadataCount?: number;
        skippedCount?: number;
      }>(resp);
      if (!parsed.ok || !parsed.data) {
        setErrorMsg(parsed.error || 'Auto sync failed.');
      } else {
        showNotice(
          `Synced "${drama.title}": +${parsed.data.syncedNewCount || 0} new episodes, ${parsed.data.updatedMetadataCount || 0} updated, ${parsed.data.skippedCount || 0} unchanged.`
        );
        await loadAdminCatalog();
        onCatalogUpdated();
      }
    } catch {
      setErrorMsg('Network error running playlist auto sync.');
    } finally {
      setSyncingDramaId(null);
    }
  };

  const handleRunCompleteAutoSync = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setCompleteSyncBusy(true);
    setErrorMsg(null);
    const urls = completeSyncUrlsText
      .split(/\n|,(?=https?:\/\/)/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      const startResp = await apiFetch('/api/admin/auto-sync/complete', {
        method: 'POST',
        token: effectiveToken,
        body: JSON.stringify({
          mode: completeSyncMode,
          sourceUrls: urls,
          refreshMetadata: completeSyncRefreshMeta,
          publishNewDramas: completeSyncPublishNew,
        }),
      });
      const parsed = await safeParseJson<{ job?: CompleteAutoSyncJobUI; error?: string }>(startResp);
      if (!parsed.ok || !parsed.data?.job?.jobId) {
        setErrorMsg(parsed.error || 'Unable to start Complete Auto-Sync.');
        setCompleteSyncBusy(false);
        return;
      }

      const job = parsed.data.job;
      setCompleteSyncJob(job);
      await pollCompleteAutoSyncJob(job.jobId);
    } catch {
      setErrorMsg('Network error starting Complete Auto-Sync.');
      setCompleteSyncBusy(false);
    }
  };

  const handlePauseCompleteAutoSync = async (jobId: string) => {
    setErrorMsg(null);
    try {
      const resp = await apiFetch(`/api/admin/auto-sync/complete/${jobId}/pause`, {
        method: 'POST',
        token: effectiveToken,
      });
      const parsed = await safeParseJson<{ job?: CompleteAutoSyncJobUI; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.job) {
        setErrorMsg(parsed.error || 'Unable to pause Auto-Sync job.');
        return;
      }
      setCompleteSyncJob(parsed.data.job);
      showNotice('Pause requested — checkpointing current playlist before stopping.');
    } catch {
      setErrorMsg('Network error requesting pause.');
    }
  };

  const handleResumeCompleteAutoSync = async (jobId: string) => {
    setErrorMsg(null);
    setCompleteSyncBusy(true);
    try {
      const resp = await apiFetch(`/api/admin/auto-sync/complete/${jobId}/resume`, {
        method: 'POST',
        token: effectiveToken,
      });
      const parsed = await safeParseJson<{ job?: CompleteAutoSyncJobUI; error?: string }>(resp);
      if (!parsed.ok || !parsed.data?.job) {
        setErrorMsg(parsed.error || 'Unable to resume Auto-Sync job.');
        setCompleteSyncBusy(false);
        return;
      }
      const job = parsed.data.job;
      setCompleteSyncJob(job);
      showNotice(`Resuming Auto-Sync job from ${job.processedDramas}/${job.totalDramas}...`);
      await pollCompleteAutoSyncJob(job.jobId);
    } catch {
      setErrorMsg('Network error resuming Auto-Sync job.');
      setCompleteSyncBusy(false);
    }
  };

  const handleRetryFailedCompleteAutoSync = async (jobId: string) => {
    setErrorMsg(null);
    setCompleteSyncBusy(true);
    const res = await retryFailedAutoSyncTasks(jobId, effectiveToken);
    if (!res.ok || !res.data?.job) {
      setErrorMsg(res.error || 'Unable to retry failed Auto-Sync items.');
      setCompleteSyncBusy(false);
      return;
    }
    const job = res.data.job as unknown as CompleteAutoSyncJobUI;
    setCompleteSyncJob(job);
    showNotice('Retrying failed Auto-Sync playlist tasks...');
    await pollCompleteAutoSyncJob(job.jobId);
  };

  const handleVerifyDecision = async (
    targetType: 'content' | 'episode' | 'promo' | 'channel',
    id: string,
    decision: 'approved' | 'rejected',
    rejectionReason?: string
  ) => {
    const resp = await apiFetch(`/api/admin/verification/${targetType}/${id}`, {
      method: 'POST',
      token: effectiveToken,
      body: JSON.stringify({ decision, publishNow: decision === 'approved', rejectionReason }),
    });
    const parsed = await safeParseJson<{ error?: string }>(resp);
    if (parsed.ok) {
      showNotice(`Item marked as ${decision}.`);
      await loadAdminCatalog();
      onCatalogUpdated();
    } else {
      setErrorMsg(parsed.error || 'Verification update failed.');
    }
  };

  const pendingCounts = useMemo(() => {
    if (!data) return { total: 0, content: 0, episodes: 0, promos: 0, channels: 0 };
    const content = data.content.filter((c) => c.verificationStatus === 'pending_verification').length;
    const episodes =
      typeof data.pendingEpisodesCount === 'number'
        ? data.pendingEpisodesCount
        : data.episodes.filter((e) => e.verificationStatus === 'pending_verification').length;
    const promos = data.promos.filter((p) => p.verificationStatus === 'pending_verification').length;
    const channels = data.channels.filter((c) => c.verificationStatus === 'pending_verification').length;
    return { total: content + episodes + promos + channels, content, episodes, promos, channels };
  }, [data]);

  const staleOnAirDramas = useMemo(() => {
    if (!data) return [];
    return data.content.filter(
      (c) => c.type === 'drama' && c.statusReviewFlag === 'needs_finished_review'
    );
  }, [data]);

  // --- Admin Login / Access Denied ---
  if ((authBooting || authChecking) && !adminEmail) {
    return (
      <div className="min-h-screen bg-[#060D1A] text-white flex items-center justify-center">
        <div className="dm-card rounded-2xl px-6 py-4 flex items-center gap-3">
          <Loader2 className="h-4 w-4 animate-spin text-[#0EA5E9]" />
          <p className="text-sm text-[#C0C7C4]">Verifying Owner authorization...</p>
        </div>
      </div>
    );
  }

  if (!adminEmail && isSignedInNonOwner) {
    return (
      <div className="min-h-screen bg-[#060D1A] text-white flex items-center justify-center p-6">
        <div className="dm-card max-w-md w-full rounded-3xl border-red-500/35 p-6 sm:p-8 space-y-5 text-center animate-dm-fade-up">
          <div className="h-14 w-14 rounded-2xl bg-red-500/15 border border-red-500/45 flex items-center justify-center mx-auto">
            <Shield className="h-7 w-7 text-red-400" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-white">
              Owner Authorization Required
            </h1>
            <p className="text-xs text-[#C0C7C4] leading-relaxed break-all">
              Signed in as <strong className="text-white">{signedInEmail || user?.email}</strong>. Only the verified Owner account (<strong className="text-white">livinglegend9800@gmail.com</strong>) can open the Admin Console.
            </p>
          </div>
          {authError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-xs text-red-200 text-left">
              {authError}
            </div>
          )}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="dm-pill-cta w-full min-h-[44px] rounded-full font-semibold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Return to App</span>
            </button>
            {isFirebaseConfigured && (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleAdminGoogleSignIn}
                className="dm-row-btn w-full min-h-[42px] rounded-full text-xs font-medium text-white cursor-pointer"
              >
                Switch to Authorized Owner Google Account
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!adminEmail || screen === 'admin_login') {
    const googlePrimary = isFirebaseConfigured && !requiresFirstRunClaim;
    const isVerifiedOwnerSession =
      Boolean(user?.isOwner) ||
      (user?.email || '').trim().toLowerCase() === 'livinglegend9800@gmail.com';
    return (
      <div className="min-h-screen bg-[#060D1A] text-white flex items-center justify-center p-6">
        <div className="dm-card max-w-md w-full rounded-3xl p-6 sm:p-8 space-y-6 animate-dm-fade-up">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="text-xs text-[#C0C7C4] hover:text-[#38BDF8] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Return to App</span>
            </button>
            <BrandLogo size="sm" showWordmark={false} />
          </div>

          <div className="space-y-2.5 text-center">
            <div className="relative h-16 w-16 mx-auto flex items-center justify-center">
              <div className="absolute inset-0 rounded-2xl bg-[#0EA5E9]/20 blur-md" />
              <div className="relative h-16 w-16 rounded-2xl bg-[#0B172E] border border-[#0EA5E9]/55 shadow-[0_0_25px_rgba(14,165,233,0.22)] overflow-hidden flex items-center justify-center p-1.5">
                <img
                  src={OFFICIAL_LOGO_URL}
                  alt="Dastaan M+ Official Logo"
                  className="h-full w-full object-contain rounded-xl"
                />
              </div>
            </div>
            <h1 className="font-display text-2xl font-bold text-white tracking-tight">
              {requiresFirstRunClaim ? 'Claim Dastaan M+ Owner Access' : 'Owner Admin Sign-In'}
            </h1>
            <p className="text-xs text-[#C0C7C4] leading-relaxed">
              {requiresFirstRunClaim
                ? 'Set an administrator passcode (10+ characters) to finish securing this console.'
                : 'Sign in directly with the verified Owner Google account (livinglegend9800@gmail.com).'}
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 flex items-start gap-2 text-xs text-red-200">
              <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
              <span>{authError}</span>
            </div>
          )}

          {googlePrimary && (
            <button
              type="button"
              disabled={authBusy}
              onClick={handleAdminGoogleSignIn}
              className="dm-pill-cta w-full min-h-[46px] rounded-full font-semibold text-sm cursor-pointer"
            >
              {authBusy ? 'Authorizing...' : 'Sign In as Owner with Google'}
            </button>
          )}

          {googlePrimary && !showPasscodeForm && (
            <div className="flex flex-wrap items-center justify-center gap-4 text-center">
              <button
                type="button"
                onClick={() => {
                  setShowPasscodeForm(true);
                  setShowLoginPasscodeRecovery(false);
                }}
                className="text-xs text-[#C0C7C4] hover:text-[#38BDF8] underline cursor-pointer"
              >
                Use Administrator Passcode Instead
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowPasscodeForm(true);
                  setShowLoginPasscodeRecovery(true);
                }}
                className="text-xs text-[#38BDF8] hover:underline cursor-pointer"
              >
                Set / Reset 10-Digit Passcode
              </button>
            </div>
          )}

          {(!googlePrimary || showPasscodeForm) && !showLoginPasscodeRecovery && (
            <form onSubmit={handleClaimOrLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#C0C7C4]">
                  {requiresFirstRunClaim
                    ? 'New Administrator Password (10+ chars)'
                    : 'Administrator Passcode'}
                </label>
                <input
                  type="password"
                  required
                  minLength={requiresFirstRunClaim ? 10 : 1}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••••••"
                  className="dm-input w-full h-11 px-4 rounded-xl text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={authBusy}
                className={`w-full min-h-[44px] rounded-full font-semibold cursor-pointer ${
                  googlePrimary ? 'dm-row-btn text-xs text-white' : 'dm-pill-cta text-sm'
                }`}
              >
                {authBusy
                  ? 'Authorizing...'
                  : requiresFirstRunClaim
                    ? 'Claim & Open Admin Console'
                    : 'Sign In with Passcode'}
              </button>
              {!requiresFirstRunClaim && (
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => setShowLoginPasscodeRecovery(true)}
                    className="text-xs text-[#38BDF8] hover:underline cursor-pointer"
                  >
                    Forgot Passcode? Set New 10-Digit Passcode
                  </button>
                </div>
              )}
            </form>
          )}

          {showLoginPasscodeRecovery && (
            <div className="rounded-2xl bg-[#0B172E] border border-[#0EA5E9]/35 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-[#0EA5E9]" />
                  <span>Reset 10-Digit Administrator Passcode</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setShowLoginPasscodeRecovery(false)}
                  className="text-[11px] text-[#C0C7C4] hover:text-white cursor-pointer"
                >
                  Back
                </button>
              </div>
              {isVerifiedOwnerSession && effectiveToken ? (
                <form onSubmit={handleResetOwnerPasscode} className="space-y-2.5">
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={passcodeResetInput}
                    onChange={(e) => setPasscodeResetInput(e.target.value)}
                    placeholder="New passcode (10+ characters)"
                    className="dm-input w-full h-10 px-3 rounded-xl text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={10}
                    value={passcodeResetConfirm}
                    onChange={(e) => setPasscodeResetConfirm(e.target.value)}
                    placeholder="Confirm new passcode"
                    className="dm-input w-full h-10 px-3 rounded-xl text-xs"
                  />
                  {passcodeResetMsg && (
                    <p
                      className={`text-[11px] ${
                        passcodeResetMsg.ok ? 'text-[#38BDF8]' : 'text-red-300'
                      }`}
                    >
                      {passcodeResetMsg.text}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={passcodeResetBusy}
                    className="dm-pill-cta w-full min-h-[40px] rounded-full text-xs font-semibold cursor-pointer"
                  >
                    {passcodeResetBusy ? 'Saving Passcode...' : 'Save New 10-Digit Passcode'}
                  </button>
                </form>
              ) : (
                <div className="space-y-2.5 text-xs text-[#C0C7C4]">
                  <p>
                    Verify your Owner Google account (<strong className="text-white">livinglegend9800@gmail.com</strong>) to reset or create your 10-digit administrator passcode.
                  </p>
                  {isFirebaseConfigured && (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleAdminGoogleSignIn}
                      className="dm-pill-cta w-full min-h-[40px] rounded-full text-xs font-semibold cursor-pointer"
                    >
                      {authBusy ? 'Verifying Owner...' : 'Verify Owner Google Account'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  const navItems: { id: AppScreen; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'admin_dashboard', label: 'Overview', icon: <Shield className="h-4 w-4" /> },
    { id: 'admin_content', label: 'Dramas & Movies', icon: <Film className="h-4 w-4" /> },
    { id: 'admin_episodes', label: 'Episodes & Channels', icon: <Layers className="h-4 w-4" /> },
    { id: 'admin_upload_import', label: 'Upload & Import', icon: <CloudUpload className="h-4 w-4" /> },
    { id: 'admin_analytics', label: 'Analytics', icon: <BarChart3 className="h-4 w-4" /> },
    { id: 'admin_health', label: 'System Health', icon: <Activity className="h-4 w-4" /> },
    { id: 'admin_ai_command_center', label: 'AI Command Center', icon: <Bot className="h-4 w-4" /> },
    { id: 'admin_live_broadcast', label: 'DASTAAN M+ LIVE BROADCAST', icon: <Radio className="h-4 w-4" /> },
  ];

  const renderValidationBadge = (state: SourceValidationState | null) => {
    if (!state) return null;
    if (state.checking) {
      return (
        <div className="rounded-xl bg-[#060D1A]/60 border border-slate-400/20 px-3 py-2 text-xs text-slate-300 flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0EA5E9]" />
          <span>Validating stream playback endpoint...</span>
        </div>
      );
    }
    return (
        <div
          className={`rounded-xl px-3.5 py-2.5 text-xs border flex flex-col gap-0.5 ${
            state.playable
              ? 'bg-[#0EA5E9]/10 border-[#0EA5E9]/40 text-sky-200'
              : 'bg-[#0B172E] border-[#C0C7C4]/30 text-[#C0C7C4]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 font-semibold">
            <span>Status: {state.statusLabel}</span>
            {state.cloudflareVideoId && (
              <span className="font-mono text-[11px] opacity-80">UID: {state.cloudflareVideoId}</span>
            )}
          </div>
          {state.details && <span className="opacity-90">{state.details}</span>}
        </div>
      );
    };

  return (
    <div className="min-h-screen bg-[#060D1A] text-white flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="lg:w-68 bg-[#060D1A]/95 backdrop-blur-md border-b lg:border-b-0 lg:border-r border-sky-500/20 p-4 flex flex-col justify-between gap-4 shrink-0">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2 px-1">
            <BrandLogo size="sm" />
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#38BDF8] shrink-0">
              <span>Owner</span>
            </span>
          </div>

          <nav className="flex lg:flex-col gap-1.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0">
            {navItems.map((nav) => (
              <button
                key={nav.id}
                type="button"
                onClick={() => onNavigate(nav.id)}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
                  screen === nav.id
                    ? 'dm-pill-cta font-semibold'
                    : 'text-slate-300 hover:bg-sky-500/10 hover:text-white border border-transparent hover:border-sky-500/25'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  {nav.icon}
                  <span>{nav.label}</span>
                </span>
                {typeof nav.badge === 'number' && nav.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums ${
                      screen === nav.id ? 'bg-[#060D1A]/25 text-[#041122]' : 'bg-[#0EA5E9]/20 text-[#38BDF8]'
                    }`}
                  >
                    {nav.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex lg:flex-col gap-2 pt-3 border-t border-sky-500/15 min-w-0">
          <p className="text-[11px] text-[#C0C7C4] break-all min-w-0 px-1">{adminEmail}</p>
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="dm-row-btn min-h-[40px] px-3.5 rounded-xl text-xs text-slate-100 inline-flex items-center justify-between gap-2 cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ArrowLeft className="h-3.5 w-3.5 text-[#0EA5E9]" />
              <span>Public App</span>
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-slate-400 hidden lg:inline" />
          </button>
          <button
            type="button"
            onClick={handleAdminLogout}
            className="min-h-[40px] px-3.5 rounded-xl border border-red-500/30 bg-red-500/5 text-xs text-red-300 hover:bg-red-500/15 inline-flex items-center gap-2 cursor-pointer transition-colors"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out Admin</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 p-5 sm:p-8 max-w-6xl space-y-6 overflow-y-auto min-w-0">
        {bannerMsg && (
          <div className="rounded-2xl bg-[#0EA5E9]/12 border border-[#0EA5E9]/45 px-4 py-3 text-xs text-sky-200 flex items-center justify-between gap-2 shadow-[0_0_20px_rgba(14,165,233,0.12)]">
            <span>{bannerMsg}</span>
            <button type="button" onClick={() => setBannerMsg(null)} className="cursor-pointer shrink-0">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {errorMsg && (
          <div className="rounded-2xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-2">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {loadingCatalog && !data && (
          <div className="dm-card rounded-2xl p-6 flex items-center gap-3 text-sm text-slate-300">
            <Loader2 className="h-4 w-4 animate-spin text-[#0EA5E9]" />
            <span>Loading administrator catalog...</span>
          </div>
        )}

        {/* 1. DASHBOARD OVERVIEW */}
        {data && screen === 'admin_dashboard' && (
          <div className="space-y-6 animate-dm-fade-up">
            {/* Official Dastaan M+ Owner Panel Hero Header */}
            <div className="dm-card rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <div className="relative h-16 w-16 shrink-0 flex items-center justify-center">
                  <div className="absolute inset-0 rounded-2xl bg-[#0EA5E9]/20 blur-md" />
                  <div className="relative h-16 w-16 rounded-2xl bg-[#060D1A] border border-[#0EA5E9]/45 shadow-[0_0_24px_rgba(14,165,233,0.2)] overflow-hidden flex items-center justify-center p-1">
                    <img
                      src={OFFICIAL_LOGO_URL}
                      alt="Dastaan M+ Official Logo"
                      className="h-full w-full object-contain rounded-xl"
                    />
                  </div>
                </div>
                <div className="space-y-1 min-w-0">
                  <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                    Dastaan M+ Admin Panel
                  </h1>
                  <p className="text-xs text-[#C0C7C4] break-words min-w-0">
                    Owner Control Center · <span className="text-[#38BDF8] break-all">{adminEmail}</span>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setMetadataRecoveryOpen(true)}
                  className="dm-row-btn min-h-[42px] px-4 rounded-full text-xs font-semibold text-[#38BDF8] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Search className="h-4 w-4 text-[#0EA5E9]" />
                  <span>Fix Missing Details</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('admin_upload_import')}
                  className="dm-pill-cta min-h-[42px] px-5 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <CloudUpload className="h-4 w-4" />
                  <span>Upload Video</span>
                </button>
              </div>
            </div>

            <AdminSyncStatusBar adminToken={adminToken} />

            {staleOnAirDramas.length > 0 && (
              <section className="dm-card rounded-2xl p-5 space-y-3 border-[#0EA5E9]/45">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#38BDF8]">
                    <AlertTriangle className="h-4 w-4 text-[#0EA5E9]" />
                    <span>
                      30-Day ON AIR Review Alert ({staleOnAirDramas.length} drama
                      {staleOnAirDramas.length === 1 ? '' : 's'} with no new episodes for 30+ days)
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  {staleOnAirDramas.map((drama) => (
                    <div
                      key={drama.id}
                      className="rounded-xl bg-[#0B172E] border border-white/10 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{drama.title}</p>
                        <p className="text-[11px] text-[#C0C7C4] truncate">
                          {drama.statusReviewReason || 'No new episodes detected in 30+ days.'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={reviewStatusBusyId === drama.id}
                          onClick={() => handleReviewStaleOnAir(drama, 'finished')}
                          className="dm-pill-cta px-3.5 py-1.5 rounded-full font-semibold text-xs cursor-pointer"
                        >
                          Mark FINISHED
                        </button>
                        <button
                          type="button"
                          disabled={reviewStatusBusyId === drama.id}
                          onClick={() => handleReviewStaleOnAir(drama, 'keep_on_air')}
                          className="dm-row-btn px-3.5 py-1.5 rounded-full text-xs text-white cursor-pointer"
                        >
                          Keep ON AIR
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* 4-Card KPI Summary */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="dm-card rounded-2xl p-4 space-y-1">
                <p className="text-xs text-slate-400">Catalog Titles</p>
                <p className="text-2xl font-display font-bold tabular-nums text-white">
                  {data.content.length}
                </p>
              </div>
              <div className="dm-card rounded-2xl p-4 space-y-1">
                <p className="text-xs text-slate-400">Published Episodes</p>
                <p className="text-2xl font-display font-bold tabular-nums text-[#38BDF8]">
                  {typeof data.publishedEpisodesCount === 'number'
                    ? data.publishedEpisodesCount
                    : data.episodes.filter((e) => e.isPublished).length}
                </p>
              </div>
              <div className="dm-card rounded-2xl p-4 space-y-1">
                <p className="text-xs text-slate-400">Registered Users</p>
                <p className="text-2xl font-display font-bold tabular-nums text-white">
                  {Math.max(
                    data.analytics.registeredUsersCount,
                    new Set([
                      ...(data.analytics.usersList || []).map((u) => u.uid),
                      ...firestoreUsersCache.map((u) => u.uid),
                    ]).size
                  )}
                </p>
              </div>
              <div className="dm-card rounded-2xl p-4 space-y-1">
                <p className="text-xs text-slate-400">Total Stream Plays</p>
                <p className="text-2xl font-display font-bold tabular-nums text-white">
                  {data.analytics.totalPlays}
                </p>
              </div>
            </div>

            {/* Sleek Stacked Action Rows */}
            <div className="space-y-2.5">
              {[
                {
                  id: 'admin_content' as AppScreen,
                  title: 'Manage Dramas & Movies',
                  sub: `${data.content.length} catalog titles`,
                  icon: <Film className="h-4 w-4 text-[#0EA5E9]" />,
                },
                {
                  id: 'admin_episodes' as AppScreen,
                  title: 'Manage Channels, Episodes & Promos',
                  sub: `${data.channels.length} channels · ${
                    typeof data.totalEpisodesCount === 'number'
                      ? data.totalEpisodesCount
                      : data.episodes.length
                  } episodes`,
                  icon: <Radio className="h-4 w-4 text-[#0EA5E9]" />,
                },
                {
                  id: 'admin_upload_import' as AppScreen,
                  title: 'Cloudflare Upload & Playlist Auto-Import',
                  sub: `${data.integrations.cloudflareConfigured ? 'Cloudflare Connected' : 'Setup Needed'} · YouTube Official Importer`,
                  icon: <CloudUpload className="h-4 w-4 text-[#0EA5E9]" />,
                },
                {
                  id: 'admin_analytics' as AppScreen,
                  title: 'Manage Users & Analytics',
                  sub: `${Math.max(
                    data.analytics.registeredUsersCount,
                    new Set([
                      ...(data.analytics.usersList || []).map((u) => u.uid),
                      ...firestoreUsersCache.map((u) => u.uid),
                    ]).size
                  )} accounts · ${data.analytics.totalPlays} plays`,
                  icon: <Users className="h-4 w-4 text-[#0EA5E9]" />,
                },
              ].map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onNavigate(card.id)}
                  className="dm-row-btn w-full p-4 rounded-2xl flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="h-10 w-10 rounded-xl bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 flex items-center justify-center shrink-0">
                      {card.icon}
                    </div>
                    <div className="min-w-0">
                      <p className="font-display font-semibold text-sm text-white truncate">
                        {card.title}
                      </p>
                      <p className="text-xs text-slate-400 truncate">{card.sub}</p>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-[#38BDF8] shrink-0" />
                </button>
              ))}
            </div>

            {/* Live Email / SMTP Health & Connectivity Test */}
            <section className="dm-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <MailCheck className="h-4 w-4 text-[#0EA5E9]" />
                    <span>6-Digit Email Verification (SMTP / HTTPS API) Diagnostics</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Test live email authentication & connection for signup OTP and password reset delivery.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={smtpTestBusy}
                  onClick={async () => {
                    setSmtpTestBusy(true);
                    setSmtpTestResult(null);
                    try {
                      const resp = await apiFetch('/api/admin/smtp/verify', {
                        method: 'POST',
                        token: effectiveToken,
                      });
                      const parsed = await safeParseJson<{ ok?: boolean; message?: string; error?: string }>(resp);
                      const json = parsed.data || {};
                      setSmtpTestResult({
                        ok: Boolean(json.ok),
                        message: json.message || json.error || parsed.error || 'Email delivery test completed.',
                      });
                    } catch {
                      setSmtpTestResult({
                        ok: false,
                        message: 'Failed to reach SMTP verification endpoint.',
                      });
                    } finally {
                      setSmtpTestBusy(false);
                    }
                  }}
                  className="dm-pill-cta min-h-[38px] px-4 rounded-full font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {smtpTestBusy ? 'Testing Email Delivery...' : 'Test Email Connection'}
                </button>
              </div>
              {smtpTestResult && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                    smtpTestResult.ok
                      ? 'bg-[#0EA5E9]/12 border-[#0EA5E9]/40 text-sky-200'
                      : 'bg-red-500/10 border-red-500/30 text-red-200'
                  }`}
                >
                  {smtpTestResult.message}
                </div>
              )}
            </section>

            {/* Integrations & YouTube Data API Diagnostics */}
            <section className="dm-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-[#0EA5E9]" />
                    <span>API Integrations &amp; YouTube Data API Diagnostics</span>
                  </div>
                  <p className="text-xs text-[#C0C7C4]">
                    Environment secrets are cleaned automatically on the server. When YouTube Data API is unavailable, playlist import automatically paginates all public playlist pages.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={ytTestBusy}
                  onClick={async () => {
                    setYtTestBusy(true);
                    setYtTestResult(null);
                    try {
                      const resp = await apiFetch('/api/admin/integrations/youtube-test', {
                        method: 'POST',
                        token: effectiveToken,
                      });
                      const parsed = await safeParseJson<{
                        ok?: boolean;
                        configured?: boolean;
                        message?: string;
                        reason?: string;
                      }>(resp);
                      const json = parsed.data || {};
                      setYtTestResult({
                        ok: Boolean(json.ok),
                        configured: json.configured,
                        message: json.message || parsed.error || 'YouTube Data API test finished.',
                        reason: json.reason,
                      });
                    } catch {
                      setYtTestResult({
                        ok: false,
                        message: 'Failed to reach YouTube diagnostics endpoint.',
                      });
                    } finally {
                      setYtTestBusy(false);
                    }
                  }}
                  className="dm-pill-cta min-h-[38px] px-4 rounded-full font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {ytTestBusy ? 'Testing YouTube API...' : 'Test YouTube Data API'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px]">
                <span
                  className={`px-2.5 py-1 rounded-lg border ${
                    data.integrations.youtubeApiConfigured
                      ? 'border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[#38BDF8]'
                      : 'border-white/15 bg-white/5 text-[#C0C7C4]'
                  }`}
                >
                  YouTube API Key:{' '}
                  {data.integrations.youtubeApiConfigured
                    ? 'Configured'
                    : 'Not Set (Full Multi-Page Pagination Active)'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-lg border ${
                    data.integrations.tmdbApiConfigured
                      ? 'border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[#38BDF8]'
                      : 'border-white/15 bg-white/5 text-[#C0C7C4]'
                  }`}
                >
                  TMDB API:{' '}
                  {data.integrations.tmdbApiConfigured ? 'Configured' : 'Wikipedia + TVMaze Active'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-lg border ${
                    data.integrations.cloudflareConfigured
                      ? 'border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[#38BDF8]'
                      : 'border-white/15 bg-white/5 text-[#C0C7C4]'
                  }`}
                >
                  Cloudflare Stream:{' '}
                  {data.integrations.cloudflareConfigured ? 'Connected' : 'Not Configured'}
                </span>
              </div>

              {ytTestResult && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-xs border ${
                    ytTestResult.ok
                      ? 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-sky-200'
                      : 'bg-[#0B172E] border-[#C0C7C4]/30 text-[#C0C7C4]'
                  }`}
                >
                  {ytTestResult.message}
                  {ytTestResult.reason ? ` (${ytTestResult.reason})` : ''}
                </div>
              )}
            </section>

            {/* Official Android APK Build & Release Manager */}
            <section className="dm-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Smartphone className="h-4 w-4 text-[#0EA5E9]" />
                  <span>Automatic Android APK Generator &amp; Download Link</span>
                </div>
                {(apkStatus?.apkAvailable || apkDownloadUrl.trim()) && (
                  <a
                    href="/api/download/apk"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-semibold text-[#38BDF8] hover:underline inline-flex items-center gap-1"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Active APK</span>
                  </a>
                )}
              </div>

              {apkStatus && (
                <div className="rounded-xl bg-[#0B172E] border border-white/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-md border font-semibold ${
                          apkStatus.localApkBuilt || apkStatus.externalApkUrl
                            ? 'border-[#0EA5E9]/50 bg-[#0EA5E9]/15 text-[#38BDF8]'
                            : 'border-white/20 bg-white/5 text-[#C0C7C4]'
                        }`}
                      >
                        {apkStatus.localApkBuilt
                          ? `Local APK Built (${(apkStatus.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                          : apkStatus.externalApkUrl
                            ? 'External Release APK Active'
                            : 'APK Binary Not Built Yet'}
                      </span>
                      <span className="text-[#C0C0C0]">
                        Host SDK:{' '}
                        {apkStatus.canBuildLocally
                          ? 'JDK + Android SDK Ready'
                          : 'Cloud Build / Local Gradle Required'}
                      </span>
                      {apkStatus.leanbackReady && (
                        <span className="px-2 py-0.5 rounded-md border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 text-[#38BDF8] font-medium">
                          Android TV Leanback Ready
                        </span>
                      )}
                      {apkStatus.workflowPresent && (
                        <span className="px-2 py-0.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 font-medium">
                          CI Release Workflow Present
                        </span>
                      )}
                      {apkStatus.manifest?.signedMode && (
                        <span className="text-[#C0C0C0]">
                          Signing: {apkStatus.manifest.signedMode}
                        </span>
                      )}
                      {apkStatus.apkSha256 && (
                        <span className="text-[11px] font-mono text-slate-300">
                          SHA-256: {apkStatus.apkSha256.slice(0, 14)}…{apkStatus.apkSha256.slice(-6)}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={apkBuildBusy}
                      onClick={async () => {
                        setApkBuildBusy(true);
                        setApkBuildResult(null);
                        try {
                          const resp = await apiFetch('/api/admin/apk/build', {
                            method: 'POST',
                            token: effectiveToken,
                          });
                          const parsed = await safeParseJson<{
                            ok?: boolean;
                            manifest?: { fileName?: string };
                            error?: string;
                            output?: string;
                          }>(resp);
                          const json = parsed.data || {};
                          if (parsed.ok && json.ok) {
                            setApkBuildResult({
                              ok: true,
                              message: `Generated installable APK (${json.manifest?.fileName || 'dastaan-m-plus-release.apk'}). Public Download APK button updated automatically.`,
                              output: json.output,
                            });
                            await loadApkStatus();
                            onCatalogUpdated();
                          } else {
                            setApkBuildResult({
                              ok: false,
                              message:
                                json.error ||
                                parsed.error ||
                                'Android SDK not installed on this container host.',
                              output: json.output,
                            });
                          }
                        } catch {
                          setApkBuildResult({
                            ok: false,
                            message: 'Network error triggering APK generation.',
                          });
                        } finally {
                          setApkBuildBusy(false);
                        }
                      }}
                      className="dm-pill-cta min-h-[34px] px-4 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {apkBuildBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{apkBuildBusy ? 'Building APK...' : 'Generate / Rebuild APK'}</span>
                    </button>
                  </div>

                  {apkBuildResult && (
                    <div
                      className={`rounded-lg p-2.5 border text-[11px] ${
                        apkBuildResult.ok
                          ? 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-sky-200'
                          : 'bg-[#0B172E] border-[#C0C7C4]/30 text-[#C0C7C4]'
                      }`}
                    >
                      {apkBuildResult.message}
                    </div>
                  )}
                </div>
              )}

              <p className="text-xs text-[#C0C0C0] leading-relaxed">
                Production builds auto-generate <code className="text-white">.apk</code> via{' '}
                <code className="text-white">npm run build:apk</code> and GitHub Actions CI when Java/Android SDK is available, or you can set an external direct <code className="text-white">.apk</code> release URL below.
              </p>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setApkSaveBusy(true);
                  setErrorMsg(null);
                  try {
                    const resp = await apiFetch('/api/admin/settings/apk', {
                      method: 'PUT',
                      token: effectiveToken,
                      body: JSON.stringify({
                        apkDownloadUrl: apkDownloadUrl.trim(),
                        apkVersion: apkVersion.trim() || 'V 1.1',
                        apkReleaseNotes: apkReleaseNotes.trim(),
                        allowGuestLivePlayback,
                      }),
                    });
                    const parsed = await safeParseJson<{ error?: string }>(resp);
                    if (!parsed.ok) {
                      setErrorMsg(parsed.error || 'Failed to save APK release link.');
                      return;
                    }
                    showNotice(
                      apkDownloadUrl.trim()
                        ? `Saved official Android APK (${apkVersion.trim() || 'V 1.1'}) and viewer access settings.`
                        : 'Saved viewer access settings and cleared external APK link.'
                    );
                    await loadAdminCatalog();
                    await loadApkStatus();
                    onCatalogUpdated();
                  } catch {
                    setErrorMsg('Network error saving APK link.');
                  } finally {
                    setApkSaveBusy(false);
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-6 gap-2.5"
              >
                <input
                  type="url"
                  value={apkDownloadUrl}
                  onChange={(e) => setApkDownloadUrl(e.target.value)}
                  placeholder="https://github.com/.../Dastaan-M-Plus-release.apk"
                  className="dm-input h-10 px-3.5 rounded-xl text-xs sm:col-span-3"
                />
                <input
                  value={apkVersion}
                  onChange={(e) => setApkVersion(e.target.value)}
                  placeholder="Version (V 1.1)"
                  className="dm-input h-10 px-3.5 rounded-xl text-xs sm:col-span-1"
                />
                <input
                  value={apkReleaseNotes}
                  onChange={(e) => setApkReleaseNotes(e.target.value)}
                  placeholder="Release notes (optional)"
                  className="dm-input h-10 px-3.5 rounded-xl text-xs sm:col-span-2"
                />
                <label className="sm:col-span-6 flex items-center gap-2 text-xs text-slate-200 cursor-pointer select-none py-1">
                  <input
                    type="checkbox"
                    checked={allowGuestLivePlayback}
                    onChange={(e) => setAllowGuestLivePlayback(e.target.checked)}
                    className="h-4 w-4 accent-[#0EA5E9]"
                  />
                  <span>Allow Guest viewers to watch DASTAAN M+ LIVE (Dramas &amp; Movies always require login)</span>
                </label>
                <div className="sm:col-span-6 flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={apkSaveBusy}
                    className="dm-pill-cta min-h-[38px] px-5 rounded-full font-semibold text-xs cursor-pointer"
                  >
                    {apkSaveBusy ? 'Saving...' : 'Save Official APK Link'}
                  </button>
                  {apkDownloadUrl.trim() && (
                    <button
                      type="button"
                      disabled={apkSaveBusy}
                      onClick={async () => {
                        setApkDownloadUrl('');
                        setApkSaveBusy(true);
                        try {
                          await apiFetch('/api/admin/settings/apk', {
                            method: 'PUT',
                            token: effectiveToken,
                            body: JSON.stringify({ apkDownloadUrl: '', apkVersion }),
                          });
                          showNotice('Cleared external APK download link.');
                          await loadAdminCatalog();
                          await loadApkStatus();
                          onCatalogUpdated();
                        } finally {
                          setApkSaveBusy(false);
                        }
                      }}
                      className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs text-white cursor-pointer"
                    >
                      Clear URL
                    </button>
                  )}
                </div>
              </form>
            </section>

            {/* Administrator Passcode Recovery & Security */}
            <section className="dm-card rounded-2xl p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <KeyRound className="h-4 w-4 text-[#0EA5E9]" />
                    <span>10-Digit Administrator Passcode Security</span>
                  </div>
                  <p className="text-xs text-[#C0C7C4]">
                    {hasCustomPasscode
                      ? `Passcode active${passcodeUpdatedAt ? ` · Updated ${new Date(passcodeUpdatedAt).toLocaleDateString()}` : ''}. Set a new 10+ digit passcode below if forgotten or rotating credentials.`
                      : 'No custom administrator passcode configured yet. Set a 10+ digit passcode for direct Owner sign-in fallback.'}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${
                    hasCustomPasscode
                      ? 'border-[#0EA5E9]/40 bg-[#0EA5E9]/15 text-[#38BDF8]'
                      : 'border-white/15 bg-white/5 text-[#C0C7C4]'
                  }`}
                >
                  {hasCustomPasscode ? 'Passcode Configured' : 'Not Configured'}
                </span>
              </div>
              <form onSubmit={handleResetOwnerPasscode} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="password"
                  required
                  minLength={10}
                  value={passcodeResetInput}
                  onChange={(e) => setPasscodeResetInput(e.target.value)}
                  placeholder="New 10+ digit passcode"
                  className="dm-input h-10 px-3.5 rounded-xl text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={10}
                  value={passcodeResetConfirm}
                  onChange={(e) => setPasscodeResetConfirm(e.target.value)}
                  placeholder="Confirm new passcode"
                  className="dm-input h-10 px-3.5 rounded-xl text-xs"
                />
                <button
                  type="submit"
                  disabled={passcodeResetBusy}
                  className="dm-pill-cta min-h-[40px] px-4 rounded-full font-semibold text-xs cursor-pointer"
                >
                  {passcodeResetBusy ? 'Saving...' : 'Set / Update Passcode'}
                </button>
              </form>
              {passcodeResetMsg && (
                <div
                  className={`rounded-xl px-3.5 py-2 text-xs border ${
                    passcodeResetMsg.ok
                      ? 'bg-[#0EA5E9]/10 border-[#0EA5E9]/35 text-[#38BDF8]'
                      : 'bg-red-500/10 border-red-500/35 text-red-200'
                  }`}
                >
                  {passcodeResetMsg.text}
                </div>
              )}
            </section>

            {/* Full Backup, Integrity Verification & Restore Dashboard */}
            <AdminBackupDashboard
              effectiveToken={effectiveToken}
              onRestored={async () => {
                await loadAdminCatalog();
                onCatalogUpdated();
              }}
              showNotice={showNotice}
              setErrorMsg={setErrorMsg}
            />

          </div>
        )}

        {/* 2. CONTENT MANAGEMENT */}
        {data && screen === 'admin_content' && (
          <div className="space-y-6 animate-dm-fade-up">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-white">
                Dramas & Movies Management
              </h1>
              <button
                type="button"
                onClick={() => setMetadataRecoveryOpen(true)}
                className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs font-semibold text-[#38BDF8] inline-flex items-center gap-2 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5 text-[#0EA5E9]" />
                <span>Fix Missing Details</span>
              </button>
            </div>

            {/* System 1 — Dedicated On-Air Drama Timing Calendar (strictly separate from LIVE Broadcast Schedule) */}
            <OnAirTimingCalendar
              adminToken={effectiveToken || ''}
              onFeedback={(msg) => showNotice(msg)}
            />

            {/* Complete Auto-Sync Engine (Dramas, Movies, OSTs & Promos > 2026-12-15) */}
            <section className="dm-card rounded-2xl p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <RefreshCw className={`h-4 w-4 text-[#0EA5E9] ${completeSyncBusy ? 'animate-spin' : ''}`} />
                    <span>Complete Auto-Sync (Dramas, Movies, OSTs &amp; Promos)</span>
                  </div>
                  <p className="text-xs text-[#C0C7C4]">
                    Retrieves complete Drama playlists, Movie playlists, OST playlists, Upcoming Drama Promos (&gt;= 2026-12-15), and Upcoming Episode Promos (&gt; 2026-12-24) — strictly excluding Shorts, recaps, redcaps, flashbacks, promotions, and highlights; undated promos go to Needs Review — with 5-worker concurrency, resumable server checkpoints, verified cast portraits, and automatic ON AIR / FINISHED / UPCOMING status updates.
                  </p>
                </div>
              </div>

              <form onSubmit={handleRunCompleteAutoSync} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <select
                    value={completeSyncMode}
                    onChange={(e) =>
                      setCompleteSyncMode(
                        e.target.value as 'catalog_all' | 'source_urls' | 'both'
                      )
                    }
                    className="dm-input h-10 px-3 rounded-xl text-xs"
                  >
                    <option value="catalog_all">Sync All Existing Catalog Items</option>
                    <option value="source_urls">Discover &amp; Sync from Channel / Playlist URLs</option>
                    <option value="both">Both (Discover URLs + Sync Catalog)</option>
                  </select>
                  <label className="inline-flex items-center gap-2 text-xs text-[#C0C7C4] px-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={completeSyncRefreshMeta}
                      onChange={(e) => setCompleteSyncRefreshMeta(e.target.checked)}
                      className="accent-[#0EA5E9]"
                    />
                    <span>Refresh Cast, Status &amp; Schedules</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-[#C0C7C4] px-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={completeSyncPublishNew}
                      onChange={(e) => setCompleteSyncPublishNew(e.target.checked)}
                      className="accent-[#0EA5E9]"
                    />
                    <span>Auto-Publish Synced Items</span>
                  </label>
                </div>

                {(completeSyncMode === 'source_urls' || completeSyncMode === 'both') && (
                  <textarea
                    rows={2}
                    value={completeSyncUrlsText}
                    onChange={(e) => setCompleteSyncUrlsText(e.target.value)}
                    placeholder="Paste authorized channel URL(s) or playlist URL(s), one per line (e.g. https://www.youtube.com/@HUMTV/playlists or playlist?list=...)"
                    className="dm-input w-full p-3 rounded-xl text-xs"
                  />
                )}

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    disabled={completeSyncBusy}
                    className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {completeSyncBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <RefreshCw className="h-4 w-4" />
                    )}
                    <span>
                      {completeSyncBusy ? 'Running Complete Auto-Sync...' : 'Run Complete Auto-Sync'}
                    </span>
                  </button>

                  {completeSyncJob?.status === 'running' && (
                    <button
                      type="button"
                      onClick={() => handlePauseCompleteAutoSync(completeSyncJob.jobId)}
                      className="min-h-[40px] px-4 rounded-full border border-[#C0C7C4]/40 bg-white/10 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      <span>Pause Sync</span>
                    </button>
                  )}

                  {completeSyncJob &&
                    (completeSyncJob.status === 'paused' ||
                      completeSyncJob.status === 'partial_error' ||
                      completeSyncJob.status === 'failed') &&
                    !completeSyncBusy && (
                      <button
                        type="button"
                        onClick={() => handleResumeCompleteAutoSync(completeSyncJob.jobId)}
                        className="min-h-[40px] px-4 rounded-full border border-[#0EA5E9]/50 bg-[#0EA5E9]/15 text-[#38BDF8] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        <span>Resume Saved Checkpoint</span>
                      </button>
                    )}

                  {completeSyncJob?.failedTasks &&
                    completeSyncJob.failedTasks.length > 0 &&
                    !completeSyncBusy && (
                      <button
                        type="button"
                        onClick={() => handleRetryFailedCompleteAutoSync(completeSyncJob.jobId)}
                        className="min-h-[40px] px-4 rounded-full border border-[#0EA5E9]/40 bg-[#0EA5E9]/15 text-[#38BDF8] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Retry Failed Items ({completeSyncJob.failedTasks.length})</span>
                      </button>
                    )}

                  {completeSyncJob && (
                    <span className="text-xs text-[#38BDF8] tabular-nums">
                      {completeSyncJob.phase} ({completeSyncJob.processedDramas}/
                      {completeSyncJob.totalDramas})
                      {typeof completeSyncJob.itemsPerMin === 'number' && completeSyncJob.itemsPerMin > 0
                        ? ` · ${completeSyncJob.itemsPerMin.toFixed(1)} items/min`
                        : ''}
                      {typeof completeSyncJob.etaSeconds === 'number' && completeSyncJob.etaSeconds > 0
                        ? ` · ETA ${Math.ceil(completeSyncJob.etaSeconds)}s`
                        : ''}
                    </span>
                  )}
                </div>
              </form>

              {completeSyncJob && (
                <div className="rounded-xl bg-[#0B172E] border border-white/10 p-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      {completeSyncJob.status === 'running'
                        ? `Syncing${completeSyncJob.currentChannel ? ` [${completeSyncJob.currentChannel}]` : ''}${completeSyncJob.currentCategory ? ` (${completeSyncJob.currentCategory.toUpperCase()})` : ''}: ${completeSyncJob.currentDramaTitle || completeSyncJob.phase}`
                        : `Complete Auto-Sync ${completeSyncJob.status.replace('_', ' ')}`}
                    </span>
                    <span className="text-[#38BDF8] tabular-nums">
                      +{completeSyncJob.dramasCreated} dramas ({completeSyncJob.dramasUpdated} updated) · +
                      {completeSyncJob.newEpisodesAdded} episodes · +{completeSyncJob.moviesCreated || 0} movies · +
                      {completeSyncJob.ostsCreated || 0} OSTs · +{completeSyncJob.promosCreated || 0} promos
                      {completeSyncJob.promosSkippedOld
                        ? ` (${completeSyncJob.promosSkippedOld} pre-cutoff promos excluded)`
                        : ''}
                      {' · '}
                      {completeSyncJob.skippedDuplicates} duplicates skipped
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#C0C7C4] tabular-nums">
                    <span>
                      Discovered:{' '}
                      <strong className="text-white">
                        {completeSyncJob.discoveredCount ?? completeSyncJob.totalDramas}
                      </strong>
                    </span>
                    <span>
                      Imported:{' '}
                      <strong className="text-[#38BDF8]">
                        {completeSyncJob.importedCount ??
                          completeSyncJob.dramasCreated +
                            (completeSyncJob.moviesCreated || 0) +
                            (completeSyncJob.ostsCreated || 0) +
                            (completeSyncJob.promosCreated || 0) +
                            completeSyncJob.newEpisodesAdded}
                      </strong>
                    </span>
                    <span>
                      Failed:{' '}
                      <strong
                        className={
                          (completeSyncJob.failedCount ?? completeSyncJob.failedTasks?.length ?? 0) > 0
                            ? 'text-red-300'
                            : 'text-white'
                        }
                      >
                        {completeSyncJob.failedCount ?? completeSyncJob.failedTasks?.length ?? 0}
                      </strong>
                    </span>
                    {completeSyncJob.lastSyncAt && (
                      <span>
                        Last sync: {new Date(completeSyncJob.lastSyncAt).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  {completeSyncJob.totalDramas > 0 && (
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#0EA5E9] transition-all duration-300"
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round(
                              (completeSyncJob.processedDramas / completeSyncJob.totalDramas) * 100
                            )
                          )}%`,
                        }}
                      />
                    </div>
                  )}
                  {completeSyncJob.results.length > 0 && (
                    <div className="max-h-48 overflow-y-auto space-y-1.5 pt-1">
                      {completeSyncJob.results.map((r, rIdx) => (
                        <div
                          key={r.dramaId ? `${r.dramaId}_${rIdx}` : `sync_err_${rIdx}_${r.title}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#060D1A]/50 border border-slate-500/15"
                        >
                          <span className="font-medium text-white truncate max-w-xs">
                            {r.title}
                          </span>
                          <span className="text-[11px] text-slate-300 tabular-nums">
                            {r.resultType ? `${r.resultType.toUpperCase()} · ` : ''}
                            {r.action} · +{r.newEpisodes}{' '}
                            {r.resultType === 'movie'
                              ? 'movies'
                              : r.resultType === 'ost'
                                ? 'tracks'
                                : r.resultType === 'promo'
                                  ? 'promos'
                                  : 'ep'}
                            {r.broadcastSchedule ? ` · ${r.broadcastSchedule}` : ''}
                            {r.error ? ` · ${r.error}` : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {completeSyncJob.errors.length > 0 && (
                    <div className="text-[11px] text-[#C0C7C4] space-y-0.5 pt-1">
                      {completeSyncJob.errors.slice(0, 4).map((err, idx) => (
                        <p key={idx}>{err}</p>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Official Verified Metadata Lookup Helper */}
            <section className="dm-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-white shrink-0">
                  <Search className="h-4 w-4 text-[#0EA5E9]" />
                  <span>Official Metadata & Cast Photo Lookup</span>
                </div>
                <input
                  value={metaQuery}
                  onChange={(e) => setMetaQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleMetadataLookup();
                    }
                  }}
                  placeholder={`Search verified ${contentType === 'movie' ? 'movie' : 'drama'} metadata, cast photos, director & producer...`}
                  className="dm-input flex-1 h-10 px-3.5 rounded-xl text-xs"
                />
                <button
                  type="button"
                  disabled={metaBusy}
                  onClick={handleMetadataLookup}
                  className="dm-row-btn min-h-[40px] px-4 rounded-full text-xs font-semibold text-[#38BDF8] whitespace-nowrap cursor-pointer"
                >
                  {metaBusy ? 'Verifying...' : 'Lookup Verified Metadata'}
                </button>
              </div>
              {metaNotice && <p className="text-xs text-[#C0C7C4]">{metaNotice}</p>}
              {metaResults.length > 0 && (
                <div className="grid grid-cols-1 gap-3 pt-1">
                  {metaResults.map((res) => (
                    <div
                      key={res.tmdbId}
                      className="p-3.5 rounded-xl bg-[#060D1A]/65 border border-sky-500/25 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          {res.posterUrl && (
                            <img
                              src={res.posterUrl}
                              alt={res.title}
                              referrerPolicy="no-referrer"
                              className="w-14 h-20 rounded-lg object-contain bg-[#060D1A] shrink-0 border border-slate-500/20"
                            />
                          )}
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-semibold text-white">{res.title}</p>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                  res.matchConfidence === 'exact'
                                    ? 'bg-[#0EA5E9]/20 text-[#38BDF8] border border-[#0EA5E9]/35'
                                    : 'bg-white/10 text-[#E5E7EB] border border-white/20'
                                }`}
                              >
                                {res.matchConfidence === 'exact' ? 'Exact Match' : 'Verified Candidate'}
                              </span>
                              {res.sourcesUsed && res.sourcesUsed.length > 0 && (
                                <span className="text-[10px] text-slate-400">
                                  {res.sourcesUsed.join(' + ')}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-300">
                              {res.releaseDate || 'Release date unknown'}
                              {res.channelOrStudio ? ` · ${res.channelOrStudio}` : ''}
                              {res.genres.length > 0 ? ` · ${res.genres.slice(0, 3).join(', ')}` : ''}
                            </p>
                            {(res.director || res.producer) && (
                              <p className="text-[11px] text-slate-300">
                                {res.director ? `Director: ${res.director}` : ''}
                                {res.director && res.producer ? ' · ' : ''}
                                {res.producer ? `Producer: ${res.producer}` : ''}
                              </p>
                            )}
                            {res.description && (
                              <p className="text-[11px] text-slate-400 line-clamp-2">{res.description}</p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => applyTmdbResult(res)}
                          className="dm-pill-cta px-4 py-2 rounded-full font-semibold text-xs shrink-0 cursor-pointer self-start"
                        >
                          Apply Verified Data
                        </button>
                      </div>

                      {res.cast.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-[#38BDF8] font-semibold">
                              Verified Cast ({res.cast.length}
                              {res.cast.filter((c) => Boolean(c.imageUrl)).length > 0
                                ? ` · ${res.cast.filter((c) => Boolean(c.imageUrl)).length} portraits`
                                : ' · portraits unavailable'}
                              )
                            </span>
                            {res.verificationNote && (
                              <span className="text-slate-400 truncate max-w-md">
                                {res.verificationNote}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
                            {res.cast.slice(0, 12).map((actor, aIdx) => {
                              const stageKey = `${res.tmdbId}_${aIdx}`;
                              const actorPhotoSrc = getCastImageSrc(
                                actor.imageUrl,
                                lookupCastStages[stageKey]
                              );
                              return (
                                <div
                                  key={`${actor.name}_${aIdx}`}
                                  className="flex items-center gap-2 p-1.5 rounded-lg bg-[#060D1A]/50 border border-slate-500/15 min-w-0"
                                >
                                  <div className="h-8 w-8 rounded-full bg-[#0EA5E9]/15 border border-[#0EA5E9]/30 overflow-hidden flex items-center justify-center shrink-0">
                                    {actorPhotoSrc ? (
                                      <img
                                        src={actorPhotoSrc}
                                        alt={actor.name}
                                        referrerPolicy="no-referrer"
                                        onError={() =>
                                          setLookupCastStages((prev) => ({
                                            ...prev,
                                            [stageKey]: getNextImageLoadStage(
                                              actor.imageUrl,
                                              prev[stageKey]
                                            ),
                                          }))
                                        }
                                        className="h-full w-full object-cover object-top"
                                      />
                                    ) : (
                                      <span className="text-[10px] font-bold text-[#38BDF8]">
                                        {actor.name
                                          .split(/\s+/)
                                          .slice(0, 2)
                                          .map((s) => s[0])
                                          .join('')
                                          .toUpperCase()}
                                      </span>
                                    )}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-medium text-white truncate">
                                      {actor.name}
                                    </p>
                                    {actor.role && (
                                      <p className="text-[10px] text-slate-400 truncate">
                                        {actor.role}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <p className="text-[11px] text-[#C0C7C4]">
                          Verified title matched, but verified cast information is unavailable from official sources.
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Home Screen Hero Banner Manager */}
            {(() => {
              const effectiveBannerIds = Array.from(
                new Set(
                  Array.isArray(data.bannerDramaIds)
                    ? data.bannerDramaIds.filter((id) => data.content.some((c) => c.id === id))
                    : data.content.filter((c) => c.isFeatured).map((c) => c.id)
                )
              );
              const qBanner = bannerSearchApplied.trim().toLowerCase();
              const dramaCount = data.content.filter((c) => c.type === 'drama').length;
              const movieCount = data.content.filter((c) => c.type === 'movie').length;

              const filteredCandidates = data.content
                .filter((c) => {
                  if (bannerTab === 'drama' && c.type !== 'drama') return false;
                  if (bannerTab === 'movie' && c.type !== 'movie') return false;
                  if (bannerTab === 'banners' && !effectiveBannerIds.includes(c.id)) return false;
                  if (!qBanner) return true;
                  return (
                    c.title.toLowerCase().includes(qBanner) ||
                    (c.channelOrStudio || '').toLowerCase().includes(qBanner)
                  );
                })
                .slice(0, 40);

              return (
                <section className="dm-card rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Star className="h-4 w-4 text-[#0EA5E9]" />
                        <span>Home Screen Hero Banner Manager ({effectiveBannerIds.length})</span>
                      </div>
                      <p className="text-xs text-slate-400">
                        Only the dramas or movies selected here appear in the Home Screen Hero Banner.
                      </p>
                    </div>
                  </div>

                  {/* Tabs: Dramas | Movies | Banners */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          { id: 'drama', label: `Dramas (${dramaCount})` },
                          { id: 'movie', label: `Movies (${movieCount})` },
                          { id: 'banners', label: `Banners (${effectiveBannerIds.length})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setBannerTab(tab.id)}
                          className={`min-h-[36px] px-4 rounded-full text-xs font-semibold cursor-pointer ${
                            bannerTab === tab.id ? 'dm-pill-cta' : 'dm-row-btn text-slate-300'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {/* Working Search Input + Search Button */}
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <input
                        type="text"
                        value={bannerSearchInput}
                        onChange={(e) => {
                          setBannerSearchInput(e.target.value);
                          setBannerSearchApplied(e.target.value);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            setBannerSearchApplied(bannerSearchInput);
                          }
                        }}
                        placeholder="Search dramas or movies..."
                        className="dm-input h-9 px-3 rounded-xl text-xs flex-1 sm:w-56"
                      />
                      <button
                        type="button"
                        onClick={() => setBannerSearchApplied(bannerSearchInput)}
                        className="dm-pill-cta h-9 px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Search className="h-3.5 w-3.5" />
                        <span>Search</span>
                      </button>
                      {bannerSearchInput && (
                        <button
                          type="button"
                          onClick={() => {
                            setBannerSearchInput('');
                            setBannerSearchApplied('');
                          }}
                          className="dm-row-btn h-9 px-2.5 rounded-xl text-xs text-slate-300 cursor-pointer"
                          aria-label="Clear banner search"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Candidates / Active Banner List */}
                  {bannerTab !== 'banners' ? (
                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                      {filteredCandidates.length === 0 ? (
                        <p className="text-xs text-slate-400 py-3 text-center">
                          No matching {bannerTab === 'drama' ? 'dramas' : 'movies'} found.
                        </p>
                      ) : (
                        filteredCandidates.map((item) => {
                          const inBanner = effectiveBannerIds.includes(item.id);
                          return (
                            <div
                              key={item.id}
                              className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#060D1A]/55 border border-sky-500/15"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {item.posterUrl ? (
                                  <img
                                    src={item.posterUrl}
                                    alt={item.title}
                                    referrerPolicy="no-referrer"
                                    className="w-10 aspect-[2/3] rounded-md object-contain shrink-0 bg-[#060D1A]"
                                  />
                                ) : (
                                  <div className="w-10 aspect-[2/3] rounded-md bg-[#060D1A]/80 border border-slate-600/30 flex items-center justify-center shrink-0">
                                    <Tv className="h-4 w-4 text-slate-500" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white truncate">
                                    {item.title}
                                  </p>
                                  <p className="text-[11px] text-slate-400 truncate">
                                    {item.channelOrStudio || item.type} ·{' '}
                                    {item.releaseStatus.replace('_', ' ').toUpperCase()} ·{' '}
                                    {item.isPublished ? 'Published' : 'Unpublished'}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={bannerBusy}
                                onClick={() => {
                                  const next = inBanner
                                    ? effectiveBannerIds.filter((x) => x !== item.id)
                                    : [...effectiveBannerIds, item.id];
                                  handleSaveBanners(next);
                                }}
                                className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold shrink-0 cursor-pointer ${
                                  inBanner
                                    ? 'bg-red-500/20 border border-red-500/40 text-red-200 hover:bg-red-500/30'
                                    : 'dm-pill-cta'
                                }`}
                              >
                                {inBanner ? 'Remove' : 'Add to Banner'}
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  ) : effectiveBannerIds.length === 0 ? (
                    <p className="text-xs text-slate-400 py-3 text-center">
                      No Home Screen banners selected yet. Switch to the Dramas or Movies tab to add banners.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {effectiveBannerIds.map((id, bIdx) => {
                        const bItem = data.content.find((c) => c.id === id);
                        if (!bItem) return null;
                        if (
                          qBanner &&
                          !bItem.title.toLowerCase().includes(qBanner) &&
                          !(bItem.channelOrStudio || '').toLowerCase().includes(qBanner)
                        ) {
                          return null;
                        }
                        return (
                          <div
                            key={id}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#060D1A]/55 border border-sky-500/20"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="text-xs font-mono text-[#38BDF8] w-5 text-center shrink-0">
                                {bIdx + 1}
                              </span>
                              {bItem.posterUrl ? (
                                <img
                                  src={bItem.posterUrl}
                                  alt={bItem.title}
                                  referrerPolicy="no-referrer"
                                  className="w-10 aspect-[2/3] rounded-md object-contain shrink-0 bg-[#060D1A]"
                                />
                              ) : (
                                <div className="w-10 aspect-[2/3] rounded-md bg-[#060D1A]/80 border border-slate-600/30 flex items-center justify-center shrink-0">
                                  <Tv className="h-4 w-4 text-slate-500" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {bItem.title}
                                </p>
                                <p className="text-[11px] text-slate-400 truncate">
                                  {bItem.channelOrStudio || bItem.type} ·{' '}
                                  {bItem.releaseStatus.replace('_', ' ').toUpperCase()} ·{' '}
                                  {bItem.isPublished ? 'Published' : 'Unpublished'}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={bannerBusy || bIdx === 0}
                                onClick={() => {
                                  const next = [...effectiveBannerIds];
                                  [next[bIdx - 1], next[bIdx]] = [next[bIdx], next[bIdx - 1]];
                                  handleSaveBanners(next);
                                }}
                                aria-label="Move banner up"
                                className="p-1.5 rounded-lg border border-slate-400/20 text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={bannerBusy || bIdx === effectiveBannerIds.length - 1}
                                onClick={() => {
                                  const next = [...effectiveBannerIds];
                                  [next[bIdx + 1], next[bIdx]] = [next[bIdx], next[bIdx + 1]];
                                  handleSaveBanners(next);
                                }}
                                aria-label="Move banner down"
                                className="p-1.5 rounded-lg border border-slate-400/20 text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={bannerBusy}
                                onClick={() =>
                                  handleSaveBanners(effectiveBannerIds.filter((x) => x !== id))
                                }
                                aria-label="Remove from banner"
                                className="p-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/15 cursor-pointer"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })()}

            <form
              onSubmit={handleSaveContent}
              className="dm-card rounded-2xl p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-base text-white">
                  {editingContentId
                    ? 'Edit Content Details'
                    : 'Add & Publish New Drama or Movie'}
                </h2>
                {editingContentId && (
                  <button
                    type="button"
                    onClick={resetContentForm}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              {/* Sticky/Visible Live Poster & Backdrop Preview (Prevents stretching or hiding during edits) */}
              {(posterUrl || backdropUrl || editingContentId) && (
                <div className="flex flex-wrap items-center gap-4 p-3.5 rounded-xl bg-[#060D1A]/55 border border-sky-500/20">
                  <div className="w-16 sm:w-20 aspect-[2/3] rounded-lg overflow-hidden bg-[#060D1A] border border-sky-500/30 shrink-0 flex items-center justify-center">
                    {posterUrl ? (
                      <img
                        src={posterUrl}
                        alt={title || 'Drama Poster'}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain bg-[#060D1A]"
                      />
                    ) : (
                      <Tv className="h-5 w-5 text-slate-600" />
                    )}
                  </div>
                  <div className="w-32 sm:w-40 aspect-video rounded-lg overflow-hidden bg-[#060D1A] border border-slate-500/25 shrink-0 flex items-center justify-center">
                    {backdropUrl || posterUrl ? (
                      <img
                        src={backdropUrl || posterUrl}
                        alt={title || 'Backdrop'}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-contain bg-[#060D1A]"
                      />
                    ) : (
                      <Film className="h-5 w-5 text-slate-600" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold text-[#38BDF8]">
                      Live Poster &amp; Backdrop Preview
                    </p>
                    <p className="text-xs text-white font-medium truncate">
                      {title || 'Untitled Drama / Movie'}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      Original uncropped proportions preserved (no stretching or zoom).
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                <select
                  value={contentType}
                  onChange={(e) => setContentType(e.target.value as 'drama' | 'movie' | 'ost')}
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                >
                  <option value="drama">Drama Series</option>
                  <option value="movie">Movie</option>
                  <option value="ost">Original Soundtrack (OST)</option>
                </select>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Official Title *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={channelOrStudio}
                  onChange={(e) => setChannelOrStudio(e.target.value)}
                  placeholder="Channel / Production Studio"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={director}
                  onChange={(e) => setDirector(e.target.value)}
                  placeholder="Verified Director(s)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                  placeholder="Verified Producer(s)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  required
                  value={sourceReference}
                  onChange={(e) => setSourceReference(e.target.value)}
                  placeholder="Official Verification Source URL / Press Note *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <select
                  value={releaseStatus}
                  onChange={(e) => {
                    const next = e.target.value as ReleaseStatus;
                    setReleaseStatus(next);
                    if (
                      next === 'on_air' ||
                      next === 'releasing_today' ||
                      next === 'finished' ||
                      next === 'released'
                    ) {
                      setTitleConfirmed(true);
                    }
                    if (next !== 'on_air' && next !== 'releasing_today' && next !== 'released') {
                      setBroadcastSchedule('');
                    }
                  }}
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                >
                  <option value="on_air">ON AIR (Currently Airing / Streaming)</option>
                  <option value="finished">FINISHED (Completed Series / Movie)</option>
                  <option value="upcoming">UPCOMING (Announced / Coming Soon)</option>
                  <option value="releasing_today">Releasing Today</option>
                  <option value="delayed">Delayed</option>
                  <option value="coming_soon">Coming Soon</option>
                  <option value="released">Released (Legacy On Air)</option>
                </select>

                {/* Dynamic release date field */}
                <div className="space-y-1">
                  <input
                    type="date"
                    value={releaseDate}
                    onChange={(e) => {
                      setReleaseDate(e.target.value);
                      if (
                        e.target.value &&
                        (releaseStatus === 'on_air' ||
                          releaseStatus === 'finished' ||
                          releaseStatus === 'released')
                      ) {
                        setReleaseDateConfirmed(true);
                      }
                    }}
                    title={
                      releaseStatus === 'on_air' ||
                      releaseStatus === 'finished' ||
                      releaseStatus === 'released'
                        ? 'Original Release Date (optional)'
                        : 'Confirmed Upcoming / Release Date'
                    }
                    className="w-full h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                  />
                  <span className="block text-[10px] text-[#C0C0C0] px-1">
                    {releaseStatus === 'on_air' ||
                    releaseStatus === 'finished' ||
                    releaseStatus === 'released'
                      ? 'Original release date (optional)'
                      : 'Confirmed future release date (if announced)'}
                  </span>
                </div>

                <input
                  type="number"
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(e.target.value)}
                  placeholder="Confirmed Duration (min)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  value={genresText}
                  onChange={(e) => setGenresText(e.target.value)}
                  placeholder="Genres (comma-separated)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <div className="flex items-center gap-1.5">
                  {posterUrl.trim() && (
                    <div className="h-10 w-7 rounded-md overflow-hidden border border-white/15 bg-[#04101F] shrink-0">
                      <img
                        src={posterUrl.trim()}
                        alt="Poster preview"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                  <input
                    value={posterUrl}
                    onChange={(e) => setPosterUrl(e.target.value)}
                    placeholder="Poster Image URL (direct JPG/PNG/WebP)"
                    className="h-10 flex-1 min-w-0 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={importingMediaKind !== null || !posterUrl.trim() || posterUrl.trim().startsWith('/api/media/files/')}
                    onClick={async () => {
                      const targetUrl = posterUrl.trim();
                      if (!targetUrl) return;
                      setImportingMediaKind('poster');
                      setErrorMsg(null);
                      try {
                        const result = await importOwnerImageUrl(targetUrl, 'poster', effectiveToken);
                        if (!result.ok || !result.url) {
                          setErrorMsg(result.error || 'Could not import poster URL.');
                        } else {
                          setPosterUrl(result.url);
                          showNotice(result.message || 'Poster saved permanently.');
                        }
                      } catch {
                        setErrorMsg('Network error importing poster URL.');
                      } finally {
                        setImportingMediaKind(null);
                      }
                    }}
                    className="h-10 px-2.5 rounded-xl bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    {importingMediaKind === 'poster' ? 'Saving...' : posterUrl.trim().startsWith('/api/media/files/') ? 'Saved' : 'Save URL'}
                  </button>
                  <label
                    className={`h-10 px-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                      importingMediaKind !== null ? 'opacity-40 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{importingMediaKind === 'upload_poster' ? 'Uploading...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,image/avif"
                      disabled={importingMediaKind !== null}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setImportingMediaKind('upload_poster');
                        setErrorMsg(null);
                        try {
                          const result = await uploadOwnerImageFile(file, 'poster', effectiveToken);
                          if (!result.ok || !result.url) {
                            setErrorMsg(result.error || 'Could not upload poster file.');
                          } else {
                            setPosterUrl(result.url);
                            showNotice(result.message || 'Poster uploaded permanently.');
                          }
                        } catch {
                          setErrorMsg('Network error uploading poster file.');
                        } finally {
                          setImportingMediaKind(null);
                        }
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
                <div className="flex items-center gap-1.5">
                  {backdropUrl.trim() && (
                    <div className="h-10 w-14 rounded-md overflow-hidden border border-white/15 bg-[#04101F] shrink-0">
                      <img
                        src={backdropUrl.trim()}
                        alt="Backdrop preview"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                  <input
                    value={backdropUrl}
                    onChange={(e) => setBackdropUrl(e.target.value)}
                    placeholder="Backdrop / Cover Image URL (direct JPG/PNG/WebP)"
                    className="h-10 flex-1 min-w-0 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={importingMediaKind !== null || !backdropUrl.trim() || backdropUrl.trim().startsWith('/api/media/files/')}
                    onClick={async () => {
                      const targetUrl = backdropUrl.trim();
                      if (!targetUrl) return;
                      setImportingMediaKind('backdrop');
                      setErrorMsg(null);
                      try {
                        const result = await importOwnerImageUrl(targetUrl, 'backdrop', effectiveToken);
                        if (!result.ok || !result.url) {
                          setErrorMsg(result.error || 'Could not import backdrop URL.');
                        } else {
                          setBackdropUrl(result.url);
                          showNotice(result.message || 'Backdrop saved permanently.');
                        }
                      } catch {
                        setErrorMsg('Network error importing backdrop URL.');
                      } finally {
                        setImportingMediaKind(null);
                      }
                    }}
                    className="h-10 px-2.5 rounded-xl bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[11px] font-semibold text-[#7DD3FC] whitespace-nowrap disabled:opacity-40 cursor-pointer"
                  >
                    {importingMediaKind === 'backdrop' ? 'Saving...' : backdropUrl.trim().startsWith('/api/media/files/') ? 'Saved' : 'Save URL'}
                  </button>
                  <label
                    className={`h-10 px-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-[11px] font-semibold text-emerald-200 whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                      importingMediaKind !== null ? 'opacity-40 pointer-events-none' : ''
                    }`}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{importingMediaKind === 'upload_backdrop' ? 'Uploading...' : 'Upload'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,image/avif"
                      disabled={importingMediaKind !== null}
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setImportingMediaKind('upload_backdrop');
                        setErrorMsg(null);
                        try {
                          const result = await uploadOwnerImageFile(file, 'backdrop', effectiveToken);
                          if (!result.ok || !result.url) {
                            setErrorMsg(result.error || 'Could not upload backdrop file.');
                          } else {
                            setBackdropUrl(result.url);
                            showNotice(result.message || 'Backdrop uploaded permanently.');
                          }
                        } catch {
                          setErrorMsg('Network error uploading backdrop file.');
                        } finally {
                          setImportingMediaKind(null);
                        }
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
                <input
                  value={teaserUrl}
                  onChange={(e) => setTeaserUrl(e.target.value)}
                  placeholder="Official Teaser URL (optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  value={audioLangsText}
                  onChange={(e) => setAudioLangsText(e.target.value)}
                  placeholder="Audio Languages"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  value={subLangsText}
                  onChange={(e) => setSubLangsText(e.target.value)}
                  placeholder="Subtitle Languages"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                {contentType === 'drama' && (
                  <div className="sm:col-span-2 lg:col-span-3 rounded-xl bg-[#060D1A]/75 border border-white/15 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-[#19BDF2]">
                        Weekly Broadcast Schedule (Monday–Sunday) — saved even if drama is not On Air
                      </p>
                      {weeklySchedule.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setWeeklySchedule([])}
                          className="text-[10px] text-red-300 hover:underline cursor-pointer"
                        >
                          Clear schedule
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                      {(
                        [
                          'Monday',
                          'Tuesday',
                          'Wednesday',
                          'Thursday',
                          'Friday',
                          'Saturday',
                          'Sunday',
                        ] as WeeklyDayName[]
                      ).map((day) => {
                        const existing = weeklySchedule.find((w) => w.day === day);
                        const checked = Boolean(existing);
                        return (
                          <div
                            key={day}
                            className={`rounded-lg border p-2 space-y-1.5 transition-colors ${
                              checked
                                ? 'bg-[#19BDF2]/15 border-[#19BDF2]/60'
                                : 'bg-[#04101F]/70 border-white/10'
                            }`}
                          >
                            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-white cursor-pointer">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setWeeklySchedule((prev) => [
                                      ...prev.filter((w) => w.day !== day),
                                      { day, time: '8:00 PM' },
                                    ]);
                                  } else {
                                    setWeeklySchedule((prev) => prev.filter((w) => w.day !== day));
                                  }
                                }}
                                className="accent-[#19BDF2]"
                              />
                              <span>{day.slice(0, 3)}</span>
                            </label>
                            {checked && (
                              <input
                                value={existing?.time || ''}
                                onChange={(e) =>
                                  setWeeklySchedule((prev) =>
                                    prev.map((w) =>
                                      w.day === day ? { ...w, time: e.target.value } : w
                                    )
                                  )
                                }
                                placeholder="8:00 PM"
                                className="w-full h-7 px-1.5 rounded bg-[#071426] border border-white/15 text-[10px] text-white"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                {(contentType === 'drama' || contentType === 'ost') && (
                  <input
                    value={linkedPlaylistUrl}
                    onChange={(e) => setLinkedPlaylistUrl(e.target.value)}
                    placeholder="Linked Official YouTube Playlist URL (for Auto Sync)"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                  />
                )}
                <input
                  type="number"
                  min={0}
                  value={introStartSeconds}
                  onChange={(e) => setIntroStartSeconds(e.target.value)}
                  placeholder="Intro Start (sec, optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={introEndSeconds}
                  onChange={(e) => setIntroEndSeconds(e.target.value)}
                  placeholder="Intro End (sec, optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  type="datetime-local"
                  value={scheduledPublishAt}
                  onChange={(e) => setScheduledPublishAt(e.target.value)}
                  title="Schedule Publish"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  type="datetime-local"
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                  title="Content Expiry"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
              </div>

              {/* Video Source Management Block */}
              <div
                ref={contentSourceSectionRef}
                className="rounded-xl bg-[#060D1A]/40 border border-sky-500/20 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Video className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Video Source Configuration (Movies / Direct Play)</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCfPickerTarget('content');
                        loadCloudflareLibrary();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 text-xs font-semibold text-[#0EA5E9] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>Browse Cloudflare Library</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        validateSourceNow(
                          { kind: videoKind, url: videoUrl, cloudflareVideoId: videoCfId },
                          setContentValidation
                        )
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-400/25 text-xs text-white hover:bg-white/5 cursor-pointer"
                    >
                      Validate Source
                    </button>
                    {(videoUrl.trim() || videoCfId.trim()) && (
                      <button
                        type="button"
                        onClick={() =>
                          openLivePreview({
                            title: title || 'Draft Stream Preview',
                            badge: `${contentType.toUpperCase()} · ${releaseStatus}`,
                            description,
                            sourceReference,
                            playerTarget: {
                              contentId: editingContentId || 'preview_draft',
                              title: title || 'Draft Stream Preview',
                              subtitle: channelOrStudio,
                              source: {
                                kind:
                                  videoCfId.trim() && !videoUrl.trim()
                                    ? 'cloudflare_stream'
                                    : videoKind,
                                url: videoUrl.trim(),
                                ...(videoCfId.trim() ? { cloudflareVideoId: videoCfId.trim() } : {}),
                                availableQualities: ['auto'],
                                subtitles: [],
                                audioTracks: [],
                              },
                            },
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#0EA5E9] text-[#041122] font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Test Play</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={videoKind}
                    onChange={(e) => setVideoKind(e.target.value as MediaSourceConfig['kind'])}
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  >
                    <option value="cloudflare_stream">Cloudflare Stream (UID / HLS)</option>
                    <option value="hls">Authorized HLS (.m3u8)</option>
                    <option value="mp4">Authorized MP4</option>
                    <option value="embed">Permitted Official Embed</option>
                    <option value="none">None / Coming Soon</option>
                  </select>
                  <input
                    value={videoCfId}
                    onChange={(e) => setVideoCfId(e.target.value)}
                    placeholder="Cloudflare Stream Video ID (32-hex UID)"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs font-mono text-white"
                  />
                  <input
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder="Playback URL (.m3u8 / .mp4 / embed)"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  />
                </div>
                {renderValidationBadge(contentValidation)}
              </div>

              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Verified synopsis / description..."
                className="w-full p-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
              />

              {/* Interactive Verified Cast Members Editor (Preserves Poster & Prevents Mobile Auto-Zoom) */}
              <div className="rounded-xl bg-[#060D1A]/40 border border-sky-500/20 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Users className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Cast Members &amp; Photos ({castMembers.length})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowBulkCastText((s) => !s)}
                      className="px-3 py-1.5 rounded-lg border border-slate-400/25 text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      {showBulkCastText ? 'Hide Bulk Text' : 'Paste Bulk Cast List'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        applyCastList([...castMembers, { name: '', role: '', imageUrl: '' }])
                      }
                      className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 text-xs font-semibold text-[#38BDF8] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Cast Member</span>
                    </button>
                  </div>
                </div>

                {showBulkCastText && (
                  <textarea
                    rows={3}
                    value={castText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCastText(val);
                      setCastMembers(parseCastInput(val));
                    }}
                    placeholder="Verified Cast (one per line: Actor Name | Role | Photo URL)"
                    className="w-full p-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  />
                )}

                {castMembers.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No cast members added yet. Use Lookup Verified Metadata above or click Add Cast Member.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    {castMembers.map((member, cIdx) => {
                      const initials = member.name
                        .trim()
                        .split(/\s+/)
                        .slice(0, 2)
                        .map((s) => s[0])
                        .join('')
                        .toUpperCase();
                      return (
                        <div
                          key={cIdx}
                          className="p-2.5 rounded-xl bg-[#060D1A]/60 border border-slate-500/20 flex flex-col sm:flex-row sm:items-center gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 shrink-0">
                            <div className="h-11 w-11 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 overflow-hidden flex items-center justify-center shrink-0">
                              {(() => {
                                const castSrc = getCastImageSrc(
                                  member.imageUrl,
                                  formCastStages[cIdx]
                                );
                                if (castSrc) {
                                  return (
                                    <img
                                      src={castSrc}
                                      alt={member.name}
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setFormCastStages((prev) => ({
                                          ...prev,
                                          [cIdx]: getNextImageLoadStage(
                                            member.imageUrl,
                                            prev[cIdx]
                                          ),
                                        }))
                                      }
                                      className="h-full w-full object-cover object-top"
                                    />
                                  );
                                }
                                return (
                                  <span className="text-[11px] font-bold text-[#38BDF8]">
                                    {initials || '#'}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>
                          <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              value={member.name}
                              onChange={(e) => {
                                const next = castMembers.map((m, i) =>
                                  i === cIdx ? { ...m, name: e.target.value } : m
                                );
                                applyCastList(next);
                              }}
                              placeholder="Actor Name *"
                              className="h-9 px-2.5 rounded-lg bg-[#060D1A]/75 border border-slate-400/20 text-xs text-white"
                            />
                            <input
                              value={member.role || ''}
                              onChange={(e) => {
                                const next = castMembers.map((m, i) =>
                                  i === cIdx ? { ...m, role: e.target.value } : m
                                );
                                applyCastList(next);
                              }}
                              placeholder="Character / Role"
                              className="h-9 px-2.5 rounded-lg bg-[#060D1A]/75 border border-slate-400/20 text-xs text-white"
                            />
                            <div className="flex items-center gap-1.5 min-w-0">
                              <input
                                value={member.imageUrl || ''}
                                onChange={(e) => {
                                  const next = castMembers.map((m, i) =>
                                    i === cIdx ? { ...m, imageUrl: e.target.value } : m
                                  );
                                  applyCastList(next);
                                  setFormCastStages((prev) => ({ ...prev, [cIdx]: 'direct' }));
                                }}
                                placeholder="Photo URL (JPG/PNG/WebP)"
                                className="h-9 flex-1 min-w-0 px-2.5 rounded-lg bg-[#060D1A]/75 border border-slate-400/20 text-xs text-slate-200"
                              />
                              <button
                                type="button"
                                disabled={
                                  importingMediaKind !== null ||
                                  !(member.imageUrl || '').trim() ||
                                  (member.imageUrl || '').trim().startsWith('/api/media/files/')
                                }
                                onClick={async () => {
                                  const targetUrl = (member.imageUrl || '').trim();
                                  if (!targetUrl) return;
                                  setImportingMediaKind(`cast_${cIdx}`);
                                  setErrorMsg(null);
                                  try {
                                    const result = await importOwnerImageUrl(targetUrl, 'cast', effectiveToken);
                                    if (!result.ok || !result.url) {
                                      setErrorMsg(result.error || 'Could not validate cast photo URL.');
                                    } else {
                                      const next = castMembers.map((m, i) =>
                                        i === cIdx ? { ...m, imageUrl: result.url } : m
                                      );
                                      applyCastList(next);
                                      setFormCastStages((prev) => ({ ...prev, [cIdx]: 'direct' }));
                                      showNotice(result.message || 'Cast photo validated and stored permanently.');
                                    }
                                  } catch {
                                    setErrorMsg('Network error importing cast photo URL.');
                                  } finally {
                                    setImportingMediaKind(null);
                                  }
                                }}
                                className="h-9 px-2 rounded-lg bg-[#0F76B8]/30 hover:bg-[#0F76B8]/50 border border-[#38BDF8]/40 text-[10px] font-semibold text-[#7DD3FC] whitespace-nowrap disabled:opacity-40 cursor-pointer"
                              >
                                {importingMediaKind === `cast_${cIdx}`
                                  ? '...'
                                  : (member.imageUrl || '').trim().startsWith('/api/media/files/')
                                    ? 'Saved'
                                    : 'Save URL'}
                              </button>
                              <label
                                className={`h-9 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-[10px] font-semibold text-emerald-200 whitespace-nowrap inline-flex items-center gap-1 cursor-pointer ${
                                  importingMediaKind !== null ? 'opacity-40 pointer-events-none' : ''
                                }`}
                                title="Upload portrait image file"
                              >
                                <Upload className="h-3 w-3" />
                                <span>{importingMediaKind === `upload_cast_${cIdx}` ? '...' : 'Upload'}</span>
                                <input
                                  type="file"
                                  accept="image/jpeg,image/jpg,image/png,image/webp,image/gif,image/avif"
                                  disabled={importingMediaKind !== null}
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    setImportingMediaKind(`upload_cast_${cIdx}`);
                                    setErrorMsg(null);
                                    try {
                                      const result = await uploadOwnerImageFile(file, 'cast', effectiveToken);
                                      if (!result.ok || !result.url) {
                                        setErrorMsg(result.error || 'Could not upload cast photo.');
                                      } else {
                                        const next = castMembers.map((m, i) =>
                                          i === cIdx ? { ...m, imageUrl: result.url } : m
                                        );
                                        applyCastList(next);
                                        setFormCastStages((prev) => ({ ...prev, [cIdx]: 'direct' }));
                                        showNotice(result.message || 'Cast photo uploaded permanently.');
                                      }
                                    } catch {
                                      setErrorMsg('Network error uploading cast photo.');
                                    } finally {
                                      setImportingMediaKind(null);
                                    }
                                  }}
                                  className="sr-only"
                                />
                              </label>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              applyCastList(castMembers.filter((_, i) => i !== cIdx))
                            }
                            aria-label="Remove cast member"
                            className="p-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/15 self-end sm:self-center shrink-0 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-slate-300">
                {releaseStatus !== 'on_air' &&
                  releaseStatus !== 'finished' &&
                  releaseStatus !== 'released' && (
                    <>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={titleConfirmed}
                          onChange={(e) => setTitleConfirmed(e.target.checked)}
                          className="accent-[#0EA5E9]"
                        />
                        <span>Title Confirmed (uncheck to show Coming Soon)</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={releaseDateConfirmed}
                          onChange={(e) => setReleaseDateConfirmed(e.target.checked)}
                          className="accent-[#0EA5E9]"
                        />
                        <span>Upcoming Release Date Confirmed</span>
                      </label>
                    </>
                  )}
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isFeatured}
                    onChange={(e) => setIsFeatured(e.target.checked)}
                    className="accent-[#0EA5E9]"
                  />
                  <span>Show on Home Screen Banner</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isTrending}
                    onChange={(e) => setIsTrending(e.target.checked)}
                    className="accent-[#0EA5E9]"
                  />
                  <span>Trending</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isRecommended}
                    onChange={(e) => setIsRecommended(e.target.checked)}
                    className="accent-[#19BDF2]"
                  />
                  <span>Recommended</span>
                </label>
                {!editingContentId && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#19BDF2] font-semibold">
                    <input
                      type="checkbox"
                      checked={publishNowOnSubmit}
                      onChange={(e) => setPublishNowOnSubmit(e.target.checked)}
                      className="accent-[#19BDF2]"
                    />
                    <span>Publish live immediately to all users</span>
                  </label>
                )}
              </div>

              <button
                type="submit"
                disabled={savingContent}
                className="dm-pill-cta min-h-[42px] px-5 rounded-full font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                <span>
                {savingContent
                  ? 'Saving...'
                  : editingContentId
                    ? 'Save Changes Permanently'
                    : publishNowOnSubmit
                      ? 'Save & Publish Live'
                      : 'Save Permanently (Draft)'}
                </span>
              </button>
            </form>

            {/* Universal Owner Search & Content List */}
            {(() => {
              const effectiveBannerList = Array.from(
                new Set(
                  Array.isArray(data.bannerDramaIds)
                    ? data.bannerDramaIds.filter((id) => data.content.some((c) => c.id === id))
                    : data.content.filter((c) => c.isFeatured).map((c) => c.id)
                )
              );
              const qOwner = ownerSearchQuery.trim().toLowerCase();
              const onAirDramasOnly = data.content.filter(
                (item) =>
                  item.type === 'drama' &&
                  (item.releaseStatus === 'on_air' || item.releaseStatus === 'releasing_today')
              );
              const eligibleToMarkOnAir = data.content
                .filter(
                  (item) =>
                    item.type === 'drama' &&
                    item.releaseStatus !== 'on_air' &&
                    item.releaseStatus !== 'releasing_today'
                )
                .sort((a, b) => a.title.localeCompare(b.title));
              const classifyPromo = (p: UpcomingPromo): PromoCategory =>
                p.promoCategory ||
                (!p.episodeNumber &&
                /(new\s+drama|coming\s+soon|teaser|first\s+look|trailer)/i.test(p.title)
                  ? 'upcoming_drama'
                  : 'upcoming_episode');
              const matchingOwnerPromos =
                ownerSearchCategory === 'promo' || (ownerSearchCategory === 'all' && qOwner.length >= 2)
                  ? data.promos.filter((p) => {
                      if (!qOwner) return true;
                      return (
                        p.title.toLowerCase().includes(qOwner) ||
                        p.dramaTitle.toLowerCase().includes(qOwner) ||
                        (p.channelName || '').toLowerCase().includes(qOwner) ||
                        (p.description || '').toLowerCase().includes(qOwner)
                      );
                    })
                  : [];
              const dramaPromosList = matchingOwnerPromos.filter(
                (p) => classifyPromo(p) === 'upcoming_drama'
              );
              const episodePromosList = matchingOwnerPromos.filter(
                (p) => classifyPromo(p) === 'upcoming_episode'
              );
              const filteredOwnerContent =
                ownerSearchCategory === 'episode' || ownerSearchCategory === 'promo'
                  ? []
                  : data.content.filter((item) => {
                      if (
                        ownerSearchCategory === 'drama' ||
                        ownerSearchCategory === 'movie' ||
                        ownerSearchCategory === 'ost'
                      ) {
                        if (item.type !== ownerSearchCategory) return false;
                      } else if (ownerSearchCategory === 'on_air') {
                        if (
                          item.type !== 'drama' ||
                          (item.releaseStatus !== 'on_air' &&
                            item.releaseStatus !== 'releasing_today')
                        ) {
                          return false;
                        }
                      } else if (ownerSearchCategory === 'banner') {
                        if (!effectiveBannerList.includes(item.id)) return false;
                      }
                      if (!qOwner) return true;
                      return (
                        item.title.toLowerCase().includes(qOwner) ||
                        (item.channelOrStudio || '').toLowerCase().includes(qOwner) ||
                        (item.linkedPlaylistUrl || '').toLowerCase().includes(qOwner) ||
                        (item.director || '').toLowerCase().includes(qOwner) ||
                        (item.producer || '').toLowerCase().includes(qOwner) ||
                        (item.broadcastSchedule || '').toLowerCase().includes(qOwner) ||
                        (item.cast || []).some((m) => m.name.toLowerCase().includes(qOwner))
                      );
                    });

              const matchingOwnerEpisodes =
                ownerSearchCategory === 'episode' || qOwner.length >= 2
                  ? data.episodes.filter((ep) => {
                      if (
                        ownerSearchCategory !== 'all' &&
                        ownerSearchCategory !== 'episode'
                      ) {
                        return false;
                      }
                      if (!qOwner) return ownerSearchCategory === 'episode';
                      const parent = data.content.find((c) => c.id === ep.contentId);
                      return (
                        ep.title.toLowerCase().includes(qOwner) ||
                        (parent?.title || '').toLowerCase().includes(qOwner) ||
                        (parent?.channelOrStudio || '').toLowerCase().includes(qOwner) ||
                        `e${ep.episodeNumber}` === qOwner ||
                        `s${ep.seasonNumber}e${ep.episodeNumber}` === qOwner
                      );
                    })
                  : [];

              return (
                <div className="space-y-4">
                  <div className="dm-card rounded-2xl p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <div className="relative flex-1">
                        <Search className="h-4 w-4 text-[#C0C7C4] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          value={ownerSearchQuery}
                          onChange={(e) => setOwnerSearchQuery(e.target.value)}
                          placeholder="Search dramas, movies, episodes, promos, OSTs, cast actors, channels, or playlist links..."
                          className="dm-input w-full h-10 pl-9 pr-3.5 rounded-xl text-xs"
                        />
                      </div>
                      {ownerSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setOwnerSearchQuery('')}
                          className="dm-row-btn h-10 px-3.5 rounded-xl text-xs text-white cursor-pointer shrink-0"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {(
                        [
                          { id: 'all', label: `All (${data.content.length})` },
                          {
                            id: 'movie',
                            label: `Movies (${data.content.filter((c) => c.type === 'movie').length})`,
                          },
                          {
                            id: 'episode',
                            label: `Episodes (${
                              typeof data.totalEpisodesCount === 'number'
                                ? data.totalEpisodesCount
                                : data.episodes.length
                            })`,
                          },
                          {
                            id: 'drama',
                            label: `Dramas (${data.content.filter((c) => c.type === 'drama').length})`,
                          },
                          {
                            id: 'on_air',
                            label: `On Air Dramas (${onAirDramasOnly.length})`,
                          },
                          {
                            id: 'ost',
                            label: `OSTs (${data.content.filter((c) => c.type === 'ost').length})`,
                          },
                          { id: 'banner', label: `Banners (${effectiveBannerList.length})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setOwnerSearchCategory(tab.id)}
                          className={`min-h-[34px] px-3.5 rounded-full text-xs font-semibold cursor-pointer ${
                            ownerSearchCategory === tab.id
                              ? 'dm-pill-cta'
                              : 'dm-row-btn text-[#C0C7C4]'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {ownerSearchCategory === 'on_air' && (
                    <div className="dm-card rounded-2xl p-4 space-y-3 border-[#0EA5E9]/35">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="font-display font-semibold text-sm text-white flex items-center gap-2">
                          <Radio className="h-4 w-4 text-[#0EA5E9]" />
                          <span>Dedicated On Air Dramas Manager ({filteredOwnerContent.length})</span>
                        </h3>
                        <span className="text-[11px] text-[#C0C7C4]">
                          Edit broadcast schedule, refresh playlist episodes, or mark Finished directly.
                        </span>
                      </div>
                      {eligibleToMarkOnAir.length > 0 && (
                        <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-white/10">
                          <select
                            aria-label="Select existing drama to mark On Air"
                            value={onAirQuickAddId}
                            onChange={(e) => setOnAirQuickAddId(e.target.value)}
                            className="flex-1 h-9 px-3 rounded-lg bg-[#060D1A]/75 border border-white/15 text-xs text-white"
                          >
                            <option value="">Mark an existing drama as On Air (no duplicate)...</option>
                            {eligibleToMarkOnAir.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.title}
                                {d.channelOrStudio ? ` · ${d.channelOrStudio}` : ''}
                                {d.releaseYear ? ` (${d.releaseYear})` : ''}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={!onAirQuickAddId || Boolean(statusBusyId)}
                            onClick={async () => {
                              const picked = eligibleToMarkOnAir.find((d) => d.id === onAirQuickAddId);
                              if (!picked) return;
                              await handleQuickStatusChange(picked, 'on_air');
                              setOnAirQuickAddId('');
                            }}
                            className="min-h-[36px] px-4 rounded-lg dm-pill-cta font-semibold text-xs whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            Add to On Air
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {filteredOwnerContent.slice(0, adminContentLimit).map((item) => {
                    const dramaEps = data.episodes.filter((e) => e.contentId === item.id);
                    const firstPlayableEp = dramaEps.find(
                      (e) =>
                        e.source?.kind !== 'none' &&
                        (e.source?.url || e.source?.cloudflareVideoId)
                    );
                    const effectivePreviewSource =
                      item.source &&
                      item.source.kind !== 'none' &&
                      (item.source.url || item.source.cloudflareVideoId)
                        ? item.source
                        : firstPlayableEp?.source ||
                          item.teaserSource || {
                            kind: 'none' as const,
                            url: '',
                            availableQualities: [],
                            subtitles: [],
                            audioTracks: [],
                          };
                    const inBanner = effectiveBannerList.includes(item.id);
                    const isStrictlyOnAir =
                      item.releaseStatus === 'on_air' || item.releaseStatus === 'releasing_today';

                    return (
                      <div key={item.id} className="dm-card p-4 rounded-2xl flex flex-col gap-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            {item.posterUrl ? (
                              <img
                                src={item.posterUrl}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-12 aspect-[2/3] rounded-lg object-contain shrink-0 border border-white/15 bg-[#060D1A]"
                              />
                            ) : (
                              <div className="w-12 aspect-[2/3] rounded-lg bg-[#0B172E] border border-white/15 flex items-center justify-center shrink-0">
                                <Tv className="h-4 w-4 text-[#C0C7C4]" />
                              </div>
                            )}
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-semibold text-[#38BDF8] uppercase">
                                  {item.type}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#C0C7C4]">{item.channelOrStudio}</span>
                                <span aria-hidden="true">·</span>
                                {(() => {
                                  const badge = getPublicationBadge(item);
                                  return <span className={badge.className}>{badge.label}</span>;
                                })()}
                                <span aria-hidden="true">·</span>
                                <span className="text-[#C0C7C4]">
                                  {item.type === 'drama'
                                    ? `${data.episodeCountsByContentId?.[item.id] ?? dramaEps.length} episodes`
                                    : item.type === 'ost'
                                      ? `${data.episodeCountsByContentId?.[item.id] ?? dramaEps.length} tracks`
                                      : getSourceBadgeText(item.source)}
                                </span>
                                {isStrictlyOnAir && item.broadcastSchedule && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#38BDF8] font-medium">
                                      {item.broadcastSchedule}
                                    </span>
                                  </>
                                )}
                              </div>
                              <p className="font-display font-semibold text-white truncate">
                                {item.title}
                              </p>
                              <p className="text-[11px] text-[#C0C7C4] truncate">
                                Source: {item.sourceReference}
                                {item.lastSyncedAt
                                  ? ` · Synced ${new Date(item.lastSyncedAt).toLocaleString()}`
                                  : ''}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <select
                              aria-label={`Change status for ${item.title}`}
                              disabled={statusBusyId === item.id}
                              value={
                                item.releaseStatus === 'coming_soon'
                                  ? 'upcoming'
                                  : item.releaseStatus
                              }
                              onChange={(e) =>
                                handleQuickStatusChange(item, e.target.value as ReleaseStatus)
                              }
                              className="h-8 px-2.5 rounded-lg bg-[#0B172E] border border-[#0EA5E9]/40 text-xs font-semibold text-[#38BDF8] cursor-pointer"
                            >
                              <option value="on_air">ON AIR</option>
                              <option value="finished">FINISHED</option>
                              <option value="released">RELEASED</option>
                              <option value="upcoming">UPCOMING</option>
                              <option value="releasing_today">RELEASING TODAY</option>
                              <option value="delayed">DELAYED</option>
                            </select>

                            {item.type === 'drama' && isStrictlyOnAir && (
                              <button
                                type="button"
                                disabled={statusBusyId === item.id}
                                onClick={() => handleQuickStatusChange(item, 'finished')}
                                className="px-2.5 py-1.5 rounded-lg border border-white/20 bg-white/5 hover:border-[#0EA5E9]/50 text-xs font-semibold text-white cursor-pointer"
                              >
                                Mark Finished
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={bannerBusy}
                              onClick={() => {
                                const next = inBanner
                                  ? effectiveBannerList.filter((bid) => bid !== item.id)
                                  : [...effectiveBannerList, item.id];
                                handleSaveBanners(next);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                inBanner
                                  ? 'border-[#0EA5E9] bg-[#0EA5E9]/20 text-[#38BDF8]'
                                  : 'border-white/20 text-[#C0C7C4] hover:border-[#0EA5E9]/60 hover:text-white'
                              }`}
                            >
                              <Star className="h-3 w-3" />
                              <span>{inBanner ? 'On Banner' : '+ Banner'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                openLivePreview({
                                  title: item.titleConfirmed ? item.title : 'Coming Soon',
                                  badge: `${item.type.toUpperCase()} · ${item.releaseStatus} · ${
                                    item.releaseDateConfirmed
                                      ? item.releaseDate
                                      : 'No Date Required'
                                  }`,
                                  description: item.description,
                                  sourceReference: item.sourceReference,
                                  playerTarget: {
                                    contentId: item.id,
                                    episodeId: firstPlayableEp?.id,
                                    title: item.titleConfirmed ? item.title : 'Coming Soon',
                                    subtitle: firstPlayableEp
                                      ? `S${firstPlayableEp.seasonNumber} E${firstPlayableEp.episodeNumber}: ${firstPlayableEp.title}`
                                      : item.channelOrStudio,
                                    source: effectivePreviewSource,
                                  },
                                })
                              }
                              className="dm-row-btn px-3 py-1.5 rounded-full text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5 text-[#0EA5E9]" />
                              <span>Preview & Test Video</span>
                            </button>
                            <button
                              type="button"
                              disabled={publishBusyId === item.id}
                              onClick={async () => {
                                setPublishBusyId(item.id);
                                setErrorMsg(null);
                                try {
                                  const isLive =
                                    item.isPublished &&
                                    item.verificationStatus === 'approved' &&
                                    (!item.publicationStatus || item.publicationStatus === 'published');
                                  const res = isLive
                                    ? await unpublishContentNow(item.id, effectiveToken)
                                    : await publishContentNow(item.id, effectiveToken);
                                  if (!res.ok || !res.data) {
                                    throw new Error(
                                      res.error || 'Failed to update publication status.'
                                    );
                                  }
                                  if (res.data.item) {
                                    publishContentToFirestore(res.data.item).catch(() => {});
                                  }
                                  showNotice(
                                    isLive
                                      ? `Removed "${item.title}" from app listing (record & media preserved; can re-publish anytime).`
                                      : `Published "${item.title}" live to all users!`
                                  );
                                  await loadAdminCatalog();
                                  onCatalogUpdated();
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error
                                      ? err.message
                                      : 'Failed to update publication status.'
                                  );
                                } finally {
                                  setPublishBusyId(null);
                                }
                              }}
                              className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                                item.isPublished && item.verificationStatus === 'approved'
                                  ? 'border-white/20 text-slate-200 hover:bg-white/5'
                                  : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                              }`}
                            >
                              {publishBusyId === item.id
                                ? 'Updating...'
                                : item.isPublished && item.verificationStatus === 'approved'
                                  ? 'Unpublish / Remove from App'
                                  : 'Publish Live'}
                            </button>
                            {item.type === 'drama' && (
                              <button
                                type="button"
                                disabled={publishBusyId === `eps_${item.id}`}
                                onClick={async () => {
                                  setPublishBusyId(`eps_${item.id}`);
                                  setErrorMsg(null);
                                  try {
                                    const res = await publishAllDramaEpisodesNow(
                                      item.id,
                                      effectiveToken
                                    );
                                    if (!res.ok || !res.data) {
                                      throw new Error(
                                        res.error || 'Failed to publish saved episodes.'
                                      );
                                    }
                                    showNotice(
                                      `Published ${res.data.publishedCount} saved episode(s) for "${item.title}"${res.data.skippedNoSource ? ` (${res.data.skippedNoSource} skipped: missing playable source)` : ''}.`
                                    );
                                    await loadAdminCatalog();
                                    onCatalogUpdated();
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error
                                        ? err.message
                                        : 'Failed to publish saved episodes.'
                                    );
                                  } finally {
                                    setPublishBusyId(null);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/10 text-xs text-emerald-200 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
                              >
                                {publishBusyId === `eps_${item.id}`
                                  ? 'Publishing...'
                                  : 'Publish All Saved Eps'}
                              </button>
                            )}
                            {item.type === 'drama' ? (
                              <button
                                type="button"
                                onClick={() => handleAddNextEpisodeForDrama(item)}
                                className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-xs text-[#38BDF8] hover:bg-[#0EA5E9]/25 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <CloudUpload className="h-3.5 w-3.5" />
                                <span>+ Next Ep</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingContentId(item.id);
                                  setContentType(item.type);
                                  setTitle(item.title);
                                  setTitleConfirmed(item.titleConfirmed);
                                  setChannelOrStudio(item.channelOrStudio);
                                  setDirector(item.director || '');
                                  setProducer(item.producer || '');
                                  setDescription(item.description);
                                  setGenresText(item.genres.join(', '));
                                  applyCastList(item.cast || []);
                                  setPosterUrl(item.posterUrl);
                                  setBackdropUrl(item.backdropUrl);
                                  setReleaseDate(item.releaseDate || '');
                                  setReleaseDateConfirmed(item.releaseDateConfirmed);
                                  setReleaseStatus(item.releaseStatus);
                                  setBroadcastSchedule(item.broadcastSchedule || '');
                                  setWeeklySchedule(
                                    Array.isArray(item.weeklySchedule) ? item.weeklySchedule : []
                                  );
                                  setDurationMinutes(
                                    item.durationMinutes ? String(item.durationMinutes) : ''
                                  );
                                  setAudioLangsText(item.audioLanguages.join(', '));
                                  setSubLangsText(item.subtitleLanguages.join(', '));
                                  setSourceReference(item.sourceReference);
                                  setIntroStartSeconds(
                                    item.introStartSeconds !== undefined
                                      ? String(item.introStartSeconds)
                                      : ''
                                  );
                                  setIntroEndSeconds(
                                    item.introEndSeconds !== undefined
                                      ? String(item.introEndSeconds)
                                      : ''
                                  );
                                  setVideoUrl(item.source?.url || '');
                                  setVideoCfId(item.source?.cloudflareVideoId || '');
                                  setVideoKind(
                                    item.source?.kind && item.source.kind !== 'none'
                                      ? item.source.kind
                                      : 'cloudflare_stream'
                                  );
                                  setTeaserUrl(item.teaserSource?.url || '');
                                  setLinkedPlaylistUrl(item.linkedPlaylistUrl || '');
                                  setIsFeatured(Boolean(item.isFeatured));
                                  setIsTrending(Boolean(item.isTrending));
                                  setIsRecommended(Boolean(item.isRecommended));
                                  setContentValidation(null);
                                  setTimeout(
                                    () =>
                                      contentSourceSectionRef.current?.scrollIntoView({
                                        behavior: 'smooth',
                                        block: 'center',
                                      }),
                                    60
                                  );
                                }}
                                className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-xs text-[#38BDF8] hover:bg-[#0EA5E9]/25 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Video className="h-3.5 w-3.5" />
                                <span>Replace Video</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingContentId(item.id);
                                setContentType(item.type);
                                setTitle(item.title);
                                setTitleConfirmed(item.titleConfirmed);
                                setChannelOrStudio(item.channelOrStudio);
                                setDirector(item.director || '');
                                setProducer(item.producer || '');
                                setDescription(item.description);
                                setGenresText(item.genres.join(', '));
                                applyCastList(item.cast || []);
                                setPosterUrl(item.posterUrl);
                                setBackdropUrl(item.backdropUrl);
                                setReleaseDate(item.releaseDate || '');
                                setReleaseDateConfirmed(item.releaseDateConfirmed);
                                setReleaseStatus(item.releaseStatus);
                                setBroadcastSchedule(item.broadcastSchedule || '');
                                setWeeklySchedule(
                                  Array.isArray(item.weeklySchedule) ? item.weeklySchedule : []
                                );
                                setDurationMinutes(
                                  item.durationMinutes ? String(item.durationMinutes) : ''
                                );
                                setAudioLangsText(item.audioLanguages.join(', '));
                                setSubLangsText(item.subtitleLanguages.join(', '));
                                setSourceReference(item.sourceReference);
                                setIntroStartSeconds(
                                  item.introStartSeconds !== undefined
                                    ? String(item.introStartSeconds)
                                    : ''
                                );
                                setIntroEndSeconds(
                                  item.introEndSeconds !== undefined
                                    ? String(item.introEndSeconds)
                                    : ''
                                );
                                setVideoUrl(item.source?.url || '');
                                setVideoCfId(item.source?.cloudflareVideoId || '');
                                setVideoKind(
                                  item.source?.kind && item.source.kind !== 'none'
                                    ? item.source.kind
                                    : 'cloudflare_stream'
                                );
                                setTeaserUrl(item.teaserSource?.url || '');
                                setLinkedPlaylistUrl(item.linkedPlaylistUrl || '');
                                setIsFeatured(Boolean(item.isFeatured));
                                setIsTrending(Boolean(item.isTrending));
                                setIsRecommended(Boolean(item.isRecommended));
                                setContentValidation(null);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-white hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            {confirmDeleteKey === `cnt_${item.id}` ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={async () => {
                                    const resp = await apiFetch(`/api/admin/content/${item.id}`, {
                                      method: 'DELETE',
                                      token: effectiveToken,
                                    });
                                    if (resp.ok) {
                                      deleteContentFromFirestore(item.id).catch(() => {});
                                    }
                                    setConfirmDeleteKey(null);
                                    showNotice(`Deleted "${item.title}".`);
                                    await loadAdminCatalog();
                                    onCatalogUpdated();
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="px-2 py-1.5 rounded-lg border border-white/15 text-xs text-[#C0C0C0] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(`cnt_${item.id}`)}
                                className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-500/15 cursor-pointer"
                                aria-label="Delete content"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>

                        {(item.type === 'drama' || item.type === 'ost') && (
                          <div className="pt-2.5 border-t border-white/10 space-y-2">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                              <input
                                value={
                                  quickSyncUrlByDrama[item.id] !== undefined
                                    ? quickSyncUrlByDrama[item.id]
                                    : item.linkedPlaylistUrl || ''
                                }
                                onChange={(e) =>
                                  setQuickSyncUrlByDrama((prev) => ({
                                    ...prev,
                                    [item.id]: e.target.value,
                                  }))
                                }
                                placeholder="Paste official YouTube playlist URL to enable Auto Sync..."
                                className="flex-1 h-8 px-3 rounded-lg bg-[#060D1A]/60 border border-white/15 text-xs text-white"
                              />
                              <button
                                type="button"
                                disabled={syncingDramaId === item.id}
                                onClick={() =>
                                  handleAutoSyncDrama(
                                    item,
                                    quickSyncUrlByDrama[item.id] ?? item.linkedPlaylistUrl
                                  )
                                }
                                className="min-h-[32px] px-3.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 hover:bg-[#0EA5E9]/25 text-[#38BDF8] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${syncingDramaId === item.id ? 'animate-spin' : ''}`}
                                />
                                <span>
                                  {syncingDramaId === item.id
                                    ? 'Syncing...'
                                    : item.type === 'ost'
                                      ? 'Auto Sync OSTs'
                                      : item.releaseStatus === 'on_air'
                                        ? 'Refresh Episodes'
                                        : 'Auto Sync Episodes'}
                                </span>
                              </button>
                            </div>

                            {item.type === 'drama' && isStrictlyOnAir && (
                              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                <input
                                  value={
                                    onAirScheduleEdits[item.id] !== undefined
                                      ? onAirScheduleEdits[item.id]
                                      : item.broadcastSchedule || ''
                                  }
                                  onChange={(e) =>
                                    setOnAirScheduleEdits((prev) => ({
                                      ...prev,
                                      [item.id]: e.target.value,
                                    }))
                                  }
                                  placeholder="Broadcast schedule (e.g. Mon–Tue 8:00 PM)"
                                  className="flex-1 h-8 px-3 rounded-lg bg-[#060D1A]/60 border border-white/15 text-xs text-white"
                                />
                                <button
                                  type="button"
                                  disabled={savingScheduleId === item.id}
                                  onClick={() => handleSaveBroadcastSchedule(item)}
                                  className="min-h-[32px] px-3.5 rounded-lg border border-white/20 bg-white/5 hover:border-[#0EA5E9]/50 text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                                >
                                  {savingScheduleId === item.id ? 'Saving...' : 'Save Schedule'}
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {filteredOwnerContent.length > adminContentLimit && (
                    <div className="flex justify-center pt-2">
                      <button
                        type="button"
                        onClick={() => setAdminContentLimit((l) => l + 60)}
                        className="min-h-[40px] px-6 rounded-full dm-row-btn text-xs font-semibold text-[#38BDF8] cursor-pointer"
                      >
                        Load More Content ({adminContentLimit} of {filteredOwnerContent.length})
                      </button>
                    </div>
                  )}

                  {(ownerSearchCategory === 'promo' || matchingOwnerPromos.length > 0) && (
                    <div className="space-y-4 pt-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-[#C0C7C4] uppercase tracking-wider">
                          Promos Manager ({matchingOwnerPromos.length})
                        </h3>
                        <button
                          type="button"
                          onClick={() => onNavigate('admin_episodes')}
                          className="dm-row-btn px-3.5 py-1.5 rounded-full text-xs font-semibold text-[#38BDF8] cursor-pointer"
                        >
                          Manage Auto Promo Playlists &amp; Add Promo →
                        </button>
                      </div>
                      {(
                        [
                          {
                            cat: 'upcoming_drama' as PromoCategory,
                            heading: `Upcoming Drama Promos (${dramaPromosList.length})`,
                            items: dramaPromosList,
                            toggleTarget: 'upcoming_episode' as PromoCategory,
                            toggleLabel: 'Move to Episode Promos',
                          },
                          {
                            cat: 'upcoming_episode' as PromoCategory,
                            heading: `Upcoming Episode Promos (${episodePromosList.length})`,
                            items: episodePromosList,
                            toggleTarget: 'upcoming_drama' as PromoCategory,
                            toggleLabel: 'Move to Drama Promos',
                          },
                        ] as const
                      ).map((group) => (
                        <div key={group.cat} className="dm-card rounded-2xl p-4 space-y-2.5">
                          <h4 className="text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                            {group.heading}
                          </h4>
                          {group.items.length === 0 ? (
                            <p className="text-xs text-[#C0C7C4]">
                              No matching promos in this category.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {group.items.slice(0, 40).map((p) => (
                                <div
                                  key={p.id}
                                  className="p-3 rounded-xl bg-[#060D1A] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                                >
                                  <div className="min-w-0">
                                    <p className="text-[11px] text-[#38BDF8] font-medium truncate">
                                      {p.channelName ? `${p.channelName} · ` : ''}
                                      {p.dramaTitle}
                                      {p.episodeNumberConfirmed && p.episodeNumber
                                        ? ` · Ep ${p.episodeNumber}`
                                        : ''}
                                      {p.publishedAt ? ` · ${p.publishedAt.slice(0, 10)}` : ''}
                                    </p>
                                    <p className="text-xs font-semibold text-white truncate">
                                      {p.title}
                                    </p>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={promoCategoryBusyId === p.id}
                                      onClick={() => handleUpdatePromoCategory(p, group.toggleTarget)}
                                      className="px-2.5 py-1 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 cursor-pointer"
                                    >
                                      {promoCategoryBusyId === p.id ? 'Moving...' : group.toggleLabel}
                                    </button>
                                    {p.teaserSource?.url && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openLivePreview({
                                            title: p.title,
                                            badge: `PROMO · ${p.dramaTitle}`,
                                            sourceReference: p.sourceReference,
                                            playerTarget: {
                                              contentId: p.contentId,
                                              title: p.title,
                                              subtitle: p.dramaTitle,
                                              source: p.teaserSource || {
                                                kind: 'none',
                                                url: '',
                                                availableQualities: [],
                                                subtitles: [],
                                                audioTracks: [],
                                              },
                                            },
                                          })
                                        }
                                        className="dm-row-btn px-2.5 py-1 rounded-full text-[11px] text-white cursor-pointer"
                                      >
                                        Preview
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {matchingOwnerEpisodes.length > 0 && (
                    <div className="space-y-2.5 pt-2">
                      <h3 className="text-xs font-semibold text-[#C0C7C4]">
                        Matching Episodes ({matchingOwnerEpisodes.length})
                      </h3>
                      {matchingOwnerEpisodes.slice(0, 40).map((ep) => {
                        const parent = data.content.find((c) => c.id === ep.contentId);
                        return (
                          <div
                            key={ep.id}
                            className="dm-card p-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-xs text-[#38BDF8] font-medium">
                                {parent?.title || 'Drama'} · S{ep.seasonNumber} E{ep.episodeNumber} ·{' '}
                                {ep.isPublished ? 'Published' : ep.verificationStatus}
                              </p>
                              <p className="text-sm font-medium text-white truncate">{ep.title}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  openLivePreview({
                                    title: `${parent?.title || 'Drama'} · S${ep.seasonNumber}E${ep.episodeNumber}`,
                                    badge: `EPISODE · ${ep.releaseStatus}`,
                                    description: ep.title,
                                    sourceReference: ep.sourceReference,
                                    playerTarget: {
                                      contentId: ep.contentId,
                                      episodeId: ep.id,
                                      title: ep.title,
                                      subtitle: `${parent?.title || ''} · S${ep.seasonNumber} E${ep.episodeNumber}`,
                                      source: ep.source,
                                    },
                                  })
                                }
                                className="dm-row-btn px-3 py-1.5 rounded-full text-xs text-white inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="h-3.5 w-3.5 text-[#0EA5E9]" />
                                <span>Preview</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingEpisodeId(ep.id);
                                  setEpContentId(ep.contentId);
                                  setEpSeason(String(ep.seasonNumber));
                                  setEpNumber(String(ep.episodeNumber));
                                  setEpNumberConfirmed(ep.episodeNumberConfirmed);
                                  setEpTitle(ep.title);
                                  setEpTitleConfirmed(ep.titleConfirmed);
                                  setEpThumbUrl(ep.thumbnailUrl || '');
                                  setEpDuration(ep.durationMinutes ? String(ep.durationMinutes) : '42');
                                  setEpReleaseStatus(ep.releaseStatus);
                                  setEpDate(ep.releaseDate || '');
                                  setEpDateConfirmed(ep.releaseDateConfirmed);
                                  setEpIntroStart(
                                    ep.introStartSeconds !== undefined
                                      ? String(ep.introStartSeconds)
                                      : ''
                                  );
                                  setEpIntroEnd(
                                    ep.introEndSeconds !== undefined
                                      ? String(ep.introEndSeconds)
                                      : ''
                                  );
                                  setEpVideoUrl(ep.source?.url || '');
                                  setEpVideoCfId(ep.source?.cloudflareVideoId || '');
                                  setEpVideoKind(
                                    ep.source?.kind && ep.source.kind !== 'none'
                                      ? ep.source.kind
                                      : 'cloudflare_stream'
                                  );
                                  setEpSubLabel(ep.source?.subtitles?.[0]?.label || 'English');
                                  setEpSubUrl(ep.source?.subtitles?.[0]?.src || '');
                                  setEpSourceRef(ep.sourceReference);
                                  onNavigate('admin_episodes');
                                }}
                                className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-white hover:bg-white/5 cursor-pointer"
                              >
                                Edit
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* 3. EPISODES, PROMOS & LIVE CHANNELS */}
        {data && screen === 'admin_episodes' && (
          <div className="space-y-8 animate-dm-fade-up">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                Episodes, Promos & Live Channels
              </h1>
            </div>

            {/* Add / Edit Episode */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const isEpReleased = epReleaseStatus === 'released';
                const hasEpVideo =
                  Boolean(epVideoUrl.trim() || epVideoCfId.trim()) && epVideoKind !== 'none';
                const endpoint = editingEpisodeId
                  ? `/api/admin/episodes/${editingEpisodeId}`
                  : '/api/admin/episodes';
                const method = editingEpisodeId ? 'PUT' : 'POST';
                const resp = await apiFetch(endpoint, {
                  method,
                  token: effectiveToken,
                  body: JSON.stringify({
                    contentId: epContentId,
                    seasonNumber: Number(epSeason || 1),
                    episodeNumber: Number(epNumber || 1),
                    episodeNumberConfirmed: epNumberConfirmed,
                    title: epTitle,
                    titleConfirmed: isEpReleased ? true : epTitleConfirmed,
                    thumbnailUrl: epThumbUrl,
                    durationMinutes: Number(epDuration || 0),
                    durationConfirmed: Boolean(epDuration),
                    releaseStatus: epReleaseStatus,
                    releaseDate: epDate && (isEpReleased || epDateConfirmed) ? epDate : undefined,
                    releaseDateConfirmed: Boolean(epDate && (isEpReleased || epDateConfirmed)),
                    ...(epIntroStart.trim() !== '' && Number.isFinite(Number(epIntroStart))
                      ? { introStartSeconds: Math.max(0, Math.floor(Number(epIntroStart))) }
                      : {}),
                    ...(epIntroEnd.trim() !== '' && Number.isFinite(Number(epIntroEnd))
                      ? { introEndSeconds: Math.max(0, Math.floor(Number(epIntroEnd))) }
                      : {}),
                    sourceReference: epSourceRef,
                    ...(!editingEpisodeId
                      ? {
                          publishImmediately: epPublishNow,
                          saveMode: epPublishNow ? 'publish' : 'draft',
                        }
                      : {}),
                    source: {
                      kind: hasEpVideo
                        ? epVideoCfId.trim() && !epVideoUrl.trim()
                          ? 'cloudflare_stream'
                          : epVideoKind
                        : 'none',
                      url: epVideoUrl.trim(),
                      ...(epVideoCfId.trim() ? { cloudflareVideoId: epVideoCfId.trim() } : {}),
                      availableQualities: hasEpVideo ? ['auto'] : [],
                      subtitles: epSubUrl
                        ? [
                            {
                              id: `sub_${Date.now()}`,
                              label: epSubLabel || 'English',
                              lang: 'en',
                              src: epSubUrl,
                            },
                          ]
                        : [],
                      audioTracks: [],
                    },
                  }),
                });
                const parsed = await safeParseJson<{
                  error?: string;
                  item?: Episode;
                  persisted?: boolean;
                }>(resp);
                if (!parsed.ok || (!editingEpisodeId && parsed.data?.persisted === false)) {
                  setErrorMsg(parsed.error || 'Failed to save episode permanently.');
                  return;
                }
                if (parsed.data?.item) {
                  publishEpisodeToFirestore(parsed.data.item).catch(() => {});
                }
                showNotice(
                  editingEpisodeId
                    ? 'Episode updated permanently!'
                    : epPublishNow
                      ? 'Episode saved permanently & published live!'
                      : 'Episode saved permanently as Draft in backend database (survives refresh).'
                );
                setEditingEpisodeId(null);
                setEpTitle('');
                setEpVideoCfId('');
                setEpVideoUrl('');
                setEpSourceRef('');
                setEpIntroStart('');
                setEpIntroEnd('');
                setEpValidation(null);
                await loadAdminCatalog();
                onCatalogUpdated();
              }}
              className="dm-card rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                  <Tv className="h-4 w-4 text-[#0EA5E9]" />
                  <span>{editingEpisodeId ? 'Edit Episode' : 'Add Episode & Video Source'}</span>
                </h2>
                {editingEpisodeId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEpisodeId(null);
                      setEpTitle('');
                      setEpVideoCfId('');
                      setEpVideoUrl('');
                      setEpSourceRef('');
                      setEpIntroStart('');
                      setEpIntroEnd('');
                      setEpValidation(null);
                    }}
                    className="text-xs text-[#C0C0C0] hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <SearchableDramaSelect
                  required
                  value={epContentId}
                  onChange={(id) => setEpContentId(id)}
                  disabled={Boolean(editingEpisodeId)}
                  items={data.content.filter((c) => c.type === 'drama')}
                  placeholder="Select Drama *"
                  searchPlaceholder="Search drama title or channel..."
                  selectClassName="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={epSeason}
                  onChange={(e) => setEpSeason(e.target.value)}
                  placeholder="Season #"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={epNumber}
                  onChange={(e) => setEpNumber(e.target.value)}
                  placeholder="Episode #"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  required
                  value={epTitle}
                  onChange={(e) => setEpTitle(e.target.value)}
                  placeholder="Episode Title *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={epThumbUrl}
                  onChange={(e) => setEpThumbUrl(e.target.value)}
                  placeholder="Thumbnail URL"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <select
                  value={epReleaseStatus}
                  onChange={(e) => setEpReleaseStatus(e.target.value as ReleaseStatus)}
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                >
                  <option value="released">Released (Playable)</option>
                  <option value="coming_soon">Coming Soon</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="releasing_today">Releasing Today</option>
                </select>
                <input
                  type="date"
                  value={epDate}
                  onChange={(e) => setEpDate(e.target.value)}
                  title={
                    epReleaseStatus === 'released'
                      ? 'Air Date (optional)'
                      : 'Confirmed Upcoming Air Date'
                  }
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  type="number"
                  value={epDuration}
                  onChange={(e) => setEpDuration(e.target.value)}
                  placeholder="Duration (minutes)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  required
                  value={epSourceRef}
                  onChange={(e) => setEpSourceRef(e.target.value)}
                  placeholder="Official Verification Source *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={epIntroStart}
                  onChange={(e) => setEpIntroStart(e.target.value)}
                  placeholder="Intro Start (sec, optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={epIntroEnd}
                  onChange={(e) => setEpIntroEnd(e.target.value)}
                  placeholder="Intro End (sec, optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-white/15 text-xs text-white"
                />
              </div>

              {/* Episode Video Source Picker & Validator */}
              <div
                ref={epSourceSectionRef}
                className="rounded-xl bg-[#060D1A]/40 border border-sky-500/20 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">Episode Stream Source</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCfPickerTarget('episode');
                        loadCloudflareLibrary();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/40 text-xs font-semibold text-[#0EA5E9] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>Pick Cloudflare Video</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        validateSourceNow(
                          { kind: epVideoKind, url: epVideoUrl, cloudflareVideoId: epVideoCfId },
                          setEpValidation
                        )
                      }
                      className="px-3 py-1.5 rounded-lg border border-slate-400/25 text-xs text-white hover:bg-white/5 cursor-pointer"
                    >
                      Validate Source
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <select
                    value={epVideoKind}
                    onChange={(e) => setEpVideoKind(e.target.value as MediaSourceConfig['kind'])}
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  >
                    <option value="cloudflare_stream">Cloudflare Stream</option>
                    <option value="hls">HLS (.m3u8)</option>
                    <option value="mp4">MP4</option>
                    <option value="embed">Permitted Official Embed</option>
                    <option value="none">None / Coming Soon</option>
                  </select>
                  <input
                    value={epVideoCfId}
                    onChange={(e) => setEpVideoCfId(e.target.value)}
                    placeholder="Cloudflare Stream Video ID"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs font-mono text-white"
                  />
                  <input
                    value={epVideoUrl}
                    onChange={(e) => setEpVideoUrl(e.target.value)}
                    placeholder="Authorized Episode Stream URL"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  />
                  <input
                    value={epSubLabel}
                    onChange={(e) => setEpSubLabel(e.target.value)}
                    placeholder="Subtitle Label (e.g. English)"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                  />
                  <input
                    value={epSubUrl}
                    onChange={(e) => setEpSubUrl(e.target.value)}
                    placeholder="WebVTT Subtitle URL (.vtt)"
                    className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white sm:col-span-2"
                  />
                </div>
                {renderValidationBadge(epValidation)}
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={epNumberConfirmed}
                    onChange={(e) => setEpNumberConfirmed(e.target.checked)}
                    className="accent-[#0EA5E9]"
                  />
                  <span>Episode Number Confirmed</span>
                </label>
                {epReleaseStatus !== 'released' && (
                  <>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={epTitleConfirmed}
                        onChange={(e) => setEpTitleConfirmed(e.target.checked)}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Title Confirmed</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={epDateConfirmed}
                        onChange={(e) => setEpDateConfirmed(e.target.checked)}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Upcoming Release Date Confirmed</span>
                    </label>
                  </>
                )}
                {!editingEpisodeId && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#19BDF2] font-semibold">
                    <input
                      type="checkbox"
                      checked={epPublishNow}
                      onChange={(e) => setEpPublishNow(e.target.checked)}
                      className="accent-[#19BDF2]"
                    />
                    <span>Publish live immediately to all users</span>
                  </label>
                )}
              </div>
              <button
                type="submit"
                className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs cursor-pointer"
              >
                {editingEpisodeId
                  ? 'Save Episode Changes'
                  : epPublishNow
                    ? 'Save & Publish Episode Live'
                    : 'Save Episode Permanently (Draft)'}
              </button>
            </form>

            {/* Indexed Server-Backed Episodes List */}
            {(epServerResult ? epServerResult.items.length > 0 || epFilterStatus !== 'all' || epFilterQuery.trim() !== '' : data.episodes.length > 0) && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                    {epServerResult
                      ? `Episodes (${epServerResult.total.toLocaleString()} match${epServerResult.total === 1 ? '' : 'es'} · page ${epServerResult.page}/${epServerResult.totalPages} · ${epServerResult.queryTimeMs}ms)`
                      : `Episodes (${data.episodes.length}${
                          data.isSummaryPayload &&
                          typeof data.totalEpisodesCount === 'number' &&
                          data.totalEpisodesCount > data.episodes.length
                            ? ` recent of ${data.totalEpisodesCount.toLocaleString()}`
                            : ''
                        })`}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter episodes by publication status"
                      value={epFilterStatus}
                      onChange={(e) => {
                        const next = e.target.value as typeof epFilterStatus;
                        setEpFilterStatus(next);
                        loadServerEpisodesPage({ page: 1, status: next });
                      }}
                      className="h-8 px-2.5 rounded-lg bg-[#0B172E] border border-white/15 text-xs text-white cursor-pointer"
                    >
                      <option value="all">All Statuses</option>
                      <option value="published">Published</option>
                      <option value="draft">Saved Drafts</option>
                      <option value="pending">Pending Publication</option>
                      <option value="unpublished">Unpublished</option>
                    </select>
                    <input
                      type="text"
                      value={epFilterQuery}
                      onChange={(e) => setEpFilterQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          loadServerEpisodesPage({ page: 1, q: epFilterQuery });
                        }
                      }}
                      placeholder="Search title, drama, e12..."
                      className="h-8 px-3 rounded-lg bg-[#0B172E] border border-white/15 text-xs text-white placeholder:text-slate-500 w-44"
                    />
                    <button
                      type="button"
                      disabled={epServerLoading}
                      onClick={() => loadServerEpisodesPage({ page: 1 })}
                      className="h-8 px-3 rounded-lg border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-xs font-semibold text-[#38BDF8] cursor-pointer disabled:opacity-50"
                    >
                      {epServerLoading ? 'Searching...' : 'Query DB'}
                    </button>
                    {epServerResult && (
                      <button
                        type="button"
                        onClick={() => {
                          setEpServerResult(null);
                          setEpFilterQuery('');
                          setEpFilterStatus('all');
                          setEpServerPage(1);
                        }}
                        className="h-8 px-2.5 rounded-lg border border-white/15 text-xs text-slate-300 hover:bg-white/5 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                {(epServerResult ? epServerResult.items : data.episodes.slice(0, adminEpLimit)).map((ep) => {
                  const parent = data.content.find((c) => c.id === ep.contentId);
                  return (
                    <div
                      key={ep.id}
                      className="dm-card p-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-[#0EA5E9] font-semibold">
                            {parent?.title || 'Drama'} · S{ep.seasonNumber}E{ep.episodeNumber}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-300">{ep.releaseStatus}</span>
                          <span aria-hidden="true">·</span>
                          {(() => {
                            const badge = getPublicationBadge(ep);
                            return <span className={badge.className}>{badge.label}</span>;
                          })()}
                          <span aria-hidden="true">·</span>
                          <span className="text-slate-400">{getSourceBadgeText(ep.source)}</span>
                        </div>
                        <p className="text-sm font-medium text-white truncate">{ep.title}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openLivePreview({
                              title: `${parent?.title || 'Drama'} · S${ep.seasonNumber}E${ep.episodeNumber}`,
                              badge: `EPISODE · ${ep.releaseStatus}`,
                              description: ep.title,
                              sourceReference: ep.sourceReference,
                              playerTarget: {
                                contentId: ep.contentId,
                                episodeId: ep.id,
                                title: ep.title,
                                subtitle: `${parent?.title || ''} · S${ep.seasonNumber} E${ep.episodeNumber}`,
                                source: ep.source,
                              },
                            })
                          }
                          className="px-3 py-1.5 rounded-lg border border-slate-400/20 text-xs text-slate-200 hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5 text-[#0EA5E9]" />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          disabled={publishBusyId === ep.id}
                          onClick={async () => {
                            setPublishBusyId(ep.id);
                            setErrorMsg(null);
                            try {
                              const isLive =
                                ep.isPublished &&
                                ep.verificationStatus === 'approved' &&
                                (!ep.publicationStatus || ep.publicationStatus === 'published');
                              const res = isLive
                                ? await unpublishEpisodeNow(ep.id, effectiveToken)
                                : await publishEpisodeNow(ep.id, effectiveToken);
                              if (!res.ok || !res.data) {
                                throw new Error(
                                  res.error || 'Failed to update episode status.'
                                );
                              }
                              if (res.data.item) {
                                publishEpisodeToFirestore(res.data.item).catch(() => {});
                              }
                              showNotice(
                                isLive
                                  ? `Unpublished "${ep.title}" (record preserved).`
                                  : `Published "${ep.title}" live!`
                              );
                              if (epServerResult) await loadServerEpisodesPage();
                              await loadAdminCatalog();
                              onCatalogUpdated();
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to update episode status.'
                              );
                            } finally {
                              setPublishBusyId(null);
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                            ep.isPublished && ep.verificationStatus === 'approved'
                              ? 'border-slate-400/20 text-white hover:bg-white/5'
                              : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                          }`}
                        >
                          {publishBusyId === ep.id
                            ? 'Updating...'
                            : ep.isPublished && ep.verificationStatus === 'approved'
                              ? 'Unpublish'
                              : 'Publish Live'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEpisodeId(ep.id);
                            setEpContentId(ep.contentId);
                            setEpSeason(String(ep.seasonNumber));
                            setEpNumber(String(ep.episodeNumber));
                            setEpNumberConfirmed(ep.episodeNumberConfirmed);
                            setEpTitle(ep.title);
                            setEpTitleConfirmed(ep.titleConfirmed);
                            setEpThumbUrl(ep.thumbnailUrl || '');
                            setEpDuration(ep.durationMinutes ? String(ep.durationMinutes) : '42');
                            setEpReleaseStatus(ep.releaseStatus);
                            setEpDate(ep.releaseDate || '');
                            setEpDateConfirmed(ep.releaseDateConfirmed);
                            setEpVideoUrl(ep.source?.url || '');
                            setEpVideoCfId(ep.source?.cloudflareVideoId || '');
                            setEpVideoKind(
                              ep.source?.kind && ep.source.kind !== 'none'
                                ? ep.source.kind
                                : 'cloudflare_stream'
                            );
                            setEpSubLabel(ep.source?.subtitles?.[0]?.label || 'English');
                            setEpSubUrl(ep.source?.subtitles?.[0]?.src || '');
                            setEpIntroStart(
                              ep.introStartSeconds !== undefined ? String(ep.introStartSeconds) : ''
                            );
                            setEpIntroEnd(
                              ep.introEndSeconds !== undefined ? String(ep.introEndSeconds) : ''
                            );
                            setEpSourceRef(ep.sourceReference);
                            setEpValidation(null);
                            setTimeout(
                              () =>
                                epSourceSectionRef.current?.scrollIntoView({
                                  behavior: 'smooth',
                                  block: 'center',
                                }),
                              60
                            );
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-xs text-[#38BDF8] hover:bg-[#0EA5E9]/25 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Video className="h-3.5 w-3.5" />
                          <span>Replace Video</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEpisodeId(ep.id);
                            setEpContentId(ep.contentId);
                            setEpSeason(String(ep.seasonNumber));
                            setEpNumber(String(ep.episodeNumber));
                            setEpNumberConfirmed(ep.episodeNumberConfirmed);
                            setEpTitle(ep.title);
                            setEpTitleConfirmed(ep.titleConfirmed);
                            setEpThumbUrl(ep.thumbnailUrl || '');
                            setEpDuration(ep.durationMinutes ? String(ep.durationMinutes) : '42');
                            setEpReleaseStatus(ep.releaseStatus);
                            setEpDate(ep.releaseDate || '');
                            setEpDateConfirmed(ep.releaseDateConfirmed);
                            setEpVideoUrl(ep.source?.url || '');
                            setEpVideoCfId(ep.source?.cloudflareVideoId || '');
                            setEpVideoKind(
                              ep.source?.kind && ep.source.kind !== 'none'
                                ? ep.source.kind
                                : 'cloudflare_stream'
                            );
                            setEpSubLabel(ep.source?.subtitles?.[0]?.label || 'English');
                            setEpSubUrl(ep.source?.subtitles?.[0]?.src || '');
                            setEpIntroStart(
                              ep.introStartSeconds !== undefined ? String(ep.introStartSeconds) : ''
                            );
                            setEpIntroEnd(
                              ep.introEndSeconds !== undefined ? String(ep.introEndSeconds) : ''
                            );
                            setEpSourceRef(ep.sourceReference);
                            setEpValidation(null);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-white hover:bg-white/5 cursor-pointer"
                        >
                          Edit
                        </button>
                        {confirmDeleteKey === `ep_${ep.id}` ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                const resp = await apiFetch(`/api/admin/episodes/${ep.id}`, {
                                  method: 'DELETE',
                                  token: effectiveToken,
                                });
                                if (resp.ok) {
                                  deleteEpisodeFromFirestore(ep.id).catch(() => {});
                                }
                                setConfirmDeleteKey(null);
                                showNotice(`Deleted episode "${ep.title}".`);
                                await loadAdminCatalog();
                                onCatalogUpdated();
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="px-2 py-1.5 rounded-lg border border-slate-400/20 text-xs text-slate-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(`ep_${ep.id}`)}
                            className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-500/15 cursor-pointer"
                            aria-label="Delete episode"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                  })}
                {epServerResult ? (
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <button
                      type="button"
                      disabled={epServerLoading || epServerResult.page <= 1}
                      onClick={() => loadServerEpisodesPage({ page: epServerResult.page - 1 })}
                      className="min-h-[38px] px-4 rounded-full dm-row-btn text-xs font-semibold text-white cursor-pointer disabled:opacity-40"
                    >
                      Previous Page
                    </button>
                    <span className="text-xs text-slate-400 px-2 tabular-nums">
                      Page {epServerResult.page} of {epServerResult.totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={epServerLoading || epServerResult.page >= epServerResult.totalPages}
                      onClick={() => loadServerEpisodesPage({ page: epServerResult.page + 1 })}
                      className="min-h-[38px] px-4 rounded-full dm-row-btn text-xs font-semibold text-[#38BDF8] cursor-pointer disabled:opacity-40"
                    >
                      Next Page
                    </button>
                  </div>
                ) : (
                  (data.episodes.length > adminEpLimit ||
                    (data.isSummaryPayload &&
                      typeof data.totalEpisodesCount === 'number' &&
                      data.totalEpisodesCount > data.episodes.length)) && (
                    <div className="flex flex-wrap justify-center gap-2 pt-1">
                      {data.episodes.length > adminEpLimit && (
                        <button
                          type="button"
                          onClick={() => setAdminEpLimit((l) => l + 50)}
                          className="min-h-[40px] px-6 rounded-full dm-row-btn text-xs font-semibold text-[#38BDF8] cursor-pointer"
                        >
                          Load More Episodes ({adminEpLimit} of {data.episodes.length})
                        </button>
                      )}
                      {data.isSummaryPayload &&
                        typeof data.totalEpisodesCount === 'number' &&
                        data.totalEpisodesCount > data.episodes.length && (
                          <button
                            type="button"
                            onClick={() => {
                              loadServerEpisodesPage({ page: 1 });
                            }}
                            disabled={epServerLoading}
                            className="min-h-[40px] px-6 rounded-full dm-row-btn text-xs font-semibold text-[#DCEBFA] cursor-pointer disabled:opacity-60"
                          >
                            {epServerLoading
                              ? 'Querying Index...'
                              : `Browse All ${data.totalEpisodesCount.toLocaleString()} (Indexed)`}
                          </button>
                        )}
                    </div>
                  )
                )}
              </div>
            )}

            {/* Two Independent Auto Promo Playlists (Upcoming Drama Promos vs Upcoming Episode Promos) */}
            <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h2 className="font-display font-semibold text-base text-white">
                    Auto Promo Playlists (Channel &amp; Playlist Sources)
                  </h2>
                  <p className="text-xs text-[#C0C7C4]">
                    Preconfigured for Geo Entertainment, ARY Digital, and HUM TV across Upcoming Drama Promos and Upcoming Episode Promos. Clicking Refresh updates only that channel source in the background.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={seedDefaultPromosBusy}
                  onClick={handleSeedDefaultPromoChannels}
                  className="dm-row-btn min-h-[36px] px-3.5 rounded-full text-[11px] font-semibold text-[#38BDF8] inline-flex items-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {seedDefaultPromosBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Tv className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {seedDefaultPromosBusy
                      ? 'Restoring Channels...'
                      : 'Restore Geo / ARY / HUM Defaults'}
                  </span>
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(
                  [
                    {
                      category: 'upcoming_drama' as PromoCategory,
                      heading: 'Group A: Upcoming Drama Promos Playlists',
                      subtitle: 'Channel / playlist URLs for new upcoming drama teasers & first looks.',
                      urlVal: newDramaPromoPlaylistUrl,
                      setUrlVal: setNewDramaPromoPlaylistUrl,
                      channelVal: newDramaPromoPlaylistChannel,
                      setChannelVal: setNewDramaPromoPlaylistChannel,
                      titleVal: newDramaPromoPlaylistTitle,
                      setTitleVal: setNewDramaPromoPlaylistTitle,
                    },
                    {
                      category: 'upcoming_episode' as PromoCategory,
                      heading: 'Group B: Upcoming Episode Promos Playlists',
                      subtitle: 'Channel / playlist URLs for next episode promos of airing dramas.',
                      urlVal: newEpisodePromoPlaylistUrl,
                      setUrlVal: setNewEpisodePromoPlaylistUrl,
                      channelVal: newEpisodePromoPlaylistChannel,
                      setChannelVal: setNewEpisodePromoPlaylistChannel,
                      titleVal: newEpisodePromoPlaylistTitle,
                      setTitleVal: setNewEpisodePromoPlaylistTitle,
                    },
                  ] as const
                ).map((grp) => {
                  const groupSources = (data.promoPlaylistSources || []).filter(
                    (s) => s.category === grp.category
                  );
                  return (
                    <div
                      key={grp.category}
                      className="rounded-2xl bg-[#060D1A] border border-white/10 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                            {grp.heading} ({groupSources.length})
                          </h3>
                          <p className="text-[11px] text-[#C0C7C4]">{grp.subtitle}</p>
                        </div>
                        <button
                          type="button"
                          disabled={
                            promoPlaylistRefreshAllBusy === grp.category || groupSources.length === 0
                          }
                          onClick={() => handleRefreshAllPromoPlaylists(grp.category)}
                          className="dm-row-btn min-h-[34px] px-3 rounded-full text-[11px] font-semibold text-[#38BDF8] disabled:opacity-45 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              promoPlaylistRefreshAllBusy === grp.category ? 'animate-spin' : ''
                            }`}
                          />
                          <span>
                            {promoPlaylistRefreshAllBusy === grp.category
                              ? 'Refreshing...'
                              : 'Refresh All'}
                          </span>
                        </button>
                      </div>

                      {/* Quick Pakistani TV Channel Selectors */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-[#C0C7C4] mr-1">Channel preset:</span>
                        {[
                          'Geo Entertainment',
                          'ARY Digital',
                          'HUM TV',
                          'Green Entertainment',
                          'Express Entertainment',
                        ].map((presetChannel) => (
                          <button
                            key={presetChannel}
                            type="button"
                            onClick={() => {
                              grp.setChannelVal(presetChannel);
                              if (!grp.titleVal.trim()) {
                                grp.setTitleVal(
                                  `${presetChannel} ${
                                    grp.category === 'upcoming_drama'
                                      ? 'Upcoming Dramas'
                                      : 'Upcoming Episodes'
                                  }`
                                );
                              }
                            }}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                              grp.channelVal === presetChannel
                                ? 'border-[#0EA5E9] bg-[#0EA5E9]/20 text-[#38BDF8]'
                                : 'border-white/15 bg-[#0B172E] text-[#C0C7C4] hover:text-white'
                            }`}
                          >
                            {presetChannel}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          value={grp.urlVal}
                          onChange={(e) => grp.setUrlVal(e.target.value)}
                          placeholder="YouTube Playlist or Channel URL *"
                          className="dm-input h-9 px-3 rounded-xl text-xs sm:col-span-2"
                        />
                        <input
                          value={grp.channelVal}
                          onChange={(e) => grp.setChannelVal(e.target.value)}
                          placeholder="TV Channel (e.g. HUM TV)"
                          className="dm-input h-9 px-3 rounded-xl text-xs"
                        />
                        <input
                          value={grp.titleVal}
                          onChange={(e) => grp.setTitleVal(e.target.value)}
                          placeholder="Playlist Label (optional)"
                          className="dm-input h-9 px-3 rounded-xl text-xs"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={promoPlaylistBusyId === `add_${grp.category}`}
                        onClick={() =>
                          handleSavePromoPlaylist(
                            grp.category,
                            grp.urlVal,
                            grp.channelVal,
                            grp.titleVal
                          )
                        }
                        className="dm-pill-cta min-h-[36px] px-4 rounded-full font-semibold text-xs cursor-pointer"
                      >
                        {promoPlaylistBusyId === `add_${grp.category}`
                          ? 'Saving...'
                          : 'Add / Save Playlist'}
                      </button>

                      {groupSources.length > 0 && (
                        <div className="space-y-2 pt-1 max-h-72 overflow-y-auto pr-1">
                          {groupSources.map((src) => {
                            const isEditingThis = editingPromoPlaylist?.id === src.id;
                            if (isEditingThis && editingPromoPlaylist) {
                              return (
                                <div
                                  key={src.id}
                                  className="p-3 rounded-xl bg-[#0B172E] border border-[#0EA5E9]/45 space-y-2 text-xs"
                                >
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <input
                                      value={editingPromoPlaylist.channelName}
                                      onChange={(e) =>
                                        setEditingPromoPlaylist({
                                          ...editingPromoPlaylist,
                                          channelName: e.target.value,
                                        })
                                      }
                                      placeholder="TV Channel *"
                                      className="dm-input h-8 px-2.5 rounded-lg text-xs"
                                    />
                                    <select
                                      value={editingPromoPlaylist.category}
                                      onChange={(e) =>
                                        setEditingPromoPlaylist({
                                          ...editingPromoPlaylist,
                                          category: e.target.value as PromoCategory,
                                        })
                                      }
                                      className="dm-input h-8 px-2.5 rounded-lg text-xs"
                                    >
                                      <option value="upcoming_drama">Upcoming Drama Promos</option>
                                      <option value="upcoming_episode">Upcoming Episode Promos</option>
                                    </select>
                                    <input
                                      value={editingPromoPlaylist.label}
                                      onChange={(e) =>
                                        setEditingPromoPlaylist({
                                          ...editingPromoPlaylist,
                                          label: e.target.value,
                                        })
                                      }
                                      placeholder="Playlist Label"
                                      className="dm-input h-8 px-2.5 rounded-lg text-xs sm:col-span-2"
                                    />
                                    <input
                                      value={editingPromoPlaylist.playlistUrl}
                                      onChange={(e) =>
                                        setEditingPromoPlaylist({
                                          ...editingPromoPlaylist,
                                          playlistUrl: e.target.value,
                                        })
                                      }
                                      placeholder="YouTube Playlist URL *"
                                      className="dm-input h-8 px-2.5 rounded-lg text-xs sm:col-span-2 font-mono"
                                    />
                                  </div>
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={promoPlaylistBusyId === src.id}
                                      onClick={() => setEditingPromoPlaylist(null)}
                                      className="px-3 py-1 rounded-lg border border-white/15 text-[11px] text-[#C0C7C4] hover:text-white cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      disabled={promoPlaylistBusyId === src.id}
                                      onClick={handleUpdatePromoPlaylist}
                                      className="px-3 py-1 rounded-lg bg-[#0EA5E9] text-[#060D1A] text-[11px] font-bold cursor-pointer"
                                    >
                                      {promoPlaylistBusyId === src.id ? 'Saving...' : 'Save Changes'}
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            const isRefreshingThis = Boolean(busyPromoRefreshIds[src.id]);
                            const isSourceMutating = promoPlaylistBusyId === src.id;
                            return (
                              <div
                                key={src.id}
                                className="p-2.5 rounded-xl bg-[#0B172E] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">
                                    {src.label || src.channelName || src.playlistUrl}
                                  </p>
                                  <p className="text-[11px] text-[#38BDF8] truncate">
                                    {src.channelName || 'Channel'}
                                    {isRefreshingThis
                                      ? ' · Syncing channel promos...'
                                      : src.lastSyncedAt
                                        ? ` · Synced ${src.lastSyncedAt.slice(0, 10)}`
                                        : ' · Ready to sync'}
                                  </p>
                                  <p className="text-[11px] text-[#C0C7C4] truncate">
                                    {src.lastStatusNote ||
                                      (src.lastImportedCount !== undefined
                                        ? `${src.lastImportedCount} synced`
                                        : src.playlistUrl)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isRefreshingThis || isSourceMutating}
                                    onClick={() => handleRefreshPromoPlaylist(src)}
                                    className="px-2.5 py-1 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                                  >
                                    <RefreshCw
                                      className={`h-3 w-3 ${isRefreshingThis ? 'animate-spin' : ''}`}
                                    />
                                    <span>{isRefreshingThis ? 'Refreshing...' : 'Refresh'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSourceMutating}
                                    onClick={() =>
                                      setEditingPromoPlaylist({
                                        id: src.id,
                                        category: src.category,
                                        channelName: src.channelName || '',
                                        label: src.label || '',
                                        playlistUrl: src.playlistUrl,
                                      })
                                    }
                                    className="p-1.5 rounded-lg border border-white/15 text-[#C0C7C4] hover:text-white hover:bg-white/5 cursor-pointer"
                                    aria-label="Edit promo playlist source"
                                    title="Edit Channel / Playlist URL"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSourceMutating}
                                    onClick={() => handleDeletePromoPlaylist(src)}
                                    className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-500/15 cursor-pointer"
                                    aria-label="Remove promo playlist source"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Add / Edit Upcoming Promo */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const endpoint = editingPromoId
                  ? `/api/admin/promos/${editingPromoId}`
                  : '/api/admin/promos';
                const method = editingPromoId ? 'PUT' : 'POST';
                const resp = await apiFetch(endpoint, {
                  method,
                  token: effectiveToken,
                  body: JSON.stringify({
                    contentId: promoContentId,
                    promoCategory,
                    channelName: promoChannelName.trim() || undefined,
                    episodeNumber: promoEpNum ? Number(promoEpNum) : undefined,
                    episodeNumberConfirmed: promoEpConfirmed,
                    title: promoTitle,
                    releaseDate: promoDateConfirmed ? promoDate : undefined,
                    releaseDateConfirmed: promoDateConfirmed,
                    teaserSource: promoTeaserUrl
                      ? {
                          kind: promoTeaserUrl.includes('youtube') ? 'embed' : 'hls',
                          url: promoTeaserUrl,
                          availableQualities: ['auto'],
                          subtitles: [],
                          audioTracks: [],
                        }
                      : undefined,
                    sourceReference: promoSourceRef,
                    ...(!editingPromoId ? { publishImmediately: promoPublishNow } : {}),
                  }),
                });
                if (resp.ok) {
                  const j = await safeParseJson<{ item?: UpcomingPromo }>(resp);
                  if (j.ok && j.data?.item) {
                    publishPromoToFirestore(j.data.item).catch(() => {});
                  }
                  showNotice(
                    editingPromoId
                      ? 'Promo updated and published live!'
                      : promoPublishNow
                        ? 'Upcoming promo published live to all users!'
                        : 'Upcoming promo saved as draft.'
                  );
                  setEditingPromoId(null);
                  setPromoCategory('upcoming_episode');
                  setPromoTitle('');
                  setPromoChannelName('');
                  setPromoTeaserUrl('');
                  setPromoSourceRef('');
                  await loadAdminCatalog();
                  onCatalogUpdated();
                } else {
                  const j = await safeParseJson<{ error?: string }>(resp);
                  setErrorMsg(j.error || 'Failed to save promo.');
                }
              }}
              className="dm-card rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display font-semibold text-base text-white">
                  {editingPromoId ? 'Edit Upcoming Promo' : 'Add Upcoming Drama / Episode Promo'}
                </h2>
                {editingPromoId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPromoId(null);
                      setPromoCategory('upcoming_episode');
                      setPromoTitle('');
                      setPromoChannelName('');
                      setPromoTeaserUrl('');
                      setPromoSourceRef('');
                    }}
                    className="text-xs text-[#C0C7C4] hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={promoCategory}
                  onChange={(e) => setPromoCategory(e.target.value as PromoCategory)}
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                >
                  <option value="upcoming_episode">Upcoming Episode Promo</option>
                  <option value="upcoming_drama">Upcoming Drama Promo</option>
                </select>
                <SearchableDramaSelect
                  required
                  value={promoContentId}
                  onChange={(id) => setPromoContentId(id)}
                  items={data.content.filter((c) => c.type === 'drama')}
                  placeholder="Select Drama *"
                  searchPlaceholder="Search drama title or channel..."
                  selectClassName="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  required
                  value={promoTitle}
                  onChange={(e) => setPromoTitle(e.target.value)}
                  placeholder="Promo Title *"
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  type="number"
                  value={promoEpNum}
                  onChange={(e) => setPromoEpNum(e.target.value)}
                  placeholder="Episode # (if confirmed)"
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  type="date"
                  value={promoDate}
                  onChange={(e) => setPromoDate(e.target.value)}
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  value={promoTeaserUrl}
                  onChange={(e) => setPromoTeaserUrl(e.target.value)}
                  placeholder="Official Teaser URL"
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  value={promoChannelName}
                  onChange={(e) => setPromoChannelName(e.target.value)}
                  placeholder="TV Channel (e.g. HUM TV)"
                  className="dm-input h-10 px-3 rounded-xl text-xs"
                />
                <input
                  required
                  value={promoSourceRef}
                  onChange={(e) => setPromoSourceRef(e.target.value)}
                  placeholder="Official Source Reference *"
                  className="dm-input h-10 px-3 rounded-xl text-xs sm:col-span-2"
                />
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-[#E5E7EB]">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={promoEpConfirmed}
                    onChange={(e) => setPromoEpConfirmed(e.target.checked)}
                    className="accent-[#0EA5E9]"
                  />
                  <span>Episode # Confirmed</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={promoDateConfirmed}
                    onChange={(e) => setPromoDateConfirmed(e.target.checked)}
                    className="accent-[#19BDF2]"
                  />
                  <span>Release Date Confirmed</span>
                </label>
                {!editingPromoId && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-[#19BDF2] font-semibold">
                    <input
                      type="checkbox"
                      checked={promoPublishNow}
                      onChange={(e) => setPromoPublishNow(e.target.checked)}
                      className="accent-[#19BDF2]"
                    />
                    <span>Publish live immediately to all users</span>
                  </label>
                )}
              </div>
              <button
                type="submit"
                className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs cursor-pointer"
              >
                {editingPromoId
                  ? 'Save & Publish Promo'
                  : promoPublishNow
                    ? 'Publish Promo Live'
                    : 'Save Promo Draft'}
              </button>
            </form>

            {data.promos.length > 0 && (
              <div className="space-y-4">
                {(() => {
                  const getEffectivePromoCategory = (p: UpcomingPromo): PromoCategory =>
                    p.promoCategory ||
                    (!p.episodeNumber &&
                    /(new\s+drama|coming\s+soon|teaser|first\s+look|trailer)/i.test(p.title)
                      ? 'upcoming_drama'
                      : 'upcoming_episode');
                  const dramaPromoItems = data.promos.filter(
                    (p) => getEffectivePromoCategory(p) === 'upcoming_drama'
                  );
                  const episodePromoItems = data.promos.filter(
                    (p) => getEffectivePromoCategory(p) === 'upcoming_episode'
                  );
                  const groups = [
                    {
                      cat: 'upcoming_drama' as PromoCategory,
                      heading: `UPCOMING DRAMA PROMOS (${dramaPromoItems.length})`,
                      items: dramaPromoItems,
                      toggleTarget: 'upcoming_episode' as PromoCategory,
                      toggleLabel: 'Move to Episode Promos',
                    },
                    {
                      cat: 'upcoming_episode' as PromoCategory,
                      heading: `UPCOMING EPISODE PROMOS (${episodePromoItems.length})`,
                      items: episodePromoItems,
                      toggleTarget: 'upcoming_drama' as PromoCategory,
                      toggleLabel: 'Move to Drama Promos',
                    },
                  ];
                  return groups.map((group) => (
                    <div key={group.cat} className="dm-card rounded-2xl p-4 sm:p-5 space-y-3">
                      <h3 className="text-xs font-bold text-[#38BDF8] uppercase tracking-wider">
                        {group.heading}
                      </h3>
                      {group.items.length === 0 ? (
                        <p className="text-xs text-[#C0C7C4]">No promos in this category yet.</p>
                      ) : (
                        <div className="space-y-2.5">
                          {group.items.map((p) => (
                            <div
                              key={p.id}
                              className="p-3.5 rounded-2xl bg-[#060D1A] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="min-w-0">
                                <p className="text-xs text-[#38BDF8] font-medium">
                                  {p.channelName ? `${p.channelName} · ` : ''}
                                  {p.dramaTitle} · {p.isPublished ? 'Published' : p.verificationStatus}
                                  {p.publishedAt ? ` · ${p.publishedAt.slice(0, 10)}` : ''}
                                </p>
                                <p className="text-sm font-medium text-white truncate">{p.title}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={promoCategoryBusyId === p.id}
                                  onClick={() => handleUpdatePromoCategory(p, group.toggleTarget)}
                                  className="px-3 py-1.5 rounded-lg bg-[#0EA5E9]/15 border border-[#0EA5E9]/35 text-xs font-semibold text-[#38BDF8] hover:bg-[#0EA5E9]/25 cursor-pointer"
                                >
                                  {promoCategoryBusyId === p.id ? 'Moving...' : group.toggleLabel}
                                </button>
                                {p.teaserSource?.url && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openLivePreview({
                                        title: p.title,
                                        badge: `PROMO · ${p.dramaTitle}`,
                                        sourceReference: p.sourceReference,
                                        playerTarget: {
                                          contentId: p.contentId,
                                          title: p.title,
                                          subtitle: p.dramaTitle,
                                          source: p.teaserSource || {
                                            kind: 'none',
                                            url: '',
                                            availableQualities: [],
                                            subtitles: [],
                                            audioTracks: [],
                                          },
                                        },
                                      })
                                    }
                                    className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-white hover:bg-white/5 cursor-pointer"
                                  >
                                    Preview
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPromoId(p.id);
                                    setPromoCategory(getEffectivePromoCategory(p));
                                    setPromoContentId(p.contentId);
                                    setPromoChannelName(p.channelName || '');
                                    setPromoTitle(p.title);
                                    setPromoEpNum(p.episodeNumber ? String(p.episodeNumber) : '');
                                    setPromoEpConfirmed(p.episodeNumberConfirmed);
                                    setPromoDate(p.releaseDate || '');
                                    setPromoDateConfirmed(p.releaseDateConfirmed);
                                    setPromoTeaserUrl(p.teaserSource?.url || '');
                                    setPromoSourceRef(p.sourceReference);
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-[#E5E7EB] hover:bg-white/5 cursor-pointer"
                                >
                                  Edit
                                </button>
                                {confirmDeleteKey === `prm_${p.id}` ? (
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        const resp = await apiFetch(`/api/admin/promos/${p.id}`, {
                                          method: 'DELETE',
                                          token: effectiveToken,
                                        });
                                        if (resp.ok) {
                                          deletePromoFromFirestore(p.id).catch(() => {});
                                        }
                                        setConfirmDeleteKey(null);
                                        await loadAdminCatalog();
                                        onCatalogUpdated();
                                      }}
                                      className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteKey(null)}
                                      className="px-2 py-1.5 rounded-lg border border-white/15 text-xs text-[#C0C7C4] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(`prm_${p.id}`)}
                                    className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-500/15 cursor-pointer"
                                    aria-label="Delete promo"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ));
                })()}
              </div>
            )}

            {/* Add / Edit Live Channel */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const hasStream =
                  Boolean(chStreamUrl.trim() || chStreamCfId.trim()) && chStreamKind !== 'none';
                const endpoint = editingChannelId
                  ? `/api/admin/channels/${editingChannelId}`
                  : '/api/admin/channels';
                const method = editingChannelId ? 'PUT' : 'POST';
                const resp = await apiFetch(endpoint, {
                  method,
                  token: effectiveToken,
                  body: JSON.stringify({
                    name: chName,
                    logoUrl: chLogoUrl,
                    category: chCategory,
                    isLive: chIsLive,
                    sourceReference: chSourceRef,
                    streamSource: {
                      kind: hasStream
                        ? chStreamCfId.trim() && !chStreamUrl.trim()
                          ? 'cloudflare_stream'
                          : chStreamKind
                        : 'none',
                      url: chStreamUrl.trim(),
                      ...(chStreamCfId.trim() ? { cloudflareVideoId: chStreamCfId.trim() } : {}),
                      availableQualities: hasStream ? ['auto'] : [],
                      subtitles: [],
                      audioTracks: [],
                    },
                  }),
                });
                if (resp.ok) {
                  const j = await safeParseJson<{ item?: LiveChannel }>(resp);
                  if (j.ok && j.data?.item) {
                    publishChannelToFirestore(j.data.item).catch(() => {});
                  }
                  showNotice(
                    editingChannelId
                      ? 'Live channel updated and published live!'
                      : 'Live channel published live to all users!'
                  );
                  setEditingChannelId(null);
                  setChName('');
                  setChLogoUrl('');
                  setChStreamUrl('');
                  setChStreamCfId('');
                  setChSourceRef('');
                  setChValidation(null);
                  await loadAdminCatalog();
                  onCatalogUpdated();
                } else {
                  const j = await safeParseJson<{ error?: string }>(resp);
                  setErrorMsg(j.error || 'Failed to save channel.');
                }
              }}
              className="dm-card rounded-2xl p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                  <Radio className="h-4 w-4 text-[#0EA5E9]" />
                  <span>{editingChannelId ? 'Edit Live Channel' : 'Add Authorized Live TV Channel'}</span>
                </h2>
                {editingChannelId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingChannelId(null);
                      setChName('');
                      setChLogoUrl('');
                      setChStreamUrl('');
                      setChStreamCfId('');
                      setChSourceRef('');
                      setChValidation(null);
                    }}
                    className="text-xs text-slate-400 hover:text-white cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={chName}
                  onChange={(e) => setChName(e.target.value)}
                  placeholder="Channel Name *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={chLogoUrl}
                  onChange={(e) => setChLogoUrl(e.target.value)}
                  placeholder="Channel Logo URL"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={chCategory}
                  onChange={(e) => setChCategory(e.target.value)}
                  placeholder="Category (e.g. Entertainment)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <select
                  value={chStreamKind}
                  onChange={(e) => setChStreamKind(e.target.value as MediaSourceConfig['kind'])}
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                >
                  <option value="hls">Authorized HLS Live (.m3u8)</option>
                  <option value="cloudflare_stream">Cloudflare Stream Live</option>
                  <option value="embed">Official Channel Embed</option>
                  <option value="none">Unavailable / Offline</option>
                </select>
                <input
                  value={chStreamCfId}
                  onChange={(e) => setChStreamCfId(e.target.value)}
                  placeholder="Cloudflare UID (optional)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs font-mono text-white"
                />
                <input
                  required
                  value={chSourceRef}
                  onChange={(e) => setChSourceRef(e.target.value)}
                  placeholder="Broadcast Authorization Source *"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white"
                />
                <input
                  value={chStreamUrl}
                  onChange={(e) => setChStreamUrl(e.target.value)}
                  placeholder="Authorized Live Stream URL (leave blank if unavailable)"
                  className="h-10 px-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/20 text-xs text-white sm:col-span-2"
                />
                <button
                  type="button"
                  onClick={() =>
                    validateSourceNow(
                      { kind: chStreamKind, url: chStreamUrl, cloudflareVideoId: chStreamCfId },
                      setChValidation
                    )
                  }
                  className="h-10 px-3 rounded-xl border border-slate-400/25 text-xs text-white hover:bg-white/5 cursor-pointer"
                >
                  Validate Live Stream
                </button>
              </div>
              {renderValidationBadge(chValidation)}
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={chIsLive}
                  onChange={(e) => setChIsLive(e.target.checked)}
                  className="accent-[#0EA5E9]"
                />
                <span>Channel Currently Live</span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="dm-pill-cta min-h-[40px] px-5 rounded-full font-semibold text-xs cursor-pointer"
                >
                  {editingChannelId ? 'Save Channel Changes' : 'Add Live Channel'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const resp = await apiFetch('/api/admin/channels/restore-from-backup', {
                      method: 'POST',
                      token: effectiveToken,
                    });
                    const parsed = await safeParseJson<{ message?: string; error?: string }>(resp);
                    if (resp.ok && parsed.ok) {
                      showNotice(parsed.data?.message || 'Checked latest backup for live channels.');
                      await loadAdminCatalog();
                      onCatalogUpdated();
                    } else {
                      setErrorMsg(parsed.data?.error || 'Could not restore channels from backup.');
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-full dm-row-btn text-xs font-semibold text-[#38BDF8] cursor-pointer"
                >
                  Restore Channels from Backup
                </button>
              </div>
            </form>

            {data.channels.length > 0 && (
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-400 uppercase tracking-wider">
                  Live Channels ({data.channels.length})
                </h3>
                {data.channels.map((ch) => (
                  <div
                    key={ch.id}
                    className="dm-card p-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs text-[#0EA5E9] font-medium">
                        {ch.category} · {ch.isPublished ? 'Published' : ch.verificationStatus} ·{' '}
                        {getSourceBadgeText(ch.streamSource)}
                      </p>
                      <p className="text-sm font-medium text-white truncate">{ch.name}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          openLivePreview({
                            title: ch.name,
                            badge: `LIVE CHANNEL · ${ch.category}`,
                            sourceReference: ch.sourceReference,
                            playerTarget: {
                              contentId: ch.id,
                              title: ch.name,
                              subtitle: ch.category,
                              isLive: true,
                              source: ch.streamSource,
                            },
                          })
                        }
                        className="px-3 py-1.5 rounded-lg border border-slate-400/20 text-xs text-slate-200 hover:bg-white/5 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5 text-[#0EA5E9]" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const resp = await apiFetch(`/api/admin/channels/${encodeURIComponent(ch.id)}/test`, {
                            method: 'POST',
                            token: effectiveToken,
                          });
                          const parsed = await safeParseJson<{
                            reachable?: boolean;
                            status?: number | null;
                            latencyMs?: number;
                            reason?: string;
                          }>(resp);
                          if (resp.ok && parsed.ok && parsed.data) {
                            if (parsed.data.reachable) {
                              showNotice(`${ch.name}: Stream reachable (${parsed.data.reason}, ${parsed.data.latencyMs} ms).`);
                            } else {
                              setErrorMsg(`${ch.name}: ${parsed.data.reason || 'Stream unreachable.'}`);
                            }
                          } else {
                            setErrorMsg(`Failed to test connectivity for ${ch.name}.`);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-sky-400/30 text-xs text-[#38BDF8] hover:bg-sky-400/10 cursor-pointer"
                      >
                        Test
                      </button>
                      {ch.verificationStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={async () => {
                            const resp = await apiFetch(`/api/admin/channels/${ch.id}`, {
                              method: 'PUT',
                              token: effectiveToken,
                              body: JSON.stringify({ isPublished: !ch.isPublished }),
                            });
                            const parsed = await safeParseJson<{ item?: LiveChannel }>(resp);
                            if (parsed.ok && parsed.data?.item) {
                              publishChannelToFirestore(parsed.data.item).catch(() => {});
                            }
                            await loadAdminCatalog();
                            onCatalogUpdated();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-400/20 text-xs text-white hover:bg-white/5 cursor-pointer"
                        >
                          {ch.isPublished ? 'Unpublish' : 'Publish'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingChannelId(ch.id);
                          setChName(ch.name);
                          setChLogoUrl(ch.logoUrl || '');
                          setChCategory(ch.category);
                          setChIsLive(ch.isLive);
                          setChStreamKind(
                            ch.streamSource?.kind && ch.streamSource.kind !== 'none'
                              ? ch.streamSource.kind
                              : 'hls'
                          );
                          setChStreamCfId(ch.streamSource?.cloudflareVideoId || '');
                          setChStreamUrl(ch.streamSource?.url || '');
                          setChSourceRef(ch.sourceReference);
                          setChValidation(null);
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-400/20 text-xs text-slate-200 hover:bg-white/5 cursor-pointer"
                      >
                        Edit
                      </button>
                      {confirmDeleteKey === `ch_${ch.id}` ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              const resp = await apiFetch(`/api/admin/channels/${ch.id}`, {
                                method: 'DELETE',
                                token: effectiveToken,
                              });
                              if (resp.ok) {
                                deleteChannelFromFirestore(ch.id).catch(() => {});
                              }
                              setConfirmDeleteKey(null);
                              await loadAdminCatalog();
                              onCatalogUpdated();
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey(null)}
                            className="px-2 py-1.5 rounded-lg border border-slate-400/20 text-xs text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteKey(`ch_${ch.id}`)}
                          className="p-1.5 rounded-lg border border-red-500/25 text-red-400 hover:bg-red-500/15 cursor-pointer"
                          aria-label="Delete channel"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 4. UPLOAD & IMPORT MANAGEMENT */}
        {data && screen === 'admin_upload_import' && (
          <div className="space-y-6 animate-dm-fade-up">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-white">
                  Upload Center & Bulk Importer
                </h1>
                <p className="text-xs text-[#C0C0C0]">
                  Single episodes, full playlists, JSON bulk import, direct Cloudflare file uploads, and URL transfers.
                </p>
              </div>
              <span className="text-xs px-3 py-1.5 rounded-full border border-sky-500/30 bg-[#060D1A]/50 text-slate-300 self-start sm:self-auto">
                Cloudflare Stream:{' '}
                <strong className={data.integrations.cloudflareConfigured ? 'text-[#38BDF8]' : 'text-[#C0C7C4]'}>
                  {data.integrations.cloudflareConfigured ? 'Connected' : 'Credentials Missing'}
                </strong>
              </span>
            </div>

            {/* 5 Upload Modes Selector */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
              {(
                [
                  {
                    id: 'single_episode' as UploadJobMode,
                    label: 'Upload Single Episode',
                    sub: 'File or URL to Drama',
                    icon: <Tv className="h-4 w-4" />,
                  },
                  {
                    id: 'playlist_url' as UploadJobMode,
                    label: 'Upload Full Playlist',
                    sub: 'YouTube, M3U & JSON',
                    icon: <Layers className="h-4 w-4" />,
                  },
                  {
                    id: 'bulk_import' as UploadJobMode,
                    label: 'Bulk Import',
                    sub: 'Multi-Item JSON',
                    icon: <FileJson className="h-4 w-4" />,
                  },
                  {
                    id: 'file_upload' as UploadJobMode,
                    label: 'Upload Video File',
                    sub: 'Direct MP4 / MKV / MOV',
                    icon: <CloudUpload className="h-4 w-4" />,
                  },
                  {
                    id: 'url_copy' as UploadJobMode,
                    label: 'Add Video by URL',
                    sub: 'Copy URL & Link Check',
                    icon: <Link2 className="h-4 w-4" />,
                  },
                ] as const
              ).map((m) => {
                const active = activeUploadMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setActiveUploadMode(m.id)}
                    className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-1.5 ${
                      active
                        ? 'dm-pill-cta border-[#38BDF8] shadow-[0_0_20px_rgba(14,165,233,0.25)]'
                        : 'dm-card border-sky-500/20 text-slate-200 hover:border-sky-400/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span>{m.icon}</span>
                    </div>
                    <span className="font-display font-bold text-xs leading-tight">{m.label}</span>
                    <span
                      className={`text-[11px] leading-tight ${
                        active ? 'text-[#041122]/75 font-medium' : 'text-slate-400'
                      }`}
                    >
                      {m.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {!data.integrations.cloudflareConfigured && (
              <div className="rounded-xl bg-[#0B172E] border border-white/15 p-3.5 flex items-start gap-2.5 text-xs text-[#C0C7C4]">
                <AlertTriangle className="h-4 w-4 text-[#C0C7C4] shrink-0 mt-0.5" />
                <span>
                  Cloudflare Stream credentials (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN) are not set on the server. Direct file uploads and Cloudflare URL transfers require these secrets; direct HLS/MP4 URLs and official playlist embeds remain supported.
                </span>
              </div>
            )}

            {/* MODE 1: UPLOAD SINGLE EPISODE */}
            {activeUploadMode === 'single_episode' && (
              <form
                onSubmit={handleSingleEpisodeUpload}
                className="dm-card rounded-2xl p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <Tv className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Upload Single Episode</span>
                  </h2>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSingleEpDramaMode('existing')}
                      className={`px-3 py-1.5 rounded-full cursor-pointer ${
                        singleEpDramaMode === 'existing'
                          ? 'bg-[#0EA5E9] text-[#041122] font-semibold'
                          : 'border border-slate-400/25 text-slate-300'
                      }`}
                    >
                      Existing Drama
                    </button>
                    <button
                      type="button"
                      onClick={() => setSingleEpDramaMode('new')}
                      className={`px-3 py-1.5 rounded-full cursor-pointer ${
                        singleEpDramaMode === 'new'
                          ? 'bg-[#0EA5E9] text-[#041122] font-semibold'
                          : 'border border-slate-400/25 text-slate-300'
                      }`}
                    >
                      Quick Create Drama
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {singleEpDramaMode === 'existing' ? (
                    <DramaSearchPicker
                      value={singleEpContentId}
                      onChange={setSingleEpContentId}
                      fallbackDramas={data.content.filter((c) => c.type === 'drama')}
                      authToken={effectiveToken}
                      className="sm:col-span-2"
                    />
                  ) : (
                    <>
                      <input
                        required
                        value={singleEpNewDramaTitle}
                        onChange={(e) => setSingleEpNewDramaTitle(e.target.value)}
                        placeholder="New Drama Title *"
                        className="dm-input h-10 px-3 rounded-xl text-xs"
                      />
                      <input
                        value={singleEpNewDramaChannel}
                        onChange={(e) => setSingleEpNewDramaChannel(e.target.value)}
                        placeholder="Channel / Studio (e.g. HUM TV)"
                        className="dm-input h-10 px-3 rounded-xl text-xs"
                      />
                    </>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min={1}
                      value={singleEpSeason}
                      onChange={(e) => setSingleEpSeason(e.target.value)}
                      placeholder="Season #"
                      className="dm-input h-10 px-3 rounded-xl text-xs"
                    />
                    <input
                      type="number"
                      min={1}
                      value={singleEpNumber}
                      onChange={(e) => setSingleEpNumber(e.target.value)}
                      placeholder="Ep #"
                      className="dm-input h-10 px-3 rounded-xl text-xs"
                    />
                  </div>
                  <input
                    required
                    value={singleEpTitle}
                    onChange={(e) => setSingleEpTitle(e.target.value)}
                    placeholder="Episode Title *"
                    className="dm-input h-10 px-3 rounded-xl text-xs sm:col-span-2"
                  />
                  <input
                    value={singleEpThumbnailUrl}
                    onChange={(e) => setSingleEpThumbnailUrl(e.target.value)}
                    placeholder="Episode Thumbnail URL (optional)"
                    className="dm-input h-10 px-3 rounded-xl text-xs"
                  />
                </div>

                {/* Source selector: File vs URL */}
                <div className="rounded-xl bg-[#060D1A]/50 border border-sky-500/20 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">Episode Video Source</span>
                    <div className="flex gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setSingleEpSourceKind('file')}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          singleEpSourceKind === 'file'
                            ? 'bg-[#0EA5E9] text-[#041122] font-semibold'
                            : 'border border-slate-400/25 text-slate-300'
                        }`}
                      >
                        Upload Video File
                      </button>
                      <button
                        type="button"
                        onClick={() => setSingleEpSourceKind('url')}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          singleEpSourceKind === 'url'
                            ? 'bg-[#0EA5E9] text-[#041122] font-semibold'
                            : 'border border-slate-400/25 text-slate-300'
                        }`}
                      >
                        Paste Video URL
                      </button>
                    </div>
                  </div>

                  {singleEpSourceKind === 'file' ? (
                    <label className="dm-input h-11 px-3.5 rounded-xl text-xs text-slate-200 flex items-center justify-between gap-2 cursor-pointer overflow-hidden">
                      <span className="truncate">
                        {singleEpFile
                          ? `${singleEpFile.name} (${(singleEpFile.size / (1024 * 1024)).toFixed(1)} MB)`
                          : 'Choose MP4 / MKV / MOV / WebM episode file...'}
                      </span>
                      <Upload className="h-4 w-4 text-[#0EA5E9] shrink-0" />
                      <input
                        type="file"
                        accept="video/*"
                        className="hidden"
                        onChange={(e) => setSingleEpFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  ) : (
                    <div className="space-y-2.5">
                      <input
                        value={singleEpUrl}
                        onChange={(e) => setSingleEpUrl(e.target.value)}
                        placeholder="https://... (.mp4, .m3u8, Cloudflare Stream URL, or YouTube URL)"
                        className="dm-input w-full h-10 px-3.5 rounded-xl text-xs"
                      />
                      <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={singleEpTransferCf}
                          onChange={(e) => setSingleEpTransferCf(e.target.checked)}
                          className="accent-[#0EA5E9]"
                        />
                        <span>
                          Transfer direct MP4/HLS video into Cloudflare Stream (YouTube links remain official embed)
                        </span>
                      </label>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={singleEpApproveNow}
                      onChange={(e) => setSingleEpApproveNow(e.target.checked)}
                      className="accent-[#0EA5E9]"
                    />
                    <span>Approve & publish episode automatically when video is ready</span>
                  </label>
                  <button
                    type="submit"
                    disabled={singleEpBusy}
                    className="dm-pill-cta min-h-[42px] px-6 rounded-full font-semibold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {singleEpBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="h-4 w-4" />
                    )}
                    <span>
                      {singleEpBusy
                        ? 'Uploading Episode...'
                        : singleEpSourceKind === 'file'
                          ? 'Upload & Publish Episode'
                          : 'Queue & Attach Episode'}
                    </span>
                  </button>
                </div>

                {singleEpProgress !== null && (
                  <div className="space-y-1.5 pt-2">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>{singleEpStatusText}</span>
                      <span className="font-mono tabular-nums text-[#0EA5E9]">
                        {singleEpProgress}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#060D1A]/70 overflow-hidden">
                      <div
                        className="h-full bg-[#0EA5E9] transition-all"
                        style={{ width: `${singleEpProgress}%` }}
                      />
                    </div>
                  </div>
                )}
              </form>
            )}

            {/* MODE 2: UPLOAD FULL PLAYLIST (YouTube Complete Drama & Movie Playlists, M3U / JSON Feeds) */}
            {activeUploadMode === 'playlist_url' && (
              <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="space-y-1">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <Layers className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Upload Complete Drama &amp; Movie Playlists (Shorts Excluded)</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    Paste a complete drama playlist, movie playlist, or official YouTube channel URL. Automatically identifies drama playlists vs movie playlists across all pages while strictly excluding YouTube Shorts, single clips, teasers, and promos.
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    value={playlistUrlInput}
                    onChange={(e) => setPlaylistUrlInput(e.target.value)}
                    placeholder="https://www.youtube.com/playlist?list=... or https://www.youtube.com/@Channel"
                    className="dm-input flex-1 h-10 px-3.5 rounded-xl text-xs"
                  />
                  <button
                    type="button"
                    disabled={playlistBusy || !playlistUrlInput.trim()}
                    onClick={async () => {
                      const rawUrl = playlistUrlInput.trim();
                      playlistPollCancelledRef.current = false;
                      setPlaylistBusy(true);
                      setErrorMsg(null);
                      setPlaylistMeta(null);
                      setPlaylistItems([]);
                      setChannelDirectory(null);
                      setPlaylistImportProgress(null);
                      setPlaylistFetchJobId(null);

                      // Detect if input is a YouTube Channel URL without ?list= -> discover categorized playlists cleanly
                      const looksLikeYtChannel =
                        /(?:youtube\.com|youtu\.be)/i.test(rawUrl) &&
                        !/[?&]list=/i.test(rawUrl) &&
                        !/[?&]v=/i.test(rawUrl);

                      if (looksLikeYtChannel) {
                        try {
                          const discResp = await apiFetch('/api/admin/import/channel-playlists', {
                            method: 'POST',
                            token: effectiveToken,
                            body: JSON.stringify({ url: rawUrl }),
                          });
                          const discParsed = await safeParseJson<{
                            channelTitle?: string;
                            dramaPlaylists?: DiscoveredChannelPlaylistUI[];
                            moviePlaylists?: DiscoveredChannelPlaylistUI[];
                            ostPlaylists?: DiscoveredChannelPlaylistUI[];
                            promoPlaylists?: DiscoveredChannelPlaylistUI[];
                            excludedCount?: number;
                            error?: string;
                          }>(discResp);
                          const discJson = discParsed.data;
                          if (!discParsed.ok || !discJson) {
                            setErrorMsg(discJson?.error || discParsed.error || 'Could not inspect channel playlists.');
                          } else {
                            setChannelDirectory({
                              channelTitle: discJson.channelTitle || 'Official Channel',
                              dramaPlaylists: discJson.dramaPlaylists || [],
                              moviePlaylists: discJson.moviePlaylists || [],
                              ostPlaylists: discJson.ostPlaylists || [],
                              promoPlaylists: discJson.promoPlaylists || [],
                              excludedCount: discJson.excludedCount || 0,
                            });
                          }
                        } catch {
                          setErrorMsg('Network error inspecting channel playlists.');
                        } finally {
                          setPlaylistBusy(false);
                        }
                        return;
                      }

                      setPlaylistFetchProgress({
                        status: 'fetching',
                        pagesFetched: 0,
                        retrievedCount: 0,
                        failedPages: [],
                      });

                      const mapJobToUi = (job: {
                        jobId: string;
                        status: 'fetching' | 'completed' | 'partial_error' | 'failed';
                        playlistTitle: string;
                        channelTitle: string;
                        playlistCategory?: 'drama' | 'movie' | 'ost' | 'promo';
                        usedApi: string;
                        canonicalFeedUrl: string;
                        pagesFetched: number;
                        retrievedCount: number;
                        totalResultsReported?: number;
                        remainingCount?: number;
                        failedPages?: FailedPlaylistPageUI[];
                        truncated?: boolean;
                        providerLimitation?: string;
                        notice?: string;
                        error?: string;
                        isChannelDirectory?: boolean;
                        dramaPlaylists?: DiscoveredChannelPlaylistUI[];
                        moviePlaylists?: DiscoveredChannelPlaylistUI[];
                        ostPlaylists?: DiscoveredChannelPlaylistUI[];
                        promoPlaylists?: DiscoveredChannelPlaylistUI[];
                        excludedPlaylistsCount?: number;
                        items?: DiscoveredPlaylistItemUI[];
                      }) => {
                        if (job.isChannelDirectory) {
                          setChannelDirectory({
                            channelTitle: job.channelTitle || 'Official Channel',
                            dramaPlaylists: job.dramaPlaylists || [],
                            moviePlaylists: job.moviePlaylists || [],
                            ostPlaylists: job.ostPlaylists || [],
                            promoPlaylists: job.promoPlaylists || [],
                            excludedCount: job.excludedPlaylistsCount || 0,
                          });
                          setPlaylistFetchProgress(null);
                          return;
                        }
                        setPlaylistFetchProgress({
                          status: job.status,
                          pagesFetched: job.pagesFetched || 0,
                          retrievedCount: job.retrievedCount || job.items?.length || 0,
                          totalResultsReported: job.totalResultsReported,
                          remainingCount: job.remainingCount,
                          failedPages: job.failedPages || [],
                        });
                        if (job.items && job.items.length > 0) {
                          if (
                            job.playlistCategory === 'movie' ||
                            job.playlistCategory === 'drama' ||
                            job.playlistCategory === 'ost'
                          ) {
                            setPlaylistImportKind(job.playlistCategory);
                          }
                          setPlaylistMeta({
                            playlistTitle: job.playlistTitle,
                            channelTitle: job.channelTitle,
                            playlistCategory: job.playlistCategory,
                            usedApi: job.usedApi,
                            canonicalFeedUrl: job.canonicalFeedUrl,
                            pagesFetched: job.pagesFetched,
                            totalResultsReported: job.totalResultsReported,
                            remainingCount: job.remainingCount,
                            truncated: job.truncated,
                            providerLimitation: job.providerLimitation,
                            notice: job.notice,
                          });
                          setPlaylistNewDramaTitle((prev) => prev || job.playlistTitle || '');
                          setPlaylistItems((prev) => {
                            const prevById = new Map(prev.map((p) => [p.videoId, p]));
                            return (job.items || []).map((it, idx) => {
                              const existingUi = prevById.get(it.videoId);
                              return (
                                existingUi || {
                                  ...it,
                                  selected: !it.alreadyExists,
                                  customEpisodeNumber: String(
                                    it.parsedEpisodeNumber || it.playlistPosition || idx + 1
                                  ),
                                  customSeasonNumber: String(it.parsedSeasonNumber || 1),
                                  customTitle: it.title || `Episode ${idx + 1}`,
                                  customThumbnailUrl: it.thumbnailUrl || '',
                                  importStatus: 'pending',
                                }
                              );
                            });
                          });
                        }
                      };

                      try {
                        const startResp = await apiFetch('/api/admin/import/playlist-fetch/start', {
                          method: 'POST',
                          token: effectiveToken,
                          body: JSON.stringify({ url: rawUrl }),
                        });
                        const startParsed = await safeParseJson<{ job?: { jobId?: string }; error?: string }>(startResp);
                        const startJson = startParsed.data;
                        if (!startParsed.ok || !startJson?.job?.jobId) {
                          setErrorMsg(startJson?.error || startParsed.error || 'Failed to start playlist inspection.');
                          setPlaylistFetchProgress(null);
                          setPlaylistBusy(false);
                          return;
                        }

                        const jobId = startJson.job.jobId;
                        setPlaylistFetchJobId(jobId);

                        while (!playlistPollCancelledRef.current) {
                          await new Promise((r) => setTimeout(r, 400));
                          const targetParam =
                            playlistTargetMode === 'existing' && playlistTargetDramaId
                              ? `?targetContentId=${encodeURIComponent(playlistTargetDramaId)}`
                              : '';
                          const pollResp = await apiFetch(
                            `/api/admin/import/playlist-fetch/${jobId}${targetParam}`,
                            { token: effectiveToken }
                          );
                          const pollParsed = await safeParseJson<{
                            job?: Parameters<typeof mapJobToUi>[0];
                            error?: string;
                          }>(pollResp);
                          const pollJson = pollParsed.data;
                          if (!pollParsed.ok || !pollJson?.job) {
                            setErrorMsg(pollJson?.error || pollParsed.error || 'Failed polling playlist progress.');
                            break;
                          }
                          mapJobToUi(pollJson.job);
                          if (pollJson.job.status !== 'fetching') {
                            if (
                              pollJson.job.status === 'failed' &&
                              pollJson.job.error &&
                              !pollJson.job.isChannelDirectory
                            ) {
                              setErrorMsg(pollJson.job.error);
                            }
                            break;
                          }
                        }
                      } catch {
                        setErrorMsg('Network error contacting playlist importer.');
                      } finally {
                        setPlaylistBusy(false);
                      }
                    }}
                    className="dm-pill-cta min-h-[40px] px-5 rounded-full disabled:opacity-50 font-semibold text-xs whitespace-nowrap cursor-pointer"
                  >
                    {playlistBusy ? 'Inspecting...' : 'Fetch Playlist / Channel'}
                  </button>
                </div>

                {/* Channel Directory: Separated Drama Playlists vs Movie Playlists (Shorts Excluded) */}
                {channelDirectory && (
                  <div className="rounded-2xl bg-[#060D1A]/55 border border-sky-500/25 p-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-white">
                          {channelDirectory.channelTitle} — Categorized Playlists
                        </p>
                        <p className="text-[11px] text-slate-400">
                          {channelDirectory.dramaPlaylists.length} Drama playlists ·{' '}
                          {channelDirectory.moviePlaylists.length} Movie playlists ·{' '}
                          {channelDirectory.ostPlaylists.length} OST playlists ·{' '}
                          {channelDirectory.promoPlaylists.length} Promo playlists ·{' '}
                          {channelDirectory.excludedCount} Shorts/clip playlists excluded
                        </p>
                      </div>
                    </div>

                    {channelDirectory.dramaPlaylists.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                          Complete Drama Playlists ({channelDirectory.dramaPlaylists.length})
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-60 overflow-y-auto pr-1">
                          {channelDirectory.dramaPlaylists.map((pl) => (
                            <div
                              key={pl.playlistId}
                              className="p-2.5 rounded-xl bg-[#060D1A]/70 border border-slate-500/20 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {pl.thumbnailUrl && (
                                  <img
                                    src={pl.thumbnailUrl}
                                    alt={pl.title}
                                    referrerPolicy="no-referrer"
                                    className="w-14 h-9 rounded object-contain bg-[#060D1A] shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">{pl.title}</p>
                                  <p className="text-[11px] text-slate-400">
                                    Drama Playlist{pl.itemCount ? ` · ${pl.itemCount} videos` : ''}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  setPlaylistUrlInput(pl.playlistUrl);
                                  setPlaylistImportKind('drama');
                                  setPlaylistNewDramaTitle(pl.title);
                                  setPlaylistTargetMode('new');
                                  setChannelDirectory(null);
                                  setPlaylistBusy(true);
                                  setErrorMsg(null);
                                  setPlaylistFetchProgress({
                                    status: 'fetching',
                                    pagesFetched: 0,
                                    retrievedCount: 0,
                                    failedPages: [],
                                  });
                                  try {
                                    const sResp = await apiFetch('/api/admin/import/playlist-fetch/start', {
                                      method: 'POST',
                                      token: effectiveToken,
                                      body: JSON.stringify({ url: pl.playlistUrl }),
                                    });
                                    const sParsed = await safeParseJson<{ job?: { jobId?: string }; error?: string }>(sResp);
                                    const sJson = sParsed.data;
                                    if (!sParsed.ok || !sJson?.job?.jobId) {
                                      setErrorMsg(sJson?.error || sParsed.error || 'Failed to load playlist.');
                                      setPlaylistFetchProgress(null);
                                    } else {
                                      const jid = sJson.job.jobId;
                                      setPlaylistFetchJobId(jid);
                                      while (!playlistPollCancelledRef.current) {
                                        await new Promise((r) => setTimeout(r, 400));
                                        const pResp = await apiFetch(`/api/admin/import/playlist-fetch/${jid}`, {
                                          token: effectiveToken,
                                        });
                                        const pParsed = await safeParseJson<{ job?: any }>(pResp);
                                        const pJson = pParsed.data;
                                        if (!pParsed.ok || !pJson?.job) break;
                                        const j = pJson.job;
                                        setPlaylistFetchProgress({
                                          status: j.status,
                                          pagesFetched: j.pagesFetched || 0,
                                          retrievedCount: j.retrievedCount || j.items?.length || 0,
                                          totalResultsReported: j.totalResultsReported,
                                          remainingCount: j.remainingCount,
                                          failedPages: j.failedPages || [],
                                        });
                                        if (j.items?.length) {
                                          setPlaylistMeta({
                                            playlistTitle: j.playlistTitle,
                                            channelTitle: j.channelTitle,
                                            playlistCategory: 'drama',
                                            usedApi: j.usedApi,
                                            canonicalFeedUrl: j.canonicalFeedUrl,
                                            pagesFetched: j.pagesFetched,
                                            totalResultsReported: j.totalResultsReported,
                                            remainingCount: j.remainingCount,
                                            truncated: j.truncated,
                                            providerLimitation: j.providerLimitation,
                                            notice: j.notice,
                                          });
                                          setPlaylistItems(
                                            (j.items as DiscoveredPlaylistItemUI[]).map((it, idx) => ({
                                              ...it,
                                              selected: !it.alreadyExists,
                                              customEpisodeNumber: String(
                                                it.parsedEpisodeNumber || it.playlistPosition || idx + 1
                                              ),
                                              customSeasonNumber: String(it.parsedSeasonNumber || 1),
                                              customTitle: it.title || `Episode ${idx + 1}`,
                                              customThumbnailUrl: it.thumbnailUrl || '',
                                              importStatus: 'pending',
                                            }))
                                          );
                                        }
                                        if (j.status !== 'fetching') {
                                          if (j.status === 'failed' && j.error) setErrorMsg(j.error);
                                          break;
                                        }
                                      }
                                    }
                                  } finally {
                                    setPlaylistBusy(false);
                                  }
                                }}
                                className="dm-pill-cta px-3 py-1.5 rounded-full font-semibold text-[11px] shrink-0 cursor-pointer"
                              >
                                Load Drama
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {channelDirectory.moviePlaylists.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-500/20">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E5E7EB]">
                          Complete Movie Playlists ({channelDirectory.moviePlaylists.length})
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-52 overflow-y-auto pr-1">
                          {channelDirectory.moviePlaylists.map((pl) => (
                            <div
                              key={pl.playlistId}
                              className="p-2.5 rounded-xl bg-[#060D1A]/70 border border-white/15 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {pl.thumbnailUrl && (
                                  <img
                                    src={pl.thumbnailUrl}
                                    alt={pl.title}
                                    referrerPolicy="no-referrer"
                                    className="w-14 h-9 rounded object-contain bg-[#060D1A] shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">{pl.title}</p>
                                  <p className="text-[11px] text-[#C0C7C4]">
                                    Movie Playlist{pl.itemCount ? ` · ${pl.itemCount} movies` : ''}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  setPlaylistUrlInput(pl.playlistUrl);
                                  setPlaylistImportKind('movie');
                                  setPlaylistNewDramaTitle(pl.title);
                                  setChannelDirectory(null);
                                  setPlaylistBusy(true);
                                  setErrorMsg(null);
                                  setPlaylistFetchProgress({
                                    status: 'fetching',
                                    pagesFetched: 0,
                                    retrievedCount: 0,
                                    failedPages: [],
                                  });
                                  try {
                                    const sResp = await apiFetch('/api/admin/import/playlist-fetch/start', {
                                      method: 'POST',
                                      token: effectiveToken,
                                      body: JSON.stringify({ url: pl.playlistUrl }),
                                    });
                                    const sParsed = await safeParseJson<{ job?: { jobId?: string }; error?: string }>(sResp);
                                    const sJson = sParsed.data;
                                    if (!sParsed.ok || !sJson?.job?.jobId) {
                                      setErrorMsg(sJson?.error || sParsed.error || 'Failed to load movie playlist.');
                                      setPlaylistFetchProgress(null);
                                    } else {
                                      const jid = sJson.job.jobId;
                                      setPlaylistFetchJobId(jid);
                                      while (!playlistPollCancelledRef.current) {
                                        await new Promise((r) => setTimeout(r, 400));
                                        const pResp = await apiFetch(`/api/admin/import/playlist-fetch/${jid}`, {
                                          token: effectiveToken,
                                        });
                                        const pParsed = await safeParseJson<{ job?: any }>(pResp);
                                        const pJson = pParsed.data;
                                        if (!pParsed.ok || !pJson?.job) break;
                                        const j = pJson.job;
                                        setPlaylistFetchProgress({
                                          status: j.status,
                                          pagesFetched: j.pagesFetched || 0,
                                          retrievedCount: j.retrievedCount || j.items?.length || 0,
                                          totalResultsReported: j.totalResultsReported,
                                          remainingCount: j.remainingCount,
                                          failedPages: j.failedPages || [],
                                        });
                                        if (j.items?.length) {
                                          setPlaylistMeta({
                                            playlistTitle: j.playlistTitle,
                                            channelTitle: j.channelTitle,
                                            playlistCategory: 'movie',
                                            usedApi: j.usedApi,
                                            canonicalFeedUrl: j.canonicalFeedUrl,
                                            pagesFetched: j.pagesFetched,
                                            totalResultsReported: j.totalResultsReported,
                                            remainingCount: j.remainingCount,
                                            truncated: j.truncated,
                                            providerLimitation: j.providerLimitation,
                                            notice: j.notice,
                                          });
                                          setPlaylistItems(
                                            (j.items as DiscoveredPlaylistItemUI[]).map((it, idx) => ({
                                              ...it,
                                              selected: !it.alreadyExists,
                                              customEpisodeNumber: String(
                                                it.parsedEpisodeNumber || it.playlistPosition || idx + 1
                                              ),
                                              customSeasonNumber: String(it.parsedSeasonNumber || 1),
                                              customTitle: it.title || `Movie ${idx + 1}`,
                                              customThumbnailUrl: it.thumbnailUrl || '',
                                              importStatus: 'pending',
                                            }))
                                          );
                                        }
                                        if (j.status !== 'fetching') {
                                          if (j.status === 'failed' && j.error) setErrorMsg(j.error);
                                          break;
                                        }
                                      }
                                    }
                                  } finally {
                                    setPlaylistBusy(false);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-full bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[#38BDF8] font-semibold text-[11px] shrink-0 cursor-pointer"
                              >
                                Load Movies
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {channelDirectory.ostPlaylists.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-500/20">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E5E7EB]">
                          OST Playlists ({channelDirectory.ostPlaylists.length})
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-48 overflow-y-auto pr-1">
                          {channelDirectory.ostPlaylists.map((pl) => (
                            <div
                              key={pl.playlistId}
                              className="p-2.5 rounded-xl bg-[#060D1A]/70 border border-white/15 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                {pl.thumbnailUrl && (
                                  <img
                                    src={pl.thumbnailUrl}
                                    alt={pl.title}
                                    referrerPolicy="no-referrer"
                                    className="w-14 h-9 rounded object-contain bg-[#060D1A] shrink-0"
                                  />
                                )}
                                <div className="min-w-0">
                                  <p className="font-semibold text-white truncate">{pl.title}</p>
                                  <p className="text-[11px] text-[#C0C7C4]">
                                    OST Playlist{pl.itemCount ? ` · ${pl.itemCount} tracks` : ''}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={async () => {
                                  setPlaylistUrlInput(pl.playlistUrl);
                                  setPlaylistImportKind('ost');
                                  setPlaylistTargetMode('new');
                                  setPlaylistNewDramaTitle(pl.title);
                                  setChannelDirectory(null);
                                  setPlaylistBusy(true);
                                  setErrorMsg(null);
                                  setPlaylistFetchProgress({
                                    status: 'fetching',
                                    pagesFetched: 0,
                                    retrievedCount: 0,
                                    failedPages: [],
                                  });
                                  try {
                                    const sResp = await apiFetch('/api/admin/import/playlist-fetch/start', {
                                      method: 'POST',
                                      token: effectiveToken,
                                      body: JSON.stringify({ url: pl.playlistUrl }),
                                    });
                                    const sParsed = await safeParseJson<{ job?: { jobId?: string }; error?: string }>(sResp);
                                    const sJson = sParsed.data;
                                    if (!sParsed.ok || !sJson?.job?.jobId) {
                                      setErrorMsg(sJson?.error || sParsed.error || 'Failed to load OST playlist.');
                                      setPlaylistFetchProgress(null);
                                    } else {
                                      const jid = sJson.job.jobId;
                                      setPlaylistFetchJobId(jid);
                                      while (!playlistPollCancelledRef.current) {
                                        await new Promise((r) => setTimeout(r, 400));
                                        const pResp = await apiFetch(`/api/admin/import/playlist-fetch/${jid}`, {
                                          token: effectiveToken,
                                        });
                                        const pParsed = await safeParseJson<{ job?: any }>(pResp);
                                        const pJson = pParsed.data;
                                        if (!pParsed.ok || !pJson?.job) break;
                                        const j = pJson.job;
                                        setPlaylistFetchProgress({
                                          status: j.status,
                                          pagesFetched: j.pagesFetched || 0,
                                          retrievedCount: j.retrievedCount || j.items?.length || 0,
                                          totalResultsReported: j.totalResultsReported,
                                          remainingCount: j.remainingCount,
                                          failedPages: j.failedPages || [],
                                        });
                                        if (j.items?.length) {
                                          setPlaylistMeta({
                                            playlistTitle: j.playlistTitle,
                                            channelTitle: j.channelTitle,
                                            playlistCategory: 'ost',
                                            usedApi: j.usedApi,
                                            canonicalFeedUrl: j.canonicalFeedUrl,
                                            pagesFetched: j.pagesFetched,
                                            totalResultsReported: j.totalResultsReported,
                                            remainingCount: j.remainingCount,
                                            truncated: j.truncated,
                                            providerLimitation: j.providerLimitation,
                                            notice: j.notice,
                                          });
                                          setPlaylistItems(
                                            (j.items as DiscoveredPlaylistItemUI[]).map((it, idx) => ({
                                              ...it,
                                              selected: !it.alreadyExists,
                                              customEpisodeNumber: String(
                                                it.parsedEpisodeNumber || it.playlistPosition || idx + 1
                                              ),
                                              customSeasonNumber: String(it.parsedSeasonNumber || 1),
                                              customTitle: it.title || `Track ${idx + 1}`,
                                              customThumbnailUrl: it.thumbnailUrl || '',
                                              importStatus: 'pending',
                                            }))
                                          );
                                        }
                                        if (j.status !== 'fetching') {
                                          if (j.status === 'failed' && j.error) setErrorMsg(j.error);
                                          break;
                                        }
                                      }
                                    }
                                  } finally {
                                    setPlaylistBusy(false);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-full bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[#38BDF8] font-semibold text-[11px] shrink-0 cursor-pointer"
                              >
                                Load OST
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {channelDirectory.promoPlaylists.length > 0 && (
                      <div className="space-y-2 pt-2 border-t border-slate-500/20">
                        <p className="text-xs font-bold uppercase tracking-wider text-[#38BDF8]">
                          Promo Playlists ({channelDirectory.promoPlaylists.length} · Episode Promos &gt; 2026-12-24)
                        </p>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-40 overflow-y-auto pr-1">
                          {channelDirectory.promoPlaylists.map((pl) => (
                            <div
                              key={pl.playlistId}
                              className="p-2.5 rounded-xl bg-[#060D1A]/70 border border-white/15 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-white truncate">{pl.title}</p>
                                <p className="text-[11px] text-[#C0C7C4]">
                                  Promo Playlist{pl.itemCount ? ` · ${pl.itemCount} videos` : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setCompleteSyncMode('source_urls');
                                  setCompleteSyncUrlsText((prev) =>
                                    prev.includes(pl.playlistUrl)
                                      ? prev
                                      : prev
                                        ? `${prev}\n${pl.playlistUrl}`
                                        : pl.playlistUrl
                                  );
                                  onNavigate('admin_content');
                                  showNotice(
                                    `Added promo playlist "${pl.title}" to Complete Auto-Sync (filtered >= 2026-12-15).`
                                  );
                                }}
                                className="px-3 py-1.5 rounded-full bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[#38BDF8] font-semibold text-[11px] shrink-0 cursor-pointer"
                              >
                                Sync Promos
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Live Playlist Discovery Progress Bar */}
                {playlistFetchProgress && (
                  <div className="rounded-xl bg-[#060D1A]/55 border border-sky-500/20 p-3.5 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-white inline-flex items-center gap-2">
                        {playlistFetchProgress.status === 'fetching' && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                        )}
                        <span>
                          {playlistFetchProgress.status === 'fetching'
                            ? `Retrieving page ${playlistFetchProgress.pagesFetched + 1}...`
                            : playlistFetchProgress.status === 'partial_error'
                              ? 'Playlist partially retrieved (some pages failed)'
                              : playlistFetchProgress.status === 'failed'
                                ? 'Playlist retrieval failed'
                                : 'All available items retrieved (Shorts excluded)'}
                        </span>
                      </span>
                      <span className="text-[#38BDF8] font-medium tabular-nums">
                        {playlistFetchProgress.retrievedCount} retrieved
                        {playlistFetchProgress.totalResultsReported !== undefined
                          ? ` of ${playlistFetchProgress.totalResultsReported} total`
                          : ''}
                        {playlistFetchProgress.remainingCount !== undefined &&
                        playlistFetchProgress.remainingCount > 0
                          ? ` · ${playlistFetchProgress.remainingCount} remaining`
                          : ''}
                        {playlistFetchProgress.pagesFetched > 0
                          ? ` · ${playlistFetchProgress.pagesFetched} page(s)`
                          : ''}
                      </span>
                    </div>
                    {playlistFetchProgress.totalResultsReported !== undefined &&
                      playlistFetchProgress.totalResultsReported > 0 && (
                        <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-[#0EA5E9] transition-all duration-300"
                            style={{
                              width: `${Math.min(
                                100,
                                Math.round(
                                  (playlistFetchProgress.retrievedCount /
                                    playlistFetchProgress.totalResultsReported) *
                                    100
                                )
                              )}%`,
                            }}
                          />
                        </div>
                      )}
                    {playlistFetchProgress.failedPages.length > 0 && playlistFetchJobId && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[#C0C7C4]">
                        <span>
                          Page {playlistFetchProgress.failedPages[0].pageNumber} error:{' '}
                          {playlistFetchProgress.failedPages[0].error}
                        </span>
                        <button
                          type="button"
                          disabled={playlistBusy}
                          onClick={async () => {
                            setPlaylistBusy(true);
                            setErrorMsg(null);
                            try {
                              await apiFetch(
                                `/api/admin/import/playlist-fetch/${playlistFetchJobId}/retry`,
                                { method: 'POST', token: effectiveToken }
                              );
                              while (true) {
                                await new Promise((r) => setTimeout(r, 400));
                                const pollResp = await apiFetch(
                                  `/api/admin/import/playlist-fetch/${playlistFetchJobId}`,
                                  { token: effectiveToken }
                                );
                                const pollParsed = await safeParseJson<{ job?: any }>(pollResp);
                                const pollJson = pollParsed.data;
                                if (!pollParsed.ok || !pollJson?.job) break;
                                const job = pollJson.job;
                                setPlaylistFetchProgress({
                                  status: job.status,
                                  pagesFetched: job.pagesFetched || 0,
                                  retrievedCount: job.retrievedCount || job.items?.length || 0,
                                  totalResultsReported: job.totalResultsReported,
                                  remainingCount: job.remainingCount,
                                  failedPages: job.failedPages || [],
                                });
                                if (job.items) {
                                  setPlaylistItems((prev) => {
                                    const prevById = new Map(prev.map((p) => [p.videoId, p]));
                                    return (job.items as DiscoveredPlaylistItemUI[]).map(
                                      (it, idx) =>
                                        prevById.get(it.videoId) || {
                                          ...it,
                                          selected: !it.alreadyExists,
                                          customEpisodeNumber: String(
                                            it.parsedEpisodeNumber || it.playlistPosition || idx + 1
                                          ),
                                          customSeasonNumber: String(it.parsedSeasonNumber || 1),
                                          customTitle: it.title || `Episode ${idx + 1}`,
                                          customThumbnailUrl: it.thumbnailUrl || '',
                                          importStatus: 'pending',
                                        }
                                    );
                                  });
                                }
                                if (job.status !== 'fetching') break;
                              }
                            } finally {
                              setPlaylistBusy(false);
                            }
                          }}
                          className="px-3 py-1 rounded-full bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[#38BDF8] font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>Retry Failed Pages</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {playlistMeta && (
                  <div className="space-y-4 pt-2 border-t border-slate-400/15">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-white">{playlistMeta.playlistTitle}</span>
                        <span className="text-slate-400"> · {playlistMeta.channelTitle}</span>
                      </div>
                      <span className="text-[#38BDF8] font-medium tabular-nums">
                        {playlistItems.length}{' '}
                        {playlistImportKind === 'movie' ? 'movies ready' : 'episodes ready'}
                        {playlistMeta.pagesFetched && playlistMeta.pagesFetched > 1
                          ? ` across ${playlistMeta.pagesFetched} pages`
                          : ''}
                        {playlistMeta.totalResultsReported !== undefined
                          ? ` (of ${playlistMeta.totalResultsReported} total)`
                          : ''}{' '}
                        · {playlistMeta.usedApi}
                      </span>
                    </div>

                    {(playlistMeta.notice || playlistMeta.providerLimitation) && (
                      <div
                        className={`rounded-xl p-3 text-xs flex items-start gap-2 border ${
                          playlistMeta.truncated || playlistMeta.providerLimitation
                            ? 'bg-[#0B172E] border-white/20 text-[#E5E7EB]'
                            : 'bg-[#0EA5E9]/10 border-[#0EA5E9]/30 text-sky-200'
                        }`}
                      >
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>{playlistMeta.providerLimitation || playlistMeta.notice}</span>
                      </div>
                    )}

                    {/* Separated Import Destination: Drama Episodes, Full Movies, or OST Playlist */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <button
                        type="button"
                        onClick={() => setPlaylistImportKind('drama')}
                        className={`min-h-[36px] px-4 rounded-full font-semibold cursor-pointer ${
                          playlistImportKind === 'drama'
                            ? 'dm-pill-cta'
                            : 'dm-row-btn text-slate-300'
                        }`}
                      >
                        Import as Drama Episodes Playlist
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaylistImportKind('movie')}
                        className={`min-h-[36px] px-4 rounded-full font-semibold cursor-pointer ${
                          playlistImportKind === 'movie'
                            ? 'dm-pill-cta'
                            : 'dm-row-btn text-slate-300'
                        }`}
                      >
                        Import as Movie Playlist (Full Movies)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPlaylistImportKind('ost')}
                        className={`min-h-[36px] px-4 rounded-full font-semibold cursor-pointer ${
                          playlistImportKind === 'ost'
                            ? 'dm-pill-cta'
                            : 'dm-row-btn text-slate-300'
                        }`}
                      >
                        Import as OST Playlist
                      </button>
                    </div>

                    {playlistImportKind === 'drama' || playlistImportKind === 'ost' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <select
                          value={playlistTargetMode}
                          onChange={(e) => setPlaylistTargetMode(e.target.value as 'existing' | 'new')}
                          className="dm-input h-10 px-3 rounded-xl text-xs"
                        >
                          <option value="existing">
                            {playlistImportKind === 'ost' ? 'Attach to Existing OST' : 'Attach to Existing Drama'}
                          </option>
                          <option value="new">
                            {playlistImportKind === 'ost' ? 'Create New OST Entry' : 'Create New Drama Series'}
                          </option>
                        </select>

                        {playlistTargetMode === 'existing' ? (
                          <SearchableDramaSelect
                            value={playlistTargetDramaId}
                            onChange={(id) => setPlaylistTargetDramaId(id)}
                            items={data.content.filter((c) => c.type === playlistImportKind)}
                            placeholder={playlistImportKind === 'ost' ? 'Select Target OST *' : 'Select Target Drama *'}
                            searchPlaceholder={playlistImportKind === 'ost' ? 'Search OST title or channel...' : 'Search drama title or channel...'}
                            className="sm:col-span-2"
                            selectClassName="dm-input h-10 px-3 rounded-xl text-xs"
                          />
                        ) : (
                          <input
                            value={playlistNewDramaTitle}
                            onChange={(e) => setPlaylistNewDramaTitle(e.target.value)}
                            placeholder={playlistImportKind === 'ost' ? 'New OST Title *' : 'New Drama Title *'}
                            className="dm-input h-10 px-3 rounded-xl text-xs sm:col-span-2"
                          />
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl bg-[#0B172E] border border-white/15 px-3.5 py-2.5 text-xs text-[#E5E7EB]">
                        Each selected full-length video will be imported into the <strong>Movies</strong> section separately from Drama Episodes (Shorts and short clips are excluded automatically).
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="flex flex-wrap gap-4">
                        <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={playlistApproveNow}
                            onChange={(e) => setPlaylistApproveNow(e.target.checked)}
                            className="accent-[#0EA5E9]"
                          />
                          <span>
                            Approve &amp; publish selected{' '}
                            {playlistImportKind === 'movie'
                              ? 'movies'
                              : playlistImportKind === 'ost'
                                ? 'OST tracks'
                                : 'episodes'}
                          </span>
                        </label>
                        {playlistImportKind === 'drama' && (
                          <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={playlistTransferCf}
                              onChange={(e) => setPlaylistTransferCf(e.target.checked)}
                              className="accent-[#0EA5E9]"
                            />
                            <span>Transfer direct MP4/HLS files to Cloudflare Stream</span>
                          </label>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            setPlaylistItems((prev) => prev.map((it) => ({ ...it, selected: true })))
                          }
                          className="text-slate-300 hover:text-white cursor-pointer"
                        >
                          Select All ({playlistItems.length})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPlaylistItems((prev) =>
                              prev.map((it) => ({ ...it, selected: !it.alreadyExists }))
                            )
                          }
                          className="text-[#38BDF8] hover:underline cursor-pointer"
                        >
                          Select Only New
                        </button>
                      </div>
                    </div>

                    <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                      {playlistItems.map((item, idx) => (
                        <div
                          key={`${item.videoId}_${idx}`}
                          className="p-3 rounded-xl bg-[#060D1A]/55 border border-slate-400/15 flex flex-col sm:flex-row sm:items-center gap-3 text-xs"
                        >
                          <div className="flex items-center gap-2.5 shrink-0">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) =>
                                setPlaylistItems((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, selected: e.target.checked } : p
                                  )
                                )
                              }
                              className="accent-[#0EA5E9] shrink-0"
                            />
                            {item.customThumbnailUrl ? (
                              <img
                                src={item.customThumbnailUrl}
                                alt={item.customTitle}
                                referrerPolicy="no-referrer"
                                className="w-16 h-10 rounded object-contain shrink-0 bg-[#060D1A]"
                              />
                            ) : (
                              <div className="w-16 h-10 rounded bg-[#0B172E] flex items-center justify-center shrink-0">
                                <Film className="h-4 w-4 text-slate-500" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 grid grid-cols-1 md:grid-cols-2 gap-2">
                            <input
                              value={item.customTitle}
                              onChange={(e) =>
                                setPlaylistItems((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, customTitle: e.target.value } : p
                                  )
                                )
                              }
                              placeholder={playlistImportKind === 'movie' ? 'Movie Title' : 'Episode Title'}
                              className="h-8 px-2.5 rounded-lg bg-[#060D1A]/80 border border-slate-400/20 text-xs text-white"
                            />
                            <input
                              value={item.customThumbnailUrl}
                              onChange={(e) =>
                                setPlaylistItems((prev) =>
                                  prev.map((p, i) =>
                                    i === idx ? { ...p, customThumbnailUrl: e.target.value } : p
                                  )
                                )
                              }
                              placeholder="Thumbnail URL (optional)"
                              className="h-8 px-2.5 rounded-lg bg-[#060D1A]/80 border border-slate-400/20 text-xs text-slate-300"
                            />
                            {(item.alreadyExists ||
                              item.importStatus === 'imported' ||
                              item.importStatus === 'duplicate' ||
                              item.importStatus === 'failed') && (
                              <span
                                className={`text-[10px] md:col-span-2 ${
                                  item.importStatus === 'imported'
                                    ? 'text-[#38BDF8]'
                                    : item.importStatus === 'failed'
                                      ? 'text-red-400'
                                      : 'text-[#C0C7C4]'
                                }`}
                              >
                                {item.importStatus === 'imported'
                                  ? 'Imported successfully'
                                  : item.importStatus === 'failed'
                                    ? `Failed: ${item.importError || 'Import error'}`
                                    : 'Already exists in catalog (duplicate skipped)'}
                              </span>
                            )}
                          </div>
                          {playlistImportKind === 'drama' && (
                            <div className="flex items-center gap-1.5 shrink-0">
                              <label className="text-[11px] text-slate-400">S</label>
                              <input
                                type="number"
                                min={1}
                                value={item.customSeasonNumber}
                                onChange={(e) =>
                                  setPlaylistItems((prev) =>
                                    prev.map((p, i) =>
                                      i === idx ? { ...p, customSeasonNumber: e.target.value } : p
                                    )
                                  )
                                }
                                className="w-12 h-8 px-2 rounded bg-[#060D1A]/80 border border-slate-400/20 text-xs text-white text-center"
                              />
                              <label className="text-[11px] text-slate-400">E</label>
                              <input
                                type="number"
                                min={1}
                                value={item.customEpisodeNumber}
                                onChange={(e) =>
                                  setPlaylistItems((prev) =>
                                    prev.map((p, i) =>
                                      i === idx ? { ...p, customEpisodeNumber: e.target.value } : p
                                    )
                                  )
                                }
                                className="w-14 h-8 px-2 rounded bg-[#060D1A]/80 border border-slate-400/20 text-xs text-white text-center"
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {playlistImportProgress && (
                      <div className="rounded-xl bg-[#060D1A]/55 border border-sky-500/25 p-3 space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            Import Progress: {playlistImportProgress.processed} of{' '}
                            {playlistImportProgress.total} ({playlistImportProgress.remaining} remaining)
                          </span>
                          <span className="text-[#38BDF8] tabular-nums">
                            {playlistImportProgress.imported} imported ·{' '}
                            {playlistImportProgress.duplicates} skipped ·{' '}
                            {playlistImportProgress.failed} failed
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-[#0EA5E9] transition-all duration-200"
                            style={{
                              width: `${
                                playlistImportProgress.total > 0
                                  ? Math.min(
                                      100,
                                      Math.round(
                                        (playlistImportProgress.processed /
                                          playlistImportProgress.total) *
                                          100
                                      )
                                    )
                                  : 0
                              }%`,
                            }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        disabled={playlistImportBusy}
                        onClick={async () => {
                          const runChunkedImport = async (onlyFailed: boolean) => {
                            const targetEntries = playlistItems
                              .map((it, idx) => ({ it, idx }))
                              .filter(({ it }) =>
                                onlyFailed
                                  ? it.importStatus === 'failed'
                                  : it.selected && it.importStatus !== 'imported'
                              );

                            if (targetEntries.length === 0) {
                              setErrorMsg(
                                onlyFailed
                                  ? 'No failed items to retry.'
                                  : 'Select at least one item to import.'
                              );
                              return;
                            }

                            setPlaylistImportBusy(true);
                            setErrorMsg(null);
                            const CHUNK_SIZE = 25;
                            let resolvedContentId =
                              (playlistImportKind === 'drama' || playlistImportKind === 'ost') &&
                              playlistTargetMode === 'existing'
                                ? playlistTargetDramaId
                                : '';
                            let totalImported = 0;
                            let totalDups = 0;
                            let totalFailed = 0;
                            let totalQueued = 0;
                            let lastDramaTitle = playlistNewDramaTitle;

                            setPlaylistImportProgress({
                              total: targetEntries.length,
                              processed: 0,
                              imported: 0,
                              duplicates: 0,
                              failed: 0,
                              remaining: targetEntries.length,
                            });

                            try {
                              for (let offset = 0; offset < targetEntries.length; offset += CHUNK_SIZE) {
                                const chunk = targetEntries.slice(offset, offset + CHUNK_SIZE);
                                try {
                                  const resp = await apiFetch('/api/admin/import/playlist-approve', {
                                    method: 'POST',
                                    token: effectiveToken,
                                    body: JSON.stringify({
                                      importKind: playlistImportKind,
                                      contentId:
                                        playlistImportKind === 'drama' || playlistImportKind === 'ost'
                                          ? resolvedContentId || undefined
                                          : undefined,
                                      newDramaTitle:
                                        playlistImportKind === 'movie'
                                          ? playlistMeta?.playlistTitle || playlistNewDramaTitle
                                          : !resolvedContentId && playlistTargetMode === 'new'
                                            ? playlistNewDramaTitle
                                            : undefined,
                                      linkedPlaylistUrl: playlistUrlInput.trim(),
                                      approveImmediately: playlistApproveNow,
                                      transferToCloudflare:
                                        playlistImportKind === 'drama' ? playlistTransferCf : false,
                                      items: chunk.map(({ it }) => ({
                                        videoId: it.videoId,
                                        playlistPosition: it.playlistPosition,
                                        title: it.customTitle.trim() || it.title,
                                        description: it.description,
                                        thumbnailUrl: it.customThumbnailUrl.trim() || it.thumbnailUrl,
                                        publishedAt: it.publishedAt,
                                        watchUrl: it.watchUrl,
                                        embedUrl: it.embedUrl,
                                        directMediaUrl: it.directMediaUrl,
                                        sourceKindHint: it.sourceKindHint,
                                        seasonNumber: Number(it.customSeasonNumber || 1),
                                        episodeNumber: Number(it.customEpisodeNumber || 1),
                                        episodeNumberConfirmed: true,
                                        channelTitle: playlistMeta.channelTitle,
                                      })),
                                    }),
                                  });
                                  const parsedJson = await safeParseJson<{
                                    error?: string;
                                    contentId?: string;
                                    dramaTitle?: string;
                                    importedCount?: number;
                                    skippedDuplicates?: number;
                                    queuedJobsCount?: number;
                                    failedItems?: { index: number; error: string }[];
                                    duplicateIds?: { index: number }[];
                                  }>(resp);
                                  const json = parsedJson.data || {};
                                  if (!parsedJson.ok) {
                                    totalFailed += chunk.length;
                                    const chunkIdxSet = new Set(chunk.map((c) => c.idx));
                                    setPlaylistItems((prev) =>
                                      prev.map((p, i) =>
                                        chunkIdxSet.has(i)
                                          ? {
                                              ...p,
                                              importStatus: 'failed',
                                              importError:
                                                json.error || parsedJson.error || 'Chunk import failed',
                                            }
                                          : p
                                      )
                                    );
                                  } else {
                                    if (json.contentId) resolvedContentId = json.contentId;
                                    if (json.dramaTitle) lastDramaTitle = json.dramaTitle;
                                    totalImported += json.importedCount || 0;
                                    totalDups += json.skippedDuplicates || 0;
                                    totalQueued += json.queuedJobsCount || 0;
                                    const failedMap = new Map<number, string>(
                                      (
                                        (json.failedItems || []) as {
                                          index: number;
                                          error: string;
                                        }[]
                                      ).map((f) => [f.index, f.error])
                                    );
                                    const dupSet = new Set<number>(
                                      ((json.duplicateIds || []) as { index: number }[]).map(
                                        (d) => d.index
                                      )
                                    );
                                    totalFailed += failedMap.size;

                                    setPlaylistItems((prev) => {
                                      const next = [...prev];
                                      chunk.forEach(({ idx: origIdx }, localIdx) => {
                                        if (failedMap.has(localIdx)) {
                                          next[origIdx] = {
                                            ...next[origIdx],
                                            importStatus: 'failed',
                                            importError: failedMap.get(localIdx),
                                          };
                                        } else if (dupSet.has(localIdx)) {
                                          next[origIdx] = {
                                            ...next[origIdx],
                                            importStatus: 'duplicate',
                                            alreadyExists: true,
                                            selected: false,
                                          };
                                        } else {
                                          next[origIdx] = {
                                            ...next[origIdx],
                                            importStatus: 'imported',
                                            alreadyExists: true,
                                            selected: false,
                                          };
                                        }
                                      });
                                      return next;
                                    });
                                  }
                                } catch {
                                  totalFailed += chunk.length;
                                  const chunkIdxSet = new Set(chunk.map((c) => c.idx));
                                  setPlaylistItems((prev) =>
                                    prev.map((p, i) =>
                                      chunkIdxSet.has(i)
                                        ? {
                                            ...p,
                                            importStatus: 'failed',
                                            importError: 'Network timeout during chunk import',
                                          }
                                        : p
                                    )
                                  );
                                }

                                const processed = Math.min(targetEntries.length, offset + chunk.length);
                                setPlaylistImportProgress({
                                  total: targetEntries.length,
                                  processed,
                                  imported: totalImported,
                                  duplicates: totalDups,
                                  failed: totalFailed,
                                  remaining: Math.max(0, targetEntries.length - processed),
                                });
                              }

                              showNotice(
                                `Imported ${totalImported} ${
                                  playlistImportKind === 'movie' ? 'movies' : 'episodes'
                                } (${lastDramaTitle || 'Playlist'}, ${totalDups} duplicates skipped, ${totalFailed} failed${totalQueued ? `, ${totalQueued} Cloudflare transfers queued` : ''}).`
                              );
                              await loadUploadJobs(true);
                              await loadAdminCatalog();
                              onCatalogUpdated();
                            } finally {
                              setPlaylistImportBusy(false);
                            }
                          };
                          await runChunkedImport(false);
                        }}
                        className="dm-pill-cta min-h-[42px] px-6 rounded-full font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
                      >
                        {playlistImportBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                        <span>
                          {playlistImportBusy
                            ? 'Importing...'
                            : `Import Selected ${
                                playlistImportKind === 'movie' ? 'Movies' : 'Episodes'
                              } (${playlistItems.filter((it) => it.selected && it.importStatus !== 'imported').length})`}
                        </span>
                      </button>

                      {(playlistImportKind === 'drama' || playlistImportKind === 'ost') &&
                        playlistTargetMode === 'existing' &&
                        playlistTargetDramaId && (
                          <button
                            type="button"
                            disabled={playlistImportBusy}
                            onClick={async () => {
                              const selected = playlistItems
                                .map((it, idx) => ({ it, idx }))
                                .filter(({ it }) => it.selected && it.importStatus !== 'imported');
                              if (selected.length === 0) {
                                setErrorMsg('Select at least one item to save as draft.');
                                return;
                              }
                              setPlaylistImportBusy(true);
                              setErrorMsg(null);
                              const batchId = `batch_${Date.now().toString(36)}`;
                              const CHUNK = 200;
                              const totalChunks = Math.ceil(selected.length / CHUNK);
                              let savedTotal = 0;
                              let dupTotal = 0;
                              let failTotal = 0;
                              try {
                                for (let cIdx = 0; cIdx < totalChunks; cIdx++) {
                                  const slice = selected.slice(cIdx * CHUNK, (cIdx + 1) * CHUNK);
                                  const res = await saveEpisodesBatchNow(
                                    {
                                      batchId,
                                      contentId: playlistTargetDramaId,
                                      label: playlistMeta?.playlistTitle || 'Playlist Draft Save',
                                      saveMode: 'draft',
                                      chunkIndex: cIdx,
                                      totalChunks,
                                      episodes: slice.map(({ it }) => ({
                                        contentId: playlistTargetDramaId,
                                        seasonNumber: Number(it.customSeasonNumber || 1),
                                        episodeNumber: Number(it.customEpisodeNumber || 1),
                                        title: it.customTitle.trim() || it.title,
                                        description: it.description,
                                        thumbnailUrl: it.customThumbnailUrl.trim() || it.thumbnailUrl,
                                        releaseDate: it.publishedAt ? it.publishedAt.slice(0, 10) : undefined,
                                        releaseDateConfirmed: Boolean(it.publishedAt),
                                        sourceReference: it.watchUrl || playlistUrlInput.trim(),
                                        source: {
                                          kind: it.sourceKindHint || 'embed',
                                          url: it.directMediaUrl || it.embedUrl || it.watchUrl,
                                          availableQualities: ['auto'],
                                          subtitles: [],
                                          audioTracks: [],
                                        },
                                      })),
                                    },
                                    effectiveToken
                                  );
                                  if (!res.ok || !res.data) {
                                    throw new Error(
                                      res.error || `Batch chunk ${cIdx + 1}/${totalChunks} failed.`
                                    );
                                  }
                                  savedTotal += res.data.savedCount;
                                  dupTotal += res.data.skippedDuplicates;
                                  failTotal += res.data.failedItems.length;
                                  const doneIndices = new Set(slice.map((s) => s.idx));
                                  setPlaylistItems((prev) =>
                                    prev.map((p, i) =>
                                      doneIndices.has(i) ? { ...p, importStatus: 'imported' } : p
                                    )
                                  );
                                }
                                showNotice(
                                  `Saved permanently as Draft in DB (${savedTotal} saved, ${dupTotal} duplicates skipped, ${failTotal} failed · batch ${batchId}). Survives refresh — publish anytime from Content/Episodes.`
                                );
                                await loadAdminCatalog();
                              } catch (err) {
                                setErrorMsg(
                                  err instanceof Error
                                    ? err.message
                                    : `Batch save interrupted after ${savedTotal} saved items (checkpoint ${batchId}).`
                                );
                              } finally {
                                setPlaylistImportBusy(false);
                              }
                            }}
                            className="min-h-[42px] px-5 rounded-full border border-amber-400/45 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 font-semibold text-xs inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <Save className="h-4 w-4" />
                            <span>Save Selected as Draft (DB)</span>
                          </button>
                        )}

                      {playlistItems.some((it) => it.importStatus === 'failed') && (
                        <button
                          type="button"
                          disabled={playlistImportBusy}
                          onClick={async () => {
                            const failedEntries = playlistItems
                              .map((it, idx) => ({ it, idx }))
                              .filter(({ it }) => it.importStatus === 'failed');
                            if (failedEntries.length === 0) return;
                            setPlaylistImportBusy(true);
                            setErrorMsg(null);
                            try {
                              const resp = await apiFetch('/api/admin/import/playlist-approve', {
                                method: 'POST',
                                token: effectiveToken,
                                body: JSON.stringify({
                                  importKind: playlistImportKind,
                                  contentId:
                                    playlistImportKind === 'drama' || playlistImportKind === 'ost'
                                      ? playlistTargetMode === 'existing'
                                        ? playlistTargetDramaId
                                        : data.content.find(
                                            (c) =>
                                              c.type === playlistImportKind &&
                                              c.title.toLowerCase() ===
                                                playlistNewDramaTitle.trim().toLowerCase()
                                          )?.id
                                      : undefined,
                                  newDramaTitle:
                                    playlistImportKind === 'movie'
                                      ? playlistMeta?.playlistTitle || playlistNewDramaTitle
                                      : playlistTargetMode === 'new'
                                        ? playlistNewDramaTitle
                                        : undefined,
                                  linkedPlaylistUrl: playlistUrlInput.trim(),
                                  approveImmediately: playlistApproveNow,
                                  transferToCloudflare:
                                    playlistImportKind === 'drama' ? playlistTransferCf : false,
                                  items: failedEntries.map(({ it }) => ({
                                    videoId: it.videoId,
                                    playlistPosition: it.playlistPosition,
                                    title: it.customTitle.trim() || it.title,
                                    description: it.description,
                                    thumbnailUrl: it.customThumbnailUrl.trim() || it.thumbnailUrl,
                                    publishedAt: it.publishedAt,
                                    watchUrl: it.watchUrl,
                                    embedUrl: it.embedUrl,
                                    directMediaUrl: it.directMediaUrl,
                                    sourceKindHint: it.sourceKindHint,
                                    seasonNumber: Number(it.customSeasonNumber || 1),
                                    episodeNumber: Number(it.customEpisodeNumber || 1),
                                    episodeNumberConfirmed: true,
                                    channelTitle: playlistMeta.channelTitle,
                                  })),
                                }),
                              });
                              const parsedJson = await safeParseJson<{
                                error?: string;
                                importedCount?: number;
                                failedItems?: { index: number; error: string }[];
                              }>(resp);
                              const json = parsedJson.data || {};
                              if (!parsedJson.ok) {
                                setErrorMsg(json.error || parsedJson.error || 'Retry failed.');
                              } else {
                                const failedMap = new Map<number, string>(
                                  ((json.failedItems || []) as { index: number; error: string }[]).map(
                                    (f) => [f.index, f.error]
                                  )
                                );
                                setPlaylistItems((prev) => {
                                  const next = [...prev];
                                  failedEntries.forEach(({ idx: origIdx }, localIdx) => {
                                    if (failedMap.has(localIdx)) {
                                      next[origIdx] = {
                                        ...next[origIdx],
                                        importStatus: 'failed',
                                        importError: failedMap.get(localIdx),
                                      };
                                    } else {
                                      next[origIdx] = {
                                        ...next[origIdx],
                                        importStatus: 'imported',
                                        importError: undefined,
                                        alreadyExists: true,
                                        selected: false,
                                      };
                                    }
                                  });
                                  return next;
                                });
                                showNotice(
                                  `Retried failed items: ${json.importedCount} imported, ${
                                    (json.failedItems || []).length
                                  } still failed.`
                                );
                                await loadAdminCatalog();
                                onCatalogUpdated();
                              }
                            } finally {
                              setPlaylistImportBusy(false);
                            }
                          }}
                          className="min-h-[42px] px-5 rounded-full bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[#38BDF8] font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
                        >
                          <RefreshCw className="h-4 w-4" />
                          <span>
                            Retry Failed Items (
                            {playlistItems.filter((it) => it.importStatus === 'failed').length})
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* MODE 3: BULK IMPORT */}
            {activeUploadMode === 'bulk_import' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                      <FileJson className="h-4 w-4 text-[#0EA5E9]" />
                      <span>Bulk JSON Import (Dramas, Movies, OSTs &amp; Episodes)</span>
                    </h2>
                  </div>

                  <p className="text-xs text-slate-400">
                    Paste up to 200 items as JSON. Supports top-level dramas (with nested episodes), standalone episodes (type: &quot;episode&quot;), and movies with real videoUrl / hlsUrl / mp4Url / cloudflareVideoId fields.
                  </p>

                  <textarea
                    rows={8}
                    value={bulkJsonText}
                    onChange={(e) => setBulkJsonText(e.target.value)}
                    placeholder='[{"type":"drama","title":"Official Title","sourceReference":"Official Press Note","episodes":[{"episodeNumber":1,"title":"Episode 1","videoUrl":"https://..."}]}]'
                    className="dm-input w-full p-3 rounded-xl text-xs font-mono"
                  />

                  <div className="space-y-2 text-xs text-slate-300">
                    <label className="inline-flex items-center gap-2 cursor-pointer block">
                      <input
                        type="checkbox"
                        checked={bulkTransferCf}
                        onChange={(e) => setBulkTransferCf(e.target.checked)}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Queue direct MP4/HLS streams for Cloudflare Stream transfer</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer block">
                      <input
                        type="checkbox"
                        checked={bulkApproveNow}
                        onChange={(e) => setBulkApproveNow(e.target.checked)}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Approve & publish items that have a valid playable video source</span>
                    </label>
                  </div>

                  <button
                    type="button"
                    disabled={bulkBusy || !bulkJsonText.trim()}
                    onClick={async () => {
                      setErrorMsg(null);
                      setBulkImportStats(null);
                      let parsed: unknown;
                      try {
                        parsed = JSON.parse(bulkJsonText);
                      } catch {
                        setErrorMsg('Invalid JSON syntax. Please provide a valid JSON array.');
                        return;
                      }
                      const itemsArray = Array.isArray(parsed)
                        ? parsed
                        : parsed &&
                            typeof parsed === 'object' &&
                            Array.isArray((parsed as { items?: unknown[] }).items)
                          ? (parsed as { items: unknown[] }).items
                          : null;
                      if (!itemsArray) {
                        setErrorMsg('JSON must be an array of items or an object with an "items" array.');
                        return;
                      }
                      setBulkBusy(true);
                      try {
                        const resp = await apiFetch('/api/admin/import/bulk', {
                          method: 'POST',
                          token: effectiveToken,
                          body: JSON.stringify({
                            items: itemsArray,
                            enqueueCloudflareTransfer: bulkTransferCf,
                            approveImmediately: bulkApproveNow,
                          }),
                        });
                        const parsedBulk = await safeParseJson<{
                          error?: string;
                          importedContentCount?: number;
                          importedEpisodeCount?: number;
                          queuedJobsCount?: number;
                          skippedDuplicates?: number;
                          skippedInvalid?: number;
                          heldPendingForMissingSource?: number;
                        }>(resp);
                        const j = parsedBulk.data || {};
                        if (!parsedBulk.ok) {
                          setErrorMsg(j.error || parsedBulk.error || 'Bulk import failed.');
                          return;
                        }
                        setBulkImportStats({
                          importedContentCount: j.importedContentCount || 0,
                          importedEpisodeCount: j.importedEpisodeCount || 0,
                          queuedJobsCount: j.queuedJobsCount || 0,
                          skippedDuplicates: j.skippedDuplicates || 0,
                          skippedInvalid: j.skippedInvalid || 0,
                          heldPendingForMissingSource: j.heldPendingForMissingSource || 0,
                        });
                        showNotice(
                          `Bulk import complete: +${j.importedContentCount || 0} titles, +${j.importedEpisodeCount || 0} episodes (${j.skippedDuplicates || 0} duplicates skipped).`
                        );
                        await loadUploadJobs(true);
                        await loadAdminCatalog();
                        onCatalogUpdated();
                      } finally {
                        setBulkBusy(false);
                      }
                    }}
                    className="dm-pill-cta min-h-[40px] px-5 rounded-full disabled:opacity-50 font-semibold text-xs cursor-pointer"
                  >
                    {bulkBusy ? 'Running Bulk Import...' : 'Run Bulk Import'}
                  </button>

                  {bulkImportStats && (
                    <div className="rounded-xl bg-[#0EA5E9]/10 border border-[#0EA5E9]/35 p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-400 block">Titles Imported</span>
                        <strong className="text-white">{bulkImportStats.importedContentCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Episodes Imported</span>
                        <strong className="text-white">{bulkImportStats.importedEpisodeCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">CF Jobs Queued</span>
                        <strong className="text-[#38BDF8]">{bulkImportStats.queuedJobsCount}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Duplicates Skipped</span>
                        <strong className="text-[#C0C7C4]">{bulkImportStats.skippedDuplicates}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Invalid Skipped</span>
                        <strong className="text-red-300">{bulkImportStats.skippedInvalid}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">Held (No Video)</span>
                        <strong className="text-[#E5E7EB]">{bulkImportStats.heldPendingForMissingSource}</strong>
                      </div>
                    </div>
                  )}
                </section>

                <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-4">
                  <h2 className="font-display font-semibold text-base text-white">
                    Authorized Channel Metadata Feed Sync
                  </h2>
                  <p className="text-xs text-slate-400">
                    Pull an authorized broadcaster JSON feed containing an &quot;items&quot; array to preview incoming catalog records.
                  </p>
                  <input
                    value={feedUrl}
                    onChange={(e) => setFeedUrl(e.target.value)}
                    placeholder="https://partner-broadcaster.example/feed.json"
                    className="dm-input w-full h-10 px-3.5 rounded-xl text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const resp = await apiFetch('/api/admin/import/channel-sync', {
                        method: 'POST',
                        token: effectiveToken,
                        body: JSON.stringify({ feedUrl }),
                      });
                      const parsedFeed = await safeParseJson<{
                        error?: string;
                        count?: number;
                        preview?: unknown[];
                      }>(resp);
                      const j = parsedFeed.data || {};
                      if (!parsedFeed.ok) {
                        setErrorMsg(j.error || parsedFeed.error || 'Feed sync failed.');
                        return;
                      }
                      showNotice(`Fetched ${j.count} feed items successfully.`);
                      if (Array.isArray(j.preview) && j.preview.length > 0) {
                        setBulkJsonText(JSON.stringify(j.preview, null, 2));
                      }
                    }}
                    className="dm-row-btn min-h-[38px] px-5 rounded-full text-white text-xs cursor-pointer"
                  >
                    Sync Feed into JSON Editor
                  </button>
                </section>
              </div>
            )}

            {/* MODE 4: UPLOAD VIDEO FILE */}
            {activeUploadMode === 'file_upload' && (
              <section className="dm-card rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <CloudUpload className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Direct Video File Upload to Cloudflare Stream</span>
                  </h2>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    value={cfVideoName}
                    onChange={(e) => setCfVideoName(e.target.value)}
                    placeholder="Video Asset Title"
                    className="dm-input h-10 px-3.5 rounded-xl text-xs"
                  />
                  <label className="dm-input h-10 px-3.5 rounded-xl text-xs text-slate-200 flex items-center justify-between gap-2 cursor-pointer overflow-hidden">
                    <span className="truncate">
                      {selectedVideoFile
                        ? `${selectedVideoFile.name} (${(selectedVideoFile.size / (1024 * 1024)).toFixed(1)} MB)`
                        : 'Choose MP4 / MKV / MOV / WebM file...'}
                    </span>
                    <Upload className="h-4 w-4 text-[#0EA5E9] shrink-0" />
                    <input
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={(e) => setSelectedVideoFile(e.target.files?.[0] || null)}
                    />
                  </label>
                </div>

                {/* Optional quick attach as episode */}
                <div className="rounded-xl bg-[#060D1A]/50 border border-slate-400/15 p-3.5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="text-slate-300 font-medium">Destination after upload:</span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={fileAttachMode === 'library_only'}
                        onChange={() => setFileAttachMode('library_only')}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Save to Cloudflare Library</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={fileAttachMode === 'new_episode'}
                        onChange={() => setFileAttachMode('new_episode')}
                        className="accent-[#0EA5E9]"
                      />
                      <span>Attach directly to a Drama Episode</span>
                    </label>
                  </div>

                  {fileAttachMode === 'new_episode' && (
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
                      <SearchableDramaSelect
                        value={fileAttachDramaId}
                        onChange={(id) => setFileAttachDramaId(id)}
                        items={data.content.filter((c) => c.type === 'drama')}
                        placeholder="Select Drama *"
                        searchPlaceholder="Search drama title or channel..."
                        className="sm:col-span-2"
                        selectClassName="dm-input h-9 px-3 rounded-lg text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        value={fileAttachSeason}
                        onChange={(e) => setFileAttachSeason(e.target.value)}
                        placeholder="Season #"
                        className="dm-input h-9 px-3 rounded-lg text-xs"
                      />
                      <input
                        type="number"
                        min={1}
                        value={fileAttachEpNumber}
                        onChange={(e) => setFileAttachEpNumber(e.target.value)}
                        placeholder="Episode #"
                        className="dm-input h-9 px-3 rounded-lg text-xs"
                      />
                      <input
                        value={fileAttachEpTitle}
                        onChange={(e) => setFileAttachEpTitle(e.target.value)}
                        placeholder="Episode Title (defaults to asset title)"
                        className="dm-input h-9 px-3 rounded-lg text-xs sm:col-span-3"
                      />
                      <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={fileAttachApproveNow}
                          onChange={(e) => setFileAttachApproveNow(e.target.checked)}
                          className="accent-[#0EA5E9]"
                        />
                        <span>Publish when ready</span>
                      </label>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={cfUploadBusy || !selectedVideoFile}
                  onClick={handleDirectFileUpload}
                  className="dm-pill-cta min-h-[40px] px-5 rounded-full disabled:opacity-50 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {cfUploadBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CloudUpload className="h-4 w-4" />
                  )}
                  <span>
                    {cfUploadBusy ? 'Uploading / Processing...' : 'Upload File to Cloudflare Stream'}
                  </span>
                </button>

                {cfUploadProgress !== null && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-300">
                      <span>{cfUploadStatusText}</span>
                      <span className="font-mono tabular-nums text-[#0EA5E9]">
                        {cfUploadProgress}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#060D1A]/70 overflow-hidden">
                      <div
                        className="h-full bg-[#0EA5E9] transition-all"
                        style={{ width: `${cfUploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {cfUploadedAsset && (
                  <div className="rounded-xl bg-[#0EA5E9]/10 border border-[#0EA5E9]/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs space-y-0.5 min-w-0">
                      <p className="font-semibold text-sky-200 truncate">
                        Ready: {cfUploadedAsset.name} (UID: {cfUploadedAsset.uid})
                      </p>
                      <p className="text-slate-300 font-mono truncate">{cfUploadedAsset.hlsUrl}</p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          handleAttachCloudflareAsset(cfUploadedAsset, 'episode');
                          onNavigate('admin_episodes');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#0EA5E9] text-[#041122] font-semibold text-xs cursor-pointer"
                      >
                        Use in Episode Form
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleAttachCloudflareAsset(cfUploadedAsset, 'content');
                          onNavigate('admin_content');
                        }}
                        className="px-3 py-1.5 rounded-lg border border-slate-400/30 text-white text-xs cursor-pointer"
                      >
                        Use in Movie/Drama Form
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* MODE 5: ADD VIDEO BY URL */}
            {activeUploadMode === 'url_copy' && (
              <div className="space-y-4">
                <form
                  onSubmit={handleUrlCopyEnqueue}
                  className="dm-card rounded-2xl p-5 sm:p-6 space-y-4"
                >
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <CloudUpload className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Add Video by URL (Background Cloudflare Transfer)</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    Provide a direct authorized video URL (.mp4, .mkv, .mov, or public stream). HTML webpages and social posts are rejected; the transfer runs in the queue below with automatic encoding status tracking.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      value={cfVideoName}
                      onChange={(e) => setCfVideoName(e.target.value)}
                      placeholder="Video / Episode Title"
                      className="dm-input h-10 px-3.5 rounded-xl text-xs"
                    />
                    <input
                      required
                      value={cfImportUrl}
                      onChange={(e) => setCfImportUrl(e.target.value)}
                      placeholder="https://example.com/episode.mp4"
                      className="dm-input h-10 px-3.5 rounded-xl text-xs"
                    />
                  </div>

                  <div className="rounded-xl bg-[#060D1A]/50 border border-slate-400/15 p-3.5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-slate-300 font-medium">Destination:</span>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={urlCopyAttachMode === 'library_only'}
                          onChange={() => setUrlCopyAttachMode('library_only')}
                          className="accent-[#0EA5E9]"
                        />
                        <span>Cloudflare Library Only</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          checked={urlCopyAttachMode === 'existing_drama'}
                          onChange={() => setUrlCopyAttachMode('existing_drama')}
                          className="accent-[#0EA5E9]"
                        />
                        <span>Create & Attach Episode to Drama</span>
                      </label>
                    </div>

                    {urlCopyAttachMode === 'existing_drama' && (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                        <SearchableDramaSelect
                          value={urlCopyDramaId}
                          onChange={(id) => setUrlCopyDramaId(id)}
                          items={data.content.filter((c) => c.type === 'drama')}
                          placeholder="Select Drama *"
                          searchPlaceholder="Search drama title or channel..."
                          className="sm:col-span-2"
                          selectClassName="dm-input h-9 px-3 rounded-lg text-xs"
                        />
                        <input
                          type="number"
                          min={1}
                          value={urlCopySeason}
                          onChange={(e) => setUrlCopySeason(e.target.value)}
                          placeholder="Season #"
                          className="dm-input h-9 px-3 rounded-lg text-xs"
                        />
                        <input
                          type="number"
                          min={1}
                          value={urlCopyEpNumber}
                          onChange={(e) => setUrlCopyEpNumber(e.target.value)}
                          placeholder="Ep #"
                          className="dm-input h-9 px-3 rounded-lg text-xs"
                        />
                        <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer sm:col-span-4">
                          <input
                            type="checkbox"
                            checked={urlCopyApproveNow}
                            onChange={(e) => setUrlCopyApproveNow(e.target.checked)}
                            className="accent-[#0EA5E9]"
                          />
                          <span>Approve & publish episode automatically when transfer completes</span>
                        </label>
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={urlCopyBusy || !cfImportUrl.trim()}
                    className="dm-pill-cta min-h-[40px] px-5 rounded-full disabled:opacity-50 font-semibold text-xs inline-flex items-center gap-2 cursor-pointer"
                  >
                    {urlCopyBusy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CloudUpload className="h-4 w-4" />
                    )}
                    <span>{urlCopyBusy ? 'Queuing...' : 'Queue URL Upload to Cloudflare'}</span>
                  </button>
                </form>

                {/* Smart Link Import & Duplicate Detection */}
                <section className="dm-card rounded-2xl p-5 space-y-3">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <Link2 className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Smart Link Inspector & Duplicate Check</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    Inspects any authorized URL, detects duplicates, and identifies whether it uses Cloudflare Stream, direct HLS/MP4, or official embed playback.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      value={smartLinkTitle}
                      onChange={(e) => setSmartLinkTitle(e.target.value)}
                      placeholder="Title (for duplicate check)"
                      className="dm-input h-10 px-3.5 rounded-xl text-xs sm:w-56"
                    />
                    <input
                      value={smartLinkUrl}
                      onChange={(e) => setSmartLinkUrl(e.target.value)}
                      placeholder="https://..."
                      className="dm-input flex-1 h-10 px-3.5 rounded-xl text-xs"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const resp = await apiFetch('/api/admin/import/smart-link', {
                          method: 'POST',
                          token: effectiveToken,
                          body: JSON.stringify({ url: smartLinkUrl, title: smartLinkTitle }),
                        });
                        const parsedLink = await safeParseJson<Record<string, unknown> & { error?: string }>(resp);
                        const j = parsedLink.data;
                        if (!parsedLink.ok || !j) {
                          setErrorMsg(j?.error || parsedLink.error || 'Smart link inspection failed.');
                          return;
                        }
                        setSmartLinkResult(j);
                      }}
                      className="dm-row-btn min-h-[40px] px-5 rounded-full font-semibold text-xs text-white cursor-pointer"
                    >
                      Inspect Link
                    </button>
                  </div>
                  {smartLinkResult && (
                    <pre className="p-3 rounded-xl bg-[#060D1A]/70 border border-slate-400/15 text-[11px] font-mono text-sky-300 overflow-x-auto">
                      {JSON.stringify(smartLinkResult, null, 2)}
                    </pre>
                  )}
                </section>
              </div>
            )}

            {/* ACTIVE UPLOADS, UPLOAD HISTORY & FAILED UPLOADS TRACKER */}
            <section className="dm-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <Activity className="h-4 w-4 text-[#0EA5E9]" />
                    <span>Active Uploads, History & Failed Queue</span>
                  </h2>
                  <p className="text-xs text-slate-400">
                    Active: <strong className="text-[#38BDF8]">{uploadSummary.active}</strong> ·
                    Completed: <strong className="text-white">{uploadSummary.completed}</strong> ·
                    Failed: <strong className="text-red-300">{uploadSummary.failed}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadJobsLoading}
                    onClick={() => loadUploadJobs(false)}
                    className="dm-row-btn px-3 py-1.5 rounded-full text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${uploadJobsLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh Queue</span>
                  </button>
                  {uploadSummary.completed > 0 && (
                    <button
                      type="button"
                      onClick={handleClearFinishedJobs}
                      className="px-3 py-1.5 rounded-full border border-slate-400/25 text-xs text-slate-300 hover:text-white cursor-pointer"
                    >
                      Clear Completed
                    </button>
                  )}
                </div>
              </div>

              {uploadJobs.length > 0 && uploadSummary.active > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span>
                      Overall queue progress ({uploadSummary.active} active, {uploadSummary.completed}/{uploadSummary.total} finished)
                    </span>
                    <span className="font-mono tabular-nums text-[#38BDF8]">
                      {Math.round(
                        uploadJobs.reduce((acc, j) => acc + (j.progress || 0), 0) /
                          Math.max(1, uploadJobs.length)
                      )}
                      %
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-[#060D1A]/70 overflow-hidden">
                    <div
                      className="h-full bg-[#0EA5E9] transition-all"
                      style={{
                        width: `${Math.max(
                          5,
                          Math.round(
                            uploadJobs.reduce((acc, j) => acc + (j.progress || 0), 0) /
                              Math.max(1, uploadJobs.length)
                          )
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {uploadJobs.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  No upload jobs in history yet. Start an upload using any mode above to monitor live progress and retries here.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                  {uploadJobs.map((job) => {
                    const isActive =
                      job.status === 'queued' ||
                      job.status === 'transferring' ||
                      job.status === 'processing';
                    return (
                      <div
                        key={job.id}
                        className={`p-3.5 rounded-xl border space-y-2 ${
                          job.status === 'failed'
                            ? 'bg-red-500/5 border-red-500/30'
                            : job.status === 'completed'
                              ? 'bg-[#060D1A]/50 border-sky-500/25'
                              : 'bg-[#060D1A]/60 border-[#0EA5E9]/40'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="uppercase font-semibold text-slate-400">
                                {job.mode.replace(/_/g, ' ')}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-semibold uppercase ${
                                  job.status === 'completed'
                                    ? 'text-[#38BDF8]'
                                    : job.status === 'failed'
                                      ? 'text-red-400'
                                      : 'text-[#C0C7C4]'
                                }`}
                              >
                                {job.status}
                              </span>
                              {job.cloudflareVideoId && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono text-slate-400">
                                    UID: {job.cloudflareVideoId}
                                  </span>
                                </>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-white truncate">{job.title}</p>
                            {job.error && (
                              <p className="text-[11px] text-red-300">{job.error}</p>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="text-xs font-mono tabular-nums text-[#38BDF8]">
                              {job.progress}%
                            </span>
                            {job.status === 'failed' && (
                              <button
                                type="button"
                                onClick={() => handleRetryJob(job.id)}
                                className="px-3 py-1 rounded-full bg-red-500/20 border border-red-400/40 text-xs font-semibold text-red-200 hover:bg-red-500/30 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <RefreshCw className="h-3 w-3" />
                                <span>Retry</span>
                              </button>
                            )}
                            {job.status === 'completed' && (job.resolvedPlaybackUrl || job.cloudflareVideoId || job.sourceUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  openLivePreview({
                                    title: job.title,
                                    badge: `COMPLETED · ${job.targetKind.toUpperCase()}`,
                                    sourceReference: job.sourceUrl || `CF UID: ${job.cloudflareVideoId}`,
                                    playerTarget: {
                                      contentId: job.contentId || job.id,
                                      episodeId: job.episodeId,
                                      title: job.title,
                                      subtitle: job.dramaTitle,
                                      source: {
                                        kind: job.targetKind,
                                        url: job.resolvedPlaybackUrl || job.sourceUrl || '',
                                        ...(job.cloudflareVideoId
                                          ? { cloudflareVideoId: job.cloudflareVideoId }
                                          : {}),
                                        availableQualities: ['auto'],
                                        subtitles: [],
                                        audioTracks: [],
                                      },
                                    },
                                  })
                                }
                                className="dm-pill-cta px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer"
                              >
                                Preview
                              </button>
                            )}
                          </div>
                        </div>

                        {(isActive || job.progress > 0) && job.status !== 'failed' && (
                          <div className="h-1.5 rounded-full bg-[#060D1A]/70 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                job.status === 'completed' ? 'bg-[#0EA5E9]' : 'bg-[#38BDF8]'
                              }`}
                              style={{ width: `${Math.max(4, job.progress)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Cloudflare Stream Asset Library */}
            <section className="dm-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                  <Video className="h-4 w-4 text-[#0EA5E9]" />
                  <span>Cloudflare Stream Library ({cfVideos.length})</span>
                </h2>
                <button
                  type="button"
                  disabled={cfLibraryLoading}
                  onClick={loadCloudflareLibrary}
                  className="dm-row-btn px-3.5 py-1.5 rounded-full text-xs text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${cfLibraryLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Library</span>
                </button>
              </div>
              {cfLibraryError && (
                <p className="text-xs text-[#C0C7C4]">{cfLibraryError}</p>
              )}
              {cfVideos.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-96 overflow-y-auto pr-1">
                  {cfVideos.map((v) => (
                    <div
                      key={v.uid}
                      className="p-3 rounded-xl bg-[#060D1A]/50 border border-slate-400/15 flex items-center gap-3"
                    >
                      {v.thumbnail ? (
                        <img
                          src={v.thumbnail}
                          alt={v.name}
                          className="w-20 h-12 rounded-lg object-contain shrink-0 bg-[#060D1A]"
                        />
                      ) : (
                        <div className="w-20 h-12 rounded-lg bg-[#0B172E] flex items-center justify-center shrink-0">
                          <Film className="h-4 w-4 text-slate-500" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-xs font-semibold text-white truncate">{v.name}</p>
                        <p className="text-[11px] text-slate-400 font-mono truncate">
                          {v.uid} · {v.readyToStream ? 'Ready' : v.statusState}
                          {v.requireSignedURLs ? ' · Signed' : ''}
                        </p>
                      </div>
                      <div className="flex flex-col gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openLivePreview({
                              title: v.name,
                              badge: `CLOUDFLARE STREAM · ${v.readyToStream ? 'READY' : v.statusState}`,
                              sourceReference: `Cloudflare Stream UID: ${v.uid}`,
                              playerTarget: {
                                contentId: `cf_${v.uid}`,
                                title: v.name,
                                subtitle: `UID: ${v.uid}`,
                                source: {
                                  kind: 'cloudflare_stream',
                                  url: v.hlsUrl,
                                  cloudflareVideoId: v.uid,
                                  availableQualities: ['auto'],
                                  subtitles: [],
                                  audioTracks: [],
                                },
                              },
                            })
                          }
                          className="dm-pill-cta px-2.5 py-1 rounded-full font-semibold text-[11px] cursor-pointer"
                        >
                          Play
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleAttachCloudflareAsset(v, 'episode');
                            onNavigate('admin_episodes');
                          }}
                          className="px-2.5 py-1 rounded-full border border-slate-400/25 text-white text-[11px] cursor-pointer"
                        >
                          Attach Ep
                        </button>
                        {confirmCfDeleteUid === v.uid ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={deletingCfUid === v.uid}
                              onClick={() => handleDeleteCfVideo(v.uid)}
                              className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-semibold cursor-pointer"
                            >
                              {deletingCfUid === v.uid ? '...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmCfDeleteUid(null)}
                              className="px-2 py-0.5 rounded border border-slate-400/25 text-slate-300 text-[10px] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCfDeleteUid(v.uid)}
                            className="px-2.5 py-1 rounded-full border border-red-500/30 text-red-400 hover:bg-red-500/15 text-[11px] cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* 5. ANALYTICS (Merged Server + Firestore Users Directory & Audit Log) */}
        {data && (screen === 'admin_analytics' || screen === 'admin_verification') && (() => {
          const userMap = new Map<string, AdminUserSummary>();
          for (const u of data.analytics.usersList || []) {
            userMap.set(u.uid, u);
          }
          for (const fu of firestoreUsersCache) {
            const existing = userMap.get(fu.uid);
            if (!existing) {
              userMap.set(fu.uid, fu);
            } else {
              userMap.set(fu.uid, {
                ...fu,
                ...existing,
                email: existing.email || fu.email,
                displayName:
                  existing.displayName && !existing.displayName.includes('@')
                    ? existing.displayName
                    : fu.displayName,
                emailVerified: existing.emailVerified || fu.emailVerified,
              });
            }
          }
          const allMergedUsers = Array.from(userMap.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          const totalUsersCount = Math.max(data.analytics.registeredUsersCount, allMergedUsers.length);
          const totalVerifiedCount = Math.max(
            data.analytics.verifiedUsersCount,
            allMergedUsers.filter((u) => u.emailVerified).length
          );
          const q = analyticsUserSearch.trim().toLowerCase();
          const filteredUsers = q
            ? allMergedUsers.filter(
                (u) =>
                  (u.displayName || '').toLowerCase().includes(q) ||
                  (u.email || '').toLowerCase().includes(q) ||
                  (u.uid || '').toLowerCase().includes(q)
              )
            : allMergedUsers;
          const pageSize = 20;
          const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
          const safePage = Math.min(Math.max(1, analyticsUserPage), totalPages);
          const pageUsers = filteredUsers.slice((safePage - 1) * pageSize, safePage * pageSize);

          return (
            <div className="space-y-6 animate-dm-fade-up">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-2xl font-bold text-white">
                  Platform Analytics & Users Directory
                </h1>
                <button
                  type="button"
                  disabled={loadingCatalog || loadingFsUsers}
                  onClick={() => {
                    loadAdminCatalog();
                    loadFirestoreUsersForAnalytics();
                  }}
                  className="dm-row-btn min-h-[38px] px-4 rounded-full text-xs font-semibold text-[#19BDF2] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingCatalog || loadingFsUsers ? 'animate-spin' : ''}`} />
                  <span>Refresh Data</span>
                </button>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="dm-card rounded-2xl p-4">
                  <p className="text-xs text-slate-400">Registered Users</p>
                  <p className="text-2xl font-display font-bold tabular-nums text-white mt-1">
                    {totalUsersCount}
                  </p>
                </div>
                <div className="dm-card rounded-2xl p-4">
                  <p className="text-xs text-slate-400">Verified Accounts</p>
                  <p className="text-2xl font-display font-bold tabular-nums text-[#38BDF8] mt-1">
                    {totalVerifiedCount}
                  </p>
                </div>
                <div className="dm-card rounded-2xl p-4">
                  <p className="text-xs text-slate-400">Guest Sessions</p>
                  <p className="text-2xl font-display font-bold tabular-nums text-white mt-1">
                    {data.analytics.guestSessions}
                  </p>
                </div>
                <div className="dm-card rounded-2xl p-4">
                  <p className="text-xs text-slate-400">Total Plays</p>
                  <p className="text-2xl font-display font-bold tabular-nums text-white mt-1">
                    {data.analytics.totalPlays}
                  </p>
                </div>
              </div>

              {effectiveToken && (
                <AdminUserAnalyticsStrip
                  effectiveToken={effectiveToken}
                  syncingDirectory={loadingFsUsers}
                  onSyncDirectory={
                    isFirebaseConfigured
                      ? async () => {
                          await loadFirestoreUsersForAnalytics();
                        }
                      : undefined
                  }
                />
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <section className="dm-card rounded-2xl p-5 space-y-3">
                  <h2 className="font-display font-semibold text-base text-white">
                    Most Watched Content
                  </h2>
                  {data.analytics.topContent.length === 0 ? (
                    <p className="text-xs text-slate-400">No playback data yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {data.analytics.topContent.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between text-xs border-b border-slate-400/10 pb-2"
                        >
                          <span className="text-slate-200 truncate">{c.title}</span>
                          <span className="font-mono tabular-nums text-[#38BDF8]">
                            {c.viewCount} plays
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="dm-card rounded-2xl p-5 space-y-3">
                  <h2 className="font-display font-semibold text-base text-white">
                    Recent Playback Activity
                  </h2>
                  {data.analytics.recentPlayEvents.length === 0 ? (
                    <p className="text-xs text-slate-400">No playback events recorded yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto">
                      {data.analytics.recentPlayEvents.slice(0, 15).map((ev, idx) => (
                        <div
                          key={`${ev.contentId}_${idx}`}
                          className="flex items-center justify-between gap-2 text-xs border-b border-slate-400/10 pb-2"
                        >
                          <span className="text-slate-200 truncate">
                            {ev.title} ({ev.isGuest ? 'Guest' : 'Member'})
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {new Date(ev.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Registered Users Directory (Merged Backend + Firestore) */}
              <section className="dm-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#0EA5E9]" />
                    <span>
                      Registered Users ({filteredUsers.length}
                      {q ? ` of ${allMergedUsers.length}` : ''})
                    </span>
                  </h2>
                  <div className="relative w-full sm:w-64">
                    <Search className="h-3.5 w-3.5 text-[#8295AD] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={analyticsUserSearch}
                      onChange={(e) => {
                        setAnalyticsUserSearch(e.target.value);
                        setAnalyticsUserPage(1);
                      }}
                      placeholder="Search name, email, or ID..."
                      className="w-full h-9 pl-9 pr-3 rounded-full bg-[#071426]/80 border border-[#DCEBFA]/15 text-xs text-[#DCEBFA] placeholder-[#8295AD]/70 focus:outline-none focus:border-[#19BDF2]"
                    />
                  </div>
                </div>

                {loadingFsUsers && allMergedUsers.length === 0 ? (
                  <div className="flex items-center gap-2 text-xs text-slate-400 py-4">
                    <Loader2 className="h-4 w-4 animate-spin text-[#19BDF2]" />
                    <span>Loading user directory...</span>
                  </div>
                ) : pageUsers.length === 0 ? (
                  <p className="text-xs text-slate-400 py-2">
                    {q ? 'No accounts match your search.' : 'No registered accounts persisted yet.'}
                  </p>
                ) : (
                  <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                    {pageUsers.map((u) => (
                      <div
                        key={u.uid}
                        className="p-3 rounded-xl bg-[#060D1A]/55 border border-slate-400/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-white">{u.displayName || 'Member'}</span>
                            {u.isOwner && (
                              <span className="px-1.5 py-0.5 rounded bg-[#0EA5E9]/20 border border-[#0EA5E9]/40 text-[10px] font-semibold text-[#38BDF8]">
                                Owner
                              </span>
                            )}
                            <span
                              className={
                                u.emailVerified
                                  ? 'text-sky-300 text-[11px]'
                                  : 'text-[#C0C7C4] text-[11px]'
                              }
                            >
                              {u.emailVerified ? 'Verified' : 'Unverified'}
                            </span>
                          </div>
                          {u.email && <p className="text-slate-400 truncate">{u.email}</p>}
                        </div>
                        <span className="text-[11px] text-slate-500 font-mono shrink-0">
                          {u.authProvider === 'firebase_google' ? 'Google Auth' : 'Email OTP'} ·{' '}
                          {new Date(u.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {totalPages > 1 && (
                  <div className="flex items-center justify-between pt-2 border-t border-slate-400/10 text-xs text-slate-300">
                    <span>
                      Page {safePage} of {totalPages}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setAnalyticsUserPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 rounded-full border border-slate-400/20 hover:border-[#19BDF2] disabled:opacity-40 cursor-pointer"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setAnalyticsUserPage((p) => Math.min(totalPages, p + 1))}
                        className="px-3 py-1.5 rounded-full border border-slate-400/20 hover:border-[#19BDF2] disabled:opacity-40 cursor-pointer"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Change Audit Log (preserved from Owner Panel) */}
              <section className="dm-card rounded-2xl p-5 space-y-3">
                <h2 className="font-display font-semibold text-base text-white flex items-center gap-2">
                  <Activity className="h-4 w-4 text-[#0EA5E9]" />
                  <span>Content Change Audit Log</span>
                </h2>
                <div className="space-y-2 max-h-80 overflow-y-auto">
                  {data.auditLogs.length === 0 ? (
                    <p className="text-xs text-slate-400">No audit entries recorded yet.</p>
                  ) : (
                    data.auditLogs.slice(0, 30).map((log) => (
                      <div
                        key={log.id}
                        className="text-xs border-b border-slate-400/10 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                      >
                        <div>
                          <span className="text-[#38BDF8] font-medium">{log.action}</span>{' '}
                          <span className="text-white font-semibold">{log.targetTitle}</span> —{' '}
                          <span className="text-slate-400">{log.summary}</span>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {new Date(log.timestamp).toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          );
        })()}

        {/* 5A. DEDICATED AI COMMAND CENTER (Immediately after System Health, before LIVE Broadcast) */}
        {screen === 'admin_ai_command_center' && (
          <ErrorBoundary>
            <AdminAiCommandCenter
              effectiveToken={effectiveToken || ''}
              showNotice={showNotice}
              setErrorMsg={setErrorMsg}
            />
          </ErrorBoundary>
        )}

        {/* 5B. DASTAAN M+ LIVE BROADCAST CONTROL STUDIO */}
        {screen === 'admin_live_broadcast' && (
          <div className="space-y-5">
            {effectiveToken && (
              <LiveOffAirMemoryBar
                effectiveToken={effectiveToken}
                showNotice={showNotice}
                setErrorMsg={setErrorMsg}
              />
            )}
            <LiveBroadcastAdminPanel
              effectiveToken={effectiveToken || ''}
              catalog={data?.content || []}
              showNotice={showNotice}
              setErrorMsg={setErrorMsg}
            />
          </div>
        )}

        {/* 6. SYSTEM HEALTH & URL DIAGNOSTICS (Owner-only) */}
        {data && screen === 'admin_health' && (
          <div className="space-y-6 animate-dm-fade-up">
            <div>
              <h1 className="font-display text-2xl font-bold text-white">
                System Health &amp; Diagnostics
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Live storage footprint, 250 MB package compliance, backup readiness, URL health checks, and diagnostics.
              </p>
            </div>
            <OwnerHealthPanel
              effectiveToken={effectiveToken}
              catalog={data.content || []}
              showNotice={showNotice}
              setErrorMsg={setErrorMsg}
            />
          </div>
        )}
      </main>

      {/* Cloudflare Asset Library Picker Modal */}
      {cfPickerTarget && (
        <div className="fixed inset-0 z-50 bg-[#060D1A]/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-2xl w-full rounded-3xl p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base text-white flex items-center gap-2">
                <CloudUpload className="h-4 w-4 text-[#0EA5E9]" />
                <span>Select Cloudflare Stream Asset</span>
              </h3>
              <button
                type="button"
                onClick={() => setCfPickerTarget(null)}
                className="p-1.5 rounded-full text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {cfLibraryLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-300">
                <Loader2 className="h-4 w-4 animate-spin text-[#0EA5E9]" />
                <span>Loading Cloudflare Stream assets...</span>
              </div>
            ) : cfLibraryError ? (
              <p className="text-xs text-[#C0C7C4]">{cfLibraryError}</p>
            ) : cfVideos.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No Cloudflare Stream videos found yet. Upload one under Upload & Import.
              </p>
            ) : (
              <div className="overflow-y-auto space-y-2 pr-1">
                {cfVideos.map((v) => (
                  <div
                    key={v.uid}
                    className="p-3 rounded-xl bg-[#060D1A]/60 border border-slate-400/15 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {v.thumbnail && (
                        <img
                          src={v.thumbnail}
                          alt={v.name}
                          className="w-16 h-10 rounded object-contain bg-[#060D1A] shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{v.name}</p>
                        <p className="text-[11px] font-mono text-slate-400 truncate">
                          {v.uid} · {v.readyToStream ? 'Ready' : v.statusState}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAttachCloudflareAsset(v, cfPickerTarget)}
                      className="dm-pill-cta px-4 py-1.5 rounded-full font-semibold text-xs shrink-0 cursor-pointer"
                    >
                      Attach
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Preview Before Publishing Modal (with Live Dastaan M+ Video Player) */}
      {previewTarget && (
        <div className="fixed inset-0 z-50 bg-[#060D1A]/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="dm-card max-w-3xl w-full rounded-3xl p-5 sm:p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-lg text-white">
                Preview Before Publishing
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPreviewTarget(null);
                  setPreviewValidation(null);
                }}
                className="p-1.5 rounded-full text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <VideoPlayerScreen
              inlineMode
              target={previewTarget.playerTarget}
              t={TRANSLATIONS.en}
              preferredQuality="auto"
              autoPlayNext={false}
              onBack={() => setPreviewTarget(null)}
              onProgress={() => {}}
            />

            {renderValidationBadge(previewValidation)}

            <div className="space-y-1.5">
              <p className="text-xs text-[#38BDF8] font-medium">{previewTarget.badge}</p>
              <h4 className="font-display text-xl font-bold text-white">{previewTarget.title}</h4>
              {previewTarget.description && (
                <p className="text-xs text-slate-300 leading-relaxed">{previewTarget.description}</p>
              )}
              {previewTarget.sourceReference && (
                <p className="text-[11px] text-slate-400">
                  Official Source: {previewTarget.sourceReference}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Fix Missing Details Smart Metadata Recovery Modal */}
      <AdminMetadataRecoveryModal
        open={metadataRecoveryOpen}
        effectiveToken={effectiveToken}
        onClose={() => setMetadataRecoveryOpen(false)}
        onApplied={async () => {
          await loadAdminCatalog();
          onCatalogUpdated();
        }}
        showNotice={showNotice}
        setErrorMsg={setErrorMsg}
      />
      <FloatingNotificationCenter
        notices={floatingNotices}
        onDismissToast={(id) =>
          setFloatingNotices((prev) => prev.map((n) => (n.id === id ? { ...n, dismissed: true } : n)))
        }
        onDismissAllActive={() =>
          setFloatingNotices((prev) => prev.map((n) => ({ ...n, dismissed: true })))
        }
      />
    </div>
  );
};

function PendingRow({
  badge,
  title,
  source,
  onPreview,
  onApprove,
  onReject,
}: {
  badge: string;
  title: string;
  source: string;
  onPreview?: () => void;
  onApprove: () => void;
  onReject: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="dm-card rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
      <div className="space-y-1 min-w-0">
        <span className="text-[11px] font-semibold text-[#38BDF8]">{badge}</span>
        <h3 className="font-display font-semibold text-sm text-white truncate">{title}</h3>
        <p className="text-xs text-slate-400 truncate">Source: {source}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 shrink-0">
        {onPreview && (
          <button
            type="button"
            onClick={onPreview}
            className="dm-row-btn min-h-[38px] px-3.5 rounded-full text-xs text-slate-100 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 text-[#0EA5E9]" />
            <span>Preview</span>
          </button>
        )}
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Rejection reason (optional)"
          className="dm-input h-9 px-3 rounded-xl text-xs"
        />
        <button
          type="button"
          onClick={onApprove}
          className="dm-pill-cta min-h-[38px] px-4 rounded-full font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
        >
          <Check className="h-3.5 w-3.5" />
          <span>Approve & Publish</span>
        </button>
        <button
          type="button"
          onClick={() => onReject(reason)}
          className="min-h-[38px] px-3.5 rounded-full border border-red-500/35 bg-red-500/10 hover:bg-red-500/20 text-red-300 text-xs inline-flex items-center gap-1 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
          <span>Reject</span>
        </button>
      </div>
    </div>
  );
}
