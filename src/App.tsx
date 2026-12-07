import { useCallback, useEffect, useRef, useState } from 'react';
import { AmbientLayer } from './components/AmbientLayer';
import { DirectionalViewStage } from './components/DirectionalViewStage';
import { DownloadsView } from './components/DownloadsView';
import { GrabView } from './components/GrabView';
import { LogModal } from './components/LogModal';
import { MuxView } from './components/MuxView';
import { PixelView } from './components/PixelView';
import { QueueBar } from './components/QueueBar';
import { SaveDialogModal } from './components/SaveDialogModal';
import { SettingsView } from './components/SettingsView';
import { SIDEBAR_VIEW_ORDER, Sidebar } from './components/Sidebar';
import { SplashScreen } from './components/SplashScreen';
import { TitleBar } from './components/TitleBar';
import { ToastContainer } from './components/ToastContainer';
import { APP_ICON } from './config/brand';
import {
  backendBridge,
  triggerBrowserDownload,
} from './services/backendBridge';
import { queueStore, useQueueSummary } from './services/queueStore';
import type {
  AmbientState,
  AppSettings,
  ConcreteHardware,
  DownloadItem,
  EngineInfo,
  GrabContainer,
  GrabMetadata,
  GrabResolution,
  JobLogEntry,
  LogSeverity,
  MuxConfig,
  MuxFile,
  PendingSavePrompt,
  PixelConfig,
  PixelFile,
  QueueJob,
  ToastMessage,
  ViewId,
} from './types/grabbit';
import { compressThumbnailDataUrl } from './utils/mediaInspector';
import {
  clampConcurrentJobs,
  clampDownloadsHistory,
  computePresetDimensions,
  DEFAULT_GRAB_FOLDER,
  DEFAULT_MUX_FOLDER,
  DEFAULT_PIXEL_FOLDER,
  estimateMuxBytes,
  estimatePixelBytes,
  formatBytes,
  getEncoderString,
  isCpuOnlyCodec,
  isLosslessAudioFormat,
  isLosslessImageFormat,
  joinPlatformPath,
  muxResolutionToScaleHeight,
  resolveConcreteHardware,
  resolvePixelOutputFormat,
  sanitizeFilename,
  supportsCombineOutputFormat,
} from './utils/mediaLogic';

const VIEW_HEADER_META: Record<ViewId, { title: string; subtitle: string }> = {
  grab: {
    title: 'Grab',
    subtitle: 'Capture video or audio from 1,800+ supported sites, or drop any local video to inspect and export.',
  },
  mux: {
    title: 'Mux',
    subtitle: 'Remux, compress, or extract audio & video tracks with FFmpeg encoders.',
  },
  pixel: {
    title: 'Pixel',
    subtitle: 'Convert, resize, and optimize single or batch images across 15 ImageMagick formats.',
  },
  downloads: {
    title: 'Downloads',
    subtitle: 'Everything grabbed, muxed, and exported in one organized library.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Customize themes, state-reactive ambient lighting, export folders, and tool defaults.',
  },
};

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'black',
  ambientEnabled: true,
  autoSave: true,
  grabFolder: DEFAULT_GRAB_FOLDER,
  muxFolder: DEFAULT_MUX_FOLDER,
  pixelFolder: DEFAULT_PIXEL_FOLDER,
  defaultResolution: '2160p',
  defaultContainer: 'MP4',
  defaultVideoContainer: 'MP4',
  defaultVideoCodec: 'hevc',
  defaultAudioFormat: 'M4A',
  defaultHardware: 'auto',
  defaultImageQuality: 85,
  defaultStripMetadata: true,
  maxConcurrentJobs: 2,
  cookieSource: 'chrome',
};

const INITIAL_ENGINES: EngineInfo[] = [
  {
    id: 'yt-dlp',
    name: 'yt-dlp',
    version: 'Detecting…',
    latestVersion: '',
    channel: 'stable',
    ready: false,
    updateState: 'idle',
    hasUpdate: false,
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg',
    version: 'Detecting…',
    latestVersion: '',
    channel: 'stable',
    ready: false,
    updateState: 'idle',
    hasUpdate: false,
  },
  {
    id: 'imagemagick',
    name: 'ImageMagick',
    version: 'Detecting…',
    latestVersion: '',
    channel: 'stable',
    ready: false,
    updateState: 'idle',
    hasUpdate: false,
  },
];

function nowTimeStr(): string {
  return new Date().toTimeString().slice(0, 8);
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (typeof err === 'string' && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message ?? '').trim();
    if (msg) return msg;
  }
  return fallback;
}

function makeLog(severity: LogSeverity, text: string): JobLogEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: nowTimeStr(),
    severity,
    text,
  };
}

function revokeUrlIfBlob(url?: string | null): void {
  if (url && url.startsWith('blob:')) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

function revokeJobObjectUrls(job: QueueJob): void {
  revokeUrlIfBlob(job.downloadBlobUrl);
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function loadPersistedSettings(): AppSettings {
  try {
    const raw = localStorage.getItem('grabbit_settings_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings> & {
        shrinkFolder?: string;
        convertFolder?: string;
      };
      const quality =
        typeof parsed.defaultImageQuality === 'number' && Number.isFinite(parsed.defaultImageQuality)
          ? Math.min(100, Math.max(10, Math.round(parsed.defaultImageQuality)))
          : DEFAULT_SETTINGS.defaultImageQuality;
      const next: AppSettings = {
        theme: parsed.theme ?? DEFAULT_SETTINGS.theme,
        ambientEnabled: parsed.ambientEnabled ?? DEFAULT_SETTINGS.ambientEnabled,
        autoSave: parsed.autoSave ?? DEFAULT_SETTINGS.autoSave,
        grabFolder:
          typeof parsed.grabFolder === 'string' && parsed.grabFolder.trim()
            ? parsed.grabFolder
            : DEFAULT_GRAB_FOLDER,
        muxFolder:
          typeof parsed.muxFolder === 'string' && parsed.muxFolder.trim()
            ? parsed.muxFolder
            : typeof parsed.shrinkFolder === 'string' && parsed.shrinkFolder.trim()
            ? parsed.shrinkFolder
            : DEFAULT_MUX_FOLDER,
        pixelFolder:
          typeof parsed.pixelFolder === 'string' && parsed.pixelFolder.trim()
            ? parsed.pixelFolder
            : typeof parsed.convertFolder === 'string' && parsed.convertFolder.trim()
            ? parsed.convertFolder
            : DEFAULT_PIXEL_FOLDER,
        defaultResolution: parsed.defaultResolution ?? DEFAULT_SETTINGS.defaultResolution,
        defaultContainer: parsed.defaultContainer ?? DEFAULT_SETTINGS.defaultContainer,
        defaultVideoContainer:
          parsed.defaultVideoContainer ?? DEFAULT_SETTINGS.defaultVideoContainer,
        defaultVideoCodec: parsed.defaultVideoCodec ?? DEFAULT_SETTINGS.defaultVideoCodec,
        defaultAudioFormat: parsed.defaultAudioFormat ?? DEFAULT_SETTINGS.defaultAudioFormat,
        defaultHardware: parsed.defaultHardware ?? DEFAULT_SETTINGS.defaultHardware,
        defaultImageQuality: quality,
        defaultStripMetadata:
          typeof parsed.defaultStripMetadata === 'boolean'
            ? parsed.defaultStripMetadata
            : DEFAULT_SETTINGS.defaultStripMetadata,
        maxConcurrentJobs: clampConcurrentJobs(parsed.maxConcurrentJobs),
        cookieSource: parsed.cookieSource ?? DEFAULT_SETTINGS.cookieSource,
      };
      return next;
    }
  } catch {
    // ignore
  }
  return DEFAULT_SETTINGS;
}

function loadPersistedDownloads(): DownloadItem[] {
  try {
    const raw = localStorage.getItem('grabbit_downloads_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return clampDownloadsHistory(parsed as DownloadItem[]);
      }
    }
  } catch {
    // ignore
  }
  return [];
}

export default function App() {
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('autostart') !== '1';
    } catch {
      return true;
    }
  });
  const [appReady, setAppReady] = useState(false);
  const [activeView, setActiveView] = useState<ViewId>('grab');
  const [navDirection, setNavDirection] = useState<-1 | 0 | 1>(0);
  const mainRef = useRef<HTMLElement>(null);
  const handleSelectView = useCallback((nextView: ViewId) => {
    setIsAnalyzingGrab(false);
    setIsInspectingMux(false);
    setIsInspectingPixel(false);
    if (mainRef.current) mainRef.current.scrollTop = 0;
    setActiveView((prev) => {
      if (prev === nextView) return prev;
      const prevIdx = SIDEBAR_VIEW_ORDER.indexOf(prev);
      const nextIdx = SIDEBAR_VIEW_ORDER.indexOf(nextView);
      setNavDirection(nextIdx > prevIdx ? 1 : -1);
      return nextView;
    });
  }, []);

  const [settings, setSettings] = useState<AppSettings>(loadPersistedSettings);
  const [useCookiesForGrab, setUseCookiesForGrab] = useState<boolean>(false);
  const [downloads, setDownloads] = useState<DownloadItem[]>(loadPersistedDownloads);
  const [engines, setEngines] = useState<EngineInfo[]>(INITIAL_ENGINES);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [pendingSave, setPendingSave] = useState<PendingSavePrompt | null>(null);

  // Isolated queue summary: only updates when job counts/statuses change, NEVER on 340ms progress ticks
  const queueSummary = useQueueSummary();

  // State-reactive Ambient Lighting & Inspection Tracking across all tabs
  const [isAnalyzingGrab, setIsAnalyzingGrab] = useState(false);
  const [isInspectingMux, setIsInspectingMux] = useState(false);
  const [isInspectingPixel, setIsInspectingPixel] = useState(false);
  const [isWindowDragging, setIsWindowDragging] = useState(false);
  const [dragPoint, setDragPoint] = useState<{ x: number; y: number } | null>(null);
  const [completionPulse, setCompletionPulse] = useState(false);
  const [deletePulse, setDeletePulse] = useState(false);

  const dragCounterRef = useRef(0);
  const completionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const mountedRef = useRef(true);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const enginesRef = useRef(engines);
  enginesRef.current = engines;

  const hwCapsRef = useRef<Record<ConcreteHardware, boolean>>({
    nvenc: backendBridge.isTauri(),
    qsv: backendBridge.isTauri(),
    amf: backendBridge.isTauri(),
    cpu: true,
  });

  // Serialized FIFO lock so concurrent batch job completions never overwrite each other's SaveDialogModal
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const activeSaveCancelRef = useRef<{ jobId: string; cancel: () => void } | null>(null);
  const completedTriggersRef = useRef<Set<string>>(new Set());
  const finishedJobIdsRef = useRef<Set<string>>(new Set());
  const startingJobIdsRef = useRef<Set<string>>(new Set());
  const preparingJobIdsRef = useRef<Set<string>>(new Set());

  const scheduleTimer = useCallback((fn: () => void, ms: number) => {
    const t = setTimeout(() => {
      activeTimersRef.current.delete(t);
      if (mountedRef.current) fn();
    }, ms);
    activeTimersRef.current.add(t);
    return t;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timers = activeTimersRef.current;
    const startedIds = startingJobIdsRef.current;
    const preparingIds = preparingJobIdsRef.current;
    return () => {
      mountedRef.current = false;
      if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      timers.forEach(clearTimeout);
      timers.clear();
      completedTriggersRef.current.clear();
      startedIds.clear();
      preparingIds.clear();
      queueStore.getJobs().forEach(revokeJobObjectUrls);
    };
  }, []);

  const triggerCompletionPulse = useCallback(() => {
    if (completionTimerRef.current) clearTimeout(completionTimerRef.current);
    setCompletionPulse(true);
    completionTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setCompletionPulse(false);
    }, 1200);
  }, []);

  const triggerDeleteWave = useCallback(() => {
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    setDeletePulse(true);
    deleteTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setDeletePulse(false);
    }, 1100);
  }, []);

  const notify = useCallback(
    (title: string, detail?: string, tone: ToastMessage['tone'] = 'accent') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts([{ id, title, detail, tone }]);
      scheduleTimer(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 2800);
    },
    [scheduleTimer]
  );

  // Startup initialization gate (fonts + hardware caps + binary check)
  useEffect(() => {
    let cancelled = false;
    const fontsReady =
      typeof document !== 'undefined' && document.fonts?.ready
        ? document.fonts.ready.catch(() => undefined)
        : Promise.resolve();

    const hwCheck = backendBridge
      .getHardwareCapabilities()
      .then((caps) => {
        if (!cancelled) hwCapsRef.current = caps;
      })
      .catch(() => undefined);

    const binariesCheck = backendBridge.isTauri()
      ? backendBridge.checkBinaries().then((status) => {
          if (cancelled || !status) return;
          setEngines((prev) =>
            prev.map((eng) => {
              if (eng.id === 'yt-dlp') {
                const ver = status.versions?.['yt-dlp'] || (status['yt-dlp'] ? 'Installed' : 'Missing');
                return { ...eng, ready: status['yt-dlp'], version: ver, latestVersion: ver };
              }
              if (eng.id === 'ffmpeg') {
                const ver = status.versions?.ffmpeg || (status.ffmpeg ? 'Installed' : 'Missing');
                return { ...eng, ready: status.ffmpeg, version: ver, latestVersion: ver };
              }
              const ver = status.versions?.magick || (status.magick ? 'Installed' : 'Missing');
              return { ...eng, ready: status.magick, version: ver, latestVersion: ver };
            })
          );
        })
      : Promise.resolve();

    void Promise.all([fontsReady, hwCheck, binariesCheck]).finally(() => {
      if (!cancelled) setAppReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    try {
      localStorage.setItem('grabbit_settings_v1', JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  useEffect(() => {
    void backendBridge.syncDownloadsHistory(downloads);
  }, [downloads]);

  // Window-wide file drag tracking for reactive dropzones & cyan ambient glow
  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types || []).includes('Files');

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounterRef.current += 1;
      setIsWindowDragging(true);
      setDragPoint({
        x: Math.min(1, Math.max(0, e.clientX / Math.max(1, window.innerWidth))),
        y: Math.min(1, Math.max(0, e.clientY / Math.max(1, window.innerHeight))),
      });
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setIsWindowDragging(true);
      setDragPoint({
        x: Math.min(1, Math.max(0, e.clientX / Math.max(1, window.innerWidth))),
        y: Math.min(1, Math.max(0, e.clientY / Math.max(1, window.innerHeight))),
      });
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
      if (dragCounterRef.current === 0) {
        setIsWindowDragging(false);
        setDragPoint(null);
      }
    };

    const onDrop = () => {
      dragCounterRef.current = 0;
      setIsWindowDragging(false);
      setDragPoint(null);
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Escape key closes open dialogs without intercepting number keys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingSave) {
          pendingSave.onCancel();
          return;
        }
        if (selectedJobId) {
          setSelectedJobId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingSave, selectedJobId]);

  const enqueueSavePrompt = useCallback(
    (jobSnapshot: QueueJob, toolFolder: string): Promise<string> => {
      const prev = saveChainRef.current;
      let releaseLock!: () => void;
      saveChainRef.current = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });

      return prev.then(
        () =>
          new Promise<string>((resolve) => {
            const live = queueStore.getJobs().find((j) => j.id === jobSnapshot.id);
            if (!mountedRef.current || !live || live.status === 'cancelled') {
              releaseLock();
              resolve(jobSnapshot.outputPath);
              return;
            }

            const finish = (chosenPath: string) => {
              if (activeSaveCancelRef.current?.jobId === jobSnapshot.id) {
                activeSaveCancelRef.current = null;
              }
              setPendingSave((cur) => (cur?.jobId === jobSnapshot.id ? null : cur));
              releaseLock();
              resolve(chosenPath);
            };

            const cancelHandler = () => finish(jobSnapshot.outputPath);
            activeSaveCancelRef.current = { jobId: jobSnapshot.id, cancel: cancelHandler };

            setPendingSave({
              jobId: jobSnapshot.id,
              suggestedFilename: jobSnapshot.outputFilename,
              defaultFolder: toolFolder,
              format: jobSnapshot.outputFormat,
              previewDataUrl: jobSnapshot.previewDataUrl,
              downloadBlobUrl: jobSnapshot.downloadBlobUrl,
              onConfirm: finish,
              onCancel: cancelHandler,
            });
          })
      );
    },
    []
  );

  const finalizeCompletedJob = useCallback(
    async (jobSnapshot: QueueJob, resolvedPath?: string, exactDurationSeconds?: number) => {
      finishedJobIdsRef.current.add(jobSnapshot.id);
      const initialLive = queueStore.getJobs().find((j) => j.id === jobSnapshot.id);
      if (!initialLive || initialLive.status === 'cancelled') return;

      const finalDurationSeconds =
        typeof exactDurationSeconds === 'number' && exactDurationSeconds > 0
          ? exactDurationSeconds
          : initialLive.durationSeconds;

      const currentSettings = settingsRef.current;
      let finalPath = resolvedPath || initialLive.outputPath;
      const toolFolder =
        initialLive.type === 'download'
          ? currentSettings.grabFolder
          : initialLive.type === 'compress'
          ? currentSettings.muxFolder
          : currentSettings.pixelFolder;

      if (!resolvedPath && !currentSettings.autoSave) {
        if (backendBridge.isTauri() && window.__TAURI__?.dialog?.save) {
          const nativePicked = await window.__TAURI__.dialog.save({
            defaultPath: joinPlatformPath(toolFolder, initialLive.outputFilename),
            filters: [
              {
                name: initialLive.outputFormat,
                extensions: [initialLive.outputFormat.toLowerCase()],
              },
            ],
          });
          if (nativePicked) {
            finalPath = nativePicked;
          }
        } else {
          finalPath = await enqueueSavePrompt(initialLive, toolFolder);
        }
      } else if (!backendBridge.isTauri() && currentSettings.autoSave) {
        const payload = initialLive.downloadBlobUrl || initialLive.previewDataUrl;
        if (payload) {
          triggerBrowserDownload(payload, initialLive.outputFilename);
        }
      }

      if (!mountedRef.current) return;
      const postSaveLive = queueStore.getJobs().find((j) => j.id === jobSnapshot.id);
      if (!postSaveLive || postSaveLive.status === 'cancelled') return;

      const rawThumb = postSaveLive.previewDataUrl || postSaveLive.thumbnailUrl;
      const compressedThumb = rawThumb
        ? await compressThumbnailDataUrl(rawThumb, 320, 0.75)
        : null;
      if (!mountedRef.current) return;
      const finalLive = queueStore.getJobs().find((j) => j.id === jobSnapshot.id);
      if (!finalLive || finalLive.status === 'cancelled') return;

      const completionLabel =
        finalLive.type === 'download'
          ? 'Download complete'
          : finalLive.type === 'compress'
          ? 'Mux complete'
          : 'Pixel export complete';

      const persistDataUrl =
        finalLive.previewDataUrl && finalLive.previewDataUrl.length < 48_000
          ? finalLive.previewDataUrl
          : compressedThumb && compressedThumb.startsWith('data:image/')
          ? compressedThumb
          : undefined;

      const newRecord: DownloadItem = {
        id: `dl-${finalLive.id}`,
        kind: finalLive.mediaKind,
        origin: finalLive.sourceOrigin,
        filename: finalPath.split(/[\\/]/).pop() || finalLive.outputFilename,
        format: finalLive.outputFormat,
        sizeBytes: finalLive.estimatedBytes,
        durationSeconds: finalDurationSeconds,
        resolutionLabel: finalLive.resolutionLabel,
        path: finalPath,
        thumbnailUrl: compressedThumb,
        downloadDataUrl: persistDataUrl,
        createdAt: Date.now(),
      };

      // Atomically finalize the Queue item and add the record to Downloads
      queueStore.setJobs((prev) =>
        prev.map((j) =>
          j.id === jobSnapshot.id
            ? {
                ...j,
                status: 'completed',
                stageLabel: 'Saved',
                progress: 100,
                speed: 'Done',
                etaSeconds: 0,
                outputPath: finalPath,
                completedAt: j.completedAt || Date.now(),
                justCompleted: true,
                logs: j.logs.some((l) => l.text === `Saved output to ${finalPath}`)
                  ? j.logs
                  : [...j.logs, makeLog('success', `Saved output to ${finalPath}`)],
              }
            : j
        )
      );
      setDownloads((prev) =>
        clampDownloadsHistory([newRecord, ...prev.filter((d) => d.id !== newRecord.id)])
      );

      triggerCompletionPulse();

      scheduleTimer(() => {
        queueStore.setJobs((prev) =>
          prev.map((j) => (j.id === jobSnapshot.id ? { ...j, justCompleted: false } : j))
        );
      }, 1100);

      notify(completionLabel, finalPath, 'success');
    },
    [enqueueSavePrompt, notify, scheduleTimer, triggerCompletionPulse]
  );

  // Listen to native backend progress/completion events with safe disposal guard
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    void backendBridge
      .listenJobEvents(
        (payload) => {
          if (finishedJobIdsRef.current.has(payload.id)) return;
          queueStore.setJobs((prev) =>
            prev.map((j) => {
              if (j.id !== payload.id) return j;
              if (
                finishedJobIdsRef.current.has(j.id) ||
                j.status === 'cancelled' ||
                j.status === 'completed' ||
                j.status === 'error'
              ) {
                return j;
              }
              const severity: LogSeverity =
                payload.kind === 'command'
                  ? 'command'
                  : payload.kind === 'stderr'
                  ? 'warn'
                  : 'info';
              return {
                ...j,
                progress: typeof payload.percent === 'number' ? payload.percent : j.progress,
                speed: payload.speed || j.speed,
                stageLabel: payload.stageLabel || j.stageLabel,
                etaSeconds:
                  typeof payload.etaSeconds === 'number' ? payload.etaSeconds : j.etaSeconds,
                logs: [...j.logs.slice(-180), makeLog(severity, payload.line)],
              };
            })
          );
        },
        (payload) => {
          finishedJobIdsRef.current.add(payload.id);
          queueStore.setJobs((prev) => {
            const target = prev.find((j) => j.id === payload.id);
            if (!target || target.status === 'cancelled') return prev;
            if (payload.success) {
              const resolvedOut = payload.output_path || target.outputPath;
              void finalizeCompletedJob(target, resolvedOut, payload.durationSeconds);
              return prev.map((j) =>
                j.id === payload.id
                  ? {
                      ...j,
                      status: 'completed',
                      stageLabel: 'Saved',
                      progress: 100,
                      speed: 'Done',
                      etaSeconds: 0,
                      outputPath: resolvedOut,
                      durationSeconds:
                        typeof payload.durationSeconds === 'number' && payload.durationSeconds > 0
                          ? payload.durationSeconds
                          : j.durationSeconds,
                      completedAt: Date.now(),
                    }
                  : j
              );
            }
            const errMsg = payload.error || 'Process exited with non-zero code';
            notify('Job failed', errMsg, 'danger');
            return prev.map((j) =>
              j.id === payload.id
                ? {
                    ...j,
                    status: 'error',
                    speed: 'Failed',
                    etaSeconds: 0,
                    errorReason: errMsg,
                    logs: [...j.logs, makeLog('error', errMsg)],
                  }
                : j
            );
          });
        }
      )
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          cleanup = fn;
        }
      });

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [finalizeCompletedJob, notify]);

  // Start/stop 340ms simulation interval ONLY while running jobs exist in browser mode
  useEffect(() => {
    if (backendBridge.isTauri() || !queueSummary.hasRunning) return;

    const timer = setInterval(() => {
      const current = queueStore.getJobs();
      const hasActiveSim = current.some(
        (j) => j.status === 'running' && !finishedJobIdsRef.current.has(j.id)
      );
      if (!hasActiveSim) {
        clearInterval(timer);
        return;
      }

      queueStore.setJobs((prev) =>
        prev.map((job) => {
          if (job.status !== 'running' || finishedJobIdsRef.current.has(job.id)) return job;

          const step =
            job.type === 'convert' || job.mediaKind === 'image'
              ? 24
              : job.type === 'compress'
              ? 16
              : 14;
          const isStillPreparing = preparingJobIdsRef.current.has(job.id);
          const nextProgress = Math.min(isStillPreparing ? 95 : 100, job.progress + step);
          const remaining = Math.max(0, Math.ceil(((100 - nextProgress) / step) * 0.35));

          const nextStage =
            nextProgress >= 100
              ? 'Saved'
              : job.type === 'download'
              ? nextProgress >= 65
                ? 'Merging'
                : 'Downloading'
              : job.type === 'compress'
              ? job.mediaKind === 'audio'
                ? 'Extracting'
                : nextProgress >= 25
                ? 'Muxing'
                : 'Analyzing'
              : 'Processing';

          let nextLog: JobLogEntry | null = null;
          if (nextProgress >= 25 && job.progress < 25) {
            nextLog = makeLog(
              'info',
              job.type === 'download'
                ? `[download] 25.0% of ~${formatBytes(job.estimatedBytes)} at 14.2 MiB/s`
                : job.mediaKind === 'image'
                ? `magick: optimizing ${job.outputFormat} quantization & color profile`
                : job.type === 'compress'
                ? `ffmpeg: stream packetizing (${job.outputFormat})`
                : `magick: resampling canvas and encoding ${job.outputFormat}`
            );
          } else if (nextProgress >= 65 && job.progress < 65) {
            nextLog = makeLog(
              'info',
              job.type === 'download'
                ? `[Merger] Merging video + audio streams into ${job.outputFormat}`
                : job.mediaKind === 'image'
                ? `magick: writing encoded bytes to ${job.outputFilename}`
                : `ffmpeg: writing container moov atom & finalizing ${job.outputFilename}`
            );
          }

          if (nextProgress >= 100) {
            if (!completedTriggersRef.current.has(job.id)) {
              completedTriggersRef.current.add(job.id);
              const snapshot: QueueJob = {
                ...job,
                progress: 100,
                stageLabel: 'Saved',
                etaSeconds: 0,
              };
              scheduleTimer(() => void finalizeCompletedJob(snapshot), 40);
            }
            return {
              ...job,
              progress: 100,
              stageLabel: 'Saved',
              etaSeconds: 0,
              speed: 'Done',
              logs: nextLog ? [...job.logs, nextLog] : job.logs,
            };
          }

          return {
            ...job,
            progress: nextProgress,
            stageLabel: nextStage,
            etaSeconds: remaining,
            logs: nextLog ? [...job.logs, nextLog] : job.logs,
          };
        })
      );
    }, 340);

    return () => clearInterval(timer);
  }, [finalizeCompletedJob, queueSummary.hasRunning, scheduleTimer]);

  const prepareJobExecution = useCallback(
    async (job: QueueJob) => {
      if (startingJobIdsRef.current.has(job.id)) return;
      startingJobIdsRef.current.add(job.id);

      const currentSettings = settingsRef.current;
      const payload = job.payload;
      if (!payload) return;

      preparingJobIdsRef.current.add(job.id);
      try {
        if (payload.kind === 'grab' && payload.grabParams) {
          const { metadata, resolution, container, useCookies } = payload.grabParams;
          const cookieParam =
            useCookies && currentSettings.cookieSource !== 'none'
              ? currentSettings.cookieSource
              : 'none';
          const formatFlag =
            resolution === 'audio'
              ? 'bestaudio/best'
              : `bv*[height<=${resolution.replace('p', '')}]+ba/b[height<=${resolution.replace('p', '')}]/bv*+ba/b`;

          try {
            const prep = await backendBridge.startGrabDownload({
              id: job.id,
              url: metadata.url,
              format: formatFlag,
              container,
              outputTemplate: job.outputPath,
              cookiesFrom: cookieParam,
              localFile: metadata.localFile,
              title: metadata.title,
              outputFilename: job.outputFilename,
              thumbnailUrl: metadata.thumbnailUrl,
            });

            const live = queueStore.getJobs().find((j) => j.id === job.id);
            if (
              !mountedRef.current ||
              !live ||
              live.status === 'cancelled' ||
              finishedJobIdsRef.current.has(job.id)
            ) {
              revokeUrlIfBlob(prep.previewBlobUrl);
              return;
            }
            if (prep.previewBlobUrl) {
              queueStore.setJobs((prev) =>
                prev.map((j) =>
                  j.id === job.id && !finishedJobIdsRef.current.has(j.id)
                    ? { ...j, downloadBlobUrl: prep.previewBlobUrl }
                    : j
                )
              );
            }
          } catch (err) {
            finishedJobIdsRef.current.add(job.id);
            const liveErr = queueStore.getJobs().find((j) => j.id === job.id);
            if (!mountedRef.current || !liveErr || liveErr.status === 'cancelled') return;
            const msg = extractErrorMessage(err, 'Download preparation failed');
            queueStore.setJobs((prev) =>
              prev.map((j) =>
                j.id === job.id
                  ? {
                      ...j,
                      status: 'error',
                      speed: 'Failed',
                      etaSeconds: 0,
                      errorReason: msg,
                      logs: [...j.logs, makeLog('error', msg)],
                    }
                  : j
              )
            );
            notify('Grab failed', msg, 'danger');
          }
          return;
        }

        if (payload.kind === 'mux' && payload.muxParams) {
          const file = payload.muxParams.files[0];
          const config = payload.muxParams.config;
          if (!file) return;
          const scaleHeight = muxResolutionToScaleHeight(config.resolution);
          try {
            const prep = await backendBridge.startMuxExport({
              id: job.id,
              file,
              output: job.outputPath,
              config,
              scale: scaleHeight,
            });
            const liveAfter = queueStore.getJobs().find((j) => j.id === job.id);
            if (
              !mountedRef.current ||
              !liveAfter ||
              liveAfter.status === 'cancelled' ||
              finishedJobIdsRef.current.has(job.id)
            ) {
              revokeUrlIfBlob(prep.previewBlobUrl);
              return;
            }
            if (prep.previewBlobUrl) {
              queueStore.setJobs((prev) =>
                prev.map((j) =>
                  j.id === job.id && !finishedJobIdsRef.current.has(j.id)
                    ? { ...j, downloadBlobUrl: prep.previewBlobUrl }
                    : j
                )
              );
            }
          } catch (err) {
            finishedJobIdsRef.current.add(job.id);
            const liveErr = queueStore.getJobs().find((j) => j.id === job.id);
            if (!mountedRef.current || !liveErr || liveErr.status === 'cancelled') return;
            const msg = extractErrorMessage(err, 'Mux process failed');
            queueStore.setJobs((prev) =>
              prev.map((j) =>
                j.id === job.id
                  ? {
                      ...j,
                      status: 'error',
                      speed: 'Failed',
                      etaSeconds: 0,
                      errorReason: msg,
                      logs: [...j.logs, makeLog('error', msg)],
                    }
                  : j
              )
            );
            notify('Mux failed', msg, 'danger');
          }
          return;
        }

        if (payload.kind === 'pixel' && payload.pixelParams) {
          const { files, config } = payload.pixelParams;
          const isCombine =
            files.length > 1 &&
            config.outputMode === 'combine' &&
            supportsCombineOutputFormat(config.format);

          try {
            const result = isCombine
              ? await backendBridge.startBatchPixelCombine({
                  id: job.id,
                  files,
                  output: job.outputPath,
                  config,
                })
              : files[0]
              ? await backendBridge.startPixelExport({
                  id: job.id,
                  file: files[0],
                  output: job.outputPath,
                  config,
                })
              : null;

            if (!result) return;
            const liveAfter = queueStore.getJobs().find((j) => j.id === job.id);
            if (
              !mountedRef.current ||
              !liveAfter ||
              liveAfter.status === 'cancelled' ||
              finishedJobIdsRef.current.has(job.id)
            ) {
              revokeUrlIfBlob(result.blobUrl);
              return;
            }
            if (result.dataUrl || result.blobUrl || result.byteLength) {
              queueStore.setJobs((prev) =>
                prev.map((j) =>
                  j.id === job.id && !finishedJobIdsRef.current.has(j.id)
                    ? {
                        ...j,
                        previewDataUrl: result.dataUrl || j.previewDataUrl,
                        downloadBlobUrl: result.blobUrl ?? j.downloadBlobUrl,
                        estimatedBytes: result.byteLength || j.estimatedBytes,
                      }
                    : j
                )
              );
            }
          } catch (err) {
            finishedJobIdsRef.current.add(job.id);
            const liveErr = queueStore.getJobs().find((j) => j.id === job.id);
            if (!mountedRef.current || !liveErr || liveErr.status === 'cancelled') return;
            const msg = extractErrorMessage(err, 'Pixel export failed');
            queueStore.setJobs((prev) =>
              prev.map((j) =>
                j.id === job.id
                  ? {
                      ...j,
                      status: 'error',
                      speed: 'Failed',
                      etaSeconds: 0,
                      errorReason: msg,
                      logs: [...j.logs, makeLog('error', msg)],
                    }
                  : j
              )
            );
            notify('Pixel export failed', msg, 'danger');
          }
        }
      } finally {
        preparingJobIdsRef.current.delete(job.id);
      }
    },
    [notify]
  );

  // Enforce Simultaneous Queue Tasks limit (1-4) across queued waiting jobs
  useEffect(() => {
    const jobs = queueStore.getJobs();
    const runningCount = jobs.filter((j) => j.status === 'running').length;
    const limit = clampConcurrentJobs(settings.maxConcurrentJobs);
    if (runningCount >= limit) return;

    const waitingOldestFirst = jobs.filter((j) => j.status === 'waiting').slice().reverse();
    if (waitingOldestFirst.length === 0) return;

    const toActivate = waitingOldestFirst.slice(0, limit - runningCount);
    const activateIds = new Set(toActivate.map((j) => j.id));

    queueStore.setJobs((prev) =>
      prev.map((j) => {
        if (!activateIds.has(j.id) || j.status !== 'waiting') return j;
        const stage =
          j.type === 'download'
            ? 'Downloading'
            : j.type === 'compress'
            ? j.mediaKind === 'audio'
              ? 'Extracting'
              : 'Muxing'
            : j.payload?.pixelParams?.config.outputMode === 'combine' &&
              (j.payload.pixelParams.files.length ?? 0) > 1
            ? 'Combining'
            : 'Processing';
        const activeSpeed =
          j.type === 'download'
            ? '12.8 MB/s'
            : j.type === 'compress' && j.mediaKind === 'video'
            ? j.payload?.muxParams?.config.compressEnabled
              ? '2.4x'
              : 'Stream copy'
            : 'Fast';
        return {
          ...j,
          status: 'running',
          stageLabel: stage,
          progress: Math.max(8, j.progress),
          speed: activeSpeed,
        };
      })
    );

    toActivate.forEach((job, idx) => {
      if (idx === 0) {
        void prepareJobExecution(job);
      } else {
        void nextAnimationFrame().then(() => {
          if (mountedRef.current) void prepareJobExecution(job);
        });
      }
    });
  }, [queueSummary, settings.maxConcurrentJobs, prepareJobExecution]);

  const handleStartDownload = useCallback(
    async (params: {
      metadata: GrabMetadata;
      resolution: GrabResolution;
      container: GrabContainer;
      useCookies: boolean;
      estimatedBytes: number;
      traceLogs: string[];
    }) => {
      const { metadata, resolution, container, useCookies, estimatedBytes, traceLogs } = params;
      const currentSettings = settingsRef.current;
      const runningCount = queueStore.getJobs().filter((j) => j.status === 'running').length;
      const canRunImmediately = runningCount < clampConcurrentJobs(currentSettings.maxConcurrentJobs);

      const id = `job-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const ext = container.toLowerCase();
      const filename = `${sanitizeFilename(metadata.title)}.${ext}`;
      const outputPath = joinPlatformPath(currentSettings.grabFolder, filename);
      const cookieParam =
        useCookies && currentSettings.cookieSource !== 'none'
          ? currentSettings.cookieSource
          : 'none';
      const formatFlag =
        resolution === 'audio'
          ? 'bestaudio/best'
          : `bestvideo[height<=${resolution.replace('p', '')}]+bestaudio/best`;

      const cmdText = `yt-dlp --newline --progress -f "${formatFlag}" --merge-output-format ${ext}${
        cookieParam !== 'none' ? ` --cookies-from-browser ${cookieParam}` : ''
      } -o "${outputPath}" "${metadata.url}"`;

      const initialJob: QueueJob = {
        id,
        type: 'download',
        title: metadata.title,
        subtitle: `${resolution === 'audio' ? 'Audio' : resolution} · ${container}`,
        thumbnailUrl: metadata.thumbnailUrl || metadata.fallbackThumbnailUrl,
        status: canRunImmediately ? 'running' : 'waiting',
        stageLabel: canRunImmediately ? 'Downloading' : 'Queued',
        progress: canRunImmediately ? 6 : 0,
        speed: canRunImmediately ? '12.8 MB/s' : 'Queued',
        etaSeconds: 4,
        outputFilename: filename,
        outputPath,
        outputFormat: container,
        estimatedBytes,
        durationSeconds: metadata.durationSeconds,
        resolutionLabel: resolution === 'audio' ? 'Audio' : resolution,
        mediaKind: resolution === 'audio' ? 'audio' : 'video',
        sourceOrigin: 'grabbed',
        payload: { kind: 'grab', grabParams: params },
        logs: [
          makeLog('command', cmdText),
          ...traceLogs.map((l) => makeLog('info', l)),
          makeLog('info', `Extracting stream manifest from ${metadata.domain}...`),
        ],
        createdAt: Date.now(),
      };

      queueStore.setJobs((prev) => [initialJob, ...prev]);
      notify('Added to queue', `${metadata.title} (${container})`, 'accent');

      if (canRunImmediately) {
        void prepareJobExecution(initialJob);
      }
    },
    [notify, prepareJobExecution]
  );

  const handleStartMux = useCallback(
    async (files: MuxFile[], config: MuxConfig, _estimatedTotalBytes: number) => {
      if (files.length === 0) return;
      const currentSettings = settingsRef.current;
      const isAudioOnly = config.outputMode === 'audio-only';
      const concreteHw = isCpuOnlyCodec(config.codec)
        ? 'cpu'
        : resolveConcreteHardware(config.hardware, hwCapsRef.current);
      const encoder = getEncoderString(config.codec, concreteHw);
      const scaleHeight = muxResolutionToScaleHeight(config.resolution);

      const currentRunning = queueStore.getJobs().filter((j) => j.status === 'running').length;
      const availableSlots = Math.max(
        0,
        clampConcurrentJobs(currentSettings.maxConcurrentJobs) - currentRunning
      );

      const specs = files.map((file, i) => {
        const shouldRunNow = i < availableSlots;
        const id = `job-${Date.now()}-mux-${i}-${Math.random().toString(36).slice(2, 5)}`;
        const base = file.name.replace(/\.[^.]+$/, '');
        const ext = isAudioOnly
          ? config.audioFormat.toLowerCase()
          : config.container.toLowerCase();
        const suffix = isAudioOnly
          ? 'audio'
          : config.outputMode === 'video-only'
          ? config.compressEnabled
            ? 'video_compressed'
            : 'video_only'
          : config.compressEnabled
          ? 'mux_compressed'
          : 'muxed';
        const filename = `${sanitizeFilename(base)}_${suffix}.${ext}`;
        const outputPath = joinPlatformPath(currentSettings.muxFolder, filename);
        const estBytes = estimateMuxBytes(file, config, hwCapsRef.current);

        let cmdText: string;
        if (isAudioOnly) {
          const trackIdx =
            config.audioTrack === 'track-2' ? 1 : config.audioTrack === 'track-3' ? 2 : 0;
          const audioCodecMap: Record<MuxConfig['audioFormat'], string> = {
            MP3: 'libmp3lame',
            AAC: 'aac',
            FLAC: 'flac',
            WAV: 'pcm_s16le',
            OPUS: 'libopus',
            M4A: 'aac',
          };
          const brArg = isLosslessAudioFormat(config.audioFormat)
            ? ''
            : ` -b:a ${config.audioBitrate}k`;
          const mapArg = config.audioTrack === 'all' ? '-map 0:a' : `-map 0:a:${trackIdx}?`;
          cmdText = `ffmpeg -y -i "${file.path}" -vn ${mapArg} -c:a ${audioCodecMap[config.audioFormat]}${brArg} "${outputPath}"`;
        } else {
          const videoArg = config.compressEnabled
            ? `${encoder} ${
                config.codec === 'prores'
                  ? '-profile:v 3'
                  : concreteHw === 'cpu'
                  ? `-crf ${config.crf}`
                  : `-cq ${config.crf}`
              }${scaleHeight ? ` -vf scale=-2:${scaleHeight}` : ''}`
            : 'copy';
          const audioArg =
            config.outputMode === 'video-only'
              ? '-an'
              : config.compressEnabled
              ? `-c:a ${config.container === 'WEBM' ? 'libopus' : 'aac'}`
              : '-c:a copy';
          cmdText = `ffmpeg -y -i "${file.path}" -c:v ${videoArg} ${audioArg} "${outputPath}"`;
        }

        const subtitle = isAudioOnly
          ? `${config.audioFormat} · ${
              isLosslessAudioFormat(config.audioFormat) ? 'Lossless' : `${config.audioBitrate} kbps`
            }`
          : `${config.outputMode === 'video-only' ? 'Video only' : 'Remux'} · ${
              config.compressEnabled ? `${config.resolution} ${encoder}` : 'Stream copy'
            } · ${config.container}`;

        const job: QueueJob = {
          id,
          type: 'compress',
          title: file.name,
          subtitle,
          thumbnailUrl: file.thumbnailUrl,
          status: shouldRunNow ? 'running' : 'waiting',
          stageLabel: shouldRunNow ? (isAudioOnly ? 'Extracting' : 'Muxing') : 'Queued',
          progress: shouldRunNow ? 8 : 0,
          speed: shouldRunNow
            ? isAudioOnly
              ? 'Fast'
              : config.compressEnabled
              ? '2.4x'
              : 'Stream copy'
            : 'Queued',
          etaSeconds: isAudioOnly ? 2 : 3,
          outputFilename: filename,
          outputPath,
          outputFormat: isAudioOnly ? config.audioFormat : config.container,
          estimatedBytes: estBytes,
          durationSeconds: file.durationSeconds,
          resolutionLabel: isAudioOnly ? 'Audio' : config.resolution,
          mediaKind: isAudioOnly ? 'audio' : 'video',
          sourceOrigin: 'compressed',
          payload: {
            kind: 'mux',
            muxParams: { files: [file], config, estimatedTotalBytes: estBytes },
          },
          logs: [
            makeLog('command', cmdText),
            makeLog(
              'info',
              isAudioOnly
                ? `Extracting audio (${config.audioFormat}) from ${file.name}...`
                : `Initializing ${config.compressEnabled ? encoder : 'stream copy'} (${config.container})...`
            ),
          ],
          createdAt: Date.now() + i,
        };

        return { shouldRunNow, job };
      });

      queueStore.setJobs((prev) => [...specs.map((s) => s.job), ...prev]);
      notify(
        files.length > 1 ? `${files.length} mux jobs queued` : 'Mux queued',
        files.length > 1 ? specs[0]?.job.subtitle : specs[0]?.job.outputFilename,
        'accent'
      );

      for (let i = 0; i < specs.length; i += 1) {
        if (!mountedRef.current) return;
        const spec = specs[i];
        if (!spec.shouldRunNow) continue;
        void prepareJobExecution(spec.job);
        if (i < specs.length - 1) {
          await nextAnimationFrame();
        }
      }
    },
    [notify, prepareJobExecution]
  );

  const handleStartPixel = useCallback(
    async (files: PixelFile[], config: PixelConfig, _estimatedTotalBytes: number) => {
      if (files.length === 0) return;
      const currentSettings = settingsRef.current;
      const currentRunning = queueStore.getJobs().filter((j) => j.status === 'running').length;
      const availableSlots = Math.max(
        0,
        clampConcurrentJobs(currentSettings.maxConcurrentJobs) - currentRunning
      );

      const combineAllowed =
        files.length > 1 &&
        config.outputMode === 'combine' &&
        supportsCombineOutputFormat(config.format);

      if (combineAllowed) {
        const shouldRunNow = availableSlots > 0;
        const id = `job-${Date.now()}-px-comb-${Math.random().toString(36).slice(2, 5)}`;
        const resolvedFormat = resolvePixelOutputFormat(files[0].format, config.format);
        const base = files[0].name.replace(/\.[^.]+$/, '');
        const ext = resolvedFormat.toLowerCase();
        const filename = `${sanitizeFilename(base)}_combined_${files.length}p.${ext}`;
        const outputPath = joinPlatformPath(currentSettings.pixelFolder, filename);
        const totalEstBytes = files.reduce(
          (sum, f) =>
            sum + estimatePixelBytes(f, { ...config, width: f.width, height: f.height }),
          0
        );
        const cmdText = `magick ${files.map((f) => `"${f.path}"`).join(' ')}${
          config.stripMetadata ? ' -strip' : ''
        } "${outputPath}"`;

        const initialJob: QueueJob = {
          id,
          type: 'convert',
          title: `${files.length} images -> ${resolvedFormat}`,
          subtitle: `Combined ${files.length} pages · ${resolvedFormat}`,
          thumbnailUrl: files[0].previewUrl,
          previewDataUrl: files[0].previewUrl,
          status: shouldRunNow ? 'running' : 'waiting',
          stageLabel: shouldRunNow ? 'Combining' : 'Queued',
          progress: shouldRunNow ? 14 : 0,
          speed: shouldRunNow ? 'Fast' : 'Queued',
          etaSeconds: 2,
          outputFilename: filename,
          outputPath,
          outputFormat: resolvedFormat,
          estimatedBytes: totalEstBytes,
          resolutionLabel: `${files.length} pages`,
          mediaKind: 'image',
          sourceOrigin: 'converted',
          payload: {
            kind: 'pixel',
            pixelParams: { files, config, estimatedTotalBytes: totalEstBytes },
          },
          logs: [
            makeLog('command', cmdText),
            makeLog('info', `Combining ${files.length} images into ${filename}`),
          ],
          createdAt: Date.now(),
        };

        queueStore.setJobs((prev) => [initialJob, ...prev]);
        notify('Combined export queued', filename, 'accent');

        if (shouldRunNow) {
          void prepareJobExecution(initialJob);
        }
        return;
      }

      const specs = files.map((file, i) => {
        const shouldRunNow = i < availableSlots;
        const id = `job-${Date.now()}-px-${i}-${Math.random().toString(36).slice(2, 5)}`;
        const resolvedFormat = resolvePixelOutputFormat(file.format, config.format);
        const itemDims =
          files.length === 1
            ? { width: config.width, height: config.height }
            : config.maxResolution !== 'custom'
            ? computePresetDimensions(file.width, file.height, config.maxResolution)
            : { width: config.width, height: config.height };
        const outW = itemDims.width;
        const outH = itemDims.height;
        const base = file.name.replace(/\.[^.]+$/, '');
        const ext = resolvedFormat.toLowerCase();
        const filename = `${sanitizeFilename(base)}_${outW}x${outH}.${ext}`;
        const outputPath = joinPlatformPath(currentSettings.pixelFolder, filename);
        const itemConfig: PixelConfig = { ...config, width: outW, height: outH };
        const estBytes = estimatePixelBytes(file, itemConfig);
        const qualityArgs = isLosslessImageFormat(resolvedFormat)
          ? ''
          : ` -quality ${config.quality}`;
        const stripArgs = config.stripMetadata ? ' -strip' : '';
        const cmdText = `magick "${file.path}" -auto-orient${stripArgs} -resize ${outW}x${outH}!${qualityArgs} "${outputPath}"`;

        const job: QueueJob = {
          id,
          type: 'convert',
          title: file.name,
          subtitle: `${resolvedFormat} · ${outW}×${outH}${
            isLosslessImageFormat(resolvedFormat) ? ' · Lossless' : ` · Q${config.quality}`
          }`,
          thumbnailUrl: file.previewUrl,
          previewDataUrl: file.previewUrl,
          status: shouldRunNow ? 'running' : 'waiting',
          stageLabel: shouldRunNow ? 'Processing' : 'Queued',
          progress: shouldRunNow ? 14 : 0,
          speed: shouldRunNow ? 'Fast' : 'Queued',
          etaSeconds: 2,
          outputFilename: filename,
          outputPath,
          outputFormat: resolvedFormat,
          estimatedBytes: estBytes,
          resolutionLabel: `${outW}×${outH}`,
          mediaKind: 'image',
          sourceOrigin: 'converted',
          payload: {
            kind: 'pixel',
            pixelParams: { files: [file], config: itemConfig, estimatedTotalBytes: estBytes },
          },
          logs: [
            makeLog('command', cmdText),
            makeLog('info', `Processing ${file.format} -> ${resolvedFormat} (${outW}×${outH})`),
          ],
          createdAt: Date.now() + i,
        };

        return { shouldRunNow, job };
      });

      queueStore.setJobs((prev) => [...specs.map((s) => s.job), ...prev]);
      notify(
        files.length > 1 ? `${files.length} image exports queued` : 'Image export queued',
        files.length > 1 ? `Target: ${config.format === 'keep' ? 'Original' : config.format}` : files[0].name,
        'accent'
      );

      for (let i = 0; i < specs.length; i += 1) {
        if (!mountedRef.current) return;
        const spec = specs[i];
        if (!spec.shouldRunNow) continue;
        void prepareJobExecution(spec.job);
        if (i < specs.length - 1) {
          await nextAnimationFrame();
        }
      }
    },
    [notify, prepareJobExecution]
  );

  const handleTogglePause = useCallback((jobId: string) => {
    queueStore.setJobs((prev) =>
      prev.map((j) => {
        if (j.id !== jobId) return j;
        if (j.status === 'running') {
          return {
            ...j,
            status: 'paused',
            logs: [...j.logs, makeLog('warn', 'Paused by user')],
          };
        }
        if (j.status === 'paused') {
          return {
            ...j,
            status: 'running',
            logs: [...j.logs, makeLog('info', 'Resumed job')],
          };
        }
        return j;
      })
    );
  }, []);

  const handleRetryJob = useCallback(
    (jobId: string) => {
      const target = queueStore.getJobs().find((j) => j.id === jobId);
      if (!target) return;
      completedTriggersRef.current.delete(jobId);
      startingJobIdsRef.current.delete(jobId);
      preparingJobIdsRef.current.delete(jobId);
      revokeJobObjectUrls(target);
      queueStore.setJobs((prev) => prev.filter((j) => j.id !== jobId));

      if (target.payload?.grabParams) {
        void handleStartDownload(target.payload.grabParams);
      } else if (target.payload?.muxParams) {
        void handleStartMux(
          target.payload.muxParams.files,
          target.payload.muxParams.config,
          target.payload.muxParams.estimatedTotalBytes
        );
      } else if (target.payload?.pixelParams) {
        void handleStartPixel(
          target.payload.pixelParams.files,
          target.payload.pixelParams.config,
          target.payload.pixelParams.estimatedTotalBytes
        );
      }
    },
    [handleStartDownload, handleStartMux, handleStartPixel]
  );

  const handleCancelOrRemove = useCallback(
    async (jobId: string) => {
      const target = queueStore.getJobs().find((j) => j.id === jobId);
      if (!target) return;

      if (target.status === 'running' || target.status === 'paused' || target.status === 'waiting') {
        completedTriggersRef.current.add(jobId);
        finishedJobIdsRef.current.add(jobId);
        await backendBridge.cancelJob(jobId);
        queueStore.setJobs((prev) =>
          prev.map((j) =>
            j.id === jobId
              ? {
                  ...j,
                  status: 'cancelled',
                  speed: 'Cancelled',
                  etaSeconds: 0,
                  logs: [...j.logs, makeLog('error', 'Process terminated by user')],
                }
              : j
          )
        );
        if (activeSaveCancelRef.current?.jobId === jobId) {
          activeSaveCancelRef.current.cancel();
        }
        notify('Job cancelled', target.title, 'warn');
      } else {
        completedTriggersRef.current.delete(jobId);
        finishedJobIdsRef.current.delete(jobId);
        startingJobIdsRef.current.delete(jobId);
        preparingJobIdsRef.current.delete(jobId);
        revokeJobObjectUrls(target);
        queueStore.setJobs((prev) => prev.filter((j) => j.id !== jobId));
        setSelectedJobId((cur) => (cur === jobId ? null : cur));
      }
    },
    [notify]
  );

  const handleCancelAll = useCallback(() => {
    const current = queueStore.getJobs();
    const cancellable = current.filter(
      (j) => j.status === 'running' || j.status === 'paused' || j.status === 'waiting'
    );
    const cancellableIds = new Set(cancellable.map((j) => j.id));
    cancellable.forEach((j) => {
      completedTriggersRef.current.add(j.id);
      finishedJobIdsRef.current.add(j.id);
      void backendBridge.cancelJob(j.id);
    });
    queueStore.setJobs((prev) =>
      prev.map((j) =>
        j.status === 'running' || j.status === 'paused' || j.status === 'waiting'
          ? {
              ...j,
              status: 'cancelled',
              speed: 'Cancelled',
              etaSeconds: 0,
              logs: [...j.logs, makeLog('error', 'Cancelled by user')],
            }
          : j
      )
    );
    if (activeSaveCancelRef.current && cancellableIds.has(activeSaveCancelRef.current.jobId)) {
      activeSaveCancelRef.current.cancel();
    }
    notify('Cancelled active jobs');
  }, [notify]);

  const handleClearDone = useCallback(() => {
    queueStore.setJobs((prev) => {
      prev.forEach((j) => {
        if (j.status !== 'running' && j.status !== 'paused' && j.status !== 'waiting') {
          completedTriggersRef.current.delete(j.id);
          finishedJobIdsRef.current.delete(j.id);
          startingJobIdsRef.current.delete(j.id);
          preparingJobIdsRef.current.delete(j.id);
          revokeJobObjectUrls(j);
        }
      });
      return prev.filter(
        (j) => j.status === 'running' || j.status === 'paused' || j.status === 'waiting'
      );
    });
    notify('Cleared finished jobs');
  }, [notify]);

  const handleCheckEngineUpdate = useCallback(
    async (id: EngineInfo['id']) => {
      const target = enginesRef.current.find((e) => e.id === id);
      if (!target) return;

      setEngines((prev) =>
        prev.map((e) => (e.id === id ? { ...e, updateState: 'checking' } : e))
      );

      try {
        const res = await backendBridge.checkEngineUpdates(
          id,
          target.version,
          target.latestVersion
        );
        setEngines((prev) =>
          prev.map((e) => {
            const refreshedVer =
              e.id === 'yt-dlp'
                ? res.versions?.['yt-dlp']
                : e.id === 'ffmpeg'
                ? res.versions?.ffmpeg
                : res.versions?.magick;
            if (e.id === id) {
              const nextVer = refreshedVer || res.currentVersion || res.latestVersion || e.version;
              return {
                ...e,
                version: nextVer,
                latestVersion: res.latestVersion || nextVer,
                hasUpdate: res.hasUpdate,
                updateState: 'updated',
                ready: true,
              };
            }
            return refreshedVer
              ? { ...e, version: refreshedVer, latestVersion: refreshedVer }
              : e;
          })
        );
        if (res.hasUpdate) {
          notify(`${target.name} updated`, `Now running ${res.latestVersion}`, 'success');
        } else {
          notify(`${target.name} is up to date`, res.currentVersion || target.version, 'accent');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setEngines((prev) =>
          prev.map((e) => (e.id === id ? { ...e, updateState: 'idle' } : e))
        );
        notify(`${target.name} update check failed`, msg, 'danger');
      }
    },
    [notify]
  );

  // Memoized child callbacks
  const handleTitleNotify = useCallback(
    (title: string, detail?: string) => notify(title, detail, 'accent'),
    [notify]
  );
  const handleOpenDownloadItem = useCallback(
    async (item: DownloadItem) => {
      const opened = await backendBridge.openSavedFile(item);
      if (!opened) {
        notify('Opened preview', item.filename, 'accent');
      }
    },
    [notify]
  );
  const handleRevealDownloadFolder = useCallback(
    async (item: DownloadItem) => {
      const opened = await backendBridge.openSavedFolder(item);
      if (!opened) {
        const folder = item.path.replace(/[\\/][^\\/]+$/, '');
        notify('Output folder', folder, 'accent');
      }
    },
    [notify]
  );
  const handleRemoveDownloadItem = useCallback(
    (id: string) => {
      setDownloads((prev) => prev.filter((i) => i.id !== id));
      notify('Removed from Downloads');
    },
    [notify]
  );
  const handleClearDownloadsHistory = useCallback(() => {
    setDownloads([]);
    notify('Downloads history cleared', undefined, 'accent');
  }, [notify]);
  const handleResetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    notify('Settings reset', 'Restored all default Grabbit preferences', 'accent');
  }, [notify]);
  const handleUpdateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...patch,
      maxConcurrentJobs:
        patch.maxConcurrentJobs !== undefined
          ? clampConcurrentJobs(patch.maxConcurrentJobs)
          : prev.maxConcurrentJobs,
    }));
  }, []);
  const handleCloseLogModal = useCallback(() => setSelectedJobId(null), []);
  const handleSelectJob = useCallback((jobId: string) => setSelectedJobId(jobId), []);
  const handleCancelOrRemoveSync = useCallback(
    (jobId: string) => {
      void handleCancelOrRemove(jobId);
    },
    [handleCancelOrRemove]
  );
  const handleCheckEngineUpdateSync = useCallback(
    (id: EngineInfo['id']) => {
      void handleCheckEngineUpdate(id);
    },
    [handleCheckEngineUpdate]
  );
  const handleStartMuxSync = useCallback(
    (files: MuxFile[], config: MuxConfig, estimatedTotalBytes: number) => {
      void handleStartMux(files, config, estimatedTotalBytes);
    },
    [handleStartMux]
  );
  const handleStartPixelSync = useCallback(
    (files: PixelFile[], config: PixelConfig, estimatedTotalBytes: number) => {
      void handleStartPixel(files, config, estimatedTotalBytes);
    },
    [handleStartPixel]
  );
  const handleStartDownloadSync = useCallback(
    (params: Parameters<typeof handleStartDownload>[0]) => {
      void handleStartDownload(params);
    },
    [handleStartDownload]
  );
  const handleDismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const handleSplashComplete = useCallback(() => setShowSplash(false), []);

  const isWorking =
    queueSummary.isWorkingJobs || isAnalyzingGrab || isInspectingMux || isInspectingPixel;
  const ambientState: AmbientState = deletePulse
    ? 'deleting'
    : isWindowDragging
    ? 'drag'
    : completionPulse
    ? 'completed'
    : isWorking
    ? 'working'
    : 'idle';

  const headerMeta = VIEW_HEADER_META[activeView];

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Full-App Evenly Distributed Ambient Layer across every tab */}
      {settings.ambientEnabled && (
        <AmbientLayer
          enabled={settings.ambientEnabled}
          ambientState={ambientState}
          theme={settings.theme}
          dragPoint={dragPoint}
        />
      )}

      <TitleBar activeView={activeView} onNotify={handleTitleNotify} />

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          activeView={activeView}
          onSelectView={handleSelectView}
          downloadsCount={downloads.length}
          activeViewCounts={queueSummary.activeViewCounts}
        />

        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-transparent">
          <main ref={mainRef} className="grabbit-scroll relative z-10 min-h-0 flex-1 overflow-y-auto px-6 py-6 sm:px-8">
            <div
              data-testid="unified-page-header"
              className="mx-auto mb-5 flex w-full max-w-[1060px] items-center gap-3.5"
            >
              <APP_ICON size={36} />
              <div className="min-w-0">
                <h1 className="type-hero text-[var(--text)]">{headerMeta.title}</h1>
                <p className="type-sm mt-1 text-[var(--text-2)]">{headerMeta.subtitle}</p>
              </div>
            </div>

            <DirectionalViewStage viewKey={activeView} direction={navDirection}>
              {activeView === 'grab' && (
                <GrabView
                  defaultResolution={settings.defaultResolution}
                  defaultContainer={settings.defaultContainer}
                  cookieSource={settings.cookieSource}
                  useCookies={useCookiesForGrab}
                  isWindowDragging={isWindowDragging}
                  isWorking={isAnalyzingGrab || queueSummary.grabActiveCount > 0}
                  onAnalyzingChange={setIsAnalyzingGrab}
                  onToggleCookies={setUseCookiesForGrab}
                  onStartDownload={handleStartDownloadSync}
                  onNotify={notify}
                />
              )}
              {activeView === 'mux' && (
                <MuxView
                  defaultVideoContainer={settings.defaultVideoContainer}
                  defaultVideoCodec={settings.defaultVideoCodec}
                  defaultAudioFormat={settings.defaultAudioFormat}
                  defaultHardware={settings.defaultHardware}
                  isWindowDragging={isWindowDragging}
                  isWorking={isInspectingMux || queueSummary.muxActiveCount > 0}
                  onInspectingChange={setIsInspectingMux}
                  onTriggerDeleteWave={triggerDeleteWave}
                  onStartMux={handleStartMuxSync}
                  onNotify={notify}
                />
              )}
              {activeView === 'pixel' && (
                <PixelView
                  defaultQuality={settings.defaultImageQuality}
                  defaultStripMetadata={settings.defaultStripMetadata}
                  isWindowDragging={isWindowDragging}
                  isWorking={isInspectingPixel || queueSummary.pixelActiveCount > 0}
                  onInspectingChange={setIsInspectingPixel}
                  onTriggerDeleteWave={triggerDeleteWave}
                  onStartPixel={handleStartPixelSync}
                  onNotify={notify}
                />
              )}
              {activeView === 'downloads' && (
                <DownloadsView
                  items={downloads}
                  onOpenItem={handleOpenDownloadItem}
                  onRevealFolder={handleRevealDownloadFolder}
                  onRemoveItem={handleRemoveDownloadItem}
                  onTriggerDeleteWave={triggerDeleteWave}
                  onClearHistory={handleClearDownloadsHistory}
                  onNavigateView={handleSelectView}
                />
              )}
              {activeView === 'settings' && (
                <SettingsView
                  settings={settings}
                  engines={engines}
                  hasActiveQueueJobs={queueSummary.activeJobCount > 0}
                  downloadsCount={downloads.length}
                  onUpdateSettings={handleUpdateSettings}
                  onCheckEngineUpdate={handleCheckEngineUpdateSync}
                  onClearDownloadsHistory={handleClearDownloadsHistory}
                  onResetSettings={handleResetSettings}
                  onNotify={notify}
                />
              )}
            </DirectionalViewStage>
          </main>

          <QueueBar
            onSelectJob={handleSelectJob}
            onTogglePause={handleTogglePause}
            onRetryJob={handleRetryJob}
            onCancelOrRemove={handleCancelOrRemoveSync}
            onTriggerDeleteWave={triggerDeleteWave}
            onCancelAll={handleCancelAll}
            onClearDone={handleClearDone}
          />
        </div>
      </div>

      <LogModal
        jobId={selectedJobId}
        onClose={handleCloseLogModal}
        onTogglePause={handleTogglePause}
        onRetryJob={handleRetryJob}
        onCancel={handleCancelOrRemoveSync}
      />

      <SaveDialogModal prompt={pendingSave} />

      <ToastContainer toasts={toasts} onDismiss={handleDismissToast} />

      <SplashScreen
        open={showSplash}
        appReady={appReady}
        onComplete={handleSplashComplete}
      />
    </div>
  );
}
