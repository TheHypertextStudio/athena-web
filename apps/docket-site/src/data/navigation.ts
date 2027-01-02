/** Identifiers for expandable navigation dropdown panels in the site header. */
export type NavPanelKey = 'features' | 'solutions';

/** Top-level header navigation item with optional dropdown panel metadata. */
export interface NavLink {
  label: string;
  description: string;
  href: string;
  matchPrefix?: string;
  icon: string;
  panel?: NavPanelKey;
}

/** Single entry displayed inside a desktop header dropdown panel. */
export interface NavPanelItem {
  label: string;
  description: string;
  href: string;
  icon: string;
}

/** Column heading and link list rendered in the Docket site footer. */
export interface FooterColumn {
  heading: string;
  links: readonly Pick<NavLink, 'label' | 'href'>[];
}

/** Destination roots used to build external links in the Docket navigation chrome. */
export interface FooterDestinations {
  athenaUrl: string;
  appUrl: string;
  docsUrl: string;
}

/** Options controlling footer destination URLs and feature-flagged links. */
export interface FooterColumnOptions {
  readonly athenaUrl: string;
  readonly docsUrl: string;
  readonly showAthena?: boolean;
}

/** Display labels for navigation panel groups in the mobile menu. */
export const MOBILE_PANEL_LABELS: Readonly<Record<NavPanelKey, string>> = {
  features: 'Features',
  solutions: 'Solutions',
};

/** Build secondary links shown beneath the primary navigation groups on mobile. */
export function buildMobileSecondaryNav(
  docsUrl: string,
): readonly Pick<NavLink, 'label' | 'href' | 'icon'>[] {
  return [
    { label: 'Individuals', href: '/for/individuals/', icon: 'user' },
    { label: 'Small teams', href: '/for/teams/', icon: 'users' },
    { label: 'Engineering', href: '/for/engineering/', icon: 'code' },
    { label: 'Marketing', href: '/for/marketing/', icon: 'campaign' },
    { label: 'Changelog', href: '/changelog/', icon: 'history' },
    {
      label: 'Documentation',
      href: `${docsUrl}/guides/what-docket-is`,
      icon: 'web',
    },
  ];
}

/** Primary header navigation links for the Docket marketing site. */
export const MAIN_NAV: readonly NavLink[] = [
  {
    label: 'Features',
    description: 'Planning, calendars, and time tracking',
    href: '/features/',
    matchPrefix: '/features/',
    icon: 'layers',
    panel: 'features',
  },
  {
    label: 'Solutions',
    description: 'By team size or discipline',
    href: '/solutions/',
    matchPrefix: '/solutions/',
    icon: 'hub',
    panel: 'solutions',
  },
  {
    label: 'Download',
    description: 'Web app and Android beta',
    href: '/download/',
    matchPrefix: '/download/',
    icon: 'download',
  },
  {
    label: 'Pricing',
    description: 'Free, Pro, and Teams plans',
    href: '/pricing/',
    matchPrefix: '/pricing/',
    icon: 'business',
  },
  {
    label: 'Developers',
    description: 'Connected tools and API',
    href: '/developers/',
    matchPrefix: '/developers/',
    icon: 'code',
  },
];

/** Menu items grouped by panel key for the desktop navigation dropdowns. */
export const DESKTOP_NAV_PANELS: Readonly<Record<NavPanelKey, readonly NavPanelItem[]>> = {
  features: [
    {
      label: 'Work hierarchy',
      description: 'Programs, projects, milestones, and blockers',
      href: '/features/#hierarchy',
      icon: 'account-tree',
    },
    {
      label: 'Daily planning',
      description: 'Schedule tasks around calendar events',
      href: '/features/#daily-planning',
      icon: 'calendar',
    },
    {
      label: 'Time tracking',
      description: 'Live timers and estimates on every task',
      href: '/features/#time-tracking',
      icon: 'timer',
    },
    {
      label: 'Workflow presets',
      description: 'Team-specific language in one workspace',
      href: '/features/#presets',
      icon: 'tune',
    },
    {
      label: 'Assistant review',
      description: 'Draft plans with human approval and undo',
      href: '/features/#agents',
      icon: 'history',
    },
    {
      label: 'All features',
      description: 'See the full Docket platform',
      href: '/features/',
      icon: 'layers',
    },
  ],
  solutions: [
    {
      label: 'Individuals',
      description: 'Projects, side builds, and daily schedules',
      href: '/for/individuals/',
      icon: 'user',
    },
    {
      label: 'Students',
      description: 'Courses, research, and projects in one view',
      href: '/for/students/',
      icon: 'student',
    },
    {
      label: 'Small teams',
      description: 'Shared team plans from $29/mo',
      href: '/for/teams/',
      icon: 'users',
    },
    {
      label: 'Nonprofits',
      description: 'Grants, programs, and volunteers at 50% off',
      href: '/for/nonprofits/',
      icon: 'nonprofit',
    },
    {
      label: 'Engineering',
      description: 'Releases, cycles, and coding assistants',
      href: '/for/engineering/',
      icon: 'code',
    },
    {
      label: 'Marketing',
      description: 'Campaigns tied to real launch dates',
      href: '/for/marketing/',
      icon: 'campaign',
    },
    {
      label: 'Operations',
      description: 'Initiatives, templates, and team capacity',
      href: '/for/operations/',
      icon: 'settings',
    },
    {
      label: 'All solutions',
      description: 'Browse by team size or discipline',
      href: '/solutions/',
      icon: 'hub',
    },
  ],
};

/** Build footer navigation columns using the configured destination URLs. */
export function buildFooterColumns({
  athenaUrl,
  docsUrl,
  showAthena = true,
}: FooterColumnOptions): readonly FooterColumn[] {
  const resourceLinks: Pick<NavLink, 'label' | 'href'>[] = [
    { label: 'Documentation', href: `${docsUrl}/guides/what-docket-is` },
    { label: 'Developers', href: '/developers/' },
    { label: 'Developer docs', href: `${docsUrl}/developers/overview` },
  ];
  if (showAthena) {
    resourceLinks.unshift({ label: 'Athena', href: athenaUrl });
  }
  return [
    {
      heading: 'Docket',
      links: [
        { label: 'Features', href: '/features/' },
        { label: 'Pricing', href: '/pricing/' },
        { label: 'Download', href: '/download/' },
        { label: 'Changelog', href: '/changelog/' },
      ],
    },
    {
      heading: 'Solutions',
      links: [
        { label: 'Individuals', href: '/for/individuals/' },
        { label: 'Small teams', href: '/for/teams/' },
        { label: 'Students', href: '/for/students/' },
        { label: 'Nonprofits', href: '/for/nonprofits/' },
      ],
    },
    {
      heading: 'Disciplines',
      links: [
        { label: 'Engineering', href: '/for/engineering/' },
        { label: 'Marketing', href: '/for/marketing/' },
        { label: 'Operations', href: '/for/operations/' },
        { label: 'All solutions', href: '/solutions/' },
      ],
    },
    {
      heading: 'Resources',
      links: resourceLinks,
    },
  ];
}

/** Build the compact inline contact and legal links in the footer colophon. */
export function buildFooterLegalLinks(): readonly Pick<NavLink, 'label' | 'href'>[] {
  return [
    { label: 'About', href: '/about/' },
    { label: 'Contact', href: 'mailto:support@clearthedocket.com' },
    { label: 'Privacy', href: '/privacy/' },
    { label: 'Terms', href: '/terms/' },
  ];
}
