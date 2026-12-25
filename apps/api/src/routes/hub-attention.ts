/**
 * `@docket/api` — the Hub attention reads, mounted under `/v1/hub`.
 *
 * @remarks
 * One source for each of the three questions a person asks of the Hub away from their desk:
 * what needs my decision (`/needs-you`), what is in flight (`/working`), and what changed for me
 * (`/since`, with its shared read marker). Web Today, the MCP brief, and the mobile Home and
 * widgets all read these, so no client keeps its own version of any of them.
 */
import { Hono } from 'hono';

import {
  HubNeedsYouAcceptIn,
  HubNeedsYouAnswerIn,
  HubNeedsYouContextIn,
  HubNeedsYouDeferIn,
  HubNeedsYouDeferOut,
  HubNeedsYouDelegateIn,
  HubNeedsYouOut,
  HubNeedsYouResumeIn,
  HubQueueQuery,
  HubWorkingOut,
} from '../contracts/hub-decisions';
import {
  HubSinceOut,
  HubSinceQuery,
  HubSinceSeenIn,
  HubSinceSeenOut,
} from '../contracts/hub-since';
import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zQuery } from '../lib/validate';
import { buildHubSince, markHubSinceSeen } from '../services/hub-since';
import {
  answerContextRequest,
  acceptNeedsYouReview,
  replyToNeedsYouWork,
  deferNeedsYouItem,
  delegateNeedsYouItem,
  resumeNeedsYouItem,
} from '../services/needs-you/actions';
import { buildHubNeedsYou } from './hub-needs-you';
import { buildHubWorking } from './hub-working';

/** Needs you, Working now, and Since. */
export const hubAttentionRoutes = new Hono<AppEnv>()
  .get(
    '/needs-you',
    apiDoc({
      tag: 'Hub',
      summary: 'Get what needs your decision',
      response: HubNeedsYouOut,
      description: `Return everything waiting on the caller's decision or answer, across their personal Athena and every workspace they belong to: pending agent proposal groups they can approve or reject (\`kind: decision\`), agent questions addressed to them (\`kind: question\`), and agent work submitted through \`submit_work\` as \`needs_review\` on a Task they are assigned, or created when it has no assignee (\`kind: review\`) or as \`blocked\` with a question (\`kind: blocked\`). A review or a question stays until anything changes the Task after the submission or another claim takes it; open the Task to act on it. Time-sensitive questions come first, soonest deadline first; everything else is longest-waiting first. Each item carries the context to act without opening the session: the asking agent, the Task when the caller can see it, who started the work, the agent's most recent words, and the literal proposed actions or the question's declared answer shape.

The queue applies the same rules as the action routes, so it never lists something the caller cannot act on: Athena sessions appear only to their owner, registered-agent proposals only to members holding \`assign\` in the owning workspace who can also see the bound Task, and questions only to the person asked. Another person asking for the caller's context is \`kind: context_request\`; answering it does not decide their item. Items the caller deferred, or asked someone for context on, are left out until they are due or the context arrives, and then carry it in \`context\`. Decide through the route named by \`executorKind\`; answer a \`question\` through \`POST /v1/me/elicitations/{id}/answer\` and a \`blocked\` item through \`POST /v1/hub/needs-you/answers\`. A \`review\` item is accepted through \`POST /v1/hub/needs-you/acceptances\`, or sent back with changes through \`answers\`. \`limit\` caps the returned items; \`total\` counts all of them. This operation requires a Docket session.`,
    }),
    zQuery(HubQueueQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubNeedsYouOut, await buildHubNeedsYou(session.user.id, limit));
    },
  )
  .post(
    '/needs-you/deferrals',
    apiDoc({
      tag: 'Hub',
      summary: 'Defer something that needs you',
      response: HubNeedsYouDeferOut,
      description: `Set one item aside. It returns at \`until\`, which must be in the future and before a question's \`expiresAt\`. An item that is no longer waiting on the caller returns 404.

Docket counts how often each item is deferred and how many distinct items were deferred in the last 24 hours. With the default thresholds in \`domains/planning/src/deferral.ts\` (pending decision D6), \`friction.level\` is \`warn\` from the third distinct item deferred in 24 hours, and from an item's third deferral the request requires a \`reason\` and returns **409 (\`defer_reason_required\`)** without one. The reason stays private to the caller. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouDeferIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { item, until, reason } = c.req.valid('json');
      const result = await deferNeedsYouItem(session.user.id, item, new Date(until), { reason });
      return ok(c, HubNeedsYouDeferOut, result);
    },
  )
  .post(
    '/needs-you/delegations',
    apiDoc({
      tag: 'Hub',
      summary: 'Ask for context before deciding',
      status: 204,
      description: `Ask the caller's Athena, or a person in the item's workspace who can see its Task, to gather context. The item leaves the queue and returns with \`context\` when they answer. Without an answer it returns with \`contextUnavailable\`: after an hour for Athena, after a day for a person, and always before a question expires. Athena can only read Docket while gathering context. The decision stays with the caller. Returns 409 while someone is already gathering context for the item. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouDelegateIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      await delegateNeedsYouItem(session.user.id, c.req.valid('json'));
      return c.body(null, 204);
    },
  )
  .post(
    '/needs-you/returns',
    apiDoc({
      tag: 'Hub',
      summary: 'Bring an item back now',
      status: 204,
      description: `Undo a deferral or stop waiting for context. A person who has not answered is no longer asked; context Athena finds still arrives on the item. Idempotent. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouResumeIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      await resumeNeedsYouItem(session.user.id, c.req.valid('json').item);
      return c.body(null, 204);
    },
  )
  .post(
    '/needs-you/answers',
    apiDoc({
      tag: 'Hub',
      summary: 'Answer an agent, or send its work back',
      status: 204,
      description: `Reply to a \`blocked\` or \`review\` item: the answer to the agent's question, or the changes the submitted work needs. The reply is posted on the Task as the caller's comment, the Task returns to the work queue, and the next agent to take it receives the reply with what it was about. Requires \`contribute\` on the Task. An item that is no longer waiting on the caller returns 404, and one that someone else just answered returns 409. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouAnswerIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      await replyToNeedsYouWork({ userId: session.user.id, ...c.req.valid('json') });
      return c.body(null, 204);
    },
  )
  .post(
    '/needs-you/acceptances',
    apiDoc({
      tag: 'Hub',
      summary: 'Accept reviewed work',
      status: 204,
      description: `Accept a \`review\` item, which moves its Task to its team's first completed state. Requires \`contribute\` on the Task. An item that is no longer waiting on the caller returns 404. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouAcceptIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      await acceptNeedsYouReview(session.user.id, c.req.valid('json').claimId);
      return c.body(null, 204);
    },
  )
  .post(
    '/needs-you/context',
    apiDoc({
      tag: 'Hub',
      summary: 'Send context someone asked for',
      status: 204,
      description: `Answer a \`context_request\` item. The summary appears on the item of the person who asked, and they are notified. It does not approve, reject, or answer anything for them. A request that was withdrawn or settled returns 404. This operation requires a Docket session.`,
    }),
    zJson(HubNeedsYouContextIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { requestId, summary } = c.req.valid('json');
      await answerContextRequest(session.user.id, requestId, summary);
      return c.body(null, 204);
    },
  )
  .get(
    '/since',
    apiDoc({
      tag: 'Hub',
      summary: 'Get what changed for you since you looked',
      response: HubSinceOut,
      description: `Return what changed for the caller since they last marked Since read, across every workspace they belong to, as one story per subject ranked by consequence. Only events that concern the caller are read: the same relevance (\`awaiting_you\`, \`mention\`, \`assignment\`, \`owned\`, \`participant\`, \`followed\`) the live stream uses. The caller's own actions and events on Tasks they cannot see are left out. Events about one subject group with the same rules as the narrated day.

Stories rank by what halts on the caller, then mentions, assignments and owned work, raised when a status Update set the subject at risk or off track or an agent failed or is blocked; ties go to the busier, then the newer story. Each story carries a short \`headline\` in the newest event's own words and its substantive events for checking the record. Before the first read the window is the last day. Mark it read with \`PUT /hub/since\`; the marker is shared by every device. This operation requires a Docket session.`,
    }),
    zQuery(HubSinceQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubSinceOut, await buildHubSince(session.user.id, limit, new Date()));
    },
  )
  .put(
    '/since',
    apiDoc({
      tag: 'Hub',
      summary: 'Mark Since read',
      response: HubSinceSeenOut,
      description: `Mark everything up to \`seenThrough\` read, normally the \`newest\` instant \`GET /hub/since\` returned, so the next read and every other device start after it. The marker only moves forward: an older instant leaves it where it is, and an instant in the future is stored as now. Idempotent. This operation requires a Docket session.`,
    }),
    zJson(HubSinceSeenIn),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { seenThrough } = c.req.valid('json');
      const stored = await markHubSinceSeen(session.user.id, new Date(seenThrough), new Date());
      return ok(c, HubSinceSeenOut, { seenThrough: stored.toISOString() });
    },
  )
  .get(
    '/working',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the agents working across workspaces',
      response: HubWorkingOut,
      description: `Return every agent session that is pending, running, or waiting on a question, across the caller's personal Athena and every workspace they belong to, most recently active first. Each item names the agent, the Task it works on when the caller can see it, and the one-line step it last reported.

An agent waiting on the caller carries \`questionId\`, which names its question in \`/hub/needs-you\`; the question itself is listed only there. Visibility matches session delivery: Athena sessions appear only to their owner, registered-agent sessions to members of the owning workspace, and a task-bound session only while its Task is visible. \`limit\` caps the returned sessions; \`total\` counts all of them. A session running on the caller's Lattice machine carries \`lattice\` with the machine name and its delegation state (\`prepared\`, \`submitted\`, \`proposed\`), and \`latticeQueued\` counts the caller's Tasks labeled \`lattice\` that still wait for a free machine slot. After three failed runs in a row the machine rests for an hour, and \`latticeRestsUntil\` says when it is sent work again. \`claims\` lists the visible Tasks that agents took from the work queue through \`next_work\` and still hold; those agents run outside Docket, so they have no session. This operation requires a Docket session.`,
    }),
    zQuery(HubQueueQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubWorkingOut, await buildHubWorking(session.user.id, limit));
    },
  );
