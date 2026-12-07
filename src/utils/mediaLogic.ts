import type {
  ConcreteHardware,
  DownloadItem,
  GrabContainer,
  GrabMetadata,
  GrabResolution,
  ImageFormat,
  MuxAudioBitrate,
  MuxAudioFormat,
  MuxCodec,
  MuxConfig,
  MuxContainer,
  MuxFile,
  MuxHardware,
  MuxOutputMode,
  MuxResolution,
  PixelConfig,
  PixelFile,
  PixelMaxResolution,
  PixelOutputMode,
  PlatformName,
} from '../types/grabbit';

export const DEFAULT_GRAB_FOLDER = 'C:\\Users\\Studio\\Videos\\Grabbit Exports\\Grab';
export const DEFAULT_MUX_FOLDER = 'C:\\Users\\Studio\\Videos\\Grabbit Exports\\Mux';
export const DEFAULT_PIXEL_FOLDER = 'C:\\Users\\Studio\\Videos\\Grabbit Exports\\Pixel';
export const MAX_DOWNLOADS_HISTORY = 100;

export const FOLDER_PRESETS = [
  DEFAULT_GRAB_FOLDER,
  DEFAULT_MUX_FOLDER,
  DEFAULT_PIXEL_FOLDER,
  'C:\\Users\\Studio\\Downloads\\Grabbit',
  'D:\\Media\\Grabbit Library',
  'C:\\Users\\Studio\\Desktop\\Media',
];

export function clampConcurrentJobs(val: unknown): 1 | 2 | 3 | 4 {
  const num = typeof val === 'number' ? Math.round(val) : 2;
  if (num <= 1) return 1;
  if (num === 2) return 2;
  if (num === 3) return 3;
  return 4;
}

export const QUICK_IMAGE_FORMATS: Array<{
  id: ImageFormat | 'keep';
  label: string;
  rec?: boolean;
}> = [
  { id: 'keep', label: 'Keep Original' },
  { id: 'PNG', label: 'PNG' },
  { id: 'JPG', label: 'JPG' },
  { id: 'JPEG', label: 'JPEG' },
  { id: 'WEBP', label: 'WEBP', rec: true },
  { id: 'AVIF', label: 'AVIF' },
  { id: 'TIFF', label: 'TIFF' },
];

export const EXTENDED_IMAGE_FORMATS: Array<{
  id: ImageFormat;
  label: string;
  category: 'web' | 'print';
  description: string;
}> = [
  { id: 'GIF', label: 'GIF', category: 'web', description: 'Animated / 256-color web raster' },
  { id: 'SVG', label: 'SVG', category: 'web', description: 'Scalable vector wrapper' },
  { id: 'BMP', label: 'BMP', category: 'print', description: 'Uncompressed Windows bitmap' },
  { id: 'ICO', label: 'ICO', category: 'print', description: 'Windows app icon (max 256px)' },
  { id: 'HEIC', label: 'HEIC', category: 'print', description: 'High-efficiency Apple image' },
  { id: 'PDF', label: 'PDF', category: 'print', description: 'Portable multi-page document' },
  { id: 'PSD', label: 'PSD', category: 'print', description: 'Adobe Photoshop document' },
  { id: 'TGA', label: 'TGA', category: 'print', description: 'Truevision Targa texture' },
  { id: 'EPS', label: 'EPS', category: 'print', description: 'Encapsulated PostScript' },
];

export function supportsCombineOutputFormat(format: ImageFormat | 'keep'): boolean {
  return format === 'PDF' || format === 'TIFF' || format === 'GIF';
}

export function extractFirstHttpUrl(rawText: string): string {
  const cleaned = rawText.replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!cleaned) return '';
  const match = cleaned.match(/https?:\/\/[^\s"'<>]+/i);
  if (match) {
    return match[0].replace(/[)\]"',.;!?]+$/, '');
  }
  return cleaned.replace(/[)\]"',.;!?]+$/, '');
}

export function validateMediaUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string;
  reason?: string;
} {
  const trimmed = extractFirstHttpUrl(rawUrl);
  if (!trimmed) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Paste any http:// or https:// media link.',
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'URL cannot contain spaces. Check the link and try again.',
    };
  }
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Unsupported URL scheme. Use an http(s) media link or drop a local file.',
    };
  }
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  if (hasExplicitScheme && !/^https?:\/\//i.test(trimmed)) {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Only http:// and https:// links are supported.',
    };
  }
  const candidate = hasExplicitScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    const hasTld = host.includes('.') && !host.startsWith('.') && !host.endsWith('.');
    if (!isLocalHost && (!hasTld || host.split('.').some((part) => part.length === 0))) {
      return {
        valid: false,
        normalizedUrl: '',
        reason: 'Enter a valid domain (for example, youtube.com/watch?v=...).',
      };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return {
      valid: false,
      normalizedUrl: '',
      reason: 'Could not parse that link. Check the URL format and try again.',
    };
  }
}

export function extractYouTubeId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    const host = url.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtube-nocookie.com'
    ) {
      const v = url.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
        const candidate = parts[1];
        if (/^[a-zA-Z0-9_-]{11}$/.test(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function detectPlatform(rawUrl: string): PlatformName {
  const host = extractDomain(rawUrl).toLowerCase();
  if (host.includes('youtube.com') || host === 'youtu.be') return 'YouTube';
  if (host.includes('instagram.com') || host === 'instagr.am') return 'Instagram';
  if (host.includes('tiktok.com')) return 'TikTok';
  if (host.includes('twitter.com') || host === 'x.com' || host.endsWith('.x.com')) return 'X';
  if (host.includes('facebook.com') || host === 'fb.watch' || host.includes('fb.com')) {
    return 'Facebook';
  }
  if (host.includes('reddit.com') || host === 'redd.it' || host === 'v.redd.it') return 'Reddit';
  if (host.includes('twitch.tv') || host === 'clips.twitch.tv') return 'Twitch';
  if (host.includes('vimeo.com')) return 'Vimeo';
  if (host.includes('soundcloud.com') || host === 'on.soundcloud.com') return 'SoundCloud';
  if (host.includes('pinterest.com') || host === 'pin.it') return 'Pinterest';
  if (host.includes('bilibili.com') || host === 'b23.tv') return 'Bilibili';
  if (host.includes('dailymotion.com') || host === 'dai.ly') return 'Dailymotion';
  if (host.includes('bandcamp.com')) return 'Bandcamp';
  return 'Web';
}

export function extractDomain(rawUrl: string): string {
  try {
    const normalized = /^https?:\/\//i.test(rawUrl.trim())
      ? rawUrl.trim()
      : `https://${rawUrl.trim()}`;
    const u = new URL(normalized);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  const decimals = idx >= 2 ? 2 : idx === 1 ? 1 : 0;
  return `${val.toFixed(decimals)} ${units[idx]}`;
}

export function formatViewCount(count: number | null): string | null {
  if (count === null || !Number.isFinite(count) || count < 0) return null;
  if (count >= 1_000_000_000) return `${(count / 1_000_000_000).toFixed(1)}B views`;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M views`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K views`;
  return `${count} views`;
}

export function formatEta(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s === 0) return '0s';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

export function formatRelativeTime(timestampMs: number, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function estimateGrabSizeBytes(
  durationSeconds: number,
  resolution: GrabResolution,
  container: GrabContainer
): number {
  const d = Math.max(10, durationSeconds);
  let bps: number;
  if (resolution === 'audio') {
    bps = container === 'OPUS' ? 20_000 : container === 'M4A' ? 32_000 : 40_000;
  } else {
    const baseByRes: Record<Exclude<GrabResolution, 'audio'>, number> = {
      '2160p': 2_600_000,
      '1440p': 1_450_000,
      '1080p': 720_000,
      '720p': 380_000,
    };
    const containerFactor = container === 'WEBM' ? 0.86 : container === 'MKV' ? 1.02 : 1.0;
    bps = baseByRes[resolution] * containerFactor;
  }
  return Math.round(d * bps);
}

// ============================================================================
// Mux (Video & Audio) Helpers
// ============================================================================

export function isLosslessAudioFormat(format: MuxAudioFormat): boolean {
  return format === 'FLAC' || format === 'WAV';
}

export function resolveConcreteHardware(
  hardware: MuxHardware,
  hwCaps: Record<ConcreteHardware, boolean>
): ConcreteHardware {
  if (hardware !== 'auto') return hardware;
  if (hwCaps.nvenc) return 'nvenc';
  if (hwCaps.qsv) return 'qsv';
  if (hwCaps.amf) return 'amf';
  return 'cpu';
}

export function getEncoderString(codec: MuxCodec, hw: ConcreteHardware): string {
  const map: Record<MuxCodec, Record<ConcreteHardware, string>> = {
    h264: {
      nvenc: 'h264_nvenc',
      qsv: 'h264_qsv',
      amf: 'h264_amf',
      cpu: 'libx264',
    },
    hevc: {
      nvenc: 'hevc_nvenc',
      qsv: 'hevc_qsv',
      amf: 'hevc_amf',
      cpu: 'libx265',
    },
    av1: {
      nvenc: 'av1_nvenc',
      qsv: 'av1_qsv',
      amf: 'av1_amf',
      cpu: 'libaom-av1',
    },
    vp9: {
      nvenc: 'libvpx-vp9',
      qsv: 'libvpx-vp9',
      amf: 'libvpx-vp9',
      cpu: 'libvpx-vp9',
    },
    vp8: {
      nvenc: 'libvpx',
      qsv: 'libvpx',
      amf: 'libvpx',
      cpu: 'libvpx',
    },
    prores: {
      nvenc: 'prores_ks',
      qsv: 'prores_ks',
      amf: 'prores_ks',
      cpu: 'prores_ks',
    },
    mpeg4: {
      nvenc: 'mpeg4',
      qsv: 'mpeg4',
      amf: 'mpeg4',
      cpu: 'mpeg4',
    },
  };
  return map[codec][hw];
}

export function isCpuOnlyCodec(codec: MuxCodec): boolean {
  return codec === 'vp9' || codec === 'vp8' || codec === 'prores' || codec === 'mpeg4';
}

export function getMuxHardwareAvailability(
  codec: MuxCodec,
  hwCaps: Record<ConcreteHardware, boolean>,
  isTauri: boolean
): {
  disabled: Record<MuxHardware, boolean>;
  reasons: Partial<Record<MuxHardware, string>>;
  preferredAvailable: MuxHardware;
} {
  const cpuOnly = isCpuOnlyCodec(codec);
  const cpuEncoder = getEncoderString(codec, 'cpu');
  const labels: Record<ConcreteHardware, string> = {
    nvenc: 'NVENC',
    qsv: 'QuickSync',
    amf: 'AMF',
    cpu: 'CPU',
  };

  const hasAnyGpu = !cpuOnly && (hwCaps.nvenc || hwCaps.qsv || hwCaps.amf);
  const disabled: Record<MuxHardware, boolean> = {
    auto: cpuOnly || !hasAnyGpu,
    nvenc: cpuOnly || !hwCaps.nvenc,
    qsv: cpuOnly || !hwCaps.qsv,
    amf: cpuOnly || !hwCaps.amf,
    cpu: !hwCaps.cpu,
  };
  const reasons: Partial<Record<MuxHardware, string>> = {};

  if (cpuOnly) {
    reasons.auto = `${codec.toUpperCase()} encodes via CPU (${cpuEncoder})`;
  } else if (!hasAnyGpu) {
    reasons.auto = isTauri
      ? 'No compatible GPU encoder detected'
      : 'GPU hardware encoding runs in the desktop app';
  }

  (['nvenc', 'qsv', 'amf'] as ConcreteHardware[]).forEach((hw) => {
    if (cpuOnly) {
      reasons[hw] = `${codec.toUpperCase()} encodes via CPU (${cpuEncoder})`;
    } else if (!hwCaps[hw]) {
      reasons[hw] = isTauri
        ? `${labels[hw]} GPU encoder unavailable on this hardware`
        : 'Available in Windows desktop app';
    }
  });

  const order: MuxHardware[] = ['auto', 'nvenc', 'qsv', 'amf', 'cpu'];
  const preferredAvailable = order.find((hw) => !disabled[hw]) ?? 'cpu';

  return { disabled, reasons, preferredAvailable };
}

export function getMuxContainerAvailability(codec: MuxCodec): {
  disabled: Record<MuxContainer, boolean>;
  reasons: Partial<Record<MuxContainer, string>>;
  preferredAvailable: MuxContainer;
} {
  const disabled: Record<MuxContainer, boolean> = {
    MP4: false,
    MKV: false,
    MOV: false,
    WEBM: false,
    AVI: false,
    FLV: false,
  };
  const reasons: Partial<Record<MuxContainer, string>> = {};

  if (codec === 'prores') {
    disabled.MP4 = true;
    disabled.WEBM = true;
    disabled.AVI = true;
    disabled.FLV = true;
    reasons.MP4 = 'ProRes requires MOV or MKV container';
    reasons.WEBM = 'ProRes requires MOV or MKV container';
    reasons.AVI = 'ProRes requires MOV or MKV container';
    reasons.FLV = 'ProRes requires MOV or MKV container';
    return { disabled, reasons, preferredAvailable: 'MOV' };
  }

  if (codec === 'vp9' || codec === 'vp8') {
    disabled.MP4 = true;
    disabled.MOV = true;
    disabled.AVI = true;
    disabled.FLV = true;
    reasons.MP4 = `${codec.toUpperCase()} belongs in WEBM or MKV`;
    reasons.MOV = `${codec.toUpperCase()} is not supported in MOV`;
    reasons.AVI = `${codec.toUpperCase()} is not supported in AVI`;
    reasons.FLV = `${codec.toUpperCase()} is not supported in FLV`;
    return { disabled, reasons, preferredAvailable: 'WEBM' };
  }

  if (codec === 'av1') {
    disabled.AVI = true;
    disabled.FLV = true;
    reasons.AVI = 'AV1 is not supported in legacy AVI';
    reasons.FLV = 'AV1 is not supported in FLV';
    return { disabled, reasons, preferredAvailable: 'MP4' };
  }

  disabled.WEBM = true;
  reasons.WEBM = 'WebM requires VP9, VP8, or AV1 codec';
  return { disabled, reasons, preferredAvailable: 'MP4' };
}

export function getAudioBitrateAvailability(audioFormat: MuxAudioFormat): {
  disabled: Record<MuxAudioBitrate, boolean>;
  preferredAvailable: MuxAudioBitrate;
} {
  const lossless = isLosslessAudioFormat(audioFormat);
  const disabled: Record<MuxAudioBitrate, boolean> = {
    '320': lossless,
    '256': lossless,
    '192': lossless,
    '128': lossless,
    lossless: !lossless,
  };
  return {
    disabled,
    preferredAvailable: lossless ? 'lossless' : '256',
  };
}

export function getMuxResolutionAvailability(file: MuxFile | null): {
  disabled: Record<MuxResolution, boolean>;
  reasons: Partial<Record<MuxResolution, string>>;
  highestAvailable: MuxResolution;
} {
  const disabled: Record<MuxResolution, boolean> = {
    original: false,
    '4K': false,
    '1440p': false,
    '1080p': false,
    '720p': false,
  };
  const reasons: Partial<Record<MuxResolution, string>> = {};

  if (!file || !file.height || !file.width || file.isAudioOnly) {
    return { disabled, reasons, highestAvailable: 'original' };
  }

  const maxDim = Math.max(file.height, Math.round((file.width * 9) / 16));
  const reason = `Cannot upscale above source resolution (${file.width}×${file.height})`;

  if (maxDim < 2000) {
    disabled['4K'] = true;
    reasons['4K'] = reason;
  }
  if (maxDim < 1320) {
    disabled['1440p'] = true;
    reasons['1440p'] = reason;
  }
  if (maxDim < 980) {
    disabled['1080p'] = true;
    reasons['1080p'] = reason;
  }

  return { disabled, reasons, highestAvailable: 'original' };
}

export function getCrfHint(crf: number): 'near-lossless' | 'balanced' | 'compact' | 'tiny' {
  if (crf <= 20) return 'near-lossless';
  if (crf <= 24) return 'balanced';
  if (crf <= 28) return 'compact';
  return 'tiny';
}

export function estimateMuxBytes(
  file: MuxFile,
  config: MuxConfig,
  hwCaps: Record<ConcreteHardware, boolean> = { nvenc: false, qsv: false, amf: false, cpu: true }
): number {
  const dur = Math.max(10, file.durationSeconds || 120);

  if (config.outputMode === 'audio-only') {
    const bpsMap: Record<MuxAudioFormat, number> = {
      WAV: 176_400,
      FLAC: 112_000,
      MP3: (Number(config.audioBitrate) || 256) * 125,
      AAC: (Number(config.audioBitrate) || 256) * 125,
      M4A: (Number(config.audioBitrate) || 256) * 125,
      OPUS: Math.round((Number(config.audioBitrate) || 192) * 108),
    };
    return Math.max(8192, Math.round(dur * bpsMap[config.audioFormat]));
  }

  const audioPenalty = config.outputMode === 'video-only' ? 0.92 : 1.0;

  if (!config.compressEnabled) {
    const containerOverhead: Record<MuxContainer, number> = {
      MP4: 0.99,
      MKV: 1.0,
      MOV: 1.01,
      WEBM: 0.95,
      AVI: 1.03,
      FLV: 1.01,
    };
    return Math.max(16_384, Math.round(file.sizeBytes * containerOverhead[config.container] * audioPenalty));
  }

  const resFactor: Record<MuxResolution, number> = {
    original: 1.0,
    '4K': 1.0,
    '1440p': file.width >= 3840 ? 0.62 : 0.96,
    '1080p': file.width >= 3840 ? 0.42 : file.width >= 2560 ? 0.65 : 0.92,
    '720p': file.width >= 3840 ? 0.24 : file.width >= 1920 ? 0.52 : 0.88,
  };

  const codecFactor: Record<MuxCodec, number> = {
    h264: 0.72,
    hevc: 0.48,
    av1: 0.37,
    vp9: 0.44,
    vp8: 0.58,
    prores: 2.2,
    mpeg4: 0.88,
  };

  const containerFactor: Record<MuxContainer, number> = {
    MP4: 1.0,
    MKV: 1.01,
    MOV: 1.02,
    WEBM: 0.96,
    AVI: 1.04,
    FLV: 1.02,
  };

  const hwFactor: Record<ConcreteHardware, number> = {
    cpu: 0.94,
    nvenc: 1.04,
    qsv: 1.06,
    amf: 1.08,
  };

  const concreteHw = isCpuOnlyCodec(config.codec)
    ? 'cpu'
    : resolveConcreteHardware(config.hardware, hwCaps);
  const crfFactor = config.codec === 'prores' ? 1.0 : Math.pow(2, (23 - config.crf) / 5.5);

  const raw =
    file.sizeBytes *
    resFactor[config.resolution] *
    codecFactor[config.codec] *
    containerFactor[config.container] *
    hwFactor[concreteHw] *
    crfFactor *
    audioPenalty;

  return Math.max(Math.round(file.sizeBytes * 0.06), Math.round(raw));
}

// ============================================================================
// Pixel (Image) Helpers
// ============================================================================

export function isLosslessImageFormat(format: ImageFormat): boolean {
  return (
    format === 'PNG' ||
    format === 'TIFF' ||
    format === 'BMP' ||
    format === 'ICO' ||
    format === 'TGA' ||
    format === 'PSD'
  );
}

export function isIcoOversized(width: number, height: number): boolean {
  return width > 256 || height > 256;
}

export function computeAspectDimensions(
  origW: number,
  origH: number,
  changedSide: 'width' | 'height',
  value: number
): { width: number; height: number } {
  const safeVal = Math.max(1, Math.round(value));
  const safeOrigW = Math.max(1, origW);
  const safeOrigH = Math.max(1, origH);
  if (changedSide === 'width') {
    return {
      width: safeVal,
      height: Math.max(1, Math.round((safeVal * safeOrigH) / safeOrigW)),
    };
  }
  return {
    width: Math.max(1, Math.round((safeVal * safeOrigW) / safeOrigH)),
    height: safeVal,
  };
}

export const PIXEL_RESOLUTION_PRESETS: Array<{
  id: Exclude<PixelMaxResolution, 'custom'>;
  label: string;
  maxEdge: number | null;
  longBox: number | null;
  shortBox: number | null;
}> = [
  { id: 'original', label: 'Original', maxEdge: null, longBox: null, shortBox: null },
  { id: '2160p', label: '4K (2160p)', maxEdge: 3840, longBox: 3840, shortBox: 2160 },
  { id: '1440p', label: '1440p', maxEdge: 2560, longBox: 2560, shortBox: 1440 },
  { id: '1080p', label: '1080p', maxEdge: 1920, longBox: 1920, shortBox: 1080 },
  { id: '720p', label: '720p', maxEdge: 1280, longBox: 1280, shortBox: 720 },
];

export function getImageMaxResolutionAvailability(
  file: { width: number; height: number } | null
): {
  disabled: Record<Exclude<PixelMaxResolution, 'custom'>, boolean>;
  reasons: Partial<Record<Exclude<PixelMaxResolution, 'custom'>, string>>;
  highestAvailable: Exclude<PixelMaxResolution, 'custom'>;
} {
  const disabled: Record<Exclude<PixelMaxResolution, 'custom'>, boolean> = {
    original: false,
    '2160p': false,
    '1440p': false,
    '1080p': false,
    '720p': false,
  };
  const reasons: Partial<Record<Exclude<PixelMaxResolution, 'custom'>, string>> = {};

  if (!file || !file.width || !file.height) {
    return { disabled, reasons, highestAvailable: 'original' };
  }

  const longEdge = Math.max(file.width, file.height);
  const shortEdge = Math.min(file.width, file.height);
  const reason = `Cannot upscale above source dimensions (${file.width}×${file.height})`;

  const rules: Array<{
    id: Exclude<PixelMaxResolution, 'original' | 'custom'>;
    minLong: number;
    minShort: number;
  }> = [
    { id: '2160p', minLong: 3400, minShort: 2000 },
    { id: '1440p', minLong: 2400, minShort: 1320 },
    { id: '1080p', minLong: 1800, minShort: 980 },
    { id: '720p', minLong: 1200, minShort: 660 },
  ];

  for (const r of rules) {
    if (longEdge < r.minLong && shortEdge < r.minShort) {
      disabled[r.id] = true;
      reasons[r.id] = reason;
    }
  }

  return { disabled, reasons, highestAvailable: 'original' };
}

export function computePresetDimensions(
  width: number,
  height: number,
  maxResolution: PixelMaxResolution
): { width: number; height: number; scaled: boolean } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  if (maxResolution === 'original' || maxResolution === 'custom') {
    return { width: safeW, height: safeH, scaled: false };
  }
  const spec = PIXEL_RESOLUTION_PRESETS.find((r) => r.id === maxResolution);
  if (!spec || !spec.longBox || !spec.shortBox) {
    return { width: safeW, height: safeH, scaled: false };
  }
  const isLandscape = safeW >= safeH;
  const maxW = isLandscape ? spec.longBox : spec.shortBox;
  const maxH = isLandscape ? spec.shortBox : spec.longBox;
  const scale = Math.min(1, maxW / safeW, maxH / safeH);
  if (scale >= 0.999) {
    return { width: safeW, height: safeH, scaled: false };
  }
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scaled: true,
  };
}

export function resolvePixelOutputFormat(
  sourceFormat: string,
  targetFormat: ImageFormat | 'keep'
): ImageFormat {
  if (targetFormat !== 'keep') return targetFormat;
  const norm = sourceFormat.trim().toUpperCase();
  if (norm === 'JPEG') return 'JPEG';
  if (norm === 'JPG') return 'JPG';
  if (norm === 'PNG') return 'PNG';
  if (norm === 'WEBP') return 'WEBP';
  if (norm === 'AVIF') return 'AVIF';
  if (norm === 'GIF') return 'GIF';
  if (norm === 'TIFF' || norm === 'TIF') return 'TIFF';
  if (norm === 'BMP') return 'BMP';
  if (norm === 'ICO') return 'ICO';
  if (norm === 'HEIC') return 'HEIC';
  if (norm === 'SVG') return 'SVG';
  if (norm === 'PDF') return 'PDF';
  if (norm === 'PSD') return 'PSD';
  if (norm === 'TGA') return 'TGA';
  if (norm === 'EPS') return 'EPS';
  return 'JPG';
}

export function getImageQualityHint(quality: number): 'tiny' | 'balanced' | 'near-lossless' {
  if (quality <= 45) return 'tiny';
  if (quality <= 86) return 'balanced';
  return 'near-lossless';
}

export function estimatePixelBytes(file: PixelFile, config: PixelConfig): number {
  const resolvedFmt = resolvePixelOutputFormat(file.format, config.format);
  const pixels = Math.max(1, config.width) * Math.max(1, config.height);
  const origPixels = Math.max(1, file.width) * Math.max(1, file.height);
  const pixelRatio = pixels / origPixels;
  const qNorm = Math.min(1, Math.max(0.08, config.quality / 100));

  let bpp: number;
  switch (resolvedFmt) {
    case 'BMP':
      bpp = 3.0;
      break;
    case 'TGA':
      bpp = 2.8;
      break;
    case 'TIFF':
      bpp = 2.15;
      break;
    case 'PSD':
      bpp = 2.6;
      break;
    case 'PNG':
      bpp = 1.32;
      break;
    case 'ICO': {
      const icoPx = Math.min(256, config.width) * Math.min(256, config.height);
      return Math.max(2048, Math.round(icoPx * 2.1));
    }
    case 'GIF':
      bpp = 0.45 + qNorm * 0.35;
      break;
    case 'JPG':
    case 'JPEG':
      bpp = 0.13 + qNorm * 0.56;
      break;
    case 'WEBP':
      bpp = 0.075 + qNorm * 0.36;
      break;
    case 'AVIF':
      bpp = 0.05 + qNorm * 0.26;
      break;
    case 'HEIC':
      bpp = 0.07 + qNorm * 0.31;
      break;
    case 'SVG':
      return Math.max(4096, Math.round(pixels * 0.18));
    case 'PDF':
      bpp = 0.32 + qNorm * 0.62;
      break;
    case 'EPS':
      bpp = 0.85 + qNorm * 0.8;
      break;
  }

  const exifSavings = config.stripMetadata ? 16_384 : 0;
  const raw = pixels * bpp;
  const estimated = Math.round(
    raw * 0.76 + file.sizeBytes * pixelRatio * (bpp / 1.38) * 0.24 - exifSavings
  );
  return Math.max(1024, estimated);
}

// ============================================================================
// File-Aware "Recommended" Engine Across All Tabs
// ============================================================================

export function getRecommendedGrabSettings(metadata: GrabMetadata | null): {
  resolution: GrabResolution;
  container: GrabContainer;
} {
  const avail = getGrabResolutionAvailability(metadata);
  const resolution = avail.highestAvailable;
  const container: GrabContainer = resolution === 'audio' ? 'M4A' : 'MP4';
  return { resolution, container };
}

export function getRecommendedMuxSettings(
  file: MuxFile | null,
  hwCaps: Record<ConcreteHardware, boolean> = { nvenc: false, qsv: false, amf: false, cpu: true }
): {
  outputMode: MuxOutputMode;
  container: MuxContainer;
  codec: MuxCodec;
  hardware: MuxHardware;
  audioFormat: MuxAudioFormat;
  audioBitrate: MuxAudioBitrate;
  resolution: MuxResolution;
  compressEnabled: boolean;
} {
  const hwAuto: MuxHardware = hwCaps.nvenc || hwCaps.qsv || hwCaps.amf ? 'auto' : 'cpu';

  if (!file) {
    return {
      outputMode: 'video-audio',
      container: 'MP4',
      codec: 'hevc',
      hardware: hwAuto,
      audioFormat: 'M4A',
      audioBitrate: '256',
      resolution: 'original',
      compressEnabled: false,
    };
  }

  const srcCodecUpper = (file.codec || '').toUpperCase();
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (file.isAudioOnly) {
    const losslessSource =
      srcCodecUpper.includes('FLAC') ||
      srcCodecUpper.includes('WAV') ||
      srcCodecUpper.includes('PCM') ||
      ext === 'flac' ||
      ext === 'wav';
    const audioFormat: MuxAudioFormat = losslessSource ? 'FLAC' : 'M4A';
    return {
      outputMode: 'audio-only',
      container: 'MP4',
      codec: 'hevc',
      hardware: hwAuto,
      audioFormat,
      audioBitrate: losslessSource ? 'lossless' : '256',
      resolution: 'original',
      compressEnabled: false,
    };
  }

  let codec: MuxCodec = 'hevc';
  let container: MuxContainer = 'MP4';

  if (srcCodecUpper.includes('PRORES') || ext === 'mov') {
    codec = srcCodecUpper.includes('PRORES') ? 'prores' : 'hevc';
    container = srcCodecUpper.includes('PRORES') ? 'MOV' : 'MP4';
  } else if (srcCodecUpper.includes('VP9') || ext === 'webm') {
    codec = 'vp9';
    container = 'WEBM';
  } else if (srcCodecUpper.includes('AV1')) {
    codec = 'av1';
    container = 'MP4';
  }

  const hwAvail = getMuxHardwareAvailability(codec, hwCaps, hwCaps.nvenc || hwCaps.qsv || hwCaps.amf);
  const largeFile = file.sizeBytes > 400_000_000;

  return {
    outputMode: 'video-audio',
    container,
    codec,
    hardware: hwAvail.preferredAvailable,
    audioFormat: 'M4A',
    audioBitrate: '256',
    resolution: 'original',
    compressEnabled: largeFile,
  };
}

export function getRecommendedPixelSettings(files: PixelFile[]): {
  format: ImageFormat | 'keep';
  quality: number;
  maxResolution: PixelMaxResolution;
  stripMetadata: boolean;
  outputMode: PixelOutputMode;
} {
  const primary = files[0] ?? null;
  if (!primary) {
    return {
      format: 'WEBP',
      quality: 85,
      maxResolution: 'original',
      stripMetadata: true,
      outputMode: 'separate',
    };
  }

  const fmtUpper = primary.format.toUpperCase();
  const isBatch = files.length > 1;
  let recommendedFormat: ImageFormat | 'keep' = 'WEBP';

  if (fmtUpper === 'ICO' || fmtUpper === 'SVG') {
    recommendedFormat = 'PNG';
  } else if (fmtUpper === 'WEBP') {
    recommendedFormat = 'WEBP';
  } else if (fmtUpper === 'AVIF') {
    recommendedFormat = 'WEBP';
  } else if (fmtUpper === 'PNG' && primary.sizeBytes < 250_000) {
    recommendedFormat = 'PNG';
  } else if (fmtUpper === 'PDF') {
    recommendedFormat = 'PDF';
  }

  const outputMode: PixelOutputMode =
    isBatch && supportsCombineOutputFormat(recommendedFormat) ? 'combine' : 'separate';

  return {
    format: recommendedFormat,
    quality: 85,
    maxResolution: 'original',
    stripMetadata: true,
    outputMode,
  };
}

export function getRecommendedDownloadsView(items: DownloadItem[]): 'list' | 'grid' {
  if (items.length < 2) return 'list';
  const imageCount = items.filter((i) => i.kind === 'image').length;
  return imageCount / items.length >= 0.6 ? 'grid' : 'list';
}

// ============================================================================
// Shared Path, Filename, Availability & Storage Helpers
// ============================================================================

export function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*]+/g, '').replace(/\s+/g, ' ').trim() || 'grabbit-media';
}

export function joinPlatformPath(folder: string, filename: string): string {
  const cleanFolder = folder.replace(/[\\/]+$/, '');
  const sep = cleanFolder.includes('\\') || /^[A-Za-z]:/.test(cleanFolder) ? '\\' : '/';
  return `${cleanFolder}${sep}${filename}`;
}

export function heightToResolutionLabel(height: number): string {
  if (height >= 2000) return '2160p';
  if (height >= 1300) return '1440p';
  if (height >= 960) return '1080p';
  if (height >= 640) return '720p';
  return `${height}p`;
}

export function getGrabResolutionAvailability(metadata: GrabMetadata | null): {
  disabled: Record<GrabResolution, boolean>;
  reasons: Partial<Record<GrabResolution, string>>;
  highestAvailable: GrabResolution;
} {
  const disabled: Record<GrabResolution, boolean> = {
    '2160p': false,
    '1440p': false,
    '1080p': false,
    '720p': false,
    audio: false,
  };
  const reasons: Partial<Record<GrabResolution, string>> = {};

  if (!metadata) {
    return { disabled, reasons, highestAvailable: '2160p' };
  }

  if (metadata.platform === 'SoundCloud' || metadata.platform === 'Bandcamp') {
    (['2160p', '1440p', '1080p', '720p'] as const).forEach((res) => {
      disabled[res] = true;
      reasons[res] = 'Unavailable · Audio-only source';
    });
    return { disabled, reasons, highestAvailable: 'audio' };
  }

  const knownMax =
    typeof metadata.maxHeight === 'number' && metadata.maxHeight > 0
      ? metadata.maxHeight
      : metadata.localFile && typeof metadata.height === 'number' && metadata.height > 0
      ? metadata.height
      : null;

  if (knownMax !== null) {
    const sourceLabel = heightToResolutionLabel(knownMax);
    const thresholds: Array<{ id: Exclude<GrabResolution, 'audio'>; minHeight: number }> = [
      { id: '2160p', minHeight: 2000 },
      { id: '1440p', minHeight: 1320 },
      { id: '1080p', minHeight: 960 },
      { id: '720p', minHeight: 640 },
    ];
    for (const t of thresholds) {
      if (knownMax < t.minHeight) {
        disabled[t.id] = true;
        reasons[t.id] = `Unavailable · Source max: ${sourceLabel}`;
      }
    }
    const order: GrabResolution[] = ['2160p', '1440p', '1080p', '720p', 'audio'];
    const highestAvailable = order.find((r) => !disabled[r]) ?? 'audio';
    return { disabled, reasons, highestAvailable };
  }

  return { disabled, reasons, highestAvailable: '2160p' };
}

export function formatSavingsPctBadge(sourceBytes: number, outputBytes: number): string {
  if (!Number.isFinite(sourceBytes) || sourceBytes <= 0) return '0%';
  const diff = sourceBytes - outputBytes;
  const pct = Math.round((Math.abs(diff) / sourceBytes) * 100);
  if (pct === 0) return '0%';
  return diff >= 0 ? `-${pct}%` : `+${pct}%`;
}

export const PIXEL_IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'avif',
  'gif',
  'tiff',
  'tif',
  'bmp',
  'ico',
  'heic',
  'svg',
  'pdf',
  'psd',
  'tga',
  'eps',
]);

export const MUX_VIDEO_EXTENSIONS = new Set([
  'mp4',
  'mov',
  'mkv',
  'webm',
  'avi',
  'flv',
  'm4v',
]);

export const MUX_AUDIO_EXTENSIONS = new Set([
  'mp3',
  'm4a',
  'wav',
  'flac',
  'opus',
  'aac',
  'ogg',
]);

export function detectMuxFileKind(filename: string): 'video' | 'audio' | null {
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  if (MUX_AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (MUX_VIDEO_EXTENSIONS.has(ext)) return 'video';
  return null;
}

export function clampDownloadsHistory<T>(items: T[], maxItems = MAX_DOWNLOADS_HISTORY): T[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, Math.max(1, maxItems));
}

export function muxResolutionToScaleHeight(resolution: MuxResolution): number | null {
  switch (resolution) {
    case '4K':
      return 2160;
    case '1440p':
      return 1440;
    case '1080p':
      return 1080;
    case '720p':
      return 720;
    default:
      return null;
  }
}

export function deterministicEstimateDuration(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return 135 + (hash % 745);
}
