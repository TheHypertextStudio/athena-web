'use client';

import { MAX_RESOURCE_NOTE_LENGTH, type ResourcePurpose } from '@docket/work/attachment-contract';
import { Field, Select, Textarea } from '@docket/ui/primitives';
import type { JSX } from 'react';
import { PURPOSE_LABEL, PURPOSES } from './resource-presentation';

/** What one resource is for, as a person edits it. */
export interface ResourceDetails {
  readonly purpose: ResourcePurpose;
  readonly note: string;
}

/** Props for {@link ResourceDetailsFields}. */
export interface ResourceDetailsFieldsProps {
  readonly value: ResourceDetails;
  readonly onChange: (value: ResourceDetails) => void;
  readonly disabled?: boolean;
}

/** Purpose and note controls shared by adding a link and editing any resource. */
export function ResourceDetailsFields({
  value,
  onChange,
  disabled = false,
}: ResourceDetailsFieldsProps): JSX.Element {
  return (
    <>
      <Field label="Purpose">
        <Select
          value={value.purpose}
          disabled={disabled}
          onChange={(event) => {
            onChange({ ...value, purpose: event.target.value as ResourcePurpose });
          }}
        >
          {PURPOSES.map((purpose) => (
            <option key={purpose} value={purpose}>
              {PURPOSE_LABEL[purpose]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Note" description="Optional">
        <Textarea
          rows={3}
          maxLength={MAX_RESOURCE_NOTE_LENGTH}
          value={value.note}
          disabled={disabled}
          placeholder="Relevance to this work"
          onChange={(event) => {
            onChange({ ...value, note: event.target.value });
          }}
        />
      </Field>
    </>
  );
}
