import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  useDragDropSpring,
  useFlipListSprings,
  useSpringEffect,
  useStagedOpenSpring,
} from '../hooks/useSprings';
import { backendBridge } from '../services/backendBridge';
import type {
  ImageFormat,
  PixelConfig,
  PixelFile,
  PixelMaxResolution,
  PixelOutputMode,
} from '../types/grabbit';
import {
  computeAspectDimensions,
  computePresetDimensions,
  estimatePixelBytes,
  EXTENDED_IMAGE_FORMATS,
  formatBytes,
  formatSavingsPctBadge,
  getImageMaxResolutionAvailability,
  getImageQualityHint,
  getRecommendedPixelSettings,
  isIcoOversized,
  isLosslessImageFormat,
  PIXEL_IMAGE_EXTENSIONS,
  PIXEL_RESOLUTION_PRESETS,
  QUICK_IMAGE_FORMATS,
  resolvePixelOutputFormat,
  supportsCombineOutputFormat,
} from '../utils/mediaLogic';
import { SPRING_PRESETS } from '../utils/springs';
import { ProgressBar } from './ProgressBar';
import { SpringButton, SpringPresenceBox, SpringSpinner, SpringSwitch } from './SpringControls';

const MAX_BATCH_IMAGES = 20;

const ALL_POPOVER_FORMATS: Array<{
  id: ImageFormat;
  label: string;
  category: 'web' | 'print';
  description: string;
}> = [
  { id: 'PNG', label: 'PNG', category: 'web', description: 'Lossless transparent raster' },
  { id: 'JPG', label: 'JPG', category: 'web', description: 'Compact standard photo' },
  { id: 'JPEG', label: 'JPEG', category: 'web', description: 'Standard JPEG extension' },
  { id: 'WEBP', label: 'WEBP', category: 'web', description: 'Modern web compression' },
  { id: 'AVIF', label: 'AVIF', category: 'web', description: 'Next-gen AV1 still image' },
  { id: 'TIFF', label: 'TIFF', category: 'print', description: 'Archival lossless print raster' },
  ...EXTENDED_IMAGE_FORMATS,
];

interface PixelViewProps {
  defaultQuality: number;
  defaultStripMetadata: boolean;
  isWindowDragging: boolean;
  isWorking: boolean;
  onInspectingChange?: (inspecting: boolean) => void;
  onTriggerDeleteWave: () => void;
  onStartPixel: (files: PixelFile[], config: PixelConfig, estimatedTotalBytes: number) => void;
  onNotify: (title: string, detail?: string, tone?: 'accent' | 'success' | 'warn' | 'danger') => void;
}

export const PixelView: React.FC<PixelViewProps> = React.memo(({
  defaultQuality,
  defaultStripMetadata,
  isWindowDragging,
  isWorking,
  onInspectingChange,
  onTriggerDeleteWave,
  onStartPixel,
  onNotify,
}) => {
  const [files, setFiles] = useState<PixelFile[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [inspecting, setInspecting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [formatQuery, setFormatQuery] = useState('');
  const [dragReorderIdx, setDragReorderIdx] = useState<number | null>(null);

  const [config, setConfig] = useState<PixelConfig>({
    format: 'keep',
    quality: defaultQuality,
    maxResolution: 'original',
    width: 1600,
    height: 1200,
    aspectLocked: true,
    stripMetadata: defaultStripMetadata,
    outputMode: 'separate',
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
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
      quality: defaultQuality,
      stripMetadata: defaultStripMetadata,
    }));
  }, [defaultQuality, defaultStripMetadata]);

  const primaryFile = files[activeIndex] ?? files[0] ?? null;
  const dragActive = dragging || isWindowDragging;
  const { containerRef, frameRef, iconRef, triggerDropImpact } = useDragDropSpring(dragActive);
  const orderedIds = useMemo(() => files.map((f) => f.id), [files]);
  const { registerRow } = useFlipListSprings(orderedIds);

  const popoverSprings = useStagedOpenSpring(moreOpen, {
    openSettle: 0.42,
    closeSettle: 0.26,
  });

  useSpringEffect(
    moreOpen ? 180 : 0,
    SPRING_PRESETS.toggle,
    (deg) => {
      if (chevronRef.current) {
        chevronRef.current.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
    },
    0
  );

  useEffect(() => {
    if (!moreOpen) return;
    const timer = setTimeout(() => searchInputRef.current?.focus(), 35);
    const onPointerDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        searchInputRef.current?.blur();
        setMoreOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const combineSupported = supportsCombineOutputFormat(config.format);
  useEffect(() => {
    if (!combineSupported && config.outputMode === 'combine') {
      setConfig((c) => ({ ...c, outputMode: 'separate' }));
    }
  }, [combineSupported, config.outputMode]);

  const resAvailability = useMemo(
    () => getImageMaxResolutionAvailability(primaryFile),
    [primaryFile]
  );
  const recommended = useMemo(() => getRecommendedPixelSettings(files), [files]);

  useEffect(() => {
    if (!primaryFile) return;
    if (config.maxResolution !== 'custom' && resAvailability.disabled[config.maxResolution]) {
      setConfig((c) => ({
        ...c,
        maxResolution: resAvailability.highestAvailable,
        width: primaryFile.width,
        height: primaryFile.height,
      }));
    }
  }, [primaryFile, resAvailability.disabled, resAvailability.highestAvailable, config.maxResolution]);

  const applyRecommended = () => {
    const nextDims = primaryFile
      ? computePresetDimensions(primaryFile.width, primaryFile.height, recommended.maxResolution)
      : { width: config.width, height: config.height };
    setConfig((c) => ({
      ...c,
      format: recommended.format,
      quality: recommended.quality,
      maxResolution: recommended.maxResolution,
      width: nextDims.width,
      height: nextDims.height,
      stripMetadata: recommended.stripMetadata,
      outputMode: recommended.outputMode,
    }));
    setMoreOpen(false);
    onNotify(
      'Recommended settings applied',
      `${recommended.format} · Quality ${recommended.quality}% · Clean EXIF`,
      'accent'
    );
  };

  const handleImagePaths = async (paths: string[], append = false) => {
    if (paths.length === 0) return;
    const validPaths = paths.filter((p) => {
      const ext = p.split('.').pop()?.toLowerCase() || '';
      return PIXEL_IMAGE_EXTENSIONS.has(ext);
    });
    if (validPaths.length === 0) {
      onNotify(
        'Unsupported image file',
        'Select or drop a valid image file (PNG, JPG, WEBP, AVIF, TIFF, HEIC, PSD, PDF).',
        'warn'
      );
      return;
    }

    const reqId = ++inspectSeqRef.current;
    triggerDropImpact();
    setInspecting(true);
    try {
      const capped = validPaths.slice(0, MAX_BATCH_IMAGES);
      const inspected = await backendBridge.inspectLocalImagesByPaths(capped);
      if (reqId !== inspectSeqRef.current) return;
      setFiles((prev) => (append ? [...prev, ...inspected] : inspected).slice(0, MAX_BATCH_IMAGES));
      if (!append) {
        setActiveIndex(0);
        const first = inspected[0];
        if (first) {
          setConfig((c) => ({
            ...c,
            maxResolution: 'original',
            width: first.width,
            height: first.height,
          }));
        }
      }
      onNotify(
        inspected.length === 1 ? 'Image loaded' : `${inspected.length} images loaded`,
        inspected.length === 1
          ? `${inspected[0].name} (${inspected[0].width}×${inspected[0].height})`
          : 'Ready for Pixel export',
        'success'
      );
    } catch (err) {
      if (reqId !== inspectSeqRef.current) return;
      const msg = err instanceof Error ? err.message : 'Could not decode selected image(s).';
      onNotify('Image inspection failed', msg, 'danger');
    } finally {
      if (reqId === inspectSeqRef.current) {
        setInspecting(false);
      }
    }
  };

  const handleChooseImages = async (append = false) => {
    if (backendBridge.isTauri()) {
      try {
        const picked = await backendBridge.pickLocalFiles({
          title: 'Choose image(s)',
          multiple: true,
          filters: [
            {
              name: 'Image files',
              extensions: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'tiff', 'tif', 'bmp', 'ico', 'heic', 'heif', 'svg', 'pdf', 'psd', 'tga', 'eps'],
            },
          ],
        });
        if (picked && picked.length > 0) {
          await handleImagePaths(picked, append);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not open file dialog.';
        onNotify('File picker failed', msg, 'danger');
      }
      return;
    }
    fileInputRef.current?.click();
  };

  const handleImagePathsRef = useRef(handleImagePaths);
  handleImagePathsRef.current = handleImagePaths;
  const hasImagesRef = useRef(files.length > 0);
  hasImagesRef.current = files.length > 0;

  useEffect(() => {
    if (!backendBridge.isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void backendBridge
      .listenTauriFileDrop(
        (paths) => {
          void handleImagePathsRef.current(paths, hasImagesRef.current);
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

  const handleImageFiles = async (fileList: File[], append = false) => {
    if (fileList.length === 0) return;
    const validFiles = fileList.filter((f) => {
      const ext = f.name.split('.').pop()?.toLowerCase() || '';
      return f.type.startsWith('image/') || PIXEL_IMAGE_EXTENSIONS.has(ext);
    });
    if (validFiles.length === 0) {
      onNotify(
        'Unsupported image file',
        'Select or drop a valid image file (PNG, JPG, WEBP, AVIF, TIFF, HEIC, PSD, PDF).',
        'warn'
      );
      return;
    }

    const reqId = ++inspectSeqRef.current;
    triggerDropImpact();
    setInspecting(true);
    try {
      const capped = validFiles.slice(0, MAX_BATCH_IMAGES);
      const inspected = await backendBridge.inspectLocalImages(capped);
      if (reqId !== inspectSeqRef.current) return;
      setFiles((prev) => (append ? [...prev, ...inspected] : inspected).slice(0, MAX_BATCH_IMAGES));
      if (!append) {
        setActiveIndex(0);
        const first = inspected[0];
        if (first) {
          setConfig((c) => ({
            ...c,
            maxResolution: 'original',
            width: first.width,
            height: first.height,
          }));
        }
      }
      onNotify(
        inspected.length === 1 ? 'Image loaded' : `${inspected.length} images loaded`,
        inspected.length === 1
          ? `${inspected[0].name} (${inspected[0].width}×${inspected[0].height})`
          : 'Ready for Pixel export',
        'success'
      );
    } catch {
      if (reqId !== inspectSeqRef.current) return;
      onNotify('Image inspection failed', 'Could not decode selected image(s).', 'danger');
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

  const reorderFiles = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
    setFiles((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
    setActiveIndex(toIdx);
  };

  const resolvedFormat: ImageFormat = primaryFile
    ? resolvePixelOutputFormat(primaryFile.format, config.format)
    : config.format === 'keep'
    ? 'JPG'
    : config.format;
  const resolvedLabel =
    primaryFile || config.format !== 'keep' ? resolvedFormat : 'Original';
  const lossless =
    primaryFile || config.format !== 'keep' ? isLosslessImageFormat(resolvedFormat) : false;

  const icoWarning = resolvedFormat === 'ICO' && isIcoOversized(config.width, config.height);
  const isOriginalDimensions =
    Boolean(primaryFile) &&
    config.width === primaryFile!.width &&
    config.height === primaryFile!.height;

  const isExtendedSelected = EXTENDED_IMAGE_FORMATS.some((f) => f.id === config.format);
  const normalizedFmtQuery = formatQuery.trim().toLowerCase();
  const { webMatches, printMatches } = useMemo(() => {
    const filtered = (normalizedFmtQuery ? ALL_POPOVER_FORMATS : EXTENDED_IMAGE_FORMATS).filter(
      (item) =>
        !normalizedFmtQuery ||
        item.label.toLowerCase().includes(normalizedFmtQuery) ||
        item.description.toLowerCase().includes(normalizedFmtQuery)
    );
    return {
      webMatches: filtered.filter((f) => f.category === 'web'),
      printMatches: filtered.filter((f) => f.category === 'print'),
    };
  }, [normalizedFmtQuery]);

  const totalSourceBytes = useMemo(
    () => files.reduce((sum, f) => sum + f.sizeBytes, 0),
    [files]
  );
  const estimatedTotalBytes = useMemo(
    () =>
      files.reduce((sum, f) => {
        const itemDims =
          files.length > 1
            ? config.maxResolution !== 'custom'
              ? computePresetDimensions(f.width, f.height, config.maxResolution)
              : { width: f.width, height: f.height }
            : { width: config.width, height: config.height };
        return (
          sum +
          estimatePixelBytes(f, {
            ...config,
            width: itemDims.width,
            height: itemDims.height,
          })
        );
      }, 0),
    [files, config]
  );
  const deltaBytes = totalSourceBytes - estimatedTotalBytes;
  const pctBadge = primaryFile ? formatSavingsPctBadge(totalSourceBytes, estimatedTotalBytes) : '—';
  const outputBarPct =
    totalSourceBytes > 0
      ? Math.min(100, Math.max(8, Math.round((estimatedTotalBytes / totalSourceBytes) * 100)))
      : 0;
  const qualityHint = getImageQualityHint(config.quality);

  const isUsingRecommended =
    config.format === recommended.format &&
    config.quality === recommended.quality &&
    config.maxResolution === recommended.maxResolution &&
    config.stripMetadata === recommended.stripMetadata &&
    (files.length <= 1 || config.outputMode === recommended.outputMode);

  const handleSelectResolutionPreset = (presetId: Exclude<PixelMaxResolution, 'custom'>) => {
    if (resAvailability.disabled[presetId]) return;
    if (!primaryFile) {
      setConfig((c) => ({ ...c, maxResolution: presetId }));
      return;
    }
    const nextDims = computePresetDimensions(primaryFile.width, primaryFile.height, presetId);
    setConfig((c) => ({
      ...c,
      maxResolution: presetId,
      width: nextDims.width,
      height: nextDims.height,
    }));
  };

  const updateDimension = (side: 'width' | 'height', rawValue: string) => {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    if (primaryFile && config.aspectLocked) {
      const next = computeAspectDimensions(primaryFile.width, primaryFile.height, side, parsed);
      setConfig((c) => ({
        ...c,
        maxResolution: 'custom',
        width: next.width,
        height: next.height,
      }));
    } else {
      setConfig((c) => ({
        ...c,
        maxResolution: 'custom',
        [side]: Math.round(parsed),
      }));
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5 pb-4">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left 5 cols: Drop Stage + Reorderable Batch List */}
        <div className="lg:col-span-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.png,.jpg,.jpeg,.webp,.avif,.gif,.tif,.tiff,.bmp,.ico,.heic,.svg,.pdf,.psd,.tga,.eps"
            aria-label="Upload image files for Pixel"
            className="hidden"
            onChange={(e) => {
              const selected = Array.from(e.target.files || []);
              if (selected.length > 0) void handleImageFiles(selected, files.length > 0);
              e.target.value = '';
            }}
          />

          {!primaryFile ? (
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
                if (dropped.length > 0) void handleImageFiles(dropped, false);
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
                      data-testid="pixel-drop-badge"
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
                  {inspecting ? 'Inspecting images…' : 'Drop image file(s)'}
                </p>
                <p className="type-xs mt-1 text-[var(--text-3)]">
                  PNG · JPG · WEBP · AVIF · TIFF · HEIC · PSD · PDF (up to {MAX_BATCH_IMAGES})
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  <SpringButton
                    type="button"
                    disabled={inspecting}
                    onClick={() => void handleChooseImages(false)}
                    className="seg-btn type-sm-med h-9 px-3.5"
                  >
                    Choose images
                  </SpringButton>
                </div>
              </div>
            </div>
          ) : (
            <SpringPresenceBox
              key={primaryFile.id}
              initialScale={0.96}
              initialY={6}
              settleSeconds={0.42}
              damping={0.72}
              className="h-full"
            >
              <div
                ref={containerRef}
                data-testid="pixel-file-card"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const dropped = Array.from(e.dataTransfer.files || []);
                  if (dropped.length > 0) void handleImageFiles(dropped, true);
                }}
                className="grabbit-card flex min-h-[396px] flex-col justify-between p-5"
              >
                <div ref={frameRef} className="rounded-xl border border-dashed border-transparent">
                  <div className="relative aspect-4/3 w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-3)]">
                    <img
                      src={primaryFile.previewUrl}
                      alt={primaryFile.name}
                      className="h-full w-full object-cover"
                    />
                    <span
                      data-testid="pixel-format-badge"
                      className="type-num absolute right-2.5 bottom-2.5 rounded-lg border border-white/15 bg-[#0B0B0D]/90 px-2 py-0.5 text-[11px] text-white"
                    >
                      {primaryFile.format}
                    </span>
                  </div>

                  <div className="mt-3.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="type-strong truncate text-[var(--text)]" title={primaryFile.name}>
                        {primaryFile.name}
                      </p>
                      <p className="type-xs mt-0.5 truncate text-[var(--text-3)]" title={primaryFile.path}>
                        {primaryFile.format} source{' '}
                        {files.length > 1 ? `· ${files.length} images queued` : 'image'}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <SpringButton
                        type="button"
                        onClick={() => void handleChooseImages(true)}
                        aria-label="Add more images"
                        title="Add more images"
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
                        aria-label="Remove loaded images"
                        title="Clear all images"
                        className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[#F87171]/15 hover:text-[#F87171]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </SpringButton>
                    </div>
                  </div>
                </div>

                {files.length > 1 && (
                  <div className="grabbit-scroll mt-3 max-h-[144px] space-y-1.5 overflow-y-auto border-t border-[var(--line)] pt-3">
                    {files.map((item, idx) => (
                      <div
                        key={item.id}
                        ref={registerRow(item.id)}
                        draggable
                        onDragStart={() => setDragReorderIdx(idx)}
                        onDragEnd={() => setDragReorderIdx(null)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (dragReorderIdx !== null) {
                            reorderFiles(dragReorderIdx, idx);
                            setDragReorderIdx(null);
                          }
                        }}
                        onClick={() => setActiveIndex(idx)}
                        className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2 py-1.5 ${
                          idx === activeIndex
                            ? 'border-[var(--accent-border)] bg-[var(--accent-soft)]'
                            : 'border-[var(--line)] bg-[var(--surface-3)] hover:border-[var(--line-2)]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]" />
                          <img
                            src={item.previewUrl}
                            alt={item.name}
                            className="h-7 w-7 shrink-0 rounded object-cover"
                          />
                          <div className="min-w-0">
                            <p className="type-xs truncate text-[var(--text)]">{item.name}</p>
                            <p className="type-num text-[11px] text-[var(--text-3)]">
                              {item.width}×{item.height} · {formatBytes(item.sizeBytes)}
                            </p>
                          </div>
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

                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-3.5">
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">
                      {files.length > 1 ? 'Total Size' : 'Source Size'}
                    </span>
                    <span className="type-num mt-0.5 block text-[var(--text)]">
                      {formatBytes(totalSourceBytes)}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-3)] px-3 py-2">
                    <span className="type-eyebrow block text-[var(--text-3)]">Output Bounds</span>
                    <span className="type-num mt-0.5 block text-[var(--text)]">
                      {config.width}×{config.height}
                    </span>
                  </div>
                </div>
              </div>
            </SpringPresenceBox>
          )}
        </div>

        {/* Right 7 cols: Unified Format + Compression Quality + Resolution Presets + EXIF Strip + Estimate */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          <div className={`grabbit-card relative z-30 space-y-4 p-5 ${isWorking ? 'grabbit-aurora-edge' : ''}`}>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="type-eyebrow text-[var(--text-3)]">Target Format</span>
                <div className="flex items-center gap-2.5">
                  <span className="type-xs text-[var(--text-3)]">Keep Original + 15 formats</span>
                  {!isUsingRecommended && (
                    <SpringButton
                      type="button"
                      data-testid="pixel-use-recommended"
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

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {QUICK_IMAGE_FORMATS.map((fmt) => {
                  const active = config.format === fmt.id;
                  const isRec = recommended.format === fmt.id;
                  return (
                    <SpringButton
                      key={fmt.id}
                      type="button"
                      onClick={() => {
                        setConfig((c) => ({ ...c, format: fmt.id }));
                        setMoreOpen(false);
                      }}
                      aria-pressed={active}
                      className={`seg-btn flex min-h-[48px] flex-col items-center justify-center px-2.5 py-1.5 whitespace-nowrap ${
                        active ? 'active' : ''
                      } ${fmt.id === 'keep' ? 'sm:col-span-2' : ''}`}
                    >
                      <span className="type-strong">{fmt.label}</span>
                      {isRec && <span className="rec-label">Recommended</span>}
                    </SpringButton>
                  );
                })}
              </div>

              {/* Searchable More Formats Staged Spring Popover */}
              <div ref={popoverRef} className="relative z-50 mt-2">
                <SpringButton
                  type="button"
                  data-testid="more-formats-trigger"
                  aria-expanded={moreOpen}
                  onClick={() => {
                    setMoreOpen((o) => !o);
                    setFormatQuery('');
                  }}
                  className={`seg-btn flex h-9 w-full items-center justify-between px-3 text-left ${
                    isExtendedSelected ? 'active' : ''
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {isExtendedSelected ? (
                      <>
                        <span className="type-num rounded bg-[var(--accent)] px-1.5 py-0.5 text-[11px] font-semibold text-white">
                          {config.format}
                        </span>
                        <span className="type-xs truncate text-[var(--text-2)]">
                          {EXTENDED_IMAGE_FORMATS.find((f) => f.id === config.format)?.description}
                        </span>
                      </>
                    ) : (
                      <span className="type-xs truncate text-[var(--text-2)]">
                        More formats (GIF, BMP, ICO, HEIC, SVG, PDF, PSD, TGA, EPS…)
                      </span>
                    )}
                  </span>
                  <ChevronDown
                    ref={chevronRef}
                    className="h-3.5 w-3.5 shrink-0 text-[var(--text-3)]"
                  />
                </SpringButton>

                {popoverSprings.rendered && (
                  <div
                    ref={popoverSprings.outerRef}
                    data-testid="more-formats-popover"
                    role="dialog"
                    aria-label="Select extended image format"
                    className="grabbit-card-elevated absolute top-full right-0 left-0 z-50 mt-2 overflow-hidden p-3"
                  >
                    <div ref={popoverSprings.contentRef}>
                      <div className="relative mb-2.5">
                        <Search
                          aria-hidden="true"
                          className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-3)]"
                        />
                        <input
                          ref={searchInputRef}
                          type="search"
                          value={formatQuery}
                          onChange={(e) => setFormatQuery(e.target.value)}
                          placeholder="Search formats (HEIC, PSD, PDF, SVG…)"
                          aria-label="Search output formats"
                          className="grabbit-input type-xs h-8 w-full pr-3 pl-8"
                        />
                      </div>

                      <div className="grabbit-scroll max-h-[220px] space-y-3 overflow-y-auto pr-0.5">
                        {webMatches.length > 0 && (
                          <div>
                            <span className="type-eyebrow mb-1.5 block px-1 text-[var(--text-3)]">
                              Popular / Web
                            </span>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                              {webMatches.map((fmt) => {
                                const active = config.format === fmt.id;
                                return (
                                  <SpringButton
                                    key={fmt.id}
                                    type="button"
                                    onClick={() => {
                                      setConfig((c) => ({ ...c, format: fmt.id }));
                                      setMoreOpen(false);
                                    }}
                                    className={`seg-btn flex items-center justify-between gap-2 px-2.5 py-2 text-left ${
                                      active ? 'active' : ''
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <span className="type-strong block text-[var(--text)]">
                                        {fmt.label}
                                      </span>
                                      <span className="block truncate text-[11px] text-[var(--text-3)]">
                                        {fmt.description}
                                      </span>
                                    </div>
                                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                                  </SpringButton>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {printMatches.length > 0 && (
                          <div>
                            <span className="type-eyebrow mb-1.5 block px-1 text-[var(--text-3)]">
                              Print / Raw / Desktop
                            </span>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                              {printMatches.map((fmt) => {
                                const active = config.format === fmt.id;
                                return (
                                  <SpringButton
                                    key={fmt.id}
                                    type="button"
                                    onClick={() => {
                                      setConfig((c) => ({ ...c, format: fmt.id }));
                                      setMoreOpen(false);
                                    }}
                                    className={`seg-btn flex items-center justify-between gap-2 px-2.5 py-2 text-left ${
                                      active ? 'active' : ''
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <span className="type-strong block text-[var(--text)]">
                                        {fmt.label}
                                      </span>
                                      <span className="block truncate text-[11px] text-[var(--text-3)]">
                                        {fmt.description}
                                      </span>
                                    </div>
                                    {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                                  </SpringButton>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {webMatches.length === 0 && printMatches.length === 0 && (
                          <p className="type-xs py-4 text-center text-[var(--text-3)]">
                            No formats matched "{formatQuery}".
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {files.length > 1 && (
              <div className="border-t border-[var(--line)] pt-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="type-eyebrow flex items-center gap-1.5 text-[var(--text-3)]">
                    <Layers className="h-3 w-3" />
                    Batch Output Mode
                  </span>
                  <span className="type-xs text-[var(--text-3)]">
                    {combineSupported ? `Supports multi-page ${config.format}` : 'Separate files only'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: 'separate', label: `Separate files (${files.length})` },
                      { id: 'combine', label: 'Combine into one file' },
                    ] as Array<{ id: PixelOutputMode; label: string }>
                  ).map((modeOpt) => {
                    const isDisabled = modeOpt.id === 'combine' && !combineSupported;
                    const active = !isDisabled && config.outputMode === modeOpt.id;
                    const isRec = !isDisabled && recommended.outputMode === modeOpt.id;
                    return (
                      <SpringButton
                        key={modeOpt.id}
                        type="button"
                        disabled={isDisabled}
                        title={isDisabled ? 'Multi-page combine supports PDF, TIFF, or GIF' : undefined}
                        onClick={() =>
                          !isDisabled && setConfig((c) => ({ ...c, outputMode: modeOpt.id }))
                        }
                        aria-pressed={active}
                        className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-3 py-1 whitespace-nowrap ${
                          active ? 'active text-[var(--text)]' : ''
                        }`}
                      >
                        <span className="type-xs font-medium">{modeOpt.label}</span>
                        {isRec && <span className="rec-label">Recommended</span>}
                      </SpringButton>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Compression / Quality Slider */}
            <div
              className={lossless ? 'opacity-35' : ''}
              title={lossless ? 'Quality slider is disabled for lossless formats' : undefined}
            >
              <div className="mb-2 flex items-center justify-between">
                <label htmlFor="pixel-quality-slider" className="type-eyebrow text-[var(--text-3)]">
                  Compression Quality
                </label>
                <div className="flex items-center gap-2">
                  {lossless ? (
                    <span
                      data-testid="pixel-lossless-badge"
                      className="type-xs rounded-lg border px-2 py-0.5 font-medium"
                      style={{
                        color: 'var(--ok-color)',
                        backgroundColor: 'var(--ok-bg)',
                        borderColor: 'var(--ok-border)',
                      }}
                    >
                      Lossless
                    </span>
                  ) : (
                    <span className="type-xs text-[var(--text-2)] capitalize">
                      {qualityHint.replace('-', ' ')}
                    </span>
                  )}
                  <span className="type-num rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2 py-0.5 text-[var(--text)]">
                    {lossless ? '100%' : `${config.quality}%`}
                  </span>
                </div>
              </div>
              <input
                id="pixel-quality-slider"
                type="range"
                min={10}
                max={95}
                step={1}
                disabled={lossless}
                title={lossless ? 'Disabled for lossless formats' : 'Adjust lossy encoding quality'}
                value={config.quality}
                onChange={(e) => setConfig((c) => ({ ...c, quality: Number(e.target.value) }))}
                className="grabbit-slider"
              />
              <div className="type-num mt-1.5 flex justify-between text-[11px] text-[var(--text-3)]">
                <span>10 Compact</span>
                <span>85 Balanced (Recommended)</span>
                <span>95 Near-Lossless</span>
              </div>
            </div>

            {/* Max Resolution Presets + Custom Dimensions */}
            <div className="space-y-3 border-t border-[var(--line)] pt-4">
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="type-eyebrow text-[var(--text-3)]">Max Resolution</span>
                  {primaryFile && (
                    <span className="type-num text-[var(--text-3)]">
                      Source {primaryFile.width}×{primaryFile.height}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {PIXEL_RESOLUTION_PRESETS.map((res) => {
                    const isDisabled = resAvailability.disabled[res.id];
                    const active = !isDisabled && config.maxResolution === res.id;
                    const isRec = !isDisabled && recommended.maxResolution === res.id;
                    return (
                      <SpringButton
                        key={res.id}
                        type="button"
                        disabled={isDisabled}
                        title={resAvailability.reasons[res.id]}
                        onClick={() => handleSelectResolutionPreset(res.id)}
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

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="type-eyebrow text-[var(--text-3)]">Resize Dimensions</span>
                  <SpringButton
                    type="button"
                    disabled={!primaryFile || isOriginalDimensions}
                    title={
                      !primaryFile
                        ? 'Load an image first'
                        : isOriginalDimensions
                        ? 'Already at original dimensions'
                        : 'Restore original pixel dimensions'
                    }
                    onClick={() =>
                      primaryFile &&
                      setConfig((c) => ({
                        ...c,
                        maxResolution: 'original',
                        width: primaryFile.width,
                        height: primaryFile.height,
                      }))
                    }
                    className="type-xs flex items-center gap-1 text-[var(--text-2)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Reset to original</span>
                  </SpringButton>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <label htmlFor="pixel-resize-width" className="sr-only">
                      Output width in pixels
                    </label>
                    <input
                      id="pixel-resize-width"
                      type="number"
                      min={1}
                      max={16384}
                      disabled={!primaryFile}
                      title={!primaryFile ? 'Load an image first' : undefined}
                      value={config.width}
                      onChange={(e) => updateDimension('width', e.target.value)}
                      className="grabbit-input type-num h-9 w-full px-3"
                    />
                  </div>
                  <span className="type-xs text-[var(--text-3)]">×</span>
                  <div className="flex-1">
                    <label htmlFor="pixel-resize-height" className="sr-only">
                      Output height in pixels
                    </label>
                    <input
                      id="pixel-resize-height"
                      type="number"
                      min={1}
                      max={16384}
                      disabled={!primaryFile}
                      title={!primaryFile ? 'Load an image first' : undefined}
                      value={config.height}
                      onChange={(e) => updateDimension('height', e.target.value)}
                      className="grabbit-input type-num h-9 w-full px-3"
                    />
                  </div>
                  <SpringButton
                    type="button"
                    disabled={!primaryFile}
                    title={!primaryFile ? 'Load an image first' : 'Toggle aspect ratio lock'}
                    onClick={() => setConfig((c) => ({ ...c, aspectLocked: !c.aspectLocked }))}
                    aria-pressed={config.aspectLocked}
                    aria-label="Toggle aspect ratio lock"
                    className={`seg-btn flex h-9 w-9 shrink-0 items-center justify-center ${
                      config.aspectLocked ? 'active' : ''
                    }`}
                  >
                    {config.aspectLocked ? (
                      <Lock className="h-3.5 w-3.5 text-[var(--accent)]" />
                    ) : (
                      <Unlock className="h-3.5 w-3.5 text-[var(--text-3)]" />
                    )}
                  </SpringButton>
                </div>

                {icoWarning && (
                  <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-[#FBBF24]/30 bg-[#FBBF24]/10 px-3 py-2 text-[#FBBF24]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span className="type-xs">
                      ICO output is capped at 256×256 — dimensions above 256px will be scaled down.
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Strip Metadata (EXIF) Toggle */}
            <div className="flex items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--ok-color)' }} />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="type-strong text-[var(--text)]">Strip Metadata (EXIF)</span>
                    <span className="rec-label">Recommended</span>
                  </div>
                  <span className="type-xs text-[var(--text-3)]">
                    Removes camera tags, GPS coordinates, and ICC overhead for cleaner exports
                  </span>
                </div>
              </div>
              <SpringSwitch
                checked={config.stripMetadata}
                onToggle={() =>
                  setConfig((c) => ({ ...c, stripMetadata: !c.stripMetadata }))
                }
                ariaLabel="Toggle strip EXIF metadata"
              />
            </div>
          </div>

          <div className="grabbit-card relative z-10 p-5">
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-[var(--text-3)]" />
                <span className="type-strong text-[var(--text)]">Estimated Output</span>
                {primaryFile && (
                  <span
                    data-testid="pixel-savings-badge"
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
                {lossless ? `${resolvedLabel} · Lossless` : `${resolvedLabel} · Q${config.quality}`}
              </span>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex justify-between text-[var(--text-3)]">
                  <span className="type-xs">Source</span>
                  <span className="type-num">
                    {primaryFile ? formatBytes(totalSourceBytes) : '—'}
                  </span>
                </div>
                <ProgressBar progress={primaryFile ? 100 : 0} status="running" variant="compare" tone="source" />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[var(--text-2)]">
                  <span className="type-xs">Output</span>
                  <span className="type-num text-[var(--text)]">
                    {primaryFile ? formatBytes(estimatedTotalBytes) : '—'}
                  </span>
                </div>
                <ProgressBar progress={primaryFile ? outputBarPct : 0} status="completed" variant="compare" tone="output" />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
              <div>
                {primaryFile ? (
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
                    Load an image to preview output size
                  </span>
                )}
              </div>

              <SpringButton
                type="button"
                disabled={files.length === 0}
                title={files.length === 0 ? 'Load at least one image first' : 'Process and export image(s)'}
                onClick={() => files.length > 0 && onStartPixel(files, config, estimatedTotalBytes)}
                className="grabbit-btn-accent type-strong flex h-10 items-center gap-2 rounded-lg px-5 whitespace-nowrap"
              >
                <ImageIcon className="h-4 w-4" />
                <span>{files.length > 1 ? `Export (${files.length})` : 'Export Image'}</span>
              </SpringButton>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
PixelView.displayName = 'PixelView';
