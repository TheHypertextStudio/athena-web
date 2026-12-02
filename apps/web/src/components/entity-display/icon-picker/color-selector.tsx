'use client';

/**
 * Color selector footer, popover shell, and preset/custom color radio controls.
 */

import type { EntityDisplayColorKey } from '@docket/work/entity-display-contract';
import { Check, ChevronDown } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import {
  focusRing,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@docket/ui/primitives';
import { type JSX, type ReactNode, type RefObject, useRef } from 'react';

import { ENTITY_DISPLAY_COLORS as COLOR_OPTIONS } from '../entity-icon-glyph';
import { focusRadio, nextRadioIndex } from '../glyph-picker-radio';

/** Props for {@link ColorSelectorShell}. */
export interface ColorSelectorShellProps {
  /** Controls whether the color footer is rendered. */
  readonly visible: boolean;
  /** Currently persisted palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Currently persisted custom hex color, or `null` for preset colors. */
  readonly customColor: string | null;
  /** Live custom color hex value shown on the custom swatch button. */
  readonly customColorPreview: string;
  /** True while mutations or initial reads disable editing. */
  readonly disabled: boolean;
  /** Radiogroup body rendered inside the color popover. */
  readonly children: ReactNode;
}

/** Props for {@link ColorRadioOptions}. */
export interface ColorRadioOptionsProps {
  /** Reference to the enclosing `role="radiogroup"` container for arrow-key focus movement. */
  readonly groupRef: RefObject<HTMLDivElement | null>;
  /** Currently persisted palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Currently persisted custom hex color, or `null` for preset colors. */
  readonly customColor: string | null;
  /** Live custom color hex value shown on the custom swatch button. */
  readonly customColorPreview: string;
  /** True while mutations or initial reads disable editing. */
  readonly disabled: boolean;
  /** Selects a palette preset color key. */
  readonly onPresetSelect: (colorKey: EntityDisplayColorKey) => void;
  /** Activates the current custom color value. */
  readonly onCustomSelect: () => void;
  /** Updates the live custom color preview as the native color input changes. */
  readonly onCustomInput: (value: string) => void;
  /** Commits the dirty custom color when the native input blurs. */
  readonly onCustomCommit: () => void;
}

interface PresetColorRadioProps {
  readonly label: string;
  readonly swatchClass: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onArrowKey: (key: string) => boolean;
  readonly onSelect: () => void;
}

interface CustomColorRadioProps {
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly customColorPreview: string;
  readonly onArrowKey: (key: string) => boolean;
  readonly onOpenPicker: () => void;
}

function SelectedRadioIndicator(): JSX.Element {
  return (
    <span
      data-testid="selected-radio-indicator"
      aria-hidden
      className="bg-surface text-on-surface absolute right-0.5 bottom-0.5 flex size-3 items-center justify-center rounded-full"
    >
      <Check className="size-2.5" />
    </span>
  );
}

function PresetColorRadio({
  label,
  swatchClass,
  selected,
  disabled,
  onArrowKey,
  onSelect,
}: PresetColorRadioProps): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="radio"
          aria-label={label}
          aria-checked={selected}
          tabIndex={selected ? 0 : -1}
          disabled={disabled}
          className={cn(
            'hover:bg-surface-container-highest relative flex size-10 shrink-0 items-center justify-center rounded-md',
            focusRing,
            selected && 'bg-surface-container-highest ring-on-surface ring-2 ring-inset',
          )}
          onKeyDown={(event) => {
            if (onArrowKey(event.key)) event.preventDefault();
          }}
          onClick={onSelect}
        >
          <span aria-hidden className={cn('size-5 rounded-full', swatchClass)} />
          {selected ? <SelectedRadioIndicator /> : null}
        </button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function CustomColorRadio({
  selected,
  disabled,
  customColorPreview,
  onArrowKey,
  onOpenPicker,
}: CustomColorRadioProps): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="radio"
          aria-label="Custom color"
          aria-checked={selected}
          tabIndex={selected ? 0 : -1}
          disabled={disabled}
          className={cn(
            'hover:bg-surface-container-highest relative flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md',
            focusRing,
            selected && 'bg-surface-container-highest ring-on-surface ring-2 ring-inset',
          )}
          onKeyDown={(event) => {
            if (onArrowKey(event.key)) {
              event.preventDefault();
              return;
            }
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpenPicker();
          }}
          onClick={onOpenPicker}
        >
          <span
            aria-hidden
            className="ring-outline size-5 rounded-full ring-1"
            style={{ backgroundColor: customColorPreview }}
          />
          {selected ? <SelectedRadioIndicator /> : null}
        </button>
      </TooltipTrigger>
      <TooltipContent>Custom color</TooltipContent>
    </Tooltip>
  );
}

function resolveSelectedColorIndex(
  colorKey: EntityDisplayColorKey,
  customColor: string | null,
): number {
  if (customColor !== null) return COLOR_OPTIONS.length;
  return Math.max(
    0,
    COLOR_OPTIONS.findIndex((option) => option.key === colorKey),
  );
}

/** Render the footer bar and anchored popover shell for entity color selection. */
export function ColorSelectorShell({
  visible,
  colorKey,
  customColor,
  customColorPreview,
  disabled,
  children,
}: ColorSelectorShellProps): JSX.Element | null {
  if (!visible) return null;
  const selectedIndex = resolveSelectedColorIndex(colorKey, customColor);
  const selectedColor = COLOR_OPTIONS[selectedIndex];
  const selectedLabel = customColor === null ? (selectedColor?.label ?? 'Color') : 'Custom';

  return (
    <Popover>
      <div
        data-testid="entity-glyph-color-footer"
        className="bg-surface-container-low flex h-12 shrink-0 items-center justify-between px-3"
      >
        <span className="text-label-medium text-on-surface-variant">Color</span>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Choose color, ${selectedLabel}`}
            disabled={disabled}
            className={cn(
              'hover:bg-surface-container-highest text-label-large flex h-10 min-w-28 items-center gap-2 rounded-md px-2',
              focusRing,
            )}
          >
            <span
              aria-hidden
              className={cn(
                'ring-outline size-5 rounded-full ring-1',
                customColor === null && selectedColor?.swatchClass,
              )}
              style={customColor === null ? undefined : { backgroundColor: customColorPreview }}
            />
            <span className="min-w-0 flex-1 text-left">{selectedLabel}</span>
            <ChevronDown aria-hidden className="text-on-surface-variant size-4" />
          </button>
        </PopoverTrigger>
      </div>
      <PopoverContent
        presentation="panel"
        width="sm"
        align="end"
        side="top"
        sideOffset={6}
        aria-label="Entity color picker"
      >
        <PopoverBody inset="compact" scroll="visible">
          <p className="text-label-medium text-on-surface-variant mb-1">Color</p>
          {children}
        </PopoverBody>
      </PopoverContent>
    </Popover>
  );
}

/** Render the preset color swatches, custom color radio, and hidden native color input. */
export function ColorRadioOptions({
  groupRef,
  colorKey,
  customColor,
  customColorPreview,
  disabled,
  onPresetSelect,
  onCustomSelect,
  onCustomInput,
  onCustomCommit,
}: ColorRadioOptionsProps): JSX.Element {
  const customInputRef = useRef<HTMLInputElement>(null);
  const customIndex = COLOR_OPTIONS.length;
  const selectedIndex = resolveSelectedColorIndex(colorKey, customColor);

  const selectIndex = (index: number): void => {
    const option = COLOR_OPTIONS[index];
    if (option) onPresetSelect(option.key);
    else if (index === customIndex) onCustomSelect();
  };

  const moveRadio = (key: string, fromIndex: number): boolean => {
    const next = nextRadioIndex(key, fromIndex, COLOR_OPTIONS.length + 1);
    if (next === null) return false;
    selectIndex(next);
    focusRadio(groupRef.current, next);
    return true;
  };

  return (
    <>
      {COLOR_OPTIONS.map((option, index) => (
        <PresetColorRadio
          key={option.key}
          label={option.label}
          swatchClass={option.swatchClass}
          selected={index === selectedIndex}
          disabled={disabled}
          onArrowKey={(key) => moveRadio(key, index)}
          onSelect={() => {
            onPresetSelect(option.key);
          }}
        />
      ))}
      <CustomColorRadio
        selected={selectedIndex === customIndex}
        disabled={disabled}
        customColorPreview={customColorPreview}
        onArrowKey={(key) => moveRadio(key, customIndex)}
        onOpenPicker={() => {
          customInputRef.current?.click();
        }}
      />
      <input
        ref={customInputRef}
        type="color"
        aria-label="Custom color value"
        value={customColorPreview}
        disabled={disabled}
        tabIndex={-1}
        onInput={(event) => {
          onCustomInput(event.currentTarget.value);
        }}
        onBlur={onCustomCommit}
        className="pointer-events-none absolute size-px opacity-0"
      />
    </>
  );
}
