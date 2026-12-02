/**
 * `@docket/api` — project member router (mounted at `/v1/orgs/:orgId/projects/:projectId/members`).
 *
 * @remarks
 * Manages participating human members of a Project (distinct from the Project's accountable lead).
 */
import { actor, db, projectMember } from '@docket/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { assertProjectInOrg } from '../lib/project-guard';
import { zParam } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';

/** One participating member of a project. */
export const ProjectMemberSummaryOut = z
  .object({
    actorId: z.string().describe('Workspace actor identifier of the project member.'),
    displayName: z.string().describe('Display name of the project member.'),
    avatar: z.string().nullable().describe('Avatar URL of the project member, or null.'),
  })
  .meta({
    id: 'ProjectMemberSummaryOut',
    description: 'Participating member entry returned when listing project members.',
  });
/** Project-member summary value. */
export type ProjectMemberSummaryOut = z.infer<typeof ProjectMemberSummaryOut>;

/** List response wrapper for a project's participating members. */
export const ProjectMemberListOut = z
  .object({
    items: z.array(ProjectMemberSummaryOut).describe('Participating members on this project.'),
  })
  .meta({
    id: 'ProjectMemberListOut',
    description: 'Participating members attached to a project.',
  });
/** Project-member list value. */
export type ProjectMemberListOut = z.infer<typeof ProjectMemberListOut>;

/** Response returned after adding a member to a project. */
export const ProjectMemberOut = z
  .object({
    projectId: z.string().describe('Identifier of the project.'),
    actorId: z.string().describe('Workspace actor identifier of the added member.'),
    displayName: z.string().describe('Display name of the member.'),
    avatar: z.string().nullable().describe('Avatar URL of the member, or null.'),
  })
  .meta({
    id: 'ProjectMemberOut',
    description: 'Project membership record for a participating human actor.',
  });
/** Project-member representation value. */
export type ProjectMemberOut = z.infer<typeof ProjectMemberOut>;

/** Response returned after removing a member from a project. */
export const ProjectMemberRemoveOut = z
  .object({
    projectId: z.string().describe('Identifier of the project.'),
    actorId: z.string().describe('Workspace actor identifier removed from the project.'),
  })
  .meta({
    id: 'ProjectMemberRemoveOut',
    description: 'Removed project membership identity.',
  });
/** Project-member removal result value. */
export type ProjectMemberRemoveOut = z.infer<typeof ProjectMemberRemoveOut>;

const projectParam = z.object({
  projectId: z.string().describe('Identifier of the project.'),
});

const projectMemberParam = z.object({
  projectId: z.string().describe('Identifier of the project.'),
  actorId: z.string().describe('Identifier of the human actor in the workspace.'),
});

/** Project members router: list, attach, and remove participating project members. */
const projectMembers = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Projects',
      summary: 'List project members',
      response: ProjectMemberListOut,
      description:
        'List every participating human member on a project, ordered alphabetically by display name.',
    }),
    zParam(projectParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { projectId } = c.req.valid('param');
      await assertProjectInOrg(orgId, projectId);
      const items = await db
        .select({
          actorId: actor.id,
          displayName: actor.displayName,
          avatar: actor.avatar,
        })
        .from(projectMember)
        .innerJoin(actor, eq(projectMember.actorId, actor.id))
        .where(
          and(
            eq(projectMember.projectId, projectId),
            eq(projectMember.organizationId, orgId),
            isNull(actor.archivedAt),
          ),
        )
        .orderBy(asc(actor.displayName), asc(actor.id));
      return ok(c, ProjectMemberListOut, { items });
    },
  )
  .put(
    '/:actorId',
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Projects',
      summary: 'Add a project member',
      capability: 'contribute',
      response: ProjectMemberOut,
      description:
        'Idempotently attach an active human actor in the organization as a participating project member.',
    }),
    zParam(projectMemberParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { projectId, actorId } = c.req.valid('param');
      await assertProjectInOrg(orgId, projectId);
      const people = await db
        .select({
          id: actor.id,
          displayName: actor.displayName,
          avatar: actor.avatar,
        })
        .from(actor)
        .where(
          and(
            eq(actor.id, actorId),
            eq(actor.organizationId, orgId),
            eq(actor.kind, 'human'),
            isNull(actor.archivedAt),
          ),
        )
        .limit(1);
      const person = people[0];
      if (!person) throw new NotFoundError('Person not found');

      await db
        .insert(projectMember)
        .values({ projectId, actorId: person.id, organizationId: orgId })
        .onConflictDoNothing();
      return ok(c, ProjectMemberOut, {
        projectId,
        actorId: person.id,
        displayName: person.displayName,
        avatar: person.avatar,
      });
    },
  )
  .delete(
    '/:actorId',
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Projects',
      summary: 'Remove a project member',
      capability: 'contribute',
      response: ProjectMemberRemoveOut,
      description: 'Remove one participating member from a project, returning 404 when absent.',
    }),
    zParam(projectMemberParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { projectId, actorId } = c.req.valid('param');
      await assertProjectInOrg(orgId, projectId);
      const removed = await db
        .delete(projectMember)
        .where(
          and(
            eq(projectMember.projectId, projectId),
            eq(projectMember.actorId, actorId),
            eq(projectMember.organizationId, orgId),
          ),
        )
        .returning({
          projectId: projectMember.projectId,
          actorId: projectMember.actorId,
        });
      const row = removed[0];
      if (!row) throw new NotFoundError('Project member not found');
      return ok(c, ProjectMemberRemoveOut, { projectId: row.projectId, actorId: row.actorId });
    },
  );

export default projectMembers;
