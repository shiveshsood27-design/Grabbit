import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  detectPlatform,
  deterministicEstimateDuration,
  extractDomain,
  extractYouTubeId,
} from './src/utils/mediaLogic';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function fetchWithTimeout(url: string, timeoutMs = 2000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json, text/html',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function withDeadline<T>(promise: Promise<T>, ms: number, fallbackValue: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallbackValue), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(fallbackValue);
      });
  });
}

async function resolveYouTubeThumbnail(videoId: string): Promise<{ primary: string; fallback: string }> {
  const maxRes = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
  const hq = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    try {
      const resp = await fetch(maxRes, { method: 'HEAD', signal: controller.signal });
      if (resp.ok) {
        return { primary: maxRes, fallback: hq };
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Fall back to hqdefault.jpg which exists for all YouTube videos
  }
  return { primary: hq, fallback: hq };
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.get('/api/analyze', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }

    const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    const platform = detectPlatform(normalizedUrl);
    const domain = extractDomain(normalizedUrl);
    const videoId = extractYouTubeId(normalizedUrl);
    const traceLogs: string[] = [];

    if (videoId) {
      const oembedFetch = withDeadline(
        (async () => {
          const resp = await fetchWithTimeout(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(
              `https://www.youtube.com/watch?v=${videoId}`
            )}&format=json`,
            1800
          );
          if (!resp.ok) return {};
          return (await resp.json()) as { title?: string; author_name?: string };
        })(),
        2000,
        {} as { title?: string; author_name?: string }
      );

      const watchFetch = withDeadline(
        (async () => {
          const resp = await fetchWithTimeout(`https://www.youtube.com/watch?v=${videoId}`, 2000);
          if (!resp.ok) {
            return { durationSeconds: null, viewCount: null, title: '' };
          }
          const html = await resp.text();
          const lenMatch = html.match(/"lengthSeconds":"(\d+)"/);
          const viewMatch = html.match(/"viewCount":"(\d+)"/);
          const titleMatch = html.match(/<title>(.*?) - YouTube<\/title>/);
          return {
            durationSeconds: lenMatch ? Number(lenMatch[1]) : null,
            viewCount: viewMatch ? Number(viewMatch[1]) : null,
            title: titleMatch ? titleMatch[1] : '',
          };
        })(),
        2200,
        { durationSeconds: null, viewCount: null, title: '' }
      );

      const thumbPromise = withDeadline(resolveYouTubeThumbnail(videoId), 1500, {
        primary: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        fallback: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      });

      const [oembedVal, watchVal, thumb] = await Promise.all([
        oembedFetch,
        watchFetch,
        thumbPromise,
      ]);

      const title = oembedVal.title || watchVal.title || `YouTube Video (${videoId})`;
      const author = oembedVal.author_name || 'YouTube Creator';
      const durationSeconds = watchVal.durationSeconds;
      const viewCount = watchVal.viewCount;

      traceLogs.push(
        durationSeconds
          ? 'Resolved exact video duration and metadata'
          : title !== `YouTube Video (${videoId})`
          ? 'Resolved title/author via YouTube oEmbed (duration estimated)'
          : 'YouTube metadata endpoints unreachable; using deterministic fallback'
      );

      res.json({
        metadata: {
          url: normalizedUrl,
          videoId,
          platform: 'YouTube',
          domain,
          title,
          author,
          viewCount,
          durationSeconds: durationSeconds ?? deterministicEstimateDuration(videoId),
          durationSource: durationSeconds ? 'exact' : 'estimated',
          thumbnailUrl: thumb.primary,
          fallbackThumbnailUrl: thumb.fallback,
        },
        traceLogs,
      });
      return;
    }

    // Vimeo oEmbed (exact duration)
    if (platform === 'Vimeo') {
      const vimeo = await withDeadline(
        (async () => {
          const vimeoResp = await fetchWithTimeout(
            `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(normalizedUrl)}`,
            1800
          );
          if (!vimeoResp.ok) return null;
          return (await vimeoResp.json()) as {
            title?: string;
            author_name?: string;
            thumbnail_url?: string;
            duration?: number;
          };
        })(),
        2000,
        null
      );

      if (vimeo?.title) {
        const hasDur = typeof vimeo.duration === 'number' && vimeo.duration > 0;
        traceLogs.push(`Resolved Vimeo oEmbed (${hasDur ? 'exact' : 'estimated'})`);
        res.json({
          metadata: {
            url: normalizedUrl,
            videoId: null,
            platform: 'Vimeo',
            domain,
            title: vimeo.title,
            author: vimeo.author_name || 'Vimeo Creator',
            viewCount: null,
            durationSeconds: hasDur
              ? (vimeo.duration as number)
              : deterministicEstimateDuration(normalizedUrl),
            durationSource: hasDur ? 'exact' : 'estimated',
            thumbnailUrl: vimeo.thumbnail_url || null,
            fallbackThumbnailUrl: null,
          },
          traceLogs,
        });
        return;
      }
    }

    // Generic oEmbed via noembed
    const noembedData = await withDeadline(
      (async () => {
        const noembedResp = await fetchWithTimeout(
          `https://noembed.com/embed?url=${encodeURIComponent(normalizedUrl)}`,
          1800
        );
        if (!noembedResp.ok) return null;
        return (await noembedResp.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
      })(),
      2000,
      null
    );

    if (noembedData?.title) {
      traceLogs.push('Resolved metadata via oEmbed');
      res.json({
        metadata: {
          url: normalizedUrl,
          videoId: null,
          platform,
          domain,
          title: noembedData.title,
          author: noembedData.author_name || domain,
          viewCount: null,
          durationSeconds: deterministicEstimateDuration(normalizedUrl),
          durationSource: 'estimated',
          thumbnailUrl: noembedData.thumbnail_url || null,
          fallbackThumbnailUrl: null,
        },
        traceLogs,
      });
      return;
    }

    res.json({
      metadata: {
        url: normalizedUrl,
        videoId: null,
        platform,
        domain,
        title: `${platform} Media`,
        author: domain,
        viewCount: null,
        durationSeconds: deterministicEstimateDuration(normalizedUrl),
        durationSource: 'estimated',
        thumbnailUrl: null,
        fallbackThumbnailUrl: null,
      },
      traceLogs,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Grabbit server running on http://localhost:${PORT}`);
  });
}

void startServer();
