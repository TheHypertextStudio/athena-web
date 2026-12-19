/**
 * `POST /v1/orgs/:orgId/chat-import` — Import from chat.
 *
 * @remarks
 * Turns a pasted chatbot answer into a planning-canvas draft for the caller to review. A
 * `docket-import/1` block keeps every item, its hierarchy and dependencies; an answer without one
 * is drafted by Athena. Nothing is created in the workspace until the caller commits the draft.
 */
import { Hono } from 'hono';
import { z } from 'zod';

import { getContainer } from '../container';
import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson } from '../lib/validate';
import { ChatImportResult, importFromChat } from '../services/chat-import';

const body = z.object({
  text: z.string().max(200_000).describe('The chatbot’s whole answer, as pasted.'),
});

const chatImportRouter = new Hono<AppEnv>().post(
  '/',
  apiDoc({
    tag: 'Capture',
    summary: 'Import work from a chatbot answer',
    response: ChatImportResult,
    description:
      'Read a pasted chatbot answer into a new plan draft and return its canvas link. The last fenced `docket-import` block (format `docket-import/1`) supplies the tasks, projects, parents and dependencies; with no block, Athena drafts one task from the text. A block that breaks a rule is repaired, and each item Docket changed carries plan checks the person reviews on the canvas. A block that is not JSON or has no items returns 422 and writes nothing. The draft creates nothing in the workspace until it is committed.',
  }),
  zJson(body),
  async (c) => {
    const principal = c.get('principal');
    if (!principal) throw new AuthError();
    const { orgId } = c.get('actorCtx');
    const result = await importFromChat({
      ownerUserId: principal.userId,
      organizationId: orgId,
      text: c.req.valid('json').text,
      synthesizer: getContainer().taskSynthesizer,
    });
    return ok(c, ChatImportResult, result);
  },
);

export default chatImportRouter;
