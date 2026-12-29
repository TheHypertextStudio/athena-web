/**
 * `@docket/api` — untrusted-content wrappers and fail-closed Phase 4 guards for Slack payloads.
 *
 * @remarks
 * Every message, thread reply, channel name, and snippet fetched from Slack is third-party text
 * rather than principal instruction. This module neutralizes Slack broadcast/control syntax and
 * invisible spoofing characters before delegating provenance delimiting to
 * {@link markProvenance}.
 */
import { markProvenance } from '../agent/provenance';

/** Maximum character length admitted inside one wrapped Slack untrusted envelope by default. */
export const DEFAULT_MAX_SLACK_CONTENT_CHARS = 20_000;

/** Provenance metadata attached to an untrusted Slack payload envelope. */
export interface SlackUntrustedMetadata {
  /** Slack workspace identifier (`T…`). */
  readonly teamId: string;
  /** Slack channel identifier (`C…`, `G…`, `D…`). */
  readonly channelId: string;
  /** Slack message timestamp identifier, when known. */
  readonly messageTs?: string;
  /** Parent thread timestamp identifier, when inside a thread. */
  readonly threadTs?: string;
  /** Slack author user identifier (`U…`, `W…`), when known. */
  readonly authorId?: string;
  /** Display channel name without leading `#`, when known. */
  readonly channelName?: string;
}

/** Optional formatting bounds for {@link wrapUntrustedSlackContent}. */
export interface WrapUntrustedSlackOptions {
  /** Maximum characters kept from the cleaned Slack body before appending a truncation notice. */
  readonly maxChars?: number;
}

/** Guard input describing whether the Slack external-agent surface is enabled. */
export interface SlackAgentSurfaceGuardState {
  /** External agent surface identifier. */
  readonly provider: 'slack';
  /** Publisher wiring state; must remain `'disabled'` during Phases 1–3. */
  readonly publisherState: 'disabled' | 'enabled';
}

// ASCII C0 controls (except \t and \n) plus DEL.
// eslint-disable-next-line no-control-regex -- intentionally strips raw control bytes from untrusted Slack input
const DISALLOWED_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

// Zero-width joiners/spaces, BOM, and bidirectional isolate/override controls that spoof text or split tags.
const INVISIBLE_SPOOFING_CHARS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

// Slack special control tokens such as <!here>, <!channel|channel>, <!everyone>, <!subteam^S123|@eng>, <!date^...>.
const SLACK_BROADCAST_TOKEN = /<!(here|channel|everyone)(?:\|[^>]*)?>/gi;
const SLACK_SUBTEAM_TOKEN = /<!subteam\^[^|>]+(?:\|([^>]*))?>/gi;
const SLACK_DATE_TOKEN = /<!date\^[^|>]+(?:\|([^>]*))?>/gi;

// Whitespace-padded variants of the provenance envelope tag that could sneak past a tight regex.
const PADDED_PROVENANCE_TAG = /<\s*(\/?)\s*docket\s*:\s*external/gi;

function sanitizeMetadataToken(value: string): string {
  return value
    .replaceAll(DISALLOWED_CONTROL_CHARS, '')
    .replaceAll(INVISIBLE_SPOOFING_CHARS, '')
    .replaceAll(/["'<>]/g, '')
    .trim();
}

function buildSlackOrigin(metadata: SlackUntrustedMetadata): string {
  const parts = [
    `slack:${sanitizeMetadataToken(metadata.teamId)}/${sanitizeMetadataToken(metadata.channelId)}`,
  ];
  if (metadata.channelName) parts.push(`channel=${sanitizeMetadataToken(metadata.channelName)}`);
  if (metadata.threadTs) parts.push(`thread=${sanitizeMetadataToken(metadata.threadTs)}`);
  if (metadata.messageTs) parts.push(`ts=${sanitizeMetadataToken(metadata.messageTs)}`);
  if (metadata.authorId) parts.push(`author=${sanitizeMetadataToken(metadata.authorId)}`);
  return parts.join(' ');
}

/**
 * Strip invisible spoofing controls and neutralize active Slack broadcast/control tokens.
 *
 * @remarks
 * Invisible zero-width characters are removed first so attackers cannot split a closing
 * `</docket:external>` tag or a `<!channel>` token to slip past downstream checks.
 *
 * @param input - Raw text received from a Slack payload.
 * @returns Text with control characters removed and active Slack control tokens neutralized.
 */
export function stripSlackControlTokens(input: string): string {
  return input
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .replaceAll(DISALLOWED_CONTROL_CHARS, '')
    .replaceAll(INVISIBLE_SPOOFING_CHARS, '')
    .replaceAll(SLACK_BROADCAST_TOKEN, (_match, target: string) => `[${target.toLowerCase()}]`)
    .replaceAll(SLACK_SUBTEAM_TOKEN, (_match, label: string | undefined) =>
      label && label.trim().length > 0 ? `[${label.trim()}]` : '[subteam]',
    )
    .replaceAll(SLACK_DATE_TOKEN, (_match, fallback: string | undefined) =>
      fallback && fallback.trim().length > 0 ? fallback.trim() : '[date]',
    )
    .replaceAll(PADDED_PROVENANCE_TAG, (_match, slash: string) =>
      slash ? '(/docket:external' : '(docket:external',
    );
}

/**
 * Escape untrusted Slack text so it cannot inject `mrkdwn` links, mentions, or markup tags.
 *
 * @param input - Raw text from Slack.
 * @returns Escaped string safe for plain display or Slack Block Kit `mrkdwn` interpolation.
 */
export function sanitizeSlackMrkdwn(input: string): string {
  return stripSlackControlTokens(input)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Wrap fetched Slack text inside Docket's standard untrusted provenance envelope.
 *
 * @remarks
 * Strips control tokens before calling {@link markProvenance} so zero-width characters cannot
 * split envelope closing tags, and bounds output to `maxChars` with an explicit truncation notice.
 *
 * @param text - Raw message, thread reply, or snippet text from Slack.
 * @param metadata - Channel, message, thread, and author provenance identifiers.
 * @param options - Optional bounding configuration.
 * @returns Provenance-wrapped text safe to pass as untrusted context.
 */
export function wrapUntrustedSlackContent(
  text: string,
  metadata: SlackUntrustedMetadata,
  options: WrapUntrustedSlackOptions = {},
): string {
  const maxChars = options.maxChars ?? DEFAULT_MAX_SLACK_CONTENT_CHARS;
  const cleaned = stripSlackControlTokens(text);
  const bounded =
    cleaned.length > maxChars
      ? `${cleaned.slice(0, maxChars)}\n[truncated at ${String(maxChars)} characters]`
      : cleaned;
  return markProvenance(bounded, 'external_agent', buildSlackOrigin(metadata));
}

/**
 * Assert that the Slack external-agent surface remains fail-closed during Phases 1–3.
 *
 * @param state - Guard state describing the Slack publisher registration.
 * @throws {Error} When the Slack external-agent publisher is marked enabled.
 */
export function assertSlackAgentSurfaceDisabled(state: SlackAgentSurfaceGuardState): void {
  if (state.publisherState !== 'disabled') {
    throw new Error('Slack external agent surface must remain disabled until Phase 4.');
  }
}

/**
 * Identify the exact fail-closed error emitted by `disabledPublisher('slack')`.
 *
 * @param error - Unknown rejection value from `publishExternalAgentOutput`.
 * @returns `true` when the error proves Slack external-agent publication is disabled.
 */
export function isSlackPublisherDisabledError(error: unknown): boolean {
  return (
    error instanceof Error && error.message === 'slack external agent publication is not enabled.'
  );
}
