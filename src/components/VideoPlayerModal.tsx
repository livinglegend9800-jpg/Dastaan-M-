import Hls from 'hls.js';
import {
  AlertCircle,
  ArrowLeft,
  Captions,
  ChevronRight,
  Languages,
  ListVideo,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, safeParseJson } from '../api';
import type { Translations } from '../i18n';
import type { Episode, MediaSourceConfig, VideoQuality } from '../types';
import { BrandLogo } from './BrandLogo';

export interface PlayerTarget {
  contentId: string;
  episodeId?: string;
  title: string;
  subtitle?: string;
  source: MediaSourceConfig;
  isLive?: boolean;
  initialTimeSeconds?: number;
  episodes?: Episode[];
  introStartSeconds?: number;
  introEndSeconds?: number;
}

interface VideoPlayerScreenProps {
  target: PlayerTarget;
  t: Translations;
  preferredQuality: VideoQuality;
  autoPlayNext: boolean;
  inlineMode?: boolean;
  onBack: () => void;
  onProgress: (progressSeconds: number, durationSeconds: number, completed: boolean) => void;
  onSelectEpisode?: (episode: Episode) => void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getVolume: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  getAvailablePlaybackRates?: () => number[];
  setPlaybackQuality?: (quality: string) => void;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (event: { target: YTPlayerInstance }) => void;
        onStateChange?: (event: { data: number; target: YTPlayerInstance }) => void;
        onPlaybackQualityChange?: (event: { data: string; target: YTPlayerInstance }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src*="youtube.com/iframe_api"]'
    );
    const timeout = setTimeout(() => {
      ytApiPromise = null;
      reject(new Error('Timed out loading YouTube Player API.'));
    }, 12000);

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      if (typeof prevReady === 'function') prevReady();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytApiPromise = null;
        reject(new Error('YouTube Player API initialized without YT.Player.'));
      }
    };

    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        clearTimeout(timeout);
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube Player API script.'));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function extractYouTubeVideoId(url: string): string | null {
  const clean = url.trim();
  if (!clean) return null;
  const embedMatch = clean.match(/youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/i);
  if (embedMatch) return embedMatch[1];
  const watchMatch = clean.match(/[?&]v=([A-Za-z0-9_-]{11})/i);
  if (watchMatch) return watchMatch[1];
  const shortMatch = clean.match(/youtu\.be\/([A-Za-z0-9_-]{11})/i);
  if (shortMatch) return shortMatch[1];
  return null;
}

const YT_QUALITY_META: Record<string, { label: string; height: number }> = {
  highres: { label: '2160p (4K)', height: 2160 },
  hd2160: { label: '2160p (4K)', height: 2160 },
  hd1440: { label: '1440p', height: 1440 },
  hd1080: { label: '1080p', height: 1080 },
  hd720: { label: '720p', height: 720 },
  large: { label: '480p', height: 480 },
  medium: { label: '360p', height: 360 },
  small: { label: '240p', height: 240 },
  tiny: { label: '144p', height: 144 },
};

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const VideoPlayerScreen: React.FC<VideoPlayerScreenProps> = ({
  target,
  t,
  preferredQuality,
  autoPlayNext,
  inlineMode = false,
  onBack,
  onProgress,
  onSelectEpisode,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const lastKnownTimeRef = useRef<number>(target.initialTimeSeconds || 0);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const onSelectEpisodeRef = useRef(onSelectEpisode);
  onSelectEpisodeRef.current = onSelectEpisode;
  const preferredQualityRef = useRef(preferredQuality);
  preferredQualityRef.current = preferredQuality;
  const streamUnavailableLabelRef = useRef(t.labels.streamUnavailable);
  streamUnavailableLabelRef.current = t.labels.streamUnavailable;

  const [resolvedUrl, setResolvedUrl] = useState<string>('');
  const [resolvedKind, setResolvedKind] = useState<MediaSourceConfig['kind']>(
    target.source?.kind || 'none'
  );
  const [resolvingSource, setResolvingSource] = useState(true);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(target.initialTimeSeconds || 0);
  const [duration, setDuration] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [orientationMode, setOrientationMode] = useState<'auto' | 'landscape' | 'portrait'>('auto');
  const [showControls, setShowControls] = useState(true);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const streamErrorRef = useRef(streamError);
  streamErrorRef.current = streamError;

  // Dynamic HLS / YouTube qualities — only show actual available levels
  const [hlsLevels, setHlsLevels] = useState<{ index: number; label: string; height: number }[]>([]);
  const [selectedQualityIndex, setSelectedQualityIndex] = useState<number>(-1);
  const [confirmedQualityIndex, setConfirmedQualityIndex] = useState<number>(-1);
  const [autoActiveLabel, setAutoActiveLabel] = useState<string>('');
  const [ytQualityLevels, setYtQualityLevels] = useState<{ code: string; label: string; height: number }[]>([]);
  const [selectedYtQuality, setSelectedYtQuality] = useState<string>('default');
  const [confirmedYtQuality, setConfirmedYtQuality] = useState<string>('');
  const [qualityNotice, setQualityNotice] = useState<string | null>(null);
  const qualityCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [hlsAudioTracks, setHlsAudioTracks] = useState<{ id: number; name: string; lang: string }[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState<string>('default');
  const [nativeVideoResolution, setNativeVideoResolution] = useState<string>('');

  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string>('off');
  const [activePanel, setActivePanel] = useState<
    'none' | 'quality' | 'speed' | 'subtitles' | 'audio' | 'episodes'
  >('none');

  const episodes = target.episodes || [];
  const currentEpIndex = useMemo(
    () => episodes.findIndex((e) => e.id === target.episodeId),
    [episodes, target.episodeId]
  );
  const currentEpisode = currentEpIndex >= 0 ? episodes[currentEpIndex] : null;
  const prevEpisode = currentEpIndex > 0 ? episodes[currentEpIndex - 1] : null;
  const nextEpisode =
    currentEpIndex >= 0 && currentEpIndex < episodes.length - 1
      ? episodes[currentEpIndex + 1]
      : null;
  const nextEpisodeRef = useRef(nextEpisode);
  nextEpisodeRef.current = nextEpisode;
  const autoPlayNextRef = useRef(autoPlayNext);
  autoPlayNextRef.current = autoPlayNext;

  const hasConfiguredSource = Boolean(
    target.source &&
      target.source.kind !== 'none' &&
      (target.source.url?.trim() || target.source.cloudflareVideoId?.trim())
  );

  const isEmbed = resolvedKind === 'embed';
  const youtubeVideoId = useMemo(
    () => (isEmbed ? extractYouTubeVideoId(resolvedUrl) : null),
    [isEmbed, resolvedUrl]
  );
  const isYouTubeControlled = isEmbed && Boolean(youtubeVideoId);
  const isRawExternalEmbed = isEmbed && !youtubeVideoId;

  const playerMetaRef = useRef({
    hasConfiguredSource,
    isRawExternalEmbed,
    isYouTubeControlled,
    isLive: Boolean(target.isLive),
  });
  playerMetaRef.current = {
    hasConfiguredSource,
    isRawExternalEmbed,
    isYouTubeControlled,
    isLive: Boolean(target.isLive),
  };

  const introStart = target.introStartSeconds ?? currentEpisode?.introStartSeconds;
  const introEnd = target.introEndSeconds ?? currentEpisode?.introEndSeconds;
  const showSkipIntro =
    !target.isLive &&
    !isRawExternalEmbed &&
    typeof introStart === 'number' &&
    typeof introEnd === 'number' &&
    introEnd > introStart &&
    currentTime >= introStart &&
    currentTime < introEnd;

  const flushProgress = useCallback(() => {
    const meta = playerMetaRef.current;
    if (!meta.hasConfiguredSource || meta.isRawExternalEmbed || meta.isLive) return;
    if (meta.isYouTubeControlled) {
      const yt = ytPlayerRef.current;
      if (!yt) return;
      try {
        const dur = yt.getDuration();
        const pos = yt.getCurrentTime();
        if (Number.isFinite(dur) && dur > 0 && Number.isFinite(pos) && pos >= 1) {
          onProgressRef.current(pos, dur, pos / dur >= 0.92);
        }
      } catch {
        // ignore transient YT state errors
      }
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const pos = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (dur > 0 && pos >= 1) {
      const completed = pos / dur >= 0.92;
      onProgressRef.current(pos, dur, completed);
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    setShowControls(true);
    if (isPlaying && activePanel === 'none' && !isBuffering && !streamError) {
      hideTimerRef.current = setTimeout(() => {
        setShowControls(false);
      }, 3600);
    }
  }, [isPlaying, activePanel, isBuffering, streamError]);

  useEffect(() => {
    scheduleHideControls();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, activePanel, isBuffering, streamError, scheduleHideControls]);

  // Step 1: Resolve Cloudflare Stream UID / Signed Playback URL / Official Embed URL
  useEffect(() => {
    let cancelled = false;
    setStreamError(null);
    setResolvingSource(true);
    setResolvedUrl('');
    setResolvedKind(target.source?.kind || 'none');

    if (!hasConfiguredSource) {
      setResolvingSource(false);
      return;
    }

    const rawKind = target.source.kind;
    const rawUrl = (target.source.url || '').trim();
    const cfId = (target.source.cloudflareVideoId || '').trim();
    const needsServerResolution =
      rawKind === 'cloudflare_stream' ||
      Boolean(cfId) ||
      rawKind === 'embed' ||
      rawUrl.includes('cloudflarestream.com') ||
      /^[a-f0-9]{32}$/i.test(rawUrl);

    if (!needsServerResolution) {
      setResolvedUrl(rawUrl);
      setResolvedKind(rawKind);
      setResolvingSource(false);
      return;
    }

    (async () => {
      try {
        const resp = await apiFetch('/api/stream/resolve', {
          method: 'POST',
          body: JSON.stringify({
            kind: rawKind,
            url: rawUrl,
            cloudflareVideoId: cfId,
          }),
        });
        const parsed = await safeParseJson<{
          ok?: boolean;
          kind?: MediaSourceConfig['kind'];
          hlsUrl?: string;
          readyToStream?: boolean;
          error?: string;
        }>(resp);
        if (cancelled) return;
        const json = parsed.data;
        if (!resp.ok || !parsed.ok || !json?.ok || !json.hlsUrl) {
          setStreamError(
            json?.error ||
              parsed.error ||
              (target.isLive
                ? streamUnavailableLabelRef.current
                : 'Unable to resolve playback URL from streaming server.')
          );
          setResolvingSource(false);
          return;
        }
        if (json.readyToStream === false) {
          setStreamError(
            json.error || 'Video is still processing on Cloudflare Stream. Try again shortly.'
          );
          setResolvingSource(false);
          return;
        }
        setResolvedKind(json.kind || rawKind);
        setResolvedUrl(json.hlsUrl);
      } catch {
        if (!cancelled) {
          if (rawUrl.startsWith('http')) {
            setResolvedKind(rawKind);
            setResolvedUrl(rawUrl);
          } else {
            setStreamError('Network error resolving video stream.');
          }
        }
      } finally {
        if (!cancelled) setResolvingSource(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    target.contentId,
    target.episodeId,
    target.source?.kind,
    target.source?.url,
    target.source?.cloudflareVideoId,
    target.isLive,
    hasConfiguredSource,
    retryCount,
  ]);

  // Step 2: Initialize Video Element + HLS.js Adaptive Bitrate Engine (when not embed)
  useEffect(() => {
    setHlsLevels([]);
    setHlsAudioTracks([]);
    setSelectedQualityIndex(-1);
    setAutoActiveLabel('');
    setYtQualityLevels([]);
    setSelectedYtQuality('default');
    setNativeVideoResolution('');
    setSelectedSubtitleId('off');
    setActivePanel('none');
    setDuration(0);

    const startSec =
      target.initialTimeSeconds && !target.isLive && target.initialTimeSeconds > 0
        ? target.initialTimeSeconds
        : 0;
    setCurrentTime(startSec);
    lastKnownTimeRef.current = startSec;
    pendingSeekRef.current = startSec > 0 ? startSec : null;

    if (resolvingSource || !hasConfiguredSource || !resolvedUrl || isEmbed || streamError) {
      if (!isYouTubeControlled) setIsBuffering(false);
      return;
    }

    const video = videoRef.current;
    if (!video) return;

    setIsBuffering(true);
    video.volume = volumeRef.current;
    video.muted = isMutedRef.current;
    video.playbackRate = playbackSpeedRef.current;

    const srcUrl = resolvedUrl.trim();
    const looksHls =
      resolvedKind === 'hls' ||
      resolvedKind === 'cloudflare_stream' ||
      srcUrl.toLowerCase().includes('.m3u8');

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    let networkRecoveries = 0;
    let lastMediaRecoveryAt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    if (looksHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: Boolean(target.isLive),
        startPosition: startSec > 0 ? startSec : -1,
        manifestLoadingMaxRetry: 4,
        manifestLoadingRetryDelay: 1000,
        levelLoadingMaxRetry: 4,
        levelLoadingRetryDelay: 1000,
        fragLoadingMaxRetry: 6,
        fragLoadingRetryDelay: 1000,
      });
      hlsRef.current = hls;
      hls.loadSource(srcUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (disposed) return;
        const rawLevels = data.levels.map((lvl, idx) => ({
          index: idx,
          height: lvl.height || 0,
          bitrate: lvl.bitrate || 0,
          label:
            lvl.height === 2160
              ? '2160p (4K)'
              : lvl.height
                ? `${lvl.height}p`
                : `${Math.round((lvl.bitrate || 0) / 1000)} kbps`,
        }));
        const dedupedByHeight = new Map<string, { index: number; label: string; height: number }>();
        for (const lvl of rawLevels) {
          const key = lvl.height > 0 ? `h:${lvl.height}` : `l:${lvl.label}`;
          if (!dedupedByHeight.has(key)) {
            dedupedByHeight.set(key, { index: lvl.index, label: lvl.label, height: lvl.height });
          }
        }
        const levels = Array.from(dedupedByHeight.values()).sort((a, b) => b.height - a.height);
        setHlsLevels(levels);

        const prefQ = preferredQualityRef.current;
        if (prefQ !== 'auto') {
          const targetHeight = parseInt(prefQ, 10);
          const match = levels.find((l) => l.height === targetHeight);
          if (match) {
            hls.currentLevel = match.index;
            setSelectedQualityIndex(match.index);
          }
        }

        if (hls.audioTracks && hls.audioTracks.length > 0) {
          setHlsAudioTracks(
            hls.audioTracks.map((tr, i) => ({
              id: i,
              name: tr.name || tr.lang || `Audio ${i + 1}`,
              lang: tr.lang || 'und',
            }))
          );
          setSelectedAudioId(String(hls.audioTrack));
        }

        setIsBuffering(false);
        video.play().catch(() => {});
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        if (disposed) return;
        const lvl = hls.levels?.[data.level];
        setConfirmedQualityIndex(hls.autoLevelEnabled ? -1 : data.level);
        if (lvl?.height) {
          setAutoActiveLabel(lvl.height === 2160 ? '2160p (4K)' : `${lvl.height}p`);
        }
        setQualityNotice(null);
      });

      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (disposed || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRecoveries < 4) {
          networkRecoveries += 1;
          setIsBuffering(true);
          const backoffMs = Math.min(3500, networkRecoveries * 800);
          if (retryTimer) clearTimeout(retryTimer);
          retryTimer = setTimeout(() => {
            if (!disposed && hlsRef.current === hls) {
              hls.startLoad();
            }
          }, backoffMs);
          return;
        }
        const now = Date.now();
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && now - lastMediaRecoveryAt > 4000) {
          lastMediaRecoveryAt = now;
          hls.recoverMediaError();
          return;
        }
        setIsBuffering(false);
        setStreamError(
          target.isLive
            ? streamUnavailableLabelRef.current
            : 'Unable to load adaptive stream. Verify your connection or tap Retry Stream.'
        );
      });
    } else if (looksHls && video.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari / iOS native HLS playback
      video.src = srcUrl;
      video.play().catch(() => {});
    } else {
      // Direct MP4 / WebM progressive playback
      video.src = srcUrl;
      video.play().catch(() => {});
    }

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      flushProgress();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    target.contentId,
    target.episodeId,
    resolvedUrl,
    resolvedKind,
    resolvingSource,
    hasConfiguredSource,
    isEmbed,
    target.isLive,
    retryCount,
  ]);

  // Apply preferredQuality updates live without destroying active stream
  useEffect(() => {
    if (preferredQuality === 'auto') {
      if (hlsRef.current) {
        hlsRef.current.currentLevel = -1;
        setSelectedQualityIndex(-1);
      }
      return;
    }
    if (hlsRef.current && hlsLevels.length > 0) {
      const targetHeight = parseInt(preferredQuality, 10);
      const match = hlsLevels.find((l) => l.height === targetHeight);
      if (match) {
        hlsRef.current.currentLevel = match.index;
        setSelectedQualityIndex(match.index);
      }
    }
  }, [preferredQuality, hlsLevels]);

  // Recover playback automatically when network reconnects
  useEffect(() => {
    const onOnline = () => {
      if (streamErrorRef.current) {
        setStreamError(null);
        setRetryCount((c) => c + 1);
        return;
      }
      if (hlsRef.current) {
        hlsRef.current.startLoad();
        videoRef.current?.play().catch(() => {});
      } else if (isYouTubeControlled && ytPlayerRef.current) {
        try {
          ytPlayerRef.current.playVideo();
        } catch {
          // ignore YT state error
        }
      } else if (videoRef.current && videoRef.current.paused) {
        videoRef.current.play().catch(() => {});
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [isYouTubeControlled]);

  // Step 2B: Initialize YouTube IFrame Player API when source is a YouTube embed
  useEffect(() => {
    if (!isYouTubeControlled || !youtubeVideoId || resolvingSource || streamError) {
      return;
    }
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    setIsBuffering(true);
    setIsPlaying(false);

    const startSec =
      target.initialTimeSeconds && !target.isLive && target.initialTimeSeconds > 0
        ? Math.floor(target.initialTimeSeconds)
        : 0;

    loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !ytHostRef.current) return;
        ytHostRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.className = 'w-full h-full';
        ytHostRef.current.appendChild(mountEl);

        const syncYtQualities = (player: YTPlayerInstance) => {
          try {
            const rawLevels = player.getAvailableQualityLevels?.() || [];
            const seenHeights = new Set<number>();
            const mapped = rawLevels
              .filter((code) => code && code !== 'auto')
              .map((code) => {
                const info = YT_QUALITY_META[code];
                return {
                  code,
                  label: info?.label || code.toUpperCase(),
                  height: info?.height || 0,
                };
              })
              .sort((a, b) => {
                if (b.height !== a.height) return b.height - a.height;
                // Prefer standard hd2160 code over highres when heights match
                return a.code === 'hd2160' ? -1 : b.code === 'hd2160' ? 1 : 0;
              })
              .filter((lvl) => {
                if (lvl.height > 0) {
                  if (seenHeights.has(lvl.height)) return false;
                  seenHeights.add(lvl.height);
                }
                return true;
              });
            setYtQualityLevels(mapped);
            const activeCode = player.getPlaybackQuality?.() || '';
            if (activeCode && YT_QUALITY_META[activeCode]) {
              setAutoActiveLabel(YT_QUALITY_META[activeCode].label);
            }
          } catch {
            // ignore unsupported quality query
          }
        };

        const player = new YT.Player(mountEl, {
          videoId: youtubeVideoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            controls: 0,
            enablejsapi: 1,
            modestbranding: 1,
            rel: 0,
            playsinline: 1,
            iv_load_policy: 3,
            origin: window.location.origin,
            start: startSec,
          },
          events: {
            onReady: ({ target: p }) => {
              if (cancelled) {
                try {
                  p.destroy();
                } catch {
                  // ignore
                }
                return;
              }
              ytPlayerRef.current = p;
              try {
                p.setVolume(Math.round((isMutedRef.current ? 0 : volumeRef.current) * 100));
                if (isMutedRef.current) p.mute();
                else p.unMute();
                p.setPlaybackRate(playbackSpeedRef.current);
                const dur = p.getDuration();
                if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                if (preferredQualityRef.current !== 'auto' && p.setPlaybackQuality) {
                  const wantHeight = parseInt(preferredQualityRef.current, 10);
                  const found = Object.entries(YT_QUALITY_META).find(
                    ([, v]) => v.height === wantHeight
                  );
                  if (found) p.setPlaybackQuality(found[0]);
                }
                syncYtQualities(p);
                p.playVideo();
              } catch {
                // ignore readiness property errors
              }
              setIsBuffering(false);
            },
            onStateChange: ({ data, target: p }) => {
              if (cancelled) return;
              const YTState = YT.PlayerState;
              const PLAYING = YTState?.PLAYING ?? 1;
              const PAUSED = YTState?.PAUSED ?? 2;
              const BUFFERING = YTState?.BUFFERING ?? 3;
              const ENDED = YTState?.ENDED ?? 0;

              if (data === PLAYING) {
                setIsPlaying(true);
                setIsBuffering(false);
                try {
                  const dur = p.getDuration();
                  if (Number.isFinite(dur) && dur > 0) setDuration(dur);
                  syncYtQualities(p);
                } catch {
                  // ignore
                }
              } else if (data === PAUSED) {
                setIsPlaying(false);
                setIsBuffering(false);
                flushProgress();
              } else if (data === BUFFERING) {
                setIsBuffering(true);
              } else if (data === ENDED) {
                setIsPlaying(false);
                setIsBuffering(false);
                try {
                  const dur = p.getDuration() || duration;
                  if (dur > 0) {
                    onProgressRef.current(dur, dur, true);
                  }
                } catch {
                  // ignore
                }
                if (autoPlayNextRef.current && nextEpisodeRef.current && onSelectEpisodeRef.current) {
                  onSelectEpisodeRef.current(nextEpisodeRef.current);
                }
              }
            },
            onPlaybackQualityChange: ({ data }) => {
              setConfirmedYtQuality(data || '');
              if (YT_QUALITY_META[data]) {
                setAutoActiveLabel(YT_QUALITY_META[data].label);
              }
            },
            onError: ({ data }) => {
              if (cancelled) return;
              setIsBuffering(false);
              setIsPlaying(false);
              if (data === 101 || data === 150) {
                setStreamError(
                  'The content owner restricted embedded playback for this video. Try the next episode or retry.'
                );
              } else if (data === 100) {
                setStreamError('This video was removed or marked private on YouTube.');
              } else if (data === 2) {
                setStreamError('Invalid YouTube video ID for this stream.');
              } else {
                setStreamError('YouTube player encountered a playback error (code ' + data + ').');
              }
            },
          },
        });

        ytPlayerRef.current = player;
        pollTimer = setInterval(() => {
          if (cancelled || !ytPlayerRef.current) return;
          try {
            const state = ytPlayerRef.current.getPlayerState();
            const pos = ytPlayerRef.current.getCurrentTime();
            const dur = ytPlayerRef.current.getDuration();
            if (Number.isFinite(dur) && dur > 0) setDuration(dur);
            if (Number.isFinite(pos) && pos >= 0 && (state === 1 || state === 2 || state === 3)) {
              setCurrentTime(pos);
              if (pos > 0) lastKnownTimeRef.current = pos;
            }
          } catch {
            // ignore polling glitch before player ready
          }
        }, 500);
      })
      .catch((err) => {
        if (!cancelled) {
          setIsBuffering(false);
          setStreamError(err instanceof Error ? err.message : 'Unable to load YouTube Player.');
        }
      });

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      flushProgress();
      if (ytPlayerRef.current) {
        try {
          ytPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        ytPlayerRef.current = null;
      }
      if (ytHostRef.current) {
        ytHostRef.current.innerHTML = '';
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTubeControlled, youtubeVideoId, resolvingSource, streamError, retryCount, target.episodeId]);

  // Apply pending resume seek whenever video duration becomes available
  const tryApplyPendingSeek = useCallback(() => {
    const video = videoRef.current;
    if (!video || target.isLive || pendingSeekRef.current === null) return;
    const seekSec = pendingSeekRef.current;
    if (seekSec > 0 && Number.isFinite(video.duration) && video.duration > seekSec) {
      video.currentTime = seekSec;
      setCurrentTime(seekSec);
      pendingSeekRef.current = null;
    }
  }, [target.isLive]);

  // Sync WebVTT textTracks
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const subId = target.source?.subtitles?.[i]?.id;
      track.mode = subId && subId === selectedSubtitleId ? 'showing' : 'disabled';
    }
  }, [selectedSubtitleId, target.source?.subtitles]);

  // Sync Fullscreen event state + preserve timestamp across fullscreen / orientation transitions
  const restoreTimestampIfReset = useCallback(() => {
    if (target.isLive || isRawExternalEmbed) return;
    const saved = lastKnownTimeRef.current;
    if (saved <= 1.5) return;
    if (isYouTubeControlled) {
      const yt = ytPlayerRef.current;
      if (!yt) return;
      try {
        const now = yt.getCurrentTime();
        if (Number.isFinite(now) && now < 1 && saved > 2) {
          yt.seekTo(saved, true);
          setCurrentTime(saved);
        }
      } catch {
        // ignore transient YT seek errors
      }
    } else if (videoRef.current) {
      const v = videoRef.current;
      if (Number.isFinite(v.currentTime) && v.currentTime < 1 && saved > 2) {
        v.currentTime = saved;
        setCurrentTime(saved);
      }
    }
  }, [isRawExternalEmbed, isYouTubeControlled, target.isLive]);

  useEffect(() => {
    const getFsElement = () =>
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement ||
      null;

    const onFsChange = () => {
      const fs = Boolean(getFsElement());
      setIsFullscreen(fs);
      setTimeout(restoreTimestampIfReset, 120);
      if (!fs) {
        setOrientationMode('auto');
        try {
          (screen.orientation as { unlock?: () => void })?.unlock?.();
        } catch {
          // ignore unsupported orientation unlock
        }
      }
    };
    const onOrientationOrResize = () => {
      setTimeout(restoreTimestampIfReset, 150);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    window.addEventListener('orientationchange', onOrientationOrResize);
    window.addEventListener('resize', onOrientationOrResize);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      window.removeEventListener('orientationchange', onOrientationOrResize);
      window.removeEventListener('resize', onOrientationOrResize);
    };
  }, [restoreTimestampIfReset]);

  // Periodic & page-hide progress save for reliable Continue Watching persistence
  useEffect(() => {
    if (!hasConfiguredSource || isRawExternalEmbed || target.isLive) return;
    const interval = setInterval(() => {
      if (isYouTubeControlled) {
        if (isPlaying) flushProgress();
        return;
      }
      const video = videoRef.current;
      if (video && !video.paused) {
        flushProgress();
      }
    }, 4000);
    const onPageHide = () => flushProgress();
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      flushProgress();
    };
  }, [hasConfiguredSource, isRawExternalEmbed, isYouTubeControlled, isPlaying, target.isLive, flushProgress]);

  const seekToTime = useCallback(
    (seconds: number) => {
      if (target.isLive || isRawExternalEmbed) return;
      const clamped = Math.max(0, duration > 0 ? Math.min(duration, seconds) : seconds);
      if (isYouTubeControlled) {
        ytPlayerRef.current?.seekTo(clamped, true);
      } else if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
      setCurrentTime(clamped);
      lastKnownTimeRef.current = clamped;
      flushProgress();
      scheduleHideControls();
    },
    [duration, flushProgress, isRawExternalEmbed, isYouTubeControlled, scheduleHideControls, target.isLive]
  );

  const togglePlay = useCallback(() => {
    if (isYouTubeControlled) {
      const yt = ytPlayerRef.current;
      if (!yt) return;
      if (isPlaying) {
        yt.pauseVideo();
        flushProgress();
      } else {
        yt.playVideo();
      }
      scheduleHideControls();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
      flushProgress();
    }
    scheduleHideControls();
  }, [flushProgress, isPlaying, isYouTubeControlled, scheduleHideControls]);

  const skipBy = useCallback(
    (delta: number) => {
      if (target.isLive || isRawExternalEmbed) return;
      if (isYouTubeControlled) {
        const yt = ytPlayerRef.current;
        if (!yt) return;
        const curr = yt.getCurrentTime() || currentTime;
        const dur = yt.getDuration() || duration;
        const nextTime = Math.max(0, dur > 0 ? Math.min(dur, curr + delta) : curr + delta);
        yt.seekTo(nextTime, true);
        setCurrentTime(nextTime);
        flushProgress();
        scheduleHideControls();
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      const nextTime = Math.max(0, Math.min(video.duration || 0, video.currentTime + delta));
      video.currentTime = nextTime;
      setCurrentTime(nextTime);
      flushProgress();
      scheduleHideControls();
    },
    [currentTime, duration, flushProgress, isRawExternalEmbed, isYouTubeControlled, scheduleHideControls, target.isLive]
  );

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    if (isYouTubeControlled && ytPlayerRef.current) {
      try {
        const pos = ytPlayerRef.current.getCurrentTime();
        if (Number.isFinite(pos) && pos > 0) lastKnownTimeRef.current = pos;
      } catch {
        // ignore
      }
    } else if (videoRef.current && Number.isFinite(videoRef.current.currentTime) && videoRef.current.currentTime > 0) {
      lastKnownTimeRef.current = videoRef.current.currentTime;
    }
    const fsEl =
      document.fullscreenElement ||
      (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement;
    if (!fsEl) {
      let entered = false;
      try {
        if (typeof el.requestFullscreen === 'function') {
          await el.requestFullscreen();
          entered = true;
        } else if (
          typeof (el as HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> })
            .webkitRequestFullscreen === 'function'
        ) {
          await (el as HTMLDivElement & { webkitRequestFullscreen: () => Promise<void> })
            .webkitRequestFullscreen();
          entered = true;
        }
      } catch {
        entered = false;
      }
      // iOS Safari fallback for native HTML5 <video> fullscreen
      if (!entered && !isYouTubeControlled && videoRef.current) {
        const iosVideo = videoRef.current as HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
        };
        if (typeof iosVideo.webkitEnterFullscreen === 'function') {
          try {
            iosVideo.webkitEnterFullscreen();
            entered = true;
          } catch {
            // ignore
          }
        }
      }
      setIsFullscreen(true);
      setOrientationMode('landscape');
      try {
        await (screen.orientation as { lock?: (o: string) => Promise<void> })?.lock?.('landscape');
      } catch {
        // Browsers on desktop or non-fullscreen disallow orientation lock safely
      }
    } else {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else if (
          typeof (document as Document & { webkitExitFullscreen?: () => Promise<void> })
            .webkitExitFullscreen === 'function'
        ) {
          await (document as Document & { webkitExitFullscreen: () => Promise<void> })
            .webkitExitFullscreen();
        }
      } catch {
        // ignore exit errors
      }
      setIsFullscreen(false);
      setOrientationMode('auto');
      try {
        (screen.orientation as { unlock?: () => void })?.unlock?.();
      } catch {
        // ignore unsupported orientation unlock
      }
    }
    setTimeout(restoreTimestampIfReset, 140);
    scheduleHideControls();
  }, [isYouTubeControlled, restoreTimestampIfReset, scheduleHideControls]);

  const toggleOrientation = useCallback(async () => {
    const el = containerRef.current;
    if (!el) return;
    if (isYouTubeControlled && ytPlayerRef.current) {
      try {
        const pos = ytPlayerRef.current.getCurrentTime();
        if (Number.isFinite(pos) && pos > 0) lastKnownTimeRef.current = pos;
      } catch {
        // ignore
      }
    } else if (
      videoRef.current &&
      Number.isFinite(videoRef.current.currentTime) &&
      videoRef.current.currentTime > 0
    ) {
      lastKnownTimeRef.current = videoRef.current.currentTime;
    }

    const nextMode: 'landscape' | 'portrait' =
      orientationMode === 'landscape' ? 'portrait' : 'landscape';
    setOrientationMode(nextMode);

    if (nextMode === 'landscape' && !document.fullscreenElement) {
      await el.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    }
    try {
      await (screen.orientation as { lock?: (o: string) => Promise<void> })?.lock?.(nextMode);
    } catch {
      // Some desktop/browser environments restrict orientation.lock outside fullscreen
    }
    setTimeout(restoreTimestampIfReset, 140);
    scheduleHideControls();
  }, [isYouTubeControlled, orientationMode, restoreTimestampIfReset, scheduleHideControls]);

  // Desktop & TV Remote keyboard shortcuts (Space/Enter play-pause, Left/Right 10s, M mute, F fullscreen, Escape/Backspace exit)
  useEffect(() => {
    if (inlineMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        skipBy(-10);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        skipBy(10);
      } else if (e.key === 'm' || e.key === 'M') {
        setIsMuted((prev) => {
          const next = !prev;
          if (isYouTubeControlled) {
            if (next) ytPlayerRef.current?.mute();
            else ytPlayerRef.current?.unMute();
          } else if (videoRef.current) {
            videoRef.current.muted = next;
          }
          return next;
        });
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      } else if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack') {
        e.preventDefault();
        if (activePanel !== 'none') {
          setActivePanel('none');
          scheduleHideControls();
        } else {
          flushProgress();
          onBackRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePanel, flushProgress, inlineMode, isYouTubeControlled, scheduleHideControls, skipBy, toggleFullscreen, togglePlay]);

  // Android / Browser hardware Back button guard so Back returns cleanly to previous screen instead of exiting app.
  // Uses onBackRef & stable flushProgress so re-renders or background catalog updates NEVER re-trigger cleanup!
  const backByPopRef = useRef(false);
  useEffect(() => {
    if (inlineMode || typeof window === 'undefined') return;
    backByPopRef.current = false;
    let pushed = false;
    try {
      window.history.pushState({ dmPlayer: true }, '');
      pushed = true;
    } catch {
      pushed = false;
    }
    const onPopState = () => {
      backByPopRef.current = true;
      flushProgress();
      onBackRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      if (qualityCheckTimerRef.current) {
        clearTimeout(qualityCheckTimerRef.current);
        qualityCheckTimerRef.current = null;
      }
      window.removeEventListener('popstate', onPopState);
      if (pushed && !backByPopRef.current && window.history.state?.dmPlayer) {
        try {
          window.history.back();
        } catch {
          // ignore
        }
      }
    };
  }, [flushProgress, inlineMode]);

  const handleQualityChange = (idx: number) => {
    setQualityNotice(null);
    if (hlsRef.current && videoRef.current) {
      const savedPos = videoRef.current.currentTime;
      const wasPlaying = !videoRef.current.paused;
      try {
        setSelectedQualityIndex(idx);
        hlsRef.current.currentLevel = idx;
        hlsRef.current.nextLevel = idx;
        if (idx === -1) {
          setConfirmedQualityIndex(-1);
          setQualityNotice('Switched to adaptive quality.');
        } else {
          const targetLabel = hlsLevels.find((l) => l.index === idx)?.label || `Level ${idx}`;
          setQualityNotice(`Switching to ${targetLabel}...`);
        }
        if (Number.isFinite(savedPos) && savedPos > 0) {
          videoRef.current.currentTime = savedPos;
        }
        if (wasPlaying) {
          videoRef.current.play().catch(() => {});
        }
      } catch {
        setQualityNotice('Unable to switch stream quality for this source.');
      }
    } else if (idx !== -1) {
      setQualityNotice('This source provides a single native quality.');
    }
    setActivePanel('none');
  };

  const handleYtQualityChange = (code: string) => {
    setQualityNotice(null);
    const player = ytPlayerRef.current;
    if (!player) {
      setActivePanel('none');
      return;
    }
    if (qualityCheckTimerRef.current) {
      clearTimeout(qualityCheckTimerRef.current);
      qualityCheckTimerRef.current = null;
    }
    try {
      const savedPos = player.getCurrentTime?.() || 0;
      setSelectedYtQuality(code);
      if (code === 'default') {
        player.setPlaybackQuality?.('default');
        setConfirmedYtQuality('');
        setActivePanel('none');
        return;
      }
      const available = player.getAvailableQualityLevels?.() || [];
      if (available.length > 0 && !available.includes(code)) {
        setQualityNotice(`${YT_QUALITY_META[code]?.label || code} is unavailable for this video.`);
        setSelectedYtQuality('default');
        setActivePanel('none');
        return;
      }
      player.setPlaybackQuality?.(code);
      if (savedPos > 0 && typeof player.seekTo === 'function') {
        player.seekTo(savedPos, true);
      }
      qualityCheckTimerRef.current = setTimeout(() => {
        try {
          const actual = player.getPlaybackQuality?.() || '';
          setConfirmedYtQuality(actual);
          if (actual && YT_QUALITY_META[actual]) {
            setAutoActiveLabel(YT_QUALITY_META[actual].label);
          }
          if (actual && actual !== code) {
            const reqLbl = YT_QUALITY_META[code]?.label || code;
            const actLbl = YT_QUALITY_META[actual]?.label || actual;
            setQualityNotice(`YouTube player kept ${actLbl} (requested ${reqLbl}).`);
          } else {
            setQualityNotice(null);
          }
        } catch {
          // ignore
        }
      }, 1500);
    } catch {
      setQualityNotice('Unable to change playback quality on this embedded player.');
    }
    setActivePanel('none');
  };

  const handleSpeedChange = (spd: number) => {
    setPlaybackSpeed(spd);
    if (isYouTubeControlled) {
      ytPlayerRef.current?.setPlaybackRate(spd);
    } else if (videoRef.current) {
      videoRef.current.playbackRate = spd;
    }
    setActivePanel('none');
  };

  const handleAudioChange = (id: string) => {
    setSelectedAudioId(id);
    if (hlsRef.current && hlsAudioTracks.length > 0) {
      hlsRef.current.audioTrack = Number(id);
    }
    setActivePanel('none');
  };

  const handleBack = () => {
    flushProgress();
    onBackRef.current();
  };

  const audioOptions =
    hlsAudioTracks.length > 0
      ? hlsAudioTracks.map((a) => ({ id: String(a.id), label: a.name }))
      : target.source?.audioTracks || [];

  const subtitleOptions = target.source?.subtitles || [];
  const progressRatio = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  const qualityButtonLabel = isYouTubeControlled
    ? confirmedYtQuality && YT_QUALITY_META[confirmedYtQuality]
      ? selectedYtQuality === 'default'
        ? `Auto (${YT_QUALITY_META[confirmedYtQuality].label})`
        : confirmedYtQuality === selectedYtQuality
          ? YT_QUALITY_META[confirmedYtQuality].label
          : `${YT_QUALITY_META[confirmedYtQuality].label}`
      : autoActiveLabel
        ? `Auto (${autoActiveLabel})`
        : 'Auto'
    : confirmedQualityIndex === -1
      ? autoActiveLabel
        ? `Auto (${autoActiveLabel})`
        : nativeVideoResolution
          ? `Auto (${nativeVideoResolution})`
          : 'Auto'
      : hlsLevels.find((l) => l.index === confirmedQualityIndex)?.label || 'Auto';

  return (
    <div
      ref={containerRef}
      data-player-viewport="true"
      onMouseMove={scheduleHideControls}
      className={
        inlineMode
          ? 'relative w-full aspect-video rounded-2xl overflow-hidden bg-[#071426] text-[#DCEBFA] flex flex-col select-none border border-[#19BDF2]/30 shadow-[0_0_28px_rgba(25,189,242,0.16)]'
          : 'fixed inset-0 z-50 w-screen h-[100dvh] max-w-none max-h-none bg-[#071426] text-[#DCEBFA] flex flex-col select-none overflow-hidden'
      }
    >
      {/* Top Player Bar (always overlays viewport so video keeps 100% height on mobile & fullscreen) */}
      <header
        className={`absolute top-0 inset-x-0 flex items-center justify-between gap-3 px-3 sm:px-6 pt-safe py-2.5 sm:py-3.5 bg-gradient-to-b from-[#071426]/92 via-[#0A1930]/65 to-transparent z-20 transition-opacity duration-300 ${
          showControls || !isPlaying ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {!inlineMode && (
            <button
              type="button"
              onClick={handleBack}
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full dm-row-btn text-[#DCEBFA] shrink-0 cursor-pointer"
              aria-label={t.actions.back}
            >
              <ArrowLeft className="h-5 w-5 text-[#19BDF2]" />
            </button>
          )}
          <div className="min-w-0">
            <h1 className="font-display font-bold text-sm sm:text-base text-[#DCEBFA] truncate">
              {target.title}
            </h1>
            {target.subtitle && (
              <p className="text-xs text-[#8295AD] truncate">{target.subtitle}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!inlineMode && subtitleOptions.length > 0 && !isYouTubeControlled && (
            <button
              type="button"
              onClick={() => setActivePanel((p) => (p === 'subtitles' ? 'none' : 'subtitles'))}
              className={`min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
                selectedSubtitleId !== 'off'
                  ? 'bg-[#19BDF2]/20 border-[#19BDF2] text-[#19BDF2]'
                  : 'dm-row-btn text-[#DCEBFA]'
              }`}
              aria-label={t.labels.subtitles}
            >
              <Captions className="h-4 w-4" />
            </button>
          )}
          {!inlineMode && <BrandLogo size="sm" showWordmark={false} />}
          <button
            type="button"
            onClick={toggleOrientation}
            className={`min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full border transition-colors cursor-pointer ${
              orientationMode !== 'auto'
                ? 'bg-[#19BDF2]/20 border-[#19BDF2] text-[#19BDF2]'
                : 'dm-row-btn text-[#DCEBFA]'
            }`}
            title={
              orientationMode === 'landscape'
                ? 'Switch to Portrait'
                : 'Rotate Screen (Landscape / Portrait)'
            }
            aria-label="Rotate Screen"
          >
            <Smartphone
              className={`h-4 w-4 transition-transform duration-200 ${
                orientationMode === 'landscape' ? 'rotate-90' : ''
              }`}
            />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full dm-row-btn text-[#DCEBFA] cursor-pointer"
            aria-label="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {/* Main Viewport */}
      <div className="relative w-full h-full flex-1 flex items-center justify-center bg-[#00050E] overflow-hidden">
        {!hasConfiguredSource ? (
          <div className="max-w-md mx-auto p-6 rounded-3xl dm-liquid-glass text-center space-y-3">
            <AlertCircle className="h-10 w-10 text-[#19BDF2] mx-auto" />
            <h2 className="font-display text-lg font-bold text-[#DCEBFA]">
              {target.isLive ? t.labels.streamUnavailable : t.labels.sourceNotConfigured}
            </h2>
            <p className="text-sm text-[#8295AD]">
              {target.isLive
                ? 'This channel does not currently have an active authorized stream URL.'
                : 'An authorized Cloudflare Stream video ID, HLS, or MP4 source must be attached by the Owner before playback.'}
            </p>
            {!inlineMode && (
              <button
                type="button"
                onClick={handleBack}
                className="mt-2 px-6 py-2.5 rounded-full dm-pill-cta font-bold text-sm cursor-pointer"
              >
                {t.actions.back}
              </button>
            )}
          </div>
        ) : resolvingSource ? (
          <div className="flex flex-col items-center gap-3 text-[#8295AD]">
            <Loader2 className="h-9 w-9 animate-spin text-[#19BDF2]" />
            <p className="text-xs font-medium">Connecting to Dastaan M+ stream...</p>
          </div>
        ) : streamError ? (
          <div className="max-w-md mx-auto p-6 rounded-3xl dm-liquid-glass border-red-500/40 text-center space-y-3 z-20">
            <AlertCircle className="h-10 w-10 text-red-400 mx-auto" />
            <h2 className="font-display text-lg font-bold text-[#DCEBFA]">
              {t.labels.streamUnavailable}
            </h2>
            <p className="text-sm text-[#8295AD]">{streamError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setStreamError(null);
                  setRetryCount((c) => c + 1);
                }}
                className="px-5 py-2.5 rounded-full dm-pill-cta font-bold text-xs cursor-pointer"
              >
                Retry Stream
              </button>
              {!inlineMode && nextEpisode && onSelectEpisode && (
                <button
                  type="button"
                  onClick={() => {
                    setStreamError(null);
                    onSelectEpisode(nextEpisode);
                  }}
                  className="px-5 py-2.5 rounded-full dm-row-btn text-white text-xs font-semibold cursor-pointer"
                >
                  {t.actions.nextEpisode}
                </button>
              )}
              {!inlineMode && (
                <button
                  type="button"
                  onClick={handleBack}
                  className="px-5 py-2.5 rounded-full dm-row-btn text-white text-xs cursor-pointer"
                >
                  {t.actions.back}
                </button>
              )}
            </div>
          </div>
        ) : isRawExternalEmbed ? (
          <iframe
            src={resolvedUrl}
            title={target.title}
            className="w-full h-full border-0"
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : (
          <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
            {isYouTubeControlled ? (
              <div
                className="relative w-full h-full flex items-center justify-center"
                onClick={() => {
                  if (activePanel !== 'none') {
                    setActivePanel('none');
                    return;
                  }
                  if (showControls) {
                    if (hideTimerRef.current) {
                      clearTimeout(hideTimerRef.current);
                      hideTimerRef.current = null;
                    }
                    setShowControls(false);
                  } else {
                    scheduleHideControls();
                  }
                }}
              >
                <div
                  ref={ytHostRef}
                  className="w-full h-full pointer-events-none [&>div]:w-full [&>div]:h-full [&_iframe]:w-full [&_iframe]:h-full"
                />
              </div>
            ) : (
              <video
                ref={videoRef}
                className="w-full h-full max-h-full object-contain"
                playsInline
                crossOrigin="anonymous"
                onClick={() => {
                  if (activePanel !== 'none') {
                    setActivePanel('none');
                    return;
                  }
                  if (showControls) {
                    if (hideTimerRef.current) {
                      clearTimeout(hideTimerRef.current);
                      hideTimerRef.current = null;
                    }
                    setShowControls(false);
                  } else {
                    scheduleHideControls();
                  }
                }}
                onPlay={() => {
                  setIsPlaying(true);
                  setIsBuffering(false);
                }}
                onPause={() => {
                  setIsPlaying(false);
                  flushProgress();
                }}
                onWaiting={() => setIsBuffering(true)}
                onStalled={() => {
                  setIsBuffering(true);
                  if (hlsRef.current) {
                    hlsRef.current.startLoad();
                  }
                }}
                onCanPlay={() => {
                  setIsBuffering(false);
                  tryApplyPendingSeek();
                }}
                onPlaying={() => setIsBuffering(false)}
                onDurationChange={() => {
                  if (videoRef.current) {
                    setDuration(videoRef.current.duration || 0);
                    tryApplyPendingSeek();
                  }
                }}
                onSeeked={() => flushProgress()}
                onTimeUpdate={() => {
                  if (videoRef.current) {
                    const tNow = videoRef.current.currentTime;
                    setCurrentTime(tNow);
                    if (tNow > 0) lastKnownTimeRef.current = tNow;
                  }
                }}
                onLoadedMetadata={() => {
                  const video = videoRef.current;
                  if (!video) return;
                  setDuration(video.duration || 0);
                  if (video.videoHeight > 0) {
                    setNativeVideoResolution(`${video.videoHeight}p`);
                  }
                  setIsBuffering(false);
                  tryApplyPendingSeek();
                }}
                onEnded={() => {
                  if (videoRef.current && videoRef.current.duration > 0) {
                    onProgressRef.current(
                      videoRef.current.duration,
                      videoRef.current.duration,
                      true
                    );
                  }
                  if (autoPlayNextRef.current && nextEpisodeRef.current && onSelectEpisodeRef.current) {
                    onSelectEpisodeRef.current(nextEpisodeRef.current);
                  }
                }}
                onError={() => {
                  if (!hlsRef.current) {
                    setIsBuffering(false);
                    setStreamError(streamUnavailableLabelRef.current);
                  }
                }}
              >
                {subtitleOptions.map((sub) => (
                  <track
                    key={sub.id}
                    kind="subtitles"
                    label={sub.label}
                    srcLang={sub.lang}
                    src={sub.src}
                  />
                ))}
              </video>
            )}

            {/* Center Transport Overlay */}
            <div
              className={`pointer-events-none absolute inset-0 flex items-center justify-center gap-7 sm:gap-12 transition-opacity duration-300 z-10 ${
                showControls || !isPlaying || isBuffering ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {!target.isLive && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    skipBy(-10);
                  }}
                  className="pointer-events-auto h-12 w-12 sm:h-14 sm:w-14 rounded-full dm-liquid-glass hover:border-[#19BDF2] flex flex-col items-center justify-center text-[#DCEBFA] transition-colors cursor-pointer shadow-lg"
                  aria-label="Skip backward 10 seconds"
                >
                  <RotateCcw className="h-4 w-4 text-[#19BDF2]" />
                  <span className="text-[10px] font-mono font-bold tabular-nums">10</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                className="pointer-events-auto h-16 w-16 sm:h-20 sm:w-20 rounded-full bg-[#0A1930]/85 border-2 border-[#19BDF2] shadow-[0_0_32px_rgba(25,189,242,0.5)] hover:bg-[#19BDF2] hover:text-[#071426] text-[#DCEBFA] flex items-center justify-center transition-colors backdrop-blur-xl cursor-pointer"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 className="h-8 w-8 animate-spin text-[#19BDF2]" />
                ) : isPlaying ? (
                  <Pause className="h-8 w-8 fill-current" />
                ) : (
                  <Play className="h-8 w-8 fill-current ml-0.5" />
                )}
              </button>

              {!target.isLive && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    skipBy(10);
                  }}
                  className="pointer-events-auto h-12 w-12 sm:h-14 sm:w-14 rounded-full dm-liquid-glass hover:border-[#19BDF2] flex flex-col items-center justify-center text-[#DCEBFA] transition-colors cursor-pointer shadow-lg"
                  aria-label="Skip forward 10 seconds"
                >
                  <RotateCw className="h-4 w-4 text-[#19BDF2]" />
                  <span className="text-[10px] font-mono font-bold tabular-nums">10</span>
                </button>
              )}
            </div>

            {/* Skip Intro Floating CTA */}
            {showSkipIntro && typeof introEnd === 'number' && (
              <div className="absolute bottom-5 right-5 z-20">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    seekToTime(introEnd);
                  }}
                  className="min-h-[42px] px-4 rounded-full bg-[#101F38]/95 hover:bg-[#19BDF2] hover:text-[#071426] border border-[#19BDF2] text-[#DCEBFA] font-bold text-xs inline-flex items-center gap-2 shadow-[0_0_24px_rgba(25,189,242,0.35)] backdrop-blur-md transition-colors cursor-pointer"
                >
                  <span>{t.actions.skipIntro}</span>
                  <SkipForward className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Popover Panels */}
        {activePanel !== 'none' && (
          <div className="absolute bottom-4 right-4 left-4 sm:left-auto sm:w-80 max-h-72 overflow-y-auto rounded-2xl dm-liquid-glass p-4 z-30 shadow-2xl">
            {activePanel === 'quality' && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#8295AD] mb-2">
                  {t.labels.quality}
                </p>
                {qualityNotice && (
                  <p className="text-[11px] text-[#38BDF8] bg-[#19BDF2]/10 border border-[#19BDF2]/30 rounded-lg px-2.5 py-1.5 mb-2">
                    {qualityNotice}
                  </p>
                )}
                {isYouTubeControlled ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleYtQualityChange('default')}
                      className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                        selectedYtQuality === 'default'
                          ? 'dm-pill-cta font-bold'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      Auto (Adaptive Bitrate{autoActiveLabel ? ` · ${autoActiveLabel}` : ''})
                    </button>
                    {ytQualityLevels.map((lvl) => {
                      const isActiveActual = confirmedYtQuality === lvl.code;
                      return (
                        <button
                          key={lvl.code}
                          type="button"
                          onClick={() => handleYtQualityChange(lvl.code)}
                          className={`w-full text-left px-3 py-2 rounded-xl text-sm tabular-nums flex items-center justify-between cursor-pointer ${
                            isActiveActual
                              ? 'dm-pill-cta font-bold'
                              : selectedYtQuality === lvl.code
                                ? 'bg-[#19BDF2]/20 border border-[#19BDF2]/50 text-[#DCEBFA]'
                                : 'text-white hover:bg-white/10'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          {isActiveActual && (
                            <span className="text-[10px] font-semibold opacity-85">Active</span>
                          )}
                        </button>
                      );
                    })}
                    {ytQualityLevels.length === 0 && (
                      <p className="text-xs text-[#C0C7C4] px-1 py-1">
                        YouTube controls quality automatically for this stream.
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleQualityChange(-1)}
                      className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                        confirmedQualityIndex === -1
                          ? 'dm-pill-cta font-bold'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      Auto (Adaptive Bitrate{autoActiveLabel ? ` · ${autoActiveLabel}` : ''})
                    </button>
                    {hlsLevels.map((lvl) => {
                      const isActiveActual = confirmedQualityIndex === lvl.index;
                      return (
                        <button
                          key={lvl.index}
                          type="button"
                          onClick={() => handleQualityChange(lvl.index)}
                          className={`w-full text-left px-3 py-2 rounded-xl text-sm tabular-nums flex items-center justify-between cursor-pointer ${
                            isActiveActual
                              ? 'dm-pill-cta font-bold'
                              : selectedQualityIndex === lvl.index
                                ? 'bg-[#19BDF2]/20 border border-[#19BDF2]/50 text-[#DCEBFA]'
                                : 'text-white hover:bg-white/10'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          {isActiveActual && (
                            <span className="text-[10px] font-semibold opacity-85">Active</span>
                          )}
                        </button>
                      );
                    })}
                    {hlsLevels.length === 0 && (
                      <p className="text-xs text-[#C0C7C4] px-1 py-1">
                        Source provides single native stream quality.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {activePanel === 'speed' && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#C0C7C4] mb-2">
                  {t.labels.speed}
                </p>
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => handleSpeedChange(spd)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-sm tabular-nums cursor-pointer ${
                      playbackSpeed === spd
                        ? 'dm-pill-cta font-bold'
                        : 'text-white hover:bg-white/10'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            )}

            {activePanel === 'subtitles' && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#C0C7C4] mb-2">
                  {t.labels.subtitles}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedSubtitleId('off');
                    setActivePanel('none');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                    selectedSubtitleId === 'off'
                      ? 'dm-pill-cta font-bold'
                      : 'text-white hover:bg-white/10'
                  }`}
                >
                  Off
                </button>
                {subtitleOptions.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSelectedSubtitleId(sub.id);
                      setActivePanel('none');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                      selectedSubtitleId === sub.id
                        ? 'dm-pill-cta font-bold'
                        : 'text-white hover:bg-white/10'
                    }`}
                  >
                    {sub.label}
                  </button>
                ))}
                {subtitleOptions.length === 0 && (
                  <p className="text-xs text-[#C0C7C4] px-1 py-1">
                    No WebVTT subtitle tracks attached.
                  </p>
                )}
              </div>
            )}

            {activePanel === 'audio' && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#C0C7C4] mb-2">
                  {t.labels.audio}
                </p>
                {audioOptions.length > 0 ? (
                  audioOptions.map((aud) => (
                    <button
                      key={aud.id}
                      type="button"
                      onClick={() => handleAudioChange(aud.id)}
                      className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                        selectedAudioId === aud.id
                          ? 'dm-pill-cta font-bold'
                          : 'text-white hover:bg-white/10'
                      }`}
                    >
                      {aud.label}
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-[#C0C7C4] px-1 py-1">
                    Default source audio track active.
                  </p>
                )}
              </div>
            )}

            {activePanel === 'episodes' && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#C0C7C4] mb-2">
                  {t.actions.episodes}
                </p>
                {episodes.map((ep) => (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => {
                      flushProgress();
                      onSelectEpisode?.(ep);
                      setActivePanel('none');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-sm cursor-pointer ${
                      ep.id === target.episodeId
                        ? 'dm-pill-cta font-bold'
                        : 'text-white hover:bg-white/10'
                    }`}
                  >
                    S{ep.seasonNumber} · E{ep.episodeNumber} —{' '}
                    {ep.titleConfirmed ? ep.title : t.labels.comingSoonTitle}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls Deck */}
      {hasConfiguredSource && !resolvingSource && !isRawExternalEmbed && !streamError && (
        <footer
          className={`absolute bottom-0 inset-x-0 bg-gradient-to-t from-[#071426]/95 via-[#0A1930]/78 to-transparent px-3 sm:px-6 pt-5 pb-2.5 sm:pt-7 sm:pb-5 pb-safe space-y-2 sm:space-y-3 z-20 transition-opacity duration-300 ${
            showControls || !isPlaying || activePanel !== 'none' ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Seek Bar with Electric Cyan Glow Track & Scrubber Thumb */}
          {!target.isLive ? (
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono font-semibold tabular-nums text-[#DCEBFA] w-12 sm:w-14 text-right">
                {formatClock(currentTime)}
              </span>
              <div className="relative flex-1 flex items-center h-6">
                <div className="w-full h-1.5 bg-white/20 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#19BDF2] to-[#3978FF] rounded-full shadow-[0_0_12px_rgba(25,189,242,0.85)]"
                    style={{ width: `${progressRatio}%` }}
                  />
                </div>
                <div
                  className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-3.5 w-3.5 rounded-full bg-[#DCEBFA] border-2 border-[#19BDF2] shadow-[0_0_12px_rgba(25,189,242,0.9)]"
                  style={{ left: `${progressRatio}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={duration || 100}
                  value={Math.min(currentTime, duration || 100)}
                  onChange={(e) => seekToTime(Number(e.target.value))}
                  onMouseUp={() => flushProgress()}
                  onTouchEnd={() => flushProgress()}
                  aria-label="Seek timeline"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
              <span className="text-xs font-mono font-semibold tabular-nums text-[#8295AD] w-12 sm:w-14">
                {formatClock(duration)}
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs font-bold text-[#19BDF2]">
              <span>LIVE STREAM</span>
            </div>
          )}

          {/* Sleek Dark Silver Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-0.5">
              {/* Volume */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const nextMuted = !isMuted;
                    setIsMuted(nextMuted);
                    if (isYouTubeControlled) {
                      if (nextMuted) ytPlayerRef.current?.mute();
                      else ytPlayerRef.current?.unMute();
                    } else if (videoRef.current) {
                      videoRef.current.muted = nextMuted;
                    }
                    scheduleHideControls();
                  }}
                  className="min-h-[36px] min-w-[36px] sm:min-h-[40px] sm:min-w-[40px] inline-flex items-center justify-center rounded-full dm-row-btn text-white cursor-pointer"
                  aria-label="Mute or unmute"
                >
                  {isMuted || volume === 0 ? (
                    <VolumeX className="h-4 w-4 text-[#C0C7C4]" />
                  ) : (
                    <Volume2 className="h-4 w-4 text-[#19BDF2]" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setVolume(v);
                    setIsMuted(v === 0);
                    if (isYouTubeControlled) {
                      ytPlayerRef.current?.setVolume(Math.round(v * 100));
                      if (v === 0) ytPlayerRef.current?.mute();
                      else ytPlayerRef.current?.unMute();
                    } else if (videoRef.current) {
                      videoRef.current.volume = v;
                      videoRef.current.muted = v === 0;
                    }
                  }}
                  aria-label="Volume"
                  className="hidden sm:block w-20 accent-[#3978FF] h-1 bg-white/20 rounded-full cursor-pointer"
                />
              </div>

              {!inlineMode && episodes.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setActivePanel((p) => (p === 'episodes' ? 'none' : 'episodes'))
                  }
                  className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 rounded-full dm-row-btn text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <ListVideo className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>{t.actions.episodes}</span>
                </button>
              )}

              {!isYouTubeControlled && (
                <button
                  type="button"
                  onClick={() => setActivePanel((p) => (p === 'audio' ? 'none' : 'audio'))}
                  className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 rounded-full dm-row-btn text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Languages className="h-3.5 w-3.5 text-[#C0C7C4]" />
                  <span>{t.labels.audio}</span>
                </button>
              )}

              {!isYouTubeControlled && (
                <button
                  type="button"
                  onClick={() =>
                    setActivePanel((p) => (p === 'subtitles' ? 'none' : 'subtitles'))
                  }
                  className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 rounded-full dm-row-btn text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Captions className="h-3.5 w-3.5 text-[#C0C7C4]" />
                  <span>{t.labels.subtitles}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  setActivePanel((p) => (p === 'quality' ? 'none' : 'quality'))
                }
                className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 rounded-full dm-row-btn text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-[#C0C7C4]" />
                <span>{qualityButtonLabel}</span>
              </button>

              <button
                type="button"
                onClick={() => setActivePanel((p) => (p === 'speed' ? 'none' : 'speed'))}
                className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-3.5 rounded-full dm-row-btn text-xs font-mono font-semibold tabular-nums text-white whitespace-nowrap cursor-pointer"
              >
                {playbackSpeed}x
              </button>
            </div>

            {!inlineMode && prevEpisode && onSelectEpisode && (
              <button
                type="button"
                onClick={() => {
                  flushProgress();
                  onSelectEpisode(prevEpisode);
                }}
                className="min-h-[36px] sm:min-h-[40px] px-3 sm:px-4 rounded-full dm-row-btn text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <SkipBack className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="hidden sm:inline">{t.actions.previousEpisode}</span>
              </button>
            )}
          </div>

          {/* Full-width Neon-Green Next Episode CTA */}
          {!inlineMode && nextEpisode && onSelectEpisode && (
            <button
              type="button"
              onClick={() => {
                flushProgress();
                onSelectEpisode(nextEpisode);
              }}
              className="w-full min-h-[40px] sm:min-h-[46px] px-5 rounded-full dm-pill-cta font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>{t.actions.nextEpisode}</span>
              <ChevronRight className="h-4 w-4" />
            </button>
          )}
        </footer>
      )}
    </div>
  );
};
