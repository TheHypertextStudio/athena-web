export interface NavLink {
  label: string;
  href: string;
  matchPrefix?: string;
}

export interface FooterColumn {
  heading: string;
  links: readonly NavLink[];
}

export const MAIN_NAV: readonly NavLink[] = [
  { label: 'Features', href: '/features/', matchPrefix: '/features/' },
  { label: 'Solutions', href: '/solutions/', matchPrefix: '/solutions/' },
  { label: 'Download', href: '/download/', matchPrefix: '/download/' },
  { label: 'Pricing', href: '/pricing/', matchPrefix: '/pricing/' },
  { label: 'Developers', href: '/developers/', matchPrefix: '/developers/' },
];

export function buildFooterColumns(athenaUrl: string): readonly FooterColumn[] {
  return [
    {
      heading: 'Docket',
      links: [
        { label: 'Features', href: '/features/' },
        { label: 'Solutions', href: '/solutions/' },
        { label: 'Individuals', href: '/for/individuals/' },
        { label: 'Teams', href: '/for/teams/' },
        { label: 'Changelog', href: '/changelog/' },
      ],
    },
    {
      heading: 'Resources',
      links: [
        { label: 'Download', href: '/download/' },
        { label: 'Pricing', href: '/pricing/' },
        { label: 'Developers', href: '/developers/' },
        { label: 'Documentation', href: 'https://clearthedocket.com/docs/guides/what-docket-is' },
      ],
    },
    {
      heading: 'Athena',
      links: [
        { label: 'Meet Athena', href: '/#athena' },
        { label: 'How Athena works', href: `${athenaUrl}#how` },
        { label: 'Request access', href: `${athenaUrl}#access` },
      ],
    },
    {
      heading: 'Company',
      links: [
        { label: 'Hypertext Studio', href: 'https://hypertext.studio/' },
        { label: 'Contact', href: 'mailto:support@clearthedocket.com' },
        { label: 'Privacy', href: 'https://clearthedocket.com/privacy' },
        { label: 'Terms', href: 'https://clearthedocket.com/terms' },
      ],
    },
  ];
}
