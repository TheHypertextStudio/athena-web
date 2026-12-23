'use client';

/** Work that starts again by itself, listed so that none of it can run out of sight. */
import type { AthenaAssignmentOut } from '@docket/athena/athena-contract';
import { MoreHorizontal } from '@docket/ui/icons';
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Text,
} from '@docket/ui/primitives';
import type { JSX } from 'react';

import DocketLink from '@/components/docket-link';
import { objectHref } from '@/lib/actions/object';
import { nextRunLabel, repeatLabel, repeatPaused } from '@/lib/athena/repeats';

import { RepeatMenuItems } from './repeat-menu';
import { useAssignmentRepeat } from './use-assignment-repeat';

/** Props for {@link AthenaRepeatingWork}. */
export interface AthenaRepeatingWorkProps {
  readonly assignments: readonly AthenaAssignmentOut[];
}

interface RepeatingRowProps {
  readonly assignment: AthenaAssignmentOut;
}

/** The second line: how often, then when next or that it is paused. */
function cadence(assignment: AthenaAssignmentOut): string {
  const detail = repeatPaused(assignment) ? 'Paused' : nextRunLabel(assignment);
  return detail ? `${repeatLabel(assignment)} · ${detail}` : repeatLabel(assignment);
}

/** One repeating assignment: the work it is about, which opens it, and its Repeat menu. */
function RepeatingRow({ assignment }: RepeatingRowProps): JSX.Element {
  const repeat = useAssignmentRepeat(assignment.id);
  const href = objectHref({
    kind: assignment.entityType,
    id: assignment.entityId,
    organizationId: assignment.organizationId,
    title: assignment.entityTitle,
  });
  return (
    <li className="flex min-w-0 items-start gap-1">
      <Button
        asChild
        variant="ghost"
        className="h-auto min-h-12 min-w-0 flex-1 flex-col items-start gap-1 px-3 py-3 text-left whitespace-normal"
      >
        <DocketLink href={href ?? '/athena'} title={assignment.objective}>
          <span className="text-body-medium line-clamp-2 w-full break-words">
            {assignment.entityTitle}
          </span>
          <span className="text-on-surface-variant text-label-medium">{cadence(assignment)}</span>
        </DocketLink>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={repeat.pending}>
          <Button
            type="button"
            variant="ghost"
            controlSize="md"
            iconOnly
            aria-label={`Repeat options for ${assignment.entityTitle}`}
            className="text-on-surface-variant mt-2 shrink-0"
          >
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <RepeatMenuItems repeat={repeat} />
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** The repeating work under its heading; renders nothing when there is none. */
export function AthenaRepeatingWork({ assignments }: AthenaRepeatingWorkProps): JSX.Element | null {
  if (assignments.length === 0) return null;
  return (
    <section aria-labelledby="athena-repeating" className="flex min-w-0 flex-col gap-1">
      <Text as="h2" id="athena-repeating" token="label-large" tone="muted" className="px-3">
        Repeating
      </Text>
      <ul className="flex flex-col gap-1">
        {assignments.map((assignment) => (
          <RepeatingRow key={assignment.id} assignment={assignment} />
        ))}
      </ul>
    </section>
  );
}
