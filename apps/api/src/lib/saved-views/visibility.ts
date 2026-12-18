/**
 * `@docket/api` — saved-view visibility.
 *
 * @remarks
 * A saved view's visibility is scope-based: an organization-scope view is open to every member, a
 * personal-scope view only to its owner, and a team-scope view only to members of that team. The
 * REST router, the event stream's `?viewId`, and the MCP resource surface all read saved views, so
 * the rule lives here once rather than in any one of them.
 */
import { db, savedView, team, teamMember } from '@docket/db';
import { and, eq, exists, or, type SQL } from 'drizzle-orm';

/**
 * The SQL predicate that keeps only saved views of `organizationId` visible to `actorId`.
 *
 * @param organizationId - The organization the views must belong to.
 * @param actorId - The caller.
 * @returns a predicate over `saved_view` rows.
 */
export function visibleSavedView(organizationId: string, actorId: string): SQL {
  const visibility = and(
    eq(savedView.organizationId, organizationId),
    or(
      eq(savedView.scope, 'organization'),
      and(eq(savedView.scope, 'personal'), eq(savedView.ownerActorId, actorId)),
      and(
        eq(savedView.scope, 'team'),
        exists(
          db
            .select({ one: teamMember.teamId })
            .from(teamMember)
            .innerJoin(
              team,
              and(
                eq(team.id, teamMember.teamId),
                eq(team.organizationId, savedView.organizationId),
              ),
            )
            .where(
              and(
                eq(teamMember.organizationId, savedView.organizationId),
                eq(teamMember.actorId, actorId),
                eq(teamMember.teamId, savedView.teamId),
              ),
            ),
        ),
      ),
    ),
  );
  if (!visibility) throw new TypeError('Saved-view visibility unexpectedly compiled empty.');
  return visibility;
}
