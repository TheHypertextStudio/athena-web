/**
 * Outbound projection drain that delivers queued canonical work-location
 * changes to Google Calendar with bounded retry/backoff and no batch calls.
 *
 * Depends on `types.ts`, `helpers.ts`, and `bindings.ts`. Exported publicly
 * through `../sync-engine.ts` for webhook and sweep orchestration.
 */
import {
  calendarConnection,
  workLocationAssertion,
  workLocationException,
  workLocationExternalBinding,
  workLocationProfile,
  workLocationSyncAccount,
  workLocationWrite,
  workPlace,
  workPlaceProviderMapping,
  type Database,
} from '@docket/db';
import type { WorkLocationSchedule } from '@docket/planning/work-location-contract';
import { and, asc, eq, isNull, lte, ne, or } from 'drizzle-orm';

import {
  mapGoogleWorkingLocationAssertion,
  normalizeGoogleWorkingLocationEvent,
  type GoogleImportedPlace,
  type GoogleWorkingLocationEvent,
} from '../google';
import { listWorkLocationAssertions, resolveWorkLocationHubId } from '../repository';
import { saveBinding } from './bindings';
import { canonicalHash, googleEventId, scheduleForOccurrence } from './helpers';
import type {
  DrainWorkLocationWritesInput,
  GoogleWorkLocationTransport,
  ProviderAssertionSnapshot,
  WorkLocationAssertionRow,
  WorkLocationDrainTally,
} from './types';

type WorkLocationWriteRow = typeof workLocationWrite.$inferSelect;
type CalendarConnectionRow = typeof calendarConnection.$inferSelect;

interface QueuedWriteRow {
  readonly write: WorkLocationWriteRow;
  readonly connection: CalendarConnectionRow;
}

interface ProviderAssertionInput {
  readonly assertion: WorkLocationAssertionRow;
  readonly exceptionDate: string | null;
  readonly connectionId: string;
}

interface ResolvedPlaceAndSchedule {
  readonly placeId: string;
  readonly schedule: WorkLocationSchedule;
}

interface OutboundTarget {
  readonly assertion: WorkLocationAssertionRow;
  readonly existingBinding: typeof workLocationExternalBinding.$inferSelect | undefined;
  readonly externalEventId: string;
  readonly externalEtag: string | null;
}

interface ProcessWriteContext {
  readonly hubId: string;
  readonly transport: GoogleWorkLocationTransport;
  readonly now: Date;
}

/** Resolve the effective place and schedule when an outbox write targets an exception date. */
async function resolveWritePlaceAndSchedule(
  database: Database,
  assertion: WorkLocationAssertionRow,
  exceptionDate: string | null,
): Promise<ResolvedPlaceAndSchedule | null> {
  if (!exceptionDate) {
    return { placeId: assertion.placeId, schedule: assertion.schedule };
  }
  const exception = (
    await database
      .select()
      .from(workLocationException)
      .where(
        and(
          eq(workLocationException.assertionId, assertion.id),
          eq(workLocationException.date, exceptionDate),
        ),
      )
      .limit(1)
  )[0];
  if (exception?.action === 'cancel') return null;
  if (exception?.action === 'replace') {
    if (!exception.replacementPlaceId || !exception.replacementSchedule) return null;
    return { placeId: exception.replacementPlaceId, schedule: exception.replacementSchedule };
  }
  const occurrenceSchedule = scheduleForOccurrence(assertion.schedule, exceptionDate);
  if (!occurrenceSchedule) return null;
  return { placeId: assertion.placeId, schedule: occurrenceSchedule };
}

type ProviderMappingRow = typeof workPlaceProviderMapping.$inferSelect;
type ProviderClassification = 'homeOffice' | 'officeLocation' | 'customLocation' | null;

/** Normalize a persisted provider mapping classification to Google's three valid values. */
function providerClassificationFromMapping(
  mapping: ProviderMappingRow | undefined,
): ProviderClassification {
  if (!mapping) return null;
  const value = mapping.classification;
  if (value === 'homeOffice' || value === 'officeLocation' || value === 'customLocation') {
    return value;
  }
  return null;
}

/** Build the provider assertion snapshot used by one outbox delivery. */
async function providerAssertionForWrite(
  database: Database,
  input: ProviderAssertionInput,
): Promise<ProviderAssertionSnapshot | null> {
  const effective = await resolveWritePlaceAndSchedule(
    database,
    input.assertion,
    input.exceptionDate,
  );
  if (!effective) return null;
  const [placeRow, profileRows, mappingRows] = await Promise.all([
    database.select().from(workPlace).where(eq(workPlace.id, effective.placeId)).limit(1),
    database
      .select()
      .from(workLocationProfile)
      .where(eq(workLocationProfile.hubId, input.assertion.hubId))
      .limit(1),
    database
      .select()
      .from(workPlaceProviderMapping)
      .where(
        and(
          eq(workPlaceProviderMapping.placeId, effective.placeId),
          eq(workPlaceProviderMapping.connectionId, input.connectionId),
        ),
      )
      .limit(1),
  ]);
  const placeRowValue = placeRow[0];
  if (!placeRowValue) return null;
  const mapping = mappingRows[0];
  const classification = providerClassificationFromMapping(mapping);
  const homeDesignated = profileRows[0]?.homePlaceId === effective.placeId;
  const providerPlaceId = mapping ? mapping.providerPlaceId : null;
  const metadata = mapping ? mapping.metadata : {};
  const place: GoogleImportedPlace = {
    suggestedName: placeRowValue.name,
    classification: classification ?? (homeDesignated ? 'homeOffice' : 'customLocation'),
    providerPlaceId,
    metadata,
  };
  const publicAssertion = (
    await listWorkLocationAssertions(database, input.assertion.hubId)
  ).items.find((candidate) => candidate.id === input.assertion.id);
  if (!publicAssertion) return null;
  return {
    assertion: publicAssertion,
    providerAssertion: {
      assertionId: input.assertion.id,
      revision: input.assertion.revision,
      placeId: effective.placeId,
      placeName: placeRowValue.name,
      homeDesignated,
      classification,
      providerPlaceId,
      providerPlaceMetadata: metadata,
      schedule: effective.schedule,
    },
    place,
  };
}

/** Look up a recurring provider instance when writing an unbound occurrence exception. */
async function findUnboundProviderInstance(
  database: Database,
  row: QueuedWriteRow,
  assertion: WorkLocationAssertionRow,
  transport: GoogleWorkLocationTransport,
): Promise<GoogleWorkingLocationEvent> {
  const { write, connection } = row;
  if (write.exceptionDate === null) throw new Error('provider_instance_missing');
  const masterBinding = (
    await database
      .select()
      .from(workLocationExternalBinding)
      .where(
        and(
          eq(workLocationExternalBinding.assertionId, assertion.id),
          eq(workLocationExternalBinding.connectionId, write.connectionId),
          isNull(workLocationExternalBinding.exceptionDate),
        ),
      )
      .limit(1)
  )[0];
  if (!masterBinding) throw new Error('provider_parent_missing');
  const instance = await transport.findInstance({
    connectionId: write.connectionId,
    userId: connection.userId,
    externalAccountId: connection.externalAccountId,
    masterExternalEventId: masterBinding.externalEventId,
    occurrenceDate: write.exceptionDate,
    timezone: assertion.schedule.timezone,
  });
  if (!instance?.id) throw new Error('provider_instance_missing');
  return instance;
}

/** Resolve the canonical assertion and remote event identity targeted by a queued write. */
async function resolveOutboundTarget(
  database: Database,
  row: QueuedWriteRow,
  context: ProcessWriteContext,
): Promise<OutboundTarget> {
  const { write } = row;
  const assertion = (
    await database
      .select()
      .from(workLocationAssertion)
      .where(eq(workLocationAssertion.id, write.assertionId))
      .limit(1)
  )[0];
  if (assertion?.hubId !== context.hubId) throw new Error('canonical_assertion_missing');
  const existingBinding = (
    await database
      .select()
      .from(workLocationExternalBinding)
      .where(
        and(
          eq(workLocationExternalBinding.assertionId, assertion.id),
          eq(workLocationExternalBinding.connectionId, write.connectionId),
          write.exceptionDate === null
            ? isNull(workLocationExternalBinding.exceptionDate)
            : eq(workLocationExternalBinding.exceptionDate, write.exceptionDate),
        ),
      )
      .limit(1)
  )[0];
  if (existingBinding) {
    return {
      assertion,
      existingBinding,
      externalEventId: existingBinding.externalEventId,
      externalEtag: existingBinding.externalEtag,
    };
  }
  const instance =
    write.exceptionDate !== null
      ? await findUnboundProviderInstance(database, row, assertion, context.transport)
      : null;
  return {
    assertion,
    existingBinding: undefined,
    externalEventId: instance?.id ?? googleEventId(assertion.id, write.exceptionDate),
    externalEtag: instance?.etag ?? null,
  };
}

/** Execute one delete or upsert call against Google and persist its updated binding. */
async function deliverWriteToProvider(
  database: Database,
  row: QueuedWriteRow,
  target: OutboundTarget,
  context: ProcessWriteContext,
): Promise<void> {
  const { write, connection } = row;
  if (write.operation === 'delete') {
    if (target.existingBinding) {
      await context.transport.delete({
        connectionId: write.connectionId,
        userId: connection.userId,
        externalAccountId: connection.externalAccountId,
        externalEventId: target.externalEventId,
        externalEtag: target.externalEtag,
      });
    }
    return;
  }
  const resolved = await providerAssertionForWrite(database, {
    assertion: target.assertion,
    exceptionDate: write.exceptionDate,
    connectionId: write.connectionId,
  });
  if (!resolved) {
    if (write.exceptionDate !== null) {
      await context.transport.delete({
        connectionId: write.connectionId,
        userId: connection.userId,
        externalAccountId: connection.externalAccountId,
        externalEventId: target.externalEventId,
        externalEtag: target.externalEtag,
      });
    }
    return;
  }
  const projection = mapGoogleWorkingLocationAssertion(resolved.providerAssertion);
  const remote = await context.transport.upsert({
    connectionId: write.connectionId,
    userId: connection.userId,
    externalAccountId: connection.externalAccountId,
    externalEventId: target.externalEventId,
    externalEtag: target.externalEtag,
    body: {
      id: target.externalEventId,
      ...(write.exceptionDate === null ? {} : { status: 'confirmed' }),
      ...projection.body,
    },
  });
  const normalized = normalizeGoogleWorkingLocationEvent(remote);
  if (normalized.kind !== 'assertion' && normalized.kind !== 'exception') {
    throw new Error('provider_payload_invalid');
  }
  await saveBinding(database, {
    hubId: context.hubId,
    assertionId: target.assertion.id,
    exceptionDate: write.exceptionDate,
    connectionId: write.connectionId,
    event: normalized,
    payloadHash: canonicalHash({
      schedule: resolved.providerAssertion.schedule,
      place: resolved.place,
    }),
    lastProjectedRevision: write.canonicalRevision,
  });
}

/** Mark an outbox write applied and clear transient retrying state on the sync account. */
async function markWriteApplied(
  database: Database,
  write: WorkLocationWriteRow,
  now: Date,
): Promise<void> {
  await database
    .update(workLocationWrite)
    .set({
      status: 'applied',
      attempts: write.attempts + 1,
      lastErrorCode: null,
      updatedAt: now,
    })
    .where(eq(workLocationWrite.id, write.id));
  await database
    .update(workLocationSyncAccount)
    .set({ lastSucceededAt: now, lastErrorCode: null, updatedAt: now })
    .where(eq(workLocationSyncAccount.connectionId, write.connectionId));
  await database
    .update(workLocationSyncAccount)
    .set({ state: 'healthy', reason: null, updatedAt: now })
    .where(
      and(
        eq(workLocationSyncAccount.connectionId, write.connectionId),
        eq(workLocationSyncAccount.state, 'retrying'),
      ),
    );
}

/** Record bounded retry backoff or permanent failure on an outbox write and its sync account. */
async function markWriteFailed(
  database: Database,
  write: WorkLocationWriteRow,
  now: Date,
): Promise<'failed' | 'retried'> {
  const attempts = write.attempts + 1;
  const permanent = attempts >= 8;
  await database
    .update(workLocationWrite)
    .set({
      status: 'failed',
      attempts,
      nextAttemptAt: permanent
        ? null
        : new Date(now.getTime() + Math.min(60, 2 ** attempts) * 60_000),
      lastErrorCode: permanent ? 'delivery_failed' : 'provider_unavailable',
      updatedAt: now,
    })
    .where(eq(workLocationWrite.id, write.id));
  await database
    .update(workLocationSyncAccount)
    .set({
      state: permanent ? 'action_required' : 'retrying',
      reason: 'provider_unavailable',
      lastErrorCode: permanent ? 'delivery_failed' : 'provider_unavailable',
      updatedAt: now,
    })
    .where(eq(workLocationSyncAccount.connectionId, write.connectionId));
  return permanent ? 'failed' : 'retried';
}

/** Process one outbox write from `processing` through delivery and status bookkeeping. */
async function processQueuedWrite(
  database: Database,
  row: QueuedWriteRow,
  context: ProcessWriteContext,
): Promise<'applied' | 'retried' | 'failed'> {
  await database
    .update(workLocationWrite)
    .set({ status: 'processing', updatedAt: context.now })
    .where(eq(workLocationWrite.id, row.write.id));
  try {
    const target = await resolveOutboundTarget(database, row, context);
    await deliverWriteToProvider(database, row, target, context);
    await markWriteApplied(database, row.write, context.now);
    return 'applied';
  } catch {
    return markWriteFailed(database, row.write, context.now);
  }
}

/** Drain due canonical projection writes with bounded retry/backoff and no batch calls. */
export async function drainWorkLocationWrites(
  database: Database,
  input: DrainWorkLocationWritesInput,
): Promise<WorkLocationDrainTally> {
  const hubId = await resolveWorkLocationHubId(input.userId, database);
  const now = input.now ?? new Date();
  const writes = await database
    .select({ write: workLocationWrite, connection: calendarConnection })
    .from(workLocationWrite)
    .innerJoin(calendarConnection, eq(calendarConnection.id, workLocationWrite.connectionId))
    .where(
      and(
        eq(workLocationWrite.hubId, hubId),
        eq(calendarConnection.userId, input.userId),
        ne(calendarConnection.status, 'disconnected'),
        or(
          eq(workLocationWrite.status, 'pending'),
          and(eq(workLocationWrite.status, 'failed'), lte(workLocationWrite.nextAttemptAt, now)),
        ),
      ),
    )
    .orderBy(asc(workLocationWrite.createdAt));
  const tally = { applied: 0, retried: 0, failed: 0 };
  const context: ProcessWriteContext = { hubId, transport: input.transport, now };
  for (const row of writes) {
    const outcome = await processQueuedWrite(database, row, context);
    tally[outcome] += 1;
  }
  return tally;
}
