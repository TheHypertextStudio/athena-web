'use client';

import { Settings } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';

/** Props for {@link ManageTemplatesLink}. */
export interface ManageTemplatesLinkProps {
  /** The workspace's template settings. */
  readonly href: string;
  /** Called on the way there, for instance to close the composer the picker opened from. */
  readonly onNavigate?: (() => void) | undefined;
}

/** The way from a template picker to the place its templates are edited. */
export function ManageTemplatesLink({ href, onNavigate }: ManageTemplatesLinkProps): JSX.Element {
  return (
    <Button asChild variant="ghost" className="shrink-0 justify-start">
      <Link href={href} {...(onNavigate === undefined ? {} : { onClick: onNavigate })}>
        <Settings aria-hidden="true" />
        Manage templates…
      </Link>
    </Button>
  );
}
