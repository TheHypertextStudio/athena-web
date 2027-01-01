/**
 * `@docket/api` — Slack App Home Block Kit view builders.
 *
 * @remarks
 * Pure rendering functions transforming a canonical {@link AppHomeSnapshot} into the four ordered
 * App Home sections: Today & Focus, Needs you (all 5 kinds in server urgency order), Working, and
 * Since stories. Every untrusted string passes through {@link sanitizeSlackMrkdwn}.
 */
import { AgentSessionId } from '@docket/athena/ids';
import type {
  ActionsBlockElement,
  Button,
  SectionBlockAccessory,
  SlackBlock,
  SlackViewPayload,
} from '@docket/integrations';
import { DEFAULT_DEFERRAL_THRESHOLDS } from '@docket/planning/deferral';
import type { z } from 'zod';

import type { HubNeedsYouItem, HubNeedsYouRef, HubWorkingOut } from '../../contracts/hub-decisions';
import type { HubSinceOut } from '../../contracts/hub-since';
import { webAppOrigin } from '../../lib/github-app';
import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import {
  APP_HOME_ACTION_IDS,
  signAppHomeToken,
  type AppHomeSnapshot,
  type AppHomeViewOptions,
} from './app-home';

const MAX_ROWS = 5;
type NeedsYouItemInput = z.input<typeof HubNeedsYouItem>;
type WorkingItemInput = NonNullable<z.input<typeof HubWorkingOut>['items']>[number];
type ClaimItemInput = NonNullable<z.input<typeof HubWorkingOut>['claims']>[number];
type SinceStoryInput = z.input<typeof HubSinceOut>['items'][number];
interface NeedsYouLabel {
  readonly title: string;
  readonly text: string;
}

/** Build the Slack App Home Block Kit view with 4 canonical ordered sections. */
export function buildAppHomeView(
  snapshot: AppHomeSnapshot,
  options: AppHomeViewOptions = {},
): SlackViewPayload {
  const origin = options.webOrigin ?? webAppOrigin();
  const nowMs = options.nowMs ?? snapshot.now.getTime();
  const blocks: SlackBlock[] = [
    ...buildTodaySection(snapshot, origin, nowMs),
    { type: 'divider' },
    ...buildNeedsYouSection(snapshot, origin, nowMs),
    { type: 'divider' },
    ...buildWorkingSection(snapshot, nowMs),
    { type: 'divider' },
    ...buildSinceSection(snapshot, origin, nowMs),
  ];
  return { type: 'home', blocks: blocks.slice(0, 100) };
}

function buildDirectiveBanner(snapshot: AppHomeSnapshot): SlackBlock[] {
  const directive = snapshot.directive;
  if (!directive) return [];
  const label = directive.posture.replaceAll('_', ' ');
  const focus = directive.recommendedTitle
    ? `\nNext focus: ${sanitizeSlackMrkdwn(directive.recommendedTitle)}`
    : '';
  return [
    section(
      `*Directive posture · ${sanitizeSlackMrkdwn(label)}*\n${sanitizeSlackMrkdwn(directive.reason)}${focus}`,
    ),
  ];
}

function buildTodaySection(snapshot: AppHomeSnapshot, origin: string, nowMs: number): SlackBlock[] {
  const timer = snapshot.activeTimer;
  const blocks: SlackBlock[] = [
    ...buildDirectiveBanner(snapshot),
    header('today_focus_strip', `Today · ${snapshot.date}`),
  ];
  if (timer) {
    const elapsedMin = Math.max(0, Math.floor((nowMs - timer.startedAt.getTime()) / 60_000));
    const pauseTok = signAppHomeToken(
      { kind: 'timer_pause', userId: snapshot.userId, timeRecordId: timer.timeRecordId },
      nowMs,
    );
    const doneTok = signAppHomeToken(
      { kind: 'timer_done', userId: snapshot.userId, timeRecordId: timer.timeRecordId },
      nowMs,
    );
    blocks.push(
      section(`*Focusing now:* ${sanitizeSlackMrkdwn(timer.title)} (${elapsedMin}m elapsed)`),
    );
    blocks.push({
      type: 'actions',
      block_id: 'today_timer_actions',
      elements: [
        actionButton('Pause', APP_HOME_ACTION_IDS.timerPause, pauseTok),
        actionButton('Done', APP_HOME_ACTION_IDS.timerDone, doneTok, 'primary'),
        linkButton('Open Focus', `${origin}/focus`),
      ],
    });
  }
  blocks.push(buildDayPlanBlock(snapshot, origin));
  return blocks;
}

function buildDayPlanBlock(snapshot: AppHomeSnapshot, origin: string): SlackBlock {
  if (snapshot.today.planState === 'unplanned') {
    return section(
      'No accepted plan for today yet. Plan the day in Docket so priorities fit your schedule.',
      linkButton('Open Daily Planner', `${origin}/plan/day?date=${snapshot.date}`),
    );
  }
  const remaining = snapshot.today.plan.filter((item) => item.planStatus !== 'done');
  if (remaining.length === 0) {
    return section(
      'Your accepted plan for today is clear.',
      linkButton('Open Today', `${origin}/today`),
    );
  }
  const lines = remaining.slice(0, MAX_ROWS).map((item) => {
    const reason = item.reason ? ` · ${sanitizeSlackMrkdwn(item.reason)}` : '';
    return `• ${sanitizeSlackMrkdwn(item.title)}${reason}`;
  });
  const extra =
    remaining.length > MAX_ROWS
      ? `\n_${remaining.length - MAX_ROWS} more planned blocks in Docket._`
      : '';
  return section(
    `*Remaining planned blocks (${remaining.length}):*\n${lines.join('\n')}${extra}`,
    linkButton('Open Daily Planner', `${origin}/plan/day?date=${snapshot.date}`),
  );
}

function buildNeedsYouSection(
  snapshot: AppHomeSnapshot,
  origin: string,
  nowMs: number,
): SlackBlock[] {
  const blocks: SlackBlock[] = [
    header('needs_you_header', `Needs you (${snapshot.needsYou.total})`),
  ];
  if (snapshot.needsYou.items.length === 0) {
    blocks.push(section('Nothing is waiting on your decision or reply right now.'));
    return blocks;
  }
  for (const item of snapshot.needsYou.items) {
    blocks.push(
      ...buildNeedsYouItemBlocks(
        snapshot.userId,
        item,
        origin,
        nowMs,
        snapshot.athenaEnabled === true,
      ),
    );
  }
  const omitted = snapshot.needsYou.total - snapshot.needsYou.items.length;
  if (omitted > 0) {
    blocks.push(contextLine(`${omitted} more items waiting in <${origin}/today|Docket Today>.`));
  }
  return blocks;
}

interface BuildNeedsYouActionsInput {
  readonly userId: string;
  readonly item: NeedsYouItemInput;
  readonly title: string;
  readonly origin: string;
  readonly nowMs: number;
  readonly athenaEnabled: boolean;
}

function buildNeedsYouItemBlocks(
  userId: string,
  item: NeedsYouItemInput,
  origin: string,
  nowMs: number,
  athenaEnabled: boolean,
): SlackBlock[] {
  const label = describeNeedsYouLabel(item);
  const deferHint =
    (item.deferCount ?? 0) >= DEFAULT_DEFERRAL_THRESHOLDS.itemDeferralThreshold - 1
      ? '\n_Next deferral requires a private reason._'
      : '';
  const elements = buildNeedsYouActions({
    userId,
    item,
    title: label.title,
    origin,
    nowMs,
    athenaEnabled,
  });
  return [
    section(`${label.text}${deferHint}`),
    ...(elements.length > 0 ? [{ type: 'actions' as const, elements }] : []),
  ];
}

function describeNeedsYouLabel(item: NeedsYouItemInput): NeedsYouLabel {
  const agentName = sanitizeSlackMrkdwn(item.agent.name);
  switch (item.kind) {
    case 'decision':
      return describeDecisionLabel(item, agentName);
    case 'question':
      return describeQuestionLabel(item, agentName);
    case 'review': {
      const summary = item.summary ? `\n${sanitizeSlackMrkdwn(item.summary)}` : '';
      return {
        title: item.task.title,
        text: `*Review · ${sanitizeSlackMrkdwn(item.task.title)}*\n${agentName} submitted work for review.${summary}`,
      };
    }
    case 'blocked':
      return {
        title: item.task.title,
        text: `*Blocked · ${sanitizeSlackMrkdwn(item.task.title)}*\n${agentName} stopped: ${sanitizeSlackMrkdwn(item.reason)}`,
      };
    case 'context_request':
      return {
        title: item.title,
        text: `*Context request · ${sanitizeSlackMrkdwn(item.title)}*\n${sanitizeSlackMrkdwn(item.from.name)} asked for context (does not transfer decision authority).${item.note ? `\n${sanitizeSlackMrkdwn(item.note)}` : ''}`,
      };
  }
}

function describeDecisionLabel(
  item: Extract<NeedsYouItemInput, { kind: 'decision' }>,
  agentName: string,
): NeedsYouLabel {
  const title = item.task?.title ?? `${item.agent.name} proposal`;
  const rationale = item.rationale ? `\n${sanitizeSlackMrkdwn(item.rationale)}` : '';
  const plural = item.items.length === 1 ? '' : 's';
  return {
    title,
    text: `*Decision · ${sanitizeSlackMrkdwn(title)}*\n${agentName} proposed ${item.items.length} action${plural}.${rationale}`,
  };
}

function describeQuestionLabel(
  item: Extract<NeedsYouItemInput, { kind: 'question' }>,
  agentName: string,
): NeedsYouLabel {
  const urgency = item.question.timeSensitive
    ? ` · Expires ${item.question.expiresAt.slice(0, 16).replace('T', ' ')} UTC`
    : '';
  return {
    title: item.question.question,
    text: `*Question · ${sanitizeSlackMrkdwn(item.question.task.title)}*${urgency}\n${agentName}: ${sanitizeSlackMrkdwn(item.question.question)}`,
  };
}

function refForNeedsYouItem(item: NeedsYouItemInput): HubNeedsYouRef {
  switch (item.kind) {
    case 'decision':
      return {
        kind: 'decision',
        sessionId: AgentSessionId.parse(item.sessionId),
        proposalGroupId: item.proposalGroupId,
      };
    case 'question':
      return { kind: 'question', elicitationId: item.question.id };
    case 'review':
      return { kind: 'review', claimId: item.claimId };
    case 'blocked':
      return { kind: 'blocked', claimId: item.claimId };
    case 'context_request':
      return { kind: 'context_request', requestId: item.requestId };
  }
}

function buildNeedsYouActions(input: BuildNeedsYouActionsInput): ActionsBlockElement[] {
  const { userId, item, title, origin, nowMs, athenaEnabled } = input;
  const itemRefJson = JSON.stringify(refForNeedsYouItem(item));
  const expiresAt = item.kind === 'question' ? item.question.expiresAt : null;
  const deferBtn = actionButton(
    'Snooze',
    APP_HOME_ACTION_IDS.defer,
    signAppHomeToken({ kind: 'defer', userId, itemRefJson, title, expiresAt }, nowMs),
  );
  const buttons = [...primaryNeedsYouButtons(userId, item, title, origin, nowMs), deferBtn];
  if (item.kind !== 'context_request' && item.organizationId) {
    const scope = { userId, itemRefJson, organizationId: item.organizationId, title };
    buttons.push(
      actionButton(
        'Ask teammate',
        APP_HOME_ACTION_IDS.delegateOpen,
        signAppHomeToken({ kind: 'delegate', ...scope }, nowMs),
      ),
    );
    if (athenaEnabled) {
      buttons.push(
        actionButton(
          'Ask Athena for context',
          APP_HOME_ACTION_IDS.askAthenaContext,
          signAppHomeToken({ kind: 'ask_athena_context', ...scope }, nowMs),
        ),
      );
    }
  }
  return buttons;
}

function primaryNeedsYouButtons(
  userId: string,
  item: NeedsYouItemInput,
  title: string,
  origin: string,
  nowMs: number,
): ActionsBlockElement[] {
  switch (item.kind) {
    case 'decision':
      return decisionButtons(userId, item, nowMs);
    case 'question':
      return [
        actionButton(
          'Answer',
          APP_HOME_ACTION_IDS.questionOpen,
          signAppHomeToken(
            {
              kind: 'question',
              userId,
              elicitationId: item.question.id,
              questionText: item.question.question,
              specKind: specKindOf(item.question.spec),
            },
            nowMs,
          ),
          'primary',
        ),
      ];
    case 'review':
      return [
        actionButton(
          'Accept',
          APP_HOME_ACTION_IDS.reviewAccept,
          signAppHomeToken({ kind: 'review_accept', userId, claimId: item.claimId }, nowMs),
          'primary',
        ),
        actionButton(
          'Send back',
          APP_HOME_ACTION_IDS.reviewReturnOpen,
          signAppHomeToken(
            { kind: 'work_reply', userId, claimId: item.claimId, itemKind: 'review', title },
            nowMs,
          ),
        ),
        linkButton(
          'Open resources',
          `${origin}/orgs/${item.organizationId}/tasks/${item.task.id}?tab=resources`,
        ),
      ];
    case 'blocked':
      return [
        actionButton(
          'Reply',
          APP_HOME_ACTION_IDS.blockedOpen,
          signAppHomeToken(
            { kind: 'work_reply', userId, claimId: item.claimId, itemKind: 'blocked', title },
            nowMs,
          ),
          'primary',
        ),
      ];
    case 'context_request':
      return [
        actionButton(
          'Send context',
          APP_HOME_ACTION_IDS.contextOpen,
          signAppHomeToken(
            { kind: 'context_reply', userId, requestId: item.requestId, title },
            nowMs,
          ),
          'primary',
        ),
      ];
  }
}

function decisionButtons(
  userId: string,
  item: Extract<NeedsYouItemInput, { kind: 'decision' }>,
  nowMs: number,
): Button[] {
  const base = {
    kind: 'decision' as const,
    userId,
    executorKind: item.executorKind,
    organizationId: item.organizationId,
    sessionId: item.sessionId,
    proposalGroupId: item.proposalGroupId,
  };
  return [
    actionButton(
      'Approve',
      APP_HOME_ACTION_IDS.decisionApprove,
      signAppHomeToken({ ...base, decision: 'approve' }, nowMs),
      'primary',
    ),
    actionButton(
      'Reject',
      APP_HOME_ACTION_IDS.decisionReject,
      signAppHomeToken({ ...base, decision: 'reject' }, nowMs),
      'danger',
    ),
  ];
}

function buildWorkingSection(snapshot: AppHomeSnapshot, nowMs: number): SlackBlock[] {
  const claims = snapshot.working.claims ?? [];
  const latticeQueued = snapshot.working.latticeQueued ?? 0;
  const blocks: SlackBlock[] = [
    header('working_strip', `Working (${snapshot.working.total + claims.length})`),
    contextLine(
      `${snapshot.working.total} active session${snapshot.working.total === 1 ? '' : 's'} · ${claims.length} claimed task${claims.length === 1 ? '' : 's'} · ${latticeQueued} latticeQueued`,
    ),
  ];
  if (snapshot.working.items.length === 0 && claims.length === 0) {
    blocks.push(section('No agents are running or holding claims right now.'));
    return blocks;
  }
  for (const s of snapshot.working.items.slice(0, MAX_ROWS))
    blocks.push(workingSessionBlock(snapshot.userId, s, nowMs));
  for (const c of claims.slice(0, MAX_ROWS)) blocks.push(workingClaimBlock(c));
  return blocks;
}

function workingSessionBlock(userId: string, s: WorkingItemInput, nowMs: number): SlackBlock {
  const taskPart = s.task ? ` · ${sanitizeSlackMrkdwn(s.task.title)}` : '';
  const stepPart = s.currentStep ? `\n${sanitizeSlackMrkdwn(s.currentStep)}` : '';
  const stopTok = signAppHomeToken(
    {
      kind: 'session_stop',
      userId,
      executorKind: s.executorKind,
      organizationId: s.organizationId,
      sessionId: s.sessionId,
    },
    nowMs,
  );
  return section(
    `*${sanitizeSlackMrkdwn(s.agent.name)}* (${s.status})${taskPart}${stepPart}`,
    actionButton('Stop', APP_HOME_ACTION_IDS.sessionStop, stopTok, 'danger'),
  );
}

function workingClaimBlock(claim: ClaimItemInput): SlackBlock {
  const seen = claim.lastActivityAt.slice(0, 16).replace('T', ' ');
  return section(
    `*${sanitizeSlackMrkdwn(claim.agent.name)}* · ${sanitizeSlackMrkdwn(claim.task.title)}\nExternal claim active (last seen ${seen} UTC)`,
  );
}

function buildSinceSection(snapshot: AppHomeSnapshot, origin: string, nowMs: number): SlackBlock[] {
  const blocks: SlackBlock[] = [
    header('since_stories', `Since you last looked (${snapshot.since.total})`),
  ];
  if (snapshot.since.items.length === 0) {
    blocks.push(section('You are caught up across your workspaces.'));
    return blocks;
  }
  for (const story of snapshot.since.items.slice(0, MAX_ROWS))
    blocks.push(sinceStoryBlock(story, origin));
  const through = snapshot.since.newest ?? snapshot.now.toISOString();
  blocks.push({
    type: 'actions',
    block_id: 'since_actions',
    elements: [
      actionButton(
        'Mark caught up',
        APP_HOME_ACTION_IDS.sinceMarkCaughtUp,
        signAppHomeToken({ kind: 'since_seen', userId: snapshot.userId, through }, nowMs),
      ),
    ],
  });
  return blocks;
}

function sinceStoryBlock(story: SinceStoryInput, origin: string): SlackBlock {
  const flag = story.risk ? 'At risk · ' : '';
  const link =
    story.subject.docketId && story.subject.kind === 'work_item'
      ? ` · <${origin}/orgs/${story.organizationId}/tasks/${story.subject.docketId}|Open>`
      : '';
  return section(
    `*${flag}${sanitizeSlackMrkdwn(story.subject.title)}* (${story.eventCount} event${story.eventCount === 1 ? '' : 's'})\n${sanitizeSlackMrkdwn(story.headline)}${link}`,
  );
}

function specKindOf(spec: unknown): string {
  if (spec && typeof spec === 'object' && 'kind' in spec) {
    const kind = (spec as Record<string, unknown>)['kind'];
    if (typeof kind === 'string') return kind;
  }
  return 'text';
}

function header(blockId: string, text: string): SlackBlock {
  return { type: 'header', block_id: blockId, text: { type: 'plain_text', text } };
}

function section(text: string, accessory?: SectionBlockAccessory): SlackBlock {
  return { type: 'section', text: { type: 'mrkdwn', text }, ...(accessory ? { accessory } : {}) };
}

function contextLine(text: string): SlackBlock {
  return { type: 'context', elements: [{ type: 'mrkdwn', text }] };
}

function actionButton(
  text: string,
  actionId: string,
  value: string,
  style?: 'primary' | 'danger',
): Button {
  return {
    type: 'button',
    text: { type: 'plain_text', text },
    action_id: actionId,
    value,
    ...(style ? { style } : {}),
  };
}

function linkButton(text: string, url: string): Button {
  return { type: 'button', text: { type: 'plain_text', text }, url };
}
