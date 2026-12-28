/** Helper types for `integrations-sync.test.ts`. */

/** Directory entry returned by the integrations catalog endpoint. */
export interface DirectoryProviderRes {
  provider: string;
  name: string;
  pattern: string;
  roles: string[];
  category: string;
  syncable: boolean;
}

/** Connection metadata returned on an integration state response. */
export interface IntegrationConnectionRes {
  account?: string;
}

/** Provenance metadata returned on an imported task. */
export interface ImportedTaskProvenance {
  source: string;
  sourceIntegrationId: string | null;
  externalId: string | null;
  externalUrl: string | null;
  syncMode: string;
}

/** Team mapping entry inside an integration config payload. */
export interface TeamMappingRes {
  externalTeamId: string;
  teamId: string;
}

/** Config body returned on an integration config response. */
export interface ConfigBodyRes {
  teamMappings?: TeamMappingRes[];
}
