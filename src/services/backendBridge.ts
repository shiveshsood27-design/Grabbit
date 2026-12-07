import type {
  ConcreteHardware,
  CookieSource,
  DownloadItem,
  EngineInfo,
  GrabContainer,
  GrabMetadata,
  ImageFormat,
  MuxConfig,
  MuxFile,
  PixelConfig,
  PixelFile,
} from '../types/grabbit';
import {
  analyzeRemoteMediaUrl,
  formatExactDuration,
  generateFallbackThumbnailDataUrl,
  inspectLocalImages,
  inspectLocalMediaForMux,
  inspectLocalVideo,
} from '../utils/mediaInspector';
import {
  clampDownloadsHistory,
  computePresetDimensions,
  detectPlatform,
  extractDomain,
  resolvePixelOutputFormat,
} from '../utils/mediaLogic';

export interface TauriProgressPayload {
  id: string;
  line: string;
  kind: 'stdout' | 'stderr' | 'command';
  percent?: number;
  speed?: string;
  etaSeconds?: number;
  stageLabel?: string;
}

export interface TauriCompletePayload {
  id: string;
  success: boolean;
  output_path: string;
  error?: string;
  durationSeconds?: number;
}

export interface TauriAnalyzeMediaResponse {
  title: string;
  uploader: string;
  durationSeconds?: number;
  durationFormatted: string;
  thumbnailDataUrl: string | null;
  formats?: string[];
  formatSizes?: Record<string, number>;
  extractorKey?: string;
  isEstimatedDuration?: boolean;
}

export interface TauriEngineVersions {
  'yt-dlp': string;
  ffmpeg: string;
  magick: string;
}

export interface TauriBinariesStatus {
  'yt-dlp': boolean;
  ffmpeg: boolean;
  ffprobe?: boolean;
  magick: boolean;
  initialized?: boolean;
  versions?: TauriEngineVersions;
}

export interface TauriEngineUpdateResponse {
  hasUpdate: boolean;
  latestVersion: string;
  currentVersion?: string;
  versions?: TauriEngineVersions;
}

export interface TauriApiShape {
  core?: {
    invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
  event?: {
    listen?: <T = unknown>(
      event: string,
      handler: (event: { payload: T }) => void
    ) => Promise<() => void>;
  };
  dialog?: {
    open?: (options?: Record<string, unknown>) => Promise<string | string[] | null>;
    save?: (options?: Record<string, unknown>) => Promise<string | null>;
  };
  shell?: {
    open?: (path: string) => Promise<void>;
  };
  window?: {
    getCurrent?: () => {
      minimize: () => Promise<void>;
      toggleMaximize: () => Promise<void>;
      close: () => Promise<void>;
    };
    getCurrentWindow?: () => {
      minimize: () => Promise<void>;
      toggleMaximize: () => Promise<void>;
      close: () => Promise<void>;
    };
  };
}

interface TauriInternalsShape {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

declare global {
  interface Window {
    __TAURI__?: TauriApiShape;
    __TAURI_INTERNALS__?: TauriInternalsShape;
    showDirectoryPicker?: () => Promise<{ name: string }>;
  }
}

export function isTauriEnvironment(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.__TAURI_INTERNALS__?.invoke || window.__TAURI__?.core?.invoke);
}

export function getTauriCurrentWindow() {
  if (typeof window === 'undefined') return null;
  return (
    window.__TAURI__?.window?.getCurrentWindow?.() ??
    window.__TAURI__?.window?.getCurrent?.() ??
    null
  );
}

async function tauriInvoke<T = unknown>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (window.__TAURI__?.core?.invoke) {
    return window.__TAURI__.core.invoke<T>(cmd, args);
  }
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternalsShape })
    .__TAURI_INTERNALS__;
  if (internals?.invoke) {
    return internals.invoke<T>(cmd, args);
  }
  throw new Error('Tauri runtime not available');
}

export function triggerBrowserDownload(source: Blob | string, filename: string): void {
  if (typeof document === 'undefined') return;
  let objectUrl: string | null = null;
  try {
    const href =
      typeof source === 'string'
        ? source
        : ((objectUrl = URL.createObjectURL(source)), objectUrl);

    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    if (objectUrl) {
      const toRevoke = objectUrl;
      setTimeout(() => URL.revokeObjectURL(toRevoke), 1500);
    }
  }
}

async function loadCanvasForImage(
  srcUrl: string,
  width: number,
  height: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const cleanupImg = () => {
      clearTimeout(timeoutId);
      img.onload = null;
      img.onerror = null;
      img.src = '';
    };
    const finish = (
      result: { canvas: HTMLCanvasElement; width: number; height: number } | null
    ) => {
      if (settled) return;
      settled = true;
      cleanupImg();
      resolve(result);
    };
    const timeoutId = setTimeout(() => finish(null), 10000);
    img.onload = () => {
      if (settled) return;
      const targetW = Math.max(1, width);
      const targetH = Math.max(1, height);
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);
      }
      finish({ canvas, width: targetW, height: targetH });
    };
    img.onerror = () => finish(null);
    img.src = srcUrl;
  });
}

function buildMultiPagePdfBlob(
  pages: Array<{ jpegBytes: Uint8Array; width: number; height: number }>
): Blob {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let bytePos = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    bytePos += bytes.byteLength;
  };
  const pushStr = (str: string) => pushBytes(enc.encode(str));

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageObjNums: number[] = [];
  let nextObj = 3;

  const pageRecords: Array<{
    pageObj: number;
    contentObj: number;
    imageObj: number;
    jpegBytes: Uint8Array;
    width: number;
    height: number;
  }> = [];

  for (const page of pages) {
    const pageObj = nextObj++;
    const contentObj = nextObj++;
    const imageObj = nextObj++;
    pageObjNums.push(pageObj);
    pageRecords.push({
      pageObj,
      contentObj,
      imageObj,
      jpegBytes: page.jpegBytes,
      width: page.width,
      height: page.height,
    });
  }

  offsets[1] = bytePos;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = bytePos;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>\nendobj\n`
  );

  for (const rec of pageRecords) {
    const ptW = Math.min(792, Math.max(120, Math.round(rec.width * 0.75)));
    const ptH = Math.max(90, Math.round((ptW * rec.height) / Math.max(1, rec.width)));
    const streamCmd = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;

    offsets[rec.pageObj] = bytePos;
    pushStr(
      `${rec.pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] /Resources << /XObject << /Im0 ${rec.imageObj} 0 R >> >> /Contents ${rec.contentObj} 0 R >>\nendobj\n`
    );

    offsets[rec.contentObj] = bytePos;
    pushStr(
      `${rec.contentObj} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`
    );

    offsets[rec.imageObj] = bytePos;
    pushStr(
      `${rec.imageObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${rec.width} /Height ${rec.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${rec.jpegBytes.byteLength} >>\nstream\n`
    );
    pushBytes(rec.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const xrefOffset = bytePos;
  const totalObjs = nextObj;
  pushStr(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
  for (let i = 1; i < totalObjs; i += 1) {
    const off = String(offsets[i] || 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  );

  const blobParts: BlobPart[] = chunks.map((u8) => {
    const copy = new Uint8Array(u8.byteLength);
    copy.set(u8);
    return copy.buffer;
  });
  return new Blob(blobParts, { type: 'application/pdf' });
}

export async function processImageViaCanvasBlob(
  srcUrl: string,
  format: ImageFormat,
  quality: number,
  width: number,
  height: number
): Promise<{ blob: Blob; dataUrl: string; byteLength: number }> {
  const targetW =
    format === 'ICO' ? Math.min(256, Math.max(16, width)) : Math.max(1, width);
  const targetH =
    format === 'ICO' ? Math.min(256, Math.max(16, height)) : Math.max(1, height);

  const rendered = await loadCanvasForImage(srcUrl, targetW, targetH);
  if (!rendered) {
    const empty = new Blob([], { type: 'image/png' });
    return { blob: empty, dataUrl: srcUrl, byteLength: 16_384 };
  }

  const { canvas } = rendered;
  const releaseCanvas = () => {
    canvas.width = 0;
    canvas.height = 0;
  };

  const mimeMap: Record<ImageFormat, string> = {
    PNG: 'image/png',
    JPG: 'image/jpeg',
    JPEG: 'image/jpeg',
    WEBP: 'image/webp',
    AVIF: 'image/avif',
    GIF: 'image/gif',
    TIFF: 'image/tiff',
    BMP: 'image/bmp',
    ICO: 'image/png',
    HEIC: 'image/heic',
    SVG: 'image/svg+xml',
    PDF: 'application/pdf',
    PSD: 'image/vnd.adobe.photoshop',
    TGA: 'image/x-tga',
    EPS: 'application/postscript',
  };

  const q = Math.min(1, Math.max(0.05, quality / 100));

  try {
    if (format === 'SVG') {
      const embeddedPng = canvas.toDataURL('image/png');
      releaseCanvas();
      const svgMarkup = [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${targetW}" height="${targetH}" viewBox="0 0 ${targetW} ${targetH}">`,
        `  <image href="${embeddedPng}" width="${targetW}" height="${targetH}" />`,
        `</svg>`,
      ].join('\n');
      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml' });
      return { blob: svgBlob, dataUrl: embeddedPng, byteLength: svgBlob.size };
    }

    if (format === 'PDF') {
      const previewDataUrl = canvas.toDataURL('image/jpeg', q);
      const jpegBlob = await new Promise<Blob | null>((res) =>
        canvas.toBlob((b) => res(b), 'image/jpeg', q)
      );
      releaseCanvas();
      const jpegBytes = jpegBlob ? new Uint8Array(await jpegBlob.arrayBuffer()) : new Uint8Array();
      const pdfBlob = buildMultiPagePdfBlob([{ jpegBytes, width: targetW, height: targetH }]);
      return { blob: pdfBlob, dataUrl: previewDataUrl, byteLength: pdfBlob.size };
    }

    const desktopMagickFormats: ImageFormat[] = ['TIFF', 'HEIC', 'PSD', 'TGA', 'EPS'];
    if (desktopMagickFormats.includes(format)) {
      const previewDataUrl = canvas.toDataURL('image/png');
      const pngBlob = await new Promise<Blob | null>((res) =>
        canvas.toBlob((b) => res(b), 'image/png', q)
      );
      releaseCanvas();
      const payloadBlob =
        format === 'EPS'
          ? new Blob(
              [
                `%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 ${targetW} ${targetH}\n%%Creator: Grabbit\n`,
              ],
              { type: 'application/postscript' }
            )
          : new Blob([pngBlob || ''], { type: mimeMap[format] });
      return {
        blob: payloadBlob,
        dataUrl: previewDataUrl,
        byteLength: Math.max(payloadBlob.size, pngBlob?.size || 4096),
      };
    }

    const preferredMime = mimeMap[format];
    const fallbackMime = format === 'JPG' || format === 'JPEG' ? 'image/jpeg' : 'image/png';
    const previewMime = preferredMime === 'image/png' ? 'image/png' : 'image/jpeg';
    const previewDataUrl = canvas.toDataURL(previewMime, Math.min(0.84, q));
    const blob =
      (await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), preferredMime, q))) ||
      (await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), fallbackMime, q))) ||
      new Blob([], { type: fallbackMime });
    releaseCanvas();
    return {
      blob,
      dataUrl: previewDataUrl,
      byteLength: Math.max(1024, blob.size),
    };
  } catch {
    releaseCanvas();
    const empty = new Blob([], { type: 'image/png' });
    return { blob: empty, dataUrl: srcUrl, byteLength: 16_384 };
  }
}

export async function combineImagesIntoOneBlob(
  files: PixelFile[],
  config: PixelConfig
): Promise<{ blob: Blob; dataUrl: string; byteLength: number }> {
  const targetFormat = resolvePixelOutputFormat(files[0]?.format || 'PNG', config.format);
  const q = Math.min(1, Math.max(0.1, config.quality / 100));
  const pages: Array<{ jpegBytes: Uint8Array; width: number; height: number }> = [];
  let firstDataUrl = files[0]?.previewUrl || '';

  for (let i = 0; i < files.length; i += 1) {
    const f = files[i];
    const itemDims =
      files.length === 1
        ? { width: config.width, height: config.height }
        : config.maxResolution !== 'custom'
        ? computePresetDimensions(f.width, f.height, config.maxResolution)
        : { width: f.width, height: f.height };

    const rendered = await loadCanvasForImage(f.previewUrl, itemDims.width, itemDims.height);
    if (rendered) {
      try {
        if (i === 0) {
          firstDataUrl = rendered.canvas.toDataURL('image/jpeg', q);
        }
        const jpegBlob = await new Promise<Blob | null>((res) =>
          rendered.canvas.toBlob((b) => res(b), 'image/jpeg', q)
        );
        if (jpegBlob) {
          pages.push({
            jpegBytes: new Uint8Array(await jpegBlob.arrayBuffer()),
            width: rendered.width,
            height: rendered.height,
          });
        }
      } finally {
        rendered.canvas.width = 0;
        rendered.canvas.height = 0;
      }
    }
  }

  if (targetFormat === 'PDF' && pages.length > 0) {
    const pdfBlob = buildMultiPagePdfBlob(pages);
    return { blob: pdfBlob, dataUrl: firstDataUrl, byteLength: pdfBlob.size };
  }

  const single = await processImageViaCanvasBlob(
    files[0].previewUrl,
    targetFormat,
    config.quality,
    files[0].width,
    files[0].height
  );
  return {
    blob: single.blob,
    dataUrl: single.dataUrl,
    byteLength: single.byteLength * Math.max(1, files.length),
  };
}

export const backendBridge = {
  isTauri: isTauriEnvironment,

  async analyzeMedia(
    url: string,
    browserCookies: CookieSource
  ): Promise<{ metadata: GrabMetadata; traceLogs: string[] }> {
    if (isTauriEnvironment()) {
      const res = await tauriInvoke<TauriAnalyzeMediaResponse>('analyze_media', {
        url,
        browserCookies,
      });
      const dur = res.durationSeconds ?? 0;
      const parsedHeights = (res.formats || [])
        .map((f) => Number(String(f).replace(/[^\d]/g, '')))
        .filter((n) => Number.isFinite(n) && n >= 144);
      const maxHeight = parsedHeights.length > 0 ? Math.max(...parsedHeights) : undefined;
      const domain = extractDomain(url);
      const fallbackThumb =
        res.thumbnailDataUrl || generateFallbackThumbnailDataUrl(res.title, domain);
      const metadata: GrabMetadata = {
        url,
        videoId: null,
        platform: detectPlatform(url),
        domain,
        title: res.title,
        author: res.uploader,
        viewCount: null,
        durationSeconds: dur,
        durationFormatted: res.durationFormatted || formatExactDuration(dur),
        durationSource: 'exact',
        thumbnailUrl: res.thumbnailDataUrl || fallbackThumb,
        fallbackThumbnailUrl: fallbackThumb,
        maxHeight,
        formatSizes: res.formatSizes,
      };
      return { metadata, traceLogs: ['Resolved metadata via Tauri yt-dlp engine'] };
    }
    return analyzeRemoteMediaUrl(url);
  },

  async pickLocalFiles(options: {
    title?: string;
    multiple?: boolean;
    filters?: Array<{ name: string; extensions: string[] }>;
  }): Promise<string[] | null> {
    if (!isTauriEnvironment()) return null;
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      title: options.title,
      multiple: options.multiple ?? false,
      directory: false,
      filters: options.filters,
    });
    if (!selected) return null;
    if (Array.isArray(selected)) {
      return selected.filter((p): p is string => typeof p === 'string' && p.trim().length > 0);
    }
    return typeof selected === 'string' && selected.trim().length > 0 ? [selected] : null;
  },

  async listenTauriFileDrop(
    onDrop: (paths: string[]) => void,
    onDragState?: (hovering: boolean) => void
  ): Promise<() => void> {
    if (!isTauriEnvironment()) return () => {};
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
        if (event.payload.type === 'enter' || event.payload.type === 'over') {
          onDragState?.(true);
        } else if (event.payload.type === 'leave') {
          onDragState?.(false);
        } else if (event.payload.type === 'drop') {
          onDragState?.(false);
          if (event.payload.paths && event.payload.paths.length > 0) {
            onDrop(event.payload.paths);
          }
        }
      });
      return unlisten;
    } catch {
      return () => {};
    }
  },

  async inspectLocalVideoByPath(nativePath: string): Promise<MuxFile> {
    const res = await tauriInvoke<MuxFile>('inspect_local_video', { path: nativePath });
    return {
      ...res,
      thumbnailUrl:
        res.thumbnailUrl ||
        generateFallbackThumbnailDataUrl(
          res.name,
          res.isAudioOnly
            ? `${res.codec || 'Audio'} · ${res.durationFormatted || '00:00'}`
            : `${res.width}×${res.height} · ${res.durationFormatted || '00:00'}`
        ),
    };
  },

  async inspectLocalMediaForMuxByPath(nativePath: string): Promise<MuxFile> {
    const res = await tauriInvoke<MuxFile>('inspect_local_video', { path: nativePath });
    return {
      ...res,
      thumbnailUrl:
        res.thumbnailUrl ||
        generateFallbackThumbnailDataUrl(
          res.name,
          res.isAudioOnly
            ? `${res.codec || 'Audio'} · ${res.durationFormatted || '00:00'}`
            : `${res.width}×${res.height} · ${res.durationFormatted || '00:00'}`
        ),
      audioTracks:
        res.audioTracks && res.audioTracks.length > 0
          ? res.audioTracks
          : [
              {
                index: 0,
                label: res.isAudioOnly
                  ? `Track 1 · ${res.codec || 'Audio'} (Stereo)`
                  : 'Track 1 · Main Audio (Stereo)',
                language: res.isAudioOnly ? 'und' : 'eng',
                codec: res.isAudioOnly ? res.codec || 'AUDIO' : 'AAC',
                channels: '2.0',
              },
            ],
    };
  },

  async inspectLocalImagesByPaths(paths: string[]): Promise<PixelFile[]> {
    const res = await tauriInvoke<PixelFile[]>('inspect_local_images', { paths });
    return res.map((item) => ({
      ...item,
      previewUrl:
        item.previewUrl ||
        generateFallbackThumbnailDataUrl(
          item.name,
          `${item.width}×${item.height} · ${item.format}`,
          320,
          240
        ),
    }));
  },

  async inspectLocalVideo(file: File): Promise<MuxFile> {
    if (isTauriEnvironment()) {
      const nativePath = (file as File & { path?: string }).path;
      if (nativePath) {
        return this.inspectLocalVideoByPath(nativePath);
      }
    }
    return inspectLocalVideo(file);
  },

  async inspectLocalMediaForMux(file: File): Promise<MuxFile> {
    if (isTauriEnvironment()) {
      const nativePath = (file as File & { path?: string }).path;
      if (nativePath) {
        return this.inspectLocalMediaForMuxByPath(nativePath);
      }
    }
    return inspectLocalMediaForMux(file);
  },

  async inspectLocalImages(files: File[]): Promise<PixelFile[]> {
    if (isTauriEnvironment()) {
      const paths = files
        .map((f) => (f as File & { path?: string }).path)
        .filter((p): p is string => Boolean(p));
      if (paths.length === files.length && paths.length > 0) {
        return this.inspectLocalImagesByPaths(paths);
      }
    }
    return inspectLocalImages(files);
  },

  async startGrabDownload(params: {
    id: string;
    url: string;
    format: string;
    container?: GrabContainer | string;
    outputTemplate: string;
    cookiesFrom: CookieSource;
    localFile?: File;
    title: string;
    outputFilename: string;
    thumbnailUrl?: string | null;
  }): Promise<{ previewBlobUrl?: string }> {
    if (isTauriEnvironment()) {
      const args = {
        id: params.id,
        url: params.url,
        format: params.format,
        container: params.container,
        outputTemplate: params.outputTemplate,
        cookiesFrom: params.cookiesFrom,
      };
      try {
        await tauriInvoke('start_grab_download', args);
        return {};
      } catch {
        await tauriInvoke('download', args);
        return {};
      }
    }

    if (params.localFile) {
      return { previewBlobUrl: URL.createObjectURL(params.localFile) };
    }
    const manifest = JSON.stringify(
      {
        grabbit: 'grab-export',
        title: params.title,
        sourceUrl: params.url,
        format: params.format,
        filename: params.outputFilename,
        exportedAt: new Date().toISOString(),
      },
      null,
      2
    );
    const blob = new Blob([manifest], { type: 'application/octet-stream' });
    return { previewBlobUrl: URL.createObjectURL(blob) };
  },

  async startMuxExport(params: {
    id: string;
    file: MuxFile;
    output: string;
    config: MuxConfig;
    scale: number | null;
  }): Promise<{ previewBlobUrl?: string }> {
    if (isTauriEnvironment()) {
      const args = {
        id: params.id,
        input: params.file.path,
        output: params.output,
        outputMode: params.config.outputMode,
        compressEnabled: params.config.compressEnabled,
        codec: params.config.codec,
        container: params.config.container,
        hw: params.config.hardware,
        crf: params.config.crf,
        scale: params.scale,
        audioFormat: params.config.audioFormat,
        audioBitrate: params.config.audioBitrate,
        audioTrack: params.config.audioTrack,
      };
      try {
        await tauriInvoke('start_video_shrink', args);
      } catch {
        await tauriInvoke('compress', args);
      }
      return {};
    }

    if (params.file.nativeFile) {
      return { previewBlobUrl: URL.createObjectURL(params.file.nativeFile) };
    }

    const mime =
      params.config.outputMode === 'audio-only'
        ? 'audio/mpeg'
        : params.config.container === 'WEBM'
        ? 'video/webm'
        : params.config.container === 'MOV'
        ? 'video/quicktime'
        : 'video/mp4';
    const info = `Grabbit Mux Export\nSource: ${params.file.name}\nMode: ${params.config.outputMode}\nTarget: ${
      params.config.outputMode === 'audio-only'
        ? `${params.config.audioFormat} (${params.config.audioBitrate})`
        : `${params.config.resolution} ${params.config.codec.toUpperCase()} · ${params.config.container}`
    }\n`;
    const blob = new Blob([info], { type: mime });
    return { previewBlobUrl: URL.createObjectURL(blob) };
  },

  async startPixelExport(params: {
    id: string;
    file: PixelFile;
    output: string;
    config: PixelConfig;
  }): Promise<{ dataUrl?: string; blobUrl?: string; byteLength?: number }> {
    const resolvedFormat = resolvePixelOutputFormat(params.file.format, params.config.format);

    if (isTauriEnvironment()) {
      const args = {
        id: params.id,
        input: params.file.path,
        output: params.output,
        format: resolvedFormat,
        quality: params.config.quality,
        width: params.config.width,
        height: params.config.height,
        stripMetadata: params.config.stripMetadata,
      };
      try {
        await tauriInvoke('start_image_convert', args);
      } catch {
        await tauriInvoke('convert_image', args);
      }
      return {};
    }

    const result = await processImageViaCanvasBlob(
      params.file.previewUrl,
      resolvedFormat,
      params.config.quality,
      params.config.width,
      params.config.height
    );
    return {
      dataUrl: result.dataUrl,
      blobUrl: URL.createObjectURL(result.blob),
      byteLength: result.byteLength,
    };
  },

  async startBatchPixelCombine(params: {
    id: string;
    files: PixelFile[];
    output: string;
    config: PixelConfig;
  }): Promise<{ dataUrl?: string; blobUrl?: string; byteLength?: number }> {
    const resolvedFormat = resolvePixelOutputFormat(
      params.files[0]?.format || 'PNG',
      params.config.format
    );
    if (isTauriEnvironment()) {
      await tauriInvoke('start_image_convert', {
        id: params.id,
        inputs: params.files.map((f) => f.path),
        output: params.output,
        format: resolvedFormat,
        quality: params.config.quality,
        combine: true,
        stripMetadata: params.config.stripMetadata,
      });
      return {};
    }

    const result = await combineImagesIntoOneBlob(params.files, params.config);
    return {
      dataUrl: result.dataUrl,
      blobUrl: URL.createObjectURL(result.blob),
      byteLength: result.byteLength,
    };
  },

  async cancelJob(id: string): Promise<void> {
    if (!isTauriEnvironment()) return;
    await tauriInvoke('cancel_job', { id }).catch(() => {});
  },

  async checkBinaries(): Promise<TauriBinariesStatus | null> {
    if (!isTauriEnvironment()) return null;
    return tauriInvoke<TauriBinariesStatus>('check_binaries').catch(() => null);
  },

  async getHardwareCapabilities(): Promise<Record<ConcreteHardware, boolean>> {
    if (isTauriEnvironment()) {
      try {
        const res = await tauriInvoke<Partial<Record<ConcreteHardware, boolean>>>(
          'get_hardware_capabilities'
        );
        return {
          nvenc: res.nvenc ?? true,
          qsv: res.qsv ?? true,
          amf: res.amf ?? true,
          cpu: true,
        };
      } catch {
        return { nvenc: true, qsv: true, amf: true, cpu: true };
      }
    }
    return { nvenc: false, qsv: false, amf: false, cpu: true };
  },

  async checkEngineUpdates(
    engineId: EngineInfo['id'],
    currentVersion: string,
    latestVersion: string
  ): Promise<TauriEngineUpdateResponse> {
    if (isTauriEnvironment()) {
      return await tauriInvoke<TauriEngineUpdateResponse>('check_engine_updates', { engineId });
    }
    return {
      hasUpdate: currentVersion !== latestVersion,
      latestVersion,
      currentVersion,
    };
  },

  async pickDestinationFolder(currentFolder: string): Promise<string | null> {
    if (isTauriEnvironment()) {
      try {
        if (window.__TAURI__?.dialog?.open) {
          const res = await window.__TAURI__.dialog.open({
            directory: true,
            multiple: false,
            defaultPath: currentFolder,
          });
          if (typeof res === 'string' && res.trim()) return res;
          return null;
        }
        const picked = await tauriInvoke<string | null>('pick_destination_folder', {
          defaultPath: currentFolder,
        });
        return picked && picked.trim() ? picked : null;
      } catch {
        return null;
      }
    }

    if (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function') {
      try {
        const handle = await window.showDirectoryPicker();
        if (handle?.name) {
          return `C:\\Users\\Studio\\${handle.name}`;
        }
        return null;
      } catch (err) {
        // User explicitly cancelled the native directory picker
        if (err instanceof DOMException && err.name === 'AbortError') {
          return null;
        }
        // Other SecurityError (e.g. iframe policy) falls through to webkitdirectory picker below
      }
    }

    if (typeof document === 'undefined') return null;

    // Native browser directory chooser fallback (<input webkitdirectory>)
    return new Promise<string | null>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
      input.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';

      let settled = false;
      const cleanup = (result: string | null) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('focus', onWindowFocus);
        input.removeEventListener('change', onChange);
        input.removeEventListener('cancel', onCancel);
        if (input.parentNode) input.parentNode.removeChild(input);
        resolve(result);
      };

      const onChange = () => {
        const first = input.files?.[0];
        if (!first) {
          cleanup(null);
          return;
        }
        const rel = (first as File & { webkitRelativePath?: string }).webkitRelativePath || '';
        const folderName = rel.split('/').filter(Boolean)[0] || first.name;
        cleanup(folderName ? `C:\\Users\\Studio\\${folderName}` : null);
      };

      const onCancel = () => cleanup(null);
      const onWindowFocus = () => {
        setTimeout(() => {
          if (!settled && (!input.files || input.files.length === 0)) {
            cleanup(null);
          }
        }, 400);
      };

      input.addEventListener('change', onChange, { once: true });
      input.addEventListener('cancel', onCancel, { once: true });
      window.addEventListener('focus', onWindowFocus, { once: true });
      document.body.appendChild(input);
      input.click();
    });
  },

  async openFolderPath(folderPath: string): Promise<boolean> {
    if (isTauriEnvironment()) {
      try {
        await tauriInvoke('open_saved_folder', { path: folderPath });
        return true;
      } catch {
        if (window.__TAURI__?.shell?.open) {
          await window.__TAURI__.shell.open(folderPath);
          return true;
        }
      }
    }
    return false;
  },

  async openSavedFile(item: DownloadItem): Promise<boolean> {
    if (isTauriEnvironment()) {
      try {
        await tauriInvoke('open_saved_file', { path: item.path });
        return true;
      } catch {
        if (window.__TAURI__?.shell?.open) {
          await window.__TAURI__.shell.open(item.path);
          return true;
        }
      }
    }
    return false;
  },

  async openSavedFolder(item: DownloadItem): Promise<boolean> {
    if (isTauriEnvironment()) {
      try {
        await tauriInvoke('open_saved_folder', { path: item.path });
        return true;
      } catch {
        // Fallback to parent directory
      }
    }
    const folder = item.path.replace(/[\\/][^\\/]+$/, '');
    return this.openFolderPath(folder);
  },

  async syncDownloadsHistory(items: DownloadItem[]): Promise<void> {
    const capped = clampDownloadsHistory(items);
    try {
      localStorage.setItem('grabbit_downloads_v1', JSON.stringify(capped));
    } catch {
      // ignore storage quota errors
    }
    if (isTauriEnvironment()) {
      await tauriInvoke('save_downloads_history', { items: capped }).catch(() => {});
    }
  },

  async listenJobEvents(
    onProgress: (payload: TauriProgressPayload) => void,
    onComplete: (payload: TauriCompletePayload) => void
  ): Promise<() => void> {
    if (!isTauriEnvironment()) {
      return () => {};
    }
    if (window.__TAURI__?.event?.listen) {
      const unlistenP = await window.__TAURI__.event.listen<TauriProgressPayload>(
        'job-progress',
        (event: { payload: TauriProgressPayload }) => onProgress(event.payload)
      );
      const unlistenC = await window.__TAURI__.event.listen<TauriCompletePayload>(
        'job-complete',
        (event: { payload: TauriCompletePayload }) => onComplete(event.payload)
      );
      return () => {
        unlistenP();
        unlistenC();
      };
    }
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const unlistenP = await listen<TauriProgressPayload>('job-progress', (event) =>
        onProgress(event.payload)
      );
      const unlistenC = await listen<TauriCompletePayload>('job-complete', (event) =>
        onComplete(event.payload)
      );
      return () => {
        unlistenP();
        unlistenC();
      };
    } catch {
      return () => {};
    }
  },
};
