/**
 * `timeline/timeline-track-name` — a row's name in the timeline's label column, with the detail
 * that can stand beside it.
 */
import type { JSX } from 'react';

/** Props for {@link TimelineTrackName}. */
export interface TimelineTrackNameProps {
  /** The row's name. */
  readonly name: string;
  /** A second fact, such as the project's program. Drops out when the name needs the room. */
  readonly detail: string | null;
  /** Open the row. */
  readonly onActivate: () => void;
}

/**
 * The row's name, then its detail when both fit whole on one line.
 *
 * @remarks
 * Row height must not depend on the row, so the detail never takes a second line. From `@2xl` it
 * wraps under the name when it doesn't fit, and this one-line box clips it. Below `@2xl` it is not
 * drawn: the bars drop their labels there, so this column is the only place a row is named, and
 * the name wraps to two lines rather than being cut short.
 */
export function TimelineTrackName({
  name,
  detail,
  onActivate,
}: TimelineTrackNameProps): JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-x-2 gap-y-3 @2xl:h-5 @2xl:flex-wrap @2xl:content-start @2xl:overflow-clip @2xl:[overflow-clip-margin:4px]">
      <button
        type="button"
        role="gridcell"
        onClick={onActivate}
        className="text-on-surface text-label-large line-clamp-2 max-w-full min-w-0 text-left break-words hover:underline @2xl:line-clamp-1"
      >
        {name}
      </button>
      {detail ? (
        <span className="text-on-surface-variant text-body-medium hidden shrink-0 @2xl:inline">
          {detail}
        </span>
      ) : null}
    </span>
  );
}
