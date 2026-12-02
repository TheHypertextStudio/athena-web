'use client';

/**
 * Browse and search catalog tab panels for the entity icon picker.
 */

import type {
  EntityDisplayColorKey,
  EntityDisplayGlyph,
  EntityDisplayOut,
} from '@docket/work/entity-display-contract';
import { InlineBanner } from '@docket/ui/components';
import type { EntityEmojiCatalog } from '@docket/ui/icons/emoji-catalog';
import type { JSX } from 'react';

import type { EntityGlyphOption } from '../entity-glyph-picker-model';
import { EmojiControls } from './emoji-controls';
import { StaticGlyphGrid } from './glyph-grids';
import type { IconPickerTab } from './types';
import { VirtualGlyphGrid } from './virtual-glyph-grid';

/** Props for {@link PickerCatalogContent}. */
export interface PickerCatalogContentProps {
  /** Trimmed search query entered by the user. */
  readonly query: string;
  /** Currently active catalog tab (`symbol` or `emoji`). */
  readonly activeTab: IconPickerTab;
  /** Full or group-filtered options for the active catalog. */
  readonly activeOptions: readonly EntityGlyphOption[];
  /** Suggested glyphs derived from the entity name. */
  readonly suggestions: readonly EntityGlyphOption[];
  /** Recently used glyph options across workspaces. */
  readonly recents: readonly EntityGlyphOption[];
  /** Search matches for the active catalog when `query` is non-empty. */
  readonly searchResults: readonly EntityGlyphOption[];
  /** Lazily loaded emoji catalog, or `null` while loading/unrequested. */
  readonly emojiCatalog: EntityEmojiCatalog | null;
  /** True when loading the emoji catalog chunk failed. */
  readonly emojiLoadFailed: boolean;
  /** Selected emoji group order filter, or `null`. */
  readonly emojiGroup: number | null;
  /** Selected emoji skin-tone hex modifier, or `null`. */
  readonly skinTone: string | null;
  /** Currently selected glyph in the picker. */
  readonly selectedGlyph: EntityDisplayGlyph;
  /** Entity subject type passed through to glyph previews. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null`. */
  readonly customColor: string | null;
  /** True when mutations or initial reads disable selection. */
  readonly disabled: boolean;
  /** Class list passed to the emoji category select element. */
  readonly categorySelectClassName: string;
  /** Updates the emoji category filter. */
  readonly onGroupChange: (group: number | null) => void;
  /** Updates and persists the emoji skin-tone modifier. */
  readonly onSkinToneChange: (tone: string | null) => void;
  /** Retries loading the emoji catalog after a load error. */
  readonly onRetryEmoji: () => void;
  /** Selects a symbol or emoji option. */
  readonly onSelect: (option: EntityGlyphOption) => void;
}

/** Props for {@link BrowseCatalog}. */
export interface BrowseCatalogProps {
  /** Currently active catalog tab. */
  readonly activeTab: IconPickerTab;
  /** Full or group-filtered options for the active catalog. */
  readonly activeOptions: readonly EntityGlyphOption[];
  /** Suggested glyphs derived from the entity name. */
  readonly suggestions: readonly EntityGlyphOption[];
  /** Recently used glyph options. */
  readonly recents: readonly EntityGlyphOption[];
  /** Lazily loaded emoji catalog, or `null`. */
  readonly emojiCatalog: EntityEmojiCatalog | null;
  /** Selected emoji group order filter, or `null`. */
  readonly emojiGroup: number | null;
  /** Selected emoji skin-tone hex modifier, or `null`. */
  readonly skinTone: string | null;
  /** Currently selected glyph in the picker. */
  readonly selectedGlyph: EntityDisplayGlyph;
  /** Entity subject type passed through to glyph previews. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null`. */
  readonly customColor: string | null;
  /** True when selection is disabled. */
  readonly disabled: boolean;
  /** Class list passed to the emoji category select element. */
  readonly categorySelectClassName: string;
  /** Updates the emoji category filter. */
  readonly onGroupChange: (group: number | null) => void;
  /** Updates and persists the emoji skin-tone modifier. */
  readonly onSkinToneChange: (tone: string | null) => void;
  /** Selects a symbol or emoji option. */
  readonly onSelect: (option: EntityGlyphOption) => void;
}

/** Props for {@link SearchResults}. */
export interface SearchResultsProps {
  /** Currently active catalog tab. */
  readonly activeTab: IconPickerTab;
  /** Matching glyph options for the current query. */
  readonly results: readonly EntityGlyphOption[];
  /** Currently selected glyph in the picker. */
  readonly selectedGlyph: EntityDisplayGlyph;
  /** Entity subject type passed through to glyph previews. */
  readonly subjectType: EntityDisplayOut['subjectType'];
  /** Active palette color key. */
  readonly colorKey: EntityDisplayColorKey;
  /** Active custom hex color override, or `null`. */
  readonly customColor: string | null;
  /** True when selection is disabled. */
  readonly disabled: boolean;
  /** Selects a symbol or emoji option. */
  readonly onSelect: (option: EntityGlyphOption) => void;
}

interface EmojiCatalogPlaceholderProps {
  readonly emojiLoadFailed: boolean;
  readonly onRetryEmoji: () => void;
}

function EmojiCatalogPlaceholder({
  emojiLoadFailed,
  onRetryEmoji,
}: EmojiCatalogPlaceholderProps): JSX.Element {
  if (emojiLoadFailed) {
    return (
      <div className="min-h-0 flex-1 py-2">
        <InlineBanner
          tone="critical"
          density="compact"
          title="Emoji could not load"
          action={{ label: 'Retry emoji', onSelect: onRetryEmoji }}
        >
          Check your connection and try again.
        </InlineBanner>
      </div>
    );
  }
  return (
    <p
      role="status"
      aria-live="polite"
      className="text-body-medium text-on-surface-variant min-h-0 flex-1 py-8 text-center"
    >
      Loading emoji…
    </p>
  );
}

/** Render emoji loading/error states, search results, or the browsable glyph catalog. */
export function PickerCatalogContent({
  query,
  activeTab,
  activeOptions,
  suggestions,
  recents,
  searchResults,
  emojiCatalog,
  emojiLoadFailed,
  emojiGroup,
  skinTone,
  selectedGlyph,
  subjectType,
  colorKey,
  customColor,
  disabled,
  categorySelectClassName,
  onGroupChange,
  onSkinToneChange,
  onRetryEmoji,
  onSelect,
}: PickerCatalogContentProps): JSX.Element {
  if (activeTab === 'emoji' && !emojiCatalog) {
    return (
      <EmojiCatalogPlaceholder emojiLoadFailed={emojiLoadFailed} onRetryEmoji={onRetryEmoji} />
    );
  }
  if (query) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
        <SearchResults
          activeTab={activeTab}
          results={searchResults}
          selectedGlyph={selectedGlyph}
          subjectType={subjectType}
          colorKey={colorKey}
          customColor={customColor}
          disabled={disabled}
          onSelect={onSelect}
        />
      </div>
    );
  }
  return (
    <BrowseCatalog
      activeTab={activeTab}
      activeOptions={activeOptions}
      suggestions={suggestions}
      recents={recents}
      emojiCatalog={emojiCatalog}
      emojiGroup={emojiGroup}
      skinTone={skinTone}
      selectedGlyph={selectedGlyph}
      subjectType={subjectType}
      colorKey={colorKey}
      customColor={customColor}
      disabled={disabled}
      categorySelectClassName={categorySelectClassName}
      onGroupChange={onGroupChange}
      onSkinToneChange={onSkinToneChange}
      onSelect={onSelect}
    />
  );
}

/** Render category filters, suggestions, recents, and the full virtualized glyph catalog. */
export function BrowseCatalog({
  activeTab,
  activeOptions,
  suggestions,
  recents,
  emojiCatalog,
  emojiGroup,
  skinTone,
  selectedGlyph,
  subjectType,
  colorKey,
  customColor,
  disabled,
  categorySelectClassName,
  onGroupChange,
  onSkinToneChange,
  onSelect,
}: BrowseCatalogProps): JSX.Element {
  const catalogLabel = activeTab === 'symbol' ? 'All icons' : 'All emoji';
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
      <div className="flex flex-col gap-3">
        {activeTab === 'emoji' && emojiCatalog ? (
          <EmojiControls
            catalog={emojiCatalog}
            group={emojiGroup}
            skinTone={skinTone}
            categorySelectClassName={categorySelectClassName}
            onGroupChange={onGroupChange}
            onSkinToneChange={onSkinToneChange}
          />
        ) : null}
        <StaticGlyphGrid
          label="Suggested"
          options={suggestions}
          selectedGlyph={selectedGlyph}
          disabled={disabled}
          subjectType={subjectType}
          colorKey={colorKey}
          customColor={customColor}
          onSelect={onSelect}
        />
        <StaticGlyphGrid
          label="Recent"
          options={recents.filter((option) => option.catalog === activeTab)}
          selectedGlyph={selectedGlyph}
          disabled={disabled}
          subjectType={subjectType}
          colorKey={colorKey}
          customColor={customColor}
          onSelect={onSelect}
        />
        <p className="text-label-medium text-on-surface-variant">{catalogLabel}</p>
        <VirtualGlyphGrid
          label={catalogLabel}
          options={activeOptions}
          selectedGlyph={selectedGlyph}
          disabled={disabled}
          subjectType={subjectType}
          colorKey={colorKey}
          customColor={customColor}
          onSelect={onSelect}
        />
      </div>
    </div>
  );
}

/** Render filtered symbol or emoji search results with an accessible live count. */
export function SearchResults({
  activeTab,
  results,
  selectedGlyph,
  subjectType,
  colorKey,
  customColor,
  disabled,
  onSelect,
}: SearchResultsProps): JSX.Element {
  const catalogName = activeTab === 'symbol' ? 'icons' : 'emoji';
  const resultLabel = activeTab === 'symbol' ? 'Icon search results' : 'Emoji search results';
  if (results.length === 0) {
    return (
      <div>
        <p role="status" aria-live="polite" className="sr-only">
          0 {catalogName}
        </p>
        <p className="text-body-medium text-on-surface-variant py-8 text-center">
          No matching {catalogName}
        </p>
      </div>
    );
  }
  return (
    <div>
      <p role="status" aria-live="polite" className="sr-only">
        {results.length} {catalogName}
      </p>
      <VirtualGlyphGrid
        label={resultLabel}
        options={results}
        selectedGlyph={selectedGlyph}
        disabled={disabled}
        subjectType={subjectType}
        colorKey={colorKey}
        customColor={customColor}
        onSelect={onSelect}
        testId={activeTab === 'symbol' ? 'icon-search-results' : 'emoji-search-results'}
      />
    </div>
  );
}
