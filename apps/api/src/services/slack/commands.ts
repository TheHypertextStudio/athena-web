/**
 * `@docket/api` — `/docket` slash command parser and handler for Slack.
 *
 * @remarks
 * Supports the six settled subcommands plus `help`:
 * - `/docket capture [title]`
 * - `/docket now`
 * - `/docket focus [minutes]`
 * - `/docket pause`
 * - `/docket done`
 * - `/docket link`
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
import { resolveLandingTarget } from '../../lib/task-landing';
import { buildHubTodayPayload } from '../../routes/hub-today';
import { enqueueSearchUpsert } from '../../search/write-through';
import { createTimeRecord } from '../../time/commands/create';
import { pauseTimeRecord, stopTimeRecord } from '../../time/commands/lifecycle';
import { loadSchedulingPreferences } from '../scheduling/repository';
import { loadActiveUserTimer, resolveSlackCaller, type SlackCaller } from './app-home';

const DEFAULT_FOCUS_MINUTES = 25;
const MIN_FOCUS_MINUTES = 5;
const MAX_FOCUS_MINUTES = 240;

/** Parsed `/docket` slash command intent. */
export type ParsedDocketCommand =
  | { readonly subcommand: 'capture'; readonly title: string }
  | { readonly subcommand: 'now' }
  | { readonly subcommand: 'focus'; readonly minutes: number }
  | { readonly subcommand: 'pause' }
  | { readonly subcommand: 'done' }
  | { readonly subcommand: 'link' }
  | { readonly subcommand: 'help' }
  | { readonly subcommand: 'invalid_focus' }
  | { readonly subcommand: 'unknown'; readonly token: string };

/** Options for {@link handleDocketCommand}. */
export interface DocketCommandOptions {
  /** Override current clock for deterministic tests. */
  readonly now?: Date;
  /** Override web application origin used in links. */
  readonly webOrigin?: string;
}

const HELP_TEXT = [
  'Docket slash commands:',
  '• `/docket capture [title]` — Save a task into your workspace.',
  '• `/docket now` — Show your active timer or next planned block.',
  '• `/docket focus [minutes]` — Start a Focus timer (default 25 minutes).',
  '• `/docket pause` — Pause your active timer.',
  '• `/docket done` — Stop your active timer.',
  '• `/docket link` — Check or link your personal Slack account.',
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
      return parseFocusMinutes(rest);
    case 'pause':
      return { subcommand: 'pause' };
    case 'done':
      return { subcommand: 'done' };
    case 'link':
      return { subcommand: 'link' };
    case 'help':
      return { subcommand: 'help' };
    default:
      return { subcommand: 'unknown', token };
  }
}

function parseFocusMinutes(rest: string): ParsedDocketCommand {
  if (!rest) return { subcommand: 'focus', minutes: DEFAULT_FOCUS_MINUTES };
  if (!/^\d+$/.test(rest)) return { subcommand: 'invalid_focus' };
  const minutes = Number(rest);
  if (minutes < MIN_FOCUS_MINUTES || minutes > MAX_FOCUS_MINUTES) {
    return { subcommand: 'invalid_focus' };
  }
  return { subcommand: 'focus', minutes };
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
  if (parsed.subcommand === 'invalid_focus') {
    return ephemeral(
      `Pass a focus duration between ${MIN_FOCUS_MINUTES} and ${MAX_FOCUS_MINUTES} minutes, for example \`/docket focus 25\`.`,
    );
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
    return await runWithProvenance(appProvenance('capture'), () =>
      executeCallerCommand(caller, parsed, origin, now),
    );
  } catch {
    return ephemeral('Could not complete that command right now. Try again in Docket.');
  }
}

async function executeCallerCommand(
  caller: SlackCaller,
  parsed: Exclude<
    ParsedDocketCommand,
    { subcommand: 'help' | 'link' | 'invalid_focus' | 'unknown' }
  >,
  origin: string,
  now: Date,
): Promise<SlackCommandDispatchResult> {
  switch (parsed.subcommand) {
    case 'capture':
      return handleCaptureCommand(caller, parsed.title, origin);
    case 'now':
      return handleNowCommand(caller, origin, now);
    case 'focus':
      return handleFocusCommand(caller, parsed.minutes, origin, now);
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
    `Your Slack account is not linked to Docket yet. Connect it at ${origin}/settings/connections.`,
  );
}

async function handleCaptureCommand(
  caller: SlackCaller,
  rawTitle: string,
  origin: string,
): Promise<SlackCommandDispatchResult> {
  if (!rawTitle) {
    return ephemeral(
      'Provide a task title, for example `/docket capture Finalize launch checklist`.',
    );
  }
  const landing = await resolveLandingTarget(caller.organizationId, caller.actorId);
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
      source: 'native',
      createdBy: caller.actorId,
    })
    .returning();
  if (!created) {
    return ephemeral('Could not save that task. Open Docket to create it.');
  }
  await recordCreatedRow('task', created, 'capture');
  await enqueueSearchUpsert(caller.organizationId, 'task', created.id);
  return ephemeral(
    `Saved *${sanitizeSlackMrkdwn(created.title)}* to Docket: ${origin}/orgs/${caller.organizationId}/tasks/${created.id}`,
  );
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
  minutes: number,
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
  const endsAt = new Date(now.getTime() + minutes * 60_000);
  const endClock = endsAt.toISOString().slice(11, 16);
  return ephemeral(
    `Focus started for ${minutes}m (until ${endClock} UTC): *${sanitizeSlackMrkdwn(title)}*. Open ${origin}/focus.`,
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
