/**
 * Inbound remote event convergence for Google working-location assertions and
 * recurring exceptions.
 *
 * Depends on `types.ts`, `helpers.ts`, `bindings.ts`, and `place-resolution.ts`.
 * Driven by `account-sync.ts` when processing pulled provider pages.
 */
import { workLocationAssertion, workLocationException, type Database } from '@docket/db';
import { eq } from 'drizzle-orm';

import { enqueueWorkLocationProjection, listWorkLocationAssertions } from '../repository';
import { setProviderWorkScheduleException } from '../schedule-repository';
import {
  assertionForBinding,
  bindingForRemote,
  materializedAssertionForDate,
  queueScheduleConflict,
  readCurrentAssertion,
  saveBinding,
} from './bindings';
import {
  canonicalHash,
  oneOffExceptionSchedule,
  persisted,
  providerDatedReplacement,
} from './helpers';
import { resolveImportedPlace } from './place-resolution';
import type {
  RemoteAdoptionOutcome,
  RemoteBinding,
  RemoteScheduleEvent,
  WorkLocationAssertionRow,
} from './types';

/** Input accepted by {@link adoptRemoteEvent}. */
export interface AdoptRemoteEventInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteScheduleEvent;
}

interface AdoptProjectedPlanEditInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteScheduleEvent;
  readonly binding: RemoteBinding;
  readonly assertion: WorkLocationAssertionRow;
  readonly placeId: string;
  readonly payloadHash: string;
}

interface AdoptBranchInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteScheduleEvent;
  readonly placeId: string;
  readonly payloadHash: string;
}

interface AdoptBoundRemoteEventInput extends AdoptBranchInput {
  readonly binding: RemoteBinding;
  readonly assertion: WorkLocationAssertionRow | undefined;
}

interface AdoptUnboundRecurringInput extends AdoptBranchInput {
  readonly parentBinding: RemoteBinding | null;
  readonly assertion: WorkLocationAssertionRow | undefined;
}

/** Apply a remote edit to a generated dated assertion back to its canonical plan date. */
async function adoptProjectedPlanEdit(
  database: Database,
  input: AdoptProjectedPlanEditInput,
): Promise<'adopted' | 'acknowledged' | null> {
  if (!input.assertion.sourcePlanVersionId) return null;
  const replacement = providerDatedReplacement(input.event.schedule, input.placeId);
  if (!replacement) return 'acknowledged';
  const conflictPlanId = await queueScheduleConflict(database, {
    ...input,
    replacement,
  });
  if (conflictPlanId) {
    const projected = await materializedAssertionForDate(
      database,
      input.hubId,
      conflictPlanId,
      replacement.date,
    );
    await saveBinding(database, {
      ...input,
      assertionId: projected?.id ?? input.assertion.id,
      exceptionDate: projected ? null : input.binding.exceptionDate,
      payloadHash: input.payloadHash,
      lastProjectedRevision: null,
    });
    return 'acknowledged';
  }
  const applied = await setProviderWorkScheduleException(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    provider: 'google',
    input: replacement,
    sourceUpdatedAt: input.event.updatedAt,
  });
  if (!applied) return 'acknowledged';
  const projected = await materializedAssertionForDate(
    database,
    input.hubId,
    applied.planVersionId,
    applied.date,
  );
  await saveBinding(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    event: input.event,
    assertionId: projected?.id ?? input.assertion.id,
    exceptionDate: projected ? null : input.binding.exceptionDate,
    payloadHash: input.payloadHash,
    lastProjectedRevision: null,
  });
  return 'adopted';
}

/** Adopt a recognized standalone provider date into the governing canonical plan. */
async function adoptUnboundDatedPlanEvent(
  database: Database,
  input: AdoptBranchInput,
): Promise<'adopted' | null> {
  if (input.event.kind !== 'assertion') return null;
  const replacement = providerDatedReplacement(input.event.schedule, input.placeId);
  if (!replacement) return null;
  const applied = await setProviderWorkScheduleException(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    provider: 'google',
    input: replacement,
    sourceUpdatedAt: input.event.updatedAt,
  });
  if (!applied) return null;
  const assertion = await materializedAssertionForDate(
    database,
    input.hubId,
    applied.planVersionId,
    applied.date,
  );
  if (!assertion) throw new Error('Canonical provider date projection was not materialized');
  await saveBinding(database, {
    ...input,
    assertionId: assertion.id,
    exceptionDate: null,
    lastProjectedRevision: null,
  });
  return 'adopted';
}

/** Persist a bound remote update against a legacy assertion or recurring exception row. */
async function applyBoundLegacyUpdate(
  database: Database,
  input: AdoptBoundRemoteEventInput,
  assertion: WorkLocationAssertionRow,
): Promise<boolean> {
  if (input.event.kind === 'exception' && input.binding.exceptionDate) {
    const replacementSchedule = oneOffExceptionSchedule(input.event.schedule);
    if (!replacementSchedule) return false;
    await database
      .insert(workLocationException)
      .values({
        hubId: input.hubId,
        assertionId: assertion.id,
        date: input.binding.exceptionDate,
        action: 'replace',
        replacementPlaceId: input.placeId,
        replacementSchedule,
      })
      .onConflictDoUpdate({
        target: [workLocationException.assertionId, workLocationException.date],
        set: {
          action: 'replace',
          replacementPlaceId: input.placeId,
          replacementSchedule,
          updatedAt: new Date(),
        },
      });
    return true;
  }
  await database
    .update(workLocationAssertion)
    .set({
      placeId: input.placeId,
      schedule: input.event.schedule,
      revision: assertion.revision + 1,
      sourceUpdatedAt: input.event.updatedAt,
      updatedAt: input.event.updatedAt ?? new Date(),
      archivedAt: null,
    })
    .where(eq(workLocationAssertion.id, assertion.id));
  return true;
}

/** Adopt a provider edit whose event already has a stable local binding. */
async function adoptBoundRemoteEvent(
  database: Database,
  input: AdoptBoundRemoteEventInput,
): Promise<'adopted' | 'acknowledged'> {
  if (input.assertion?.hubId !== input.hubId) return 'acknowledged';
  const assertion = input.assertion;
  const stale =
    input.binding.remoteUpdatedAt !== null &&
    input.event.updatedAt !== null &&
    input.event.updatedAt <= input.binding.remoteUpdatedAt;
  const projectedEcho =
    input.binding.payloadHash === input.payloadHash &&
    input.binding.lastProjectedRevision === assertion.revision;
  if (stale || projectedEcho) {
    await saveBinding(database, {
      ...input,
      assertionId: assertion.id,
      exceptionDate: input.binding.exceptionDate,
      lastProjectedRevision: input.binding.lastProjectedRevision,
    });
    return 'acknowledged';
  }

  const planEdit = await adoptProjectedPlanEdit(database, { ...input, assertion });
  if (planEdit) return planEdit;

  const applied = await applyBoundLegacyUpdate(database, input, assertion);
  if (!applied) return 'acknowledged';

  const current = await readCurrentAssertion(
    database,
    input.hubId,
    assertion.id,
    'read adopted assertion',
  );
  await saveBinding(database, {
    ...input,
    assertionId: assertion.id,
    exceptionDate: input.binding.exceptionDate,
    lastProjectedRevision: null,
  });
  await enqueueWorkLocationProjection(
    database,
    input.hubId,
    current,
    'update',
    input.binding.exceptionDate,
    input.connectionId,
  );
  return 'adopted';
}

/** Adopt the first provider edit to one recurring instance through its master binding. */
async function adoptUnboundRecurringInstance(
  database: Database,
  input: AdoptUnboundRecurringInput,
): Promise<'imported' | 'adopted' | 'acknowledged' | null> {
  if (input.event.kind !== 'exception' || !input.event.parentExternalEventId) return null;
  if (!input.parentBinding) return 'acknowledged';
  const date = input.event.occurrenceKey?.slice(0, 10);
  const replacementSchedule = oneOffExceptionSchedule(input.event.schedule);
  if (!date || !replacementSchedule || !input.assertion || input.assertion.archivedAt) {
    return 'acknowledged';
  }
  const assertion = input.assertion;
  const planEdit = await adoptProjectedPlanEdit(database, {
    ...input,
    binding: input.parentBinding,
    assertion,
  });
  if (planEdit) return planEdit;
  await database.insert(workLocationException).values({
    hubId: input.hubId,
    assertionId: assertion.id,
    date,
    action: 'replace',
    replacementPlaceId: input.placeId,
    replacementSchedule,
  });
  await database
    .update(workLocationAssertion)
    .set({ revision: assertion.revision + 1, updatedAt: input.event.updatedAt ?? new Date() })
    .where(eq(workLocationAssertion.id, assertion.id));
  await saveBinding(database, {
    ...input,
    assertionId: assertion.id,
    exceptionDate: date,
    lastProjectedRevision: null,
  });
  const current = await readCurrentAssertion(
    database,
    input.hubId,
    assertion.id,
    'read imported exception',
  );
  await enqueueWorkLocationProjection(
    database,
    input.hubId,
    current,
    'update',
    date,
    input.connectionId,
  );
  return 'imported';
}

/** Import a provider schedule through the compatibility assertion model. */
async function importLegacyRemoteEvent(
  database: Database,
  input: AdoptBranchInput,
): Promise<'imported'> {
  const existing = (await listWorkLocationAssertions(database, input.hubId)).items.find(
    (assertion) =>
      assertion.placeId === input.placeId &&
      JSON.stringify(assertion.schedule) === JSON.stringify(input.event.schedule),
  );
  let assertionId: string | undefined = existing?.id;
  if (!assertionId) {
    const remoteTime = input.event.updatedAt ?? new Date();
    const created = persisted(
      await database
        .insert(workLocationAssertion)
        .values({
          hubId: input.hubId,
          placeId: input.placeId,
          schedule: input.event.schedule,
          origin: 'provider',
          originProvider: 'google',
          originConnectionId: input.connectionId,
          revision: 1,
          sourceUpdatedAt: input.event.updatedAt,
          createdAt: remoteTime,
          updatedAt: remoteTime,
        })
        .returning({ id: workLocationAssertion.id })
        .then((rows) => rows[0]),
      'create imported assertion',
    );
    assertionId = created.id;
  }
  await saveBinding(database, {
    ...input,
    assertionId,
    exceptionDate: null,
    lastProjectedRevision: null,
  });
  const current = await readCurrentAssertion(
    database,
    input.hubId,
    assertionId,
    'read imported assertion',
  );
  await enqueueWorkLocationProjection(
    database,
    input.hubId,
    current,
    existing ? 'update' : 'create',
    null,
    input.connectionId,
  );
  return 'imported';
}

/** Adopt one supported master/exception, or acknowledge it as our own projected echo. */
export async function adoptRemoteEvent(
  database: Database,
  input: AdoptRemoteEventInput,
): Promise<RemoteAdoptionOutcome> {
  const binding = await bindingForRemote(database, input.connectionId, input.event.externalEventId);
  const parentBinding =
    !binding && input.event.parentExternalEventId
      ? await bindingForRemote(database, input.connectionId, input.event.parentExternalEventId)
      : null;
  const boundAssertion = binding ?? parentBinding;
  const trustedAssertion = await assertionForBinding(database, boundAssertion);
  const placeId = await resolveImportedPlace(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    place: input.event.place,
    externalEventId: input.event.externalEventId,
    ...(trustedAssertion?.hubId === input.hubId
      ? { trustedPlaceId: trustedAssertion.placeId }
      : {}),
  });
  if (!placeId) return 'unmatched';
  const payloadHash = canonicalHash({ schedule: input.event.schedule, place: input.event.place });
  const branchInput: AdoptBranchInput = { ...input, placeId, payloadHash };
  const datedPlan = binding ? null : await adoptUnboundDatedPlanEvent(database, branchInput);
  if (datedPlan) return datedPlan;
  if (binding) {
    return adoptBoundRemoteEvent(database, {
      ...branchInput,
      binding,
      assertion: trustedAssertion,
    });
  }
  const recurring = await adoptUnboundRecurringInstance(database, {
    ...branchInput,
    parentBinding,
    assertion: trustedAssertion,
  });
  if (recurring) return recurring;
  return importLegacyRemoteEvent(database, branchInput);
}
