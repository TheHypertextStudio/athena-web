/**
 * Persistence and lookup helpers for external provider bindings, canonical
 * assertions, materialized plan dates, and schedule-conflict queuing.
 *
 * Sits above `types.ts` and `helpers.ts` and serves the inbound adoption,
 * inbound delete, and outbound drain modules.
 */
import {
  workLocationAssertion,
  workLocationExternalBinding,
  workScheduleChange,
  workScheduleException,
  workSchedulePlan,
  type Database,
} from '@docket/db';
import {
  WorkScheduleConflictPayload,
  type WorkLocationAssertionOut,
  type WorkScheduleExceptionCreate,
} from '@docket/planning/work-location-contract';
import { and, asc, desc, eq, gte, isNull, lte, or } from 'drizzle-orm';

import { listWorkLocationAssertions } from '../repository';
import { refreshWorkScheduleProjectionAssertions } from '../schedule-projection';
import { persisted } from './helpers';
import type {
  RemoteBinding,
  RemoteDeleteEvent,
  RemoteScheduleEvent,
  WorkLocationAssertionRow,
} from './types';

/** Input accepted by {@link saveBinding}. */
export interface SaveBindingInput {
  readonly hubId: string;
  readonly assertionId: string;
  readonly exceptionDate: string | null;
  readonly connectionId: string;
  readonly event: RemoteScheduleEvent;
  readonly payloadHash: string;
  readonly lastProjectedRevision: number | null;
}

/** Input accepted by {@link saveDeletedBinding}. */
export interface SaveDeletedBindingInput {
  readonly hubId: string;
  readonly assertionId: string;
  readonly exceptionDate: string | null;
  readonly connectionId: string;
  readonly event: RemoteDeleteEvent;
}

/** Input accepted by {@link queueScheduleConflict}. */
export interface QueueScheduleConflictInput {
  readonly hubId: string;
  readonly connectionId: string;
  readonly event: RemoteScheduleEvent | RemoteDeleteEvent;
  readonly binding: RemoteBinding;
  readonly replacement: WorkScheduleExceptionCreate;
}

/** Resolve one binding by the remote event id that changed. */
export async function bindingForRemote(
  database: Database,
  connectionId: string,
  externalEventId: string,
): Promise<RemoteBinding | null> {
  return (
    (
      await database
        .select()
        .from(workLocationExternalBinding)
        .where(
          and(
            eq(workLocationExternalBinding.connectionId, connectionId),
            eq(workLocationExternalBinding.externalEventId, externalEventId),
          ),
        )
        .limit(1)
    )[0] ?? null
  );
}

/** Insert or refresh a provider binding after import or delivery acknowledgement. */
export async function saveBinding(database: Database, input: SaveBindingInput): Promise<void> {
  await database
    .insert(workLocationExternalBinding)
    .values({
      hubId: input.hubId,
      assertionId: input.assertionId,
      exceptionDate: input.exceptionDate,
      connectionId: input.connectionId,
      provider: 'google',
      externalEventId: input.event.externalEventId,
      parentExternalEventId: input.event.parentExternalEventId,
      occurrenceKey: input.event.occurrenceKey,
      externalEtag: input.event.etag,
      remoteUpdatedAt: input.event.updatedAt,
      payloadHash: input.payloadHash,
      lastProjectedRevision: input.lastProjectedRevision,
    })
    .onConflictDoUpdate({
      target: [
        workLocationExternalBinding.connectionId,
        workLocationExternalBinding.externalEventId,
      ],
      set: {
        assertionId: input.assertionId,
        exceptionDate: input.exceptionDate,
        parentExternalEventId: input.event.parentExternalEventId,
        occurrenceKey: input.event.occurrenceKey,
        externalEtag: input.event.etag,
        remoteUpdatedAt: input.event.updatedAt,
        payloadHash: input.payloadHash,
        lastProjectedRevision: input.lastProjectedRevision,
        updatedAt: new Date(),
      },
    });
}

/** Insert or refresh the minimal binding carried by one provider tombstone. */
export async function saveDeletedBinding(
  database: Database,
  input: SaveDeletedBindingInput,
): Promise<void> {
  await database
    .insert(workLocationExternalBinding)
    .values({
      hubId: input.hubId,
      assertionId: input.assertionId,
      exceptionDate: input.exceptionDate,
      connectionId: input.connectionId,
      provider: 'google',
      externalEventId: input.event.externalEventId,
      parentExternalEventId: input.event.parentExternalEventId,
      occurrenceKey: input.event.occurrenceKey,
      externalEtag: input.event.etag,
      remoteUpdatedAt: input.event.updatedAt,
      payloadHash: null,
      lastProjectedRevision: null,
    })
    .onConflictDoUpdate({
      target: [
        workLocationExternalBinding.connectionId,
        workLocationExternalBinding.externalEventId,
      ],
      set: {
        assertionId: input.assertionId,
        exceptionDate: input.exceptionDate,
        parentExternalEventId: input.event.parentExternalEventId,
        occurrenceKey: input.event.occurrenceKey,
        externalEtag: input.event.etag,
        remoteUpdatedAt: input.event.updatedAt,
        payloadHash: null,
        lastProjectedRevision: null,
        updatedAt: new Date(),
      },
    });
}

/** Load the assertion that gives one provider binding its canonical identity. */
export async function assertionForBinding(
  database: Database,
  binding: RemoteBinding | null,
): Promise<WorkLocationAssertionRow | undefined> {
  if (!binding) return undefined;
  return (
    await database
      .select()
      .from(workLocationAssertion)
      .where(eq(workLocationAssertion.id, binding.assertionId))
      .limit(1)
  )[0];
}

/** Read a single hydrated assertion from the hub list and fail loudly if absent. */
export async function readCurrentAssertion(
  database: Database,
  hubId: string,
  assertionId: string,
  operation: string,
): Promise<WorkLocationAssertionOut> {
  return persisted(
    (await listWorkLocationAssertions(database, hubId)).items.find(
      (candidate) => candidate.id === assertionId,
    ),
    operation,
  );
}

/** Materialize and return the first active generated assertion for one canonical plan date. */
export async function materializedAssertionForDate(
  database: Database,
  hubId: string,
  planVersionId: string,
  date: string,
): Promise<WorkLocationAssertionRow | null> {
  await refreshWorkScheduleProjectionAssertions(database, hubId, {
    startDate: date,
    endDate: date,
  });
  const rows = await database
    .select()
    .from(workLocationAssertion)
    .where(
      and(
        eq(workLocationAssertion.hubId, hubId),
        eq(workLocationAssertion.originProvider, 'schedule_plan'),
        eq(workLocationAssertion.sourcePlanVersionId, planVersionId),
        isNull(workLocationAssertion.archivedAt),
      ),
    )
    .orderBy(asc(workLocationAssertion.sourcePlanKey));
  return rows.find((row) => row.sourcePlanKey?.startsWith(`${planVersionId}:${date}:`)) ?? null;
}

/** Queue a decision when a provider edit targets a newer Docket-owned dated replacement. */
export async function queueScheduleConflict(
  database: Database,
  input: QueueScheduleConflictInput,
): Promise<string | null> {
  const plan = (
    await database
      .select({ id: workSchedulePlan.id })
      .from(workSchedulePlan)
      .where(
        and(
          eq(workSchedulePlan.hubId, input.hubId),
          lte(workSchedulePlan.effectiveFrom, input.replacement.date),
          or(
            isNull(workSchedulePlan.effectiveUntil),
            gte(workSchedulePlan.effectiveUntil, input.replacement.date),
          ),
        ),
      )
      .orderBy(desc(workSchedulePlan.effectiveFrom))
      .limit(1)
  )[0];
  if (!plan) return null;
  const current = (
    await database
      .select()
      .from(workScheduleException)
      .where(
        and(
          eq(workScheduleException.planVersionId, plan.id),
          eq(workScheduleException.date, input.replacement.date),
        ),
      )
      .limit(1)
  )[0];
  const providerBaseline = input.binding.remoteUpdatedAt;
  const conflicts =
    current?.origin === 'docket' &&
    JSON.stringify(current.segments) !== JSON.stringify(input.replacement.segments) &&
    (providerBaseline === null || current.updatedAt > providerBaseline);
  if (!conflicts) return null;
  const payload = WorkScheduleConflictPayload.parse({
    kind: 'schedule_conflict',
    date: input.replacement.date,
    externalEventId: input.event.externalEventId,
    docketSegments: current.segments,
    providerSegments: input.replacement.segments,
  });
  await database
    .insert(workScheduleChange)
    .values({
      hubId: input.hubId,
      connectionId: input.connectionId,
      provider: 'google',
      kind: 'schedule_conflict',
      state: 'pending',
      dedupeKey: `google:schedule-conflict:${input.event.externalEventId}:${input.replacement.date}`,
      payload,
      providerUpdatedAt: input.event.updatedAt,
    })
    .onConflictDoUpdate({
      target: [workScheduleChange.connectionId, workScheduleChange.dedupeKey],
      set: {
        state: 'pending',
        payload,
        providerUpdatedAt: input.event.updatedAt,
        resolvedAt: null,
        updatedAt: new Date(),
      },
    });
  return plan.id;
}
