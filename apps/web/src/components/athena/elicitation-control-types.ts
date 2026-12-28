/** Helper types for `elicitation-control.tsx`. */
import type { ElicitationControl } from '@docket/athena/elicitation';

/** Organization and task that file answers attach to. */
export interface ElicitationUploadTarget {
  readonly orgId: string;
  readonly taskId: string;
}

/** Narrowing filter for matching an elicitation control by its kind. */
export interface ElicitationKindFilter<K extends ElicitationControl['kind']> {
  kind: K;
}
