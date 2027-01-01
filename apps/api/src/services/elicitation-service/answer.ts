/**
 * `@docket/api` — answer validation, prose rendering, recording, and cancellation.
 *
 * @remarks
 * Answers are validated against the declared {@link ElicitationSpec} before any database write.
 * Acceptance locks the elicitation row `FOR UPDATE` to prevent concurrent tabs or notification
 * taps from settling the same question twice, then writes both the settled answer and a paired
 * transcript response carrying the parsed payload.
 */
import {
  parseElicitationAnswer,
  type ElicitationField,
  type ElicitationSpec,
} from '@docket/athena/elicitation';
import { agentElicitation, db, sessionActivity, type Database } from '@docket/db';
import { and, eq } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { emitElicitationEvent } from '../../routes/event-emit';
import {
  elicitationPermalink,
  type AnswerElicitationInput,
  type AnswerElicitationResult,
  type ElicitationAnswerSource,
  type ElicitationRow,
} from './types';

type SelectSpec = Extract<ElicitationSpec, { readonly kind: 'select' }>;
type ListSpec = Extract<ElicitationSpec, { readonly kind: 'list' }>;
type VariantSpec = Extract<ElicitationSpec, { readonly kind: 'variant' }>;

/** Inputs needed to persist a validated answer inside a `FOR UPDATE` transaction. */
interface CommitAnswerInput {
  readonly elicitationId: string;
  readonly value: unknown;
  readonly source: ElicitationAnswerSource;
  readonly reason: string | null;
  readonly now: Date;
}

/** Inputs needed to append the transcript response row for a settled answer. */
interface InsertAnswerActivityInput {
  readonly row: ElicitationRow;
  readonly value: unknown;
  readonly source: ElicitationAnswerSource;
  readonly reason: string | null;
}

/** Inputs needed to broadcast an answer or auto-resolution event. */
interface EmitAnswerEventInput {
  readonly settled: ElicitationRow;
  readonly value: unknown;
  readonly source: ElicitationAnswerSource;
  readonly now: Date;
}

/** Render one `select` answer using choice labels when available. */
function describeSelectAnswer(spec: SelectSpec, value: unknown): string {
  const chosen = Array.isArray(value) ? value : [value];
  return chosen
    .map((entry) => {
      const option = spec.options.find((candidate) => candidate.value === entry);
      return option ? option.label : String(entry);
    })
    .join(', ');
}

/** Render one `file` answer using uploaded filenames. */
function describeFileAnswer(value: unknown): string {
  const files = Array.isArray(value) ? value : [value];
  return files
    .map((file) =>
      file && typeof file === 'object' && 'fileName' in file
        ? String((file as { fileName: unknown }).fileName)
        : 'a file',
    )
    .join(', ');
}

/** Render a field list against an object value as `Label: Answer` segments. */
function describeFieldValues(fields: readonly ElicitationField[], value: unknown): string {
  const record = (value ?? {}) as Record<string, unknown>;
  return fields
    .map(
      (field) => `${field.label}: ${describeElicitationAnswer(field.control, record[field.key])}`,
    )
    .join(' · ');
}

/** Render a `list` answer by describing each item in sequence. */
function describeListAnswer(spec: ListSpec, value: unknown): string {
  const items = Array.isArray(value) ? value : [];
  if (items.length === 0) return 'nothing';
  return items.map((item) => describeElicitationAnswer(spec.item, item)).join(', ');
}

/** Render a discriminated `variant` answer using its chosen arm label and filled fields. */
function describeVariantAnswer(spec: VariantSpec, value: unknown): string {
  const record = (value ?? {}) as Record<string, unknown>;
  const tagValue = record[spec.discriminator];
  const tag = typeof tagValue === 'string' ? tagValue : '';
  const variant = spec.variants.find((candidate) => candidate.value === tag);
  if (!variant) return tag;
  const details = describeFieldValues(variant.fields, record);
  return details ? `${variant.label} — ${details}` : variant.label;
}

/**
 * Render one accepted answer as the sentence that goes into the transcript.
 *
 * @remarks
 * The transcript is prose and the answer is typed data, so something has to bridge them. This is
 * Docket's own rendering — it never stringifies a raw payload into the conversation, and the
 * authoritative typed value stays on the elicitation row where the agent reads it.
 *
 * @param spec - The declared shape, used to name choices by their labels.
 * @param value - The parsed answer.
 * @returns One line describing what was answered.
 */
export function describeElicitationAnswer(spec: ElicitationSpec, value: unknown): string {
  switch (spec.kind) {
    case 'confirm':
      return value === true ? spec.confirmLabel : spec.declineLabel;
    case 'select':
      return describeSelectAnswer(spec, value);
    case 'text':
    case 'datetime':
    case 'number':
      return String(value);
    case 'file':
      return describeFileAnswer(value);
    case 'form':
      return describeFieldValues(spec.fields, value);
    case 'list':
      return describeListAnswer(spec, value);
    case 'variant':
      return describeVariantAnswer(spec, value);
  }
}

/**
 * Append the transcript row that answers the waiting tool call.
 *
 * @remarks
 * The `toolUseId` is what makes the answer *typed delivery* rather than a comment: the agent loop
 * pairs this row back to the exact `tool_use` block it is waiting on, and the JSON body it reads is
 * the parsed value — the prose is only what a person sees.
 */
async function insertAnswerActivity(tx: Database, input: InsertAnswerActivityInput): Promise<void> {
  const { row, value, source, reason } = input;
  const prose = describeElicitationAnswer(row.spec, value);
  const text = source === 'athena' ? `${prose}${reason ? ` — ${reason}` : ''}` : prose;
  await tx.insert(sessionActivity).values({
    sessionId: row.sessionId,
    organizationId: null,
    type: 'response',
    body: {
      text,
      author: source === 'user' ? 'user' : 'athena',
      elicitationId: row.id,
      // The typed payload the agent consumes. Serialized alongside the prose rather than instead
      // of it, so the transcript stays readable and the tool result stays exact.
      elicitationAnswer: value,
      ...(row.toolUseId ? { toolUseId: row.toolUseId } : {}),
    },
  });
}

/** Lock the elicitation row, transition it to settled, and record the transcript response. */
async function commitAnswer(input: CommitAnswerInput): Promise<ElicitationRow> {
  return db.transaction(async (tx) => {
    const locked = await tx
      .select()
      .from(agentElicitation)
      .where(eq(agentElicitation.id, input.elicitationId))
      .for('update')
      .limit(1);
    const current = locked[0];
    /* v8 ignore next -- @preserve defensive: the row was read a statement ago */
    if (!current) throw new NotFoundError('Question not found');
    if (current.status !== 'pending')
      throw new ConflictError('This question is already settled.', 'already_answered');

    const [updated] = await tx
      .update(agentElicitation)
      .set({
        status: input.source === 'user' ? 'answered' : 'auto_resolved',
        resolver: input.source,
        answer: input.value,
        settledAt: input.now,
        ...(input.source === 'athena' && input.reason ? { autoResolveReason: input.reason } : {}),
      })
      .where(eq(agentElicitation.id, current.id))
      .returning();
    /* v8 ignore next -- @preserve defensive: update always returns the locked row */
    if (!updated) throw new Error('elicitation update returned no row');

    await insertAnswerActivity(tx, {
      row: updated,
      value: input.value,
      source: input.source,
      reason: input.reason,
    });
    return updated;
  });
}

/** Broadcast the realtime elicitation settlement event when scoped to an organization. */
async function emitAnswerEvent(input: EmitAnswerEventInput): Promise<void> {
  const { settled, value, source, now } = input;
  if (!settled.organizationId) return;
  const rendered = describeElicitationAnswer(settled.spec, value);
  await emitElicitationEvent({
    organizationId: settled.organizationId,
    kind: source === 'user' ? 'elicitation_answered' : 'elicitation_expired',
    sessionId: settled.sessionId,
    elicitationId: settled.id,
    askedUserId: settled.askedUserId,
    occurredAt: now,
    question: settled.question,
    ...(source === 'user' ? { answer: rendered } : { autoResolvedValue: rendered }),
    permalink: elicitationPermalink(settled.id),
  });
}

/**
 * Validate and record one answer, unblocking the waiting agent.
 *
 * @remarks
 * The elicitation row is locked `FOR UPDATE` and re-checked inside the transaction, so two tabs (or
 * a tap on a notification racing a click in the app) cannot both answer the same question. A
 * refusal returns before anything is written: the question stays `pending` with its deadline
 * intact, which is what lets the client re-render the form without losing the person's input.
 *
 * @param input - See {@link AnswerElicitationInput}.
 * @returns The settled question and its parsed value, or the per-field reasons it was refused.
 * @throws {NotFoundError} When the question does not exist or is not addressed to this person.
 * @throws {ConflictError} When the question has already been settled.
 */
export async function answerElicitation(
  input: AnswerElicitationInput,
): Promise<AnswerElicitationResult> {
  const now = input.now ?? new Date();
  const source = input.source ?? 'user';
  const rows = await db
    .select()
    .from(agentElicitation)
    .where(eq(agentElicitation.id, input.elicitationId))
    .limit(1);
  const existing = rows[0];
  if (!existing) throw new NotFoundError('Question not found');
  if (input.userId && existing.askedUserId !== input.userId) {
    throw new NotFoundError('Question not found');
  }
  if (existing.status !== 'pending')
    throw new ConflictError('This question is already settled.', 'already_answered');

  const parsed = parseElicitationAnswer(existing.spec, input.value);
  if (!parsed.ok) return { ok: false, errors: parsed.errors };

  const settled = await commitAnswer({
    elicitationId: existing.id,
    value: parsed.value,
    source,
    reason: input.reason ?? null,
    now,
  });

  await emitAnswerEvent({ settled, value: parsed.value, source, now });
  return { ok: true, elicitation: settled, value: parsed.value };
}

/**
 * Withdraw one question because the work it belonged to stopped.
 *
 * @param elicitationId - The question to withdraw.
 * @param now - The clock; injected so tests can fast-forward.
 * @returns The settled row, or `null` when it was already settled.
 */
export async function cancelElicitation(
  elicitationId: string,
  now: Date = new Date(),
): Promise<ElicitationRow | null> {
  const [row] = await db
    .update(agentElicitation)
    .set({ status: 'canceled', resolver: 'timeout', settledAt: now })
    .where(and(eq(agentElicitation.id, elicitationId), eq(agentElicitation.status, 'pending')))
    .returning();
  return row ?? null;
}
