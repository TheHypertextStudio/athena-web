/**
 * `@docket/integrations` — `@slack/web-api` option, error-mapping, and wire-encoding helpers.
 */
import {
  ErrorCode,
  LogLevel,
  type CanvasesEditArguments,
  type FetchFunction,
  type WebAPIHTTPError,
  type WebAPIPlatformError,
  type WebAPIRateLimitedError,
  type WebAPIRequestError,
  type WebClientOptions,
} from '@slack/web-api';

import type { HttpClient } from './http';
import { defaultHttpClient } from './http';
import { asRecord, str } from './json';
import {
  SLACK_API_BASE,
  SlackApiError,
  type SlackCanvasChange,
  type SlackEventAuthorization,
  type SlackResponseMetadata,
  type SlackThreadMessage,
} from './slack-client-types';

/** Encoded canvas edit entry accepted by `@slack/web-api`. */
export type SdkCanvasChange = CanvasesEditArguments['changes'][number];

/** Optional thread-reply fields accepted by `chat.postMessage`. */
export interface SdkThreadReplyArgs {
  readonly thread_ts?: string;
  readonly reply_broadcast?: boolean;
}

/** Minimal pagination metadata read from Slack list responses. */
export interface SdkResponseMetadata {
  readonly next_cursor?: string;
}

/** Build `WebClientOptions` wired to native or injected {@link HttpClient} with zero retries. */
export function buildWebClientOptions(apiBase?: string, http?: HttpClient): WebClientOptions {
  const normalizedBase = (apiBase ?? SLACK_API_BASE).replace(/\/$/, '');
  return {
    slackApiUrl: `${normalizedBase}/`,
    retryConfig: { retries: 0 },
    rejectRateLimitedCalls: true,
    logLevel: LogLevel.ERROR,
    fetch: toWebClientFetch(http ?? defaultHttpClient),
  };
}

/** Build thread/broadcast parameters compatible with `ChatPostMessageArguments`. */
export function buildThreadReplyArgs(
  threadTs: string | undefined,
  replyBroadcast: boolean | undefined,
): SdkThreadReplyArgs {
  if (!threadTs) {
    return replyBroadcast === false ? { reply_broadcast: false } : {};
  }
  return {
    thread_ts: threadTs,
    ...(replyBroadcast !== undefined ? { reply_broadcast: replyBroadcast } : {}),
  };
}

/** Map any error thrown by `@slack/web-api` into a zero-leak {@link SlackApiError}. */
export function mapSlackError(method: string, error: unknown): SlackApiError {
  if (error instanceof SlackApiError) return error;
  if (hasErrorCode(error)) {
    switch (error.code) {
      case ErrorCode.PlatformError:
        return mapPlatformError(method, error);
      case ErrorCode.RateLimitedError:
        return mapRateLimitError(method, error);
      case ErrorCode.HTTPError:
        return mapHttpError(method, error);
      case ErrorCode.RequestError:
        return new SlackApiError(method, 'request_error', 0, null);
    }
  }
  return new SlackApiError(method, 'request_error', 0, null);
}

/** Extract `next_cursor` metadata from a Slack list response when non-empty. */
export function extractNextCursor(
  metadata: SdkResponseMetadata | undefined,
): SlackResponseMetadata | undefined {
  const cursor = metadata?.next_cursor;
  return typeof cursor === 'string' && cursor.length > 0 ? { nextCursor: cursor } : undefined;
}

/** Normalize one raw Slack message entry from `conversations.replies`. */
export function toThreadMessage(raw: unknown): SlackThreadMessage | null {
  const record = asRecord(raw);
  const ts = str(record, 'ts');
  if (!record || !ts) return null;
  const threadTs = str(record, 'thread_ts');
  const user = str(record, 'user');
  const botId = str(record, 'bot_id');
  return {
    ts,
    text: str(record, 'text') ?? '',
    ...(threadTs ? { threadTs } : {}),
    ...(user ? { user } : {}),
    ...(botId ? { botId } : {}),
  };
}

/** Normalize one raw entry from `apps.event.authorizations.list`. */
export function toAuthorization(raw: unknown): SlackEventAuthorization | null {
  const record = asRecord(raw);
  if (!record) return null;
  return {
    enterpriseId: str(record, 'enterprise_id') ?? null,
    teamId: str(record, 'team_id') ?? null,
    userId: str(record, 'user_id') ?? null,
    isBot: record['is_bot'] === true,
    isEnterpriseInstall: record['is_enterprise_install'] === true,
  };
}

/** Encode a camelCase {@link SlackCanvasChange} into `@slack/web-api`'s wire shape. */
export function encodeCanvasChange(change: SlackCanvasChange): SdkCanvasChange {
  switch (change.operation) {
    case 'insert_after':
    case 'insert_before':
      return {
        operation: change.operation,
        section_id: change.sectionId,
        document_content: change.documentContent,
      };
    case 'insert_at_start':
    case 'insert_at_end':
      return {
        operation: change.operation,
        document_content: change.documentContent,
      };
    case 'replace':
      return {
        operation: 'replace',
        ...(change.sectionId ? { section_id: change.sectionId } : {}),
        document_content: change.documentContent,
      };
    case 'delete':
      return {
        operation: 'delete',
        section_id: change.sectionId,
      };
  }
}

function toWebClientFetch(http: HttpClient): FetchFunction {
  return (url, init) => http(typeof url === 'string' ? url : url.toString(), init);
}

function parseRetryAfter(raw: string | number | undefined): number | null {
  if (raw === undefined) return null;
  const parsed = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function mapPlatformError(method: string, err: WebAPIPlatformError): SlackApiError {
  const rawCode = err.data.error;
  const code = typeof rawCode === 'string' && rawCode.length > 0 ? rawCode : 'platform_error';
  const retryAfter = parseRetryAfter(err.data.response_metadata?.retryAfter);
  return new SlackApiError(method, code, 200, retryAfter);
}

function mapRateLimitError(method: string, err: WebAPIRateLimitedError): SlackApiError {
  return new SlackApiError(method, 'ratelimited', 429, parseRetryAfter(err.retryAfter));
}

function mapHttpError(method: string, err: WebAPIHTTPError): SlackApiError {
  const bodyRecord = asRecord(err.body);
  const code = str(bodyRecord, 'error') ?? `http_${String(err.statusCode)}`;
  const headerValue = err.headers['retry-after'];
  return new SlackApiError(method, code, err.statusCode, parseRetryAfter(headerValue));
}

function hasErrorCode(
  error: unknown,
): error is WebAPIPlatformError | WebAPIRateLimitedError | WebAPIHTTPError | WebAPIRequestError {
  return typeof error === 'object' && error !== null && 'code' in error;
}
