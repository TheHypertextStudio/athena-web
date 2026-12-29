/**
 * `@docket/api` — shared lookup and formatting helpers for Slack link unfurl resolvers.
 */
import {
  actor,
  workStatus,
  type Database,
  type program,
  type project,
  type team,
} from '@docket/db';
import { resolveVocabularyTerm, type VocabularySkin } from '@docket/work/vocabulary';
import { and, eq } from 'drizzle-orm';

/** The eight canonical Docket record kinds supported by Slack link unfurling. */
export type DocketUnfurlKind =
  'task' | 'project' | 'cycle' | 'initiative' | 'program' | 'milestone' | 'deliverable' | 'view';

/** One parsed canonical Docket URL extracted from a Slack `link_shared` payload. */
export interface ParsedDocketUrl {
  readonly url: string;
  readonly kind: DocketUnfurlKind;
  readonly orgId: string;
  readonly id: string;
  readonly projectId?: string;
}

/** One workflow-status choice displayed in the inline `Change status` selector. */
export interface StatusOption {
  readonly key: string;
  readonly name: string;
}

/** Resolved public metadata safe to render inside a channel-visible Slack unfurl card. */
export interface ResolvedPublicCard {
  readonly kind: DocketUnfurlKind;
  readonly orgId: string;
  readonly recordId: string;
  readonly typeLabel: string;
  readonly identifier: string;
  readonly title: string;
  readonly badge: string | null;
  readonly ownerName: string | null;
  readonly targetDate: string | null;
  readonly parentContext: string | null;
  readonly statusOptions?: readonly StatusOption[];
}

/** Shared authorization and lookup context for one `link_shared` batch. */
export interface UnfurlLookupContext {
  readonly teamId: string;
  readonly channelId: string;
  readonly messageTs: string;
  readonly nowMs: number;
  readonly linkedOrgIds: ReadonlySet<string>;
  readonly integrationIdByOrgId: ReadonlyMap<string, string>;
  readonly bindingOrgId: string | null;
  readonly database: Database;
}

const IDENTIFIER_PREFIX: Readonly<Record<DocketUnfurlKind, string>> = {
  task: 'TSK',
  project: 'PRJ',
  cycle: 'CYC',
  initiative: 'INI',
  program: 'PRG',
  milestone: 'MLS',
  deliverable: 'DLV',
  view: 'VIW',
};

/** Format a compact, deterministic identifier badge for an unfurled Docket record. */
export function recordIdentifier(kind: DocketUnfurlKind, id: string, cycleNumber?: number): string {
  if (kind === 'cycle' && cycleNumber !== undefined) return `CYC-${String(cycleNumber)}`;
  const suffix = id.length > 6 ? id.slice(-6).toUpperCase() : id.toUpperCase();
  return `${IDENTIFIER_PREFIX[kind]}-${suffix}`;
}

/** Format a nullable UTC target date for compact unfurl context rows. */
export function formatDateBadge(date: Date | null | undefined): string | null {
  if (!date) return null;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Resolve a vocabulary-aware singular record label for an org skin. */
export function vocabularyLabel(
  skin: VocabularySkin | null | undefined,
  kind: DocketUnfurlKind,
): string {
  if (
    kind === 'task' ||
    kind === 'project' ||
    kind === 'cycle' ||
    kind === 'initiative' ||
    kind === 'program'
  ) {
    return resolveVocabularyTerm(skin, kind).singular;
  }
  if (kind === 'milestone') return 'Milestone';
  if (kind === 'deliverable') return 'Deliverable';
  return 'View';
}

/** Format a nullable health enum value into plain readable text. */
export function formatHealthLabel(value: string | null | undefined): string | null {
  return value ? value.replaceAll('_', ' ') : null;
}

/** Look up an actor display name within one organization. */
export async function lookupActorName(
  database: Database,
  orgId: string,
  actorId: string | null,
): Promise<string | null> {
  if (!actorId) return null;
  const [row] = await database
    .select({ displayName: actor.displayName })
    .from(actor)
    .where(and(eq(actor.id, actorId), eq(actor.organizationId, orgId)))
    .limit(1);
  return row?.displayName ?? null;
}

/** Look up a workflow status display name by id. */
export async function lookupStatusName(
  database: Database,
  statusId: string,
): Promise<string | null> {
  const [row] = await database
    .select({ name: workStatus.name })
    .from(workStatus)
    .where(eq(workStatus.id, statusId))
    .limit(1);
  return row?.name ?? null;
}

/** Look up a team, project, or program display name within one organization. */
export async function lookupNameById(
  database: Database,
  table: typeof team | typeof project | typeof program,
  orgId: string,
  id: string | null,
): Promise<string | null> {
  if (!id) return null;
  const [row] = await database
    .select({ name: table.name })
    .from(table)
    .where(and(eq(table.id, id), eq(table.organizationId, orgId)))
    .limit(1);
  return row?.name ?? null;
}
