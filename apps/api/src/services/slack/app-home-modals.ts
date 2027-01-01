/**
 * `@docket/api` — Slack modal builders for App Home follow-up workflows.
 *
 * @remarks
 * Builds private modals for `blocked`/`review` replies, typed `question` answers, teammate
 * `context_request` delegation (preserving approval authority), `context_request` replies, and
 * the private deferral reason modal opened on `409 defer_reason_required`.
 */
import type { SlackViewPayload } from '@docket/integrations';
import { DEFERRAL_REASON_LABELS } from '@docket/planning/deferral';

import { sanitizeSlackMrkdwn } from '../../lib/slack-untrusted';
import { APP_HOME_MODAL_IDS, signAppHomeToken, type AppHomeTokenPayload } from './app-home';

/** Build the modal for replying to a `blocked` external agent claim or returning a `review`. */
export function buildWorkReplyModal(
  token: Extract<AppHomeTokenPayload, { kind: 'work_reply' }>,
  nowMs: number,
): SlackViewPayload {
  const label = token.itemKind === 'blocked' ? 'Answer agent' : 'Send back with feedback';
  return {
    type: 'modal',
    callback_id: APP_HOME_MODAL_IDS.workReply,
    private_metadata: signAppHomeToken(token, nowMs),
    title: { type: 'plain_text', text: label },
    submit: { type: 'plain_text', text: 'Send' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `*${sanitizeSlackMrkdwn(token.title)}*` } },
      {
        type: 'input',
        block_id: 'reply_block',
        label: {
          type: 'plain_text',
          text: token.itemKind === 'blocked' ? 'Your answer' : 'Requested changes',
        },
        element: { type: 'plain_text_input', action_id: 'reply_input', multiline: true },
      },
    ],
  };
}

/** Build the modal for answering an agent elicitation question. */
export function buildQuestionModal(
  token: Extract<AppHomeTokenPayload, { kind: 'question' }>,
  nowMs: number,
): SlackViewPayload {
  return {
    type: 'modal',
    callback_id: APP_HOME_MODAL_IDS.question,
    private_metadata: signAppHomeToken(token, nowMs),
    title: { type: 'plain_text', text: 'Answer question' },
    submit: { type: 'plain_text', text: 'Submit' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: sanitizeSlackMrkdwn(token.questionText) } },
      {
        type: 'input',
        block_id: 'answer_block',
        label: { type: 'plain_text', text: 'Your answer' },
        element: { type: 'plain_text_input', action_id: 'answer_input', multiline: true },
      },
    ],
  };
}

/** Build the modal for answering another teammate's context request. */
export function buildContextReplyModal(
  token: Extract<AppHomeTokenPayload, { kind: 'context_reply' }>,
  nowMs: number,
): SlackViewPayload {
  return {
    type: 'modal',
    callback_id: APP_HOME_MODAL_IDS.contextReply,
    private_metadata: signAppHomeToken(token, nowMs),
    title: { type: 'plain_text', text: 'Send context' },
    submit: { type: 'plain_text', text: 'Send' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${sanitizeSlackMrkdwn(token.title)}*\nSharing context does not approve or decide the item.`,
        },
      },
      {
        type: 'input',
        block_id: 'context_block',
        label: { type: 'plain_text', text: 'Context summary' },
        element: { type: 'plain_text_input', action_id: 'context_input', multiline: true },
      },
    ],
  };
}

/** Build the modal with a Slack user picker to ask a teammate for context. */
export function buildDelegateModal(
  token: Extract<AppHomeTokenPayload, { kind: 'delegate' }>,
  nowMs: number,
): SlackViewPayload {
  return {
    type: 'modal',
    callback_id: APP_HOME_MODAL_IDS.delegate,
    private_metadata: signAppHomeToken(token, nowMs),
    title: { type: 'plain_text', text: 'Ask for context' },
    submit: { type: 'plain_text', text: 'Request context' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${sanitizeSlackMrkdwn(token.title)}*\nAsking a teammate shares context only. Approval authority stays with you.`,
        },
      },
      {
        type: 'input',
        block_id: 'teammate_block',
        label: { type: 'plain_text', text: 'Teammate' },
        element: {
          type: 'users_select',
          action_id: 'teammate_input',
          placeholder: { type: 'plain_text', text: 'Pick a teammate' },
        },
      },
      {
        type: 'input',
        block_id: 'note_block',
        optional: true,
        label: { type: 'plain_text', text: 'What do you want to know?' },
        element: { type: 'plain_text_input', action_id: 'note_input', multiline: true },
      },
    ],
  };
}

/** Build the private reason modal shown when deferring an item hits `409 defer_reason_required`. */
export function buildDeferReasonModal(
  token: Extract<AppHomeTokenPayload, { kind: 'defer' }>,
  until: Date,
  nowMs: number,
): SlackViewPayload {
  return {
    type: 'modal',
    callback_id: APP_HOME_MODAL_IDS.deferReason,
    private_metadata: signAppHomeToken({ ...token, expiresAt: until.toISOString() }, nowMs),
    title: { type: 'plain_text', text: 'Why snooze it again?' },
    submit: { type: 'plain_text', text: 'Snooze' },
    close: { type: 'plain_text', text: 'Cancel' },
    blocks: [
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${sanitizeSlackMrkdwn(token.title)}*\nThis is at least your 3rd deferral of this item. Your reason stays private to you.`,
        },
      },
      {
        type: 'input',
        block_id: 'reason_kind_block',
        label: { type: 'plain_text', text: 'Reason' },
        element: {
          type: 'static_select',
          action_id: 'reason_kind_input',
          options: [
            {
              text: { type: 'plain_text', text: DEFERRAL_REASON_LABELS.blocked },
              value: 'blocked',
            },
            {
              text: { type: 'plain_text', text: DEFERRAL_REASON_LABELS.not_important },
              value: 'not_important',
            },
            {
              text: { type: 'plain_text', text: DEFERRAL_REASON_LABELS.needs_info },
              value: 'needs_info',
            },
            { text: { type: 'plain_text', text: 'Other' }, value: 'other' },
          ],
        },
      },
      {
        type: 'input',
        block_id: 'reason_note_block',
        optional: true,
        label: { type: 'plain_text', text: 'Note (required for Other)' },
        element: { type: 'plain_text_input', action_id: 'reason_note_input', multiline: true },
      },
    ],
  };
}

/** Nested Slack modal `view.state.values` map. */
export type SlackModalStateValues = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

/** Read a non-empty trimmed string value from a Slack `plain_text_input` block. */
export function readTextValue(
  stateValues: SlackModalStateValues,
  blockId: string,
  actionId: string,
): string | null {
  const entry = stateValues[blockId]?.[actionId];
  if (!entry || typeof entry !== 'object') return null;
  const value = (entry as Record<string, unknown>)['value'];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Read the selected option value from a Slack `static_select` block. */
export function readSelectValue(
  stateValues: SlackModalStateValues,
  blockId: string,
  actionId: string,
): string | null {
  const entry = stateValues[blockId]?.[actionId];
  if (!entry || typeof entry !== 'object') return null;
  const selected = (entry as Record<string, unknown>)['selected_option'];
  if (!selected || typeof selected !== 'object') return null;
  const value = (selected as Record<string, unknown>)['value'];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Read the selected Slack user id from a `users_select` block. */
export function readSelectedUserValue(
  stateValues: SlackModalStateValues,
  blockId: string,
  actionId: string,
): string | null {
  const entry = stateValues[blockId]?.[actionId];
  if (!entry || typeof entry !== 'object') return null;
  const value = (entry as Record<string, unknown>)['selected_user'];
  return typeof value === 'string' && value.length > 0 ? value : null;
}
