'use client';

/**
 * Keyboard-navigable virtualized seven-column glyph grid for large symbol and emoji catalogs.
 */

import type {
  EntityDisplayColorKey,
  EntityDisplayGlyph,
  EntityDisplayOut,
} from '@docket/work/entity-display-contract';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type JSX,
  type KeyboardEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import { type EntityGlyphOption, sameGlyph } from '../entity-glyph-picker-model';
import { GlyphOptionButton, gridArrowMove } from './glyph-grids';
import { GRID_COLUMNS, GRID_MAX_HEIGHT, GRID_ROW_HEIGHT } from './types';

/** Props for {@link VirtualGlyphGrid}. */
export interface VirtualGlyphGridProps {
  /** Accessible `role="group"` label for the catalog grid. */
  readonly label: string;
  /** Full or filtered list of glyph options rendered in 7-column virtual rows. */
  readonly options: readonly EntityGlyphOption[];
  /** Currently selected entity glyph. */
  readonly selectedGlyph: EntityDisplayGlyph;
  /** Disables grid buttons while saving or loading. */
  readonly disabled: boolean;
  /** Entity subject type passed through to glyph previews. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null`. */
  readonly customColor: string | null;
  /** Callback invoked when the viewer selects an option. */
  readonly onSelect: (option: EntityGlyphOption) => void;
  /** Optional `data-testid` applied to the outer group container. */
  readonly testId?: string;
}

interface VirtualRowSlice {
  readonly key: string | number | bigint;
  readonly index: number;
  readonly start: number;
}

interface VirtualGlyphRowProps {
  readonly virtualRow: VirtualRowSlice;
  readonly options: readonly EntityGlyphOption[];
  readonly activeIndex: number;
  readonly selectedGlyph: EntityDisplayGlyph;
  readonly disabled: boolean;
  readonly subjectType: EntityDisplayOut['subjectType'];
  readonly colorKey: EntityDisplayColorKey;
  readonly customColor: string | null;
  readonly onFocus: (index: number) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  readonly onSelect: (option: EntityGlyphOption) => void;
}

interface UseVirtualGlyphGridParams {
  readonly options: readonly EntityGlyphOption[];
  readonly onSelect: (option: EntityGlyphOption) => void;
}

interface UseVirtualGlyphGridResult {
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly activeIndex: number;
  readonly setActiveIndex: (index: number) => void;
  readonly visibleRows: readonly VirtualRowSlice[];
  readonly totalSize: number;
  readonly viewportHeight: number;
  readonly handleKeyDown: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
  readonly resetFocusOnBlur: (container: HTMLDivElement, relatedTarget: EventTarget | null) => void;
}

function buildVisibleRows(
  measuredRows: readonly VirtualRowSlice[],
  rowCount: number,
  pendingFocusIndex: number | null,
): readonly VirtualRowSlice[] {
  // Seed initial rows before ResizeObserver measures so keyboard navigation and tests see options immediately.
  const baseRows =
    measuredRows.length > 0
      ? measuredRows
      : Array.from({ length: Math.min(rowCount, 6) }, (_, index) => ({
          key: index,
          index,
          start: index * GRID_ROW_HEIGHT,
        }));
  if (pendingFocusIndex === null) return baseRows;
  const keyboardFocusRow = Math.floor(pendingFocusIndex / GRID_COLUMNS);
  if (baseRows.some((row) => row.index === keyboardFocusRow)) return baseRows;
  return [
    ...baseRows,
    {
      key: `keyboard-${String(keyboardFocusRow)}`,
      index: keyboardFocusRow,
      start: keyboardFocusRow * GRID_ROW_HEIGHT,
    },
  ];
}

function usePendingOptionFocus(
  scrollRef: RefObject<HTMLDivElement | null>,
  pendingFocusIndex: number | null,
): void {
  useEffect(() => {
    if (pendingFocusIndex === null) return;
    const button = scrollRef.current?.querySelector<HTMLButtonElement>(
      `[data-option-index="${String(pendingFocusIndex)}"]`,
    );
    if (!button) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'nearest' });
  }, [pendingFocusIndex, scrollRef]);
}

function useVirtualGlyphGrid({
  options,
  onSelect,
}: UseVirtualGlyphGridParams): UseVirtualGlyphGridResult {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pendingFocusIndex, setPendingFocusIndex] = useState<number | null>(null);
  const rowCount = Math.ceil(options.length / GRID_COLUMNS);
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => GRID_ROW_HEIGHT,
    overscan: 4,
    initialRect: { width: 320, height: GRID_MAX_HEIGHT },
  });

  usePendingOptionFocus(scrollRef, pendingFocusIndex);

  useEffect(() => {
    setActiveIndex(0);
    setPendingFocusIndex(null);
  }, [options]);

  const focusIndex = useCallback(
    (index: number) => {
      const bounded = Math.max(0, Math.min(options.length - 1, index));
      setActiveIndex(bounded);
      const mounted = scrollRef.current?.querySelector<HTMLButtonElement>(
        `[data-option-index="${bounded}"]`,
      );
      if (mounted) {
        setPendingFocusIndex(null);
        mounted.focus();
        return;
      }
      // Defer DOM focus until the virtualizer renders the off-screen row.
      setPendingFocusIndex(bounded);
      virtualizer.scrollToIndex(Math.floor(bounded / GRID_COLUMNS));
    },
    [options.length, virtualizer],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        const option = options[index];
        if (option) onSelect(option);
        return;
      }
      const next = gridArrowMove(event.key, index, options.length);
      if (next === null) return;
      event.preventDefault();
      focusIndex(next);
    },
    [focusIndex, onSelect, options],
  );

  const resetFocusOnBlur = useCallback(
    (container: HTMLDivElement, relatedTarget: EventTarget | null) => {
      if (relatedTarget instanceof Node && container.contains(relatedTarget)) return;
      setActiveIndex(0);
      setPendingFocusIndex(null);
    },
    [],
  );

  return {
    scrollRef,
    activeIndex,
    setActiveIndex,
    visibleRows: buildVisibleRows(virtualizer.getVirtualItems(), rowCount, pendingFocusIndex),
    totalSize: virtualizer.getTotalSize(),
    viewportHeight: Math.min(
      GRID_MAX_HEIGHT,
      Math.max(GRID_ROW_HEIGHT, rowCount * GRID_ROW_HEIGHT),
    ),
    handleKeyDown,
    resetFocusOnBlur,
  };
}

function VirtualGlyphRow({
  virtualRow,
  options,
  activeIndex,
  selectedGlyph,
  disabled,
  subjectType,
  colorKey,
  customColor,
  onFocus,
  onKeyDown,
  onSelect,
}: VirtualGlyphRowProps): JSX.Element {
  const start = virtualRow.index * GRID_COLUMNS;
  return (
    <div
      className="absolute top-0 left-0 grid w-full grid-cols-7 gap-0.5"
      style={{ transform: `translateY(${virtualRow.start}px)` }}
    >
      {options.slice(start, start + GRID_COLUMNS).map((option, column) => {
        const optionIndex = start + column;
        return (
          <GlyphOptionButton
            key={option.id}
            option={option}
            optionIndex={optionIndex}
            tabIndex={optionIndex === activeIndex ? 0 : -1}
            selected={sameGlyph(selectedGlyph, option.glyph)}
            disabled={disabled}
            subjectType={subjectType}
            colorKey={colorKey}
            customColor={customColor}
            onFocus={onFocus}
            onKeyDown={onKeyDown}
            onSelect={onSelect}
          />
        );
      })}
    </div>
  );
}

/** Render a keyboard-navigable virtualized seven-column catalog. */
export function VirtualGlyphGrid({
  label,
  options,
  selectedGlyph,
  disabled,
  subjectType,
  colorKey,
  customColor,
  onSelect,
  testId,
}: VirtualGlyphGridProps): JSX.Element {
  const grid = useVirtualGlyphGrid({ options, onSelect });

  return (
    <div role="group" aria-label={label} data-testid={testId} data-glyph-grid="">
      <div
        ref={grid.scrollRef}
        className="overflow-y-auto overscroll-contain"
        style={{ height: grid.viewportHeight }}
        data-virtualized-glyph-grid=""
        onBlur={(event) => {
          grid.resetFocusOnBlur(event.currentTarget, event.relatedTarget);
        }}
      >
        <div className="relative w-full" style={{ height: grid.totalSize }}>
          {grid.visibleRows.map((virtualRow) => (
            <VirtualGlyphRow
              key={virtualRow.key}
              virtualRow={virtualRow}
              options={options}
              activeIndex={grid.activeIndex}
              selectedGlyph={selectedGlyph}
              disabled={disabled}
              subjectType={subjectType}
              colorKey={colorKey}
              customColor={customColor}
              onFocus={grid.setActiveIndex}
              onKeyDown={grid.handleKeyDown}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
