/**
 * `@docket/api` — duplicate-person suggestions from shared contact details.
 *
 * @remarks
 * Mounted inside the members router (`/v1/orgs/:orgId/members`). Both reads only *suggest*: the
 * person picker, invitation form, and profile show the match and let a manager attach an invitation
 * to an existing person or review a consolidation. Nothing here links an account or merges records,
 * because an unverified address is not proof that two records are one human.
 *
 * Both reads require `manage`, the same authority that invitations and consolidation require, since
 * their only use is to inform one of those decisions and the answer reveals who holds an address.
 */
import { PEOPLE_CAPABILITIES } from '@docket/identity-access/capabilities';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { actor, db } from '@docket/db';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { resolvePersonAlias } from '../lib/identity/person-alias';
import {
  findContactMatches,
  findPossibleDuplicates,
  PersonContactMatch,
} from '../lib/identity/person-contacts';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zParam, zQuery } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';

import { actorIdParam } from './member-helpers';

/** The list of suggestions both reads return. */
export const PersonContactMatchesOut = z
  .object({ matches: z.array(PersonContactMatch) })
  .meta({ id: 'PersonContactMatchesOut', description: 'People who may be the same person.' });

/** Query for looking up people by an email address or phone number. */
const ContactMatchQuery = z.object({
  email: z.string().max(254).optional().describe('An email address to look for.'),
  phone: z.string().max(40).optional().describe('A phone number to look for.'),
});

/** Contact-match routes, chained into the members router. */
export const personContactRoutes = new Hono<AppEnv>()
  .get(
    '/contact-matches',
    capabilityGuard(PEOPLE_CAPABILITIES.manageIdentities),
    apiDoc({
      tag: 'Members',
      summary: 'Find people by email or phone',
      capability: PEOPLE_CAPABILITIES.manageIdentities,
      response: PersonContactMatchesOut,
      description: `Return active people in this workspace whose recorded contact details, or whose sign-in address, match the given \`email\` or \`phone\`. Comparison ignores email case and phone punctuation. An invalid or missing value matches nothing. Use it before inviting someone, so the invitation can name the existing person through \`personActorId\`. Requires manage. This is a suggestion only; nothing is linked or merged.`,
    }),
    zQuery(ContactMatchQuery),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { email, phone } = c.req.valid('query');
      const matches = await findContactMatches(orgId, {
        emails: email === undefined ? [] : [email],
        phones: phone === undefined ? [] : [phone],
      });
      return ok(c, PersonContactMatchesOut, { matches });
    },
  )
  .get(
    '/:actorId/possible-duplicates',
    capabilityGuard(PEOPLE_CAPABILITIES.manageIdentities),
    apiDoc({
      tag: 'Members',
      summary: 'Suggest possible duplicates of a person',
      capability: PEOPLE_CAPABILITIES.manageIdentities,
      response: PersonContactMatchesOut,
      description: `Return other active people in this workspace who share an email address or phone number with this person, including a match between a recorded email and another person's sign-in address. Requires manage. Each suggestion can be reviewed with \`POST /:actorId/consolidation-preview\`; nothing is merged automatically. Returns 404 when the person is not a human in this workspace.`,
    }),
    zParam(actorIdParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const actorId = await resolvePersonAlias(orgId, c.req.valid('param').actorId);
      const [person] = await db
        .select({ id: actor.id })
        .from(actor)
        .where(and(eq(actor.id, actorId), eq(actor.organizationId, orgId), eq(actor.kind, 'human')))
        .limit(1);
      if (!person) throw new NotFoundError('Person not found');
      return ok(c, PersonContactMatchesOut, {
        matches: await findPossibleDuplicates(orgId, actorId),
      });
    },
  );
