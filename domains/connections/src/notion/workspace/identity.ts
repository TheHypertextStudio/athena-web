/** Normalize the two documented UUID spellings without rewriting opaque property/cursor IDs. */
export function normalizeNotionId(value: string): string {
  const hex = value.replaceAll('-', '');
  if (!/^[a-fA-F0-9]{32}$/.test(hex)) return value;
  const id = hex.toLowerCase();
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
}

/** Compare stable identifiers independently of locale or installed ICU versions. */
export function compareNotionIds(one: string, two: string): number {
  return one < two ? -1 : one > two ? 1 : 0;
}
