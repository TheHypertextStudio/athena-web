'use client';

/**
 * Inline repeating-work strip for a Program's Projects or Work tab.
 *
 * @remarks
 * Reuses the canonical `ScheduleEditor`, `ScheduleHistory`, `ScheduleRunDialog`, and
 * `ScheduleCard` primitives so cadence editing, pause/resume, run history, and add-repeat stay
 * directly accessible beside the projects or tasks they generate without requiring a top-level
 * Schedules tab.
 */
import type { WorkTemplateOut } from '@docket/work/work-template-contract';
import type { WorkScheduleCreate, WorkScheduleOut } from '@docket/work/work-schedule-management';
import { ConfirmDestructiveDialog, InlineBanner } from '@docket/ui/components';
import { Plus, RefreshCw } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { type JSX, useMemo, useState } from 'react';

import { workTemplatesDef } from '@/components/templates/work-template-queries';
import { ScheduleCard } from '@/components/work-schedules/schedule-card';
import { ScheduleEditor } from '@/components/work-schedules/schedule-editor';
import { ScheduleHistory } from '@/components/work-schedules/schedule-history';
import { ScheduleRunDialog } from '@/components/work-schedules/schedule-run-dialog';
import {
  useWorkScheduleWrites,
  workSchedulesDef,
} from '@/components/work-schedules/work-schedule-queries';
import { userErrorMessage } from '@/lib/problem';
import { useApiQuery, useInfiniteApiQuery } from '@/lib/query';

/** Props for {@link ProgramInlineRepeats}. */
export interface ProgramInlineRepeatsProps {
  readonly orgId: string;
  readonly programId: string;
  readonly programName: string;
  /** Filter schedules to those whose root generates this kind of work. */
  readonly kind: 'project' | 'task';
  /** Plural lowercase noun used in the section heading (e.g. "projects" or "tasks"). */
  readonly pluralNoun: string;
  readonly canEdit: boolean;
}

function scheduleMatchesKind(schedule: WorkScheduleOut, kind: 'project' | 'task'): boolean {
  const document = schedule.revision.document;
  if (!document) return false;
  if (document.kind === 'schedule') return document.root.kind === kind;
  return document.roots.some((entry) => entry.draft.root.kind === kind);
}

function useInlineRepeatState(orgId: string) {
  const writes = useWorkScheduleWrites(orgId);
  const [editor, setEditor] = useState<WorkScheduleOut | 'new' | null>(null);
  const [history, setHistory] = useState<WorkScheduleOut | null>(null);
  const [ending, setEnding] = useState<WorkScheduleOut | null>(null);
  const [running, setRunning] = useState<WorkScheduleOut | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const handleLifecycle = async (
    schedule: WorkScheduleOut,
    action: 'pause' | 'resume' | 'end',
  ): Promise<void> => {
    if (action === 'end') {
      setEnding(schedule);
      return;
    }
    setFailure(null);
    try {
      await writes.lifecycle.mutateAsync({ id: schedule.id, action });
    } catch (error) {
      setFailure(userErrorMessage(error, 'Could not change this schedule. Try again.'));
    }
  };

  const handleSave = async (input: WorkScheduleCreate): Promise<void> => {
    if (editor && editor !== 'new') {
      const { ownerProgramId: _owner, ...revision } = input;
      await writes.revise.mutateAsync({
        ...revision,
        id: editor.id,
        expectedRevisionId: editor.revision.id,
      });
      return;
    }
    await writes.create.mutateAsync(input);
  };

  return {
    writes,
    editor,
    setEditor,
    history,
    setHistory,
    ending,
    setEnding,
    running,
    setRunning,
    failure,
    setFailure,
    handleLifecycle,
    handleSave,
  };
}

interface InlineRepeatDialogsProps {
  readonly orgId: string;
  readonly programId: string;
  readonly programName: string;
  readonly state: ReturnType<typeof useInlineRepeatState>;
}

function InlineRepeatDialogs({
  orgId,
  programId,
  programName,
  state,
}: InlineRepeatDialogsProps): JSX.Element {
  const { editor, setEditor, history, setHistory, ending, setEnding, running, setRunning } = state;
  const { writes, setFailure, handleSave } = state;
  return (
    <>
      {editor ? (
        <ScheduleEditor
          key={editor === 'new' ? 'new' : editor.id}
          orgId={orgId}
          programId={programId}
          programName={programName}
          schedule={editor === 'new' ? undefined : editor}
          open
          onOpenChange={(open) => {
            if (!open) setEditor(null);
          }}
          onSubmit={handleSave}
        />
      ) : null}
      {history ? (
        <ScheduleHistory
          orgId={orgId}
          schedule={history}
          open
          onOpenChange={(open) => {
            if (!open) setHistory(null);
          }}
        />
      ) : null}
      {running ? (
        <ScheduleRunDialog
          orgId={orgId}
          schedule={running}
          onClose={() => {
            setRunning(null);
          }}
        />
      ) : null}
      <ConfirmDestructiveDialog
        open={ending !== null}
        onOpenChange={(open) => {
          if (!open && !writes.lifecycle.isPending) setEnding(null);
        }}
        title="End this schedule?"
        description={`Future runs of ${ending?.name ?? 'this schedule'} will stop permanently. Existing work and run history are kept. Pause it instead if you may want to resume.`}
        confirmLabel="End schedule"
        pending={writes.lifecycle.isPending}
        onConfirm={() => {
          if (!ending) return;
          setFailure(null);
          void writes.lifecycle
            .mutateAsync({ id: ending.id, action: 'end' })
            .then(() => {
              setEnding(null);
            })
            .catch((error: unknown) => {
              setFailure(userErrorMessage(error, 'Could not end this schedule. Try again.'));
            });
        }}
      />
    </>
  );
}

interface InlineRepeatListProps {
  readonly orgId: string;
  readonly items: readonly WorkScheduleOut[];
  readonly templates: readonly WorkTemplateOut[];
  readonly state: ReturnType<typeof useInlineRepeatState>;
}

function InlineRepeatList({ orgId, items, templates, state }: InlineRepeatListProps): JSX.Element {
  return (
    <div className="grid min-w-0 gap-3">
      {items.map((schedule) => (
        <ScheduleCard
          key={schedule.id}
          orgId={orgId}
          schedule={schedule}
          template={templates.find(
            (item) =>
              item.id ===
              (schedule.revision.document?.kind === 'schedule'
                ? schedule.revision.document.template.workTypeId
                : null),
          )}
          pending={state.writes.lifecycle.isPending}
          onEdit={() => {
            state.setEditor(schedule);
          }}
          onHistory={() => {
            state.setHistory(schedule);
          }}
          onLifecycle={(action) => void state.handleLifecycle(schedule, action)}
          onRun={() => {
            state.setRunning(schedule);
          }}
        />
      ))}
    </div>
  );
}

interface InlineRepeatHeaderProps {
  readonly pluralNoun: string;
  readonly canEdit: boolean;
  readonly onAdd: () => void;
}

function InlineRepeatHeader({ pluralNoun, canEdit, onAdd }: InlineRepeatHeaderProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <RefreshCw aria-hidden="true" className="text-on-surface-variant size-4" />
        <h3 className="text-title-small text-on-surface">Repeating {pluralNoun}</h3>
      </div>
      {canEdit ? (
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={onAdd}>
          <Plus aria-hidden="true" className="size-4" />
          Add repeat
        </Button>
      ) : null}
    </div>
  );
}

/** Displays repeating Projects or Tasks inline inside the corresponding Program tab. */
export function ProgramInlineRepeats({
  orgId,
  programId,
  programName,
  kind,
  pluralNoun,
  canEdit,
}: ProgramInlineRepeatsProps): JSX.Element | null {
  const schedules = useInfiniteApiQuery(workSchedulesDef(orgId, programId));
  const templates = useApiQuery({
    ...workTemplatesDef(orgId, { includeArchived: true }),
    enabled: schedules.data !== undefined,
  });
  const state = useInlineRepeatState(orgId);
  const items = useMemo(
    () =>
      (schedules.data?.pages.flatMap((page) => page.items) ?? []).filter((schedule) =>
        scheduleMatchesKind(schedule, kind),
      ),
    [kind, schedules.data],
  );
  if (schedules.isPending) return null;
  if (items.length === 0 && !canEdit && !schedules.isError) return null;

  return (
    <section aria-label={`Repeating ${pluralNoun}`} className="flex flex-col gap-3 pt-5">
      <InlineRepeatHeader
        pluralNoun={pluralNoun}
        canEdit={canEdit}
        onAdd={() => {
          state.setEditor('new');
        }}
      />
      {schedules.isError ? (
        <InlineBanner tone="critical" title="Could not load repeating work">
          <Button variant="ghost" size="sm" onClick={() => void schedules.refetch()}>
            Try again
          </Button>
        </InlineBanner>
      ) : null}
      {state.failure ? (
        <InlineBanner tone="critical" title="Schedule was not changed">
          {state.failure}
        </InlineBanner>
      ) : null}
      {items.length > 0 ? (
        <InlineRepeatList
          orgId={orgId}
          items={items}
          templates={templates.data?.items ?? []}
          state={state}
        />
      ) : null}
      {schedules.hasNextPage ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={schedules.isFetchingNextPage}
          onClick={() => void schedules.fetchNextPage()}
        >
          {schedules.isFetchingNextPage ? 'Loading…' : 'More schedules'}
        </Button>
      ) : null}
      <InlineRepeatDialogs
        orgId={orgId}
        programId={programId}
        programName={programName}
        state={state}
      />
    </section>
  );
}
