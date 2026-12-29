/**
 * `@docket/api` — pure Slack presence constants, emoji validators, and zero-leak error class.
 */
import { SlackApiError } from '@docket/integrations';
import { z } from 'zod';

/** Default Slack status emoji used during Immersive Focus sessions. */
export const DEFAULT_FOCUS_STATUS_EMOJI = ':dart:';

/** Default Slack capture reaction emoji shortcode. */
export const DEFAULT_CAPTURE_EMOJI = 'pushpin';

/** Default Slack status emoji for dated days off (OOO). */
export const DEFAULT_DAY_OFF_STATUS_EMOJI = ':palm_tree:';

/** Default Slack status emoji for saved Places. */
export const DEFAULT_PLACE_STATUS_EMOJI = ':round_pushpin:';

/** Default Slack status emoji for mobile work. */
export const DEFAULT_MOBILE_STATUS_EMOJI = ':iphone:';

/** Closed enum for Focus status detail levels (shared by user limit and org ceiling). */
export const SlackPrivacyLevelSchema = z.enum(['generic', 'project', 'task']);

/** Focus status detail level or org privacy ceiling. */
export type SlackPrivacyLevel = z.infer<typeof SlackPrivacyLevelSchema>;

/** Ordered specificity rank for clamping a user level against an org ceiling. */
export const PRIVACY_RANK: Readonly<Record<SlackPrivacyLevel, number>> = {
  generic: 0,
  project: 1,
  task: 2,
};

const SHORTCODE_PATTERN = /^:?[a-zA-Z0-9_+-]{1,64}:?$/;
const GRAPHEME_SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

function graphemeCount(value: string): number {
  return Array.from(GRAPHEME_SEGMENTER.segment(value)).length;
}

/**
 * Validates any standard or custom Slack capture emoji.
 *
 * @remarks
 * Accepts Slack shortcodes with or without colons (e.g. `pushpin`, `:docket_capture:`) as well
 * as short Unicode emoji strings (e.g. `📌`). Rejects empty values, whitespace, and controls.
 */
export const SlackCaptureEmojiSchema = z
  .string()
  .trim()
  .min(1)
  .max(66)
  .refine((value) => !hasControlOrWhitespace(value), {
    message: 'Emoji cannot contain spaces or control characters.',
  })
  .refine((value) => SHORTCODE_PATTERN.test(value) || graphemeCount(value) <= 8, {
    message: 'Enter a standard or custom Slack emoji.',
  });

/** Stable error codes for {@link SlackPresenceSyncError}. */
export type SlackPresenceErrorCode =
  'slack_disconnected' | 'slack_rate_limited' | 'slack_sync_failed';

/** Application-owned error raised when an outward Slack presence call fails. */
export class SlackPresenceSyncError extends Error {
  /** Closed machine-readable classification (safe for branching). */
  readonly code: SlackPresenceErrorCode;

  /**
   * Create a zero-leak presence sync error.
   *
   * @param code - Closed error classification.
   * @param message - Application-owned message safe for display.
   */
  constructor(code: SlackPresenceErrorCode, message: string) {
    super(message);
    this.name = 'SlackPresenceSyncError';
    this.code = code;
  }
}

/** Clamp a preferred privacy level so it never exceeds `ceiling`. */
export function clampPrivacyLevel(
  preferred: SlackPrivacyLevel,
  ceiling: SlackPrivacyLevel,
): SlackPrivacyLevel {
  return PRIVACY_RANK[preferred] <= PRIVACY_RANK[ceiling] ? preferred : ceiling;
}

/** Normalize a capture reaction emoji shortcode by stripping optional surrounding colons. */
export function normalizeCaptureEmoji(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith(':') && trimmed.endsWith(':') && trimmed.length > 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Normalize a profile status emoji so Slack receives `:shortcode:` format when textual. */
export function normalizeProfileStatusEmoji(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return DEFAULT_FOCUS_STATUS_EMOJI;
  if (/^[a-zA-Z0-9_+-]+$/.test(trimmed)) return `:${trimmed}:`;
  return trimmed;
}

/** Convert any thrown Slack/network error to a zero-leak {@link SlackPresenceSyncError}. */
export function toPresenceSyncError(error: unknown): SlackPresenceSyncError {
  if (error instanceof SlackPresenceSyncError) return error;
  if (error instanceof SlackApiError) {
    if (error.httpStatus === 429 || error.code === 'ratelimited') {
      return new SlackPresenceSyncError(
        'slack_rate_limited',
        'Slack is limiting status updates right now. Try again shortly.',
      );
    }
    if (
      error.code === 'invalid_auth' ||
      error.code === 'token_revoked' ||
      error.code === 'account_inactive' ||
      error.code === 'missing_scope' ||
      error.httpStatus === 401
    ) {
      return new SlackPresenceSyncError(
        'slack_disconnected',
        'Slack disconnected. Reconnect Slack in Settings to resume status sync.',
      );
    }
  }
  return new SlackPresenceSyncError(
    'slack_sync_failed',
    'Could not update your Slack status. Try again.',
  );
}
