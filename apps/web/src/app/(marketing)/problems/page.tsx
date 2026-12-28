import { Separator } from '@docket/ui/primitives';
import { PROBLEM_CATALOG, PROBLEM_CODES } from '../../../lib/contracts/errors';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { JSX } from 'react';

/** Metadata for the public, occurrence-safe problem catalog. */
export const metadata: Metadata = {
  title: 'Problem types',
  description: 'Docket problem types and general recovery guidance.',
};

/** Public registry of the stable problem codes Docket surfaces can link to. */
export default function ProblemsPage(): JSX.Element {
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 pt-16 pb-24">
      <header>
        <p className="text-on-surface-variant text-label-large">Support</p>
        <h1 className="text-display-small text-on-surface mt-3">Problem types</h1>
        <p className="text-on-surface-variant text-body-large mt-4 max-w-2xl">
          Docket links errors here by stable code. These pages describe general recovery only; they
          do not contain information about a specific account, request, or item.
        </p>
      </header>

      <div>
        <Separator />
        <ul className="flex flex-col">
          {PROBLEM_CODES.map((code) => {
            const problem = PROBLEM_CATALOG[code];
            return (
              <li key={code}>
                <Link href={`/problems/${code}`} className="group block py-5">
                  <p className="text-on-surface text-title-medium-emphasized group-hover:text-primary transition-colors group-hover:underline">
                    {problem.title}
                  </p>
                  <p className="text-on-surface-variant text-body-large mt-1">{problem.summary}</p>
                  <p className="text-on-surface-variant text-body-medium mt-2 font-mono">{code}</p>
                </Link>
                <Separator />
              </li>
            );
          })}
        </ul>
      </div>
    </article>
  );
}
