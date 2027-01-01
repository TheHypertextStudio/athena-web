/**
 * `/docket channel`: connect the channel a person is in to one project, program or team.
 *
 * @remarks
 * The channel comes from the command Slack sends, so Docket needs no permission that lists channels
 * and nobody types a channel ID. The work is chosen with a search box that asks Docket for matches
 * as the person types.
 */
import { actor, db, role, type SlackBindingTargetKind, type SlackBroadcastMode } from '@docket/db';
import { satisfies } from '@docket/authz';
import type { SlackClient, SlackViewsOpenInput } from '@docket/integrations';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import type { SlackCommandPayload, SlackInteractionDispatchResult } from '../../lib/slack-app';
import type { SlackCaller } from './app-home';
import { listBindableTargets, upsertChannelBinding } from './channel-bindings';

/** Callback id of the channel setup modal. */
export const CHANNEL_SETUP_CALLBACK_ID = 'docket_channel_setup';

/** Action id of the modal's search box. */
export const CHANNEL_SETUP_TARGET_ACTION = 'docket_channel_target';

const TARGET_BLOCK = 'target';
const MODE_BLOCK = 'mode';
const MODE_ACTION = 'docket_channel_mode';

/** Slack shows at most this many options for one search. */
const MAX_OPTIONS = 100;

/** Where a task card appears, in the words both Slack and Docket settings use. */
export const CARD_PLACEMENT_LABELS: Readonly<Record<SlackBroadcastMode, string>> = {
  contextual: 'Reply in thread, plus channel if new',
  always_broadcast: 'Reply in thread and channel',
  always_thread: 'Reply in thread only',
};

/** The kinds of work a saved message can go to. An initiative holds no tasks, so it is not one. */
type DestinationKind = Extract<SlackBindingTargetKind, 'project' | 'program' | 'team'>;

const KIND_HEADINGS: Readonly<Record<DestinationKind, string>> = {
  project: 'Projects',
  program: 'Programs',
  team: 'Teams',
};

const ChannelMetadata = z.object({ channelId: z.string().min(1), channelName: z.string().min(1) });

/** Whether this person may change how a channel is set up. */
export async function canManageChannels(caller: SlackCaller): Promise<boolean> {
  const [row] = await db
    .select({ capabilities: role.capabilities })
    .from(actor)
    .innerJoin(role, and(eq(actor.roleId, role.id), eq(role.organizationId, caller.organizationId)))
    .where(eq(actor.id, caller.actorId))
    .limit(1);
  return (row?.capabilities ?? []).some((held) => satisfies(held, 'manage'));
}

/**
 * Open the channel setup modal for the channel the command was run in.
 *
 * @returns A message for the person when the modal cannot be opened, otherwise `null`.
 */
export async function openChannelSetup(
  payload: SlackCommandPayload,
  caller: SlackCaller,
  client: SlackClient | null,
): Promise<string | null> {
  if (payload.channelName === 'directmessage') {
    return 'Run `/docket channel` in the channel you want to set up.';
  }
  if (!(await canManageChannels(caller))) {
    return 'Only a workspace admin in Docket can set up a channel.';
  }
  if (!client)
    return 'Slack is not connected to Docket. An admin can connect Slack in Docket’s workspace settings.';
  await client.viewsOpen({
    triggerId: payload.triggerId,
    view: buildSetupView(payload.channelId, payload.channelName || 'privategroup'),
  });
  return null;
}

/**
 * Answer a search box with the work whose name contains what the person typed.
 *
 * @param kinds - The kinds of work the box may offer; every destination kind by default.
 */
export async function suggestChannelTargets(
  organizationId: string,
  query: string,
  kinds: readonly DestinationKind[] = Object.keys(KIND_HEADINGS) as DestinationKind[],
): Promise<SlackInteractionDispatchResult> {
  const needle = query.trim().toLowerCase();
  const matches = (await listBindableTargets(organizationId))
    .filter((target) => target.name.toLowerCase().includes(needle))
    .slice(0, MAX_OPTIONS);
  const groups = kinds
    .map((kind) => ({
      label: plain(KIND_HEADINGS[kind]),
      options: matches
        .filter((target) => target.kind === kind)
        .map((target) => ({ text: plain(target.name), value: `${kind}:${target.id}` })),
    }))
    .filter((group) => group.options.length > 0);
  return { status: 200, body: groups.length > 0 ? { option_groups: groups } : { options: [] } };
}

const SubmittedView = z.object({
  private_metadata: z.string(),
  state: z.object({
    values: z.object({
      [TARGET_BLOCK]: z.object({
        [CHANNEL_SETUP_TARGET_ACTION]: z.object({
          selected_option: z.object({ value: z.string() }),
        }),
      }),
      [MODE_BLOCK]: z.object({
        [MODE_ACTION]: z.object({
          selected_option: z.object({
            value: z.enum(['contextual', 'always_broadcast', 'always_thread']),
          }),
        }),
      }),
    }),
  }),
});

const TargetValue = z
  .templateLiteral([z.enum(['project', 'program', 'team']), ':', z.string()])
  .transform((value) => {
    const [kind, id] = value.split(':') as [DestinationKind, string];
    return { kind, id };
  });

/** Save the channel's setup and show what will happen next. */
export async function submitChannelSetup(
  view: Record<string, unknown>,
  slackTeamId: string,
  caller: SlackCaller,
): Promise<SlackInteractionDispatchResult> {
  if (!(await canManageChannels(caller))) {
    return formError('Only a workspace admin in Docket can set up a channel.');
  }
  const submitted = SubmittedView.parse(view);
  const { channelId, channelName } = ChannelMetadata.parse(JSON.parse(submitted.private_metadata));
  const { values } = submitted.state;
  const target = TargetValue.parse(
    values[TARGET_BLOCK][CHANNEL_SETUP_TARGET_ACTION].selected_option.value,
  );
  const saved = await upsertChannelBinding({
    organizationId: caller.organizationId,
    teamId: slackTeamId,
    channelId,
    channelName,
    targetKind: target.kind,
    targetId: target.id,
    broadcastMode: values[MODE_BLOCK][MODE_ACTION].selected_option.value,
    createdBy: caller.actorId,
  });
  return {
    status: 200,
    body: {
      response_action: 'update',
      view: {
        type: 'modal',
        title: plain('Channel set up'),
        close: plain('Done'),
        blocks: [
          {
            type: 'section',
            text: {
              type: 'plain_text',
              text: `Messages you save from this channel now go to ${saved.targetName}. Invite @Docket here to see task cards.`,
            },
          },
        ],
      },
    },
  };
}

const plain = (text: string) => ({ type: 'plain_text' as const, text: text.slice(0, 75) });

function placementOption(mode: SlackBroadcastMode) {
  return { text: plain(CARD_PLACEMENT_LABELS[mode]), value: mode };
}

function buildSetupView(channelId: string, channelName: string): SlackViewsOpenInput['view'] {
  return {
    type: 'modal',
    callback_id: CHANNEL_SETUP_CALLBACK_ID,
    private_metadata: JSON.stringify({ channelId, channelName }),
    title: plain('Set up channel'),
    submit: plain('Save'),
    close: plain('Cancel'),
    blocks: [
      {
        type: 'input',
        block_id: TARGET_BLOCK,
        label: plain('Save messages from this channel to'),
        element: {
          type: 'external_select',
          action_id: CHANNEL_SETUP_TARGET_ACTION,
          min_query_length: 0,
          placeholder: plain('Search projects, teams and more'),
        },
      },
      {
        type: 'input',
        block_id: MODE_BLOCK,
        label: plain('Docket’s reply with the task'),
        element: {
          type: 'static_select',
          action_id: MODE_ACTION,
          initial_option: placementOption('contextual'),
          options: (Object.keys(CARD_PLACEMENT_LABELS) as SlackBroadcastMode[]).map(
            placementOption,
          ),
        },
      },
    ],
  };
}

function formError(message: string): SlackInteractionDispatchResult {
  return { status: 200, body: { response_action: 'errors', errors: { [TARGET_BLOCK]: message } } };
}
