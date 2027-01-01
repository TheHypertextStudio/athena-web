/** Process publication as one step of a larger authoring transaction. */
import type { Database } from '@docket/db';

import { prepareProcessTemplates } from './task-template-identity';
import { requireLegacyActor } from './legacy-definition-access';
import { canonicalAliasReferencesEnforced } from './private-alias-references';
import { createCanonicalPrivateDefinitionInTransaction } from './private-definition-publication';
import {
  publishProcessDefinitionInTransaction,
  type CreatePublishedProcessDefinitionCommand,
  type PublishedProcessRevisionWithEffects,
} from './process-definition';

/** Publishes inside a transaction. Its caller reconciles `templateEffects` after commit. */
export type PublicationStep = (
  tx: Parameters<Parameters<Database['transaction']>[0]>[0],
) => Promise<PublishedProcessRevisionWithEffects>;

/**
 * Do the reads publication needs outside a transaction, and return the step that writes.
 *
 * @param database - The database outside any transaction.
 * @param command - The definition to publish.
 */
export async function preparePublishedProcessDefinition(
  database: Database,
  command: CreatePublishedProcessDefinitionCommand,
): Promise<PublicationStep> {
  if (await canonicalAliasReferencesEnforced(database))
    return (tx) =>
      createCanonicalPrivateDefinitionInTransaction(tx, {
        organizationId: command.organizationId,
        actorId: requireLegacyActor(command.actorId),
        definition: command.definition,
      });
  const definition = await prepareProcessTemplates(
    database,
    command.organizationId,
    command.definition,
  );
  return (tx) => publishProcessDefinitionInTransaction(tx, command, definition);
}
