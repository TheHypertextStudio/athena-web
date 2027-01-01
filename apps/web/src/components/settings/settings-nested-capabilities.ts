import type { AppCapability } from '@/components/app-catalog';

import { PERSONAL_SETTINGS_SECTIONS } from './settings-registry';

const connectionsIcon = PERSONAL_SETTINGS_SECTIONS.find(
  (section) => section.key === 'connections',
)?.icon;
if (!connectionsIcon) throw new Error('The Settings registry must define Connections.');

/** Stable nested Settings destinations that have their own routed page. */
export const NESTED_SETTINGS_CAPABILITIES: readonly AppCapability[] = [
  {
    id: 'settings:personal:connections:google-calendar',
    label: 'Google Calendar',
    description: 'Connect Google Calendar and choose which calendars Docket can use.',
    aliases: ['calendar account', 'calendar connection'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections'],
    scope: 'global',
    requiresQuery: true,
    target: { type: 'route', href: '/settings/connections/google-calendar' },
  },
  {
    id: 'settings:workspace:connections:google-calendar',
    label: 'Google Calendar',
    description: 'Connect Google Calendar to the current workspace.',
    aliases: ['calendar account', 'calendar connection'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections'],
    scope: 'workspace',
    requiresQuery: true,
    target: {
      type: 'route',
      href: (context) =>
        context.activeOrgId
          ? `/orgs/${context.activeOrgId}/settings/connections/google-calendar`
          : '',
    },
    available: (context) => context.activeOrgId !== null && !context.activeOrgIsPersonal,
  },
  {
    id: 'settings:workspace:connections:notion',
    label: 'Notion',
    description: 'Connect and synchronize Notion databases with the current workspace.',
    aliases: ['Notion mirror', 'Notion databases'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections'],
    scope: 'workspace',
    requiresQuery: true,
    target: {
      type: 'route',
      href: (context) =>
        context.activeOrgId ? `/orgs/${context.activeOrgId}/settings/connections/notion` : '',
    },
    available: (context) => context.activeOrgId !== null && !context.activeOrgIsPersonal,
  },
  {
    id: 'settings:workspace:connections:notion-people',
    label: 'Notion people',
    description: 'Match people from Notion to members of the current workspace.',
    aliases: ['Notion users', 'person mapping'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections', 'Notion'],
    scope: 'workspace',
    requiresQuery: true,
    target: {
      type: 'route',
      href: (context) =>
        context.activeOrgId
          ? `/orgs/${context.activeOrgId}/settings/connections/notion/people`
          : '',
    },
    available: (context) => context.activeOrgId !== null && !context.activeOrgIsPersonal,
  },
  {
    id: 'settings:personal:connections:slack',
    label: 'Slack',
    description:
      'Save Slack messages as tasks, preview Docket links, and show Focus in your status.',
    aliases: ['slack connection', 'slack presence', 'slack status', 'slack bot'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections'],
    scope: 'global',
    requiresQuery: true,
    target: { type: 'route', href: '/settings/connections/slack' },
  },
  {
    id: 'settings:workspace:connections:slack',
    label: 'Slack',
    description: 'Connect Slack and choose where its channels save messages.',
    aliases: ['slack connection', 'slack channels', 'slack bot'],
    icon: connectionsIcon,
    breadcrumb: ['Settings', 'Connections'],
    scope: 'workspace',
    requiresQuery: true,
    target: {
      type: 'route',
      href: (context) =>
        context.activeOrgId ? `/orgs/${context.activeOrgId}/settings/connections/slack` : '',
    },
    available: (context) => context.activeOrgId !== null && !context.activeOrgIsPersonal,
  },
];
