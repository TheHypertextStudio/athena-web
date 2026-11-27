/**
 * `@docket/api` — pure failure copy and classification helpers for Lattice delegations.
 */
import { LatticeUnavailableError } from '@docket/integrations';
import { RelayControllerError } from '@lovelace-ai/lattice-relay-client';

const FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  access_lost: 'Athena stopped because you no longer have access to the assigned work.',
  oauth_invalid: 'Athena stopped because the Lattice connection needs authorization again.',
  scope_missing: 'Athena stopped because the Lattice connection does not grant compute access.',
  result_decryption_failed: 'Athena could not verify the encrypted result returned by Lattice.',
  result_key_invalid: 'Athena could not open the saved key for this Lattice assignment.',
  runtime_key_expired: 'Athena stopped because the Mac Studio work key expired.',
  runtime_not_found: 'Athena could not find the selected Mac Studio in this Lattice account.',
  submission_rejected: 'Athena could not submit this assignment to the selected Mac Studio.',
  relay_unavailable: 'Athena is waiting for the Lovelace Lattice relay to respond.',
  unknown_work: 'Athena stopped because Lattice no longer recognizes this assignment.',
  work_expired: 'Athena did not receive the Lattice result before it expired.',
  execution_failed: 'Athena could not finish the assignment on the selected Mac Studio.',
  result_invalid: 'Athena received a Lattice result that did not contain a usable report.',
  task_comment_failed: 'Athena could not add the Lattice result to the assigned task.',
};

/** Human-readable progress message for a settled Lattice failure code. */
export function failureMessage(code: string): string {
  return FAILURE_MESSAGES[code] ?? 'Athena could not finish the Lattice assignment.';
}

/** Map a Lattice OAuth unavailability error into a delegation failure code. */
export function authorizationFailureCode(cause: unknown): 'oauth_invalid' | 'scope_missing' | null {
  if (!(cause instanceof LatticeUnavailableError)) return null;
  if (cause.reason === 'insufficient_scopes') return 'scope_missing';
  if (cause.reason === 'not_connected' || cause.reason === 'authorization_expired') {
    return 'oauth_invalid';
  }
  return null;
}

/** Map an HTTP error from the Lattice relay into a terminal delegation failure code. */
export function relayTerminalFailureCode(
  cause: unknown,
  phase: 'submit' | 'poll' | 'cancel',
): 'oauth_invalid' | 'scope_missing' | 'submission_rejected' | 'unknown_work' | null {
  if (!(cause instanceof RelayControllerError)) return null;
  if (cause.status === 401) return 'oauth_invalid';
  if (cause.status === 403) return 'scope_missing';
  if (phase !== 'submit' && cause.status === 404) return 'unknown_work';
  if (
    phase === 'submit' &&
    (cause.status === 400 || cause.status === 404 || cause.status === 409)
  ) {
    return 'submission_rejected';
  }
  return null;
}

/** Build matching delegation and session patches for a decided Lattice proposal row. */
export function buildDecidedProposalUpdates(
  approvalStatus: string | null,
  executionFailed: boolean,
  now: Date,
) {
  if (approvalStatus === 'rejected') {
    return {
      delegationUpdate: {
        status: 'canceled' as const,
        replyKeyCiphertext: null,
        returnedActivityId: null,
        nextPollAt: now,
        settledAt: now,
      },
      sessionUpdate: {
        status: 'canceled' as const,
        currentStep: 'The Lattice result was rejected',
        currentStepAt: now,
        endedAt: now,
      },
    };
  }
  if (executionFailed) {
    return {
      delegationUpdate: {
        status: 'failed' as const,
        failureCode: 'task_comment_failed',
        replyKeyCiphertext: null,
        returnedActivityId: null,
        nextPollAt: now,
        settledAt: now,
      },
      sessionUpdate: {
        status: 'failed' as const,
        currentStep: failureMessage('task_comment_failed'),
        currentStepAt: now,
        endedAt: now,
      },
    };
  }
  return {
    delegationUpdate: {
      status: 'completed' as const,
      failureCode: null,
      replyKeyCiphertext: null,
      nextPollAt: now,
      settledAt: now,
    },
    sessionUpdate: {
      status: 'completed' as const,
      currentStep: 'The Lattice result was added to the assigned task',
      currentStepAt: now,
      endedAt: now,
    },
  };
}

/** Build the sessionActivity values row for a proposed Lattice delegation comment. */
export function buildLatticeProposalActivity(input: {
  sessionId: string;
  organizationId: string;
  proposalGroupId: string;
  delegationId: string;
  logicalSubmissionId: string;
  workId: string;
  runtimeId: string;
  runtimeName: string | null;
  entityType: string;
  entityId: string;
  report: string;
}) {
  return {
    sessionId: input.sessionId,
    organizationId: input.organizationId,
    type: 'action' as const,
    approvalStatus: 'proposed' as const,
    proposalGroupId: input.proposalGroupId,
    body: {
      lattice: {
        delegationId: input.delegationId,
        logicalSubmissionId: input.logicalSubmissionId,
        workId: input.workId,
        runtimeId: input.runtimeId,
        runtimeName: input.runtimeName ?? input.runtimeId,
        outcome: 'completed' as const,
      },
      action: {
        kind: 'comment' as const,
        summary: `Post Athena's Lattice result on the assigned ${input.entityType}`,
        toolCall: {
          connection: 'docket',
          tool: 'comment',
          input: {
            orgId: input.organizationId,
            subjectType: input.entityType,
            subjectId: input.entityId,
            body: input.report,
          },
          toolUseId: `lattice:${input.workId}:result`,
        },
        mode: 'proposal' as const,
      },
    },
  };
}
