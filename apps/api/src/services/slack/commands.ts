/**
 * `@docket/api` — `/docket` slash command parser and handler for Slack.
 *
 * @remarks
 * Supports the six settled subcommands plus `help`:
 * - `/docket capture [title]`
 * - `/docket now`
 * - `/docket focus`
 * - `/docket pause`
 * - `/docket done`
 * - `/docket link`
 * - `/docket channel`
 * - `/docket help`
 *
 * Personal commands always respond with `responseType: 'ephemeral'` when invoked inside shared
 * channels so personal schedules, timers, and account links never leak into room history.
 */
import { db, hub, task } from '@docket/db';
import { localDateString } from '@docket/planning/zoned-time';
import { eq } from 'drizzle-orm';

import type { SlackCommandDispatchResult, SlackCommandPayload } from '../../lib/slack-app';
import { deriveCaptureTitle } from '../../lib/capture-title';
import { webAppOrigin } from '../../lib/github-app';
import { appProvenance, runWithProvenance } from '../../lib/provenance/context';
import { recordCreatedRow } from '../../lib/provenance/record-created';
import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import { resolveCurrentCycleId } from '../../lib/current-cycle';
import { resolveLandingTarget, type LandingTarget } from '../../lib/task-landing';
import { landingStatus } from '../../lib/work-status';
import { buildHubTodayPayload } from '../../routes/hub-today';
import { enqueueSearchUpsert } from '../../search/write-through';
import { createTimeRecord } from '../../time/commands/create';
import { pauseTimeRecord, stopTimeRecord } from '../../time/commands/lifecycle';
import { loadSchedulingPreferences } from '../scheduling/repository';
import { loadActiveUserTimer, resolveSlackCaller, type SlackCaller } from './app-home';
import { openChannelSetup } from './channel-setup';
import { defaultLoadCaptureOrgContext, defaultResolveBotClient } from './router-context';

/** Parsed `/docket` slash command intent. */
export type ParsedDocketCommand =
  | { readonly subcommand: 'capture'; readonly title: string }
  | { readonly subcommand: 'now' }
  | { readonly subcommand: 'focus' }
  | { readonly subcommand: 'pause' }
  | { readonly subcommand: 'done' }
  | { readonly subcommand: 'link' }
  | { readonly subcommand: 'channel' }
  | { readonly subcommand: 'help' }
  | { readonly subcommand: 'unknown'; readonly token: string };

/** Options for {@link handleDocketCommand}. */
export interface DocketCommandOptions {
  /** Override current clock for deterministic tests. */
  readonly now?: Date;
  /** Override web application origin used in links. */
  readonly webOrigin?: string;
  /** Override the bot client used to open modals. */
  readonly resolveBotClient?: typeof defaultResolveBotClient;
}

const HELP_TEXT = [
  'Docket slash commands:',
  '• `/docket capture [title]` — Save a task into your workspace.',
  '• `/docket now` — Show your active timer or next planned block.',
  '• `/docket focus` — Start a Focus timer on your current task.',
  '• `/docket pause` — Pause your active timer.',
  '• `/docket done` — Stop your active timer.',
  '• `/docket link` — Check or link your personal Slack account.',
  '• `/docket channel` — Choose where messages from this channel are saved (admins).',
  '• `/docket help` — Show this command list.',
].join('\n');

/**
 * Parse raw slash-command text after `/docket` into a typed command union.
 *
 * @param rawText - Raw `text` field sent by Slack.
 * @returns Parsed subcommand and normalized arguments.
 */
export function parseDocketCommand(rawText: string): ParsedDocketCommand {
  const trimmed = rawText.trim();
  if (!trimmed) return { subcommand: 'help' };
  const spaceIndex = trimmed.search(/\s/);
  const token = (spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex)).toLowerCase();
  const rest = spaceIndex === -1 ? '' : trimmed.slice(spaceIndex + 1).trim();

  switch (token) {
    case 'capture':
      return { subcommand: 'capture', title: rest };
    case 'now':
      return { subcommand: 'now' };
    case 'focus':
      return { subcommand: 'focus' };
    case 'pause':
      return { subcommand: 'pause' };
    case 'done':
      return { subcommand: 'done' };
    case 'link':
      return { subcommand: 'link' };
    case 'channel':
      return { subcommand: 'channel' };
    case 'help':
      return { subcommand: 'help' };
    default:
      return { subcommand: 'unknown', token };
  }
}

/**
 * Execute a verified `/docket` Slack slash command.
 *
 * @remarks
 * Always returns `responseType: 'ephemeral'` for personal commands (and every error or unlinked
 * prompt) so private schedules and timers never appear in shared channels.
 */
export async function handleDocketCommand(
  payload: SlackCommandPayload,
  options: DocketCommandOptions = {},
): Promise<SlackCommandDispatchResult> {
  const now = options.now ?? new Date();
  const origin = options.webOrigin ?? webAppOrigin();
  const parsed = parseDocketCommand(payload.text);

  if (parsed.subcommand === 'help') {
    return ephemeral(HELP_TEXT);
  }
  if (parsed.subcommand === 'unknown') {
    return ephemeral(`Unknown command \`${sanitizeSlackMrkdwn(parsed.token)}\`.\n\n${HELP_TEXT}`);
  }

  const caller = await resolveSlackCaller(payload.teamId, payload.userId);
  if (parsed.subcommand === 'link') {
    return handleLinkCommand(caller, origin);
  }
  if (!caller) {
    return ephemeral(
      `Link your Slack account in Docket Settings before running \`/docket ${parsed.subcommand}\`: ${origin}/settings/connections`,
    );
  }

  try {
    if (parsed.subcommand === 'channel') {
      const client = await (options.resolveBotClient ?? defaultResolveBotClient)(payload.teamId);
      return ephemeral((await openChannelSetup(payload, caller, client)) ?? '');
    }
    return await runWithProvenance(appProvenance('capture'), () =>
      executeCallerCommand(caller, parsed, { origin, now, channelId: payload.channelId }),
    );
  } catch {
    return ephemeral('Could not complete that command right now. Try again in Docket.');
  }
}

/** The project or program a channel saves to. */
interface ChannelParent {
  readonly projectId: string | null;
  readonly programId: string | null;
}

/** What running a command needs besides who ran it. */
interface CommandContext {
  readonly origin: string;
  readonly now: Date;
  readonly channelId: string;
}

async function executeCallerCommand(
  caller: SlackCaller,
  parsed: Exclude<ParsedDocketCommand, { subcommand: 'help' | 'link' | 'channel' | 'unknown' }>,
  { origin, now, channelId }: CommandContext,
): Promise<SlackCommandDispatchResult> {
  switch (parsed.subcommand) {
    case 'capture':
      return handleCaptureCommand(caller, parsed.title, origin, channelId);
    case 'now':
      return handleNowCommand(caller, origin, now);
    case 'focus':
      return handleFocusCommand(caller, origin, now);
    case 'pause':
      return handlePauseCommand(caller);
    case 'done':
      return handleDoneCommand(caller);
  }
}

function handleLinkCommand(caller: SlackCaller | null, origin: string): SlackCommandDispatchResult {
  if (caller) {
    return ephemeral(
      `Your Slack account is linked to Docket. Manage presence and permissions at ${origin}/settings/connections.`,
    );
  }
  return ephemeral(
    `Your Slack account is not linked to Docket yet. Connect the account at ${origin}/settings/connections.`,
  );
}

async function handleCaptureCommand(
  caller: SlackCaller,
  rawTitle: string,
  origin: string,
  channelId: string,
): Promise<SlackCommandDispatchResult> {
  if (!rawTitle) {
    return ephemeral(
      'Provide a task title, for example `/docket capture Finalize launch checklist`.',
    );
  }
  const landing = await resolveChannelLanding(caller, channelId);
  if (!landing) {
    return ephemeral('No active team is available for capture in this workspace.');
  }
  const [created] = await db
    .insert(task)
    .values({
      organizationId: caller.organizationId,
      title: deriveCaptureTitle(rawTitle),
      description: rawTitle,
      teamId: landing.teamId,
      statusId: landing.statusId,
      state: landing.state,
      assigneeId: landing.assigneeId,
      cycleId: landing.cycleId,
      projectId: landing.projectId,
      programId: landing.programId,
      source: 'native',
      createdBy: caller.actorId,
    })
    .returning();
  if (!created) {
    return ephemeral('Could not save that task. Open Docket to create the task.');
  }
  await recordCreatedRow('task', created, 'capture');
  await enqueueSearchUpsert(caller.organizationId, 'task', created.id);
  return ephemeral(
    `Saved *${sanitizeSlackMrkdwn(created.title)}* to Docket: ${origin}/orgs/${caller.organizationId}/tasks/${created.id}`,
  );
}

/** Where a task saved from a channel goes: the channel's setup, or the workspace's default. */
async function resolveChannelLanding(
  caller: SlackCaller,
  channelId: string,
): Promise<(LandingTarget & ChannelParent) | null> {
  const landing = await resolveLandingTarget(caller.organizationId, caller.actorId);
  if (!landing) return null;
  const { boundParent, channelBinding } = await defaultLoadCaptureOrgContext(caller, channelId);
  const parent = {
    projectId: boundParent?.kind === 'project' ? boundParent.id : null,
    programId: boundParent?.kind === 'program' ? boundParent.id : null,
  };
  if (channelBinding?.targetKind !== 'team') return { ...landing, ...parent };
  const teamId = channelBinding.targetId;
  const [status, cycleId] = await Promise.all([
    landingStatus(caller.organizationId, 'task', teamId),
    resolveCurrentCycleId(caller.organizationId, teamId),
  ]);
  return { ...landing, ...parent, teamId, cycleId, statusId: status.id, state: status.key };
}

async function handleNowCommand(
  caller: SlackCaller,
  origin: string,
  now: Date,
): Promise<SlackCommandDispatchResult> {
  const active = await loadActiveUserTimer(caller.userId);
  if (active) {
    const elapsedMin = Math.max(
      0,
      Math.floor((now.getTime() - active.startedAt.getTime()) / 60_000),
    );
    return ephemeral(
      `Focusing now: *${sanitizeSlackMrkdwn(active.title)}* (${elapsedMin}m elapsed). Use \`/docket pause\` or \`/docket done\`.`,
    );
  }
  const date = await resolveTodayDate(caller.userId, now);
  const today = await buildHubTodayPayload(caller.userId, date);
  const nextItem =
    today.focus.now ?? today.focus.after ?? today.plan.find((item) => item.planStatus !== 'done');
  if (nextItem) {
    return ephemeral(
      `No timer running. Next up: *${sanitizeSlackMrkdwn(nextItem.title)}*. Start with \`/docket focus\` or open ${origin}/plan/day?date=${date}.`,
    );
  }
  return ephemeral(
    `No timer running and no remaining planned blocks. Open ${origin}/plan/day?date=${date}.`,
  );
}

async function handleFocusCommand(
  caller: SlackCaller,
  origin: string,
  now: Date,
): Promise<SlackCommandDispatchResult> {
  const active = await loadActiveUserTimer(caller.userId);
  if (active) {
    return ephemeral(
      `Already focusing on *${sanitizeSlackMrkdwn(active.title)}*. Use \`/docket pause\` or \`/docket done\` first.`,
    );
  }
  const date = await resolveTodayDate(caller.userId, now);
  const today = await buildHubTodayPayload(caller.userId, date);
  const target =
    today.focus.now ?? today.focus.after ?? today.plan.find((item) => item.planStatus !== 'done');
  const title = target?.title ?? 'Focus session';

  await createTimeRecord(caller.userId, {
    startNow: true,
    context: target
      ? {
          organizationId: target.organizationId,
          taskId: target.id,
          label: title,
          contextualRefs: [],
        }
      : {
          organizationId: caller.organizationId,
          label: title,
          contextualRefs: [],
        },
  });
  return ephemeral(
    `Focus timer started: *${sanitizeSlackMrkdwn(title)}*. Stop it with \`/docket done\`.`,
  );
}

async function handlePauseCommand(caller: SlackCaller): Promise<SlackCommandDispatchResult> {
  const active = await loadActiveUserTimer(caller.userId);
  if (!active) return ephemeral('No active timer is running right now.');
  await pauseTimeRecord(caller.userId, active.timeRecordId);
  return ephemeral(`Paused *${sanitizeSlackMrkdwn(active.title)}*.`);
}

async function handleDoneCommand(caller: SlackCaller): Promise<SlackCommandDispatchResult> {
  const active = await loadActiveUserTimer(caller.userId);
  if (!active) return ephemeral('No active timer is running right now.');
  await stopTimeRecord(caller.userId, active.timeRecordId, {
    ...(active.taskId ? {} : { title: active.title }),
  });
  return ephemeral(`Stopped *${sanitizeSlackMrkdwn(active.title)}*.`);
}

async function resolveTodayDate(userId: string, now: Date): Promise<string> {
  const [row] = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  if (!row) return localDateString(now, 'UTC');
  const prefs = await loadSchedulingPreferences(db, row.id);
  return localDateString(now, prefs.timezone);
}

function ephemeral(text: string): SlackCommandDispatchResult {
  return { responseType: 'ephemeral', text };
}
