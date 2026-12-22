/**
 * `today/decision-detail` — what a Needs attention row asks a person to decide, with any context
 * that came back.
 *
 * @remarks
 * A review row already says what the agent did in its caption, so only decisions and questions add
 * their own words here.
 */
import { Stack } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';

import { type DecidableItem, decidableRef } from './needs-you-items';

/** Props for {@link DecisionDetail}. */
export interface DecisionDetailProps {
  readonly items: readonly DecidableItem[];
}

/** Props for {@link ItemPart}. */
interface ItemPartProps {
  readonly item: DecidableItem;
}

/** Whether an item has anything to show beyond its row's title and caption. */
function hasDetail(item: DecidableItem): boolean {
  return item.kind !== 'review' || item.context !== null || item.contextUnavailable;
}

/** The actions an approval allows and why, or the question and what its answer allows. */
function Ask({ item }: ItemPartProps): JSX.Element | null {
  if (item.kind === 'review') return null;
  const lines =
    item.kind === 'question'
      ? [item.question.question]
      : item.items.map((action) => action.summary);
  const reason = item.kind === 'question' ? item.question.actionSummary : item.rationale;
  return (
    <div className="break-words whitespace-pre-wrap">
      {lines.map((line, index) => (
        <p key={`${String(index)}:${line}`} className="text-on-surface text-body-medium">
          {line}
        </p>
      ))}
      {reason ? <p className="text-on-surface-variant text-body-medium">{reason}</p> : null}
    </div>
  );
}

/** The answer in full under the name of whoever gave it, or a line saying none arrived. */
function Context({ item }: ItemPartProps): JSX.Element | null {
  if (item.context !== null) {
    return (
      <div>
        <p className="text-on-surface text-label-large">Context from {item.context.from.name}</p>
        <StaticMarkdown value={item.context.summary} />
      </div>
    );
  }
  return item.contextUnavailable ? (
    <p className="text-on-surface text-body-medium">
      Nobody answered your request for context. Ask someone else, or decide now.
    </p>
  ) : null;
}

/** Everything a person needs to decide the row, in full, or nothing when the row says it all. */
export function DecisionDetail({ items }: DecisionDetailProps): JSX.Element | null {
  const shown = items.filter(hasDetail);
  if (shown.length === 0) return null;
  return (
    <Stack gap={2}>
      {shown.map((item) => (
        <Stack key={JSON.stringify(decidableRef(item))} gap={2}>
          <Ask item={item} />
          <Context item={item} />
        </Stack>
      ))}
    </Stack>
  );
}
