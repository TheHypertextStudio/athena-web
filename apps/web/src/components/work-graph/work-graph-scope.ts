/** What a work graph is about, as it appears in a link. */
import { InitiativeId, ProgramId, ProjectId } from '@docket/work/ids';
import type { WorkGraphOut, WorkGraphScope } from '@docket/work/work-graph-contract';

/** The search parameter for each kind of scope. `projectId` also serves older links. */
export const SCOPE_PARAMS = {
  initiative: 'initiativeId',
  program: 'programId',
  project: 'projectId',
} as const;

/** Read one search parameter. */
export type ReadParam = (name: string) => string | null;

/** Read the scope from a link. An id that is not valid counts as no scope. */
export function scopeFromParams(read: ReadParam): WorkGraphScope | undefined {
  const project = ProjectId.safeParse(read(SCOPE_PARAMS.project));
  if (project.success) return { kind: 'project', id: project.data };
  const program = ProgramId.safeParse(read(SCOPE_PARAMS.program));
  if (program.success) return { kind: 'program', id: program.data };
  const initiative = InitiativeId.safeParse(read(SCOPE_PARAMS.initiative));
  if (initiative.success) return { kind: 'initiative', id: initiative.data };
  return undefined;
}

/**
 * The search parameters that select a scope.
 *
 * @param scope - The scope as `kind:id`, or an empty string for the whole workspace.
 * @returns every scope parameter, with null for the ones to remove.
 */
export function paramsForScope(scope: string): Readonly<Record<string, string | null>> {
  const [kind, id] = scope.split(':');
  return Object.fromEntries([
    ...Object.entries(SCOPE_PARAMS).map(([name, param]) => [
      param,
      name === kind && id !== undefined ? id : null,
    ]),
    ['rootTaskId', null],
  ]) as Readonly<Record<string, string | null>>;
}

/** The scope as one string, for a picker. */
export function scopeValue(scope: WorkGraphScope | undefined): string {
  return scope === undefined ? '' : `${scope.kind}:${scope.id}`;
}

/** The name of what a scope covers, or null for the whole workspace and for work not found. */
export function scopeName(
  graph: WorkGraphOut | undefined,
  scope: WorkGraphScope | undefined,
): string | null {
  if (graph === undefined || scope === undefined) return null;
  const items = {
    initiative: graph.initiatives,
    program: graph.programs,
    project: graph.projects,
  }[scope.kind];
  return items.find((item) => item.id === scope.id)?.name ?? null;
}
