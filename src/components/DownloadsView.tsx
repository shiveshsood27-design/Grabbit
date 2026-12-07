import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  Film,
  FolderDown,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Music,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  useDeleteExitSpring,
  useFlipListSprings,
  useSlidingIndicator,
  useStagedOpenSpring,
} from '../hooks/useSprings';
import { triggerBrowserDownload } from '../services/backendBridge';
import type { DownloadItem, ViewId } from '../types/grabbit';
import { generateFallbackThumbnailDataUrl } from '../utils/mediaInspector';
import {
  formatBytes,
  formatDuration,
  formatRelativeTime,
  getRecommendedDownloadsView,
} from '../utils/mediaLogic';
import { SpringButton, SpringPresenceBox } from './SpringControls';

type CategoryFilter = 'all' | 'video' | 'audio' | 'image';
type DownloadsViewMode = 'list' | 'grid';

interface DownloadsViewProps {
  items: DownloadItem[];
  onOpenItem: (item: DownloadItem) => void;
  onRevealFolder: (item: DownloadItem) => void;
  onRemoveItem: (id: string) => void;
  onTriggerDeleteWave: () => void;
  onClearHistory: () => void;
  onNavigateView: (view: ViewId) => void;
}

const ORIGIN_BADGE: Record<
  DownloadItem['origin'],
  { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  grabbed: {
    label: 'Grabbed',
    badgeClass: 'bg-sky-500/15 text-sky-400 border-sky-500/20',
    Icon: Download,
  },
  compressed: {
    label: 'Muxed',
    badgeClass: 'bg-purple-500/15 text-purple-400 border-purple-500/20',
    Icon: Film,
  },
  converted: {
    label: 'Pixel',
    badgeClass: 'bg-teal-500/15 text-teal-400 border-teal-500/20',
    Icon: ImageIcon,
  },
};

const DeletingItemShell: React.FC<{
  id: string;
  isDeleting: boolean;
  registerRow: (id: string) => (el: HTMLElement | null) => void;
  onFinishExit: (id: string) => void;
  className?: string;
  children: React.ReactNode;
}> = ({ id, isDeleting, registerRow, onFinishExit, className = '', children }) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  useDeleteExitSpring(elRef, isDeleting, id, onFinishExit);

  return (
    <div
      ref={(node) => {
        elRef.current = node;
        registerRow(id)(node);
      }}
      data-deleting={isDeleting ? 'true' : 'false'}
      className={`${className} ${
        isDeleting ? 'bg-[#EF4444]/14 ring-1 ring-[#F87171]/60' : ''
      }`}
    >
      {children}
    </div>
  );
};

const DownloadsListRow: React.FC<{
  item: DownloadItem;
  isDeleting: boolean;
  registerRow: (id: string) => (el: HTMLElement | null) => void;
  onFinishExit: (id: string) => void;
  onOpen: (item: DownloadItem) => void;
  onRevealFolder: (item: DownloadItem) => void;
  onRequestDelete: (id: string) => void;
}> = React.memo(({
  item,
  isDeleting,
  registerRow,
  onFinishExit,
  onOpen,
  onRevealFolder,
  onRequestDelete,
}) => {
  const originMeta = ORIGIN_BADGE[item.origin];
  const fallbackThumb = useMemo(
    () => item.thumbnailUrl || generateFallbackThumbnailDataUrl(item.filename, item.format),
    [item.thumbnailUrl, item.filename, item.format]
  );

  return (
    <DeletingItemShell
      id={item.id}
      isDeleting={isDeleting}
      registerRow={registerRow}
      onFinishExit={onFinishExit}
      className="will-change-transform"
    >
      <div
        data-testid="downloads-list-row"
        className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-[var(--surface-3)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {item.kind === 'audio' ? (
            <div className="flex h-8 w-12 shrink-0 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--accent-soft)] text-[var(--accent)]">
              <Music className="h-4 w-4" />
            </div>
          ) : (
            <div className="h-8 w-12 shrink-0 overflow-hidden rounded-md border border-[var(--line)] bg-[var(--surface-3)]">
              <img
                src={fallbackThumb}
                alt={item.filename}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const fb = generateFallbackThumbnailDataUrl(item.filename, item.format);
                  if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                }}
                className="h-full w-full object-cover"
              />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="type-strong truncate text-[var(--text)]" title={item.filename}>
                {item.filename}
              </p>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${originMeta.badgeClass}`}
              >
                {originMeta.label}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[var(--text-3)]">
              <span className="type-num text-[11px] text-[var(--text-2)]">{item.format}</span>
              {item.resolutionLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="type-num text-[11px]">{item.resolutionLabel}</span>
                </>
              )}
              {typeof item.durationSeconds === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="type-num text-[11px]">
                    {formatDuration(item.durationSeconds)}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="type-num text-[11px]">{formatBytes(item.sizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span className="type-xs text-[11px]">{formatRelativeTime(item.createdAt)}</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <SpringButton
            type="button"
            onClick={() => onOpen(item)}
            aria-label={`Open ${item.filename}`}
            title="Open preview"
            className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <ExternalLink className="h-4 w-4" />
          </SpringButton>
          <SpringButton
            type="button"
            onClick={() => onRevealFolder(item)}
            aria-label={`Reveal folder for ${item.filename}`}
            title="Show output folder"
            className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <FolderOpen className="h-4 w-4" />
          </SpringButton>
          <SpringButton
            type="button"
            onClick={() => onRequestDelete(item.id)}
            aria-label={`Remove ${item.filename}`}
            title="Remove from history"
            className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[#F87171]/15 hover:text-[#F87171]"
          >
            <Trash2 className="h-4 w-4" />
          </SpringButton>
        </div>
      </div>
    </DeletingItemShell>
  );
});
DownloadsListRow.displayName = 'DownloadsListRow';

const DownloadsGridCard: React.FC<{
  item: DownloadItem;
  isDeleting: boolean;
  registerRow: (id: string) => (el: HTMLElement | null) => void;
  onFinishExit: (id: string) => void;
  onOpen: (item: DownloadItem) => void;
  onRevealFolder: (item: DownloadItem) => void;
  onRequestDelete: (id: string) => void;
}> = React.memo(({
  item,
  isDeleting,
  registerRow,
  onFinishExit,
  onOpen,
  onRevealFolder,
  onRequestDelete,
}) => {
  const originMeta = ORIGIN_BADGE[item.origin];
  const fallbackThumb = useMemo(
    () => item.thumbnailUrl || generateFallbackThumbnailDataUrl(item.filename, item.format),
    [item.thumbnailUrl, item.filename, item.format]
  );

  return (
    <DeletingItemShell
      id={item.id}
      isDeleting={isDeleting}
      registerRow={registerRow}
      onFinishExit={onFinishExit}
      className="rounded-xl will-change-transform"
    >
      <SpringPresenceBox
        initialScale={0.96}
        initialY={6}
        settleSeconds={0.42}
        damping={0.72}
        className="h-full"
      >
        <article
          data-testid="downloads-grid-card"
          className={`grabbit-card grabbit-card-interactive flex h-full flex-col justify-between overflow-hidden p-2.5 ${
            isDeleting ? 'border-[#F87171]/60 bg-[#EF4444]/10' : ''
          }`}
        >
          <div>
            <div className="relative h-28 w-full overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-3)]">
              {item.kind === 'audio' ? (
                <div className="flex h-full w-full items-center justify-center bg-[var(--accent-soft)] text-[var(--accent)]">
                  <Music className="h-7 w-7" />
                </div>
              ) : (
                <img
                  src={fallbackThumb}
                  alt={item.filename}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const fb = generateFallbackThumbnailDataUrl(item.filename, item.format);
                    if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                  }}
                  className="h-full w-full object-cover"
                />
              )}

              <span
                className={`absolute top-2 left-2 rounded-lg border px-1.5 py-0.5 text-[10px] font-medium ${originMeta.badgeClass}`}
                style={{ backgroundColor: '#0B0B0D' }}
              >
                {originMeta.label}
              </span>

              {typeof item.durationSeconds === 'number' && (
                <span className="type-num absolute right-2 bottom-2 rounded-lg border border-white/10 bg-[#0B0B0D] px-1.5 py-0.5 text-[11px] text-white">
                  {formatDuration(item.durationSeconds)}
                </span>
              )}
            </div>

            <div className="mt-2.5 px-0.5">
              <h3 className="type-strong truncate text-[var(--text)]" title={item.filename}>
                {item.filename}
              </h3>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[var(--text-3)]">
                <span className="type-num text-[11px] text-[var(--text-2)]">{item.format}</span>
                {item.resolutionLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="type-num text-[11px]">{item.resolutionLabel}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="type-num text-[11px]">{formatBytes(item.sizeBytes)}</span>
              </div>
              <p className="type-xs mt-0.5 text-[11px] text-[var(--text-3)]">
                {formatRelativeTime(item.createdAt)}
              </p>
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-[var(--line)] pt-2">
            <SpringButton
              type="button"
              onClick={() => onOpen(item)}
              className="seg-btn type-xs flex h-7 items-center gap-1 px-2"
            >
              <ExternalLink className="h-3 w-3" />
              <span>Open</span>
            </SpringButton>
            <SpringButton
              type="button"
              onClick={() => onRevealFolder(item)}
              aria-label={`Folder for ${item.filename}`}
              className="seg-btn type-xs flex h-7 items-center gap-1 px-2"
            >
              <FolderOpen className="h-3 w-3" />
              <span>Folder</span>
            </SpringButton>
            <SpringButton
              type="button"
              onClick={() => onRequestDelete(item.id)}
              aria-label={`Remove ${item.filename}`}
              className="seg-btn type-xs flex h-7 w-7 items-center justify-center hover:border-[#F87171]/40 hover:text-[#F87171]"
            >
              <Trash2 className="h-3 w-3" />
            </SpringButton>
          </div>
        </article>
      </SpringPresenceBox>
    </DeletingItemShell>
  );
});
DownloadsGridCard.displayName = 'DownloadsGridCard';

export const DownloadsView: React.FC<DownloadsViewProps> = React.memo(({
  items,
  onOpenItem,
  onRevealFolder,
  onRemoveItem,
  onTriggerDeleteWave,
  onClearHistory,
  onNavigateView,
}) => {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [viewMode, setViewMode] = useState<DownloadsViewMode>('list');
  const [query, setQuery] = useState('');
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<DownloadItem | null>(null);
  const lastPreviewRef = useRef<DownloadItem | null>(previewItem);
  if (previewItem) lastPreviewRef.current = previewItem;

  const modalSprings = useStagedOpenSpring(Boolean(previewItem), {
    openSettle: 0.42,
    closeSettle: 0.28,
  });

  const { videoCount, audioCount, imageCount } = useMemo(() => {
    let video = 0;
    let audio = 0;
    let image = 0;
    for (const i of items) {
      if (i.kind === 'video') video += 1;
      else if (i.kind === 'audio') audio += 1;
      else if (i.kind === 'image') image += 1;
    }
    return { videoCount: video, audioCount: audio, imageCount: image };
  }, [items]);
  const recommendedView = useMemo(() => getRecommendedDownloadsView(items), [items]);

  useEffect(() => {
    if (filter === 'video' && videoCount === 0) setFilter('all');
    if (filter === 'audio' && audioCount === 0) setFilter('all');
    if (filter === 'image' && imageCount === 0) setFilter('all');
  }, [filter, videoCount, audioCount, imageCount]);

  useEffect(() => {
    if (!previewItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewItem]);

  useEffect(() => {
    setDeletingIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(items.map((i) => i.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [items]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(
    () =>
      items.filter((item) => {
        if (filter !== 'all' && item.kind !== filter) return false;
        if (!normalizedQuery) return true;
        return (
          item.filename.toLowerCase().includes(normalizedQuery) ||
          item.format.toLowerCase().includes(normalizedQuery) ||
          item.origin.toLowerCase().includes(normalizedQuery) ||
          item.kind.toLowerCase().includes(normalizedQuery)
        );
      }),
    [items, filter, normalizedQuery]
  );

  const filteredIds = useMemo(() => filteredItems.map((i) => i.id), [filteredItems]);
  const { registerRow } = useFlipListSprings(filteredIds);

  const requestAnimatedDelete = useCallback((id: string) => {
    setDeletingIds((prev) => {
      if (prev.has(id)) return prev;
      onTriggerDeleteWave();
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, [onTriggerDeleteWave]);

  const finishAnimatedDelete = useCallback((id: string) => {
    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    onRemoveItem(id);
  }, [onRemoveItem]);

  const handleOpen = useCallback((item: DownloadItem) => {
    onOpenItem(item);
    setPreviewItem(item);
  }, [onOpenItem]);

  const tabs: Array<{ id: CategoryFilter; label: string; count: number }> = [
    { id: 'all', label: 'All', count: items.length },
    { id: 'video', label: 'Videos', count: videoCount },
    { id: 'audio', label: 'Audio', count: audioCount },
    { id: 'image', label: 'Images', count: imageCount },
  ];

  const viewSlider = useSlidingIndicator(viewMode, 2);
  const modalItem = previewItem ?? lastPreviewRef.current;
  const modalFallbackThumb = useMemo(
    () =>
      modalItem
        ? modalItem.thumbnailUrl ||
          generateFallbackThumbnailDataUrl(modalItem.filename, modalItem.format)
        : '',
    [modalItem]
  );

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5 pb-4">
      {/* Standalone Category Filter Pills + Search + View Switcher + Clear History */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Download categories"
        >
          {tabs.map((tab) => {
            const isEmptyCategory = tab.id !== 'all' && tab.count === 0;
            const active = filter === tab.id;
            return (
              <SpringButton
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={isEmptyCategory}
                title={isEmptyCategory ? `No ${tab.label.toLowerCase()} saved yet` : undefined}
                onClick={() => setFilter(tab.id)}
                className={`seg-btn flex h-8 items-center gap-1.5 px-3 text-xs whitespace-nowrap ${
                  active ? 'active font-medium text-[var(--text)]' : ''
                }`}
              >
                <span>{tab.label}</span>
                <span className="type-num text-[11px] text-[var(--text-3)]">{tab.count}</span>
              </SpringButton>
            );
          })}
        </div>

        {items.length > 0 && (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-3)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search files or formats…"
                aria-label="Search downloads"
                className="grabbit-input type-xs h-8 w-full pr-3 pl-8"
              />
            </div>

            {viewMode !== recommendedView ? (
              <SpringButton
                type="button"
                data-testid="downloads-use-recommended"
                onClick={() => setViewMode(recommendedView)}
                className="type-xs flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium"
                style={{
                  color: 'var(--ok-color)',
                  backgroundColor: 'var(--ok-bg)',
                  borderColor: 'var(--ok-border)',
                }}
              >
                <span>{recommendedView === 'grid' ? 'Grid' : 'List'}</span>
                <span className="rec-label !m-0">Recommended</span>
              </SpringButton>
            ) : (
              <span
                data-testid="downloads-recommended-badge"
                className="type-xs inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1"
                style={{
                  color: 'var(--ok-color)',
                  backgroundColor: 'var(--ok-bg)',
                  borderColor: 'var(--ok-border)',
                }}
              >
                <span className="rec-label !m-0">Recommended</span>
                <span>· {recommendedView === 'grid' ? 'Grid' : 'List'}</span>
              </span>
            )}

            <div
              ref={viewSlider.containerRef}
              data-testid="downloads-view-switcher"
              role="group"
              aria-label="View layout"
              className="relative flex h-8 shrink-0 items-center rounded-lg border border-[var(--line)] bg-[var(--surface-3)] p-0.5"
            >
              <div
                ref={viewSlider.pillRef}
                aria-hidden="true"
                className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-[var(--accent-soft)] will-change-transform"
                style={{ opacity: 0 }}
              />
              <SpringButton
                ref={viewSlider.registerItem('list')}
                type="button"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                aria-label="Details list view"
                title={recommendedView === 'list' ? 'Details view (Recommended)' : 'Details view'}
                className={`relative z-10 flex h-6.5 w-7 items-center justify-center rounded-[7px] ${
                  viewMode === 'list'
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--text-3)] hover:text-[var(--text)]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </SpringButton>
              <SpringButton
                ref={viewSlider.registerItem('grid')}
                type="button"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                aria-label="Thumbnails grid view"
                title={recommendedView === 'grid' ? 'Thumbnails view (Recommended)' : 'Thumbnails view'}
                className={`relative z-10 flex h-6.5 w-7 items-center justify-center rounded-[7px] ${
                  viewMode === 'grid'
                    ? 'text-[var(--accent)]'
                    : 'text-[var(--text-3)] hover:text-[var(--text)]'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </SpringButton>
            </div>

            <SpringButton
              type="button"
              disabled={items.length === 0}
              title="Remove all saved items from history"
              onClick={() => {
                onTriggerDeleteWave();
                onClearHistory();
              }}
              className="seg-btn type-xs flex h-8 shrink-0 items-center gap-1.5 px-2.5 hover:border-[#F87171]/40 hover:text-[#F87171]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear</span>
            </SpringButton>
          </div>
        )}
      </div>

      {items.length === 0 ? (
        <div
          data-testid="downloads-empty-state"
          className="grabbit-card flex flex-col items-center justify-center px-6 py-16 text-center"
        >
          <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderDown className="h-5 w-5" />
          </div>
          <h2 className="type-h1 text-[var(--text)]">Your library is empty</h2>
          <p className="type-sm mt-1.5 max-w-md text-[var(--text-2)]">
            Completed downloads, muxed media, and processed Pixel images appear here with instant preview and folder access.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <SpringButton
              type="button"
              onClick={() => onNavigateView('grab')}
              className="seg-btn flex min-h-[46px] flex-col items-center justify-center px-4 py-1.5"
            >
              <span className="type-xs flex items-center gap-1.5 font-medium">
                <Download className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Grab media</span>
              </span>
              <span className="rec-label">Recommended</span>
            </SpringButton>
            <SpringButton
              type="button"
              onClick={() => onNavigateView('mux')}
              className="seg-btn type-xs flex min-h-[46px] items-center gap-1.5 px-4"
            >
              <Film className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Mux video &amp; audio</span>
            </SpringButton>
            <SpringButton
              type="button"
              onClick={() => onNavigateView('pixel')}
              className="seg-btn type-xs flex min-h-[46px] items-center gap-1.5 px-4"
            >
              <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Pixel images</span>
            </SpringButton>
          </div>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="grabbit-card flex flex-col items-center justify-center px-6 py-12 text-center">
          <p className="type-strong text-[var(--text)]">No matching files</p>
          <p className="type-xs mt-1 text-[var(--text-3)]">
            No items matched "{query}". Try clearing your search filter.
          </p>
          <SpringButton
            type="button"
            onClick={() => {
              setQuery('');
              setFilter('all');
            }}
            className="seg-btn type-xs mt-3 h-8 px-3"
          >
            Reset filters
          </SpringButton>
        </div>
      ) : viewMode === 'list' ? (
        <div
          data-testid="downloads-list-view"
          className="grabbit-card divide-y divide-[var(--line)] overflow-hidden"
        >
          {filteredItems.map((item) => (
            <DownloadsListRow
              key={item.id}
              item={item}
              isDeleting={deletingIds.has(item.id)}
              registerRow={registerRow}
              onFinishExit={finishAnimatedDelete}
              onOpen={handleOpen}
              onRevealFolder={onRevealFolder}
              onRequestDelete={requestAnimatedDelete}
            />
          ))}
        </div>
      ) : (
        <div
          data-testid="downloads-grid-view"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
        >
          {filteredItems.map((item) => (
            <DownloadsGridCard
              key={item.id}
              item={item}
              isDeleting={deletingIds.has(item.id)}
              registerRow={registerRow}
              onFinishExit={finishAnimatedDelete}
              onOpen={handleOpen}
              onRevealFolder={onRevealFolder}
              onRequestDelete={requestAnimatedDelete}
            />
          ))}
        </div>
      )}

      {/* Preview & Save modal */}
      {modalSprings.rendered && modalItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--modal-backdrop)] p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            ref={modalSprings.outerRef}
            role="dialog"
            aria-modal="true"
            aria-label={modalItem.filename}
            className="grabbit-card-elevated w-full max-w-[640px] overflow-hidden p-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div ref={modalSprings.contentRef}>
              <div className="mb-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="type-strong truncate text-[var(--text)]">{modalItem.filename}</p>
                  <p className="type-num truncate text-[11px] text-[var(--text-3)]">{modalItem.path}</p>
                </div>
                <SpringButton
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  aria-label="Close preview"
                  className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                >
                  <X className="h-4 w-4" />
                </SpringButton>
              </div>
              <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface-3)]">
                <img
                  src={modalFallbackThumb}
                  alt={modalItem.filename}
                  className="max-h-[400px] w-full object-contain"
                />
              </div>
              <div className="mt-3 flex items-center justify-between gap-3">
                <span className="type-xs text-[var(--text-3)]">
                  {modalItem.format} · <span className="type-num">{formatBytes(modalItem.sizeBytes)}</span>
                </span>
                {modalItem.downloadDataUrl && (
                  <SpringButton
                    type="button"
                    onClick={() =>
                      triggerBrowserDownload(modalItem.downloadDataUrl!, modalItem.filename)
                    }
                    className="grabbit-btn-accent type-xs flex h-8 items-center gap-1.5 rounded-lg px-3.5"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Save file</span>
                  </SpringButton>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
DownloadsView.displayName = 'DownloadsView';
