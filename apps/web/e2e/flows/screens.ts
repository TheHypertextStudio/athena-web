/**
 * Every screen a flow or a capture can open, by the name it has on every platform.
 *
 * @remarks
 * `screens.spec.ts` compares this list with the pages under `src/app`, so a new page fails the
 * check until it has a name here or a reason in {@link NOT_OPENED}. A path is written the way the
 * App Router names it, and each `[parameter]` is filled with a record of the Northline workspace.
 */
import type { NorthlineIds } from '../tools/northline/seed';

const WORKSPACE = '/orgs/[orgId]';
const WORKSPACE_SETTINGS = `${WORKSPACE}/settings`;

/** The path of each screen that needs a signed-in person. */
export const SCREENS: Readonly<Record<string, string>> = {
  today: '/today',
  inbox: '/inbox',
  'all-tasks': '/tasks',
  calendar: '/calendar',
  time: '/time',
  plans: '/plan',
  planning: '/plan/day',
  plan: `${WORKSPACE}/plans/[planId]`,
  portfolio: '/portfolio',
  stream: '/stream',
  search: '/search',
  drafts: '/drafts',
  focus: '/focus',
  athena: '/athena',
  'athena-mail': '/athena/mail',
  'new-workspace': '/workspaces/new',

  'my-work': `${WORKSPACE}/my-work`,
  triage: `${WORKSPACE}/triage`,
  tasks: `${WORKSPACE}/tasks`,
  task: `${WORKSPACE}/tasks/[taskId]`,
  // The web answers an agent's request on the task it is about.
  request: `${WORKSPACE}/tasks/[taskId]`,
  projects: `${WORKSPACE}/projects`,
  project: `${WORKSPACE}/projects/[projectId]`,
  'project-dependencies': `${WORKSPACE}/projects/dependencies`,
  initiatives: `${WORKSPACE}/initiatives`,
  initiative: `${WORKSPACE}/initiatives/[initiativeId]`,
  programs: `${WORKSPACE}/programs`,
  program: `${WORKSPACE}/programs/[programId]`,
  cycles: `${WORKSPACE}/cycles`,
  teams: `${WORKSPACE}/teams`,
  team: `${WORKSPACE}/teams/[teamId]`,
  people: `${WORKSPACE}/people`,
  person: `${WORKSPACE}/people/[actorId]`,
  session: `${WORKSPACE}/sessions/[sessionId]`,
  'workspace-stream': `${WORKSPACE}/stream`,
  'workspace-search': `${WORKSPACE}/search`,
  library: `${WORKSPACE}/library`,
  views: `${WORKSPACE}/views`,
  graph: `${WORKSPACE}/graph`,
  'time-reports': `${WORKSPACE}/time-reports`,
  'work-templates': `${WORKSPACE}/work-templates`,
  'new-work-template': `${WORKSPACE}/work-templates/new`,
  'template-gallery': `${WORKSPACE}/work-templates/gallery`,
  'convert-labels': `${WORKSPACE}/work-templates/convert-labels`,
  'suggest-templates': `${WORKSPACE}/work-templates/suggest-from-labels`,

  'edit-profile': '/settings/profile',
  security: '/settings/security',
  notifications: '/settings/notifications',
  'linked-accounts': '/settings/connected-accounts',
  'connected-apps': '/settings/connected-apps',
  connections: '/settings/connections',
  'connect-google-calendar': '/settings/connections/google-calendar',
  'calendar-settings': '/settings/calendar',
  'work-schedule': '/settings/work-schedule',
  places: '/settings/places',
  'athena-settings': '/settings/athena',
  'data-privacy': '/settings/data-privacy',

  'workspace-settings': `${WORKSPACE_SETTINGS}/general`,
  members: `${WORKSPACE_SETTINGS}/members`,
  labels: `${WORKSPACE_SETTINGS}/labels`,
  statuses: `${WORKSPACE_SETTINGS}/statuses`,
  'work-structure': `${WORKSPACE_SETTINGS}/work-structure`,
  automations: `${WORKSPACE_SETTINGS}/automations`,
  billing: `${WORKSPACE_SETTINGS}/billing`,
  import: `${WORKSPACE_SETTINGS}/import`,
  publishing: `${WORKSPACE_SETTINGS}/publishing`,
  'template-permissions': `${WORKSPACE_SETTINGS}/template-permissions`,
  'workspace-connections': `${WORKSPACE_SETTINGS}/connections`,
  'workspace-google-calendar': `${WORKSPACE_SETTINGS}/connections/google-calendar`,
  notion: `${WORKSPACE_SETTINGS}/connections/notion`,
  'notion-people': `${WORKSPACE_SETTINGS}/connections/notion/people`,
};

/** The path of each screen a person sees without signing in. */
export const SIGNED_OUT_SCREENS: Readonly<Record<string, string>> = {
  problems: '/problems',
  'sign-in': '/sign-in',
  'sign-in-atproto': '/sign-in/atproto',
  'sign-up': '/sign-up',
  recovery: '/recover',
};

/** Pages no flow opens yet, with the reason. */
export const NOT_OPENED: Readonly<Record<string, string>> = {
  '/': 'Redirects signed-in visitors to their landing surface and guests to sign-in.',
  '/about': 'Redirects to the canonical marketing site.',
  '/pricing': 'Redirects to the canonical marketing site.',
  '/privacy': 'Redirects to the canonical marketing site.',
  '/terms': 'Redirects to the canonical marketing site.',
  '/legal/history': 'Redirects to the canonical marketing site.',
  '/legal/history/terms-2026-08-28': 'Redirects to the canonical marketing site.',
  '/legal/history/privacy-2026-09-08': 'Redirects to the canonical marketing site.',
  '/settings': 'Redirects to a section.',
  '/settings/work-locations': 'Redirects to Work schedule.',
  '/orgs/[orgId]/settings': 'Redirects to a section.',
  '/orgs/[orgId]': 'Redirects to My Work.',
  '/open': 'Redirects to the installed app or the web.',
  '/orgs/[orgId]/[...unmatched]': 'The page for a wrong address.',
  '/orgs/[orgId]/settings/templates': 'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/new': 'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/[templateId]': 'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/gallery': 'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/gallery/[slug]': 'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/gallery/copies/[bundleId]':
    'An old address of the work templates.',
  '/orgs/[orgId]/settings/templates/gallery/review': 'An old address of the work templates.',
  '/onboarding': 'Only a person without a workspace sees it, and Jordan has one.',
  '/billing/start': 'Continues to Stripe.',
  '/billing/return': 'Needs a payment to return from.',
  '/oauth/authorize': 'Needs an app asking for access.',
  '/external-agent/connect': 'Needs an agent asking for access.',
  '/sign-in/atproto/confirmed': 'Needs a finished sign-in with another service.',
  '/invitations/[token]': 'Northline has no open invitation.',
  '/exports/[exportId]': 'Northline has no export.',
  '/athena/mail/[id]': 'Northline has no mail.',
  '/orgs/[orgId]/cycles/[cycleId]': 'Northline has no cycle.',
  '/orgs/[orgId]/library/[kind]/[id]': 'Northline has nothing in its library.',
  '/orgs/[orgId]/recurrence-series/[seriesId]': 'Northline has no repeating task.',
  '/orgs/[orgId]/settings/connections/notion/[entity]': 'Northline has no Notion connection.',
  '/orgs/[orgId]/work-templates/[templateId]': 'Northline has no template of its own.',
  '/orgs/[orgId]/work-templates/copy/[attemptId]': 'Northline has not copied a template.',
  '/orgs/[orgId]/work-templates/review/[proposalId]': 'Northline has no proposed template.',
  '/orgs/[orgId]/work-templates/gallery/[slug]': 'Needs a gallery template chosen first.',
  '/orgs/[orgId]/work-templates/gallery/review': 'Needs gallery templates chosen first.',
  '/orgs/[orgId]/work-templates/gallery/copies/[bundleId]': 'Northline has not copied a template.',
  '/briefs/[workspace]/[slug]': 'Northline has not published a brief.',
  '/briefs/domain/[slug]': 'Northline has not published a brief.',
  '/problems/[code]': 'One page for each error code, which its own tests open.',
};

/** The record a named item stands for, such as `request:release-notes`. */
function itemParameters(
  screen: string,
  item: string,
  ids: NorthlineIds,
): Readonly<Record<string, string | undefined>> {
  if (screen === 'project') return { projectId: ids.projectIds[item] };
  if (screen === 'task' || screen === 'request') return { taskId: ids.taskIds[item] };
  throw new Error(`${screen} does not open one item of a list.`);
}

/** The record behind each `[parameter]` when a flow names none. */
function defaultParameters(ids: NorthlineIds): Readonly<Record<string, string | undefined>> {
  return {
    orgId: ids.orgId,
    planId: ids.planId,
    taskId: ids.taskId,
    projectId: ids.projectIds['pro-launch'],
    initiativeId: ids.initiativeId,
    programId: ids.programId,
    teamId: ids.teamId,
    actorId: ids.actorId,
    sessionId: ids.athenaSessionId,
  };
}

/**
 * The address of one screen in the Northline workspace.
 *
 * @param name - The screen's name, with the item to open after a colon when it shows one of many.
 * @param ids - The Northline records, which a signed-out screen does without.
 * @returns the path to open.
 * @throws When no screen or item has that name.
 */
export function screenPath(name: string, ids?: NorthlineIds): string {
  const [screen = '', item] = name.split(':');
  const path = SCREENS[screen] ?? SIGNED_OUT_SCREENS[screen];
  if (path === undefined) throw new Error(`No screen is named ${screen}.`);
  if (!ids) return path;
  const parameters = {
    ...defaultParameters(ids),
    ...(item === undefined ? {} : itemParameters(screen, item, ids)),
  };
  return path.replaceAll(/\[(\w+)\]/g, (_, parameter: string) => {
    const id = parameters[parameter as keyof typeof parameters];
    if (id === undefined) throw new Error(`Northline has no ${parameter} for ${name}.`);
    return id;
  });
}
