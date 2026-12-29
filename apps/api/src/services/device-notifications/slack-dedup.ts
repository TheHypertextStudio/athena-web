/**
 * `@docket/api` — deduplicate Android `com.Slack` notifications against live Slack grants.
 *
 * @remarks
 * Android notification sync captures `com.Slack` notifications into `device_notification` for
 * every hub. When the hub owner also belongs actively to an organization with a healthy
 * (`status = 'connected'`) Slack integration covering the same workspace, inserting a pending
 * `notification_triage_event` would triage the same message twice.
 *
 * Raw notification storage semantics stay intact: this module only decides which freshly stored
 * captures skip pending triage reference creation.
 *
 * Exact matching rule (evaluated top to bottom, fail-open on uncertainty):
 * 1. Non-Slack Android packages (`appId.trim().toLowerCase() !== 'com.slack'`) are never matched
 *    and trigger no integration lookup.
 * 2. Structural identifier fields (`androidShortcutId`, `androidChannelId`, `threadId`,
 *    `sourceKey`) are checked for a bounded case-insensitive token match against each connected
 *    grant's `connection.externalWorkspaceId`. A match suppresses the capture immediately.
 * 3. If no connected `externalWorkspaceId` matched, the same structural fields are checked for an
 *    unmatched explicit Slack team ID (`T` followed by at least 7 uppercase alphanumerics including
 *    a digit, or `T-` followed by uppercase alphanumerics/hyphens). When present, suppression is
 *    refused so unrelated workspaces sharing a display name are never suppressed.
 * 4. Header fields (`subtitle`, `threadTitle`, `title`) are split on common Slack header
 *    delimiters and compared by exact trimmed lowercase segment equality against each grant's
 *    normalized workspace names (`externalWorkspaceName`, `externalWorkspaceSlug`, and `account`
 *    when it does not look like an email address; minimum length 2).
 * 5. Otherwise the capture is kept eligible for triage. Message bodies, lines, and conversation
 *    messages are never inspected and no notification content is ever logged.
 */
import {
  actor,
  hub,
  integration,
  organization,
  type Database,
  type IntegrationConnection,
} from '@docket/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

/** Canonical Android package name for the Slack mobile app. */
export const SLACK_ANDROID_PACKAGE_ID = 'com.Slack';

const SLACK_ANDROID_PACKAGE_NORMALIZED = SLACK_ANDROID_PACKAGE_ID.toLowerCase();
const MIN_WORKSPACE_NAME_LENGTH = 2;
const HEADER_SEGMENT_SPLIT = /(?:[()[\]|·•—–:]|\s-\s)+/;
const STRUCTURAL_TOKEN_SPLIT = /[^A-Za-z0-9]+/;
const DASHED_TEAM_TOKEN_SPLIT = /[^A-Za-z0-9-]+/;
const SLACK_TEAM_ID_TOKEN = /^T(?=[A-Z0-9]*\d)[A-Z0-9]{7,}$/;
const DASHED_SLACK_TEAM_ID_TOKEN = /^T-[A-Z0-9]{2,}$/;

/** Connected Slack workspace identifiers derived from a healthy `integration` row. */
export interface SlackWorkspaceGrant {
  /** Integration row identifier (content-free). */
  readonly integrationId: string;
  /** Organization identifier owning the connected Slack grant. */
  readonly organizationId: string;
  /** Slack workspace/team id (`connection.externalWorkspaceId`), when recorded. */
  readonly externalWorkspaceId: string | null;
  /** Normalized lowercase workspace display names and slug eligible for header matching. */
  readonly workspaceNames: readonly string[];
}

/**
 * Notification metadata fields inspected for Slack workspace correlation.
 *
 * @remarks
 * Message bodies, inbox lines, and conversation messages are intentionally omitted so text
 * mentioning another workspace cannot cause false suppression.
 */
export interface SlackNotificationMetadata {
  /** Notification identifier. */
  readonly id: string;
  /** Android package identifier. */
  readonly appId: string;
  /** Android shortcut identifier, which may carry a Slack team id. */
  readonly androidShortcutId: string | null;
  /** Android notification channel identifier, which may carry a Slack team id. */
  readonly androidChannelId: string | null;
  /** Extracted conversation thread identifier. */
  readonly threadId: string | null;
  /** Platform status-bar source key. */
  readonly sourceKey: string | null;
  /** Android subtext header slot (frequently carries the workspace name). */
  readonly subtitle: string | null;
  /** Conversation title header slot. */
  readonly threadTitle: string | null;
  /** Notification title header slot. */
  readonly title: string | null;
}

/** How a Slack notification was correlated to a connected grant. */
export type SlackSuppressionReason = 'external_workspace_id' | 'workspace_name';

/** Content-free correlation record emitted when a connected Slack grant covers a capture. */
export interface SlackSuppressionMatch {
  /** Suppressed notification identifier. */
  readonly notificationId: string;
  /** Matching connected integration identifier. */
  readonly integrationId: string;
  /** Organization owning the matching connected integration. */
  readonly organizationId: string;
  /** Which correlation rule matched. */
  readonly reason: SlackSuppressionReason;
}

/** Result of partitioning freshly stored captures into triage-eligible and Slack-suppressed sets. */
export interface SlackDedupPartition<T extends SlackNotificationMetadata> {
  /** Captures that should proceed to pending triage insertion. */
  readonly eligible: T[];
  /** Captures suppressed because a live connected Slack grant covers their workspace. */
  readonly suppressed: SlackSuppressionMatch[];
}

/**
 * Return whether an Android package identifier belongs to Slack (`com.Slack`, case-insensitive).
 */
export function isSlackAndroidApp(appId: string): boolean {
  return appId.trim().toLowerCase() === SLACK_ANDROID_PACKAGE_NORMALIZED;
}

/** Check whether a character code is an ASCII letter or digit. */
function isAsciiAlphaNumeric(code: number): boolean {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) // a-z
  );
}

/**
 * Return whether `haystack` contains `needle` as a case-insensitive ASCII-alphanumeric-bounded
 * token, without constructing dynamic regular expressions.
 */
export function hasBoundedToken(haystack: string, needle: string): boolean {
  const target = needle.trim().toLowerCase();
  if (target.length === 0) return false;
  const source = haystack.toLowerCase();
  let offset = 0;
  while (offset <= source.length - target.length) {
    const index = source.indexOf(target, offset);
    if (index === -1) return false;
    const beforeOk = index === 0 || !isAsciiAlphaNumeric(source.charCodeAt(index - 1));
    const end = index + target.length;
    const afterOk = end === source.length || !isAsciiAlphaNumeric(source.charCodeAt(end));
    if (beforeOk && afterOk) return true;
    offset = index + 1;
  }
  return false;
}

/** Normalize non-empty workspace labels from a Slack integration connection record. */
export function extractWorkspaceNames(
  connection: IntegrationConnection | null | undefined,
): string[] {
  if (!connection) return [];
  const rawCandidates = [
    connection.externalWorkspaceName,
    connection.externalWorkspaceSlug,
    connection.account && !connection.account.includes('@') ? connection.account : undefined,
  ];
  const names = new Set<string>();
  for (const candidate of rawCandidates) {
    const normalized = candidate?.trim().toLowerCase() ?? '';
    if (normalized.length >= MIN_WORKSPACE_NAME_LENGTH) names.add(normalized);
  }
  return [...names];
}

/** Collect non-empty structural identifier fields from notification metadata. */
function structuralFields(notification: SlackNotificationMetadata): string[] {
  const fields: string[] = [];
  if (notification.androidShortcutId) fields.push(notification.androidShortcutId);
  if (notification.androidChannelId) fields.push(notification.androidChannelId);
  if (notification.threadId) fields.push(notification.threadId);
  if (notification.sourceKey) fields.push(notification.sourceKey);
  return fields;
}

/** Collect normalized exact values and delimiter-split segments from header fields. */
function extractHeaderSegments(notification: SlackNotificationMetadata): Set<string> {
  const segments = new Set<string>();
  const fields = [notification.subtitle, notification.threadTitle, notification.title];
  for (const field of fields) {
    if (!field) continue;
    const full = field.trim().toLowerCase();
    if (full.length >= MIN_WORKSPACE_NAME_LENGTH) segments.add(full);
    for (const part of field.split(HEADER_SEGMENT_SPLIT)) {
      const normalized = part.trim().toLowerCase();
      if (normalized.length >= MIN_WORKSPACE_NAME_LENGTH) segments.add(normalized);
    }
  }
  return segments;
}

/** Return the first grant whose `externalWorkspaceId` appears as a bounded structural token. */
function matchByWorkspaceId(
  notificationId: string,
  idFields: readonly string[],
  grants: readonly SlackWorkspaceGrant[],
): SlackSuppressionMatch | null {
  for (const grant of grants) {
    if (!grant.externalWorkspaceId) continue;
    for (const field of idFields) {
      if (hasBoundedToken(field, grant.externalWorkspaceId)) {
        return {
          notificationId,
          integrationId: grant.integrationId,
          organizationId: grant.organizationId,
          reason: 'external_workspace_id',
        };
      }
    }
  }
  return null;
}

/** Return whether one structural field carries an explicit Slack team ID absent from `connected`. */
function fieldHasUnmatchedTeamId(field: string, connected: ReadonlySet<string>): boolean {
  const hasStandardTeamId = field
    .split(STRUCTURAL_TOKEN_SPLIT)
    .some((token) => SLACK_TEAM_ID_TOKEN.test(token) && !connected.has(token));
  if (hasStandardTeamId) return true;
  return field
    .split(DASHED_TEAM_TOKEN_SPLIT)
    .some((token) => DASHED_SLACK_TEAM_ID_TOKEN.test(token) && !connected.has(token));
}

/**
 * Return whether any structural field names an explicit Slack workspace ID that does not match
 * any connected grant, preventing name-based fallback across unrelated workspaces.
 */
function hasExplicitUnmatchedTeamId(
  idFields: readonly string[],
  grants: readonly SlackWorkspaceGrant[],
): boolean {
  const connected = new Set<string>();
  for (const grant of grants) {
    if (grant.externalWorkspaceId) connected.add(grant.externalWorkspaceId.trim().toUpperCase());
  }
  return idFields.some((field) => fieldHasUnmatchedTeamId(field, connected));
}

/** Return the first grant whose normalized workspace name matches a header segment exactly. */
function matchByWorkspaceName(
  notification: SlackNotificationMetadata,
  grants: readonly SlackWorkspaceGrant[],
): SlackSuppressionMatch | null {
  const segments = extractHeaderSegments(notification);
  if (segments.size === 0) return null;
  for (const grant of grants) {
    for (const name of grant.workspaceNames) {
      if (segments.has(name)) {
        return {
          notificationId: notification.id,
          integrationId: grant.integrationId,
          organizationId: grant.organizationId,
          reason: 'workspace_name',
        };
      }
    }
  }
  return null;
}

/**
 * Match a single notification against the hub owner's healthy connected Slack grants.
 *
 * @returns a content-free suppression match, or `null` when triage must proceed.
 */
export function matchSlackWorkspaceGrant(
  notification: SlackNotificationMetadata,
  grants: readonly SlackWorkspaceGrant[],
): SlackSuppressionMatch | null {
  if (!isSlackAndroidApp(notification.appId) || grants.length === 0) return null;
  const idFields = structuralFields(notification);
  const idMatch = matchByWorkspaceId(notification.id, idFields, grants);
  if (idMatch) return idMatch;
  if (hasExplicitUnmatchedTeamId(idFields, grants)) return null;
  return matchByWorkspaceName(notification, grants);
}

/**
 * Load all healthy (`status = 'connected'`) Slack grants across organizations where the hub
 * owner holds an active, unarchived membership.
 *
 * @remarks
 * Integrations in `pending`, `error`, or `disconnected` state, archived integrations, archived
 * organizations, and inactive/archived memberships are excluded so fallback triage resumes
 * automatically when coverage stops.
 */
export async function loadConnectedSlackGrantsForHub(
  database: Database,
  hubId: string,
): Promise<SlackWorkspaceGrant[]> {
  const rows = await database
    .select({
      integrationId: integration.id,
      organizationId: integration.organizationId,
      connection: integration.connection,
    })
    .from(hub)
    .innerJoin(
      actor,
      and(eq(actor.userId, hub.userId), eq(actor.status, 'active'), isNull(actor.archivedAt)),
    )
    .innerJoin(
      organization,
      and(eq(organization.id, actor.organizationId), isNull(organization.archivedAt)),
    )
    .innerJoin(
      integration,
      and(
        eq(integration.organizationId, actor.organizationId),
        eq(integration.provider, 'slack'),
        eq(integration.status, 'connected'),
        isNull(integration.archivedAt),
      ),
    )
    .where(eq(hub.id, hubId))
    .orderBy(asc(integration.id));

  return rows.map((row) => {
    const trimmedWorkspaceId = row.connection.externalWorkspaceId?.trim() ?? '';
    return {
      integrationId: row.integrationId,
      organizationId: row.organizationId,
      externalWorkspaceId: trimmedWorkspaceId.length > 0 ? trimmedWorkspaceId : null,
      workspaceNames: extractWorkspaceNames(row.connection),
    };
  });
}

/**
 * Partition freshly stored captures into triage-eligible rows and Slack-suppressed matches.
 *
 * @remarks
 * Skips the database lookup completely when no candidate belongs to `com.Slack`. Never logs
 * notification content.
 */
export async function partitionSlackSuppressedNotifications<T extends SlackNotificationMetadata>(
  database: Database,
  hubId: string,
  notifications: readonly T[],
): Promise<SlackDedupPartition<T>> {
  if (!notifications.some((item) => isSlackAndroidApp(item.appId))) {
    return { eligible: [...notifications], suppressed: [] };
  }
  const grants = await loadConnectedSlackGrantsForHub(database, hubId);
  if (grants.length === 0) {
    return { eligible: [...notifications], suppressed: [] };
  }
  const eligible: T[] = [];
  const suppressed: SlackSuppressionMatch[] = [];
  for (const notification of notifications) {
    const match = matchSlackWorkspaceGrant(notification, grants);
    if (match) suppressed.push(match);
    else eligible.push(notification);
  }
  return { eligible, suppressed };
}
