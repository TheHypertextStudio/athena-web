'use client';

/** `settings`: the kinds of calendar event that get tasks, and the template behind each one. */
import type {
  EventTaskCategory,
  EventTaskMode,
  EventTaskSettingOut,
  EventTaskSettingsOut,
} from '@docket/planning/event-tasks';
import { Button, Select } from '@docket/ui/primitives';
import type { JSX } from 'react';

import NextLink from '@/components/docket-link';
import { QueryLoadFailure } from '@/components/feedback';
import { workTemplateHref } from '@/components/templates/work-template-navigation';
import { api } from '@/lib/api';
import {
  apiQueryOptions,
  queryKeys,
  STALE,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

import { SettingRow } from './setting-row';
import { SettingRowStatus } from './setting-row-status';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';

const LABELS: Readonly<Record<EventTaskCategory, string>> = {
  meeting: 'Internal meetings',
  external_meeting: 'Meetings with other organizations',
  social_event: 'Social and fundraising events',
  travel: 'Travel',
  deadline: 'Deadlines',
  appointment: 'Appointments',
};

const CHOICES: readonly { readonly value: EventTaskMode; readonly label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'tasks', label: 'Tasks' },
  { value: 'tasks_and_suggestions', label: 'Tasks and suggestions' },
];

/** One row's change. */
interface ModeChange {
  readonly category: EventTaskCategory;
  readonly mode: EventTaskMode;
}

interface EventTaskRowProps {
  readonly setting: EventTaskSettingOut;
  /** The workspace that holds the templates. */
  readonly organizationId: string;
  readonly disabled: boolean;
  readonly onChange: (change: ModeChange) => void;
}

/** One kind of event: what it gets, and the way to its tasks. */
function EventTaskRow({
  setting,
  organizationId,
  disabled,
  onChange,
}: EventTaskRowProps): JSX.Element {
  const label = LABELS[setting.category];
  return (
    <SettingRow
      label={label}
      trailingLayout="stacked-on-narrow"
      trailing={
        <>
          {setting.templateId ? (
            <Button asChild variant="ghost">
              <NextLink
                href={workTemplateHref(organizationId, setting.templateId)}
                aria-label={`Edit tasks for ${label.toLowerCase()}`}
              >
                Edit tasks
              </NextLink>
            </Button>
          ) : null}
          <Select
            aria-label={label}
            value={setting.mode}
            disabled={disabled}
            onChange={(event) => {
              const choice = CHOICES.find(({ value }) => value === event.target.value);
              if (choice) onChange({ category: setting.category, mode: choice.value });
            }}
          >
            {CHOICES.map(({ value, label: name }) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </Select>
        </>
      }
    />
  );
}

/** The settings with a save in flight already showing. */
function withPending(
  items: readonly EventTaskSettingOut[],
  change: ModeChange | undefined,
): readonly EventTaskSettingOut[] {
  if (!change) return items;
  return items.map((item) =>
    item.category === change.category ? { ...item, mode: change.mode } : item,
  );
}

/** The Tasks from events group. Absent for someone without a personal workspace to hold tasks. */
export function EventTasksSection(): JSX.Element | null {
  const settingsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.eventTaskSettings(),
      () => api.v1.me.calendar['event-tasks'].$get(),
      'Could not load tasks from events.',
      { staleTime: STALE.standard },
    ),
  );
  const save = useApiMutation<EventTaskSettingsOut, ModeChange>({
    mutationFn: ({ category, mode }) =>
      unwrap(
        () =>
          api.v1.me.calendar['event-tasks'][':category'].$patch({
            param: { category },
            json: { mode },
          }),
        'Could not save tasks from events.',
      ),
    invalidateKeys: [queryKeys.eventTaskSettings()],
  });
  const organizationId = settingsQ.data?.organizationId;
  if (settingsQ.isPending || (settingsQ.isSuccess && !organizationId)) return null;

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.calendarEventTasks}
      body="rows"
      action={<SettingRowStatus pending={save.isPending} saved={save.isSuccess} />}
    >
      {settingsQ.isError || !organizationId ? (
        <QueryLoadFailure size="panel" title="Tasks from events" query={settingsQ} />
      ) : (
        withPending(settingsQ.data.items, save.isPending ? save.variables : undefined).map(
          (setting) => (
            <EventTaskRow
              key={setting.category}
              setting={setting}
              organizationId={organizationId}
              disabled={save.isPending}
              onChange={save.mutate}
            />
          ),
        )
      )}
    </SettingsGroup>
  );
}
