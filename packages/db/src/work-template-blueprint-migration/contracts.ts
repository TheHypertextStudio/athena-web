/** Frozen0154 source rows; this island must not import evolving domain/runtime schemas. */
export type RetainedRow = Readonly<Record<string, string | number | null>>;
/** Frozen retained graph returned by the0154 SQL source projection. */
export interface RetainedGraph {
  readonly definition: RetainedRow;
  readonly revision: RetainedRow;
  readonly steps: readonly RetainedRow[];
  readonly projects: readonly RetainedRow[];
  readonly milestones: readonly RetainedRow[];
  readonly tasks: readonly RetainedRow[];
  readonly taskLabels: readonly RetainedRow[];
  readonly projectLabels: readonly RetainedRow[];
  readonly dependencies: readonly RetainedRow[];
}
/** Frozen optionality flag for a converted blueprint step. */
export interface ConvertedStepOptional {
  readonly enabled: false;
  readonly selectedByDefault: true;
}

/** Frozen pinned template selection for a converted blueprint step. */
export interface ConvertedStepTemplateSelection {
  readonly kind: 'pinned';
  readonly workTypeVersionId: string;
}

/** Frozen template reference for a converted blueprint step. */
export interface ConvertedStepTemplate {
  readonly workTypeId: string;
  readonly selection: ConvertedStepTemplateSelection;
}

/** Frozen reusable step projection shape, independent of later domain defaults. */
export interface ConvertedStep {
  readonly key: string;
  readonly kind: 'project' | 'milestone' | 'task';
  readonly parentStepKey: string | null;
  readonly sort: number;
  readonly optional: ConvertedStepOptional;
  readonly template: null | ConvertedStepTemplate;
  readonly teamRule: 'creation_team';
  readonly actorRule: 'unassigned';
  readonly cycleRule?: 'none';
  readonly fields: Readonly<Record<string, string | number | readonly string[]>>;
  readonly dates: Readonly<Record<string, FrozenDateRule>>;
}
/** Frozen parent anchor for a converted date rule. */
export interface FrozenDateRuleParentAnchor {
  readonly kind: 'parent';
}
/** Frozen calendar day offset for a converted date rule. */
export interface FrozenDateRuleOffset {
  readonly days: number;
  readonly unit: 'calendar';
}
/** Frozen timing format; literal trigger/cross-root timing remains restricted context. */
export type FrozenDateRule =
  | {
      readonly kind: 'anchor';
      readonly anchor: FrozenDateRuleParentAnchor;
      readonly offset: FrozenDateRuleOffset;
    }
  | {
      readonly kind: 'after_completion';
      readonly stepKeys: readonly string[];
      readonly offset: FrozenDateRuleOffset;
    };
/** Frozen Project payload for a converted definition. */
export interface ConvertedProjectPayload {
  readonly targetType: 'project';
  readonly name: string;
}
/** Frozen Task payload for a converted definition. */
export interface ConvertedTaskPayload {
  readonly targetType: 'task';
  readonly title: string;
}
/** Frozen dependency link inside a converted blueprint definition. */
export interface ConvertedBlueprintDependency {
  readonly blockerStepKey: string;
  readonly blockedStepKey: string;
}
/** Frozen blueprint container inside a converted definition. */
export interface ConvertedBlueprint {
  readonly steps: readonly ConvertedStep[];
  readonly dependencies: readonly ConvertedBlueprintDependency[];
}
/** Immutable converted Project definition. */
export interface ConvertedDefinition {
  readonly name: string;
  readonly description: null;
  readonly icon: null;
  readonly defaultStatusKey: null;
  readonly payload: ConvertedProjectPayload | ConvertedTaskPayload;
  readonly blueprint: ConvertedBlueprint;
}
/** Required retained identifier/text with a safe error independent of private source values. */
export function required(row: RetainedRow, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`Malformed retained blueprint field: ${key}`);
  return value;
}
