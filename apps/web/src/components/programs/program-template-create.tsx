'use client';
import { type JSX, useState } from 'react';
import type { ProjectOut } from '@/lib/contracts/project';
import { OptionPicker } from '@docket/ui/components';
import { Button } from '@docket/ui/primitives';
import { useCreateObject } from '@/components/create-object/create-object-provider';
import { workTemplatesDef } from '@/components/templates/work-template-queries';
import { useApiQuery } from '@/lib/query';

/** Start a published project template inside the current Program through the ordinary composer. */
export function ProgramTemplateCreate({
  orgId,
  programId,
  onCreated,
}: {
  orgId: string;
  programId: string;
  onCreated: (project: ProjectOut) => void;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const { openCreate } = useCreateObject();
  const query = useApiQuery({
    ...workTemplatesDef(orgId, { targetType: 'project' }),
    enabled: open,
  });
  const templates = (query.data?.items ?? []).filter(
    (item) => !item.isBase && item.offeredTeamIds.length === 0,
  );
  return (
    <OptionPicker
      ariaLabel="Project template"
      searchPlaceholder="Find a template…"
      placeholder="Create from template"
      value={null}
      onOpenChange={setOpen}
      loading={query.isPending}
      idleText="No workspace project templates"
      options={templates.map((item) => ({
        value: item.id,
        label: item.definition.name,
        supporting: item.definition.description ?? undefined,
      }))}
      onChange={(templateId) => {
        if (templateId === null) return;
        openCreate({
          kind: 'project',
          initialWorkspaceId: orgId,
          defaultProgramId: programId,
          defaultTemplateId: templateId,
          sameWorkspaceCompletion: 'stay',
          onCreated,
        });
      }}
      trigger={<Button variant="secondary">Create from template</Button>}
      footer={
        query.isError ? (
          <Button
            variant="ghost"
            onClick={() => {
              void query.refetch();
            }}
          >
            Templates unavailable · Retry
          </Button>
        ) : null
      }
    />
  );
}
