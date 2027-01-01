/**
 * `@docket/api` — workspace discovery and the caller's identity within each workspace.
 *
 * @remarks
 * Supplies workspace ids for workspace-scoped calls. Library discovery can independently browse
 * across the caller's workspaces without an `orgId`, but mutations still need an explicit destination.
 *
 * It also carries the caller's own actor id per workspace, because "assign it to me" is a sentence
 * an agent hears constantly, and every other route to that answer costs a round trip.
 */
import { db, team } from '@docket/db';
import { and, asc, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';

import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { jsonResult, runTool } from './result';
import { requireScope } from './scope';
import { callerMemberships } from './workspace-memberships';

/** Register `workspaces` on `server`. */
export function registerWorkspacesTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'workspaces',
    {
      title: 'My workspaces',
      description:
        'List accessible workspaces, caller actor IDs and active teams for scoped calls and assignments.\n\nList accessible workspaces, the caller’s actor ID in each, and active teams. Use these IDs for workspace-scoped calls and assignments. Library discovery through list_resources can also browse across workspaces without orgId.',
      inputSchema: {},
      outputSchema: {
        workspaces: z
          .array(
            z.object({
              id: z.string().describe('Use as `orgId` for workspace-scoped calls.'),
              name: z.string().describe('What the workspace is called.'),
              slug: z.string().describe('Its short handle.'),
              actorId: z
                .string()
                .describe('Who the caller is here — the id behind "me" and "mine".'),
              teams: z
                .array(z.object({ id: z.string(), name: z.string(), key: z.string() }))
                .describe('Its active teams, so work can be placed without another call.'),
            }),
          )
          .describe('Every workspace the caller can act in. Empty when they belong to none.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    () =>
      runTool(async () => {
        // Scope-gated but deliberately NOT actor-gated: resolving an actor needs the very org id
        // this call exists to discover. The query is inherently self-scoped — it can only ever
        // return rows the caller is an actor in.
        requireScope(ctx.scopes, 'work:read');

        const memberships = await callerMemberships(ctx);
        if (memberships.length === 0) return jsonResult({ workspaces: [] });

        // One query for every workspace's teams rather than one per workspace: the common case is
        // a handful of orgs, and the uncommon case should not degrade into a fan-out.
        const teamRows = await db
          .select({
            id: team.id,
            name: team.name,
            key: team.key,
            organizationId: team.organizationId,
          })
          .from(team)
          .where(
            and(
              inArray(
                team.organizationId,
                memberships.map((row) => row.org.id),
              ),
              isNull(team.archivedAt),
            ),
          )
          .orderBy(asc(team.createdAt));

        const teamsByOrg = new Map<string, { id: string; name: string; key: string }[]>();
        for (const row of teamRows) {
          const list = teamsByOrg.get(row.organizationId) ?? [];
          list.push({ id: row.id, name: row.name, key: row.key });
          teamsByOrg.set(row.organizationId, list);
        }

        return jsonResult({
          workspaces: memberships.map((row) => ({
            id: row.org.id,
            name: row.org.name,
            slug: row.org.slug,
            actorId: row.actorId,
            teams: teamsByOrg.get(row.org.id) ?? [],
          })),
        });
      }),
  );
}
