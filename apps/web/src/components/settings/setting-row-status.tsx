'use client';

/**
 * `settings` — the shared "Saving… / Saved" status affordance for an autosaving settings field.
 *
 * @remarks
 * One implementation for every autosaving settings surface. A save that fails leaves `saved` false,
 * so the line goes quiet; the mutation presents the failure itself as a notice. The control shows the
 * current value, so the line never repeats it.
 */
import { type JSX } from 'react';

/** Props for {@link SettingRowStatus}. */
export interface SettingRowStatusProps {
  /** Whether the field's autosave mutation is in flight. */
  readonly pending: boolean;
  /** Whether the mutation's most recent run succeeded. */
  readonly saved: boolean;
}

/** The line's text for the field's current save state. */
function statusText({ pending, saved }: SettingRowStatusProps): string {
  if (pending) return 'Saving…';
  if (saved) return 'Saved';
  return '';
}

/** Inline "Saving… / Saved" affordance shared by every autosaving settings field. */
export function SettingRowStatus(props: SettingRowStatusProps): JSX.Element {
  return (
    <p aria-live="polite" className="text-on-surface-variant text-body-medium">
      {statusText(props)}
    </p>
  );
}
