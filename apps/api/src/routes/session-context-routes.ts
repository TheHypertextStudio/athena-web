/** Context handed to a running piece of agent work, for the person signed in. */
import {
  SessionContextCreate,
  SessionContextItemOut,
  SessionContextOut,
  SessionContextTarget,
} from '@docket/athena/session-context-contract';
import { type Context, Hono } from 'hono';
import { z } from 'zod';

import { MAX_ATTACHMENT_BYTES } from '../content/attachment-file';
import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { created, ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zForm, zJson, zParam, zQuery } from '../lib/validate';
import type { ContextCaller } from '../services/session-context/access';
import {
  addContextContent,
  addContextFile,
  readContextFile,
  readSessionContext,
  removeContextItem,
  saveContextItem,
} from '../services/session-context/items';

const itemParam = z.object({ itemId: z.string() });
const MAX_FILE_MB = MAX_ATTACHMENT_BYTES / (1024 * 1024);

/** The parts of a multipart file this route reads, structural so the web client type-checks. */
interface ContextUpload {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const fileForm = SessionContextTarget.extend({
  file: z
    .custom<ContextUpload>((value) => value instanceof File, { error: 'A file is required.' })
    .refine((file) => file.size > 0, { error: 'The file is empty.' })
    .refine((file) => file.size <= MAX_ATTACHMENT_BYTES, {
      error: `The file exceeds the ${String(MAX_FILE_MB)} MB limit.`,
    }),
});

function caller(c: Context<AppEnv>): ContextCaller {
  const userId = c.get('session')?.user.id;
  if (!userId) throw new AuthError();
  return { kind: 'user', userId };
}

/** Session context, mounted at `/v1/me/session-context`. */
const sessionContextRoutes = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Me',
      summary: 'List the context of a piece of agent work',
      response: SessionContextOut,
      description:
        'List what people and agents handed to one agent session (`kind: session`) or one task claimed from the work queue (`kind: claim`), oldest first. Athena sessions are visible to their owner; shared work is visible to anyone who can see its task. Context is deleted within ten minutes of the work ending, and work that has ended reads as empty. The ongoing Athena conversation holds no context and returns 404.',
    }),
    zQuery(SessionContextTarget),
    async (c) =>
      ok(c, SessionContextOut, await readSessionContext(caller(c), c.req.valid('query'))),
  )
  .post(
    '/',
    apiDoc({
      status: 201,
      tag: 'Me',
      summary: 'Add text or a link to a piece of agent work',
      response: SessionContextItemOut,
      description:
        'Hand pasted text or a web link to running agent work. Everyone in the work can read it. Requires `contribute` on the task for shared work. Returns 409 when the work has ended or already holds 20 items.',
    }),
    zJson(SessionContextCreate),
    async (c) => {
      const { target, content } = c.req.valid('json');
      const item = await addContextContent(caller(c), target, content);
      return created(c, SessionContextItemOut, item, null);
    },
  )
  .post(
    '/files',
    apiDoc({
      status: 201,
      tag: 'Me',
      summary: 'Add a file to a piece of agent work',
      response: SessionContextItemOut,
      description: `Hand a file to running agent work as \`multipart/form-data\` with \`kind\`, \`id\` and a \`file\` no larger than ${String(MAX_FILE_MB)} MB. Follows the same access and limits as adding text.`,
    }),
    zForm(fileForm),
    async (c) => {
      const { file, ...target } = c.req.valid('form');
      const item = await addContextFile(caller(c), target, {
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      return created(c, SessionContextItemOut, item, null);
    },
  )
  .get(
    '/:itemId/content',
    apiDoc({
      tag: 'Me',
      summary: 'Download a context file',
      description:
        'Download the bytes of a file added as context while its work is running. The response is always a download, so an uploaded page never runs on this origin.',
    }),
    zParam(itemParam),
    async (c) => {
      const file = await readContextFile(caller(c), c.req.valid('param').itemId);
      return c.body(new Uint8Array(file.bytes), 200, {
        'Content-Type': file.mimeType,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      });
    },
  )
  .put(
    '/:itemId/attachment',
    apiDoc({
      tag: 'Me',
      summary: 'Save context as a task resource',
      response: SessionContextItemOut,
      description:
        'Save one item as a resource on the work’s task, where it stays after the work ends and appears in the Library. Text becomes a Markdown file. Requires `contribute` on the task. Saving again changes nothing.',
    }),
    zParam(itemParam),
    async (c) =>
      ok(c, SessionContextItemOut, await saveContextItem(caller(c), c.req.valid('param').itemId)),
  )
  .delete(
    '/:itemId',
    apiDoc({
      tag: 'Me',
      summary: 'Remove context',
      status: 204,
      description:
        'Remove one item now instead of when the work ends. A resource it was saved as stays on the task.',
    }),
    zParam(itemParam),
    async (c) => {
      await removeContextItem(caller(c), c.req.valid('param').itemId);
      return c.body(null, 204);
    },
  );

export default sessionContextRoutes;
