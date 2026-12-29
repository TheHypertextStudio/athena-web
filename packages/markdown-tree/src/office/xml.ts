/** Pure XML helpers for Office Open XML (`.xlsx`, `.pptx`, `.docx`) archives. */

/** Default maximum uncompressed bytes unpacked for one ZIP entry inside an Office archive. */
export const DEFAULT_MAX_OFFICE_PART_BYTES = 20 * 1024 * 1024;

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/** Decode standard XML named and numeric character references. */
export function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_match, dec: string) => safeCodePoint(parseInt(dec, 10)))
    .replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITY_MAP[entity] ?? entity);
}

/** Read one attribute value from an XML opening tag string. */
export function readXmlAttribute(tag: string, name: string): string | null {
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = pattern.exec(tag);
  if (!match) return null;
  return decodeXmlEntities(match[1] ?? match[2] ?? '');
}

/** Strip XML tags from a markup fragment and decode entities. */
export function stripXmlTags(fragment: string): string {
  return decodeXmlEntities(fragment.replace(/<[^>]*>/g, ''));
}

/** Sort OOXML part names such as `slide2.xml` before `slide10.xml` using trailing digits. */
export function compareNumberedPartNames(a: string, b: string): number {
  const numA = trailingNumber(a);
  const numB = trailingNumber(b);
  if (numA !== null && numB !== null && numA !== numB) return numA - numB;
  return a.localeCompare(b);
}

/** Collect all matching elements' inner XML and opening tag attributes. */
export interface XmlElementMatch {
  readonly openTag: string;
  readonly inner: string;
}

/** Match non-nested elements of a given local or prefixed tag name. */
export function matchXmlElements(xml: string, tagName: string): XmlElementMatch[] {
  const escaped = escapeRegExp(tagName);
  const pattern = new RegExp(`<${escaped}(\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'g');
  const results: XmlElementMatch[] = [];
  let match: RegExpExecArray | null = pattern.exec(xml);
  while (match !== null) {
    results.push({ openTag: match[1] ?? '', inner: match[2] ?? '' });
    match = pattern.exec(xml);
  }
  return results;
}

/** Match either self-closing or paired elements of a given tag name. */
export function matchXmlElementsOrSelfClosing(xml: string, tagName: string): XmlElementMatch[] {
  const escaped = escapeRegExp(tagName);
  const pattern = new RegExp(`<${escaped}(\\s[^>]*)?(?:\\/>|>([\\s\\S]*?)<\\/${escaped}>)`, 'g');
  const results: XmlElementMatch[] = [];
  let match: RegExpExecArray | null = pattern.exec(xml);
  while (match !== null) {
    results.push({ openTag: match[1] ?? '', inner: match[2] ?? '' });
    match = pattern.exec(xml);
  }
  return results;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeCodePoint(code: number): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return '';
  return code === 0 ? '' : String.fromCodePoint(code);
}

function trailingNumber(name: string): number | null {
  const match = /(\d+)(?:\.[^.]+)?$/.exec(name);
  return match ? Number(match[1]) : null;
}
