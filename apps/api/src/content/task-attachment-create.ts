/** Attach a link or an email thread to a task, sharing one Library resource per address. */
import { resourceChange } from './resource-activity';
import { attachment, db, externalResource } from '@docket/db';
import { canonicalizeResourceUrl } from '@docket/connections/resource-contract';
import type { AttachmentCreate } from '@docket/work/attachment-contract';
import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { recordTaskChanges } from '../lib/task-audit';
import { enqueueSearchUpsert } from '../search/write-through';
import { resolveIfActorConnected } from './credentialed-unfurl';

/** Minimal task identifier and title for attachment creation. */
export interface TaskAttachmentTarget {
  readonly id: string;
  readonly title: string;
}

/** The task receiving an attachment, and who is adding it. */
export interface TaskAttachmentHost {
  readonly orgId: string;
  readonly actorId: string;
  readonly task: TaskAttachmentTarget;
}

/**
 * Find or create the shared Library row for a direct URL attachment.
 *
 * A direct link and a structured mention use the same canonical resource so the Library can show
 * every task that uses the material. Provider metadata remains asynchronous, which keeps adding a
 * link independent of network access.
 */
async function resolveAttachmentResource(
  organizationId: string,
  createdBy: string,
  url: string,
): Promise<string | null> {
  const canonical = canonicalizeResourceUrl(url);
  if (canonical === undefined) return null;
  await db
    .insert(externalResource)
    .values({
      organizationId,
      createdBy,
      provider: canonical.provider,
      canonicalKey: canonical.canonicalKey,
      canonicalUrl: canonical.canonicalUrl,
      externalId: canonical.externalId ?? null,
      resourceType: canonical.resourceType,
    })
    .onConflictDoNothing({
      target: [externalResource.organizationId, externalResource.canonicalKey],
    });
  const rows = await db
    .select()
    .from(externalResource)
    .where(
      and(
        eq(externalResource.organizationId, organizationId),
        eq(externalResource.canonicalKey, canonical.canonicalKey),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const updated = await resolveIfActorConnected(row, createdBy);
  if (updated) {
    await enqueueSearchUpsert(organizationId, 'external_resource', row.id);
  }
  return row.id;
}

/**
 * Attach a link or email thread to a task the caller has already been authorized to change.
 *
 * @param host - The task and the actor adding to it.
 * @param input - The validated attachment.
 * @returns the stored attachment, after recording it in the task's activity and search.
 */
export async function createTaskAttachment(
  host: TaskAttachmentHost,
  input: z.output<typeof AttachmentCreate>,
): Promise<typeof attachment.$inferSelect> {
  const { orgId, actorId, task } = host;
  const externalResourceId =
    input.kind === 'url' && input.url !== undefined
      ? await resolveAttachmentResource(orgId, actorId, input.url)
      : null;
  const [row] = await db
    .insert(attachment)
    .values({
      organizationId: orgId,
      createdBy: actorId,
      subjectType: 'task',
      subjectId: task.id,
      kind: input.kind,
      title: input.title,
      url: input.url ?? null,
      sourceIntegrationId: input.sourceIntegrationId ?? null,
      externalId: input.externalId ?? null,
      metadata: input.metadata ?? null,
      externalResourceId,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('attachment insert returned no row');
  await recordTaskChanges({
    organizationId: orgId,
    taskId: task.id,
    title: task.title,
    actorId,
    changes: [resourceChange(row.kind, null, row.title)],
  });
  await enqueueSearchUpsert(orgId, 'attachment', row.id);
  await enqueueSearchUpsert(orgId, 'task', task.id);
  return row;
}
