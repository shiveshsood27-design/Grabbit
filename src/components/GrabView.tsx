import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  Cookie,
  Download,
  FlaskConical,
  Link2,
  Loader2,
  Music,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useDragDropSpring } from '../hooks/useSprings';
import { backendBridge } from '../services/backendBridge';
import type {
  CookieSource,
  GrabContainer,
  GrabMetadata,
  GrabResolution,
} from '../types/grabbit';
import { generateFallbackThumbnailDataUrl } from '../utils/mediaInspector';
import {
  detectPlatform,
  estimateGrabSizeBytes,
  formatBytes,
  formatViewCount,
  getGrabResolutionAvailability,
  getRecommendedGrabSettings,
  MUX_VIDEO_EXTENSIONS,
  validateMediaUrl,
} from '../utils/mediaLogic';
import { SpringButton, SpringPresenceBox, SpringSpinner, SpringSwitch } from './SpringControls';

interface GrabViewProps {
  defaultResolution: GrabResolution;
  defaultContainer: GrabContainer;
  cookieSource: CookieSource;
  useCookies: boolean;
  isWindowDragging: boolean;
  isWorking: boolean;
  onAnalyzingChange: (analyzing: boolean) => void;
  onToggleCookies: (enabled: boolean) => void;
  onStartDownload: (params: {
    metadata: GrabMetadata;
    resolution: GrabResolution;
    container: GrabContainer;
    useCookies: boolean;
    estimatedBytes: number;
    traceLogs: string[];
  }) => void;
  onNotify: (title: string, detail?: string, tone?: 'accent' | 'success' | 'warn' | 'danger') => void;
}

const VIDEO_CONTAINERS: GrabContainer[] = ['MP4', 'MKV', 'WEBM'];
const AUDIO_CONTAINERS: GrabContainer[] = ['M4A', 'MP3', 'OPUS'];

const RESOLUTION_OPTIONS: Array<{
  id: GrabResolution;
  label: string;
}> = [
  { id: '2160p', label: '4K 2160p 60fps' },
  { id: '1440p', label: '1440p 60fps' },
  { id: '1080p', label: '1080p 60fps' },
  { id: '720p', label: '720p' },
  { id: 'audio', label: 'Audio Only' },
];

export const GrabView: React.FC<GrabViewProps> = React.memo(({
  defaultResolution,
  defaultContainer,
  cookieSource,
  useCookies,
  isWindowDragging,
  isWorking,
  onAnalyzingChange,
  onToggleCookies,
  onStartDownload,
  onNotify,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [draggingFile, setDraggingFile] = useState(false);
  const [metadata, setMetadata] = useState<GrabMetadata | null>(null);
  const [traceLogs, setTraceLogs] = useState<string[]>([]);
  const [resolution, setResolution] = useState<GrabResolution>(defaultResolution);
  const [container, setContainer] = useState<GrabContainer>(defaultContainer);
  const [thumbStage, setThumbStage] = useState<'primary' | 'fallback' | 'generated'>('primary');
  const inputRef = useRef<HTMLInputElement>(null);
  const localVideoInputRef = useRef<HTMLInputElement>(null);
  const analyzeSeqRef = useRef(0);
  const pasteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runAnalyzeRef = useRef<(rawTarget?: string) => Promise<void>>(async () => {});

  useEffect(() => {
    return () => {
      analyzeSeqRef.current += 1;
      if (pasteTimerRef.current) clearTimeout(pasteTimerRef.current);
      onAnalyzingChange(false);
    };
  }, [onAnalyzingChange]);

  const dragActive = draggingFile || isWindowDragging;
  const { containerRef, frameRef, iconRef, triggerDropImpact } = useDragDropSpring(dragActive);

  useEffect(() => {
    onAnalyzingChange(analyzing);
  }, [analyzing, onAnalyzingChange]);

  useEffect(() => {
    setResolution(defaultResolution);
    if (defaultResolution === 'audio') {
      setContainer(AUDIO_CONTAINERS.includes(defaultContainer) ? defaultContainer : 'M4A');
    } else {
      setContainer(VIDEO_CONTAINERS.includes(defaultContainer) ? defaultContainer : 'MP4');
    }
  }, [defaultResolution, defaultContainer]);

  const availability = useMemo(() => getGrabResolutionAvailability(metadata), [metadata]);
  const recommended = useMemo(() => getRecommendedGrabSettings(metadata), [metadata]);

  useEffect(() => {
    if (!metadata) return;
    if (availability.disabled[resolution]) {
      const nextRes = availability.highestAvailable;
      setResolution(nextRes);
      if (nextRes === 'audio') {
        if (!AUDIO_CONTAINERS.includes(container)) setContainer('M4A');
      } else if (!VIDEO_CONTAINERS.includes(container)) {
        setContainer('MP4');
      }
    }
  }, [metadata, availability.disabled, availability.highestAvailable, resolution, container]);

  const handleSelectResolution = (res: GrabResolution) => {
    if (availability.disabled[res]) return;
    setResolution(res);
    if (res === 'audio') {
      if (!AUDIO_CONTAINERS.includes(container)) setContainer('M4A');
    } else {
      if (!VIDEO_CONTAINERS.includes(container)) setContainer('MP4');
    }
  };

  const applyRecommended = () => {
    setResolution(recommended.resolution);
    setContainer(recommended.container);
    onNotify(
      'Recommended quality applied',
      `${recommended.resolution === 'audio' ? 'Audio Only' : recommended.resolution} · ${recommended.container}`,
      'accent'
    );
  };

  const runAnalyze = async (rawTarget?: string) => {
    if (pasteTimerRef.current) {
      clearTimeout(pasteTimerRef.current);
      pasteTimerRef.current = null;
    }
    const raw = (rawTarget ?? urlInput).trim();
    const check = validateMediaUrl(raw);
    if (!check.valid) {
      onNotify(
        raw ? 'Invalid media URL' : 'Enter a media URL',
        check.reason || 'Paste a valid video or audio link.',
        'warn'
      );
      inputRef.current?.focus();
      return;
    }

    const reqId = ++analyzeSeqRef.current;
    setAnalyzing(true);
    try {
      const result = await backendBridge.analyzeMedia(check.normalizedUrl, cookieSource);
      if (reqId !== analyzeSeqRef.current) return;
      setMetadata(result.metadata);
      setTraceLogs(result.traceLogs);
      setThumbStage(result.metadata.thumbnailUrl ? 'primary' : 'generated');
      onNotify(
        'Media analyzed',
        `${result.metadata.title} (${result.metadata.durationFormatted})`,
        'success'
      );
    } catch (err) {
      if (reqId !== analyzeSeqRef.current) return;
      const reason =
        typeof err === 'string' && err.trim()
          ? err.trim()
          : err instanceof Error && err.message.trim()
          ? err.message.trim()
          : 'Analysis failed for this URL.';
      onNotify('Analysis failed', reason, 'danger');
    } finally {
      if (reqId === analyzeSeqRef.current) {
        setAnalyzing(false);
      }
    }
  };
  runAnalyzeRef.current = runAnalyze;

  const handlePasteButtonClick = async () => {
    if (navigator.clipboard?.readText) {
      try {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          setUrlInput(text);
          inputRef.current?.focus();
          if (validateMediaUrl(text).valid) {
            void runAnalyze(text);
          }
          return;
        }
        onNotify('Clipboard is empty', 'Copy a video URL first, then click Paste.', 'warn');
        inputRef.current?.focus();
        return;
      } catch {
        // Clipboard permission denied in sandboxed iframe; focus input cleanly
      }
    }
    inputRef.current?.focus();
    onNotify('Focus ready', 'Press Ctrl+V to replace the URL field.', 'accent');
  };

  const handleLocalVideoPath = async (nativePath: string) => {
    const filename = nativePath.split(/[\\/]/).pop() || nativePath;
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    if (!MUX_VIDEO_EXTENSIONS.has(ext)) {
      onNotify(
        'Unsupported file',
        'Drop a valid video file (MP4, MKV, MOV, WEBM, AVI, FLV, M4V).',
        'warn'
      );
      return;
    }
    const reqId = ++analyzeSeqRef.current;
    triggerDropImpact();
    setAnalyzing(true);
    try {
      const inspected = await backendBridge.inspectLocalVideoByPath(nativePath);
      if (reqId !== analyzeSeqRef.current) return;
      const localMeta: GrabMetadata = {
        url: nativePath,
        videoId: null,
        platform: 'Local',
        domain: 'local-file',
        title: inspected.name.replace(/\.[^.]+$/, ''),
        author: `${inspected.width}×${inspected.height} · ${formatBytes(inspected.sizeBytes)}`,
        viewCount: null,
        durationSeconds: inspected.durationSeconds,
        durationFormatted: inspected.durationFormatted,
        durationSource: 'exact',
        thumbnailUrl: inspected.thumbnailUrl,
        fallbackThumbnailUrl: generateFallbackThumbnailDataUrl(inspected.name, 'Local Video'),
        width: inspected.width,
        height: inspected.height,
        maxHeight: inspected.height,
        localPath: nativePath,
      };
      setMetadata(localMeta);
      setTraceLogs([
        `Extracted frame thumbnail and exact duration (${inspected.durationFormatted}) from ${inspected.name}`,
      ]);
      setThumbStage('primary');
      onNotify('Local video inspected', `${inspected.name} (${inspected.durationFormatted})`, 'success');
    } catch (err) {
      if (reqId !== analyzeSeqRef.current) return;
      const msg = err instanceof Error ? err.message : 'Could not inspect that local video file.';
      onNotify('Inspection failed', msg, 'danger');
    } finally {
      if (reqId === analyzeSeqRef.current) {
        setAnalyzing(false);
      }
    }
  };

  const handleChooseLocalVideo = async () => {
    if (backendBridge.isTauri()) {
      try {
        const picked = await backendBridge.pickLocalFiles({
          title: 'Choose video',
          multiple: false,
          filters: [
            {
              name: 'Video files',
              extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'm4v'],
            },
          ],
        });
        if (picked && picked[0]) {
          await handleLocalVideoPath(picked[0]);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not open file dialog.';
        onNotify('File picker failed', msg, 'danger');
      }
      return;
    }
    localVideoInputRef.current?.click();
  };

  const handleLocalVideoPathRef = useRef(handleLocalVideoPath);
  handleLocalVideoPathRef.current = handleLocalVideoPath;

  useEffect(() => {
    if (!backendBridge.isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void backendBridge
      .listenTauriFileDrop(
        (paths) => {
          if (paths[0]) void handleLocalVideoPathRef.current(paths[0]);
        },
        (hovering) => setDraggingFile(hovering)
      )
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const handleLocalVideoFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!file.type.startsWith('video/') && !MUX_VIDEO_EXTENSIONS.has(ext)) {
      onNotify(
        'Unsupported file',
        'Drop a valid video file (MP4, MKV, MOV, WEBM, AVI, FLV, M4V).',
        'warn'
      );
      return;
    }
    const reqId = ++analyzeSeqRef.current;
    triggerDropImpact();
    setAnalyzing(true);
    try {
      const inspected = await backendBridge.inspectLocalVideo(file);
      if (reqId !== analyzeSeqRef.current) return;
      const localMeta: GrabMetadata = {
        url: `file://${file.name}`,
        videoId: null,
        platform: 'Local',
        domain: 'local-file',
        title: file.name.replace(/\.[^.]+$/, ''),
        author: `${inspected.width}×${inspected.height} · ${formatBytes(inspected.sizeBytes)}`,
        viewCount: null,
        durationSeconds: inspected.durationSeconds,
        durationFormatted: inspected.durationFormatted,
        durationSource: 'exact',
        thumbnailUrl: inspected.thumbnailUrl,
        fallbackThumbnailUrl: generateFallbackThumbnailDataUrl(file.name, 'Local Video'),
        width: inspected.width,
        height: inspected.height,
        maxHeight: inspected.height,
        localFile: file,
      };
      setMetadata(localMeta);
      setTraceLogs([
        `Extracted frame thumbnail and exact duration (${inspected.durationFormatted}) from ${file.name}`,
      ]);
      setThumbStage('primary');
      onNotify('Local video inspected', `${file.name} (${inspected.durationFormatted})`, 'success');
    } catch {
      if (reqId !== analyzeSeqRef.current) return;
      onNotify('Inspection failed', 'Could not inspect that local video file.', 'danger');
    } finally {
      if (reqId === analyzeSeqRef.current) {
        setAnalyzing(false);
      }
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        const activeEl = document.activeElement;
        const isTypingElsewhere =
          activeEl &&
          activeEl !== inputRef.current &&
          (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
        if (isTypingElsewhere) return;

        if (activeEl !== inputRef.current && navigator.clipboard?.readText) {
          navigator.clipboard
            .readText()
            .then((text) => {
              const trimmed = text?.trim();
              if (trimmed) {
                setUrlInput(trimmed);
                if (validateMediaUrl(trimmed).valid) {
                  void runAnalyzeRef.current(trimmed);
                }
              }
            })
            .catch(() => {
              inputRef.current?.focus();
            });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const isLocalMode = Boolean(metadata?.localFile || metadata?.localPath);
  const isUrlEmpty = !urlInput.trim();
  const detectedUrlPlatform = useMemo(() => {
    const check = validateMediaUrl(urlInput);
    if (!check.valid) return null;
    return detectPlatform(check.normalizedUrl);
  }, [urlInput]);
  const containers = resolution === 'audio' ? AUDIO_CONTAINERS : VIDEO_CONTAINERS;
  const estimatedBytes = useMemo(
    () =>
      metadata
        ? metadata.localFile
          ? metadata.localFile.size
          : metadata.formatSizes?.[resolution]
          ? metadata.formatSizes[resolution]
          : estimateGrabSizeBytes(metadata.durationSeconds, resolution, container)
        : 0,
    [metadata, resolution, container]
  );

  const isUsingRecommended =
    resolution === recommended.resolution && container === recommended.container;

  const generatedCard = useMemo(
    () => (metadata ? generateFallbackThumbnailDataUrl(metadata.title, metadata.domain) : ''),
    [metadata?.title, metadata?.domain]
  );
  const activeThumb =
    thumbStage === 'primary'
      ? metadata?.thumbnailUrl || generatedCard
      : thumbStage === 'fallback'
      ? metadata?.fallbackThumbnailUrl || generatedCard
      : generatedCard;

  const viewText = metadata ? formatViewCount(metadata.viewCount) : null;

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5 pb-4">
      {/* Spatial Command URL Bar + Local Drop Target */}
      <div
        ref={containerRef}
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingFile(true);
        }}
        onDragLeave={() => setDraggingFile(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingFile(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handleLocalVideoFile(f);
        }}
        className={`grabbit-card relative overflow-hidden p-5 ${
          isWorking ? 'grabbit-aurora-edge' : ''
        }`}
      >
        <input
          ref={localVideoInputRef}
          type="file"
          accept="video/*,.mkv,.mov,.mp4,.webm"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleLocalVideoFile(f);
            e.target.value = '';
          }}
        />

        <div
          ref={frameRef}
          className="rounded-xl border border-dashed border-transparent p-1"
        >
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void runAnalyze();
            }}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Link2
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--text-3)]"
                />
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text').trim();
                    if (pasted) {
                      e.preventDefault();
                      setUrlInput(pasted);
                      if (validateMediaUrl(pasted).valid) {
                        if (pasteTimerRef.current) clearTimeout(pasteTimerRef.current);
                        pasteTimerRef.current = setTimeout(() => void runAnalyzeRef.current(pasted), 30);
                      }
                    }
                  }}
                  aria-label="Media URL"
                  placeholder="Paste any link from 1,800+ sites (YouTube, Instagram, TikTok, X, Reddit…) or drop a video"
                  className={`grabbit-input type-body h-11 w-full pl-10 ${
                    isUrlEmpty ? 'pr-28' : 'pr-36'
                  }`}
                />
                {!isUrlEmpty && (
                  <button
                    type="button"
                    onClick={() => {
                      setUrlInput('');
                      inputRef.current?.focus();
                    }}
                    aria-label="Clear URL input"
                    title="Clear link"
                    className="absolute top-1/2 right-[96px] flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
                <SpringButton
                  type="button"
                  onClick={() => void handlePasteButtonClick()}
                  aria-label="Paste URL from clipboard"
                  title="Replace input with clipboard URL (Ctrl+V)"
                  className="type-xs absolute top-1/2 right-2 flex h-7 -translate-y-1/2 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-2.5 text-[var(--text-2)] hover:border-[var(--line-2)] hover:text-[var(--text)]"
                >
                  <ClipboardPaste className="h-3 w-3 text-[var(--accent)]" />
                  <span>Paste</span>
                  <kbd className="type-num hidden text-[10px] text-[var(--text-3)] sm:inline">^V</kbd>
                </SpringButton>
              </div>

              <SpringButton
                type="submit"
                disabled={analyzing || isUrlEmpty}
                title={
                  analyzing
                    ? 'Analyzing media stream…'
                    : isUrlEmpty
                    ? 'Enter or paste a media URL first'
                    : 'Inspect URL metadata and formats'
                }
                className="grabbit-btn-accent type-strong flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-5 whitespace-nowrap"
              >
                {analyzing ? (
                  <>
                    <SpringSpinner>
                      <Loader2 className="h-4 w-4" />
                    </SpringSpinner>
                    <span>Analyzing…</span>
                  </>
                ) : (
                  <span>Analyze</span>
                )}
              </SpringButton>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-3.5">
              <div
                className={`flex min-w-0 items-center gap-2.5 ${
                  isLocalMode ? 'opacity-35' : ''
                }`}
                title={isLocalMode ? 'Not needed for local video files' : undefined}
              >
                <Cookie className="h-4 w-4 shrink-0 text-[var(--text-3)]" />
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="type-sm-med text-[var(--text)]">Use browser cookies</span>
                    <span className="type-num text-[11px] text-[var(--text-3)]">
                      ({cookieSource === 'none' ? 'Disabled in Settings' : cookieSource})
                    </span>
                  </div>
                  <p className="type-xs text-[var(--text-3)]">
                    {isLocalMode
                      ? 'Disabled for local video files'
                      : cookieSource === 'none'
                      ? 'Select Chrome, Edge, or Firefox in Settings to pass session cookies'
                      : 'For members-only, age-restricted, or private content'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {detectedUrlPlatform && (
                  <span
                    data-testid="grab-detected-platform"
                    className="type-xs inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium"
                    style={{
                      color: 'var(--info-color)',
                      backgroundColor: 'var(--info-bg)',
                      borderColor: 'var(--info-border)',
                    }}
                  >
                    <span>Detected: {detectedUrlPlatform}</span>
                  </span>
                )}

                {dragActive && (
                  <SpringPresenceBox
                    initialScale={0.9}
                    initialY={4}
                    settleSeconds={0.32}
                    damping={0.72}
                  >
                    <span
                      data-testid="grab-drop-badge"
                      className="type-xs inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 font-medium"
                      style={{
                        color: 'var(--info-color)',
                        backgroundColor: 'var(--info-bg)',
                        borderColor: 'var(--info-border)',
                      }}
                    >
                      <Sparkles className="h-3 w-3" />
                      Release to inspect
                    </span>
                  </SpringPresenceBox>
                )}

                <SpringButton
                  type="button"
                  onClick={() => void handleChooseLocalVideo()}
                  className="seg-btn type-xs flex h-8 items-center gap-1.5 px-3 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5 text-[var(--text-2)]" />
                  <span>Upload video</span>
                </SpringButton>

                <SpringSwitch
                  checked={useCookies && !isLocalMode}
                  disabled={isLocalMode}
                  onToggle={() => !isLocalMode && onToggleCookies(!useCookies)}
                  ariaLabel="Toggle browser cookies for download"
                  title={
                    isLocalMode
                      ? 'Not needed for local video files'
                      : 'Attach browser cookies to access private or age-restricted streams'
                  }
                />
              </div>
            </div>
          </form>
        </div>
      </div>

      {/* 12-Col Bento Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Left 5 cols: Interactive Media Stage */}
        <div className="md:col-span-5">
          {metadata ? (
            <SpringPresenceBox
              key={metadata.url + metadata.title}
              initialScale={0.96}
              initialY={6}
              settleSeconds={0.42}
              damping={0.72}
              className="h-full"
            >
              <div
                data-testid="grab-preview-card"
                className="grabbit-card flex h-full flex-col justify-between p-5"
              >
                <div>
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-3)]">
                    {activeThumb ? (
                      <img
                        src={activeThumb}
                        alt={metadata.title}
                        referrerPolicy="no-referrer"
                        onError={() => {
                          if (thumbStage === 'primary' && metadata.fallbackThumbnailUrl) {
                            setThumbStage('fallback');
                          } else if (thumbStage !== 'generated') {
                            setThumbStage('generated');
                          }
                        }}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center p-4 text-center">
                        <Video className="mb-2 h-7 w-7 text-[var(--text-2)]" />
                        <span className="type-strong text-[var(--text)]">{metadata.domain}</span>
                      </div>
                    )}

                    <span
                      data-testid="grab-duration-badge"
                      className="type-num absolute right-2.5 bottom-2.5 rounded-lg border border-white/15 bg-[#0B0B0D]/90 px-2 py-0.5 text-[11px] text-white"
                    >
                      {metadata.durationFormatted}
                    </span>

                    <SpringButton
                      type="button"
                      onClick={() => {
                        setMetadata(null);
                        setTraceLogs([]);
                      }}
                      aria-label="Clear analyzed media"
                      title="Clear preview"
                      className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-[#0B0B0D]/90 text-white/85 hover:bg-[#19191E] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </SpringButton>
                  </div>

                  <div className="mt-3.5">
                    <h2 className="type-h1 leading-snug text-[var(--text)]">{metadata.title}</h2>
                    <div className="type-sm mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-2)]">
                      <span>{metadata.author}</span>
                      {viewText && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="type-num text-[var(--text-3)]">{viewText}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                  <span className="type-xs inline-flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2.5 py-1 text-[var(--text)]">
                    {metadata.platform}
                  </span>

                  {metadata.durationSource === 'exact' ? (
                    <span
                      className="type-xs inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium"
                      style={{
                        color: 'var(--ok-color)',
                        backgroundColor: 'var(--ok-bg)',
                        borderColor: 'var(--ok-border)',
                      }}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Exact metadata</span>
                    </span>
                  ) : (
                    <span
                      className="type-xs inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-medium"
                      style={{
                        color: 'var(--warn-color)',
                        backgroundColor: 'var(--warn-bg)',
                        borderColor: 'var(--warn-border)',
                      }}
                    >
                      <FlaskConical className="h-3.5 w-3.5" />
                      <span>Estimated duration</span>
                    </span>
                  )}
                </div>
              </div>
            </SpringPresenceBox>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDraggingFile(true);
              }}
              onDragLeave={() => setDraggingFile(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDraggingFile(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleLocalVideoFile(f);
              }}
              className="grabbit-card flex h-full min-h-[304px] flex-col items-center justify-center p-5 text-center"
            >
              <div className="flex h-full w-full flex-col items-center justify-center rounded-xl border border-dashed border-[var(--line-2)] px-4 py-7">
                <div
                  ref={iconRef}
                  className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)] will-change-transform"
                >
                  <Link2 className="h-5 w-5" />
                </div>
                <h2 className="type-h2 text-[var(--text)]">
                  {dragActive ? 'Release to inspect video' : 'Paste any link above or drop a local video'}
                </h2>
                <p className="type-xs mt-1.5 max-w-xs text-[var(--text-3)]">
                  YouTube · Instagram · TikTok · X · Reddit · Vimeo · 1,800+ sites
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <SpringButton
                    type="button"
                    onClick={() => void handleChooseLocalVideo()}
                    className="seg-btn type-sm-med h-9 px-3.5"
                  >
                    Choose video
                  </SpringButton>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right 7 cols: Resolution, Container & Action Footer */}
        <div className="grabbit-card flex flex-col justify-between gap-5 p-5 md:col-span-7">
          <div className="space-y-5">
            <div>
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="type-eyebrow text-[var(--text-3)]">Quality &amp; Resolution</span>
                <div className="flex items-center gap-2.5">
                  {metadata?.height && metadata.localFile && (
                    <span className="type-num text-[var(--text-3)]">
                      Source {metadata.width}×{metadata.height}
                    </span>
                  )}
                  {!isUsingRecommended && (
                    <SpringButton
                      type="button"
                      data-testid="grab-use-recommended"
                      onClick={applyRecommended}
                      className="type-xs rounded-md border px-2 py-0.5 font-medium"
                      style={{
                        color: 'var(--ok-color)',
                        backgroundColor: 'var(--ok-bg)',
                        borderColor: 'var(--ok-border)',
                      }}
                    >
                      Use recommended
                    </SpringButton>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {RESOLUTION_OPTIONS.map((opt) => {
                  const isDisabled = availability.disabled[opt.id];
                  const active = !isDisabled && resolution === opt.id;
                  const isRec = !isDisabled && recommended.resolution === opt.id;
                  return (
                    <SpringButton
                      key={opt.id}
                      type="button"
                      disabled={isDisabled}
                      title={availability.reasons[opt.id]}
                      onClick={() => handleSelectResolution(opt.id)}
                      aria-pressed={active}
                      className={`seg-btn flex min-h-[54px] flex-col items-start justify-center px-3 py-2 text-left ${
                        active ? 'active' : ''
                      }`}
                    >
                      <span className="type-strong flex items-center gap-1.5 whitespace-nowrap">
                        {opt.id === 'audio' && <Music className="h-3.5 w-3.5 text-[var(--text-3)]" />}
                        <span>{opt.label}</span>
                      </span>
                      {isRec && <span className="rec-label">Recommended</span>}
                    </SpringButton>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="type-eyebrow text-[var(--text-3)]">Container Format</span>
                <span className="type-xs text-[var(--text-3)]">
                  {resolution === 'audio' ? 'Audio formats' : 'Video containers'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {containers.map((fmt) => {
                  const active = container === fmt;
                  const isRec = recommended.container === fmt;
                  return (
                    <SpringButton
                      key={fmt}
                      type="button"
                      onClick={() => setContainer(fmt)}
                      aria-pressed={active}
                      className={`seg-btn flex min-h-[48px] flex-col items-center justify-center px-3 py-1.5 whitespace-nowrap ${
                        active ? 'active' : ''
                      }`}
                    >
                      <span className="type-strong">{fmt}</span>
                      {isRec && <span className="rec-label">Recommended</span>}
                    </SpringButton>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
            <div>
              <div className="type-num text-[13px] text-[var(--text)]">
                {metadata ? `Est. ${formatBytes(estimatedBytes)}` : 'No media loaded'}
              </div>
              <div className="type-xs mt-0.5 text-[var(--text-3)]">
                {metadata
                  ? `Source: ${metadata.domain}`
                  : 'Analyze a URL or load a file to enable export'}
              </div>
            </div>

            <SpringButton
              type="button"
              disabled={!metadata}
              title={!metadata ? 'Analyze a URL or load a video first' : `Download as ${container}`}
              onClick={() =>
                metadata &&
                onStartDownload({
                  metadata,
                  resolution,
                  container,
                  useCookies: useCookies && !isLocalMode,
                  estimatedBytes,
                  traceLogs,
                })
              }
              className="grabbit-btn-accent type-strong flex h-11 items-center gap-2 rounded-lg px-5 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              <span>Download</span>
            </SpringButton>
          </div>
        </div>
      </div>
    </div>
  );
});
GrabView.displayName = 'GrabView';
