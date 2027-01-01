/**
 * `@docket/integrations` — types, official Slack SDK re-exports, and error class for the Slack Web API client.
 */
import type { AnyBlock, LinkUnfurls, MessageAttachment, View } from '@slack/types';
import type { HttpClient } from './http';

export type {
  ActionsBlock,
  ActionsBlockElement,
  AnyBlock,
  Block,
  Button,
  Checkboxes,
  ContextBlock,
  ContextBlockElement,
  Datepicker,
  DividerBlock,
  HeaderBlock,
  HomeView,
  InputBlock,
  InputBlockElement,
  KnownBlock,
  LinkUnfurls,
  MessageAttachment,
  ModalView,
  MrkdwnElement,
  Option,
  Overflow,
  PlainTextElement,
  PlainTextInput,
  PlainTextOption,
  SectionBlock,
  SectionBlockAccessory,
  StaticSelect,
  TextObject,
  UsersSelect,
  View,
} from '@slack/types';
export {
  ErrorCode,
  LogLevel,
  WebClient,
  type FetchFunction,
  type OauthV2AccessResponse,
  type WebAPICallResult,
  type WebClientOptions,
} from '@slack/web-api';

/** Default Slack Web API base URL. */
export const SLACK_API_BASE = 'https://slack.com/api';

/** A Slack Block Kit object payload backed by `@slack/types`. */
export type SlackBlock = AnyBlock;

/** A Slack modal, App Home, or workflow-step view payload backed by `@slack/types`. */
export type SlackViewPayload = View;

/** A single link unfurl attachment payload keyed by URL in `chat.unfurl`. */
export type SlackUnfurlPayload = MessageAttachment;

/** Map of URLs to link unfurl payloads for `chat.unfurl`. */
export type SlackLinkUnfurls = LinkUnfurls;

const SLACK_AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_auth',
  'token_revoked',
  'account_inactive',
  'not_authed',
  'missing_scope',
  'token_expired',
]);

/** Error thrown when Slack rejects a Web API request or returns an unexpected response. */
export class SlackApiError extends Error {
  /** Machine-readable Slack error code when present (never shown verbatim to end users). */
  readonly code: string;
  /** HTTP response status code (`0` when the request failed before receiving a response). */
  readonly httpStatus: number;
  /** Parsed `Retry-After` delay in seconds when Slack rate-limits a call. */
  readonly retryAfterSeconds: number | null;

  constructor(
    method: string,
    code: string,
    httpStatus: number,
    retryAfterSeconds: number | null = null,
  ) {
    super(`Slack API request failed for ${method}.`);
    this.name = 'SlackApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** Whether an error indicates revoked, expired, missing, or unauthorized Slack credentials. */
export function isSlackAuthError(error: unknown): error is SlackApiError {
  return (
    error instanceof SlackApiError &&
    (error.httpStatus === 401 || SLACK_AUTH_ERROR_CODES.has(error.code))
  );
}

/** Whether an error indicates Slack rate-limiting (`429` or `ratelimited`). */
export function isSlackRateLimitError(error: unknown): error is SlackApiError {
  return (
    error instanceof SlackApiError && (error.httpStatus === 429 || error.code === 'ratelimited')
  );
}

/** Input for `exchangeSlackOAuthCode`. */
export interface SlackOAuthExchangeInput {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly code: string;
  readonly redirectUri: string;
  readonly apiBase?: string;
  readonly http?: HttpClient;
}

/** Input for `chat.postMessage`. */
export interface SlackPostMessageInput {
  readonly channel: string;
  readonly text: string;
  readonly threadTs?: string;
  readonly replyBroadcast?: boolean;
  readonly blocks?: readonly SlackBlock[];
  readonly unfurlLinks?: boolean;
  readonly unfurlMedia?: boolean;
}

/** Output for `chat.postMessage`. */
export interface SlackPostMessageOutput {
  readonly ok: true;
  readonly channel: string;
  readonly ts: string;
}

/** Input for `chat.update`. */
export interface SlackUpdateMessageInput {
  readonly channel: string;
  readonly ts: string;
  readonly text: string;
  readonly blocks?: readonly SlackBlock[];
}

/** Output for `chat.update`. */
export interface SlackUpdateMessageOutput {
  readonly ok: true;
  readonly channel: string;
  readonly ts: string;
}

/** Input for `chat.postEphemeral`. */
export interface SlackPostEphemeralInput {
  readonly channel: string;
  readonly user: string;
  readonly text: string;
  readonly threadTs?: string;
  readonly blocks?: readonly SlackBlock[];
}

/** Output for `chat.postEphemeral`. */
export interface SlackPostEphemeralOutput {
  readonly ok: true;
  readonly messageTs: string;
}

/** Input for `reactions.add`. */
export interface SlackReactionAddInput {
  readonly channel: string;
  readonly timestamp: string;
  readonly name: string;
}

/** Input for `chat.getPermalink`. */
export interface SlackGetPermalinkInput {
  readonly channel: string;
  readonly messageTs: string;
}

/** The web address of one message. */
export interface SlackPermalinkOutput {
  readonly ok: true;
  readonly permalink: string;
}

/** Standard `{ ok: true }` acknowledgement output. */
export interface SlackOkOutput {
  readonly ok: true;
}

/** Input for `views.open`. */
export interface SlackViewsOpenInput {
  readonly triggerId: string;
  readonly view: SlackViewPayload;
}

/** Input for `views.publish`. */
export interface SlackViewsPublishInput {
  readonly userId: string;
  readonly view: SlackViewPayload;
}

/** Returned Slack view descriptor. */
export interface SlackViewDescriptor {
  readonly id: string;
  readonly type: string;
}

/** Output for `views.open` and `views.publish`. */
export interface SlackViewOutput {
  readonly ok: true;
  readonly view: SlackViewDescriptor;
}

/** Input for `chat.unfurl`. */
export interface SlackChatUnfurlInput {
  readonly channel: string;
  readonly ts: string;
  readonly unfurls: SlackLinkUnfurls;
  readonly userAuthRequired?: boolean;
  readonly userAuthMessage?: string;
}

/** Fields updated by `users.profile.set`. */
export interface SlackUserProfileFields {
  readonly statusText: string;
  readonly statusEmoji: string;
  readonly statusExpiration: number;
}

/** Input for `users.profile.set`. */
export interface SlackUsersProfileSetInput {
  readonly profile: SlackUserProfileFields;
  readonly user?: string;
}

/** Input for `dnd.setSnooze`. */
export interface SlackDndSetSnoozeInput {
  readonly numMinutes: number;
}

/** Output for `dnd.setSnooze`. */
export interface SlackDndSnoozeOutput {
  readonly ok: true;
  readonly snoozeEnabled: boolean;
  readonly snoozeRemaining: number;
}

/** Input for `conversations.replies`. */
export interface SlackConversationsRepliesInput {
  readonly channel: string;
  readonly ts: string;
  readonly cursor?: string;
  readonly limit?: number;
}

/** Minimal normalized Slack message returned by `conversations.replies`. */
export interface SlackThreadMessage {
  readonly ts: string;
  readonly threadTs?: string;
  readonly user?: string;
  readonly botId?: string;
  readonly text: string;
}

/** Pagination metadata returned by Slack list endpoints. */
export interface SlackResponseMetadata {
  readonly nextCursor?: string;
}

/** Output for `conversations.replies`. */
export interface SlackConversationsRepliesOutput {
  readonly ok: true;
  readonly messages: readonly SlackThreadMessage[];
  readonly hasMore: boolean;
  readonly responseMetadata?: SlackResponseMetadata;
}

/** Markdown document content for `canvases.create` and `canvases.edit`. */
export interface SlackCanvasDocumentContent {
  readonly type: 'markdown';
  readonly markdown: string;
}

/** Input for `canvases.create`. */
export interface SlackCanvasesCreateInput {
  readonly title?: string;
  readonly documentContent?: SlackCanvasDocumentContent;
}

/** Output for `canvases.create`. */
export interface SlackCanvasesCreateOutput {
  readonly ok: true;
  readonly canvasId: string;
}

/** Canvas edit inserting content relative to an existing section. */
export interface SlackCanvasRelativeChange {
  readonly operation: 'insert_after' | 'insert_before';
  readonly sectionId: string;
  readonly documentContent: SlackCanvasDocumentContent;
}

/** Canvas edit inserting content at the start or end of a canvas. */
export interface SlackCanvasBoundaryChange {
  readonly operation: 'insert_at_start' | 'insert_at_end';
  readonly documentContent: SlackCanvasDocumentContent;
}

/** Canvas edit replacing an entire canvas or a targeted section. */
export interface SlackCanvasReplaceChange {
  readonly operation: 'replace';
  readonly sectionId?: string;
  readonly documentContent: SlackCanvasDocumentContent;
}

/** Canvas edit deleting a targeted section. */
export interface SlackCanvasDeleteChange {
  readonly operation: 'delete';
  readonly sectionId: string;
}

/** One atomic edit operation for `canvases.edit`. */
export type SlackCanvasChange =
  | SlackCanvasRelativeChange
  | SlackCanvasBoundaryChange
  | SlackCanvasReplaceChange
  | SlackCanvasDeleteChange;

/** Input for `canvases.edit`. */
export interface SlackCanvasesEditInput {
  readonly canvasId: string;
  readonly changes: readonly SlackCanvasChange[];
}

/** Input for `apps.event.authorizations.list`. */
export interface SlackEventAuthorizationsListInput {
  readonly eventContext: string;
  readonly cursor?: string;
  readonly limit?: number;
}

/** One workspace/user authorization entry returned by `apps.event.authorizations.list`. */
export interface SlackEventAuthorization {
  readonly enterpriseId: string | null;
  readonly teamId: string | null;
  readonly userId: string | null;
  readonly isBot: boolean;
  readonly isEnterpriseInstall: boolean;
}

/** Output for `apps.event.authorizations.list`. */
export interface SlackEventAuthorizationsListOutput {
  readonly ok: true;
  readonly authorizations: readonly SlackEventAuthorization[];
  readonly responseMetadata?: SlackResponseMetadata;
}

/** Allowed lifecycle statuses for `agents.sessions.setStatus`. */
export type SlackAgentSessionStatus = 'active' | 'processing' | 'suspended' | 'closed';

/** Input for `agents.sessions.setStatus`. */
export interface SlackAgentsSessionsSetStatusInput {
  readonly channelId: string;
  readonly status: SlackAgentSessionStatus;
  readonly threadTs?: string;
  readonly title?: string;
  readonly initiatorUserId?: string;
}

/** One suggested prompt entry passed to `assistant.threads.setSuggestedPrompts`. */
export interface SlackAssistantSuggestedPrompt {
  readonly title: string;
  readonly message: string;
}

/** Input for `assistant.threads.setSuggestedPrompts`. */
export interface SlackAssistantSetSuggestedPromptsInput {
  readonly channelId: string;
  readonly threadTs: string;
  readonly title?: string;
  readonly prompts: readonly SlackAssistantSuggestedPrompt[];
}

/** Input for `agents.sessions.rename`. */
export interface SlackAgentsSessionsRenameInput {
  readonly channelId: string;
  readonly title: string;
  readonly threadTs?: string;
}

/** Input for `functions.completeSuccess`. */
export interface SlackFunctionsCompleteSuccessInput {
  readonly functionExecutionId: string;
  readonly outputs: Record<string, unknown>;
}

/** Input for `functions.completeError`. */
export interface SlackFunctionsCompleteErrorInput {
  readonly functionExecutionId: string;
  readonly error: string;
}

/** Input for `chat.startStream`. */
export interface SlackChatStartStreamInput {
  readonly channel: string;
  readonly threadTs: string;
  readonly markdownText?: string;
}

/** Output for `chat.startStream`. */
export interface SlackChatStartStreamOutput {
  readonly ok: true;
  readonly channel: string;
  readonly ts: string;
}

/** Input for `chat.appendStream`. */
export interface SlackChatAppendStreamInput {
  readonly channel: string;
  readonly ts: string;
  readonly markdownText: string;
}

/** Input for `chat.stopStream`. */
export interface SlackChatStopStreamInput {
  readonly channel: string;
  readonly ts: string;
  readonly markdownText?: string;
  readonly blocks?: readonly SlackBlock[];
}

/** Port implemented by both `RealSlackClient` and `MockSlackClient`. */
export interface SlackClient {
  chatPostMessage(input: SlackPostMessageInput): Promise<SlackPostMessageOutput>;
  chatUpdate(input: SlackUpdateMessageInput): Promise<SlackUpdateMessageOutput>;
  chatPostEphemeral(input: SlackPostEphemeralInput): Promise<SlackPostEphemeralOutput>;
  reactionsAdd(input: SlackReactionAddInput): Promise<SlackOkOutput>;
  chatGetPermalink(input: SlackGetPermalinkInput): Promise<SlackPermalinkOutput>;
  viewsOpen(input: SlackViewsOpenInput): Promise<SlackViewOutput>;
  viewsPublish(input: SlackViewsPublishInput): Promise<SlackViewOutput>;
  chatUnfurl(input: SlackChatUnfurlInput): Promise<SlackOkOutput>;
  usersProfileSet(input: SlackUsersProfileSetInput): Promise<SlackOkOutput>;
  dndSetSnooze(input: SlackDndSetSnoozeInput): Promise<SlackDndSnoozeOutput>;
  dndEndSnooze(): Promise<SlackOkOutput>;
  conversationsReplies(
    input: SlackConversationsRepliesInput,
  ): Promise<SlackConversationsRepliesOutput>;
  canvasesCreate(input: SlackCanvasesCreateInput): Promise<SlackCanvasesCreateOutput>;
  canvasesEdit(input: SlackCanvasesEditInput): Promise<SlackOkOutput>;
  appsEventAuthorizationsList(
    input: SlackEventAuthorizationsListInput,
  ): Promise<SlackEventAuthorizationsListOutput>;
  agentsSessionsSetStatus(input: SlackAgentsSessionsSetStatusInput): Promise<SlackOkOutput>;
  assistantThreadsSetSuggestedPrompts(
    input: SlackAssistantSetSuggestedPromptsInput,
  ): Promise<SlackOkOutput>;
  agentsSessionsRename(input: SlackAgentsSessionsRenameInput): Promise<SlackOkOutput>;
  functionsCompleteSuccess(input: SlackFunctionsCompleteSuccessInput): Promise<SlackOkOutput>;
  functionsCompleteError(input: SlackFunctionsCompleteErrorInput): Promise<SlackOkOutput>;
  chatStartStream(input: SlackChatStartStreamInput): Promise<SlackChatStartStreamOutput>;
  chatAppendStream(input: SlackChatAppendStreamInput): Promise<SlackOkOutput>;
  chatStopStream(input: SlackChatStopStreamInput): Promise<SlackOkOutput>;
}

/** Configuration for `RealSlackClient`. */
export interface RealSlackClientConfig {
  /** Bot (`xoxb-`) or user (`xoxp-`) Bearer token. */
  readonly token: string;
  /** Optional API base URL override (defaults to {@link SLACK_API_BASE}). */
  readonly apiBase?: string;
  /** Optional injectable HTTP transport (defaults to `globalThis.fetch`). */
  readonly http?: HttpClient;
}

/** One recorded call made against `MockSlackClient`. */
export interface RecordedSlackCall {
  readonly method: string;
  readonly payload: unknown;
}

/** Seeded fixture data for `MockSlackClient`. */
export interface MockSlackClientFixtures {
  readonly threadReplies?: Readonly<Record<string, readonly SlackThreadMessage[]>>;
  readonly eventAuthorizations?: Readonly<Record<string, readonly SlackEventAuthorization[]>>;
}
