import type { JSX } from 'react';
import { EntitySelect } from '@docket/ui/components';
import { Badge, Button, Field, Select } from '@docket/ui/primitives';
import type { BlueprintStep } from '@docket/work/work-template-blueprint';
import { WorkTypeId, WorkTypeVersionId } from '@docket/work/ids';
import type { WorkTemplateOut } from '@docket/work/work-template-contract';
import { useApiQuery } from '@/lib/query';
import { QueryLoadFailure } from '@/components/feedback';
import Link from '@/components/docket-link';
import { workTemplateHref } from './work-template-navigation';
import { pendingTemplateReference } from './work-template-pending-reference';
import { workTemplateVersionsDef } from './work-template-queries';

type Reference = NonNullable<BlueprintStep['template']>;
interface MilestoneBlueprintFilter {
  kind: 'milestone';
}

interface BlueprintTemplateVersionOption {
  id: string;
  number: number;
}

interface ReferenceProps {
  orgId: string;
  pendingDraft: WorkTemplateOut | undefined;
  step: Exclude<BlueprintStep, MilestoneBlueprintFilter>;
  reference: Reference;
  disabled: boolean;
  selected: WorkTemplateOut | undefined;
  versions: readonly BlueprintTemplateVersionOption[];
  pending: boolean;
  onChange: (step: BlueprintStep) => void;
}
/** Select a same-kind published child template and explicitly retain latest or an exact publication. */
export function WorkTemplateBlueprintReferenceFields({
  orgId,
  step,
  templates,
  disabled,
  onChange,
}: {
  orgId: string;
  step: BlueprintStep;
  templates: readonly WorkTemplateOut[];
  disabled: boolean;
  onChange: (step: BlueprintStep) => void;
}): JSX.Element | null {
  const reference = step.template;
  const authorized = templates.find(
    (item) => item.id === reference?.workTypeId && item.targetType === step.kind,
  );
  const pendingDraft = pendingTemplateReference(reference, authorized);
  const versions = useBlueprintVersions(orgId, pendingDraft ? null : reference);
  if (step.kind === 'milestone') return null;
  const choices = publishedChoices(templates, step.kind);
  const selected = pendingDraft ?? choices.find((item) => item.id === reference?.workTypeId);
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ReferencePicker
        step={step}
        reference={reference}
        pendingDraft={pendingDraft}
        selected={selected}
        choices={choices}
        disabled={disabled}
        onChange={onChange}
      />
      {reference ? (
        <SelectedReference
          orgId={orgId}
          pendingDraft={pendingDraft}
          step={step}
          reference={reference}
          selected={selected}
          versions={versions.data?.items ?? []}
          pending={versions.isPending}
          disabled={disabled}
          onChange={onChange}
        />
      ) : null}
      {reference && versions.isError ? (
        <QueryLoadFailure title="Published versions" query={versions} />
      ) : null}
    </div>
  );
}
function ReferencePicker({
  step,
  reference,
  pendingDraft,
  selected,
  choices,
  disabled,
  onChange,
}: Pick<ReferenceProps, 'step' | 'pendingDraft' | 'selected' | 'disabled' | 'onChange'> & {
  readonly reference: Reference | null;
  readonly choices: readonly WorkTemplateOut[];
}): JSX.Element {
  return (
    <Field
      label="Start from template"
      description="Start blank, or use another template’s starting contents and included work."
    >
      <EntitySelect
        disabled={disabled}
        value={reference?.workTypeId ?? ''}
        onChange={(next) => {
          if (pendingDraft?.id === next) return;
          onChange({
            ...step,
            template: next
              ? {
                  workTypeId: WorkTypeId.parse(next),
                  selection: { kind: 'latest' },
                }
              : null,
          });
        }}
        clearLabel="Start blank"
        options={[
          ...(reference && !selected
            ? [{ value: reference.workTypeId, label: 'Saved template' }]
            : []),
          ...(pendingDraft
            ? [{ value: pendingDraft.id, label: `Unpublished ${pendingDraft.definition.name}` }]
            : []),
          ...choices.map((item) => ({ value: item.id, label: item.definition.name })),
        ]}
      />
    </Field>
  );
}
function SelectedReference(props: ReferenceProps): JSX.Element {
  const { reference, selected } = props;
  if (props.pendingDraft)
    return <PendingReference orgId={props.orgId} draft={props.pendingDraft} />;
  const latest = selected?.latestVersion?.id ?? props.versions[0]?.id;
  return (
    <>
      <Badge variant="outline">
        {selected?.definition.name ?? 'Saved template'} ·{' '}
        {reference.selection.kind === 'latest'
          ? 'Use latest version'
          : props.versions.some(
                (version) =>
                  reference.selection.kind === 'pinned' &&
                  version.id === reference.selection.workTypeVersionId,
              )
            ? 'Keep this version'
            : props.pending
              ? 'Checking versions'
              : 'Version unavailable — choose another'}
      </Badge>
      <Field label="Template version">
        <Select
          disabled={props.disabled}
          value={reference.selection.kind}
          onChange={(event) => {
            if (event.target.value === 'latest')
              props.onChange({
                ...props.step,
                template: { ...reference, selection: { kind: 'latest' } },
              });
            else if (latest)
              props.onChange({
                ...props.step,
                template: {
                  ...reference,
                  selection: { kind: 'pinned', workTypeVersionId: WorkTypeVersionId.parse(latest) },
                },
              });
          }}
        >
          <option value="latest">Use latest when creating work</option>
          <option value="pinned" disabled={!latest}>
            Keep a specific version
          </option>
        </Select>
      </Field>
      {reference.selection.kind === 'pinned' ? (
        <PinnedReference {...props} pinnedId={reference.selection.workTypeVersionId} />
      ) : null}
    </>
  );
}
function PinnedReference({
  step,
  reference,
  disabled,
  pending,
  versions,
  onChange,
  pinnedId,
}: ReferenceProps & { pinnedId: string }): JSX.Element {
  return (
    <Field label="Version to keep">
      <EntitySelect
        disabled={disabled || pending}
        value={pinnedId}
        onChange={(next) => {
          onChange({
            ...step,
            template: {
              ...reference,
              selection: {
                kind: 'pinned',
                workTypeVersionId: WorkTypeVersionId.parse(next),
              },
            },
          });
        }}
        options={[
          ...(!versions.some((version) => version.id === pinnedId)
            ? [{ value: pinnedId, label: 'Version unavailable — choose another' }]
            : []),
          ...versions.map((version) => ({ value: version.id, label: `Version ${version.number}` })),
        ]}
      />
    </Field>
  );
}

function publishedChoices(
  templates: readonly WorkTemplateOut[],
  kind: BlueprintStep['kind'],
): WorkTemplateOut[] {
  return templates.filter(
    (item) =>
      item.targetType === kind && item.status === 'published' && item.latestVersion !== null,
  );
}

function useBlueprintVersions(orgId: string, reference: Reference | null) {
  return useApiQuery({
    ...workTemplateVersionsDef(orgId, reference?.workTypeId ?? ''),
    enabled: reference !== null,
  });
}

function PendingReference({
  orgId,
  draft,
}: {
  readonly orgId: string;
  readonly draft: WorkTemplateOut;
}): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Badge variant="outline">Unpublished {draft.definition.name}</Badge>
      <p className="text-body-medium text-on-surface-variant">
        Publish this template before the template that includes it. This work will use its first
        published version.
      </p>
      {draft.canEdit ? (
        <Button asChild variant="ghost" className="min-h-10 self-start">
          <Link href={`${workTemplateHref(orgId)}/${draft.id}?section=review`}>
            Review {draft.definition.name}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}
