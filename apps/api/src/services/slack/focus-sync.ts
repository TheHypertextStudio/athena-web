/**
 * Keep a linked person's Slack status in step with their Docket timer.
 *
 * @remarks
 * The sync is state-based: it reads whether a timer is running now and makes Slack match, so a
 * start, a switch, a pause and a settings change all take the same path.
 */
import {
  db,
  integration,
  organization,
  project,
  slackPresenceState,
  task,
  timeInterval,
  timeRecord,
  type Database,
} from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import { endSnoozeIfActive, syncFocusPresenceClear, syncFocusPresenceStart } from './presence';
import {
  createDrizzleSlackPresenceStore,
  readOrgSettings,
  readUserPreferences,
  resolveSlackUserClient,
} from './presence-settings';

/**
 * How long a status and Do Not Disturb last if the timer is never stopped.
 *
 * @remarks
 * Docket timers have no planned length. Pause and stop clear the status at once; this only bounds a
 * forgotten timer.
 */
export const FOCUS_STATUS_CAP_MS = 2 * 60 * 60_000;

/**
 * Make every Slack workspace this person linked match their current timer.
 *
 * @param userId - The person whose status to bring up to date.
 * @param database - Database handle.
 * @param now - Clock, for tests.
 * @throws {SlackPresenceSyncError} When Slack rejects the status change.
 */
export async function reconcileSlackFocus(
  userId: string,
  database: Database = db,
  now: Date = new Date(),
): Promise<void> {
  const rows = await database
    .select()
    .from(slackPresenceState)
    .where(eq(slackPresenceState.userId, userId));
  if (rows.length === 0) return;
  const timer = await loadRunningTimer(userId, database);
  for (const row of rows) await reconcileRow(row, timer, database, now);
}

type PresenceRow = typeof slackPresenceState.$inferSelect;

/** Whose status in which workspace, as both presence writes need it. */
type FocusIdentity = Omit<
  Parameters<typeof syncFocusPresenceStart>[0],
  | 'userPrivacyLevel'
  | 'isPersonalWorkspace'
  | 'taskTitle'
  | 'projectName'
  | 'endsAt'
  | 'enableDnd'
  | 'paused'
  | 'focusStatusEnabled'
  | 'now'
>;

/** The running timer, reduced to what a status may say about it. */
interface RunningTimer {
  readonly organizationId: string | null;
  readonly isPersonalWorkspace: boolean;
  readonly taskTitle: string | null;
  readonly projectName: string | null;
}

async function loadRunningTimer(userId: string, database: Database): Promise<RunningTimer | null> {
  const [row] = await database
    .select({
      organizationId: task.organizationId,
      isPersonal: organization.isPersonal,
      taskTitle: task.title,
      taskVisibility: task.visibility,
      projectName: project.name,
      projectVisibility: project.visibility,
    })
    .from(timeInterval)
    .innerJoin(timeRecord, eq(timeRecord.id, timeInterval.timeRecordId))
    .leftJoin(task, eq(task.id, timeRecord.taskId))
    .leftJoin(organization, eq(organization.id, task.organizationId))
    .leftJoin(project, eq(project.id, task.projectId))
    .where(
      and(
        eq(timeInterval.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
        isNull(timeInterval.supersededById),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    organizationId: row.organizationId,
    isPersonalWorkspace: row.isPersonal === true,
    // Private work is never named in a status that coworkers can read.
    taskTitle: row.taskVisibility === 'public' ? row.taskTitle : null,
    projectName: row.projectVisibility === 'public' ? row.projectName : null,
  };
}

async function reconcileRow(
  row: PresenceRow,
  timer: RunningTimer | null,
  database: Database,
  now: Date,
): Promise<void> {
  const [linked] = await database
    .select({ status: integration.status, config: integration.config })
    .from(integration)
    .where(eq(integration.id, row.integrationId))
    .limit(1);
  if (linked?.status !== 'connected') return;
  const preferences = readUserPreferences(linked.config, row.userId);
  const showing = preferences.focusStatusEnabled && !preferences.paused ? timer : null;
  if (!showing && row.activeSource !== 'focus') return;
  const client = await resolveSlackUserClient(row.userId, row.slackUserId, database);
  if (!client) return;
  if (row.dndActive && !(showing && preferences.dndEnabled)) await endSnoozeIfActive(client);
  const identity = {
    client,
    store: createDrizzleSlackPresenceStore(database),
    organizationId: row.organizationId,
    userId: row.userId,
    integrationId: row.integrationId,
    teamId: row.teamId,
    slackUserId: row.slackUserId,
    orgCeiling: readOrgSettings(linked.config).privacyCeiling,
    allowPersonalTitles: preferences.allowPersonalTitles,
  };
  if (showing) await showFocus(identity, row, showing, preferences, now);
  else await syncFocusPresenceClear({ ...identity, endDnd: false });
}

/** Write the running timer into one Slack status. */
async function showFocus(
  identity: FocusIdentity,
  row: PresenceRow,
  timer: RunningTimer,
  preferences: ReturnType<typeof readUserPreferences>,
  now: Date,
): Promise<void> {
  const named = mayName(timer, row, preferences.allowPersonalTitles);
  await syncFocusPresenceStart({
    ...identity,
    userPrivacyLevel: preferences.privacyLevel,
    isPersonalWorkspace: timer.isPersonalWorkspace,
    taskTitle: named ? timer.taskTitle : null,
    projectName: named ? timer.projectName : null,
    endsAt: new Date(now.getTime() + FOCUS_STATUS_CAP_MS),
    enableDnd: preferences.dndEnabled,
    paused: preferences.paused,
    focusStatusEnabled: preferences.focusStatusEnabled,
    now,
  });
}

/**
 * Names may appear only for work that belongs to the organization that connected this Slack
 * workspace, or for personal work the person chose to share.
 */
function mayName(timer: RunningTimer, row: PresenceRow, allowPersonalTitles: boolean): boolean {
  if (timer.isPersonalWorkspace) return allowPersonalTitles;
  return timer.organizationId === row.organizationId;
}
