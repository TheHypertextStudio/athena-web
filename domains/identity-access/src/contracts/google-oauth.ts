/** Google OAuth scopes requested incrementally by each Workspace connector. */
export const GOOGLE_CONNECTOR_SCOPES = {
  calendar: [
    'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
    'https://www.googleapis.com/auth/calendar.events',
  ],
  calendarSourceManagement: ['https://www.googleapis.com/auth/calendar.calendarlist'],
  gtasks: ['https://www.googleapis.com/auth/tasks'],
  /**
   * Metadata only, and deliberately not `drive.readonly`.
   *
   * @remarks
   * Both are Google-restricted scopes carrying the same verification and security-assessment
   * burden, so the choice is about what we must justify holding. Metadata-only reads exactly the
   * fields a preview renders and cannot read file contents at all, which makes "Docket never reads
   * your documents" a true sentence. The cost is thumbnails, which need content scope.
   */
  drive: ['https://www.googleapis.com/auth/drive.metadata.readonly'],
  gmail: ['https://www.googleapis.com/auth/gmail.modify'],
} as const;

/** Parse provider scope storage defensively; Better Auth and providers use commas or spaces. */
export function parseOAuthScopes(raw: string | null | undefined): string[] {
  return (raw ?? '')
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter(Boolean);
}

/**
 * Split the `CONNECTORS_WITHHELD` setting into connector ids.
 *
 * @param raw - The comma-separated setting, or undefined when unset.
 * @returns the trimmed ids without repeats, or an empty list when nothing is withheld.
 */
export function parseWithheldConnectors(raw: string | null | undefined): string[] {
  const ids = (raw ?? '').split(',').map((id) => id.trim());
  return [...new Set(ids.filter(Boolean))];
}

/**
 * Find the withheld connectors that a Google consent request would unlock.
 *
 * @remarks
 * A scope that an offered connector also needs does not count, because refusing it would break
 * that connector.
 *
 * @param requested - The scopes the request asks for.
 * @param withheld - The connector ids this deployment does not offer.
 * @returns the withheld connector ids whose own scopes were requested.
 */
export function withheldConnectorsRequested(
  requested: readonly string[],
  withheld: readonly string[],
): string[] {
  const offered = new Set<string>(
    Object.entries(GOOGLE_CONNECTOR_SCOPES)
      .filter(([connector]) => !withheld.includes(connector))
      .flatMap(([, scopes]) => scopes),
  );
  return withheld.filter((connector) =>
    googleScopesForConnector(connector).some(
      (scope) => requested.includes(scope) && !offered.has(scope),
    ),
  );
}

/** Return incremental Google scopes for one connector, or none for non-Google connectors. */
export function googleScopesForConnector(provider: string): readonly string[] {
  if (!(provider in GOOGLE_CONNECTOR_SCOPES)) return [];
  return GOOGLE_CONNECTOR_SCOPES[provider as keyof typeof GOOGLE_CONNECTOR_SCOPES];
}

/** Return every incremental OAuth scope one connector needs during account linking. */
export function oauthScopesForConnector(provider: string): readonly string[] {
  if (provider === 'linear') return ['read', 'write'];
  return googleScopesForConnector(provider);
}
