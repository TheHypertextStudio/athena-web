'use client';

/**
 * `@docket/ui` — a button that confirms its action in place, then returns to rest.
 *
 * @remarks
 * A button whose action has no other visible result (copy, resend, save a setting) changes its own
 * label to say the action happened, and returns to its resting label after
 * {@link ACTION_FEEDBACK_RESET_MS}. A failed action says so on the same button. The same sentence
 * reaches assistive technology through a polite live region that stays mounted. All label states
 * share one grid cell, so the button keeps the width of its longest label and nothing beside it
 * moves when the label changes.
 *
 * Use it for any action whose result is otherwise invisible. An action that navigates, closes its
 * surface, or changes the content beside the button already shows its result and uses
 * {@link Button}.
 */
import * as React from 'react';

import { Check } from '../icons';
import { cn } from '../lib/utils';
import { Button, type ButtonProps } from './button';

/** How long a done or failed label stays before the button returns to rest. */
export const ACTION_FEEDBACK_RESET_MS = 3000;

/** Where an action button stands. */
export type ActionFeedbackState = 'idle' | 'pending' | 'done' | 'failed';

/**
 * What an action reports: `false` or a thrown error means it failed; anything else means it
 * happened, awaited if it is a promise. It is `unknown` so an action that returns nothing, or the
 * value or promise of the call it wraps, needs no adapter.
 */
export type ActionResult = unknown;

/** What {@link useActionFeedback} exposes. */
export interface ActionFeedback {
  readonly state: ActionFeedbackState;
  /** Run an action once (repeat presses while it runs are ignored) and acknowledge the outcome. */
  readonly run: (action: () => ActionResult) => Promise<void>;
}

/**
 * Track one action's outcome and return to rest after `resetMs`.
 *
 * @param resetMs - How long the outcome stays. Default {@link ACTION_FEEDBACK_RESET_MS}.
 * @returns The current state and the runner.
 */
export function useActionFeedback(resetMs: number = ACTION_FEEDBACK_RESET_MS): ActionFeedback {
  const [state, setState] = React.useState<ActionFeedbackState>('idle');
  const mounted = React.useRef(true);
  const running = React.useRef(false);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  React.useEffect(() => {
    if (state !== 'done' && state !== 'failed') return;
    const timeout = window.setTimeout(() => {
      setState('idle');
    }, resetMs);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [state, resetMs]);
  const run = React.useCallback(async (action: () => ActionResult): Promise<void> => {
    if (running.current) return;
    running.current = true;
    setState('pending');
    let ok: boolean;
    try {
      ok = (await action()) !== false;
    } catch {
      ok = false;
    }
    running.current = false;
    if (mounted.current) setState(ok ? 'done' : 'failed');
  }, []);
  return { state, run };
}

/** Props for {@link ActionButton}. */
export interface ActionButtonProps extends Omit<ButtonProps, 'onClick' | 'children' | 'asChild'> {
  /** The action. Return `false` or throw when it did not happen. */
  readonly onAction: () => ActionResult;
  /** The resting label, such as "Copy prompt". */
  readonly label: React.ReactNode;
  /** The label after the action happened, such as "Copied". */
  readonly doneLabel: React.ReactNode;
  /** The label after the action failed. Default "Try again". */
  readonly failedLabel?: React.ReactNode;
  /** An icon shown before the resting label. A check replaces it once the action happened. */
  readonly icon?: React.ReactNode;
  /** Announced after the action happened. Application-owned copy. */
  readonly doneMessage: string;
  /** Announced after the action failed. Default "That didn't work. Try again." */
  readonly failedMessage?: string;
  /** How long the outcome stays. Default {@link ACTION_FEEDBACK_RESET_MS}. */
  readonly resetMs?: number;
}

/** Props for {@link LabelLayer}. */
interface LabelLayerProps {
  readonly active: boolean;
  readonly children: React.ReactNode;
}

/** One label layer; inactive layers keep their width but are hidden from sight and readers. */
function LabelLayer({ active, children }: LabelLayerProps): React.JSX.Element {
  return (
    <span
      aria-hidden={!active}
      className={cn(
        'col-start-1 row-start-1 inline-flex items-center justify-center gap-[inherit]',
        !active && 'invisible',
      )}
    >
      {children}
    </span>
  );
}

/**
 * A button that says its action happened, then returns to rest.
 *
 * @param props - See {@link ActionButtonProps}.
 * @returns The button and its live region.
 *
 * @example
 * ```tsx
 * <ActionButton
 *   variant="secondary"
 *   label="Copy prompt"
 *   doneLabel="Copied"
 *   doneMessage="Prompt copied."
 *   onAction={() => navigator.clipboard.writeText(text)}
 * />
 * ```
 */
export function ActionButton({
  onAction,
  label,
  doneLabel,
  failedLabel = 'Try again',
  icon,
  doneMessage,
  failedMessage = "That didn't work. Try again.",
  resetMs,
  className,
  ...props
}: ActionButtonProps): React.JSX.Element {
  const { state, run } = useActionFeedback(resetMs);
  const announcement = state === 'done' ? doneMessage : state === 'failed' ? failedMessage : '';
  return (
    <>
      <Button
        type="button"
        {...props}
        className={cn('grid', className)}
        data-action-state={state}
        aria-busy={state === 'pending'}
        onClick={() => {
          void run(onAction);
        }}
      >
        <LabelLayer active={state === 'idle' || state === 'pending'}>
          {icon}
          {label}
        </LabelLayer>
        <LabelLayer active={state === 'done'}>
          <Check aria-hidden className="size-4" />
          {doneLabel}
        </LabelLayer>
        <LabelLayer active={state === 'failed'}>{failedLabel}</LabelLayer>
      </Button>
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
