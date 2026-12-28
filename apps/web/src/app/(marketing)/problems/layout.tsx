import { Separator } from '@docket/ui/primitives';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { JSX, ReactNode } from 'react';

/** Shared metadata for the public problem reference routes. */
export const metadata: Metadata = {
  title: {
    default: 'Problem types — Docket',
    template: '%s — Docket',
  },
  description: 'Docket problem types and general recovery guidance.',
};

interface ProblemsLayoutProps {
  /** Page content rendered beneath the problem-reference header. */
  children: ReactNode;
}

/**
 * Public problem reference layout aligned with the product MD3 light/dark design tokens.
 */
export default function ProblemsLayout({ children }: ProblemsLayoutProps): JSX.Element {
  return (
    <div className="bg-surface text-on-surface min-h-dvh antialiased">
      <header className="bg-surface/90 sticky top-0 z-10 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-4xl items-center justify-between px-6">
          <Link href="/" className="text-title-large-emphasized text-on-surface">
            Docket
          </Link>
          <Link
            href="/problems"
            className="text-body-medium text-on-surface-variant hover:text-on-surface transition-colors"
          >
            Problem types
          </Link>
        </div>
        <Separator />
      </header>
      <main>{children}</main>
    </div>
  );
}
