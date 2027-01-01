/**
 * `@docket/api` — Slack Quick Capture Block Kit modal builder, opener, and submission parser.
 */
import { db, slackChannelBinding, type Database } from '@docket/db';
import type { PlainTextOption, SlackBlock, SlackViewPayload } from '@docket/integrations';
import { truncateTitle } from '@docket/work/task-titles';
import {
  resolveVocabularyTerm,
  type VocabularyKey,
  type VocabularySkin,
} from '@docket/work/vocabulary';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';

import { ValidationError } from '../../error';
import { deriveCaptureTitle } from '../../lib/capture-title';
import { sanitizeSlackMrkdwn, stripSlackControlTokens } from '../../lib/slack-untrusted';
import { buildAthenaDraftSlot } from './athena-assistant';
import {
  buildCaptureIdempotencyKey,
  formatSlackTs,
  matchesCaptureEmoji,
  MAX_METADATA_TEXT_CHARS,
  QUICK_CAPTURE_ACTION_IDS,
  QUICK_CAPTURE_CALLBACK_ID,
  VALID_CAPTURE_PRIORITIES,
  type CaptureParentOption,
  type CapturePriority,
  type CaptureSelectOption,
  type OpenQuickCaptureModalInput,
  type OpenQuickCaptureModalResult,
  type QuickCaptureBroadcastSlot,
  type QuickCaptureChannelDefaults,
  type QuickCaptureModalInput,
  type QuickCapturePrivateMetadata,
  type QuickCaptureSourceMessage,
  type QuickCaptureSubmission,
} from './capture-types';

interface ParsedParentChoice {
  readonly kind: 'project' | 'program' | 'initiative';
  readonly id: string;
}

function plainOption(text: string, value: string): PlainTextOption {
  return { text: { type: 'plain_text', text: text.slice(0, 75), emoji: true }, value };
}

function findOption(
  options: readonly CaptureSelectOption[],
  id: string | undefined,
): PlainTextOption | undefined {
  if (!id) return undefined;
  const match = options.find((opt) => opt.id === id);
  return match ? plainOption(match.label, match.id) : undefined;
}

function parentOptionValue(kind: CaptureParentOption['kind'], id: string): string {
  return `${kind}:${id}`;
}

function parseParentOptionValue(raw: string | null | undefined): ParsedParentChoice | null {
  if (!raw) return null;
  const sep = raw.indexOf(':');
  if (sep <= 0) return null;
  const kind = raw.slice(0, sep);
  const id = raw.slice(sep + 1);
  if (!id) return null;
  if (kind === 'project' || kind === 'program' || kind === 'initiative') return { kind, id };
  return null;
}

function vocabLabel(skin: VocabularySkin | null | undefined, key: VocabularyKey): string {
  return resolveVocabularyTerm(skin, key).singular;
}

function resolveDefaultParent(input: QuickCaptureModalInput): string | undefined {
  if (input.defaultParentValue) return input.defaultParentValue;
  const binding = input.channelBinding;
  if (!binding || binding.targetKind === 'team') return undefined;
  return parentOptionValue(binding.targetKind, binding.targetId);
}

function resolveDefaultTeam(input: QuickCaptureModalInput): string | undefined {
  if (input.defaultTeamId) return input.defaultTeamId;
  if (input.channelBinding?.targetKind === 'team') return input.channelBinding.targetId;
  return input.teams[0]?.id;
}

function buildBroadcastBlocks(slot: QuickCaptureBroadcastSlot): readonly SlackBlock[] {
  const cleanChannel = slot.channelName.replace(/^#/, '');
  const safeChannel = sanitizeSlackMrkdwn(cleanChannel);
  const safeReason = sanitizeSlackMrkdwn(slot.reason);
  if (slot.disabled) {
    return [
      {
        type: 'section',
        block_id: QUICK_CAPTURE_ACTION_IDS.broadcastBlock,
        text: {
          type: 'mrkdwn',
          text: `*Also post card to #${safeChannel}* — unavailable\n${safeReason}`,
        },
      },
    ];
  }
  const option = plainOption(`Also post card to #${cleanChannel}`, 'yes');
  return [
    {
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.broadcastBlock,
      optional: true,
      label: { type: 'plain_text', text: 'Channel card', emoji: false },
      element: {
        type: 'checkboxes',
        action_id: QUICK_CAPTURE_ACTION_IDS.broadcastAction,
        options: [option],
        ...(slot.preselected ? { initial_options: [option] } : {}),
      },
    },
    { type: 'context', elements: [{ type: 'mrkdwn', text: safeReason }] },
  ];
}

function buildAttachedContextPreview(source: QuickCaptureSourceMessage): readonly SlackBlock[] {
  const safeChannel = sanitizeSlackMrkdwn(source.channelName.replace(/^#/, ''));
  const safeAuthor = sanitizeSlackMrkdwn(source.authorDisplayName ?? 'Unknown author');
  const sentIso = formatSlackTs(source.sourceMessageTs) ?? source.sourceMessageTs;
  const linkLine = source.permalink
    ? `<${source.permalink}|Open in Slack>`
    : 'Permalink unavailable';
  return [
    { type: 'divider' },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Attached context preview*\n#${safeChannel} · ${safeAuthor} · ${sentIso}\n${linkLine}`,
      },
    },
  ];
}

function buildPrivateMetadata(input: QuickCaptureModalInput): string {
  const { source, broadcastSlot } = input;
  const payload: QuickCapturePrivateMetadata = {
    integrationId: source.integrationId,
    organizationId: source.organizationId,
    teamId: source.teamId,
    channelId: source.channelId,
    channelName: source.channelName.replace(/^#/, ''),
    sourceMessageTs: source.sourceMessageTs,
    threadTs: source.threadTs,
    permalink: source.permalink ?? null,
    authorSlackUserId: source.authorSlackUserId ?? null,
    authorDisplayName: source.authorDisplayName ?? null,
    sourceMessageText: stripSlackControlTokens(source.messageText).slice(
      0,
      MAX_METADATA_TEXT_CHARS,
    ),
    replyCount: Math.max(0, source.replyCount ?? 0),
    isSlackConnect: source.isSlackConnect === true,
    broadcastDisabled: broadcastSlot.disabled,
    broadcastReason: broadcastSlot.reason,
    idempotencyKey: buildCaptureIdempotencyKey(source),
  };
  return JSON.stringify(payload);
}

function buildDestinationBlocks(
  input: QuickCaptureModalInput,
  teamLabel: string,
  parentLabel: string,
  selectedTeamId: string | undefined,
  selectedParentVal: string | undefined,
): readonly SlackBlock[] {
  const workspaceId = input.defaultWorkspaceId ?? input.source.organizationId;
  const initialWorkspace = findOption(input.workspaces, workspaceId);
  const initialTeam = findOption(input.teams, selectedTeamId);
  const blocks: SlackBlock[] = [
    {
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.workspaceBlock,
      label: { type: 'plain_text', text: 'Workspace', emoji: false },
      element: {
        type: 'static_select',
        action_id: QUICK_CAPTURE_ACTION_IDS.workspaceAction,
        options: input.workspaces.map((opt) => plainOption(opt.label, opt.id)),
        ...(initialWorkspace ? { initial_option: initialWorkspace } : {}),
      },
    },
    {
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.teamBlock,
      label: { type: 'plain_text', text: teamLabel, emoji: false },
      element: {
        type: 'static_select',
        action_id: QUICK_CAPTURE_ACTION_IDS.teamAction,
        options: input.teams.map((opt) => plainOption(opt.label, opt.id)),
        ...(initialTeam ? { initial_option: initialTeam } : {}),
      },
    },
  ];
  const parents = input.parents;
  if (parents !== undefined) {
    // A search box, so a workspace with hundreds of projects can still reach every one.
    const matched = parents.find(
      (opt) => parentOptionValue(opt.kind, opt.id) === selectedParentVal,
    );
    blocks.push({
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.parentBlock,
      optional: true,
      label: { type: 'plain_text', text: `${parentLabel} (optional)`, emoji: false },
      element: {
        type: 'external_select',
        action_id: QUICK_CAPTURE_ACTION_IDS.parentAction,
        min_query_length: 0,
        placeholder: { type: 'plain_text', text: 'Search projects and programs', emoji: false },
        ...(matched
          ? {
              initial_option: plainOption(
                matched.label,
                parentOptionValue(matched.kind, matched.id),
              ),
            }
          : {}),
      },
    });
  }
  return blocks;
}

function buildOwnerAndTimingBlocks(input: QuickCaptureModalInput): readonly SlackBlock[] {
  const priorityOptions = [
    plainOption('No priority', 'none'),
    plainOption('Low', 'low'),
    plainOption('Medium', 'medium'),
    plainOption('High', 'high'),
    plainOption('Urgent', 'urgent'),
  ];
  const initialPriority = priorityOptions.find(
    (opt) => opt.value === (input.defaultPriority ?? 'none'),
  );
  const blocks: SlackBlock[] = [];
  const assignees = input.assignees ?? [];
  if (assignees.length > 0) {
    const initialAssignee = findOption(assignees, input.defaultAssigneeId);
    blocks.push({
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.assigneeBlock,
      optional: true,
      label: { type: 'plain_text', text: 'Assignee', emoji: false },
      element: {
        type: 'static_select',
        action_id: QUICK_CAPTURE_ACTION_IDS.assigneeAction,
        options: assignees.map((opt) => plainOption(opt.label, opt.id)),
        ...(initialAssignee ? { initial_option: initialAssignee } : {}),
      },
    });
  }
  blocks.push({
    type: 'input',
    block_id: QUICK_CAPTURE_ACTION_IDS.priorityBlock,
    label: { type: 'plain_text', text: 'Priority', emoji: false },
    element: {
      type: 'static_select',
      action_id: QUICK_CAPTURE_ACTION_IDS.priorityAction,
      options: priorityOptions,
      ...(initialPriority ? { initial_option: initialPriority } : {}),
    },
  });
  blocks.push({
    type: 'input',
    block_id: QUICK_CAPTURE_ACTION_IDS.dueDateBlock,
    optional: true,
    label: { type: 'plain_text', text: 'Target date', emoji: false },
    element: {
      type: 'datepicker',
      action_id: QUICK_CAPTURE_ACTION_IDS.dueDateAction,
      placeholder: { type: 'plain_text', text: 'Select a date', emoji: false },
      ...(input.defaultDueDate ? { initial_date: input.defaultDueDate } : {}),
    },
  });
  return blocks;
}

/**
 * Build the ordered Block Kit Quick Capture modal view.
 *
 * @remarks
 * Field order matches Section 4.1 of the Slack design brief: Title, Destination (vocabulary
 * labels), Owner and timing, unchecked `Add to Today` toggle, contextual broadcast slot, and
 * read-only `Attached context preview`. Renders `Draft with Athena` when `athenaDraftEnabled` is true.
 */
export function buildQuickCaptureModalView(input: QuickCaptureModalInput): SlackViewPayload {
  const cleanedTitle = deriveCaptureTitle(stripSlackControlTokens(input.source.messageText));
  const taskTerm = vocabLabel(input.vocabulary, 'task');
  const teamTerm = vocabLabel(input.vocabulary, 'team');
  const parentKey: VocabularyKey =
    input.channelBinding?.targetKind === 'initiative' ||
    input.channelBinding?.targetKind === 'program'
      ? input.channelBinding.targetKind
      : 'project';
  const parentTerm = vocabLabel(input.vocabulary, parentKey);
  const selectedTeamId = resolveDefaultTeam(input);
  const selectedParentVal = resolveDefaultParent(input);
  const selectedTeamLabel =
    input.teams.find((t) => t.id === selectedTeamId)?.label ?? input.source.organizationName;
  const selectedParentLabel = (input.parents ?? []).find(
    (p) => parentOptionValue(p.kind, p.id) === selectedParentVal,
  )?.label;
  const destination = selectedParentLabel
    ? `${selectedTeamLabel} · ${selectedParentLabel}`
    : selectedTeamLabel;

  const blocks: SlackBlock[] = [
    {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `Saves to ${sanitizeSlackMrkdwn(destination)} with this Slack thread attached.`,
        },
      ],
    },
    {
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.titleBlock,
      label: { type: 'plain_text', text: `${taskTerm} title`, emoji: false },
      element: {
        type: 'plain_text_input',
        action_id: QUICK_CAPTURE_ACTION_IDS.titleAction,
        initial_value: cleanedTitle,
        placeholder: {
          type: 'plain_text',
          text: 'Write an action phrase (e.g. Confirm vendor invoice)',
          emoji: false,
        },
        max_length: 120,
      },
    },
    ...buildDestinationBlocks(input, teamTerm, parentTerm, selectedTeamId, selectedParentVal),
    ...buildOwnerAndTimingBlocks(input),
    {
      type: 'input',
      block_id: QUICK_CAPTURE_ACTION_IDS.addToTodayBlock,
      optional: true,
      label: { type: 'plain_text', text: 'Daily plan', emoji: false },
      element: {
        type: 'checkboxes',
        action_id: QUICK_CAPTURE_ACTION_IDS.addToTodayAction,
        options: [plainOption('Add to Today', 'add_to_today')],
      },
    },
    ...buildBroadcastBlocks(input.broadcastSlot),
    ...(input.athenaDraftEnabled ? buildAthenaDraftSlot(input.source) : []),
    ...buildAttachedContextPreview(input.source),
  ];

  return {
    type: 'modal',
    callback_id: QUICK_CAPTURE_CALLBACK_ID,
    title: { type: 'plain_text', text: `Create ${taskTerm}`.slice(0, 24), emoji: false },
    submit: { type: 'plain_text', text: 'Create', emoji: false },
    close: { type: 'plain_text', text: 'Cancel', emoji: false },
    private_metadata: buildPrivateMetadata(input),
    blocks,
  };
}

async function loadChannelDefaults(
  database: Database,
  organizationId: string,
  teamId: string,
  channelId: string,
): Promise<QuickCaptureChannelDefaults | null> {
  const [binding] = await database
    .select({
      targetKind: slackChannelBinding.targetKind,
      targetId: slackChannelBinding.targetId,
      channelName: slackChannelBinding.channelName,
      broadcastMode: slackChannelBinding.broadcastMode,
    })
    .from(slackChannelBinding)
    .where(
      and(
        eq(slackChannelBinding.organizationId, organizationId),
        eq(slackChannelBinding.teamId, teamId),
        eq(slackChannelBinding.channelId, channelId),
      ),
    )
    .limit(1);
  return binding ?? null;
}

/**
 * Open the Quick Capture modal for a Message Shortcut or configured capture reaction.
 * Reaction triggers only open when matching an org/user configured standard or custom emoji.
 */
export async function openQuickCaptureModal(
  input: OpenQuickCaptureModalInput,
): Promise<OpenQuickCaptureModalResult> {
  if (input.triggerKind === 'reaction_added') {
    if (!input.reactionName || !matchesCaptureEmoji(input.reactionName, input.emojiConfig)) {
      return { opened: false, reason: 'emoji_not_configured' };
    }
  }
  const database = input.database ?? db;
  const channelBinding =
    input.channelBinding !== undefined
      ? input.channelBinding
      : await loadChannelDefaults(
          database,
          input.source.organizationId,
          input.source.teamId,
          input.source.channelId,
        );
  const broadcastSlot =
    input.broadcastSlot ??
    (input.resolveBroadcastSlot
      ? await input.resolveBroadcastSlot({ source: input.source, channelBinding })
      : {
          channelName: input.source.channelName,
          preselected: false,
          disabled: false,
          reason: 'Unchecked: default thread reply',
        });
  const view = buildQuickCaptureModalView({
    source: input.source,
    ...(input.vocabulary !== undefined ? { vocabulary: input.vocabulary } : {}),
    channelBinding,
    workspaces: input.workspaces,
    teams: input.teams,
    ...(input.parents !== undefined ? { parents: input.parents } : {}),
    ...(input.assignees !== undefined ? { assignees: input.assignees } : {}),
    ...(input.defaultAssigneeId !== undefined
      ? { defaultAssigneeId: input.defaultAssigneeId }
      : {}),
    broadcastSlot,
  });
  const result = await input.slackClient.viewsOpen({ triggerId: input.triggerId, view });
  return { opened: true, viewId: result.view.id, view, channelBinding };
}

function readStateField(
  values: Record<string, unknown>,
  blockId: string,
  actionId: string,
): Record<string, unknown> | undefined {
  const block = values[blockId];
  if (!block || typeof block !== 'object') return undefined;
  const field = (block as Record<string, unknown>)[actionId];
  if (!field || typeof field !== 'object') return undefined;
  return field as Record<string, unknown>;
}

function readSelectedValue(
  values: Record<string, unknown>,
  blockId: string,
  actionId: string,
): string | undefined {
  const selected = readStateField(values, blockId, actionId)?.['selected_option'];
  if (!selected || typeof selected !== 'object') return undefined;
  const val = (selected as Record<string, unknown>)['value'];
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

function readCheckboxChecked(
  values: Record<string, unknown>,
  blockId: string,
  actionId: string,
): boolean {
  const selected = readStateField(values, blockId, actionId)?.['selected_options'];
  return Array.isArray(selected) && selected.length > 0;
}

function readStringProp(
  values: Record<string, unknown>,
  blockId: string,
  actionId: string,
  key: string,
): string | null {
  const val = readStateField(values, blockId, actionId)?.[key];
  return typeof val === 'string' && val.length > 0 ? val : null;
}

function extractStateValues(view: Record<string, unknown>): Record<string, unknown> {
  const state = view['state'];
  if (!state || typeof state !== 'object') return {};
  const values = (state as Record<string, unknown>)['values'];
  return values && typeof values === 'object' ? (values as Record<string, unknown>) : {};
}

function validationFailure(path: string, message: string): ValidationError {
  return new ValidationError(new z.ZodError([{ code: 'custom', path: [path], message }]));
}

function resolvePriority(raw: string | undefined): CapturePriority {
  return raw && VALID_CAPTURE_PRIORITIES.has(raw) ? (raw as CapturePriority) : 'none';
}

function readTitleValue(values: Record<string, unknown>): string {
  const ids = QUICK_CAPTURE_ACTION_IDS;
  const rawTitle = readStringProp(values, ids.titleBlock, ids.titleAction, 'value')?.trim() ?? '';
  if (!rawTitle) throw validationFailure('title', 'Enter a task title.');
  return truncateTitle(rawTitle);
}

/**
 * Parse a raw Slack `view_submission` view object into a typed {@link QuickCaptureSubmission}.
 *
 * @throws {ValidationError} When `private_metadata` or required title fields are invalid.
 */
export function parseQuickCaptureSubmission(view: Record<string, unknown>): QuickCaptureSubmission {
  const rawMeta = view['private_metadata'];
  if (typeof rawMeta !== 'string') throw validationFailure('private_metadata', 'Missing metadata.');
  const metadata = JSON.parse(rawMeta) as QuickCapturePrivateMetadata;
  const values = extractStateValues(view);
  const ids = QUICK_CAPTURE_ACTION_IDS;
  const parent = parseParentOptionValue(
    readSelectedValue(values, ids.parentBlock, ids.parentAction),
  );
  const broadcastRequested = readCheckboxChecked(values, ids.broadcastBlock, ids.broadcastAction);
  return {
    title: readTitleValue(values),
    workspaceId:
      readSelectedValue(values, ids.workspaceBlock, ids.workspaceAction) ?? metadata.organizationId,
    teamId: readSelectedValue(values, ids.teamBlock, ids.teamAction) ?? null,
    parentKind: parent?.kind ?? null,
    parentId: parent?.id ?? null,
    assigneeId: readSelectedValue(values, ids.assigneeBlock, ids.assigneeAction) ?? null,
    priority: resolvePriority(readSelectedValue(values, ids.priorityBlock, ids.priorityAction)),
    dueDate: readStringProp(values, ids.dueDateBlock, ids.dueDateAction, 'selected_date'),
    addToToday: readCheckboxChecked(values, ids.addToTodayBlock, ids.addToTodayAction),
    broadcastCard: metadata.broadcastDisabled ? false : broadcastRequested,
    metadata,
  };
}
