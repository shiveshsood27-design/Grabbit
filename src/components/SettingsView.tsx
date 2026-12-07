import React from 'react';
import {
  CheckCircle2,
  Cookie,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { APP_ICON, APP_NAME, APP_TAGLINE, APP_VERSION } from '../config/brand';
import { backendBridge } from '../services/backendBridge';
import type {
  AppSettings,
  CookieSource,
  EngineInfo,
  GrabContainer,
  GrabResolution,
  MuxAudioFormat,
  MuxCodec,
  MuxContainer,
  MuxHardware,
  ThemeMode,
} from '../types/grabbit';
import {
  SpringButton,
  SpringDropdown,
  SpringSpinner,
  SpringSwitch,
} from './SpringControls';

interface SettingsViewProps {
  settings: AppSettings;
  engines: EngineInfo[];
  hasActiveQueueJobs: boolean;
  downloadsCount: number;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onCheckEngineUpdate: (id: EngineInfo['id']) => void;
  onClearDownloadsHistory: () => void;
  onResetSettings: () => void;
  onNotify: (title: string, detail?: string, tone?: 'accent' | 'success' | 'warn' | 'danger') => void;
}

const THEME_WIREFRAMES: Array<{
  id: ThemeMode;
  label: string;
  canvas: string;
  sidebar: string;
  card: string;
  line: string;
  pill: string;
  recommended?: boolean;
}> = [
  {
    id: 'black',
    label: 'Black',
    canvas: '#020204',
    sidebar: '#050508',
    card: '#111216',
    line: '#22242C',
    pill: 'rgba(255,255,255,0.24)',
    recommended: true,
  },
  {
    id: 'grey',
    label: 'Grey',
    canvas: '#16181E',
    sidebar: '#111318',
    card: '#222630',
    line: '#363C4A',
    pill: 'rgba(255,255,255,0.28)',
  },
  {
    id: 'white',
    label: 'White',
    canvas: '#ECEEF2',
    sidebar: '#E4E7ED',
    card: '#FFFFFF',
    line: '#D2D7E0',
    pill: 'rgba(17,18,21,0.18)',
  },
];

const CONCURRENCY_OPTIONS: Array<{ value: 1 | 2 | 3 | 4; label: string; rec?: boolean }> = [
  { value: 1, label: '1' },
  { value: 2, label: '2', rec: true },
  { value: 3, label: '3' },
  { value: 4, label: '4' },
];

export const SettingsView: React.FC<SettingsViewProps> = React.memo(({
  settings,
  engines,
  hasActiveQueueJobs,
  downloadsCount,
  onUpdateSettings,
  onCheckEngineUpdate,
  onClearDownloadsHistory,
  onResetSettings,
  onNotify,
}) => {
  const handleBrowseFolder = async (
    key: 'grabFolder' | 'muxFolder' | 'pixelFolder',
    currentFolder: string,
    label: string
  ) => {
    try {
      const picked = await backendBridge.pickDestinationFolder(currentFolder);
      if (picked) {
        onUpdateSettings({ [key]: picked });
        onNotify(`${label} updated`, picked, 'success');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Could not select folder.';
      onNotify(`Failed to update ${label}`, detail, 'danger');
    }
  };

  const handleOpenFolder = async (folderPath: string, label: string) => {
    try {
      const opened = await backendBridge.openFolderPath(folderPath);
      if (!opened) {
        onNotify(label, folderPath, 'accent');
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : folderPath;
      onNotify(`Could not open ${label}`, detail, 'danger');
    }
  };

  const destinationRows: Array<{
    tool: 'grab' | 'mux' | 'pixel';
    id: string;
    label: string;
    value: string;
    key: 'grabFolder' | 'muxFolder' | 'pixelFolder';
  }> = [
    {
      tool: 'grab',
      id: 'grab-folder-input',
      label: 'Grab Destination',
      value: settings.grabFolder,
      key: 'grabFolder',
    },
    {
      tool: 'mux',
      id: 'mux-folder-input',
      label: 'Mux Destination',
      value: settings.muxFolder,
      key: 'muxFolder',
    },
    {
      tool: 'pixel',
      id: 'pixel-folder-input',
      label: 'Pixel Destination',
      value: settings.pixelFolder,
      key: 'pixelFolder',
    },
  ];

  const isRecommendedDefaults =
    settings.defaultResolution === '2160p' &&
    settings.defaultContainer === 'MP4' &&
    settings.defaultVideoContainer === 'MP4' &&
    settings.defaultVideoCodec === 'hevc' &&
    settings.defaultAudioFormat === 'M4A' &&
    settings.defaultHardware === 'auto' &&
    settings.defaultImageQuality === 85 &&
    settings.defaultStripMetadata === true &&
    settings.maxConcurrentJobs === 2;

  const applyRecommendedDefaults = () => {
    onUpdateSettings({
      defaultResolution: '2160p',
      defaultContainer: 'MP4',
      defaultVideoContainer: 'MP4',
      defaultVideoCodec: 'hevc',
      defaultAudioFormat: 'M4A',
      defaultHardware: 'auto',
      defaultImageQuality: 85,
      defaultStripMetadata: true,
      maxConcurrentJobs: 2,
    });
    onNotify('Recommended defaults restored', 'Applied optimal Grab, Mux, Pixel, and queue settings', 'accent');
  };

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5 pb-6">
      {/* APPEARANCE */}
      <section className="grabbit-card space-y-5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="type-h2 text-[var(--text)]">Appearance</h2>
            <p className="type-xs mt-0.5 text-[var(--text-3)]">
              Elevated frosted surfaces with Apple System Blue accents and state-reactive ambient glow.
            </p>
          </div>
          <span
            data-testid="settings-version-pill"
            className="type-num rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2.5 py-1 text-[11px] text-[var(--text-2)]"
          >
            Version {APP_VERSION}
          </span>
        </div>

        <div>
          <span className="type-eyebrow mb-2.5 block text-[var(--text-3)]">Theme</span>
          <div className="grid grid-cols-3 gap-3">
            {THEME_WIREFRAMES.map((theme) => {
              const active = settings.theme === theme.id;
              return (
                <SpringButton
                  key={theme.id}
                  type="button"
                  data-testid={`theme-btn-${theme.id}`}
                  onClick={() => onUpdateSettings({ theme: theme.id })}
                  aria-pressed={active}
                  className={`seg-btn flex flex-col gap-2.5 p-3 text-left ${
                    active ? 'active' : ''
                  }`}
                >
                  <div
                    className="flex h-16 w-full flex-col overflow-hidden rounded-lg"
                    style={{
                      backgroundColor: theme.canvas,
                      border: `1px solid ${theme.line}`,
                    }}
                  >
                    <div
                      className="h-2.5 w-full shrink-0"
                      style={{
                        backgroundColor: theme.sidebar,
                        borderBottom: `1px solid ${theme.line}`,
                      }}
                    />
                    <div className="flex min-h-0 flex-1">
                      <div
                        className="flex w-4 shrink-0 flex-col items-center gap-1 py-1.5"
                        style={{
                          backgroundColor: theme.sidebar,
                          borderRight: `1px solid ${theme.line}`,
                        }}
                      >
                        <span
                          className="h-2 w-2 rounded-[2px]"
                          style={{
                            backgroundColor: theme.id === 'white' ? '#111215' : '#FFFFFF',
                          }}
                        />
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: theme.pill }} />
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: theme.pill }} />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="grid flex-1 grid-cols-12 gap-1.5 p-1.5">
                          <div
                            className="col-span-5 rounded-[4px]"
                            style={{
                              backgroundColor: theme.card,
                              border: `1px solid ${theme.line}`,
                            }}
                          />
                          <div
                            className="col-span-7 rounded-[4px]"
                            style={{
                              backgroundColor: theme.card,
                              border: `1px solid ${theme.line}`,
                            }}
                          />
                        </div>
                        <div
                          className="h-2.5 w-full shrink-0"
                          style={{
                            backgroundColor: theme.sidebar,
                            borderTop: `1px solid ${theme.line}`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="type-strong text-[var(--text)]">{theme.label}</span>
                      {theme.recommended && <span className="rec-label">Recommended</span>}
                    </div>
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />}
                  </div>
                </SpringButton>
              );
            })}
          </div>
        </div>

        {/* Single On/Off Ambient Lighting Toggle */}
        <div className="flex items-center justify-between gap-4 border-t border-[var(--line)] pt-4">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div>
              <div className="flex items-center gap-2">
                <span className="type-strong text-[var(--text)]">Ambient Lighting</span>
                <span className="rec-label">Recommended</span>
              </div>
              <span className="type-xs text-[var(--text-3)]">
                State-reactive aurora glow across every tab responding to drag &amp; drop, active tasks, completion, and file deletion
              </span>
            </div>
          </div>
          <SpringSwitch
            checked={settings.ambientEnabled}
            onToggle={() => onUpdateSettings({ ambientEnabled: !settings.ambientEnabled })}
            ariaLabel="Toggle ambient lighting"
          />
        </div>
      </section>

      {/* EXPORT DESTINATIONS (Per-Tool Folders + Auto-Save) */}
      <section className="grabbit-card space-y-4 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="type-h2 text-[var(--text)]">Export Destinations</h2>
            <p className="type-xs mt-0.5 text-[var(--text-3)]">
              {settings.autoSave
                ? 'Auto-save enabled · Exports save directly into each tool folder below'
                : 'Prompt enabled · You confirm or override each folder before saving'}
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className="type-xs text-[var(--text-2)]">Auto-save</span>
            <SpringSwitch
              checked={settings.autoSave}
              onToggle={() => onUpdateSettings({ autoSave: !settings.autoSave })}
              ariaLabel="Toggle auto-save"
            />
          </div>
        </div>

        <div className="space-y-3 border-t border-[var(--line)] pt-4">
          {destinationRows.map((row) => (
            <div key={row.tool}>
              <label htmlFor={row.id} className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                {row.label}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={row.id}
                  type="text"
                  value={row.value}
                  onChange={(e) => onUpdateSettings({ [row.key]: e.target.value })}
                  className="grabbit-input type-num h-9 flex-1 px-3"
                />
                <SpringButton
                  type="button"
                  onClick={() => void handleBrowseFolder(row.key, row.value, row.label)}
                  aria-label={`Browse ${row.label}`}
                  title={`Choose folder for ${row.label}`}
                  className="seg-btn type-strong flex h-9 items-center gap-1.5 px-3.5 whitespace-nowrap"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-[var(--text-2)]" />
                  <span>Browse</span>
                </SpringButton>
                <SpringButton
                  type="button"
                  onClick={() => void handleOpenFolder(row.value, row.label)}
                  aria-label={`Open ${row.label}`}
                  title={`Open ${row.label}`}
                  className="seg-btn flex h-9 w-9 shrink-0 items-center justify-center"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[var(--text-2)]" />
                </SpringButton>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* DEFAULTS + QUEUE CONCURRENCY & BROWSER COOKIES */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <section className="grabbit-card relative z-20 space-y-4 p-5 lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="type-h2 text-[var(--text)]">Tool Defaults</h2>
              <p className="type-xs mt-0.5 text-[var(--text-3)]">
                Default presets applied across Grab, Mux, and Pixel
              </p>
            </div>
            {!isRecommendedDefaults && (
              <SpringButton
                type="button"
                data-testid="settings-use-recommended"
                onClick={applyRecommendedDefaults}
                className="type-xs rounded-md border px-2.5 py-1 font-medium"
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

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Grab Resolution
              </span>
              <SpringDropdown<GrabResolution>
                id="default-res-select"
                ariaLabel="Default Grab Resolution"
                value={settings.defaultResolution}
                onChange={(val) => onUpdateSettings({ defaultResolution: val })}
                options={[
                  { value: '2160p', label: '4K 2160p 60fps', recommended: true },
                  { value: '1440p', label: '1440p 60fps' },
                  { value: '1080p', label: '1080p 60fps' },
                  { value: '720p', label: '720p' },
                  { value: 'audio', label: 'Audio Only' },
                ]}
              />
            </div>

            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Grab Container
              </span>
              <SpringDropdown<GrabContainer>
                id="default-container-select"
                ariaLabel="Default Grab Container"
                value={settings.defaultContainer}
                onChange={(val) => onUpdateSettings({ defaultContainer: val })}
                options={[
                  { value: 'MP4', label: 'MP4', recommended: true },
                  { value: 'MKV', label: 'MKV' },
                  { value: 'WEBM', label: 'WEBM' },
                  { value: 'M4A', label: 'M4A' },
                  { value: 'MP3', label: 'MP3' },
                  { value: 'OPUS', label: 'OPUS' },
                ]}
              />
            </div>

            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Mux Video Container
              </span>
              <SpringDropdown<MuxContainer>
                id="default-mux-container-select"
                ariaLabel="Default Mux Video Container"
                value={settings.defaultVideoContainer}
                onChange={(val) => onUpdateSettings({ defaultVideoContainer: val })}
                options={[
                  { value: 'MP4', label: 'MP4', recommended: true },
                  { value: 'MKV', label: 'MKV' },
                  { value: 'MOV', label: 'MOV' },
                  { value: 'WEBM', label: 'WEBM' },
                  { value: 'AVI', label: 'AVI' },
                  { value: 'FLV', label: 'FLV' },
                ]}
              />
            </div>

            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Mux Video Codec
              </span>
              <SpringDropdown<MuxCodec>
                id="default-mux-codec-select"
                ariaLabel="Default Mux Video Codec"
                value={settings.defaultVideoCodec}
                onChange={(val) => onUpdateSettings({ defaultVideoCodec: val })}
                options={[
                  { value: 'hevc', label: 'HEVC x265', recommended: true },
                  { value: 'h264', label: 'H.264' },
                  { value: 'av1', label: 'AV1' },
                  { value: 'vp9', label: 'VP9' },
                  { value: 'vp8', label: 'VP8' },
                  { value: 'prores', label: 'ProRes' },
                ]}
              />
            </div>

            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Mux Hardware
              </span>
              <SpringDropdown<MuxHardware>
                id="default-mux-hw-select"
                ariaLabel="Default Mux Hardware"
                value={settings.defaultHardware}
                onChange={(val) => onUpdateSettings({ defaultHardware: val })}
                options={[
                  { value: 'auto', label: 'Auto GPU', recommended: true },
                  { value: 'nvenc', label: 'NVENC' },
                  { value: 'qsv', label: 'QuickSync' },
                  { value: 'amf', label: 'AMF' },
                  { value: 'cpu', label: 'CPU' },
                ]}
              />
            </div>

            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">
                Mux Audio Format
              </span>
              <SpringDropdown<MuxAudioFormat>
                id="default-mux-audio-select"
                ariaLabel="Default Mux Audio Format"
                value={settings.defaultAudioFormat}
                onChange={(val) => onUpdateSettings({ defaultAudioFormat: val })}
                options={[
                  { value: 'M4A', label: 'M4A', recommended: true },
                  { value: 'MP3', label: 'MP3' },
                  { value: 'AAC', label: 'AAC' },
                  { value: 'FLAC', label: 'FLAC' },
                  { value: 'WAV', label: 'WAV' },
                  { value: 'OPUS', label: 'OPUS' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--line)] pt-3.5">
            <div className="min-w-[200px] flex-1">
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="settings-pixel-quality" className="type-eyebrow text-[var(--text-3)]">
                  Pixel Default Quality
                </label>
                <span className="type-num text-[var(--text)]">{settings.defaultImageQuality}%</span>
              </div>
              <input
                id="settings-pixel-quality"
                type="range"
                min={10}
                max={95}
                step={5}
                value={settings.defaultImageQuality}
                onChange={(e) =>
                  onUpdateSettings({ defaultImageQuality: Number(e.target.value) })
                }
                className="grabbit-slider"
              />
            </div>

            <div className="flex items-center gap-3">
              <div>
                <span className="type-sm-med block text-[var(--text)]">Strip EXIF by default</span>
                <span className="rec-label">Recommended</span>
              </div>
              <SpringSwitch
                checked={settings.defaultStripMetadata}
                onToggle={() =>
                  onUpdateSettings({ defaultStripMetadata: !settings.defaultStripMetadata })
                }
                ariaLabel="Strip EXIF metadata by default in Pixel"
              />
            </div>
          </div>
        </section>

        <div className="flex flex-col gap-5 lg:col-span-5">
          {/* Simultaneous Queue Tasks */}
          <section className="grabbit-card space-y-3.5 p-5">
            <div className="flex items-start gap-2.5">
              <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div>
                <h2 className="type-h2 text-[var(--text)]">Simultaneous Queue Tasks</h2>
                <p className="type-xs mt-0.5 text-[var(--text-3)]">
                  Maximum active Grab, Mux, or Pixel tasks running concurrently
                </p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Simultaneous queue tasks">
              {CONCURRENCY_OPTIONS.map((opt) => {
                const active = settings.maxConcurrentJobs === opt.value;
                return (
                  <SpringButton
                    key={opt.value}
                    type="button"
                    data-testid={`concurrency-btn-${opt.value}`}
                    onClick={() => onUpdateSettings({ maxConcurrentJobs: opt.value })}
                    aria-pressed={active}
                    className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-2 py-1 whitespace-nowrap ${
                      active ? 'active' : ''
                    }`}
                  >
                    <span className="type-num text-[13px] font-semibold">{opt.label}</span>
                    {opt.rec && <span className="rec-label">Rec</span>}
                  </SpringButton>
                );
              })}
            </div>
          </section>

          {/* Browser Cookies */}
          <section className="grabbit-card flex flex-1 flex-col justify-between space-y-4 p-5">
            <div className="space-y-4">
              <div className="flex items-start gap-2.5">
                <Cookie className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-3)]" />
                <div>
                  <h2 className="type-h2 text-[var(--text)]">Browser Cookies</h2>
                  <p className="type-xs mt-0.5 text-[var(--text-3)]">
                    Needed for members-only, age-restricted, or private content
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'chrome', label: 'Chrome', rec: true },
                    { id: 'edge', label: 'Edge' },
                    { id: 'firefox', label: 'Firefox' },
                    { id: 'none', label: 'None' },
                  ] as Array<{ id: CookieSource; label: string; rec?: boolean }>
                ).map((b) => {
                  const active = settings.cookieSource === b.id;
                  return (
                    <SpringButton
                      key={b.id}
                      type="button"
                      onClick={() => onUpdateSettings({ cookieSource: b.id })}
                      aria-pressed={active}
                      className={`seg-btn flex min-h-[46px] flex-col items-center justify-center px-3 py-1.5 whitespace-nowrap ${
                        active ? 'active' : ''
                      }`}
                    >
                      <span className="type-strong">{b.label}</span>
                      {b.rec && <span className="rec-label">Recommended</span>}
                    </SpringButton>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 border-t border-[var(--line)] pt-3.5 text-[var(--text-3)]">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--ok-color)' }} />
              <span className="type-xs">Encrypted locally. Cookies never leave your device.</span>
            </div>
          </section>
        </div>
      </div>

      {/* BUNDLED ENGINES */}
      <section aria-labelledby="settings-engines-heading">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="settings-engines-heading" className="type-eyebrow text-[var(--text-3)]">
            Bundled Engines
          </h2>
          {hasActiveQueueJobs && (
            <span className="type-xs" style={{ color: 'var(--warn-color)' }}>
              Engine updates locked while queue tasks run
            </span>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {engines.map((engine) => {
            const iconBox =
              engine.id === 'yt-dlp' ? (
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-500">
                  <Download className="h-4 w-4" />
                </div>
              ) : engine.id === 'ffmpeg' ? (
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-purple-500/15 text-purple-500">
                  <Film className="h-4 w-4" />
                </div>
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-500/15 text-teal-500">
                  <ImageIcon className="h-4 w-4" />
                </div>
              );

            let btnLabel = 'Check for updates';
            if (engine.updateState === 'checking') btnLabel = 'Checking…';
            else if (engine.updateState === 'available') btnLabel = `Update to ${engine.latestVersion}`;
            else if (engine.updateState === 'installing') btnLabel = 'Installing…';
            else if (engine.updateState === 'updated') btnLabel = engine.hasUpdate ? 'Updated' : 'Up to date';

            const isBusy =
              engine.updateState === 'checking' || engine.updateState === 'installing';
            const isLocked = isBusy || hasActiveQueueJobs;
            const disabledReason = hasActiveQueueJobs
              ? 'Finish active queue tasks first'
              : isBusy
              ? 'Engine update operation in progress'
              : undefined;

            return (
              <div key={engine.id} className="grabbit-card flex flex-col justify-between gap-4 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {iconBox}
                    <div>
                      <h3 className="type-strong text-[var(--text)]">{engine.name}</h3>
                      <span className="type-num mt-0.5 inline-block rounded border border-[var(--line)] bg-[var(--surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--text-2)]">
                        {engine.version}
                      </span>
                    </div>
                  </div>
                  <span
                    className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      color: engine.ready ? 'var(--ok-color)' : 'var(--warn-color)',
                      backgroundColor: engine.ready ? 'var(--ok-bg)' : 'var(--warn-bg)',
                      borderColor: engine.ready ? 'var(--ok-border)' : 'var(--warn-border)',
                    }}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    <span>{engine.ready ? 'Ready' : 'Missing'}</span>
                  </span>
                </div>

                <div className="space-y-3 border-t border-[var(--line)] pt-3">
                  <div className="flex items-center justify-between text-[var(--text-3)]">
                    <span className="type-xs">Channel</span>
                    <span className="type-num text-[var(--text-2)]">{engine.channel}</span>
                  </div>

                  <SpringButton
                    type="button"
                    disabled={isLocked}
                    title={disabledReason}
                    onClick={() => onCheckEngineUpdate(engine.id)}
                    className={`seg-btn type-xs flex h-8 w-full items-center justify-center gap-1.5 ${
                      engine.updateState === 'available' && !isLocked
                        ? 'active text-[var(--accent)]'
                        : ''
                    }`}
                  >
                    {isBusy && (
                      <SpringSpinner>
                        <Loader2 className="h-3 w-3" />
                      </SpringSpinner>
                    )}
                    {engine.updateState === 'idle' && <RefreshCw className="h-3 w-3" />}
                    <span>{btnLabel}</span>
                  </SpringButton>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* MAINTENANCE & ABOUT */}
      <section className="grabbit-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="flex items-center gap-3.5">
          <APP_ICON size={36} />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="type-h2 text-[var(--text)]">{APP_NAME}</h2>
              <span className="type-num rounded border border-[var(--line)] bg-[var(--surface-3)] px-1.5 py-0.5 text-[11px] text-[var(--text-2)]">
                Version {APP_VERSION}
              </span>
            </div>
            <p className="type-xs mt-0.5 text-[var(--text-3)]">
              {APP_TAGLINE} · Native Grab, Mux, and Pixel suite
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SpringButton
            type="button"
            data-testid="settings-clear-history"
            disabled={downloadsCount === 0}
            title={downloadsCount === 0 ? 'Download history is already empty' : 'Clear all completed items from library'}
            onClick={onClearDownloadsHistory}
            className="seg-btn type-xs flex h-9 items-center gap-1.5 px-3 hover:border-[#F87171]/40 hover:text-[#F87171]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear Download History</span>
          </SpringButton>

          <SpringButton
            type="button"
            data-testid="settings-reset-defaults"
            onClick={onResetSettings}
            className="seg-btn type-xs flex h-9 items-center gap-1.5 px-3"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Settings</span>
          </SpringButton>
        </div>
      </section>
    </div>
  );
});
SettingsView.displayName = 'SettingsView';
