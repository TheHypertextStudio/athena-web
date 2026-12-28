/**
 * Pure presentation contracts for the user-owned Athena experience.
 *
 * @remarks
 * These intentionally sit between the personal API and React. The personal API lane can replace
 * the structural transport types without changing the rail, job card, or work-ledger components.
 */
import type { AthenaDeviceFailureOut, SessionActivityOut } from '@docket/athena/agent-contract';
import type { McpAppPresentation } from '@docket/integrations/mcp-apps-contract';

import { describeToolActivity } from './describe-proposal';

/** The Docket-native service name, which never prefixes its own work-log rows. */
const DOCKET_SERVICE_NAME = 'Docket';

/** A Docket object Athena was opened from. */
export interface PersonalAthenaSource {
  readonly type: 'task' | 'project' | 'initiative' | 'program' | 'calendar_item' | 'stream_event';
  readonly id: string;
  readonly label?: string;
}

/** The optional workspace and object focus carried into personal Athena work. */
export interface PersonalAthenaContext {
  readonly workspaceId?: string | undefined;
  readonly workspaceName?: string | undefined;
  readonly source?: PersonalAthenaSource | undefined;
}

/** Stable lifecycle states exposed by the personal Athena API. */
export type PersonalAthenaStatus =
  | 'pending'
  | 'running'
  | 'awaiting_input'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'canceled';

/** The three user-facing queue lanes. */
export type AthenaQueueState = 'needs_you' | 'working' | 'finished';

/** Organization summary attached to a personal Athena session row. */
export interface AthenaWorkspaceRef {
  readonly id: string;
  readonly name: string;
}

/** A compact personal work row returned by `/v1/me/athena`. */
export interface PersonalAthenaSessionSummary {
  readonly id: string;
  readonly objective: string;
  readonly status: PersonalAthenaStatus;
  readonly queueState?: AthenaQueueState;
  readonly workspace?: AthenaWorkspaceRef | null;
  readonly context?: PersonalAthenaContext | null;
  /** The assignment this is the latest run of, which can be set to run again. */
  readonly assignmentId?: string | undefined;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Selectable option presented on an Athena approval or question decision. */
export interface AthenaDecisionOption {
  readonly id: string;
  readonly label: string;
}

/** A choice Athena is waiting for the owner to make. */
export interface PersonalAthenaDecision {
  readonly kind: 'approval' | 'question';
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly private?: boolean;
  readonly options: readonly AthenaDecisionOption[];
}

/** Optional technical details retained for a tool activity row. */
export interface AthenaToolTechnicalMetadata {
  readonly toolName?: string;
  readonly connection?: string;
  /** Owner-safe native content, separate from bounded diagnostic input. */
  readonly commentPreview?: unknown;
  readonly input?: unknown;
  readonly output?: unknown;
  /** The change set the call wrote, which Undo reverses. */
  readonly changeSetId?: string;
}

/** One API activity beat. Reasoning is accepted only so the presenter can explicitly discard it. */
export type PersonalAthenaActivity =
  | {
      readonly id: string;
      readonly type: 'reasoning';
      readonly createdAt: string;
      readonly text: string;
    }
  | {
      readonly id: string;
      readonly type: 'progress' | 'message' | 'question' | 'error';
      readonly createdAt: string;
      readonly text: string;
      readonly author?: 'user' | 'athena';
    }
  | {
      readonly id: string;
      readonly type: 'tool';
      readonly createdAt: string;
      readonly service: string;
      readonly action: string;
      readonly outcome?: string;
      readonly presentation?: McpAppPresentation;
      readonly presentationUnavailable?: boolean;
      /** The call ran and did not do what it was asked (the result's `isError`). */
      readonly failed?: boolean;
      /** A gated change that was approved and landed. */
      readonly applied?: boolean;
      /** The saved approval gate state, when this action went through review. */
      readonly approvalStatus?: NonNullable<SessionActivityOut['approvalStatus']>;
      readonly technical?: AthenaToolTechnicalMetadata;
    };

/** One label/value entry in a completed Athena session receipt. */
export interface AthenaSessionReceiptItem {
  readonly label: string;
  readonly value: string;
}

/** Final outcome summary stored on a completed Athena session. */
export interface AthenaSessionResult {
  readonly title: string;
  readonly summary: string;
  readonly receipt?: readonly AthenaSessionReceiptItem[];
}

/** The selected personal work item returned by `/v1/me/athena/sessions/:id`. */
export interface PersonalAthenaSessionDetail extends PersonalAthenaSessionSummary {
  readonly decision?: PersonalAthenaDecision | null | undefined;
  readonly activities: readonly PersonalAthenaActivity[];
  readonly activityNextCursor?: string | undefined;
  /** Set when the computer the work was sent to is holding it up or stopped it. */
  readonly deviceFailure?: AthenaDeviceFailureOut | undefined;
  readonly result?: AthenaSessionResult | null | undefined;
}

/** A single user-facing work-log row. */
export interface AthenaActivityPresentation {
  readonly id: string;
  readonly kind: Exclude<PersonalAthenaActivity['type'], 'reasoning'>;
  readonly title: string;
  readonly detail?: string;
  readonly createdAt: string;
  readonly presentation?: McpAppPresentation;
  readonly presentationUnavailable?: boolean;
  /** A tool step whose call ran and did not do what it was asked. */
  readonly failed?: boolean;
  /** The saved approval gate state, when this action went through review. */
  readonly approvalStatus?:
    'proposed' | 'approved' | 'rejected' | 'applied' | 'failed' | 'superseded' | 'expired';
  readonly technical?: AthenaToolTechnicalMetadata;
}

/** Map a lifecycle state to its queue lane. */
export function athenaQueueState(status: PersonalAthenaStatus): AthenaQueueState {
  if (status === 'awaiting_input' || status === 'awaiting_approval') return 'needs_you';
  if (status === 'completed' || status === 'failed' || status === 'canceled') return 'finished';
  return 'working';
}

/**
 * The row's detail for a tool activity: the outcome, prefixed with the service name when that
 * service is worth naming.
 *
 * @remarks
 * "Docket · Move to In Progress" tells a person nothing "Move to In Progress" doesn't;
 * "Gmail · Sent 3 emails" does. With no outcome there is nothing to prefix, so the service alone
 * never stands in as a detail.
 */
function toolActivityDetail(
  activity: Extract<PersonalAthenaActivity, { type: 'tool' }>,
): string | undefined {
  if (!activity.outcome) return undefined;
  return activity.service === DOCKET_SERVICE_NAME
    ? activity.outcome
    : `${activity.service} · ${activity.outcome}`;
}

/**
 * The sentence for a tool step that did not happen: "Could not set state to In Progress".
 *
 * @param activity - The failed tool step.
 * @returns the step's own description, framed as the thing that did not happen.
 */
export function failedToolSentence(
  activity: Extract<PersonalAthenaActivity, { type: 'tool' }>,
): string {
  const described = describeToolActivity(activity);
  return `Could not ${described.charAt(0).toLowerCase()}${described.slice(1)}`;
}

/**
 * Convert one API tool activity to plain-language work-log presentation.
 *
 * @remarks
 * A failed call reads as what did not happen and drops its outcome line: that line is the tool's
 * own result text, and a failure's text is never shown verbatim.
 */
function presentAthenaToolActivity(
  activity: Extract<PersonalAthenaActivity, { type: 'tool' }>,
): AthenaActivityPresentation {
  if (activity.failed) {
    return {
      id: activity.id,
      kind: 'tool',
      title: failedToolSentence(activity),
      createdAt: activity.createdAt,
      failed: true,
      ...(activity.approvalStatus ? { approvalStatus: activity.approvalStatus } : {}),
      ...(activity.technical ? { technical: activity.technical } : {}),
    };
  }
  const detail = toolActivityDetail(activity);
  return {
    id: activity.id,
    kind: 'tool',
    title: describeToolActivity(activity),
    ...(detail ? { detail } : {}),
    createdAt: activity.createdAt,
    ...(activity.approvalStatus ? { approvalStatus: activity.approvalStatus } : {}),
    ...(activity.presentation ? { presentation: activity.presentation } : {}),
    ...(activity.presentationUnavailable ? { presentationUnavailable: true } : {}),
    ...(activity.technical ? { technical: activity.technical } : {}),
  };
}

/** Convert one API activity to plain-language work-log presentation, discarding raw reasoning. */
export function presentAthenaActivity(
  activity: PersonalAthenaActivity,
): AthenaActivityPresentation | null {
  if (activity.type === 'reasoning') return null;
  if (activity.type === 'tool') return presentAthenaToolActivity(activity);
  return {
    id: activity.id,
    kind: activity.type,
    title: stepTitle(activity),
    detail: activity.text,
    createdAt: activity.createdAt,
  };
}

/** The step kinds that carry no text of their own: tool calls and hidden reasoning. */
type ToolOrReasoning = 'tool' | 'reasoning';

/** A step that carries its own text rather than a tool call. */
type NarrativeActivity = Exclude<PersonalAthenaActivity, { readonly type: ToolOrReasoning }>;

/** A non-tool step's label, naming what happened rather than who did it. */
function stepTitle(activity: NarrativeActivity): string {
  if (activity.type === 'message' && activity.author === 'user') return 'You asked';
  if (activity.type === 'question') return 'Asked you';
  if (activity.type === 'error') return 'Stopped';
  return 'Progress';
}
