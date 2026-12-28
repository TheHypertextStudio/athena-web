'use client';

/** A compact in-context Project dependency panel. */
import { EntityPicker } from '@docket/ui/components';
import { Link as LinkIcon, X } from '@docket/ui/icons';
import { Button, DecorativeIcon, Skeleton } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import type { JSX } from 'react';
import { useMemo, useState } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { useComposerOptions } from '@/components/pickers/use-composer-options';
import { useProjectDependencies } from '@/lib/use-project-dependencies';

/** Props for {@link ProjectDependenciesPanel}. */
export interface ProjectDependenciesPanelProps {
  orgId: string;
  projectId: string;
  canEdit: boolean;
}

/** Render incoming and outgoing Project edges, with contextual add/remove controls. */
export function ProjectDependenciesPanel({
  orgId,
  projectId,
  canEdit,
}: ProjectDependenciesPanelProps): JSX.Element {
  const [pickerOpen, setPickerOpen] = useState(false);
  const options = useComposerOptions(orgId, ['projects'], pickerOpen);
  const { dependencies, loading, loadFailure, add, remove, pending } = useProjectDependencies(
    orgId,
    projectId,
  );
  const projectOptions = useMemo(
    () => options.projectOptions.filter((option) => option.value !== projectId),
    [options.projectOptions, projectId],
  );

  return (
    <section aria-label="Project dependencies" className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <DecorativeIcon icon={LinkIcon} />
        <h2 className="text-on-surface text-title-small">Dependencies</h2>
      </div>
      {/* placeholder: what this project blocks and is blocked by — the linked items and their
          titles and states. The "Dependencies" heading and both column labels are static copy and
          are rendered above/below this branch, never behind it. */}
      {loading ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : loadFailure ? (
        <QueryLoadFailure size="panel" title="Project dependencies" query={loadFailure} />
      ) : (
        <div className="flex flex-col gap-3">
          <DependencyColumn
            title="Blocked by"
            emptyText="Nothing is blocking this project."
            projects={dependencies.blockedBy}
            orgId={orgId}
            canEdit={canEdit}
            pickerLabel="Add blocker"
            pickerOptions={projectOptions}
            disabled={pending}
            pickerLoading={pickerOpen && options.loading}
            onPickerOpenChange={setPickerOpen}
            onAdd={(id) => {
              add('blockedBy', id);
            }}
            onRemove={remove}
          />
          <DependencyColumn
            title="Blocks"
            emptyText="This project does not block other projects."
            projects={dependencies.blocking}
            orgId={orgId}
            canEdit={canEdit}
            pickerLabel="Add dependent"
            pickerOptions={projectOptions}
            disabled={pending}
            pickerLoading={pickerOpen && options.loading}
            onPickerOpenChange={setPickerOpen}
            onAdd={(id) => {
              add('blocking', id);
            }}
            onRemove={remove}
          />
        </div>
      )}
    </section>
  );
}

interface DependencyProjectRef {
  id: string;
  name: string;
}

interface DependencyPickerOption {
  value: string;
  label: string;
}

interface DependencyColumnProps {
  title: string;
  emptyText: string;
  projects: readonly DependencyProjectRef[];
  orgId: string;
  canEdit: boolean;
  pickerLabel: string;
  pickerOptions: readonly DependencyPickerOption[];
  disabled: boolean;
  pickerLoading: boolean;
  onPickerOpenChange: (open: boolean) => void;
  onAdd: (projectId: string) => void;
  onRemove: (projectId: string) => void;
}

function DependencyColumn({
  title,
  emptyText,
  projects,
  orgId,
  canEdit,
  pickerLabel,
  pickerOptions,
  disabled,
  pickerLoading,
  onPickerOpenChange,
  onAdd,
  onRemove,
}: DependencyColumnProps): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h3 className="text-on-surface-variant text-label-large min-w-0 truncate">{title}</h3>
        {canEdit ? (
          <EntityPicker
            options={pickerOptions}
            value={null}
            onChange={(value) => {
              if (value) onAdd(value);
            }}
            placeholder={pickerLabel}
            searchPlaceholder="Search projects…"
            ariaLabel={pickerLabel}
            disabled={disabled}
            loading={pickerLoading}
            onOpenChange={onPickerOpenChange}
            triggerVariant="secondary"
            triggerClassName="shrink-0"
          />
        ) : null}
      </div>
      {projects.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">{emptyText}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {projects.map((project) => (
            <li key={project.id} className="flex min-w-0 items-center gap-1">
              <Link
                href={`/orgs/${orgId}/projects/${project.id}`}
                className="text-on-surface hover:text-primary text-body-medium min-w-0 flex-1 truncate rounded px-1 py-1 transition-colors"
              >
                {project.name}
              </Link>
              {canEdit ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${project.name} dependency`}
                  disabled={disabled}
                  onClick={() => {
                    onRemove(project.id);
                  }}
                >
                  <X className="size-4" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
