'use client';

/** Contextual durable work lives with Athena's conversation, not the page's own controls. */
import { useVocabulary } from '@docket/ui/hooks';
import { Button } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import type { PersonalAthenaContext } from '@/lib/athena/presentation';

import { AthenaAssignmentDialog } from './athena-assignment-dialog';
import type { AthenaAssignmentTarget } from './athena-assignment-mutations';

/** Resolve an assignment target only while the page's task, project, or initiative is attached. */
export function assignmentTargetFromContext(
  context: PersonalAthenaContext | null,
  attached: boolean,
): AthenaAssignmentTarget | null {
  const source = context?.source;
  if (!attached || !context?.workspaceId || !source) return null;
  if (source.type !== 'task' && source.type !== 'project' && source.type !== 'initiative') {
    return null;
  }
  return {
    organizationId: context.workspaceId,
    entityType: source.type,
    entityId: source.id,
    title: source.label,
  };
}

/** Props for {@link AthenaAssignmentLauncher}. */
export interface AthenaAssignmentLauncherProps {
  readonly target: AthenaAssignmentTarget;
}

/** Open the owner-bound assignment prompt from Athena's composer. */
export function AthenaAssignmentLauncher({ target }: AthenaAssignmentLauncherProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const noun = useVocabulary(target.entityType).toLowerCase();
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        controlSize="md"
        onClick={() => {
          setOpen(true);
        }}
      >
        Work on this {noun}
      </Button>
      {open ? (
        <AthenaAssignmentDialog open={open} onOpenChange={setOpen} target={target} noun={noun} />
      ) : null}
    </>
  );
}
