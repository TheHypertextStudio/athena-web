'use client';

/** Saved weekly objectives inside the planning route. */
import type {
  WeeklyFocusDraft,
  WeeklyFocusOut,
  WeeklyObjective,
  WeeklyObjectiveCheckIn,
} from '@docket/planning/weekly-focus-contract';
import {
  Button,
  Field,
  Input,
  Select,
  Skeleton,
  Stack,
  Surface,
  Text,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import {
  useAcceptWeeklyFocus,
  useCheckInWeeklyObjective,
  useSaveWeeklyFocus,
  useWeeklyFocus,
} from './use-schedule-plan';

type Status = WeeklyObjectiveCheckIn['status'];

/** Render a person's current week from persisted focus data. */
export function WeeklyFocusPanel({
  weekStartDate,
}: {
  readonly weekStartDate: string;
}): JSX.Element {
  const focus = useWeeklyFocus(weekStartDate);
  // placeholder: the week's saved focus draft, accepted focus, and objective check-ins
  if (focus.isPending) return <Skeleton className="h-40 w-full" />;
  if (focus.isError) return <QueryLoadFailure title="Weekly focus" query={focus} size="panel" />;
  return <FocusContent weekStartDate={weekStartDate} data={focus.data} />;
}

function FocusContent({
  weekStartDate,
  data,
}: {
  readonly weekStartDate: string;
  readonly data: WeeklyFocusOut;
}): JSX.Element {
  const save = useSaveWeeklyFocus();
  const accept = useAcceptWeeklyFocus();
  const checkIn = useCheckInWeeklyObjective();
  const [editing, setEditing] = useState(false);
  const accepted = data.accepted.at(-1);
  const shown = data.draft ?? accepted?.focus ?? null;

  return (
    <Surface tone="card" pad="comfortable" shape="large">
      <Stack gap={3} className="sm:gap-6">
        <FocusHeading
          data={data}
          editing={editing}
          hasFocus={shown !== null}
          onEdit={() => {
            setEditing(true);
          }}
        />
        {editing ? (
          <FocusEditor
            initial={shown}
            workspaces={data.workspaces}
            saving={save.isPending}
            onCancel={() => {
              setEditing(false);
            }}
            onSave={(draft) => {
              save.mutate(
                { weekStartDate, expectedRevision: data.revision, draft },
                {
                  onSuccess: () => {
                    setEditing(false);
                  },
                },
              );
            }}
          />
        ) : shown ? (
          <FocusReadout
            data={data}
            shown={shown}
            accepting={accept.isPending}
            checkingIn={checkIn.isPending}
            onAccept={() => {
              accept.mutate({ weekStartDate, expectedRevision: data.revision });
            }}
            onCheckIn={(objectiveId, status) => {
              checkIn.mutate({
                weekStartDate,
                expectedRevision: data.revision,
                objectiveId,
                status,
              });
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() => {
                setEditing(true);
              }}
            >
              Choose weekly outcomes
            </Button>
            <Text token="body-medium" tone="muted">
              Start with one. Add up to four.
            </Text>
          </div>
        )}
      </Stack>
    </Surface>
  );
}

function FocusHeading(props: {
  readonly data: WeeklyFocusOut;
  readonly editing: boolean;
  readonly hasFocus: boolean;
  readonly onEdit: () => void;
}): JSX.Element {
  const { data } = props;
  const accepted = data.accepted.at(-1);
  const detail = data.draft
    ? 'Review these outcomes, then commit to them.'
    : accepted
      ? `${String(accepted.focus.objectives.length)} ${accepted.focus.objectives.length === 1 ? 'outcome' : 'outcomes'} you chose`
      : 'Choose what would make this week count.';
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <Stack gap={1}>
        <Text as="h2" token="title-large" className="sm:text-headline-small">
          Weekly focus
        </Text>
        <Text token="body-medium" tone="muted">
          {detail}
        </Text>
      </Stack>
      {!props.editing && props.hasFocus ? (
        <Button variant="secondary" onClick={props.onEdit}>
          {data.draft ? 'Edit outcomes' : 'Adjust focus'}
        </Button>
      ) : null}
    </div>
  );
}

function FocusReadout(props: {
  readonly data: WeeklyFocusOut;
  readonly shown: WeeklyFocusDraft;
  readonly accepting: boolean;
  readonly checkingIn: boolean;
  readonly onAccept: () => void;
  readonly onCheckIn: (objectiveId: string, status: Status) => void;
}): JSX.Element {
  const committed = props.data.draft === null && props.data.accepted.length > 0;
  return (
    <Stack gap={4}>
      <div className="grid gap-3 lg:grid-cols-2">
        {props.shown.objectives.map((objective, index) => (
          <ObjectiveCard
            key={objective.id}
            objective={objective}
            number={index + 1}
            workspace={
              props.data.workspaces.find((item) => item.id === objective.organizationId)?.name ??
              'Workspace unavailable'
            }
            checkIn={props.data.checkIns.find((item) => item.objectiveId === objective.id)}
            committed={committed}
            busy={props.checkingIn}
            onCheckIn={(status) => {
              props.onCheckIn(objective.id, status);
            }}
          />
        ))}
      </div>
      {props.data.draft ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={props.accepting} onClick={props.onAccept}>
            {props.accepting
              ? 'Committing…'
              : props.data.accepted.length > 0
                ? 'Commit changes'
                : 'Commit to this week'}
          </Button>
          <Text token="body-medium" tone="muted">
            You can adjust your focus later.
          </Text>
        </div>
      ) : null}
    </Stack>
  );
}

function ObjectiveCard(props: {
  readonly objective: WeeklyObjective;
  readonly number: number;
  readonly workspace: string;
  readonly checkIn?: WeeklyObjectiveCheckIn | undefined;
  readonly committed: boolean;
  readonly busy: boolean;
  readonly onCheckIn: (status: Status) => void;
}): JSX.Element {
  return (
    <Surface tone="card" shape="large" pad="none">
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="bg-primary-container text-on-primary-container text-label-large flex size-10 shrink-0 items-center justify-center rounded-full"
        >
          {String(props.number).padStart(2, '0')}
        </span>
        <Stack gap={1} className="min-w-0 flex-1">
          <Text token="label-large" tone="muted">
            {props.workspace}
          </Text>
          <Text as="h3" token="title-medium">
            {props.objective.title}
          </Text>
          <Text token="body-medium" tone="muted">
            Done when: {props.objective.doneWhen}
          </Text>
        </Stack>
      </div>
      {props.committed ? (
        <div
          className="mt-4 flex flex-wrap gap-2"
          aria-label={`Progress for ${props.objective.title}`}
        >
          {(['on_track', 'at_risk', 'done'] as const).map((status) => (
            <Button
              key={status}
              variant={props.checkIn?.status === status ? 'secondary' : 'ghost'}
              controlSize="sm"
              aria-pressed={props.checkIn?.status === status}
              disabled={props.busy}
              onClick={() => {
                props.onCheckIn(status);
              }}
            >
              {status === 'on_track' ? 'On track' : status === 'at_risk' ? 'At risk' : 'Done'}
            </Button>
          ))}
        </div>
      ) : null}
    </Surface>
  );
}

function emptyObjective(workspaces: WeeklyFocusOut['workspaces']): WeeklyObjective {
  return {
    id: crypto.randomUUID(),
    organizationId: workspaces[0]?.id ?? '',
    title: '',
    doneWhen: '',
  };
}

function FocusEditor(props: {
  readonly initial: WeeklyFocusDraft | null;
  readonly workspaces: WeeklyFocusOut['workspaces'];
  readonly saving: boolean;
  readonly onCancel: () => void;
  readonly onSave: (draft: WeeklyFocusDraft) => void;
}): JSX.Element {
  const [objectives, setObjectives] = useState<WeeklyObjective[]>(
    props.initial?.objectives ?? [emptyObjective(props.workspaces)],
  );
  const valid =
    objectives.length > 0 &&
    objectives.every((item) => item.organizationId && item.title.trim() && item.doneWhen.trim());
  function change(index: number, patch: Partial<WeeklyObjective>): void {
    setObjectives((current) =>
      current.map((item, at) => (at === index ? { ...item, ...patch } : item)),
    );
  }
  return (
    <Stack gap={4}>
      <div className="grid gap-3 lg:grid-cols-2">
        {objectives.map((objective, index) => (
          <ObjectiveFields
            key={objective.id}
            objective={objective}
            number={index + 1}
            removable={objectives.length > 1}
            workspaces={props.workspaces}
            onChange={(patch) => {
              change(index, patch);
            }}
            onRemove={() => {
              setObjectives((current) => current.filter((item) => item.id !== objective.id));
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {objectives.length < 4 ? (
          <Button
            variant="secondary"
            onClick={() => {
              setObjectives((current) => [...current, emptyObjective(props.workspaces)]);
            }}
          >
            Add outcome
          </Button>
        ) : null}
        <Button
          disabled={!valid || props.saving}
          onClick={() => {
            props.onSave({
              objectives: objectives.map((item) => ({
                ...item,
                title: item.title.trim(),
                doneWhen: item.doneWhen.trim(),
              })),
            });
          }}
        >
          {props.saving ? 'Saving…' : 'Review outcomes'}
        </Button>
        <Button variant="ghost" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </Stack>
  );
}

function ObjectiveFields(props: {
  readonly objective: WeeklyObjective;
  readonly number: number;
  readonly removable: boolean;
  readonly workspaces: WeeklyFocusOut['workspaces'];
  readonly onChange: (patch: Partial<WeeklyObjective>) => void;
  readonly onRemove: () => void;
}): JSX.Element {
  return (
    <Surface tone="card" shape="large" pad="roomy">
      <Stack gap={3}>
        <div className="flex items-center justify-between gap-2">
          <Text token="title-small">Outcome {String(props.number)}</Text>
          {props.removable ? (
            <Button variant="ghost" controlSize="sm" onClick={props.onRemove}>
              Remove
            </Button>
          ) : null}
        </div>
        <Field label="Workspace">
          <Select
            value={props.objective.organizationId}
            onChange={(event) => {
              props.onChange({ organizationId: event.target.value });
            }}
          >
            {props.workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What matters">
          <Input
            value={props.objective.title}
            maxLength={120}
            placeholder="Finish the launch plan"
            onChange={(event) => {
              props.onChange({ title: event.target.value });
            }}
          />
        </Field>
        <Field label="Done when">
          <Input
            value={props.objective.doneWhen}
            maxLength={240}
            placeholder="The team has approved the next steps"
            onChange={(event) => {
              props.onChange({ doneWhen: event.target.value });
            }}
          />
        </Field>
      </Stack>
    </Surface>
  );
}
