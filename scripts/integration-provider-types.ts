/** Helper types for `scripts/integration-providers.ts`. */

/** Optional multi-value credential bundle importer for a provider group. */
export interface ProviderCredentialBundle<TUrls> {
  readonly message: string;
  readonly placeholder: string;
  readonly parse: (raw: string, urls: TUrls) => Record<string, string>;
}
