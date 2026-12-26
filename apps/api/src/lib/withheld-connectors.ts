/** `lib/withheld-connectors` — the connectors this deployment does not offer yet. */
import {
  CONNECTOR_PROVIDER_IDS,
  type ConnectorProviderId,
} from '@docket/connections/provider-catalog-contract';
import { parseWithheldConnectors } from '@docket/identity-access/google-oauth-contract';

import { env } from '../env';

const KNOWN_IDS: ReadonlySet<string> = new Set(CONNECTOR_PROVIDER_IDS);

/**
 * Read the connector ids named by `CONNECTORS_WITHHELD`.
 *
 * @returns the withheld connector ids.
 * @throws {Error} when the setting names an id the provider catalog does not have.
 */
export function withheldConnectors(): readonly ConnectorProviderId[] {
  return parseWithheldConnectors(env.CONNECTORS_WITHHELD).map((id) => {
    if (!KNOWN_IDS.has(id)) {
      throw new Error(`CONNECTORS_WITHHELD names an unknown connector: ${id}`);
    }
    return id as ConnectorProviderId;
  });
}

// A misspelled id would silently offer the connector it was meant to hold back, so the server
// refuses to start instead.
withheldConnectors();
