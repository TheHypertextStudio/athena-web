'use client';

/**
 * Searchable choice of the work a Time Record's time belongs to.
 */
import type { PickerOption } from '@docket/ui/components';
import { EntitySelect } from '@docket/ui/components';
import { useQueries } from '@tanstack/react-query';
import { type JSX, useState } from 'react';

import { api } from '@/lib/api';
import {
  fetchAllCycles,
  fetchAllInitiatives,
  fetchAllOrganizations,
  fetchAllPrograms,
  fetchAllProjects,
  fetchAllTasks,
} from '@/lib/org-collection-pages';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

/** The kinds of workspace work that time can point at. */
export type TimeTargetKind = 'task' | 'project' | 'program' | 'initiative' | 'cycle';

/** A chosen target, with the workspace that owns it. */
export interface TimeTarget {
  readonly id: string;
  readonly title: string;
  readonly organizationId: string;
}

/** Props for {@link TimeTargetPicker}. */
export interface TimeTargetPickerProps {
  readonly 'aria-label': string;
  readonly kind: TimeTargetKind;
  /** The chosen target's id, or an empty string. */
  readonly value: string;
  /** Limit the search to one workspace. Without it, every workspace is searched. */
  readonly organizationId?: string | null | undefined;
  readonly disabled?: boolean | undefined;
  readonly onChange: (target: TimeTarget) => void;
}

interface NamedTarget {
  readonly id: string;
  readonly title?: string | undefined;
  readonly name?: string | null | undefined;
  readonly displayName?: string | undefined;
}

interface NamedTargets {
  readonly items: readonly NamedTarget[];
}

interface Workspace {
  readonly id: string;
  readonly name: string;
}

/** Declare the complete read of one kind of work in one workspace. */
function targetsDef(kind: TimeTargetKind, orgId: string, enabled: boolean) {
  const options = { enabled, staleTime: STALE.static };
  const failure = `Could not load ${kind}s.`;
  const read = {
    task: { key: queryKeys.tasks(orgId), call: () => fetchAllTasks(api, orgId) },
    project: { key: queryKeys.projects(orgId), call: () => fetchAllProjects(api, orgId) },
    program: { key: queryKeys.programs(orgId), call: () => fetchAllPrograms(api, orgId) },
    initiative: { key: queryKeys.initiatives(orgId), call: () => fetchAllInitiatives(api, orgId) },
    cycle: { key: queryKeys.cycles(orgId), call: () => fetchAllCycles(api, orgId) },
  }[kind];
  return apiQueryOptions<NamedTargets>(read.key, read.call, failure, options);
}

/** The kind with its article, such as "an initiative". */
function article(kind: TimeTargetKind): string {
  return `${kind === 'initiative' ? 'an' : 'a'} ${kind}`;
}

function titleOf(target: NamedTarget): string {
  return target.title ?? target.displayName ?? target.name ?? 'Untitled';
}

/** Read every target of one kind, waiting until the list is opened or already has a choice. */
function useTimeTargets(
  kind: TimeTargetKind,
  organizationId: string | null | undefined,
  enabled: boolean,
) {
  const orgsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgs(),
      () => fetchAllOrganizations(api),
      'Could not load workspaces.',
      { staleTime: STALE.static },
    ),
  );
  const workspaces: readonly Workspace[] = (orgsQ.data?.items ?? []).filter(
    (org) => !organizationId || org.id === organizationId,
  );
  const results = useQueries({
    queries: workspaces.map((org) => targetsDef(kind, org.id, enabled)),
  });
  const targets = workspaces.flatMap((org, index) =>
    (results[index]?.data?.items ?? []).map((target) => ({
      id: target.id,
      title: titleOf(target),
      organizationId: org.id,
      workspace: org.name,
    })),
  );
  return {
    targets,
    grouped: workspaces.length > 1,
    loading: orgsQ.isPending || results.some((result) => result.isPending),
    failed: orgsQ.isError || results.some((result) => result.isError),
  };
}

/**
 * Search for a task, project, program, initiative or cycle by name.
 *
 * @param props - The {@link TimeTargetPickerProps}.
 * @returns a form field that opens the searchable list.
 */
export function TimeTargetPicker({
  kind,
  value,
  organizationId,
  disabled,
  onChange,
  'aria-label': ariaLabel,
}: TimeTargetPickerProps): JSX.Element {
  const [opened, setOpened] = useState(false);
  const { targets, grouped, loading, failed } = useTimeTargets(
    kind,
    organizationId,
    opened || value !== '',
  );
  const options: PickerOption[] = targets.map((target) => ({
    value: target.id,
    label: target.title,
    group: grouped ? target.workspace : undefined,
  }));
  const missing = value !== '' && !loading && !targets.some((target) => target.id === value);
  return (
    <EntitySelect
      aria-label={ariaLabel}
      disabled={disabled}
      value={value}
      placeholder={missing ? `Unavailable ${kind}` : `Choose ${article(kind)}…`}
      searchPlaceholder={`Find ${article(kind)}…`}
      idleText={failed ? `Could not load ${kind}s` : `No ${kind}s`}
      loading={loading}
      options={options}
      onOpenChange={(open) => {
        if (open) setOpened(true);
      }}
      onChange={(id) => {
        const target = targets.find((candidate) => candidate.id === id);
        if (target) onChange(target);
      }}
    />
  );
}
