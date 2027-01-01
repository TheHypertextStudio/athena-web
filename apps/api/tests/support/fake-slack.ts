/**
 * `@docket/api` — a fake Slack Web API that enforces the permissions the real one would.
 *
 * @remarks
 * It answers `fetch` calls to `https://slack.com/api/*`, so the production `@slack/web-api` client
 * builds and sends every request. A token can only call what its OAuth grant allows. Anything else,
 * including a method this fake does not know, is refused and recorded.
 */
import { SLACK_BOT_SCOPES, SLACK_USER_SCOPES } from '../../src/lib/slack-app';

/** One Web API call Docket made. */
export interface FakeSlackCall {
  readonly method: string;
  readonly token: string;
  readonly args: Record<string, unknown>;
  /** The message timestamp Slack answered with. */
  ts?: string;
}

/** The two tokens the fake issues. */
export const FAKE_BOT_TOKEN = 'xoxb-fake';
export const FAKE_USER_TOKEN = 'xoxp-fake';

interface MethodRule {
  /** Which token may call it. */
  readonly token: string;
  /** The scope it needs, or `null` when any token of that kind may call it. */
  readonly scope: string | null;
}

const bot = (scope: string | null): MethodRule => ({ token: FAKE_BOT_TOKEN, scope });
const person = (scope: string): MethodRule => ({ token: FAKE_USER_TOKEN, scope });

const METHODS: Readonly<Record<string, MethodRule>> = {
  'chat.postMessage': bot('chat:write'),
  'chat.update': bot('chat:write'),
  'chat.postEphemeral': bot('chat:write'),
  'chat.getPermalink': bot(null),
  'reactions.add': bot('reactions:write'),
  'chat.unfurl': bot('links:write'),
  'views.open': bot(null),
  'views.publish': bot(null),
  'views.update': bot(null),
  'users.profile.set': person('users.profile:write'),
  'dnd.setSnooze': person('dnd:write'),
  'dnd.endSnooze': person('dnd:write'),
};

/** The fake workspace one test drives. */
export class FakeSlack {
  readonly calls: FakeSlackCall[] = [];
  /** Calls Slack would have refused for lack of permission. A passing run has none. */
  readonly refused: string[] = [];
  /** Channels the bot has not been invited to. */
  readonly channelsWithoutBot = new Set<string>();
  private messageCount = 0;

  constructor(
    private readonly team: { readonly id: string; readonly name: string },
    private readonly slackUserId: string,
  ) {}

  /** Calls to one method, oldest first. */
  to(method: string): FakeSlackCall[] {
    return this.calls.filter((call) => call.method === method);
  }

  /** The newest call to one method. */
  last(method: string): FakeSlackCall {
    const call = this.to(method).at(-1);
    if (!call) throw new Error(`Docket never called ${method}`);
    return call;
  }

  /** Forget the calls seen so far. */
  reset(): void {
    this.calls.length = 0;
  }

  /** Stand in for `fetch`. */
  readonly fetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== 'https://slack.com') throw new Error(`Unexpected request to ${url.href}`);
    const method = url.pathname.replace('/api/', '');
    const args = decodeArgs(await request.text());
    const token = (request.headers.get('authorization') ?? '').replace('Bearer ', '');
    return Response.json(this.answer(method, token, args));
  };

  private answer(
    method: string,
    token: string,
    args: Record<string, unknown>,
  ): Record<string, unknown> {
    if (method === 'oauth.v2.access') return this.grant(String(args['code']));
    const call: FakeSlackCall = { method, token, args };
    this.calls.push(call);
    const rule = METHODS[method];
    const granted: readonly string[] =
      token === FAKE_BOT_TOKEN ? SLACK_BOT_SCOPES : SLACK_USER_SCOPES;
    if (rule?.token !== token || (rule.scope && !granted.includes(rule.scope))) {
      this.refused.push(`${method} with ${token}`);
      return { ok: false, error: 'missing_scope' };
    }
    if (method === 'chat.postMessage' && this.channelsWithoutBot.has(String(args['channel']))) {
      return { ok: false, error: 'not_in_channel' };
    }
    this.messageCount += 1;
    call.ts = `${Math.floor(Date.now() / 1000)}.${String(this.messageCount).padStart(6, '0')}`;
    return {
      ok: true,
      channel: args['channel'],
      ts: call.ts,
      view: { id: `V${this.messageCount}` },
      permalink: 'https://acme.slack.com/archives/C1/p1',
    };
  }

  private grant(code: string): Record<string, unknown> {
    const authedUser = { id: this.slackUserId };
    if (code === 'bot-code') {
      return {
        ok: true,
        team: this.team,
        access_token: FAKE_BOT_TOKEN,
        scope: SLACK_BOT_SCOPES.join(','),
        bot_user_id: 'UBOT',
        authed_user: authedUser,
      };
    }
    return {
      ok: true,
      team: this.team,
      authed_user: {
        ...authedUser,
        access_token: FAKE_USER_TOKEN,
        scope: SLACK_USER_SCOPES.join(','),
      },
    };
  }
}

function decodeArgs(body: string): Record<string, unknown> {
  return Object.fromEntries(
    [...new URLSearchParams(body)].map(([key, value]) => {
      if (!/^[[{]/.test(value)) return [key, value];
      try {
        return [key, JSON.parse(value) as unknown];
      } catch {
        return [key, value];
      }
    }),
  );
}
