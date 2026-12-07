export type ViewId = 'grab' | 'mux' | 'pixel' | 'downloads' | 'settings';

export type ThemeMode = 'black' | 'grey' | 'white';

export type AmbientState = 'idle' | 'drag' | 'working' | 'completed' | 'deleting';

export type PlatformName =
  | 'YouTube'
  | 'Instagram'
  | 'TikTok'
  | 'X'
  | 'Facebook'
  | 'Reddit'
  | 'Twitch'
  | 'Vimeo'
  | 'SoundCloud'
  | 'Pinterest'
  | 'Bilibili'
  | 'Dailymotion'
  | 'Bandcamp'
  | 'Local'
  | 'Web';

export type GrabResolution = '2160p' | '1440p' | '1080p' | '720p' | 'audio';
export type GrabContainer = 'MP4' | 'MKV' | 'WEBM' | 'M4A' | 'MP3' | 'OPUS';

export interface GrabMetadata {
  id?: string;
  url: string;
  videoId: string | null;
  platform: PlatformName;
  domain: string;
  title: string;
  author: string;
  viewCount: number | null;
  durationSeconds: number;
  durationFormatted: string;
  durationSource: 'exact' | 'estimated';
  thumbnailUrl: string | null;
  fallbackThumbnailUrl: string | null;
  width?: number;
  height?: number;
  maxHeight?: number;
  formatSizes?: Record<string, number>;
  localFile?: File;
  localPath?: string;
}

// Mux (Video & Audio Remux / Compress / Extract)
export type MuxOutputMode = 'video-audio' | 'audio-only' | 'video-only';
export type MuxResolution = 'original' | '4K' | '1440p' | '1080p' | '720p';
export type MuxCodec = 'h264' | 'hevc' | 'av1' | 'vp9' | 'vp8' | 'prores' | 'mpeg4';
export type MuxContainer = 'MP4' | 'MKV' | 'MOV' | 'WEBM' | 'AVI' | 'FLV';
export type ConcreteHardware = 'nvenc' | 'qsv' | 'amf' | 'cpu';
export type MuxHardware = 'auto' | ConcreteHardware;
export type MuxAudioFormat = 'MP3' | 'AAC' | 'FLAC' | 'WAV' | 'OPUS' | 'M4A';
export type MuxAudioBitrate = '320' | '256' | '192' | '128' | 'lossless';
export type MuxAudioTrackChoice = 'track-1' | 'track-2' | 'track-3' | 'all';

export interface MuxAudioTrack {
  index: number;
  label: string;
  language: string;
  codec: string;
  channels: string;
}

export interface MuxFile {
  id?: string;
  name: string;
  path: string;
  sizeBytes: number;
  durationSeconds: number;
  durationFormatted: string;
  codec: string;
  fps: number;
  width: number;
  height: number;
  thumbnailUrl: string;
  audioTracks?: MuxAudioTrack[];
  isAudioOnly?: boolean;
  isSample?: boolean;
  nativeFile?: File;
}

export interface MuxConfig {
  outputMode: MuxOutputMode;
  compressEnabled: boolean;
  resolution: MuxResolution;
  codec: MuxCodec;
  container: MuxContainer;
  hardware: MuxHardware;
  crf: number;
  audioFormat: MuxAudioFormat;
  audioBitrate: MuxAudioBitrate;
  audioTrack: MuxAudioTrackChoice;
}

// Pixel (Image Format, Resize, Quality & Metadata)
export type ImageFormat =
  | 'PNG'
  | 'JPG'
  | 'JPEG'
  | 'WEBP'
  | 'AVIF'
  | 'GIF'
  | 'TIFF'
  | 'BMP'
  | 'ICO'
  | 'HEIC'
  | 'SVG'
  | 'PDF'
  | 'PSD'
  | 'TGA'
  | 'EPS';

export type PixelMaxResolution = 'original' | '2160p' | '1440p' | '1080p' | '720p' | 'custom';
export type PixelOutputMode = 'separate' | 'combine';

export interface PixelFile {
  id: string;
  name: string;
  path: string;
  sizeBytes: number;
  format: string;
  width: number;
  height: number;
  previewUrl: string;
  isSample?: boolean;
  nativeFile?: File;
}

export interface PixelConfig {
  format: ImageFormat | 'keep';
  quality: number;
  maxResolution: PixelMaxResolution;
  width: number;
  height: number;
  aspectLocked: boolean;
  stripMetadata: boolean;
  outputMode: PixelOutputMode;
}

export type JobType = 'download' | 'compress' | 'convert';
export type JobStatus = 'waiting' | 'running' | 'paused' | 'completed' | 'cancelled' | 'error';
export type LogSeverity = 'command' | 'success' | 'warn' | 'error' | 'info';

export interface JobLogEntry {
  id: string;
  timestamp: string;
  severity: LogSeverity;
  text: string;
}

export interface QueueJobPayload {
  kind: 'grab' | 'mux' | 'pixel';
  grabParams?: {
    metadata: GrabMetadata;
    resolution: GrabResolution;
    container: GrabContainer;
    useCookies: boolean;
    estimatedBytes: number;
    traceLogs: string[];
  };
  muxParams?: {
    files: MuxFile[];
    config: MuxConfig;
    estimatedTotalBytes: number;
  };
  pixelParams?: {
    files: PixelFile[];
    config: PixelConfig;
    estimatedTotalBytes: number;
  };
}

export interface QueueJob {
  id: string;
  type: JobType;
  title: string;
  subtitle: string;
  thumbnailUrl: string | null;
  status: JobStatus;
  stageLabel?: string;
  errorReason?: string;
  progress: number;
  speed: string;
  etaSeconds: number;
  outputFilename: string;
  outputPath: string;
  outputFormat: string;
  estimatedBytes: number;
  durationSeconds?: number;
  resolutionLabel?: string;
  mediaKind: 'video' | 'audio' | 'image';
  sourceOrigin: 'grabbed' | 'compressed' | 'converted';
  logs: JobLogEntry[];
  createdAt: number;
  completedAt?: number;
  justCompleted?: boolean;
  previewDataUrl?: string;
  downloadBlobUrl?: string;
  payload?: QueueJobPayload;
}

export interface DownloadItem {
  id: string;
  kind: 'video' | 'audio' | 'image';
  origin: 'grabbed' | 'compressed' | 'converted';
  filename: string;
  format: string;
  sizeBytes: number;
  durationSeconds?: number;
  resolutionLabel?: string;
  path: string;
  thumbnailUrl: string | null;
  downloadDataUrl?: string;
  createdAt: number;
}

export type CookieSource = 'chrome' | 'edge' | 'firefox' | 'none';

export type EngineUpdateState = 'idle' | 'checking' | 'available' | 'installing' | 'updated';

export interface EngineInfo {
  id: 'yt-dlp' | 'ffmpeg' | 'imagemagick';
  name: string;
  version: string;
  latestVersion: string;
  channel: string;
  ready: boolean;
  updateState: EngineUpdateState;
  hasUpdate: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  ambientEnabled: boolean;
  autoSave: boolean;
  grabFolder: string;
  muxFolder: string;
  pixelFolder: string;
  defaultResolution: GrabResolution;
  defaultContainer: GrabContainer;
  defaultVideoContainer: MuxContainer;
  defaultVideoCodec: MuxCodec;
  defaultAudioFormat: MuxAudioFormat;
  defaultHardware: MuxHardware;
  defaultImageQuality: number;
  defaultStripMetadata: boolean;
  maxConcurrentJobs: 1 | 2 | 3 | 4;
  cookieSource: CookieSource;
}

export interface ToastMessage {
  id: string;
  title: string;
  detail?: string;
  tone: 'accent' | 'success' | 'warn' | 'danger';
}

export interface PendingSavePrompt {
  jobId: string;
  suggestedFilename: string;
  defaultFolder: string;
  format: string;
  previewDataUrl?: string;
  downloadBlobUrl?: string;
  onConfirm: (chosenPath: string) => void;
  onCancel: () => void;
}
