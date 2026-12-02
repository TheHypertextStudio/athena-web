'use client';

/**
 * Glyph option button and static seven-column selection grids for suggestions and recents.
 */

import type {
  EntityDisplayColorKey,
  EntityDisplayGlyph,
  EntityDisplayOut,
} from '@docket/work/entity-display-contract';
import { cn } from '@docket/ui/lib/utils';
import { focusRing, Tooltip, TooltipContent, TooltipTrigger } from '@docket/ui/primitives';
import { type JSX, type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { type EntityGlyphOption, sameGlyph } from '../entity-glyph-picker-model';
import { EntityIconGlyph } from '../entity-icon-glyph';
import { GRID_COLUMNS } from './types';

/** Props for {@link GlyphOptionButton}. */
export interface GlyphOptionButtonProps {
  /** Normalized symbol or emoji choice rendered inside the cell. */
  readonly option: EntityGlyphOption;
  /** True when this option matches the entity's active glyph. */
  readonly selected: boolean;
  /** Disables interaction while a persistence request or display read is pending. */
  readonly disabled: boolean;
  /** Entity subject type passed through to {@link EntityIconGlyph}. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key for symbol rendering. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null` when using a palette preset. */
  readonly customColor: string | null;
  /** Flat index inside a virtualized or static grid for roving-tabindex focus lookup. */
  readonly optionIndex?: number;
  /** Roving tabindex (`0` for the active cell, `-1` for all others). */
  readonly tabIndex: 0 | -1;
  /** Updates the roving active index when the button receives focus. */
  readonly onFocus: (index: number) => void;
  /** Optional grid arrow/activation key handler. */
  readonly onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  /** Persists the selected glyph option when clicked or activated. */
  readonly onSelect: (option: EntityGlyphOption) => void;
}

/** Props for {@link StaticGlyphGrid}. */
export interface StaticGlyphGridProps {
  /** Accessible group heading rendered above the grid. */
  readonly label: string;
  /** Short list of suggested or recent glyph options. */
  readonly options: readonly EntityGlyphOption[];
  /** Currently selected entity glyph. */
  readonly selectedGlyph: EntityDisplayGlyph;
  /** Disables grid buttons while saving or loading. */
  readonly disabled: boolean;
  /** Entity subject type passed through to {@link EntityIconGlyph}. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null`. */
  readonly customColor: string | null;
  /** Callback invoked when the viewer selects an option. */
  readonly onSelect: (option: EntityGlyphOption) => void;
}

/**
 * Resolve the target cell index for arrow, Home, End, and Page keys inside a 7-column grid.
 *
 * @param key - KeyboardEvent `key` value.
 * @param index - Currently focused option index.
 * @param optionCount - Total number of options in the grid.
 * @returns Unclamped next cell index, or `null` when the key is not a grid navigation key.
 */
export function gridArrowMove(key: string, index: number, optionCount: number): number | null {
  const moves: Readonly<Record<string, number>> = {
    ArrowLeft: index - 1,
    ArrowRight: index + 1,
    ArrowUp: index - GRID_COLUMNS,
    ArrowDown: index + GRID_COLUMNS,
    Home: 0,
    End: optionCount - 1,
    PageUp: index - GRID_COLUMNS * 6,
    PageDown: index + GRID_COLUMNS * 6,
  };
  return moves[key] ?? null;
}

/** Render one choice in a symbol or emoji grid. */
export function GlyphOptionButton({
  option,
  selected,
  disabled,
  subjectType,
  colorKey,
  customColor,
  optionIndex,
  tabIndex,
  onFocus,
  onKeyDown,
  onSelect,
}: GlyphOptionButtonProps): JSX.Element {
  const index = optionIndex ?? 0;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-testid="entity-glyph-option"
          {...(optionIndex === undefined ? {} : { 'data-option-index': optionIndex })}
          aria-label={option.label}
          aria-pressed={selected}
          disabled={disabled}
          tabIndex={tabIndex}
          className={cn(
            'hover:bg-surface-container-highest flex size-10 shrink-0 items-center justify-center rounded-md',
            focusRing,
            selected && 'bg-surface-container-highest ring-on-surface ring-2 ring-inset',
          )}
          onFocus={() => {
            onFocus(index);
          }}
          onKeyDown={
            !onKeyDown
              ? undefined
              : (event) => {
                  onKeyDown(event, index);
                }
          }
          onClick={() => {
            onSelect(option);
          }}
        >
          <EntityIconGlyph
            subjectType={subjectType}
            glyph={option.glyph}
            colorKey={colorKey}
            customColor={customColor}
            size={32}
          />
        </button>
      </TooltipTrigger>
      <TooltipContent>{option.label}</TooltipContent>
    </Tooltip>
  );
}

/** Render a short non-virtualized group for suggestions or recents. */
export function StaticGlyphGrid({
  label,
  options,
  selectedGlyph,
  disabled,
  subjectType,
  colorKey,
  customColor,
  onSelect,
}: StaticGlyphGridProps): JSX.Element | null {
  const gridRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => {
    setActiveIndex((current) => Math.max(0, Math.min(options.length - 1, current)));
  }, [options.length]);
  if (options.length === 0) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    const next = gridArrowMove(event.key, index, options.length);
    if (next === null) return;
    event.preventDefault();
    const bounded = Math.max(0, Math.min(options.length - 1, next));
    setActiveIndex(bounded);
    const buttons = gridRef.current?.querySelectorAll<HTMLButtonElement>(
      '[data-testid="entity-glyph-option"]',
    );
    buttons?.[bounded]?.focus();
  };

  return (
    <div role="group" aria-label={label} data-glyph-grid="">
      <p className="text-label-medium text-on-surface-variant mb-1">{label}</p>
      <div ref={gridRef} className="grid grid-cols-7 gap-0.5">
        {options.map((option, index) => (
          <GlyphOptionButton
            key={option.id}
            option={option}
            optionIndex={index}
            tabIndex={index === activeIndex ? 0 : -1}
            selected={sameGlyph(selectedGlyph, option.glyph)}
            disabled={disabled}
            subjectType={subjectType}
            colorKey={colorKey}
            customColor={customColor}
            onFocus={setActiveIndex}
            onKeyDown={handleKeyDown}
            onSelect={onSelect}
          />
        ))}
      </div>
    </div>
  );
}
