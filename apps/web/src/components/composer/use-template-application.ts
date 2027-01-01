'use client';
import { useEffect, useRef, useState } from 'react';
import type { TemplateDraft, TemplateTargetType } from '@docket/work/template-contract';
import type { WorkTemplateOut } from '@docket/work/work-template-contract';
import { useApiQuery } from '@/lib/query';
import { workTemplatesDef } from '@/components/templates/work-template-queries';
import { statusSetsDef } from '@/components/statuses/queries';
import {
  templateMerge,
  type PartialWithUndefined,
  type TemplateMergeRule,
} from '@/components/templates/merge';
import { templateStartingStatus } from './template-starting-status';

interface Selection {
  payload: TemplateDraft;
  workTypeId: string | null;
  workTypeVersionId: string | null;
  name: string;
  status?: string | undefined;
}

/** Creation-time selection with explicit ownership of authored fields. */
export interface TemplateApplication {
  readonly pendingName: string | null;
  readonly startingDraft: string | null;
  readonly choose: (template: WorkTemplateOut, status?: string) => void;
  readonly confirm: (fields: boolean) => void;
  readonly cancel: () => void;
}

/** Apply a chosen template to a draft, or the one a command asked to open with. */
export function useTemplateApplication<T extends object>({
  orgId,
  kind,
  teamId,
  open,
  autoApplyId,
  updateDraft,
  patch,
  rule,
}: {
  orgId: string;
  kind: TemplateTargetType;
  teamId: string | null;
  open: boolean;
  /** A template to apply once, as soon as it and the statuses have loaded. */
  autoApplyId: string | null;
  updateDraft: (recipe: (current: T) => Partial<T>) => void;
  patch: (payload: TemplateDraft) => PartialWithUndefined<T>;
  rule: TemplateMergeRule<T>;
}): TemplateApplication {
  const definitions = useApiQuery({
    ...workTemplatesDef(orgId, { targetType: kind, includeDrafts: true }),
    enabled: open,
  });
  const statuses = useApiQuery({
    ...statusSetsDef(orgId, kind === 'task' ? (teamId ?? undefined) : undefined),
    enabled: open,
  });
  const [pending, setPending] = useState<Selection | null>(null);
  const [startingDraft, setStartingDraft] = useState<string | null>(null);
  function apply(chosen: Selection, fields: boolean): void {
    updateDraft((current) => {
      const fieldsPatch: Partial<T> = fields
        ? templateMerge(current, patch(chosen.payload), rule)
        : {};
      return {
        ...fieldsPatch,
        ...(fields && chosen.status
          ? { [kind === 'task' ? 'state' : 'status']: chosen.status }
          : {}),
        workTypeId: chosen.workTypeId,
        workTypeVersionId: chosen.workTypeVersionId,
        blueprint: undefined,
      };
    });
    setStartingDraft(chosen.workTypeId ? null : chosen.name);
    setPending(null);
  }

  // Applied once per open. "New task from Bug report" has to deliver the bug-report outline, and
  // the page it lands on cannot know the payload until this read resolves.
  const autoApplied = useRef(false);
  const ready = definitions.isSuccess && statuses.isSuccess;
  useEffect(() => {
    if (!open || !autoApplyId || autoApplied.current || !ready) return;
    const match = definitions.data.items.find(
      (item) =>
        item.id === autoApplyId &&
        (item.offeredTeamIds.length === 0 || item.offeredTeamIds.some((id) => id === teamId)),
    );
    if (!match) return;
    autoApplied.current = true;
    apply(selectionOf(match, templateStartingStatus(match, statuses.data.items, teamId)), true);
  });

  return {
    pendingName: pending?.name ?? null,
    startingDraft,
    choose: (chosen, status) => {
      setPending(selectionOf(chosen, status));
    },
    confirm: (fields) => {
      if (pending) apply(pending, fields);
    },
    cancel: () => {
      setPending(null);
    },
  };
}

/** An unpublished template fills the fields but gives the new record no template identity. */
function selectionOf(chosen: WorkTemplateOut, status?: string): Selection {
  const published = chosen.latestVersion;
  return {
    payload: chosen.definition.payload,
    workTypeId: published ? chosen.id : null,
    workTypeVersionId: published?.id ?? null,
    name: chosen.definition.name,
    status,
  };
}
