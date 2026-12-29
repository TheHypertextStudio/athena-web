/** Strict allowlist converting recognized third-party URLs into isolated embed targets. */
import { matchProviderResourceUrl } from '@docket/connections/resource-contract';
import {
  RESOURCE_PROVIDER_LABEL,
  type ResourceProviderId,
} from '@docket/connections/resource-provider-contract';

/** One approved third-party embed descriptor ready for click-to-load rendering. */
export interface ApprovedEmbed {
  readonly provider: ResourceProviderId;
  readonly providerLabel: string;
  readonly externalUrl: string;
  readonly embedUrl: string;
  readonly host: string;
  readonly aspect: 'video' | 'document';
}

const GOOGLE_EMBED_PATHS: Readonly<Record<string, string>> = {
  document: 'document',
  spreadsheet: 'spreadsheets',
  presentation: 'presentation',
};

/**
 * Resolve an arbitrary URL to an approved, sandboxed embed target, or `null` when it must remain
 * an ordinary outbound link.
 */
export function resolveApprovedEmbed(rawUrl: string): ApprovedEmbed | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const match = matchProviderResourceUrl(rawUrl);
  if (!match) return null;

  const base = {
    provider: match.provider,
    providerLabel: RESOURCE_PROVIDER_LABEL[match.provider],
    externalUrl: rawUrl,
    host: parsed.hostname,
  };

  if (match.provider === 'figma') {
    const embedUrl = `https://www.figma.com/embed?embed_host=docket&url=${encodeURIComponent(rawUrl)}`;
    return { ...base, embedUrl, aspect: 'video' };
  }
  if (match.provider === 'google_drive') {
    const segment = GOOGLE_EMBED_PATHS[match.resourceType];
    if (!segment) return null;
    const embedUrl = `https://docs.google.com/${segment}/d/${encodeURIComponent(match.externalId)}/preview`;
    return { ...base, embedUrl, aspect: 'document' };
  }
  if (match.provider === 'loom') {
    const embedUrl = `https://www.loom.com/embed/${encodeURIComponent(match.externalId)}`;
    return { ...base, embedUrl, aspect: 'video' };
  }
  if (match.provider === 'youtube') {
    const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(match.externalId)}`;
    return { ...base, embedUrl, aspect: 'video' };
  }
  return null;
}
