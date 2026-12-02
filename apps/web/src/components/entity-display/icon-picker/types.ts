import type {
  EntityDisplayColorKey,
  EntityDisplayGlyph,
  EntityDisplayOut,
} from '@docket/work/entity-display-contract';

/** Number of columns in every symbol and emoji selection grid. */
export const GRID_COLUMNS = 7;

/** Row height in pixels for the virtualized glyph grid. */
export const GRID_ROW_HEIGHT = 42;

/** Maximum viewport height in pixels (six rows) for the virtualized glyph grid. */
export const GRID_MAX_HEIGHT = GRID_ROW_HEIGHT * 6;

/** Maximum number of recently used glyphs persisted per workspace. */
export const RECENT_LIMIT = 24;

/** Mapping from emoji skin-tone preference keys to Unicode modifier hex codes. */
export const SKIN_TONE_HEXCODES: Readonly<Record<string, string>> = {
  light: '1F3FB',
  'medium-light': '1F3FC',
  medium: '1F3FD',
  'medium-dark': '1F3FE',
  dark: '1F3FF',
};

/** Catalog tab identifier inside the entity icon picker popover. */
export type IconPickerTab = 'symbol' | 'emoji';

/** Props for the anchored entity icon and color picker. */
export interface EntityIconPickerProps {
  /** Current persisted display settings for the entity. */
  display: EntityDisplayOut;
  /** Workspace used to isolate recent choices and skin-tone preference. */
  workspaceId: string;
  /** The entity's name, used for accessible copy and deterministic suggestions. */
  entityName: string;
  /** Whether the viewer can open the picker and change the glyph or color. */
  editable: boolean;
  /** True while a display mutation is in flight. */
  pending: boolean;
  /** True while the host is reading the persisted display after this editor opens. */
  loading?: boolean;
  /** Visual glyph diameter; detail mastheads use 48dp while list surfaces keep 32dp. */
  size?: number;
  /** Persist a newly chosen glyph, preset color key, or custom hex color. */
  onChange: (
    glyph: EntityDisplayGlyph,
    colorKey: EntityDisplayColorKey,
    customColor: string | null,
  ) => void;
  /** Observe popover visibility so hosts can defer loading a custom display until editing starts. */
  onOpenChange?: (open: boolean) => void;
  /** Open the panel on its first mounted frame after the lightweight trigger requests this chunk. */
  initiallyOpen?: boolean;
  /** Hide color editing when the host stores only a symbol or emoji. */
  showColorControls?: boolean;
}

/**
 * Capitalize the first character of a catalog group or skin-tone label.
 *
 * @param value - Raw label string from the emoji catalog.
 * @returns Label with its leading character uppercased.
 */
export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
