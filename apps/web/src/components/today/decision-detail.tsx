/**
 * `today/decision-detail` — what a Needs attention row asks a person to decide, with any context
 * that came back and the files and links on its Task.
 *
 * @remarks
 * A review row already shows the agent's whole summary, and a stopped agent's question is its
 * row's title, so only decisions and questions add their own words here.
 */
import { DEFAULT_DEFERRAL_THRESHOLDS } from '@docket/planning/deferral';
import { Stack } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { ATTACHMENT_ICON } from '@/components/entity-detail/resource-presentation';
import { ResourceLink } from '@/components/library/resource-link';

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
  return (
    item.kind === 'decision' ||
    item.kind === 'question' ||
    item.context !== null ||
    item.contextUnavailable ||
    item.resources.length > 0 ||
    (item.deferCount ?? 0) >= DEFAULT_DEFERRAL_THRESHOLDS.itemDeferralThreshold - 1
  );
}

/** The actions an approval allows and why, or the question and what its answer allows. */
function Ask({ item }: ItemPartProps): JSX.Element | null {
  if (item.kind === 'review' || item.kind === 'blocked') return null;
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

/** The files and links on the Task. Two items about one Task share them, so they show once. */
function Resources({ items }: DecisionDetailProps): JSX.Element | null {
  const resources = items[0]?.resources ?? [];
  if (resources.length === 0) return null;
  return (
    <ul aria-label="Resources" className="flex flex-wrap gap-x-4 gap-y-1">
      {resources.map((resource) => {
        const Icon = ATTACHMENT_ICON[resource.kind];
        return (
          <li key={resource.id} className="min-w-0">
            <ResourceLink
              item={{ orgId: resource.organizationId, kind: 'attachment', id: resource.id }}
              className="text-on-surface text-body-medium flex min-h-10 items-center gap-2 hover:underline"
            >
              <Icon aria-hidden className="text-on-surface-variant size-4 shrink-0" />
              <span className="min-w-0 break-words">{resource.title}</span>
            </ResourceLink>
          </li>
        );
      })}
    </ul>
  );
}

/** Quiet notice once an item is one deferral away from (or past) the pushback threshold. */
function RepeatDeferNotice({ items }: DecisionDetailProps): JSX.Element | null {
  const highest = Math.max(0, ...items.map((item) => item.deferCount ?? 0));
  if (highest < DEFAULT_DEFERRAL_THRESHOLDS.itemDeferralThreshold - 1) return null;
  return (
    <p className="text-on-surface-variant text-body-medium">
      Deferred {highest} {highest === 1 ? 'time' : 'times'}. Deferring again will ask why.
    </p>
  );
}

/** Everything a person needs to decide the row, in full, or nothing when the row says it all. */
export function DecisionDetail({ items }: DecisionDetailProps): JSX.Element | null {
  const shown = items.filter(hasDetail);
  if (shown.length === 0) return null;
  return (
    <Stack gap={2}>
      <RepeatDeferNotice items={shown} />
      {shown.map((item) => (
        <Stack key={JSON.stringify(decidableRef(item))} gap={2}>
          <Ask item={item} />
          <Context item={item} />
        </Stack>
      ))}
      <Resources items={shown} />
    </Stack>
  );
}
