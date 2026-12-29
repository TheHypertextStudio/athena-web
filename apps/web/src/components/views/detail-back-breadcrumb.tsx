'use client';

/** Shared back-navigation breadcrumb used at the top of Entity Detail pages. */
import { ChevronLeft } from '@docket/ui/icons';
import { focusRing } from '@docket/ui/primitives';
import type { JSX } from 'react';

import Link from '@/components/docket-link';

/** Props for {@link DetailBackBreadcrumb}. */
export interface DetailBackBreadcrumbProps {
  /** Destination route returned to when the reader steps back. */
  readonly href: string;
  /** Human-readable name of the parent collection or record. */
  readonly label: string;
}

/** Render a quiet, accessible back breadcrumb link above a detail page title. */
export function DetailBackBreadcrumb({ href, label }: DetailBackBreadcrumbProps): JSX.Element {
  return (
    <nav
      aria-label="Breadcrumb"
      className="no-print text-on-surface-variant text-body-medium min-w-0"
    >
      <Link
        href={href}
        className={`${focusRing} hover:text-on-surface inline-flex min-h-5 min-w-0 items-center gap-1.5 pointer-coarse:min-h-10`}
      >
        <ChevronLeft className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </Link>
    </nav>
  );
}
