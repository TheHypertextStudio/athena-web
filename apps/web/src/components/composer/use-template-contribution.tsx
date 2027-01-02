'use client';
import type { WorkTemplateDraftFields } from './work-template-draft';
import type { ReactNode } from 'react';
import { useTemplateApplication } from './use-template-application';
import { ComposerTemplateSelection } from './composer-template-selection';

/**
 * `useComposerTemplate` — the one template control a create composer shows, in its property strip.
 *
 * @remarks
 * The task, project, initiative, and program composers each need the same picker, derived from the
 * same host facts. This hook owns that derivation so a composer only names its kind, its merge
 * rule, and the facts it has.
 *
 * Loading a saved draft never re-applies a launcher's `defaultTemplateId`: the draft is the whole
 * of what the composer should show, and a template merged on top of it would change a draft the
 * person had already shaped.
 */
import type { TemplateDraft, TemplateTargetType } from '@docket/work/template-contract';

import { type PartialWithUndefined, type TemplateMergeRule } from '@/components/templates/merge';

/** What the hook needs from the composer. */
export interface ComposerTemplateOptions<T extends object> {
  readonly kind: TemplateTargetType;
  readonly selection?: WorkTemplateDraftFields | undefined;
  readonly orgId: string;
  readonly open: boolean;
  /** Whether the destination workspace and its creation data have resolved. */
  readonly destinationReady: boolean;
  /** Whether a shell-global host mounted the composer, which must close before settings open. */
  readonly hosted: boolean;
  /** Whether the launcher's contextual defaults still apply to the selected destination. */
  readonly contextualDefaultsApply: boolean;
  /** A template the launcher asked to apply on open. */
  readonly defaultTemplateId: string | null;
  /** The draft the host asked the composer to reopen, which takes precedence over a template. */
  readonly resumeDraftId: string | null | undefined;
  /** The team scoping team-owned templates, for composers whose record belongs to a team. */
  readonly teamId: string | null;
  readonly creating: boolean;
  /** Whether the record was already created, after which templates no longer apply. */
  readonly committed?: boolean | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly updateDraft: (recipe: (current: T) => Partial<T>) => void;
  /** Turn a template's stored draft into a patch for this composer's draft. */
  readonly patch: (payload: TemplateDraft) => PartialWithUndefined<T>;
  /** Which field appends and which fill only while blank. */
  readonly rule: TemplateMergeRule<T>;
}

/** Build one composer's template picker. */
export function useComposerTemplate<T extends object>({
  kind,
  selection,
  orgId,
  open,
  destinationReady,
  hosted,
  contextualDefaultsApply,
  defaultTemplateId,
  resumeDraftId,
  teamId,
  creating,
  committed = false,
  onOpenChange,
  updateDraft,
  patch,
  rule,
}: ComposerTemplateOptions<T>): ReactNode {
  const resuming = resumeDraftId !== null && resumeDraftId !== undefined;

  const application = useTemplateApplication({
    orgId,
    kind,
    teamId,
    open: open && destinationReady,
    autoApplyId: contextualDefaultsApply && !resuming ? defaultTemplateId : null,
    updateDraft,
    patch,
    rule,
  });
  return (
    <ComposerTemplateSelection
      orgId={orgId}
      kind={kind}
      teamId={teamId}
      selection={selection}
      disabled={creating || committed || !destinationReady}
      application={application}
      onManage={
        hosted
          ? () => {
              onOpenChange(false);
            }
          : undefined
      }
    />
  );
}
