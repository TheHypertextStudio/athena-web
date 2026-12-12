'use client';

/**
 * User-owned personal Athena assignments & automated triggers (`/v1/me/athena/assignments`).
 */
import type {
  AthenaAssignmentEntityType,
  AthenaAssignmentOut,
  AthenaAssignmentStatus,
  AthenaTriggerOut,
} from '@docket/athena/athena-contract';
import { Sparkles } from '@docket/ui/icons';
import { EmptyState } from '@docket/ui/components';
import {
  Badge,
  Button,
  Field,
  Input,
  Select,
  Skeleton,
  Surface,
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { SETTINGS_NODES } from '@/components/settings/settings-capabilities';
import { SettingsGroup } from '@/components/settings/settings-group';
import { api } from '@/lib/api';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import {
  apiQueryOptions,
  queryKeys,
  STALE,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

interface CreateAssignmentFormProps {
  readonly onCreated: () => void;
}

interface AssignmentRowProps {
  readonly assignment: AthenaAssignmentOut;
}

interface AssignmentTriggersPanelProps {
  readonly assignmentId: string;
}

interface TriggerToggleInput {
  readonly triggerId: string;
  readonly enabled: boolean;
}

interface TriggerRowProps {
  readonly trigger: AthenaTriggerOut;
  readonly onToggle: (enabled: boolean) => void;
  readonly onDelete: () => void;
}

/** Manage user-owned Athena delegations and their automated triggers. */
export function PersonalAthenaAssignmentsSection(): JSX.Element {
  const [adding, setAdding] = useState(false);
  const assignmentsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.athenaAssignments(),
      () => api.v1.me.athena.assignments.$get({ query: { limit: '100' } }),
      'Could not load personal Athena assignments.',
      { staleTime: STALE.volatile },
    ),
  );
  const items: readonly AthenaAssignmentOut[] = assignmentsQ.data?.items ?? [];

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.athenaAssignments}
      action={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            setAdding((prev) => !prev);
          }}
        >
          {adding ? 'Close form' : 'New assignment'}
        </Button>
      }
    >
      {adding ? (
        <CreateAssignmentForm
          onCreated={() => {
            setAdding(false);
          }}
        />
      ) : null}

      {assignmentsQ.isPending ? (
        // placeholder: user-owned Athena assignments loaded asynchronously from the API
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-16 w-full rounded-xl" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Sparkles}
          title="No personal assignments yet"
          body="Delegate a project, initiative, or task privately without changing shared workspace owners."
          frame="none"
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((assignment) => (
            <AssignmentRow key={assignment.id} assignment={assignment} />
          ))}
        </ul>
      )}
    </SettingsGroup>
  );
}

function useCreateAssignmentForm(onCreated: () => void) {
  const [organizationId, setOrganizationId] = useState('');
  const [entityType, setEntityType] = useState<AthenaAssignmentEntityType>('task');
  const [entityId, setEntityId] = useState('');
  const [objective, setObjective] = useState('');

  const orgsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgs(),
      () => fetchAllOrganizations(api),
      'Could not load workspaces.',
      {
        staleTime: STALE.static,
      },
    ),
  );
  const orgs = orgsQ.data?.items ?? [];
  const targetOrgId = organizationId !== '' ? organizationId : (orgs[0]?.id ?? '');

  const create = useApiMutation({
    mutationFn: () =>
      unwrap(
        () =>
          api.v1.me.athena.assignments.$post({
            json: {
              organizationId: targetOrgId,
              entityType,
              entityId: entityId.trim(),
              objective: objective.trim(),
            },
          }),
        'Could not create Athena assignment.',
      ),
    invalidateKeys: [queryKeys.athenaAssignments(), queryKeys.athena()],
    onSuccess: () => {
      setEntityId('');
      setObjective('');
      onCreated();
    },
  });

  return {
    orgs,
    targetOrgId,
    setOrganizationId,
    entityType,
    setEntityType,
    entityId,
    setEntityId,
    objective,
    setObjective,
    create,
  };
}

function CreateAssignmentForm({ onCreated }: CreateAssignmentFormProps): JSX.Element {
  const form = useCreateAssignmentForm(onCreated);
  const valid =
    form.targetOrgId.length > 0 &&
    form.entityId.trim().length > 0 &&
    form.objective.trim().length > 0;

  return (
    <Surface tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Workspace">
          <Select
            aria-label="Assignment workspace"
            value={form.targetOrgId}
            onChange={(event) => {
              form.setOrganizationId(event.target.value);
            }}
          >
            {form.orgs.map((org) => (
              <option key={org.id} value={org.id}>
                {org.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Target kind">
          <Select
            aria-label="Assignment target kind"
            value={form.entityType}
            onChange={(event) => {
              form.setEntityType(event.target.value as AthenaAssignmentEntityType);
            }}
          >
            <option value="task">Task</option>
            <option value="project">Project</option>
            <option value="initiative">Initiative</option>
          </Select>
        </Field>
        <Field label="Target ID">
          <Input
            aria-label="Assignment target ID"
            placeholder="Entity ID"
            value={form.entityId}
            onChange={(event) => {
              form.setEntityId(event.target.value);
            }}
          />
        </Field>
      </div>
      <Field label="Objective">
        <Textarea
          aria-label="Assignment objective"
          rows={2}
          placeholder="What should Athena watch or handle?"
          value={form.objective}
          onChange={(event) => {
            form.setObjective(event.target.value);
          }}
        />
      </Field>
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          disabled={!valid || form.create.isPending}
          onClick={() => {
            form.create.mutate(undefined);
          }}
        >
          {form.create.isPending ? 'Assigning…' : 'Create assignment'}
        </Button>
      </div>
    </Surface>
  );
}

function AssignmentRow({ assignment }: AssignmentRowProps): JSX.Element {
  const [showTriggers, setShowTriggers] = useState(false);

  const setStatus = useApiMutation({
    mutationFn: (status: AthenaAssignmentStatus) =>
      unwrap(
        () =>
          api.v1.me.athena.assignments[':id'].$patch({
            param: { id: assignment.id },
            json: { status },
          }),
        'Could not update assignment status.',
      ),
    invalidateKeys: [queryKeys.athenaAssignments()],
  });
  const remove = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.me.athena.assignments[':id'].$delete({ param: { id: assignment.id } }),
        'Could not remove assignment.',
      ),
    invalidateKeys: [queryKeys.athenaAssignments()],
  });

  const nextStatus: AthenaAssignmentStatus = assignment.status === 'active' ? 'paused' : 'active';

  return (
    <Surface as="li" tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Text token="label-large">{assignment.objective}</Text>
          <Text as="p" token="body-medium" tone="muted">
            {assignment.entityType} · {assignment.entityId}
          </Text>
        </div>
        <Badge variant={assignment.status === 'active' ? 'default' : 'secondary'}>
          {assignment.status}
        </Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        {assignment.status !== 'completed' ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={setStatus.isPending}
            onClick={() => {
              setStatus.mutate(nextStatus);
            }}
          >
            {assignment.status === 'active' ? 'Pause' : 'Resume'}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setShowTriggers((prev) => !prev);
          }}
        >
          {showTriggers ? 'Hide triggers' : 'Triggers'}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost-destructive"
          disabled={remove.isPending}
          onClick={() => {
            remove.mutate(undefined);
          }}
        >
          Remove
        </Button>
      </div>
      {showTriggers ? <AssignmentTriggersPanel assignmentId={assignment.id} /> : null}
    </Surface>
  );
}

function useAssignmentTriggers(assignmentId: string, scheduleMinutes: string) {
  const invalidateKeys = [queryKeys.athenaAssignmentTriggers(assignmentId)];
  const addTrigger = useApiMutation({
    mutationFn: () => {
      const minutes = Math.max(5, Number.parseInt(scheduleMinutes, 10) || 60);
      return unwrap(
        () =>
          api.v1.me.athena.assignments[':id'].triggers.$post({
            param: { id: assignmentId },
            json: { type: 'scheduled', scheduleMinutes: minutes, cooldownMinutes: 5 },
          }),
        'Could not add assignment trigger.',
      );
    },
    invalidateKeys,
  });
  const toggleTrigger = useApiMutation({
    mutationFn: (vars: TriggerToggleInput) =>
      unwrap(
        () =>
          api.v1.me.athena.assignments[':id'].triggers[':triggerId'].$patch({
            param: { id: assignmentId, triggerId: vars.triggerId },
            json: { enabled: vars.enabled },
          }),
        'Could not update trigger.',
      ),
    invalidateKeys,
  });
  const deleteTrigger = useApiMutation({
    mutationFn: (triggerId: string) =>
      unwrap(
        () =>
          api.v1.me.athena.assignments[':id'].triggers[':triggerId'].$delete({
            param: { id: assignmentId, triggerId },
          }),
        'Could not delete trigger.',
      ),
    invalidateKeys,
  });
  return { addTrigger, toggleTrigger, deleteTrigger };
}

function AssignmentTriggersPanel({ assignmentId }: AssignmentTriggersPanelProps): JSX.Element {
  const [scheduleMinutes, setScheduleMinutes] = useState('60');
  const triggersQ = useApiQuery(
    apiQueryOptions(
      queryKeys.athenaAssignmentTriggers(assignmentId),
      () =>
        api.v1.me.athena.assignments[':id'].triggers.$get({
          param: { id: assignmentId },
          query: { limit: '50' },
        }),
      'Could not load assignment triggers.',
      { staleTime: STALE.volatile },
    ),
  );
  const { addTrigger, toggleTrigger, deleteTrigger } = useAssignmentTriggers(
    assignmentId,
    scheduleMinutes,
  );
  const triggers: readonly AthenaTriggerOut[] = triggersQ.data?.items ?? [];

  return (
    <Surface tone="floating" shape="small" pad="comfortable" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Interval (minutes)">
          <Input
            type="number"
            min={5}
            className="h-8 max-w-[7rem]"
            value={scheduleMinutes}
            onChange={(event) => {
              setScheduleMinutes(event.target.value);
            }}
          />
        </Field>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={addTrigger.isPending}
          onClick={() => {
            addTrigger.mutate(undefined);
          }}
        >
          Add schedule trigger
        </Button>
      </div>
      {triggers.map((trigger) => (
        <TriggerRow
          key={trigger.id}
          trigger={trigger}
          onToggle={(enabled) => {
            toggleTrigger.mutate({ triggerId: trigger.id, enabled });
          }}
          onDelete={() => {
            deleteTrigger.mutate(trigger.id);
          }}
        />
      ))}
    </Surface>
  );
}

function TriggerRow({ trigger, onToggle, onDelete }: TriggerRowProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Text token="body-medium">
        {trigger.type === 'scheduled'
          ? `Every ${String(trigger.scheduleMinutes ?? 0)} min`
          : `Events: ${trigger.eventKinds.join(', ')}`}
      </Text>
      <div className="flex gap-1">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            onToggle(!trigger.enabled);
          }}
        >
          {trigger.enabled ? 'Disable' : 'Enable'}
        </Button>
        <Button type="button" size="sm" variant="ghost-destructive" onClick={onDelete}>
          Delete
        </Button>
      </div>
    </div>
  );
}
