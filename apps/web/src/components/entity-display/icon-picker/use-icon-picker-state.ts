'use client';

/**
 * Stateful controller hook for the entity icon picker: storage-backed recents and skin tone,
 * lazy emoji catalog loading, search/filter derivations, and glyph/color commit handlers.
 */

import {
  EntityDisplayGlyph,
  type EntityDisplayColorKey,
  type EntityDisplayOut,
} from '@docket/work/entity-display-contract';
import { loadEntityEmojiCatalog, type EntityEmojiCatalog } from '@docket/ui/icons/emoji-catalog';
import {
  clearStoredValue,
  readStoredJson,
  readStoredString,
  writeStoredJson,
  writeStoredValue,
} from '@docket/ui/lib/browser-storage';
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  emojiGlyphOptions,
  type EntityGlyphOption,
  findGlyphOption,
  isGlyphOption,
  sameGlyph,
  searchGlyphOptions,
  suggestGlyphOptions,
  SYMBOL_GLYPH_OPTIONS,
} from '../entity-glyph-picker-model';
import {
  type EntityIconPickerProps,
  type IconPickerTab,
  RECENT_LIMIT,
  SKIN_TONE_HEXCODES,
} from './types';

/** Parameters for {@link useIconPickerState}. */
export interface UseIconPickerStateParams {
  /** Current persisted display settings for the entity. */
  readonly display: EntityDisplayOut;
  /** Workspace ID used to scope persisted recents and skin-tone preferences. */
  readonly workspaceId: string;
  /** Entity name used to compute deterministic glyph suggestions. */
  readonly entityName: string;
  /** Whether the popover should start open on first mount. */
  readonly initiallyOpen: boolean;
  /** Default custom hex color used when no custom color has been saved yet. */
  readonly defaultCustomColor: string;
  /** Search input ref focused automatically whenever the popover opens. */
  readonly searchRef: RefObject<HTMLInputElement | null>;
  /** Callback persisting a glyph or color change. */
  readonly onChange: EntityIconPickerProps['onChange'];
  /** Optional visibility observer forwarded when the popover opens or closes. */
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
}

/** Derived catalog data and event handlers returned by {@link useIconPickerState}. */
export interface UseIconPickerStateResult {
  readonly open: boolean;
  readonly activeTab: IconPickerTab;
  readonly setActiveTab: (tab: IconPickerTab) => void;
  readonly search: string;
  readonly setSearch: (value: string) => void;
  readonly query: string;
  readonly searchLabel: string;
  readonly emojiCatalog: EntityEmojiCatalog | null;
  readonly emojiLoadFailed: boolean;
  readonly emojiGroup: number | null;
  readonly setEmojiGroup: (group: number | null) => void;
  readonly skinTone: string | null;
  readonly selectedGlyph: EntityDisplayGlyph;
  readonly customColorPreview: string;
  readonly activeOptions: readonly EntityGlyphOption[];
  readonly activeSearchResults: readonly EntityGlyphOption[];
  readonly suggestions: readonly EntityGlyphOption[];
  readonly recentOptions: readonly EntityGlyphOption[];
  readonly changeOpen: (next: boolean) => void;
  readonly chooseGlyph: (option: EntityGlyphOption) => void;
  readonly handleSkinToneChange: (tone: string | null) => void;
  readonly retryEmojiLoad: () => void;
  readonly handlePresetSelect: (colorKey: EntityDisplayColorKey) => void;
  readonly handleCustomSelect: () => void;
  readonly handleCustomInput: (value: string) => void;
  readonly handleCustomCommit: () => void;
}

interface EmojiCatalogLoadState {
  readonly emojiCatalog: EntityEmojiCatalog | null;
  readonly emojiLoadFailed: boolean;
  readonly retryEmojiLoad: () => void;
}

interface DerivedCatalogParams {
  readonly activeTab: IconPickerTab;
  readonly search: string;
  readonly entityName: string;
  readonly emojiCatalog: EntityEmojiCatalog | null;
  readonly emojiGroup: number | null;
  readonly skinTone: string | null;
  readonly recents: readonly EntityDisplayGlyph[];
}

interface DerivedCatalogResult {
  readonly query: string;
  readonly searchLabel: string;
  readonly activeOptions: readonly EntityGlyphOption[];
  readonly activeSearchResults: readonly EntityGlyphOption[];
  readonly suggestions: readonly EntityGlyphOption[];
  readonly recentOptions: readonly EntityGlyphOption[];
}

function readStoredRecents(storageKey: string): readonly EntityDisplayGlyph[] {
  const parsed = readStoredJson(storageKey);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .map((value) => EntityDisplayGlyph.safeParse(value))
    .filter((result) => result.success)
    .map((result) => result.data)
    .slice(0, RECENT_LIMIT);
}

function readStoredSkinTone(storageKey: string): string | null {
  const storedTone = readStoredString(storageKey);
  if (storedTone && Object.values(SKIN_TONE_HEXCODES).includes(storedTone)) {
    return storedTone;
  }
  return null;
}

function useEmojiCatalogLoader(
  open: boolean,
  activeTab: IconPickerTab,
  search: string,
): EmojiCatalogLoadState {
  const [emojiCatalog, setEmojiCatalog] = useState<EntityEmojiCatalog | null>(null);
  const [emojiLoadFailed, setEmojiLoadFailed] = useState(false);
  const [emojiLoadAttempt, setEmojiLoadAttempt] = useState(0);

  useEffect(() => {
    if (!open || activeTab !== 'emoji' || emojiCatalog) return;
    let live = true;
    setEmojiLoadFailed(false);
    void loadEntityEmojiCatalog()
      .then((catalog) => {
        if (live) setEmojiCatalog(catalog);
      })
      .catch(() => {
        if (live) setEmojiLoadFailed(true);
      });
    return () => {
      live = false;
    };
  }, [activeTab, emojiCatalog, emojiLoadAttempt, open, search]);

  const retryEmojiLoad = useCallback(() => {
    setEmojiLoadAttempt((current) => current + 1);
  }, []);

  return { emojiCatalog, emojiLoadFailed, retryEmojiLoad };
}

function useDerivedCatalog({
  activeTab,
  search,
  entityName,
  emojiCatalog,
  emojiGroup,
  skinTone,
  recents,
}: DerivedCatalogParams): DerivedCatalogResult {
  const emojiOptions = useMemo(
    () => (emojiCatalog ? emojiGlyphOptions(emojiCatalog, skinTone) : []),
    [emojiCatalog, skinTone],
  );
  const visibleEmojiOptions = useMemo(() => {
    if (emojiGroup === null || !emojiCatalog) return emojiOptions;
    return emojiOptions.filter((_option, index) => emojiCatalog.emoji[index]?.group === emojiGroup);
  }, [emojiCatalog, emojiGroup, emojiOptions]);
  const query = search.trim();
  const iconResults = useMemo(
    () => (query ? searchGlyphOptions(SYMBOL_GLYPH_OPTIONS, query) : []),
    [query],
  );
  const emojiResults = useMemo(
    () => (query ? searchGlyphOptions(emojiOptions, query) : []),
    [emojiOptions, query],
  );
  const activeOptions = activeTab === 'symbol' ? SYMBOL_GLYPH_OPTIONS : visibleEmojiOptions;
  const activeSearchResults = activeTab === 'symbol' ? iconResults : emojiResults;
  const searchLabel = activeTab === 'symbol' ? 'Search icons' : 'Search emoji';
  const suggestions = useMemo(
    () => suggestGlyphOptions(activeOptions, entityName),
    [activeOptions, entityName],
  );
  const recentOptions = useMemo(
    () =>
      recents
        .map((glyph) => findGlyphOption(glyph, SYMBOL_GLYPH_OPTIONS, emojiOptions))
        .filter(isGlyphOption),
    [emojiOptions, recents],
  );

  return {
    query,
    searchLabel,
    activeOptions,
    activeSearchResults,
    suggestions,
    recentOptions,
  };
}

interface ColorSelectionParams {
  readonly displayColorKey: EntityDisplayColorKey;
  readonly persistedCustomColor: string | null;
  readonly defaultCustomColor: string;
  readonly selectedGlyph: EntityDisplayGlyph;
  readonly onChange: EntityIconPickerProps['onChange'];
}

interface ColorSelectionResult {
  readonly customColorPreview: string;
  readonly handlePresetSelect: (colorKey: EntityDisplayColorKey) => void;
  readonly handleCustomSelect: () => void;
  readonly handleCustomInput: (value: string) => void;
  readonly handleCustomCommit: () => void;
}

function useColorSelection({
  displayColorKey,
  persistedCustomColor,
  defaultCustomColor,
  selectedGlyph,
  onChange,
}: ColorSelectionParams): ColorSelectionResult {
  const [customColorPreview, setCustomColorPreview] = useState(
    persistedCustomColor ?? defaultCustomColor,
  );
  const customColorDirty = useRef(false);

  useEffect(() => {
    setCustomColorPreview(persistedCustomColor ?? defaultCustomColor);
  }, [defaultCustomColor, persistedCustomColor]);

  const handlePresetSelect = useCallback(
    (colorKey: EntityDisplayColorKey) => {
      onChange(selectedGlyph, colorKey, null);
    },
    [onChange, selectedGlyph],
  );

  const handleCustomSelect = useCallback(() => {
    onChange(selectedGlyph, displayColorKey, customColorPreview);
  }, [customColorPreview, displayColorKey, onChange, selectedGlyph]);

  const handleCustomInput = useCallback((value: string) => {
    customColorDirty.current = true;
    setCustomColorPreview(value);
  }, []);

  const handleCustomCommit = useCallback(() => {
    if (!customColorDirty.current) return;
    customColorDirty.current = false;
    onChange(selectedGlyph, displayColorKey, customColorPreview);
  }, [customColorPreview, displayColorKey, onChange, selectedGlyph]);

  return {
    customColorPreview,
    handlePresetSelect,
    handleCustomSelect,
    handleCustomInput,
    handleCustomCommit,
  };
}

interface WorkspacePreferencesParams {
  readonly workspaceId: string;
  readonly display: EntityDisplayOut;
  readonly onChange: EntityIconPickerProps['onChange'];
}

interface WorkspacePreferencesResult {
  readonly skinTone: string | null;
  readonly recents: readonly EntityDisplayGlyph[];
  readonly selectedGlyph: EntityDisplayGlyph;
  readonly chooseGlyph: (option: EntityGlyphOption) => void;
  readonly handleSkinToneChange: (tone: string | null) => void;
}

function useWorkspaceGlyphPreferences({
  workspaceId,
  display,
  onChange,
}: WorkspacePreferencesParams): WorkspacePreferencesResult {
  const [skinTone, setSkinTone] = useState<string | null>(null);
  const [recents, setRecents] = useState<readonly EntityDisplayGlyph[]>([]);
  const [selectedGlyph, setSelectedGlyph] = useState(display.glyph);
  const recentStorageKey = `docket.entity-glyph.recents.${workspaceId}`;
  const toneStorageKey = `docket.entity-glyph.skin-tone.${workspaceId}`;

  useEffect(() => {
    setSelectedGlyph(display.glyph);
  }, [display.glyph]);

  useEffect(() => {
    setRecents(readStoredRecents(recentStorageKey));
    setSkinTone(readStoredSkinTone(toneStorageKey));
  }, [recentStorageKey, toneStorageKey]);

  const chooseGlyph = useCallback(
    (option: EntityGlyphOption) => {
      setSelectedGlyph(option.glyph);
      setRecents((current) => {
        const next = [
          option.glyph,
          ...current.filter((glyph) => !sameGlyph(glyph, option.glyph)),
        ].slice(0, RECENT_LIMIT);
        writeStoredJson(recentStorageKey, next);
        return next;
      });
      onChange(option.glyph, display.colorKey, display.customColor);
    },
    [display.colorKey, display.customColor, onChange, recentStorageKey],
  );

  const handleSkinToneChange = useCallback(
    (tone: string | null) => {
      setSkinTone(tone);
      if (tone === null) clearStoredValue(toneStorageKey);
      else writeStoredValue(toneStorageKey, tone);
    },
    [toneStorageKey],
  );

  return { skinTone, recents, selectedGlyph, chooseGlyph, handleSkinToneChange };
}

/** Manage icon picker popover state, workspace preferences, catalog filtering, and commits. */
export function useIconPickerState({
  display,
  workspaceId,
  entityName,
  initiallyOpen,
  defaultCustomColor,
  searchRef,
  onChange,
  onOpenChange,
}: UseIconPickerStateParams): UseIconPickerStateResult {
  const [open, setOpen] = useState(initiallyOpen);
  const [activeTab, setActiveTab] = useState<IconPickerTab>('symbol');
  const [search, setSearch] = useState('');
  const [emojiGroup, setEmojiGroup] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchRef.current?.focus());
  }, [open, searchRef]);

  const preferences = useWorkspaceGlyphPreferences({ workspaceId, display, onChange });
  const { emojiCatalog, emojiLoadFailed, retryEmojiLoad } = useEmojiCatalogLoader(
    open,
    activeTab,
    search,
  );
  const derived = useDerivedCatalog({
    activeTab,
    search,
    entityName,
    emojiCatalog,
    emojiGroup,
    skinTone: preferences.skinTone,
    recents: preferences.recents,
  });
  const colorSelection = useColorSelection({
    displayColorKey: display.colorKey,
    persistedCustomColor: display.customColor,
    defaultCustomColor,
    selectedGlyph: preferences.selectedGlyph,
    onChange,
  });

  const changeOpen = useCallback(
    (next: boolean): void => {
      setOpen(next);
      if (next) setSearch('');
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  return {
    open,
    activeTab,
    setActiveTab,
    search,
    setSearch,
    ...derived,
    emojiCatalog,
    emojiLoadFailed,
    emojiGroup,
    setEmojiGroup,
    skinTone: preferences.skinTone,
    selectedGlyph: preferences.selectedGlyph,
    ...colorSelection,
    changeOpen,
    chooseGlyph: preferences.chooseGlyph,
    handleSkinToneChange: preferences.handleSkinToneChange,
    retryEmojiLoad,
  };
}
