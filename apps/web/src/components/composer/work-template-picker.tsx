'use client';
import type { TemplateTargetType } from '@docket/work/template-contract';
import type { WorkTemplateOut } from '@docket/work/work-template-contract';
import { OptionPicker } from '@docket/ui/components';
import { Button, type ButtonProps } from '@docket/ui/primitives';
import { ChevronDown, LayoutTemplate } from '@docket/ui/icons';
import { templateStartingStatus } from './template-starting-status';
import { statusSetsDef } from '@/components/statuses/queries';
import type { JSX } from 'react';
import { ManageTemplatesLink } from '@/components/templates/manage-templates-link';
import { workTemplatesDef } from '@/components/templates/work-template-queries';
import { workTemplateHref } from '@/components/templates/work-template-navigation';
import { useApiQuery } from '@/lib/query';

interface WorkTemplatePickerProps {
  orgId: string;
  kind: TemplateTargetType;
  teamId: string | null;
  selectedId?: string | null | undefined;
  selectedVersionId?: string | null | undefined;
  /** Keep an authorized saved selection identifiable when discovery excludes archived templates. */
  selectedLabel?: string | undefined;
  onSelect: (template: WorkTemplateOut, startingStatus?: string) => void;
  disabled: boolean;
}
interface TemplateTriggerProps extends ButtonProps {
  readonly label: string;
  /** Whether the chosen version is no longer the newest. */
  readonly earlier: boolean;
}

/** The button that names the chosen template. The picker passes its open state through the props. */
function TemplateTrigger({ label, earlier, ...props }: TemplateTriggerProps): JSX.Element {
  return (
    <Button type="button" variant="ghost" size="sm" className="max-w-56" {...props}>
      <LayoutTemplate className="size-4 shrink-0" />
      <span className="truncate">
        {label}
        {earlier ? ' · Earlier version' : ''}
      </span>
      <ChevronDown className="size-4 shrink-0" />
    </Button>
  );
}

/** Creation identity remains visible after a starting document has been filled in. */
export function WorkTemplatePicker({
  orgId,
  kind,
  teamId,
  selectedId,
  selectedVersionId,
  selectedLabel,
  onSelect,
  disabled,
}: WorkTemplatePickerProps): JSX.Element {
  const query = useApiQuery(workTemplatesDef(orgId, { targetType: kind }));
  const statusQuery = useApiQuery(statusSetsDef(orgId, statusTeamId(kind, teamId)));
  const templates = (query.data?.items ?? []).filter(
    (item) => item.offeredTeamIds.length === 0 || item.offeredTeamIds.some((id) => id === teamId),
  );
  if (query.isError || statusQuery.isError)
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={() => {
          void Promise.allSettled([query.refetch(), statusQuery.refetch()]);
        }}
      >
        Templates unavailable · Retry
      </Button>
    );
  const unavailable = disabled || query.isPending || statusQuery.isPending;
  const { label, earlier } = selectionLabel(
    query.isPending ? undefined : templates,
    selectedId,
    selectedVersionId,
  );
  const chooseTemplate = (templateId: string | null): void => {
    const item = templates.find((candidate) => candidate.id === templateId);
    if (!item) return;
    const status = templateStartingStatus(item, statusQuery.data?.items ?? [], teamId);
    if (status) onSelect(item, status);
    else onSelect(item);
  };
  return (
    <OptionPicker
      ariaLabel="Template"
      searchPlaceholder="Find a template…"
      placeholder="Template"
      value={selectedTemplate(templates, selectedId)?.id ?? null}
      options={templates.map((item) => ({
        value: item.id,
        label: item.definition.name,
        supporting: item.definition.description ?? undefined,
      }))}
      onChange={chooseTemplate}
      trigger={
        <TemplateTrigger label={selectedLabel ?? label} earlier={earlier} disabled={unavailable} />
      }
      disabled={unavailable}
      footer={<ManageTemplatesLink href={workTemplateHref(orgId)} />}
    />
  );
}

/** Only tasks have statuses of their own per team. */
function statusTeamId(kind: TemplateTargetType, teamId: string | null): string | undefined {
  return kind === 'task' ? (teamId ?? undefined) : undefined;
}

/** The chosen template, or the workspace's base template when nothing is chosen. */
function selectedTemplate(
  templates: readonly WorkTemplateOut[],
  id: string | null | undefined,
): WorkTemplateOut | undefined {
  return templates.find((item) => (id ? item.id === id : item.isBase));
}

/** Names the selection on the trigger; `templates` is undefined until the list has loaded. */
function selectionLabel(
  templates: readonly WorkTemplateOut[] | undefined,
  id: string | null | undefined,
  versionId: string | null | undefined,
): { label: string; earlier: boolean } {
  if (!templates) return { label: 'Loading template…', earlier: false };
  const selected = selectedTemplate(templates, id);
  return {
    label: selected?.definition.name ?? (id ? 'Template unavailable' : 'Template'),
    earlier: Boolean(
      versionId && selected?.latestVersion && versionId !== selected.latestVersion.id,
    ),
  };
}
