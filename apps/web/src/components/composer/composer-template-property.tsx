'use client';
import type { JSX, ReactNode } from 'react';

import { EntityMetadataItem } from '@/components/views/entity-detail-layout';

/** Props for {@link ComposerTemplateProperty}. */
export interface ComposerTemplatePropertyProps {
  readonly selection: ReactNode;
  /** The included-work review, when the chosen template creates more than the record itself. */
  readonly review: ReactNode;
}

/**
 * The composer's template choice, as the first item of its property strip.
 *
 * @remarks
 * A template is a property of the thing being made, so it sits with the others and the name leads
 * the dialog. Priority zero keeps it inline: it is the only way to choose a template.
 */
export function ComposerTemplateProperty({
  selection,
  review,
}: ComposerTemplatePropertyProps): JSX.Element {
  return (
    <EntityMetadataItem priority={0} className="flex max-w-none items-center gap-1">
      {selection}
      {review}
    </EntityMetadataItem>
  );
}
