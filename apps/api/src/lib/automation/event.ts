/**
 * `@docket/api` — the engine-visible projection of one committed event, and the pure
 * projection functions both event write paths use to produce it.
 *
 * @remarks
 * The automation engine never reads the `event` table row or the emit input directly; both
 * write paths (the internal emit Facade and the external webhook drain) are projected into
 * this one shape before rules run. Predicate paths (`when`) resolve into it — e.g.
 * `detail.category`, `kind`, `entityKind` — and the `on` matcher compares its `kind`,
 * `subjectType`, `source`, and `entityKind` fields. This module is deliberately pure (no db,
 * no connectors, no env) so the projection contract is testable in isolation. See
 * `docs/engineering/specs/automations.md`.
 */
import { DOCKET_ENTITY_KIND } from '@docket/connections/event-contract';

import type { EmitEventInput } from '../../routes/event-emit';

/** The engine-visible projection of one committed event. */
export interface AutomationEvent {
  readonly organizationId: string;
  /** The canonical event verb (`created` | `completed` | `status_change` | …). */
  readonly kind: string;
  /** Which tool produced the event (`docket` | `linear` | `github` | `slack` | …). */
  readonly source: string;
  /**
   * The Docket entity type (`task` | `email_suggestion` | `project` | …). Present for
   * internal emits; present on external events only when the entity resolved to a Docket one.
   */
  readonly subjectType?: string;
  /** The Docket entity id, when {@link subjectType} is present. */
  readonly subjectId?: string;
  /** The canonical entity kind (`work_item` | `project` | …), when known. */
  readonly entityKind?: string;
  /** The subject's display title, when known. */
  readonly subjectTitle?: string;
  /**
   * The external identity of the thing the event is about, for events that came from another
   * tool — a GitHub pull request's id, a Linear issue's id.
   *
   * @remarks
   * The *entity's* id, deliberately not the delivery's. A pull request that is opened and later
   * closed arrives as two events carrying two `dedupeKey`s and one `externalId`, which is what
   * lets `task.route` recognize the second event as being about the task the first one created.
   * Absent for internal Docket events, which address their subject by `subjectId` instead.
   */
  readonly externalId?: string;
  /** Canonical open-in-source URL for the subject, when the provider gave one. */
  readonly externalUrl?: string;
  /**
   * The event's typed detail pocket flattened to a record (paths like `detail.category`,
   * `detail.toState`). Always present; empty when the event carried no detail.
   */
  readonly detail: Readonly<Record<string, unknown>>;
  /** The acting Docket actor id, when known. */
  readonly actorId?: string;
  /** The firing time — injectable, never `Date.now()` inside handlers. */
  readonly occurredAt: Date;
}

/** Docket subject types by canonical entity kind (the reverse of {@link DOCKET_ENTITY_KIND}). */
const DOCKET_SUBJECT_TYPE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(DOCKET_ENTITY_KIND).map(([subjectType, entityKind]) => [entityKind, subjectType]),
);

/** Project an internal {@link EmitEventInput} (post-commit) into the engine shape. */
export function projectEmitInput(input: EmitEventInput, occurredAt: Date): AutomationEvent {
  const entityKind = DOCKET_ENTITY_KIND[input.subject.type];
  return {
    organizationId: input.organizationId,
    kind: input.kind,
    source: 'docket',
    subjectType: input.subject.type,
    subjectId: input.subject.id,
    ...(entityKind !== undefined && { entityKind }),
    ...(input.subject.title !== undefined && { subjectTitle: input.subject.title }),
    detail: input.detail ? { ...input.detail } : {},
    ...(input.actorId != null && { actorId: input.actorId }),
    occurredAt,
  };
}

/** The just-committed values of one drained external event, as the drain holds them. */
export interface InboundEventProjectionInput {
  readonly organizationId: string;
  readonly kind: string;
  /** The event's source system (`linear` | `github` | `slack` | …). */
  readonly source: string;
  readonly entityKind: string | null;
  /** The Docket entity the external entity resolved to, when enrichment resolved one. */
  readonly docketEntityId: string | null;
  /** The subject's native id in the source system, when the draft carried a subject. */
  readonly externalId?: string | null;
  /** The subject's canonical source URL (the draft's permalink), when the provider gave one. */
  readonly externalUrl?: string | null;
  readonly title: string;
  readonly detail: unknown;
  readonly occurredAt: Date;
}

/** Supported Slack event types projected into {@link AutomationEvent}. */
export type SlackAutomationEventType =
  'reaction_added' | 'bound_thread_reply' | 'mention' | 'huddle_ended';

/** Shared Slack envelope fields used by all `source: 'slack'` automation projections. */
export interface SlackBaseAutomationEventInput {
  readonly organizationId: string;
  readonly teamId: string;
  readonly channelId: string;
  readonly threadTs?: string | null;
  readonly messageTs: string;
  readonly channelName?: string | null;
  readonly permalink?: string | null;
  readonly slackUserId?: string | null;
  readonly botId?: string | null;
  readonly subtype?: string | null;
  readonly ownBotUserId?: string | null;
  readonly actorId?: string | null;
  readonly occurredAt: Date;
}

/** Input for projecting a Slack `reaction_added` event. */
export interface SlackReactionAddedEventInput extends SlackBaseAutomationEventInput {
  readonly reaction: string;
  readonly itemText?: string | null;
  readonly docketTaskId?: string | null;
}

/** Input for projecting a Slack reply inside an opt-in bound thread. */
export interface SlackBoundThreadReplyEventInput extends SlackBaseAutomationEventInput {
  readonly taskId: string;
  readonly text: string;
  readonly replyBroadcast?: boolean;
}

/** Input for projecting a Slack `app_mention` or user mention event. */
export interface SlackMentionEventInput extends SlackBaseAutomationEventInput {
  readonly text: string;
  readonly docketTaskId?: string | null;
}

/** Input for projecting a Slack huddle-ended summary event. */
export interface SlackHuddleEndedEventInput extends SlackBaseAutomationEventInput {
  readonly huddleId?: string | null;
  readonly summary?: string | null;
  readonly participantIds?: readonly string[];
  readonly durationSeconds?: number | null;
  readonly docketTaskId?: string | null;
}

/** Discriminated union covering all supported `source: 'slack'` projection inputs. */
export type SlackAutomationEventInput =
  | ({ readonly type: 'reaction_added' } & SlackReactionAddedEventInput)
  | ({ readonly type: 'bound_thread_reply' } & SlackBoundThreadReplyEventInput)
  | ({ readonly type: 'mention' } & SlackMentionEventInput)
  | ({ readonly type: 'huddle_ended' } & SlackHuddleEndedEventInput);

/** Build the canonical Slack thread identity (`teamId:channelId:threadTs`). */
export function buildSlackThreadKey(teamId: string, channelId: string, threadTs: string): string {
  return `${teamId}:${channelId}:${threadTs}`;
}

/** Return true when an already-formatted string matches `teamId:channelId:threadTs`. */
export function isSlackThreadKey(value: string): boolean {
  const parts = value.split(':');
  return parts.length === 3 && parts.every((part) => part.trim().length > 0);
}

function readNonEmptyString(record: Readonly<Record<string, unknown>>, key: string): string | null {
  const raw = record[key];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Derive a canonical `teamId:channelId:threadTs` key from a Slack event detail record.
 * Returns `null` when any required segment is missing.
 */
export function extractSlackThreadKeyFromDetail(
  detail: Readonly<Record<string, unknown>>,
): string | null {
  const teamId = readNonEmptyString(detail, 'teamId') ?? readNonEmptyString(detail, 'team_id');
  const channelId =
    readNonEmptyString(detail, 'channelId') ?? readNonEmptyString(detail, 'channel_id');
  const threadTs =
    readNonEmptyString(detail, 'threadTs') ??
    readNonEmptyString(detail, 'thread_ts') ??
    readNonEmptyString(detail, 'messageTs') ??
    readNonEmptyString(detail, 'message_ts') ??
    readNonEmptyString(detail, 'ts');
  if (!teamId || !channelId || !threadTs) return null;
  return buildSlackThreadKey(teamId, channelId, threadTs);
}

function isSlackProjectionBotEcho(input: SlackBaseAutomationEventInput): boolean {
  if (typeof input.botId === 'string' && input.botId.trim().length > 0) return true;
  if (input.subtype === 'bot_message') return true;
  if (
    typeof input.ownBotUserId === 'string' &&
    input.ownBotUserId.trim().length > 0 &&
    input.slackUserId === input.ownBotUserId
  ) {
    return true;
  }
  return false;
}

function effectiveSlackThreadTs(input: SlackBaseAutomationEventInput): string {
  const candidate = input.threadTs?.trim();
  return candidate && candidate.length > 0 ? candidate : input.messageTs;
}

function baseSlackDetail(
  input: SlackBaseAutomationEventInput,
  slackEventType: SlackAutomationEventType,
  threadTs: string,
): Record<string, unknown> {
  return {
    slackEventType,
    teamId: input.teamId,
    channelId: input.channelId,
    threadTs,
    messageTs: input.messageTs,
    ...(input.channelName ? { channelName: input.channelName } : {}),
    ...(input.slackUserId ? { slackUserId: input.slackUserId } : {}),
    ...(input.botId ? { botId: input.botId } : {}),
    ...(input.subtype ? { subtype: input.subtype } : {}),
    ...(input.ownBotUserId ? { ownBotUserId: input.ownBotUserId } : {}),
  };
}

interface SlackEventBuildInput {
  readonly input: SlackBaseAutomationEventInput;
  readonly kind: string;
  readonly entityKind: string;
  readonly subjectTitle: string;
  readonly detail: Record<string, unknown>;
  readonly docketTaskId?: string | null;
}

function buildSlackAutomationEvent(args: SlackEventBuildInput): AutomationEvent {
  const { input, kind, entityKind, subjectTitle, detail, docketTaskId } = args;
  const threadTs = effectiveSlackThreadTs(input);
  const externalId = buildSlackThreadKey(input.teamId, input.channelId, threadTs);
  return {
    organizationId: input.organizationId,
    kind,
    source: 'slack',
    ...(docketTaskId ? { subjectType: 'task', subjectId: docketTaskId } : {}),
    entityKind,
    subjectTitle,
    externalId,
    ...(input.permalink ? { externalUrl: input.permalink } : {}),
    detail,
    ...(input.actorId != null && { actorId: input.actorId }),
    occurredAt: input.occurredAt,
  };
}

function nonEmptyOr(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Project a Slack `reaction_added` event into {@link AutomationEvent}.
 * Returns `null` for bot echoes so automations never loop on Docket's own messages.
 */
export function projectSlackReactionAdded(
  input: SlackReactionAddedEventInput,
): AutomationEvent | null {
  if (isSlackProjectionBotEcho(input)) return null;
  const threadTs = effectiveSlackThreadTs(input);
  const normalizedReaction = input.reaction.trim().replace(/^:+/, '').replace(/:+$/, '');
  const title = nonEmptyOr(input.itemText, `Slack reaction :${normalizedReaction}:`);
  return buildSlackAutomationEvent({
    input,
    kind: 'reaction',
    entityKind: 'message',
    subjectTitle: title,
    detail: {
      ...baseSlackDetail(input, 'reaction_added', threadTs),
      reaction: normalizedReaction,
      ...(input.itemText ? { text: input.itemText } : {}),
    },
    ...(input.docketTaskId ? { docketTaskId: input.docketTaskId } : {}),
  });
}

/**
 * Project a reply inside an opt-in bound Slack thread into {@link AutomationEvent}.
 * Returns `null` for bot echoes.
 */
export function projectSlackBoundThreadReply(
  input: SlackBoundThreadReplyEventInput,
): AutomationEvent | null {
  if (isSlackProjectionBotEcho(input)) return null;
  const threadTs = effectiveSlackThreadTs(input);
  const title = input.text.trim() || 'Bound Slack thread reply';
  return buildSlackAutomationEvent({
    input,
    kind: 'comment',
    entityKind: 'work_item',
    subjectTitle: title,
    detail: {
      ...baseSlackDetail(input, 'bound_thread_reply', threadTs),
      text: input.text,
      replyBroadcast: input.replyBroadcast === true,
    },
    docketTaskId: input.taskId,
  });
}

/**
 * Project a Slack mention event into {@link AutomationEvent}.
 * Returns `null` for bot echoes.
 */
export function projectSlackMention(input: SlackMentionEventInput): AutomationEvent | null {
  if (isSlackProjectionBotEcho(input)) return null;
  const threadTs = effectiveSlackThreadTs(input);
  const title = input.text.trim() || 'Slack mention';
  return buildSlackAutomationEvent({
    input,
    kind: 'mention',
    entityKind: 'message',
    subjectTitle: title,
    detail: {
      ...baseSlackDetail(input, 'mention', threadTs),
      text: input.text,
    },
    ...(input.docketTaskId ? { docketTaskId: input.docketTaskId } : {}),
  });
}

/**
 * Project a Slack huddle-ended event into {@link AutomationEvent}.
 * Returns `null` for bot echoes.
 */
export function projectSlackHuddleEnded(input: SlackHuddleEndedEventInput): AutomationEvent | null {
  if (isSlackProjectionBotEcho(input)) return null;
  const threadTs = effectiveSlackThreadTs(input);
  const title = nonEmptyOr(input.summary, 'Slack huddle ended');
  return buildSlackAutomationEvent({
    input,
    kind: 'message',
    entityKind: 'thread',
    subjectTitle: title,
    detail: {
      ...baseSlackDetail(input, 'huddle_ended', threadTs),
      ...(input.huddleId ? { huddleId: input.huddleId } : {}),
      ...(input.summary ? { summary: input.summary } : {}),
      ...(input.participantIds ? { participantIds: [...input.participantIds] } : {}),
      ...(input.durationSeconds != null ? { durationSeconds: input.durationSeconds } : {}),
    },
    ...(input.docketTaskId ? { docketTaskId: input.docketTaskId } : {}),
  });
}

/** Dispatch any supported `source: 'slack'` event input to its canonical projection. */
export function projectSlackEvent(input: SlackAutomationEventInput): AutomationEvent | null {
  switch (input.type) {
    case 'reaction_added':
      return projectSlackReactionAdded(input);
    case 'bound_thread_reply':
      return projectSlackBoundThreadReply(input);
    case 'mention':
      return projectSlackMention(input);
    case 'huddle_ended':
      return projectSlackHuddleEnded(input);
    /* v8 ignore start -- @preserve exhaustive: every SlackAutomationEventType is handled above */
    default: {
      const exhaustive: never = input;
      return exhaustive;
    }
    /* v8 ignore stop */
  }
}

function resolveInboundExternalId(
  input: InboundEventProjectionInput,
  detail: Readonly<Record<string, unknown>>,
): string | undefined {
  if (input.source === 'slack') {
    const slackThreadKey = extractSlackThreadKeyFromDetail(detail);
    if (slackThreadKey !== null) return slackThreadKey;
  }
  return input.externalId ?? undefined;
}

/**
 * Project one drained external event into the engine shape.
 *
 * @remarks
 * External events carry no Docket subject type; `subjectType`/`subjectId` are present only
 * when the entity resolved to a Docket one AND its canonical kind reverse-maps to a Docket
 * subject type. Rules address unresolved external events via `source`/`entityKind`/`detail.*`.
 * For `source: 'slack'`, the projected `externalId` is normalized to `teamId:channelId:threadTs`
 * whenever the detail carries those fields so repeated thread events share one routing key.
 */
export function projectInboundDraft(input: InboundEventProjectionInput): AutomationEvent {
  const subjectType =
    input.docketEntityId !== null && input.entityKind !== null
      ? DOCKET_SUBJECT_TYPE[input.entityKind]
      : undefined;
  const detail =
    typeof input.detail === 'object' && input.detail !== null
      ? { ...(input.detail as Record<string, unknown>) }
      : {};
  const externalId = resolveInboundExternalId(input, detail);
  return {
    organizationId: input.organizationId,
    kind: input.kind,
    source: input.source,
    ...(subjectType !== undefined &&
      input.docketEntityId !== null && { subjectType, subjectId: input.docketEntityId }),
    ...(input.entityKind !== null && { entityKind: input.entityKind }),
    subjectTitle: input.title,
    ...(externalId !== undefined && { externalId }),
    ...(input.externalUrl != null && { externalUrl: input.externalUrl }),
    detail,
    occurredAt: input.occurredAt,
  };
}
