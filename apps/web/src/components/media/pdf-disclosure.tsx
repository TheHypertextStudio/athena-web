'use client';

/** A PDF that can be read where its file card sits, without leaving the page. */
import { Button } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { PdfViewer } from '@/components/library/viewers/pdf-viewer';

/** Props for {@link PdfDisclosure}. */
export interface PdfDisclosureProps {
  /** Authorized address that returns the PDF's bytes. */
  readonly src: string;
  readonly fileName: string;
}

/**
 * A "Preview" control that opens the PDF below it.
 *
 * @remarks
 * The file is not fetched until the reader asks, so a thread with many PDFs costs nothing to open.
 */
export function PdfDisclosure({ src, fileName }: PdfDisclosureProps): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        aria-expanded={open}
        aria-label={open ? `Hide preview of ${fileName}` : `Preview ${fileName}`}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        {open ? 'Hide preview' : 'Preview'}
      </Button>
      {open ? (
        <div className="w-full min-w-0">
          <PdfViewer src={src} downloadUrl={src} title={fileName} fileName={fileName} />
        </div>
      ) : null}
    </div>
  );
}
