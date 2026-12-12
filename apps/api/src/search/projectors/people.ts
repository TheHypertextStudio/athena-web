import { baseRankFor } from '../rank';
import { entityRoute } from '../routes';
import {
  cleanText,
  type OrgScopedRow,
  preloadedProjector,
  searchDocumentId,
  type SearchDocumentDraft,
  sourceUpdatedAt,
} from '../types';

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
  purpose?: string | null | undefined;
  updatedAt?: Date | null | undefined;
  archivedAt?: Date | null | undefined;
}

function peopleDocument(
  row: {
    id: string;
    organizationId: string;
    updatedAt?: Date | null | undefined;
    createdAt?: Date | null | undefined;
    archivedAt?: Date | null | undefined;
  },
  kind: SearchDocumentDraft['kind'],
  title: string,
  options: {
    summary?: string | null | undefined;
    body?: string | null | undefined;
    facet?: Record<string, unknown> | undefined;
  } = {},
): SearchDocumentDraft {
  return {
    id: searchDocumentId(kind, row.organizationId, row.id),
    organizationId: row.organizationId,
    userId: null,
    kind,
    family: 'people',
    sourceTable: kind,
    entityId: row.id,
    subjectKind: null,
    subjectId: null,
    sourceSystem: 'docket',
    externalUrl: null,
    title,
    summary: cleanText(options.summary),
    body: cleanText(options.body),
    facet: options.facet ?? {},
    route: entityRoute(row.organizationId, kind, row.id),
    visibility: { mode: 'org_members' },
    baseRank: baseRankFor(kind),
    occurredAt: null,
    sourceUpdatedAt: sourceUpdatedAt(row),
    archivedAt: row.archivedAt ?? null,
  };
}

/** Projector for organization search documents. */
export const organizationSearchProjector = preloadedProjector<OrganizationRow>(
  'organization',
  (row) => ({
    ...peopleDocument(
      { ...row, organizationId: row.id, createdAt: null },
      'organization',
      row.name,
      { summary: row.purpose ?? row.slug, body: row.purpose, facet: { slug: row.slug } },
    ),
    sourceTable: 'organization',
  }),
);

/** Projector for organization team search documents. */
export const teamSearchProjector = preloadedProjector<
  OrgScopedRow & { name: string; key: string; description?: string | null | undefined }
>('team', (row) => ({
  ...peopleDocument(row, 'team', row.name, {
    summary: row.description ?? row.key,
    body: row.description,
    facet: { key: row.key },
  }),
  sourceTable: 'team',
}));

/** Projector for human organization-member search documents. */
export const memberSearchProjector = preloadedProjector<
  OrgScopedRow & {
    kind: string;
    displayName: string;
    userId?: string | null | undefined;
    roleId?: string | null | undefined;
    status: string;
    /** The person's cached ATProto username, joined in by the search registry's row loader. */
    handle?: string | null | undefined;
  }
>('actor', (row) => {
  if (row.kind !== 'human') return null;
  // The username rides in the summary so `@grace`, `grace.bsky` and the full handle all match,
  // and the result reads as "Grace Hopper · @grace.bsky.social" wherever a summary is shown.
  const handle = row.handle ?? null;
  return {
    ...peopleDocument(row, 'member', row.displayName, {
      summary: handle ? `@${handle}` : row.status,
      facet: {
        actorKind: row.kind,
        userId: row.userId,
        roleId: row.roleId,
        status: row.status,
        handle,
      },
    }),
    sourceTable: 'actor',
    userId: row.userId ?? null,
  };
});

/** Projector for organization agent search documents. */
export const agentSearchProjector = preloadedProjector<
  OrgScopedRow & {
    actorId: string;
    guidance?: string | null | undefined;
    approvalPolicy?: string | null | undefined;
    accountableOwnerId?: string | null | undefined;
  }
>('agent', (row) => ({
  ...peopleDocument(row, 'agent', `Agent ${row.id}`, {
    summary: row.guidance,
    body: row.guidance,
    facet: {
      actorId: row.actorId,
      approvalPolicy: row.approvalPolicy,
      accountableOwnerId: row.accountableOwnerId,
    },
  }),
  sourceTable: 'agent',
}));

/** Projector for agent-session search documents and their task relationships. */
export const agentSessionSearchProjector = preloadedProjector<{
  id: string;
  organizationId: string;
  agentId: string;
  taskId?: string | null | undefined;
  trigger: string;
  status: string;
  createdAt?: Date | null | undefined;
  startedAt?: Date | null | undefined;
  endedAt?: Date | null | undefined;
}>('agent_session', (row) => ({
  ...peopleDocument(row, 'agent_session', `Agent session ${row.id}`, {
    summary: row.status,
    facet: {
      agentId: row.agentId,
      taskId: row.taskId,
      trigger: row.trigger,
      status: row.status,
      startedAt: row.startedAt?.toISOString() ?? null,
      endedAt: row.endedAt?.toISOString() ?? null,
    },
  }),
  sourceTable: 'agent_session',
  subjectKind: row.taskId ? 'task' : 'agent',
  subjectId: row.taskId ?? row.agentId,
}));

/** Search projectors registered for people-family documents. */
export const peopleSearchProjectors = [
  organizationSearchProjector,
  teamSearchProjector,
  memberSearchProjector,
  agentSearchProjector,
  agentSessionSearchProjector,
];
