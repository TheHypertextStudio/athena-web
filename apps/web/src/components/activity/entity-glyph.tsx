/**
 * `activity` — the canonical entity glyph and type label.
 *
 * @remarks
 * Keyed on {@link CanonicalEntityKind} rather than on a provider, which is the point of the
 * canonical taxonomy: a Linear issue and a Docket task are both `work_item`, so they carry the
 * same glyph and the row does not have to know where the work lives.
 *
 * Extracted from the stream's episode header so the highlights row and the timeline cannot drift
 * into two different pictures of the same kind of thing.
 */
import type { CanonicalEntityKind } from '@docket/connections/event-contract';
import {
  Activity,
  Building,
  CalendarToday,
  FileText,
  FolderKanban,
  ListChecks,
  MessageSquare,
  Target,
} from '@docket/ui/icons';
import type { JSX } from 'react';

/** Props for {@link EntityKindGlyph}. */
export interface EntityKindGlyphProps {
  /** The canonical entity kind, or `null` for an event with no resolved subject. */
  readonly kind: CanonicalEntityKind | null;
  readonly className?: string;
}

/**
 * The quiet subject glyph for a canonical entity kind.
 *
 * @remarks
 * Decorative: the subject title beside it names the thing, so the glyph is hidden from assistive
 * technology. Each case renders its icon directly so a row never holds a component chosen during
 * its own render.
 *
 * @param props - The entity kind and the icon's class.
 * @returns the icon.
 */
export function EntityKindGlyph({ kind, className }: EntityKindGlyphProps): JSX.Element {
  switch (kind) {
    case 'work_item':
      return <ListChecks className={className} aria-hidden="true" />;
    case 'project':
    case 'program':
      return <FolderKanban className={className} aria-hidden="true" />;
    case 'initiative':
    case 'cycle':
      return <Target className={className} aria-hidden="true" />;
    case 'calendar_event':
      return <CalendarToday className={className} aria-hidden="true" />;
    case 'message':
    case 'thread':
      return <MessageSquare className={className} aria-hidden="true" />;
    case 'document':
      return <FileText className={className} aria-hidden="true" />;
    case 'organization':
      return <Building className={className} aria-hidden="true" />;
    default:
      return <Activity className={className} aria-hidden="true" />;
  }
}

/**
 * The human type label shown beneath a subject title.
 *
 * @remarks
 * Rendered through a `capitalize` class rather than pre-capitalized here, so the label stays one
 * derivation of the enum instead of a second hand-written map that can fall behind it.
 *
 * @param kind - The canonical entity kind, or `null`.
 * @returns the display label.
 */
export function entityTypeLabel(kind: CanonicalEntityKind | null): string {
  return kind ? kind.replaceAll('_', ' ') : 'Event';
}
