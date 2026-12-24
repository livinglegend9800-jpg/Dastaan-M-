export type Language = 'en' | 'ur' | 'roman_ur';

export type VerificationStatus = 'pending_verification' | 'approved' | 'rejected';

export type PublicationStatus =
  | 'draft'
  | 'saved'
  | 'pending_publication'
  | 'published'
  | 'unpublished';

export type ReleaseStatus =
  | 'on_air'
  | 'finished'
  | 'upcoming'
  | 'coming_soon'
  | 'releasing_today'
  | 'released'
  | 'delayed';

export interface ApkSettings {
  apkDownloadUrl: string;
  apkVersion: string;
  apkReleaseNotes?: string;
  apkUpdatedAt?: string;
}

export type VideoQuality = 'auto' | '360p' | '480p' | '720p' | '1080p' | '1440p' | '2160p';

export type PromoCategory = 'upcoming_drama' | 'upcoming_episode';

export interface SubtitleTrack {
  id: string;
  label: string;
  lang: string;
  src: string;
}

export interface AudioTrackOption {
  id: string;
  label: string;
  lang: string;
  src?: string;
}

export interface MediaSourceConfig {
  kind: 'hls' | 'mp4' | 'cloudflare_stream' | 'embed' | 'none';
  url: string;
  cloudflareVideoId?: string;
  availableQualities: VideoQuality[];
  subtitles: SubtitleTrack[];
  audioTracks: AudioTrackOption[];
}

export interface CastMember {
  name: string;
  role?: string;
  imageUrl?: string;
  originalImageUrl?: string;
}

export interface MediaContent {
  id: string;
  type: 'drama' | 'movie' | 'ost';
  title: string;
  titleConfirmed: boolean;
  description: string;
  channelOrStudio: string;
  genres: string[];
  cast: CastMember[];
  director?: string;
  producer?: string;
  posterUrl: string;
  posterOriginalUrl?: string;
  backdropUrl: string;
  backdropOriginalUrl?: string;
  releaseStatus: ReleaseStatus;
  statusLockedByAdmin?: boolean;
  statusReviewFlag?: 'needs_finished_review' | null;
  statusReviewReason?: string;
  totalEpisodesExpected?: number;
  metadataSources?: Record<string, string>;
  uncertainFields?: string[];
  introStartSeconds?: number;
  introEndSeconds?: number;
  releaseDate?: string;
  releaseDateConfirmed: boolean;
  releaseYear?: number;
  releaseYearConfirmed?: boolean;
  broadcastSchedule?: string;
  durationMinutes?: number;
  durationConfirmed?: boolean;
  audioLanguages: string[];
  subtitleLanguages: string[];
  source?: MediaSourceConfig;
  teaserSource?: MediaSourceConfig;
  linkedPlaylistUrl?: string;
  singer?: string;
  linkedDramaId?: string;
  linkedDramaTitle?: string;
  lastSyncedAt?: string;
  verificationStatus: VerificationStatus;
  publicationStatus?: PublicationStatus;
  savedAt?: string;
  publishedAt?: string;
  unpublishedAt?: string;
  isPublished: boolean;
  scheduledPublishAt?: string;
  expiresAt?: string;
  sourceReference: string;
  rejectionReason?: string;
  isFeatured?: boolean;
  isTrending?: boolean;
  isRecommended?: boolean;
  viewCount: number;
  recentViews7d?: number;
  recentViewsPrev7d?: number;
  trendingScore?: number;
  createdAt: string;
  updatedAt: string;
}

export interface Episode {
  id: string;
  contentId: string;
  seasonNumber: number;
  episodeNumber: number;
  episodeNumberConfirmed: boolean;
  title: string;
  titleConfirmed: boolean;
  description: string;
  thumbnailUrl: string;
  durationMinutes?: number;
  durationConfirmed?: boolean;
  releaseDate?: string;
  releaseDateConfirmed: boolean;
  releaseStatus: ReleaseStatus;
  introStartSeconds?: number;
  introEndSeconds?: number;
  source: MediaSourceConfig;
  singer?: string;
  linkedDramaId?: string;
  linkedDramaTitle?: string;
  verificationStatus: VerificationStatus;
  publicationStatus?: PublicationStatus;
  savedAt?: string;
  publishedAt?: string;
  unpublishedAt?: string;
  isPublished: boolean;
  sourceReference: string;
  addedVia?: 'full_playlist' | 'individual_episode' | 'manual_single';
  viewCount: number;
  recentViews7d?: number;
  trendingScore?: number;
  updatedAt: string;
}

export interface UpcomingPromo {
  id: string;
  contentId: string;
  dramaTitle: string;
  channelName?: string;
  publishedAt?: string;
  promoCategory?: PromoCategory;
  episodeNumber?: number;
  episodeNumberConfirmed: boolean;
  title: string;
  description: string;
  thumbnailUrl: string;
  teaserSource?: MediaSourceConfig;
  releaseDate?: string;
  releaseDateConfirmed: boolean;
  releaseStatus: ReleaseStatus;
  linkedEpisodeId?: string;
  classificationUncertain?: boolean;
  classificationReason?: string;
  verificationStatus: VerificationStatus;
  publicationStatus?: PublicationStatus;
  savedAt?: string;
  unpublishedAt?: string;
  isPublished: boolean;
  sourceReference: string;
  updatedAt: string;
}

export interface PromoPlaylistSource {
  id: string;
  category: PromoCategory;
  channelName: string;
  label: string;
  playlistUrl: string;
  autoApprove?: boolean;
  lastSyncedAt?: string;
  lastImportedCount?: number;
  lastStatusNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LiveChannel {
  id: string;
  name: string;
  logoUrl: string;
  category: string;
  isLive: boolean;
  streamSource: MediaSourceConfig;
  verificationStatus: VerificationStatus;
  publicationStatus?: PublicationStatus;
  savedAt?: string;
  publishedAt?: string;
  unpublishedAt?: string;
  isPublished: boolean;
  sourceReference: string;
  updatedAt: string;
}

export interface WatchlistItem {
  id: string;
  contentId: string;
  episodeId?: string;
  contentType: 'drama' | 'movie' | 'ost' | 'episode';
  addedAt: string;
}

export interface WatchHistoryItem {
  id: string;
  contentId: string;
  episodeId?: string;
  progressSeconds: number;
  durationSeconds: number;
  completed: boolean;
  updatedAt: string;
}

export interface UserPreferences {
  language: Language;
  preferredQuality: VideoQuality;
  preferredAudio: string;
  preferredSubtitle: string;
  autoPlayNext: boolean;
  notifyNewEpisodes: boolean;
  notifyNewReleases: boolean;
  notifyPromos: boolean;
  notifyInactivity?: boolean;
}

export interface UserRatingItem {
  contentId: string;
  rating: number; // 1–5
  updatedAt: string;
}

export interface UserNotificationRecord {
  id: string;
  dedupeKey: string;
  category: 'new_episode' | 'inactivity_reminder';
  title: string;
  message: string;
  contentId?: string;
  episodeId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  read: boolean;
  createdAt: string;
}

export interface SmartCollection {
  id: string;
  title: string;
  description: string;
  kind: 'curated' | 'automatic';
  ruleKey?: string;
  contentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type UrlHealthStatus =
  | 'working'
  | 'unavailable'
  | 'broken'
  | 'needs_review'
  | 'not_checked';

export interface UrlHealthRecord {
  id: string;
  targetType: 'episode' | 'promo_playlist';
  targetId: string;
  title: string;
  url: string;
  status: UrlHealthStatus;
  httpStatus?: number;
  reason?: string;
  checkedAt: string;
}

export interface UserSession {
  mode: 'guest' | 'registered';
  uid: string;
  email?: string;
  displayName: string;
  emailVerified: boolean;
  isOwner?: boolean;
  role?: 'owner' | 'user';
  authProvider?: 'custom' | 'firebase_google';
  customUsernameSet?: boolean;
  lastUsernameChangedAt?: string;
  nextUsernameChangeAt?: string;
  canChangeUsername?: boolean;
  preferences: UserPreferences;
}

export interface CatalogRankings {
  topViewedEpisodes: Episode[];
  mostViewedDramas: { id: string; viewCount: number }[];
  mostViewedMovies: { id: string; viewCount: number }[];
  trendingDramas: {
    id: string;
    score: number;
    recentViews7d: number;
    recentViewsPrev7d: number;
    viewCount: number;
  }[];
  trendingMovies: {
    id: string;
    score: number;
    recentViews7d: number;
    recentViewsPrev7d: number;
    viewCount: number;
  }[];
  hasRealViewData: boolean;
  hasRealEpisodeViews: boolean;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorEmail: string;
  action: string;
  targetType: 'content' | 'episode' | 'channel' | 'promo' | 'system';
  targetId: string;
  targetTitle: string;
  summary: string;
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  type:
    | 'new_episode'
    | 'new_drama'
    | 'new_movie'
    | 'upcoming_release'
    | 'date_change'
    | 'new_teaser';
  title: string;
  message: string;
  contentId?: string;
  verified: boolean;
  createdAt: string;
}

export type AppScreen =
  | 'splash'
  | 'home'
  | 'dramas'
  | 'drama_details'
  | 'movies'
  | 'movie_details'
  | 'osts'
  | 'all_episodes'
  | 'player'
  | 'live_channels'
  | 'search'
  | 'my_list'
  | 'watch_history'
  | 'continue_watching'
  | 'coming_soon'
  | 'upcoming_promos'
  | 'calendar'
  | 'login'
  | 'register'
  | 'verify_email'
  | 'password_reset'
  | 'profile'
  | 'admin_login'
  | 'admin_dashboard'
  | 'admin_content'
  | 'admin_episodes'
  | 'admin_upload_import'
  | 'admin_verification'
  | 'admin_analytics'
  | 'admin_health';

export type UploadJobMode =
  | 'single_episode'
  | 'playlist_url'
  | 'bulk_import'
  | 'file_upload'
  | 'url_copy';

export type UploadJobStatus =
  | 'queued'
  | 'transferring'
  | 'processing'
  | 'completed'
  | 'failed';

export interface UploadJobItem {
  id: string;
  batchId?: string;
  mode: UploadJobMode;
  title: string;
  contentId?: string;
  dramaTitle?: string;
  episodeId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  sourceUrl: string;
  thumbnailUrl?: string;
  targetKind: 'cloudflare_stream' | 'hls' | 'mp4' | 'embed';
  cloudflareVideoId?: string;
  resolvedPlaybackUrl?: string;
  status: UploadJobStatus;
  progress: number;
  attempts: number;
  error?: string;
  approveImmediately?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type BackupReason =
  | 'pre_sync'
  | 'pre_migration'
  | 'pre_delete'
  | 'pre_restore'
  | 'pre_metadata_batch'
  | 'manual';

export interface BackupPointSummary {
  id: string;
  fileName: string;
  label?: string;
  reason: BackupReason;
  createdAt: string;
  sha256: string;
  sizeBytes: number;
  schemaVersion: number;
  counts: {
    users: number;
    content: number;
    dramas?: number;
    movies?: number;
    osts?: number;
    episodes: number;
    promos: number;
    upcomingDramaPromos?: number;
    upcomingEpisodePromos?: number;
    promoPlaylistSources?: number;
    channels: number;
    banners: number;
    mediaAssets: number;
    publishedContent?: number;
    savedDraftContent?: number;
    unpublishedContent?: number;
    publishedEpisodes?: number;
    savedDraftEpisodes?: number;
    unpublishedEpisodes?: number;
    publishedPromos?: number;
    savedDraftPromos?: number;
    unpublishedPromos?: number;
  };
  verifiedReadable: boolean;
  isProtectedLatest?: boolean;
  lastTestedAt?: string;
  storageLocations?: ('local' | 'r2' | 'firestore')[];
  integrityStatus?: 'verified' | 'issues_detected' | 'pending';
}

export interface IntegrityCheckReport {
  ok: boolean;
  checkedAt: string;
  storeReadable: boolean;
  ownerAccountIntact: boolean;
  usersCount: number;
  contentCount: number;
  episodesCount: number;
  orphanedEpisodesCount: number;
  duplicateIdsCount: number;
  localMediaReferencedCount: number;
  localMediaMissingCount: number;
  localMediaFilesOnDisk: number;
  latestBackupValid: boolean;
  backupExists?: boolean;
  backupCounts?: {
    dramas: number;
    movies: number;
    osts: number;
    episodes: number;
    promos: number;
    users: number;
    channels: number;
    banners: number;
    promoPlaylistSources: number;
    mediaAssets: number;
  };
  backupOutOfSync?: boolean;
  zeroRecordBackupDetected?: boolean;
  issues: string[];
}

export interface CloudBackupProvidersStatus {
  r2Configured: boolean;
  firestoreConfigured: boolean;
  firestoreAuthReady: boolean;
  activeProviders: ('local' | 'r2' | 'firestore')[];
  primaryCloudLabel: string;
  cloudSyncedAt?: string | null;
}

export interface RestoreExecutionReport {
  restoredAt: string;
  restoredFromSource: 'r2' | 'firestore' | 'local';
  backupSha256: string;
  backupCreatedAt?: string;
  dramasRestored: number;
  moviesRestored: number;
  ostsRestored: number;
  episodesRestored: number;
  promosRestored: number;
  promoPlaylistsRestored: number;
  channelsRestored: number;
  bannersRestored: number;
  usersRestored: number;
  mediaFilesVerified: number;
  missingMediaCount?: number;
  missingMediaFiles?: string[];
  verifiedCountsMatch?: boolean;
  integrityVerified: boolean;
  preRestoreBackupFileName?: string;
}

export interface BackupDashboardStatus {
  lastSuccessfulBackupAt: string | null;
  databaseBackupStatus: 'healthy' | 'warning' | 'missing';
  fileStorageBackupStatus: 'healthy' | 'warning';
  lastMigrationStatus: string;
  dataIntegrityStatus: 'verified' | 'issues_detected' | 'pending';
  lastSuccessfulRecoveryTestAt: string | null;
  availableRestorePointsCount: number;
  primaryBackup: BackupPointSummary | null;
  restorePoints: BackupPointSummary[];
  internalBackupsCount: number;
  internalBackups?: BackupPointSummary[];
  liveCounts?: BackupPointSummary['counts'];
  cloudStatus: CloudBackupProvidersStatus;
  latestIntegrityReport?: IntegrityCheckReport | null;
  incompleteBackupsDetected?: number;
  capacityNotes?: string[];
}

export interface MetadataRecoveryCandidate {
  id: string;
  type: 'drama' | 'movie' | 'ost';
  title: string;
  channelOrStudio: string;
  releaseStatus: ReleaseStatus;
  statusReviewFlag?: 'needs_finished_review' | null;
  missingFields: string[];
  uncertainFields: string[];
}

export interface MetadataRecoveryDraft {
  contentId: string;
  title: string;
  ok: boolean;
  error?: string;
  proposed: {
    description?: string;
    cast?: CastMember[];
    director?: string;
    producer?: string;
    genres?: string[];
    channelOrStudio?: string;
    releaseDate?: string;
    releaseYear?: number;
    posterUrl?: string;
    backdropUrl?: string;
    broadcastSchedule?: string;
    releaseStatus?: ReleaseStatus;
  };
  fieldSources: Record<string, string>;
  uncertainFields: string[];
  sourceSummary: string[];
}

