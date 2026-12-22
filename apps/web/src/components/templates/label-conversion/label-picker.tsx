import type { JSX } from 'react';
import type { LabelGroupOut, LabelOut } from '@docket/work/label-contract';
import { EntitySelect } from '@docket/ui/components';
import { Field } from '@docket/ui/primitives';
import { QueryLoadFailure } from '@/components/feedback';
import { labelsDef, labelGroupsDef } from '@/components/labels/queries';
import { useApiQuery } from '@/lib/query';
/** Choose one existing stand-in label before loading any matching work. */
export function ConversionLabelPicker({
  orgId,
  groupId,
  labelId,
  disabled,
  onChoose,
}: {
  readonly orgId: string;
  readonly groupId: string;
  readonly labelId: string;
  readonly disabled: boolean;
  readonly onChoose: (groupId: string, labelId: string) => void;
}): JSX.Element {
  const groups = useApiQuery(labelGroupsDef(orgId)),
    labels = useApiQuery(labelsDef(orgId));
  if (groups.isError) return <QueryLoadFailure title="Label groups" query={groups} />;
  if (labels.isError) return <QueryLoadFailure title="Labels" query={labels} />;
  // placeholder: the workspace label groups and labels — unknown until both label queries resolve
  if (!groups.data || !labels.data) return <p role="status">Loading your labels…</p>;
  return (
    <LabelChoices
      groups={groups.data.items}
      labels={labels.data.items}
      groupId={groupId}
      labelId={labelId}
      disabled={disabled}
      onChoose={onChoose}
    />
  );
}
function LabelChoices({
  groups,
  labels,
  groupId,
  labelId,
  disabled,
  onChoose,
}: {
  readonly groupId: string;
  readonly labelId: string;
  readonly groups: readonly LabelGroupOut[];
  readonly labels: readonly LabelOut[];
  readonly disabled: boolean;
  readonly onChoose: (groupId: string, labelId: string) => void;
}): JSX.Element {
  if (groups.length === 0)
    return (
      <p className="text-body-medium text-on-surface-variant">
        There are no label groups to choose from. Group the labels you use for kinds of work, then
        return here.
      </p>
    );
  const matching = labels.filter((label) => label.groupId === groupId);
  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <Field label="Label group">
        <EntitySelect
          value={groupId}
          disabled={disabled}
          onChange={(next) => {
            onChoose(next, '');
          }}
          placeholder="Choose a group"
          options={groups.map((group) => ({ value: group.id, label: group.name }))}
        />
      </Field>
      {groupId ? (
        <Field label="Label to replace">
          <EntitySelect
            value={labelId}
            disabled={disabled || matching.length === 0}
            onChange={(next) => {
              onChoose(groupId, next);
            }}
            placeholder={matching.length ? 'Choose a label' : 'No labels in this group'}
            options={matching.map((label) => ({ value: label.id, label: label.name }))}
          />
        </Field>
      ) : null}
    </div>
  );
}
