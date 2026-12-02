/**
 * `@docket/athena` — shared schema-conversion error and label formatting helpers.
 *
 * Leaf module shared by `from-zod` and `from-mcp` so both schema converters report
 * unsupported constructs and derive human-readable field labels identically without
 * depending on each other.
 */

/** Thrown when a schema contains a construct no elicitation control can render. */
export class UnsupportedElicitationSchemaError extends Error {
  /** The offending schema's own type tag, for the operator reading the log. */
  readonly schemaType: string;
  /** Dotted path to the offending node inside the schema being converted. */
  readonly path: string;

  /**
   * Construct an error naming the unsupported schema kind and its location.
   *
   * @param schemaType - The schema type tag that has no control.
   * @param path - Dotted path to the offending node.
   */
  constructor(schemaType: string, path: string) {
    super(
      `No elicitation control can represent a "${schemaType}" schema` +
        (path ? ` at "${path}"` : ''),
    );
    this.name = 'UnsupportedElicitationSchemaError';
    this.schemaType = schemaType;
    this.path = path;
  }
}

/**
 * Turn a snake_case, kebab-case, or camelCase identifier into a sentence-cased label.
 *
 * @param key - Raw schema property or enum key.
 * @returns A readable label, falling back to `key` if normalization leaves it empty.
 */
export function titleize(key: string): string {
  const spaced = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
  if (spaced.length === 0) return key;
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
