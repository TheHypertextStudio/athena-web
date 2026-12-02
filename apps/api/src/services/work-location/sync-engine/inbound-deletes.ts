/**
 * Inbound remote tombstone handling for Google working-location master events
 * and recurring occurrences.
 *
 * Depends on `types.ts`, `helpers.ts`, and `bindings.ts`. Driven by
 * `account-sync.ts` when pulled events carry deletion tombstones.
 */
import { workLocationAssertion, workLocationException, type Database } from '@docket/db';
import { WorkScheduleExceptionCreate } from '@docket/planning/work-location-contract';
import { and, eq } from 'drizzle-orm';

import { archiveWorkLocationAssertion, enqueueWorkLocationProjection } from '../repository';
import { setProviderWorkScheduleException } from '../schedule-repository';
import {
  bindingForRemote,
  materializedAssertionForDate,
  queueScheduleConflict,
  readCurrentAssertion,
  saveDeletedBinding,
} from './bindings';
import { persisted } from './helpers';
import type { RemoteBinding, RemoteDeleteEvent, WorkLocationAssertionRow } from './types';

/** Input accepted by {@link adoptRemoteDelete}. */
export interface AdoptRemoteDeleteInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteDeleteEvent;
}

interface AdoptProjectedPlanDeleteInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteDeleteEvent;
  readonly binding: RemoteBinding;
  readonly assertion: WorkLocationAssertionRow;
  readonly date: string;
}

interface AdoptLegacyOccurrenceDeleteInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteDeleteEvent;
  readonly binding: RemoteBinding | null;
  readonly assertion: WorkLocationAssertionRow;
  readonly exceptionDate: string;
}

/** Apply a provider occurrence deletion to the canonical dated schedule model. */
async function adoptProjectedPlanDelete(
  database: Database,
  input: AdoptProjectedPlanDeleteInput,
): Promise<boolean | null> {
  if (!input.assertion.sourcePlanVersionId) return null;
  const replacement = WorkScheduleExceptionCreate.parse({ date: input.date, segments: [] });
  const conflictPlanId = await queueScheduleConflict(database, { ...input, replacement });
  if (conflictPlanId) {
    const projected = await materializedAssertionForDate(
      database,
      input.hubId,
      conflictPlanId,
      input.date,
    );
    await saveDeletedBinding(database, {
      ...input,
      assertionId: projected?.id ?? input.assertion.id,
      exceptionDate: projected ? null : input.date,
    });
    return true;
  }
  const applied = await setProviderWorkScheduleException(database, {
    hubId: input.hubId,
    connectionId: input.connectionId,
    provider: 'google',
    input: replacement,
    sourceUpdatedAt: input.event.updatedAt,
  });
  if (!applied) return false;
  await materializedAssertionForDate(database, input.hubId, applied.planVersionId, applied.date);
  await saveDeletedBinding(database, {
    ...input,
    assertionId: input.assertion.id,
    exceptionDate: input.date,
  });
  return true;
}

/** Cancel or remove a legacy recurring occurrence and enqueue re-projection. */
async function adoptLegacyOccurrenceDelete(
  database: Database,
  input: AdoptLegacyOccurrenceDeleteInput,
): Promise<boolean> {
  const existing = (
    await database
      .select({ action: workLocationException.action })
      .from(workLocationException)
      .where(
        and(
          eq(workLocationException.assertionId, input.assertion.id),
          eq(workLocationException.date, input.exceptionDate),
        ),
      )
      .limit(1)
  )[0];
  if (existing?.action === 'cancel') {
    await saveDeletedBinding(database, {
      ...input,
      assertionId: input.assertion.id,
      exceptionDate: input.exceptionDate,
    });
    return false;
  }
  if (input.binding) {
    if (!existing) return false;
    await database
      .delete(workLocationException)
      .where(
        and(
          eq(workLocationException.assertionId, input.assertion.id),
          eq(workLocationException.date, input.exceptionDate),
        ),
      );
  } else {
    await database.insert(workLocationException).values({
      hubId: input.hubId,
      assertionId: input.assertion.id,
      date: input.exceptionDate,
      action: 'cancel',
      replacementPlaceId: null,
      replacementSchedule: null,
    });
  }
  await database
    .update(workLocationAssertion)
    .set({ revision: input.assertion.revision + 1, updatedAt: new Date() })
    .where(eq(workLocationAssertion.id, input.assertion.id));
  await saveDeletedBinding(database, {
    ...input,
    assertionId: input.assertion.id,
    exceptionDate: input.exceptionDate,
  });
  const current = await readCurrentAssertion(
    database,
    input.hubId,
    input.assertion.id,
    'read cancelled provider occurrence',
  );
  await enqueueWorkLocationProjection(
    database,
    input.hubId,
    current,
    'update',
    input.exceptionDate,
    input.connectionId,
  );
  return true;
}

interface ResolvedDeleteTarget {
  readonly binding: RemoteBinding | null;
  readonly parentBinding: RemoteBinding | null;
  readonly assertion: WorkLocationAssertionRow;
  readonly exceptionDate: string | null;
}

/** Check whether a remote tombstone is older than or equal to the already-bound revision. */
function isStaleDeleteEvent(binding: RemoteBinding | null, event: RemoteDeleteEvent): boolean {
  if (!binding?.remoteUpdatedAt || !event.updatedAt) return false;
  return event.updatedAt <= binding.remoteUpdatedAt;
}

/** Look up direct and parent bindings for a remote tombstone. */
async function resolveDeleteBindings(
  database: Database,
  connectionId: string,
  event: RemoteDeleteEvent,
): Promise<{
  readonly binding: RemoteBinding | null;
  readonly parentBinding: RemoteBinding | null;
}> {
  const binding = await bindingForRemote(database, connectionId, event.externalEventId);
  if (binding || !event.parentExternalEventId) {
    return { binding, parentBinding: null };
  }
  const parentBinding = await bindingForRemote(database, connectionId, event.parentExternalEventId);
  return { binding: null, parentBinding };
}

/** Resolve the local assertion, binding, and optional occurrence date for a remote tombstone. */
async function resolveDeleteTarget(
  database: Database,
  input: AdoptRemoteDeleteInput,
): Promise<ResolvedDeleteTarget | null> {
  const { binding, parentBinding } = await resolveDeleteBindings(
    database,
    input.connectionId,
    input.event,
  );
  if (isStaleDeleteEvent(binding, input.event)) return null;
  const activeBinding = binding ?? parentBinding;
  if (!activeBinding) return null;
  const assertion = (
    await database
      .select()
      .from(workLocationAssertion)
      .where(eq(workLocationAssertion.id, activeBinding.assertionId))
      .limit(1)
  )[0];
  if (assertion?.hubId !== input.hubId) return null;
  const occurrenceDate = input.event.occurrenceKey?.slice(0, 10) ?? null;
  const exceptionDate = binding ? binding.exceptionDate : occurrenceDate;
  if (assertion.archivedAt && (!assertion.sourcePlanVersionId || !exceptionDate)) return null;
  return { binding, parentBinding, assertion, exceptionDate };
}

/** Apply a provider tombstone to its canonical master or recurring occurrence. */
export async function adoptRemoteDelete(
  database: Database,
  input: AdoptRemoteDeleteInput,
): Promise<boolean> {
  const target = await resolveDeleteTarget(database, input);
  if (!target) return false;
  if (target.exceptionDate) {
    const projected = await adoptProjectedPlanDelete(database, {
      ...input,
      binding:
        target.binding ??
        persisted(target.parentBinding ?? undefined, 'read provider parent binding'),
      assertion: target.assertion,
      date: target.exceptionDate,
    });
    if (projected !== null) return projected;
    return adoptLegacyOccurrenceDelete(database, {
      ...input,
      binding: target.binding,
      assertion: target.assertion,
      exceptionDate: target.exceptionDate,
    });
  }
  const archived = await archiveWorkLocationAssertion(database, input.hubId, target.assertion.id);
  await enqueueWorkLocationProjection(
    database,
    input.hubId,
    archived,
    'delete',
    null,
    input.connectionId,
  );
  return true;
}
