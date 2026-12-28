import { Button, Separator } from '@docket/ui/primitives';
import { PROBLEM_CODES, problemDefinition } from '../../../../lib/contracts/errors';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { JSX } from 'react';

import { PUBLIC_PROBLEM_RECOVERY } from '@/lib/problem-recovery';

interface ProblemPageParams {
  code: string;
}

interface ProblemPageProps {
  /** The stable, public problem code supplied by the route. */
  params: Promise<ProblemPageParams>;
}

/** Pre-render every closed problem type so stable API links remain available without a database. */
export function generateStaticParams(): { code: string }[] {
  return PROBLEM_CODES.map((code) => ({ code }));
}

/** Build occurrence-safe metadata for one public problem page. */
export async function generateMetadata({ params }: ProblemPageProps): Promise<Metadata> {
  const { code } = await params;
  const problem = problemDefinition(code);
  return problem
    ? { title: problem.title, description: problem.summary }
    : { title: 'Problem type' };
}

/** Public, generic recovery guidance for one stable Docket problem type. */
export default async function ProblemPage({ params }: ProblemPageProps): Promise<JSX.Element> {
  const { code } = await params;
  const problem = problemDefinition(code);
  if (!problem) notFound();

  const action = PUBLIC_PROBLEM_RECOVERY[problem.recovery];

  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-6 pt-16 pb-24">
      <header>
        <Link
          href="/problems"
          className="text-on-surface-variant hover:text-on-surface text-body-medium underline underline-offset-4 transition-colors"
        >
          Problem types
        </Link>
        <p className="text-on-surface-variant text-body-medium mt-8 font-mono">
          HTTP {problem.status} · {code}
        </p>
        <h1 className="text-display-small text-on-surface mt-3">{problem.title}</h1>
        <p className="text-on-surface-variant text-title-large mt-4 max-w-2xl">{problem.summary}</p>
      </header>

      <section className="flex flex-col gap-4">
        <Separator />
        <h2 className="text-headline-small text-on-surface pt-3">Next action</h2>
        <p className="text-on-surface-variant text-body-large">{action.instruction}</p>
        <div className="pt-2">
          <Button asChild>
            <Link href={action.href}>{action.label}</Link>
          </Button>
        </div>
      </section>
    </article>
  );
}
