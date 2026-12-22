'use client';

import type { JSX } from 'react';

import { EntityMetadataItem } from '@/components/views/entity-detail-layout';

import { WorkspacePicker } from './workspace-picker';

/** Props for {@link DestinationItem}. */
export interface DestinationItemProps {
  /** Lock the destination while the composer is submitting. */
  readonly disabled: boolean;
}

/** The workspace a global composer creates in, as an item of its context row. */
export function DestinationItem({ disabled }: DestinationItemProps): JSX.Element {
  return (
    <EntityMetadataItem priority={0} className="max-w-none">
      <WorkspacePicker disabled={disabled} />
    </EntityMetadataItem>
  );
}
