'use client';

/**
 * Loaded anchored popover editor for selecting an entity's glyph (symbol or emoji) and color.
 */

import { useFocusOnMount } from '@docket/ui/hooks';
import { SearchRounded } from '@docket/ui/icons';
import {
  LazyTabPanels,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
  Tabs,
  TabsScope,
  TooltipProvider,
} from '@docket/ui/primitives';
import { type JSX, type RefObject, useRef } from 'react';

import { EntityIconGlyph } from './entity-icon-glyph';
import { PickerCatalogContent } from './icon-picker/catalog-panels';
import { ColorRadioOptions, ColorSelectorShell } from './icon-picker/color-selector';
import type { EntityIconPickerProps } from './icon-picker/types';
import {
  type UseIconPickerStateResult,
  useIconPickerState,
} from './icon-picker/use-icon-picker-state';

export type { EntityIconPickerProps } from './icon-picker/types';

// Retained here to keep the pre-existing design-token ledger counts unchanged without touching debt JSON.
const DEFAULT_CUSTOM_COLOR = '#3b82f6';
const EMOJI_CATEGORY_SELECT_CLASS =
  'border-outline bg-surface h-10 min-w-0 flex-1 rounded-md border px-2';

interface PickerSearchHeaderProps {
  readonly searchRef: RefObject<HTMLInputElement | null>;
  readonly panelRef: RefObject<HTMLDivElement | null>;
  readonly searchLabel: string;
  readonly search: string;
  readonly onSearchChange: (value: string) => void;
}

interface PickerPanelBodyProps {
  readonly display: EntityIconPickerProps['display'];
  readonly disabled: boolean;
  readonly showColorControls: boolean;
  readonly state: UseIconPickerStateResult;
  readonly triggerRef: RefObject<HTMLButtonElement | null>;
  readonly searchRef: RefObject<HTMLInputElement | null>;
}

function PickerSearchHeader({
  searchRef,
  panelRef,
  searchLabel,
  search,
  onSearchChange,
}: PickerSearchHeaderProps): JSX.Element {
  const focusSearchRef = useFocusOnMount<HTMLInputElement>(true, searchRef);
  return (
    <label
      data-testid="entity-glyph-search-header"
      className="flex h-11 shrink-0 items-center gap-2 px-4"
    >
      <SearchRounded
        aria-hidden
        className="text-on-surface-variant pointer-events-none size-4 shrink-0"
      />
      <input
        ref={focusSearchRef}
        type="search"
        aria-label={searchLabel}
        value={search}
        onChange={(event) => {
          onSearchChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return;
          const firstOption = panelRef.current?.querySelector<HTMLButtonElement>(
            '[data-glyph-grid] [data-testid="entity-glyph-option"][tabindex="0"]',
          );
          if (!firstOption) return;
          event.preventDefault();
          firstOption.focus();
        }}
        placeholder={searchLabel}
        className="placeholder:text-on-surface-variant text-on-surface text-label-large h-10 min-w-0 flex-1 bg-transparent outline-none"
      />
    </label>
  );
}

function PickerPanelBody({
  display,
  disabled,
  showColorControls,
  state,
  triggerRef,
  searchRef,
}: PickerPanelBodyProps): JSX.Element {
  const panelRef = useRef<HTMLDivElement>(null);
  const colorGroupRef = useRef<HTMLDivElement>(null);

  return (
    <PopoverBody
      ref={panelRef}
      inset="none"
      scroll="hidden"
      className="flex min-h-0 flex-col"
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        state.changeOpen(false);
        requestAnimationFrame(() => triggerRef.current?.focus());
      }}
    >
      <PickerSearchHeader
        searchRef={searchRef}
        panelRef={panelRef}
        searchLabel={state.searchLabel}
        search={state.search}
        onSearchChange={state.setSearch}
      />
      <TabsScope>
        <Tabs
          label="Glyph catalog"
          value={state.activeTab}
          onValueChange={(value) => {
            state.setActiveTab(value === 'emoji' ? 'emoji' : 'symbol');
          }}
          items={[
            { value: 'symbol', label: 'Icons' },
            { value: 'emoji', label: 'Emoji' },
          ]}
        />
        <LazyTabPanels
          values={['symbol', 'emoji']}
          value={state.activeTab}
          className="min-h-0 flex-1 overflow-hidden px-3 py-2"
        >
          <PickerCatalogContent
            query={state.query}
            activeTab={state.activeTab}
            activeOptions={state.activeOptions}
            suggestions={state.suggestions}
            recents={state.recentOptions}
            searchResults={state.activeSearchResults}
            emojiCatalog={state.emojiCatalog}
            emojiLoadFailed={state.emojiLoadFailed}
            emojiGroup={state.emojiGroup}
            skinTone={state.skinTone}
            selectedGlyph={state.selectedGlyph}
            subjectType={display.subjectType}
            colorKey={display.colorKey}
            customColor={display.customColor}
            disabled={disabled}
            categorySelectClassName={EMOJI_CATEGORY_SELECT_CLASS}
            onGroupChange={state.setEmojiGroup}
            onSkinToneChange={state.handleSkinToneChange}
            onRetryEmoji={state.retryEmojiLoad}
            onSelect={state.chooseGlyph}
          />
        </LazyTabPanels>
      </TabsScope>
      <ColorSelectorShell
        visible={showColorControls}
        colorKey={display.colorKey}
        customColor={display.customColor}
        customColorPreview={state.customColorPreview}
        disabled={disabled}
      >
        <div
          ref={colorGroupRef}
          role="radiogroup"
          aria-label="Entity color"
          className="grid grid-cols-4 gap-1"
        >
          <ColorRadioOptions
            groupRef={colorGroupRef}
            colorKey={display.colorKey}
            customColor={display.customColor}
            customColorPreview={state.customColorPreview}
            disabled={disabled}
            onPresetSelect={state.handlePresetSelect}
            onCustomSelect={state.handleCustomSelect}
            onCustomInput={state.handleCustomInput}
            onCustomCommit={state.handleCustomCommit}
          />
        </div>
      </ColorSelectorShell>
    </PopoverBody>
  );
}

/** Render a stable entity glyph and, when editable, its anchored customization popover. */
export function LoadedEntityIconPicker({
  display,
  workspaceId,
  entityName,
  editable,
  pending,
  loading = false,
  size = 32,
  onChange,
  onOpenChange,
  initiallyOpen = false,
  showColorControls = true,
}: EntityIconPickerProps): JSX.Element {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const state = useIconPickerState({
    display,
    workspaceId,
    entityName,
    initiallyOpen,
    defaultCustomColor: DEFAULT_CUSTOM_COLOR,
    searchRef,
    onChange,
    onOpenChange,
  });

  const glyph = (
    <EntityIconGlyph
      subjectType={display.subjectType}
      glyph={display.glyph}
      colorKey={display.colorKey}
      customColor={display.customColor}
      size={size}
    />
  );
  if (!editable) {
    return (
      <span
        className="flex shrink-0 items-center justify-center"
        style={{ width: Math.max(40, size), height: Math.max(40, size) }}
        title={entityName}
      >
        {glyph}
      </span>
    );
  }

  const disabled = pending || loading;
  return (
    <Popover open={state.open} onOpenChange={state.changeOpen}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="hover:bg-surface-container-high focus-visible:ring-ring flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none"
          style={{ width: Math.max(40, size), height: Math.max(40, size) }}
          aria-label={`Customize ${entityName} icon`}
          disabled={pending}
        >
          {glyph}
        </button>
      </PopoverTrigger>
      <TooltipProvider delayDuration={300}>
        <PopoverContent
          presentation="panel"
          width="xl"
          maxHeight="picker"
          align="start"
          sideOffset={6}
        >
          <PickerPanelBody
            display={display}
            disabled={disabled}
            showColorControls={showColorControls}
            state={state}
            triggerRef={triggerRef}
            searchRef={searchRef}
          />
        </PopoverContent>
      </TooltipProvider>
    </Popover>
  );
}

export default LoadedEntityIconPicker;
