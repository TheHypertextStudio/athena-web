'use client';

/**
 * Emoji category selector and roving-tabindex skin-tone radio controls for the icon picker.
 */

import type { EntityEmojiCatalog } from '@docket/ui/icons/emoji-catalog';
import { cn } from '@docket/ui/lib/utils';
import { focusRing, Tooltip, TooltipContent, TooltipTrigger } from '@docket/ui/primitives';
import { type JSX, type KeyboardEvent, useRef } from 'react';

import { focusRadio, nextRadioIndex } from '../glyph-picker-radio';
import { capitalize, SKIN_TONE_HEXCODES } from './types';

/** Props for {@link EmojiControls}. */
export interface EmojiControlsProps {
  /** Loaded emoji catalog metadata containing group names and skin-tone options. */
  readonly catalog: EntityEmojiCatalog;
  /** Currently selected emoji group order filter, or `null` for all groups. */
  readonly group: number | null;
  /** Currently selected Unicode skin-tone modifier hex code, or `null` for default. */
  readonly skinTone: string | null;
  /** Class list applied to the native category select control. */
  readonly categorySelectClassName: string;
  /** Updates the selected emoji group filter. */
  readonly onGroupChange: (group: number | null) => void;
  /** Persists and applies the selected emoji skin-tone preference. */
  readonly onSkinToneChange: (tone: string | null) => void;
}

interface SkinToneOption {
  readonly key: string;
  readonly label: string;
  readonly value: string | null;
  readonly glyph: string;
}

interface SkinToneRadioButtonProps {
  readonly option: SkinToneOption;
  readonly selected: boolean;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  readonly onSelect: (value: string | null) => void;
}

function buildToneOptions(catalog: EntityEmojiCatalog): readonly SkinToneOption[] {
  return [
    { key: 'default', label: 'Default skin tone', value: null, glyph: '✋' },
    ...catalog.skinTones.flatMap((option) => {
      const tone = SKIN_TONE_HEXCODES[option.key];
      return tone
        ? [
            {
              key: option.key,
              label: capitalize(option.label),
              value: tone,
              glyph: String.fromCodePoint(0x270b, Number.parseInt(tone, 16)),
            },
          ]
        : [];
    }),
  ];
}

function SkinToneRadioButton({
  option,
  selected,
  onKeyDown,
  onSelect,
}: SkinToneRadioButtonProps): JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          role="radio"
          aria-label={option.label}
          aria-checked={selected}
          tabIndex={selected ? 0 : -1}
          className={cn(
            'hover:bg-surface-container-highest text-title-medium flex size-10 shrink-0 items-center justify-center rounded-md',
            focusRing,
            selected && 'bg-surface-container-highest ring-on-surface ring-2 ring-inset',
          )}
          onKeyDown={onKeyDown}
          onClick={() => {
            onSelect(option.value);
          }}
        >
          <span aria-hidden>{option.glyph}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{option.label}</TooltipContent>
    </Tooltip>
  );
}

/** Render the emoji group filter select and skin-tone radio selector. */
export function EmojiControls({
  catalog,
  group,
  skinTone,
  categorySelectClassName,
  onGroupChange,
  onSkinToneChange,
}: EmojiControlsProps): JSX.Element {
  const toneGroupRef = useRef<HTMLDivElement>(null);
  const toneOptions = buildToneOptions(catalog);
  const selectedIndex = Math.max(
    0,
    toneOptions.findIndex((option) => option.value === skinTone),
  );

  return (
    <div className="flex flex-col gap-2">
      <label className="text-label-medium text-on-surface-variant flex items-center justify-between gap-2">
        Category
        <select
          aria-label="Emoji category"
          value={group ?? ''}
          className={categorySelectClassName}
          onChange={(event) => {
            onGroupChange(event.target.value === '' ? null : Number(event.target.value));
          }}
        >
          <option value="">All emoji</option>
          {catalog.groups.map((option) => (
            <option key={option.order} value={option.order}>
              {capitalize(option.label)}
            </option>
          ))}
        </select>
      </label>
      <div
        ref={toneGroupRef}
        role="radiogroup"
        aria-label="Skin tone"
        className="flex gap-1 overflow-x-auto"
      >
        {toneOptions.map((option, index) => (
          <SkinToneRadioButton
            key={option.key}
            option={option}
            selected={index === selectedIndex}
            onSelect={onSkinToneChange}
            onKeyDown={(event) => {
              const next = nextRadioIndex(event.key, index, toneOptions.length);
              if (next === null) return;
              event.preventDefault();
              const nextOption = toneOptions[next];
              if (!nextOption) return;
              onSkinToneChange(nextOption.value);
              focusRadio(toneGroupRef.current, next);
            }}
          />
        ))}
      </div>
    </div>
  );
}
