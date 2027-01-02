'use client';

/**
 * `components/feedback/failure-notice` — a failure a surface is holding, said once as a notice.
 *
 * @remarks
 * For a failure that lives in component state: a form that kept the person's choices, a review that
 * cannot continue. The surface renders this where it used to draw an error block, and nothing takes
 * up room in the page. The notice stays while the failure stands and leaves when it clears.
 * A failed write made through `useApiMutation` already says so and needs neither this nor state.
 */
import { dismissNotice, notifyFailure } from '@docket/ui/components';
import { useEffect, useRef } from 'react';

/** The one thing a notice can offer. */
export type FailureNoticeAction =
  | { readonly label: string; readonly onSelect: () => void }
  | { readonly label: string; readonly href: string };

/** Props for {@link FailureNotice}. */
export interface FailureNoticeProps {
  /** What did not happen. */
  readonly title: string;
  /** Why, or what the person can do about it. */
  readonly detail?: string | null | undefined;
  /** What resolves it, when something here or elsewhere can. */
  readonly action?: FailureNoticeAction | undefined;
}

/** Raise one notice for as long as this is mounted. Renders nothing. */
export function FailureNotice({ title, detail, action }: FailureNoticeProps): null {
  const latest = useRef(action);
  latest.current = action;
  const label = action?.label;
  const href = action && 'href' in action ? action.href : undefined;
  useEffect(() => {
    const id = notifyFailure({
      title,
      detail: detail ?? undefined,
      durationMs: Infinity,
      action:
        label === undefined
          ? undefined
          : href === undefined
            ? {
                label,
                onSelect: () => {
                  const current = latest.current;
                  if (current && 'onSelect' in current) current.onSelect();
                },
              }
            : { label, href },
    });
    return () => {
      dismissNotice(id);
    };
  }, [title, detail, label, href]);
  return null;
}
