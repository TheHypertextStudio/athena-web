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

import { HubNeedsYouOut, HubQueueQuery, HubWorkingOut } from '../contracts/hub-decisions';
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
      description: `Return everything waiting on the caller's decision or answer, across their personal Athena and every workspace they belong to: pending agent proposal groups they can approve or reject (\`kind: decision\`), agent questions addressed to them (\`kind: question\`), and agent work submitted through \`submit_work\` as \`needs_review\` on a Task they are assigned, or created when it has no assignee (\`kind: review\`). A review stays until anything changes the Task after the submission or another claim takes it; open the Task to act on it. Time-sensitive questions come first, soonest deadline first; everything else is longest-waiting first. Each item carries the context to act without opening the session: the asking agent, the Task when the caller can see it, who started the work, the agent's most recent words, and the literal proposed actions or the question's declared answer shape.

The queue applies the same rules as the action routes, so it never lists something the caller cannot act on: Athena sessions appear only to their owner, registered-agent proposals only to members holding \`assign\` in the owning workspace who can also see the bound Task, and questions only to the person asked. Decide through the route named by \`executorKind\`; answer through \`POST /v1/me/elicitations/{id}/answer\`. \`limit\` caps the returned items; \`total\` counts all of them. This operation requires a Docket session.`,
    }),
    zQuery(HubQueueQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubNeedsYouOut, await buildHubNeedsYou(session.user.id, limit));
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

An agent waiting on the caller carries \`questionId\`, which names its question in \`/hub/needs-you\`; the question itself is listed only there. Visibility matches session delivery: Athena sessions appear only to their owner, registered-agent sessions to members of the owning workspace, and a task-bound session only while its Task is visible. \`limit\` caps the returned sessions; \`total\` counts all of them. A session running on the caller's Lattice machine carries \`lattice\` with the machine name and its delegation state (\`prepared\`, \`submitted\`, \`proposed\`), and \`latticeQueued\` counts the caller's Tasks labeled \`lattice\` that still wait for a free machine slot. This operation requires a Docket session.`,
    }),
    zQuery(HubQueueQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubWorkingOut, await buildHubWorking(session.user.id, limit));
    },
  );
