'use client';

/** Choose the Overview screen an Initiative template gives the work created from it. */
import { FUNDRAISING_CAMPAIGN_SCREEN, PRODUCT_LAUNCH_SCREEN } from '@docket/work/template-gallery';
import type { WorkMeasureFormat, WorkScreen } from '@docket/work/work-screen-contract';
import { Field, Input, Select, Text } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import type { WorkTemplateFormState } from './use-work-template-form';

type ScreenPreset = 'none' | 'product-launch' | 'fundraising-campaign' | 'custom';

/** Props for {@link WorkTemplateScreenField}. */
export interface WorkTemplateScreenFieldProps {
  readonly form: Pick<
    WorkTemplateFormState,
    'definition' | 'setDefinition' | 'pending' | 'canEdit'
  >;
}

/** Props for {@link CustomScreenFields}. */
interface CustomScreenFieldsProps {
  readonly screen: WorkScreen;
  readonly disabled: boolean;
  readonly onChange: (next: WorkScreen) => void;
}

function sameMeasure(left: WorkScreen['measure'], right: WorkScreen['measure']): boolean {
  if (left === null || right === null) return left === right;
  return left.label === right.label && left.format === right.format;
}

function sameScreen(left: WorkScreen, right: WorkScreen): boolean {
  return left.dateLabel === right.dateLabel && sameMeasure(left.measure, right.measure);
}

function presetFor(screen: WorkScreen | undefined): ScreenPreset {
  if (screen === undefined) return 'none';
  if (sameScreen(screen, PRODUCT_LAUNCH_SCREEN)) return 'product-launch';
  if (sameScreen(screen, FUNDRAISING_CAMPAIGN_SCREEN)) return 'fundraising-campaign';
  return 'custom';
}

function screenForPreset(
  preset: ScreenPreset,
  current: WorkScreen | undefined,
): WorkScreen | undefined {
  switch (preset) {
    case 'none':
      return undefined;
    case 'product-launch':
      return PRODUCT_LAUNCH_SCREEN;
    case 'fundraising-campaign':
      return FUNDRAISING_CAMPAIGN_SCREEN;
    case 'custom':
      return current ?? { dateLabel: 'Target date', measure: null };
  }
}

/** Set or omit `screen` on a template definition without leaving an explicit `undefined` key. */
export function withTemplateScreen<T extends { screen?: WorkScreen | undefined }>(
  definition: T,
  screen: WorkScreen | undefined,
): T {
  if (screen === undefined) {
    const { screen: _removed, ...rest } = definition;
    return rest as T;
  }
  return { ...definition, screen };
}

/** Summarize what a template's screen highlights on an Initiative's Overview. */
export function describeWorkScreen(screen: WorkScreen): string {
  if (screen.measure === null) return `${screen.dateLabel} and project readiness`;
  const kind = screen.measure.format === 'money' ? 'amount' : 'count';
  return `${screen.dateLabel}, ${screen.measure.label} (${kind}) and project readiness`;
}

function CustomScreenFields({ screen, disabled, onChange }: CustomScreenFieldsProps): JSX.Element {
  const measureFormat = screen.measure?.format ?? 'none';
  return (
    <div className="flex flex-col gap-3">
      <Field label="Date label">
        <Input
          value={screen.dateLabel}
          maxLength={24}
          disabled={disabled}
          onChange={(event) => {
            onChange({ ...screen, dateLabel: event.target.value });
          }}
        />
      </Field>
      <Field label="Goal measure">
        <Select
          value={measureFormat}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            if (next === 'none') {
              onChange({ ...screen, measure: null });
              return;
            }
            const format: WorkMeasureFormat = next === 'money' ? 'money' : 'number';
            onChange({
              ...screen,
              measure: {
                label:
                  screen.measure !== null && screen.measure.label.trim().length > 0
                    ? screen.measure.label
                    : 'Progress',
                format,
              },
            });
          }}
        >
          <option value="none">No goal amount</option>
          <option value="money">Money</option>
          <option value="number">Count</option>
        </Select>
      </Field>
      {screen.measure === null ? null : (
        <Field label="Measure label">
          <Input
            value={screen.measure.label}
            maxLength={24}
            disabled={disabled}
            onChange={(event) => {
              if (screen.measure === null) return;
              onChange({
                ...screen,
                measure: { ...screen.measure, label: event.target.value },
              });
            }}
          />
        </Field>
      )}
    </div>
  );
}

/** Edit the optional Overview screen for an Initiative template. */
export function WorkTemplateScreenField({ form }: WorkTemplateScreenFieldProps): JSX.Element {
  const disabled = form.pending || !form.canEdit;
  const current = form.definition.screen;
  const [editingCustom, setEditingCustom] = useState(false);
  const preset: ScreenPreset = editingCustom ? 'custom' : presetFor(current);
  const update = (next: WorkScreen | undefined): void => {
    form.setDefinition((value) => withTemplateScreen(value, next));
  };
  return (
    <div className="flex flex-col gap-3">
      <Field
        label="Overview screen"
        description={
          <Text token="body-medium">
            {current === undefined
              ? 'Starts with the standard overview.'
              : `Leads with ${describeWorkScreen(current).toLocaleLowerCase()}.`}
          </Text>
        }
      >
        <Select
          value={preset}
          disabled={disabled}
          onChange={(event) => {
            const nextPreset = event.target.value as ScreenPreset;
            setEditingCustom(nextPreset === 'custom');
            update(screenForPreset(nextPreset, current));
          }}
        >
          <option value="none">Standard overview</option>
          <option value="product-launch">Product launch</option>
          <option value="fundraising-campaign">Fundraising campaign</option>
          <option value="custom">Custom</option>
        </Select>
      </Field>
      {preset === 'custom' && current !== undefined ? (
        <CustomScreenFields screen={current} disabled={disabled} onChange={update} />
      ) : null}
    </div>
  );
}
