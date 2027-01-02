'use client';

/** One file, video or PDF, wherever it appears: in a description, a comment, or an update. */
import { formatBytes } from '@docket/ui';
import { Maximize } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import { fileFormatIcon } from '@/components/library/resource-icon';
import { PdfViewer } from '@/components/library/viewers/pdf-viewer';
import { ViewerHostContext } from '@/components/library/viewers/viewer-host-context';

import { DownloadAction } from './download-action';
import { MediaRow } from './media-row';
import { MediaViewer, type MediaViewerProps } from './media-viewer';

/** Props for {@link FileCard}. */
export interface FileCardProps {
  /** What the file is called on screen. */
  readonly name: string;
  /** What it is saved as. */
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  /** The line under the name, for a kind that says more than its type and size. */
  readonly facts?: readonly string[] | undefined;
  /** Where the bytes download from; omitted where a reader is only meant to look. */
  readonly downloadHref?: string | undefined;
  /** Where a PDF is read from, when it can be previewed. */
  readonly previewSrc?: string | null | undefined;
  /** Show it large, for a caller whose player can. */
  readonly onView?: (() => void) | undefined;
  /** One more icon button after view and download, such as removing a file from a draft. */
  readonly trailing?: ReactNode;
  /** The player for a file that plays in place, shown in the same card under its header. */
  readonly children?: ReactNode;
}

/**
 * The file's name, type and size with its actions, then its video when it has one.
 *
 * @remarks
 * A PDF opens in the full-size view, and nothing is fetched until then.
 */
export function FileCard(props: FileCardProps): JSX.Element {
  const { name, fileName, previewSrc, downloadHref } = props;
  const [reading, setReading] = useState(false);
  const pdf = props.mimeType.toLowerCase() === 'application/pdf' && previewSrc ? previewSrc : null;
  const facts = props.facts ?? [kindLabel(props.mimeType, fileName), formatBytes(props.byteSize)];
  const view = pdf
    ? () => {
        setReading(true);
      }
    : props.onView;
  return (
    <>
      <MediaRow
        icon={fileFormatIcon(props.mimeType, fileName)}
        title={name}
        facts={facts}
        onOpen={view ?? null}
        actions={
          <>
            {view ? (
              <Button
                type="button"
                variant="ghost"
                controlSize="sm"
                iconOnly
                aria-label={`View ${name} full size`}
                onClick={view}
              >
                <Maximize aria-hidden className="size-5" />
              </Button>
            ) : null}
            {downloadHref ? (
              <DownloadAction name={name} fileName={fileName} href={downloadHref} />
            ) : null}
            {props.trailing}
          </>
        }
      >
        {props.children}
      </MediaRow>
      {pdf ? (
        <PdfDialog
          src={pdf}
          open={reading}
          onOpenChange={setReading}
          name={name}
          facts={facts}
          downloadHref={downloadHref}
          fileName={fileName}
        />
      ) : null}
    </>
  );
}

type PdfDialogProps = Omit<MediaViewerProps, 'children' | 'tools'> & { readonly src: string };

/** A PDF in the full-size view, with its page and zoom controls in the view's own toolbar. */
function PdfDialog({ src, ...viewer }: PdfDialogProps): JSX.Element {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <MediaViewer
      {...viewer}
      controls="fixed"
      tools={
        // Pages and zoom stay on one line on a phone, so the buttons are a size down.
        <div
          ref={setSlot}
          className="flex min-w-0 items-center gap-0.5 [&_button]:size-9 [&_div]:flex-nowrap [&_div]:gap-0.5"
        />
      }
    >
      <ViewerHostContext.Provider value={{ bleed: true, toolbarSlot: slot, actionsSlot: null }}>
        <div className="flex min-w-0 flex-1 flex-col">
          <PdfViewer
            src={src}
            downloadUrl={viewer.downloadHref}
            title={viewer.name}
            fileName={viewer.fileName}
          />
        </div>
      </ViewerHostContext.Provider>
    </MediaViewer>
  );
}

/** "Video", "Audio" or "PDF" where Docket knows the kind, else the file's extension. */
function kindLabel(mimeType: string, fileName: string): string {
  const type = mimeType.toLowerCase();
  if (type.startsWith('video/')) return 'Video';
  if (type.startsWith('audio/')) return 'Audio';
  if (type === 'application/pdf') return 'PDF';
  return /\.([a-z0-9]{1,8})$/i.exec(fileName)?.[1]?.toUpperCase() ?? 'File';
}
