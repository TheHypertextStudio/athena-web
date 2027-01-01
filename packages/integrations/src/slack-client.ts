/**
 * `@docket/integrations` — typed Slack Web API client backed by `@slack/web-api` and deterministic capture mock.
 *
 * @remarks
 * Covers every Slack Web API method used by the unified dual-grant app: messaging, reactions,
 * surfaces (`views.open`, `views.publish`, `chat.unfurl`), presence, on-demand thread reads,
 * living Canvases, assistant threads, streaming replies, OAuth v2 exchange, and DM fan-out
 * authorization checks (`apps.event.authorizations.list`).
 *
 * All I/O delegates to `@slack/web-api`'s `WebClient` with native `fetch` (injectable via
 * {@link HttpClient}). Errors throw {@link SlackApiError} with an application-owned message so raw
 * Slack error tokens never reach end users.
 */
import {
  WebClient,
  type ChatPostMessageArguments,
  type OauthV2AccessResponse,
} from '@slack/web-api';

import {
  buildThreadReplyArgs,
  buildWebClientOptions,
  encodeCanvasChange,
  extractNextCursor,
  mapSlackError,
  toAuthorization,
  toThreadMessage,
} from './slack-client-helpers';
import {
  SlackApiError,
  type MockSlackClientFixtures,
  type RealSlackClientConfig,
  type RecordedSlackCall,
  type SlackAgentsSessionsRenameInput,
  type SlackAgentsSessionsSetStatusInput,
  type SlackAssistantSetSuggestedPromptsInput,
  type SlackCanvasesCreateInput,
  type SlackCanvasesCreateOutput,
  type SlackCanvasesEditInput,
  type SlackChatAppendStreamInput,
  type SlackChatStartStreamInput,
  type SlackChatStartStreamOutput,
  type SlackChatStopStreamInput,
  type SlackChatUnfurlInput,
  type SlackClient,
  type SlackConversationsRepliesInput,
  type SlackConversationsRepliesOutput,
  type SlackDndSetSnoozeInput,
  type SlackDndSnoozeOutput,
  type SlackEventAuthorization,
  type SlackEventAuthorizationsListInput,
  type SlackEventAuthorizationsListOutput,
  type SlackFunctionsCompleteErrorInput,
  type SlackFunctionsCompleteSuccessInput,
  type SlackGetPermalinkInput,
  type SlackOAuthExchangeInput,
  type SlackOkOutput,
  type SlackPermalinkOutput,
  type SlackPostEphemeralInput,
  type SlackPostEphemeralOutput,
  type SlackPostMessageInput,
  type SlackPostMessageOutput,
  type SlackReactionAddInput,
  type SlackThreadMessage,
  type SlackUpdateMessageInput,
  type SlackUpdateMessageOutput,
  type SlackUsersProfileSetInput,
  type SlackViewOutput,
  type SlackViewsOpenInput,
  type SlackViewsPublishInput,
} from './slack-client-types';

export * from './slack-client-types';

interface SdkViewRef {
  readonly id?: string;
  readonly type?: string;
}

/**
 * Exchange an OAuth v2 authorization code for bot/user tokens via `@slack/web-api`.
 *
 * @throws {SlackApiError} When Slack rejects the exchange or the HTTP request fails.
 */
export async function exchangeSlackOAuthCode(
  input: SlackOAuthExchangeInput,
): Promise<OauthV2AccessResponse> {
  const client = new WebClient(undefined, buildWebClientOptions(input.apiBase, input.http));
  try {
    return await client.oauth.v2.access({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    });
  } catch (error) {
    throw mapSlackError('oauth.v2.access', error);
  }
}

/** Real HTTP client delegating every Slack Web API method to `@slack/web-api`'s `WebClient`. */
export class RealSlackClient implements SlackClient {
  private readonly web: WebClient;

  constructor(config: RealSlackClientConfig) {
    this.web = new WebClient(config.token, buildWebClientOptions(config.apiBase, config.http));
  }

  /** Call `chat.postMessage`. */
  async chatPostMessage(input: SlackPostMessageInput): Promise<SlackPostMessageOutput> {
    const args: ChatPostMessageArguments = {
      channel: input.channel,
      text: input.text,
      ...buildThreadReplyArgs(input.threadTs, input.replyBroadcast),
      ...(input.blocks ? { blocks: [...input.blocks] } : {}),
      ...(input.unfurlLinks !== undefined ? { unfurl_links: input.unfurlLinks } : {}),
      ...(input.unfurlMedia !== undefined ? { unfurl_media: input.unfurlMedia } : {}),
    } as ChatPostMessageArguments;
    const body = await this.run('chat.postMessage', () => this.web.chat.postMessage(args));
    if (!body.ts) throw new SlackApiError('chat.postMessage', 'missing_ts', 200);
    return { ok: true, channel: body.channel ?? input.channel, ts: body.ts };
  }

  /** Call `chat.update`. */
  async chatUpdate(input: SlackUpdateMessageInput): Promise<SlackUpdateMessageOutput> {
    const body = await this.run('chat.update', () =>
      this.web.chat.update({
        channel: input.channel,
        ts: input.ts,
        text: input.text,
        ...(input.blocks ? { blocks: [...input.blocks] } : {}),
      }),
    );
    return { ok: true, channel: body.channel ?? input.channel, ts: body.ts ?? input.ts };
  }

  /** Call `chat.postEphemeral`. */
  async chatPostEphemeral(input: SlackPostEphemeralInput): Promise<SlackPostEphemeralOutput> {
    const body = await this.run('chat.postEphemeral', () =>
      this.web.chat.postEphemeral({
        channel: input.channel,
        user: input.user,
        text: input.text,
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        ...(input.blocks ? { blocks: [...input.blocks] } : {}),
      }),
    );
    return { ok: true, messageTs: body.message_ts ?? '' };
  }

  /** Call `chat.getPermalink`, which needs no scope. */
  async chatGetPermalink(input: SlackGetPermalinkInput): Promise<SlackPermalinkOutput> {
    const body = await this.run('chat.getPermalink', () =>
      this.web.chat.getPermalink({ channel: input.channel, message_ts: input.messageTs }),
    );
    return { ok: true, permalink: body.permalink ?? '' };
  }

  /** Call `reactions.add`. */
  async reactionsAdd(input: SlackReactionAddInput): Promise<SlackOkOutput> {
    await this.run('reactions.add', () =>
      this.web.reactions.add({
        channel: input.channel,
        timestamp: input.timestamp,
        name: input.name,
      }),
    );
    return { ok: true };
  }

  /** Call `views.open`. */
  async viewsOpen(input: SlackViewsOpenInput): Promise<SlackViewOutput> {
    const body = await this.run('views.open', () =>
      this.web.views.open({ trigger_id: input.triggerId, view: input.view }),
    );
    return this.toViewOutput('views.open', body.view);
  }

  /** Call `views.publish`. */
  async viewsPublish(input: SlackViewsPublishInput): Promise<SlackViewOutput> {
    const body = await this.run('views.publish', () =>
      this.web.views.publish({ user_id: input.userId, view: input.view }),
    );
    return this.toViewOutput('views.publish', body.view);
  }

  /** Call `chat.unfurl`. */
  async chatUnfurl(input: SlackChatUnfurlInput): Promise<SlackOkOutput> {
    await this.run('chat.unfurl', () =>
      this.web.chat.unfurl({
        channel: input.channel,
        ts: input.ts,
        unfurls: input.unfurls,
        ...(input.userAuthRequired !== undefined
          ? { user_auth_required: input.userAuthRequired }
          : {}),
        ...(input.userAuthMessage ? { user_auth_message: input.userAuthMessage } : {}),
      }),
    );
    return { ok: true };
  }

  /** Call `users.profile.set`. */
  async usersProfileSet(input: SlackUsersProfileSetInput): Promise<SlackOkOutput> {
    await this.run('users.profile.set', () =>
      this.web.users.profile.set({
        ...(input.user ? { user: input.user } : {}),
        profile: {
          status_text: input.profile.statusText,
          status_emoji: input.profile.statusEmoji,
          status_expiration: input.profile.statusExpiration,
        },
      }),
    );
    return { ok: true };
  }

  /** Call `dnd.setSnooze`. */
  async dndSetSnooze(input: SlackDndSetSnoozeInput): Promise<SlackDndSnoozeOutput> {
    const body = await this.run('dnd.setSnooze', () =>
      this.web.dnd.setSnooze({ num_minutes: input.numMinutes }),
    );
    return {
      ok: true,
      snoozeEnabled: body.snooze_enabled === true,
      snoozeRemaining: typeof body.snooze_remaining === 'number' ? body.snooze_remaining : 0,
    };
  }

  /** Call `dnd.endSnooze`. */
  async dndEndSnooze(): Promise<SlackOkOutput> {
    await this.run('dnd.endSnooze', () => this.web.dnd.endSnooze());
    return { ok: true };
  }

  /** Call `conversations.replies`. */
  async conversationsReplies(
    input: SlackConversationsRepliesInput,
  ): Promise<SlackConversationsRepliesOutput> {
    const body = await this.run('conversations.replies', () =>
      this.web.conversations.replies({
        channel: input.channel,
        ts: input.ts,
        ...(input.cursor ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      }),
    );
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .map(toThreadMessage)
      .filter((msg): msg is SlackThreadMessage => msg !== null);
    const responseMetadata = extractNextCursor(body.response_metadata);
    return {
      ok: true,
      messages,
      hasMore: body.has_more === true,
      ...(responseMetadata ? { responseMetadata } : {}),
    };
  }

  /** Call `canvases.create`. */
  async canvasesCreate(input: SlackCanvasesCreateInput): Promise<SlackCanvasesCreateOutput> {
    const body = await this.run('canvases.create', () =>
      this.web.canvases.create({
        ...(input.title ? { title: input.title } : {}),
        ...(input.documentContent ? { document_content: input.documentContent } : {}),
      }),
    );
    if (!body.canvas_id) throw new SlackApiError('canvases.create', 'missing_canvas_id', 200);
    return { ok: true, canvasId: body.canvas_id };
  }

  /** Call `canvases.edit`. */
  async canvasesEdit(input: SlackCanvasesEditInput): Promise<SlackOkOutput> {
    const [first, ...rest] = input.changes.map(encodeCanvasChange);
    if (!first) return { ok: true };
    await this.run('canvases.edit', () =>
      this.web.canvases.edit({ canvas_id: input.canvasId, changes: [first, ...rest] }),
    );
    return { ok: true };
  }

  /** Call `apps.event.authorizations.list`. */
  async appsEventAuthorizationsList(
    input: SlackEventAuthorizationsListInput,
  ): Promise<SlackEventAuthorizationsListOutput> {
    const body = await this.run('apps.event.authorizations.list', () =>
      this.web.apps.event.authorizations.list({
        event_context: input.eventContext,
        ...(input.cursor ? { cursor: input.cursor } : {}),
        ...(input.limit !== undefined ? { limit: input.limit } : {}),
      }),
    );
    const rawAuths = Array.isArray(body.authorizations) ? body.authorizations : [];
    const authorizations = rawAuths
      .map(toAuthorization)
      .filter((entry): entry is SlackEventAuthorization => entry !== null);
    const responseMetadata = extractNextCursor(body.response_metadata);
    return {
      ok: true,
      authorizations,
      ...(responseMetadata ? { responseMetadata } : {}),
    };
  }

  /** Call `agents.sessions.setStatus`. */
  async agentsSessionsSetStatus(input: SlackAgentsSessionsSetStatusInput): Promise<SlackOkOutput> {
    await this.run('agents.sessions.setStatus', () =>
      this.web.agents.sessions.setStatus({
        channel_id: input.channelId,
        status: input.status,
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
        ...(input.title ? { title: input.title } : {}),
        ...(input.initiatorUserId ? { initiator_user_id: input.initiatorUserId } : {}),
      }),
    );
    return { ok: true };
  }

  /** Call `assistant.threads.setSuggestedPrompts`. */
  async assistantThreadsSetSuggestedPrompts(
    input: SlackAssistantSetSuggestedPromptsInput,
  ): Promise<SlackOkOutput> {
    await this.run('assistant.threads.setSuggestedPrompts', () =>
      this.web.assistant.threads.setSuggestedPrompts({
        channel_id: input.channelId,
        thread_ts: input.threadTs,
        ...(input.title ? { title: input.title } : {}),
        prompts: [...input.prompts],
      }),
    );
    return { ok: true };
  }

  /** Call `agents.sessions.rename`. */
  async agentsSessionsRename(input: SlackAgentsSessionsRenameInput): Promise<SlackOkOutput> {
    await this.run('agents.sessions.rename', () =>
      this.web.agents.sessions.rename({
        channel_id: input.channelId,
        title: input.title,
        ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      }),
    );
    return { ok: true };
  }

  /** Call `functions.completeSuccess`. */
  async functionsCompleteSuccess(
    input: SlackFunctionsCompleteSuccessInput,
  ): Promise<SlackOkOutput> {
    await this.run('functions.completeSuccess', () =>
      this.web.functions.completeSuccess({
        function_execution_id: input.functionExecutionId,
        outputs: input.outputs,
      }),
    );
    return { ok: true };
  }

  /** Call `functions.completeError`. */
  async functionsCompleteError(input: SlackFunctionsCompleteErrorInput): Promise<SlackOkOutput> {
    await this.run('functions.completeError', () =>
      this.web.functions.completeError({
        function_execution_id: input.functionExecutionId,
        error: input.error,
      }),
    );
    return { ok: true };
  }

  /** Call `chat.startStream`. */
  async chatStartStream(input: SlackChatStartStreamInput): Promise<SlackChatStartStreamOutput> {
    const body = await this.run('chat.startStream', () =>
      this.web.chat.startStream({
        channel: input.channel,
        thread_ts: input.threadTs,
        ...(input.markdownText !== undefined ? { markdown_text: input.markdownText } : {}),
      }),
    );
    if (!body.ts) throw new SlackApiError('chat.startStream', 'missing_ts', 200);
    return { ok: true, channel: body.channel ?? input.channel, ts: body.ts };
  }

  /** Call `chat.appendStream`. */
  async chatAppendStream(input: SlackChatAppendStreamInput): Promise<SlackOkOutput> {
    await this.run('chat.appendStream', () =>
      this.web.chat.appendStream({
        channel: input.channel,
        ts: input.ts,
        markdown_text: input.markdownText,
      }),
    );
    return { ok: true };
  }

  /** Call `chat.stopStream`. */
  async chatStopStream(input: SlackChatStopStreamInput): Promise<SlackOkOutput> {
    await this.run('chat.stopStream', () =>
      this.web.chat.stopStream({
        channel: input.channel,
        ts: input.ts,
        ...(input.markdownText !== undefined ? { markdown_text: input.markdownText } : {}),
        ...(input.blocks ? { blocks: [...input.blocks] } : {}),
      }),
    );
    return { ok: true };
  }

  private toViewOutput(method: string, view: SdkViewRef | undefined): SlackViewOutput {
    if (!view?.id) throw new SlackApiError(method, 'missing_view_id', 200);
    return { ok: true, view: { id: view.id, type: view.type ?? 'modal' } };
  }

  private async run<T>(method: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      throw mapSlackError(method, error);
    }
  }
}

/** Deterministic in-memory Slack Web API mock that records every outbound call. */
export class MockSlackClient implements SlackClient {
  /** Every API call issued against this mock, in chronological order. */
  readonly calls: RecordedSlackCall[] = [];
  private sequence = 0;
  private readonly threadReplies: Readonly<Record<string, readonly SlackThreadMessage[]>>;
  private readonly eventAuthorizations: Readonly<
    Record<string, readonly SlackEventAuthorization[]>
  >;

  constructor(fixtures: MockSlackClientFixtures = {}) {
    this.threadReplies = fixtures.threadReplies ?? {};
    this.eventAuthorizations = fixtures.eventAuthorizations ?? {};
  }

  /** Record and acknowledge `chat.postMessage`. */
  async chatPostMessage(input: SlackPostMessageInput): Promise<SlackPostMessageOutput> {
    this.calls.push({ method: 'chat.postMessage', payload: input });
    this.sequence += 1;
    return {
      ok: true,
      channel: input.channel,
      ts: `1700000${String(this.sequence).padStart(3, '0')}.000100`,
    };
  }

  /** Record and acknowledge `chat.update`. */
  async chatUpdate(input: SlackUpdateMessageInput): Promise<SlackUpdateMessageOutput> {
    this.calls.push({ method: 'chat.update', payload: input });
    return { ok: true, channel: input.channel, ts: input.ts };
  }

  /** Record and acknowledge `chat.postEphemeral`. */
  async chatPostEphemeral(input: SlackPostEphemeralInput): Promise<SlackPostEphemeralOutput> {
    this.calls.push({ method: 'chat.postEphemeral', payload: input });
    this.sequence += 1;
    return { ok: true, messageTs: `1700000${String(this.sequence).padStart(3, '0')}.000200` };
  }

  /** Record `chat.getPermalink` and answer with a deterministic address. */
  async chatGetPermalink(input: SlackGetPermalinkInput): Promise<SlackPermalinkOutput> {
    this.calls.push({ method: 'chat.getPermalink', payload: input });
    const message = input.messageTs.replace('.', '');
    return { ok: true, permalink: `https://slack.com/archives/${input.channel}/p${message}` };
  }

  /** Record and acknowledge `reactions.add`. */
  async reactionsAdd(input: SlackReactionAddInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'reactions.add', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `views.open`. */
  async viewsOpen(input: SlackViewsOpenInput): Promise<SlackViewOutput> {
    this.calls.push({ method: 'views.open', payload: input });
    this.sequence += 1;
    return { ok: true, view: { id: `V_MOCK_${String(this.sequence)}`, type: input.view.type } };
  }

  /** Record and acknowledge `views.publish`. */
  async viewsPublish(input: SlackViewsPublishInput): Promise<SlackViewOutput> {
    this.calls.push({ method: 'views.publish', payload: input });
    this.sequence += 1;
    return {
      ok: true,
      view: { id: `V_HOME_MOCK_${String(this.sequence)}`, type: input.view.type },
    };
  }

  /** Record and acknowledge `chat.unfurl`. */
  async chatUnfurl(input: SlackChatUnfurlInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'chat.unfurl', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `users.profile.set`. */
  async usersProfileSet(input: SlackUsersProfileSetInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'users.profile.set', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `dnd.setSnooze`. */
  async dndSetSnooze(input: SlackDndSetSnoozeInput): Promise<SlackDndSnoozeOutput> {
    this.calls.push({ method: 'dnd.setSnooze', payload: input });
    return { ok: true, snoozeEnabled: true, snoozeRemaining: input.numMinutes * 60 };
  }

  /** Record and acknowledge `dnd.endSnooze`. */
  async dndEndSnooze(): Promise<SlackOkOutput> {
    this.calls.push({ method: 'dnd.endSnooze', payload: {} });
    return { ok: true };
  }

  /** Record and return seeded thread replies for `conversations.replies`. */
  async conversationsReplies(
    input: SlackConversationsRepliesInput,
  ): Promise<SlackConversationsRepliesOutput> {
    this.calls.push({ method: 'conversations.replies', payload: input });
    return {
      ok: true,
      messages: this.threadReplies[`${input.channel}:${input.ts}`] ?? [],
      hasMore: false,
    };
  }

  /** Record and acknowledge `canvases.create`. */
  async canvasesCreate(input: SlackCanvasesCreateInput): Promise<SlackCanvasesCreateOutput> {
    this.calls.push({ method: 'canvases.create', payload: input });
    this.sequence += 1;
    return { ok: true, canvasId: `F_CANVAS_MOCK_${String(this.sequence)}` };
  }

  /** Record and acknowledge `canvases.edit`. */
  async canvasesEdit(input: SlackCanvasesEditInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'canvases.edit', payload: input });
    return { ok: true };
  }

  /** Record and return seeded authorizations for `apps.event.authorizations.list`. */
  async appsEventAuthorizationsList(
    input: SlackEventAuthorizationsListInput,
  ): Promise<SlackEventAuthorizationsListOutput> {
    this.calls.push({ method: 'apps.event.authorizations.list', payload: input });
    return { ok: true, authorizations: this.eventAuthorizations[input.eventContext] ?? [] };
  }

  /** Record and acknowledge `agents.sessions.setStatus`. */
  async agentsSessionsSetStatus(input: SlackAgentsSessionsSetStatusInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'agents.sessions.setStatus', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `assistant.threads.setSuggestedPrompts`. */
  async assistantThreadsSetSuggestedPrompts(
    input: SlackAssistantSetSuggestedPromptsInput,
  ): Promise<SlackOkOutput> {
    this.calls.push({ method: 'assistant.threads.setSuggestedPrompts', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `agents.sessions.rename`. */
  async agentsSessionsRename(input: SlackAgentsSessionsRenameInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'agents.sessions.rename', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `functions.completeSuccess`. */
  async functionsCompleteSuccess(
    input: SlackFunctionsCompleteSuccessInput,
  ): Promise<SlackOkOutput> {
    this.calls.push({ method: 'functions.completeSuccess', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `functions.completeError`. */
  async functionsCompleteError(input: SlackFunctionsCompleteErrorInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'functions.completeError', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `chat.startStream`. */
  async chatStartStream(input: SlackChatStartStreamInput): Promise<SlackChatStartStreamOutput> {
    this.calls.push({ method: 'chat.startStream', payload: input });
    this.sequence += 1;
    return {
      ok: true,
      channel: input.channel,
      ts: `1700000${String(this.sequence).padStart(3, '0')}.000300`,
    };
  }

  /** Record and acknowledge `chat.appendStream`. */
  async chatAppendStream(input: SlackChatAppendStreamInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'chat.appendStream', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `chat.stopStream`. */
  async chatStopStream(input: SlackChatStopStreamInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'chat.stopStream', payload: input });
    return { ok: true };
  }
}
