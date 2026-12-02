'use client';

import { Download } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { useState, type JSX } from 'react';

import { api } from '@/lib/api';
import { unwrap, useApiMutation } from '@/lib/query';

/** Props for {@link WorkspaceDataExportCard}. */
export interface WorkspaceDataExportCardProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Personal spaces use personal account export instead. */
  readonly isPersonal: boolean;
  /** Whether the viewer can manage billing and exports. */
  readonly canManageBilling: boolean;
}

/** Generate and download a workspace JSON export snapshot. */
export function WorkspaceDataExportCard({
  orgId,
  isPersonal,
  canManageBilling,
}: WorkspaceDataExportCardProps): JSX.Element | null {
  const [readyToDownload, setReadyToDownload] = useState(false);

  const exportMutation = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.orgs[':orgId'].billing.export.$post({ param: { orgId } }),
        'Could not prepare the workspace export.',
      ),
    onSuccess: () => {
      setReadyToDownload(true);
    },
    failureTitle: 'Could not prepare the workspace export.',
  });

  if (isPersonal || !canManageBilling) return null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-title-medium text-on-surface">Workspace data export</h2>
      <p className="text-on-surface-variant text-body-medium">
        Prepare a portable snapshot of this workspace&apos;s projects, tasks, and records.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          disabled={exportMutation.isPending}
          onClick={() => {
            exportMutation.mutate(undefined);
          }}
        >
          {exportMutation.isPending ? 'Preparing export…' : 'Prepare workspace export'}
        </Button>
        {readyToDownload ? (
          <a
            href={`/api/v1/orgs/${orgId}/billing/export/file`}
            download
            className="text-primary text-label-large inline-flex items-center gap-1.5 underline underline-offset-4"
          >
            <Download className="size-4" aria-hidden="true" />
            Download workspace archive
          </a>
        ) : null}
      </div>
    </section>
  );
}
