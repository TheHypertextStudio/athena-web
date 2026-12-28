/**
 * `@docket/auth` — fetch a provider access token for one linked account.
 *
 * @remarks
 * Better Auth's `getAccessToken` selects an account by its own row id. Docket's connectors and
 * calendars know an account by provider and by the provider's own account id (Google's `sub`),
 * so this module turns that pair into the row id before asking Better Auth, which refreshes an
 * expired token through the stored refresh token.
 */

/** Which linked account a token is wanted for. */
export interface LinkedAccountTokenRequest {
  /** The Better Auth social provider id, such as `google`. */
  readonly providerId: string;
  /** The Docket user the account is linked to. */
  readonly userId: string;
  /**
   * The provider's own id for the account. Omitted only when the user has a single account for
   * the provider; several accounts without this id are refused rather than guessed between.
   */
  readonly accountId?: string;
}

/** A linked account row, as Better Auth's internal adapter lists it. */
export interface LinkedAccountRow {
  readonly id: string;
  readonly providerId: string;
  readonly accountId: string;
}

/** The token Better Auth returns for a linked account. */
export interface LinkedAccountToken {
  readonly accessToken?: string | null;
}

/** Account selection passed to {@link LinkedAccountTokenSource.getAccessToken}. */
export interface LinkedAccountTokenSelection {
  readonly accountId: string;
  readonly userId: string;
}

/** The slice of the Better Auth instance the fetcher uses. */
export interface LinkedAccountTokenSource {
  /** List every account linked to a user. */
  findAccounts(userId: string): Promise<readonly LinkedAccountRow[]>;
  /** Better Auth's `getAccessToken`, given the account's row id. */
  getAccessToken(selection: LinkedAccountTokenSelection): Promise<LinkedAccountToken>;
}

/** Thrown when the request names no account, or more than one, for the user. */
export class LinkedAccountNotFoundError extends Error {
  constructor(providerId: string) {
    super(`No single linked ${providerId} account matches the request.`);
    this.name = 'LinkedAccountNotFoundError';
  }
}

/**
 * Pick the one account row a request names.
 *
 * @throws {LinkedAccountNotFoundError} when no row matches, or several do.
 */
export function selectLinkedAccount(
  rows: readonly LinkedAccountRow[],
  request: LinkedAccountTokenRequest,
): LinkedAccountRow {
  const matches = rows.filter(
    (row) =>
      row.providerId === request.providerId &&
      (request.accountId === undefined || row.accountId === request.accountId),
  );
  const [only] = matches;
  if (!only || matches.length > 1) throw new LinkedAccountNotFoundError(request.providerId);
  return only;
}

/**
 * Build the fetcher that resolves a linked account and returns its current access token.
 *
 * @param source - The Better Auth calls the fetcher makes.
 * @returns A fetcher that rejects when the account is missing or the provider refresh fails.
 */
export function createLinkedAccountTokenFetcher(
  source: LinkedAccountTokenSource,
): (request: LinkedAccountTokenRequest) => Promise<LinkedAccountToken> {
  return async (request) => {
    const row = selectLinkedAccount(await source.findAccounts(request.userId), request);
    return source.getAccessToken({ accountId: row.id, userId: request.userId });
  };
}
