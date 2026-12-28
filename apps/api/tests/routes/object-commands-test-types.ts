/** Helper types for `object-commands.test.ts`. */

/** Supported directional reference target kinds in command tests. */
export type DirectionalReferenceKind = 'task' | 'project' | 'program' | 'team';

/** Before or after endpoint of a directional reference scenario. */
export interface DirectionalReferenceEndpoint {
  readonly kind: DirectionalReferenceKind;
  readonly id: string;
}

/** Test scenario describing one directional reference update command. */
export interface DirectionalReferenceScenario {
  readonly key: string;
  readonly objectKind: 'task' | 'project';
  readonly objectId: string;
  readonly before: DirectionalReferenceEndpoint;
  readonly after: DirectionalReferenceEndpoint;
  readonly receipt: Record<string, unknown>;
}
