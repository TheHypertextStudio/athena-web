import { isExecutionMessage, type ExecutionMessage } from '@docket/athena/execution-protocol';

/** Status snapshot returned by an existing Workflow instance. */
export interface WorkflowInstanceStatus {
  readonly status: string;
}

/** Minimal Workflow instance surface required to resolve idempotent create conflicts. */
export interface ExistingWorkflowInstance {
  readonly status: () => Promise<WorkflowInstanceStatus>;
  readonly restart: () => Promise<void>;
}

/** Options passed when creating an execution Workflow instance. */
export interface CreateWorkflowOptions {
  readonly id: string;
  readonly params: ExecutionMessage;
}

/** Minimal generated Workflow binding surface used by the Queue consumer. */
export interface ExecutionWorkflowBinding {
  readonly create: (options: CreateWorkflowOptions) => Promise<unknown>;
  readonly get: (id: string) => Promise<ExistingWorkflowInstance>;
}

/** Options passed when retrying a queued execution message. */
export interface QueueRetryOptions {
  readonly delaySeconds?: number;
}

/** Queue message behavior used by the per-message retry-safe consumer. */
export interface ExecutionQueueMessage {
  readonly body: unknown;
  readonly attempts: number;
  readonly ack: () => void;
  readonly retry: (options?: QueueRetryOptions) => void;
}

/** Compute capped exponential retry delay from the delivery attempt number. */
export function queueRetryDelay(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(0, attempts - 1), 86_400);
}

/**
 * Create or resolve one deterministic Workflow for every Queue message.
 *
 * @remarks
 * Every message is handled independently so one failure never retries an already-acknowledged
 * batch peer. A create error is considered an idempotent duplicate only when the existing
 * instance can be read and has a known status; otherwise the message is explicitly retried.
 */
export async function consumeExecutionBatch(
  messages: readonly ExecutionQueueMessage[],
  workflow: ExecutionWorkflowBinding,
): Promise<void> {
  for (const message of messages) {
    if (!isExecutionMessage(message.body)) {
      console.error(JSON.stringify({ event: 'athena_queue_invalid_message' }));
      message.ack();
      continue;
    }
    try {
      await workflow.create({ id: message.body.workflowId, params: message.body });
      message.ack();
    } catch (createError) {
      try {
        const existing = await workflow.get(message.body.workflowId);
        const status = await existing.status();
        if (status.status === 'unknown') throw createError;
        if (status.status === 'errored' || status.status === 'terminated') {
          await existing.restart();
        }
        message.ack();
      } catch {
        message.retry({ delaySeconds: queueRetryDelay(message.attempts) });
      }
    }
  }
}
