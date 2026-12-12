'use client';

/**
 * `settings` — a value the person can read and copy but not edit here, in a field container.
 *
 * @remarks
 * Profile shows the username and email this way: they look like the editable Name above them, so
 * the group reads as one form, but they are changed elsewhere (the person's ATProto server,
 * Security). The input is `readOnly`, not disabled, so it stays focusable and selectable. Any
 * action, such as Copy or Change, sits beside it.
 */
import { Field, Input } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

/** Props for {@link ReadOnlyField}. */
export interface ReadOnlyFieldProps {
  /** The field's label. */
  readonly label: string;
  /** A control beside the label, such as an explanatory tooltip. */
  readonly labelAccessory?: ReactNode;
  /** The value, or empty when there is none yet. */
  readonly value: string;
  /** What the empty field says. */
  readonly placeholder?: string;
  /** Supporting text under the field. */
  readonly description?: ReactNode;
  /** Application-owned error copy: the field takes the error treatment and this replaces the description. */
  readonly error?: string;
  /** Controls beside the field. */
  readonly action?: ReactNode;
  /** Test hook for the row. */
  readonly testId?: string;
}

/**
 * A read-only field with optional actions beside it.
 *
 * @param props - See {@link ReadOnlyFieldProps}.
 * @returns The labelled row.
 */
export function ReadOnlyField({
  label,
  labelAccessory,
  value,
  placeholder,
  description,
  error,
  action,
  testId,
}: ReadOnlyFieldProps): JSX.Element {
  return (
    <Field
      label={label}
      {...(labelAccessory === undefined ? {} : { labelAccessory })}
      {...(description === undefined ? {} : { description })}
      {...(error === undefined ? {} : { error })}
      {...(testId === undefined ? {} : { 'data-testid': testId })}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Input
          readOnly
          value={value}
          translate="no"
          dir="ltr"
          className="min-w-0 flex-1"
          {...(error === undefined ? {} : { 'aria-invalid': true })}
          {...(placeholder === undefined ? {} : { placeholder })}
        />
        {action}
      </span>
    </Field>
  );
}
