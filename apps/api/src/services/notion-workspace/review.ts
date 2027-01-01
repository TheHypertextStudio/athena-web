/** Persist a manager's review proposal without transferring a sync lease or changing provider data. */
import { db, notionWorkspace } from '@docket/db';
import { and, eq, sql } from 'drizzle-orm';
import { planNotionAdoption } from '@docket/connections/notion/workspace/adoption';
import type {
  NotionAdoptionManifest,
  NotionWorkspacePolicy,
} from '@docket/connections/notion/workspace/contract';

import { ConflictError, NotFoundError } from '../../error';
import { discoverWorkspace } from './discovery';
import { loadNotionDiscoveryContext, type NotionDiscoveryInput } from './discovery-context';

/** Prepare and store an immutable-fingerprint review; even valid choices leave activation disabled. */
export async function reviewNotionAdoption(
  input: NotionDiscoveryInput,
  policy: NotionWorkspacePolicy,
): Promise<NotionAdoptionManifest> {
  const snapshot = await discoverWorkspace(input);
  const manifest = planNotionAdoption(snapshot, policy);
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`notion-review:${input.organizationId}:${input.integrationId}`}, 0))`,
    );
    const [existing] = await tx
      .select()
      .from(notionWorkspace)
      .where(
        and(
          eq(notionWorkspace.integrationId, input.integrationId),
          eq(notionWorkspace.organizationId, input.organizationId),
        ),
      )
      .limit(1)
      .for('update');
    if (existing && !['review', 'discovery'].includes(existing.state))
      throw new ConflictError('Pause the workspace experience before reviewing source adoption');
    if (existing?.revision === policy.revision && existing.fingerprint === manifest.fingerprint)
      return;
    const nextRevision = existing ? existing.revision + 1 : 1;
    if (policy.revision !== nextRevision)
      throw new ConflictError(
        'Reload the adoption review before saving changes',
        'changed_elsewhere',
      );
    const values = {
      providerWorkspaceId: snapshot.workspaceId,
      homePageId: policy.homePageId,
      policy,
      snapshot,
      manifest,
      fingerprint: manifest.fingerprint,
      state: 'review',
    };
    if (existing)
      await tx
        .update(notionWorkspace)
        .set({ ...values, revision: policy.revision })
        .where(eq(notionWorkspace.id, existing.id));
    else
      await tx.insert(notionWorkspace).values({
        ...values,
        organizationId: input.organizationId,
        integrationId: input.integrationId,
        revision: policy.revision,
      });
  });
  return manifest;
}

/** Retrieve the current review revision after checking tenant and manager access again. */
export async function readNotionAdoptionReview(
  input: NotionDiscoveryInput,
): Promise<NotionAdoptionManifest> {
  await loadNotionDiscoveryContext(input);
  const [row] = await db
    .select({ manifest: notionWorkspace.manifest })
    .from(notionWorkspace)
    .where(
      and(
        eq(notionWorkspace.organizationId, input.organizationId),
        eq(notionWorkspace.integrationId, input.integrationId),
      ),
    )
    .limit(1);
  if (!row?.manifest) throw new NotFoundError('Adoption review not found');
  return row.manifest;
}
