'use client';

/** The most recent narrative update, placed beside the entity's operating brief. */
import type { UpdateOut } from '@docket/work/update-contract';
import { ActorAvatar } from '@docket/ui/components';
import type { JSX } from 'react';

import { MediaOriginProvider } from '@/components/media/media-origin';
import { StaticMarkdown } from '@/components/editor/static-markdown';
import { HEALTH_FILL_CLASS, HEALTH_LABEL } from '@/components/entity-display/health';
import { relativeTime } from '@docket/ui';
import { contentAuthor } from './content-author';

/** Resolved display identity for an update author. */
export interface ResolvedUpdateActor {
  readonly name: string;
  readonly kind: 'human' | 'agent' | 'team';
}

/** Props for {@link LatestUpdateSummary}. */
export interface LatestUpdateSummaryProps {
  /** The newest-first updates loaded for the entity. */
  readonly updates: readonly UpdateOut[];
  /** Whether the update query is still pending. */
  readonly loading: boolean;
  /** The author formatter supplied by the owning detail screen. */
  readonly resolveActor: (actorId: string | null | undefined) => ResolvedUpdateActor;
}

/** Render the one update that belongs with an operating brief, not the full history. */
export function LatestUpdateSummary({
  updates,
  loading,
  resolveActor,
}: LatestUpdateSummaryProps): JSX.Element {
  const update = updates[0] ?? null;

  return (
    <section aria-label="Latest update" className="flex flex-col gap-3">
      <h2 className="text-on-surface text-title-small">Latest update</h2>
      {/* placeholder: the most recent update written about this record. */}
      {loading ? (
        <div className="bg-surface-container-low h-20 animate-pulse rounded-xl" />
      ) : update === null ? (
        <p className="text-on-surface-variant text-body-medium">
          No updates yet. Use the Updates tab to keep this work current.
        </p>
      ) : (
        <UpdateCard update={update} author={contentAuthor(update, resolveActor)} />
      )}
    </section>
  );
}

interface UpdateCardProps {
  readonly update: UpdateOut;
  readonly author: ResolvedUpdateActor;
}

/** Who wrote the update, when, the health given, and the text. */
function UpdateCard({ update, author }: UpdateCardProps): JSX.Element {
  return (
    <div className="bg-surface-container-low flex gap-3 rounded-xl p-4">
      <ActorAvatar kind={author.kind} name={author.name} size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-on-surface text-body-medium">{author.name}</span>
          <span className="text-on-surface-variant text-label-large">
            {relativeTime(update.createdAt)}
          </span>
          {update.health ? (
            <span className="text-on-surface-variant text-label-large inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`size-1.5 rounded-full ${HEALTH_FILL_CLASS[update.health]}`}
              />
              {HEALTH_LABEL[update.health]}
            </span>
          ) : null}
        </div>
        <MediaOriginProvider value={`In an update by ${author.name}`}>
          <StaticMarkdown value={update.body} className="max-w-none" />
        </MediaOriginProvider>
      </div>
    </div>
  );
}
