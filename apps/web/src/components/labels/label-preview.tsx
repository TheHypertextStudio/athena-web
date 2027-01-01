'use client';

import { LabelChipRow, StatusIcon } from '@docket/ui/components';
import { Card } from '@docket/ui/primitives';
import { type JSX, useId } from 'react';

/** Props for {@link LabelPreview}. */
export interface LabelPreviewProps {
  readonly name: string;
  readonly color: string;
}

/**
 * The label as it will look on a task, in a section of its own under the fields.
 *
 * @remarks
 * Built from the task list's own status icon and label chips, so what is shown here is what a task
 * carrying the label shows.
 */
export function LabelPreview({ name, color }: LabelPreviewProps): JSX.Element {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1.5 pt-2">
      <h3 id={headingId} className="text-on-surface text-label-large">
        Preview
      </h3>
      <Card variant="outlined" className="flex items-center gap-3 p-4">
        <StatusIcon type="started" />
        <span className="text-on-surface text-body-medium min-w-0 flex-1 truncate">
          Plan the launch
        </span>
        <LabelChipRow labels={[{ id: 'preview', name, color }]} />
      </Card>
    </section>
  );
}
