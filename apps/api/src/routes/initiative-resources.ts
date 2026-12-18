/** Initiative label routes, mounted beside core Initiative routes. */
import { db, initiativeLabel, label } from '@docket/db';
import { LabelOut } from '@docket/work/label-contract';
import { CursorQuery, pageOf } from '../contracts/pagination';
import { and, asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { pageResultById, seekAfterId } from '../lib/list-cursor';
import { apiDoc } from '../lib/openapi-route';
import { zParam, zQuery } from '../lib/validate';
import { idParam, loadInitiative } from './initiative-helpers';

/** Initiative label router. */
const initiativeResources = new Hono<AppEnv>().get(
  '/:id/labels',
  apiDoc({
    tag: 'Initiatives',
    summary: 'List labels attached to an Initiative',
    description:
      'Lists labels attached to this Initiative in label-id order. Pages default to 50 items, accept at most 100, and omit nextCursor at exhaustion.',
    response: pageOf(LabelOut),
  }),
  zParam(idParam),
  zQuery(CursorQuery),
  async (c) => {
    const { orgId } = c.get('actorCtx');
    const { id } = c.req.valid('param');
    const { cursor, limit } = c.req.valid('query');
    await loadInitiative(orgId, id);
    const rows = await db
      .select({ row: label })
      .from(initiativeLabel)
      .innerJoin(label, eq(label.id, initiativeLabel.labelId))
      .where(
        and(
          eq(initiativeLabel.initiativeId, id),
          eq(initiativeLabel.organizationId, orgId),
          eq(label.organizationId, orgId),
          seekAfterId(label.id, cursor, 'asc'),
        ),
      )
      .orderBy(asc(label.id))
      .limit(limit + 1);
    const items = rows.map(({ row }) => ({
      id: row.id,
      organizationId: row.organizationId,
      name: row.name,
      color: row.color,
      groupId: row.groupId,
      teamId: row.teamId,
      external: row.externalId !== null,
      createdAt: row.createdAt.toISOString(),
    }));
    return ok(c, pageOf(LabelOut), pageResultById(items, limit));
  },
);

export default initiativeResources;
