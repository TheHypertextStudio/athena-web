/** The short line that says what a piece of media is and how big. */
import { Fragment, type JSX } from 'react';

/** Props for {@link MediaFacts}. */
export interface MediaFactsProps {
  /** Each fact on its own, such as `['Video', '1:05']`. */
  readonly facts: readonly string[];
}

/** The facts side by side with space between them, and no character that joins them. */
export function MediaFacts({ facts }: MediaFactsProps): JSX.Element {
  return (
    <span className="flex flex-wrap gap-x-3">
      {facts.map((fact) => (
        // The space is for whoever copies the line or hears it; the layout draws the gap.
        <Fragment key={fact}>
          <span>{fact}</span>{' '}
        </Fragment>
      ))}
    </span>
  );
}
