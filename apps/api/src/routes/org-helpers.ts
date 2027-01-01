import { db, type GrantCapability, organization } from '@docket/db';
import { PUBLIC_SLUG_MAX_LENGTH, RESERVED_PUBLIC_SLUGS } from '@docket/work/slug-contract';
import { type OrgCreate, type OrgOut, type OrgUpdate } from '../contracts/organization';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError } from '../error';

type OrgRow = typeof organization.$inferSelect;

/**
 * Resolve the initial vocabulary preset for a newly created organization.
 *
 * @remarks
 * `OrgCreate.vocabulary` defaults to `'startup'` at parse time, so a nonprofit org created with
 * `intent: 'nonprofit'` alone should start on the nonprofit preset while preserving any explicit
 * non-default preset the caller passed.
 */
export function resolveCreateVocabulary(body: OrgCreate): OrgCreate['vocabulary'] {
  return body.intent === 'nonprofit' && body.vocabulary === 'startup'
    ? 'nonprofit'
    : body.vocabulary;
}

/** toOrgOut converts internal API route data into the public API response shape. */
export function toOrgOut(o: OrgRow): z.input<typeof OrgOut> {
  return {
    workTemplateAuthoring: o.workTemplateAuthoring,
    id: o.id,
    name: o.name,
    slug: o.slug,
    purpose: o.purpose,
    avatar: o.avatar,
    isPersonal: o.isPersonal,
    vocabulary: o.vocabulary,
    lifecycleState: o.lifecycleState,
    createdAt: o.createdAt.toISOString(),
  };
}

/** slugify converts an organization name into a URL-safe slug candidate. */
export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'org'
  );
}

/** How many numbered candidates are checked against the database in one query. */
const SLUG_CANDIDATE_BATCH = 50;

/**
 * The first of `candidates` that is free to become an organization's slug: not one of the reserved
 * system names, and not already held by another organization.
 *
 * @remarks
 * The reserved-word check matters here specifically for the **auto-derive** path — an explicit
 * slug is already screened by {@link PublicSlug}'s own `.refine` before it reaches this module, but
 * `slugify()`'s output never goes through Zod at all, so an org named "Settings" would otherwise
 * silently end up on the one path segment the product itself owns.
 */
async function firstUsableSlug(candidates: string[]): Promise<string | undefined> {
  const rows = await db
    .select({ slug: organization.slug })
    .from(organization)
    .where(inArray(organization.slug, candidates));
  const taken = new Set(rows.map((row) => row.slug));
  return candidates.find((slug) => !taken.has(slug) && !RESERVED_PUBLIC_SLUGS.includes(slug));
}

/** `base` with a numeric suffix, shortened so the result still fits in a public slug. */
function numberedSlug(base: string, number: number): string {
  const suffix = `-${number}`;
  return `${base.slice(0, PUBLIC_SLUG_MAX_LENGTH - suffix.length)}${suffix}`;
}

/**
 * Resolve a slug that is free on the unique `organization_slug_uq` index and not reserved.
 *
 * @remarks
 * - An **auto-derived** slug is disambiguated with a sequential numeric suffix (`-2`, `-3`, …) —
 *   this is now always a workspace's default public brief address too, and a numeric suffix reads
 *   far better in a shared link than a random one would. There is no highest number: any number of
 *   workspaces can share a name.
 * - An **explicit** slug throws a clean {@link ConflictError} on collision.
 *
 * @param base - The candidate slug.
 * @param explicit - Whether the caller supplied the slug explicitly.
 * @returns a slug not currently used by any organization.
 * @throws {ConflictError} when `explicit` is true and the slug is already taken.
 */
export async function resolveUniqueSlug(base: string, explicit: boolean): Promise<string> {
  const requested = await firstUsableSlug([base]);
  if (requested !== undefined) return requested;
  if (explicit)
    throw new ConflictError(`The slug '${base}' is already taken.`, 'public_name_taken');

  // Ends because there are finitely many organizations to collide with.
  for (let first = 2; ; first += SLUG_CANDIDATE_BATCH) {
    const free = await firstUsableSlug(
      Array.from({ length: SLUG_CANDIDATE_BATCH }, (_, index) => numberedSlug(base, first + index)),
    );
    if (free !== undefined) return free;
  }
}

/** The 4 seeded system roles + their org-root base capability. */
export const SYSTEM_ROLES: {
  key: string;
  name: string;
  baseCapability: GrantCapability | null;
  defaultVisibility: 'public' | 'private';
  capabilities: GrantCapability[];
}[] = [
  {
    key: 'owner',
    name: 'Owner',
    baseCapability: 'manage',
    defaultVisibility: 'public',
    capabilities: ['view', 'comment', 'contribute', 'assign', 'manage'],
  },
  {
    key: 'admin',
    name: 'Admin',
    baseCapability: 'manage',
    defaultVisibility: 'public',
    capabilities: ['view', 'comment', 'contribute', 'assign', 'manage'],
  },
  {
    key: 'member',
    name: 'Member',
    baseCapability: 'contribute',
    defaultVisibility: 'public',
    capabilities: ['view', 'comment', 'contribute'],
  },
  {
    key: 'guest',
    name: 'Guest',
    baseCapability: null,
    defaultVisibility: 'private',
    capabilities: [],
  },
];

/** Build only the supplied workspace settings, preserving terminology overrides. */
export function workspaceSettingsPatch(
  current: OrgRow,
  body: OrgUpdate,
  slug: string,
  avatar: string | null | undefined,
): Partial<typeof organization.$inferInsert> {
  return {
    ...(body.workTemplateAuthoring !== undefined
      ? { workTemplateAuthoring: body.workTemplateAuthoring }
      : {}),
    ...(body.name !== undefined ? { name: body.name } : {}),
    ...(body.purpose !== undefined ? { purpose: body.purpose } : {}),
    ...(body.slug !== undefined ? { slug } : {}),
    ...(avatar !== undefined ? { avatar } : {}),
    ...(body.vocabulary !== undefined
      ? { vocabulary: { ...current.vocabulary, preset: body.vocabulary } }
      : {}),
  };
}
