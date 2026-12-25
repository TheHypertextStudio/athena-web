import Link from 'next/link';
import type { JSX } from 'react';

import { isDocsSitePublished } from '@/lib/docs-site';

import { FooterEntryLink } from './marketing-cta';

interface FooterColumn {
  title: string;
  links: readonly { href: string; label: string }[];
  /**
   * Whether this column ends with the auth-dependent entry link ({@link FooterEntryLink}).
   *
   * @remarks
   * An explicit flag rather than matching on `title`, so renaming the column heading cannot silently
   * drop the link.
   */
  entryLink?: boolean;
}

/** The shared link treatment, passed to {@link FooterEntryLink} so styling stays owned here. */
const LINK_CLASS =
  'text-on-surface-variant hover:text-on-surface text-body-medium transition-colors';

/**
 * The footer columns. `/docs` only appears where the Mintlify rewrites do —
 * see {@link isDocsSitePublished}.
 */
const COLUMNS: readonly FooterColumn[] = [
  {
    title: 'Product',
    links: [
      { href: '/pricing', label: 'Pricing' },
      ...(isDocsSitePublished() ? [{ href: '/docs', label: 'Docs' }] : []),
    ],
    entryLink: true,
  },
  {
    title: 'Company',
    links: [
      { href: '/about', label: 'About' },
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
    ],
  },
];

/**
 * Site footer for marketing pages — colophon register: serif wordmark, the canonical
 * tagline, mono-capped link columns, and a typesetting signature line. Sits on the
 * deeper paper tone under a hairline rule.
 */
export function SiteFooter(): JSX.Element {
  return (
    <footer className="border-outline-variant bg-paper-deep border-t">
      <div className="mx-auto grid w-full max-w-6xl grid-cols-2 gap-x-6 gap-y-6 px-6 py-8 sm:gap-8 sm:py-10 lg:grid-cols-4 lg:gap-10 lg:py-14">
        <div className="col-span-2 flex flex-col gap-3">
          <span className="font-display text-ink wonk text-headline-small-emphasized">Docket</span>
        </div>
        {COLUMNS.map((column) => (
          <div key={column.title} className="flex flex-col gap-2">
            <p className="text-ink-muted text-body-medium-emphasized">{column.title}</p>
            <ul className="flex flex-col gap-1 sm:gap-1.5">
              {column.links.map((link) => (
                <li key={link.label}>
                  <Link href={link.href} className={LINK_CLASS}>
                    {link.label}
                  </Link>
                </li>
              ))}
              {column.entryLink ? (
                <li>
                  <FooterEntryLink className={LINK_CLASS} />
                </li>
              ) : null}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-outline-variant border-t">
        <div className="text-ink-muted text-body-medium mx-auto w-full max-w-6xl px-6 py-4 sm:py-5">
          <p>
            Made by{' '}
            <a className="text-ink underline" href="https://hypertext.studio/">
              Hypertext Studio
            </a>
            .
          </p>
        </div>
      </div>
    </footer>
  );
}
