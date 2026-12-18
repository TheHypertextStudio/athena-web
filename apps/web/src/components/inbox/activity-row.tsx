'use client';

/**
 * One passive row in the cross-org Activity feed.
 *
 * @remarks
 * The Activity feed is awareness, not action: a quiet, newest-first stream of what happened
 * across every org the caller belongs to. Each row renders one {@link AuditEventOut} as a
 * plain-English line (verb + subject, via {@link activityDescription}), org-chipped and
 * time-stamped, linking to the subject's home when one exists. Approval/rejection events
 * adopt a subtle token tint so resolved agent decisions read at a glance, but nothing here
 * is interactive beyond navigating onward — the actionable queue lives on the Inbox tab.
 */
import type { AuditEventOut } from '@docket/connections/activity-contract';
import { Activity, CheckCircle2, XCircle } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import Link from '@/components/docket-link';
import { type JSX, type ReactNode } from 'react';

import { OrgChip } from '@/components/org-chip';

import { relativeTime } from '../agents/format-time';
import { activityDescription, activityHref } from './notification-meta';

/** Props for {@link ActivityGlyph}. */
interface ActivityGlyphProps {
  readonly type: AuditEventOut['type'];
}

/**
 * The leading glyph + tone for an audit event, keyed off notable event types.
 *
 * @param props - The audit event type.
 * @returns the tinted icon.
 */
function ActivityGlyph({ type }: ActivityGlyphProps): JSX.Element {
  switch (type) {
    case 'approved':
      return <CheckCircle2 className="text-state-completed h-4 w-4" />;
    case 'rejected':
    case 'deleted':
      return <XCircle className="text-on-surface-variant h-4 w-4" />;
    default:
      return <Activity className="text-on-surface-variant h-4 w-4" />;
  }
}

/** Props for {@link ActivityRow}. */
export interface ActivityRowProps {
  /** The audit event to render. */
  readonly event: AuditEventOut;
  /** The originating org's display name (for the chip). */
  readonly orgName: string;
}

/**
 * A single passive Activity-feed row — a plain-English event line, org-chipped + stamped.
 */
export function ActivityRow({ event, orgName }: ActivityRowProps): JSX.Element {
  const href = activityHref(event);
  const description = activityDescription(event);

  return (
    <RowShell href={href}>
      <span
        aria-hidden="true"
        className="bg-surface-container mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
      >
        <ActivityGlyph type={event.type} />
      </span>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-on-surface/90 text-body-medium">{description}</p>
        <div className="flex flex-wrap items-center gap-2">
          <OrgChip orgId={event.organizationId} name={orgName} />
          <span aria-hidden="true" className="text-on-surface-variant/50 text-body-medium">
            ·
          </span>
          <span className="text-on-surface-variant text-body-medium">
            {relativeTime(event.createdAt)}
          </span>
        </div>
      </div>
    </RowShell>
  );
}

/** Render the row as a focusable link to its subject, or as an inert container when none. */
function RowShell({ href, children }: { href: string | null; children: ReactNode }): JSX.Element {
  const base = 'flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors';
  if (!href) return <div className={base}>{children}</div>;
  return (
    <Link
      href={href}
      className={cn(
        base,
        'hover:bg-surface-container-high focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
      )}
    >
      {children}
    </Link>
  );
}
