/**
 * Overview, pulse, and persistent personal chat routes for `/v1/me/athena`.
 */
import {
  AthenaFreshChatBody,
  AthenaMessageBody,
  AthenaOverviewOut,
  AthenaPulseOut,
  AthenaSessionDetailOut,
} from '@docket/athena/agent-contract';
import { Hono } from 'hono';

import { assertHostedExecutionSurface } from '../../agent/execution-surface';
import type { AppEnv } from '../../context';
import { accepted, created as createdResponse, ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zQuery } from '../../lib/validate';
import {
  AthenaSearchOut,
  AthenaSegmentsOut,
  athenaConversationSearch,
  athenaConversationSegments,
  conversationSearchQuery,
} from '../me-athena-conversation';
import { personalSessionMonitor } from '../session-monitor';

import { appendMessage, createChat, currentChat, driveAfterMessage } from './chat-helpers';
import { overview, personalDetail, pulseCounts } from './queries';
import { activityHistoryQuery, overviewQuery, requestOwner } from './shared';

/** Overview, pulse, and canonical chat sub-router mounted at `/v1/me/athena`. */
export const overviewChatRoutes = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Athena',
      summary: 'Get the personal Athena overview',
      response: AthenaOverviewOut,
      description:
        'Return only the authenticated user’s Athena work as independently bounded Needs you, Working, and Finished pages with exact all-history counts, lane-specific continuation cursors, and the current persistent chat. Pass `workspaceId` to narrow the lanes and counts to work started in one workspace.',
    }),
    zQuery(overviewQuery),
    async (c) => ok(c, AthenaOverviewOut, await overview(requestOwner(c), c.req.valid('query'))),
  )
  .get(
    '/pulse',
    apiDoc({
      tag: 'Athena',
      summary: 'Get compact personal Athena counts',
      response: AthenaPulseOut,
      description:
        'Return only Needs you and Working counts for the ambient closed-dock pulse without loading private session history or activity.',
    }),
    async (c) => {
      const counts = await pulseCounts({ ownerUserId: requestOwner(c) });
      return ok(c, AthenaPulseOut, { needsYou: counts.needsYou, working: counts.working });
    },
  )
  .get(
    '/chat',
    apiDoc({
      tag: 'Athena',
      summary: 'Get the current personal chat',
      response: AthenaSessionDetailOut,
      description:
        'Return the caller’s newest persistent Athena chat with a bounded newest activity window ordered oldest-first, lazily creating the first private chat when none exists. Use the activity cursor for older history and the newest activity id as Last-Event-ID for incremental SSE.',
    }),
    zQuery(activityHistoryQuery),
    async (c) => {
      const owner = requestOwner(c);
      return ok(
        c,
        AthenaSessionDetailOut,
        await personalDetail(owner, (await currentChat(owner)).id, c.req.valid('query')),
      );
    },
  )
  .get(
    '/chat/segments',
    apiDoc({
      tag: 'Athena',
      summary: 'List the conversation’s topics',
      response: AthenaSegmentsOut,
      description:
        'Return the automatically derived topic segments of the caller’s one Athena conversation, oldest first. Segments are computed from the conversation itself — there is no “new topic” action — and each carries the activity id to jump to.',
    }),
    async (c) => {
      const owner = requestOwner(c);
      const conversation = await currentChat(owner);
      return ok(c, AthenaSegmentsOut, await athenaConversationSegments(owner, conversation.id));
    },
  )
  .get(
    '/chat/search',
    apiDoc({
      tag: 'Athena',
      summary: 'Search the conversation',
      response: AthenaSearchOut,
      description:
        'Search every Athena conversation the caller owns by keyword, by inclusive date range, or by both. Every message containing a query term is returned with the matched character ranges; a query that matches nothing returns an empty result rather than a partial one.',
    }),
    zQuery(conversationSearchQuery),
    async (c) =>
      ok(c, AthenaSearchOut, await athenaConversationSearch(requestOwner(c), c.req.valid('query'))),
  )
  .post(
    '/chat/new',
    apiDoc({
      status: 201,
      tag: 'Athena',
      summary: 'Start a fresh personal chat',
      response: AthenaSessionDetailOut,
      description:
        'Create a fresh current Athena chat while preserving every older private chat and its history for owner-only session reads.',
    }),
    zJson(AthenaFreshChatBody),
    async (c) => {
      const owner = requestOwner(c);
      const session = await createChat(owner, c.req.valid('json').context);
      return createdResponse(
        c,
        AthenaSessionDetailOut,
        await personalDetail(owner, session.id),
        personalSessionMonitor(session.id),
      );
    },
  )
  .post(
    '/chat/messages',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Message the current personal chat',
      response: AthenaSessionDetailOut,
      description:
        'Append a private user message to the current chat, validate optional invocation focus, and synchronously drive the existing in-process Athena runner.',
    }),
    zJson(AthenaMessageBody),
    async (c) => {
      const owner = requestOwner(c);
      const session = await currentChat(owner);
      assertHostedExecutionSurface(session);
      const current = await appendMessage(session, c.req.valid('json'), owner);
      const mode = await driveAfterMessage(current);
      const detail = await personalDetail(owner, session.id);
      return mode === 'async'
        ? accepted(c, AthenaSessionDetailOut, detail, personalSessionMonitor(session.id))
        : ok(c, AthenaSessionDetailOut, detail);
    },
  );
