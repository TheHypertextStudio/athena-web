/**
 * `@docket/integrations` — typed Slack Web API client and deterministic capture mock.
 *
 * @remarks
 * Covers every Slack Web API method used by the unified dual-grant app: messaging, reactions,
 * surfaces (`views.open`, `views.publish`, `chat.unfurl`), presence, on-demand thread reads,
 * living Canvases, and DM fan-out authorization checks (`apps.event.authorizations.list`).
 *
 * All I/O flows through an injectable {@link HttpClient}. Errors throw {@link SlackApiError}
 * with an application-owned message so raw Slack error tokens never reach end users.
 */
import type { HttpClient } from './http';
import { defaultHttpClient } from './http';
import { asRecord, str } from './json';
import {
  SLACK_API_BASE,
  SlackApiError,
  type MockSlackClientFixtures,
  type RealSlackClientConfig,
  type RecordedSlackCall,
  type SlackAssistantSetStatusInput,
  type SlackAssistantSetSuggestedPromptsInput,
  type SlackAssistantSetTitleInput,
  type SlackCanvasChange,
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
  type SlackOkOutput,
  type SlackPostEphemeralInput,
  type SlackPostEphemeralOutput,
  type SlackPostMessageInput,
  type SlackPostMessageOutput,
  type SlackReactionAddInput,
  type SlackResponseMetadata,
  type SlackThreadMessage,
  type SlackUpdateMessageInput,
  type SlackUpdateMessageOutput,
  type SlackUsersProfileSetInput,
  type SlackViewOutput,
  type SlackViewsOpenInput,
  type SlackViewsPublishInput,
} from './slack-client-types';

export * from './slack-client-types';

function parseRetryAfter(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const parsed = Number(headerValue);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function extractNextCursor(body: Record<string, unknown>): SlackResponseMetadata | undefined {
  const meta = asRecord(body['response_metadata']);
  const cursor = str(meta, 'next_cursor');
  return cursor ? { nextCursor: cursor } : undefined;
}

function toThreadMessage(raw: unknown): SlackThreadMessage | null {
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

function toAuthorization(raw: unknown): SlackEventAuthorization | null {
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

function encodeCanvasChange(change: SlackCanvasChange): Record<string, unknown> {
  return {
    operation: change.operation,
    ...(change.sectionId ? { section_id: change.sectionId } : {}),
    ...(change.documentContent ? { document_content: change.documentContent } : {}),
  };
}

/** Real HTTP client talking to Slack's Web API endpoints. */
export class RealSlackClient implements SlackClient {
  private readonly token: string;
  private readonly apiBase: string;
  private readonly http: HttpClient;

  constructor(config: RealSlackClientConfig) {
    this.token = config.token;
    this.apiBase = (config.apiBase ?? SLACK_API_BASE).replace(/\/$/, '');
    this.http = config.http ?? defaultHttpClient;
  }

  /** Call `chat.postMessage`. */
  async chatPostMessage(input: SlackPostMessageInput): Promise<SlackPostMessageOutput> {
    const body = await this.call('chat.postMessage', {
      channel: input.channel,
      text: input.text,
      ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      ...(input.replyBroadcast !== undefined ? { reply_broadcast: input.replyBroadcast } : {}),
      ...(input.blocks ? { blocks: input.blocks } : {}),
      ...(input.unfurlLinks !== undefined ? { unfurl_links: input.unfurlLinks } : {}),
      ...(input.unfurlMedia !== undefined ? { unfurl_media: input.unfurlMedia } : {}),
    });
    const ts = str(body, 'ts');
    if (!ts) throw new SlackApiError('chat.postMessage', 'missing_ts', 200);
    return { ok: true, channel: str(body, 'channel') ?? input.channel, ts };
  }

  /** Call `chat.update`. */
  async chatUpdate(input: SlackUpdateMessageInput): Promise<SlackUpdateMessageOutput> {
    const body = await this.call('chat.update', {
      channel: input.channel,
      ts: input.ts,
      text: input.text,
      ...(input.blocks ? { blocks: input.blocks } : {}),
    });
    return {
      ok: true,
      channel: str(body, 'channel') ?? input.channel,
      ts: str(body, 'ts') ?? input.ts,
    };
  }

  /** Call `chat.postEphemeral`. */
  async chatPostEphemeral(input: SlackPostEphemeralInput): Promise<SlackPostEphemeralOutput> {
    const body = await this.call('chat.postEphemeral', {
      channel: input.channel,
      user: input.user,
      text: input.text,
      ...(input.threadTs ? { thread_ts: input.threadTs } : {}),
      ...(input.blocks ? { blocks: input.blocks } : {}),
    });
    return { ok: true, messageTs: str(body, 'message_ts') ?? '' };
  }

  /** Call `reactions.add`. */
  async reactionsAdd(input: SlackReactionAddInput): Promise<SlackOkOutput> {
    await this.call('reactions.add', {
      channel: input.channel,
      timestamp: input.timestamp,
      name: input.name,
    });
    return { ok: true };
  }

  /** Call `views.open`. */
  async viewsOpen(input: SlackViewsOpenInput): Promise<SlackViewOutput> {
    const body = await this.call('views.open', { trigger_id: input.triggerId, view: input.view });
    return this.toViewOutput('views.open', body);
  }

  /** Call `views.publish`. */
  async viewsPublish(input: SlackViewsPublishInput): Promise<SlackViewOutput> {
    const body = await this.call('views.publish', { user_id: input.userId, view: input.view });
    return this.toViewOutput('views.publish', body);
  }

  /** Call `chat.unfurl`. */
  async chatUnfurl(input: SlackChatUnfurlInput): Promise<SlackOkOutput> {
    await this.call('chat.unfurl', {
      channel: input.channel,
      ts: input.ts,
      unfurls: input.unfurls,
      ...(input.userAuthRequired !== undefined
        ? { user_auth_required: input.userAuthRequired }
        : {}),
      ...(input.userAuthMessage ? { user_auth_message: input.userAuthMessage } : {}),
    });
    return { ok: true };
  }

  /** Call `users.profile.set`. */
  async usersProfileSet(input: SlackUsersProfileSetInput): Promise<SlackOkOutput> {
    await this.call('users.profile.set', {
      ...(input.user ? { user: input.user } : {}),
      profile: {
        status_text: input.profile.statusText,
        status_emoji: input.profile.statusEmoji,
        status_expiration: input.profile.statusExpiration,
      },
    });
    return { ok: true };
  }

  /** Call `dnd.setSnooze`. */
  async dndSetSnooze(input: SlackDndSetSnoozeInput): Promise<SlackDndSnoozeOutput> {
    const body = await this.call('dnd.setSnooze', { num_minutes: input.numMinutes });
    return {
      ok: true,
      snoozeEnabled: body['snooze_enabled'] === true,
      snoozeRemaining: typeof body['snooze_remaining'] === 'number' ? body['snooze_remaining'] : 0,
    };
  }

  /** Call `dnd.endSnooze`. */
  async dndEndSnooze(): Promise<SlackOkOutput> {
    await this.call('dnd.endSnooze', {});
    return { ok: true };
  }

  /** Call `conversations.replies`. */
  async conversationsReplies(
    input: SlackConversationsRepliesInput,
  ): Promise<SlackConversationsRepliesOutput> {
    const body = await this.callGet('conversations.replies', {
      channel: input.channel,
      ts: input.ts,
      ...(input.cursor ? { cursor: input.cursor } : {}),
      ...(input.limit !== undefined ? { limit: String(input.limit) } : {}),
    });
    const rawMessages = Array.isArray(body['messages']) ? body['messages'] : [];
    const messages = rawMessages
      .map(toThreadMessage)
      .filter((msg): msg is SlackThreadMessage => msg !== null);
    const responseMetadata = extractNextCursor(body);
    return {
      ok: true,
      messages,
      hasMore: body['has_more'] === true,
      ...(responseMetadata ? { responseMetadata } : {}),
    };
  }

  /** Call `canvases.create`. */
  async canvasesCreate(input: SlackCanvasesCreateInput): Promise<SlackCanvasesCreateOutput> {
    const body = await this.call('canvases.create', {
      ...(input.title ? { title: input.title } : {}),
      ...(input.documentContent ? { document_content: input.documentContent } : {}),
    });
    const canvasId = str(body, 'canvas_id');
    if (!canvasId) throw new SlackApiError('canvases.create', 'missing_canvas_id', 200);
    return { ok: true, canvasId };
  }

  /** Call `canvases.edit`. */
  async canvasesEdit(input: SlackCanvasesEditInput): Promise<SlackOkOutput> {
    await this.call('canvases.edit', {
      canvas_id: input.canvasId,
      changes: input.changes.map(encodeCanvasChange),
    });
    return { ok: true };
  }

  /** Call `apps.event.authorizations.list`. */
  async appsEventAuthorizationsList(
    input: SlackEventAuthorizationsListInput,
  ): Promise<SlackEventAuthorizationsListOutput> {
    const body = await this.call('apps.event.authorizations.list', {
      event_context: input.eventContext,
      ...(input.cursor ? { cursor: input.cursor } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });
    const rawAuths = Array.isArray(body['authorizations']) ? body['authorizations'] : [];
    const authorizations = rawAuths
      .map(toAuthorization)
      .filter((entry): entry is SlackEventAuthorization => entry !== null);
    const responseMetadata = extractNextCursor(body);
    return {
      ok: true,
      authorizations,
      ...(responseMetadata ? { responseMetadata } : {}),
    };
  }

  /** Call `assistant.threads.setStatus`. */
  async assistantThreadsSetStatus(input: SlackAssistantSetStatusInput): Promise<SlackOkOutput> {
    await this.call('assistant.threads.setStatus', {
      channel_id: input.channelId,
      thread_ts: input.threadTs,
      status: input.status,
    });
    return { ok: true };
  }

  /** Call `assistant.threads.setSuggestedPrompts`. */
  async assistantThreadsSetSuggestedPrompts(
    input: SlackAssistantSetSuggestedPromptsInput,
  ): Promise<SlackOkOutput> {
    await this.call('assistant.threads.setSuggestedPrompts', {
      channel_id: input.channelId,
      thread_ts: input.threadTs,
      ...(input.title ? { title: input.title } : {}),
      prompts: input.prompts,
    });
    return { ok: true };
  }

  /** Call `assistant.threads.setTitle`. */
  async assistantThreadsSetTitle(input: SlackAssistantSetTitleInput): Promise<SlackOkOutput> {
    await this.call('assistant.threads.setTitle', {
      channel_id: input.channelId,
      thread_ts: input.threadTs,
      title: input.title,
    });
    return { ok: true };
  }

  /** Call `chat.startStream`. */
  async chatStartStream(input: SlackChatStartStreamInput): Promise<SlackChatStartStreamOutput> {
    const body = await this.call('chat.startStream', {
      channel: input.channel,
      thread_ts: input.threadTs,
      ...(input.markdownText !== undefined ? { markdown_text: input.markdownText } : {}),
    });
    const ts = str(body, 'ts');
    if (!ts) throw new SlackApiError('chat.startStream', 'missing_ts', 200);
    return { ok: true, channel: str(body, 'channel') ?? input.channel, ts };
  }

  /** Call `chat.appendStream`. */
  async chatAppendStream(input: SlackChatAppendStreamInput): Promise<SlackOkOutput> {
    await this.call('chat.appendStream', {
      channel: input.channel,
      ts: input.ts,
      markdown_text: input.markdownText,
    });
    return { ok: true };
  }

  /** Call `chat.stopStream`. */
  async chatStopStream(input: SlackChatStopStreamInput): Promise<SlackOkOutput> {
    await this.call('chat.stopStream', {
      channel: input.channel,
      ts: input.ts,
      ...(input.markdownText !== undefined ? { markdown_text: input.markdownText } : {}),
      ...(input.blocks ? { blocks: input.blocks } : {}),
    });
    return { ok: true };
  }

  private toViewOutput(method: string, body: Record<string, unknown>): SlackViewOutput {
    const view = asRecord(body['view']);
    const id = str(view, 'id');
    if (!id) throw new SlackApiError(method, 'missing_view_id', 200);
    return { ok: true, view: { id, type: str(view, 'type') ?? 'modal' } };
  }

  private async call(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const response = await this.http(`${this.apiBase}/${method}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
    return this.parseResponse(method, response);
  }

  private async callGet(
    method: string,
    params: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const query = new URLSearchParams(params).toString();
    const response = await this.http(`${this.apiBase}/${method}?${query}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.token}` },
    });
    return this.parseResponse(method, response);
  }

  private async parseResponse(
    method: string,
    response: Response,
  ): Promise<Record<string, unknown>> {
    const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new SlackApiError(method, 'invalid_json', response.status, retryAfter);
    }
    const record = asRecord(parsed);
    if (!record) throw new SlackApiError(method, 'invalid_response', response.status, retryAfter);
    if (!response.ok || record['ok'] !== true) {
      const code = str(record, 'error') ?? `http_${String(response.status)}`;
      throw new SlackApiError(method, code, response.status, retryAfter);
    }
    return record;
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

  /** Record and acknowledge `reactions.add`. */
  async reactionsAdd(input: SlackReactionAddInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'reactions.add', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `views.open`. */
  async viewsOpen(input: SlackViewsOpenInput): Promise<SlackViewOutput> {
    this.calls.push({ method: 'views.open', payload: input });
    this.sequence += 1;
    return {
      ok: true,
      view: { id: `V_MOCK_${String(this.sequence)}`, type: str(input.view, 'type') ?? 'modal' },
    };
  }

  /** Record and acknowledge `views.publish`. */
  async viewsPublish(input: SlackViewsPublishInput): Promise<SlackViewOutput> {
    this.calls.push({ method: 'views.publish', payload: input });
    this.sequence += 1;
    return {
      ok: true,
      view: { id: `V_HOME_MOCK_${String(this.sequence)}`, type: str(input.view, 'type') ?? 'home' },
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
    const messages = this.threadReplies[`${input.channel}:${input.ts}`] ?? [];
    return { ok: true, messages, hasMore: false };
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
    const authorizations = this.eventAuthorizations[input.eventContext] ?? [];
    return { ok: true, authorizations };
  }

  /** Record and acknowledge `assistant.threads.setStatus`. */
  async assistantThreadsSetStatus(input: SlackAssistantSetStatusInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'assistant.threads.setStatus', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `assistant.threads.setSuggestedPrompts`. */
  async assistantThreadsSetSuggestedPrompts(
    input: SlackAssistantSetSuggestedPromptsInput,
  ): Promise<SlackOkOutput> {
    this.calls.push({ method: 'assistant.threads.setSuggestedPrompts', payload: input });
    return { ok: true };
  }

  /** Record and acknowledge `assistant.threads.setTitle`. */
  async assistantThreadsSetTitle(input: SlackAssistantSetTitleInput): Promise<SlackOkOutput> {
    this.calls.push({ method: 'assistant.threads.setTitle', payload: input });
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
