'use client';

/**
 * `components/feedback/failure-toast` — route a caught failure to the notice stack.
 *
 * @remarks
 * The one path from a rejected write to the screen. It reads no `.message`: the copy and the
 * action come from `failurePresentation`, which branches on the failure's stable code and status
 * only, so a 500 offers retry and a billing refusal links to billing. Notices without a retry
 * action are keyed by that code and title, so passive repeated failures do not stack.
 * Retry actions retain their own operation and remain reachable until acted on.
 */
import { dismissNotice, notifyFailure } from '@docket/ui/components';

import { type FailureAction, failureAction, failurePresentation } from '@/lib/failure-presentation';
import { readProblemError } from '@/lib/problem';

/** What a caller can add to a failure notice. */
export interface PresentFailureOptions {
  /** Re-issue the request; offered only when retrying could plausibly succeed. */
  readonly retry?: (() => void) | undefined;
}

/**
 * Show a caught failure as a notice with classified, application-owned copy.
 *
 * @param error - The caught failure, usually a `UserFacingError` from the query layer.
 * @param fallbackTitle - Application-owned copy naming the operation, used only when the failure
 *   carries neither a code nor a usable status.
 * @param options - See {@link PresentFailureOptions}.
 * @returns the notice's id, or an empty string when there was nothing to say.
 */
export function presentFailure(
  error: unknown,
  fallbackTitle: string,
  options: PresentFailureOptions = {},
): string {
  const failure = failurePresentation(error, fallbackTitle);
  // The thing asked for is already true. The refetch after the write shows it.
  if (failure.alreadyDone) return '';
  const destination = failureAction(failure);
  const retry = failure.canRetry ? options.retry : undefined;
  const action = retry
    ? {
        label: 'Try again',
        onSelect: () => {
          dismissNotice(id);
          retry();
        },
      }
    : destination && noticeAction(destination);
  const id = notifyFailure({
    title: failure.title,
    detail: failure.detail,
    action,
    dedupeKey: retry
      ? undefined
      : `failure:${failure.code ?? failure.status ?? 'unknown'}:${failure.title}`,
    // A retry may hold the only remaining File/reference to an interrupted transfer.
    // Keep it reachable until the person retries or dismisses the notice.
    durationMs: retry ? Infinity : undefined,
  });
  return id;
}

/**
 * Show a response the API rejected as a notice.
 *
 * @remarks
 * For a write issued through a bare `fetch`-style client call rather than `useApiMutation`. The
 * status and the problem code are read from the response; its body text is never shown.
 *
 * @param response - The non-`ok` response.
 * @param fallbackTitle - Application-owned copy naming the operation, used only when the response
 *   carries neither a code nor a usable status.
 * @param options - See {@link PresentFailureOptions}.
 * @returns the notice's id.
 */
export async function presentRejectedResponse(
  response: Response,
  fallbackTitle: string,
  options: PresentFailureOptions = {},
): Promise<string> {
  return presentFailure(await readProblemError(response, fallbackTitle), fallbackTitle, options);
}

/** A recovery action in the shape a notice takes. */
function noticeAction(action: FailureAction) {
  return 'href' in action
    ? { label: action.label, href: action.href }
    : {
        label: action.label,
        onSelect: () => {
          window.location.reload();
        },
      };
}
