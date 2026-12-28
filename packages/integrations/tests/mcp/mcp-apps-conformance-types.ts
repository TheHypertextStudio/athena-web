/** Helper provenance types for `mcp-apps-conformance.ts`. */

/** Provenance record for one archived MCP specification file. */
export interface SpecSourceFile {
  url: string;
  version: string;
  sha256: string;
  retrievedAt: string;
}

/** Provenance record for one archived MCP extension specification. */
export interface SpecSourceExtension {
  version: string;
  landingPage: string;
  specFile: string;
  typesFile: string;
}
