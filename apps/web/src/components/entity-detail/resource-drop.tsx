'use client';

import { Button, Text } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';

/** A link read from a native browser or application drag. */
export interface DroppedLink {
  readonly title: string;
  readonly url: string;
}

function validUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw, window.location.origin);
    return /^https?:$/.test(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function addHtmlLinks(links: Map<string, DroppedLink>, html: string): void {
  if (!html) return;
  // DOMParser builds an inert document: dropped markup never runs scripts or loads resources.
  const document = new DOMParser().parseFromString(html, 'text/html');
  for (const anchor of document.querySelectorAll('a[href]')) {
    const url = validUrl(anchor.getAttribute('href') ?? '');
    const title = anchor.textContent.trim();
    if (url) links.set(url, { url, title: title.length > 0 ? title : new URL(url).hostname });
  }
}

/** Read the ordinary link drag formats, accepting only web and in-app links. */
export function resourceDropLinks(transfer: Pick<DataTransfer, 'getData'>): readonly DroppedLink[] {
  const links = new Map<string, DroppedLink>();
  addHtmlLinks(links, transfer.getData('text/html'));
  const lines = (transfer.getData('text/uri-list') || transfer.getData('text/plain')).split(
    /\r?\n/,
  );
  for (const raw of lines) {
    const value = raw.trim();
    if (!value || value.startsWith('#') || !/^(https?:\/\/|\/orgs\/)/.test(value)) continue;
    const url = validUrl(value);
    if (url && !links.has(url)) links.set(url, { url, title: new URL(url).hostname });
  }
  return [...links.values()];
}

interface DroppedItem {
  readonly token: number;
  readonly label: string;
  readonly run: () => Promise<unknown>;
  readonly failed: boolean;
}

/** Props for {@link ResourceDropTarget}. */
export interface ResourceDropTargetProps {
  readonly onLink: (link: DroppedLink) => Promise<unknown>;
  readonly onFile: (file: File) => Promise<unknown>;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

function useDroppedItems(
  onLink: ResourceDropTargetProps['onLink'],
  onFile: ResourceDropTargetProps['onFile'],
) {
  const [items, setItems] = useState<readonly DroppedItem[]>([]);
  const [unsupported, setUnsupported] = useState(false);
  const serial = useRef(0);
  const save = useCallback(async (item: DroppedItem): Promise<void> => {
    setItems((rows) => [
      ...rows.filter((row) => row.token !== item.token),
      { ...item, failed: false },
    ]);
    try {
      await item.run();
      setItems((rows) => rows.filter((row) => row.token !== item.token));
    } catch {
      setItems((rows) =>
        rows.map((row) => (row.token === item.token ? { ...row, failed: true } : row)),
      );
    }
  }, []);
  const drop = useCallback(
    (transfer: DataTransfer): void => {
      const files = [...transfer.files];
      const links = files.length > 0 ? [] : resourceDropLinks(transfer);
      setUnsupported(files.length === 0 && links.length === 0);
      const queued = [
        ...files.map((file) => ({ label: file.name, run: () => onFile(file) })),
        ...links.map((link) => ({ label: link.title, run: () => onLink(link) })),
      ];
      for (const item of queued) void save({ ...item, token: serial.current++, failed: false });
    },
    [onFile, onLink, save],
  );
  return { items, unsupported, save, drop };
}

function useDropArea(onDrop: (transfer: DataTransfer) => void, disabled: boolean) {
  const root = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    // Listen on the whole detail pane, including blank space below the list, but no wider, so a
    // drop meant for another pane never lands in this record.
    const area = root.current?.closest<HTMLElement>('[data-detail-panel-scroll]') ?? root.current;
    if (!area || disabled) return;
    function over(event: DragEvent): void {
      event.preventDefault();
      if (!event.dataTransfer) return;
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
    function leave(event: DragEvent): void {
      if (!(event.relatedTarget instanceof Node) || !area?.contains(event.relatedTarget))
        setDragging(false);
    }
    function drop(event: DragEvent): void {
      event.preventDefault();
      setDragging(false);
      if (event.dataTransfer) onDrop(event.dataTransfer);
    }
    area.addEventListener('dragover', over);
    area.addEventListener('dragleave', leave);
    area.addEventListener('drop', drop);
    return () => {
      area.removeEventListener('dragover', over);
      area.removeEventListener('dragleave', leave);
      area.removeEventListener('drop', drop);
    };
  }, [onDrop, disabled]);
  return { root, dragging };
}

interface DropResultsProps {
  readonly items: readonly DroppedItem[];
  readonly onRetry: (item: DroppedItem) => void;
}

function DropResults({ items, onRetry }: DropResultsProps): JSX.Element {
  return (
    <>
      {items.map((item) => (
        <div key={item.token} className="flex flex-wrap items-center gap-2 px-1">
          <Text
            as="span"
            token="body-small"
            tone={item.failed ? 'error' : 'muted'}
            role={item.failed ? 'alert' : 'status'}
            className="wrap-anywhere"
          >
            {item.label} · {item.failed ? 'Could not add' : 'Adding…'}
          </Text>
          {item.failed ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={`Retry ${item.label}`}
              onClick={() => {
                onRetry(item);
              }}
            >
              Retry
            </Button>
          ) : null}
        </div>
      ))}
    </>
  );
}

/** Accept dropped files and links anywhere in the detail pane, keeping failed drops for retry. */
export function ResourceDropTarget({
  onLink,
  onFile,
  disabled = false,
  children,
}: ResourceDropTargetProps): JSX.Element {
  const { items, unsupported, save, drop } = useDroppedItems(onLink, onFile);
  const { root, dragging } = useDropArea(drop, disabled);
  return (
    <div
      ref={root}
      className={cn(
        '@container flex w-full min-w-0 flex-col gap-4 rounded-xl transition-colors',
        dragging && 'bg-primary-container/40',
      )}
    >
      {dragging ? (
        <Text as="p" token="label-large" role="status" className="px-1">
          Drop to add
        </Text>
      ) : null}
      {children}
      {unsupported ? (
        <Text as="p" token="body-small" tone="error" role="alert" className="px-1">
          Drop a file or a web link.
        </Text>
      ) : null}
      <DropResults items={items} onRetry={(item) => void save(item)} />
    </div>
  );
}
