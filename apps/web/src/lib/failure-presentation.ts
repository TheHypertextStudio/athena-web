/**
 * Turn a structured failure into what a person should be told, and what they can do about it.
 *
 * @remarks
 * A failure is told in two parts. The title is the sentence the operation already chose ("Could not
 * rename the task."), so the person knows what did not happen. The detail is why, and only when the
 * answer helps: a refusal with a specific code says its reason, while a catch-all code such as
 * `conflict` or `internal` adds nothing, so there is no detail at all. The catalog's generic
 * sentences are for the public `/problems` pages and MCP clients, never a substitute for the
 * operation's own.
 *
 * Nothing here reads server prose. The Problem `title`/`detail` stay unread as
 * `docs/engineering/specs/data-layer.md` §2.7 requires; the branch is on `code` and `status`.
 *
 * An action is offered only when it leads somewhere that changes the outcome. There is no "go back
 * to Docket" link: the person is already in Docket.
 */
import { PROBLEM_CATALOG, type ProblemCode, type ProblemRecovery } from './contracts/errors';
import { fieldReason } from './field-reason';
import {
  ApiRequestError,
  ContractMismatchError,
  isWorthRetrying,
  OfflineError,
} from './query-core';
import { readProblemError, toUserFacingError, UserFacingError, userErrorMessage } from './problem';

/** The kind of glyph a failure state should wear, chosen with the copy rather than at the callsite. */
export type FailureIcon = 'offline' | 'retry' | 'permission' | 'billing' | 'identity' | 'missing';

/** What to show for one failure, and which action can resolve it. */
export interface FailurePresentation {
  /** What did not happen, as a short application-owned sentence. */
  readonly title: string;
  /** Why, when knowing why helps. */
  readonly detail?: string | undefined;
  /** The kind of action that resolves it. */
  readonly recovery: ProblemRecovery;
  /** Whether retrying the same request could plausibly succeed. */
  readonly canRetry: boolean;
  /** Which glyph reads as this kind of failure. */
  readonly icon: FailureIcon;
  /** The stable code, when the response carried one. */
  readonly code?: ProblemCode | undefined;
  /** The HTTP status, or 0 when no response arrived. */
  readonly status?: number | undefined;
  /** The workspace the failed request was about, for links into its settings. */
  readonly organizationId?: string | undefined;
  /** Whether only loading the current app can fix it. */
  readonly needsReload?: boolean | undefined;
  /** Whether what was asked for is already true, so there is nothing to say. */
  readonly alreadyDone?: boolean | undefined;
}

/** The glyph each recovery verb implies. */
const RECOVERY_ICON: Record<ProblemRecovery, FailureIcon> = {
  retry: 'retry',
  sign_in: 'identity',
  reauthenticate: 'identity',
  review: 'permission',
  billing: 'billing',
  reconnect: 'retry',
  return: 'missing',
};

/** Codes too general to explain anything. The operation's own sentence stands alone. */
const NO_REASON: ReadonlySet<ProblemCode> = new Set<ProblemCode>([
  'conflict',
  'idempotency_key_reuse',
  'internal',
  'method_not_allowed',
  'not_acceptable',
  'unauthorized',
  'unsupported_api_version',
  'validation_error',
]);

/** Reasons that read better to a person in the app than the catalog's public title. */
const REASONS: Partial<Record<ProblemCode, string>> = {
  lattice_unavailable:
    'Your Lattice computer is unavailable. Wake the computer or reconnect Lovelace in Settings.',
  not_found: 'The item may have been deleted.',
  rate_limited: 'Too many tries. Try again shortly.',
};

/** The reason to show under the operation's sentence, if the code has one worth reading. */
function reasonFor(code: ProblemCode): string | undefined {
  if (NO_REASON.has(code)) return undefined;
  return REASONS[code] ?? PROBLEM_CATALOG[code].title;
}

/**
 * Describe a failure that carries a stable code.
 *
 * @remarks
 * `canRetry` comes from {@link isWorthRetrying}, not from the catalog's `recovery` verb.
 * `precondition_failed` and `idempotency_key_reuse` both carry `'retry'`, but neither can succeed by
 * re-issuing the identical request, and offering the button loops the person.
 */
function fromCode(code: ProblemCode, title: string, error: unknown): FailurePresentation {
  const definition = PROBLEM_CATALOG[code];
  const rejected = error instanceof UserFacingError ? fieldReason(error.fieldErrors) : undefined;
  return {
    title,
    detail: rejected ?? reasonFor(code),
    recovery: definition.recovery,
    canRetry: isWorthRetrying(error),
    icon: RECOVERY_ICON[definition.recovery],
    code,
    status: definition.status,
    ...(code === 'already_done' ? { alreadyDone: true } : {}),
  };
}

/**
 * Describe a failure specifically enough to act on.
 *
 * @param error - The caught failure, usually a {@link UserFacingError} from the query layer.
 * @param fallbackTitle - Application-owned copy naming the operation, used when the failure does not
 *   carry its own.
 * @returns what to tell the person, and which recovery action applies.
 */
export function failurePresentation(error: unknown, fallbackTitle: string): FailurePresentation {
  if (error instanceof OfflineError) {
    return {
      title: "You're offline.",
      recovery: 'retry',
      canRetry: true,
      icon: 'offline',
      status: 0,
    };
  }
  // The server answered and this page could not read it, so the page is out of date.
  if (error instanceof ContractMismatchError) {
    return {
      title: 'Reload Docket to continue.',
      recovery: 'return',
      canRetry: false,
      icon: 'missing',
      status: 0,
      needsReload: true,
    };
  }
  const structured = toUserFacingError(error, fallbackTitle);
  const title = userErrorMessage(error, fallbackTitle);
  const { code, status } = structured;
  const organizationId = error instanceof ApiRequestError ? error.organizationId : undefined;
  if (code !== undefined) {
    // The response's own status wins where it exists; otherwise the catalog's canonical one stands.
    return {
      ...fromCode(code, title, error),
      ...(status === undefined ? {} : { status }),
      ...(organizationId ? { organizationId } : {}),
    };
  }
  if (status === 0) {
    return {
      title,
      detail: "Can't reach Docket.",
      recovery: 'retry',
      canRetry: true,
      icon: 'offline',
      status,
    };
  }
  return {
    title,
    recovery: 'retry',
    canRetry: isWorthRetrying(error),
    icon: 'retry',
    ...(status === undefined ? {} : { status }),
  };
}

/**
 * One line for a surface that has room for a single message: what did not happen, then why.
 *
 * @param error - The caught failure.
 * @param sentence - Application-owned copy saying what did not happen.
 * @returns the sentence, followed by the reason when there is one worth reading.
 */
export function failureSentence(error: unknown, sentence: string): string {
  if (error instanceof OfflineError) return `${sentence} You're offline.`;
  if (error instanceof ContractMismatchError) return `${sentence} Reload Docket to continue.`;
  const { detail } = failurePresentation(error, sentence);
  return detail ? `${sentence} ${detail}` : sentence;
}

/**
 * What a surface holding one line says about a failure: the sentence the failed operation chose,
 * or `fallback` when it chose none, then why.
 *
 * @param error - The caught failure.
 * @param fallback - Application-owned copy naming what did not happen.
 * @returns one line to show.
 */
export function failureMessage(error: unknown, fallback: string): string {
  return failureSentence(error, userErrorMessage(error, fallback));
}

/**
 * What a surface holding one line says about a response the API rejected.
 *
 * @param response - The non-`ok` response. Its body text is never shown.
 * @param sentence - Application-owned copy saying what did not happen.
 * @returns the sentence, followed by the reason when there is one worth reading.
 */
export async function rejectedMessage(response: Response, sentence: string): Promise<string> {
  return failureSentence(await readProblemError(response, sentence), sentence);
}

/**
 * What a create form says when something threw, which differs once the record exists.
 *
 * @param error - The caught failure.
 * @param noun - The kind of record, in the workspace's own word.
 * @param created - Whether the server already accepted the record.
 * @returns one line to show.
 */
export function creationFailureMessage(error: unknown, noun: string, created: boolean): string {
  return failureMessage(
    error,
    created
      ? `The ${noun} was created, but a later step did not finish.`
      : `The ${noun} was not created.`,
  );
}

/** What a failure that retrying cannot fix offers instead. */
export type FailureAction =
  | { readonly label: string; readonly href: string }
  | { readonly label: string; readonly reload: true };

/** The connections page of the workspace in question, or the person's own. */
function connectionsHref(failure: FailurePresentation): string {
  return failure.organizationId
    ? `/orgs/${failure.organizationId}/settings/connections`
    : '/settings/connections';
}

/** Failures settled on the connected accounts page. */
const ACCOUNT_CODES: ReadonlySet<ProblemCode> = new Set<ProblemCode>([
  'provider_account_unlinked',
  'account_selection_required',
  'external_identity_mismatch',
  'identity_in_use',
]);

/** Where each recovery verb leads, for the verbs that lead anywhere. */
const RECOVERY_DESTINATION: Partial<
  Record<ProblemRecovery, (failure: FailurePresentation) => FailureAction>
> = {
  sign_in: () => ({ label: 'Sign in', href: '/sign-in' }),
  reauthenticate: () => ({ label: 'Sign in again', href: '/sign-in' }),
  billing: ({ organizationId }) =>
    organizationId
      ? { label: 'Open billing', href: `/orgs/${organizationId}/settings/billing` }
      : { label: 'View Docket Pro', href: '/pricing' },
  reconnect: (failure) => ({ label: 'Open connections', href: connectionsHref(failure) }),
};

/**
 * The action that can resolve a failure the same request cannot.
 *
 * @remarks
 * Retrying has its own control, so this returns nothing for it. It also returns nothing when there
 * is nowhere useful to send someone.
 *
 * @param failure - The described failure.
 * @returns the action to offer, if there is one.
 */
export function failureAction(failure: FailurePresentation): FailureAction | undefined {
  if (failure.needsReload) return { label: 'Reload', reload: true };
  if (failure.canRetry) return undefined;
  if (failure.code && ACCOUNT_CODES.has(failure.code)) {
    return { label: 'Open connected accounts', href: '/settings/connected-accounts' };
  }
  return RECOVERY_DESTINATION[failure.recovery]?.(failure);
}
