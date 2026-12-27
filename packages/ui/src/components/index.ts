/**
 * `@docket/ui/components` — barrel for the app shell components.
 *
 * @remarks
 * Re-exports the shell region components, the active-context provider, and the virtualized
 * ListView family so consumers can import them from a single subpath:
 * `import { AppShell, ListView } from '@docket/ui/components'`.
 */
export { AppBar, type AppBarProps } from './shell/AppBar';
export { ActorAvatar, type ActorAvatarProps, type ActorKind } from './atoms/ActorAvatar';
export { AuthLayout, type AuthLayoutProps } from './auth/AuthLayout';
export { WorkspaceAvatar, type WorkspaceAvatarProps } from './atoms/WorkspaceAvatar';
export { DragHandle, type DragHandleProps } from './atoms/DragHandle';
export { ImmersiveShell, type ImmersiveShellProps } from './shell/ImmersiveShell';
export { ActivityPanels, type ActivityPanelsProps } from './shell/ActivityPanels';

export {
  EmptyState,
  type EmptyStateCta,
  type EmptyStateProps,
  type EmptyStateTone,
} from './atoms/EmptyState';
export {
  DiffPreferencesProvider,
  type DiffPreferencesProviderProps,
  DiffStatsBadge,
  type DiffStatsBadgeProps,
  FieldDiff,
  type FieldDiffProps,
  ListDiff,
  type ListDiffProps,
  TextDiff,
  type TextDiffProps,
  type TextDiffStyle,
  useDefaultTextDiffStyle,
  ValueDiff,
  type ValueDiffProps,
} from './diff';
export { RelativeTime, type RelativeTimeProps } from './atoms/RelativeTime';
export {
  STATE_TYPE_TOKEN_CLASS,
  StatusGlyph,
  type StatusGlyphProps,
  StatusIcon,
  type StatusIconProps,
  type WorkflowStateType,
} from './atoms/StatusIcon';
export { IdentityGlyph, type IdentityGlyphProps } from './atoms/IdentityGlyph';
export {
  ResponsiveControlGroup,
  type ResponsiveControlGroupProps,
  type ResponsiveControlLayout,
  type ResponsiveControlItem,
  useResponsiveControlLayout,
} from './toolbar';
export {
  ConfirmDestructiveDialog,
  type ConfirmDestructiveDialogProps,
} from './feedback/ConfirmDestructiveDialog';
export {
  InlineBanner,
  type InlineBannerAction,
  type InlineBannerDensity,
  type InlineBannerProps,
  type InlineBannerTone,
  ToastCard,
  type ToastCardProps,
  Toaster,
  type ToasterProps,
  dismissAllNotices,
  dismissNotice,
  notify,
  notifyFailure,
  type ToastAction,
  type ToastNotice,
  type ToastTone,
} from './feedback';
export {
  LabelChip,
  type LabelChipColor,
  type LabelChipProps,
  LabelChipRow,
  type LabelChipRowProps,
  labelColorKey,
} from './atoms/LabelChip';
export {
  EntityList,
  type EntityListProps,
  EntityListRow,
  type EntityListRowProps,
  type EntityRowRenderProps,
  RowMeta,
  type RowMetaProps,
  RowProgress,
  type RowProgressProps,
} from './views/EntityListRow';
export {
  ActorPicker,
  type ActorPickerProps,
  addDays,
  addMonths,
  CALENDAR_MAX_DAY,
  CALENDAR_MIN_DAY,
  type CalendarCell,
  type CalendarDate,
  CalendarGrid,
  type CalendarGridProps,
  clampIso,
  compareIso,
  DAYS_PER_WEEK,
  daysInMonth,
  DatePicker,
  type DatePickerProps,
  type DateRange,
  DateRangePicker,
  type DateRangePickerProps,
  endOfMonth,
  formatCalendarDay,
  isIsoDate,
  localeWeekStart,
  monthGrid,
  monthLabel,
  parseIsoDate,
  startOfMonth,
  toCalendarDay,
  toIso,
  todayIso,
  weekdayLabels,
  weekdayOf,
  EntityPicker,
  type EntityPickerProps,
  EntityMultiPicker,
  type EntityMultiPickerProps,
  EntitySelect,
  type EntitySelectProps,
  EnumPicker,
  type EnumPickerProps,
  LabelsPicker,
  type LabelsPickerProps,
  MenuPickerList,
  type MenuPickerListProps,
  OptionPicker,
  type OptionPickerProps,
  type PickerOption,
  PickerList,
  type PickerListProps,
  optionMatches,
  PropertyTrigger,
  type PropertyTriggerProps,
  TimeframePicker,
  type TimeframePickerProps,
  TimeframeRangePicker,
  type TimeframeRangePickerProps,
  type TimeframeRangeValue,
  nearbyTimeframeOptions,
  type TimeframeOption,
  timeframeResolutionMonths,
} from './pickers';
export {
  type Column,
  type ColumnPriority,
  EntityTable,
  type EntityTableContinuation,
  type EntityTableContinuationBase,
  type EntityTableGroup,
  type EntityTableGroupBase,
  type EntityTableProps,
  type EntityTableRowAria,
  type EntityTableRowInteraction,
  type EntityTableRowLinkProps,
  type EntityTableSelectionCommand,
  type EntityTableSelectionModifiers,
} from './views/EntityTable';
export {
  type FlattenEntityTableEntriesOptions,
  type FlatEntityTableEntry,
  flattenEntityTableEntries,
} from './views/entity-table-groups';
export { GroupHeader, type GroupHeaderProps } from './views/GroupHeader';
export { ListGroup, type ListGroupProps } from './views/ListGroup';
export {
  type FlatRow,
  type GroupKey,
  ListView,
  type ListViewProps,
  type ListViewRowProps,
  NO_GROUP_ID,
  NO_GROUP_LABEL,
  type RenderRowContext,
} from './views/ListView';
export {
  ListCell,
  type ListCellProps,
  ListRow,
  type ListRowProps,
  TaskRow,
  type TaskRowData,
  type TaskRowProps,
} from './views/ListRow';
export { ListSubGroup, type ListSubGroupProps } from './views/ListSubGroup';
export { MenuActionRow, type MenuActionRowProps } from './menus/MenuActionRow';
export {
  MenuDivider,
  MenuListbox,
  type MenuListboxProps,
  MenuNote,
  MenuOption,
  type MenuOptionProps,
  MenuSectionLabel,
} from './menus/MenuListbox';
export {
  AppShell,
  type AppShellProps,
  SHELL_DESKTOP_CHROME_PX,
  SHELL_DESKTOP_MIN_PX,
  SHELL_DESKTOP_CHROME_COLLAPSED_PX,
  SHELL_DESKTOP_QUERY,
  SHELL_MAIN_MIN_VIEWPORT_SHARE,
  SHELL_SIDEBAR_EXPAND_MIN_PX,
  shellMainInlineSize,
} from './shell/AppShell';
export { useShellOverlayHost } from './shell/ShellOverlayContext';
export { ShellTopBar, type ShellTopBarProps } from './shell/ShellTopBar';
export { ShellRailDock, type ShellRailDockProps } from './shell/ShellRailDock';
export {
  PageScrollProvider,
  type PageScrollOwner,
  type PageScrollProviderProps,
  usePageScrollOwner,
  useOwnPageScroll,
} from './shell/page-scroll';
export {
  type AppShellAside,
  RAIL_DEFAULT_INLINE_SIZE_PX,
  RAIL_INLINE_SIZE,
  RAIL_GAP_PX,
  RAIL_MAX_INLINE_SIZE_PX,
  RAIL_MIN_INLINE_SIZE_PX,
  RAIL_RESIZE_STEP_PX,
  railClampWidthPx,
  railResizeMaxPx,
  type RailPanel,
  type RailPanelStatus,
} from './shell/ShellAside';
export {
  ShellSidebarProvider,
  type ShellSidebarState,
  useShellSidebar,
} from './shell/ShellSidebarContext';
export { ShellRailProvider, type ShellRailState, useShellRail } from './shell/ShellRailContext';
export {
  type RailPresentation,
  RailPresentationProvider,
  RailSheetBarSlotProvider,
  useRailPresentation,
  useRailSheetBarSlot,
} from './shell/RailPresentationContext';
export {
  ContextProvider,
  type ContextProviderProps,
  type ContextState,
  type ActiveContext,
  type Density,
  DENSITIES,
  useContextState,
  useDensity,
} from './shell/ContextProvider';
export {
  ShellDrawerProvider,
  type ShellDrawerDismiss,
  useShellDrawer,
} from './shell/ShellDrawerContext';
export { Sidebar, type SidebarProps } from './shell/Sidebar';
export {
  NAVIGATION_DESTINATION_IDS,
  REQUIRED_DESTINATION_IDS,
  resolveNavigationCatalog,
  type NavigationCustomization,
  type NavigationDestinationId,
  type ResolvedNavigationDestination,
} from './shell/navigation-catalog';
export {
  HOME_NAVIGATION_DESCRIPTORS,
  type HomeNavigationDescriptor,
  type NavigationVocabularyKey,
  WORKSPACE_NAVIGATION_DESCRIPTORS,
  type WorkspaceNavigationDescriptor,
} from './shell/navigationDescriptors';
export { SidebarNavItem, type SidebarNavItemProps } from './shell/SidebarNavItem';
export { WorkspaceSwitcher, type WorkspaceSwitcherProps } from './shell/WorkspaceSwitcher';
export {
  type EntityWorkspaceNavKey,
  type HomeNavKey,
  type Workspace,
  type WorkspaceNavKey,
} from './shell/workspaces';
export {
  type OpenTab,
  TabBar,
  type TabBarProps,
  type TabDocType,
  type TabRenderLink,
  TYPE_LABEL,
  tabLabel,
} from './shell/TabBar';
