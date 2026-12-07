import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Loader2,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useDragDropSpring } from '../hooks/useSprings';
import { backendBridge } from '../services/backendBridge';
import type {
  ConcreteHardware,
  MuxAudioBitrate,
  MuxAudioFormat,
  MuxAudioTrackChoice,
  MuxCodec,
  MuxConfig,
  MuxContainer,
  MuxFile,
  MuxHardware,
  MuxOutputMode,
  MuxResolution,
} from '../types/grabbit';
import {
  detectMuxFileKind,
  estimateMuxBytes,
  formatBytes,
  formatSavingsPctBadge,
  getAudioBitrateAvailability,
  getCrfHint,
  getEncoderString,
  getMuxContainerAvailability,
  getMuxHardwareAvailability,
  getMuxResolutionAvailability,
  getRecommendedMuxSettings,
  isLosslessAudioFormat,
  resolveConcreteHardware,
} from '../utils/mediaLogic';
import { ProgressBar } from './ProgressBar';
import { SpringButton, SpringPresenceBox, SpringSpinner, SpringSwitch } from './SpringControls';

const MAX_BATCH_MEDIA = 12;

const OUTPUT_MODES: Array<{ id: MuxOutputMode; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'video-audio', label: 'Video + Audio', Icon: Film },
  { id: 'audio-only', label: 'Audio Only', Icon: Music },
  { id: 'video-only', label: 'Video Only', Icon: VolumeX },
];

const AUDIO_FORMATS: MuxAudioFormat[] = ['MP3', 'AAC', 'FLAC', 'WAV', 'OPUS', 'M4A'];
const AUDIO_BITRATES: Array<{ id: MuxAudioBitrate; label: string }> = [
  { id: '320', label: '320 kbps' },
  { id: '256', label: '256 kbps' },
  { id: '192', label: '192 kbps' },
  { id: '128', label: '128 kbps' },
  { id: 'lossless', label: 'Lossless' },
];

const CODEC_OPTIONS: Array<{ id: MuxCodec; label: string }> = [
  { id: 'h264', label: 'H.264' },
  { id: 'hevc', label: 'HEVC x265' },
  { id: 'av1', label: 'AV1' },
  { id: 'vp9', label: 'VP9' },
  { id: 'vp8', label: 'VP8' },
  { id: 'prores', label: 'ProRes' },
  { id: 'mpeg4', label: 'MPEG-4' },
];

const CONTAINER_OPTIONS: MuxContainer[] = ['MP4', 'MKV', 'MOV', 'WEBM', 'AVI', 'FLV'];

const RESOLUTION_OPTIONS: Array<{ id: MuxResolution; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '4K', label: '4K' },
  { id: '1440p', label: '1440p' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
];

interface MuxViewProps {
  defaultVideoContainer: MuxContainer;
  defaultVideoCodec: MuxCodec;
  defaultAudioFormat: MuxAudioFormat;
  defaultHardware: MuxHardware;
  isWindowDragging: boolean;
  isWorking: boolean;
  onInspectingChange?: (inspecting: boolean) => void;
  onTriggerDeleteWave: () => void;
  onStartMux: (files: MuxFile[], config: MuxConfig, estimatedTotalBytes: number) => void;
  onNotify: (title: string, detail?: string, tone?: 'accent' | 'success' | 'warn' | 'danger') => void;
}

export const MuxView: React.FC<MuxViewProps> = React.memo(({
  defaultVideoContainer,
  defaultVideoCodec,
  defaultAudioFormat,
  defaultHardware,
  isWindowDragging,
  isWorking,
  onInspectingChange,
  onTriggerDeleteWave,
  onStartMux,
  onNotify,
}) => {
  const isTauri = backendBridge.isTauri();
  const [files, setFiles] = useState<MuxFile[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [inspecting, setInspecting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [hwCaps, setHwCaps] = useState<Record<ConcreteHardware, boolean>>({
    nvenc: isTauri,
    qsv: isTauri,
    amf: isTauri,
    cpu: true,
  });

  const [config, setConfig] = useState<MuxConfig>({
    outputMode: 'video-audio',
    compressEnabled: false,
    resolution: 'original',
    codec: defaultVideoCodec,
    container: defaultVideoContainer,
    hardware: defaultHardware,
    crf: 23,
    audioFormat: defaultAudioFormat,
    audioBitrate: isLosslessAudioFormat(defaultAudioFormat) ? 'lossless' : '256',
    audioTrack: 'track-1',
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inspectSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      inspectSeqRef.current += 1;
      onInspectingChange?.(false);
    };
  }, [onInspectingChange]);

  useEffect(() => {
    onInspectingChange?.(inspecting);
  }, [inspecting, onInspectingChange]);

  useEffect(() => {
    setConfig((prev) => ({
      ...prev,
      container: defaultVideoContainer,
      codec: defaultVideoCodec,
      audioFormat: defaultAudioFormat,
      hardware: defaultHardware,
      audioBitrate: isLosslessAudioFormat(defaultAudioFormat)
        ? 'lossless'
        : prev.audioBitrate === 'lossless'
        ? '256'
        : prev.audioBitrate,
    }));
  }, [defaultVideoContainer, defaultVideoCodec, defaultAudioFormat, defaultHardware]);

  useEffect(() => {
    let cancelled = false;
    void backendBridge.getHardwareCapabilities().then((caps) => {
      if (!cancelled) setHwCaps(caps);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const file = files[activeIndex] ?? files[0] ?? null;
  const dragActive = dragging || isWindowDragging;
  const { containerRef, frameRef, iconRef, triggerDropImpact } = useDragDropSpring(dragActive);

  useEffect(() => {
    if (file?.isAudioOnly && config.outputMode !== 'audio-only') {
      setConfig((prev) => ({ ...prev, outputMode: 'audio-only' }));
    }
  }, [file?.isAudioOnly, config.outputMode]);

  const hwAvailability = useMemo(
    () => getMuxHardwareAvailability(config.codec, hwCaps, isTauri),
    [config.codec, hwCaps, isTauri]
  );
  const containerAvailability = useMemo(
    () => getMuxContainerAvailability(config.codec),
    [config.codec]
  );
  const resAvailability = useMemo(() => getMuxResolutionAvailability(file), [file]);
  const bitrateAvailability = useMemo(
    () => getAudioBitrateAvailability(config.audioFormat),
    [config.audioFormat]
  );
  const recommended = useMemo(
    () => getRecommendedMuxSettings(file, hwCaps),
    [file, hwCaps]
  );

  useEffect(() => {
    if (hwAvailability.disabled[config.hardware]) {
      setConfig((prev) => ({ ...prev, hardware: hwAvailability.preferredAvailable }));
    }
  }, [hwAvailability.disabled, hwAvailability.preferredAvailable, config.hardware]);

  useEffect(() => {
    if (containerAvailability.disabled[config.container]) {
      setConfig((prev) => ({ ...prev, container: containerAvailability.preferredAvailable }));
    }
  }, [containerAvailability.disabled, containerAvailability.preferredAvailable, config.container]);

  useEffect(() => {
    if (!file) return;
    if (resAvailability.disabled[config.resolution]) {
      setConfig((prev) => ({ ...prev, resolution: resAvailability.highestAvailable }));
    }
  }, [file, resAvailability.disabled, resAvailability.highestAvailable, config.resolution]);

  useEffect(() => {
    if (bitrateAvailability.disabled[config.audioBitrate]) {
      setConfig((prev) => ({ ...prev, audioBitrate: bitrateAvailability.preferredAvailable }));
    }
  }, [bitrateAvailability.disabled, bitrateAvailability.preferredAvailable, config.audioBitrate]);

  useEffect(() => {
    if (config.outputMode === 'audio-only' && config.audioTrack === 'all') {
      setConfig((prev) => ({ ...prev, audioTrack: 'track-1' }));
    }
  }, [config.outputMode, config.audioTrack]);

  const applyRecommended = () => {
    setConfig((prev) => ({
      ...prev,
      outputMode: recommended.outputMode,
      container: recommended.container,
      codec: recommended.codec,
      hardware: recommended.hardware,
      audioFormat: recommended.audioFormat,
      audioBitrate: recommended.audioBitrate,
      resolution: recommended.resolution,
      compressEnabled: recommended.compressEnabled,
      crf: 23,
    }));
    onNotify(
      'Recommended settings applied',
      recommended.outputMode === 'audio-only'
        ? `${recommended.audioFormat} (${recommended.audioBitrate === 'lossless' ? 'Lossless' : `${recommended.audioBitrate} kbps`})`
        : `${recommended.container} · ${recommended.codec.toUpperCase()}`,
      'accent'
    );
  };

  const handleIncomingPaths = async (paths: string[], append = false) => {
    if (paths.length === 0) return;
    const validPaths = paths.filter((p) => detectMuxFileKind(p) !== null);
    if (validPaths.length === 0) {
      onNotify(
        'Unsupported media file',
        'Select or drop a valid video or audio file (MP4, MKV, MOV, WEBM, AVI, FLV, MP3, FLAC, WAV).',
        'warn'
      );
      return;
    }

    const reqId = ++inspectSeqRef.current;
    triggerDropImpact();
    setInspecting(true);
    try {
      const capped = validPaths.slice(0, MAX_BATCH_MEDIA);
      const inspected = await Promise.all(
        capped.map(async (p, idx) => {
          const info = await backendBridge.inspectLocalMediaForMuxByPath(p);
          return {
            ...info,
            id: info.id || `mux-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          };
        })
      );
      if (reqId !== inspectSeqRef.current) return;

      setFiles((prev) => {
        const merged = append ? [...prev, ...inspected] : inspected;
        return merged.slice(0, MAX_BATCH_MEDIA);
      });
      if (!append) setActiveIndex(0);

      onNotify(
        inspected.length === 1 ? 'Media inspected' : `${inspected.length} files queued`,
        inspected.length === 1
          ? `${inspected[0].name} (${inspected[0].durationFormatted})`
          : 'Ready for Mux export',
        'success'
      );
    } catch (err) {
      if (reqId !== inspectSeqRef.current) return;
      const msg = err instanceof Error ? err.message : validPaths[0] || 'Invalid file';
      onNotify('Inspection failed', msg, 'danger');
    } finally {
      if (reqId === inspectSeqRef.current) {
        setInspecting(false);
      }
    }
  };

  const handleChooseFiles = async (append = false) => {
    if (backendBridge.isTauri()) {
      try {
        const picked = await backendBridge.pickLocalFiles({
          title: 'Choose video or audio file(s)',
          multiple: true,
          filters: [
            {
              name: 'Media files',
              extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'flv', 'm4v', 'mp3', 'flac', 'wav', 'aac', 'm4a', 'opus', 'ogg'],
            },
          ],
        });
        if (picked && picked.length > 0) {
          await handleIncomingPaths(picked, append);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not open file dialog.';
        onNotify('File picker failed', msg, 'danger');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleIncomingPathsRef = useRef(handleIncomingPaths);
  handleIncomingPathsRef.current = handleIncomingPaths;
  const hasFilesRef = useRef(files.length > 0);
  hasFilesRef.current = files.length > 0;

  useEffect(() => {
    if (!backendBridge.isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void backendBridge
      .listenTauriFileDrop(
        (paths) => {
          void handleIncomingPathsRef.current(paths, hasFilesRef.current);
        },
        (hovering) => setDragging(hovering)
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

  const handleIncomingFiles = async (incoming: File[], append = false) => {
    if (incoming.length === 0) return;
    const validIncoming = incoming.filter(
      (f) =>
        detectMuxFileKind(f.name) !== null ||
        f.type.startsWith('video/') ||
        f.type.startsWith('audio/')
    );
    if (validIncoming.length === 0) {
      onNotify(
        'Unsupported media file',
        'Select or drop a valid video or audio file (MP4, MKV, MOV, WEBM, MP3, FLAC, WAV).',
        'warn'
      );
      return;
    }

    const reqId = ++inspectSeqRef.current;
    triggerDropImpact();
    setInspecting(true);
    try {
      const capped = validIncoming.slice(0, MAX_BATCH_MEDIA);
      const inspected = await Promise.all(
        capped.map(async (f, idx) => {
          const info = await backendBridge.inspectLocalMediaForMux(f);
          return {
            ...info,
            id: info.id || `mux-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          };
        })
      );
      if (reqId !== inspectSeqRef.current) return;

      setFiles((prev) => {
        const merged = append ? [...prev, ...inspected] : inspected;
        return merged.slice(0, MAX_BATCH_MEDIA);
      });
      if (!append) setActiveIndex(0);

      onNotify(
        inspected.length === 1 ? 'Media inspected' : `${inspected.length} files queued`,
        inspected.length === 1
          ? `${inspected[0].name} (${inspected[0].durationFormatted})`
          : 'Ready for Mux export',
        'success'
      );
    } catch {
      if (reqId !== inspectSeqRef.current) return;
      onNotify('Inspection failed', validIncoming[0]?.name || 'Invalid file', 'danger');
    } finally {
      if (reqId === inspectSeqRef.current) {
        setInspecting(false);
      }
    }
  };

  const removeFileAt = (idx: number) => {
    onTriggerDeleteWave();
    const nextLength = Math.max(0, files.length - 1);
    setFiles((prev) => prev.filter((_, i) => i !== idx));
    setActiveIndex((cur) => {
      if (nextLength === 0) return 0;
      if (cur > idx) return cur - 1;
      return Math.min(cur, nextLength - 1);
    });
  };

  const concreteHw = resolveConcreteHardware(config.hardware, hwCaps);
  const activeEncoder = getEncoderString(config.codec, concreteHw);
  const totalSourceBytes = useMemo(
    () => files.reduce((sum, item) => sum + item.sizeBytes, 0),
    [files]
  );
  const estimatedTotalBytes = useMemo(
    () => files.reduce((sum, item) => sum + estimateMuxBytes(item, config, hwCaps), 0),
    [files, config, hwCaps]
  );
  const deltaBytes = totalSourceBytes - estimatedTotalBytes;
  const pctBadge = file ? formatSavingsPctBadge(totalSourceBytes, estimatedTotalBytes) : '—';
  const outputBarPct =
    totalSourceBytes > 0
      ? Math.min(100, Math.max(8, Math.round((estimatedTotalBytes / totalSourceBytes) * 100)))
      : 0;
  const crfHint = getCrfHint(config.crf);

  const track1Label = file?.audioTracks?.[0]?.label || 'Default / Track 1';
  const track2Label = file?.audioTracks?.[1]?.label || 'Track 2';
  const track3Label = file?.audioTracks?.[2]?.label || 'Track 3';

  const trackOptions = useMemo<Array<{ id: MuxAudioTrackChoice; label: string }>>(
    () => [
      { id: 'track-1', label: track1Label },
      { id: 'track-2', label: track2Label },
      { id: 'track-3', label: track3Label },
      { id: 'all', label: 'All Tracks' },
    ],
    [track1Label, track2Label, track3Label]
  );

  const isAudioOnlyOutput = config.outputMode === 'audio-only';
  const isVideoOnlyMuted = config.outputMode === 'video-only';
  const isSourceAudioOnly = Boolean(file?.isAudioOnly);

  const isUsingRecommended = isAudioOnlyOutput
    ? config.outputMode === recommended.outputMode &&
      config.audioFormat === recommended.audioFormat &&
      config.audioBitrate === recommended.audioBitrate
    : config.outputMode === recommended.outputMode &&
      config.container === recommended.container &&
      config.codec === recommended.codec &&
      config.hardware === recommended.hardware &&
      config.compressEnabled === recommended.compressEnabled &&
      config.resolution === recommended.resolution;

  const resolvedBadge = isAudioOnlyOutput
    ? `${config.audioFormat} · ${
        isLosslessAudioFormat(config.audioFormat) ? 'Lossless' : `${config.audioBitrate}k`
      }`
    : `${config.container} · ${activeEncoder}${
        config.compressEnabled ? ` · CRF ${config.crf}` : ' · Remux / Clean'
      }`;

  const ctaLabel = isAudioOnlyOutput
    ? files.length > 1
      ? `Extract Audio (${files.length})`
      : 'Extract Audio'
    : config.compressEnabled
    ? files.length > 1
      ? `Compress & Mux (${files.length})`
      : 'Compress & Mux'
    : files.length > 1
    ? `Mux (${files.length})`
    : 'Mux Video';

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5 pb-4">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left 5 cols: Drop Stage + Metadata Bento */}
        <div className="lg:col-span-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="video/*,audio/*,.mkv,.mov,.mp4,.webm,.avi,.flv,.m4v,.mp3,.m4a,.wav,.flac,.opus,.aac,.ogg"
            aria-label="Upload video or audio files for Mux"
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files || []);
              if (picked.length > 0) void handleIncomingFiles(picked, files.length > 0);
              e.target.value = '';
            }}
          />

          {!file ? (
            <div
              ref={containerRef}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const dropped = Array.from(e.dataTransfer.files || []);
                if (dropped.length > 0) void handleIncomingFiles(dropped, false);
              }}
              className="grabbit-card flex min-h-[396px] flex-col p-5"
            >
              <div
                ref={frameRef}
                className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--line-2)] p-6 text-center"
              >
                <div
                  ref={iconRef}
                  className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--surface-3)] text-[var(--text-2)] will-change-transform"
                >
                  {inspecting ? (
                    <SpringSpinner>
                      <Loader2 className="h-5 w-5 text-[var(--accent)]" />
                    </SpringSpinner>
                  ) : (
                    <Upload className="h-5 w-5" />
                  )}
                </div>

                {dragActive && (
                  <SpringPresenceBox
                    initialScale={0.9}
                    initialY={4}
                    settleSeconds={0.32}
                    damping={0.72}
                    className="mb-2"
                  >
                    <span
                      data-testid="mux-drop-badge"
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

                <p className="type-h2 text-[var(--text)]">
                  {inspecting ? 'Inspecting streams & duration…' : 'Drop video or audio file(s)'}
                </p>
                <p className="type-xs mt-1 text-[var(--text-3)]">
                  MP4 · MKV · MOV · WEBM · AVI · FLV · MP3 · FLAC · WAV
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <SpringButton
                    type="button"
                    disabled={inspecting}
                    onClick={() => void handleChooseFiles(false)}
                    className="seg-btn type-sm-med h-9 px-3.5"
                  >
                    Choose file(s)
                  </SpringButton>
                </div>
              </div>
            </div>
          ) : (
            <SpringPresenceBox
              key={file.id || file.name}
              initialScale={0.96}
              initialY={6}
              settleSeconds={0.42}
              damping={0.72}
              className="h-full"
            >
              <div
                ref={containerRef}
                data-testid="mux-file-card"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const dropped = Array.from(e.dataTransfer.files || []);
                  if (dropped.length > 0) void handleIncomingFiles(dropped, true);
                }}
                className="grabbit-card flex min-h-[396px] flex-col justify-between p-5"
              >
                <div>
                  <div ref={frameRef} className="rounded-xl border border-dashed border-transparent">
                    <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-3)]">
                      <img
                        src={file.thumbnailUrl}
                        alt={file.name}
                        className="h-full w-full object-cover"
                      />
                      <span
                        data-testid="mux-duration-badge"
                        className="type-num absolute right-2.5 bottom-2.5 rounded-lg border border-white/15 bg-[#0B0B0D]/90 px-2 py-0.5 text-[11px] text-white"
                      >
                        {file.durationFormatted}
                      </span>
                    </div>

                    <div className="mt-3.5 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="type-strong truncate text-[var(--text)]" title={file.name}>
                          {file.name}
                        </p>
                        <p className="type-num mt-0.5 truncate text-[var(--text-3)]" title={file.path}>
                          {file.isAudioOnly
                            ? `${file.codec} Audio`
                            : `${file.width}×${file.height}`}
                          {files.length > 1 ? ` · ${files.length} items queued` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <SpringButton
                          type="button"
                          onClick={() => void handleChooseFiles(true)}
                          aria-label="Add more media"
                          title="Add more video or audio files"
                          className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                        >
                          <Plus className="h-4 w-4" />
                        </SpringButton>
                        <SpringButton
                          type="button"
                          onClick={() => {
                            onTriggerDeleteWave();
                            setFiles([]);
                            setActiveIndex(0);
                          }}
                          aria-label="Remove loaded media"
                          title="Clear loaded files"
                          className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </SpringButton>
                      </div>
                    </div>

                    {files.length > 1 && (
                      <div className="grabbit-scroll mt-3 max-h-[116px] space-y-1.5 overflow-y-auto border-t border-[var(--line)] pt-3">
                        {files.map((item, idx) => (
                          <div
                            key={item.id || `${item.name}-${idx}`}
                            onClick={() => setActiveIndex(idx)}
                            className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                              idx === activeIndex
                                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                                : 'border-[var(--line)] bg-[var(--surface-3)] hover:border-[var(--line-2)]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="type-xs truncate text-[var(--text)]">{item.name}</p>
                              <p className="type-num text-[11px] text-[var(--text-3)]">
                                {item.isAudioOnly ? item.codec : `${item.width}×${item.height}`} ·{' '}
                                {item.durationFormatted} · {formatBytes(item.sizeBytes)}
                              </p>
                            </div>
                            <SpringButton
                              type="button"
                              aria-label={`Remove ${item.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                removeFileAt(idx);
                              }}
                              className="rounded p-1 text-[var(--text-3)] hover:text-[#F87171]"
                            >
                              <X className="h-3 w-3" />
                            </SpringButton>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-3.5">
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">
                      {files.length > 1 ? 'Total Size' : 'Size'}
                    </span>
                    <span className="type-num mt-0.5 block text-[var(--text)]">
                      {formatBytes(totalSourceBytes)}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">Duration</span>
                    <span
                      data-testid="mux-duration-value"
                      className="type-num mt-0.5 block text-[var(--text)]"
                    >
                      {file.durationFormatted}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">Source Codec</span>
                    <span className="type-num mt-0.5 block text-[var(--text)]">{file.codec}</span>
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">
                      {file.isAudioOnly ? 'Audio Channels' : 'Frame rate'}
                    </span>
                    <span className="type-num mt-0.5 block text-[var(--text)]">
                      {file.isAudioOnly
                        ? file.audioTracks?.[0]?.channels || 'Stereo'
                        : `${file.fps} fps`}
                    </span>
                  </div>
                </div>
              </div>
            </SpringPresenceBox>
          )}
        </div>

        {/* Right 7 cols: Mux Controls + Output Estimation */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          <div className={`grabbit-card space-y-4 p-5 ${isWorking ? 'grabbit-aurora-edge' : ''}`}>
            {/* Output Mode Selector + Use Recommended */}
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="type-eyebrow text-[var(--text-3)]">Output Mode</span>
                {!isUsingRecommended && (
                  <SpringButton
                    type="button"
                    data-testid="mux-use-recommended"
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
              <div className="grid grid-cols-3 gap-2">
                {OUTPUT_MODES.map((m) => {
                  const Icon = m.Icon;
                  const isDisabled = isSourceAudioOnly && m.id !== 'audio-only';
                  const active = config.outputMode === m.id;
                  const isRec = !isDisabled && recommended.outputMode === m.id;
                  return (
                    <SpringButton
                      key={m.id}
                      type="button"
                      disabled={isDisabled}
                      title={
                        isDisabled
                          ? 'Video output unavailable for audio-only source files'
                          : undefined
                      }
                      onClick={() => setConfig((c) => ({ ...c, outputMode: m.id }))}
                      aria-pressed={active}
                      data-testid={`mux-mode-${m.id}`}
                      className={`seg-btn flex min-h-[48px] flex-col items-center justify-center px-2.5 py-1.5 whitespace-nowrap ${
                        active ? 'active' : ''
                      }`}
                    >
                      <span className="type-strong flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{m.label}</span>
                      </span>
                      {isRec && <span className="rec-label">Recommended</span>}
                    </SpringButton>
                  );
                })}
              </div>
            </div>

            {isAudioOnlyOutput ? (
              <>
                {/* Audio Format Pills */}
                <div>
                  <span className="type-eyebrow mb-2 block text-[var(--text-3)]">Audio Format</span>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {AUDIO_FORMATS.map((fmt) => {
                      const active = config.audioFormat === fmt;
                      const isRec = recommended.audioFormat === fmt;
                      return (
                        <SpringButton
                          key={fmt}
                          type="button"
                          onClick={() =>
                            setConfig((c) => ({
                              ...c,
                              audioFormat: fmt,
                              audioBitrate: isLosslessAudioFormat(fmt)
                                ? 'lossless'
                                : c.audioBitrate === 'lossless'
                                ? '256'
                                : c.audioBitrate,
                            }))
                          }
                          aria-pressed={active}
                          className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 whitespace-nowrap ${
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

                {/* Audio Bitrate / Quality Pills */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="type-eyebrow text-[var(--text-3)]">Audio Bitrate</span>
                    <span className="type-xs text-[var(--text-3)]">
                      {isLosslessAudioFormat(config.audioFormat)
                        ? `${config.audioFormat} exports uncompressed / lossless`
                        : 'CBR / VBR target'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                    {AUDIO_BITRATES.map((br) => {
                      const isDisabled = bitrateAvailability.disabled[br.id];
                      const active = !isDisabled && config.audioBitrate === br.id;
                      const isRec =
                        !isDisabled &&
                        (isLosslessAudioFormat(config.audioFormat)
                          ? br.id === 'lossless'
                          : br.id === '256');
                      return (
                        <SpringButton
                          key={br.id}
                          type="button"
                          disabled={isDisabled}
                          title={
                            isDisabled
                              ? isLosslessAudioFormat(config.audioFormat)
                                ? `${config.audioFormat} is lossless`
                                : 'Lossless requires FLAC or WAV'
                              : undefined
                          }
                          onClick={() => setConfig((c) => ({ ...c, audioBitrate: br.id }))}
                          aria-pressed={active}
                          className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 font-medium whitespace-nowrap ${
                            active ? 'active text-[var(--text)]' : ''
                          }`}
                        >
                          <span className="type-xs font-medium">{br.label}</span>
                          {isRec && <span className="rec-label">Recommended</span>}
                        </SpringButton>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Container Format */}
                <div>
                  <span className="type-eyebrow mb-2 block text-[var(--text-3)]">
                    Container Format
                  </span>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                    {CONTAINER_OPTIONS.map((cnt) => {
                      const isDisabled = containerAvailability.disabled[cnt];
                      const active = !isDisabled && config.container === cnt;
                      const isRec = !isDisabled && recommended.container === cnt;
                      return (
                        <SpringButton
                          key={cnt}
                          type="button"
                          disabled={isDisabled}
                          title={containerAvailability.reasons[cnt]}
                          onClick={() => setConfig((c) => ({ ...c, container: cnt }))}
                          aria-pressed={active}
                          className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 whitespace-nowrap ${
                            active ? 'active' : ''
                          }`}
                        >
                          <span className="type-strong">{cnt}</span>
                          {isRec && <span className="rec-label">Recommended</span>}
                        </SpringButton>
                      );
                    })}
                  </div>
                </div>

                {/* Video Codec */}
                <div>
                  <span className="type-eyebrow mb-2 block text-[var(--text-3)]">Video Codec</span>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {CODEC_OPTIONS.map((codec) => {
                      const active = config.codec === codec.id;
                      const isRec = recommended.codec === codec.id;
                      return (
                        <SpringButton
                          key={codec.id}
                          type="button"
                          onClick={() => setConfig((c) => ({ ...c, codec: codec.id }))}
                          aria-pressed={active}
                          className={`seg-btn flex min-h-[48px] flex-col items-start justify-center px-3 py-1.5 text-left whitespace-nowrap ${
                            active ? 'active' : ''
                          }`}
                        >
                          <span className="type-strong">{codec.label}</span>
                          {isRec && <span className="rec-label">Recommended</span>}
                        </SpringButton>
                      );
                    })}
                  </div>
                </div>

                {/* Hardware Acceleration */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="type-eyebrow text-[var(--text-3)]">
                      Hardware Acceleration
                    </span>
                    <span className="type-num text-[11px] text-[var(--text-3)]">
                      Encoder: {activeEncoder}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {(
                      [
                        { id: 'auto', label: 'Auto GPU' },
                        { id: 'nvenc', label: 'NVENC' },
                        { id: 'qsv', label: 'QuickSync' },
                        { id: 'amf', label: 'AMF' },
                        { id: 'cpu', label: 'CPU' },
                      ] as Array<{ id: MuxHardware; label: string }>
                    ).map((hw) => {
                      const isDisabled = hwAvailability.disabled[hw.id];
                      const active = !isDisabled && config.hardware === hw.id;
                      const isRec = !isDisabled && hwAvailability.preferredAvailable === hw.id;
                      return (
                        <SpringButton
                          key={hw.id}
                          type="button"
                          disabled={isDisabled}
                          title={hwAvailability.reasons[hw.id]}
                          onClick={() => setConfig((c) => ({ ...c, hardware: hw.id }))}
                          aria-pressed={active}
                          className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 whitespace-nowrap ${
                            active ? 'active' : ''
                          }`}
                        >
                          <span className="type-strong">{hw.label}</span>
                          {isRec && <span className="rec-label">Recommended</span>}
                        </SpringButton>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {/* Audio Track / Version Selector */}
            <div
              className={isVideoOnlyMuted ? 'opacity-35' : ''}
              title={isVideoOnlyMuted ? 'Audio tracks are muted in Video Only mode' : undefined}
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="type-eyebrow flex items-center gap-1.5 text-[var(--text-3)]">
                  <Volume2 className="h-3 w-3" />
                  Audio Track / Version
                </span>
                <span className="type-xs text-[var(--text-3)]">
                  {isVideoOnlyMuted
                    ? 'Muted (-an)'
                    : file?.audioTracks?.length
                    ? `${file.audioTracks.length} track(s) inspected`
                    : 'FFmpeg stream map'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {trackOptions.map((tr) => {
                  const isDisabled =
                    isVideoOnlyMuted || (isAudioOnlyOutput && tr.id === 'all');
                  const active = !isDisabled && config.audioTrack === tr.id;
                  return (
                    <SpringButton
                      key={tr.id}
                      type="button"
                      disabled={isDisabled}
                      title={
                        isVideoOnlyMuted
                          ? 'Muted in Video Only mode'
                          : isAudioOnlyOutput && tr.id === 'all'
                          ? 'Select a single track for Audio Only export'
                          : tr.label
                      }
                      onClick={() => setConfig((c) => ({ ...c, audioTrack: tr.id }))}
                      aria-pressed={active}
                      className={`seg-btn type-xs h-9 truncate px-2.5 font-medium ${
                        active ? 'active text-[var(--text)]' : ''
                      }`}
                    >
                      {tr.label}
                    </SpringButton>
                  );
                })}
              </div>
            </div>

            {/* Optional Video Compression Toggle + Revealed CRF / Downscale Controls */}
            {!isAudioOnlyOutput && (
              <div className="border-t border-[var(--line)] pt-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="type-strong text-[var(--text)]">Compress Video</span>
                      {recommended.compressEnabled && (
                        <span className="rec-label">Recommended for large file</span>
                      )}
                    </div>
                    <span className="type-xs text-[var(--text-3)]">
                      {config.compressEnabled
                        ? 'Re-encoding with custom CRF quality and optional downscaling'
                        : 'Clean container/codec muxing without heavy compression'}
                    </span>
                  </div>
                  <SpringSwitch
                    checked={config.compressEnabled}
                    onToggle={() =>
                      setConfig((c) => ({ ...c, compressEnabled: !c.compressEnabled }))
                    }
                    ariaLabel="Toggle video compression options"
                  />
                </div>

                {config.compressEnabled && (
                  <SpringPresenceBox
                    initialScale={0.98}
                    initialY={4}
                    settleSeconds={0.34}
                    damping={0.82}
                    className="mt-4 space-y-4 border-t border-[var(--line)] pt-4"
                  >
                    <div>
                      <div className="mb-2 flex items-center justify-between">
                        <span className="type-eyebrow text-[var(--text-3)]">
                          Resolution Downscale
                        </span>
                        {file && (
                          <span className="type-num text-[var(--text-3)]">
                            Source {file.width}×{file.height}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                        {RESOLUTION_OPTIONS.map((res) => {
                          const isDisabled = resAvailability.disabled[res.id];
                          const active = !isDisabled && config.resolution === res.id;
                          const isRec = !isDisabled && recommended.resolution === res.id;
                          return (
                            <SpringButton
                              key={res.id}
                              type="button"
                              disabled={isDisabled}
                              title={resAvailability.reasons[res.id]}
                              onClick={() => setConfig((c) => ({ ...c, resolution: res.id }))}
                              aria-pressed={active}
                              className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 whitespace-nowrap ${
                                active ? 'active' : ''
                              }`}
                            >
                              <span className="type-strong">{res.label}</span>
                              {isRec && <span className="rec-label">Recommended</span>}
                            </SpringButton>
                          );
                        })}
                      </div>
                    </div>

                    <div
                      className={config.codec === 'prores' ? 'opacity-35' : ''}
                      title={
                        config.codec === 'prores'
                          ? 'ProRes uses fixed studio profile quality instead of CRF'
                          : undefined
                      }
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <label htmlFor="mux-crf-slider" className="type-eyebrow text-[var(--text-3)]">
                          Quality (CRF)
                        </label>
                        <div className="flex items-center gap-2">
                          <span className="type-xs text-[var(--text-2)] capitalize">
                            {config.codec === 'prores' ? 'Studio 422 HQ' : crfHint.replace('-', ' ')}
                          </span>
                          <span className="type-num rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2 py-0.5 text-[var(--text)]">
                            {config.crf}
                          </span>
                        </div>
                      </div>
                      <input
                        id="mux-crf-slider"
                        type="range"
                        min={16}
                        max={34}
                        step={1}
                        disabled={config.codec === 'prores'}
                        value={config.crf}
                        onChange={(e) => setConfig((c) => ({ ...c, crf: Number(e.target.value) }))}
                        className="grabbit-slider"
                      />
                      <div className="type-num mt-1.5 flex justify-between text-[11px] text-[var(--text-3)]">
                        <span>16 Near-Lossless</span>
                        <span>23 Balanced (Recommended)</span>
                        <span>34 Tiny</span>
                      </div>
                    </div>
                  </SpringPresenceBox>
                )}
              </div>
            )}
          </div>

          {/* Estimated Output Comparison Card */}
          <div className="grabbit-card p-5">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-[var(--text-3)]" />
                <span className="type-strong text-[var(--text)]">Estimated Output</span>
                {file && (
                  <span
                    data-testid="mux-savings-badge"
                    className="type-num rounded-lg border px-2 py-0.5 font-medium"
                    style={{
                      color: deltaBytes >= 0 ? 'var(--ok-color)' : 'var(--warn-color)',
                      backgroundColor: deltaBytes >= 0 ? 'var(--ok-bg)' : 'var(--warn-bg)',
                      borderColor: deltaBytes >= 0 ? 'var(--ok-border)' : 'var(--warn-border)',
                    }}
                  >
                    {pctBadge}
                  </span>
                )}
              </div>
              <span className="type-num rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2 py-0.5 text-[var(--text-2)]">
                {resolvedBadge}
              </span>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex justify-between text-[var(--text-3)]">
                  <span className="type-xs">Source</span>
                  <span className="type-num">{file ? formatBytes(totalSourceBytes) : '—'}</span>
                </div>
                <ProgressBar
                  progress={file ? 100 : 0}
                  status="running"
                  variant="compare"
                  tone="source"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[var(--text-2)]">
                  <span className="type-xs">Output</span>
                  <span className="type-num text-[var(--text)]">
                    {file ? formatBytes(estimatedTotalBytes) : '—'}
                  </span>
                </div>
                <ProgressBar
                  progress={file ? outputBarPct : 0}
                  status="completed"
                  variant="compare"
                  tone="output"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
              <div>
                {file ? (
                  deltaBytes >= 0 ? (
                    <span className="type-sm-med" style={{ color: 'var(--ok-color)' }}>
                      Saves {formatBytes(deltaBytes)}
                    </span>
                  ) : (
                    <span className="type-sm-med" style={{ color: 'var(--warn-color)' }}>
                      Adds {formatBytes(Math.abs(deltaBytes))}
                    </span>
                  )
                ) : (
                  <span className="type-sm text-[var(--text-3)]">
                    Load a video or audio file to calculate output
                  </span>
                )}
              </div>

              <SpringButton
                type="button"
                disabled={files.length === 0}
                title={files.length === 0 ? 'Load at least one video or audio file first' : ctaLabel}
                onClick={() => files.length > 0 && onStartMux(files, config, estimatedTotalBytes)}
                className="grabbit-btn-accent type-strong flex h-10 items-center gap-2 rounded-lg px-5 whitespace-nowrap"
              >
                {isAudioOnlyOutput ? <Music className="h-4 w-4" /> : <Film className="h-4 w-4" />}
                <span>{ctaLabel}</span>
              </SpringButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
MuxView.displayName = 'MuxView';
