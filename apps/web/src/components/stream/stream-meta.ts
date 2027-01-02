/**
 * `stream` — pure presentation helpers for the unified event stream.
 *
 * @remarks
 * The stream analogue of `inbox/notification-meta.ts`: it flattens a {@link StreamEventOut} into
 * a thin {@link StreamEventRow} view-model (so the catalog + row read stable fields, decoupled
 * from the wire DTO), and derives the one-line description, the deep link, and the actor kind.
 * Heterogeneous sources render through one homogeneous line: `{actor} {verb} {subject}`, with
 * the provider shown as an attribution badge by the row, not a separate layout.
 */
import type {
  CanonicalEntityKind,
  EventDetail,
  EventKind,
  GitHubPullRequestAction,
  SourceSystemKind,
} from '@docket/connections/event-contract';
import type { StreamEventOut, StreamRelevance, StreamRendering } from '../../lib/contracts/stream';
import type { ActorKind } from '@docket/ui/components';

/**
 * A flattened, presentation-ready projection of one stream event.
 *
 * @remarks
 * Reads the canonical {@link StreamEventOut} shape: `source.system` (with the coarse
 * `origin` derived from it), the canonical `entity` (its `kind` is what makes analogous
 * things across tools share one row), and the typed `detail` pocket.
 */
export interface StreamEventRow {
  readonly id: string;
  readonly organizationId: string;
  readonly system: SourceSystemKind;
  readonly origin: 'docket' | 'external';
  readonly externalUrl: string | null;
  readonly kind: EventKind;
  readonly occurredAt: string;
  readonly title: string;
  readonly summary: string | null;
  readonly permalink: string | null;
  readonly actorSource: SourceSystemKind | null;
  readonly actorExternalId: string | null;
  readonly actorDocketId: string | null;
  readonly actorName: string | null;
  readonly actorAvatarUrl: string | null;
  /** Explicit server-derived relationship; clients must never infer this from a name. */
  readonly actorIsViewer: boolean;
  readonly entityKind: CanonicalEntityKind | null;
  readonly entityTitle: string | null;
  readonly entityExternalId: string | null;
  readonly entityDocketId: string | null;
  readonly entityUrl: string | null;
  readonly relevance: StreamRelevance | null;
  readonly rendering: StreamEventRendering;
  readonly detail: EventDetail | null;
}

/** Icon and category presentation hints attached to a stream event row. */
export type StreamEventRendering = Readonly<StreamRendering>;

/** Flatten a wire {@link StreamEventOut} into a {@link StreamEventRow}. */
export function toRow(event: StreamEventOut): StreamEventRow {
  return {
    id: event.id,
    organizationId: event.organizationId,
    system: event.source.system,
    origin: event.source.system === 'docket' ? 'docket' : 'external',
    externalUrl: event.source.externalUrl,
    kind: event.kind,
    occurredAt: event.occurredAt,
    title: event.title,
    summary: event.summary,
    permalink: event.permalink,
    actorSource: event.actor?.source ?? null,
    actorExternalId: event.actor?.externalId ?? null,
    actorDocketId: event.actor?.docketActorId ?? null,
    actorName: event.actor?.displayName ?? null,
    actorAvatarUrl: event.actor?.avatarUrl ?? null,
    actorIsViewer: event.actorIsViewer,
    entityKind: event.entity?.kind ?? null,
    entityTitle: event.entity?.title ?? null,
    entityExternalId: event.entity?.externalId ?? null,
    entityDocketId: event.entity?.docketEntityId ?? null,
    entityUrl: event.entity?.url ?? null,
    relevance: event.relevance,
    rendering: event.rendering,
    detail: event.detail,
  };
}

/** Actor label for timeline prose, using only the API's explicit viewer relationship. */
export function streamActorLabel(row: StreamEventRow): string {
  if (row.actorIsViewer) return 'You';
  return row.actorName ?? detailActorName(row.detail) ?? 'Someone';
}

/** Subject-free action phrase used beneath an episode's already-visible entity title. */
const KIND_ACTION: Record<EventKind, string> = {
  message: 'sent a message',
  mention: 'mentioned you',
  assignment: 'assigned you',
  task_assignment: 'changed the assignment',
  status_change: 'changed the status',
  comment: 'commented',
  reaction: 'reacted',
  created: 'created this item',
  completed: 'completed the task',
  calendar_invite: 'sent a calendar invitation',
  calendar_update: 'updated the schedule',
  // "had", not "attended": the event records an accepted invitation that has elapsed, which is
  // not the same claim as having been in the room. See `EventKind`'s remarks.
  meeting_attended: 'had this meeting',
  timer_started: 'started tracking time',
  timer_paused: 'paused time tracking',
  timer_resumed: 'resumed time tracking',
  timer_switched: 'switched time tracking',
  timer_stopped: 'stopped tracking time',
  email_received: 'sent an email',
  elicitation_requested: 'asked a question',
  elicitation_answered: 'answered a question',
  elicitation_expired: 'stopped waiting for an answer',
  agent_started: 'started working',
  agent_progress: 'reported progress',
  agent_blocked: 'reported a blocker',
  agent_completed: 'finished working',
  agent_failed: 'could not finish',
  field_change: 'updated details',
};

/** Subject-free phrase for what happened to a pull request. */
function pullRequestActionSentence(
  actor: string,
  number: number,
  action: GitHubPullRequestAction,
): string {
  const ref = `#${String(number)}`;
  switch (action) {
    case 'opened':
      return `${actor} opened pull request ${ref}`;
    case 'pushed':
      return `${actor} pushed commits to ${ref}`;
    case 'ready_for_review':
      return `${actor} marked ${ref} ready for review`;
    case 'converted_to_draft':
      return `${actor} converted ${ref} to draft`;
    case 'review_requested':
      return `${actor} requested review on ${ref}`;
    case 'reopened':
      return `${actor} reopened pull request ${ref}`;
    case 'edited':
      return `${actor} edited pull request ${ref}`;
    case 'merged':
      return `${actor} merged pull request ${ref}`;
    case 'closed':
      return `${actor} closed pull request ${ref}`;
    case 'updated':
      return `${actor} updated pull request ${ref}`;
  }
}

/** A compact event sentence that does not repeat the episode subject. */
export function streamEventSentence(row: StreamEventRow): string {
  const actor = streamActorLabel(row);
  // Events saved before the action was recorded have none, so they keep the wording of their kind.
  if (row.detail?.schema === 'github.pull_request' && row.detail.action) {
    return pullRequestActionSentence(actor, row.detail.number, row.detail.action);
  }
  if (row.actorIsViewer && row.kind === 'assignment') return 'You assigned yourself';
  return `${actor} ${KIND_ACTION[row.kind]}`;
}

/** Verb phrase per kind, written to read after an actor name ("{actor} {verb} {subject}"). */
const KIND_VERB: Record<EventKind, string> = {
  message: 'sent a message in',
  mention: 'mentioned you in',
  assignment: 'assigned you to',
  task_assignment: 'assigned you to',
  status_change: 'changed the status of',
  comment: 'commented on',
  reaction: 'reacted to',
  created: 'created',
  completed: 'completed',
  calendar_invite: 'invited you to',
  calendar_update: 'updated',
  meeting_attended: 'had',
  timer_started: 'started tracking',
  timer_paused: 'paused tracking',
  timer_resumed: 'resumed tracking',
  timer_switched: 'switched tracking to',
  timer_stopped: 'stopped tracking',
  email_received: 'emailed you about',
  elicitation_requested: 'needs your answer on',
  elicitation_answered: 'answered a question on',
  elicitation_expired: 'stopped waiting for an answer on',
  agent_started: 'started working on',
  agent_progress: 'made progress on',
  agent_blocked: 'is blocked on',
  agent_completed: 'finished working on',
  agent_failed: 'could not finish',
  field_change: 'updated',
};

/** Human label per kind (for filter chips / menus). */
export const KIND_LABEL: Record<EventKind, string> = {
  message: 'Message',
  mention: 'Mention',
  assignment: 'Assignment',
  task_assignment: 'Assignment',
  status_change: 'Status change',
  comment: 'Comment',
  reaction: 'Reaction',
  created: 'Created',
  completed: 'Completed',
  calendar_invite: 'Calendar invite',
  calendar_update: 'Calendar update',
  meeting_attended: 'Meeting',
  timer_started: 'Tracking started',
  timer_paused: 'Tracking paused',
  timer_resumed: 'Tracking resumed',
  timer_switched: 'Tracking switched',
  timer_stopped: 'Tracking stopped',
  email_received: 'Email received',
  elicitation_requested: 'Question asked',
  elicitation_answered: 'Question answered',
  elicitation_expired: 'Question expired',
  agent_started: 'Agent started',
  agent_progress: 'Agent progress',
  agent_blocked: 'Agent blocked',
  agent_completed: 'Agent finished',
  agent_failed: 'Agent failed',
  field_change: 'Field change',
};

/**
 * The plain-English one-line description: `{actor} {verb} {subject}`.
 *
 * @remarks
 * Composed uniformly so every source reads the same. Falls back to the stored `title` when
 * there's no subject to name (e.g. a workspace-level update), and to "Someone" with no actor.
 */
export function streamDescription(row: StreamEventRow): string {
  const actor = streamActorLabel(row);
  const verb = KIND_VERB[row.kind];
  const subject = row.entityTitle;
  if (row.actorIsViewer && row.kind === 'assignment' && subject) {
    return `You assigned yourself to ${subject}`;
  }
  return subject ? `${actor} ${verb} ${subject}` : row.title;
}

/** Convert stable enum-like values to sentence case for display. */
export function humanizeStreamValue(value: string | null): string {
  if (value === null || value.trim() === '') return 'None';
  const normalized = value.replaceAll('_', ' ').trim();
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

/** Format a field's display snapshot according to its stable semantic key. */
export function formatStreamFieldValue(field: string, value: string | null): string | null {
  if (value === null || value.trim() === '') return null;
  if ((field === 'dueDate' || field === 'startDate') && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year ?? 0, (month ?? 1) - 1, day ?? 1);
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return field === 'description' || field === 'summary' || field === 'title'
    ? value
    : humanizeStreamValue(value);
}

/** Render milliseconds as a compact application-owned duration. */
function durationLabel(elapsedMs: number): string {
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${String(hours)} hr` : `${String(hours)} hr ${String(remainder)} min`;
}

/** Format a `github.pull_request` detail pocket as a concise repository and status label. */
function pullRequestDetailLabel(
  detail: Extract<EventDetail, { schema: 'github.pull_request' }>,
): string {
  const ref = detail.repository
    ? `${detail.repository}#${String(detail.number)}`
    : `Pull request #${String(detail.number)}`;
  const status = detail.merged
    ? 'Merged'
    : detail.draft
      ? 'Draft'
      : detail.action
        ? humanizeStreamValue(detail.action)
        : null;
  return status ? `${ref} · ${status}` : ref;
}

/**
 * Display-ready typed detail for an inline event line.
 *
 * @remarks
 * Uses application-owned labels and content only. Machine field keys and agent failure codes are
 * never rendered, and unknown provider detail degrades to its safe summary rather than raw errors.
 */
export function streamEventDetailLabel(row: StreamEventRow): string | null {
  const detail = row.detail;
  if (!detail) return row.summary;
  switch (detail.schema) {
    case 'docket.state_change':
      return detail.fromState === null
        ? `Now ${humanizeStreamValue(detail.toState)}`
        : `${humanizeStreamValue(detail.fromState)} → ${humanizeStreamValue(detail.toState)}`;
    case 'docket.field_change':
      return detail.changes
        .map(
          (change) =>
            `${change.label}: ${formatStreamFieldValue(change.field, change.from) ?? 'None'} → ${formatStreamFieldValue(change.field, change.to) ?? 'None'}`,
        )
        .join(' · ');
    case 'docket.timer':
      return `${detail.trackedLabel} · ${durationLabel(detail.elapsedMs)}`;
    case 'docket.agent_milestone':
      return detail.progress === null
        ? detail.milestone
        : `${detail.milestone} · ${String(detail.progress)}%`;
    case 'docket.elicitation':
      return detail.answer ?? detail.autoResolvedValue ?? detail.question;
    case 'docket.inbound_email':
      return detail.snippet ?? detail.subject;
    case 'docket.email_suggestion':
      return detail.snippet || detail.subject;
    case 'google_calendar.meeting': {
      // The scheduled length, never presented as time worked — the Time Ledger owns that claim.
      const people =
        detail.attendeeCount <= 1 ? 'just you' : `${String(detail.attendeeCount)} people`;
      return `${durationLabel(detail.durationMinutes * 60_000)} · ${people}`;
    }
    case 'gmail.message':
      return detail.subject;
    case 'linear.issue':
      return detail.stateName;
    case 'github.pull_request':
      return pullRequestDetailLabel(detail);
    case 'slack.message':
    case 'discord.message':
      return detail.text;
    case 'generic':
      return detail.summary ?? detail.title;
  }
}

/**
 * The human name a typed detail knows, when the event has no resolved Docket actor.
 *
 * @remarks
 * An email that arrives at Athena's own address is written by a stranger who has no Docket
 * identity, so `actor` is legitimately null — but the sender is right there in the typed detail,
 * and "Someone emailed you" when we know exactly who is a worse line than the truth.
 *
 * @param detail - The event's typed detail pocket.
 * @returns the sender's name or address, or `null` when the detail names nobody.
 */
function detailActorName(detail: EventDetail | null): string | null {
  if (detail?.schema !== 'docket.inbound_email') return null;
  return detail.fromName ?? detail.fromAddress;
}

/** Canonical entity kinds the stream can deep-link to internally, mapped to their route segment. */
const SUBJECT_ROUTE: Partial<Record<CanonicalEntityKind, string>> = {
  project: 'projects',
  program: 'programs',
  initiative: 'initiatives',
  cycle: 'cycles',
};

/**
 * The deep link for an event's entity: the external permalink when present, else the internal
 * Docket route for a `docket`-origin entity (keyed on canonical {@link CanonicalEntityKind}),
 * else the entity/source external URL, else `null` (renders inert).
 */
export function streamHref(row: StreamEventRow): string | null {
  if (row.permalink) return row.permalink;
  if (row.origin === 'docket' && row.entityKind && row.entityDocketId) {
    if (row.entityKind === 'work_item') return `/orgs/${row.organizationId}/my-work`;
    const segment = SUBJECT_ROUTE[row.entityKind];
    return segment ? `/orgs/${row.organizationId}/${segment}/${row.entityDocketId}` : null;
  }
  return row.entityUrl ?? row.externalUrl;
}

/**
 * The short "why you're seeing this" label for a personal-feed relevance reason, or `null` when
 * there is none (the org firehose carries no relevance, so no chip renders).
 *
 * @remarks
 * Surfaces the `event_recipient.reason` the router assigned — a mention resolved to this user
 * reads "Mentioned you", so the feed answers "why is this here" at a glance.
 */
export function relevanceLabel(relevance: StreamRelevance | null): string | null {
  switch (relevance) {
    case 'mention':
      return 'Mentioned you';
    case 'assignment':
      return 'Assigned to you';
    case 'owned':
      return 'Your item';
    case 'followed':
      return 'Following';
    case 'participant':
      return "You're involved";
    case 'awaiting_you':
      return 'Waiting on you';
    default:
      return null;
  }
}

/**
 * The actor kind behind one event, for the shared {@link ActorAvatar}'s shape + ring.
 *
 * @remarks
 * This is taxonomy, not inference. The `agent_*` kinds are, by definition, emitted by an agent
 * acting on the user's behalf — nothing is being guessed from a display name, which the wire
 * contract rightly forbids (see {@link StreamEventRow.actorIsViewer}). Everything else is a
 * person until the API says otherwise.
 *
 * **Ceiling:** the wire event carries no explicit actor kind today. When it grows one, read that
 * instead and delete this.
 *
 * @param row - The event.
 * @returns `agent` for agent-emitted events, `human` for the rest.
 */
export function streamActorKind(row: StreamEventRow): ActorKind {
  return row.kind.startsWith('agent_') ? 'agent' : 'human';
}

/**
 * The event's exact local instant, spelled out for the expanded detail panel.
 *
 * @remarks
 * Guarded because `occurredAt` reaches the client as a string: an unparseable value makes
 * `toLocaleString` emit the literal "Invalid Date" into the UI rather than throwing, which is
 * how it ships unnoticed. Returning `null` lets the caller omit the element instead.
 *
 * @param row - The event.
 * @returns The formatted local date and time, or `null` when the timestamp cannot be parsed.
 */
export function streamExactTime(row: StreamEventRow): string | null {
  const parsed = new Date(row.occurredAt);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
