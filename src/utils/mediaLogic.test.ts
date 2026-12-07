import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampConcurrentJobs,
  clampDownloadsHistory,
  computeAspectDimensions,
  computePresetDimensions,
  detectMuxFileKind,
  detectPlatform,
  deterministicEstimateDuration,
  estimateGrabSizeBytes,
  estimateMuxBytes,
  estimatePixelBytes,
  extractYouTubeId,
  formatBytes,
  formatDuration,
  formatSavingsPctBadge,
  getAudioBitrateAvailability,
  getCrfHint,
  getEncoderString,
  getGrabResolutionAvailability,
  getImageMaxResolutionAvailability,
  getImageQualityHint,
  getMuxContainerAvailability,
  getMuxHardwareAvailability,
  getMuxResolutionAvailability,
  getRecommendedDownloadsView,
  getRecommendedGrabSettings,
  getRecommendedMuxSettings,
  getRecommendedPixelSettings,
  isIcoOversized,
  isLosslessAudioFormat,
  isLosslessImageFormat,
  joinPlatformPath,
  muxResolutionToScaleHeight,
  resolvePixelOutputFormat,
  supportsCombineOutputFormat,
  validateMediaUrl,
} from './mediaLogic';
import { formatExactDuration } from './mediaInspector';

test('validateMediaUrl accepts valid links and rejects invalid or dangerous links', () => {
  const validYt = validateMediaUrl('youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(validYt.valid, true);
  assert.match(validYt.normalizedUrl, /^https:\/\/youtube\.com/);

  assert.equal(validateMediaUrl('').valid, false);
  assert.equal(validateMediaUrl('not a url').valid, false);
  assert.equal(validateMediaUrl('hello').valid, false);
  assert.equal(validateMediaUrl('javascript:alert(1)').valid, false);
  assert.equal(validateMediaUrl('ftp://example.com/file').valid, false);
});

test('extractYouTubeId parses watch, youtu.be, and shorts URLs', () => {
  assert.equal(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeId('https://youtu.be/jNQXAC9IVRw?t=12'), 'jNQXAC9IVRw');
  assert.equal(extractYouTubeId('https://youtube.com/shorts/aqz-KE-bpKQ'), 'aqz-KE-bpKQ');
  assert.equal(extractYouTubeId('https://vimeo.com/123456'), null);
});

test('detectPlatform identifies supported video & audio platforms across yt-dlp domains', () => {
  assert.equal(detectPlatform('https://youtu.be/abc12345678'), 'YouTube');
  assert.equal(detectPlatform('https://vimeo.com/987654'), 'Vimeo');
  assert.equal(detectPlatform('https://www.tiktok.com/@user/video/1'), 'TikTok');
  assert.equal(detectPlatform('https://x.com/user/status/1'), 'X');
  assert.equal(detectPlatform('https://www.instagram.com/reel/xyz/'), 'Instagram');
  assert.equal(detectPlatform('https://soundcloud.com/artist/track'), 'SoundCloud');
  assert.equal(detectPlatform('https://www.facebook.com/watch/?v=123'), 'Facebook');
  assert.equal(detectPlatform('https://www.reddit.com/r/videos/comments/abc/title/'), 'Reddit');
  assert.equal(detectPlatform('https://www.twitch.tv/videos/123456'), 'Twitch');
  assert.equal(detectPlatform('https://www.pinterest.com/pin/123456/'), 'Pinterest');
  assert.equal(detectPlatform('https://artist.bandcamp.com/track/song'), 'Bandcamp');
  assert.equal(detectPlatform('https://example-archive.org/media/clip'), 'Web');
});

test('formatDuration, formatExactDuration, and formatBytes produce aligned readable strings', () => {
  assert.equal(formatDuration(213), '3:33');
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatExactDuration(213), '03:33');
  assert.equal(formatExactDuration(3665), '01:01:05');
  assert.equal(formatExactDuration(NaN), '00:00');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(1024 * 1024 * 512), '512.00 MB');
});

test('estimateGrabSizeBytes scales down for 720p and audio M4A', () => {
  const s4k = estimateGrabSizeBytes(120, '2160p', 'MP4');
  const s720 = estimateGrabSizeBytes(120, '720p', 'MP4');
  const m4a = estimateGrabSizeBytes(120, 'audio', 'M4A');
  assert.ok(s720 < s4k);
  assert.ok(m4a < s720);
});

test('getEncoderString maps all 7 codecs and hardware targets to FFmpeg encoders', () => {
  assert.equal(getEncoderString('h264', 'nvenc'), 'h264_nvenc');
  assert.equal(getEncoderString('hevc', 'qsv'), 'hevc_qsv');
  assert.equal(getEncoderString('hevc', 'amf'), 'hevc_amf');
  assert.equal(getEncoderString('hevc', 'cpu'), 'libx265');
  assert.equal(getEncoderString('av1', 'nvenc'), 'av1_nvenc');
  assert.equal(getEncoderString('av1', 'cpu'), 'libaom-av1');
  assert.equal(getEncoderString('vp9', 'cpu'), 'libvpx-vp9');
  assert.equal(getEncoderString('vp8', 'cpu'), 'libvpx');
  assert.equal(getEncoderString('prores', 'cpu'), 'prores_ks');
  assert.equal(getEncoderString('mpeg4', 'cpu'), 'mpeg4');
});

test('Mux container, hardware, and audio bitrate availability enforce compatibility', () => {
  const proresContainers = getMuxContainerAvailability('prores');
  assert.equal(proresContainers.disabled.MP4, true);
  assert.equal(proresContainers.disabled.WEBM, true);
  assert.equal(proresContainers.disabled.MOV, false);
  assert.equal(proresContainers.preferredAvailable, 'MOV');

  const vp9Containers = getMuxContainerAvailability('vp9');
  assert.equal(vp9Containers.disabled.MOV, true);
  assert.equal(vp9Containers.disabled.WEBM, false);
  assert.equal(vp9Containers.preferredAvailable, 'WEBM');

  const vp8Containers = getMuxContainerAvailability('vp8');
  assert.equal(vp8Containers.disabled.MP4, true);
  assert.equal(vp8Containers.preferredAvailable, 'WEBM');

  const h264Containers = getMuxContainerAvailability('h264');
  assert.equal(h264Containers.disabled.WEBM, true);
  assert.equal(h264Containers.preferredAvailable, 'MP4');

  const vp9Hw = getMuxHardwareAvailability(
    'vp9',
    { nvenc: true, qsv: true, amf: true, cpu: true },
    true
  );
  assert.equal(vp9Hw.disabled.nvenc, true);
  assert.equal(vp9Hw.disabled.cpu, false);
  assert.equal(vp9Hw.preferredAvailable, 'cpu');

  assert.equal(isLosslessAudioFormat('FLAC'), true);
  assert.equal(isLosslessAudioFormat('MP3'), false);
  const flacBr = getAudioBitrateAvailability('FLAC');
  assert.equal(flacBr.disabled['320'], true);
  assert.equal(flacBr.disabled.lossless, false);
  assert.equal(flacBr.preferredAvailable, 'lossless');
});

test('getCrfHint categorizes quality ranges', () => {
  assert.equal(getCrfHint(18), 'near-lossless');
  assert.equal(getCrfHint(23), 'balanced');
  assert.equal(getCrfHint(27), 'compact');
  assert.equal(getCrfHint(31), 'tiny');
});

test('estimateMuxBytes shrinks with compression and handles audio-only and ProRes', () => {
  const sample = {
    name: 'clip.mp4',
    path: 'C:\\clip.mp4',
    sizeBytes: 1_000_000_000,
    durationSeconds: 120,
    durationFormatted: '02:00',
    codec: 'H.264',
    fps: 60,
    width: 3840,
    height: 2160,
    thumbnailUrl: '',
  };
  const remuxOnly = estimateMuxBytes(sample, {
    outputMode: 'video-audio',
    compressEnabled: false,
    resolution: 'original',
    codec: 'hevc',
    container: 'MP4',
    hardware: 'auto',
    crf: 23,
    audioFormat: 'M4A',
    audioBitrate: '256',
    audioTrack: 'track-1',
  });
  const compactHevc = estimateMuxBytes(
    sample,
    {
      outputMode: 'video-audio',
      compressEnabled: true,
      resolution: '1080p',
      codec: 'hevc',
      container: 'MKV',
      hardware: 'nvenc',
      crf: 28,
      audioFormat: 'M4A',
      audioBitrate: '256',
      audioTrack: 'track-1',
    },
    { nvenc: true, qsv: false, amf: false, cpu: true }
  );
  const audioExtract = estimateMuxBytes(sample, {
    outputMode: 'audio-only',
    compressEnabled: false,
    resolution: 'original',
    codec: 'hevc',
    container: 'MP4',
    hardware: 'auto',
    crf: 23,
    audioFormat: 'M4A',
    audioBitrate: '256',
    audioTrack: 'track-1',
  });
  const proresMov = estimateMuxBytes(sample, {
    outputMode: 'video-audio',
    compressEnabled: true,
    resolution: '4K',
    codec: 'prores',
    container: 'MOV',
    hardware: 'cpu',
    crf: 23,
    audioFormat: 'M4A',
    audioBitrate: '256',
    audioTrack: 'track-1',
  });
  assert.ok(compactHevc < remuxOnly);
  assert.ok(audioExtract < compactHevc);
  assert.ok(proresMov > sample.sizeBytes);
});

test('Pixel helpers enforce lossless rules across 15 formats, ICO cap, aspect lock, and combine mode', () => {
  assert.equal(isLosslessImageFormat('PNG'), true);
  assert.equal(isLosslessImageFormat('TIFF'), true);
  assert.equal(isLosslessImageFormat('BMP'), true);
  assert.equal(isLosslessImageFormat('ICO'), true);
  assert.equal(isLosslessImageFormat('TGA'), true);
  assert.equal(isLosslessImageFormat('PSD'), true);
  assert.equal(isLosslessImageFormat('WEBP'), false);
  assert.equal(isLosslessImageFormat('HEIC'), false);
  assert.equal(isLosslessImageFormat('JPEG'), false);

  assert.equal(isIcoOversized(512, 512), true);
  assert.equal(isIcoOversized(256, 256), false);

  assert.equal(supportsCombineOutputFormat('PDF'), true);
  assert.equal(supportsCombineOutputFormat('TIFF'), true);
  assert.equal(supportsCombineOutputFormat('PNG'), false);

  const resized = computeAspectDimensions(1600, 1200, 'width', 800);
  assert.deepEqual(resized, { width: 800, height: 600 });

  const file = {
    id: 'img-1',
    name: 'photo.png',
    path: 'C:\\photo.png',
    sizeBytes: 4_000_000,
    format: 'PNG',
    width: 1600,
    height: 1200,
    previewUrl: '',
  };
  const webpSize = estimatePixelBytes(file, {
    format: 'WEBP',
    quality: 85,
    maxResolution: 'original',
    width: 1600,
    height: 1200,
    aspectLocked: true,
    stripMetadata: true,
    outputMode: 'separate',
  });
  const bmpSize = estimatePixelBytes(file, {
    format: 'BMP',
    quality: 85,
    maxResolution: 'original',
    width: 1600,
    height: 1200,
    aspectLocked: true,
    stripMetadata: true,
    outputMode: 'separate',
  });
  assert.ok(webpSize < bmpSize);
});

test('File-aware Recommended helpers choose optimal defaults per tab', () => {
  const scRec = getRecommendedGrabSettings({
    url: 'https://soundcloud.com/artist/track',
    videoId: null,
    platform: 'SoundCloud',
    domain: 'soundcloud.com',
    title: 'Track',
    author: 'Artist',
    viewCount: null,
    durationSeconds: 180,
    durationFormatted: '03:00',
    durationSource: 'exact',
    thumbnailUrl: null,
    fallbackThumbnailUrl: null,
  });
  assert.deepEqual(scRec, { resolution: 'audio', container: 'M4A' });

  const muxAudioRec = getRecommendedMuxSettings({
    name: 'song.flac',
    path: 'song.flac',
    sizeBytes: 25_000_000,
    durationSeconds: 200,
    durationFormatted: '03:20',
    codec: 'FLAC',
    fps: 0,
    width: 0,
    height: 0,
    thumbnailUrl: '',
    isAudioOnly: true,
  });
  assert.equal(muxAudioRec.outputMode, 'audio-only');
  assert.equal(muxAudioRec.audioFormat, 'FLAC');
  assert.equal(muxAudioRec.audioBitrate, 'lossless');

  const pixelIconRec = getRecommendedPixelSettings([
    {
      id: 'i-1',
      name: 'icon.svg',
      path: 'icon.svg',
      sizeBytes: 42_000,
      format: 'SVG',
      width: 512,
      height: 512,
      previewUrl: '',
    },
  ]);
  assert.equal(pixelIconRec.format, 'PNG');
  assert.equal(pixelIconRec.stripMetadata, true);

  assert.equal(
    getRecommendedDownloadsView([
      {
        id: '1',
        kind: 'image',
        origin: 'converted',
        filename: 'a.webp',
        format: 'WEBP',
        sizeBytes: 1000,
        path: 'a.webp',
        thumbnailUrl: null,
        createdAt: 1,
      },
      {
        id: '2',
        kind: 'image',
        origin: 'converted',
        filename: 'b.webp',
        format: 'WEBP',
        sizeBytes: 1000,
        path: 'b.webp',
        thumbnailUrl: null,
        createdAt: 2,
      },
    ]),
    'grid'
  );
});

test('joinPlatformPath uses Windows backslash when folder is Windows path', () => {
  assert.equal(
    joinPlatformPath('C:\\Users\\Studio\\Downloads\\Grabbit', 'video.mp4'),
    'C:\\Users\\Studio\\Downloads\\Grabbit\\video.mp4'
  );
  assert.equal(
    joinPlatformPath('/home/user/Downloads', 'video.mp4'),
    '/home/user/Downloads/video.mp4'
  );
});

test('getGrabResolutionAvailability caps above source resolution and handles audio-only sources', () => {
  const hdMeta = {
    url: 'https://example.com/v',
    videoId: null,
    platform: 'YouTube' as const,
    domain: 'youtube.com',
    title: 'HD Video',
    author: 'Creator',
    viewCount: null,
    durationSeconds: 60,
    durationFormatted: '01:00',
    durationSource: 'exact' as const,
    thumbnailUrl: null,
    fallbackThumbnailUrl: null,
    maxHeight: 1080,
  };
  const hdAvail = getGrabResolutionAvailability(hdMeta);
  assert.equal(hdAvail.disabled['2160p'], true);
  assert.equal(hdAvail.disabled['1440p'], true);
  assert.equal(hdAvail.disabled['1080p'], false);
  assert.equal(hdAvail.highestAvailable, '1080p');
  assert.match(hdAvail.reasons['2160p'] || '', /Source max: 1080p/);

  const scAvail = getGrabResolutionAvailability({ ...hdMeta, platform: 'SoundCloud', maxHeight: undefined });
  assert.equal(scAvail.disabled['1080p'], true);
  assert.equal(scAvail.disabled.audio, false);
  assert.equal(scAvail.highestAvailable, 'audio');
});

test('Mux & Pixel helpers detect kinds, prevent upscaling, resize accurately, and migrate legacy paths', () => {
  assert.equal(detectMuxFileKind('clip.mkv'), 'video');
  assert.equal(detectMuxFileKind('song.flac'), 'audio');
  assert.equal(detectMuxFileKind('notes.txt'), null);

  const hdAvail = getMuxResolutionAvailability({
    name: 'clip.mp4',
    path: 'clip.mp4',
    sizeBytes: 100_000_000,
    durationSeconds: 30,
    durationFormatted: '00:30',
    codec: 'H.264',
    fps: 60,
    width: 1920,
    height: 1080,
    thumbnailUrl: '',
  });
  assert.equal(hdAvail.disabled['4K'], true);
  assert.equal(hdAvail.disabled['1080p'], false);

  const smallImgAvail = getImageMaxResolutionAvailability({ width: 1600, height: 1200 });
  assert.equal(smallImgAvail.disabled.original, false);
  assert.equal(smallImgAvail.disabled['2160p'], true);
  assert.equal(smallImgAvail.disabled['1440p'], true);
  assert.equal(smallImgAvail.disabled['1080p'], false);
  assert.equal(smallImgAvail.disabled['720p'], false);

  const dims = computePresetDimensions(3200, 2400, '1080p');
  assert.deepEqual(dims, { width: 1440, height: 1080, scaled: true });

  assert.equal(resolvePixelOutputFormat('PNG', 'keep'), 'PNG');
  assert.equal(resolvePixelOutputFormat('PNG', 'WEBP'), 'WEBP');
  assert.equal(getImageQualityHint(30), 'tiny');
  assert.equal(getImageQualityHint(75), 'balanced');
  assert.equal(getImageQualityHint(92), 'near-lossless');

  assert.equal(formatSavingsPctBadge(1000, 580), '-42%');
  assert.equal(formatSavingsPctBadge(1000, 1120), '+12%');
  assert.equal(clampDownloadsHistory(Array.from({ length: 140 }, (_, i) => i)).length, 100);
  assert.equal(clampConcurrentJobs(0), 1);
  assert.equal(clampConcurrentJobs(3), 3);
  assert.equal(clampConcurrentJobs(9), 4);
  assert.equal(clampConcurrentJobs(undefined), 2);

  assert.equal(muxResolutionToScaleHeight('original'), null);
  assert.equal(muxResolutionToScaleHeight('4K'), 2160);
  assert.equal(muxResolutionToScaleHeight('1440p'), 1440);
  assert.equal(muxResolutionToScaleHeight('1080p'), 1080);
  assert.equal(muxResolutionToScaleHeight('720p'), 720);

  const durA = deterministicEstimateDuration('seed-abc');
  const durB = deterministicEstimateDuration('seed-abc');
  assert.equal(durA, durB);
  assert.ok(durA >= 135 && durA < 880);
});
