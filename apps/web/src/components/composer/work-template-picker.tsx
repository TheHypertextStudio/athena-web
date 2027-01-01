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
  /** Also offer the person's unpublished templates, marked as drafts. */
  includeDrafts?: boolean | undefined;
  /** Leave out templates that belong to a team other than `teamId`. */
  matchTeam?: boolean | undefined;
  /** Runs when the person leaves for template settings, so a global composer can close first. */
  onManage?: (() => void) | undefined;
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

/** A read that can be made again. */
interface RetryableRead {
  readonly refetch: () => Promise<unknown>;
}

/** Props for {@link TemplateReadRetry}. */
interface TemplateReadRetryProps {
  readonly disabled: boolean | undefined;
  readonly reads: readonly RetryableRead[];
}

/** Stands in for the picker when either of its reads failed, and reads both again. */
function TemplateReadRetry({ disabled, reads }: TemplateReadRetryProps): JSX.Element {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={() => {
        void Promise.allSettled(reads.map((read) => read.refetch()));
      }}
    >
      Templates unavailable · Retry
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
  includeDrafts = false,
  matchTeam = false,
  onManage,
}: WorkTemplatePickerProps): JSX.Element {
  const query = useApiQuery(workTemplatesDef(orgId, listFilter(kind, includeDrafts)));
  const statusQuery = useApiQuery(statusSetsDef(orgId, statusTeamId(kind, teamId)));
  const templates = offerable(query.data?.items, teamId, matchTeam);
  if (query.isError || statusQuery.isError)
    return <TemplateReadRetry disabled={disabled} reads={[query, statusQuery]} />;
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
      options={templates.map(templateOption)}
      onChange={chooseTemplate}
      trigger={
        <TemplateTrigger label={selectedLabel ?? label} earlier={earlier} disabled={unavailable} />
      }
      disabled={unavailable}
      footer={<ManageTemplatesLink href={workTemplateHref(orgId)} onNavigate={onManage} />}
    />
  );
}

/** One template as the picker lists it; an unpublished one says so. */
function templateOption(template: WorkTemplateOut) {
  return {
    value: template.id,
    label: template.definition.name,
    supporting: template.definition.description ?? undefined,
    hint: template.status === 'draft' ? 'Draft' : undefined,
  };
}

/** What to ask the list for. Drafts are left out unless the surface offers them. */
function listFilter(kind: TemplateTargetType, includeDrafts: boolean) {
  return { targetType: kind, ...(includeDrafts ? { includeDrafts } : {}) };
}

/** The templates the record's team can use, and with `matchTeam`, no other team's own. */
function offerable(
  templates: readonly WorkTemplateOut[] | undefined,
  teamId: string | null,
  matchTeam: boolean,
): readonly WorkTemplateOut[] {
  return (templates ?? []).filter(
    (item) => offeredTo(item, teamId) && (!matchTeam || ownedBy(item, teamId)),
  );
}

/** Whether a template is on offer to the record's team. */
function offeredTo(template: WorkTemplateOut, teamId: string | null): boolean {
  return (
    template.offeredTeamIds.length === 0 || template.offeredTeamIds.some((id) => id === teamId)
  );
}

/** Whether a team's own template belongs to the record's team. */
function ownedBy(template: WorkTemplateOut, teamId: string | null): boolean {
  return template.scope !== 'team' || template.teamId === teamId;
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
