import type { GrabMetadata, MuxFile, PixelFile } from '../types/grabbit';
import {
  detectMuxFileKind,
  detectPlatform,
  deterministicEstimateDuration,
  extractDomain,
  extractYouTubeId,
  validateMediaUrl,
} from './mediaLogic';

export function formatExactDuration(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '00:00';
  const safe = totalSeconds < 1 ? 1 : Math.round(totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function generateFallbackThumbnailDataUrl(
  title: string,
  subtitle: string,
  width = 320,
  height = 180
): string {
  const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 38);
  const safeSub = subtitle.replace(/[<>&"']/g, '').slice(0, 32);

  if (typeof document !== 'undefined') {
    let canvas: HTMLCanvasElement | null = null;
    try {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, width, height);
        grad.addColorStop(0, '#141418');
        grad.addColorStop(0.55, '#172033');
        grad.addColorStop(1, '#111626');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);

        const glow = ctx.createRadialGradient(
          width * 0.25,
          height * 0.25,
          6,
          width * 0.25,
          height * 0.25,
          width * 0.65
        );
        glow.addColorStop(0, 'rgba(10,132,255,0.28)');
        glow.addColorStop(1, 'rgba(10,132,255,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = '600 13px Geist, Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(safeTitle || 'Grabbit Media', width / 2, height / 2 - 3);

        ctx.fillStyle = 'rgba(255,255,255,0.52)';
        ctx.font = '500 10px Geist, Inter, system-ui, sans-serif';
        ctx.fillText(safeSub || 'Media Preview', width / 2, height / 2 + 15);

        return canvas.toDataURL('image/jpeg', 0.76);
      }
    } catch {
      // Fall back to inline SVG data URI
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141418"/><stop offset="50%" stop-color="#172033"/><stop offset="100%" stop-color="#111626"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="48%" fill="#f5f5f7" font-family="sans-serif" font-size="13" font-weight="600" text-anchor="middle">${safeTitle}</text><text x="50%" y="58%" fill="#a1a1aa" font-family="sans-serif" font-size="10" text-anchor="middle">${safeSub}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Compresses any thumbnail image URL/data-URL down to <= 320px JPEG for lightweight persistence.
 */
export async function compressThumbnailDataUrl(
  srcUrl: string,
  maxWidth = 320,
  quality = 0.75
): Promise<string> {
  if (!srcUrl || typeof document === 'undefined') return srcUrl;
  if (srcUrl.startsWith('data:image/jpeg') && srcUrl.length < 36_000) {
    return srcUrl;
  }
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
    const doneResolve = (out: string) => {
      if (settled) return;
      settled = true;
      cleanupImg();
      resolve(out);
    };
    const timeoutId = setTimeout(() => doneResolve(srcUrl), 4000);
    img.onload = () => {
      if (settled) return;
      let canvas: HTMLCanvasElement | null = null;
      try {
        const w = img.naturalWidth || 320;
        const h = img.naturalHeight || 180;
        const scale = Math.min(1, maxWidth / Math.max(w, 1));
        const tw = Math.max(1, Math.round(w * scale));
        const th = Math.max(1, Math.round(h * scale));
        canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, tw, th);
          doneResolve(canvas.toDataURL('image/jpeg', quality));
        } else {
          doneResolve(srcUrl);
        }
      } catch {
        doneResolve(srcUrl);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    };
    img.onerror = () => doneResolve(srcUrl);
    img.src = srcUrl;
  });
}

export async function inspectLocalVideo(file: File): Promise<MuxFile> {
  const inferCodec = (name: string): string => {
    const lower = name.toLowerCase();
    if (lower.endsWith('.webm')) return 'VP9 / AV1';
    if (lower.endsWith('.mov')) return 'HEVC / ProRes';
    if (lower.endsWith('.mkv')) return 'H.264 / MKV';
    if (lower.endsWith('.avi')) return 'MPEG-4 / AVI';
    if (lower.endsWith('.flv')) return 'H.264 / FLV';
    return 'H.264';
  };

  if (file.size === 0) {
    return {
      name: file.name,
      path: file.name,
      sizeBytes: 0,
      durationSeconds: 0,
      durationFormatted: '00:00',
      codec: inferCodec(file.name),
      fps: 60,
      width: 1920,
      height: 1080,
      thumbnailUrl: generateFallbackThumbnailDataUrl(file.name, 'Local Video'),
      isAudioOnly: false,
      nativeFile: file,
    };
  }

  const objectUrl = URL.createObjectURL(file);

  try {
    return await new Promise<MuxFile>((resolve) => {
      const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    if (typeof document !== 'undefined' && document.body) {
      video.style.cssText =
        'position:fixed;top:0;left:0;width:64px;height:36px;opacity:0.01;pointer-events:none;z-index:-1;';
      document.body.appendChild(video);
    }

    let settled = false;
    let resolvingInfinity = false;
    let knownDuration = 0;
    let fallbackDrawTimer: ReturnType<typeof setTimeout> | null = null;
    let postSeekTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: MuxFile) => {
      if (settled) return;
      settled = true;
      if (fallbackDrawTimer) clearTimeout(fallbackDrawTimer);
      if (postSeekTimer) clearTimeout(postSeekTimer);
      clearTimeout(safetyTimer);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.ontimeupdate = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
      URL.revokeObjectURL(objectUrl);
      resolve(result);
    };

    const captureFrameAndFinish = (durationSecs: number) => {
      const cleanDur = Number.isFinite(durationSecs) && durationSecs > 0 ? durationSecs : 0;
      const vw = video.videoWidth || 1920;
      const vh = video.videoHeight || 1080;
      const maxWidth = 320;
      const targetWidth = Math.min(maxWidth, vw);
      const targetHeight = Math.max(1, Math.round((targetWidth * vh) / vw));

      let thumb = '';
      if (video.videoWidth > 0 && video.videoHeight > 0 && video.readyState >= 2) {
        let canvas: HTMLCanvasElement | null = null;
        try {
          canvas = document.createElement('canvas');
          canvas.width = targetWidth;
          canvas.height = targetHeight;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
            const sample = ctx.getImageData(
              Math.floor(targetWidth / 2),
              Math.floor(targetHeight / 2),
              1,
              1
            ).data;
            if (sample[3] > 0) {
              thumb = canvas.toDataURL('image/jpeg', 0.76);
            }
          }
        } catch {
          // Fallback below
        } finally {
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
        }
      }

      if (!thumb || thumb === 'data:,') {
        thumb = generateFallbackThumbnailDataUrl(
          file.name,
          `${vw}×${vh} · ${formatExactDuration(cleanDur)}`
        );
      }

      const roundedDur = cleanDur > 0 && cleanDur < 1 ? 1 : Math.round(cleanDur);

      finish({
        name: file.name,
        path: file.name,
        sizeBytes: file.size,
        durationSeconds: roundedDur,
        durationFormatted: formatExactDuration(cleanDur),
        codec: inferCodec(file.name),
        fps: 60,
        width: vw,
        height: vh,
        thumbnailUrl: thumb,
        nativeFile: file,
      });
    };

    const safetyTimer = setTimeout(() => {
      captureFrameAndFinish(knownDuration);
    }, 6000);

    let targetSeekTime = 0;

    const seekToPreviewFrame = (dur: number) => {
      knownDuration = dur;
      const seekTarget =
        dur > 0.2 ? Math.min(1.5, Math.max(0.05, dur * 0.1)) : dur > 0 ? dur * 0.5 : 0;
      targetSeekTime = seekTarget;

      if (seekTarget === 0 && video.readyState >= 2) {
        postSeekTimer = setTimeout(() => captureFrameAndFinish(dur), 90);
        return;
      }

      try {
        if (Math.abs(video.currentTime - seekTarget) < 0.01 && video.readyState >= 2) {
          postSeekTimer = setTimeout(() => captureFrameAndFinish(dur), 90);
          return;
        }
        video.currentTime = seekTarget;
        fallbackDrawTimer = setTimeout(() => {
          if (!settled && video.readyState >= 2) {
            captureFrameAndFinish(knownDuration);
          }
        }, 1200);
      } catch {
        captureFrameAndFinish(dur);
      }
    };

    video.onloadedmetadata = () => {
      if (!Number.isFinite(video.duration)) {
        resolvingInfinity = true;
        try {
          video.currentTime = 1e101;
        } catch {
          resolvingInfinity = false;
          seekToPreviewFrame(0);
        }
        return;
      }
      const dur = video.duration > 0 ? video.duration : 0;
      seekToPreviewFrame(dur);
    };

    video.onseeked = () => {
      if (resolvingInfinity) {
        const computed =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : video.currentTime > 0 && Number.isFinite(video.currentTime)
            ? video.currentTime
            : 0;
        resolvingInfinity = false;
        seekToPreviewFrame(computed);
        return;
      }
      if (targetSeekTime > 0 && video.currentTime > targetSeekTime + 5) {
        return;
      }
      const dur =
        Number.isFinite(video.duration) && video.duration > 0 ? video.duration : knownDuration;
      if (postSeekTimer) clearTimeout(postSeekTimer);
      postSeekTimer = setTimeout(() => captureFrameAndFinish(dur), 90);
    };

    video.onloadeddata = () => {
      if (!resolvingInfinity && knownDuration === 0 && Number.isFinite(video.duration)) {
        knownDuration = video.duration > 0 ? video.duration : 0;
      }
    };

    video.onerror = () => {
      finish({
        name: file.name,
        path: file.name,
        sizeBytes: file.size,
        durationSeconds: 0,
        durationFormatted: '00:00',
        codec: inferCodec(file.name),
        fps: 60,
        width: 1920,
        height: 1080,
        thumbnailUrl: generateFallbackThumbnailDataUrl(file.name, 'Local Video'),
        nativeFile: file,
      });
    };

      video.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function inspectLocalMediaForMux(file: File): Promise<MuxFile> {
  const kind = detectMuxFileKind(file.name);
  const inferAudioCodec = (name: string): string => {
    const ext = name.split('.').pop()?.toUpperCase() || 'AUDIO';
    return ext === 'M4A' ? 'AAC' : ext;
  };

  if (kind === 'audio') {
    const codecLabel = inferAudioCodec(file.name);
    if (file.size === 0 || typeof document === 'undefined') {
      return {
        name: file.name,
        path: file.name,
        sizeBytes: file.size,
        durationSeconds: 0,
        durationFormatted: '00:00',
        codec: codecLabel,
        fps: 0,
        width: 0,
        height: 0,
        thumbnailUrl: generateFallbackThumbnailDataUrl(file.name, `${codecLabel} Audio`),
        audioTracks: [
          { index: 0, label: `Track 1 · ${codecLabel} (Stereo)`, language: 'und', codec: codecLabel, channels: '2.0' },
        ],
        isAudioOnly: true,
        nativeFile: file,
      };
    }

    const objectUrl = URL.createObjectURL(file);
    try {
      return await new Promise<MuxFile>((resolve) => {
        const audio = document.createElement('audio');
      audio.preload = 'metadata';
      let settled = false;

      const finish = (durationSecs: number) => {
        if (settled) return;
        settled = true;
        clearTimeout(safety);
        audio.onloadedmetadata = null;
        audio.onerror = null;
        audio.removeAttribute('src');
        audio.load();
        URL.revokeObjectURL(objectUrl);
        const cleanDur = Number.isFinite(durationSecs) && durationSecs > 0 ? durationSecs : 0;
        const formatted = formatExactDuration(cleanDur);
        resolve({
          name: file.name,
          path: file.name,
          sizeBytes: file.size,
          durationSeconds: cleanDur > 0 && cleanDur < 1 ? 1 : Math.round(cleanDur),
          durationFormatted: formatted,
          codec: codecLabel,
          fps: 0,
          width: 0,
          height: 0,
          thumbnailUrl: generateFallbackThumbnailDataUrl(file.name, `${codecLabel} · ${formatted}`),
          audioTracks: [
            { index: 0, label: `Track 1 · ${codecLabel} (Stereo)`, language: 'und', codec: codecLabel, channels: '2.0' },
          ],
          isAudioOnly: true,
          nativeFile: file,
        });
      };

      const safety = setTimeout(() => finish(0), 3000);
      audio.onloadedmetadata = () => finish(audio.duration);
      audio.onerror = () => finish(0);
        audio.src = objectUrl;
      });
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  const videoInfo = await inspectLocalVideo(file);
  return {
    ...videoInfo,
    isAudioOnly: false,
    audioTracks: videoInfo.audioTracks || [
      { index: 0, label: 'Track 1 · Main Audio (Stereo)', language: 'eng', codec: 'AAC', channels: '2.0' },
    ],
  };
}

export async function inspectLocalImage(file: File): Promise<PixelFile> {
  const objectUrl = URL.createObjectURL(file);
  const ext = file.name.split('.').pop()?.toUpperCase() || 'IMG';

  const drawScaledThumbnail = (
    source: CanvasImageSource,
    w: number,
    h: number
  ): string => {
    let canvas: HTMLCanvasElement | null = null;
    try {
      const maxDim = 320;
      const scale = Math.min(1, maxDim / Math.max(w, h, 1));
      const tw = Math.max(1, Math.round(w * scale));
      const th = Math.max(1, Math.round(h * scale));
      canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#111114';
        ctx.fillRect(0, 0, tw, th);
        ctx.drawImage(source, 0, 0, tw, th);
        return canvas.toDataURL('image/jpeg', 0.76);
      }
    } catch {
      // Fallback below
    } finally {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    return generateFallbackThumbnailDataUrl(file.name, `${w}×${h} · ${ext}`, 320, 240);
  };

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(file);
        const w = bitmap.width || 800;
        const h = bitmap.height || 600;
        const previewUrl = drawScaledThumbnail(bitmap, w, h);
        bitmap.close?.();
        return {
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          path: file.name,
          sizeBytes: file.size,
          format: ext,
          width: w,
          height: h,
          previewUrl,
          nativeFile: file,
        };
      } catch {
        // Fall through to HTMLImageElement
      }
    }

    return await new Promise<PixelFile>((resolve) => {
      const img = new Image();
      let settled = false;
      const cleanup = () => {
        clearTimeout(timeoutId);
        img.onload = null;
        img.onerror = null;
        img.src = '';
      };
      const finishFallback = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          path: file.name,
          sizeBytes: file.size,
          format: ext,
          width: 800,
          height: 600,
          previewUrl: generateFallbackThumbnailDataUrl(file.name, ext, 320, 240),
          nativeFile: file,
        });
      };
      const timeoutId = setTimeout(finishFallback, 5000);
      img.onload = () => {
        if (settled) return;
        settled = true;
        const w = img.naturalWidth || 800;
        const h = img.naturalHeight || 600;
        const previewUrl = drawScaledThumbnail(img, w, h);
        cleanup();
        resolve({
          id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          path: file.name,
          sizeBytes: file.size,
          format: ext,
          width: w,
          height: h,
          previewUrl,
          nativeFile: file,
        });
      };
      img.onerror = finishFallback;
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function inspectLocalImages(files: File[]): Promise<PixelFile[]> {
  return Promise.all(files.map((f) => inspectLocalImage(f)));
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 3500): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface OEmbedResponse {
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
  duration?: number;
}

export async function analyzeRemoteMediaUrl(rawUrl: string): Promise<{
  metadata: GrabMetadata;
  traceLogs: string[];
}> {
  const validation = validateMediaUrl(rawUrl);
  if (!validation.valid) {
    throw new Error(validation.reason || 'Invalid media URL');
  }
  const normalizedUrl = validation.normalizedUrl;

  // 1. Try local Express server proxy when running in HTTP(S) dev/preview server
  if (
    typeof window !== 'undefined' &&
    !(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ &&
    window.location.protocol.startsWith('http')
  ) {
    try {
      const apiRes = await fetchJsonWithTimeout<{
        metadata: Omit<GrabMetadata, 'durationFormatted'> & { durationFormatted?: string };
        traceLogs: string[];
      }>(`/api/analyze?url=${encodeURIComponent(normalizedUrl)}`, 6000);
      if (apiRes && apiRes.metadata) {
        const fallbackCard = generateFallbackThumbnailDataUrl(
          apiRes.metadata.title,
          apiRes.metadata.domain
        );
        return {
          metadata: {
            ...apiRes.metadata,
            durationFormatted:
              apiRes.metadata.durationFormatted ||
              formatExactDuration(apiRes.metadata.durationSeconds),
            fallbackThumbnailUrl: apiRes.metadata.fallbackThumbnailUrl || fallbackCard,
          },
          traceLogs: apiRes.traceLogs || [],
        };
      }
    } catch {
      // Fall back to direct client-side resolution
    }
  }

  const platform = detectPlatform(normalizedUrl);
  const domain = extractDomain(normalizedUrl);
  const videoId = extractYouTubeId(normalizedUrl);
  const traceLogs: string[] = [];

  if (videoId) {
    const hqThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    try {
      const noembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}`;
      const oembed = await fetchJsonWithTimeout<OEmbedResponse>(noembedUrl, 2500);
      if (oembed.title) {
        const est = deterministicEstimateDuration(videoId);
        traceLogs.push('Fetched title and author via oEmbed (duration estimated)');
        return {
          metadata: {
            url: normalizedUrl,
            videoId,
            platform: 'YouTube',
            domain,
            title: oembed.title,
            author: oembed.author_name || 'YouTube Channel',
            viewCount: null,
            durationSeconds: est,
            durationFormatted: formatExactDuration(est),
            durationSource: 'estimated',
            thumbnailUrl: oembed.thumbnail_url || hqThumb,
            fallbackThumbnailUrl: hqThumb,
          },
          traceLogs,
        };
      }
    } catch {
      traceLogs.push('YouTube oEmbed unavailable, using video ID fallback');
    }

    const est = deterministicEstimateDuration(videoId);
    return {
      metadata: {
        url: normalizedUrl,
        videoId,
        platform: 'YouTube',
        domain,
        title: `YouTube Video (${videoId})`,
        author: 'YouTube Channel',
        viewCount: null,
        durationSeconds: est,
        durationFormatted: formatExactDuration(est),
        durationSource: 'estimated',
        thumbnailUrl: hqThumb,
        fallbackThumbnailUrl: generateFallbackThumbnailDataUrl(`YouTube Video (${videoId})`, domain),
      },
      traceLogs,
    };
  }

  // Vimeo oEmbed (exact duration)
  if (platform === 'Vimeo') {
    try {
      const vimeoUrl = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(normalizedUrl)}`;
      const vimeo = await fetchJsonWithTimeout<OEmbedResponse>(vimeoUrl, 2000);
      if (vimeo.title) {
        const hasDuration = typeof vimeo.duration === 'number' && vimeo.duration > 0;
        const dur = hasDuration
          ? (vimeo.duration as number)
          : deterministicEstimateDuration(normalizedUrl);
        traceLogs.push(`Resolved Vimeo oEmbed (${hasDuration ? 'exact' : 'estimated'})`);
        return {
          metadata: {
            url: normalizedUrl,
            videoId: null,
            platform: 'Vimeo',
            domain,
            title: vimeo.title,
            author: vimeo.author_name || 'Vimeo Creator',
            viewCount: null,
            durationSeconds: dur,
            durationFormatted: formatExactDuration(dur),
            durationSource: hasDuration ? 'exact' : 'estimated',
            thumbnailUrl:
              vimeo.thumbnail_url || generateFallbackThumbnailDataUrl(vimeo.title, domain),
            fallbackThumbnailUrl: generateFallbackThumbnailDataUrl(vimeo.title, domain),
          },
          traceLogs,
        };
      }
    } catch {
      traceLogs.push('Vimeo oEmbed unavailable');
    }
  }

  // Public noembed fallback for SoundCloud, TikTok, X, Instagram, etc.
  try {
    const noembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(normalizedUrl)}`;
    const res = await fetchJsonWithTimeout<OEmbedResponse>(noembedUrl, 2000);
    if (res.title) {
      const est = deterministicEstimateDuration(normalizedUrl);
      traceLogs.push('Resolved metadata via noembed');
      return {
        metadata: {
          url: normalizedUrl,
          videoId: null,
          platform,
          domain,
          title: res.title,
          author: res.author_name || domain,
          viewCount: null,
          durationSeconds: est,
          durationFormatted: formatExactDuration(est),
          durationSource: 'estimated',
          thumbnailUrl:
            res.thumbnail_url || generateFallbackThumbnailDataUrl(res.title, domain),
          fallbackThumbnailUrl: generateFallbackThumbnailDataUrl(res.title, domain),
        },
        traceLogs,
      };
    }
  } catch {
    traceLogs.push('Remote oEmbed blocked or unavailable, using generated preview card');
  }

  let slugTitle = `${platform} Media`;
  try {
    const parsed = new URL(normalizedUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    if (seg && seg.length > 2) {
      slugTitle = decodeURIComponent(seg).replace(/[-_]+/g, ' ').slice(0, 64);
    }
  } catch {
    // keep default
  }

  const est = deterministicEstimateDuration(normalizedUrl);
  const generatedCard = generateFallbackThumbnailDataUrl(slugTitle, domain);

  return {
    metadata: {
      url: normalizedUrl,
      videoId: null,
      platform,
      domain,
      title: slugTitle,
      author: domain,
      viewCount: null,
      durationSeconds: est,
      durationFormatted: formatExactDuration(est),
      durationSource: 'estimated',
      thumbnailUrl: generatedCard,
      fallbackThumbnailUrl: generatedCard,
    },
    traceLogs,
  };
}
