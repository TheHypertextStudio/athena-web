'use client';

/**
 * `@docket/ui` — chooses the right diff presentation (`ValueDiff`, `ListDiff`, or `TextDiff`) for any field.
 */
import type * as React from 'react';

import type { SurfaceTone } from '../../primitives/surface';
import type { TextDiffStyle } from './DiffPreferencesContext';
import { ListDiff } from './ListDiff';
import { TextDiff } from './TextDiff';
import { ValueDiff } from './ValueDiff';

const LONG_TEXT_FIELDS = new Set(['description', 'summary', 'body']);
const LONG_TEXT_THRESHOLD = 48;

/** Props for {@link FieldDiff}. */
export interface FieldDiffProps {
  /** Machine field key used for automatic presentation selection. */
  readonly field?: string | undefined;
  /** Optional display label shown above or beside the diff. */
  readonly label?: string | undefined;
  /** Previous value. */
  readonly from: string | readonly string[] | null;
  /** Next value. */
  readonly to: string | readonly string[] | null;
  /** Force a specific diff mode instead of auto-selecting. Defaults to `auto`. */
  readonly mode?: 'auto' | 'value' | 'text' | 'list' | undefined;
  /** Enable Markdown heading styling in {@link TextDiff}. Defaults to true for `description`. */
  readonly markdown?: boolean | undefined;
  /** Tonal surface step passed to {@link TextDiff}. Defaults to `card`. */
  readonly surfaceTone?: SurfaceTone | undefined;
  /** Label shown for an unset value. */
  readonly emptyLabel?: string | undefined;
  /** Whether {@link TextDiff} renders its header row. */
  readonly showHeader?: boolean | undefined;
  /** Override the ambient default layout passed to {@link TextDiff}. */
  readonly defaultStyle?: TextDiffStyle | undefined;
  readonly className?: string | undefined;
}

function isStringArray(value: string | readonly string[] | null): value is readonly string[] {
  return Array.isArray(value);
}

function asString(value: string | readonly string[] | null): string | null {
  if (value === null) return null;
  return isStringArray(value) ? value.join(', ') : value;
}

function asStringArray(value: string | readonly string[] | null): readonly string[] {
  if (value === null) return [];
  return isStringArray(value) ? value : [value];
}

function isLongTextPair(
  from: string | readonly string[] | null,
  to: string | readonly string[] | null,
): boolean {
  const before = asString(from) ?? '';
  const after = asString(to) ?? '';
  return (
    before.includes('\n') ||
    after.includes('\n') ||
    before.length > LONG_TEXT_THRESHOLD ||
    after.length > LONG_TEXT_THRESHOLD
  );
}

function resolveMode(props: FieldDiffProps): 'value' | 'text' | 'list' {
  if (props.mode && props.mode !== 'auto') return props.mode;
  if (Array.isArray(props.from) || Array.isArray(props.to)) return 'list';
  if (props.field && LONG_TEXT_FIELDS.has(props.field)) return 'text';
  return isLongTextPair(props.from, props.to) ? 'text' : 'value';
}

/**
 * Renders the appropriate diff view for a scalar, list, or long-text field change.
 */
export function FieldDiff(props: FieldDiffProps): React.JSX.Element {
  const mode = resolveMode(props);

  if (mode === 'list') {
    return (
      <div className={props.className}>
        {props.label ? (
          <p className="text-label-medium text-on-surface-variant mb-1.5">{props.label}</p>
        ) : null}
        <ListDiff
          before={asStringArray(props.from)}
          after={asStringArray(props.to)}
          emptyLabel={props.emptyLabel}
        />
      </div>
    );
  }

  if (mode === 'text') {
    return (
      <TextDiff
        from={asString(props.from)}
        to={asString(props.to)}
        label={props.label}
        markdown={props.markdown ?? props.field === 'description'}
        surfaceTone={props.surfaceTone}
        showHeader={props.showHeader}
        emptyLabel={props.emptyLabel}
        defaultStyle={props.defaultStyle}
        className={props.className}
      />
    );
  }

  return (
    <ValueDiff
      from={asString(props.from)}
      to={asString(props.to)}
      label={props.label}
      emptyLabel={props.emptyLabel}
      clearedLabel={props.emptyLabel}
      className={props.className}
    />
  );
}
