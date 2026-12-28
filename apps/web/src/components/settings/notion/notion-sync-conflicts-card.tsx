'use client';

/**
 * `settings/notion` — recorded Notion sync conflicts and linked-page state count.
 */
import NextLink from '@/components/docket-link';
import { Badge, Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

import { relativeTime } from '../format-time';
import { SETTINGS_NODES } from '../settings-capabilities';
import { SettingsGroup } from '../settings-group';

/** Props for {@link NotionSyncConflictsCard}. */
export interface NotionSyncConflictsCardProps {
  /** Workspace owning the Notion integration. */
  readonly orgId: string;
  /** Notion integration identifier. */
  readonly integrationId: string;
}

interface ConflictRemoteSnapshot {
  readonly remoteTitle: string;
  readonly remoteBody: string | null;
}

interface ConflictRowData {
  readonly id: string;
  readonly taskId: string;
  readonly recordedAt: string;
  readonly conflict: ConflictRemoteSnapshot;
}

interface ConflictRowItemProps {
  readonly orgId: string;
  readonly row: ConflictRowData;
}

function ConflictRowItem({ orgId, row }: ConflictRowItemProps): JSX.Element {
  return (
    <li className="flex flex-col gap-1 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-on-surface text-title-medium truncate">
          {row.conflict.remoteTitle || 'Untitled Notion page'}
        </span>
        <Badge variant="outline">Docket kept</Badge>
      </div>
      {row.conflict.remoteBody ? (
        <p className="text-on-surface-variant text-body-medium line-clamp-2">
          {row.conflict.remoteBody}
        </p>
      ) : null}
      <div className="text-on-surface-variant text-label-medium flex items-center gap-3">
        <NextLink
          href={`/orgs/${orgId}/tasks/${row.taskId}`}
          className="text-primary hover:underline"
        >
          View task
        </NextLink>
        <span>{relativeTime(row.recordedAt)}</span>
      </div>
    </li>
  );
}

/** Display recorded Notion sync conflicts and tracked linked-page count for an integration. */
export function NotionSyncConflictsCard({
  orgId,
  integrationId,
}: NotionSyncConflictsCardProps): JSX.Element {
  const conflictsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.notionMirrorConflicts(orgId, integrationId),
      () =>
        api.v1.orgs[':orgId'].integrations[':id'].notion.conflicts.$get({
          param: { orgId, id: integrationId },
        }),
      'Could not load Notion sync conflicts.',
      { staleTime: STALE.standard },
    ),
  );

  if (conflictsQ.isPending) {
    return (
      <div aria-busy="true">
        {/* placeholder: recorded Notion sync conflicts and linked-page count for this connection. */}
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }

  if (conflictsQ.isError) {
    return <QueryLoadFailure size="panel" title="Sync conflicts" query={conflictsQ} />;
  }

  const items = conflictsQ.data.items;
  const linkedCount = conflictsQ.data.linkedPageCount;
  const linkedSummary = `${String(linkedCount)} linked ${linkedCount === 1 ? 'page' : 'pages'} tracked`;

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsNotionConflicts}
      action={<span className="text-on-surface-variant text-body-medium">{linkedSummary}</span>}
      body={items.length > 0 ? 'rows' : 'padded'}
    >
      {items.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">
          No conflicting Notion edits recorded.
        </p>
      ) : (
        <ul>
          {items.map((row) => (
            <ConflictRowItem key={row.id} orgId={orgId} row={row} />
          ))}
        </ul>
      )}
    </SettingsGroup>
  );
}
