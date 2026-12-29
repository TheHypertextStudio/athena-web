'use client';
import type { ComponentProps, JSX } from 'react';
import { ControlGroup, DropdownMenuItem } from '@docket/ui/primitives';
import { Trash2 } from '@docket/ui/icons';
import { PublishAction } from '@/components/publishing/publish-action';
import { WorkTemplateHeader } from '@/components/templates/work-template-header';

/** Program record passed to {@link ProgramHeaderActions}. */
export type ProgramHeaderWork = ComponentProps<typeof WorkTemplateHeader>['work'] & {
  readonly name: string;
};

/** Contextual Program actions with the existing full Overview publication behavior. */
export function ProgramHeaderActions({
  orgId,
  work,
  programLabel,
  canEdit,
  compact,
  onDelete,
}: {
  readonly orgId: string;
  readonly work: ProgramHeaderWork;
  readonly programLabel: string;
  readonly canEdit: boolean;
  readonly compact: boolean;
  readonly onDelete: () => void;
}): JSX.Element {
  return (
    <ControlGroup controlSize="sm">
      {!compact ? (
        <PublishAction
          orgId={orgId}
          subjectKind="program"
          subjectId={work.id}
          title={work.name}
          noun={programLabel}
          canPublish={canEdit}
        />
      ) : null}
      <WorkTemplateHeader
        orgId={orgId}
        kind="program"
        work={work}
        canEdit={canEdit}
        presentation="menu"
        menuLabel={`${programLabel} actions`}
        menuItems={
          canEdit ? (
            <DropdownMenuItem
              destructive
              onSelect={() => {
                onDelete();
              }}
            >
              <Trash2 className="h-4 w-4" />
              Delete {programLabel.toLowerCase()}
            </DropdownMenuItem>
          ) : undefined
        }
      />
    </ControlGroup>
  );
}
