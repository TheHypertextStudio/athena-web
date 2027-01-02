'use client';

/** The download button every media card ends with. */
import { Download } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

/** Props for {@link DownloadAction}. */
export interface DownloadActionProps {
  /** What the file is called on screen. */
  readonly name: string;
  /** What it is saved as. */
  readonly fileName: string;
  readonly href: string;
}

/** An icon link that saves the file. */
export function DownloadAction({ name, fileName, href }: DownloadActionProps): JSX.Element {
  return (
    <Button asChild variant="ghost" controlSize="sm" iconOnly>
      <a
        href={href}
        download={fileName}
        aria-label={`Download ${name}`}
        data-control=""
        data-native-navigation=""
      >
        <Download aria-hidden className="size-5" />
      </a>
    </Button>
  );
}
