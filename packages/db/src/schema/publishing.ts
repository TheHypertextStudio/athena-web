/**
 * `@docket/db` — publishing schema island: the tables backing public brief pages and the
 * custom domains they can serve from.
 *
 * @remarks
 * Two tables, and the shape of each is driven by one rule: **a brief is a permission
 * decision, not a copy of the work.** Nothing here stores a title, a description, a status,
 * or a task list. A {@link publication} row says only "this initiative/program/project is
 * readable by the public, at this path" — every byte a visitor sees is read live from
 * `initiative` / `program` / `project` / `task` at request time, which is what makes a
 * published brief read from the same underlying data sources as the rest of the app true by
 * construction rather than by a sync job that can silently drift.
 *
 * Reachability is the other half. A published brief is served on:
 * - the product's own brief host, under the workspace's own identity slug
 *   (`organization.slug`, `@docket/db/schema/identity`) — every workspace has one from the
 *   moment it exists, so publishing never depends on first setting up a custom domain, or
 * - a {@link workspaceDomain} the workspace has proved it owns via DNS, restricted to workspace
 *   admins, globally unique across workspaces, and gated until verification succeeds.
 *
 * `workspace_domain.host` is globally unique, enforced in the database rather than in a
 * handler: a host is a public identity, and two tenants answering to one name is a tenancy
 * break, not a UX annoyance. `organization.slug`'s own uniqueness lives with the `organization`
 * table itself, alongside its shape constraint — see there, not here.
 *
 * @see `@docket/env/custom-domain` for host normalization, token minting, and DNS verification.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { auditColumns } from './identity';

/**
 * The three work records that can be published as a brief.
 *
 * @remarks
 * Declared here rather than in `../enums` deliberately: this island is self-contained, and a
 * fresh `CREATE TYPE` in a migration carries none of the `ALTER TYPE … ADD VALUE` + use-in-the
 * -same-transaction hazard (Postgres `55P04`) that shared enums do. Tasks and cycles are
 * absent on purpose — a brief is a narrative document about a body of work, and a single task
 * has no narrative.
 */
export const publicationSubject = pgEnum('publication_subject', [
  'initiative',
  'program',
  'project',
]);

/**
 * One work record's public readability, plus the path it answers on.
 *
 * @remarks
 * Unpublishing sets `publishedAt` to `null` and keeps the row, so re-publishing later restores
 * the *same* URL instead of minting a new one — a link someone shared should not rot because a
 * status was toggled off and on. The serving guard is therefore `publishedAt IS NOT NULL`, never
 * mere row existence.
 *
 * `(organization_id, subject_kind, subject_id)` is unique so one record has exactly one public
 * identity, and `(organization_id, slug)` is unique so one workspace never has two records
 * fighting over a path. Slug uniqueness is scoped to the workspace, not global: two workspaces
 * may both publish `q3-roadmap`, because they are reached through different hosts or different
 * workspace slugs.
 */
export const publication = pgTable(
  'publication',
  {
    ...auditColumns(),
    /** Which kind of work record this brief describes. */
    subjectKind: publicationSubject('subject_kind').notNull(),
    /** The record's id, in the same organization. Deliberately not a foreign key: the column is
     * polymorphic across three tables, and the publish/unpublish handlers already resolve the
     * subject inside the owning organization before writing. */
    subjectId: text('subject_id').notNull(),
    /** The last path segment of the public URL, unique within the workspace. */
    slug: text('slug').notNull(),
    /** When the brief last became public. `null` means unpublished — the serving guard. */
    publishedAt: timestamp('published_at'),
    /** When the brief was last withdrawn, for the in-app history line. */
    unpublishedAt: timestamp('unpublished_at'),
    /**
     * Whether video and audio in the description are public too. Briefs published before Docket
     * shared them start as `false`, because their authors were told only pictures were public.
     * Publishing again sets it.
     */
    sharesMedia: boolean('shares_media').notNull().default(false),
  },
  (t) => [
    uniqueIndex('publication_subject_uq').on(t.organizationId, t.subjectKind, t.subjectId),
    uniqueIndex('publication_slug_uq').on(t.organizationId, t.slug),
    index('publication_org_idx').on(t.organizationId),
  ],
);

/**
 * A hostname a workspace has claimed, and (once proved) serves its briefs from.
 *
 * @remarks
 * `host` is globally unique — that single index is what actually stops one domain being claimed
 * by two workspaces. A handler check alone loses the race between two concurrent claims; a
 * unique index cannot. The value stored is always the output of `normalizeCustomDomain`, so
 * `Example.COM.`, `www.example.com`, and `https://example.com/x` collapse to one row and
 * collide with each other.
 *
 * `verifiedAt` is the serving gate: a row exists from the moment it is claimed, and
 * refuses to serve until DNS proves ownership. `lastFailure` stores a **stable failure code**
 * from `@docket/env/custom-domain` — never resolver output, which is attacker-influenced text
 * from a domain Docket does not own.
 */
export const workspaceDomain = pgTable(
  'workspace_domain',
  {
    ...auditColumns(),
    /** The normalized hostname. Globally unique: one host, one workspace, ever. */
    host: text('host').notNull(),
    /** The per-row secret published in the ownership `TXT` record. */
    verificationToken: text('verification_token').notNull(),
    /** When ownership was last proved. `null` means the domain must not serve. */
    verifiedAt: timestamp('verified_at'),
    /** When verification was last attempted, so the UI can say when it last looked. */
    lastCheckedAt: timestamp('last_checked_at'),
    /** Stable failure code from the last attempt (`lookup-failed`/`no-record`/`token-mismatch`). */
    lastFailure: text('last_failure'),
  },
  (t) => [
    uniqueIndex('workspace_domain_host_uq').on(t.host),
    index('workspace_domain_org_idx').on(t.organizationId),
  ],
);

/**
 * Explicit opt-in selection of an attached file or external link shown on a public brief.
 *
 * @remarks
 * Attached files and links stay private by default. Deleting a row here or unpublishing the parent
 * `publication` revokes anonymous access immediately on the next request (`Cache-Control: no-store`).
 */
export const publicationResource = pgTable(
  'publication_resource',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id').notNull(),
    publicationId: text('publication_id')
      .notNull()
      .references(() => publication.id, { onDelete: 'cascade' }),
    resourceKind: text('resource_kind').notNull(),
    resourceId: text('resource_id').notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('publication_resource_uq').on(t.publicationId, t.resourceKind, t.resourceId),
    index('publication_resource_org_idx').on(t.organizationId, t.publicationId),
    check(
      'publication_resource_kind_check',
      sql`${t.resourceKind} in ('attachment', 'external_resource')`,
    ),
  ],
);
