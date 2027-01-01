import type { Priority } from '@docket/work/task-contract';

export { PRIORITY_LABEL, PRIORITY_ORDER } from '@docket/work/work-labels';

/**
 * The token-backed bar color for each {@link Priority}, used by the priority glyph.
 *
 * @remarks
 * Colors come exclusively from semantic design tokens (`bg-error`,
 * `bg-on-surface`, `bg-on-surface-variant`, `bg-surface-container-high`) — never hardcoded —
 * so the glyph adapts to light/dark themes. `urgent` borrows the destructive token to read as
 * the loudest signal; descending levels step down in emphasis toward the muted `none`.
 */
export const PRIORITY_BAR_CLASS: Record<Priority, string> = {
  urgent: 'bg-error',
  high: 'bg-on-surface',
  medium: 'bg-on-surface/70',
  low: 'bg-on-surface-variant',
  none: 'bg-surface-container-high',
};
