'use client';

/** One file, wherever it appears: in a description, a comment, or an update. */
import { formatBytes } from '@docket/ui';
import { Download, Eye, EyeOff } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import { fileFormatIcon } from '@/components/library/resource-icon';
import { PdfViewer } from '@/components/library/viewers/pdf-viewer';

import { MediaRow } from './media-row';

/** Props for {@link FileCard}. */
export interface FileCardProps {
  /** What the file is called on screen. */
  readonly name: string;
  /** What it is saved as. */
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  /** Where the bytes download from. */
  readonly downloadHref: string;
  /** Where a PDF is read from, when it can be previewed. */
  readonly previewSrc?: string | null | undefined;
  /** The player for a file that plays in place, shown in the same container under its row. */
  readonly children?: ReactNode;
}

/**
 * The file's name and size with its actions on one row.
 *
 * @remarks
 * A PDF opens in place when the row or its preview button is pressed, and nothing is fetched until
 * then.
 */
export function FileCard(props: FileCardProps): JSX.Element {
  const { name, fileName, previewSrc, downloadHref } = props;
  const [open, setOpen] = useState(false);
  const preview =
    props.mimeType.toLowerCase() === 'application/pdf' && previewSrc ? previewSrc : null;
  const flip = (): void => {
    setOpen((value) => !value);
  };
  const extension = /\.([a-z0-9]{1,8})$/i.exec(fileName)?.[1]?.toUpperCase() ?? 'FILE';
  const PreviewIcon = open ? EyeOff : Eye;
  return (
    <MediaRow
      icon={fileFormatIcon(props.mimeType, fileName)}
      title={name}
      meta={`${extension} · ${formatBytes(props.byteSize)}`}
      onOpen={preview ? flip : null}
      actions={
        <>
          {preview ? (
            <Button
              type="button"
              variant="ghost"
              controlSize="sm"
              iconOnly
              aria-expanded={open}
              aria-label={open ? `Hide preview of ${name}` : `Preview ${name}`}
              onClick={flip}
            >
              <PreviewIcon aria-hidden className="size-5" />
            </Button>
          ) : null}
          <Button asChild variant="ghost" controlSize="sm" iconOnly>
            <a
              href={downloadHref}
              download={fileName}
              aria-label={`Download ${name}`}
              data-control=""
              data-native-navigation=""
            >
              <Download aria-hidden className="size-5" />
            </a>
          </Button>
        </>
      }
    >
      {props.children}
      {open && preview ? (
        <PdfViewer src={preview} downloadUrl={downloadHref} title={name} fileName={fileName} />
      ) : null}
    </MediaRow>
  );
}
